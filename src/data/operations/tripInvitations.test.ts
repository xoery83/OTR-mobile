import { randomUUID } from "node:crypto";
import { beforeEach, expect, it, vi } from "vitest";
import { advanceAccountGeneration, getAccountGeneration } from "@/data/auth/accountGeneration";
import {
  readTripInvitations,
  refreshTripInvitations,
  refreshTripInvitationsAfterClaim,
} from "./tripInvitations";

const run = vi.hoisted(() => ({ accountId: "", incoming: vi.fn(), submissions: vi.fn(), readView: vi.fn(), selection: vi.fn(), original: vi.fn() }));
vi.mock("@/data/auth/authRepository", () => ({
  requireAdoptedUserId: async () => run.accountId,
  readNativeDirectedInvitePorts: async () => ({ reader: { incoming: run.incoming }, attempts: { readSubmittedInvitationRequests: run.submissions, readResolution: run.original }, resolutionReader: { readView: run.readView }, selection: { read: run.selection } }),
}));
const reference = { tripId: randomUUID(), inviteId: randomUUID() };

beforeEach(() => {
  run.accountId = randomUUID();
  run.incoming.mockReset();
  run.submissions.mockReset().mockResolvedValue(new Map());
  run.readView.mockReset();
  run.selection.mockReset().mockResolvedValue(null);
  run.original.mockReset().mockResolvedValue(null);
  advanceAccountGeneration();
});

it("shares an authenticated list read and hides failed or old-account results", async () => {
  run.incoming.mockResolvedValueOnce({ invitations: [reference] }).mockRejectedValueOnce(new Error("offline"));
  const first = refreshTripInvitations();
  expect(refreshTripInvitations()).toBe(first);
  await first;
  expect(run.incoming).toHaveBeenCalledOnce();
  expect(readTripInvitations()?.pending).toEqual([reference]);
  await refreshTripInvitations();
  expect(readTripInvitations()).toMatchObject({ phase: "unavailable", pending: [] });
  advanceAccountGeneration();
  expect(readTripInvitations()).toBeNull();
});

it("ignores a pre-Claim response and refreshes the original account's current pending count", async () => {
  const before = Promise.withResolvers<{ invitations: typeof reference[] }>();
  run.incoming.mockReturnValueOnce(before.promise).mockResolvedValueOnce({ invitations: [] });
  const earlier = refreshTripInvitations();
  await vi.waitFor(() => expect(run.incoming).toHaveBeenCalledOnce());
  refreshTripInvitationsAfterClaim(getAccountGeneration());
  await refreshTripInvitations();
  before.resolve({ invitations: [reference] });
  await earlier;
  expect(run.incoming).toHaveBeenCalledTimes(2);
  expect(readTripInvitations()).toMatchObject({ phase: "ready", pending: [] });
});

it("uses the current authorized status of only the original submitted invitation", async () => {
  const another = { ...reference, inviteId: randomUUID() };
  const requestId = randomUUID();
  run.incoming.mockResolvedValue({ invitations: [reference, another] });
  run.submissions.mockResolvedValue(new Map([[reference.inviteId, requestId]]));
  run.readView.mockResolvedValueOnce({ snapshot: { state: "PENDING_REVIEW" } })
    .mockResolvedValueOnce({ snapshot: { state: "REJECTED" } });
  await refreshTripInvitations();
  expect(readTripInvitations()?.pending).toEqual([another]);
  expect(run.readView).toHaveBeenCalledWith(expect.objectContaining({ tripId: reference.tripId }), requestId);
  await refreshTripInvitations();
  expect(readTripInvitations()?.pending).toEqual([reference, another]);
});

it.each(["consumed", "offline"])("publishes the exact original continuation if its invitation is %s", async state => {
  run.selection.mockResolvedValue(reference);
  run.original.mockResolvedValue({ original: { kind: "SUBMIT_PENDING_CLAIM",
    acceptDirectedAccount: true, inviteId: reference.inviteId }, receipt: null });
  if (state === "offline") run.incoming.mockRejectedValueOnce(Error("offline"));
  else run.incoming.mockResolvedValueOnce({ invitations: [] });
  await refreshTripInvitations();
  expect(readTripInvitations()).toMatchObject({ pending: [], continuation: reference });
  advanceAccountGeneration();
  expect(readTripInvitations()).toBeNull();
});

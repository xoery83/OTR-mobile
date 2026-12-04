import { expect, it, vi } from "vitest";
import { useCachedTripInvitation, useCachedTripInvitationState } from "./useCachedTripInvitation";

const state = vi.hoisted(() => ({
  generation: 7, value: null as unknown, effect: undefined as (() => void | (() => void)) | undefined,
  read: vi.fn(), readGeneralInvite: vi.fn(), notify: undefined as (() => void) | undefined,
}));
vi.mock("react", () => ({
  useState: () => [state.value, (next: unknown) => { state.value = next; }],
  useEffect: (effect: () => () => void) => { state.effect = effect; },
  useSyncExternalStore: (_subscribe: unknown, get: () => unknown) => get(),
}));
vi.mock("@/data/auth/accountGeneration", () => ({
  getAccountGeneration: () => state.generation, subscribeAccountGeneration: vi.fn(),
}));
vi.mock("@/data/auth/accountRequestContext", () => ({
  captureAccountRequestContext: async (tripId: string) => ({ accountId: "owner", tripId, generation: state.generation }),
}));
vi.mock("@/data/auth/authRepository", () => ({
  requireAdoptedUserId: vi.fn(),
  readNativeDirectedInvitePorts: async () => ({ attempts: { readGeneralInvite: state.readGeneralInvite } }),
}));
vi.mock("@/data/db/database", () => ({ readInitializedDatabase: vi.fn() }));
vi.mock("@/data/repositories/tripInvitationSharingCache", () => ({
  createTripInvitationSharingCache: () => ({ read: state.read }),
}));
vi.mock("@/data/sync/tripInvitationReadback", () => ({
  subscribeTripInvitation: (_scope: unknown, notify: () => void) => { state.notify = notify; return vi.fn(); },
}));

const open = { status: "OPEN", inviteId: "one", issueOperationId: "original", url: "synthetic", expiresAt: null };
const acceptedAt = "2026-12-04T00:00:00Z";
const receipt = { outcome: "GENERAL_INVITE_ISSUED", tripId: "trip", actorAccountId: "owner", inviteId: "one", operationId: "original", acceptedAt };

it("retains the Boolean consumer; derives only the matching original receipt date and drops a superseded cache", async () => {
  state.read.mockResolvedValue(open);
  state.readGeneralInvite.mockResolvedValue({ receipt });
  expect(useCachedTripInvitation(undefined)).toBe(false);
  useCachedTripInvitation("trip");
  const original = state.effect?.();
  await vi.waitFor(() => expect(useCachedTripInvitation("trip")).toBe(true));
  expect(state.readGeneralInvite).not.toHaveBeenCalled();
  original?.();

  useCachedTripInvitationState("trip", true);
  const detail = state.effect?.();
  await vi.waitFor(() => expect(useCachedTripInvitationState("trip", true)).toEqual({ tripId: "trip", generation: 7, issuedAt: Date.parse(acceptedAt) }));
  expect(state.readGeneralInvite).toHaveBeenCalledExactlyOnceWith({ accountId: "owner", tripId: "trip", generation: 7 }, "original");
  state.read.mockResolvedValueOnce(open).mockResolvedValueOnce({ ...open, inviteId: "superseded" });
  state.notify?.();
  await vi.waitFor(() => expect(state.readGeneralInvite).toHaveBeenCalledTimes(2));
  expect(useCachedTripInvitationState("trip", true)).toEqual({ tripId: "trip", generation: 7 });
  state.generation += 1;
  expect(useCachedTripInvitationState("trip", true)).toBeNull();
  detail?.();
});

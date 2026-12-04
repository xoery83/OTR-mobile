import { beforeEach, expect, it, vi } from "vitest";
import { executeOutgoingPersonInvitation, type OutgoingPersonInvite } from "./useOutgoingPersonInvitations";

const f = vi.hoisted(() => ({
  outgoing: vi.fn(), share: vi.fn(), createURL: vi.fn(), read: vi.fn(),
  executeOnce: vi.fn(), recover: vi.fn(), clearResolved: vi.fn(),
}));
vi.mock("expo-router", () => ({ useFocusEffect: vi.fn() }));
vi.mock("expo-linking", () => ({ createURL: f.createURL }));
vi.mock("react-native", () => ({ Platform: { OS: "ios" }, Share: { share: f.share } }));
vi.mock("@/data/auth/authRepository", () => ({
  readNativeDirectedInvitePorts: async () => ({
    account: async () => "actor",
    reader: { outgoing: f.outgoing },
    attempts: { read: f.read, executeOnce: f.executeOnce, recover: f.recover, clearResolved: f.clearResolved },
  }),
}));
vi.mock("@/data/auth/accountRequestContext", () => ({
  captureAccountRequestContext: async (tripId: string) => ({ accountId: "actor", tripId, generation: 1 }),
  assertAccountRequestContext: vi.fn(),
}));
vi.mock("@/domain/localId", () => ({ createUuid: () => "new-operation" }));

const target: OutgoingPersonInvite = {
  personId: "person", inviteId: "exact", status: "PENDING", expiresAt: "2026-12-10T00:00:00Z", canCancel: true,
};
const answer = { status: "INVITE_REVOKED", inviteId: target.inviteId, personId: target.personId };
const context = { accountId: "actor", tripId: "trip", generation: 1 };

beforeEach(() => {
  vi.resetAllMocks();
  f.outgoing.mockResolvedValue({ invitations: [{ ...target, inviteId: "other" }, target] });
  f.read.mockResolvedValue(null);
  f.executeOnce.mockResolvedValue(answer);
  f.recover.mockResolvedValue(answer);
  f.createURL.mockReturnValue("otrmobile://trip-invitations/request");
});

it("shares only recipient-authenticated navigation for the selected pending invitation", async () => {
  await executeOutgoingPersonInvitation("trip", target, "SHARE", () => true);
  expect(f.createURL).toHaveBeenCalledExactlyOnceWith("trip-invitations/request", {
    queryParams: { tripId: "trip", inviteId: "exact" },
  });
  expect(f.share).toHaveBeenCalledExactlyOnceWith({ url: "otrmobile://trip-invitations/request" });
  expect(f.executeOnce).not.toHaveBeenCalled();
});

it("rechecks current permission before attempting cancellation", async () => {
  f.outgoing.mockResolvedValue({ invitations: [{ ...target, canCancel: false }] });
  await expect(executeOutgoingPersonInvitation("trip", target, "CANCEL", () => true)).rejects
    .toThrow("PEOPLE_INVITE_NO_LONGER_PENDING");
  expect(f.executeOnce).not.toHaveBeenCalled();
});

it("cancels only the selected invitation and archives its original outcome", async () => {
  await executeOutgoingPersonInvitation("trip", target, "CANCEL", () => true);
  expect(f.executeOnce).toHaveBeenCalledExactlyOnceWith(context, {
    tripId: "trip", personId: "person", inviteId: "exact", operationId: "new-operation", kind: "REVOKE_UNCLAIMED_INVITE",
  });
  expect(f.clearResolved).toHaveBeenCalledExactlyOnceWith(context, "new-operation");
});

it("checks the previous cancellation without sending again even after the invite is no longer pending", async () => {
  f.read.mockResolvedValue({
    original: { kind: "REVOKE_UNCLAIMED_INVITE", operationId: "retained", personId: "person", inviteId: "exact" },
    outcome: null,
  });
  await executeOutgoingPersonInvitation("trip", target, "CANCEL", () => true);
  expect(f.recover).toHaveBeenCalledExactlyOnceWith(context);
  expect(f.clearResolved).toHaveBeenCalledExactlyOnceWith(context, "retained");
  expect(f.outgoing).not.toHaveBeenCalled();
  expect(f.executeOnce).not.toHaveBeenCalled();
});

it("never starts or resumes another person's original command", async () => {
  f.read.mockResolvedValue({ original: { kind: "REVOKE_UNCLAIMED_INVITE", personId: "person", inviteId: "other" } });
  await expect(executeOutgoingPersonInvitation("trip", target, "CANCEL", () => true)).rejects
    .toThrow("MEMBER_CLAIM_RECOVER_ORIGINAL_REQUIRED");
  expect(f.recover).not.toHaveBeenCalled();
  expect(f.executeOnce).not.toHaveBeenCalled();
});

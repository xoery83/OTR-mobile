import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { redirectSystemPath } from "../../../app/+native-intent";
const { capture } = vi.hoisted(() => ({ capture: vi.fn() }));
vi.mock("@/data/auth/authRepository", () => ({
  readNativeDirectedInvitePorts: async () => ({ generalClaimIntake: { capture } }),
}));
it("retains only the exact invitation and routes without exposing its token", async () => {
  const tripId = randomUUID(), inviteId = randomUUID(), requestId = randomUUID();
  const token = "opaque+token#with&delimiter";
  capture.mockResolvedValueOnce({ requestId, tripId, inviteId });
  const path = `otrmobile:///trip-invitations/link?tripId=${tripId}&inviteId=${inviteId}&token=${encodeURIComponent(token)}`;
  expect(await redirectSystemPath({ path, initial: true })).toBe(`/trip-invitations/link?requestId=${requestId}`);
  expect(capture).toHaveBeenCalledExactlyOnceWith({ tripId, inviteId, token, purpose: "PERSON_CLAIM" });
});
it("discards ambiguous token input and leaves ordinary app routes alone", async () => {
  capture.mockClear();
  const path = `otrmobile:///trip-invitations/link?tripId=${randomUUID()}&inviteId=${randomUUID()}&token=first&token=second`;
  expect(await redirectSystemPath({ path, initial: false })).toBe("/trip-invitations/link?invalid=1");
  expect(capture).not.toHaveBeenCalled();
  expect(await redirectSystemPath({ path: "/my-trips", initial: true })).toBe("/my-trips");
});
it("sanitizes the two-slash native form and does not pass a relative URL bearer to the router", async () => {
  const tripId = randomUUID(), inviteId = randomUUID(), requestId = randomUUID();
  capture.mockClear().mockResolvedValueOnce({ requestId, tripId, inviteId });
  const query = `tripId=${tripId}&inviteId=${inviteId}&token=secret`;
  expect(await redirectSystemPath({ path: `otrmobile://trip-invitations/link?${query}`, initial: false }))
    .toBe(`/trip-invitations/link?requestId=${requestId}`);
  expect(await redirectSystemPath({ path: `/trip-invitations/link/?${query}`, initial: false }))
    .toBe("/trip-invitations/link?invalid=1");
  capture.mockResolvedValueOnce({ requestId, tripId, inviteId });
  expect(await redirectSystemPath({ path: `otrmobile:///trip-invitations//link?${query}`, initial: false }))
    .toBe(`/trip-invitations/link?requestId=${requestId}`);
  expect(capture).toHaveBeenCalledTimes(2);
});

it.each(["x/..", "x/%2e%2e"])("sanitizes a link Expo resolves through %s", async subtree => {
  const tripId = randomUUID(), inviteId = randomUUID(), requestId = randomUUID();
  capture.mockClear().mockResolvedValueOnce({ tripId, inviteId, requestId });
  const path = `otrmobile:///trip-invitations/${subtree}/link?tripId=${tripId}&inviteId=${inviteId}&token=opaque`;
  expect(await redirectSystemPath({ path, initial: false })).toBe(`/trip-invitations/link?requestId=${requestId}`);
  expect(capture).toHaveBeenCalledOnce();
});

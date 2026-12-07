import { randomUUID } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { redirectSystemPath } from "../../../app/+native-intent";
afterEach(() => vi.unstubAllEnvs());
const { capture } = vi.hoisted(() => ({ capture: vi.fn() }));
vi.mock("@/data/auth/authRepository", () => ({
  readNativeDirectedInvitePorts: async () => ({ generalClaimIntake: { capture } }),
}));
it("opens the invitation input without capturing an invitation from the native handoff", async () => {
  capture.mockClear();
  expect(await redirectSystemPath({ path: "otrmobile:///trip-invitations/link", initial: true }))
    .toBe("/trip-invitations/link");
  expect(capture).not.toHaveBeenCalled();
});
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
it("routes another account to the account prompt without returning the original reference or token", async () => {
  capture.mockClear().mockRejectedValueOnce(Error("GENERAL_INTAKE_OWNING_ACCOUNT_REQUIRED"));
  const path = `otrmobile:///trip-invitations/link?tripId=${randomUUID()}&inviteId=${randomUUID()}&token=opaque`;
  expect(await redirectSystemPath({ path, initial: false })).toBe("/trip-invitations/link?pending=account");
  expect(capture).toHaveBeenCalledOnce();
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

it("shares the DEV invitation in the fragment and retains it before routing", async () => {
  const { shareTripInvitationUrl } = await import("@/domain/trip/tripInvitationLink");
  const input = { tripId: randomUUID(), inviteId: randomUUID(), token: "opaque+#&" };
  const requestId = randomUUID();
  capture.mockClear().mockResolvedValueOnce({ requestId });
  vi.stubEnv("EXPO_PUBLIC_OTR_API_BASE_URL", "https://api-dev.xoery.art");
  vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "dev");
  const path = shareTripInvitationUrl(input, "https://api-dev.xoery.art", "dev");
  const url = new URL(path);
  expect(url.origin + url.pathname + url.search).toBe("https://api-dev.xoery.art/trip-invitations/link");
  expect(await redirectSystemPath({ path, initial: true })).toBe(`/trip-invitations/link?requestId=${requestId}`);
  expect(capture).toHaveBeenCalledExactlyOnceWith({ ...input, purpose: "PERSON_CLAIM" });
  vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "");
  expect(await redirectSystemPath({ path, initial: true })).toBe("/trip-invitations/link?invalid=1");
  expect(capture).toHaveBeenCalledOnce();
});

it.each([
  "https://unknown.example/trip-invitations/link#",
  "https://api-dev.xoery.art/trip-invitations/link?",
  "http://api-dev.xoery.art/trip-invitations/link#",
  "https://api-dev.xoery.art/trip-invitations/link?next=other#",
  "https://api-dev.xoery.art/trip-invitations/x/../link#",
])("does not retain a bearer from %s", async (prefix) => {
  vi.stubEnv("EXPO_PUBLIC_OTR_API_BASE_URL", "https://api-dev.xoery.art");
  vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "dev");
  capture.mockClear();
  const path = `${prefix}tripId=${randomUUID()}&inviteId=${randomUUID()}&token=opaque`;
  expect(await redirectSystemPath({ path, initial: false })).toBe("/trip-invitations/link?invalid=1");
  expect(capture).not.toHaveBeenCalled();
});

it("parses the same HTTPS fragment for manual paste without accepting native schemes or extra fields", async () => {
  const { readDevTripInvitationUrl, shareTripInvitationUrl } = await import("@/domain/trip/tripInvitationLink");
  const input = { tripId: randomUUID(), inviteId: randomUUID(), token: "test#token&value" };
  const value = shareTripInvitationUrl(input, "https://api-dev.xoery.art", "dev");
  expect(readDevTripInvitationUrl(value)).toEqual({ ...input, purpose: "PERSON_CLAIM" });
  expect(readDevTripInvitationUrl(shareTripInvitationUrl(input, undefined, undefined))).toBeNull();
  expect(readDevTripInvitationUrl(value + "&next=https%3A%2F%2Fexample.invalid")).toBeNull();
  expect(readDevTripInvitationUrl(value + "&token=duplicate")).toBeNull();
});

it("decodes a shorter DEV URL without changing the trip, invitation or token", async () => {
  const { compactDevTripInvitationUrl, readDevTripInvitationUrl, shareTripInvitationUrl } =
    await import("@/domain/trip/tripInvitationLink");
  const input = { tripId: randomUUID(), inviteId: randomUUID(), token: "synthetic-url-safe-token_123" };
  const full = shareTripInvitationUrl(input, "https://api-dev.xoery.art", "dev");
  const compact = compactDevTripInvitationUrl(full);
  const requestId = randomUUID();
  expect(compact).toMatch(/^https:\/\/api-dev\.xoery\.art\/j#1\./);
  expect(full.length - compact.length).toBeGreaterThanOrEqual(65);
  expect(readDevTripInvitationUrl(compact)).toEqual({ ...input, purpose: "PERSON_CLAIM" });
  expect(compactDevTripInvitationUrl(full + "%2B")).toBe(full + "%2B");
  for (const invalid of [
    compact.replace("#1.", "#2."), compact + "&next=x", compact + "\n",
    compact.replace("/j#", "/j?fake=1#"), compact.replace("api-dev.xoery.art", "example.invalid"),
  ]) expect(readDevTripInvitationUrl(invalid)).toBeNull();
  capture.mockClear().mockResolvedValueOnce({ requestId });
  vi.stubEnv("EXPO_PUBLIC_OTR_API_BASE_URL", "https://api-dev.xoery.art");
  vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "dev");
  expect(await redirectSystemPath({ path: compact, initial: true })).toBe(`/trip-invitations/link?requestId=${requestId}`);
  expect(capture).toHaveBeenCalledExactlyOnceWith({ ...input, purpose: "PERSON_CLAIM" });
});

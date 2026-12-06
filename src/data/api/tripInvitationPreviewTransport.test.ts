import { afterEach, expect, it, vi } from "vitest";
import { fetch as expoFetch } from "expo/fetch";
import { devTripInvitationOrigin, readDevTripInvitationUrl } from "@/domain/trip/tripInvitationLink";
import { readInvitationPreview } from "./tripInvitationPreviewTransport";

vi.mock("expo/fetch", () => ({ fetch: vi.fn() }));
const fetcher = vi.mocked(expoFetch);
const invite = { tripId: "cfc66cea-aed9-46e1-9c52-c6b18c4e51e9", inviteId: "e687f318-ce95-487a-8ea5-02ec779e0865", token: "synthetic + bearer", purpose: "PERSON_CLAIM" };
const response = (data: unknown, status = 200) => Response.json(data, { status }) as Awaited<ReturnType<typeof expoFetch>>;
const useDev = () => {
  vi.stubEnv("EXPO_PUBLIC_OTR_API_BASE_URL", devTripInvitationOrigin);
  vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "dev");
};
afterEach(() => { vi.unstubAllEnvs(); fetcher.mockReset(); });

it("sends the same invitation identity in a bounded POST to the Web preview with no user auth", async () => {
  useDev();
  fetcher.mockResolvedValueOnce(response({ status: "VALID", tripName: "Authorized trip" }));
  expect(await readInvitationPreview(invite, new AbortController().signal)).toEqual({ status: "VALID", tripName: "Authorized trip" });
  const [url, init] = fetcher.mock.calls[0];
  expect(url).toBe(`${devTripInvitationOrigin}/trip-invitations/preview`);
  expect(init).toMatchObject({ method: "POST", redirect: "error", credentials: "omit", headers: { Origin: devTripInvitationOrigin } });
  expect(readDevTripInvitationUrl(JSON.parse(String(init?.body)).link)).toEqual(invite);
});

it.each([
  [404, { status: "UNAVAILABLE" }, "UNAVAILABLE"],
  [404, { error: "route absent" }, "TEMPORARY"],
  [503, { status: "TEMPORARY" }, "TEMPORARY"],
  [200, { status: "EXPIRED" }, "EXPIRED"],
  [200, { status: "VALID", privateMemberId: "hidden" }, "TEMPORARY"],
])("keeps HTTP %i and preview authority distinct", async (status, body, expected) => {
  useDev();
  fetcher.mockResolvedValueOnce(response(body, status));
  await expect(readInvitationPreview(invite, new AbortController().signal)).resolves.toEqual({ status: expected });
});

it("does not forward a credential to an unapproved runtime origin", async () => {
  useDev();
  vi.stubEnv("EXPO_PUBLIC_OTR_API_BASE_URL", "https://example.com");
  await expect(readInvitationPreview(invite, new AbortController().signal)).resolves.toEqual({ status: "TEMPORARY" });
  expect(fetcher).not.toHaveBeenCalled();
});

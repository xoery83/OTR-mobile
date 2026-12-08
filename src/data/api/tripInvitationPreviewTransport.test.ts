import { afterEach, expect, it, vi } from "vitest";
import { fetch } from "expo/fetch";
import { readTripInvitationPreview } from "./tripInvitationPreviewTransport";
import { devTripInvitationOrigin, readDevTripInvitationUrl } from "@/domain/trip/tripInvitationLink";

vi.mock("expo/fetch", () => ({ fetch: vi.fn() }));
const request = { tripId: "8be843fe-350a-4fb7-b900-21880b51a526",
  inviteId: "a93dcd67-9381-43e6-9619-6886466212b3", token: "synthetic-bearer" };
const signal = new AbortController().signal;
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

it("keeps the existing Shared DEV request envelope without a transport flag", async () => {
  vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "");
  vi.stubEnv("EXPO_PUBLIC_OTR_API_BASE_URL", devTripInvitationOrigin);
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ status: "VALID", tripName: "Test" }) as never);
  await expect(readTripInvitationPreview(request, signal)).resolves.toEqual({ status: "VALID", tripName: "Test" });
  const [url, init] = vi.mocked(fetch).mock.calls[0];
  expect(url).toBe(`${devTripInvitationOrigin}/trip-invitations/preview`);
  expect(init).toMatchObject({ credentials: "omit", redirect: "error",
    headers: { Origin: devTripInvitationOrigin, "Content-Type": "application/json" } });
  expect(readDevTripInvitationUrl(JSON.parse(String(init?.body)).link)).toMatchObject(request);
});

it("keeps unavailable, expired, transient and unexpected private fields distinct", async () => {
  vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "dev");
  vi.stubEnv("EXPO_PUBLIC_OTR_API_BASE_URL", devTripInvitationOrigin);
  for (const [response, status] of [
    [new Response(null, { status: 503 }), "TEMPORARY"],
    [new Response(null, { status: 404 }), "UNAVAILABLE"],
    [Response.json({ status: "EXPIRED" }), "EXPIRED"],
    [Response.json({ status: "VALID", members: ["private"] }), "TEMPORARY"],
  ] as const) {
    vi.mocked(fetch).mockResolvedValueOnce(response as never);
    await expect(readTripInvitationPreview(request, signal)).resolves.toEqual({ status });
  }
});


it("previews on the configured HTTPS Beta API without a DEV transport or test flag", async () => {
  const base = "https://beta-api.example.test";
  vi.stubEnv("EXPO_PUBLIC_OTR_API_BASE_URL", base);
  vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "");
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ status: "VALID", tripName: "Test" }) as never);
  await expect(readTripInvitationPreview(request, signal)).resolves.toEqual({ status: "VALID", tripName: "Test" });
  const [url, init] = vi.mocked(fetch).mock.calls[0];
  expect(url).toBe(`${base}/trip-invitations/preview`);
  expect(init).toMatchObject({ credentials: "omit", redirect: "error",
    headers: { Origin: base, "Content-Type": "application/json" } });
  expect(JSON.parse(String(init?.body))).toEqual(request);
});

it("keeps the capability off cleartext remote connections", async () => {
  vi.stubEnv("EXPO_PUBLIC_OTR_API_BASE_URL", "http://beta-api.example.test");
  await expect(readTripInvitationPreview(request, signal)).resolves.toEqual({ status: "TEMPORARY" });
  expect(fetch).not.toHaveBeenCalled();
});

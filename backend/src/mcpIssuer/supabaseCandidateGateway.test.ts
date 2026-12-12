import { afterEach, expect, it, vi } from "vitest";
import { createSupabaseDevGateway, createSupabaseMcpCandidateGateway, createSupabaseMcpSharedDevGateway } from "../supabaseGateway";

const candidateOrigin = "https://supabase-isolated.example.invalid";
const productionOrigin = "https://supabase-production.example.invalid";
const devOrigin = "https://tuqigdxrvrerfewsxqgm.supabase.co";
const config = {
  url: candidateOrigin,
  publishableKey: "synthetic-publishable-key",
  secretKey: "synthetic-secret-key",
};
const pin = {
  approvedIsolatedAuthIssuer: candidateOrigin + "/auth/v1",
  protectedSupabaseOrigins: [productionOrigin],
};

afterEach(() => vi.unstubAllGlobals());

it("preserves the ordinary Shared DEV target and rejects any candidate target outside its approved pin", () => {
  expect(() => createSupabaseDevGateway(config)).toThrow(/approved Supabase Dev/);
  expect(() => createSupabaseDevGateway({ ...config, url: devOrigin })).not.toThrow();
  for (const url of [
    devOrigin, productionOrigin, "http://supabase-isolated.example.invalid",
    candidateOrigin + "/extra", candidateOrigin + "/a/..", candidateOrigin + "?key=1",
    candidateOrigin + "#other", "https://user@supabase-isolated.example.invalid",
  ]) {
    const inferredIssuer = new URL(url).origin + "/auth/v1";
    expect(() => createSupabaseMcpCandidateGateway({ ...config, url }, {
      ...pin, approvedIsolatedAuthIssuer: inferredIssuer,
    })).toThrow(/approved isolated Supabase origin/);
  }
  expect(() => createSupabaseMcpCandidateGateway(config, {
    ...pin, approvedIsolatedAuthIssuer: "https://different.example.invalid/auth/v1",
  })).toThrow(/approved isolated Supabase origin/);
});

it("uses the candidate's exact Supabase Auth URL and refuses redirects with credentials", async () => {
  const accountId = "a719b94c-fe7a-4881-af0a-8fd9d8499501";
  const request = vi.fn<typeof fetch>(async () => Response.json({
    id: accountId, is_anonymous: false, app_metadata: { provider: "email" },
  }));
  vi.stubGlobal("fetch", request);
  const gateway = createSupabaseMcpCandidateGateway(config, pin);
  expect(await gateway.validateAccessToken("synthetic-app-token")).toMatchObject({ id: accountId });
  expect(request).toHaveBeenCalledExactlyOnceWith(
    candidateOrigin + "/auth/v1/user",
    expect.objectContaining({ redirect: "error", method: "GET" }),
  );
});

it("qualifies candidate Trips PostgREST with one pinned zero-row request per check", async () => {
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response("unavailable", { status: 503 }))
    .mockResolvedValueOnce(Response.json({ unexpected: true }))
    .mockResolvedValueOnce(Response.json([{ id: "unexpected" }]))
    .mockRejectedValueOnce(new DOMException("transport aborted", "TimeoutError"))
    .mockResolvedValueOnce(Response.json([]));
  vi.stubGlobal("fetch", request);
  const gateway = createSupabaseMcpCandidateGateway(config, pin);

  for (let attempt = 0; attempt < 4; attempt++) {
    expect(await gateway.tripReadReady()).toBe(false);
    expect(request).toHaveBeenCalledTimes(attempt + 1);
  }
  expect(await gateway.tripReadReady()).toBe(true);
  expect(request).toHaveBeenCalledTimes(5);
  for (const [url, init] of request.mock.calls) {
    expect(String(url)).toBe(candidateOrigin + "/rest/v1/trips?select=id&limit=0");
    expect(init).toMatchObject({ redirect: "error", method: "GET", signal: expect.any(AbortSignal) });
    expect(init?.body).toBeUndefined();
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer " + config.secretKey);
  }
});

it("uses only the canonical Shared DEV gateway in the dedicated profile", async () => {
  const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json([]));
  vi.stubGlobal("fetch", request);
  const gateway = createSupabaseMcpSharedDevGateway({ ...config, url: devOrigin });
  expect(await gateway.tripReadReady()).toBe(true);
  expect(request).toHaveBeenCalledExactlyOnceWith(
    devOrigin + "/rest/v1/trips?select=id&limit=0",
    expect.objectContaining({ redirect: "error", method: "GET" }),
  );
  expect(() => createSupabaseMcpSharedDevGateway(config)).toThrow(/canonical Shared DEV/);
  expect(() => createSupabaseMcpSharedDevGateway({ ...config, url: devOrigin + "/x/.." }))
    .toThrow(/canonical Shared DEV/);
  expect(request).toHaveBeenCalledTimes(1);
});

import { afterEach, expect, it, vi } from "vitest";
import { createSupabaseDevGateway, createSupabaseMcpCandidateGateway } from "../supabaseGateway";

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

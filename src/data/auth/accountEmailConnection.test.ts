import { afterEach, expect, it, vi } from "vitest";
import { createCurrentEmailConnection } from "./accountEmailConnection";
import { advanceAccountGeneration } from "./accountGeneration";
import { readCurrentLoginMethods } from "./linkAppleAccount";

const fixture = vi.hoisted(() => ({ activeAccountId: "account-a" }));
vi.mock("./authRepository", () => ({
  requireAdoptedUserId: async () => fixture.activeAccountId,
  readAdoptedLocalSession: async () => ({
    accessToken: "active-test-session",
    identity: { userId: fixture.activeAccountId },
    signInMethod: "email",
  }),
  clearLocalSession: vi.fn(),
  readLocalSession: vi.fn(),
  writeLocalSession: vi.fn(),
}));
vi.mock("./appleSignIn", () => ({ createAppleSignInAdapter: vi.fn() }));
vi.mock("./googleSignIn", () => ({ createGoogleSignInAdapter: vi.fn() }));
vi.mock("./sessionAccessToken", () => ({
  sessionAccessToken: async () => ({ token: "active-test-session" }),
}));

function response() {
  return Response.json({
    id: "account-a",
    email: "old@example.test",
    identities: [{ provider: "google" }],
  });
}

function setup() {
  fixture.activeAccountId = "account-a";
  vi.stubEnv("EXPO_PUBLIC_OTR_DEV_SUPABASE_URL", "https://tuqigdxrvrerfewsxqgm.supabase.co");
  vi.stubEnv("EXPO_PUBLIC_OTR_DEV_SUPABASE_PUBLISHABLE_KEY", "fixture-public-key");
  return new AbortController();
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("never sends a request to change the address after the Account switches during the preflight read", async () => {
  const controller = setup();
  const fetch = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => {
    fixture.activeAccountId = "account-b";
    advanceAccountGeneration();
    return response();
  });
  vi.stubGlobal("fetch", fetch);
  const sheet = await createCurrentEmailConnection(controller.signal);
  await expect(sheet.request("new@example.test")).rejects.toThrow();
  expect(fetch).toHaveBeenCalledOnce();
  expect(fetch.mock.calls[0]?.[1]?.method).toBe("GET");
});

it("does not expose the old Account's response after the sheet closes", async () => {
  const controller = setup();
  const fetch = vi.fn(async () => {
    controller.abort();
    return response();
  });
  vi.stubGlobal("fetch", fetch);
  const sheet = await createCurrentEmailConnection(controller.signal);
  await expect(sheet.read()).rejects.toThrow();
  expect(fetch).toHaveBeenCalledOnce();
});

it("reports a verified Email OTP session independently of the linked OAuth identity", async () => {
  const controller = setup();
  vi.stubGlobal("fetch", vi.fn(async () => response()));
  await expect(readCurrentLoginMethods(controller.signal)).resolves.toEqual({
    methods: ["google"],
    currentMethod: "email",
  });
});

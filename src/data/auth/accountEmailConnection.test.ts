import { afterEach, expect, it, vi } from "vitest";
import { createCurrentEmailConnection } from "./accountEmailConnection";
import { advanceAccountGeneration } from "./accountGeneration";
import { readCurrentLoginMethods } from "./linkAppleAccount";

const fixture = vi.hoisted(() => ({
  activeAccountId: "account-a", signInMethod: "email" as "email" | "google" | "apple",
}));
vi.mock("./authRepository", () => ({
  requireAdoptedUserId: async () => fixture.activeAccountId,
  readAdoptedLocalSession: async () => ({
    accessToken: "active-test-session",
    identity: { userId: fixture.activeAccountId },
    signInMethod: fixture.signInMethod,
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
  fixture.signInMethod = "email";
  vi.stubEnv("EXPO_PUBLIC_OTR_DEV_SUPABASE_URL", "https://tuqigdxrvrerfewsxqgm.supabase.co");
  vi.stubEnv("EXPO_PUBLIC_OTR_DEV_SUPABASE_PUBLISHABLE_KEY", "fixture-public-key");
  return new AbortController();
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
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

it("reads Email OTP connection state with the React Native AbortSignal API", async () => {
  const controller = setup();
  Object.defineProperty(controller.signal, "throwIfAborted", { value: undefined });
  const fetch = vi.fn(async () => response());
  vi.stubGlobal("fetch", fetch);

  const sheet = await createCurrentEmailConnection(controller.signal);
  await expect(sheet.read()).resolves.toEqual({
    currentEmail: "old@example.test",
    pendingEmail: null,
    hasEmailIdentity: false,
    verifiedEmail: null,
  });
  expect(fetch).toHaveBeenCalledOnce();
  controller.abort();
  await expect(sheet.read()).rejects.toThrow();
  expect(fetch).toHaveBeenCalledOnce();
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

it.each([
  ["test@example.test", true, "test@example.test"],
  ["new@example.test", true, undefined],
  ["test@example.test", false, undefined],
])("only exposes a verified email login address owned by the active account", async (email, verified, emailAddress) => {
  const controller = setup();
  const fetch = vi.fn(async () => Response.json({
    id: "account-a", email: "test@example.test", new_email: "pending@example.test",
    identities: [
      { provider: "google", identity_data: { email: "google@example.test", email_verified: true } },
      { provider: "email", identity_data: { email, email_verified: verified } },
    ],
  }));
  vi.stubGlobal("fetch", fetch);
  const methods = await readCurrentLoginMethods(controller.signal);
  expect(methods.methods).toEqual(["google", "email"]);
  expect(methods.emailAddress).toBe(emailAddress);
  expect(fetch).toHaveBeenCalledOnce();
});

it.each([
  [[{ email: "signed-in@example.test", email_verified: true }], "signed-in@example.test"],
  [[{ email: "unverified@example.test", email_verified: false }], undefined],
  [[{ email: "first@example.test", email_verified: true }, { email: "second@example.test", email_verified: true }], undefined],
])("only uses a single verified identity for the current OAuth method", async (googleIdentities, expected) => {
  const controller = setup();
  fixture.signInMethod = "google";
  const fetch = vi.fn(async () => Response.json({
    id: "account-a", email: "primary@example.test",
    identities: [
      ...googleIdentities.map((identity_data) => ({ provider: "google", identity_data })),
      { provider: "apple", identity_data: { email: "apple@example.test", email_verified: true } },
    ],
  }));
  vi.stubGlobal("fetch", fetch);
  const result = await readCurrentLoginMethods(controller.signal);
  expect(result.currentMethodEmail).toBe(expected);
  expect(result.emailAddress).toBeUndefined();
  expect(fetch).toHaveBeenCalledOnce();
});

it("retries a timed-out Login Methods read once for the same Account", async () => {
  const controller = setup();
  vi.useFakeTimers();
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockImplementationOnce(() => new Promise<Response>(() => {}))
    .mockResolvedValueOnce(response());
  vi.stubGlobal("fetch", fetch);

  const result = expect(readCurrentLoginMethods(controller.signal)).resolves.toEqual({
    methods: ["google"], currentMethod: "email",
  });
  await vi.advanceTimersByTimeAsync(15_000);
  await result;
  expect(fetch).toHaveBeenCalledTimes(2);
  for (const [, request] of fetch.mock.calls) {
    expect(request?.method).toBe("GET");
    expect(new Headers(request?.headers).get("Authorization")).toBe("Bearer active-test-session");
  }
});

it("does not keep retrying an unavailable Login Methods read", async () => {
  const controller = setup();
  const fetch = vi.fn<typeof globalThis.fetch>().mockRejectedValue(new TypeError("network interrupted"));
  vi.stubGlobal("fetch", fetch);

  await expect(readCurrentLoginMethods(controller.signal)).rejects.toMatchObject({ kind: "network" });
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("does not retry a Login Methods service denial", async () => {
  const controller = setup();
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValue(Response.json({}, { status: 401 }));
  vi.stubGlobal("fetch", fetch);

  await expect(readCurrentLoginMethods(controller.signal)).rejects.toMatchObject({ status: 401 });
  expect(fetch).toHaveBeenCalledOnce();
});

it.each(["close", "switch"] as const)("does not retry Login Methods after %s", async (exit) => {
  const controller = setup();
  const fetch = vi.fn(async () => {
    if (exit === "close") controller.abort();
    else {
      fixture.activeAccountId = "account-b";
      advanceAccountGeneration();
    }
    throw new TypeError("network interrupted");
  });
  vi.stubGlobal("fetch", fetch);

  await expect(readCurrentLoginMethods(controller.signal)).rejects.toThrow();
  expect(fetch).toHaveBeenCalledOnce();
});

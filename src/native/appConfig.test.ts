import Module from "node:module";
import { z } from "zod";
import { createApiClient } from "../data/api/client";
import { requestSupabaseDevEmailOtp } from "../data/auth/devSupabaseAuth";
import { isGeneralAccountCloudSyncEnabled } from "../data/operations/transportMode";
import { afterEach, expect, it, vi } from "vitest";
import appConfig from "../../app.config";
import staticConfig from "../../app.json";
const nativeFetch = vi.hoisted(() => vi.fn<typeof fetch>());
vi.mock("expo/fetch", () => ({ fetch: nativeFetch }));

const variant = process.env.OTR_IOS_VARIANT;
afterEach(() => {
  vi.unstubAllEnvs();
  nativeFetch.mockReset();
  if (variant === undefined) delete process.env.OTR_IOS_VARIANT;
  else process.env.OTR_IOS_VARIANT = variant;
});
it("includes Apple native support in DEV without replacing its Google or app identity", () => {
  delete process.env.OTR_IOS_VARIANT;
  const config = { name: "OTR", slug: "otr", ios: { bundleIdentifier: "com.xoery.otrmobile" }, plugins: ["@react-native-google-signin/google-signin"] };
  const result = appConfig({ config } as Parameters<typeof appConfig>[0]);
  expect(result.ios?.bundleIdentifier).toBe(config.ios.bundleIdentifier);
  expect(result.ios?.usesAppleSignIn).toBe(true);
  expect(result.plugins).toContain("expo-apple-authentication");
  expect(result.plugins).toContain("@react-native-google-signin/google-signin");
  process.env.OTR_IOS_VARIANT = "production";
  const production = appConfig({ config } as Parameters<typeof appConfig>[0]);
  expect(production.ios?.bundleIdentifier).toBe("art.xoery.otr");
  expect(production.plugins).toEqual([
    "@react-native-google-signin/google-signin",
    "expo-apple-authentication",
  ]);
});

it("uses the iOS brand in both display name fields without changing the app scheme", () => {
  const { ios, scheme } = staticConfig.expo;
  expect(ios.infoPlist).toMatchObject({
    CFBundleName: "Trip.XO",
    CFBundleDisplayName: "Trip.XO",
  });
  expect(ios.bundleIdentifier).toBe("art.xoery.otr");
  expect(scheme).toBe("otrmobile");
});

const isolatedAuth = "https://auth-candidate.example.invalid";
const isolatedApi = "https://api-candidate.example.invalid";
const plugin = "https://chatgpt.com/plugins/plugins_0123456789abcdef0123456789abcdef";

function isolatedEnvironment() {
  for (const [key, value] of Object.entries({
    OTR_IOS_VARIANT: "mcp-isolated-qa",
    EAS_BUILD_PROFILE: "mcp-isolated-qa",
    OTR_BUILD_SOURCE_SHA: "a".repeat(40),
    OTR_MCP_ISOLATED_QA_AUTH_ORIGIN: isolatedAuth,
    OTR_MCP_ISOLATED_QA_API_ORIGIN: isolatedApi,
    OTR_MCP_ISOLATED_QA_PROTECTED_ORIGINS: "https://protected.example.invalid",
    OTR_PRIVATE_CHATGPT_PLUGIN_URL: plugin,
    EXPO_PUBLIC_OTR_MCP_ISOLATED_QA: "1",
    EXPO_PUBLIC_OTR_SYNC_TRANSPORT: "dev",
    EXPO_PUBLIC_OTR_DEV_SUPABASE_URL: isolatedAuth,
    EXPO_PUBLIC_OTR_DEV_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_isolated_fixture_0123456789",
    EXPO_PUBLIC_OTR_API_BASE_URL: isolatedApi,
  })) vi.stubEnv(key, value);
}

const candidate = () => appConfig({ config: staticConfig.expo } as unknown as Parameters<typeof appConfig>[0]);

it("embeds the approved internal pair and leaves the standard identity and QA profile intact", async () => {
  isolatedEnvironment();
  const result = candidate();
  expect(result.ios?.bundleIdentifier).toBe("art.xoery.otr.mcpqa");
  expect(result.scheme).toBe("tripxo-mcpqa");
  expect(result.platforms).toEqual(["ios"]);
  expect(result.android).toBeUndefined();
  expect(result.ios?.usesAppleSignIn).toBe(false);
  expect(result.ios?.entitlements).not.toHaveProperty("com.apple.developer.applesignin");
  expect(result.plugins).toContain("./plugins/withIsolatedQaNoAppleSignIn");
  expect(result.plugins?.flat()).not.toContain("expo-apple-authentication");
  expect(result.plugins?.flat()).not.toContain("@react-native-google-signin/google-signin");
  expect(result.ios).not.toHaveProperty("associatedDomains");
  expect(result.ios?.entitlements).not.toHaveProperty("com.apple.developer.associated-domains");
  expect(result.updates?.enabled).toBe(false);
  expect(result.extra).toMatchObject({
    isolatedNativeQa: {
      authOrigin: isolatedAuth,
      apiOrigin: isolatedApi,
      protectedOrigins: ["https://protected.example.invalid"],
      sourceSha: result.ios?.infoPlist?.OTRBuildCommit,
    },
    privateChatGptPluginUrl: plugin,
  });
  expect(JSON.stringify(result.extra)).not.toContain("sb_publishable_");
  const profiles = await import("../../eas.json");
  expect(profiles.build["mcp-isolated-qa"].extends).toBe("preview");
  expect(profiles.build.preview.distribution).toBe("internal");
  expect(profiles.build["apple-device-qa"].env.EXPO_PUBLIC_OTR_API_BASE_URL)
    .toBe("https://api-dev.xoery.art");
});

function sharedDevTestFlightEnvironment() {
  vi.stubEnv("EXPO_PUBLIC_OTR_TESTFLIGHT_SHARED_DEV", "1");
  vi.stubEnv("OTR_IOS_VARIANT", "production");
  vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "dev");
  vi.stubEnv("EXPO_PUBLIC_OTR_API_BASE_URL", "https://api-dev.xoery.art");
  vi.stubEnv("EXPO_PUBLIC_OTR_DEV_SUPABASE_URL", "https://tuqigdxrvrerfewsxqgm.supabase.co");
  vi.stubEnv("OTR_PRIVATE_CHATGPT_PLUGIN_URL", plugin);
  vi.stubEnv("OTR_TESTFLIGHT_BUILD_NUMBER", "1084");
  vi.stubEnv("OTR_BUILD_SOURCE_SHA", "a".repeat(40));
}

it("records the Shared DEV TestFlight build number and exact source SHA", () => {
  sharedDevTestFlightEnvironment();
  const app = candidate();
  expect(app.ios).toMatchObject({
    bundleIdentifier: "art.xoery.otr", appleTeamId: "3K49Z2Q5X7", buildNumber: "1084",
    usesAppleSignIn: true, infoPlist: { OTRBuildCommit: "a".repeat(40) },
  });
  expect(JSON.parse(JSON.stringify(app.extra))).not.toHaveProperty("privateChatGptPluginUrl");
});

it.each([
  ["OTR_BUILD_SOURCE_SHA", "abc123"],
  ["OTR_TESTFLIGHT_BUILD_NUMBER", "1084.1"],
  ["EXPO_PUBLIC_OTR_API_BASE_URL", "https://other.example.invalid"],
  ["EXPO_PUBLIC_OTR_DEV_SUPABASE_URL", "https://other.example.invalid"],
])("rejects invalid Shared DEV TestFlight configuration for %s", (key, value) => {
  sharedDevTestFlightEnvironment();
  vi.stubEnv(key, value);
  expect(candidate).toThrow("SHARED_DEV_TESTFLIGHT_BUILD_CONFIGURATION_INVALID");
});

const currentPrivatePlugin = "https://chatgpt.com/plugins/plugin_asdk_app_" + "a".repeat(32);

it("accepts the current private ChatGPT link only in the isolated signing profile", () => {
  isolatedEnvironment();
  vi.stubEnv("OTR_PRIVATE_CHATGPT_PLUGIN_URL", currentPrivatePlugin);
  expect(candidate().extra?.privateChatGptPluginUrl).toBe(currentPrivatePlugin);

  vi.unstubAllEnvs();
  vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "dev");
  vi.stubEnv("EXPO_PUBLIC_OTR_API_BASE_URL", "https://api-dev.xoery.art");
  vi.stubEnv("OTR_PRIVATE_CHATGPT_PLUGIN_URL", currentPrivatePlugin);
  expect(candidate().extra?.privateChatGptPluginUrl).toBeUndefined();
});

it.each([
  currentPrivatePlugin + "?address=other",
  currentPrivatePlugin + "#other",
  currentPrivatePlugin + "/",
  currentPrivatePlugin.replace("chatgpt.com", "chatgpt.com.example.invalid"),
])("rejects variations outside the exact isolated private plugin route", (url) => {
  isolatedEnvironment();
  vi.stubEnv("OTR_PRIVATE_CHATGPT_PLUGIN_URL", url);
  expect(candidate).toThrow("MCP_ISOLATED_QA_PLUGIN_URL_INVALID");
});

it("strips inherited Associated Domains from the isolated signing configuration", () => {
  isolatedEnvironment();
  const config = structuredClone(staticConfig.expo) as Parameters<typeof appConfig>[0]["config"];
  config.ios = {
    ...config.ios,
    associatedDomains: ["applinks:protected.example.invalid"],
    entitlements: { "com.apple.developer.associated-domains": ["applinks:protected.example.invalid"] },
  };
  const result = appConfig({ config } as Parameters<typeof appConfig>[0]);
  expect(result.ios).not.toHaveProperty("associatedDomains");
  expect(result.ios?.entitlements).not.toHaveProperty("com.apple.developer.associated-domains");
});

it.each([
  ["OTR_MCP_ISOLATED_QA_API_ORIGIN", undefined],
  ["OTR_MCP_ISOLATED_QA_AUTH_ORIGIN", undefined],
  ["OTR_MCP_ISOLATED_QA_PROTECTED_ORIGINS", undefined],
  ["OTR_MCP_ISOLATED_QA_PROTECTED_ORIGINS", "http://protected.example.invalid"],
  ["EAS_BUILD_PLATFORM", "android"],
  ["EXPO_PUBLIC_OTR_API_BASE_URL", "https://api-dev.xoery.art"],
  ["EXPO_PUBLIC_OTR_DEV_SUPABASE_URL", "https://other.example.invalid"],
  ["EXPO_PUBLIC_OTR_DEV_SUPABASE_PUBLISHABLE_KEY", "sb_secret_fixture_0123456789"],
  ["EXPO_PUBLIC_OTR_MCP_ISOLATED_QA", undefined],
  ["EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "fake"],
  ["OTR_BUILD_SOURCE_SHA", "abc123"],
  ["EAS_BUILD_PROFILE", "production"],
  ["OTR_PRIVATE_CHATGPT_PLUGIN_URL", "https://foreign.example.invalid"],
  ["OTR_IOS_VARIANT", "production"],
])("rejects an invalid isolated configuration for %s", (key, value) => {
  isolatedEnvironment();
  vi.stubEnv(key, value);
  expect(candidate).toThrow();
});

it.each([
  "https://api-dev.xoery.art",
  "https://tuqigdxrvrerfewsxqgm.supabase.co",
  "https://protected.example.invalid:8443",
])("rejects a protected host for either slot even when both build pins agree: %s", (origin) => {
  isolatedEnvironment();
  vi.stubEnv("OTR_MCP_ISOLATED_QA_API_ORIGIN", origin);
  vi.stubEnv("EXPO_PUBLIC_OTR_API_BASE_URL", origin);
  expect(candidate).toThrow("MCP_ISOLATED_QA_CONFIGURATION_MISMATCH");

  isolatedEnvironment();
  vi.stubEnv("OTR_MCP_ISOLATED_QA_AUTH_ORIGIN", origin);
  vi.stubEnv("EXPO_PUBLIC_OTR_DEV_SUPABASE_URL", origin);
  expect(candidate).toThrow("MCP_ISOLATED_QA_CONFIGURATION_MISMATCH");
});

it("pins Email OTP and Reader requests to the isolated pair and releases only its sync gate", async () => {
  isolatedEnvironment();
  const app = candidate();
  const modules = Module as unknown as { _load(request: string, ...args: unknown[]): unknown };
  const original = modules._load;
  const platform = { OS: "ios" };
  const load = vi.spyOn(modules, "_load").mockImplementation((request, ...args) => {
    if (request === "expo-constants") return { default: { expoConfig: app } };
    if (request === "react-native") return { Platform: platform };
    return original.call(modules, request, ...args);
  });
  try {
    const unsafeFetch = vi.fn<typeof fetch>();
    nativeFetch.mockResolvedValueOnce(Response.json({}));
    await requestSupabaseDevEmailOtp("qa@example.invalid", { fetchImplementation: unsafeFetch });
    expect(nativeFetch).toHaveBeenNthCalledWith(1,
      new URL(isolatedAuth + "/auth/v1/otp"),
      expect.objectContaining({ redirect: "error", credentials: "omit" }),
    );
    nativeFetch.mockResolvedValueOnce(Response.json({ state: "UNKNOWN" }));
    const afterFetch = vi.fn();
    expect(() => createApiClient({ fetchImplementation: unsafeFetch }))
      .toThrow("MCP_ISOLATED_QA_FETCH_OVERRIDE_FORBIDDEN");
    const reader = createApiClient({
      wrapFetch: (send) => async (url, init) => {
        const response = await send(url, init);
        afterFetch(response);
        return response;
      },
    });
    await expect(reader.get("/mcp/connections", z.object({ state: z.string() })))
      .resolves.toEqual({ state: "UNKNOWN" });
    expect(nativeFetch).toHaveBeenNthCalledWith(2,
      new URL(isolatedApi + "/mcp/connections"),
      expect.objectContaining({ redirect: "error", credentials: "omit" }),
    );
    await expect(reader.get("@foreign.example.invalid/mcp/connections", z.unknown())).rejects.toThrow();
    expect(unsafeFetch).not.toHaveBeenCalled();
    expect(isGeneralAccountCloudSyncEnabled()).toBe(true);
    expect(() => createApiClient({ baseUrl: "https://api-dev.xoery.art" }))
      .toThrow("MCP_ISOLATED_QA_API_ORIGIN_MISMATCH");
    await expect(requestSupabaseDevEmailOtp("qa@example.invalid", {
      url: "https://tuqigdxrvrerfewsxqgm.supabase.co",
      fetchImplementation: unsafeFetch,
    })).rejects.toThrow();
    expect(nativeFetch).toHaveBeenCalledTimes(2);
    expect(afterFetch).toHaveBeenCalledTimes(1);

    platform.OS = "android";
    expect(isGeneralAccountCloudSyncEnabled()).toBe(false);
    expect(() => createApiClient()).toThrow("MCP_ISOLATED_QA_BUILD_REQUIRED");
    platform.OS = "ios";
    app.ios!.bundleIdentifier = "art.xoery.otr";
    expect(isGeneralAccountCloudSyncEnabled()).toBe(false);
    expect(() => createApiClient()).toThrow("MCP_ISOLATED_QA_BUILD_REQUIRED");
  } finally {
    load.mockRestore();
  }
});

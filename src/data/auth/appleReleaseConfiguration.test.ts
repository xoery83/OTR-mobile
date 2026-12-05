import { afterEach, expect, it, vi } from "vitest";
import appConfig from "../../../app.config";
import base from "../../../app.json";
import eas from "../../../eas.json";

afterEach(() => vi.unstubAllEnvs());
it("keeps the DEV sign-in transport out of the production build profile", () => {
  expect(eas.build["apple-device-qa"].env).toMatchObject({
    EXPO_PUBLIC_OTR_SYNC_TRANSPORT: "dev",
    EXPO_PUBLIC_OTR_DEV_SUPABASE_URL: "https://tuqigdxrvrerfewsxqgm.supabase.co",
  });
  expect(eas.build.production.env).not.toHaveProperty(
    "EXPO_PUBLIC_OTR_SYNC_TRANSPORT",
  );
});
it("adds Apple to DEV while preserving its existing identity and Google config", () => {
  vi.stubEnv("OTR_IOS_VARIANT", "");
  const result = appConfig({ config: base.expo } as never);
  expect(result.ios).toMatchObject({ ...base.expo.ios, usesAppleSignIn: true });
  expect(result.plugins).toContain("expo-apple-authentication");
  expect(result.plugins).toEqual(expect.arrayContaining(base.expo.plugins));
});
it("isolates the production Bundle ID and Team without mutating the QA config", () => {
  vi.stubEnv("OTR_IOS_VARIANT", "production");
  const qa = {
    ...base.expo,
    ios: { ...base.expo.ios, bundleIdentifier: "com.xoery.otrmobile", appleTeamId: "U9D5C58Z94" },
  };
  const config = appConfig({ config: qa } as never);
  expect(config.ios).toMatchObject({
    bundleIdentifier: "art.xoery.otr",
    appleTeamId: "3K49Z2Q5X7",
    usesAppleSignIn: true,
  });
  expect(config.plugins).toContain("expo-apple-authentication");
  const google = qa.plugins.find(
    (plugin) => Array.isArray(plugin) && plugin[0] === "@react-native-google-signin/google-signin",
  );
  expect(google).toBeDefined();
  expect(config.plugins).toContainEqual(google);
  expect(qa.ios.bundleIdentifier).toBe("com.xoery.otrmobile");
  expect(qa.ios.appleTeamId).toBe("U9D5C58Z94");
});

import type { ConfigContext, ExpoConfig } from "expo/config";
import devTripInvitation from "./src/domain/trip/devTripInvitation.json";
import {
  isolatedNativeQaBundle,
  isolatedNativeQaScheme,
  isolatedNativeQaVariant,
  requireIsolatedNativeQaPublicKey,
  validateIsolatedNativeQa,
} from "./src/data/operations/isolatedNativeQa";

export default function appConfig({ config }: ConfigContext): ExpoConfig {
  const apiBase = process.env.EXPO_PUBLIC_OTR_API_BASE_URL;
  const sourceSha = process.env.OTR_BUILD_SOURCE_SHA;
  const isolatedBuild = process.env.OTR_IOS_VARIANT === isolatedNativeQaVariant;
  const marker = process.env.EXPO_PUBLIC_OTR_MCP_ISOLATED_QA;
  const easProfile = process.env.EAS_BUILD_PROFILE;
  if (
    isolatedBuild !== (marker === "1") ||
    (!isolatedBuild && marker !== undefined) ||
    (easProfile === isolatedNativeQaVariant && !isolatedBuild) ||
    (isolatedBuild && easProfile && easProfile !== isolatedNativeQaVariant)
  )
    throw Error("MCP_ISOLATED_QA_BUILD_REQUIRED");
  const buildPlatform = process.env.EAS_BUILD_PLATFORM ?? process.env.EXPO_OS;
  if (isolatedBuild && buildPlatform && buildPlatform !== "ios")
    throw Error("MCP_ISOLATED_QA_IOS_REQUIRED");

  const isolatedNativeQa = isolatedBuild
    ? validateIsolatedNativeQa({
      authOrigin: process.env.OTR_MCP_ISOLATED_QA_AUTH_ORIGIN,
      apiOrigin: process.env.OTR_MCP_ISOLATED_QA_API_ORIGIN,
      protectedOrigins: process.env.OTR_MCP_ISOLATED_QA_PROTECTED_ORIGINS?.split(",").map((value: string) => value.trim()),
      sourceSha,
    }, {
      authOrigin: process.env.EXPO_PUBLIC_OTR_DEV_SUPABASE_URL,
      apiOrigin: apiBase,
      sourceSha,
      transport: process.env.EXPO_PUBLIC_OTR_SYNC_TRANSPORT,
    })
    : undefined;
  if (isolatedNativeQa) {
    requireIsolatedNativeQaPublicKey(process.env.EXPO_PUBLIC_OTR_DEV_SUPABASE_PUBLISHABLE_KEY);
  }

  const ios = {
    ...config.ios,
    ...(process.env.OTR_IOS_VARIANT === "production"
      ? { bundleIdentifier: "art.xoery.otr", appleTeamId: "3K49Z2Q5X7" }
      : {}),
    ...(isolatedNativeQa ? { bundleIdentifier: isolatedNativeQaBundle } : {}),
  };
  const inviteOrigin = `https://${devTripInvitation.host}`;
  const sharedDevTestFlight = process.env.EXPO_PUBLIC_OTR_TESTFLIGHT_SHARED_DEV === "1";
  const testFlightBuildNumber = process.env.OTR_TESTFLIGHT_BUILD_NUMBER;
  if (sharedDevTestFlight && (
    isolatedBuild ||
    process.env.EXPO_PUBLIC_OTR_SYNC_TRANSPORT !== "dev" ||
    apiBase !== inviteOrigin ||
    process.env.EXPO_PUBLIC_OTR_DEV_SUPABASE_URL !== "https://tuqigdxrvrerfewsxqgm.supabase.co" ||
    ios.bundleIdentifier !== devTripInvitation.bundleId ||
    ios.appleTeamId !== devTripInvitation.teamId ||
    !sourceSha || !/^[a-f0-9]{40}$/.test(sourceSha) ||
    !testFlightBuildNumber || !/^[1-9][0-9]*$/.test(testFlightBuildNumber)
  )) {
    throw Error("SHARED_DEV_TESTFLIGHT_BUILD_CONFIGURATION_INVALID");
  }
  const privatePlugin = process.env.OTR_PRIVATE_CHATGPT_PLUGIN_URL;
  const validPrivatePlugin = privatePlugin && (
    /^https:\/\/chatgpt\.com\/plugins\/plugins_[a-f0-9]{32}$/.test(privatePlugin) ||
    (isolatedNativeQa && /^https:\/\/chatgpt\.com\/plugins\/plugin_asdk_app_[a-f0-9]{32}$/.test(privatePlugin))
  );
  if (isolatedNativeQa && privatePlugin && !validPrivatePlugin)
    throw Error("MCP_ISOLATED_QA_PLUGIN_URL_INVALID");
  const privateChatGptPluginUrl =
    process.env.EXPO_PUBLIC_OTR_SYNC_TRANSPORT === "dev" &&
    (isolatedNativeQa || apiBase === inviteOrigin || apiBase === `${inviteOrigin}/`) &&
    validPrivatePlugin && !sharedDevTestFlight ? privatePlugin : undefined;
  if (ios.bundleIdentifier === devTripInvitation.bundleId && ios.appleTeamId === devTripInvitation.teamId &&
      process.env.EXPO_PUBLIC_OTR_SYNC_TRANSPORT === "dev" &&
      (apiBase === inviteOrigin || apiBase === `${inviteOrigin}/`)) {
    ios.associatedDomains = [
      ...new Set([...(ios.associatedDomains ?? []), `applinks:${devTripInvitation.host}`]),
    ];
  }
  const appleSignIn = "expo-apple-authentication";
  const googleSignIn = "@react-native-google-signin/google-signin";
  const plugins = (config.plugins ?? []).filter((plugin) => {
    const name = Array.isArray(plugin) ? plugin[0] : plugin;
    return name !== appleSignIn && (!isolatedNativeQa || name !== googleSignIn);
  });
  const entitlements = { ...ios.entitlements };
  if (isolatedNativeQa) {
    // Expo generates the signing entitlement even when the configured list is empty.
    delete ios.associatedDomains;
    delete entitlements["com.apple.developer.associated-domains"];
    delete entitlements["com.apple.developer.applesignin"];
  }

  return {
    ...config,
    ...(isolatedNativeQa ? {
      platforms: ["ios"],
      android: undefined,
      scheme: isolatedNativeQaScheme,
      updates: { ...config.updates, enabled: false },
    } : {}),
    extra: { ...config.extra, privateChatGptPluginUrl, isolatedNativeQa },
    ios: {
      ...ios,
      usesAppleSignIn: !isolatedNativeQa,
      ...(sharedDevTestFlight ? { buildNumber: testFlightBuildNumber } : {}),
      ...(isolatedNativeQa ? { entitlements } : {}),
      infoPlist: {
        ...config.ios?.infoPlist,
        ...(sourceSha ? { OTRBuildCommit: sourceSha } : {}),
      },
    },
    plugins: [...plugins, isolatedNativeQa ? "./plugins/withIsolatedQaNoAppleSignIn" : appleSignIn],
  } as ExpoConfig;
}

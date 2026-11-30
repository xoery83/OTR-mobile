import type { ConfigContext, ExpoConfig } from "expo/config";
import devTripInvitation from "./src/domain/trip/devTripInvitation.json";

export default function appConfig({ config }: ConfigContext): ExpoConfig {
  const ios = {
    ...config.ios,
    ...(process.env.OTR_IOS_VARIANT === "production"
      ? { bundleIdentifier: "art.xoery.otr", appleTeamId: "3K49Z2Q5X7" }
      : {}),
  };
  const inviteOrigin = `https://${devTripInvitation.host}`;
  const apiBase = process.env.EXPO_PUBLIC_OTR_API_BASE_URL;
  if (ios.bundleIdentifier === devTripInvitation.bundleId && ios.appleTeamId === devTripInvitation.teamId &&
      process.env.EXPO_PUBLIC_OTR_SYNC_TRANSPORT === "dev" &&
      (apiBase === inviteOrigin || apiBase === `${inviteOrigin}/`)) {
    ios.associatedDomains = [
      ...new Set([...(ios.associatedDomains ?? []), `applinks:${devTripInvitation.host}`]),
    ];
  }
  return {
    ...config,
    ios: {
      ...ios,
      usesAppleSignIn: true,
      infoPlist: {
        ...config.ios?.infoPlist,
        ...(process.env.OTR_BUILD_SOURCE_SHA
          ? { OTRBuildCommit: process.env.OTR_BUILD_SOURCE_SHA }
          : {}),
      },
    },
    plugins: [
      ...(config.plugins ?? []).filter(
        (plugin) =>
          (Array.isArray(plugin) ? plugin[0] : plugin) !== "expo-apple-authentication",
      ),
      "expo-apple-authentication",
    ],
  } as ExpoConfig;
}

import type { ConfigContext, ExpoConfig } from "expo/config";
import { devTripInvitationHost, isDevTripInvitationEnvironment } from "./src/domain/trip/tripInvitationLink";

export default function appConfig({ config }: ConfigContext): ExpoConfig {
  const ios = {
    ...config.ios,
    ...(process.env.OTR_IOS_VARIANT === "production"
      ? { bundleIdentifier: "art.xoery.otr", appleTeamId: "3K49Z2Q5X7" }
      : {}),
  };
  if (ios.bundleIdentifier === "art.xoery.otr" && ios.appleTeamId === "3K49Z2Q5X7" &&
      isDevTripInvitationEnvironment(process.env.EXPO_PUBLIC_OTR_API_BASE_URL, process.env.EXPO_PUBLIC_OTR_SYNC_TRANSPORT)) {
    ios.associatedDomains = [
      ...new Set([...(ios.associatedDomains ?? []), `applinks:${devTripInvitationHost}`]),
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

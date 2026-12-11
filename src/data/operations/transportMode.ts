import { z } from "zod";
import { readIsolatedNativeQa } from "./isolatedNativeQa";
const transportModeSchema = z.enum(["fake", "dev"]);
export function getSyncTransportMode() {
  return transportModeSchema.parse(process.env.EXPO_PUBLIC_OTR_SYNC_TRANSPORT ?? "fake");
}

export function isDevSyncTransport() {
  return process.env.EXPO_PUBLIC_OTR_SYNC_TRANSPORT === "dev";
}

// An explicit replay scope stays isolated even when expired or malformed.
export function hasNativeTripQaScope() {
  return Boolean(process.env.EXPO_PUBLIC_OTR_NATIVE_QA_SCOPE);
}

export function isGeneralAccountCloudSyncEnabled() {
  if (hasNativeTripQaScope() || !isDevSyncTransport()) return false;
  try {
    const origin = readIsolatedNativeQa()?.apiOrigin ?? "https://api-dev.xoery.art";
    return process.env.EXPO_PUBLIC_OTR_API_BASE_URL === origin;
  } catch {
    return false;
  }
}

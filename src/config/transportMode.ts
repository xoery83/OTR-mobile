export function isDevSyncTransport() {
  return process.env.EXPO_PUBLIC_OTR_SYNC_TRANSPORT === "dev";
}

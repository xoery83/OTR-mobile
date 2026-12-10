import { isGeneralAccountCloudSyncEnabled } from "@/data/operations/transportMode";

type Stage = "SYNC_REQUEST" | "SYNC_RESPONSE" | "SQLITE_COMMIT";
type LedgerStage = "READ_START" | "READ_RESPONSE" | "CACHE_INSTALLED" | "DETAIL_STATE_COMMITTED";
const events: { stage: Stage; at: number; revision?: number }[] = [];
const ledgerEvents: { stage: LedgerStage; at: number; monotonicMs: number; revision?: number; changes?: number }[] = [];

export function recordQaMetadataTiming(tripId: string, stage: Stage, revision?: number) {
  if (tripId !== process.env.EXPO_PUBLIC_OTR_QA_METADATA_TIMING_TRIP) return;
  writeTiming("otr-qa-metadata-timing.json", events, {
    stage,
    at: Date.now(),
    ...(revision !== undefined ? { revision } : {}),
  });
}

export function recordQaLedgerTiming(
  tripId: string,
  stage: LedgerStage,
  details?: { revision?: number; changes?: number },
) {
  if (!isGeneralAccountCloudSyncEnabled() ||
      tripId !== process.env.EXPO_PUBLIC_OTR_QA_LEDGER_TIMING_TRIP) return;
  const { revision, changes } = details ?? {};
  writeTiming("otr-qa-ledger-timing.json", ledgerEvents, {
    stage,
    at: Date.now(),
    monotonicMs: performance.now(),
    ...(Number.isSafeInteger(revision) ? { revision } : {}),
    ...(Number.isSafeInteger(changes) ? { changes } : {}),
  });
}

function writeTiming<T>(filename: string, buffer: T[], event: T) {
  try {
    /* eslint-disable @typescript-eslint/no-require-imports */
    const { File, Paths } = require("expo-file-system") as typeof import("expo-file-system");
    /* eslint-enable @typescript-eslint/no-require-imports */
    const file = new File(Paths.document, filename);
    buffer.push(event);
    if (buffer.length > 72) buffer.shift();
    if (!file.exists) file.create({ overwrite: false });
    file.write(JSON.stringify(buffer));
  } catch {
    // Device diagnostics cannot stop synchronization.
  }
}

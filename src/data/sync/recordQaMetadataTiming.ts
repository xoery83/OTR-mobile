import { isGeneralAccountCloudSyncEnabled } from "@/data/operations/transportMode";

type Stage = "SYNC_REQUEST" | "SYNC_RESPONSE" | "SQLITE_COMMIT";
type ReadStage = "READ_START" | "READ_RESPONSE" | "CACHE_INSTALLED" |
  "CACHE_SETTLED" | "DETAIL_STATE_COMMITTED";
type ReadEvent = { stage: ReadStage; at: number; monotonicMs: number; revision?: number; changes?: number };
const events: { stage: Stage; at: number; revision?: number }[] = [];
const ledgerEvents: ReadEvent[] = [];
const coreEvents: ReadEvent[] = [];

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
  stage: ReadStage,
  details?: { revision?: number; changes?: number },
) {
  if (!isGeneralAccountCloudSyncEnabled() ||
      tripId !== process.env.EXPO_PUBLIC_OTR_QA_LEDGER_TIMING_TRIP) return;
  writeReadTiming("otr-qa-ledger-timing.json", ledgerEvents, stage, details);
}

export function recordQaCoreTiming(
  tripId: string,
  stage: ReadStage,
  details?: { revision?: number; changes?: number },
) {
  if (!isGeneralAccountCloudSyncEnabled() ||
      tripId !== process.env.EXPO_PUBLIC_OTR_QA_CORE_TIMING_TRIP) return;
  writeReadTiming("otr-qa-core-timing.json", coreEvents, stage, details);
}

function writeReadTiming(
  filename: string,
  buffer: ReadEvent[],
  stage: ReadStage,
  details?: { revision?: number; changes?: number },
) {
  const { revision, changes } = details ?? {};
  writeTiming(filename, buffer, {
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

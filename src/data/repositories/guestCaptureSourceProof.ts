import type { SubmissionRequest } from "@/domain/capture/captureSubmission";
import {
  captureHandoffJson,
  validateGuestCaptureHandoff,
} from "@/domain/capture/guestCaptureHandoff";
import { getSchemaVersion } from "../db/migrationRunner";
import { createCaptureSubmissionTransactionStore } from "./captureSubmissionRepository";
import {
  createLocalCaptureTransactionStore,
  type LocalCaptureDatabase,
  type LocalCaptureDependencies,
} from "./localCaptureInboxRepository";

const recoveryTables = [
  ["intelligence_continuations", "import_id", "batchIds"],
  ["capture_batch_assessment_observations", "batch_id", "batchIds"],
  ["updates_capture_intake", "batch_id", "batchIds"],
  ["local_capture_source_bindings", "capture_id", "captureIds"],
  ["capture_pdf_source_handoffs", "capture_id", "captureIds"],
  ["capture_flight_native_preparations", "capture_id", "captureIds"],
  ["capture_processing_events", "input_id", "inputIds"],
  ["capture_local_interpretation_results", "input_id", "inputIds"],
  ["capture_local_interpretation_events", "input_id", "inputIds"],
  ["capture_photo_import_decisions", "input_id", "inputIds"],
] as const;

// The source is a dedicated Guest store. On the shared target, inspect only
// the adopting Account and mapped records, including replays after a lost ACK.
export async function hasGuestCaptureRecoveryRows(
  database: Pick<LocalCaptureDatabase, "getFirstAsync">,
  scope?: {
    accountId: string;
    batchIds: string[];
    captureIds: string[];
    inputIds: string[];
  },
) {
  for (const [table, column, key] of recoveryTables) {
    if (!scope) {
      if (await database.getFirstAsync(`SELECT 1 FROM ${table} LIMIT 1`)) return true;
    } else if (
      scope[key].length &&
      (await database.getFirstAsync(
        `SELECT 1 FROM ${table} WHERE account_id=? AND ${column} IN (SELECT value FROM json_each(?)) LIMIT 1`,
        scope.accountId,
        JSON.stringify(scope[key]),
      ))
    ) {
      return true;
    }
  }
  return false;
}

// Runs against the frozen Guest SQLite handle. Whole-workspace and external-file
// census, receipt and destination authority remain with their existing owners.
export async function verifyFrozenGuestCaptureSource(
  database: LocalCaptureDatabase,
  storage: LocalCaptureDependencies,
  manifest: unknown,
  source: Readonly<{
    accountId: string;
    generation: number;
    assertFrozen(): Promise<void>;
    readSubmissionIntent(batch: SubmissionRequest): Promise<unknown | null>;
  }>,
) {
  await source.assertFrozen();
  const m = await validateGuestCaptureHandoff(manifest, storage.sha256);
  if (
    source.accountId !== m.sourceGuestLocalId ||
    source.generation !== m.sourceGeneration
  )
    throw Error("GUEST_CAPTURE_SOURCE_SCOPE");
  const same = (a: unknown, b: unknown) =>
    captureHandoffJson(a) === captureHandoffJson(b);
  const fail = () => {
    throw Error("GUEST_CAPTURE_SOURCE_COVERAGE");
  };
  const captures = createLocalCaptureTransactionStore(database, storage);
  const submissions = createCaptureSubmissionTransactionStore(database, storage);
  await database.withTransactionAsync(async () => {
    await source.assertFrozen();
    if ((await getSchemaVersion(database)) !== m.sourceSqliteVersion) fail();
    const { accountId, generation } = source;
    const [payloadRows, captureRows, batchRows, inputRows] = await Promise.all([
      database.getAllAsync<{ id: string; account_id: string }>(
        "SELECT id,account_id FROM local_capture_payloads",
      ),
      database.getAllAsync<{ id: string; account_id: string }>(
        "SELECT id,account_id FROM local_capture_inbox",
      ),
      database.getAllAsync<{ id: string; account_id: string }>(
        "SELECT job_id AS id,account_id FROM capture_submission_batches",
      ),
      database.getAllAsync<{ id: string; account_id: string }>(
        "SELECT input_id AS id,account_id FROM capture_submission_inputs",
      ),
    ]);
    for (const [rows, ids] of [
      [payloadRows, m.payloads.map((p) => p.sourcePayloadId)],
      [captureRows, m.captures.map((c) => c.source.id)],
      [batchRows, m.batches.map((b) => b.source.jobId)],
      [inputRows, m.inputs.map((i) => i.source.id)],
    ] as const) {
      if (
        rows.some((row) => row.account_id !== accountId) ||
        !same(rows.map((row) => row.id).sort(), ids.sort())
      )
        fail();
    }
    if (await hasGuestCaptureRecoveryRows(database))
      throw Error("GUEST_CAPTURE_SOURCE_RECOVERY_REQUIRED");
    for (const { source: capture } of m.captures) {
      if (!same((await captures.load(accountId, capture.id)).capture, capture)) fail();
    }
    for (const { source: batch } of m.batches) {
      if ((await source.readSubmissionIntent(batch)) !== null)
        throw Error("GUEST_CAPTURE_SOURCE_RECOVERY_REQUIRED");
      const actual = await submissions.load(
        { accountId, generation, tripId: "" },
        batch.jobId,
      );
      const withSortedEdges = <T extends { continuedIn: readonly { inputId: string }[] }>(
        input: T,
      ) => ({
        ...input,
        continuedIn: [...input.continuedIn].sort((a, b) =>
          a.inputId.localeCompare(b.inputId),
        ),
      });
      const expected = m.inputs
        .filter((i) => i.sourceBatchId === batch.batchId)
        .map(({ source: input }) => withSortedEdges(input))
        .sort((a, b) => a.ordinal - b.ordinal);
      if (
        !same(actual.batch, batch) ||
        !same(actual.inputs.map(withSortedEdges), expected)
      )
        fail();
    }
    await source.assertFrozen();
  });
  await source.assertFrozen();
}

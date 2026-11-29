// Test-only disk/SQLite composition. Publication and complete-census authority are synthetic.
import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { serializeDatabaseTransactions } from "../../db/databaseConnection";
import type { LocalCaptureDatabase } from "../../repositories/localCaptureInboxRepository";
import type { GuestRecoveryFiles } from "../guestAdoptionRecovery";
import { captureAccountRequestContext } from "../accountRequestContext";
import { createGuestCaptureAdoptionRecovery } from "../guestCaptureAdoptionRecovery";
import { readGuestCapturePreparation } from "../guestCapturePartition";

export type RecoveryCase = {
  sourcePath: string; targetPath: string; checkpointRoot: string;
  sourceGeneration: number; preparation: unknown; receipt: unknown; status: unknown; planSha256: string;
};
export async function openGuestCaptureRecoveryCase(data: RecoveryCase, options: {
  failAtWrite?: number; failCompletion?: "BEFORE" | "AFTER"; accountId?: string;
  corruptSource?: boolean;
  sourceForeignOwner?: boolean;
  sourceIntent?: { jobId: string; operationId: string; status: "UNKNOWN" | "PENDING" };
  loseCommitResponse?: boolean;
  onPublication?: () => Promise<void>;
} = {}) {
  const original = await readGuestCapturePreparation(data.preparation);
  if (options.accountId && options.accountId !== original.preparation.targetAccountId)
    throw Error("GUEST_CAPTURE_RECOVERY_TARGET_MISMATCH");
  const target = new DatabaseSync(data.targetPath), source = new DatabaseSync(data.sourcePath);
  target.exec("PRAGMA foreign_keys=ON"); source.exec("PRAGMA query_only=ON");
  const hash = async (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
  let accountId = options.accountId ?? original.preparation.targetAccountId;
  let writes = 0, checkpointWrites = 0, publicationReads = 0, sourceReads = 0;
  const database: LocalCaptureDatabase = serializeDatabaseTransactions({
    async getFirstAsync<T>(sql: string, ...args: unknown[]) { return (target.prepare(sql).get(...args as never[]) ?? null) as T | null; },
    async getAllAsync<T>(sql: string, ...args: unknown[]) { return target.prepare(sql).all(...args as never[]) as T[]; },
    async runAsync(sql: string, ...args: unknown[]) {
      if (++writes === options.failAtWrite) throw Error("INJECTED_TARGET_WRITE_FAILURE");
      const result = target.prepare(sql).run(...args as never[]);
      return { changes: Number(result.changes), lastInsertRowId: Number(result.lastInsertRowid) };
    },
    async withTransactionAsync(work: () => Promise<void>) {
      target.exec("BEGIN");
      try { await work(); }
      catch (error) { target.exec("ROLLBACK"); throw error; }
      target.exec("COMMIT");
      if (options.loseCommitResponse) throw Error("INJECTED_COMMIT_RESPONSE_LOST");
    },
  });
  const sourceDatabase: LocalCaptureDatabase = {
    async getFirstAsync<T>(sql: string, ...args: unknown[]) { return (source.prepare(sql).get(...args as never[]) ?? null) as T | null; },
    async getAllAsync<T>(sql: string, ...args: unknown[]) { return source.prepare(sql).all(...args as never[]) as T[]; },
    async runAsync() { throw Error("SOURCE_READ_ONLY"); },
    async withTransactionAsync(work) {
      source.exec("BEGIN");
      try { await work(); }
      finally { source.exec("ROLLBACK"); }
    },
  };
  const storage = { sha256: hash, newId: () => { throw Error("NO_NEW_IDS"); }, now: () => { throw Error("NO_NEW_CLOCK"); } };
  const files: GuestRecoveryFiles = {
    async listAttempts() { return existsSync(data.checkpointRoot) ? readdirSync(data.checkpointRoot) : []; },
    async read(id, name) {
      const path = join(data.checkpointRoot, id, `${name}.json`);
      return existsSync(path) ? readFileSync(path, "utf8") : null;
    },
    async create(id, name, text) {
      if (name === "capture-restored" && options.failCompletion === "BEFORE") throw Error("INJECTED_COMPLETION_BEFORE_WRITE");
      mkdirSync(join(data.checkpointRoot, id), { recursive: true });
      writeFileSync(join(data.checkpointRoot, id, `${name}.json`), text, { flag: "wx" });
      checkpointWrites++;
      if (name === "capture-restored" && options.failCompletion === "AFTER") throw Error("INJECTED_COMPLETION_RESPONSE_LOST");
    },
  };
  const getAccountId = async () => accountId;
  const context = await captureAccountRequestContext("", getAccountId);
  const projection = original.projection as { sqliteVersion: number; registrySha256: string };
  const scope = { sourceGuestLocalId: original.preparation.sourceGuestLocalId,
    targetAccountId: original.preparation.targetAccountId, adoptionId: original.preparation.adoptionId };
  const owner = createGuestCaptureAdoptionRecovery({
    binding: scope, context, getAccountId, files,
    assertCurrent: async () => {}, // Explicit synthetic source-freeze capability; no producer is mounted.
    readOriginalPublication: async () => { publicationReads++; await options.onPublication?.(); return { receipt: data.receipt, planSha256: data.planSha256 }; },
    source: {
      database: sourceDatabase,
      scope: {
        accountId: options.sourceForeignOwner ? original.preparation.targetAccountId : scope.sourceGuestLocalId,
        generation: data.sourceGeneration,
        assertFrozen: async () => {},
        readSubmissionIntent: async batch => options.sourceIntent?.jobId === batch.jobId ? options.sourceIntent : null,
      },
    },
    qualification: {
      qualifyRegistry: async () => ({ ...scope, inventorySha256: original.preparation.inventorySha256,
        sqliteVersion: projection.sqliteVersion, registrySha256: projection.registrySha256,
        projectionSha256: original.partition.serverProjection.sha256 }),
      qualifyPartition: async () => structuredClone(original.expected), // Synthetic whole-census authority.
      readAuthenticatedPublication: async () => ({ receipt: data.receipt, status: data.status }),
    },
    capture: {
      database, storage,
      assertTripReadable: async tripId => {
        if (!original.preparation.tripIds.includes(tripId)) throw Error("SYNTHETIC_TRIP_NOT_READABLE");
      },
      async sourceBytes(id) {
        sourceReads++;
        const row = source.prepare("SELECT bytes FROM local_capture_payloads WHERE account_id=? AND id=?")
          .get(scope.sourceGuestLocalId, id) as { bytes: Uint8Array } | undefined;
        if (!row) throw Error("SOURCE_ORIGINAL_MISSING");
        const bytes = Uint8Array.from(row.bytes);
        if (options.corruptSource) bytes[0] ^= 1;
        return bytes;
      },
      readSubmissionIntent: async () => null, // Synthetic no-intent port. Restore additionally checks actual Task/Source tables.
    },
  });
  return { owner, target, source, sourceDatabase, files, context,
    get writes() { return writes; }, get checkpointWrites() { return checkpointWrites; },
    get publicationReads() { return publicationReads; }, get sourceReads() { return sourceReads; },
    switchAccount(id: string) { accountId = id; },
    close() { target.close(); source.close(); } };
}

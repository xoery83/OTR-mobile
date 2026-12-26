import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { randomUUID, createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { getAccountGeneration } from "../auth/accountGeneration";
import { localImportDocumentId } from "../../domain/trip/universalImportIdentity";
import { runMigrations } from "../db/migrationRunner";
import type {
  CoreDatabase,
  CoreAcceptedSnapshot,
} from "../repositories/tripCoreV2Repository";
import { documentTransfers, documentPromotionOperation } from "./documentUploadQueue";
import { createSyncEngine } from "./syncEngine";
import { createSyncOperationRepository } from "./syncOperationRepository";
import type { createDocumentUploadWorker } from "./documentUploadWorker";

it("preserves one explicit upload over SQLite reopen, blocks another account and verifies before completion", async () => {
  const dir = mkdtempSync(join(tmpdir(), "document-queue-"));
  const path = join(dir, "queue.db");
  let sql = new DatabaseSync(path);
  const db = {
    execAsync: async (s: string) => sql.exec(s),
    getFirstAsync: async (s: string, ...args: SQLInputValue[]) =>
      sql.prepare(s).get(...args) ?? null,
    getAllAsync: async (s: string, ...args: SQLInputValue[]) =>
      sql.prepare(s).all(...args),
    runAsync: async (s: string, ...args: SQLInputValue[]) => sql.prepare(s).run(...args),
    withTransactionAsync: async (fn: () => Promise<void>) => {
      sql.exec("BEGIN");
      try {
        await fn();
        sql.exec("COMMIT");
      } catch (e) {
        sql.exec("ROLLBACK");
        throw e;
      }
    },
  } as unknown as CoreDatabase & { execAsync: (s: string) => Promise<void> };
  const scope = {
    accountId: randomUUID(),
    tripId: randomUUID(),
    generation: getAccountGeneration(),
  };
  let active: string = scope.accountId;
  const account = async () => active;
  const bytes = Buffer.from("%PDF-test");
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const id = localImportDocumentId(active, scope.tripId, sha256);
  const doc = {
    id,
    trip_id: scope.tripId,
    owner_account_id: active,
    title: "Hotel.pdf",
    revision: 3,
    content_version: 1,
    visibility: "PRIVATE",
    custody: "LOCAL_ONLY",
    hidden_at: null,
    media_type: "application/pdf",
    byte_size: bytes.length,
    sha256,
  };
  const core = {
    acceptedSnapshot: async () =>
      ({
        graph: { trip_operational_documents: [doc] },
        actor: { ...scope, active: true },
      }) as unknown as CoreAcceptedSnapshot,
  };
  const upload = vi.fn<ReturnType<typeof createDocumentUploadWorker>>(
    async (job, read, current) => {
      if (!(await current())) throw Error("UPLOAD_RETIRED");
      expect(await read()).toEqual(bytes);
      return {
        state: "SERVER_VERIFIED",
        receipt: {
          operationId: job.operationId,
          documentId: id,
          sessionId: randomUUID(),
          receiptId: randomUUID(),
          contentVersion: 1,
          state: "BOUND",
          sha256,
          byteSize: bytes.length,
        },
      };
    },
  );
  const queue = () =>
    documentTransfers(scope, {
      db,
      account,
      core,
      local: async () => bytes,
      enabled: () => true,
      upload,
    });
  try {
    await runMigrations(db);
    vi.stubEnv("EXPO_PUBLIC_OTR_ATTACHMENT_QA_ACCOUNT", scope.accountId);
    vi.stubEnv("EXPO_PUBLIC_OTR_ATTACHMENT_QA_TRIP", scope.tripId);
    const [one, two] = await Promise.all([queue().enqueue(id), queue().enqueue(id)]);
    expect(one).toBe(two);
    const same = await queue().current(id);
    expect(documentPromotionOperation({ ...same! })).toBe(one);
    expect(documentPromotionOperation({ ...same!, expectedRevision: 4 })).not.toBe(one);
    expect(documentPromotionOperation({ ...same!, sha256: "b".repeat(64) })).not.toBe(
      one,
    );
    expect(sql.prepare("select status from sync_operations").all()).toEqual([
      { status: "PENDING" },
    ]);
    sql.close();
    sql = new DatabaseSync(path);
    active = randomUUID();
    await expect(queue().wake()).rejects.toThrow();
    expect(upload).not.toHaveBeenCalled();
    active = scope.accountId;
    const push = vi.fn();
    await createSyncEngine(createSyncOperationRepository(db, account), { push }).run(
      "AUTHENTICATED_ONLINE",
    );
    expect(push).not.toHaveBeenCalled();
    upload.mockRejectedValueOnce(Error("UPLOAD_UNAVAILABLE"));
    await queue().wake();
    expect(sql.prepare("select status from sync_operations").all()).toEqual([
      { status: "RETRYABLE" },
    ]);
    sql.close();
    sql = new DatabaseSync(path);
    sql.exec("update sync_operations set next_attempt_at=null where status='RETRYABLE'");
    expect(await queue().enqueue(id)).toBe(one);
    await queue().wake();
    await queue().wake();
    expect(upload).toHaveBeenCalledTimes(2);
    expect(upload.mock.calls[1][0].operationId).toBe(one);
    expect(upload.mock.calls[0][0].operationId).toBe(one);
    expect(sql.prepare("select status from sync_operations").all()).toEqual([
      { status: "COMPLETED" },
    ]);
    doc.revision++;
    await queue().enqueue(id);
    doc.hidden_at = "deleted" as never;
    await queue().wake();
    expect(
      sql.prepare("select status from sync_operations order by rowid").all(),
    ).toEqual([{ status: "COMPLETED" }, { status: "CONFLICT" }]);
    doc.hidden_at = null;
    await expect(queue().enqueue(id)).rejects.toThrow("UPLOAD_CONFLICT");
  } finally {
    vi.unstubAllEnvs();
    sql.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

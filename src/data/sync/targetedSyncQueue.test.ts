import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { ApiClientError, createApiClient } from "../api/client";
import { z } from "zod";
import { advanceAccountGeneration } from "../auth/accountGeneration";
import { createSyncEngine } from "./syncEngine";
import { serializeDatabaseTransactions } from "../db/databaseConnection";
import {
  createSyncOperationRepository,
  type SyncQueueDatabase,
} from "./syncOperationRepository";

vi.mock("./ledgerQueueActivity", () => ({ announceLedgerQueueWorkAvailable: vi.fn() }));
const target = { accountId: "qa", tripId: "new-trip", operationId: "new-op", lastAttemptAt: null };
let directory: string;
let db: DatabaseSync;
let now = "2026-10-23T06:00:00.000Z";
let afterClaim: (() => void) | undefined;
let afterSettlement: (() => void) | undefined;
let afterDependencyWrite: (() => void) | undefined;
let makeQueue: (scoped: NonNullable<Parameters<typeof createSyncOperationRepository>[3]>) =>
  ReturnType<typeof createSyncOperationRepository>;
let runTransaction: (task: () => Promise<void>) => Promise<void>;
const open = () => {
  db = new DatabaseSync(join(directory, "queue.db"));
  const adapter = serializeDatabaseTransactions<Required<SyncQueueDatabase>>({
    runAsync: async (sql, ...params) => {
      const result = db.prepare(sql).run(...(params as SQLInputValue[]));
      if (sql.includes("SET status = 'PROCESSING'")) afterClaim?.();
      if (sql.includes("SET status='COMPLETED'")) afterSettlement?.();
      if (sql.includes("SET status = 'DEPENDENCY_BLOCKED'")) afterDependencyWrite?.();
      return result as never;
    },
    getAllAsync: async <T>(sql: string, ...params: unknown[]) =>
      db.prepare(sql).all(...(params as SQLInputValue[])) as T[],
    async withTransactionAsync(task) {
      db.exec("BEGIN");
      try {
        await task();
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  });
  runTransaction = adapter.withTransactionAsync.bind(adapter);
  makeQueue = (scoped) => createSyncOperationRepository(adapter, async () => "qa", () => now, scoped);
  return makeQueue(target);
};
function fixture() {
  directory = mkdtempSync(join(tmpdir(), "otr-exact-queue-"));
  now = "2026-10-23T06:00:00.000Z";
  afterClaim = undefined;
  afterSettlement = undefined;
  afterDependencyWrite = undefined;
  const queue = open();
  db.exec(`CREATE TABLE sync_operations (
    id TEXT PRIMARY KEY,trip_id TEXT,entity_type TEXT,entity_id TEXT,operation_type TEXT,
    idempotency_key TEXT,base_version INTEGER,payload_json TEXT,owner_user_id TEXT,
    status TEXT,attempt_count INTEGER DEFAULT 0,next_attempt_at TEXT,
    last_error_code TEXT,last_error_message TEXT,created_at TEXT,updated_at TEXT,
    claim_owner TEXT,lease_expires_at TEXT,failure_category TEXT,last_attempt_at TEXT,
    first_failed_at TEXT,dependency_operation_id TEXT,last_request_id TEXT
  );`);
  const insert = db.prepare(`INSERT INTO sync_operations
    (id,trip_id,entity_type,entity_id,operation_type,idempotency_key,payload_json,owner_user_id,status,created_at,updated_at,dependency_operation_id)
    VALUES (?,?,'TRIP',?,'CREATE_TRIP',?,'{}','qa',?,'before','before',?)`);
  insert.run("new-op", "new-trip", "new-trip", "new-op", "PENDING", null);
  insert.run("old-processing", "old-trip", "old-trip", "old-processing", "PROCESSING", null);
  insert.run("old-parent", "old-trip", "old-trip", "old-parent", "COMPLETED", null);
  insert.run("old-dependent", "old-trip", "old-trip", "old-dependent", "DEPENDENCY_BLOCKED", "old-parent");
  insert.run("other-dependent", "old-trip", "old-trip", "other-dependent", "DEPENDENCY_BLOCKED", "new-op");
  return queue;
}
const history = () => JSON.stringify(db.prepare("SELECT * FROM sync_operations WHERE id<>'new-op' ORDER BY id").all());
afterEach(() => {
  db?.close();
  if (directory) rmSync(directory, { recursive: true, force: true });
});
it("preserves bounded HTTP request correlation through failure and SQLite reopen", async () => {
  const queue = fixture(),
    before = history();
  const requestId = "30000000-0000-4000-8000-000000000003";
  const log = vi.spyOn(console, "info").mockImplementation(() => {});
  try {
    const fetchImplementation = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            error: { code: "CORE_EXECUTION_UNAVAILABLE", message: "PRIVATE_BODY" },
          }),
          { status: 503, headers: { "x-request-id": requestId } },
        ),
    );
    const api = createApiClient({
      baseUrl: "https://api.example.com",
      maxResponseBytes: 1024,
      fetchImplementation,
    });
    const push = async () => {
      await api.post("/v2/trips/new-trip/core/commands", {}, z.unknown());
    };
    await createSyncEngine(
      queue,
      { push },
      () => now,
      (op) => op.id === target.operationId,
    ).run("AUTHENTICATED_ONLINE");
    expect(
      db
        .prepare(
          "SELECT status,attempt_count,last_request_id,payload_json FROM sync_operations WHERE id='new-op'",
        )
        .get(),
    ).toMatchObject({
      status: "RETRYABLE",
      attempt_count: 1,
      last_request_id: requestId,
      payload_json: "{}",
    });
    expect(history()).toBe(before);
    db.close();
    open();
    expect(
      db.prepare("SELECT last_request_id FROM sync_operations WHERE id='new-op'").get(),
    ).toMatchObject({ last_request_id: requestId });
    expect(fetchImplementation).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(log.mock.calls)).not.toContain("PRIVATE_BODY");
  } finally {
    log.mockRestore();
  }
});
it("allows one claimed push and preserves history across retry and actual SQLite reopen", async () => {
  const queue = fixture(), before = history();
  const push = vi.fn().mockRejectedValue(new ApiClientError("Unavailable", "http", 503));
  const engine = createSyncEngine(queue, { push }, () => now, (op) => op.id === target.operationId);
  await engine.run("AUTHENTICATED_ONLINE");
  await engine.run("AUTHENTICATED_ONLINE");
  expect(push).toHaveBeenCalledTimes(1);
  expect(history()).toBe(before);
  expect(db.prepare("SELECT last_attempt_at,attempt_count FROM sync_operations WHERE id='new-op'").get()).toMatchObject({ last_attempt_at: now, attempt_count: 1 });
  db.close();
  const reopened = open();
  await createSyncEngine(reopened, { push }, () => now, (op) => op.id === target.operationId).run("AUTHENTICATED_ONLINE");
  expect(push).toHaveBeenCalledTimes(1);
  expect(history()).toBe(before);
});
it("does not repeat an interrupted claim after cold reopen or touch another operation", async () => {
  const queue = fixture(), before = history();
  expect(await queue.claim("new-op")).toBe(true);
  db.close();
  now = "2026-10-23T06:06:00.000Z";
  const reopened = open();
  await reopened.recoverInterrupted();
  expect(await reopened.listPending()).toEqual([]);
  expect(await reopened.claim("new-op")).toBe(false);
  await expect(reopened.markPending("old-processing")).rejects.toThrow("SYNC_TARGET_MISMATCH");
  expect(history()).toBe(before);
});
it("completes only its selected operation without waking historical dependent rows", async () => {
  const queue = fixture(), before = history();
  const push = vi.fn().mockResolvedValue(undefined);
  await createSyncEngine(queue, { push }, () => now, (op) => op.id === target.operationId).run("AUTHENTICATED_ONLINE");
  expect(push).toHaveBeenCalledTimes(1);
  expect(db.prepare("SELECT status FROM sync_operations WHERE id='new-op'").get()).toMatchObject({ status: "COMPLETED" });
  expect(history()).toBe(before);
});
it("sends nothing after an Account ABA while the actual claim is awaiting completion", async () => {
  const queue = fixture(), before = history();
  afterClaim = () => {
    advanceAccountGeneration();
    advanceAccountGeneration();
  };
  const push = vi.fn();
  await expect(createSyncEngine(queue, { push }, () => now, (op) => op.id === target.operationId).run("AUTHENTICATED_ONLINE")).rejects.toThrow("Account changed");
  expect(push).not.toHaveBeenCalled();
  expect(db.prepare("SELECT last_attempt_at,status FROM sync_operations WHERE id='new-op'").get()).toMatchObject({ last_attempt_at: null, status: "PENDING" });
  expect(history()).toBe(before);
});

it("never dispatches the stale in-memory body when SQLite coalesces a CREATE before claim", async () => {
  const queue = fixture();
  const snapshot = queue.listPending.bind(queue);
  const historyBefore = history();
  let coalesced = false;
  const listPending = async () => {
    const operations = await snapshot();
    if (!coalesced && operations.length) {
      coalesced = true;
      db.prepare("UPDATE sync_operations SET payload_json=? WHERE id=?").run(
        '{"name":"offline edit"}', target.operationId,
      );
    }
    return operations;
  };
  const push = vi.fn().mockResolvedValue(undefined);
  const run = () => createSyncEngine({ ...queue, listPending }, { push }, () => now, () => true)
    .run("AUTHENTICATED_ONLINE");
  await run();
  expect(push).not.toHaveBeenCalled();
  expect(db.prepare("SELECT status,last_attempt_at FROM sync_operations WHERE id=?").get(target.operationId))
    .toMatchObject({ status: "PENDING", last_attempt_at: null });
  await run();
  expect(push).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    id: target.operationId, idempotencyKey: target.operationId, payloadJson: '{"name":"offline edit"}',
  }));
  expect(history()).toBe(historyBefore);
});

it("does not dispatch or claim an edit that was read while its SQLite transaction was uncommitted", async () => {
  const queue = fixture();
  const push = vi.fn().mockResolvedValue(undefined);
  let rollback!: () => void;
  const resume = new Promise<void>((resolve) => { rollback = resolve; });
  const originalList = queue.listPending.bind(queue);
  let edit: Promise<void> | undefined;
  const listPending = async () => {
    if (!edit) {
      let reportWrite!: () => void;
      const wrote = new Promise<void>((resolve) => { reportWrite = resolve; });
      edit = runTransaction(async () => {
        db.prepare("UPDATE sync_operations SET payload_json=? WHERE id=?").run(
          '{"name":"uncommitted"}', target.operationId,
        );
        reportWrite();
        await resume;
        throw Error("edit cancelled");
      }).catch(() => undefined);
      await wrote;
    }
    return originalList();
  };
  const claim = vi.spyOn(queue, "claim");
  const wake = createSyncEngine({ ...queue, listPending }, { push }, () => now, () => true)
    .run("AUTHENTICATED_ONLINE");
  await vi.waitFor(() => expect(claim).toHaveBeenCalledOnce());
  expect(push).not.toHaveBeenCalled();
  rollback();
  await edit;
  await wake;
  expect(push).not.toHaveBeenCalled();
  expect(db.prepare("SELECT status,payload_json,last_attempt_at FROM sync_operations WHERE id=?").get(target.operationId))
    .toMatchObject({ status: "PENDING", payload_json: "{}", last_attempt_at: null });
  await createSyncEngine(queue, { push }, () => now, () => true).run("AUTHENTICATED_ONLINE");
  expect(push).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ payloadJson: "{}" }));
});

it("rolls back a late settlement if the Account generation changes during the SQLite write", async () => {
  const queue = fixture();
  await queue.claim(target.operationId);
  const operation = () => db.prepare("SELECT * FROM sync_operations WHERE id=?").get(target.operationId);
  const original = operation();
  expect(original).toMatchObject({ status: "PROCESSING" });
  afterSettlement = () => {
    advanceAccountGeneration();
    advanceAccountGeneration();
  };
  await expect(queue.markCompleted(target.operationId)).rejects.toThrow("Account changed");
  expect(operation()).toEqual(original);
});

it("stale worker cannot downgrade a completed reclaimed original operation", async () => {
  const originalQueue = fixture();
  const attemptedAt = now;
  let started!: () => void;
  const dispatched = new Promise<void>((resolve) => { started = resolve; });
  let failLate!: (error: Error) => void;
  const late = new Promise<void>((_resolve, reject) => { failLate = reject; });
  const original = createSyncEngine(originalQueue, {
    async push() {
      started();
      await late;
    },
  }, () => now, () => true).run("AUTHENTICATED_ONLINE");
  await dispatched;
  now = "2026-10-23T06:06:00.000Z";
  const recoveredQueue = makeQueue({ ...target, lastAttemptAt: attemptedAt });
  const follow = vi.fn().mockResolvedValue(undefined);
  await createSyncEngine(recoveredQueue, { push: follow }, () => now, () => true).run("AUTHENTICATED_ONLINE");
  expect(follow).toHaveBeenCalledOnce();
  const row = () => db.prepare("SELECT * FROM sync_operations WHERE id=?").get(target.operationId);
  const settled = row();
  expect(settled).toMatchObject({ status: "COMPLETED" });
  failLate(new ApiClientError("late network response", "network"));
  await original;
  expect(row()).toEqual(settled);
});

it("targeted dependency update requires matching Trip", async () => {
  fixture();
  const scopedElsewhere = makeQueue({ ...target, tripId: "wrong-trip" });
  const before = db.prepare("SELECT * FROM sync_operations WHERE id=?").get(target.operationId);
  await expect(scopedElsewhere.markDependencyBlocked(target.operationId)).rejects.toThrow("SYNC_DEPENDENCY_ADMISSION_CHANGED");
  expect(db.prepare("SELECT * FROM sync_operations WHERE id=?").get(target.operationId)).toEqual(before);
});

it("dependency update does not outlive Account generation", async () => {
  const queue = fixture();
  const before = db.prepare("SELECT * FROM sync_operations WHERE id=?").get(target.operationId);
  afterDependencyWrite = () => {
    advanceAccountGeneration();
    advanceAccountGeneration();
  };
  await expect(queue.markDependencyBlocked(target.operationId)).rejects.toThrow("Account changed");
  expect(db.prepare("SELECT * FROM sync_operations WHERE id=?").get(target.operationId)).toEqual(before);
});

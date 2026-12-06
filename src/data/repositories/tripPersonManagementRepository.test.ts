import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, it, vi } from "vitest";
import type * as SQLite from "expo-sqlite";
import { migrations } from "../db/migrations";
import { advanceAccountGeneration } from "../auth/accountGeneration";
import { ApiClientError } from "../api/client";
import { createSyncOperationRepository } from "../sync/syncOperationRepository";
import { createSyncEngine } from "../sync/syncEngine";
import { createTripPersonManagementWorker } from "../sync/tripPersonManagementSync";
import { serverParentQueueKind, serverParentQueueSql } from "../sync/tripNormalSync";
import { tripPersonManageKind } from "../sync/tripPersonManagementIntent";
import { createTripPersonManagementRepository } from "./tripPersonManagementRepository";
import type {
  TripPersonManagementCommand,
  TripPersonManagementContext,
  TripPersonManagementReceipt,
} from "@/domain/trip/tripPersonManagement";

const initialTime = "2026-12-04T23:01:02.123456+00:00";
const acceptedTime = "2026-12-04T23:01:02.123460+00:00";
const afterCommitTime = "2026-12-04T23:01:02.123470+00:00";
const release: (() => void)[] = [];
afterEach(() => release.splice(0).forEach((fn) => fn()));

function fixture() {
  const folder = mkdtempSync(join(tmpdir(), "otr-person-management-"));
  const path = join(folder, "local.db");
  let sql = new DatabaseSync(path);
  release.push(() => {
    sql.close();
    rmSync(folder, { recursive: true, force: true });
  });
  for (const m of migrations) sql.exec(m.sql);
  const actorId = randomUUID(), other = randomUUID(), self = randomUUID();
  const tripId = randomUUID(), personId = randomUUID(), epoch = randomUUID();
  let current = actorId;
  let now = initialTime;
  sql.prepare("INSERT INTO trip_core_scopes VALUES(?,?,1,7,0)").run(actorId, tripId);
  sql.prepare(`INSERT INTO trip_core_read_certificates
    (account_id, trip_id, epoch, revision, access_revision, applied_generation, actor_person_binding_hash,
     roster_hash, manifest_sha256, business_version, read_version, temporal_version, complete)
    VALUES (?,?,?,'1',7,1,'actor','roster','hash',2,2,1,1)`).run(actorId, tripId, epoch);
  sql.prepare("INSERT INTO trip_core_person_bindings VALUES(?,?,?,?,1,1)").run(actorId, tripId, self, actorId);
  sql.prepare("INSERT INTO trip_core_person_bindings VALUES(?,?,?,NULL,1,1)").run(actorId, tripId, personId);
  sql.prepare(`INSERT INTO ledger_actor_context(user_id,journey_id,member_id,role,capabilities_json,updated_at)
    VALUES (?,?,?,'group_member','{}',?)`).run(actorId, tripId, self, initialTime);
  sql.prepare(`INSERT INTO ledger_members(id,journey_id,display_name,status,updated_at)
    VALUES (?,?,'Original','unlinked',?)`).run(personId, tripId, initialTime);
  const db = {
    async getFirstAsync<T>(query: string, ...args: never[]) {
      return (sql.prepare(query).get(...args) ?? null) as T | null;
    },
    async getAllAsync<T>(query: string, ...args: never[]) {
      return sql.prepare(query).all(...args) as T[];
    },
    async runAsync(query: string, ...args: never[]) {
      const result = sql.prepare(query).run(...args);
      return { changes: Number(result.changes), lastInsertRowId: Number(result.lastInsertRowid) };
    },
    async withTransactionAsync(task: () => Promise<void>) {
      sql.exec("BEGIN");
      try {
        await task();
        sql.exec("COMMIT");
      } catch (error) {
        sql.exec("ROLLBACK");
        throw error;
      }
    },
  } as Pick<SQLite.SQLiteDatabase, "getFirstAsync" | "getAllAsync" | "runAsync" | "withTransactionAsync">;
  const account = async () => current;
  const repository = createTripPersonManagementRepository(db, account, () => now);
  const authority: TripPersonManagementContext = {
    tripId, personId, actorAccountId: actorId, epoch, accessRevision: 7,
    personUpdatedAt: initialTime, displayName: "Original", canRemove: true,
  };
  const context = async () => (await repository.context(tripId, personId, async () => authority))!;
  const receiptFor = (request: TripPersonManagementCommand): TripPersonManagementReceipt => ({
    receiptVersion: 1, actorAccountId: actorId, request, personUpdatedAt: acceptedTime,
    displayName: request.command === "RENAME" ? request.displayName : "Original",
    removed: request.command === "REMOVE", committedAccessRevision: request.expectedAccessRevision +
      (request.command === "REMOVE" ? 1 : 0), acceptedAt: acceptedTime,
  });
  const target = (operationId: string) => createSyncOperationRepository(db, account, () => now, {
    accountId: actorId, tripId, operationId,
  });
  type WorkerTransport = Parameters<typeof createTripPersonManagementWorker>[1];
  const run = (operationId: string, transport: WorkerTransport) => createSyncEngine(
    target(operationId), createTripPersonManagementWorker(repository, transport),
    () => now, (operation) => operation.operationType === tripPersonManageKind,
  ).run("AUTHENTICATED_ONLINE");
  return {
    get sql() { return sql; }, db, repository, context, target, run, receiptFor, authority,
    tripId, personId, actorId,
    reopen() { sql.close(); sql = new DatabaseSync(path); },
    switchAccount() { current = other; advanceAccountGeneration(); },
    time(value: string) { now = value; },
  };
}

it("saves offline from a confirmed local capability, coalesces unsent renames and queues only the exact shared target", async () => {
  const f = fixture();
  const first = await f.context();
  const offline = await f.repository.context(f.tripId, f.personId, async () => {
    throw new ApiClientError("Offline", "network");
  });
  expect(offline).toEqual(first);
  const saved = await f.repository.save(first, { command: "RENAME", displayName: "New name" });
  expect(await f.repository.save(first, { command: "RENAME", displayName: "Latest name" })).toEqual(saved);
  f.reopen();
  expect(await f.repository.overlay(f.tripId)).toEqual([{ personId: f.personId, displayName: "Latest name", state: "PENDING" }]);
  const [scheduled] = f.sql.prepare(serverParentQueueSql).all(f.actorId, "2100-01-01") as never[];
  expect(serverParentQueueKind(scheduled)).toBe("personManage");

  let receipt: TripPersonManagementReceipt | undefined;
  const order: string[] = [];
  await f.run(saved.operationId, {
    receipt: async () => { order.push("GET"); return receipt ?? null; },
    context: async () => { order.push("CONTEXT"); return { ...f.authority, accessRevision: 8 }; },
    submit: async (_, request, beforeSend) => { await beforeSend(); order.push("POST"); receipt = f.receiptFor(request); return receipt; },
  });
  expect(order).toEqual(["GET", "CONTEXT", "POST", "GET"]);
  expect(receipt?.request).toMatchObject({
    operationId: saved.operationId, expectedPersonUpdatedAt: initialTime, expectedAccessRevision: 8,
    displayName: "Latest name",
  });
  expect(f.sql.prepare("SELECT status FROM sync_operations").get()).toMatchObject({ status: "COMPLETED" });
  expect(f.sql.prepare("SELECT display_name, updated_at FROM ledger_members WHERE id=?")
    .get(f.personId)).toMatchObject({ display_name: "Latest name", updated_at: acceptedTime });
  expect(await f.repository.overlay(f.tripId)).toEqual([{ personId: f.personId, displayName: "Latest name", state: "CONFIRMED" }]);
  f.sql.prepare("UPDATE ledger_members SET updated_at=?").run(afterCommitTime);
  expect(await f.repository.overlay(f.tripId)).toEqual([{ personId: f.personId, state: "CONFIRMED" }]);
});

it("recovers a lost response by the original receipt and never reposts after an unconfirmed lookup", async () => {
  const f = fixture();
  const saved = await f.repository.save(await f.context(), { command: "REMOVE" });
  const optimistic = await f.repository.overlay(f.tripId);
  expect(optimistic).toEqual([{ personId: f.personId, removed: true, state: "PENDING" }]);
  let receipt: TripPersonManagementReceipt | null = null;
  let readable = false;
  const submit = vi.fn(async (_: unknown, request: TripPersonManagementCommand, beforeSend: () => Promise<void>) => {
    await beforeSend();
    receipt = f.receiptFor(request);
    throw new ApiClientError("Lost response", "network");
  });
  const transport = { receipt: async () => readable ? receipt : null, context: async () => f.authority, submit };
  await f.run(saved.operationId, transport);
  f.reopen();
  f.time(afterCommitTime);
  await f.run(saved.operationId, transport);
  expect(submit).toHaveBeenCalledOnce();
  readable = true;
  await f.run(saved.operationId, transport);
  expect(submit).toHaveBeenCalledOnce();
  expect(await f.repository.overlay(f.tripId)).toEqual([{ personId: f.personId, removed: true, state: "CONFIRMED" }]);
  expect(f.sql.prepare("SELECT count(*) AS n FROM ledger_members").get()).toMatchObject({ n: 1 });
});

it("uses an explicit stale rejection for one same-operation retry only when the target itself is unchanged", async () => {
  const f = fixture();
  const saved = await f.repository.save(await f.context(), { command: "RENAME", displayName: "After" });
  let receipt: TripPersonManagementReceipt | null = null;
  let accessRevision = 7;
  const submit = vi.fn(async (_: unknown, request: TripPersonManagementCommand, beforeSend: () => Promise<void>) => {
    await beforeSend();
    if (accessRevision === 7) {
      accessRevision = 8;
      throw new ApiClientError("Stale", "http", 409, "PERSON_MANAGEMENT_STALE");
    }
    receipt = f.receiptFor(request);
    return receipt;
  });
  await f.run(saved.operationId, {
    receipt: async () => receipt,
    context: async () => ({ ...f.authority, accessRevision }),
    submit,
  });
  expect(submit.mock.calls.map(([, request]) => [request.operationId, request.expectedAccessRevision])).toEqual([
    [saved.operationId, 7], [saved.operationId, 8],
  ]);
});

it("rolls back a typed reference refusal without mutating roster data and fences a stale account context", async () => {
  const f = fixture();
  const context = await f.context();
  const saved = await f.repository.save(context, { command: "REMOVE" });
  await f.run(saved.operationId, {
    receipt: async () => null,
    context: async () => f.authority,
    submit: async () => { throw new ApiClientError("Referenced", "http", 409, "PERSON_MANAGEMENT_REFERENCED"); },
  });
  expect(await f.repository.overlay(f.tripId)).toEqual([{
    personId: f.personId, state: "FAILED", errorCode: "PERSON_MANAGEMENT_REFERENCED",
  }]);
  expect(f.sql.prepare("SELECT display_name,status FROM ledger_members").get()).toMatchObject({
    display_name: "Original", status: "unlinked",
  });
  f.switchAccount();
  expect(await f.repository.overlay(f.tripId)).toEqual([]);
  await expect(f.repository.save(context, { command: "RENAME", displayName: "Foreign" }))
    .rejects.toThrow("PERSON_MANAGEMENT_CONTEXT_STALE");
});

it("preserves the original wire if the account changes after submission, without archiving the response", async () => {
  const f = fixture();
  const saved = await f.repository.save(await f.context(), { command: "REMOVE" });
  const receipt = vi.fn(async () => null);
  const result = await f.run(saved.operationId, {
    receipt,
    context: async () => f.authority,
    submit: async (_, request, beforeSend) => {
      await beforeSend();
      f.switchAccount();
      return f.receiptFor(request);
    },
  });
  expect(result.status).toBe("paused_auth");
  expect(receipt).toHaveBeenCalledOnce();
  const row = f.sql.prepare("SELECT owner_user_id,payload_json FROM sync_operations").get();
  expect(row?.owner_user_id).toBe(f.actorId);
  expect(JSON.parse(String(row?.payload_json))).toMatchObject({
    request: { operationId: saved.operationId }, dispatch: "SENT_OR_UNKNOWN",
  });
  expect(JSON.parse(String(row?.payload_json)).receipt).toBeUndefined();
});

it("does not offer cached management for a newly linked Person", async () => {
  const f = fixture();
  const context = await f.context();
  f.sql.prepare("UPDATE trip_core_person_bindings SET linked_account_id=? WHERE person_id=?").run(randomUUID(), f.personId);
  const fetchContext = vi.fn(async () => f.authority);
  expect(await f.repository.context(f.tripId, f.personId, fetchContext)).toBeNull();
  expect(fetchContext).not.toHaveBeenCalled();
  await expect(f.repository.save(context, { command: "REMOVE" })).rejects.toThrow(
    "PERSON_MANAGEMENT_CONTEXT_STALE",
  );
});


it("retries the original operation after pre-dispatch transport failure and cold restart", async () => {
  const f = fixture();
  const saved = await f.repository.save(await f.context(), { command: "RENAME", displayName: "Renamed" });
  let receipt: TripPersonManagementReceipt | null = null;
  const send = vi.fn();
  const transport = {
    receipt: async () => receipt,
    context: async () => f.authority,
    submit: async (_: unknown, request: TripPersonManagementCommand, beforeSend: () => Promise<void>) => {
      if (!allowSend) throw new ApiClientError("Token unavailable", "network");
      await beforeSend();
      send(request.operationId);
      receipt = f.receiptFor(request);
      return receipt;
    },
  };
  let allowSend = false;
  await f.run(saved.operationId, transport);
  expect(send).not.toHaveBeenCalled();
  const row = f.sql.prepare("SELECT payload_json FROM sync_operations").get();
  expect(JSON.parse(String(row?.payload_json))).toMatchObject({ dispatch: "UNSENT" });
  f.reopen();
  f.time("2026-12-04T23:07:00.000Z");
  allowSend = true;
  await f.run(saved.operationId, transport);
  expect(send).toHaveBeenCalledExactlyOnceWith(saved.operationId);
  expect(f.sql.prepare("SELECT status FROM sync_operations").get()).toMatchObject({ status: "COMPLETED" });
});


it("opens management for a confirmed Person before the next Core roster ships its binding", async () => {
  const f = fixture();
  f.sql.prepare("DELETE FROM trip_core_person_bindings WHERE person_id=?").run(f.personId);
  const fetchContext = vi.fn(async () => f.authority);
  const context = await f.repository.context(f.tripId, f.personId, fetchContext);
  expect(context).toMatchObject({ displayName: "Original", canRemove: true });
  expect(fetchContext).toHaveBeenCalledOnce();
  await expect(f.repository.save(context!, { command: "RENAME", displayName: "Edited" })).resolves.toBeDefined();
  expect(await f.repository.overlay(f.tripId)).toEqual([{
    personId: f.personId, displayName: "Edited", state: "PENDING",
  }]);
});

it("does not obtain a capability for a local-only or explicitly retired Person", async () => {
  const f = fixture();
  const fetchContext = vi.fn(async () => f.authority);
  f.sql.prepare("UPDATE ledger_members SET status='local' WHERE id=?").run(f.personId);
  expect(await f.repository.context(f.tripId, f.personId, fetchContext)).toBeNull();
  f.sql.prepare("UPDATE ledger_members SET status='unlinked' WHERE id=?").run(f.personId);
  f.sql.prepare("UPDATE trip_core_person_bindings SET active=0 WHERE person_id=?").run(f.personId);
  expect(await f.repository.context(f.tripId, f.personId, fetchContext)).toBeNull();
  expect(fetchContext).not.toHaveBeenCalled();
});

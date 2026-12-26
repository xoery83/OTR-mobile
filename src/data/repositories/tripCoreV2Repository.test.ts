import { coreHashValue } from "@/domain/trip/tripCoreV2Read";
import { advanceAccountGeneration, getAccountGeneration } from "../auth/accountGeneration";
import type { ExpenseCommandRequest } from "../api/ledgerMutationContracts";
import { createLedgerExpenseRepository, type LedgerExpenseCommand } from "./ledgerExpenseRepository";
import { createLedgerExpenseSyncWorker } from "../sync/ledgerExpenseSyncWorker";
import { createSyncEngine } from "../sync/syncEngine";
import { deferredExpenseItemKind, deferredExpenseItemSchema } from "./deferredExpenseItemRelation";
import { isManualAcceptedEditCommand, normalManualQueueCommand } from "../sync/tripNormalSync";
import { coreAccessLossSchema } from "../../domain/trip/tripCoreMemberAccess";
import { subscribeLedgerQueueWorkAvailable } from "../sync/ledgerQueueActivity";
import {
  ordinaryFixture,
  ordinaryTime,
  ordinaryPlace,
} from "../../domain/trip/__fixtures__/coreOrdinaryOrder";
import { straightLineDistance } from "../../domain/trip/ttr";
import {
  executeCoreCommandV2,
  type CoreCommandStorage,
} from "../../../backend/src/tripCoreV2Commands";
import {
  createCoreV2SyncWorker,
  createCoreV2SyncCoordinator,
  type CoreSyncTransport,
} from "../sync/tripCoreV2SyncWorker";
import {
  createSyncOperationRepository,
  type SyncOperation,
} from "../sync/syncOperationRepository";
import { coreClosedCapabilities, validateCoreCommand, type CoreCapabilities, type CoreCommand } from "../../domain/trip/tripCoreV2Commands";
import { ApiClientError } from "../api/client";
import { createHash, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it, expect, vi } from "vitest";
import { migrations } from "../db/migrations";
import { serializeDatabaseTransactions } from "../db/databaseConnection";
import {
  createTripCoreV2Repository,
  type CoreDatabase,
  type CoreCorrectionClaim,
  type CoreTtrPublicationLease,
} from "./tripCoreV2Repository";
import {
  beginAccountTransition,
  endAccountTransition,
  withAccountApplyGate,
} from "../auth/accountRequestContext";
import {
  applyCoreCommand,
  emptyCoreGraph,
  type CoreActor,
} from "../../domain/trip/tripCoreV2Mutation";
import { coreDateBoundary } from "../../domain/trip/tripCoreV2Temporal";
import { coreDefaults, corePlaceSchema } from "../../domain/trip/tripCoreV2";
import { localImportDocumentId } from "../../domain/trip/universalImportIdentity";
import { buildCoreActorCollection } from "../../../backend/src/tripCoreV2Collection";
import type { CaptureJobReadModel } from "../../domain/capture/captureSubmission";
import { planUniversalV3Review, universalV3MissingFields } from "../operations/universalV3Review";
import { universalV3Candidate, universalV3Manifest } from "../api/universalV3Contracts";
import {
  projectUniversalV3Structured,
  publicUniversalV3StructuredCandidates,
} from "../../../backend/src/universalV3Structured";
vi.mock("react-native", () => ({ AppState: { currentState: "active" } }));
const hash = async (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const account = randomUUID(),
  trip = randomUUID(),
  item = randomUUID(),
  person = randomUUID(),
  stamp = "2026-10-12T00:00:00Z";
const actor: CoreActor = {
  accountId: account,
  tripId: trip,
  active: true,
  canManageShared: false,
  personId: person,
  personIds: [person],
};
const sparse = () => ({
  contractVersion: 2,
  intentVersion: 2,
  operationId: randomUUID(),
  tripId: trip,
  command: "CREATE_SPARSE_FLIGHT",
  target: { kind: "ITEM", id: item },
  baseVector: [{ kind: "ITEM", id: item, revision: null }],
  admission: { mode: "MANUAL", sourceIntentId: null, policyVersion: null },
  payload: {
    flightNumberLiteral: "NZ5069",
    departureDate: "2026-12-14",
    ...coreDefaults("member"),
  },
});
const connections: DatabaseSync[] = [],
  folders: string[] = [];
afterEach(() => {
  for (const db of connections.splice(0))
    try {
      db.close();
    } catch {}
  for (const folder of folders.splice(0))
    rmSync(folder, { recursive: true, force: true });
});
function fixture(path = ":memory:", initialize = true) {
  const sql = new DatabaseSync(path);
  connections.push(sql);
  sql.exec("PRAGMA foreign_keys=ON");
  if (initialize) for (const migration of migrations) sql.exec(migration.sql);
  let active: string = account;
  const database: CoreDatabase = serializeDatabaseTransactions({
    async getFirstAsync<T>(query: string, ...params: unknown[]) {
      return (sql.prepare(query).get(...(params as never[])) ?? null) as T | null;
    },
    async getAllAsync<T>(query: string, ...params: unknown[]) {
      return sql.prepare(query).all(...(params as never[])) as T[];
    },
    async runAsync(query: string, ...params: unknown[]) {
      return sql.prepare(query).run(...(params as never[])) as never;
    },
    async withTransactionAsync(work: () => Promise<void>) {
      sql.exec("BEGIN");
      try {
        await work();
        sql.exec("COMMIT");
      } catch (e) {
        sql.exec("ROLLBACK");
        throw e;
      }
    },
  });
  return {
    sql,
    database,
    repo: createTripCoreV2Repository(
      database,
      async () => active,
      hash,
      () => stamp,
    ),
    switchTo: (id: string) => {
      active = id;
    },
  };
}
async function collection(
  participating = true,
  graph = applyCoreCommand(emptyCoreGraph(), sparse(), actor, stamp).graph,
  localDocumentMetadata = false,
  state: { epoch: string; revision: number; accessRevision: number; generatedAt: string } =
    { epoch: randomUUID(), revision: 1, accessRevision: 1, generatedAt: stamp },
) {
  return buildCoreActorCollection(
    graph,
    actor,
    state,
    [
      {
        person_id: person,
        account_id: account,
        active: true,
        participating,
        revision: 1,
      },
    ],
    hash,
    [],
    [],
    [],
    undefined,
    localDocumentMetadata,
  );
}
describe("new Expense requested from an Item", () => {
  const intent = (title = "Train food"): LedgerExpenseCommand => ({
    journeyId: trip, creatorMemberId: person, payerMemberId: person,
    title, category: "food", occurredAt: stamp, economicDate: "2026-10-12",
    original: { minor: 100, currency: "NZD", scale: 2 },
    participants: [{ memberId: person, displayNameSnapshot: "A", householdIdSnapshot: null }],
    splits: [{ memberId: person, method: "EQUAL_PERSON", originalMinor: 100,
      settlementMinor: 100, weightUnits: null, percentageUnits: null, roundingAdjustmentMinor: 0 }],
    valuation: { id: randomUUID(), policy: "SAME_CURRENCY",
      original: { minor: 100, currency: "NZD", scale: 2 },
      settlement: { minor: 100, currency: "NZD", scale: 2 },
      rateSnapshotId: null, paymentRecordId: null, reason: null },
    status: "ACCEPTED",
  });

  it.each([
    "accepted Item", "pending own Item", "cancelled Item", "Ledger rejected", "Expense deleted", "Pending Item expense deleted",
    "CONFLICT", "REJECTED", "NO_CHANGE",
  ] as const)(
    "retains one local intent for %s and promotes the original Link after exact receipts across restart",
    async (origin) => {
    const dir = mkdtempSync(join(tmpdir(), "expense-source-"));
    try {
      const path = join(dir, "scope.sqlite");
      const f = fixture(path);
      const ctx = await f.repo.captureContext(trip);
      const create = {
        ...sparse(), command: "CREATE_ITEM",
        payload: { family: "P1", core: { title: "QA P1" },
          schedule: { start: coreDateBoundary("2026-11-02") }, ...coreDefaults("organizer") },
      };
      const graph = applyCoreCommand(emptyCoreGraph(), create, actor, stamp).graph;
      const sourceOutcome = origin === "CONFLICT" || origin === "REJECTED" || origin === "NO_CHANGE"
        ? origin : null;
      const acceptedItem = origin !== "pending own Item" && origin !== "Pending Item expense deleted" &&
        sourceOutcome === null;
      const empty = emptyCoreGraph();
      const snapshot = await collection(true, acceptedItem ? graph : empty);
      await f.repo.install(await f.repo.beginRefresh(ctx, 1), snapshot.manifest, snapshot.pages);
      if (!acceptedItem) await f.repo.enqueue(ctx, create);
      f.sql.prepare(`INSERT INTO ledger_actor_context
        (user_id,journey_id,member_id,role,capabilities_json,updated_at) VALUES(?,?,?,'owner','{}',?)`)
        .run(account, trip, person, stamp);
      expect(await f.repo.readNewExpenseItemSource(ctx, item)).toMatchObject({
        title: "QA P1", family: "P1",
      });
      const ledger = createLedgerExpenseRepository(
        f.database, async () => account, f.repo.readNewExpenseItemSourceWithinTransaction,
      );
      const source = { itemId: item, generation: getAccountGeneration() };
      const draft = randomUUID();
      const command = intent();
      const receiptAsset = {
        id: randomUUID(), mimeType: "application/pdf" as const,
        sizeBytes: 8, sha256: "a".repeat(64), localUri: "file:///expense/receipt.pdf",
      };
      const [saved, repeated] = await Promise.all([
        ledger.createExpense(command, [receiptAsset], draft, source),
        ledger.createExpense(command, [receiptAsset], draft, source),
      ]);
      expect(repeated.id).toBe(saved.id);
      const action = f.sql.prepare("SELECT * FROM sync_operations WHERE operation_type=?")
        .get(deferredExpenseItemKind)!;
      const pending = deferredExpenseItemSchema.parse(JSON.parse(String(action.payload_json)));
      const createId = saved.operationResult?.operationId;
      if (!createId) throw Error("Expected original Ledger CREATE operation");
      expect(pending).toMatchObject({
        itemId: item, expenseCreateOperationId: createId,
        itemCreate: acceptedItem ? null : { operationId: create.operationId },
      });
      expect(action).toMatchObject({ status: "DEPENDENCY_BLOCKED", dependency_operation_id: null });
      expect(await f.repo.readExpenseItemChoices(ctx, item)).toMatchObject({
        waitingForExpense: true, pending: null, needsReview: false,
      });
      expect(await f.repo.readItemExpensePresentation(ctx, item, (_snapshot, ids) => ids)).toEqual([saved.id]);
      expect(await f.repo.readExpenseItemChoices(ctx, randomUUID())).toBeNull();
      if (origin === "accepted Item") {
        const updatePayload = f.sql.prepare("UPDATE sync_operations SET payload_json=? WHERE id=?");
        updatePayload.run(JSON.stringify({ ...pending, epoch: randomUUID() }), action.id!);
        expect(await f.repo.readExpenseItemChoices(ctx, item)).toMatchObject({
          waitingForExpense: false, pending: null, needsReview: false,
        });
        updatePayload.run(String(action.payload_json), action.id!);
      }
      expect(f.sql.prepare("SELECT count(*) AS count FROM ledger_expenses").get()).toEqual({ count: 1 });
      expect(f.sql.prepare("SELECT id,expense_id,sha256 FROM ledger_receipt_assets").all()).toEqual([
        { id: receiptAsset.id, expense_id: draft, sha256: receiptAsset.sha256 },
      ]);
      expect(f.sql.prepare("SELECT COUNT(*) AS count FROM ledger_asset_operations WHERE asset_id=?")
        .get(receiptAsset.id)).toEqual({ count: 2 });
      await f.repo.materializeDeferredExpenseItemRelations(ctx);
      expect((await f.repo.pending(ctx, pending.linkOperationId))
        .some(({ command }) => command.operationId === pending.linkOperationId)).toBe(false);
      await expect(ledger.createExpense(command, [receiptAsset], draft, { ...source, itemId: randomUUID() }))
        .rejects.toThrow("CORE_EXPENSE_SOURCE_CHANGED");

      if (sourceOutcome) {
        const result = await executeCoreCommandV2({
          withLockedCommand: async (_scope, work) => work({
            actor, readReceipt: async () => null, hasLegacyOperation: async () => false,
            canReadReceipt: async () => true, enabledCommands: async () => ["CREATE_ITEM"],
            readLockedGraph: async () => empty, verifyAdmission: async () => undefined,
            lifecycleGraphHash: async () => undefined, commit: async () => randomUUID(),
          }),
        }, account, trip, create, hash, () => stamp);
        if (result.projection !== "FULL") throw Error("FULL_REQUIRED");
        const { receiptSha256: _hash, ...body } = result.receipt;
        const terminal = {
          ...body, outcome: sourceOutcome, errorCode: sourceOutcome === "NO_CHANGE" ? null : "CONFLICT",
          targetVector: body.targetVector.map((entry) => ({ ...entry, committedRevision: null })),
          result: { ...body.result, created: [], changed: [] },
          audit: { ...body.audit, before: [], after: [] },
        };
        await f.repo.applyReceipt(ctx, {
          ...terminal, receiptSha256: await coreHashValue("otr-trip-core-receipt-v2", terminal, hash),
        });
        await f.repo.materializeDeferredExpenseItemRelations(ctx, randomUUID());
        expect(f.sql.prepare("SELECT status FROM sync_operations WHERE id=?").get(action.id!))
          .toEqual({ status: "DEPENDENCY_BLOCKED" });
        await f.repo.materializeDeferredExpenseItemRelations(ctx, trip);
        expect(f.sql.prepare("SELECT status,last_error_code FROM sync_operations WHERE id=?").get(action.id!))
          .toEqual({ status: "CONFLICT", last_error_code: "CORE_EXPENSE_SOURCE_CREATE_REJECTED" });
        expect(await ledger.getOperationResult(createId)).toMatchObject({ state: "PENDING_SYNC" });
        expect(f.sql.prepare("SELECT COUNT(*) AS count FROM sync_operations WHERE id=?")
          .get(pending.linkOperationId)).toEqual({ count: 0 });
        return;
      }

      const serverId = randomUUID();
      const executeCommand = vi.fn(async ({ command: wire }: { command: ExpenseCommandRequest }) => ({
        serverId, revision: 1, updatedAt: stamp, idempotentReplay: false,
        entity: { ...command, id: serverId, revision: 1, description: null, createdAt: stamp,
          updatedAt: stamp, deletedAt: null, businessStatus: "ACCEPTED" as const,
          settlementParticipation: "INCLUDED" as const, paymentRecords: [], auditEvents: [],
          valuation: command.valuation && { ...command.valuation, id: randomUUID() } },
        receipt: { operationId: wire.envelope.commandId, commandId: wire.envelope.commandId,
          idempotencyKey: wire.envelope.idempotencyKey, intentSequence: wire.envelope.intentSequence,
          expenseId: serverId, commandType: "CREATE" as const,
          disposition: origin === "Ledger rejected" ? "KEPT_SERVER" as const : "APPLIED" as const,
          canonicalRevision: 1 },
      }));
      await createSyncEngine(
        createSyncOperationRepository(f.database, async () => account),
        createLedgerExpenseSyncWorker(ledger, {
          executeCommand, createExpense: vi.fn(), updateExpense: vi.fn(), deleteExpense: vi.fn(), restoreExpense: vi.fn(),
        }),
        undefined, (op) => op.id === createId,
      ).run("AUTHENTICATED_ONLINE");
      expect(executeCommand).toHaveBeenCalledOnce();
      expect((await ledger.getOperationResult(createId))?.state).toBe("SERVER_CONFIRMED");
      expect((await f.repo.pending(ctx, pending.linkOperationId))
        .some(({ command }) => command.operationId === pending.linkOperationId)).toBe(false);
      if (origin === "Expense deleted" || origin === "Pending Item expense deleted") {
        const deletion = await ledger.tombstoneExpense(draft, "Explicitly delete this Expense");
        const deleteId = deletion.operationId;
        if (!deleteId) throw Error("Expected original Ledger DELETE operation");
        await f.repo.materializeDeferredExpenseItemRelations(ctx, trip);
        expect(f.sql.prepare("SELECT status FROM sync_operations WHERE id=?").get(action.id!))
          .toEqual({ status: "DEPENDENCY_BLOCKED" });
        const applied = await executeCommand.mock.results[0]!.value;
        const deleteTransport = vi.fn(async ({ command: wire }: { command: ExpenseCommandRequest }) => ({
          ...applied, revision: 2,
          entity: { ...applied.entity, revision: 2, businessStatus: "DELETED" as const, deletedAt: stamp },
          receipt: { ...applied.receipt, operationId: wire.envelope.commandId,
            commandId: wire.envelope.commandId, idempotencyKey: wire.envelope.idempotencyKey,
            intentSequence: wire.envelope.intentSequence, commandType: "DELETE" as const, canonicalRevision: 2 },
        }));
        await createSyncEngine(
          createSyncOperationRepository(f.database, async () => account),
          createLedgerExpenseSyncWorker(ledger, {
            executeCommand: deleteTransport, createExpense: vi.fn(), updateExpense: vi.fn(),
            deleteExpense: vi.fn(), restoreExpense: vi.fn(),
          }),
          undefined, (op) => op.id === deleteId,
        ).run("AUTHENTICATED_ONLINE");
        expect((await ledger.getOperationResult(deleteId))?.state).toBe("SERVER_CONFIRMED");
        await expect(f.repo.materializeDeferredExpenseItemRelations(ctx, trip)).resolves.toBe(true);
        await expect(f.repo.materializeDeferredExpenseItemRelations(ctx, trip)).resolves.toBe(false);
        expect(f.sql.prepare("SELECT status,last_error_code FROM sync_operations WHERE id=?").get(action.id!))
          .toEqual({ status: "CONFLICT", last_error_code: "LEDGER_EXPENSE_DELETED" });
        expect(await f.repo.readExpenseItemChoices(ctx, item)).toMatchObject({
          waitingForExpense: false, pending: null, needsReview: true,
        });
        expect(f.sql.prepare("SELECT COUNT(*) AS count FROM sync_operations WHERE id=?")
          .get(pending.linkOperationId)).toEqual({ count: 0 });
        return;
      }
      if (origin === "cancelled Item" || origin === "Ledger rejected") {
        if (origin === "cancelled Item") {
          graph.itinerary_events[0].status = "cancelled";
          const cancelled = await collection(true, graph, false, {
            epoch: snapshot.manifest.epoch, revision: 2, accessRevision: 1, generatedAt: stamp,
          });
          await f.repo.install(await f.repo.beginRefresh(ctx, 1), cancelled.manifest, cancelled.pages);
        }
        await f.repo.materializeDeferredExpenseItemRelations(ctx);
        expect(f.sql.prepare("SELECT status,last_error_code FROM sync_operations WHERE id=?").get(action.id!))
          .toEqual({ status: "CONFLICT", last_error_code: origin === "cancelled Item"
            ? "CORE_EXPENSE_SOURCE_UNAVAILABLE" : "LEDGER_EXPENSE_CREATE_REJECTED" });
        expect((await f.repo.pending(ctx, pending.linkOperationId))
          .some(({ command }) => command.operationId === pending.linkOperationId)).toBe(false);
        expect((await ledger.getExpense(draft))?.serverId).toBe(serverId);
        return;
      }
      if (!acceptedItem) {
        const independentlyVisible = await collection(true, graph, false, {
          epoch: snapshot.manifest.epoch, revision: 2, accessRevision: 1, generatedAt: stamp,
        });
        await f.repo.install(
          await f.repo.beginRefresh(ctx, 1), independentlyVisible.manifest, independentlyVisible.pages,
        );
        await f.repo.materializeDeferredExpenseItemRelations(ctx);
        expect((await f.repo.pending(ctx, pending.linkOperationId))
          .some(({ command }) => command.operationId === pending.linkOperationId)).toBe(false);
        const result = await executeCoreCommandV2({
          withLockedCommand: async (_scope, work) => work({
            actor, readReceipt: async () => null, hasLegacyOperation: async () => false,
            canReadReceipt: async () => true, enabledCommands: async () => ["CREATE_ITEM"],
            readLockedGraph: async () => empty, verifyAdmission: async () => undefined,
            lifecycleGraphHash: async () => undefined, commit: async () => randomUUID(),
          }),
        }, account, trip, create, hash, () => stamp);
        if (result.projection !== "FULL") throw Error("FULL_REQUIRED");
        expect(result.receipt.outcome).toBe("APPLIED");
        await f.repo.applyReceipt(ctx, result.receipt);
        await createSyncOperationRepository(f.database, async () => account)
          .markCompleted(create.operationId);
        f.sql.prepare("UPDATE sync_operations SET entity_id=? WHERE id=?")
          .run(randomUUID(), create.operationId);
        await f.repo.materializeDeferredExpenseItemRelations(ctx, trip);
        expect(f.sql.prepare("SELECT COUNT(*) AS count FROM sync_operations WHERE id=?")
          .get(pending.linkOperationId)).toEqual({ count: 0 });
        f.sql.prepare("UPDATE sync_operations SET entity_id=? WHERE id=?").run(item, create.operationId);
        // The existing Ledger maintenance deletes aged completed Core queue bookkeeping.
        expect(f.sql.prepare("DELETE FROM sync_operations WHERE id=? AND status='COMPLETED'")
          .run(create.operationId).changes).toBe(1);
      }
      f.sql.close();
      const cold = fixture(path, false);
      await Promise.all([
        cold.repo.materializeDeferredExpenseItemRelations(ctx),
        cold.repo.materializeDeferredExpenseItemRelations(ctx),
      ]);
      const link = (await cold.repo.pending(ctx, pending.linkOperationId))
        .find(({ command }) => command.operationId === pending.linkOperationId);
      expect(link?.command).toMatchObject({
        command: "LINK_EXPENSE", operationId: pending.linkOperationId,
        target: { kind: "EXPENSE_LINK", id: pending.linkId },
        tripId: trip, payload: { expenseId: serverId, targetId: item, expectedExpenseRevision: 1 },
      });
      expect(cold.sql.prepare("SELECT COUNT(*) AS count FROM sync_operations WHERE id=?")
        .get(pending.linkOperationId)).toEqual({ count: 1 });
      expect(cold.sql.prepare("SELECT status FROM sync_operations WHERE id=?").get(action.id!))
        .toEqual({ status: "COMPLETED" });
      expect(await cold.repo.readExpenseItemChoices(ctx, item)).toMatchObject({
        waitingForExpense: false, pending: pending.linkOperationId, needsReview: false,
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects a foreign, missing or stale Item before inserting any Expense or action", async () => {
    const f = fixture();
    const ledger = createLedgerExpenseRepository(
      f.database, async () => account, f.repo.readNewExpenseItemSourceWithinTransaction,
    );
    await expect(ledger.createExpense(intent(), [], randomUUID(), {
      generation: getAccountGeneration(), itemId: item,
    })).rejects.toThrow("CORE_EXPENSE_SOURCE_UNAVAILABLE");
    await expect(ledger.createExpense(intent(), [], randomUUID(), {
      generation: getAccountGeneration() - 1, itemId: item,
    })).rejects.toThrow("Account changed");
    expect(f.sql.prepare("SELECT count(*) AS count FROM ledger_expenses").get()).toEqual({ count: 0 });
    expect(f.sql.prepare("SELECT count(*) AS count FROM sync_operations").get()).toEqual({ count: 0 });
  });
});

it("queues expense relations with fresh CAS, and uses the owning Item rather than the link as the sync target proof", async () => {
  const f = fixture();
  const ctx = await f.repo.captureContext(trip);
  const expenseId = randomUUID(), secondExpense = randomUUID();
  const activity = () => ({
    ...sparse(), command: "CREATE_ITEM",
    payload: { family: "P1", core: { title: "QA P1" },
      schedule: { start: coreDateBoundary("2026-11-02") }, ...coreDefaults("organizer") },
  });
  const accepted = applyCoreCommand(emptyCoreGraph(), activity(), actor, stamp).graph;
  const epoch = randomUUID();
  async function install(graph: ReturnType<typeof emptyCoreGraph>, revision: number) {
    const bundle = await buildCoreActorCollection(graph, actor,
      { epoch, revision, accessRevision: 1, generatedAt: stamp },
      [{ person_id: person, account_id: account, active: true, participating: true, revision: 1 }],
      hash, [], [expenseId]);
    await f.repo.install(await f.repo.beginRefresh(ctx, 1), bundle.manifest, bundle.pages);
  }
  function seedLedger(sql: DatabaseSync) {
    sql.prepare(`INSERT INTO ledger_actor_context
      (user_id,journey_id,member_id,role,capabilities_json,updated_at) VALUES(?,?,?,'owner','{}',?)`)
      .run(account, trip, person, stamp);
    for (const id of [expenseId, secondExpense]) {
      sql.prepare(`INSERT INTO ledger_expenses
        (id,server_id,journey_id,creator_member_id,payer_member_id,title,category,occurred_at,
        original_amount_minor,original_currency,original_scale,business_status,revision,server_revision,
        sync_status,created_at,updated_at)
        VALUES(?,?,?,?,?,'QA expense','transport',?,12345,'NZD',2,'ACCEPTED',1,1,'SYNCED',?,?)`)
        .run("local-" + id, id, trip, person, person, stamp, stamp, stamp);
    }
  }
  seedLedger(f.sql);
  await install(accepted, 1);
  const initial = { itemRevision: 1, accessRevision: 1, expenseId, expenseRevision: 1, linkId: null };
  expect(await f.repo.readExpenseItemChoices(await f.repo.captureContext(randomUUID()), item)).toBeNull();
  const blocked = structuredClone(accepted);
  blocked.itinerary_events[0].status = "cancelled";
  await install(blocked, 2);
  expect(await f.repo.readExpenseItemChoices(ctx, item)).toBeNull();
  await install(accepted, 3);
  await expect(f.repo.enqueueExpenseItemRelation(ctx, item, { ...initial, expenseRevision: 2 }))
    .rejects.toThrow("CORE_EXPENSE_LINK_STALE");
  const operationId = await f.repo.enqueueExpenseItemRelation(ctx, item, initial);
  const pending = await f.repo.pending(ctx, operationId);
  const command = pending[0].command;
  const linkId = command.target.id;
  expect(command).toMatchObject({ operationId, command: "LINK_EXPENSE", target: { kind: "EXPENSE_LINK" },
    baseVector: [{ kind: "EXPENSE_LINK", id: linkId, revision: null }, { kind: "ITEM", id: item, revision: 1 }] });
  expect(normalManualQueueCommand({ id: operationId, trip_id: trip, entity_id: linkId,
    entity_type: "TRIP_CORE_V2", operation_type: "CORE_V2_COMMAND",
    idempotency_key: operationId, payload_json: JSON.stringify(command) })).toEqual(command);
  await expect(f.repo.enqueueExpenseItemRelation(ctx, item, initial)).rejects.toThrow("CORE_EXPENSE_LINK_PENDING");
  expect(await f.repo.readExpenseItemChoices(ctx, item)).toMatchObject({ pending: operationId });

  const proof = { actorAccountId: account, tripId: trip, linkId, expenseId, itemId: item, expenseRevision: 1 };
  const linked = applyCoreCommand(accepted, command, actor, stamp, false, undefined, false, undefined, undefined, proof);
  expect(linked.graph.expense_links).toMatchObject([{ id: linkId, expense_id: expenseId, target_id: item }]);
  f.sql.prepare("UPDATE trip_core_pending_intents SET state='CONFLICT' WHERE operation_id=?")
    .run(operationId);
  expect(await f.repo.readExpenseItemChoices(ctx, item)).toMatchObject({
    pending: null, needsReview: true,
  });
  async function applyExpenseReceipt(input: typeof command, graph: typeof accepted) {
    const receipt = await executeCoreCommandV2({
      withLockedCommand: async (_scope, work) => work({
        actor,
        readReceipt: async () => null,
        hasLegacyOperation: async () => false,
        canReadReceipt: async () => true,
        enabledCommands: async () => ["LINK_EXPENSE", "UNLINK_EXPENSE"],
        readLockedGraph: async () => graph,
        verifyAdmission: async () => undefined,
        verifyExpenseLink: async () => proof,
        lifecycleGraphHash: async () => undefined,
        commit: async () => randomUUID(),
      }),
    }, account, trip, input, hash, () => stamp);
    if (receipt.projection !== "FULL") throw Error("FULL_REQUIRED");
    expect(receipt.receipt.outcome).toBe("APPLIED");
    await f.repo.applyReceipt(ctx, receipt.receipt);
  }
  await applyExpenseReceipt(command, accepted);
  // A newer Item alone is insufficient if the expected link has not arrived.
  await install({ ...linked.graph, expense_links: [] }, 4);
  expect(await f.repo.readExpenseItemChoices(ctx, item)).toMatchObject({ pending: operationId });
  const { refreshCoreDownstream } = await import("../sync/tripDownstreamCoordinator");
  const missingLink = await buildCoreActorCollection({ ...linked.graph, expense_links: [] }, actor,
    { epoch, revision: 4, accessRevision: 1, generatedAt: stamp },
    [{ person_id: person, account_id: account, active: true, participating: true, revision: 1 }],
    hash, [], [expenseId]);
  const unchangedMissing = { collection: async () => missingLink };
  expect(await refreshCoreDownstream(f.repo, ctx, unchangedMissing)).toBe(false);
  expect(await refreshCoreDownstream(f.repo, ctx, unchangedMissing)).toBe(false);
  await install(linked.graph, 5);
  // Model an installed older client that accepted the same collection but left the receipt pending.
  f.sql.prepare("UPDATE trip_core_pending_intents SET reconciled_revision=NULL WHERE operation_id=?")
    .run(operationId);
  const acceptedLink = await buildCoreActorCollection(linked.graph, actor,
    { epoch, revision: 5, accessRevision: 1, generatedAt: stamp },
    [{ person_id: person, account_id: account, active: true, participating: true, revision: 1 }],
    hash, [], [expenseId]);
  const sameRevision = { collection: async () => acceptedLink };
  expect(await refreshCoreDownstream(f.repo, ctx, sameRevision)).toBe(true);
  expect(await refreshCoreDownstream(f.repo, ctx, sameRevision)).toBe(false);
  expect(await f.repo.readExpenseItemChoices(ctx, item)).toMatchObject({
    pending: null, choices: expect.arrayContaining([expect.objectContaining({ expenseId, linkId })]),
  });
  const originalUnlinkId = await f.repo.enqueueExpenseItemRelation(ctx, item, { ...initial, linkId, itemRevision: 2 });
  const originalUnlink = (await f.repo.pending(ctx, originalUnlinkId))[0].command;
  await applyExpenseReceipt(originalUnlink, linked.graph);
  const withoutLink = applyCoreCommand(linked.graph, originalUnlink, actor, stamp, false,
    undefined, false, undefined, undefined, proof).graph;
  // An advanced Item still cannot reconcile UNLINK while the same edge remains visible.
  await install({ ...withoutLink, expense_links: linked.graph.expense_links }, 6);
  expect(await f.repo.readExpenseItemChoices(ctx, item)).toMatchObject({ pending: originalUnlinkId });
  await install(withoutLink, 7);
  expect(await f.repo.readExpenseItemChoices(ctx, item)).toMatchObject({
    pending: null, choices: expect.arrayContaining([expect.objectContaining({ expenseId, linkId: null })]),
  });
  const folder = mkdtempSync(join(tmpdir(), "otr-r15-"));
  folders.push(folder);
  const path = join(folder, "cold.sqlite");
  const clean = fixture(path);
  seedLedger(clean.sql);
  const financialRows = clean.sql.prepare("SELECT * FROM ledger_expenses ORDER BY id").all();
  const cleanCtx = await clean.repo.captureContext(trip);
  const readback = await buildCoreActorCollection(linked.graph, actor,
    { epoch, revision: 2, accessRevision: 1, generatedAt: stamp },
    [{ person_id: person, account_id: account, active: true, participating: true, revision: 1 }],
    hash, [], [expenseId]);
  await clean.repo.install(await clean.repo.beginRefresh(cleanCtx, 1), readback.manifest, readback.pages);
  await expect(clean.repo.enqueueExpenseItemRelation(cleanCtx, item, { ...initial, linkId }))
    .rejects.toThrow("CORE_EXPENSE_LINK_STALE");
  const unlinkId = await clean.repo.enqueueExpenseItemRelation(cleanCtx, item, { ...initial, linkId, itemRevision: 2 });
  const unlink = (await clean.repo.pending(cleanCtx, unlinkId))[0].command;
  expect(unlink).toMatchObject({ command: "UNLINK_EXPENSE", target: { id: linkId },
    baseVector: [{ kind: "EXPENSE_LINK", id: linkId, revision: 1 }, { kind: "ITEM", id: item, revision: 2 }] });
  const secondItem = randomUUID();
  let graph = applyCoreCommand(linked.graph, {
    ...activity(), target: { kind: "ITEM", id: secondItem },
    baseVector: [{ kind: "ITEM", id: secondItem, revision: null }],
  }, actor, stamp).graph;
  for (const [nextItem, nextExpense, itemRevision] of [
    [secondItem, expenseId, 1], [item, secondExpense, 2],
  ] as const) {
    const nextLink = randomUUID();
    const next = { ...command, operationId: randomUUID(), target: { kind: "EXPENSE_LINK", id: nextLink },
      baseVector: [{ kind: "EXPENSE_LINK", id: nextLink, revision: null },
        { kind: "ITEM", id: nextItem, revision: itemRevision }],
      payload: { expenseId: nextExpense, targetKind: "ITEM", targetId: nextItem, expectedExpenseRevision: 1 } };
    graph = applyCoreCommand(graph, next, actor, stamp, false, undefined, false, undefined, undefined,
      { ...proof, linkId: nextLink, expenseId: nextExpense, itemId: nextItem }).graph;
  }
  expect(graph.expense_links.filter((row) => row.expense_id === expenseId)).toHaveLength(2);
  expect(graph.expense_links.filter((row) => row.target_id === item)).toHaveLength(2);
  const updatedUnlink = { ...unlink, baseVector: [{ kind: "EXPENSE_LINK", id: linkId, revision: 1 },
    { kind: "ITEM", id: item, revision: 3 }] };
  const beforeUnlink = await buildCoreActorCollection(graph, actor,
    { epoch, revision: 3, accessRevision: 1, generatedAt: stamp },
    [{ person_id: person, account_id: account, active: true, participating: true, revision: 1 }],
    hash, [], [expenseId, secondExpense]);
  await clean.repo.install(await clean.repo.beginRefresh(cleanCtx, 1), beforeUnlink.manifest, beforeUnlink.pages);
  const acceptedMany = await clean.repo.acceptedSnapshot(cleanCtx);
  expect(acceptedMany?.graph.expense_links).toEqual(expect.arrayContaining([
    expect.objectContaining({ expense_id: expenseId, target_id: item }),
    expect.objectContaining({ expense_id: expenseId, target_id: secondItem }),
    expect.objectContaining({ expense_id: secondExpense, target_id: item }),
  ]));

  const removed = applyCoreCommand(graph, updatedUnlink, actor, stamp, false,
    undefined, false, undefined, undefined, proof).graph;
  expect(removed.expense_links).toEqual(graph.expense_links.filter((row) => row.id !== linkId));
  const independent = await buildCoreActorCollection(removed, actor,
    { epoch, revision: 4, accessRevision: 1, generatedAt: stamp },
    [{ person_id: person, account_id: account, active: true, participating: true, revision: 1 }],
    hash, [], [expenseId, secondExpense]);
  await clean.repo.install(await clean.repo.beginRefresh(cleanCtx, 1), independent.manifest, independent.pages);
  clean.sql.close();
  const reopened = fixture(path, false);
  const cold = await reopened.repo.acceptedSnapshot(cleanCtx);
  expect(cold?.graph.expense_links).toHaveLength(2);
  expect(cold?.graph.expense_links).toEqual(expect.arrayContaining([
    expect.objectContaining({ expense_id: expenseId, target_id: secondItem }),
    expect.objectContaining({ expense_id: secondExpense, target_id: item }),
  ]));
  expect(reopened.sql.prepare("SELECT * FROM ledger_expenses ORDER BY id").all()).toEqual(financialRows);
  await reopened.repo.revoke(cleanCtx, 2);
  await expect(reopened.repo.readExpenseItemChoices(cleanCtx, item)).rejects.toThrow();
});

describe("Core SQLite54 account partition and durable offline foundation", () => {
  it("rejects stale generations, invalid certificates and duplicate accepted actor bindings for connections", async () => {
    const f = fixture(),
      ctx = await f.repo.captureContext(trip),
      bundle = await collection();
    await f.repo.install(
      await f.repo.beginRefresh(ctx, 1),
      bundle.manifest,
      bundle.pages,
    );
    const otherTrip = await f.repo.captureContext(randomUUID());
    expect(await f.repo.readAcceptedPeopleConnections(otherTrip)).toBeNull();
    const read = f.database.getFirstAsync.bind(f.database);
    const versionFault = vi
      .spyOn(f.database, "getFirstAsync")
      .mockImplementation(async (query, ...args) => {
        const row = await read<Record<string, unknown>>(query, ...args);
        return row &&
          query.includes("FROM trip_core_read_certificates") &&
          "business_version" in row
          ? { ...row, business_version: 1 }
          : row;
      });
    await expect(f.repo.readAcceptedPeopleConnections(ctx)).rejects.toThrow(
      "CORE_READ_VERSION_MISMATCH",
    );
    versionFault.mockRestore();
    f.sql
      .prepare(
        "INSERT INTO trip_core_person_bindings(account_id,trip_id,person_id,linked_account_id,active,participating) VALUES(?,?,?,?,1,0)",
      )
      .run(account, trip, randomUUID(), account);
    await expect(f.repo.readAcceptedPeopleConnections(ctx)).rejects.toThrow(
      "CORE_PERSON_BINDING_MISMATCH",
    );
    const lease = await beginAccountTransition();
    endAccountTransition(lease);
    await expect(f.repo.readAcceptedPeopleConnections(ctx)).rejects.toThrow(
      "Account changed",
    );
  });
  it("projects only active accepted connections without exposing account IDs or confusing participation", async () => {
    const f = fixture(),
      ctx = await f.repo.captureContext(trip);
    expect(await f.repo.readAcceptedPeopleConnections(ctx)).toBeNull();
    const bundle = await collection(false);
    await f.repo.install(
      await f.repo.beginRefresh(ctx, 1),
      bundle.manifest,
      bundle.pages,
    );
    const foreign = randomUUID(),
      unlinked = randomUUID(),
      inactive = randomUUID();
    const insert = f.sql.prepare(
      "INSERT INTO trip_core_person_bindings(account_id,trip_id,person_id,linked_account_id,active,participating) VALUES(?,?,?,?,?,?)",
    );
    insert.run(account, trip, foreign, randomUUID(), 1, 0);
    insert.run(account, trip, unlinked, null, 1, 1);
    insert.run(account, trip, inactive, randomUUID(), 0, 1);
    const result = await f.repo.readAcceptedPeopleConnections(ctx);
    expect(result?.certificate).toEqual(
      (await f.repo.acceptedSnapshot(ctx))?.certificate,
    );
    expect(result?.people).toEqual(
      [
        { personId: person, connected: true, isCurrentActor: true },
        { personId: foreign, connected: true, isCurrentActor: false },
        { personId: unlinked, connected: false, isCurrentActor: false },
      ].sort((a, b) => a.personId.localeCompare(b.personId)),
    );
    expect(await f.repo.pending(ctx)).toEqual([]);
    f.sql.prepare("UPDATE trip_core_scopes SET access_revision=access_revision+1").run();
    await expect(f.repo.readAcceptedPeopleConnections(ctx)).rejects.toThrow(
      "CORE_READ_ACCESS_MISMATCH",
    );
    f.sql.prepare("UPDATE trip_core_scopes SET revoked=1").run();
    await expect(f.repo.readAcceptedPeopleConnections(ctx)).rejects.toThrow(
      "CORE_ACCESS_REVOKED",
    );
    f.switchTo(randomUUID());
    await expect(f.repo.readAcceptedPeopleConnections(ctx)).rejects.toThrow(
      "Account changed",
    );
  });
  it("installs Journey negotiation changes even when business revisions are unchanged", async () => {
    const f = fixture();
    const context = await f.repo.captureContext(trip);
    const graph = applyCoreCommand(emptyCoreGraph(), sparse(), actor, stamp).graph;
    const state = {
      epoch: randomUUID(),
      revision: 1,
      accessRevision: 1,
      generatedAt: stamp,
    };
    const bindings = [
      {
        person_id: person,
        account_id: account,
        active: true,
        participating: true,
        revision: 1,
      },
    ];
    const read = (journey?: 1) =>
      buildCoreActorCollection(
        graph,
        actor,
        state,
        bindings,
        hash,
        [],
        [],
        [],
        undefined,
        false,
        new Set(),
        journey,
      );
    const { refreshCoreDownstream } = await import("../sync/tripDownstreamCoordinator");
    const { authorizedTripVersionFromCollection } =
      await import("../../domain/trip/tripAuthorizedVersion");
    const tokens: string[] = [];
    for (const journey of [undefined, 1, undefined] as const) {
      const bundle = await read(journey);
      tokens.push(
        (await authorizedTripVersionFromCollection(bundle, account, trip, hash)).token,
      );
      const transport = { collection: async () => bundle };
      expect(await refreshCoreDownstream(f.repo, context, transport)).toBe(true);
      expect(
        (await f.repo.acceptedSnapshot(context))?.certificate.flight_journey_version ?? 0,
      ).toBe(journey ?? 0);
      expect(await refreshCoreDownstream(f.repo, context, transport)).toBe(false);
    }
    expect(tokens[0]).not.toBe(tokens[1]);
    expect(tokens[0]).toBe(tokens[2]);
  });

  it("recovers a normal downstream refresh interrupted after the access revision advanced", async () => {
    const f = fixture();
    const context = await f.repo.captureContext(trip);
    const first = await collection();
    await f.repo.install(await f.repo.beginRefresh(context, 1), first.manifest, first.pages);
    const next = await collection(true, undefined, false, {
      epoch: first.manifest.epoch, revision: 2, accessRevision: 2, generatedAt: stamp,
    });
    // An interrupted install leaves the old collection stored but ineligible for reads.
    await f.repo.beginRefresh(context, 2);
    await expect(f.repo.readAcceptedPeopleConnections(context)).rejects.toThrow("CORE_READ_ACCESS_MISMATCH");
    const { refreshCoreDownstream } = await import("../sync/tripDownstreamCoordinator");
    await expect(refreshCoreDownstream(f.repo, context, { collection: async () => first }))
      .rejects.toThrow("STALE_ACCESS_REVISION");
    const transport = { collection: vi.fn(async () => next) };
    await expect(refreshCoreDownstream(f.repo, context, transport)).resolves.toBe(true);
    expect(transport.collection).toHaveBeenCalledExactlyOnceWith(context);
    expect((await f.repo.readAcceptedPeopleConnections(context))?.certificate.access_revision).toBe(2);
    f.sql.prepare("UPDATE trip_core_scopes SET revoked=1 WHERE account_id=? AND trip_id=?")
      .run(account, trip);
    await expect(refreshCoreDownstream(f.repo, context, transport)).rejects.toThrow("CORE_ACCESS_REVOKED");
    expect(transport.collection).toHaveBeenCalledTimes(1);
  });
  it("versioned downstream derives its token from the exact applied collection", async () => {
    const f = fixture();
    const context = await f.repo.captureContext(trip);
    const bundle = await collection();
    const { refreshCoreDownstreamVersioned } =
      await import("../sync/tripDownstreamCoordinator");
    const { authorizedTripVersionFromCollection } =
      await import("../../domain/trip/tripAuthorizedVersion");
    const transport = { collection: vi.fn(async () => bundle) };
    const expected = await authorizedTripVersionFromCollection(
      bundle,
      account,
      trip,
      hash,
    );
    const first = await refreshCoreDownstreamVersioned(f.repo, context, transport, hash);
    expect(first).toEqual({ changed: true, version: expected.token });
    expect((await f.repo.acceptedSnapshot(context))?.graph.itinerary_events[0].id).toBe(
      item,
    );
    const again = await refreshCoreDownstreamVersioned(f.repo, context, transport, hash);
    expect(again).toEqual({ changed: false, version: expected.token });
    expect(transport.collection).toHaveBeenCalledTimes(2);
  });
  it("versioned downstream never returns a token for a rejected collection apply", async () => {
    const f = fixture();
    const context = await f.repo.captureContext(trip);
    const bundle = await collection();
    const { refreshCoreDownstreamVersioned } =
      await import("../sync/tripDownstreamCoordinator");
    const core = {
      acceptedSnapshot: f.repo.acceptedSnapshot,
      refresh: vi.fn(async () => {
        throw Error("APPLY_FAILED");
      }),
    };
    await expect(
      refreshCoreDownstreamVersioned(
        core,
        context,
        { collection: async () => bundle },
        hash,
      ),
    ).rejects.toThrow("APPLY_FAILED");
    expect(await f.repo.acceptedSnapshot(context)).toBeNull();
  });
  it("uses a saved structured stay area after authorized Core read and SQLite reopen", async () => {
    const folder = mkdtempSync(join(tmpdir(), "otr-n29-place-"));
    folders.push(folder);
    const path = join(folder, "local.sqlite");
    const warm = fixture(path);
    const context = await warm.repo.captureContext(trip);
    const place = corePlaceSchema.parse({
      ...Object.fromEntries(Object.keys(corePlaceSchema.shape).map((key) => [key, null])),
      accepted_address: "Synthetic Auckland stay",
      accepted_address_locality: "Auckland",
      accepted_address_region: "Auckland Region",
      accepted_address_country: "New Zealand",
      accepted_latitude: -36.85,
      accepted_longitude: 174.76,
      location_input_revision: 1,
      spatial_provenance_refs: { source: "MANUAL_USER_REVIEWED_APPLE_SELECTION_V1" },
    });
    const graph = applyCoreCommand(
      emptyCoreGraph(),
      {
        ...sparse(),
        command: "CREATE_ITEM",
        payload: {
          family: "P3",
          core: { title: "Synthetic stay" },
          schedule: {
            start: coreDateBoundary("2026-12-14"),
            end: coreDateBoundary("2026-12-17"),
          },
          ...coreDefaults("organizer"),
          place,
        },
      },
      actor,
      stamp,
    ).graph;
    const bundle = await collection(true, graph);
    expect(
      bundle.pages.flatMap((page) => page.records).find((record) => record.id === item),
    ).toMatchObject({ body: { ...place, spatial_provenance_refs: null } });
    await warm.repo.install(
      await warm.repo.beginRefresh(context, bundle.manifest.revision),
      bundle.manifest,
      bundle.pages,
    );
    warm.sql.close();
    const cold = fixture(path, false);
    const { createCoreP6DayFeedReader } = await import("./tripCoreV2P6DayFeedRepository");
    const observed = await createCoreP6DayFeedReader(cold.repo)(trip);
    expect(observed?.projection.items[0]?.place).toMatchObject({
      acceptedAddress: "Synthetic Auckland stay",
      acceptedAddressLocality: "Auckland",
      acceptedAddressRegion: "Auckland Region",
      acceptedAddressCountry: "New Zealand",
      latitude: -36.85,
      longitude: 174.76,
    });
    const { resolveDayHeaderDestination } =
      await import("../../features/day-feed/dayHeaderDestinationRead");
    expect(
      resolveDayHeaderDestination(
        { accountId: account, tripId: trip, generation: 1, items: observed?.projection.items ?? [] },
        "2026-12-15",
      ),
    ).toEqual({ kind: "single", source: "stay", label: "Auckland" });
  });
  it("pulls another client's P3 Create/Edit/Skip, survives SQLite reopen and preserves a competing local intent", async () => {
    const folder = mkdtempSync(join(tmpdir(), "otr-downstream-p3-"));
    folders.push(folder);
    const path = join(folder, "local.sqlite");
    const f = fixture(path),
      context = await f.repo.captureContext(trip);
    const { refreshCoreDownstream } = await import("../sync/tripDownstreamCoordinator");
    const create = {
      ...sparse(),
      command: "CREATE_ITEM",
      payload: {
        family: "P3",
        core: { title: "Remote stay" },
        schedule: {
          start: coreDateBoundary("2026-12-14"),
          end: coreDateBoundary("2026-12-17"),
        },
        ...coreDefaults("member"),
      },
    };
    let graph = applyCoreCommand(emptyCoreGraph(), create, actor, stamp).graph;
    const epoch = randomUUID();
    const read = (revision: number) => ({
      collection: async () =>
        buildCoreActorCollection(
          graph,
          actor,
          { epoch, revision, accessRevision: 1, generatedAt: stamp },
          [
            {
              person_id: person,
              account_id: account,
              active: true,
              participating: true,
              revision: 1,
            },
          ],
          hash,
        ),
    });
    expect(await refreshCoreDownstream(f.repo, context, read(1))).toBe(true);
    const local = {
      ...sparse(),
      command: "SET_ITEM_TEXT",
      baseVector: [{ kind: "ITEM", id: item, revision: 1 }],
      payload: { title: "Unsent local name" },
    };
    await f.repo.enqueue(context, local);
    const queued = f.sql.prepare("SELECT id,payload_json FROM sync_operations").all();
    const remote = {
      ...local,
      operationId: randomUUID(),
      payload: { title: "Remote renamed stay" },
    };
    graph = applyCoreCommand(graph, remote, actor, stamp).graph;
    expect(await refreshCoreDownstream(f.repo, context, read(2))).toBe(true);
    expect(f.sql.prepare("SELECT id,payload_json FROM sync_operations").all()).toEqual(
      queued,
    );
    expect((await f.repo.pending(context))[0].command.payload).toEqual(local.payload);
    f.sql.close();
    const cold = fixture(path, false),
      coldContext = await cold.repo.captureContext(trip);
    expect(
      (await cold.repo.acceptedSnapshot(coldContext))?.graph.itinerary_events[0].title,
    ).toBe("Remote renamed stay");
    expect((await cold.repo.pending(coldContext))[0].command.operationId).toBe(
      local.operationId,
    );
    graph = applyCoreCommand(
      graph,
      {
        ...remote,
        operationId: randomUUID(),
        command: "SET_ITEM_STATUS",
        baseVector: [{ kind: "ITEM", id: item, revision: 2 }],
        payload: { status: "skipped" },
      },
      actor,
      stamp,
    ).graph;
    expect(await refreshCoreDownstream(cold.repo, coldContext, read(3))).toBe(true);
    const { createCoreP6DayFeedReader } = await import("./tripCoreV2P6DayFeedRepository");
    expect((await createCoreP6DayFeedReader(cold.repo)(trip))?.projection.items).toEqual(
      [],
    );
    expect((await cold.repo.pending(coldContext))[0].command.operationId).toBe(
      local.operationId,
    );
    expect(
      cold.sql.prepare("SELECT count(*) AS n FROM local_trip_containers").get(),
    ).toEqual({ n: 0 });
  });
  it("reads a certified remote Trip without inventing a local Trip Create", async () => {
    const f = fixture();
    const context = await f.repo.captureContext(trip);
    const bundle = await collection();
    const { refreshCoreDownstream } = await import("../sync/tripDownstreamCoordinator");
    expect(
      await refreshCoreDownstream(f.repo, context, { collection: async () => bundle }),
    ).toBe(true);
    const { createCoreP6DayFeedReader } = await import("./tripCoreV2P6DayFeedRepository");
    const read = await createCoreP6DayFeedReader(f.repo)(trip);
    expect(read?.sourceStatus).toBe("CURRENTLY_MATCHES_SOURCE");
    expect(read?.projection.items.map((row) => row.itemId)).toEqual([item]);
    expect(
      f.sql.prepare("SELECT count(*) AS n FROM local_trip_containers").get(),
    ).toEqual({ n: 0 });
    expect(f.sql.prepare("SELECT count(*) AS n FROM sync_operations").get()).toEqual({
      n: 0,
    });
    const generation = f.sql
      .prepare("SELECT refresh_generation FROM trip_core_scopes")
      .get();
    expect((await f.repo.acceptedSnapshot(context))?.certificate).toMatchObject({
      epoch: bundle.manifest.epoch,
      access_revision: bundle.manifest.accessRevision,
      roster_hash: bundle.manifest.participatingRosterHash,
      actor_person_binding_hash: bundle.manifest.actorPersonBindingHash,
      ordinary_order_version: bundle.manifest.ordinaryOrderVersion ?? 0,
    });
    expect(
      await refreshCoreDownstream(f.repo, context, { collection: async () => bundle }),
    ).toBe(false);
    expect(
      f.sql.prepare("SELECT refresh_generation FROM trip_core_scopes").get(),
    ).toEqual(generation);
  });
  it("redacts private Source addresses before actor-specific read hashing while retaining accepted facts", async () => {
    const graph = applyCoreCommand(emptyCoreGraph(), sparse(), actor, stamp).graph;
    const ref = "track-c/field-evidence/" + randomUUID() + "/ORIGIN.local_date";
    graph.itinerary_events[0].start_provenance_refs = { local_date: ref };
    graph.itinerary_events[0].field_state = {
      "itinerary_events.start_local_date": {
        state: "KNOWN",
        origin: "SOURCE",
        protected: false,
        changed_revision: 1,
        evidence_ref: ref,
      },
    };
    const bundle = await collection(true, graph);
    expect(JSON.stringify(bundle)).not.toContain(ref);
    const f = fixture(),
      ctx = await f.repo.captureContext(trip);
    await f.repo.install(
      await f.repo.beginRefresh(ctx, 1),
      bundle.manifest,
      bundle.pages,
    );
    expect((await f.repo.day(ctx, actor, "2026-12-14"))[0].row.rowKey.localDate).toBe(
      "2026-12-14",
    );
  });

  it("recovers a committed lost response after client restart while capability closes, then installs Day and Item read2", async () => {
    const folder = mkdtempSync(join(tmpdir(), "otr-core-recovery-"));
    folders.push(folder);
    const path = join(folder, "core.db");
    let f = fixture(path),
      server = emptyCoreGraph(),
      stored: { domainReceiptId: string; receiptText: string } | null = null,
      dispatches = 0;
    const storage: CoreCommandStorage = {
      async withLockedCommand(scope, work) {
        if (scope.actorAccountId !== account || scope.tripId !== trip)
          throw new Error("NOT_VISIBLE");
        return work({
          actor,
          readReceipt: async () => stored,
          hasLegacyOperation: async () => false,
          canReadReceipt: async () => true,
          enabledCommands: async () => ["CREATE_SPARSE_FLIGHT"],
          readLockedGraph: async () => server,
          verifyAdmission: async () => {},
          lifecycleGraphHash: async () => undefined,
          async commit(mutation, receipt) {
            if (mutation) server = mutation.graph;
            stored = {
              domainReceiptId: randomUUID(),
              receiptText: JSON.stringify(receipt),
            };
            return stored.domainReceiptId;
          },
        });
      },
    };
    const q = sparse(),
      ctx = await f.repo.captureContext(trip);
    await f.repo.enqueue(ctx, q);
    const transport: CoreSyncTransport = {
      capabilities: async () => ({
        ...coreClosedCapabilities,
        activationState: "ENABLED",
        enabledCommands: ["CREATE_SPARSE_FLIGHT"],
        enabledFamilies: ["P2"],
        enabledAdmissionModes: ["MANUAL"],
      }),
      receipt: vi.fn(async () =>
        stored
          ? executeCoreCommandV2(storage, account, trip, q, hash, () => stamp)
          : null),
      submit: async (_context, command, beforeFetch) => {
        expect(command).toEqual(q);
        await beforeFetch?.(() => {});
        expect((await f.repo.pending(ctx, q.operationId))[0].state).toBe("IN_FLIGHT");
        dispatches++;
        await executeCoreCommandV2(storage, account, trip, q, hash, () => stamp);
        throw new ApiClientError("lost response", "network");
      },
    };
    let queue = createSyncOperationRepository(
      f.database,
      async () => account,
      () => stamp,
    );
    await createCoreV2SyncCoordinator(
      queue,
      createCoreV2SyncWorker(f.repo, transport, async () => account, hash),
      f.repo,
      trip,
    ).run("AUTHENTICATED_ONLINE");
    expect(dispatches).toBe(1);
    expect(transport.receipt).not.toHaveBeenCalled();
    expect(server.itinerary_events).toHaveLength(1);
    f.sql.close();
    f = fixture(path, false);
    queue = createSyncOperationRepository(
      f.database,
      async () => account,
      () => stamp,
    );
    f.sql.exec(
      "UPDATE sync_operations SET next_attempt_at=NULL WHERE status='RETRYABLE'",
    );
    transport.capabilities = async () => ({
      ...coreClosedCapabilities,
      activationState: "CLOSED",
      enabledCommands: [],
      enabledFamilies: [],
      enabledAdmissionModes: [],
    });
    await createCoreV2SyncCoordinator(
      queue,
      createCoreV2SyncWorker(f.repo, transport, async () => account, hash),
      f.repo,
      trip,
    ).run("AUTHENTICATED_ONLINE");
    expect(dispatches).toBe(1);
    expect(transport.receipt).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ accountId: account, tripId: trip }), q.operationId,
    );
    expect(f.sql.prepare("SELECT status FROM sync_operations").get()?.status).toBe(
      "COMPLETED",
    );
    const next = await f.repo.captureContext(trip);
    // A valid receipt completes delivery before the accepted collection arrives.
    expect((await f.repo.pending(next))[0].state).toBe("APPLIED");
    const waitingForCollection = await f.repo.manualReadSnapshot(next, actor);
    expect(waitingForCollection.predictedIds.has(item)).toBe(true);
    expect(waitingForCollection.graph.itinerary_events).toHaveLength(1);
    expect(waitingForCollection.operations[0].receiptSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(await f.repo.day(next, actor, "2026-12-14")).toHaveLength(1);
    expect((await f.repo.day(next, actor, "2026-12-14"))[0].localState).toBe("PENDING");
    await f.repo.refresh(next, { collection: async () => collection(true, server) });
    const reconciled = await f.repo.manualReadSnapshot(next, actor, true);
    expect(reconciled.operations).toEqual([]);
    expect(reconciled.predictedIds.size).toBe(0);
    expect(await f.repo.day(next, actor, "2026-12-14")).toHaveLength(1);
    expect((await f.repo.item(next, actor, item))?.localState).toBe("ACCEPTED");
    expect((await f.repo.day(next, actor, "2026-12-14"))[0].localState).toBe("ACCEPTED");
  });

  it("preserves both clients' original edits when the same item changes at the same revision", async () => {
    const folder = mkdtempSync(join(tmpdir(), "otr-core-two-clients-"));
    folders.push(folder);
    const loserPath = join(folder, "offline.sqlite");
    const winnerPath = join(folder, "online.sqlite");
    const offline = fixture(loserPath);
    const online = fixture(winnerPath);
    const epoch = randomUUID();
    const create = {
      ...sparse(),
      command: "CREATE_ITEM",
      payload: {
        family: "P1",
        core: { title: "Original plan" },
        schedule: { start: coreDateBoundary("2026-12-14") },
        ...coreDefaults("member"),
      },
    };
    let server = applyCoreCommand(emptyCoreGraph(), create, actor, stamp).graph;
    const initial = await collection(true, server, false, { epoch, revision: 1, accessRevision: 1, generatedAt: stamp });
    for (const client of [offline, online]) {
      const ctx = await client.repo.captureContext(trip);
      await client.repo.install(await client.repo.beginRefresh(ctx, 1), initial.manifest, initial.pages);
    }
    const edit = (title: string, revision: number) => ({
      ...sparse(),
      command: "SET_ITEM_TEXT",
      baseVector: [{ kind: "ITEM", id: item, revision }],
      payload: { title },
    });
    const stale = edit("Offline title", 1);
    const dependent = edit("Offline revised title", 2);
    const winner = edit("Online title", 1);
    const offlineContext = await offline.repo.captureContext(trip);
    await offline.repo.commitManualBatch(offlineContext, async () => ({
      commands: [stale, dependent],
      dependencies: new Map([[dependent.operationId, stale.operationId]]),
      result: async () => undefined,
    }));
    const onlineContext = await online.repo.captureContext(trip);
    await online.repo.commitManualBatch(onlineContext, async () => ({
      commands: [winner],
      result: async () => undefined,
    }));
    expect(
      (await offline.repo.manualReadSnapshot(offlineContext, actor, true)).graph.itinerary_events[0].title,
    ).toBe("Offline revised title");

    const serverReceipts = new Map<string, { domainReceiptId: string; receiptText: string }>();
    const storage: CoreCommandStorage = {
      async withLockedCommand(scope, work) {
        if (scope.actorAccountId !== account || scope.tripId !== trip) throw Error("NOT_VISIBLE");
        return work({
          actor,
          readReceipt: async () => serverReceipts.get(scope.operationId) ?? null,
          canReadReceipt: async () => true,
          hasLegacyOperation: async () => false,
          enabledCommands: async () => ["SET_ITEM_TEXT"],
          readLockedGraph: async () => server,
          verifyAdmission: async () => {},
          lifecycleGraphHash: async () => undefined,
          async commit(mutation, receipt) {
            if (mutation) server = mutation.graph;
            const stored = { domainReceiptId: randomUUID(), receiptText: JSON.stringify(receipt) };
            serverReceipts.set(scope.operationId, stored);
            return stored.domainReceiptId;
          },
        });
      },
    };
    const sent: string[] = [];
    const transport: Parameters<typeof createCoreV2SyncWorker>[1] = {
      capabilities: async () => ({
        ...coreClosedCapabilities,
        activationState: "ENABLED",
        enabledCommands: ["SET_ITEM_TEXT"],
        enabledFamilies: ["P1"],
        enabledAdmissionModes: ["MANUAL"],
      }),
      receipt: async (_scope, operationId) => {
        const prior = serverReceipts.get(operationId);
        return prior ? { projection: "FULL", domainReceiptId: prior.domainReceiptId, receipt: JSON.parse(prior.receiptText) } : null;
      },
      submit: async (_scope, command, beforeSubmit) => {
        await beforeSubmit?.(() => {});
        sent.push(command.operationId);
        const receipt = await executeCoreCommandV2(storage, account, trip, command, hash, () => stamp);
        if (command.operationId === winner.operationId) throw new ApiClientError("lost response", "network");
        return receipt;
      },
    };
    const synchronize = (client: ReturnType<typeof fixture>, now = stamp) =>
      createCoreV2SyncCoordinator(
        createSyncOperationRepository(client.database, async () => account, () => now),
        createCoreV2SyncWorker(client.repo, transport, async () => account, hash),
        client.repo,
        trip,
      ).run("AUTHENTICATED_ONLINE");

    await synchronize(online);
    expect(await online.repo.retainedReceipt(onlineContext, winner)).toBeNull();
    expect(server.itinerary_events[0]).toMatchObject({ title: "Online title", semantic_revision: 2 });
    await synchronize(offline);
    expect(await offline.repo.retainedReceipt(offlineContext, stale)).toMatchObject({
      operationId: stale.operationId,
      outcome: "CONFLICT",
      errorCode: "REVISION_CONFLICT",
    });

    offline.sql.close();
    online.sql.close();
    const reopenedOffline = fixture(loserPath, false);
    const reopenedOnline = fixture(winnerPath, false);
    const followUp = new Date(Date.now() + 120_000).toISOString();
    const resolved = await collection(true, server, false, { epoch, revision: 2, accessRevision: 1, generatedAt: stamp });
    for (const client of [reopenedOffline, reopenedOnline]) {
      const ctx = await client.repo.captureContext(trip);
      await client.repo.install(await client.repo.beginRefresh(ctx, 1), resolved.manifest, resolved.pages);
      await synchronize(client, followUp);
      expect((await client.repo.acceptedSnapshot(ctx))?.graph.itinerary_events[0]).toMatchObject({
        title: "Online title",
        semantic_revision: 2,
      });
    }

    expect(sent).toEqual([winner.operationId, stale.operationId]);
    expect([...serverReceipts.keys()]).toEqual(sent);
    const recoveredWinner = await reopenedOnline.repo.retainedReceipt(onlineContext, winner);
    expect(recoveredWinner).toEqual(JSON.parse(serverReceipts.get(winner.operationId)!.receiptText));
    expect(
      reopenedOffline.sql.prepare("SELECT status,dependency_operation_id,payload_json FROM sync_operations WHERE id=?").get(dependent.operationId),
    ).toMatchObject({
      status: "DEPENDENCY_BLOCKED",
      dependency_operation_id: stale.operationId,
      payload_json: expect.stringContaining("Offline revised title"),
    });
    const recoveredConflict = await reopenedOffline.repo.retainedReceipt(offlineContext, stale);
    expect(recoveredConflict).toEqual(JSON.parse(serverReceipts.get(stale.operationId)!.receiptText));
    expect(await reopenedOffline.repo.retainedReceipt(offlineContext, dependent)).toBeNull();
    expect(await reopenedOffline.repo.pending(offlineContext)).toEqual(
      expect.arrayContaining([expect.objectContaining({
        command: expect.objectContaining(dependent),
        dependency_operation_id: stale.operationId,
      })]),
    );
  });

  it("keeps a linked non-participating Person authorized and excludes it from the participating roster", async () => {
    const yes = await collection(true),
      no = await collection(false);
    expect(no.manifest.participatingRosterHash).not.toBe(
      yes.manifest.participatingRosterHash,
    );
    const f = fixture(),
      ctx = await f.repo.captureContext(trip),
      refresh = await f.repo.beginRefresh(ctx, 1);
    await f.repo.install(refresh, no.manifest, no.pages);
    expect((await f.repo.day(ctx, actor, "2026-12-14"))[0].row.itemRef).toBe(item);
    expect(
      f.sql.prepare("SELECT active,participating FROM trip_core_person_bindings").get(),
    ).toMatchObject({ active: 1, participating: 0 });
  });
  it("installs an authorized correction without exposing the private predecessor body", async () => {
    const graph = applyCoreCommand(emptyCoreGraph(), sparse(), actor, stamp).graph,
      oldId = randomUUID(),
      newId = randomUUID(),
      other = randomUUID();
    const instruction = {
      trip_id: trip,
      revision: 1,
      owner_account_id: other,
      hidden_at: null,
      created_at: stamp,
      updated_at: stamp,
      field_state: {},
      event_id: item,
      section: "TRANSPORT",
      sensitivity: "NORMAL",
      source_representation_id: null,
    };
    graph.trip_instruction_entries.push(
      {
        ...instruction,
        id: oldId,
        visibility: "PRIVATE",
        body: "private secret",
        supersedes_id: null,
      },
      {
        ...instruction,
        id: newId,
        visibility: "GROUP",
        body: "new authorized guidance",
        supersedes_id: oldId,
      },
    );
    const bundle = await collection(true, graph),
      f = fixture(),
      ctx = await f.repo.captureContext(trip),
      refresh = await f.repo.beginRefresh(ctx, 1);
    expect(JSON.stringify(bundle)).not.toContain("private secret");
    await f.repo.install(refresh, bundle.manifest, bundle.pages);
    expect((await f.repo.readGraph(ctx)).trip_instruction_entries).toHaveLength(1);
    expect((await f.repo.readGraph(ctx)).trip_instruction_entries[0].supersedes_id).toBe(
      oldId,
    );
  });

  it("upgrades SQLite53 without changing historical schema or existing data", () => {
    const sql = new DatabaseSync(":memory:");
    connections.push(sql);
    for (const m of migrations.filter((m) => m.id < 54)) sql.exec(m.sql);
    sql
      .prepare(
        "INSERT INTO sync_operations(id,entity_type,entity_id,operation_type,idempotency_key,payload_json,status,created_at,updated_at,owner_user_id) VALUES('historic','EXPENSE','e','EXPENSE_CREATE','historic','{}','PENDING',?,?,?)",
      )
      .run(stamp, stamp, account);
    const before = sql
      .prepare(
        "SELECT name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .all();
    sql.exec(migrations.find((m) => m.id === 54)!.sql);
    expect(
      before.every(
        (row) =>
          sql
            .prepare("SELECT sql FROM sqlite_master WHERE name=?")
            .get(row.name as string)?.sql === row.sql,
      ),
    ).toBe(true);
    expect(
      sql.prepare("SELECT id FROM sync_operations WHERE id='historic'").get()?.id,
    ).toBe("historic");
  });
  it("rolls back an interrupted additive migration and retries cleanly", () => {
    const sql = new DatabaseSync(":memory:");
    connections.push(sql);
    for (const m of migrations.filter((m) => m.id < 54)) sql.exec(m.sql);
    sql.exec("BEGIN");
    expect(() =>
      sql.exec(migrations.find((m) => m.id === 54)!.sql + "SELECT no_such_column;"),
    ).toThrow();
    sql.exec("ROLLBACK");
    expect(
      sql
        .prepare("SELECT count(*) n FROM sqlite_master WHERE name LIKE 'trip_core_%'")
        .get()?.n,
    ).toBe(0);
    sql.exec(migrations.find((m) => m.id === 54)!.sql);
    expect(
      sql
        .prepare("SELECT name FROM sqlite_master WHERE name='trip_core_pending_intents'")
        .get()?.name,
    ).toBe("trip_core_pending_intents");
  });
  it("atomically saves sparse offline intent, stable UUID, queue identity and restart projection", async () => {
    const folder = mkdtempSync(join(tmpdir(), "otr-core54-"));
    folders.push(folder);
    const path = join(folder, "core.db");
    const f = fixture(path);
    const ctx = await f.repo.captureContext(trip),
      q = sparse();
    expect(await f.repo.enqueue(ctx, q)).toEqual({
      localStatus: "PENDING",
      itemId: item,
      operationId: q.operationId,
    });
    expect(await f.repo.enqueue(ctx, q)).toEqual({
      localStatus: "PENDING",
      itemId: item,
      operationId: q.operationId,
    });
    expect(
      f.sql
        .prepare(
          "SELECT count(*) n FROM sync_operations WHERE operation_type='CORE_V2_COMMAND'",
        )
        .get()?.n,
    ).toBe(1);
    expect(
      f.sql.prepare("SELECT status FROM sync_operations WHERE id=?").get(q.operationId)
        ?.status,
    ).toBe("DEPENDENCY_BLOCKED");
    f.sql.close();
    const restarted = fixture(path, false),
      next = await restarted.repo.captureContext(trip);
    expect((await restarted.repo.pending(next))[0].command.target.id).toBe(item);
    expect((await restarted.repo.day(next, actor, "2026-12-14"))[0].row.position).toBe(
      "TNS",
    );
    expect((await restarted.repo.day(next, actor, "2026-12-14"))[0].localState).toBe(
      "PENDING",
    );
    expect(
      (await restarted.repo.day(next, actor, "2026-12-14"))[0].row.certificateGeneration,
    ).toBe(0);
  });
  it("rejects operation reuse mismatch without changing the queue", async () => {
    const f = fixture(),
      ctx = await f.repo.captureContext(trip),
      q = sparse();
    await f.repo.enqueue(ctx, q);
    await expect(
      f.repo.enqueue(ctx, {
        ...q,
        payload: { ...q.payload, flightNumberLiteral: "NZ1" },
      }),
    ).rejects.toThrow("OPERATION_REUSE_MISMATCH");
    expect(f.sql.prepare("SELECT count(*) n FROM sync_operations").get()?.n).toBe(1);
  });
  it("installs complete hashed actor snapshot and projects accepted Day", async () => {
    const f = fixture(),
      ctx = await f.repo.captureContext(trip),
      refresh = await f.repo.beginRefresh(ctx, 1),
      bundle = await collection();
    await f.repo.install(refresh, bundle.manifest, bundle.pages);
    expect((await f.repo.readGraph(ctx)).itinerary_events[0].id).toBe(item);
    expect(
      (await f.repo.day(ctx, actor, "2026-12-14"))[0].row.certificateGeneration,
    ).toBe(1);
    expect((await f.repo.day(ctx, actor, "2026-12-14"))[0].localState).toBe("ACCEPTED");
    await expect(
      f.repo.day(ctx, { ...actor, personId: randomUUID() }, "2026-12-14"),
    ).rejects.toThrow("CORE_PERSON_BINDING_MISMATCH");
  });
  it("persists revocation even before a first collection or scope exists", async () => {
    const f = fixture(),
      ctx = await f.repo.captureContext(trip);
    await f.repo.revoke(ctx, 2);
    await expect(f.repo.enqueue(ctx, sparse())).rejects.toThrow("CORE_ACCESS_REVOKED");
    await expect(f.repo.beginRefresh(ctx, 1)).rejects.toThrow("CORE_ACCESS_REVOKED");
    expect(f.sql.prepare("SELECT count(*) n FROM sync_operations").get()?.n).toBe(0);
  });
  it("does not advance the revoked scope again for identical or older self-denial evidence", async () => {
    const f = fixture(), ctx = await f.repo.captureContext(trip);
    const bundle = await collection();
    await f.repo.install(await f.repo.beginRefresh(ctx, 1), bundle.manifest, bundle.pages);
    await f.repo.enqueue(ctx, sparse());
    await f.repo.revoke(ctx, 8);
    const snapshot = () => ({
      scope: f.sql.prepare("SELECT * FROM trip_core_scopes WHERE account_id=? AND trip_id=?").get(account, trip),
      queue: f.sql.prepare("SELECT * FROM sync_operations WHERE owner_user_id=? AND trip_id=?").all(account, trip),
    });
    const denied = snapshot();
    await f.repo.revoke(ctx, 8);
    await f.repo.revoke(ctx, 7);
    expect(snapshot()).toEqual(denied);
    await expect(f.repo.readGraph(ctx)).rejects.toThrow("CORE_ACCESS_REVOKED");
    await f.repo.revoke(ctx, 9);
    expect(snapshot().scope).toMatchObject({
      revoked: 1, access_revision: 9,
      refresh_generation: Number(denied.scope?.refresh_generation) + 1,
    });
    const other = await f.repo.captureContext(randomUUID());
    await expect(f.repo.beginRefresh(other, 1)).resolves.toBeDefined();
  });
  it("never treats missing or damaged pages as absence", async () => {
    const f = fixture(),
      ctx = await f.repo.captureContext(trip),
      refresh = await f.repo.beginRefresh(ctx, 1),
      bundle = await collection();
    await f.repo.install(refresh, bundle.manifest, bundle.pages);
    await expect(f.repo.install(refresh, bundle.manifest, [])).rejects.toThrow(
      "CORE_READ_INCOMPLETE",
    );
    const damaged = structuredClone(bundle.pages);
    damaged[0].records = [];
    await expect(f.repo.install(refresh, bundle.manifest, damaged)).rejects.toThrow();
    expect((await f.repo.readGraph(ctx)).itinerary_events).toHaveLength(1);
  });
  it("fences late A responses across A→B→A generation changes", async () => {
    const f = fixture(),
      ctx = await f.repo.captureContext(trip),
      refresh = await f.repo.beginRefresh(ctx, 1),
      bundle = await collection();
    let lease = await beginAccountTransition();
    f.switchTo(randomUUID());
    endAccountTransition(lease);
    const b = await f.repo.captureContext(trip);
    expect(await f.repo.pending(b)).toEqual([]);
    lease = await beginAccountTransition();
    f.switchTo(account);
    endAccountTransition(lease);
    await expect(f.repo.install(refresh, bundle.manifest, bundle.pages)).rejects.toThrow(
      "Account changed",
    );
    const fresh = await f.repo.captureContext(trip);
    expect(await f.repo.pending(fresh)).toEqual([]);
  });
  it("verified self access loss survives disk reopen and cannot install a delayed old collection", async () => {
    const dir = mkdtempSync(join(tmpdir(), "otr-core-member-loss-"));
    folders.push(dir);
    const file = join(dir, "recipient.sqlite"),
      f = fixture(file),
      ctx = await f.repo.captureContext(trip);
    const before = await f.repo.beginRefresh(ctx, 1),
      bundle = await collection();
    await f.repo.install(before, bundle.manifest, bundle.pages);
    await f.repo.enqueue(ctx, sparse());
    const loss = coreAccessLossSchema.parse({
      schemaId: "otr.trip.core-access-loss/1",
      accountId: account,
      tripId: trip,
      personId: person,
      state: "ACCESS_REVOKED",
      coreReference: { epoch: bundle.manifest.epoch, revision: 11, accessRevision: 8 },
    });
    expect(loss.accountId).toBe(ctx.accountId);
    await f.repo.revoke(ctx, loss.coreReference.accessRevision);
    f.sql.close();
    const reopened = fixture(file, false),
      fresh = await reopened.repo.captureContext(trip);
    await expect(reopened.repo.readGraph(fresh)).rejects.toThrow("CORE_ACCESS_REVOKED");
    await expect(
      reopened.repo.install(before, bundle.manifest, bundle.pages),
    ).rejects.toThrow("CORE_ACCESS_REVOKED");
    await expect(reopened.repo.beginRefresh(fresh, 1)).rejects.toThrow(
      "CORE_ACCESS_REVOKED",
    );
    expect(
      reopened.sql
        .prepare(
          "SELECT revoked,access_revision FROM trip_core_scopes WHERE account_id=? AND trip_id=?",
        )
        .get(account, trip),
    ).toMatchObject({ revoked: 1, access_revision: 8 });
    expect(
      reopened.sql
        .prepare("SELECT status FROM sync_operations WHERE owner_user_id=? AND trip_id=?")
        .get(account, trip),
    ).toMatchObject({ status: "DEPENDENCY_BLOCKED" });
  });
  it("revocation withholds accepted cache and blocks old pending delivery", async () => {
    const f = fixture(),
      ctx = await f.repo.captureContext(trip),
      refresh = await f.repo.beginRefresh(ctx, 1),
      bundle = await collection();
    await f.repo.install(refresh, bundle.manifest, bundle.pages);
    await f.repo.enqueue(ctx, sparse());
    await f.repo.revoke(ctx, 2);
    await expect(f.repo.readGraph(ctx)).rejects.toThrow("CORE_ACCESS_REVOKED");
    await expect(f.repo.install(refresh, bundle.manifest, bundle.pages)).rejects.toThrow(
      "CORE_ACCESS_REVOKED",
    );
  });
});

async function ordinaryLocal() {
  const dir = mkdtempSync(join(tmpdir(), "otr-core-port-"));
  folders.push(dir);
  const local = fixture(join(dir, "core.sqlite"));
  const f = ordinaryFixture({ accountId: account, tripId: trip, personId: person });
  const epoch = randomUUID();
  const ctx = await local.repo.captureContext(trip);
  const install = async (revision = 1, graph = f.graph, ownPerson = person) => {
    const readActor = { ...f.actor, personId: ownPerson, personIds: [ownPerson] };
    const bundle = await buildCoreActorCollection(
      graph,
      readActor,
      { epoch, revision, accessRevision: 1, generatedAt: stamp },
      [
        {
          person_id: ownPerson,
          account_id: account,
          active: true,
          participating: true,
          revision,
        },
      ],
      hash,
      [],
      [],
      [],
      1,
    );
    await local.repo.install(
      await local.repo.beginRefresh(ctx, 1),
      bundle.manifest,
      bundle.pages,
    );
  };
  await install();
  const read = async (repo = local.repo, i = 0) => {
    const result = await repo.readTtr(ctx, f.orderId, f.ids[i], f.ids[i + 1]);
    expect(result.status).toBe("QUALIFIED");
    if (result.status !== "QUALIFIED") throw new Error("test relation unavailable");
    return result;
  };
  const captured = await read();
  // Test-owned stand-in for the unchanged nine-field TTR selection, in the same durable DB.
  local.sql.exec(
    "CREATE TABLE ttr_selections(account_id TEXT,trip_id TEXT,from_event_id TEXT,to_event_id TEXT,occurrence_discriminator TEXT,confirmed_mode TEXT,selected_at TEXT,applicable_event_date TEXT,expiry_zone_id TEXT)",
  );
  await withAccountApplyGate(() =>
    local.database.withTransactionAsync(async () => {
      expect(
        await local.repo.revalidateTtrWithinTransaction(
          ctx,
          f.orderId,
          f.ids[0],
          f.ids[1],
          captured,
        ),
      ).toBe(true);
      await local.database.runAsync(
        "INSERT INTO ttr_selections VALUES(?,?,?,?,?,?,?,?,?)",
        account,
        trip,
        f.ids[0],
        f.ids[1],
        "ordinary-test",
        "walking",
        stamp,
        "2027-01-15",
        "UTC",
      );
    }),
  );
  const selection = () =>
    expect(local.sql.prepare("SELECT confirmed_mode FROM ttr_selections").get()).toEqual({
      confirmed_mode: "walking",
    });
  const guard = (
    value = captured,
    repo = local.repo,
    handoff: (lease: CoreTtrPublicationLease) => undefined = () => {
      throw new Error("stale publication emitted");
    },
  ) => repo.guardTtrPublication(ctx, f.orderId, f.ids[0], f.ids[1], value, handoff);
  return { ...local, f, ctx, captured, read, install, selection, guard };
}

describe("Core coherent TTR post-commit publication port, CLOSED", () => {
  it("captures one coherent vector and hands off after the selection commits, preserving UNKNOWN 0m geometry", async () => {
    const a = await ordinaryLocal();
    const g = structuredClone(a.f.graph);
    g.itinerary_events[1].accepted_latitude = g.itinerary_events[0].accepted_latitude;
    g.itinerary_events[1].semantic_revision = 2;
    await a.install(2, g);
    const current = await a.read();
    expect(current.authority).toMatchObject({
      scope: a.ctx,
      personId: person,
      branchId: a.f.branchId,
      order: { id: a.f.orderId, revision: 1 },
      coverage: "NONE_PROVEN",
      from: { itemRevision: 1 },
      to: { itemRevision: 2 },
    });
    expect(current.authority.collection.access_revision).toBe(1);
    expect(current.authority.collection.applied_generation).toBe(
      current.authority.refreshGeneration,
    );
    expect(current.spatial.equivalence).toBe("UNKNOWN");
    expect(
      straightLineDistance(
        current.input.from!.endpoint!.coordinates!,
        current.input.to!.endpoint!.coordinates!,
      ),
    ).toBe(0);
    let lease!: CoreTtrPublicationLease;
    expect(
      await a.guard(current, a.repo, (l) => {
        lease = l;
        a.selection();
      }),
    ).toEqual({ status: "CURRENT" });
    let count = 0;
    expect(
      lease.ifCurrent(() => {
        count++;
      }),
    ).toBe(true);
    expect(count).toBe(1);
    const copy = lease.envelope;
    copy.authority.collection.access_revision = 99;
    expect(lease.envelope.authority.collection.access_revision).toBe(1);
    a.selection();
  });
  it.each([
    "access",
    "person",
    "branch",
    "ordering",
    "endpoint",
    "coverage",
    "snapshot",
  ] as const)(
    "suppresses %s changes after commit and preserves personal mode",
    async (change) => {
      const a = await ordinaryLocal(),
        g = structuredClone(a.f.graph);
      if (change === "access") await a.repo.revoke(a.ctx, 2);
      else if (change === "person") await a.install(2, g, randomUUID());
      else {
        const o = g.trip_person_ordinary_orders[0];
        if (change === "branch") {
          o.branch_id = randomUUID();
          o.revision = 2;
        }
        if (change === "ordering") {
          const nodes = o.nodes as { eventId: string }[];
          [nodes[0], nodes[1]] = [nodes[1], nodes[0]];
          o.gaps = nodes.slice(0, -1).map((n, i) => ({
            from: n.eventId,
            to: nodes[i + 1].eventId,
            coverage: "NONE_PROVEN",
            complete: true,
            transportId: null,
          }));
          o.revision = 2;
        }
        if (change === "endpoint") {
          g.itinerary_events[1].location_input_revision = 2;
          g.itinerary_events[1].semantic_revision = 2;
        }
        if (change === "coverage") {
          (o.gaps as { coverage: string; complete: boolean }[])[0].coverage = "UNKNOWN";
          (o.gaps as { complete: boolean }[])[0].complete = false;
          o.revision = 2;
        }
        await a.install(2, g);
      }
      expect((await a.guard()).status).not.toBe("CURRENT");
      a.selection();
    },
  );
  it("rejects newly explicit Transport coverage with its precise reason", async () => {
    const a = await ordinaryLocal(),
      id = randomUUID();
    const q = a.f.command(
      "CREATE_ITEM",
      id,
      {
        family: "P5",
        core: { title: "covered transport" },
        participation: { mode: "WHOLE_GROUP", people: [], selfPersonId: null },
        acl: { visibility: "GROUP", people: [] },
        endpoints: {
          origin: { time: ordinaryTime("09"), place: ordinaryPlace(1) },
          destination: { time: ordinaryTime("10"), place: ordinaryPlace(2) },
        },
        service: {
          service_key: "rail.one",
          transport_subtype: "TRAIN",
          attribution: "UNSPECIFIED",
          operator_namespace: "NAME",
          operator_issuer: "SUPPLIER",
          operator_value: "Synthetic Rail",
          operator_literal: "Synthetic Rail",
          service_number: "1",
          service_literal: "Rail 1",
          codeshare_operating_key: null,
        },
      },
      [{ kind: "ITEM", id, revision: null }],
    );
    const g = applyCoreCommand(a.f.graph, q, a.f.actor, stamp).graph;
    const o = g.trip_person_ordinary_orders[0];
    o.revision = 2;
    (o.gaps as { coverage: string; transportId: string | null }[])[0].coverage =
      "EXPLICIT_TRANSPORT";
    (o.gaps as { transportId: string | null }[])[0].transportId = id;
    await a.install(2, g);
    expect(await a.guard()).toEqual({
      status: "UNAVAILABLE",
      reason: "EXPLICIT_TRANSPORT",
    });
    a.selection();
  });
  it("rejects tampered metadata and in-flight refresh, preserving offline accepted data", async () => {
    const a = await ordinaryLocal(),
      fake = structuredClone(a.captured);
    fake.authority.collection.manifest_sha256 = "0".repeat(64);
    expect(await a.guard(fake)).toEqual({ status: "STALE", reason: "AUTHORITY_CHANGED" });
    await a.repo.beginRefresh(a.ctx, 1);
    expect((await a.read()).status).toBe("QUALIFIED");
    expect(await a.guard()).toEqual({ status: "STALE", reason: "REFRESH_PENDING" });
    a.selection();
  });
  it("closes queued refresh race at synchronous handoff and fences late emissions across repository instances", async () => {
    const a = await ordinaryLocal();
    let unblock!: () => void, entered!: () => void;
    const reached = new Promise<void>((r) => {
      entered = r;
    });
    const pause = new Promise<void>((r) => {
      unblock = r;
    });
    let waiting = true;
    const slowHash = async (b: Uint8Array) => {
      if (waiting) {
        waiting = false;
        entered();
        await pause;
      }
      return hash(b);
    };
    const other = createTripCoreV2Repository(
      a.database,
      async () => account,
      slowHash,
      () => stamp,
    );
    let lease!: CoreTtrPublicationLease;
    const publication = a.guard(a.captured, other, (l) => {
      lease = l;
      expect(l.isCurrent()).toBe(true);
    });
    await reached;
    const refresh = a.repo.beginRefresh(a.ctx, 1);
    unblock();
    expect(await publication).toEqual({ status: "CURRENT" });
    await refresh;
    expect(lease.isCurrent()).toBe(false);
    expect(
      lease.ifCurrent(() => {
        throw new Error("late emission");
      }),
    ).toBe(false);
    a.selection();
  });
  it("fences Account generation and retains independent C→D qualification after a B edit", async () => {
    const a = await ordinaryLocal();
    const cd = await a.read(a.repo, 2);
    let lease!: CoreTtrPublicationLease;
    await a.guard(a.captured, a.repo, (l) => {
      lease = l;
    });
    const g = structuredClone(a.f.graph);
    g.itinerary_events[1].start_zone_id = null;
    g.itinerary_events[1].semantic_revision = 2;
    await a.install(2, g);
    const fresh = await a.read(a.repo, 2);
    expect(fresh.input).toEqual(cd.input);
    expect(fresh.authorityKey).not.toBe(cd.authorityKey);
    expect(
      await a.repo.guardTtrPublication(
        a.ctx,
        a.f.orderId,
        a.f.ids[2],
        a.f.ids[3],
        fresh,
        () => undefined,
      ),
    ).toEqual({ status: "CURRENT" });
    expect(lease.isCurrent()).toBe(false);
    const transition = await beginAccountTransition();
    endAccountTransition(transition);
    expect(await a.guard()).toEqual({
      status: "UNAVAILABLE",
      reason: "ACCESS_UNAVAILABLE",
    });
    a.selection();
  });
});

it("Core publication denies a queued Account transition and wrong Trip without touching the nine-field row", async () => {
  const a = await ordinaryLocal();
  let release!: () => void, entered!: () => void;
  const arrived = new Promise<void>((r) => {
      entered = r;
    }),
    pause = new Promise<void>((r) => {
      release = r;
    });
  let blocked = false;
  const repo = createTripCoreV2Repository(
    a.database,
    async () => account,
    async (b) => {
      if (!blocked) {
        blocked = true;
        entered();
        await pause;
      }
      return hash(b);
    },
    () => stamp,
  );
  const guard = a.guard(a.captured, repo);
  await arrived;
  const transition = beginAccountTransition();
  release();
  expect(await guard).toEqual({ status: "UNAVAILABLE", reason: "ACCESS_UNAVAILABLE" });
  endAccountTransition(await transition);
  const ctx = await a.repo.captureContext(randomUUID());
  expect(
    await a.repo.guardTtrPublication(
      ctx,
      a.f.orderId,
      a.f.ids[0],
      a.f.ids[1],
      a.captured,
      () => {
        throw new Error("wrong Trip published");
      },
    ),
  ).toMatchObject({ status: "UNAVAILABLE" });
  expect(a.sql.prepare("PRAGMA table_info(ttr_selections)").all()).toHaveLength(9);
  a.selection();
});

it("finite Forms batch admits P4/Rental and P6 Create while Activity details stay P6-only", async () => {
  const f = fixture(),
    ctx = await f.repo.captureContext(trip),
    id = randomUUID();
  const create = {
    contractVersion: 2,
    intentVersion: 2,
    operationId: randomUUID(),
    tripId: trip,
    command: "CREATE_ITEM",
    target: { kind: "ITEM", id },
    baseVector: [{ kind: "ITEM", id, revision: null }],
    admission: { mode: "MANUAL", sourceIntentId: null, policyVersion: null },
    payload: {
      family: "P4",
      core: { title: "Rental" },
      schedule: {
        start: coreDateBoundary("2026-10-20"),
        end: coreDateBoundary("2026-10-22"),
      },
      ...coreDefaults("member"),
    },
  };
  const details = {
    ...create,
    operationId: randomUUID(),
    command: "SET_RENTAL_DETAILS",
    baseVector: [{ kind: "ITEM", id, revision: 1 }],
    payload: { details: { actual_vehicle_model: "Authored model" }, places: {} },
  };
  await expect(
    f.repo.commitManualBatch(ctx, async () => ({
      commands: [create, details],
      result: async () => true,
    })),
  ).resolves.toBe(true);
  expect(f.sql.prepare("SELECT COUNT(*) n FROM trip_core_pending_intents").get()!.n).toBe(
    2,
  );
  const other = randomUUID();
  const activity = {
    ...create,
    operationId: randomUUID(),
    target: { kind: "ITEM", id: other },
    baseVector: [{ kind: "ITEM", id: other, revision: null }],
    payload: { ...create.payload, family: "P6" },
  };
  await expect(
    f.repo.commitManualBatch(ctx, async () => ({
      commands: [activity],
      result: async () => true,
    })),
  ).resolves.toBe(true);
  expect(f.sql.prepare("SELECT COUNT(*) n FROM trip_core_pending_intents").get()!.n).toBe(
    3,
  );
  const wrongFamilyDetails = {
    ...details,
    operationId: randomUUID(),
    command: "SET_ACTIVITY_DETAILS",
    baseVector: [{ kind: "ITEM", id, revision: 2 }],
    payload: { details: { admission_note: "Activity instruction" }, entryPlace: null },
  };
  await expect(
    f.repo.commitManualBatch(ctx, async () => ({
      commands: [wrongFamilyDetails],
      result: async () => true,
    })),
  ).rejects.toThrow("MANUAL_BATCH_INVALID");
  expect(f.sql.prepare("SELECT COUNT(*) n FROM trip_core_pending_intents").get()!.n).toBe(
    3,
  );
});
it("finite Forms batch refuses Rental detail mutation on an actual P3 target", async () => {
  const f = fixture(),
    ctx = await f.repo.captureContext(trip),
    id = randomUUID();
  const command = {
    contractVersion: 2,
    intentVersion: 2,
    operationId: randomUUID(),
    tripId: trip,
    command: "CREATE_ITEM",
    target: { kind: "ITEM", id },
    baseVector: [{ kind: "ITEM", id, revision: null }],
    admission: { mode: "MANUAL", sourceIntentId: null, policyVersion: null },
    payload: {
      family: "P3",
      core: { title: "Stay" },
      schedule: {
        start: coreDateBoundary("2026-10-20"),
        end: coreDateBoundary("2026-10-22"),
      },
      ...coreDefaults("member"),
    },
  };
  const graph = applyCoreCommand(emptyCoreGraph(), command, actor, stamp).graph;
  const bundle = await collection(true, graph);
  await f.repo.install(await f.repo.beginRefresh(ctx, 1), bundle.manifest, bundle.pages);
  const invalid = {
    ...command,
    command: "SET_RENTAL_DETAILS",
    operationId: randomUUID(),
    baseVector: [{ kind: "ITEM", id, revision: 1 }],
    payload: { details: {}, places: {} },
  };
  await expect(
    f.repo.commitManualBatch(ctx, async () => ({
      commands: [invalid],
      result: async () => true,
    })),
  ).rejects.toThrow("MANUAL_BATCH_INVALID");
  expect(f.sql.prepare("SELECT COUNT(*) n FROM trip_core_pending_intents").get()!.n).toBe(
    0,
  );
});

it("finite Forms batch adds P5 with transport endpoint commands but refuses them on actual P4", async () => {
  const { unknownP5Identity } = await import("../../domain/trip/p5Identity");
  const f = fixture(),
    ctx = await f.repo.captureContext(trip),
    id = randomUUID();
  const blankPlace = ordinaryPlace();
  const service = {
    service_key: "segment.1",
    transport_subtype: "TRAIN",
    attribution: "UNSPECIFIED",
    ...unknownP5Identity(),
    codeshare_operating_key: null,
  };
  const create = {
    contractVersion: 2,
    intentVersion: 2,
    operationId: randomUUID(),
    tripId: trip,
    command: "CREATE_ITEM",
    target: { kind: "ITEM", id },
    baseVector: [{ kind: "ITEM", id, revision: null }],
    admission: { mode: "MANUAL", sourceIntentId: null, policyVersion: null },
    payload: {
      family: "P5",
      core: { title: "Single segment" },
      endpoints: {
        origin: { time: coreDateBoundary("2026-10-20"), place: blankPlace },
        destination: {
          time: { ...coreDateBoundary("2026-10-20"), local_date: null },
          place: blankPlace,
        },
      },
      service,
      ...coreDefaults("member"),
    },
  };
  const detail = {
    ...create,
    operationId: randomUUID(),
    command: "SET_TRANSPORT_DETAILS",
    baseVector: [{ kind: "ITEM", id, revision: 1 }],
    payload: {
      annotations: {
        origin: { airport_code: null, terminal: null, platform: "2", pier: null },
      },
    },
  };
  await expect(
    f.repo.commitManualBatch(ctx, async () => ({
      commands: [create, detail],
      result: async () => true,
    })),
  ).resolves.toBe(true);
  expect(f.sql.prepare("SELECT COUNT(*) n FROM trip_core_pending_intents").get()!.n).toBe(
    2,
  );
  const g = fixture(),
    gctx = await g.repo.captureContext(trip),
    rental = randomUUID();
  const rentalCommand = {
    ...create,
    operationId: randomUUID(),
    target: { kind: "ITEM", id: rental },
    baseVector: [{ kind: "ITEM", id: rental, revision: null }],
    payload: {
      family: "P4",
      core: { title: "Rental" },
      schedule: {
        start: coreDateBoundary("2026-10-20"),
        end: coreDateBoundary("2026-10-21"),
      },
      ...coreDefaults("member"),
    },
  };
  const graph = applyCoreCommand(emptyCoreGraph(), rentalCommand, actor, stamp).graph,
    bundle = await collection(true, graph);
  await g.repo.install(await g.repo.beginRefresh(gctx, 1), bundle.manifest, bundle.pages);
  await expect(
    g.repo.commitManualBatch(gctx, async () => ({
      commands: [
        {
          ...detail,
          operationId: randomUUID(),
          target: { kind: "ITEM", id: rental },
          baseVector: [{ kind: "ITEM", id: rental, revision: 1 }],
        },
      ],
      result: async () => true,
    })),
  ).rejects.toThrow("MANUAL_BATCH_INVALID");
  expect(g.sql.prepare("SELECT COUNT(*) n FROM trip_core_pending_intents").get()!.n).toBe(
    0,
  );
});

async function lostP1RecoveryFixture(
  reviewed = false,
  family: "P1" | "P2" | "P3" | "P5" | "P6" = "P1",
) {
  const f = fixture();
  const ctx = await f.repo.captureContext(trip);
  let sourcePayload: unknown;
  if (family === "P5" || family === "P6") {
    const { universalP1SourceFixture } =
      await import("../../../backend/src/__fixtures__/universalP1Source");
    const source = await universalP1SourceFixture(
      undefined,
      undefined,
      "2026-11-03",
      family,
    );
    Object.assign(source.input.selection, {
      sourceReview: {
        version:
          family === "P6"
            ? "otr.universal.p6-source-review/1"
            : "otr.universal.p5-source-review/1",
        decision: "NEW",
        sourceRevision: 1,
        title: family === "P6" ? "Harbour QA Gallery Visit" : "Coastal QA Train",
        localDate: "2026-11-03",
        originalReviewed: true,
        tripReviewed: true,
      },
    });
    sourcePayload = (await source.run()).body.plan.slots[0].payload;
  }
  const command = {
    ...sparse(),
    admission: {
      mode: reviewed ? "REVIEWED_SOURCE" : "MANUAL",
      sourceIntentId: reviewed ? randomUUID() : null,
      policyVersion: null,
    },
    command:
      family === "P2" ? ("CREATE_SPARSE_FLIGHT" as const) : ("CREATE_ITEM" as const),
    payload:
      family === "P2"
        ? sparse().payload
        : family === "P5" || family === "P6"
          ? sourcePayload
          : {
              family,
              core: { title: "Lost P1 response" },
              schedule:
                family === "P3"
                  ? {
                      start: coreDateBoundary("2026-11-02"),
                      end: coreDateBoundary("2026-11-03"),
                    }
                  : { start: ordinaryTime() },
              place: ordinaryPlace(),
              ...coreDefaults("member"),
            },
  };
  await f.repo.enqueue(ctx, command);
  let graph = emptyCoreGraph();
  let stored: { domainReceiptId: string; receiptText: string } | null = null;
  const storage: CoreCommandStorage = {
    async withLockedCommand(_scope, work) {
      return work({
        actor,
        readReceipt: async () => stored,
        hasLegacyOperation: async () => false,
        canReadReceipt: async () => true,
        enabledCommands: async () => [command.command],
        readLockedGraph: async () => graph,
        verifyAdmission: async () => {},
        lifecycleGraphHash: async () => undefined,
        async commit(mutation, receipt) {
          if (mutation) graph = mutation.graph;
          stored = {
            domainReceiptId: randomUUID(),
            receiptText: JSON.stringify(receipt),
          };
          return stored.domainReceiptId;
        },
      });
    },
  };
  const receipt = await executeCoreCommandV2(
    storage,
    account,
    trip,
    command,
    hash,
    () => stamp,
  );
  const due = "2099-01-01T00:00:00Z";
  f.sql
    .prepare(
      "UPDATE sync_operations SET status='RETRYABLE',attempt_count=7,next_attempt_at=?,failure_category='NETWORK' WHERE id=?",
    )
    .run(due, command.operationId);
  const transport = {
    receipt: async () => receipt,
    collection: async () => collection(true, graph),
  };
  return { ...f, ctx, command, receipt, due, transport };
}
it("recovers accepted P1 through readonly same-operation receipt and verified collection before future retry", async () => {
  const f = await lostP1RecoveryFixture();
  expect(await f.repo.recoverP1Receipts(f.ctx, f.transport)).toEqual({ recovered: 1 });
  expect(
    f.sql
      .prepare(
        "SELECT status,next_attempt_at,attempt_count FROM sync_operations WHERE id=?",
      )
      .get(f.command.operationId),
  ).toMatchObject({ status: "COMPLETED", next_attempt_at: null, attempt_count: 7 });
  expect(await f.repo.pending(f.ctx)).toEqual([]);
  expect((await f.repo.readGraph(f.ctx)).itinerary_events[0].experience_family).toBe(
    "P1",
  );
  expect(
    await f.repo.recoverP1Receipts(f.ctx, {
      receipt: async () => {
        throw Error("no repeated read");
      },
      collection: async () => {
        throw Error("no repeated read");
      },
    }),
  ).toEqual({ recovered: 0 });
});
it.each(["manual document", "imported document", "stay instruction"] as const)(
  "recovers the original P1 without touching a queued %s",
  async (other) => {
    const f = await lostP1RecoveryFixture();
    const digest = "a".repeat(64);
    const document = localImportDocumentId(account, trip, digest);
    const command = other === "stay instruction" ? p3InstructionCommands().append : {
      ...sparse(),
      command: "CREATE_DOCUMENT_METADATA",
      target: { kind: "DOCUMENT", id: document },
      baseVector: [{ kind: "DOCUMENT", id: document, revision: null }],
      admission: {
        mode: other === "imported document" ? "IMPORT" : "MANUAL",
        sourceIntentId: null,
        policyVersion: null,
      },
      payload: { title: "Original.pdf", media_type: "application/pdf", sha256: digest, byte_size: 16 },
    };
    await f.repo.enqueue(f.ctx, command);
    f.sql.prepare("UPDATE trip_core_pending_intents SET created_at=? WHERE operation_id=?")
      .run("2026-10-11T00:00:00Z", command.operationId);
    f.sql.prepare(
      "UPDATE sync_operations SET status='RETRYABLE',attempt_count=1,next_attempt_at=?,failure_category='UNKNOWN' WHERE id=?",
    ).run(f.due, command.operationId);
    const readOtherQueueRow = () => f.sql.prepare("SELECT * FROM sync_operations WHERE id=?")
      .get(command.operationId);
    const readOtherIntent = () => f.sql.prepare("SELECT * FROM trip_core_pending_intents WHERE operation_id=?")
      .get(command.operationId);
    const originalQueueRow = readOtherQueueRow(), originalIntent = readOtherIntent();
    const transport = {
      receipt: vi.fn(f.transport.receipt),
      collection: vi.fn(f.transport.collection),
    };
    expect(await f.repo.recoverP1Receipts(f.ctx, transport)).toEqual({ recovered: 1 });
    expect(transport.receipt).toHaveBeenCalledExactlyOnceWith(f.ctx, f.command.operationId);
    expect(transport.collection).toHaveBeenCalledOnce();
    const p1Queue = f.sql.prepare("SELECT status FROM sync_operations WHERE id=?")
      .get(f.command.operationId);
    expect(p1Queue).toEqual({ status: "COMPLETED" });
    expect((await f.repo.readGraph(f.ctx)).itinerary_events)
      .toContainEqual(expect.objectContaining({ id: item, experience_family: "P1" }));
    expect(readOtherQueueRow()).toEqual(originalQueueRow);
    expect(readOtherIntent()).toEqual(originalIntent);
  },
);

it("missing or status-only P1 receipt never changes future business retry or submits", async () => {
  for (const projection of [
    null,
    {
      projection: "STATUS_ONLY",
      domainReceiptId: randomUUID(),
      receiptSha256: "a".repeat(64),
      operationId: randomUUID(),
      outcome: "APPLIED",
      targetRevision: null,
    },
  ] as const) {
    const f = await lostP1RecoveryFixture();
    expect(
      await f.repo.recoverP1Receipts(f.ctx, {
        ...f.transport,
        receipt: async () => projection,
        collection: async () => {
          throw Error("must not collect");
        },
      }),
    ).toEqual({ recovered: 0 });
    expect(
      f.sql
        .prepare("SELECT status,next_attempt_at FROM sync_operations WHERE id=?")
        .get(f.command.operationId),
    ).toMatchObject({ status: "RETRYABLE", next_attempt_at: f.due });
  }
});
it("failed collection preserves future retry despite durable accepted receipt", async () => {
  const f = await lostP1RecoveryFixture();
  await expect(
    f.repo.recoverP1Receipts(f.ctx, {
      ...f.transport,
      collection: async () => {
        throw Error("read unavailable");
      },
    }),
  ).rejects.toThrow("read unavailable");
  expect(
    f.sql
      .prepare("SELECT status,next_attempt_at FROM sync_operations WHERE id=?")
      .get(f.command.operationId),
  ).toMatchObject({ status: "RETRYABLE", next_attempt_at: f.due });
  expect((await f.repo.pending(f.ctx))[0].state).toBe("APPLIED");
});
it("readonly recovery cannot ACK over a newer live queue claim", async () => {
  const f = await lostP1RecoveryFixture();
  expect(
    await f.repo.recoverP1Receipts(f.ctx, {
      ...f.transport,
      collection: async () => {
        f.sql
          .prepare(
            "UPDATE sync_operations SET status='PROCESSING',claim_owner='new-owner' WHERE id=?",
          )
          .run(f.command.operationId);
        return f.transport.collection();
      },
    }),
  ).toEqual({ recovered: 0 });
  expect(
    f.sql
      .prepare("SELECT status,claim_owner FROM sync_operations WHERE id=?")
      .get(f.command.operationId),
  ).toMatchObject({ status: "PROCESSING", claim_owner: "new-owner" });
});
it("readonly recovery fences Account changes and altered queue pins", async () => {
  const f = await lostP1RecoveryFixture();
  await expect(
    f.repo.recoverP1Receipts(f.ctx, {
      ...f.transport,
      receipt: async () => {
        f.switchTo(randomUUID());
        return f.receipt;
      },
    }),
  ).rejects.toThrow();
  expect(
    f.sql
      .prepare("SELECT status FROM sync_operations WHERE id=?")
      .get(f.command.operationId)?.status,
  ).toBe("RETRYABLE");
  const tampered = await lostP1RecoveryFixture();
  tampered.sql
    .prepare("UPDATE sync_operations SET payload_json='{}' WHERE id=?")
    .run(tampered.command.operationId);
  await expect(
    tampered.repo.recoverP1Receipts(tampered.ctx, {
      ...tampered.transport,
      receipt: async () => {
        throw Error("network must not start");
      },
    }),
  ).rejects.toThrow("CORE_RECOVERY_QUEUE_PIN");
});
it("auth-paused and never-dispatched P1 commands are excluded from automatic readonly recovery", async () => {
  for (const change of ["attempt_count=0", "failure_category='AUTH'"]) {
    const f = await lostP1RecoveryFixture();
    f.sql.exec("UPDATE sync_operations SET " + change);
    expect(
      await f.repo.recoverP1Receipts(f.ctx, {
        ...f.transport,
        receipt: async () => {
          throw Error("must not request");
        },
      }),
    ).toEqual({ recovered: 0 });
  }
});
it.each([
  [false, "P1"],
  [true, "P1"],
  [false, "P3"],
  [true, "P3"],
  [false, "P2"],
  [true, "P2"],
  [false, "P5"],
  [true, "P5"],
  [false, "P6"],
  [true, "P6"],
] as const)(
  "resumes only accepted Source finalization after EVIDENCE_PENDING (reconciled: %s, family:%s)",
  async (reconciled, family) => {
    const f = await lostP1RecoveryFixture(true, family);
    f.sql.exec(
      "UPDATE sync_operations SET status='DEPENDENCY_BLOCKED',next_attempt_at=NULL,attempt_count=0",
    );
    let submits = 0,
      reads = 0,
      finalizations = 0;
    const transport = {
      capabilities: async () => ({
        ...coreClosedCapabilities,
        activationState: "ENABLED",
        enabledCommands: [f.command.command],
        enabledFamilies: [family],
        enabledAdmissionModes: ["REVIEWED_SOURCE"],
        sourceEvidenceAvailable: true,
      }),
      receipt: async () => (++reads === 1 ? null : f.receipt),
      submit: async () => {
        submits++;
        return f.receipt;
      },
      finalizeSourceOperation: async () => ({
        captureVersion: 2,
        slotId: f.command.admission.sourceIntentId!,
        state: ++finalizations === 1 ? "EVIDENCE_PENDING" : "COMPLETE",
        errorCode: null,
      }),
    };
    let queueTime = Date.now();
    const queue = createSyncOperationRepository(
      f.database,
      async () => account,
      () => new Date(queueTime).toISOString(),
    );
    const run = () =>
      createCoreV2SyncCoordinator(
        queue,
        createCoreV2SyncWorker(f.repo, transport as never, async () => account, hash),
        f.repo,
        trip,
        f.command.operationId,
      ).run("AUTHENTICATED_ONLINE");
    await run();
    expect((await f.repo.pending(f.ctx, f.command.operationId))[0].state).toBe("APPLIED");
    if (reconciled) {
      await f.repo.refresh(f.ctx, f.transport);
      f.sql
        .prepare(
          "UPDATE sync_operations SET status='DEPENDENCY_BLOCKED',next_attempt_at=NULL WHERE id=?",
        )
        .run(f.command.operationId);
    }
    queueTime += 120000;
    await run();
    expect(finalizations).toBe(2);
    expect(submits).toBe(1);
    expect(
      f.sql
        .prepare("SELECT status FROM sync_operations WHERE id=?")
        .get(f.command.operationId)!.status,
    ).toBe("COMPLETED");
  },
);

it.each(["MANUAL", "missingReceipt", "changedReceipt"])(
  "does not unblock unrelated or unverified APPLIED %s for Source recovery",
  async (kind) => {
    const f = await lostP1RecoveryFixture(kind !== "MANUAL");
    if (f.receipt.projection !== "FULL") throw Error("FULL_REQUIRED");
    await f.repo.applyReceipt(f.ctx, f.receipt.receipt);
    f.sql
      .prepare(
        "UPDATE sync_operations SET status='DEPENDENCY_BLOCKED',next_attempt_at=NULL WHERE id=?",
      )
      .run(f.command.operationId);
    if (kind === "missingReceipt")
      f.sql
        .prepare(
          "DELETE FROM trip_core_trip_core_command_receipts WHERE account_id=? AND operation_id=?",
        )
        .run(account, f.command.operationId);
    if (kind === "changedReceipt") {
      expect(() =>
        f.sql
          .prepare(
            "UPDATE trip_core_trip_core_command_receipts SET body_json=json_set(body_json,'$.actorAccountId',?) WHERE account_id=? AND operation_id=?",
          )
          .run(randomUUID(), account, f.command.operationId),
      ).toThrow("CORE_RECEIPT_IMMUTABLE");
    } else await f.repo.resume(f.ctx, f.command.operationId);
    expect(
      f.sql
        .prepare("SELECT status FROM sync_operations WHERE id=?")
        .get(f.command.operationId)!.status,
    ).toBe("DEPENDENCY_BLOCKED");
  },
);

it("manual batch wakes the existing queue only after durable commit, never for rollback or an empty replay", async () => {
  const folder = mkdtempSync(join(tmpdir(), "otr-core-postcommit-"));
  folders.push(folder);
  const path = join(folder, "core.db"),
    f = fixture(path),
    ctx = await f.repo.captureContext(trip),
    id = randomUUID();
  const command = {
    ...sparse(),
    command: "CREATE_ITEM",
    target: { kind: "ITEM", id },
    baseVector: [{ kind: "ITEM", id, revision: null }],
    payload: {
      family: "P1",
      core: { title: "Postcommit plan" },
      schedule: {
        start: coreDateBoundary("2026-11-02"),
        end: coreDateBoundary("2026-11-03"),
      },
      ...coreDefaults("member"),
    },
  };
  const observations: number[] = [];
  const unsubscribe = subscribeLedgerQueueWorkAvailable(() => {
    const reader = new DatabaseSync(path, { readOnly: true });
    try {
      observations.push(
        Number(
          reader
            .prepare("SELECT count(*) n FROM sync_operations WHERE id=?")
            .get(command.operationId)!.n,
        ),
      );
    } finally {
      reader.close();
    }
  });
  try {
    await expect(
      f.repo.commitManualBatch(ctx, async () => ({
        commands: [command],
        result: async () => {
          throw Error("QA_ROLLBACK");
        },
      })),
    ).rejects.toThrow("QA_ROLLBACK");
    expect(observations).toEqual([]);
    expect(
      f.sql.prepare("SELECT count(*) n FROM trip_core_pending_intents").get()!.n,
    ).toBe(0);
    await f.repo.commitManualBatch(ctx, async () => ({
      commands: [command],
      result: async () => true,
    }));
    expect(observations).toEqual([1]);
    await f.repo.commitManualBatch(ctx, async () => ({
      commands: [],
      result: async () => true,
    }));
    expect(observations).toEqual([1]);
  } finally {
    unsubscribe();
  }
});

function p3InstructionCommands(id = randomUUID()) {
  const create = {
    ...sparse(),
    command: "CREATE_ITEM",
    target: { kind: "ITEM", id },
    baseVector: [{ kind: "ITEM", id, revision: null }],
    payload: {
      family: "P3",
      core: { title: "Accepted Stay" },
      schedule: {
        start: coreDateBoundary("2026-12-14"),
        end: coreDateBoundary("2026-12-17"),
      },
      ...coreDefaults("member"),
    },
  };
  const entry = randomUUID();
  const append = {
    ...create,
    operationId: randomUUID(),
    command: "APPEND_INSTRUCTION",
    target: { kind: "INSTRUCTION", id: entry },
    baseVector: [
      { kind: "INSTRUCTION", id: entry, revision: null },
      { kind: "ITEM", id, revision: 1 },
    ],
    payload: {
      itemId: id,
      section: "ARRIVAL",
      body: "Call at reception.",
      sensitivity: "NORMAL",
      sourceRepresentationId: null,
      acl: { visibility: "GROUP", people: [] },
    },
  };
  return { create, append, id, entry };
}
it("P3 Instruction-only pending dirties an Accepted parent without becoming fake ITEM or Synced", async () => {
  const f = fixture(),
    ctx = await f.repo.captureContext(trip),
    q = p3InstructionCommands();
  const graph = applyCoreCommand(emptyCoreGraph(), q.create, actor, stamp).graph;
  const bundle = await collection(true, graph);
  await f.repo.install(await f.repo.beginRefresh(ctx, 1), bundle.manifest, bundle.pages);
  expect((await f.repo.item(ctx, actor, q.id))?.localState).toBe("ACCEPTED");
  await f.repo.commitManualBatch(ctx, async () => ({
    commands: [q.append],
    result: async () => true,
  }));
  expect((await f.repo.item(ctx, actor, q.id))?.localState).toBe("PENDING");
  const pending = await f.repo.pending(ctx);
  expect(pending).toHaveLength(1);
  expect(pending[0].command.target).toEqual({ kind: "INSTRUCTION", id: q.entry });
  expect(pending[0].state).toBe("BLOCKED");
  expect(
    f.sql
      .prepare("SELECT entity_id,status,idempotency_key FROM sync_operations WHERE id=?")
      .get(q.append.operationId),
  ).toEqual({
    entity_id: q.entry,
    status: "DEPENDENCY_BLOCKED",
    idempotency_key: q.append.operationId,
  });
  // Native must extend the existing typed selector before enabling cloud dispatch.
  expect(isManualAcceptedEditCommand(pending[0].command, "P3")).toBe(false);
  let wakes = 0;
  const unsubscribe = subscribeLedgerQueueWorkAvailable(() => {
    wakes += 1;
  });
  try {
    await f.repo.commitManualBatch(ctx, async () => ({
      commands: [q.append],
      result: async () => true,
    }));
    expect(wakes).toBe(0); // Recovery does not wake or recreate an existing operation.
  } finally {
    unsubscribe();
  }
});
it("P3 instruction seam uses parent and entry ACL and never strips existing Source identity", async () => {
  for (const failure of [
    "parent-management",
    "entry-management",
    "source-correction",
    "wrong-family",
  ] as const) {
    const f = fixture(),
      ctx = await f.repo.captureContext(trip),
      q = p3InstructionCommands();
    let graph = applyCoreCommand(emptyCoreGraph(), q.create, actor, stamp).graph;
    let command: unknown = q.append;
    if (failure === "entry-management" || failure === "source-correction") {
      graph = applyCoreCommand(graph, q.append, actor, stamp).graph;
      if (failure === "entry-management")
        graph.trip_instruction_entries[0].owner_account_id = randomUUID();
      else graph.trip_instruction_entries[0].source_representation_id = randomUUID();
      const newEntry = randomUUID();
      command = {
        ...q.append,
        command: "CORRECT_INSTRUCTION",
        operationId: randomUUID(),
        baseVector: [
          { kind: "INSTRUCTION", id: q.entry, revision: 1 },
          { kind: "INSTRUCTION", id: newEntry, revision: null },
          { kind: "ITEM", id: q.id, revision: 2 },
        ].sort((a, b) => `${a.kind}:${a.id}`.localeCompare(`${b.kind}:${b.id}`)),
        payload: {
          newEntryId: newEntry,
          body: "Changed by hand",
          sensitivity: "NORMAL",
          acl: { visibility: "GROUP", people: [] },
        },
      };
    }
    if (failure === "parent-management")
      graph.itinerary_events[0].owner_account_id = randomUUID();
    if (failure === "wrong-family") {
      graph = applyCoreCommand(
        emptyCoreGraph(),
        { ...q.create, payload: { ...q.create.payload, family: "P1" } },
        actor,
        stamp,
      ).graph;
    }
    const bundle = await collection(true, graph);
    await f.repo.install(
      await f.repo.beginRefresh(ctx, 1),
      bundle.manifest,
      bundle.pages,
    );
    const before = (await f.repo.acceptedSnapshot(ctx))!.graph;
    const outcome = await f.repo
      .commitManualBatch(ctx, async () => ({
        commands: [command],
        result: async () => true,
      }))
      .then(
        () => "UNEXPECTED_ALLOWED_" + failure,
        () => "DENIED",
      );
    expect(outcome).toBe("DENIED");
    expect(
      f.sql.prepare("SELECT COUNT(*) n FROM trip_core_pending_intents").get()!.n,
    ).toBe(0);
    expect((await f.repo.acceptedSnapshot(ctx))!.graph).toEqual(before);
  }
});

it("P3 provenance never infers unsourced from a redacted null or a pending command over an Accepted entry", async () => {
  const f = fixture(),
    ctx = await f.repo.captureContext(trip),
    q = p3InstructionCommands();
  let server = applyCoreCommand(emptyCoreGraph(), q.create, actor, stamp).graph;
  const initial = await collection(true, server);
  const bindings = [
    {
      person_id: person,
      account_id: account,
      active: true,
      participating: true,
      revision: 1,
    },
  ];
  await f.repo.install(
    await f.repo.beginRefresh(ctx, 1),
    initial.manifest,
    initial.pages,
  );
  await f.repo.commitManualBatch(ctx, async () => ({
    commands: [q.append],
    result: async () => true,
  }));
  expect(await f.repo.manualInstructionEligibility(ctx, q.id, q.entry)).toEqual({
    status: "ELIGIBLE",
  });
  expect(await f.repo.manualInstructionEligibility(ctx, q.id, randomUUID())).toEqual({
    status: "UNPROVEN",
  });
  const storage: CoreCommandStorage = {
    withLockedCommand: async (_scope, work) =>
      work({
        actor,
        readReceipt: async () => null,
        hasLegacyOperation: async () => false,
        canReadReceipt: async () => true,
        enabledCommands: async () => ["APPEND_INSTRUCTION"],
        readLockedGraph: async () => server,
        verifyAdmission: async () => {},
        lifecycleGraphHash: async () => undefined,
        commit: async (mutation) => {
          if (mutation) server = mutation.graph;
          return randomUUID();
        },
      }),
  };
  const applied = await executeCoreCommandV2(
    storage,
    account,
    trip,
    q.append,
    hash,
    () => stamp,
  );
  if (applied.projection !== "FULL") throw Error("TEST_EXPECTED_FULL");
  const bundle = async (revision: number) =>
    buildCoreActorCollection(
      server,
      actor,
      { epoch: initial.manifest.epoch, revision, accessRevision: 1, generatedAt: stamp },
      bindings,
      hash,
    );
  f.sql
    .prepare(
      "UPDATE trip_core_pending_intents SET state='IN_FLIGHT' WHERE operation_id=?",
    )
    .run(q.append.operationId);
  f.sql
    .prepare("UPDATE sync_operations SET status='RETRYABLE' WHERE id=?")
    .run(q.append.operationId);
  const accepted = await bundle(2);
  await f.repo.install(
    await f.repo.beginRefresh(ctx, 1),
    accepted.manifest,
    accepted.pages,
  );
  expect(await f.repo.manualInstructionEligibility(ctx, q.id, q.entry)).toEqual({
    status: "UNPROVEN",
  });
  await f.repo.applyReceipt(ctx, applied.receipt);
  const refreshed = await bundle(3);
  await f.repo.install(
    await f.repo.beginRefresh(ctx, 1),
    refreshed.manifest,
    refreshed.pages,
  );
  expect(await f.repo.manualInstructionEligibility(ctx, q.id, q.entry)).toEqual({
    status: "ELIGIBLE",
  });
  // Immutable receipts cannot be rewritten. A refreshed accepted row with a
  // different immutable identity must not borrow the old receipt as proof.
  server.trip_instruction_entries[0].created_at = "2026-10-11T00:00:00Z";
  const differentRecord = await bundle(4);
  await f.repo.install(
    await f.repo.beginRefresh(ctx, 1),
    differentRecord.manifest,
    differentRecord.pages,
  );
  expect(await f.repo.manualInstructionEligibility(ctx, q.id, q.entry)).toEqual({
    status: "UNPROVEN",
  });
});

async function queuedCorrectionFixture(path = ":memory:") {
  const f = fixture(path),
    ctx = await f.repo.captureContext(trip),
    q = p3InstructionCommands();
  let server = applyCoreCommand(emptyCoreGraph(), q.create, actor, stamp).graph;
  const initial = await collection(true, server);
  await f.repo.install(
    await f.repo.beginRefresh(ctx, 1),
    initial.manifest,
    initial.pages,
  );
  await f.repo.commitManualBatch(ctx, async () => ({
    commands: [q.append],
    result: async () => true,
  }));
  const storage: CoreCommandStorage = {
    withLockedCommand: async (_scope, work) =>
      work({
        actor,
        readReceipt: async () => null,
        hasLegacyOperation: async () => false,
        canReadReceipt: async () => true,
        enabledCommands: async () => ["APPEND_INSTRUCTION", "CORRECT_INSTRUCTION"],
        readLockedGraph: async () => server,
        verifyAdmission: async () => {},
        lifecycleGraphHash: async () => undefined,
        commit: async (mutation) => {
          if (mutation) server = mutation.graph;
          return randomUUID();
        },
      }),
  };
  const rootReceipt = await executeCoreCommandV2(
    storage,
    account,
    trip,
    q.append,
    hash,
    () => stamp,
  );
  if (rootReceipt.projection !== "FULL") throw Error("TEST_EXPECTED_FULL");
  await f.repo.applyReceipt(ctx, rootReceipt.receipt);
  const refresh = async (revision: number) => {
    const bundle = await buildCoreActorCollection(
      server,
      actor,
      { epoch: initial.manifest.epoch, revision, accessRevision: 1, generatedAt: stamp },
      [
        {
          person_id: person,
          account_id: account,
          active: true,
          participating: true,
          revision: 1,
        },
      ],
      hash,
    );
    await f.repo.install(
      await f.repo.beginRefresh(ctx, 1),
      bundle.manifest,
      bundle.pages,
    );
  };
  await refresh(3);
  expect(await f.repo.manualInstructionEligibility(ctx, q.id, q.entry)).toEqual({
    status: "ELIGIBLE",
  });
  const newEntryId = randomUUID();
  const command = {
    ...q.append,
    operationId: randomUUID(),
    command: "CORRECT_INSTRUCTION",
    baseVector: [
      { kind: "INSTRUCTION", id: q.entry, revision: 1 },
      { kind: "INSTRUCTION", id: newEntryId, revision: null },
      { kind: "ITEM", id: q.id, revision: 2 },
    ].sort((a, b) => `${a.kind}:${a.id}`.localeCompare(`${b.kind}:${b.id}`)),
    payload: {
      newEntryId,
      body: "Use side reception bell.",
      sensitivity: "NORMAL",
      acl: { visibility: "GROUP", people: [] },
    },
  };
  await f.repo.commitManualBatch(ctx, async () => ({
    commands: [command],
    result: async () => true,
  }));
  return { ...f, ctx, q, command, server, refresh, storage };
}
it("queued CORRECT provenance must qualify its original pre-command accepted head", async () => {
  const f = await queuedCorrectionFixture();
  // Actual Native caller uses this old UI hint after pending replay. It sees its
  // own queued successor, although the original accepted head is still valid.
  expect(await f.repo.manualInstructionEligibility(f.ctx, f.q.id, f.q.entry)).toEqual({
    status: "UNPROVEN",
  });
  expect(
    await f.repo.manualInstructionCorrectionPreclaimEligibility(f.ctx, f.command),
  ).toEqual({ status: "ELIGIBLE" });
});

function correctionDurableState(f: Awaited<ReturnType<typeof queuedCorrectionFixture>>) {
  return {
    intents: f.sql
      .prepare("SELECT * FROM trip_core_pending_intents ORDER BY operation_id")
      .all(),
    queue: f.sql.prepare("SELECT * FROM sync_operations ORDER BY id").all(),
    receipts: f.sql
      .prepare("SELECT * FROM trip_core_trip_core_command_receipts ORDER BY operation_id")
      .all(),
  };
}
it("queued CORRECT preclaim query is read-only, repeatable and rejects ambiguous PROCESSING", async () => {
  const f = await queuedCorrectionFixture(),
    before = correctionDurableState(f);
  let wakes = 0;
  const stop = subscribeLedgerQueueWorkAvailable(() => {
    wakes++;
  });
  try {
    for (let i = 0; i < 2; i++)
      expect(
        await f.repo.manualInstructionCorrectionPreclaimEligibility(f.ctx, f.command),
      ).toEqual({ status: "ELIGIBLE" });
    expect(correctionDurableState(f)).toEqual(before);
    expect(wakes).toBe(0);
    for (const command of [
      { ...f.command, operationId: randomUUID() },
      { ...f.command, tripId: randomUUID() },
      {
        ...f.command,
        payload: { ...f.command.payload, body: "Different original payload" },
      },
    ])
      expect(
        await f.repo.manualInstructionCorrectionPreclaimEligibility(f.ctx, command),
      ).toEqual({ status: "UNPROVEN" });
    expect(correctionDurableState(f)).toEqual(before);
    await f.repo.resume(f.ctx, f.command.operationId);
    f.sql
      .prepare("UPDATE sync_operations SET status='PROCESSING' WHERE id=?")
      .run(f.command.operationId);
    // PROCESSING/count0 is ambiguous: this readonly port cannot prove whether
    // the current claim has already submitted a request. Never authorize it.
    expect(
      await f.repo.manualInstructionCorrectionPreclaimEligibility(f.ctx, f.command),
    ).toEqual({ status: "UNPROVEN" });
  } finally {
    stop();
  }
});
it.each([
  "intent-inflight",
  "queue-unknown",
  "interrupted",
  "attempted",
  "original-applied",
  "prior-claim-washed-to-dependency",
] as const)("queued CORRECT preserves %s without reauthorizing submit", async (kind) => {
  const f = await queuedCorrectionFixture();
  if (kind === "intent-inflight")
    f.sql
      .prepare(
        "UPDATE trip_core_pending_intents SET state='IN_FLIGHT' WHERE operation_id=?",
      )
      .run(f.command.operationId);
  if (kind === "queue-unknown")
    f.sql
      .prepare(
        "UPDATE sync_operations SET status='RETRYABLE',failure_category='UNKNOWN',attempt_count=1 WHERE id=?",
      )
      .run(f.command.operationId);
  if (kind === "interrupted")
    f.sql
      .prepare(
        "UPDATE sync_operations SET status='PROCESSING',last_error_message='INTERRUPTED' WHERE id=?",
      )
      .run(f.command.operationId);
  if (kind === "attempted")
    f.sql
      .prepare("UPDATE sync_operations SET attempt_count=1 WHERE id=?")
      .run(f.command.operationId);
  if (kind === "prior-claim-washed-to-dependency")
    f.sql
      .prepare(
        "UPDATE sync_operations SET status='PENDING',attempt_count=0,failure_category='DEPENDENCY',last_error_message='Waiting for an earlier operation.',last_attempt_at=? WHERE id=?",
      )
      .run(stamp, f.command.operationId);
  if (kind === "original-applied") {
    const applied = await executeCoreCommandV2(
      f.storage,
      account,
      trip,
      f.command,
      hash,
      () => stamp,
    );
    if (applied.projection !== "FULL") throw Error("TEST_EXPECTED_FULL");
    await f.repo.applyReceipt(f.ctx, applied.receipt);
  }
  const before = correctionDurableState(f);
  expect(
    await f.repo.manualInstructionCorrectionPreclaimEligibility(f.ctx, f.command),
  ).toEqual({ status: "UNPROVEN" });
  expect(correctionDurableState(f)).toEqual(before);
});
it.each([
  "queue-identity",
  "origin-not-applied",
  "stale-parent",
  "source-redaction",
  "missing-ancestor",
] as const)(
  "queued CORRECT rejects %s without changing original identities",
  async (kind) => {
    const f = await queuedCorrectionFixture();
    if (kind === "queue-identity")
      f.sql
        .prepare("UPDATE sync_operations SET entity_id=? WHERE id=?")
        .run(randomUUID(), f.command.operationId);
    if (kind === "origin-not-applied")
      f.sql
        .prepare(
          "UPDATE trip_core_pending_intents SET state='IN_FLIGHT' WHERE operation_id=?",
        )
        .run(f.q.append.operationId);
    if (kind === "stale-parent") {
      f.server.itinerary_events[0].semantic_revision = 3;
      await f.refresh(4);
    }
    if (kind === "source-redaction") {
      const row = f.server.trip_instruction_entries[0];
      row.source_representation_id = randomUUID();
      row.field_state = {
        "trip_instruction_entries.body": {
          state: "KNOWN",
          origin: "SOURCE",
          protected: false,
          changed_revision: 1,
          evidence_ref: null,
        },
      };
      await f.refresh(4);
      // The authorized Reader still redacts this Source reference to null.
      expect(
        (await f.repo.acceptedSnapshot(f.ctx))!.graph.trip_instruction_entries[0]
          .source_representation_id,
      ).toBeNull();
    }
    if (kind === "missing-ancestor") {
      f.server.trip_instruction_entries[0].supersedes_id = randomUUID();
      await f.refresh(4);
    }
    const before = correctionDurableState(f);
    expect(
      await f.repo.manualInstructionCorrectionPreclaimEligibility(f.ctx, f.command),
    ).toEqual({ status: "UNPROVEN" });
    expect(correctionDurableState(f)).toEqual(before);
  },
);
it("queued CORRECT query keeps Account fences and does not turn another Actor into provenance", async () => {
  const f = await queuedCorrectionFixture(),
    before = correctionDurableState(f);
  f.switchTo(randomUUID());
  await expect(
    f.repo.manualInstructionCorrectionPreclaimEligibility(f.ctx, f.command),
  ).rejects.toThrow();
  expect(correctionDurableState(f)).toEqual(before);
});

async function correctionObserved(
  f: Awaited<ReturnType<typeof queuedCorrectionFixture>>,
) {
  await f.repo.resume(f.ctx, f.command.operationId);
  return f.sql
    .prepare(
      `SELECT id,trip_id AS tripId,entity_type AS entityType,entity_id AS entityId,
    operation_type AS operationType,idempotency_key AS idempotencyKey,base_version AS baseVersion,
    payload_json AS payloadJson,owner_user_id AS ownerUserId,status,attempt_count AS attemptCount,
    next_attempt_at AS nextAttemptAt,dependency_operation_id AS dependencyOperationId,
    claim_owner AS claimOwner,created_at AS createdAt,updated_at AS updatedAt FROM sync_operations WHERE id=?`,
    )
    .get(f.command.operationId) as unknown as SyncOperation;
}
async function correctionClaim(f: Awaited<ReturnType<typeof queuedCorrectionFixture>>) {
  const result = await f.repo.claimQueuedManualInstructionCorrection(
    f.ctx,
    await correctionObserved(f),
  );
  if (result.kind !== "CLAIMED") throw Error("TEST_EXPECTED_CLAIM");
  return result;
}
function correctionTransport(f: Awaited<ReturnType<typeof queuedCorrectionFixture>>) {
  return {
    receipt: vi.fn(async () => null),
    submit: vi.fn(async () =>
      executeCoreCommandV2(f.storage, account, trip, f.command, hash, () => stamp),
    ),
  };
}
it("claim-bound CORRECT concurrent claim and consume hand off the original command at most once", async () => {
  const f = await queuedCorrectionFixture(),
    observed = await correctionObserved(f);
  const claims = await Promise.all([
    f.repo.claimQueuedManualInstructionCorrection(f.ctx, observed),
    f.repo.claimQueuedManualInstructionCorrection(f.ctx, { ...observed }),
  ]);
  expect(claims.filter((c) => c.kind === "CLAIMED")).toHaveLength(1);
  const claimed = claims.find((c) => c.kind === "CLAIMED")!;
  if (claimed.kind !== "CLAIMED") throw Error("TEST_EXPECTED_CLAIM");
  expect(claimed.path).toBe("CANDIDATE");
  const transport = correctionTransport(f);
  const results = await Promise.all([
    f.repo.consumeAndSubmitManualInstructionCorrection(f.ctx, claimed.claim, transport),
    f.repo.consumeAndSubmitManualInstructionCorrection(
      f.ctx,
      structuredClone(claimed.claim),
      transport,
    ),
  ]);
  expect(transport.receipt).toHaveBeenCalledTimes(2);
  expect(transport.submit).toHaveBeenCalledTimes(1);
  expect(transport.submit).toHaveBeenCalledWith(
    f.ctx,
    expect.objectContaining({
      operationId: f.command.operationId,
      command: "CORRECT_INSTRUCTION",
    }),
  );
  expect(results.map((r) => r.kind).sort()).toEqual(["RECEIPT", "RECEIPT_ONLY"]);
  expect(
    f.sql
      .prepare("SELECT state FROM trip_core_pending_intents WHERE operation_id=?")
      .get(f.command.operationId)!.state,
  ).toBe("IN_FLIGHT");
  expect(
    f.sql
      .prepare("SELECT status FROM sync_operations WHERE id=?")
      .get(f.command.operationId)!.status,
  ).toBe("PROCESSING");
});
it("claim-bound CORRECT recreated Core factory cannot revive copied DTO at the same generation/certificate and live lease", async () => {
  const f = await queuedCorrectionFixture(),
    claimed = await correctionClaim(f),
    before = correctionDurableState(f);
  const restarted = createTripCoreV2Repository(
      f.database,
      async () => account,
      hash,
      () => stamp,
    ),
    ctx = await restarted.captureContext(trip);
  expect(ctx.generation).toBe(f.ctx.generation);
  const transport = correctionTransport(f);
  expect(
    await restarted.consumeAndSubmitManualInstructionCorrection(
      ctx,
      structuredClone(claimed.claim),
      transport,
    ),
  ).toEqual({ kind: "RECEIPT_ONLY" });
  expect(transport.receipt).toHaveBeenCalledTimes(1);
  expect(transport.submit).not.toHaveBeenCalled();
  expect(correctionDurableState(f)).toEqual(before);
});
it.each(["IN_FLIGHT", "UNKNOWN", "PRIOR_CLAIM"] as const)(
  "claim-bound CORRECT %s reaches receipt-only and never false completion",
  async (kind) => {
    const f = await queuedCorrectionFixture();
    if (kind === "IN_FLIGHT")
      f.sql
        .prepare(
          "UPDATE trip_core_pending_intents SET state='IN_FLIGHT' WHERE operation_id=?",
        )
        .run(f.command.operationId);
    if (kind === "UNKNOWN")
      f.sql
        .prepare(
          "UPDATE sync_operations SET status='RETRYABLE',attempt_count=1,failure_category='UNKNOWN' WHERE id=?",
        )
        .run(f.command.operationId);
    if (kind === "PRIOR_CLAIM")
      f.sql
        .prepare("UPDATE sync_operations SET last_attempt_at=? WHERE id=?")
        .run(stamp, f.command.operationId);
    const claimed = await correctionClaim(f);
    expect(claimed.path).toBe("RECEIPT_ONLY");
    const before = correctionDurableState(f),
      transport = correctionTransport(f);
    expect(
      await f.repo.consumeAndSubmitManualInstructionCorrection(
        f.ctx,
        claimed.claim,
        transport,
      ),
    ).toEqual({ kind: "RECEIPT_ONLY" });
    expect(transport.submit).not.toHaveBeenCalled();
    expect(correctionDurableState(f)).toEqual(before);
  },
);
it("claim-bound CORRECT original valid receipt wins even after claim/lease loss and no new submit occurs", async () => {
  const f = await queuedCorrectionFixture(),
    claimed = await correctionClaim(f);
  const receipt = await executeCoreCommandV2(
    f.storage,
    account,
    trip,
    f.command,
    hash,
    () => stamp,
  );
  f.sql
    .prepare("UPDATE sync_operations SET claim_owner=?,lease_expires_at=? WHERE id=?")
    .run("newer-claim", "2020-01-01T00:00:00Z", f.command.operationId);
  const before = correctionDurableState(f),
    transport = { receipt: vi.fn(async () => receipt), submit: vi.fn() };
  expect(
    await f.repo.consumeAndSubmitManualInstructionCorrection(
      f.ctx,
      claimed.claim,
      transport,
    ),
  ).toEqual({ kind: "RECEIPT", result: receipt });
  expect(transport.submit).not.toHaveBeenCalled();
  expect(correctionDurableState(f)).toEqual(before);
});
it.each(["status", "read-error", "bad-receipt"] as const)(
  "claim-bound CORRECT %s is never null fallback or submit/completion",
  async (kind) => {
    const f = await queuedCorrectionFixture(),
      claimed = await correctionClaim(f),
      before = correctionDurableState(f);
    const opaque = {
      projection: "STATUS_ONLY" as const,
      domainReceiptId: randomUUID(),
      receiptSha256: "a".repeat(64),
      operationId: f.command.operationId,
      outcome: "APPLIED" as const,
      targetRevision: null,
    };
    const transport = {
      receipt: vi.fn(async () => {
        if (kind === "read-error") throw Error("TEST_RECEIPT_UNAVAILABLE");
        if (kind === "bad-receipt") return { ...opaque, operationId: randomUUID() };
        return opaque;
      }),
      submit: vi.fn(),
    };
    if (kind === "status")
      expect(
        await f.repo.consumeAndSubmitManualInstructionCorrection(
          f.ctx,
          claimed.claim,
          transport,
        ),
      ).toEqual({ kind: "RECEIPT", result: opaque });
    else
      await expect(
        f.repo.consumeAndSubmitManualInstructionCorrection(
          f.ctx,
          claimed.claim,
          transport,
        ),
      ).rejects.toThrow();
    expect(transport.submit).not.toHaveBeenCalled();
    expect(correctionDurableState(f)).toEqual(before);
  },
);
it.each(["owner", "certificate", "source", "expired", "head"] as const)(
  "claim-bound CORRECT rejects %s drift without changing the original intent",
  async (kind) => {
    const f = await queuedCorrectionFixture(),
      claimed = await correctionClaim(f);
    if (kind === "owner")
      claimed.claim = { ...claimed.claim, claimOwner: "copied-wrong-owner" };
    if (kind === "certificate") await f.refresh(4);
    if (kind === "source") {
      const row = f.server.trip_instruction_entries[0];
      row.field_state = {
        "trip_instruction_entries.body": {
          state: "KNOWN",
          origin: "SOURCE",
          protected: false,
          changed_revision: 1,
          evidence_ref: null,
        },
      };
      row.source_representation_id = randomUUID();
      await f.refresh(4);
    }
    if (kind === "expired")
      f.sql
        .prepare("UPDATE sync_operations SET lease_expires_at=? WHERE id=?")
        .run("2020-01-01T00:00:00Z", f.command.operationId);
    if (kind === "head") {
      f.server.itinerary_events[0].semantic_revision = 3;
      await f.refresh(4);
    }
    const before = correctionDurableState(f),
      transport = correctionTransport(f);
    expect(
      await f.repo.consumeAndSubmitManualInstructionCorrection(
        f.ctx,
        claimed.claim,
        transport,
      ),
    ).toEqual({ kind: "RECEIPT_ONLY" });
    expect(transport.submit).not.toHaveBeenCalled();
    expect(correctionDurableState(f)).toEqual(before);
  },
);
it("claim-bound CORRECT throw after IN_FLIGHT preserves may-have-submitted and duplicate call cannot submit", async () => {
  const f = await queuedCorrectionFixture(),
    claimed = await correctionClaim(f);
  const transport = {
    receipt: vi.fn(async () => null),
    submit: vi.fn(async () => {
      throw Error("TEST_UNKNOWN_SUBMIT");
    }),
  };
  await expect(
    f.repo.consumeAndSubmitManualInstructionCorrection(f.ctx, claimed.claim, transport),
  ).rejects.toThrow("TEST_UNKNOWN_SUBMIT");
  expect(
    f.sql
      .prepare("SELECT state FROM trip_core_pending_intents WHERE operation_id=?")
      .get(f.command.operationId)!.state,
  ).toBe("IN_FLIGHT");
  expect(
    await f.repo.consumeAndSubmitManualInstructionCorrection(
      f.ctx,
      claimed.claim,
      transport,
    ),
  ).toEqual({ kind: "RECEIPT_ONLY" });
  expect(transport.submit).toHaveBeenCalledTimes(1);
});

it("claim-bound CORRECT SQLite cold reopen with generation0/live lease/copied DTO stays receipt-only before cleanup", async () => {
  const folder = mkdtempSync(join(tmpdir(), "otr-core-correction-cold-"));
  folders.push(folder);
  const path = join(folder, "local.sqlite");
  const f = await queuedCorrectionFixture(path),
    claimed = await correctionClaim(f),
    copy = JSON.parse(JSON.stringify(claimed.claim)) as CoreCorrectionClaim;
  const certificate = (await f.repo.acceptedSnapshot(f.ctx))!.certificate;
  const originalGeneration = f.ctx.generation;
  f.sql.close();
  const cold = fixture(path, false),
    ctx = await cold.repo.captureContext(trip),
    before = cold.sql
      .prepare("SELECT * FROM sync_operations WHERE id=?")
      .get(f.command.operationId);
  expect(ctx.generation).toBe(originalGeneration);
  expect((await cold.repo.acceptedSnapshot(ctx))!.certificate).toEqual(certificate);
  const transport = correctionTransport(f);
  expect(
    await cold.repo.consumeAndSubmitManualInstructionCorrection(ctx, copy, transport),
  ).toEqual({ kind: "RECEIPT_ONLY" });
  expect(transport.submit).not.toHaveBeenCalled();
  expect(
    cold.sql
      .prepare("SELECT * FROM sync_operations WHERE id=?")
      .get(f.command.operationId),
  ).toEqual(before);
  const receipt = await executeCoreCommandV2(
    f.storage,
    account,
    trip,
    f.command,
    hash,
    () => stamp,
  );
  const recovery = { receipt: vi.fn(async () => receipt), submit: vi.fn() };
  expect(
    await cold.repo.consumeAndSubmitManualInstructionCorrection(ctx, copy, recovery),
  ).toEqual({ kind: "RECEIPT", result: receipt });
  expect(recovery.submit).not.toHaveBeenCalled();
});
it("claim-bound CORRECT committed IN_FLIGHT is independently readable before the single existing transport handoff", async () => {
  const folder = mkdtempSync(join(tmpdir(), "otr-core-correction-handoff-"));
  folders.push(folder);
  const path = join(folder, "local.sqlite"),
    f = await queuedCorrectionFixture(path),
    claimed = await correctionClaim(f);
  const accepted = (await f.repo.acceptedSnapshot(f.ctx))!.graph;
  const transport = {
    receipt: vi.fn(async () => null),
    submit: vi.fn(async () => {
      const reader = new DatabaseSync(path, { readOnly: true });
      try {
        expect(
          reader
            .prepare("SELECT state FROM trip_core_pending_intents WHERE operation_id=?")
            .get(f.command.operationId)!.state,
        ).toBe("IN_FLIGHT");
      } finally {
        reader.close();
      }
      return executeCoreCommandV2(f.storage, account, trip, f.command, hash, () => stamp);
    }),
  };
  expect(
    (
      await f.repo.consumeAndSubmitManualInstructionCorrection(
        f.ctx,
        claimed.claim,
        transport,
      )
    ).kind,
  ).toBe("RECEIPT");
  expect(transport.submit).toHaveBeenCalledTimes(1);
  expect((await f.repo.acceptedSnapshot(f.ctx))!.graph).toEqual(accepted);
});
it.each(["rollback", "uncertain-commit"] as const)(
  "claim-bound CORRECT %s never hands off an unconfirmed consume",
  async (mode) => {
    const f = await queuedCorrectionFixture(),
      claimed = await correctionClaim(f),
      transport = correctionTransport(f);
    const original = f.database.withTransactionAsync.bind(f.database);
    let calls = 0;
    const spy = vi
      .spyOn(f.database, "withTransactionAsync")
      .mockImplementation(async (work) => {
        calls++;
        const current = calls;
        await original(async () => {
          await work();
          if (current === 2 && mode === "rollback") throw Error("TEST_CONSUME_ROLLBACK");
        });
        if (current === 2 && mode === "uncertain-commit")
          throw Error("TEST_COMMIT_UNCERTAIN");
      });
    await expect(
      f.repo.consumeAndSubmitManualInstructionCorrection(f.ctx, claimed.claim, transport),
    ).rejects.toThrow();
    spy.mockRestore();
    expect(transport.submit).not.toHaveBeenCalled();
    expect(
      f.sql
        .prepare("SELECT state FROM trip_core_pending_intents WHERE operation_id=?")
        .get(f.command.operationId)!.state,
    ).toBe(mode === "rollback" ? "BLOCKED" : "IN_FLIGHT");
    if (mode === "uncertain-commit")
      expect(
        await f.repo.consumeAndSubmitManualInstructionCorrection(
          f.ctx,
          claimed.claim,
          transport,
        ),
      ).toEqual({ kind: "RECEIPT_ONLY" });
  },
);
it("claim-bound CORRECT claim write rollback returns no reusable identity and preserves its exact original Queue", async () => {
  const f = await queuedCorrectionFixture(),
    observed = await correctionObserved(f),
    before = correctionDurableState(f);
  const run = f.database.runAsync.bind(f.database);
  const spy = vi
    .spyOn(f.database, "runAsync")
    .mockImplementation(async (query, ...params) => {
      const result = await run(query, ...params);
      if (query.includes("UPDATE sync_operations SET status='PROCESSING'"))
        throw Error("TEST_CLAIM_ROLLBACK");
      return result;
    });
  await expect(
    f.repo.claimQueuedManualInstructionCorrection(f.ctx, observed),
  ).rejects.toThrow("TEST_CLAIM_ROLLBACK");
  spy.mockRestore();
  expect(correctionDurableState(f)).toEqual(before);
});
it("claim-bound CORRECT claim CAS refuses a changed observed Queue without consuming its original intent", async () => {
  const f = await queuedCorrectionFixture(),
    observed = await correctionObserved(f);
  expect(
    await f.repo.claimQueuedManualInstructionCorrection(f.ctx, {
      ...observed,
      payloadJson: observed.payloadJson + " ",
    }),
  ).toEqual({ kind: "NOT_CLAIMED" });
  const run = f.database.runAsync.bind(f.database);
  const spy = vi
    .spyOn(f.database, "runAsync")
    .mockImplementation(async (query, ...params) => {
      if (query.includes("UPDATE sync_operations SET status='PROCESSING'"))
        f.sql
          .prepare("UPDATE sync_operations SET updated_at=? WHERE id=?")
          .run("2026-11-05T01:00:00Z", observed.id);
      return run(query, ...params);
    });
  expect(await f.repo.claimQueuedManualInstructionCorrection(f.ctx, observed)).toEqual({
    kind: "NOT_CLAIMED",
  });
  spy.mockRestore();
  expect(
    f.sql
      .prepare("SELECT status,claim_owner FROM sync_operations WHERE id=?")
      .get(observed.id),
  ).toEqual({ status: "PENDING", claim_owner: null });
});
it("claim-bound CORRECT changed generation/Account cannot turn the original candidate into new submit", async () => {
  const f = await queuedCorrectionFixture(),
    claimed = await correctionClaim(f),
    transport = correctionTransport(f);
  const lease = await beginAccountTransition();
  endAccountTransition(lease);
  const current = await f.repo.captureContext(trip);
  expect(current.generation).not.toBe(f.ctx.generation);
  expect(
    await f.repo.consumeAndSubmitManualInstructionCorrection(
      current,
      claimed.claim,
      transport,
    ),
  ).toEqual({ kind: "RECEIPT_ONLY" });
  expect(transport.submit).not.toHaveBeenCalled();
  f.switchTo(randomUUID());
  await expect(
    f.repo.consumeAndSubmitManualInstructionCorrection(current, claimed.claim, transport),
  ).rejects.toThrow();
  expect(transport.submit).not.toHaveBeenCalled();
});
it("claim-bound CORRECT bad submit response retains IN_FLIGHT and the actual original receipt can later recover", async () => {
  const f = await queuedCorrectionFixture(),
    claimed = await correctionClaim(f);
  let retained: Awaited<ReturnType<typeof executeCoreCommandV2>> | null = null;
  const transport = {
    receipt: vi.fn(async () => null),
    submit: vi.fn(async () => {
      retained = await executeCoreCommandV2(
        f.storage,
        account,
        trip,
        f.command,
        hash,
        () => stamp,
      );
      if (retained.projection !== "FULL") throw Error("TEST_EXPECTED_FULL");
      return {
        ...retained,
        receipt: { ...retained.receipt, receiptSha256: "0".repeat(64) },
      };
    }),
  };
  await expect(
    f.repo.consumeAndSubmitManualInstructionCorrection(f.ctx, claimed.claim, transport),
  ).rejects.toThrow("CORE_RECEIPT_HASH_MISMATCH");
  expect(
    f.sql
      .prepare("SELECT state FROM trip_core_pending_intents WHERE operation_id=?")
      .get(f.command.operationId)!.state,
  ).toBe("IN_FLIGHT");
  const recovery = { receipt: vi.fn(async () => retained), submit: vi.fn() };
  expect(
    (
      await f.repo.consumeAndSubmitManualInstructionCorrection(
        f.ctx,
        claimed.claim,
        recovery,
      )
    ).kind,
  ).toBe("RECEIPT");
  expect(recovery.submit).not.toHaveBeenCalled();
  expect(transport.submit).toHaveBeenCalledTimes(1);
});
it("claim-bound CORRECT generation change during consume rolls back before any transport handoff", async () => {
  const f = await queuedCorrectionFixture(),
    claimed = await correctionClaim(f),
    transport = correctionTransport(f);
  const run = f.database.runAsync.bind(f.database);
  const spy = vi
    .spyOn(f.database, "runAsync")
    .mockImplementation(async (query, ...params) => {
      const result = await run(query, ...params);
      if (query.includes("UPDATE trip_core_pending_intents SET state='IN_FLIGHT'"))
        advanceAccountGeneration();
      return result;
    });
  await expect(
    f.repo.consumeAndSubmitManualInstructionCorrection(f.ctx, claimed.claim, transport),
  ).rejects.toThrow();
  spy.mockRestore();
  expect(transport.submit).not.toHaveBeenCalled();
  expect(
    f.sql
      .prepare("SELECT state FROM trip_core_pending_intents WHERE operation_id=?")
      .get(f.command.operationId)!.state,
  ).toBe("BLOCKED");
});
it("claim-bound CORRECT forged digest/operation cannot obtain a response or mutate the original Queue", async () => {
  const f = await queuedCorrectionFixture(),
    claimed = await correctionClaim(f),
    before = correctionDurableState(f),
    transport = correctionTransport(f);
  for (const claim of [
    { ...claimed.claim, intentSha256: "f".repeat(64) },
    { ...claimed.claim, operationId: randomUUID() },
  ])
    await expect(
      f.repo.consumeAndSubmitManualInstructionCorrection(f.ctx, claim, transport),
    ).rejects.toThrow("CORE_CORRECTION_CLAIM_BINDING");
  expect(transport.receipt).not.toHaveBeenCalled();
  expect(transport.submit).not.toHaveBeenCalled();
  expect(correctionDurableState(f)).toEqual(before);
});
async function chainedCorrectionFixture() {
  const f = await queuedCorrectionFixture();
  const first = await executeCoreCommandV2(
    f.storage,
    account,
    trip,
    f.command,
    hash,
    () => stamp,
  );
  if (first.projection !== "FULL") throw Error("TEST_EXPECTED_FULL");
  await f.repo.applyReceipt(f.ctx, first.receipt);
  await f.refresh(4);
  const oldId = f.command.payload.newEntryId,
    newEntryId = randomUUID();
  const command = {
    ...f.command,
    operationId: randomUUID(),
    target: { kind: "INSTRUCTION", id: oldId },
    baseVector: [
      { kind: "INSTRUCTION", id: oldId, revision: 1 },
      { kind: "INSTRUCTION", id: newEntryId, revision: null },
      { kind: "ITEM", id: f.q.id, revision: 3 },
    ].sort((a, b) => `${a.kind}:${a.id}`.localeCompare(`${b.kind}:${b.id}`)),
    payload: { ...f.command.payload, newEntryId, body: "Use rear reception bell." },
  };
  await f.repo.commitManualBatch(f.ctx, async () => ({
    commands: [command],
    result: async () => true,
  }));
  return { ...f, command };
}
it.each(["valid", "unproven-ancestor"] as const)(
  "claim-bound CORRECT binds the complete %s immutable receipt chain",
  async (kind) => {
    const f = await chainedCorrectionFixture(),
      claimed = await correctionClaim(f),
      transport = correctionTransport(f);
    expect(claimed.path).toBe("CANDIDATE");
    if (kind === "unproven-ancestor")
      f.sql
        .prepare(
          "UPDATE trip_core_pending_intents SET state='IN_FLIGHT' WHERE operation_id=?",
        )
        .run(f.q.append.operationId);
    expect(
      (
        await f.repo.consumeAndSubmitManualInstructionCorrection(
          f.ctx,
          claimed.claim,
          transport,
        )
      ).kind,
    ).toBe(kind === "valid" ? "RECEIPT" : "RECEIPT_ONLY");
    expect(transport.submit).toHaveBeenCalledTimes(kind === "valid" ? 1 : 0);
  },
);
it("claim-bound CORRECT current Actor binding drift cannot borrow a previously minted claim", async () => {
  const f = await queuedCorrectionFixture(),
    claimed = await correctionClaim(f),
    transport = correctionTransport(f);
  f.sql
    .prepare(
      "UPDATE trip_core_person_bindings SET active=0 WHERE account_id=? AND trip_id=? AND linked_account_id=?",
    )
    .run(account, trip, account);
  expect(
    await f.repo.consumeAndSubmitManualInstructionCorrection(
      f.ctx,
      claimed.claim,
      transport,
    ),
  ).toEqual({ kind: "RECEIPT_ONLY" });
  expect(transport.submit).not.toHaveBeenCalled();
});
it("claim-bound CORRECT current claim carrying known UNKNOWN cannot authorize a new submit", async () => {
  const f = await queuedCorrectionFixture(),
    claimed = await correctionClaim(f),
    transport = correctionTransport(f);
  f.sql
    .prepare(
      "UPDATE sync_operations SET failure_category='UNKNOWN',attempt_count=1 WHERE id=?",
    )
    .run(f.command.operationId);
  const before = correctionDurableState(f);
  expect(
    await f.repo.consumeAndSubmitManualInstructionCorrection(
      f.ctx,
      claimed.claim,
      transport,
    ),
  ).toEqual({ kind: "RECEIPT_ONLY" });
  expect(transport.submit).not.toHaveBeenCalled();
  expect(correctionDurableState(f)).toEqual(before);
});
it("claim-bound CORRECT same-owner postclaim request and attempt drift remains receipt-only", async () => {
  const f = await queuedCorrectionFixture(),
    claimed = await correctionClaim(f),
    transport = correctionTransport(f);
  f.sql
    .prepare(
      "UPDATE sync_operations SET last_request_id='review-known-attempt',last_attempt_at='2026-10-12T00:00:01Z' WHERE id=?",
    )
    .run(f.command.operationId);
  const before = correctionDurableState(f),
    accepted = (await f.repo.acceptedSnapshot(f.ctx))!.graph;
  expect(
    await f.repo.consumeAndSubmitManualInstructionCorrection(
      f.ctx,
      claimed.claim,
      transport,
    ),
  ).toEqual({ kind: "RECEIPT_ONLY" });
  expect(transport.submit).not.toHaveBeenCalled();
  expect(correctionDurableState(f)).toEqual(before);
  expect((await f.repo.acceptedSnapshot(f.ctx))!.graph).toEqual(accepted);
});
it.each(["lease-extended", "washed-dependency"] as const)(
  "claim-bound CORRECT minted postimage refuses %s with the same owner/count",
  async (kind) => {
    const f = await queuedCorrectionFixture(),
      claimed = await correctionClaim(f),
      transport = correctionTransport(f);
    if (kind === "lease-extended")
      f.sql
        .prepare(
          "UPDATE sync_operations SET lease_expires_at='2026-10-12T00:10:00Z' WHERE id=?",
        )
        .run(f.command.operationId);
    else
      f.sql
        .prepare(
          "UPDATE sync_operations SET failure_category='DEPENDENCY',last_error_code='DEPENDENCY_BLOCKED',last_error_message='Waiting for an earlier operation.',last_request_id='known-attempt-washed',first_failed_at=? WHERE id=?",
        )
        .run(stamp, f.command.operationId);
    const before = correctionDurableState(f);
    expect(
      await f.repo.consumeAndSubmitManualInstructionCorrection(
        f.ctx,
        claimed.claim,
        transport,
      ),
    ).toEqual({ kind: "RECEIPT_ONLY" });
    expect(transport.submit).not.toHaveBeenCalled();
    expect(correctionDurableState(f)).toEqual(before);
  },
);
it("claim-bound CORRECT keeps legitimate preclaim dependency metadata intact and still hands off once", async () => {
  const f = await queuedCorrectionFixture();
  f.sql
    .prepare(
      "UPDATE sync_operations SET failure_category='DEPENDENCY',last_error_code='DEPENDENCY_BLOCKED',last_error_message='Waiting for an earlier operation.',last_request_id='existing-preclaim-dependency-read',first_failed_at=? WHERE id=?",
    )
    .run(stamp, f.command.operationId);
  const claimed = await correctionClaim(f),
    transport = correctionTransport(f);
  expect(claimed.path).toBe("CANDIDATE");
  const before = correctionDurableState(f);
  expect(
    (
      await f.repo.consumeAndSubmitManualInstructionCorrection(
        f.ctx,
        claimed.claim,
        transport,
      )
    ).kind,
  ).toBe("RECEIPT");
  expect(transport.submit).toHaveBeenCalledTimes(1);
  expect(correctionDurableState(f).queue).toEqual(before.queue);
});
it("claim-bound CORRECT actual minted postimage drift rolls the whole claim back before returning identity", async () => {
  const f = await queuedCorrectionFixture(),
    observed = await correctionObserved(f),
    before = correctionDurableState(f);
  const run = f.database.runAsync.bind(f.database);
  const spy = vi
    .spyOn(f.database, "runAsync")
    .mockImplementation(async (query, ...params) => {
      const result = await run(query, ...params);
      if (query.includes("UPDATE sync_operations SET status='PROCESSING'"))
        f.sql
          .prepare(
            "UPDATE sync_operations SET last_request_id='postimage-trigger-drift' WHERE id=?",
          )
          .run(observed.id);
      return result;
    });
  await expect(
    f.repo.claimQueuedManualInstructionCorrection(f.ctx, observed),
  ).rejects.toThrow("CORE_CORRECTION_CLAIM_POSTIMAGE_CHANGED");
  spy.mockRestore();
  expect(correctionDurableState(f)).toEqual(before);
});

it("keeps the attachment entry available while a certified P1 Create is recovering its original receipt", async () => {
  const f = fixture();
  const ctx = await f.repo.captureContext(trip);
  const create = {
    ...sparse(), command: "CREATE_ITEM" as const,
    payload: {
      family: "P1", core: { title: "Plan" }, schedule: { start: coreDateBoundary("2026-12-14") },
      ...coreDefaults("member"),
    },
  };
  const graph = applyCoreCommand(emptyCoreGraph(), create, actor, stamp).graph;
  const bundle = await collection(true, graph, true);
  await f.repo.enqueue(ctx, create);
  await f.repo.install(await f.repo.beginRefresh(ctx, 1), bundle.manifest, bundle.pages);
  f.sql.prepare("UPDATE trip_core_pending_intents SET state='IN_FLIGHT' WHERE operation_id=?")
    .run(create.operationId);
  expect(await f.repo.readItemDocumentLinkChoices(ctx, item)).toMatchObject({
    itemRevision: 1, canAddOriginal: true, pendingLink: false,
  });
  const sha256 = "a".repeat(64), document = localImportDocumentId(account, trip, sha256);
  await f.repo.enqueueItemDocumentLink(ctx, item, document, { itemRevision: 1 }, () => true, {
    title: "Offline.pdf", mediaType: "application/pdf", byteCount: 16, sha256,
  });
  expect((await f.repo.readItemDocumentPresentation(ctx, item)).pending).toEqual([
    expect.objectContaining({ id: document, title: "Offline.pdf", sha256 }),
  ]);
  const before = f.sql.prepare("SELECT state FROM trip_core_pending_intents WHERE operation_id=?");
  expect(before.get(create.operationId)).toMatchObject({ state: "IN_FLIGHT" });
});

it.each(["P1", "P2", "P3", "P4", "P5", "P6"])("queues one selected private Trip document for a certified %s and preserves its operation across restart", async (family) => {
  const folder = mkdtempSync(join(tmpdir(), "otr-core-p1-link-"));
  folders.push(folder);
  const path = join(folder, "core.db");
  const f = fixture(path);
  const ctx = await f.repo.captureContext(trip);
  const plan = family === "P2" ? sparse() : {
    ...sparse(),
    command: "CREATE_ITEM",
    payload: {
      family,
      core: { title: "Day plan" },
      ...(family === "P5" ? {
        endpoints: {
          origin: { time: coreDateBoundary("2026-12-14"), place: ordinaryPlace(1) },
          destination: { time: coreDateBoundary("2026-12-15"), place: ordinaryPlace(2) },
        },
        service: {
          service_key: "segment.1", transport_subtype: "TRAIN", attribution: "UNSPECIFIED",
          operator_namespace: "NAME", operator_issuer: "SUPPLIER",
          operator_value: "Synthetic Rail", operator_literal: "Synthetic Rail",
          service_number: "1", service_literal: "Rail 1", codeshare_operating_key: null,
        },
      } : {
        schedule: {
          start: coreDateBoundary("2026-12-14"),
          ...(family === "P3" || family === "P4" ? { end: coreDateBoundary("2026-12-15") } : {}),
        },
      }),
      ...coreDefaults("member"),
    },
  };
  const digest = "a".repeat(64);
  const document = localImportDocumentId(account, trip, digest);
  const createDocument = {
    ...sparse(),
    command: "CREATE_DOCUMENT_METADATA",
    target: { kind: "DOCUMENT", id: document },
    baseVector: [{ kind: "DOCUMENT", id: document, revision: null }],
    payload: {
      title: "Booking.pdf",
      media_type: "application/pdf",
      sha256: digest,
      byte_size: 16,
    },
  };
  const itemGraph = applyCoreCommand(emptyCoreGraph(), plan, actor, stamp).graph;
  const accepted = applyCoreCommand(itemGraph, createDocument, actor, stamp).graph;
  const bundle = await collection(true, accepted, true);
  expect(await f.repo.readItemDocumentLinkChoices(ctx, item)).toBeNull();
  await f.repo.install(await f.repo.beginRefresh(ctx, 1), bundle.manifest, bundle.pages);
  expect(await f.repo.readItemDocumentLinkChoices(ctx, item)).toEqual({
    itemRevision: 1,
    candidates: [
      {
        id: document, title: "Booking.pdf", mediaType: "application/pdf",
        revision: 1, recordedAt: expect.any(String), sha256: digest, byteCount: 16,
      },
    ],
    acceptedDocumentIds: [document],
    canAddOriginal: true,
    pendingLink: false,
  });
  const opened = { itemRevision: 1, documentRevision: 1 };
  const isCurrent = () => true;
  await expect(f.repo.enqueueItemDocumentLink(ctx, item, document, { ...opened, itemRevision: 2 }, isCurrent))
    .rejects.toThrow("CORE_DOCUMENT_LINK_UNAVAILABLE");
  await expect(f.repo.enqueueItemDocumentLink(ctx, item, randomUUID(), opened, isCurrent))
    .rejects.toThrow("CORE_DOCUMENT_LINK_UNAVAILABLE");
  const closesDuringSave = vi.fn()
    .mockReturnValueOnce(true)
    .mockImplementationOnce(() => {
      expect(f.sql.prepare("SELECT COUNT(*) AS n FROM trip_core_pending_intents").get()?.n).toBe(1);
      return false;
    });
  await expect(f.repo.enqueueItemDocumentLink(ctx, item, document, opened, closesDuringSave))
    .rejects.toThrow("CORE_DOCUMENT_LINK_UNAVAILABLE");
  expect(closesDuringSave).toHaveBeenCalledTimes(2);
  expect(f.sql.prepare("SELECT COUNT(*) AS n FROM trip_core_pending_intents").get()?.n).toBe(0);
  expect(f.sql.prepare("SELECT COUNT(*) AS n FROM sync_operations").get()?.n).toBe(0);
  const first = await f.repo.enqueueItemDocumentLink(ctx, item, document, opened, isCurrent);
  expect(first.enqueued).toBe(true);
  expect((await f.repo.readItemDocumentPresentation(ctx, item)).pending).toEqual([
    expect.objectContaining({ id: document, title: "Booking.pdf", sha256: digest }),
  ]);
  f.sql.close();

  const cold = fixture(path, false);
  const openedAgain = await cold.repo.captureContext(trip);
  expect((await cold.repo.readItemDocumentPresentation(openedAgain, item)).pending).toEqual([
    expect.objectContaining({ id: document, title: "Booking.pdf" }),
  ]);
  expect(await cold.repo.readItemDocumentLinkChoices(openedAgain, item)).toEqual({
    itemRevision: 1,
    candidates: [],
    acceptedDocumentIds: [document],
    canAddOriginal: false,
    pendingLink: true,
  });
  expect(await cold.repo.enqueueItemDocumentLink(openedAgain, item, document, opened, isCurrent)).toEqual({
    operationId: first.operationId,
    enqueued: false,
  });
  const [entry] = await cold.repo.pending(openedAgain);
  expect(entry.command).toMatchObject({
    command: "RECONCILE_ITEM_DOCUMENTS",
    operationId: first.operationId,
    target: { kind: "ITEM", id: item },
    baseVector: [
      { kind: "DOCUMENT", id: document, revision: 1 },
      { kind: "ITEM", id: item, revision: 1 },
    ],
    payload: { add: [document], remove: [] },
  });
  expect(cold.sql.prepare("SELECT count(*) AS count FROM sync_operations").get()?.count).toBe(1);
  const foreignTrip = await cold.repo.captureContext(randomUUID());
  await expect(cold.repo.enqueueItemDocumentLink(foreignTrip, item, document, opened, isCurrent))
    .rejects.toThrow("CORE_DOCUMENT_LINK_UNAVAILABLE");

  let serverGraph = accepted;
  const receipt = await executeCoreCommandV2({
    withLockedCommand: async (_scope, work) => work({
      actor,
      readReceipt: async () => null,
      hasLegacyOperation: async () => false,
      canReadReceipt: async () => true,
      enabledCommands: async () => ["RECONCILE_ITEM_DOCUMENTS"],
      readLockedGraph: async () => serverGraph,
      verifyAdmission: async () => {},
      lifecycleGraphHash: async () => undefined,
      async commit(mutation) {
        if (mutation) serverGraph = mutation.graph;
        return randomUUID();
      },
    }),
  }, account, trip, entry.command, hash, () => stamp);
  expect(receipt.projection).toBe("FULL");
  if (receipt.projection !== "FULL") throw Error("expected original full receipt");
  expect(receipt.receipt.outcome).toBe("APPLIED");
  await cold.repo.applyReceipt(openedAgain, receipt.receipt);
  const refreshed = await collection(true, serverGraph, true, {
    epoch: bundle.manifest.epoch,
    revision: 2,
    accessRevision: 1,
    generatedAt: stamp,
  });
  await cold.repo.install(
    await cold.repo.beginRefresh(openedAgain, 1),
    refreshed.manifest,
    refreshed.pages,
  );
  expect(await cold.repo.retainedReceipt(openedAgain, entry.command)).toEqual(receipt.receipt);
  expect((await cold.repo.acceptedSnapshot(openedAgain))?.graph.trip_item_document_links)
    .toMatchObject([{ item_id: item, document_id: document, active: true }]);
  expect(await cold.repo.readItemDocumentLinkChoices(openedAgain, item)).toEqual({
    itemRevision: 2,
    candidates: [],
    acceptedDocumentIds: [document],
    canAddOriginal: true,
    pendingLink: false,
  });
  await expect(cold.repo.enqueueItemDocumentLink(openedAgain, item, document, opened, isCurrent))
    .rejects.toThrow("CORE_DOCUMENT_LINK_UNAVAILABLE");
  advanceAccountGeneration();
  await expect(cold.repo.enqueueItemDocumentLink(openedAgain, item, document, opened, isCurrent))
    .rejects.toThrow("Account changed");
});

it.each(["EXISTING", "NEW"] as const)(
  "queues a %s attachment behind a pending Item edit and preserves both original proofs after reopen",
  async (source) => {
    const folder = mkdtempSync(join(tmpdir(), "otr-core-item-attachment-"));
    folders.push(folder);
    const path = join(folder, "core.db");
    const f = fixture(path);
    const ctx = await f.repo.captureContext(trip);
    const original = {
      title: "Offline link.pdf",
      mediaType: "application/pdf",
      sha256: "c".repeat(64),
      byteCount: 666,
    };
    const doc = localImportDocumentId(account, trip, original.sha256);
    const metadata = validateCoreCommand({
      ...sparse(), operationId: randomUUID(), command: "CREATE_DOCUMENT_METADATA",
      target: { kind: "DOCUMENT", id: doc },
      baseVector: [{ kind: "DOCUMENT", id: doc, revision: null }],
      payload: {
        title: original.title, media_type: original.mediaType,
        sha256: original.sha256, byte_size: original.byteCount,
      },
    });
    const stay = {
      ...sparse(), command: "CREATE_ITEM",
      payload: {
        family: "P3", core: { title: "Stay" },
        schedule: { start: coreDateBoundary("2026-12-14"), end: coreDateBoundary("2026-12-15") },
        ...coreDefaults("member"),
      },
    };
    let graph = applyCoreCommand(emptyCoreGraph(), stay, actor, stamp).graph;
    if (source === "EXISTING") graph = applyCoreCommand(graph, metadata, actor, stamp).graph;
    const bundle = await collection(true, graph, true);
    await f.repo.install(await f.repo.beginRefresh(ctx, 1), bundle.manifest, bundle.pages);
    const edit = validateCoreCommand({
      ...sparse(), operationId: randomUUID(), command: "SET_ITEM_TEXT",
      baseVector: [{ kind: "ITEM", id: item, revision: 1 }],
      payload: { title: "Pending item edit" },
    });
    await f.repo.enqueue(ctx, edit);
    const picker = await f.repo.readItemDocumentLinkChoices(ctx, item);
    expect(picker).toMatchObject({
      itemRevision: 2, itemPredecessor: edit.operationId, canAddOriginal: true,
    });
    expect(picker?.candidates.map(({ id }) => id)).toEqual(source === "EXISTING" ? [doc] : []);
    const expected = {
      itemRevision: 2, itemPredecessor: edit.operationId,
      ...(source === "EXISTING" ? { documentRevision: 1 } : {}),
    };
    await expect(f.repo.enqueueItemDocumentLink(ctx, item, doc, {
      ...expected, itemPredecessor: randomUUID(),
    }, () => true, source === "NEW" ? original : undefined)).rejects.toThrow("CORE_DOCUMENT_LINK_UNAVAILABLE");
    const saved = await f.repo.enqueueItemDocumentLink(ctx, item, doc, expected, () => true,
      source === "NEW" ? original : undefined);
    if (saved.operationId === null) throw Error("expected queued attachment operation");
    expect((await f.repo.readItemDocumentPresentation(ctx, item)).pending).toEqual([
      expect.objectContaining({ id: doc }),
    ]);
    f.sql.close();

    const cold = fixture(path, false);
    const reopened = await cold.repo.captureContext(trip);
    const pending = await cold.repo.pending(reopened);
    const link = pending.find(({ command }) => command.operationId === saved.operationId)!;
    const docCreate = pending.find(({ command }) => command.command === "CREATE_DOCUMENT_METADATA");
    const predecessor = docCreate?.command.operationId ?? edit.operationId;
    expect(link.dependency_operation_id).toBe(predecessor);
    expect(cold.sql.prepare(
      "SELECT item_dependency_operation_id FROM trip_core_pending_intents WHERE operation_id=?",
    ).get(saved.operationId)?.item_dependency_operation_id).toBe(source === "NEW" ? edit.operationId : null);
    expect((await cold.repo.readItemDocumentPresentation(reopened, item)).pending).toEqual([
      expect.objectContaining({ id: doc }),
    ]);
    const accepted = () => cold.repo.hasAcceptedQueueDependency(reopened, link.command, predecessor);
    expect(await accepted()).toBe(false);

    async function applyOriginal(command: CoreCommand) {
      const receipt = await executeCoreCommandV2({
        withLockedCommand: async (_scope, work) => work({
          actor, readReceipt: async () => null, canReadReceipt: async () => true,
          hasLegacyOperation: async () => false,
          enabledCommands: async () => [command.command],
          readLockedGraph: async () => graph,
          verifyAdmission: async () => {},
          lifecycleGraphHash: async () => undefined,
          async commit(mutation) {
            if (mutation) graph = mutation.graph;
            return randomUUID();
          },
        }),
      }, account, trip, command, hash, () => stamp);
      if (receipt.projection !== "FULL") throw Error("expected full receipt");
      expect(receipt.receipt.outcome).toBe("APPLIED");
      await cold.repo.applyReceipt(reopened, receipt.receipt);
      cold.sql.prepare("UPDATE sync_operations SET status='COMPLETED' WHERE id=?").run(command.operationId);
    }
    if (source === "NEW") {
      expect(docCreate).toBeDefined();
      await applyOriginal(docCreate!.command);
      expect(await accepted()).toBe(false);
      await cold.repo.resume(reopened, saved.operationId);
      expect(cold.sql.prepare("SELECT status FROM sync_operations WHERE id=?").get(saved.operationId)?.status)
        .toBe("DEPENDENCY_BLOCKED");
    }
    // Another device can advance the accepted Item revision without applying this original edit.
    const peerGraph = applyCoreCommand(graph, {
      ...edit, operationId: randomUUID(), payload: { title: "Peer item edit" },
    }, actor, stamp).graph;
    const peer = await collection(true, peerGraph, true, {
      epoch: bundle.manifest.epoch, revision: 2, accessRevision: 1, generatedAt: stamp,
    });
    await cold.repo.install(await cold.repo.beginRefresh(reopened, 1), peer.manifest, peer.pages);
    expect(await accepted()).toBe(false);
    await cold.repo.resume(reopened, saved.operationId);
    expect(cold.sql.prepare("SELECT status FROM sync_operations WHERE id=?").get(saved.operationId)?.status)
      .toBe("DEPENDENCY_BLOCKED");

    await applyOriginal(edit);
    if (source === "NEW") {
      const patch = cold.sql.prepare("UPDATE sync_operations SET entity_id=? WHERE id=?");
      patch.run(randomUUID(), predecessor);
      expect(await accepted()).toBe(false);
      patch.run(doc, predecessor);
    }
    expect(await accepted()).toBe(true);
    await cold.repo.resume(reopened, saved.operationId);
    expect(cold.sql.prepare("SELECT status FROM sync_operations WHERE id=?").get(saved.operationId)?.status)
      .toBe("PENDING");
  },
);

it("queues new original metadata and the exact dependent attachment atomically across a lost receipt and restart", async () => {
  const folder = mkdtempSync(join(tmpdir(), "otr-core-new-original-"));
  folders.push(folder);
  const path = join(folder, "core.db");
  let queueTime = Date.now() + 120_000;
  const now = () => new Date(queueTime).toISOString();
  const f = fixture(path);
  const ctx = await f.repo.captureContext(trip);
  let graph = applyCoreCommand(emptyCoreGraph(), sparse(), actor, stamp).graph;
  const bundle = await collection(true, graph, true);
  await f.repo.install(await f.repo.beginRefresh(ctx, 1), bundle.manifest, bundle.pages);
  const original = {
    title: "Boarding pass.pdf",
    mediaType: "application/pdf",
    sha256: "b".repeat(64),
    byteCount: 16,
  };
  const document = localImportDocumentId(account, trip, original.sha256);
  const expected = { itemRevision: 1 };
  let scopeReads = 0;
  await expect(f.repo.enqueueItemDocumentLink(ctx, item, document, expected, () =>
    ++scopeReads < 2, original,
  )).rejects.toThrow("CORE_DOCUMENT_LINK_UNAVAILABLE");
  expect(await f.repo.pending(ctx)).toEqual([]);
  expect(f.sql.prepare("SELECT count(*) AS count FROM sync_operations").get()?.count).toBe(0);

  const saved = await f.repo.enqueueItemDocumentLink(ctx, item, document, expected, () => true, original);
  const [parent, child] = await f.repo.pending(ctx);
  const projected = expect.objectContaining({ id: document, title: original.title, pendingItemIds: [item] });
  expect((await f.repo.readItemDocumentPresentation(ctx)).pending).toEqual([projected]);
  expect((await f.repo.readItemDocumentPresentation(ctx, item)).pending).toEqual([projected]);
  expect((await f.repo.readItemDocumentPresentation(ctx, randomUUID())).pending).toEqual([]);
  expect(parent.command).toMatchObject({ command: "CREATE_DOCUMENT_METADATA", target: { id: document } });
  expect(child.command).toMatchObject({ command: "RECONCILE_ITEM_DOCUMENTS", operationId: saved.operationId });
  expect(child.dependency_operation_id).toBe(parent.command.operationId);
  expect(await f.repo.enqueueItemDocumentLink(ctx, item, document, expected, () => true, original)).toEqual({
    operationId: child.command.operationId, enqueued: false,
  });

  const receipts = new Map<string, { domainReceiptId: string; receiptText: string }>();
  const commands = ["CREATE_DOCUMENT_METADATA", "RECONCILE_ITEM_DOCUMENTS"] as const;
  const storage: CoreCommandStorage = {
    withLockedCommand: async (scope, work) => work({
      actor,
      canReadReceipt: async () => true,
      readReceipt: async () => receipts.get(scope.operationId) ?? null,
      hasLegacyOperation: async () => false,
      enabledCommands: async () => [...commands],
      readLockedGraph: async () => graph,
      verifyAdmission: async () => {},
      lifecycleGraphHash: async () => undefined,
      async commit(mutation, receipt) {
        if (mutation) graph = mutation.graph;
        const entry = { domainReceiptId: randomUUID(), receiptText: JSON.stringify(receipt) };
        receipts.set(scope.operationId, entry);
        return entry.domainReceiptId;
      },
    }),
  };
  const sent: string[] = [];
  const transport: Parameters<typeof createCoreV2SyncWorker>[1] = {
    capabilities: async () => ({
      ...coreClosedCapabilities, activationState: "ENABLED",
      enabledCommands: [...commands], enabledFamilies: ["P2"], enabledAdmissionModes: ["MANUAL"],
    }),
    receipt: async (_scope, opId) => {
      const receipt = receipts.get(opId);
      return receipt ? { projection: "FULL", domainReceiptId: receipt.domainReceiptId, receipt: JSON.parse(receipt.receiptText) } : null;
    },
    submit: async (_scope, command, beforeSubmit) => {
      await beforeSubmit?.(() => {});
      sent.push(command.operationId);
      const result = await executeCoreCommandV2(storage, account, trip, command, hash, () => stamp);
      if (command.command === "CREATE_DOCUMENT_METADATA") throw new ApiClientError("lost response", "network");
      return result;
    },
  };
  const sync = (client: ReturnType<typeof fixture>) => createCoreV2SyncCoordinator(
    createSyncOperationRepository(client.database, async () => account, now),
    createCoreV2SyncWorker(client.repo, transport, async () => account, hash),
    client.repo,
    trip,
  ).run("AUTHENTICATED_ONLINE");
  await sync(f);
  expect(sent).toEqual([parent.command.operationId]);
  expect(await f.repo.retainedReceipt(ctx, parent.command)).toBeNull();
  expect(f.sql.prepare("SELECT status FROM sync_operations WHERE id=?").get(child.command.operationId)?.status)
    .toBe("DEPENDENCY_BLOCKED");
  f.sql.close();

  const cold = fixture(path, false);
  const coldCtx = await cold.repo.captureContext(trip);
  expect((await cold.repo.readItemDocumentPresentation(coldCtx)).pending).toEqual([projected]);
  expect(await cold.repo.enqueueItemDocumentLink(coldCtx, item, document, expected, () => true, original))
    .toEqual({ operationId: child.command.operationId, enqueued: false });
  await sync(cold);
  expect(await cold.repo.retainedReceipt(coldCtx, parent.command))
    .toMatchObject({ outcome: "APPLIED", operationId: parent.command.operationId });
  await sync(cold);
  expect(sent).toEqual([parent.command.operationId]);
  expect(await cold.repo.retainedReceipt(coldCtx, child.command)).toBeNull();

  const metadataGraph = await collection(true, graph, true, {
    epoch: bundle.manifest.epoch, revision: 2, accessRevision: 1, generatedAt: stamp,
  });
  await cold.repo.install(await cold.repo.beginRefresh(coldCtx, 1), metadataGraph.manifest, metadataGraph.pages);
  queueTime += 120_000;
  const documentReceipt = cold.sql.prepare(
    "SELECT receipt_sha256 FROM trip_core_trip_core_command_receipts WHERE operation_id=?",
  ).get(parent.command.operationId);
  expect(documentReceipt?.receipt_sha256).toBeTruthy();
  const replaceDigest = cold.sql.prepare(
    "UPDATE trip_core_trip_core_command_receipts SET receipt_sha256=? WHERE operation_id=?",
  );
  expect(() => replaceDigest.run("f".repeat(64), parent.command.operationId))
    .toThrow("CORE_RECEIPT_IMMUTABLE");
  const replaceTarget = cold.sql.prepare("UPDATE sync_operations SET entity_id=? WHERE id=?");
  replaceTarget.run(randomUUID(), parent.command.operationId);
  await sync(cold);
  expect(sent).toEqual([parent.command.operationId]);
  expect(await cold.repo.retainedReceipt(coldCtx, child.command)).toBeNull();
  replaceTarget.run(document, parent.command.operationId);
  queueTime += 120_000;
  await sync(cold);
  expect(sent).toEqual([parent.command.operationId, child.command.operationId]);
  expect(receipts.size).toBe(2);
  expect(await cold.repo.retainedReceipt(coldCtx, child.command))
    .toMatchObject({ outcome: "APPLIED", operationId: child.command.operationId });
  expect(graph.trip_operational_documents).toMatchObject([{
    id: document, title: original.title, custody: "LOCAL_ONLY", visibility: "PRIVATE",
  }]);
  expect(graph.trip_item_document_links).toMatchObject([{ item_id: item, document_id: document, active: true }]);
  const acceptedGraph = await collection(true, graph, true, {
    epoch: bundle.manifest.epoch, revision: 3, accessRevision: 1, generatedAt: stamp,
  });
  await cold.repo.install(await cold.repo.beginRefresh(coldCtx, 1), acceptedGraph.manifest, acceptedGraph.pages);
  const directory = await cold.repo.readItemDocumentPresentation(coldCtx);
  expect(directory.pending).toEqual([]);
  expect(directory.accepted?.graph.trip_operational_documents).toMatchObject([{ id: document }]);
});

it("reuses scoped original metadata only when its digest, byte size and durable predecessor match", async () => {
  const f = fixture();
  const ctx = await f.repo.captureContext(trip);
  const seed = sparse();
  const another = randomUUID();
  const graph = [item, another].reduce((before, id) => applyCoreCommand(before, {
    ...seed,
    operationId: randomUUID(),
    target: { kind: "ITEM", id },
    baseVector: [{ kind: "ITEM", id, revision: null }],
  }, actor, stamp).graph, emptyCoreGraph());
  const savedOriginal = {
    title: "Another original.pdf", mediaType: "application/pdf", sha256: "a".repeat(64), byteCount: 16,
  };
  const acceptedDocument = localImportDocumentId(account, trip, savedOriginal.sha256);
  const accepted = applyCoreCommand(graph, {
    ...seed, command: "CREATE_DOCUMENT_METADATA",
    target: { kind: "DOCUMENT", id: acceptedDocument },
    baseVector: [{ kind: "DOCUMENT", id: acceptedDocument, revision: null }],
    payload: {
      title: savedOriginal.title, media_type: savedOriginal.mediaType,
      sha256: savedOriginal.sha256, byte_size: savedOriginal.byteCount,
    },
  }, actor, stamp).graph;
  const bundle = await collection(true, accepted, true);
  await f.repo.install(await f.repo.beginRefresh(ctx, 1), bundle.manifest, bundle.pages);
  const expected = { itemRevision: 1 };
  const current = () => true;
  await expect(f.repo.enqueueItemDocumentLink(ctx, item, acceptedDocument, expected, current, {
    ...savedOriginal, byteCount: savedOriginal.byteCount + 1,
  })).rejects.toThrow("CORE_DOCUMENT_LINK_UNAVAILABLE");

  const pendingOriginal = { ...savedOriginal, sha256: "b".repeat(64) };
  const pendingDocument = localImportDocumentId(account, trip, pendingOriginal.sha256);
  await f.repo.enqueueItemDocumentLink(ctx, item, pendingDocument, expected, current, pendingOriginal);
  const [parent] = await f.repo.pending(ctx);
  await expect(f.repo.enqueueItemDocumentLink(ctx, another, pendingDocument, expected, current, {
    ...pendingOriginal, mediaType: "image/heic",
  })).rejects.toThrow("CORE_DOCUMENT_LINK_UNAVAILABLE");
  const exactText = f.sql.prepare("SELECT payload_json FROM sync_operations WHERE id=?")
    .get(parent.command.operationId)?.payload_json as string;
  f.sql.prepare("UPDATE sync_operations SET payload_json=? WHERE id=?")
    .run("{}", parent.command.operationId);
  await expect(f.repo.enqueueItemDocumentLink(ctx, another, pendingDocument, expected, current, pendingOriginal))
    .rejects.toThrow("CORE_DOCUMENT_LINK_UNAVAILABLE");
  f.sql.prepare("UPDATE sync_operations SET payload_json=? WHERE id=?")
    .run(exactText, parent.command.operationId);
  const child = await f.repo.enqueueItemDocumentLink(ctx, another, pendingDocument, expected, current, pendingOriginal);
  expect((await f.repo.pending(ctx)).map(({ command, dependency_operation_id }) =>
    [command.command, dependency_operation_id])).toEqual([
    ["CREATE_DOCUMENT_METADATA", null],
    ["RECONCILE_ITEM_DOCUMENTS", parent.command.operationId],
    ["RECONCILE_ITEM_DOCUMENTS", parent.command.operationId],
  ]);
  expect(child.enqueued).toBe(true);
});

it("accepts the same manual original again without queuing another link", async () => {
  const f = fixture();
  const ctx = await f.repo.captureContext(trip);
  const seed = sparse();
  const original = {
    title: "original.pdf", mediaType: "application/pdf", sha256: "a".repeat(64), byteCount: 16,
  };
  const documentId = localImportDocumentId(account, trip, original.sha256);
  const created = applyCoreCommand(emptyCoreGraph(), seed, actor, stamp).graph;
  const withDocument = applyCoreCommand(created, {
    ...seed,
    operationId: randomUUID(),
    command: "CREATE_DOCUMENT_METADATA",
    target: { kind: "DOCUMENT", id: documentId },
    baseVector: [{ kind: "DOCUMENT", id: documentId, revision: null }],
    payload: {
      title: original.title, media_type: original.mediaType,
      sha256: original.sha256, byte_size: original.byteCount,
    },
  }, actor, stamp).graph;
  const linked = applyCoreCommand(withDocument, {
    ...seed,
    operationId: randomUUID(),
    command: "RECONCILE_ITEM_DOCUMENTS",
    baseVector: [
      { kind: "DOCUMENT", id: documentId, revision: 1 },
      { kind: "ITEM", id: item, revision: 1 },
    ],
    payload: { add: [documentId], remove: [] },
  }, actor, stamp).graph;
  expect(linked.trip_item_document_links).toEqual([
    expect.objectContaining({ item_id: item, document_id: documentId, active: true }),
  ]);
  const bundle = await collection(true, linked, true);
  await f.repo.install(await f.repo.beginRefresh(ctx, 1), bundle.manifest, bundle.pages);
  const expected = { itemRevision: Number(linked.itinerary_events[0].semantic_revision) };
  const current = () => true;

  await expect(f.repo.enqueueItemDocumentLink(ctx, item, documentId, expected, current, {
    ...original, title: "renamed original.pdf",
  })).resolves.toEqual({ operationId: null, enqueued: false });
  await expect(f.repo.enqueueItemDocumentLink(ctx, item, documentId, expected, current, original))
    .resolves.toEqual({ operationId: null, enqueued: false });
  await expect(f.repo.enqueueItemDocumentLink(ctx, item, documentId, expected, current, {
    ...original, byteCount: 17,
  })).rejects.toThrow("CORE_DOCUMENT_LINK_UNAVAILABLE");
  await expect(f.repo.enqueueItemDocumentLink(ctx, item, documentId, expected, current, {
    ...original, mediaType: "image/heic",
  })).rejects.toThrow("CORE_DOCUMENT_LINK_UNAVAILABLE");
  await expect(f.repo.enqueueItemDocumentLink(ctx, item, documentId, expected, current, {
    ...original, sha256: "b".repeat(64),
  })).rejects.toThrow("CORE_DOCUMENT_LINK_UNAVAILABLE");
  await expect(f.repo.enqueueItemDocumentLink(ctx, item, documentId, {
    itemRevision: expected.itemRevision - 1,
  }, current, original)).rejects.toThrow("CORE_DOCUMENT_LINK_UNAVAILABLE");
  expect(f.sql.prepare("SELECT count(*) AS count FROM sync_operations").get()?.count).toBe(0);
});

it("retains the explicitly confirmed Item, Document and link operations across restart without creating another Item", async () => {
  const folder = mkdtempSync(join(tmpdir(), "otr-core-v3-review-"));
  folders.push(folder);
  const path = join(folder, "core.db");
  const initial = fixture(path);
  const context = await initial.repo.captureContext(trip);
  const created = sparse();
  const document = randomUUID();
  const metadata = {
    ...created,
    operationId: randomUUID(),
    command: "CREATE_DOCUMENT_METADATA",
    target: { kind: "DOCUMENT", id: document },
    baseVector: [{ kind: "DOCUMENT", id: document, revision: null }],
    payload: {
      title: "original.pdf",
      media_type: "application/pdf",
      sha256: "a".repeat(64),
      byte_size: 16,
    },
  };
  const link = {
    ...created,
    operationId: randomUUID(),
    command: "RECONCILE_ITEM_DOCUMENTS",
    baseVector: [
      { kind: "DOCUMENT", id: document, revision: 1 },
      { kind: "ITEM", id: item, revision: 1 },
    ],
    payload: { add: [document], remove: [] },
  };
  const commands = [created, metadata, link];
  const fixed = commands.map(({ operationId }) => operationId);
  expect(await initial.repo.enqueueConfirmedItemDocuments(context, commands)).toEqual(
    fixed,
  );
  initial.sql.close();
  const cold = fixture(path, false);
  const recovered = await cold.repo.captureContext(trip);
  expect(
    (await cold.repo.pending(recovered)).map(({ command }) => command.operationId),
  ).toEqual(fixed);
  expect(await cold.repo.enqueueConfirmedItemDocuments(recovered, commands)).toEqual(
    fixed,
  );
  expect(
    cold.sql.prepare("SELECT count(*) AS count FROM sync_operations").get()?.count,
  ).toBe(3);
  const changed = { ...link, payload: { add: [randomUUID()], remove: [] } };
  await expect(
    cold.repo.enqueueConfirmedItemDocuments(recovered, [created, metadata, changed]),
  ).rejects.toThrow();
  expect(
    (await cold.repo.pending(recovered)).map(({ command }) => command.operationId),
  ).toEqual(fixed);
});

it("atomically retains authored Flight facts before its Documents without opening other command packets", async () => {
  const f = fixture();
  const context = await f.repo.captureContext(trip);
  const created = sparse();
  const unknown = { ...coreDateBoundary("2026-12-14"), local_date: null };
  const details = {
    ...created,
    operationId: randomUUID(),
    command: "SET_AUTHORED_FLIGHT_DETAILS",
    baseVector: [{ kind: "ITEM", id: item, revision: 1 }],
    payload: {
      flightNumberLiteral: "NZ5069",
      origin: {
        airportCode: "AKL",
        name: "Auckland",
        terminal: null,
        time: coreDateBoundary("2026-12-14"),
      },
      destination: { airportCode: null, name: null, terminal: null, time: unknown },
    },
  };
  const document = randomUUID();
  const metadata = {
    ...created,
    operationId: randomUUID(),
    command: "CREATE_DOCUMENT_METADATA",
    target: { kind: "DOCUMENT", id: document },
    baseVector: [{ kind: "DOCUMENT", id: document, revision: null }],
    payload: {
      title: "flight.pdf",
      media_type: "application/pdf",
      sha256: "a".repeat(64),
      byte_size: 16,
    },
  };
  const link = {
    ...created,
    operationId: randomUUID(),
    command: "RECONCILE_ITEM_DOCUMENTS",
    baseVector: [
      { kind: "DOCUMENT", id: document, revision: 1 },
      { kind: "ITEM", id: item, revision: 2 },
    ],
    payload: { add: [document], remove: [] },
  };
  const commands = [created, details, metadata, link];
  expect(await f.repo.enqueueConfirmedItemDocuments(context, commands)).toEqual(
    commands.map((c) => c.operationId),
  );
  expect(await f.repo.enqueueConfirmedItemDocuments(context, commands)).toHaveLength(4);
  expect(await f.repo.pending(context)).toHaveLength(4);
  await expect(
    f.repo.enqueueConfirmedItemDocuments(context, [
      created,
      { ...details, target: { kind: "ITEM", id: randomUUID() } },
      metadata,
      link,
    ]),
  ).rejects.toThrow();
  expect(await f.repo.pending(context)).toHaveLength(4);
});

it("reads an existing immutable receipt locally only for the same original intent and scope", async () => {
  const f = await lostP1RecoveryFixture(false);
  expect(await f.repo.retainedReceipt(f.ctx, f.command)).toBeNull();
  if (f.receipt.projection !== "FULL") throw Error("FULL_REQUIRED");
  await f.repo.applyReceipt(f.ctx, f.receipt.receipt);
  expect(await f.repo.retainedReceipt(f.ctx, f.command)).toEqual(f.receipt.receipt);
  await expect(
    f.repo.retainedReceipt(f.ctx, {
      ...f.command,
      payload: {
        ...(f.command.payload as Record<string, unknown>),
        core: { title: "Different intent" },
      },
    } as never),
  ).rejects.toThrow("SCOPE_MISMATCH");
  expect(() =>
    f.sql
      .prepare(
        "UPDATE trip_core_trip_core_command_receipts SET receipt_sha256=? WHERE operation_id=?",
      )
      .run("a".repeat(64), f.command.operationId),
  ).toThrow("CORE_RECEIPT_IMMUTABLE");
  expect(await f.repo.retainedReceipt(f.ctx, f.command)).toEqual(f.receipt.receipt);
});

it("replays and classifies legal legacy P5 with the sole formal validator while preserving original bytes", async () => {
  const { canonicalCoreJson } = await import("../../domain/trip/tripCoreV2Json");
  const { coreHashValue } = await import("../../domain/trip/tripCoreV2Read");
  const f = fixture(),
    ctx = await f.repo.captureContext(trip),
    bundle = await collection();
  await f.repo.install(await f.repo.beginRefresh(ctx, 1), bundle.manifest, bundle.pages);
  const command = {
    ...sparse(),
    command: "CREATE_ITEM",
    target: { kind: "ITEM", id: randomUUID() },
    payload: {
      family: "P5",
      core: { title: "Synthetic retained train" },
      endpoints: {
        origin: { time: coreDateBoundary("2026-12-14"), place: ordinaryPlace() },
        destination: { time: coreDateBoundary("2026-12-15"), place: ordinaryPlace() },
      },
      service: {
        service_key: "main",
        transport_subtype: "TRAIN",
        attribution: "UNSPECIFIED",
        operator_namespace: "NAME",
        operator_issuer: "Authored",
        operator_value: "Rail",
        operator_literal: "Rail",
        service_number: "12",
        service_literal: "12",
        codeshare_operating_key: null,
      },
      ...coreDefaults("member"),
    },
  };
  command.baseVector = [{ ...command.target, revision: null }];
  for (const key of [
    "operator_issuer",
    "operator_value",
    "operator_literal",
    "service_number",
    "service_literal",
  ] as const)
    command.payload.service[key] = "";
  const text = canonicalCoreJson(command as never);
  const digest = await coreHashValue("otr-trip-core-intent-v2", command, hash);
  f.sql
    .prepare(
      "INSERT INTO trip_core_pending_intents(account_id,trip_id,operation_id,intent_version,canonical_intent_text,intent_sha256,base_vector,queue_operation_id,created_at,state) VALUES(?,?,?,2,?,?,?,?,?,'BLOCKED')",
    )
    .run(
      account,
      trip,
      command.operationId,
      text,
      digest,
      canonicalCoreJson(command.baseVector),
      command.operationId,
      stamp,
    );
  await createSyncOperationRepository(f.database, async () => account).enqueue({
    id: command.operationId,
    tripId: trip,
    entityType: "TRIP_CORE_V2",
    entityId: command.target.id,
    operationType: "CORE_V2_COMMAND",
    idempotencyKey: command.operationId,
    baseVersion: null,
    payloadJson: text,
    status: "DEPENDENCY_BLOCKED",
    nextAttemptAt: null,
  });
  const before = f.sql
    .prepare("SELECT * FROM sync_operations WHERE id=?")
    .get(command.operationId);
  const display = await f.repo.manualReadSnapshot(ctx, actor, true);
  expect(display.graph.itinerary_events.map((r) => r.id)).toEqual(
    expect.arrayContaining([item, command.target.id]),
  );
  expect(display.graph.itinerary_transport_services[0].operator_literal).toBe("");
  expect(display.graph.itinerary_transport_services[0]).not.toHaveProperty(
    "identity_state",
  );
  expect(await f.repo.combinedSnapshot(ctx)).not.toBeNull();
  expect(
    f.sql.prepare("SELECT * FROM sync_operations WHERE id=?").get(command.operationId),
  ).toEqual(before);
  expect(
    f.sql
      .prepare(
        "SELECT canonical_intent_text,intent_sha256 FROM trip_core_pending_intents WHERE operation_id=?",
      )
      .get(command.operationId),
  ).toEqual({ canonical_intent_text: text, intent_sha256: digest });
  const { validateCoreCommand, isNormalManualCreate } =
    await import("../../domain/trip/tripCoreV2Commands");
  const { unknownP5Identity } = await import("../../domain/trip/p5Identity");
  const original = validateCoreCommand(command);
  expect((await f.repo.pending(ctx))[0].command).toEqual(original);
  expect(isNormalManualCreate(original)).toBe(true);
  await expect(f.repo.enqueue(ctx, command)).resolves.toMatchObject({
    operationId: command.operationId,
  });
  for (const service of [
    { ...command.payload.service, operator_issuer: " " },
    {
      ...command.payload.service,
      ...unknownP5Identity(),
      operator_literal: "invalid known fact",
    },
  ]) {
    expect(() =>
      validateCoreCommand({ ...command, payload: { ...command.payload, service } }),
    ).toThrow("INVALID_TRANSPORT_IDENTITY");
  }
  f.sql
    .prepare("UPDATE sync_operations SET payload_json='{}' WHERE id=?")
    .run(command.operationId);
  await expect(f.repo.manualReadSnapshot(ctx, actor, true)).rejects.toThrow(
    "LOCAL_MANUAL_COMMIT_PIN",
  );
});

it("decodes a missing optional identity object on an old service row without inventing a descriptor", async () => {
  const f = fixture(),
    ctx = await f.repo.captureContext(trip);
  const read = f.database.getAllAsync.bind(f.database);
  vi.spyOn(f.database, "getAllAsync").mockImplementation(async (query, ...args) =>
    query.includes("FROM trip_core_itinerary_transport_services ")
      ? [{ service_key: "main", operator_literal: "Retained operator" }]
      : read(query, ...args),
  );
  const graph = await f.repo.readGraph(ctx);
  expect(graph.itinerary_transport_services[0]).toMatchObject({
    operator_literal: "Retained operator",
  });
  expect(graph.itinerary_transport_services[0].identity_state).toBeUndefined();
});

it.each([false, true])(
  "round-trips accepted service identity without changing absent descriptors: explicit=%s",
  async (explicit) => {
    const { unknownP5Identity } = await import("../../domain/trip/p5Identity");
    const f = fixture(),
      ctx = await f.repo.captureContext(trip),
      id = randomUUID();
    const endpoint = { time: coreDateBoundary("2026-12-14"), place: ordinaryPlace() };
    const command = {
      ...sparse(),
      command: "CREATE_ITEM",
      target: { kind: "ITEM", id },
      baseVector: [{ kind: "ITEM", id, revision: null }],
      payload: {
        family: "P5",
        core: { title: "Synthetic accepted train" },
        ...coreDefaults("member"),
        endpoints: { origin: endpoint, destination: endpoint },
        service: {
          service_key: "main",
          transport_subtype: "TRAIN",
          attribution: "UNSPECIFIED",
          codeshare_operating_key: null,
          ...(explicit
            ? unknownP5Identity()
            : {
                operator_namespace: "NAME",
                operator_issuer: "Authored",
                operator_value: "Rail",
                operator_literal: "Rail",
                service_number: "12",
                service_literal: "12",
              }),
        },
      },
    };
    const graph = applyCoreCommand(emptyCoreGraph(), command, actor, stamp).graph;
    const bundle = await collection(true, graph);
    await f.repo.install(
      await f.repo.beginRefresh(ctx, 1),
      bundle.manifest,
      bundle.pages,
    );
    const accepted = (await f.repo.acceptedSnapshot(ctx))!;
    expect(accepted.graph.itinerary_transport_services).toStrictEqual(
      graph.itinerary_transport_services,
    );
    const row = f.sql
      .prepare(
        "SELECT identity_state,operator_literal FROM trip_core_itinerary_transport_services",
      )
      .get()!;
    if (explicit) {
      expect(JSON.parse(row.identity_state as string)).toEqual(
        unknownP5Identity().identity_state,
      );
      expect(row.operator_literal).toBeNull();
    } else {
      expect(row.identity_state).toBeNull();
      expect(accepted.graph.itinerary_transport_services[0]).not.toHaveProperty(
        "identity_state",
      );
      expect(row.operator_literal).toBe("Rail");
    }
  },
);

it("retains explicit null for an optional nullable field and still rejects malformed required JSON", async () => {
  const { coreTableSchemas } = await import("../../domain/trip/tripCoreV2");
  const f = fixture(),
    ctx = await f.repo.captureContext(trip);
  const read = f.database.getAllAsync.bind(f.database);
  const nullable = vi
    .spyOn(
      coreTableSchemas.itinerary_transport_services.shape.identity_state,
      "isNullable",
    )
    .mockReturnValue(true);
  const query = vi
    .spyOn(f.database, "getAllAsync")
    .mockImplementation(async (sql, ...args) =>
      sql.includes("FROM trip_core_itinerary_transport_services ")
        ? [{ identity_state: null }]
        : read(sql, ...args),
    );
  try {
    expect((await f.repo.readGraph(ctx)).itinerary_transport_services[0]).toHaveProperty(
      "identity_state",
      null,
    );
  } finally {
    nullable.mockRestore();
    query.mockRestore();
  }
  const bundle = await collection();
  await f.repo.install(await f.repo.beginRefresh(ctx, 1), bundle.manifest, bundle.pages);
  f.sql.exec("UPDATE trip_core_itinerary_events SET field_state='{'");
  await expect(f.repo.readGraph(ctx)).rejects.toThrow(SyntaxError);
});

it("reconciles one explicit MANUAL document unlink and preserves other edges across reopen", async () => {
  const folder = mkdtempSync(join(tmpdir(), "otr-r14-unlink-"));
  folders.push(folder);
  const path = join(folder, "core.db");
  const local = fixture(path);
  const ctx = await local.repo.captureContext(trip);
  const otherItem = randomUUID();
  const a = localImportDocumentId(account, trip, "a".repeat(64));
  const b = localImportDocumentId(account, trip, "b".repeat(64));
  let graph = emptyCoreGraph();
  for (const id of [item, otherItem]) {
    graph = applyCoreCommand(
      graph,
      {
        ...sparse(),
        command: "CREATE_ITEM",
        target: { kind: "ITEM", id },
        baseVector: [{ kind: "ITEM", id, revision: null }],
        payload: {
          family: "P1",
          core: { title: "Retained plan" },
          schedule: { start: coreDateBoundary("2026-12-14") },
          ...coreDefaults("member"),
        },
      },
      actor,
      stamp,
    ).graph;
  }
  for (const [id, digest] of [
    [a, "a"],
    [b, "b"],
  ]) {
    graph = applyCoreCommand(
      graph,
      {
        ...sparse(),
        command: "CREATE_DOCUMENT_METADATA",
        target: { kind: "DOCUMENT", id },
        baseVector: [{ kind: "DOCUMENT", id, revision: null }],
        payload: {
          title: digest + ".pdf",
          media_type: "application/pdf",
          sha256: digest.repeat(64),
          byte_size: 16,
        },
      },
      actor,
      stamp,
    ).graph;
  }
  const relation = (id: string, docs: string[], revision: number, remove = false) => ({
    ...sparse(),
    command: "RECONCILE_ITEM_DOCUMENTS",
    target: { kind: "ITEM", id },
    baseVector: [
      ...[...docs].sort().map((doc) => ({ kind: "DOCUMENT", id: doc, revision: 1 })),
      { kind: "ITEM", id, revision },
    ],
    payload: remove ? { add: [], remove: docs } : { add: docs, remove: [] },
  });
  graph = applyCoreCommand(graph, relation(item, [a], 1), actor, stamp).graph;
  graph = applyCoreCommand(graph, relation(item, [b], 2), actor, stamp).graph;
  expect(
    graph.trip_item_document_links.filter((edge) => edge.item_id === item && edge.active),
  ).toHaveLength(2);
  graph = applyCoreCommand(graph, relation(otherItem, [a], 1), actor, stamp).graph;
  let command = relation(item, [a], 3, true) as ReturnType<typeof import("../../domain/trip/tripCoreV2Commands").validateCoreCommand>;
  const { validateCoreCommand, isNormalManualCoreCommand } =
    await import("../../domain/trip/tripCoreV2Commands");
  const { isManualLocalDocumentCommand } = await import("../sync/tripNormalSync");
  expect(isNormalManualCoreCommand(validateCoreCommand(command))).toBe(true);
  expect(isManualLocalDocumentCommand(validateCoreCommand(command))).toBe(true);
  expect(() =>
    validateCoreCommand({
      ...command,
      admission: { ...command.admission, mode: "IMPORT" },
    }),
  ).toThrow("SCOPE_NOT_AUTHORIZED");
  expect(() =>
    applyCoreCommand(graph, command, { ...actor, active: false }, stamp),
  ).toThrow("TRIP_NOT_AUTHORIZED");
  expect(() =>
    applyCoreCommand(graph, command, { ...actor, tripId: randomUUID() }, stamp),
  ).toThrow("TRIP_NOT_AUTHORIZED");
  expect(() =>
    applyCoreCommand(graph, command, { ...actor, accountId: randomUUID() }, stamp),
  ).toThrow("NOT_VISIBLE");
  expect(() =>
    applyCoreCommand(graph, relation(item, [a], 1, true), actor, stamp),
  ).toThrow("REVISION_CONFLICT");
  const crossTrip = structuredClone(graph);
  crossTrip.trip_operational_documents.find((doc) => doc.id === a)!.trip_id = randomUUID();
  expect(() => applyCoreCommand(crossTrip, command, actor, stamp)).toThrow("NOT_VISIBLE");
  const initial = await collection(true, graph, true);
  await local.repo.install(
    await local.repo.beginRefresh(ctx, 1),
    initial.manifest,
    initial.pages,
  );
  const available = await local.repo.readDocumentActions(ctx, a);
  expect(available?.links).toEqual(expect.arrayContaining([
    { itemId: item, itemRevision: 3 },
    { itemId: otherItem, itemRevision: 2 },
  ]));
  const expected = { documentRevision: 1, itemRevision: 3, accessRevision: 1 };
  await expect(local.repo.enqueueDocumentUnlink(ctx, item, a, { ...expected, itemRevision: 1 }))
    .rejects.toThrow("CORE_DOCUMENT_LINK_UNAVAILABLE");
  const queued = await local.repo.enqueueDocumentUnlink(ctx, item, a, expected);
  expect(queued.enqueued).toBe(true);
  await expect(local.repo.enqueueDocumentUnlink(ctx, item, a, expected))
    .resolves.toEqual({ operationId: queued.operationId, enqueued: false });
  command = (await local.repo.pending(ctx))[0].command;
  expect(command.payload).toEqual({ add: [], remove: [a] });
  local.sql.close();

  const reopened = fixture(path, false);
  const current = await reopened.repo.captureContext(trip);
  const [entry] = await reopened.repo.pending(current);
  expect(entry.command.operationId).toBe(command.operationId);
  expect(await reopened.repo.pending(current)).toHaveLength(1);
  const before = graph;
  const receipts = new Map<string, { domainReceiptId: string; receiptText: string }>();
  let committed = 0,
    graphWrites = 0;
  const storage: CoreCommandStorage = {
    withLockedCommand: async (scope, work) =>
      work({
        actor,
        readReceipt: async () => receipts.get(scope.operationId) ?? null,
        hasLegacyOperation: async () => false,
        canReadReceipt: async () => true,
        enabledCommands: async () => ["RECONCILE_ITEM_DOCUMENTS"],
        readLockedGraph: async () => graph,
        verifyAdmission: async () => {},
        lifecycleGraphHash: async () => undefined,
        async commit(mutation, receipt) {
          if (mutation) {
            graph = mutation.graph;
            graphWrites++;
          }
          committed++;
          const domainReceiptId = randomUUID();
          receipts.set(scope.operationId, {
            domainReceiptId,
            receiptText: JSON.stringify(receipt),
          });
          return domainReceiptId;
        },
      }),
  };
  const save = () =>
    executeCoreCommandV2(storage, account, trip, entry.command, hash, () => stamp);
  const receipt = await save();
  if (receipt.projection !== "FULL") throw Error("expected full unlink receipt");
  expect(receipt.receipt).toMatchObject({
    outcome: "APPLIED",
    result: {
      retiredEdges: [
        {
          relation: "trip_item_document_links",
          parent: { kind: "ITEM", id: item },
          child: { kind: "DOCUMENT", id: a },
        },
      ],
    },
  });
  expect(await save()).toEqual(receipt); // original operation recovery after lost response
  expect(committed).toBe(1);
  expect(
    await executeCoreCommandV2(
      storage,
      account,
      trip,
      relation(item, [a], 4, true),
      hash,
      () => stamp,
    ),
  ).toMatchObject({ receipt: { outcome: "NO_CHANGE", result: { retiredEdges: [] } } });
  expect(graphWrites).toBe(1);
  expect(graph.trip_operational_documents).toEqual(before.trip_operational_documents);
  expect(graph.itinerary_events.find((row) => row.id === otherItem)).toEqual(
    before.itinerary_events.find((row) => row.id === otherItem),
  );
  const observed = await collection(true, graph, true, {
    epoch: initial.manifest.epoch,
    revision: 2,
    accessRevision: 1,
    generatedAt: stamp,
  });
  await reopened.repo.applyReceipt(current, receipt.receipt);
  await reopened.repo.install(
    await reopened.repo.beginRefresh(current, 1),
    observed.manifest,
    observed.pages,
  );
  reopened.sql.close();

  const cold = fixture(path, false);
  const coldContext = await cold.repo.captureContext(trip);
  expect(await cold.repo.retainedReceipt(coldContext, entry.command)).toEqual(
    receipt.receipt,
  );
  const read = (await cold.repo.acceptedSnapshot(coldContext))!;
  const { projectCoreItem } = await import("../../domain/trip/tripCoreV2Views");
  expect(
    projectCoreItem(read.graph, read.actor, item)?.documentSummaries.map((doc) => doc.id),
  ).toEqual([b]);
  expect(
    projectCoreItem(read.graph, read.actor, otherItem)?.documentSummaries.map(
      (doc) => doc.id,
    ),
  ).toEqual([a]);
  expect(
    read.graph.trip_item_document_links
      .filter((e) => e.document_id === a && e.active)
      .map((e) => e.item_id),
  ).toEqual([otherItem]);
  expect(read.graph.trip_operational_documents).toHaveLength(2);
});

it.each([
  {
    scenario: "P3 with unclassified lodging clocks",
    kind: "P3", subtype: "ACCOMMODATION",
    originalText: "Harbor Hotel. Arrivée le 31 décembre 2026 à 15 h. Départ le 2 janvier 2027 à 10 h.",
    expectedClocks: { start_local_time: null, end_local_time: null },
    facts: [
      ["property.name", "Harbor Hotel", "Harbor Hotel"],
      ["check_in.date", "2026-12-31", "31 décembre 2026"],
      ["check_in.time", "15:00", "15 h"],
      ["check_out.date", "2027-01-02", "2 janvier 2027"],
      ["check_out.time", "10:00", "10 h"],
    ],
  },
  {
    scenario: "P3 with explicitly planned lodging clocks",
    kind: "P3", subtype: "ACCOMMODATION",
    originalText: "Harbor Hotel. Arrivée le 31 décembre 2026. Départ le 2 janvier 2027.\nPlanned arrival: 15:00\nPlanned departure: 10:00",
    expectedClocks: { start_local_time: "15:00:00", end_local_time: "10:00:00" },
    facts: [
      ["property.name", "Harbor Hotel", "Harbor Hotel"],
      ["check_in.date", "2026-12-31", "31 décembre 2026"],
      ["check_in.time", "15:00", "Planned arrival: 15:00"],
      ["check_out.date", "2027-01-02", "2 janvier 2027"],
      ["check_out.time", "10:00", "Planned departure: 10:00"],
    ],
  },
  {
    scenario: "P5 with original train identity",
    kind: "P5", subtype: "TRAIN",
    originalText: "サンプル鉄道\n列車名 夜行急行\n列車番号 0032\n出発 東京駅 2026/12/31 23:30\n到着 京都駅 2027/01/01 00:25",
    facts: [
      ["operator.name", "サンプル鉄道", "サンプル鉄道"],
      ["service", "夜行急行", "夜行急行"],
      ["service.number", "0032", "0032"],
      ["origin.place_label", "東京駅", "東京駅"],
      ["origin.local_date", "2026-12-31", "2026/12/31"],
      ["origin.local_time", "23:30", "23:30"],
      ["destination.place_label", "京都駅", "京都駅"],
      ["destination.local_date", "2027-01-01", "2027/01/01"],
      ["destination.local_time", "00:25", "00:25"],
    ],
  },
] as const)("retains a reviewed cross-year $scenario and its source through the Native queue and cold readback", async (scenario) => {
  const { kind, subtype, originalText, facts } = scenario;
  const folder = mkdtempSync(join(tmpdir(), "otr-import-cross-year-"));
  folders.push(folder);
  const path = join(folder, "core.db");
  let local = fixture(path);
  let context = await local.repo.captureContext(trip);
  let graph = emptyCoreGraph();
  const epoch = randomUUID();
  const install = async (revision: number) => {
    const bundle = await collection(true, graph, true, { epoch, revision, accessRevision: 1, generatedAt: stamp });
    await local.repo.install(await local.repo.beginRefresh(context, 1), bundle.manifest, bundle.pages);
  };
  await install(1);
  const original = Buffer.from(originalText);
  const digest = await hash(original);
  const document = localImportDocumentId(account, trip, digest);
  const manifest = universalV3Manifest.parse({
    version: "otr.import.local-first/1", mode: "UNIVERSAL", tripId: trip,
    files: [{ fileId: randomUUID(), documentId: document, mediaType: "text/plain", length: original.length, sha256: digest }],
  });
  const publication = projectUniversalV3Structured({
    items: [{
      token: "booking-item", kind, subtype,
      fields: facts.map(([path, value, quote]) => ({ path, value, evidence: { kind: "TEXT", input: 0, quote } })),
    }], bookings: [], tickets: [],
  }, manifest, [{ index: 0, sourceId: "S0", sha256: digest, bytes: original, mime: "text/plain", modality: "TEXT" }]);
  const publishedCandidates = publicUniversalV3StructuredCandidates(publication);
  expect(publishedCandidates).toHaveLength(1);
  const candidate = universalV3Candidate.parse({
    ...publishedCandidates[0],
    candidateId: randomUUID(),
  });
  const model = {
    batch: { accountId: account, batchId: randomUUID(), context: { tripPrior: { id: trip } } },
    inputs: [{ kind: "TEXT", state: "ACCEPTED", contentSha256: digest, contentByteCount: original.length }],
  } as unknown as CaptureJobReadModel;
  expect(universalV3MissingFields(candidate)).toEqual([]);
  const snapshot = await local.repo.acceptedSnapshot(context);
  if (!snapshot) throw Error("Missing accepted Trip");
  const capabilities: CoreCapabilities = {
    ...coreClosedCapabilities, activationState: "ENABLED", enabledFamilies: [kind],
    enabledCommands: ["CREATE_ITEM", "CREATE_DOCUMENT_METADATA", "RECONCILE_ITEM_DOCUMENTS"],
    enabledAdmissionModes: ["IMPORT"],
  };
  const plan = planUniversalV3Review({
    model, candidate, snapshot, capabilities, decision: { action: "NEW" }, admissionMode: "IMPORT",
  });
  await local.repo.enqueueConfirmedItemDocuments(context, plan.commands);
  local.sql.close();

  local = fixture(path, false);
  context = await local.repo.captureContext(trip);
  expect(new Map((await local.repo.pending(context)).map(({ command }) => [command.operationId, command])))
    .toEqual(new Map(plan.commands.map(command => [command.operationId, command])));
  const receipts = new Map<string, { domainReceiptId: string; receiptText: string }>();
  const storage: CoreCommandStorage = {
    withLockedCommand: async (scope, work) => work({
      actor,
      readReceipt: async () => receipts.get(scope.operationId) ?? null,
      hasLegacyOperation: async () => false,
      canReadReceipt: async () => true,
      enabledCommands: async () => [...capabilities.enabledCommands],
      readLockedGraph: async () => graph,
      verifyAdmission: async () => undefined,
      lifecycleGraphHash: async () => undefined,
      async commit(mutation, receipt) {
        if (mutation) graph = mutation.graph;
        const domainReceiptId = randomUUID();
        receipts.set(scope.operationId, { domainReceiptId, receiptText: JSON.stringify(receipt) });
        return domainReceiptId;
      },
    }),
  };
  for (const command of plan.commands) {
    const applied = await executeCoreCommandV2(storage, account, trip, command, hash, () => stamp);
    if (applied.projection !== "FULL") throw Error("Expected full Import receipt");
    expect(applied.receipt.outcome).toBe("APPLIED");
    await local.repo.applyReceipt(context, applied.receipt);
  }
  await install(2);
  local.sql.close();

  local = fixture(path, false);
  context = await local.repo.captureContext(trip);
  const cold = await local.repo.acceptedSnapshot(context);
  if (scenario.kind === "P3") {
    expect(cold?.graph.itinerary_events).toMatchObject([{
      id: plan.targetId, title: "Harbor Hotel",
      start_local_date: "2026-12-31", end_local_date: "2027-01-02",
      ...scenario.expectedClocks,
    }]);
  } else {
    expect(cold?.graph.itinerary_events).toMatchObject([{ id: plan.targetId, title: "0032", experience_family: "P5" }]);
    expect(cold?.graph.itinerary_transport_endpoints).toHaveLength(2);
    expect(cold?.graph.itinerary_transport_endpoints).toEqual(expect.arrayContaining([
      expect.objectContaining({ event_id: plan.targetId, role: "ORIGIN",
        authored_label: "東京駅", local_date: "2026-12-31", local_time: "23:30:00", zone_id: null }),
      expect.objectContaining({ event_id: plan.targetId, role: "DESTINATION",
        authored_label: "京都駅", local_date: "2027-01-01", local_time: "00:25:00", zone_id: null }),
    ]));
    expect(cold?.graph.itinerary_transport_services).toMatchObject([{
      event_id: plan.targetId, transport_subtype: "TRAIN",
      operator_literal: "サンプル鉄道", service_number: "0032", service_literal: "夜行急行",
    }]);
  }
  expect(cold?.graph.trip_operational_documents).toMatchObject([{ id: document, sha256: digest, byte_size: original.length }]);
  expect(cold?.graph.trip_item_document_links).toMatchObject([{ item_id: plan.targetId, document_id: document, active: true }]);
  expect(await local.repo.pending(context)).toEqual([]);
  for (const command of plan.commands)
    expect(await local.repo.retainedReceipt(context, command)).toEqual(JSON.parse(receipts.get(command.operationId)!.receiptText));
});

it("renames an accepted Trip Document through the durable Manual queue and cold Reader", async () => {
  const folder = mkdtempSync(join(tmpdir(), "otr-r13-rename-"));
  folders.push(folder);
  const path = join(folder, "core.db");
  const original = Buffer.from("Synthetic reservation\nCheck in after 15:00\n");
  const originalPath = join(folder, "reservation.txt");
  writeFileSync(originalPath, original);
  const digest = createHash("sha256").update(original).digest("hex");
  const documentId = localImportDocumentId(account, trip, digest);
  let graph = applyCoreCommand(emptyCoreGraph(), sparse(), actor, stamp).graph;
  graph = applyCoreCommand(
    graph,
    {
      ...sparse(),
      command: "CREATE_DOCUMENT_METADATA",
      target: { kind: "DOCUMENT", id: documentId },
      baseVector: [{ kind: "DOCUMENT", id: documentId, revision: null }],
      payload: {
        title: "reservation.txt",
        media_type: "text/plain",
        byte_size: original.length,
        sha256: digest,
      },
    },
    actor,
    stamp,
  ).graph;
  graph = applyCoreCommand(
    graph,
    {
      ...sparse(),
      command: "RECONCILE_ITEM_DOCUMENTS",
      target: { kind: "ITEM", id: item },
      baseVector: [
        { kind: "DOCUMENT", id: documentId, revision: 1 },
        { kind: "ITEM", id: item, revision: 1 },
      ],
      payload: { add: [documentId], remove: [] },
    },
    actor,
    stamp,
  ).graph;
  const before = structuredClone(graph);
  const local = fixture(path);
  const ctx = await local.repo.captureContext(trip);
  const initial = await collection(true, graph, true);
  await local.repo.install(
    await local.repo.beginRefresh(ctx, 1),
    initial.manifest,
    initial.pages,
  );
  const expected = { documentRevision: 1, accessRevision: 1 };
  await expect(
    local.repo.enqueueDocumentRename(
      ctx,
      documentId,
      { ...expected, accessRevision: 0 },
      "Hotel",
    ),
  ).rejects.toThrow("CORE_DOCUMENT_TITLE_STALE");
  await local.repo.enqueueDocumentRename(ctx, documentId, expected, "  Hotel  ");
  await expect(
    local.repo.enqueueDocumentRename(ctx, documentId, expected, "Hotel"),
  ).rejects.toThrow("CORE_DOCUMENT_TITLE_PENDING");
  const [entry] = await local.repo.pending(ctx);
  const command = entry.command;
  expect(command.payload).toEqual({ title: "Hotel" });
  const { validateCoreCommand } = await import("../../domain/trip/tripCoreV2Commands");
  expect(() =>
    validateCoreCommand({ ...command, payload: { title: "Hotel", sha256: digest } }),
  ).toThrow("SCOPE_NOT_AUTHORIZED");
  expect(() =>
    validateCoreCommand({
      ...command,
      admission: { ...command.admission, mode: "IMPORT" },
    }),
  ).toThrow("SCOPE_NOT_AUTHORIZED");
  expect(() =>
    applyCoreCommand(graph, command, { ...actor, active: false }, stamp),
  ).toThrow("TRIP_NOT_AUTHORIZED");
  expect(() =>
    applyCoreCommand(graph, command, { ...actor, tripId: randomUUID() }, stamp),
  ).toThrow("TRIP_NOT_AUTHORIZED");
  expect(() =>
    applyCoreCommand(graph, command, { ...actor, accountId: randomUUID() }, stamp),
  ).toThrow("NOT_VISIBLE");
  const receipts = new Map<string, { domainReceiptId: string; receiptText: string }>();
  let writes = 0;
  const storage: CoreCommandStorage = {
    withLockedCommand: async (scope, work) =>
      work({
        actor,
        readReceipt: async () => receipts.get(scope.operationId) ?? null,
        hasLegacyOperation: async () => false,
        canReadReceipt: async () => true,
        enabledCommands: async () => ["SET_ITEM_TEXT"],
        readLockedGraph: async () => graph,
        verifyAdmission: async () => {},
        lifecycleGraphHash: async () => undefined,
        async commit(mutation, receipt) {
          if (mutation) {
            graph = mutation.graph;
            writes++;
          }
          const domainReceiptId = randomUUID();
          receipts.set(scope.operationId, {
            domainReceiptId,
            receiptText: JSON.stringify(receipt),
          });
          return domainReceiptId;
        },
      }),
  };
  const run = (input: unknown) =>
    executeCoreCommandV2(storage, account, trip, input, hash, () => stamp);
  const result = await run(command);
  if (result.projection !== "FULL") throw Error("expected full rename receipt");
  expect(result.receipt.outcome).toBe("APPLIED");
  expect(await run(command)).toEqual(result);
  expect(await run({ ...command, operationId: randomUUID() })).toMatchObject({
    receipt: { outcome: "CONFLICT" },
  });
  expect(
    await run({
      ...command,
      operationId: randomUUID(),
      baseVector: [{ kind: "DOCUMENT", id: documentId, revision: 2 }],
    }),
  ).toMatchObject({ receipt: { outcome: "NO_CHANGE" } });
  expect(writes).toBe(1);
  expect(graph.trip_item_document_links).toEqual(before.trip_item_document_links);
  expect(graph.itinerary_events).toEqual(before.itinerary_events);
  const observed = await collection(true, graph, true, {
    epoch: initial.manifest.epoch,
    revision: 2,
    accessRevision: 1,
    generatedAt: stamp,
  });
  await local.repo.applyReceipt(ctx, result.receipt);
  await local.repo.install(
    await local.repo.beginRefresh(ctx, 1),
    observed.manifest,
    observed.pages,
  );
  local.sql.close();

  const cold = fixture(path, false);
  const coldContext = await cold.repo.captureContext(trip);
  expect(await cold.repo.retainedReceipt(coldContext, command)).toEqual(result.receipt);
  const snapshot = (await cold.repo.acceptedSnapshot(coldContext))!;
  expect(snapshot.graph.trip_operational_documents[0]).toMatchObject({
    id: documentId,
    title: "Hotel",
    revision: 2,
    sha256: digest,
    byte_size: original.length,
  });
  expect(snapshot.graph.trip_item_document_links).toEqual(
    before.trip_item_document_links,
  );
  expect(readFileSync(originalPath)).toEqual(original);
  cold.sql.close();
});

describe("Native Item deletion", () => {
  async function setup(family: string, shared = false, offline = false) {
    const { createTripItemDeleteRepository } = await import("./tripItemDeleteRepository");
    const { unknownP5Identity } = await import("../../domain/trip/p5Identity");
    const f = fixture();
    const ctx = await f.repo.captureContext(trip);
    const from = coreDateBoundary("2026-10-20");
    const to = coreDateBoundary("2026-10-22");
    const create =
      family === "P2"
        ? sparse()
        : {
            ...sparse(),
            command: "CREATE_ITEM",
            payload: {
              family,
              core: { title: "Synthetic " + family },
              ...coreDefaults(shared ? "organizer" : "member"),
              ...(family === "P5"
                ? {
                    endpoints: {
                      origin: { time: from, place: ordinaryPlace() },
                      destination: { time: to, place: ordinaryPlace() },
                    },
                    service: {
                      service_key: "segment.1",
                      transport_subtype: "TRAIN",
                      attribution: "UNSPECIFIED",
                      ...unknownP5Identity(),
                      codeshare_operating_key: null,
                    },
                  }
                : {
                    schedule: {
                      start: from,
                      ...(["P3", "P4"].includes(family) ? { end: to } : {}),
                    },
                  }),
            },
          };
    const graph = applyCoreCommand(emptyCoreGraph(), create, actor, stamp).graph;
    if (shared) graph.itinerary_events[0].owner_account_id = randomUUID();
    const epoch = randomUUID();
    const install = async (device: typeof f, value: typeof graph, revision: number) => {
      const bundle = await collection(true, value, false, {
        epoch,
        revision,
        accessRevision: 1,
        generatedAt: stamp,
      });
      await device.repo.install(
        await device.repo.beginRefresh(ctx, 1),
        bundle.manifest,
        bundle.pages,
      );
    };
    await install(f, offline ? emptyCoreGraph() : graph, 1);
    if (offline)
      await f.repo.commitManualBatch(ctx, async () => ({
        commands: [create],
        result: async () => true,
      }));
    const deletion = createTripItemDeleteRepository(
      f.database,
      async () => account,
      f.repo,
    );
    return { ...f, deletion, ctx, graph, install, create, epoch };
  }
  const families = ["P1", "P2", "P3", "P4", "P5", "P6"];
  it.each(families)(
    "cancel, confirm once, cold projection, receipt and second device %s",
    async (family) => {
      const f = await setup(family);
      const second = fixture();
      await f.install(second, f.graph, 1);
      expect(await f.deletion.preview(trip, item, family)).toMatchObject({
        blocked: null,
        family,
      });
      expect(await f.repo.pending(f.ctx)).toHaveLength(0);
      const preview = (await f.deletion.preview(trip, item, family))!;
      if (family === "P3" || family === "P4")
        expect(preview).toMatchObject({ startDate: "2026-10-20", endDate: "2026-10-22" });
      const attempts = await Promise.allSettled([
        f.deletion.commit(preview),
        f.deletion.commit(preview),
      ]);
      expect(attempts.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const cold = createTripCoreV2Repository(f.database, async () => account, hash);
      const intents = await cold.pending(f.ctx);
      expect(intents).toHaveLength(1);
      const command = intents[0].command;
      expect(command).toMatchObject({
        command: "DELETE_ITEM",
        target: { kind: "ITEM", id: item },
        baseVector: [{ revision: 1 }],
      });
      expect(
        (await cold.combinedSnapshot(f.ctx))?.graph.itinerary_events[0].hidden_at,
      ).toBeTruthy();
      expect(await f.deletion.preview(trip, item, family)).toBeNull();
      for (const date of ["2026-10-20", "2026-10-21", "2026-10-22", "2026-12-14"])
        expect(await cold.day(f.ctx, actor, date)).toEqual([]);
      const { coreLifecycleGraphHash } =
        await import("../../domain/trip/tripCoreV2Lifecycle");
      const result = await executeCoreCommandV2(
        {
          withLockedCommand: async (_scope, work) =>
            work({
              actor,
              readReceipt: async () => null,
              hasLegacyOperation: async () => false,
              canReadReceipt: async () => true,
              enabledCommands: async () => ["DELETE_ITEM"],
              readLockedGraph: async () => f.graph,
              verifyAdmission: async () => undefined,
              lifecycleGraphHash: (q, g) => coreLifecycleGraphHash(g, actor, q, hash),
              commit: async () => randomUUID(),
            }),
        },
        account,
        trip,
        command,
        hash,
        () => stamp,
      );
      if (result.projection !== "FULL") throw Error("Missing original receipt");
      expect(result.receipt.outcome).toBe("APPLIED");
      await cold.applyReceipt(f.ctx, result.receipt);
      expect(
        (await second.repo.acceptedSnapshot(f.ctx))?.graph.itinerary_events,
      ).toHaveLength(1);
      await f.install(f, emptyCoreGraph(), 2);
      await f.install(second, emptyCoreGraph(), 2);
      expect(await cold.pending(f.ctx)).toHaveLength(0);
      expect(
        (await second.repo.combinedSnapshot(f.ctx))?.graph.itinerary_events,
      ).toHaveLength(0);
    },
  );
  it.each(families)(
    "offline create then delete keeps the original dependency %s",
    async (family) => {
      const f = await setup(family, false, true);
      await f.deletion.commit((await f.deletion.preview(trip, item, family))!);
      expect((await f.repo.pending(f.ctx))[1]).toMatchObject({
        dependency_operation_id: f.create.operationId,
        command: { command: "DELETE_ITEM" },
      });
      expect(
        (await f.repo.manualReadSnapshot(f.ctx, actor, true)).graph.itinerary_events[0]
          .hidden_at,
      ).toBeTruthy();
    },
  );
  it.each(families)(
    "denies a non-owner without current delegation %s",
    async (family) => {
      const f = await setup(family);
      const other = {
        ...f.graph.itinerary_events[0],
        owner_account_id: randomUUID(),
        visibility: "GROUP",
      };
      await f.install(f, { ...f.graph, itinerary_events: [other] }, 2);
      expect(await f.deletion.preview(trip, item, family)).toBeNull();
      expect(await f.repo.pending(f.ctx)).toEqual([]);
    },
  );
  it.each(["OWNER", "ORGANIZER"])(
    "rechecks the bound %s role after confirmation",
    async (role) => {
      const f = await setup("P3", true);
      f.sql
        .prepare("INSERT INTO trip_core_actor_role_observations VALUES (?,?,?,1,?,?)")
        .run(account, trip, f.epoch, person, role);
      const first = await f.deletion.preview(trip, item, "P3");
      expect(first).toMatchObject({ shared: true, blocked: null });
      f.sql.exec("UPDATE trip_core_actor_role_observations SET role='MEMBER'");
      await expect(f.deletion.commit(first!)).rejects.toThrow("ITEM_DELETE_STALE");
      expect(await f.repo.pending(f.ctx)).toHaveLength(0);
      f.sql.prepare("UPDATE trip_core_actor_role_observations SET role=?").run(role);
      await f.deletion.commit((await f.deletion.preview(trip, item, "P3"))!);
      expect(
        (await f.repo.combinedSnapshot(f.ctx))?.graph.itinerary_events[0].hidden_at,
      ).toBeTruthy();
    },
  );

  it("keeps a concurrent edit and orders deletion after the verified edit", async () => {
    const f = await setup("P3");
    const old = await f.deletion.preview(trip, item, "P3");
    const edit = {
      ...sparse(),
      command: "SET_ITEM_TEXT",
      baseVector: [{ kind: "ITEM", id: item, revision: 1 }],
      payload: { title: "Edited title" },
    };
    await f.repo.commitManualBatch(f.ctx, async () => ({
      commands: [edit],
      result: async () => true,
    }));
    await expect(f.deletion.commit(old!)).rejects.toThrow("ITEM_DELETE_STALE");
    const updated = await f.deletion.preview(trip, item, "P3");
    expect(updated?.title).toBe("Edited title");
    await f.deletion.commit(updated!);
    expect((await f.repo.pending(f.ctx))[1]).toMatchObject({
      dependency_operation_id: edit.operationId,
      command: { baseVector: [{ revision: 2 }] },
    });
  });

  it("keeps both legs when a flight must first leave its journey", async () => {
    const f = await setup("P2");
    const leg = randomUUID();
    const graph = applyCoreCommand(
      f.graph,
      {
        ...sparse(),
        target: { kind: "ITEM", id: leg },
        baseVector: [{ kind: "ITEM", id: leg, revision: null }],
      },
      actor,
      stamp,
    ).graph;
    const journey = randomUUID();
    const grouped = applyCoreCommand(
      graph,
      {
        ...sparse(),
        command: "SET_FLIGHT_JOURNEY",
        target: { kind: "FLIGHT_JOURNEY", id: journey },
        baseVector: [
          { kind: "FLIGHT_JOURNEY", id: journey, revision: null },
          ...[item, leg].sort().map((id) => ({ kind: "ITEM", id, revision: 1 })),
        ],
        payload: { itemIds: [item, leg] },
      },
      actor,
      stamp,
    ).graph;
    const bundle = await buildCoreActorCollection(
      grouped,
      actor,
      { epoch: f.epoch, revision: 2, accessRevision: 1, generatedAt: stamp },
      [
        {
          person_id: person,
          account_id: account,
          active: true,
          participating: true,
          revision: 1,
        },
      ],
      hash,
      [],
      [],
      [],
      undefined,
      false,
      new Set(),
      1,
    );
    await f.repo.install(
      await f.repo.beginRefresh(f.ctx, 1),
      bundle.manifest,
      bundle.pages,
    );
    const blocked = await f.deletion.preview(trip, item, "P2");
    expect(blocked?.blocked).toBe("JOURNEY");
    await expect(f.deletion.commit(blocked!)).rejects.toThrow();
    expect(await f.repo.pending(f.ctx)).toHaveLength(0);
    expect((await f.repo.acceptedSnapshot(f.ctx))?.graph.itinerary_events).toHaveLength(
      2,
    );
  });

  it.each(families)("preserves the original and linked expense on %s", async (family) => {
    const f = await setup(family);
    const expenseId = randomUUID(),
      linkId = randomUUID(),
      sha256 = "d".repeat(64);
    const document = localImportDocumentId(account, trip, sha256);
    const withFile = applyCoreCommand(
      f.graph,
      {
        ...sparse(),
        command: "CREATE_DOCUMENT_METADATA",
        target: { kind: "DOCUMENT", id: document },
        baseVector: [{ kind: "DOCUMENT", id: document, revision: null }],
        payload: {
          title: "Synthetic.pdf",
          media_type: "application/pdf",
          sha256,
          byte_size: 16,
        },
      },
      actor,
      stamp,
    ).graph;
    const documents = applyCoreCommand(
      withFile,
      {
        ...sparse(),
        command: "RECONCILE_ITEM_DOCUMENTS",
        baseVector: [
          { kind: "DOCUMENT", id: document, revision: 1 },
          { kind: "ITEM", id: item, revision: 1 },
        ],
        payload: { add: [document], remove: [] },
      },
      actor,
      stamp,
    ).graph;
    const graph = applyCoreCommand(
      documents,
      {
        ...sparse(),
        command: "LINK_EXPENSE",
        target: { kind: "EXPENSE_LINK", id: linkId },
        baseVector: [
          { kind: "EXPENSE_LINK", id: linkId, revision: null },
          { kind: "ITEM", id: item, revision: 2 },
        ],
        payload: {
          expenseId,
          targetId: item,
          expectedExpenseRevision: 1,
          targetKind: "ITEM",
        },
      },
      actor,
      stamp,
      false,
      undefined,
      false,
      undefined,
      undefined,
      {
        actorAccountId: account,
        tripId: trip,
        linkId,
        expenseId,
        itemId: item,
        expenseRevision: 1,
      },
    ).graph;
    const bundle = await buildCoreActorCollection(
      graph,
      actor,
      { epoch: f.epoch, revision: 2, accessRevision: 1, generatedAt: stamp },
      [
        {
          person_id: person,
          account_id: account,
          active: true,
          participating: true,
          revision: 1,
        },
      ],
      hash,
      [],
      [expenseId],
      [],
      undefined,
      true,
    );
    await f.repo.install(
      await f.repo.beginRefresh(f.ctx, 1),
      bundle.manifest,
      bundle.pages,
    );
    const preview = await f.deletion.preview(trip, item, family);
    expect(preview).toMatchObject({ documentCount: 1, expenseCount: 1 });
    await f.deletion.commit(preview!);
    const projected = (await f.repo.combinedSnapshot(f.ctx))!.graph;
    expect(projected.itinerary_events[0].hidden_at).toBeTruthy();
    expect(projected.trip_operational_documents[0].sha256).toBe(sha256);
    expect(projected.expense_links[0].expense_id).toBe(expenseId);
    expect((await f.repo.pending(f.ctx)).map((i) => i.command.command)).toEqual([
      "DELETE_ITEM",
    ]);
  });
});

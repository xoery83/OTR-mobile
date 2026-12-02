import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { ApiClientError } from "@/data/api/client";
import { advanceAccountGeneration } from "@/data/auth/accountGeneration";
import type { PersonalSettlementPaymentDto } from "@/data/api/ledgerSettlementContracts";
import { migrations } from "@/data/db/migrations";
import { createLedgerPersonalPaymentSyncWorker } from "@/data/sync/ledgerPersonalPaymentSyncWorker";
import { createSyncEngine } from "@/data/sync/syncEngine";
import { createSyncOperationRepository } from "@/data/sync/syncOperationRepository";
import {
  createLedgerPersonalPaymentRepository,
  personalPaymentOperations,
  type LedgerPersonalPaymentDatabase,
} from "./ledgerPersonalPaymentRepository";

vi.mock("expo-crypto", () => ({
  CryptoDigestAlgorithm: { SHA256: "SHA-256" },
  digestStringAsync: async (_algorithm: string, value: string) =>
    createHash("sha256").update(value).digest("hex"),
}));

vi.mock("@/data/sync/ledgerQueueActivity", () => ({
  announceLedgerQueueWorkAvailable: vi.fn(),
}));

const journeyA = "10000000-0000-4000-8000-000000000001";
const journeyB = "10000000-0000-4000-8000-000000000002";
const userA = "20000000-0000-4000-8000-000000000001";
const userB = "20000000-0000-4000-8000-000000000002";
const memberA = "30000000-0000-4000-8000-000000000001";
const memberB = "30000000-0000-4000-8000-000000000002";

function database(path = ":memory:", initialize = true) {
  const sqlite = new DatabaseSync(path);
  if (initialize) for (const migration of migrations) sqlite.exec(migration.sql);
  for (const journey of initialize ? [journeyA, journeyB] : []) {
    for (const [user, member, name] of [
      [userA, memberA, "A"],
      [userB, memberB, "B"],
    ]) {
      sqlite
        .prepare(
          `INSERT INTO ledger_actor_context
           (user_id, journey_id, member_id, role, capabilities_json, updated_at)
           VALUES (?, ?, ?, 'group_member', '{}', '2026-09-22T00:00:00Z')`,
        )
        .run(user, journey, member);
      sqlite
        .prepare(
          `INSERT OR IGNORE INTO ledger_members
           (id, journey_id, display_name, role, status, updated_at)
           VALUES (?, ?, ?, 'group_member', 'linked', '2026-09-22T00:00:00Z')`,
        )
        .run(member, journey, name);
    }
  }
  const api = {
    async withTransactionAsync(task: () => Promise<void>) {
      sqlite.exec("BEGIN");
      try {
        await task();
        sqlite.exec("COMMIT");
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
    async runAsync(sql: string, ...args: unknown[]) {
      const result = sqlite.prepare(sql).run(...(args as never[]));
      return { changes: Number(result.changes) } as never;
    },
    async getFirstAsync<T>(sql: string, ...args: unknown[]) {
      return (sqlite.prepare(sql).get(...(args as never[])) as T | undefined) ?? null;
    },
    async getAllAsync<T>(sql: string, ...args: unknown[]) {
      return sqlite.prepare(sql).all(...(args as never[])) as T[];
    },
  } satisfies LedgerPersonalPaymentDatabase;
  return { sqlite, api };
}

function command(journeyId: string, amountMinor: number, direction: "PAID" | "RECEIVED") {
  return {
    journeyId,
    counterpartyMemberId: direction === "PAID" ? memberB : memberA,
    direction,
    amountMinor,
    currency: "NZD",
    scale: 2,
    occurredAt: "2026-09-22T10:00:00+12:00",
    economicDate: "2026-09-22",
    note: null,
    recordedEquivalentMinor: null,
    recordedEquivalentCurrency: null,
    recordedEquivalentScale: null,
    referenceRateDecimal: null,
    referenceRateDate: null,
    referenceSource: null,
    referenceProvenance: null,
  };
}

function canonical(
  id: string,
  ownerUserId = userA,
  ownerMemberId = memberA,
): PersonalSettlementPaymentDto {
  return {
    id,
    journeyId: journeyA,
    ownerUserId,
    ownerMemberId,
    counterpartyMemberId: ownerMemberId === memberA ? memberB : memberA,
    direction: "PAID",
    amountMinor: 30_000,
    currency: "NZD",
    scale: 2,
    occurredAt: "2026-09-22T10:00:00+12:00",
    note: null,
    recordedEquivalentMinor: null,
    recordedEquivalentCurrency: null,
    recordedEquivalentScale: null,
    referenceRateDecimal: null,
    referenceRateDate: null,
    referenceSource: null,
    referenceProvenance: null,
    revision: 1,
    createdAt: "2026-09-22T00:00:00Z",
    updatedAt: "2026-09-22T00:00:00Z",
    deletedAt: null,
  };
}

function fakeTransport(failAfterFirstCreate = false) {
  const remote = new Map<string, PersonalSettlementPaymentDto>();
  const responses = new Map<string, { record: PersonalSettlementPaymentDto; digest: string }>();
  const remember = (key: string, record: PersonalSettlementPaymentDto, input: unknown) =>
    responses.set(key, {
      record,
      digest: createHash("sha256").update(JSON.stringify({ paymentId: record.id, input })).digest("hex"),
    });
  let createCalls = 0;
  return {
    remote,
    transport: {
      async readOperation(journeyId: string, target: string, key: string) {
        const found = responses.get(key);
        if (found && found.record.id !== target) throw new Error("Wrong target.");
        return found ? {
          state: "CONFIRMED", operationId: key, actorAccountId: userA, tripId: journeyId,
          requestDigest: found.digest, receipt: { record: found.record, idempotentReplay: false },
        } : {
          state: "UNKNOWN", operationId: key, actorAccountId: userA, tripId: journeyId,
          requestDigest: null, receipt: null,
        };
      },
      async create(
        journeyId: string,
        input: Record<string, unknown>,
        idempotencyKey: string,
      ) {
        createCalls += 1;
        let record = responses.get(idempotencyKey)?.record;
        if (!record) {
          const { id, auditReason: _auditReason, ...value } = input;
          record = {
            ...value,
            id,
            journeyId,
            ownerUserId: userA,
            ownerMemberId: memberA,
            revision: 1,
            createdAt: "2026-09-24T00:00:00Z",
            updatedAt: "2026-09-24T00:00:00Z",
            deletedAt: null,
          } as PersonalSettlementPaymentDto;
          remember(idempotencyKey, record, input);
          remote.set(record.id, record);
        }
        if (failAfterFirstCreate && createCalls === 1)
          throw new ApiClientError("response lost", "network");
        return { record, idempotentReplay: createCalls > 1 };
      },
      async update(_journeyId: string, id: string, input: Record<string, unknown>, key: string) {
        const current = remote.get(id);
        if (!current) throw new Error("Remote Personal Payment is missing.");
        const { baseRevision, auditReason: _auditReason, ...value } = input;
        if (baseRevision !== current.revision)
          throw new ApiClientError("stale", "http", 409, "REVISION_CONFLICT");
        const record = {
          ...current,
          ...value,
          revision: current.revision + 1,
          updatedAt: "2026-09-24T00:01:00Z",
        } as PersonalSettlementPaymentDto;
        remote.set(id, record);
        remember(key, record, input);
        return { record, idempotentReplay: false };
      },
      async remove() {
        throw new Error("Unexpected DELETE.");
      },
      async list() {
        throw new Error("Unexpected list.");
      },
      async changes() {
        throw new Error("Unexpected changes.");
      },
    },
  };
}

async function reconcile(
  api: LedgerPersonalPaymentDatabase,
  repository: ReturnType<typeof createLedgerPersonalPaymentRepository>,
  transport: ReturnType<typeof fakeTransport>["transport"],
  clockNow?: () => string,
) {
  const queue = createSyncOperationRepository(api, async () => userA, clockNow);
  return createSyncEngine(
    queue,
    createLedgerPersonalPaymentSyncWorker(repository, () => transport as never, async () => userA, api),
    () => "2026-09-24T23:59:59Z",
  ).run("AUTHENTICATED_ONLINE");
}

describe("Settlement 2.0 Personal Payment SQLite repository", () => {
  it("upgrades from migration 24 to 25 without touching existing data", () => {
    const sqlite = new DatabaseSync(":memory:");
    for (const migration of migrations.filter(({ id }) => id <= 24))
      sqlite.exec(migration.sql);
    sqlite.exec(
      "INSERT INTO account_local_state (user_id, default_currency, updated_at) VALUES ('kept', 'NZD', 'now')",
    );
    sqlite.exec(migrations.find(({ id }) => id === 25)!.sql);
    expect(sqlite.prepare("SELECT user_id FROM account_local_state").get()).toEqual({
      user_id: "kept",
    });
    expect(
      sqlite
        .prepare(
          "SELECT name FROM sqlite_master WHERE type='table' AND name='ledger_personal_payment_records'",
        )
        .get(),
    ).toEqual({ name: "ledger_personal_payment_records" });
    sqlite.close();
  });

  it("atomically queues independent A-paid and B-received records with account and Journey isolation", async () => {
    const { sqlite, api } = database();
    const account = { id: userA };
    const repository = createLedgerPersonalPaymentRepository(api, async () => account.id);
    const paid = await repository.create(command(journeyA, 30_000, "PAID"));
    account.id = userB;
    const received = await repository.create(command(journeyA, 29_500, "RECEIVED"));

    expect(
      (await repository.listForJourney(journeyA)).map((item) => item.amountMinor),
    ).toEqual([29_500]);
    expect(await repository.listForJourney(journeyB)).toEqual([]);
    account.id = userA;
    expect((await repository.listForJourney(journeyA))[0]).toMatchObject({
      id: paid.id,
      amountMinor: 30_000,
      ownerUserId: userA,
      syncStatus: "PENDING_CREATE",
      economicDateSource: "EXPLICIT",
    });
    expect(
      sqlite
        .prepare(
          "SELECT owner_user_id, operation_type FROM sync_operations WHERE entity_type='ledger_personal_payment' ORDER BY owner_user_id",
        )
        .all(),
    ).toEqual([
      { owner_user_id: userA, operation_type: "CREATE_PERSONAL_PAYMENT" },
      { owner_user_id: userB, operation_type: "CREATE_PERSONAL_PAYMENT" },
    ]);
    expect(received.id).not.toBe(paid.id);
    sqlite.close();
  });

  it("coalesces an offline edit into its unresolved CREATE and reconciles cleanly", async () => {
    const { sqlite, api } = database();
    const repository = createLedgerPersonalPaymentRepository(api, async () => userA);
    const created = await repository.create(command(journeyA, 100, "PAID"));
    await repository.update(created.id, command(journeyA, 250, "PAID"));

    const queued = sqlite
      .prepare(
        `SELECT operation_type, idempotency_key, payload_json, status
         FROM sync_operations WHERE entity_id = ? AND status <> 'COMPLETED'`,
      )
      .all(created.id) as Record<string, string>[];
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({
      operation_type: personalPaymentOperations.create,
      status: "PENDING",
    });
    expect(JSON.parse(queued[0].payload_json)).toMatchObject({
      id: created.id,
      amountMinor: 250,
    });

    const server = fakeTransport();
    await reconcile(api, repository, server.transport);
    expect([...server.remote.values()]).toHaveLength(1);
    expect(server.remote.get(created.id)?.amountMinor).toBe(250);
    expect(
      sqlite
        .prepare(
          "SELECT COUNT(*) AS count FROM sync_operations WHERE entity_id = ? AND status <> 'COMPLETED'",
        )
        .get(created.id),
    ).toEqual({ count: 0 });
    const restarted = createLedgerPersonalPaymentRepository(api, async () => userA);
    expect(await restarted.get(created.id)).toMatchObject({
      amountMinor: 250,
      revision: 1,
      syncStatus: "SYNCED",
    });
    sqlite.close();
  });

  it("keeps only the latest of multiple offline pre-create edits", async () => {
    const { sqlite, api } = database();
    const repository = createLedgerPersonalPaymentRepository(api, async () => userA);
    const created = await repository.create(command(journeyA, 100, "PAID"));
    await repository.update(created.id, command(journeyA, 200, "PAID"));
    await repository.update(created.id, command(journeyA, 350, "PAID"));

    const server = fakeTransport();
    await reconcile(api, repository, server.transport);
    expect([...server.remote.values()]).toHaveLength(1);
    expect(server.remote.get(created.id)?.amountMinor).toBe(350);
    expect(
      sqlite
        .prepare("SELECT operation_type, status FROM sync_operations WHERE entity_id = ?")
        .all(created.id),
    ).toEqual([
      { operation_type: personalPaymentOperations.create, status: "COMPLETED" },
    ]);
    sqlite.close();
  });

  it("preserves CREATE idempotency and latest edits after a lost create response", async () => {
    const { sqlite, api } = database();
    const repository = createLedgerPersonalPaymentRepository(api, async () => userA);
    const created = await repository.create(command(journeyA, 100, "PAID"));
    const server = fakeTransport(true);

    await reconcile(api, repository, server.transport);
    const originalKey = (
      sqlite
        .prepare("SELECT idempotency_key FROM sync_operations WHERE entity_id = ?")
        .get(created.id) as { idempotency_key: string }
    ).idempotency_key;
    await repository.update(created.id, command(journeyA, 300, "PAID"));
    await repository.update(created.id, command(journeyA, 450, "PAID"));
    expect(
      sqlite
        .prepare(
          `SELECT idempotency_key, status, attempt_count FROM sync_operations
           WHERE entity_id = ? AND operation_type = 'CREATE_PERSONAL_PAYMENT'`,
        )
        .get(created.id),
    ).toEqual({ idempotency_key: originalKey, status: "RETRYABLE", attempt_count: 1 });
    sqlite
      .prepare("UPDATE sync_operations SET next_attempt_at = NULL WHERE entity_id = ?")
      .run(created.id);

    await reconcile(api, repository, server.transport);
    expect(
      sqlite
        .prepare(
          "SELECT operation_type, status, attempt_count, last_error_message FROM sync_operations WHERE entity_id = ?",
        )
        .all(created.id),
    ).toEqual([
      {
        operation_type: personalPaymentOperations.create,
        status: "COMPLETED",
        attempt_count: 1,
        last_error_message: null,
      },
      {
        operation_type: personalPaymentOperations.update,
        status: "COMPLETED",
        attempt_count: 0,
        last_error_message: null,
      },
      {
        operation_type: personalPaymentOperations.update,
        status: "COMPLETED",
        attempt_count: 0,
        last_error_message: null,
      },
    ]);
    expect([...server.remote.values()]).toHaveLength(1);
    expect(server.remote.get(created.id)?.amountMinor).toBe(450);
    expect(await repository.get(created.id)).toMatchObject({
      amountMinor: 450,
      revision: 3,
      syncStatus: "SYNCED",
    });
    expect(
      sqlite
        .prepare(
          "SELECT COUNT(*) AS count FROM sync_operations WHERE entity_id = ? AND status <> 'COMPLETED'",
        )
        .get(created.id),
    ).toEqual({ count: 0 });
    sqlite.close();
  });

  it("keeps per-account authorized projections, pending local precedence, tombstones and history after revocation", async () => {
    const { sqlite, api } = database();
    const account = { id: userA };
    const repository = createLedgerPersonalPaymentRepository(api, async () => account.id);
    const id = "70000000-0000-4000-8000-000000000001";
    await repository.applyHistoricalList(journeyA, [canonical(id)], "server-1");
    account.id = userB;
    await repository.applyHistoricalList(journeyA, [canonical(id)], "server-1");
    expect((await repository.listForJourney(journeyA))[0]?.id).toBe(id);
    account.id = userA;
    await repository.update(id, command(journeyA, 30_100, "PAID"));
    await repository.applyCanonical({
      ...canonical(id),
      amountMinor: 30_050,
      revision: 2,
    });
    expect((await repository.get(id))?.amountMinor).toBe(30_100);

    const restarted = createLedgerPersonalPaymentRepository(api, async () => account.id);
    expect((await restarted.get(id))?.syncStatus).toBe("PENDING_UPDATE");
    sqlite.exec(
      "UPDATE sync_operations SET status='COMPLETED' WHERE entity_type='ledger_personal_payment'",
    );
    await restarted.markPending(id, "UPDATE_PERSONAL_PAYMENT");
    await restarted.applyCanonical(
      {
        ...canonical(id),
        amountMinor: 30_100,
        revision: 2,
      },
      "completed-operation",
    );
    await restarted.applyTombstone(journeyA, id, 3);
    expect((await restarted.listForJourney(journeyA, true))[0]).toMatchObject({
      deletedAt: expect.any(String),
      revision: 3,
      syncStatus: "SYNCED",
    });
    await restarted.revokeJourneyAuthorization(journeyA);
    expect((await restarted.listForJourney(journeyA, true))[0]?.id).toBe(id);
    await expect(restarted.create(command(journeyA, 100, "PAID"))).rejects.toThrow(
      "membership",
    );
    account.id = userB;
    expect((await restarted.listForJourney(journeyA, true))[0]).toMatchObject({
      id,
      ownerUserId: userA,
    });
    sqlite.close();
  });

  it("applies incremental changes once, preserves the dedicated cursor, and accepts tombstones", async () => {
    const { sqlite, api } = database();
    const repository = createLedgerPersonalPaymentRepository(api, async () => userA);
    const id = "70000000-0000-4000-8000-000000000002";
    await repository.applyHistoricalList(journeyA, [canonical(id)], "server-1");
    await repository.applyChanges(journeyA, {
      changes: [
        {
          entityType: "PERSONAL_SETTLEMENT_PAYMENT",
          entityId: id,
          revision: 2,
          isTombstone: false,
          aggregate: { ...canonical(id), amountMinor: 30_100, revision: 2 },
        },
      ],
      cursor: "cursor-2",
      hasMore: false,
      serverTime: "server-2",
    });
    expect(await repository.getCursor(journeyA)).toEqual({ cursor: "cursor-2" });
    expect((await repository.get(id))?.amountMinor).toBe(30_100);

    await repository.applyHistoricalList(
      journeyA,
      [{ ...canonical(id), amountMinor: 30_000 }],
      "server-3",
    );
    expect(await repository.getCursor(journeyA)).toEqual({ cursor: "cursor-2" });
    expect((await repository.get(id))?.amountMinor).toBe(30_100);

    await repository.applyChanges(journeyA, {
      changes: [
        {
          entityType: "PERSONAL_SETTLEMENT_PAYMENT",
          entityId: id,
          revision: 3,
          isTombstone: true,
          aggregate: null,
        },
      ],
      cursor: "cursor-3",
      hasMore: false,
      serverTime: "server-4",
    });
    expect((await repository.listForJourney(journeyA, true))[0]).toMatchObject({
      revision: 3,
      deletedAt: expect.any(String),
    });
    sqlite.close();
  });
});

it("keeps claimed CREATE bytes and a later edit through cold reopen after acknowledgment loss", async () => {
  const folder = mkdtempSync(join(tmpdir(), "otr-personal-payment-cold-"));
  const path = join(folder, "ledger.sqlite");
  let current = database(path);
  try {
    const account = async () => userA;
    const repository = createLedgerPersonalPaymentRepository(current.api, account);
    const original = await repository.create(command(journeyA, 100, "PAID"));
    const queue = createSyncOperationRepository(current.api, account);
    const [outbound] = (await queue.listPending()).filter(row => row.entityId === original.id);
    expect(await queue.claim(outbound.id)).toBe(true);
    await repository.bindDispatch(outbound, outbound.payloadJson);
    const server = fakeTransport(true);
    const create = vi.spyOn(server.transport, "create");
    await expect(server.transport.create(
      journeyA, JSON.parse(outbound.payloadJson), outbound.idempotencyKey,
    )).rejects.toThrow("response lost");
    // An Account-generation change can send a claimed row back to Pending with attempts still zero.
    await queue.markPending(outbound.id);
    expect(server.remote.get(original.id)?.amountMinor).toBe(100);

    current.sqlite.close();
    current = database(path, false);
    const restarted = createLedgerPersonalPaymentRepository(current.api, account);
    await restarted.update(original.id, command(journeyA, 225, "PAID"));
    const rows = () => current.sqlite.prepare(
      "SELECT id,status,payload_json,idempotency_key,dependency_operation_id,last_attempt_at FROM sync_operations WHERE owner_user_id = ? AND entity_id=? ORDER BY rowid",
    ).all(userA, original.id);
    expect(rows()).toHaveLength(2);
    expect(rows()[0]).toMatchObject({ id: outbound.id, idempotency_key: outbound.idempotencyKey, payload_json: outbound.payloadJson, status: "PENDING" });
    expect(rows()[1]).toMatchObject({ dependency_operation_id: outbound.id, status: "DEPENDENCY_BLOCKED" });
    await reconcile(current.api, restarted, server.transport);
    expect(create.mock.calls).toHaveLength(1);
    expect([...server.remote.keys()]).toEqual([original.id]);
    expect(server.remote.get(original.id)?.amountMinor).toBe(225);
    expect(await restarted.get(original.id)).toMatchObject({ id: original.id, amountMinor: 225, syncStatus: "SYNCED" });
    expect(rows().map(row => row.status)).toEqual(["COMPLETED", "COMPLETED"]);
  } finally {
    current.sqlite.close();
    rmSync(folder, { recursive: true, force: true });
  }
});

it("rolls back a coalesced CREATE and its local edit on an Account ABA", async () => {
  const { sqlite, api } = database();
  try {
    const account = { id: userA };
    const repository = createLedgerPersonalPaymentRepository(api, async () => account.id);
    const original = await repository.create(command(journeyA, 100, "PAID"));
    const rows = () => sqlite.prepare(
      "SELECT * FROM sync_operations WHERE owner_user_id=? AND entity_id=?",
    ).all(userA, original.id);
    const before = rows();
    const run = api.runAsync.bind(api);
    vi.spyOn(api, "runAsync").mockImplementationOnce(async (sql, ...args) => {
      const result = await run(sql, ...args);
      expect(sql).toContain("UPDATE sync_operations SET payload_json");
      account.id = userB;
      advanceAccountGeneration();
      account.id = userA;
      advanceAccountGeneration();
      return result;
    });
    await expect(repository.update(original.id, command(journeyA, 225, "PAID"))).rejects.toThrow(
      "Account changed during Ledger request.",
    );
    expect(rows()).toEqual(before);
    expect(await repository.get(original.id)).toMatchObject({ amountMinor: 100, syncStatus: "PENDING_CREATE" });
  } finally {
    sqlite.close();
  }
});


it.each(["replaced account", "account ABA"] as const)(
  "preserves the original pending Payment if a late response arrives after %s",
  async (change) => {
    const { sqlite, api } = database();
    try {
      const replacement = "20000000-0000-4000-8000-000000000003";
      let active = userA;
      const account = async () => active;
      const repository = createLedgerPersonalPaymentRepository(api, account);
      const original = await repository.create(command(journeyA, 100, "PAID"));
      const claimAt = "2026-09-24T23:00:00Z";
      const queue = createSyncOperationRepository(api, account, () => claimAt);
      const server = fakeTransport();
      const create = vi.spyOn(server.transport, "create");
      const read = vi.spyOn(server.transport, "readOperation");
      const transport = {
        ...server.transport,
        async create(...args: Parameters<typeof server.transport.create>) {
          const accepted = await server.transport.create(...args);
          active = replacement;
          advanceAccountGeneration();
          if (change === "account ABA") {
            active = userA;
            advanceAccountGeneration();
          }
          return accepted;
        },
      };
      const result = await createSyncEngine(
        queue,
        createLedgerPersonalPaymentSyncWorker(repository, (scope) => {
          expect(scope).toMatchObject({ accountId: userA, tripId: journeyA });
          return transport as never;
        }, account, api),
      ).run("AUTHENTICATED_ONLINE");
      expect(result.status).toBe("paused_auth");
      active = replacement;
      expect(await repository.get(original.id)).toBeNull();
      active = userA;
      expect(await repository.get(original.id)).toMatchObject({ id: original.id, revision: 0 });
      const claim = () => sqlite.prepare(`
        SELECT id,owner_user_id,status,claim_owner,lease_expires_at,idempotency_key,personal_payment_wire_json
        FROM sync_operations WHERE entity_id=?
      `).get(original.id);
      const originalClaim = claim();
      expect(originalClaim).toMatchObject({
        owner_user_id: userA,
        status: "PROCESSING",
        claim_owner: expect.any(String),
        lease_expires_at: "2026-09-24T23:05:00.000Z",
        idempotency_key: create.mock.calls[0][2],
        personal_payment_wire_json: JSON.stringify(create.mock.calls[0][1]),
      });
      await queue.recoverInterrupted();
      expect(claim()).toEqual(originalClaim);
      await reconcile(api, repository, server.transport, () => "2026-09-24T23:05:01Z");
      expect(read).toHaveBeenCalledExactlyOnceWith(journeyA, original.id, originalClaim?.idempotency_key, true);
      expect(create).toHaveBeenCalledTimes(1);
      expect(claim()).toMatchObject({
        id: originalClaim?.id, status: "COMPLETED", claim_owner: null, lease_expires_at: null,
        idempotency_key: originalClaim?.idempotency_key,
        personal_payment_wire_json: originalClaim?.personal_payment_wire_json,
      });
      expect(await repository.get(original.id)).toMatchObject({ id: original.id, revision: 1, syncStatus: "SYNCED" });
      expect([...server.remote.keys()]).toEqual([original.id]);
    } finally {
      sqlite.close();
    }
  },
);

it("rolls back the canonical Payment if Account generation changes during the SQLite write", async () => {
  const { sqlite, api } = database();
  try {
    const account = async () => userA;
    const repository = createLedgerPersonalPaymentRepository(api, account);
    const original = await repository.create(command(journeyA, 100, "PAID"));
    const queue = createSyncOperationRepository(api, account, () => "2026-09-24T23:00:00Z");
    const server = fakeTransport();
    const create = vi.spyOn(server.transport, "create");
    const run = api.runAsync.bind(api);
    let switched = false;
    vi.spyOn(api, "runAsync").mockImplementation(async (sql, ...args) => {
      const result = await run(sql, ...args);
      if (sql.includes("INSERT OR REPLACE INTO ledger_personal_payment_records") && !switched) {
        switched = true;
        advanceAccountGeneration();
        advanceAccountGeneration();
      }
      return result;
    });
    const result = await createSyncEngine(
      queue,
      createLedgerPersonalPaymentSyncWorker(repository, () => server.transport as never, account, api),
    ).run("AUTHENTICATED_ONLINE");
    expect(switched).toBe(true);
    expect(result.status).toBe("paused_auth");
    expect(await repository.get(original.id)).toMatchObject({ id: original.id, revision: 0 });
    expect(sqlite.prepare(`
      SELECT status,claim_owner,idempotency_key,personal_payment_wire_json
      FROM sync_operations WHERE entity_id=?
    `).get(original.id)).toEqual({
      status: "PROCESSING",
      claim_owner: expect.any(String),
      idempotency_key: create.mock.calls[0][2],
      personal_payment_wire_json: JSON.stringify(create.mock.calls[0][1]),
    });
    await reconcile(api, repository, server.transport, () => "2026-09-24T23:05:01Z");
    expect(await repository.get(original.id)).toMatchObject({ revision: 1, syncStatus: "SYNCED" });
    expect(create).toHaveBeenCalledTimes(1);
  } finally {
    sqlite.close();
  }
});

it("reconciles a cold lost PATCH through the original immutable receipt and dispatches the next edit on its causal base", async () => {
  const folder = mkdtempSync(join(tmpdir(), "otr-payment-edit-receipt-"));
  const path = join(folder, "ledger.sqlite");
  let current = database(path);
  const account = async () => userA;
  try {
    let repository = createLedgerPersonalPaymentRepository(current.api, account);
    const original = await repository.create(command(journeyA, 100, "PAID"));
    const { remote, transport } = fakeTransport();
    await reconcile(current.api, repository, transport);
    await repository.update(original.id, command(journeyA, 200, "PAID"));
    await repository.update(original.id, command(journeyA, 300, "PAID"));
    const originalUpdate = transport.update.bind(transport);
    const update = vi.spyOn(transport, "update").mockImplementationOnce(async (...args) => {
      await originalUpdate(...args);
      throw new ApiClientError("response lost", "network");
    });
    await reconcile(current.api, repository, transport);
    expect(remote.get(original.id)).toMatchObject({ amountMinor: 200, revision: 2 });
    const firstEdit = current.sqlite.prepare(
      `SELECT id,idempotency_key,personal_payment_wire_json FROM sync_operations
       WHERE entity_id = ? AND operation_type = 'UPDATE_PERSONAL_PAYMENT' ORDER BY rowid LIMIT 1`,
    ).get(original.id);
    expect(JSON.parse(String(firstEdit?.personal_payment_wire_json))).toMatchObject({
      amountMinor: 200, baseRevision: 1,
    });
    current.sqlite.exec("UPDATE sync_operations SET next_attempt_at = NULL");
    current.sqlite.close();
    current = database(path, false);
    repository = createLedgerPersonalPaymentRepository(current.api, account);
    const read = vi.spyOn(transport, "readOperation");
    await reconcile(current.api, repository, transport);
    expect(read).toHaveBeenCalledWith(journeyA, original.id, firstEdit?.idempotency_key, true);
    expect(update.mock.calls.map((args) => [args[2].amountMinor, args[2].baseRevision])).toEqual([
      [200, 1], [300, 2],
    ]);
    expect(await repository.get(original.id)).toMatchObject({
      amountMinor: 300, revision: 3, syncStatus: "SYNCED",
    });
    expect(remote.size).toBe(1);
    expect(current.sqlite.prepare(
      "SELECT id,idempotency_key,personal_payment_wire_json FROM sync_operations WHERE id = ?",
    ).get(firstEdit?.id as string)).toEqual(firstEdit);
  } finally {
    current.sqlite.close();
    rmSync(folder, { recursive: true, force: true });
  }
});

it("leaves an unresolved original request untouched while a different Payment continues", async () => {
  const { sqlite, api } = database();
  try {
    const account = async () => userA;
    const repository = createLedgerPersonalPaymentRepository(api, account);
    const original = await repository.create(command(journeyA, 100, "PAID"));
    const queue = createSyncOperationRepository(api, account);
    const [op] = await queue.listPending();
    expect(await queue.claim(op.id)).toBe(true);
    await repository.bindDispatch(op, op.payloadJson);
    await queue.markPending(op.id);
    const independent = await repository.create(command(journeyA, 300, "PAID"));
    const { remote, transport } = fakeTransport();
    const read = vi.spyOn(transport, "readOperation");
    await reconcile(api, repository, transport);
    expect(read).toHaveBeenCalledExactlyOnceWith(journeyA, original.id, op.idempotencyKey, true);
    expect(remote.has(original.id)).toBe(false);
    expect(remote.get(independent.id)).toMatchObject({ amountMinor: 300 });
    expect(sqlite.prepare("SELECT status FROM sync_operations WHERE id = ?").get(op.id))
      .toEqual({ status: "RETRYABLE" });
  } finally {
    sqlite.close();
  }
});

it("observes the accepted revision inside the same SQLite transaction as a new local edit", async () => {
  const { sqlite, api } = database();
  try {
    const account = async () => userA;
    const repository = createLedgerPersonalPaymentRepository(api, account);
    const original = await repository.create(command(journeyA, 100, "PAID"));
    await reconcile(api, repository, fakeTransport().transport);
    const transaction = api.withTransactionAsync.bind(api);
    vi.spyOn(api, "withTransactionAsync").mockImplementationOnce(async (write) => {
      sqlite.prepare(
        "UPDATE ledger_personal_payment_records SET server_revision=2 WHERE id=? AND projection_user_id=?",
      ).run(original.id, userA);
      await transaction(write);
    });
    await repository.update(original.id, command(journeyA, 200, "PAID"));
    expect(await repository.get(original.id)).toMatchObject({
      revision: 2, amountMinor: 200, syncStatus: "PENDING_UPDATE",
    });
    expect(sqlite.prepare(
      "SELECT base_version FROM sync_operations WHERE operation_type='UPDATE_PERSONAL_PAYMENT' AND entity_id=?",
    ).get(original.id)).toEqual({ base_version: 2 });
  } finally {
    sqlite.close();
  }
});


it("retries only the original frozen wire after a verified empty journal", async () => {
  const folder = mkdtempSync(join(tmpdir(), "otr-payment-exact-key-"));
  const path = join(folder, "ledger.sqlite");
  let current = database(path);
  const account = async () => userA;
  try {
    let repository = createLedgerPersonalPaymentRepository(current.api, account);
    const original = await repository.create(command(journeyA, 100, "PAID"));
    const server = fakeTransport();
    const calls = vi.spyOn(server.transport, "create")
      .mockRejectedValueOnce(new ApiClientError("offline before dispatch", "network"));
    await reconcile(current.api, repository, server.transport);
    expect(server.remote.size).toBe(0);
    current.sqlite.exec("UPDATE sync_operations SET next_attempt_at = NULL");
    current.sqlite.close();
    current = database(path, false);
    repository = createLedgerPersonalPaymentRepository(current.api, account);
    const key = calls.mock.calls[0][2];
    const read = vi.spyOn(server.transport, "readOperation").mockResolvedValueOnce({
      state: "NO_COMMITTED_RESULT", operationId: key, actorAccountId: userA, tripId: journeyA,
      requestDigest: null, receipt: null,
    });
    await reconcile(current.api, repository, server.transport);
    expect(read).toHaveBeenCalledExactlyOnceWith(journeyA, original.id, key, true);
    expect(read.mock.invocationCallOrder[0]).toBeLessThan(calls.mock.invocationCallOrder[1]);
    expect(calls.mock.calls).toHaveLength(2);
    expect(calls.mock.calls[1]).toEqual(calls.mock.calls[0]);
    expect([...server.remote.keys()]).toEqual([original.id]);
    expect(await repository.get(original.id)).toMatchObject({ revision: 1, syncStatus: "SYNCED" });
  } finally {
    current.sqlite.close();
    rmSync(folder, { recursive: true, force: true });
  }
});

it("never sends a historical unbound Payment if exact receipt lookup cannot confirm its result", async () => {
  const { sqlite, api } = database();
  try {
    const account = async () => userA;
    const repository = createLedgerPersonalPaymentRepository(api, account);
    const original = await repository.create(command(journeyA, 100, "PAID"));
    sqlite.exec("UPDATE sync_operations SET personal_payment_wire_json = NULL");
    const server = fakeTransport();
    const [op] = await createSyncOperationRepository(api, account).listPending();
    const read = vi.spyOn(server.transport, "readOperation").mockResolvedValueOnce({
      state: "NO_COMMITTED_RESULT", operationId: op.idempotencyKey, actorAccountId: userA,
      tripId: journeyA, requestDigest: null, receipt: null,
    });
    await reconcile(api, repository, server.transport);
    expect(read).toHaveBeenCalledExactlyOnceWith(journeyA, original.id, op.idempotencyKey, false);
    expect(server.remote.size).toBe(0);
    expect(await repository.get(original.id)).toMatchObject({ revision: 0, syncStatus: "PENDING_CREATE" });
  } finally {
    sqlite.close();
  }
});

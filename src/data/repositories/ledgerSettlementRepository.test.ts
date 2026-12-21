import { DatabaseSync } from "node:sqlite";
import { describe, expect, it, vi } from "vitest";

import { advanceAccountGeneration, getAccountGeneration } from "@/data/auth/accountGeneration";
import { migrations } from "@/data/db/migrations";
import type { FinalizedSettlementDto } from "@/data/api/ledgerSettlementContracts";

import { createLedgerSettlementRepository } from "./ledgerSettlementRepository";

const settlement: FinalizedSettlementDto = {
  id: "70000000-0000-4000-8000-000000000001",
  journeyId: "10000000-0000-4000-8000-000000000001",
  status: "FINALIZED",
  throughTimestamp: "2026-09-12T00:00:00.000Z",
  settlementCurrency: "NZD",
  settlementScale: 2,
  settingsRevision: 1,
  algorithmVersion: "ledger-settlement-greedy-v1",
  inputDigest: "a".repeat(64),
  revision: 1,
  finalizedBy: "20000000-0000-4000-8000-000000000001",
  finalizedAt: "2026-09-12T00:00:00.000Z",
  inputs: [],
  balances: [
    {
      memberId: "30000000-0000-4000-8000-000000000001",
      displayNameSnapshot: "Member",
      paidMinor: 0,
      owedMinor: 0,
      transferredMinor: 0,
      netMinor: 0,
      currency: "NZD",
      scale: 2,
    },
  ],
  transfers: [],
  auditEvents: [
    {
      id: "71000000-0000-4000-8000-000000000001",
      eventType: "FINALIZED",
      actorUserId: "20000000-0000-4000-8000-000000000001",
      actorMemberId: "30000000-0000-4000-8000-000000000001",
      reason: null,
      transferId: null,
      paymentId: null,
      dischargeId: null,
      authority: null,
      revision: 1,
      createdAt: "2026-09-12T00:00:00.000Z",
    },
  ],
};

describe("Stage 7.1 Settlement repository", () => {
  const activeUser = async () => "user-a";

  it("locks only Expenses present in accessible finalized inputs", async () => {
    const sqlite = new DatabaseSync(":memory:");
    sqlite.exec(`
      CREATE TABLE ledger_actor_context (journey_id TEXT, user_id TEXT);
      CREATE TABLE ledger_settlements (id TEXT, journey_id TEXT, status TEXT);
      CREATE TABLE ledger_settlement_inputs (settlement_id TEXT, expense_id TEXT);
      INSERT INTO ledger_actor_context VALUES ('journey', 'user-a');
      INSERT INTO ledger_settlements VALUES ('confirmed', 'journey', 'FINALIZED');
      INSERT INTO ledger_settlements VALUES ('draft', 'journey', 'DRAFT');
      INSERT INTO ledger_settlement_inputs VALUES ('confirmed', 'server-frozen');
      INSERT INTO ledger_settlement_inputs VALUES ('draft', 'draft-only');
    `);
    const repository = createLedgerSettlementRepository(
      {
        getFirstAsync: async (sql: string, ...params: unknown[]) =>
          sqlite.prepare(sql).get(...(params as [])),
        getAllAsync: vi.fn(),
        runAsync: vi.fn(),
        withTransactionAsync: vi.fn(),
      } as never,
      activeUser,
    );
    expect(await repository.isExpenseFinalized("journey", "server-frozen")).toBe(true);
    expect(await repository.isExpenseFinalized("journey", "local", "server-frozen")).toBe(
      true,
    );
    expect(await repository.isExpenseFinalized("journey", "new")).toBe(false);
    expect(await repository.isExpenseFinalized("journey", "draft-only")).toBe(false);
    sqlite.close();
  });

  it("stores one immutable aggregate transaction and checks the financial queue", async () => {
    const statements: string[] = [];
    const database = {
      getAllAsync: vi.fn(async () => []),
      getFirstAsync: vi.fn(async (sql: string) =>
        sql.includes("COUNT(*)") ? { count: 1 } : null,
      ),
      runAsync: vi.fn(async (sql: string) => {
        statements.push(sql);
        return {} as never;
      }),
      withTransactionAsync: vi.fn(async (task: () => Promise<void>) => task()),
    };
    const repository = createLedgerSettlementRepository(database, activeUser);
    await repository.applyFinalized(settlement);

    expect(database.withTransactionAsync).toHaveBeenCalledOnce();
    expect(statements.some((sql) => sql.includes("ledger_settlements"))).toBe(true);
    expect(
      statements.some((sql) => sql.includes("ledger_settlement_member_balances")),
    ).toBe(true);
    expect(statements.some((sql) => sql.includes("ledger_settlement_audit_events"))).toBe(
      true,
    );
    expect(await repository.hasPendingFinancialOperations(settlement.journeyId)).toBe(
      true,
    );
  });

  it("counts only financial operations with an active synchronization path", async () => {
    const sqlite = new DatabaseSync(":memory:");
    sqlite.exec(`
      CREATE TABLE sync_operations (
        trip_id TEXT, owner_user_id TEXT, entity_type TEXT, status TEXT,
        failure_category TEXT
      );
    `);
    const database = {
      getFirstAsync: async <T>(sql: string, ...params: unknown[]) =>
        (sqlite.prepare(sql).get(...(params as never[])) as T | undefined) ?? null,
      getAllAsync: vi.fn(),
      runAsync: vi.fn(),
      withTransactionAsync: vi.fn(),
    };
    const repository = createLedgerSettlementRepository(database, activeUser);
    const insert = sqlite.prepare(
      `INSERT INTO sync_operations
       (trip_id, owner_user_id, entity_type, status, failure_category)
       VALUES (?, 'user-a', 'ledger_expense', ?, ?)`,
    );

    for (const status of ["FAILED", "CONFLICT", "COMPLETED"])
      insert.run(settlement.journeyId, status, status === "FAILED" ? "UNKNOWN" : null);
    expect(await repository.hasPendingFinancialOperations(settlement.journeyId)).toBe(
      false,
    );

    for (const [status, category] of [
      ["PENDING", "AUTH"],
      ["RETRYABLE", "NETWORK"],
      ["PROCESSING", null],
      ["DEPENDENCY_BLOCKED", "DEPENDENCY"],
    ] as const) {
      insert.run(settlement.journeyId, status, category);
      expect(await repository.hasPendingFinancialOperations(settlement.journeyId)).toBe(
        true,
      );
      sqlite.prepare("DELETE FROM sync_operations WHERE status = ?").run(status);
    }
    sqlite.close();
  });

  it("reads the same digest, balances and transfers written by Backend", async () => {
    const entity: FinalizedSettlementDto = {
      ...settlement,
      memberNames: [{
        memberId: settlement.balances[0].memberId,
        displayName: "Member",
        source: "ACCOUNT_PROFILE",
      }],
      transfers: [
        {
          id: "72000000-0000-4000-8000-000000000001",
          fromMemberId: "30000000-0000-4000-8000-000000000001",
          toMemberId: "30000000-0000-4000-8000-000000000002",
          amount: { minor: 125, currency: "NZD", scale: 2 },
          confirmedDischarge: { minor: 0, currency: "NZD", scale: 2 },
          confirmedRemaining: { minor: 125, currency: "NZD", scale: 2 },
          awaitingAmount: { minor: 0, currency: "NZD", scale: 2 },
          availableToReport: { minor: 125, currency: "NZD", scale: 2 },
          status: "OPEN",
          revision: 1,
          payments: [],
        },
      ],
    };
    const database = {
      getAllAsync: vi.fn(async (sql: string) => {
        if (sql.startsWith("SELECT id FROM ledger_settlements"))
          return [{ id: entity.id }];
        if (sql.includes("normalized_snapshot_json")) return [];
        if (sql.includes("ledger_settlement_member_balances")) return entity.balances;
        if (sql.includes("ledger_settlement_transfers"))
          return entity.transfers.map((transfer) => ({
            ...transfer,
            minor: transfer.amount.minor,
            currency: transfer.amount.currency,
            scale: transfer.amount.scale,
          }));
        if (sql.includes("ledger_settlement_audit_events")) return entity.auditEvents;
        return [];
      }),
      getFirstAsync: vi.fn(async (sql: string) =>
        sql.includes("FROM ledger_settlements WHERE id")
          ? {
              id: entity.id,
              journeyId: entity.journeyId,
              status: entity.status,
              throughTimestamp: entity.throughTimestamp,
              settlementCurrency: entity.settlementCurrency,
              settlementScale: entity.settlementScale,
              settingsRevision: entity.settingsRevision,
              algorithmVersion: entity.algorithmVersion,
              inputDigest: entity.inputDigest,
              revision: entity.revision,
              finalizedBy: entity.finalizedBy,
              finalizedAt: entity.finalizedAt,
              memberNameSourcesJson: JSON.stringify(entity.memberNames?.map(
                ({ memberId, source }) => ({ memberId, source }),
              )),
            }
          : null,
      ),
      runAsync: vi.fn(),
      withTransactionAsync: vi.fn(),
    };

    const [local] = await createLedgerSettlementRepository(
      database,
      activeUser,
    ).listFinalized(entity.journeyId);
    expect(local.inputDigest).toBe(entity.inputDigest);
    expect(local.memberNames).toEqual(entity.memberNames);
    expect(local.balances).toEqual(entity.balances);
    expect(local.transfers).toEqual(entity.transfers);
  });
});


it("rolls back a scoped Settlement mutation if Account generation changes during SQLite apply", async () => {
  const sqlite = new DatabaseSync(":memory:");
  try {
    for (const migration of migrations) sqlite.exec(migration.sql);
    const accountId = settlement.finalizedBy;
    const context = { accountId, tripId: settlement.journeyId, generation: getAccountGeneration() };
    const repository = createLedgerSettlementRepository({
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
      async runAsync(sql: string, ...args: never[]) {
        const result = sqlite.prepare(sql).run(...args);
        if (sql.includes("INSERT OR REPLACE INTO ledger_settlements"))
          advanceAccountGeneration();
        return result;
      },
    } as never, async () => accountId);
    await expect(repository.applyPaymentMutation(settlement, context)).rejects.toThrow("Account changed");
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM ledger_settlements").get()).toEqual({ n: 0 });
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM ledger_settlement_audit_events").get()).toEqual({ n: 0 });
  } finally {
    sqlite.close();
  }
});

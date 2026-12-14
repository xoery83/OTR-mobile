import { DatabaseSync } from "node:sqlite";

import { afterEach, describe, expect, it } from "vitest";

import type { LedgerBootstrapResponse } from "@/data/api/ledgerReadContracts";
import { migrations } from "@/data/db/migrations";

import {
  createLedgerReadRepository,
  type LedgerReadDatabase,
} from "./ledgerReadRepository";

const userId = "90000000-0000-4000-8000-000000000001";
const journeyId = "10000000-0000-4000-8000-000000000001";
const memberId = "30000000-0000-4000-8000-000000000001";
const expenseId = "20000000-0000-4000-8000-000000000001";
const open: DatabaseSync[] = [];

afterEach(() => {
  for (const database of open.splice(0)) database.close();
});

function fixture() {
  const sqlite = new DatabaseSync(":memory:");
  open.push(sqlite);
  for (const migration of migrations) sqlite.exec(migration.sql);
  const database: LedgerReadDatabase = {
    async getAllAsync<T>(sql: string, ...params: unknown[]) {
      return sqlite.prepare(sql).all(...(params as never[])) as T[];
    },
    async getFirstAsync<T>(sql: string, ...params: unknown[]) {
      return (sqlite.prepare(sql).get(...(params as never[])) as T | undefined) ?? null;
    },
    async runAsync(sql: string, ...params: unknown[]) {
      return sqlite.prepare(sql).run(...(params as never[])) as never;
    },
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
  };
  return {
    sqlite,
    repository: createLedgerReadRepository(database, async () => userId),
  };
}

const expense = {
  id: expenseId,
  journeyId,
  creatorMemberId: null,
  payerMemberId: memberId,
  title: "Canonical",
  description: "Same intent",
  category: "transport",
  occurredAt: "2026-09-11T00:00:00.000Z",
  economicDate: "2026-09-11",
  original: { minor: 1200, currency: "NZD", scale: 2 },
  businessStatus: "ACCEPTED" as const,
  settlementParticipation: "INCLUDED" as const,
  revision: 1,
  deletedAt: null,
  createdAt: "2026-09-11T00:00:00.000Z",
  updatedAt: "2026-09-11T00:00:00.000Z",
  participants: [{ memberId, displayNameSnapshot: "Leon", householdIdSnapshot: null }],
  splits: [
    {
      memberId,
      method: "EQUAL_PERSON" as const,
      originalMinor: 1200,
      settlementMinor: 1200,
      weightUnits: null,
      percentageUnits: null,
      roundingAdjustmentMinor: 0,
    },
  ],
  valuation: {
    id: "60000000-0000-4000-8000-000000000001",
    policy: "SAME_CURRENCY" as const,
    original: { minor: 1200, currency: "NZD", scale: 2 },
    settlement: { minor: 1200, currency: "NZD", scale: 2 },
    rateSnapshotId: null,
    paymentRecordId: null,
    reason: null,
    decimalRate: "1",
    roundingMode: "HALF_UP" as const,
    effectiveAt: undefined,
    supersedesValuationId: null,
    referenceEvidence: null,
  },
  paymentRecords: [],
  auditEvents: [],
} satisfies LedgerBootstrapResponse["expenses"][number];

function bootstrap(expenseValue = expense): LedgerBootstrapResponse {
  return {
    journey: {
      id: journeyId,
      title: "Journey",
      startDate: "2026-09-01",
      endDate: "2026-09-30",
      settlementCurrency: "NZD",
      settlementScale: 2,
      valuationPolicy: "REFERENCE_RATE",
      updatedAt: "2026-09-11T00:00:00.000Z",
    },
    members: [
      {
        id: memberId,
        displayName: "Leon",
        role: "owner",
        status: "linked",
        capabilities: {
          canRead: true,
          canCreateExpense: true,
          canEditOwnExpense: true,
          canCorrectAnyExpense: true,
          canSuggestCorrection: true,
          canResolveOwnExpenseConflict: true,
          canAddOwnPaymentEvidence: true,
          canManageExpenseValuation: true,
          canManageLedgerValuationPolicy: true,
        },
        updatedAt: "2026-09-11T00:00:00.000Z",
      },
    ],
    households: [],
    expenses: [expenseValue],
    corrections: [],
    rateQuotes: [],
    actor: {
      memberId,
      role: "owner",
      capabilities: {
        canRead: true,
        canCreateExpense: true,
        canEditOwnExpense: true,
        canCorrectAnyExpense: true,
        canSuggestCorrection: true,
        canResolveOwnExpenseConflict: true,
        canAddOwnPaymentEvidence: true,
        canManageExpenseValuation: true,
        canManageLedgerValuationPolicy: true,
      },
    },
    cursor: "cursor",
    serverTime: "2026-09-11T01:00:00.000Z",
  };
}

function strandEqualMirror(sqlite: DatabaseSync, title = expense.title) {
  sqlite
    .prepare(
      `UPDATE ledger_expenses SET title = ?, revision = 3, server_revision = 1,
         sync_status = 'FAILED', local_owner_user_id = ? WHERE id = ?`,
    )
    .run(title, userId, expenseId);
  sqlite
    .prepare(
      `UPDATE ledger_valuation_snapshots
       SET effective_at = '2026-09-11T00:30:00.000Z',
           reference_evidence_json = '{"stale":true}' WHERE expense_id = ?`,
    )
    .run(expenseId);
  const submitted = { ...expense, title };
  sqlite
    .prepare(
      `INSERT INTO sync_operations (
         id, trip_id, entity_type, entity_id, operation_type, idempotency_key,
         base_version, payload_json, owner_user_id, status, attempt_count,
         created_at, updated_at
       ) VALUES ('failed-update', ?, 'ledger_expense', ?,
         'LEDGER_UPDATE_EXPENSE', 'key', 1, ?, ?, 'FAILED', 0, ?, ?)`,
    )
    .run(
      journeyId,
      expenseId,
      JSON.stringify({ expenseId, revision: 3, expense: submitted }),
      userId,
      "2026-09-11T00:30:00.000Z",
      "2026-09-11T00:30:00.000Z",
    );
}

describe("Ledger canonical mirror convergence", () => {
  it("replaces a cached participant name after bootstrap without altering the expense revision or split", async () => {
    const { sqlite, repository } = fixture();
    await repository.applyBootstrap(bootstrap());
    const participant = sqlite.prepare(
      "SELECT member_id, display_name_snapshot FROM ledger_expense_participants WHERE expense_id = ?",
    );
    expect(participant.get(expenseId)).toMatchObject({
      member_id: memberId, display_name_snapshot: "Leon",
    });
    const erased = bootstrap({
      ...expense,
      participants: [{ ...expense.participants[0], displayNameSnapshot: "Deleted member" }],
    });
    await repository.applyBootstrap({ ...erased, cursor: "post-erasure" });

    expect(participant.get(expenseId)).toMatchObject({
      member_id: memberId, display_name_snapshot: "Deleted member",
    });
    expect(sqlite.prepare(
      "SELECT server_revision, original_amount_minor FROM ledger_expenses WHERE id = ?",
    ).get(expenseId)).toMatchObject({ server_revision: 1, original_amount_minor: 1200 });
    expect(sqlite.prepare(
      "SELECT member_id, original_amount_minor FROM ledger_expense_splits WHERE expense_id = ?",
    ).get(expenseId)).toMatchObject({ member_id: memberId, original_amount_minor: 1200 });
    expect(await repository.getCursor(journeyId)).toEqual({ cursor: "post-erasure" });
  });

  it("preserves an equal failed command until a matching server-backed closure receipt", async () => {
    const { sqlite, repository } = fixture();
    await repository.applyBootstrap(bootstrap());
    sqlite
      .prepare(
        `INSERT INTO ledger_settlements (
           id, journey_id, status, through_timestamp, settlement_currency,
           settlement_scale, settings_revision, algorithm_version, input_digest,
           revision, finalized_by, finalized_at
         ) VALUES ('root', ?, 'FINALIZED', ?, 'NZD', 2, 1,
           'ledger-settlement-greedy-v1', ?, 1, ?, ?)`,
      )
      .run(
        journeyId,
        "2026-09-11T00:00:00.000Z",
        "a".repeat(64),
        userId,
        "2026-09-11T00:00:00.000Z",
      );
    const settlementBefore = JSON.stringify(
      sqlite.prepare("SELECT * FROM ledger_settlements WHERE id = 'root'").get(),
    );
    strandEqualMirror(sqlite);

    const before = JSON.stringify(
      sqlite.prepare("SELECT * FROM ledger_expenses WHERE id = ?").get(expenseId),
    );
    await repository.applyBootstrap(bootstrap());
    await repository.applyBootstrap(bootstrap());
    expect(
      JSON.stringify(
        sqlite.prepare("SELECT * FROM ledger_expenses WHERE id = ?").get(expenseId),
      ),
    ).toBe(before);
    expect(
      sqlite
        .prepare("SELECT status FROM sync_operations WHERE id = 'failed-update'")
        .get(),
    ).toEqual({ status: "FAILED" });
    expect(
      sqlite
        .prepare(
          "SELECT revision FROM ledger_expense_canonical_baselines WHERE account_id = ? AND expense_id = ?",
        )
        .get(userId, expenseId),
    ).toEqual({ revision: 1 });
    expect(
      JSON.stringify(
        sqlite.prepare("SELECT * FROM ledger_settlements WHERE id = 'root'").get(),
      ),
    ).toBe(settlementBefore);
  });

  it("preserves failed intent and defers canonical data when any user field differs", async () => {
    const { sqlite, repository } = fixture();
    await repository.applyBootstrap(bootstrap());
    strandEqualMirror(sqlite, "Different local title");

    await repository.applyBootstrap(bootstrap());

    expect(
      sqlite
        .prepare("SELECT title, sync_status AS syncStatus FROM ledger_expenses")
        .get(),
    ).toEqual({ title: "Different local title", syncStatus: "FAILED" });
    expect(
      sqlite
        .prepare("SELECT status FROM sync_operations WHERE id = 'failed-update'")
        .get(),
    ).toEqual({ status: "FAILED" });
    expect(
      sqlite
        .prepare(
          "SELECT count(*) AS count FROM ledger_deferred_server_changes WHERE entity_id = ?",
        )
        .get(expenseId),
    ).toEqual({ count: 1 });
  });
});

it("refreshes the retired participant label without overwriting a pending legacy edit", async () => {
  const { sqlite, repository } = fixture();
  const first = bootstrap();
  await repository.applyBootstrap({
    ...first,
    members: [{ ...first.members[0], updatedAt: "2026-09-11T01:30:00.000Z" }],
  });
  strandEqualMirror(sqlite, "Unsynced local title");
  const sent = sqlite.prepare("SELECT idempotency_key,payload_json,status FROM sync_operations WHERE id='failed-update'");
  const originalSent = sent.get();
  const incoming = bootstrap({
    ...expense,
    participants: [{ ...expense.participants[0], displayNameSnapshot: "Deleted member" }],
  });
  const response = {
    ...incoming,
    cursor: "after-account-erasure",
    members: [{ ...incoming.members[0], displayName: "Deleted member", status: "removed",
      updatedAt: "2026-09-11T01:00:00.000Z" }],
  };
  await repository.applyBootstrap(response);
  expect(await repository.getCursor(journeyId)).toEqual({ cursor: "after-account-erasure" });
  expect(sqlite.prepare("SELECT status,display_name FROM ledger_members WHERE id=?").get(memberId))
    .toEqual({status:"removed",display_name:"Deleted member"});
  expect(sqlite.prepare("SELECT title,server_revision,original_amount_minor FROM ledger_expenses WHERE id=?").get(expenseId))
    .toMatchObject({title:"Unsynced local title",server_revision:1,original_amount_minor:1200});
  expect(sqlite.prepare("SELECT display_name_snapshot FROM ledger_expense_participants WHERE expense_id=? AND member_id=?").get(expenseId,memberId))
    .toEqual({display_name_snapshot:"Deleted member"});
  const snapshot = sqlite.prepare("SELECT canonical_json FROM ledger_expense_canonical_baselines WHERE account_id=? AND expense_id=?")
    .get(userId,expenseId) as {canonical_json:string};
  expect(JSON.parse(snapshot.canonical_json).participants[0].displayNameSnapshot).toBe("Deleted member");
  expect(sent.get()).toEqual(originalSent);
  for (const updatedAt of ["2026-09-11T01:00:00.000Z", "2026-09-11T01:01:00.000Z"]) {
    const stale = bootstrap();
    await repository.applyBootstrap({
      ...stale,
      cursor: "late-pre-erasure-snapshot",
      members: [{ ...stale.members[0], updatedAt }],
    });
    expect(sqlite.prepare("SELECT status, display_name FROM ledger_members WHERE id=?").get(memberId))
      .toEqual({ status: "removed", display_name: "Deleted member" });
  }
  expect(sqlite.prepare("SELECT display_name_snapshot FROM ledger_expense_participants WHERE expense_id=? AND member_id=?").get(expenseId,memberId))
    .toEqual({display_name_snapshot:"Deleted member"});
  expect(JSON.parse((sqlite.prepare("SELECT canonical_json FROM ledger_expense_canonical_baselines WHERE account_id=? AND expense_id=?")
    .get(userId,expenseId) as {canonical_json:string}).canonical_json).participants[0].displayNameSnapshot).toBe("Deleted member");
  expect(sent.get()).toEqual(originalSent);
});

it("does not infer retirement from a label alone or redact a second member with the same name", async () => {
  const { sqlite, repository } = fixture();
  const roster = bootstrap().members[0];
  const secondId = "30000000-0000-4000-8000-000000000004";
  const combined = bootstrap({
    ...expense,
    participants: [...expense.participants, {...expense.participants[0],memberId:secondId}],
    splits: [{...expense.splits[0],originalMinor:600,settlementMinor:600},
      {...expense.splits[0],memberId:secondId,originalMinor:600,settlementMinor:600}],
  });
  combined.members.push({...roster,id:secondId});
  await repository.applyBootstrap(combined);
  strandEqualMirror(sqlite,"Unsynced title");
  const read = () => sqlite.prepare(
    "SELECT member_id,display_name_snapshot FROM ledger_expense_participants WHERE expense_id=? ORDER BY member_id"
  ).all(expenseId);
  const amended = {...combined.expenses[0],participants:[
    {...combined.expenses[0].participants[0],displayNameSnapshot:"Deleted member"},
    combined.expenses[0].participants[1],
  ]};
  await repository.applyBootstrap({...combined,expenses:[amended],cursor:"unconfirmed-label"});
  expect(read()).toEqual([
    {member_id:memberId,display_name_snapshot:"Leon"},
    {member_id:secondId,display_name_snapshot:"Leon"},
  ]);
  await repository.applyBootstrap({...combined,expenses:[amended],cursor:"verified-retirement",
    members:[{...roster,status:"removed",displayName:"Deleted member",updatedAt:"2026-09-11T01:00:00.000Z"},combined.members[1]],
  });
  expect(read()).toEqual([
    {member_id:memberId,display_name_snapshot:"Deleted member"},
    {member_id:secondId,display_name_snapshot:"Leon"},
  ]);
  expect(sqlite.prepare("SELECT member_id,original_amount_minor FROM ledger_expense_splits WHERE expense_id=? ORDER BY member_id")
    .all(expenseId)).toEqual([{member_id:memberId,original_amount_minor:600},{member_id:secondId,original_amount_minor:600}]);
});

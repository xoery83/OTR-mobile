import { captureAccountScope } from "@/data/auth/accountRequestContext";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { migrations } from "@/data/db/migrations";

import type {
  LedgerBootstrapResponse,
  LedgerChangesResponse,
  MyLedgerResponse,
} from "@/data/api/ledgerReadContracts";

import {
  createLedgerReadRepository,
  type LedgerReadDatabase,
} from "./ledgerReadRepository";

const journeyId = "10000000-0000-4000-8000-000000000001";
const expenseId = "20000000-0000-4000-8000-000000000001";
const memberId = "30000000-0000-4000-8000-000000000001";
const householdId = "40000000-0000-4000-8000-000000000001";
const correctionId = "50000000-0000-4000-8000-000000000001";
const activeUser = async () => "90000000-0000-4000-8000-000000000001";

function realLedgerDatabase(sqlite: DatabaseSync): LedgerReadDatabase {
  return {
    async withTransactionAsync(task) {
      sqlite.exec("BEGIN");
      try {
        await task();
        sqlite.exec("COMMIT");
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
    async runAsync(sql: string, ...params: unknown[]) {
      return sqlite.prepare(sql).run(...(params as never[])) as never;
    },
    async getFirstAsync(sql: string, ...params: unknown[]) {
      return (sqlite.prepare(sql).get(...(params as never[])) ?? null) as never;
    },
    async getAllAsync(sql: string, ...params: unknown[]) {
      return sqlite.prepare(sql).all(...(params as never[])) as never;
    },
  };
}

it("persists pulled receipt changes and advances the cursor in real SQLite", async () => {
  const sqlite = new DatabaseSync(":memory:");
  for (const migration of migrations) sqlite.exec(migration.sql);
  const db = realLedgerDatabase(sqlite);
  try {
    const repository = createLedgerReadRepository(db, activeUser);
    await repository.applyChanges(journeyId, {
      changes: [
        {
          entityType: "RECEIPT",
          entityId: "server-receipt",
          revision: 1,
          isTombstone: false,
          aggregate: {
            id: "server-receipt",
            localId: "local-receipt",
            journeyId,
            expenseId: null,
            objectPath: "receipt/original",
            mimeType: "image/jpeg",
            sizeBytes: 3,
            sha256: "a".repeat(64),
            uploadStatus: "UPLOADED",
            ocrStatus: "PENDING",
            ocrSuggestion: null,
            createdAt: "2026-09-28T00:00:00Z",
            updatedAt: "2026-09-28T00:00:00Z",
          },
        },
      ],
      cursor: "receipt-cursor",
      serverTime: "2026-09-28T00:00:00Z",
    });
    expect(
      sqlite.prepare("SELECT server_id, height FROM ledger_receipt_assets").get(),
    ).toMatchObject({ server_id: "server-receipt", height: null });
    expect(await repository.getCursor(journeyId)).toEqual({ cursor: "receipt-cursor" });
  } finally {
    sqlite.close();
  }
});

it("rehydrates household shares without using pre-upgrade fallback values as evidence", async () => {
  const sqlite = new DatabaseSync(":memory:");
  const householdAuthorityVersion = 92;
  const now = "2026-12-20T07:00:00Z";
  const child = "30000000-0000-4000-8000-000000000002";
  const otherJourney = "10000000-0000-4000-8000-000000000002";
  const actor = await activeUser();
  try {
    for (const prior of migrations.filter(({ id }) => id < householdAuthorityVersion))
      sqlite.exec(prior.sql);
    sqlite.prepare(
      "INSERT INTO ledger_households (id, journey_id, name, updated_at) VALUES (?, ?, ?, ?)",
    ).run(householdId, journeyId, "Family", now);
    sqlite.prepare(
      "INSERT INTO ledger_household_members (household_id, member_id, journey_id, share_units, updated_at) VALUES (?, ?, ?, ?, ?)",
    ).run(householdId, memberId, journeyId, 1000, now);
    const insertCursor = sqlite.prepare(
      "INSERT INTO ledger_sync_cursors (user_id, journey_id, cursor, updated_at) VALUES (?, ?, ?, ?)",
    );
    insertCursor.run(actor, journeyId, "old-family", now);
    insertCursor.run(actor, otherJourney, "unrelated", now);
    for (const current of migrations.filter(({ id }) => id >= householdAuthorityVersion))
      sqlite.exec(current.sql);

    const repository = createLedgerReadRepository(realLedgerDatabase(sqlite), activeUser);
    expect(await repository.getCursor(journeyId)).toEqual({ cursor: null });
    expect(await repository.getCursor(otherJourney)).toEqual({ cursor: "unrelated" });
    expect(await repository.listHouseholds(journeyId)).toMatchObject([
      { members: [{ id: memberId, shareUnits: null }] },
    ]);
    const members = [memberId, child];
    const aggregate = {
      id: householdId, name: "Family", displayOrder: 0, updatedAt: now, memberIds: members,
    };
    const change = {
      entityType: "HOUSEHOLD" as const, entityId: householdId, revision: 1, isTombstone: false,
    };
    await repository.applyChanges(journeyId, {
      cursor: "qualified", serverTime: now,
      changes: [{ ...change, aggregate: {
        ...aggregate,
        memberShares: [{ memberId, shareUnits: 1000 }, { memberId: child, shareUnits: 500 }],
      } }],
    });
    expect(await repository.listHouseholds(journeyId)).toMatchObject([
      { members: [{ id: memberId, shareUnits: 1000 }, { id: child, shareUnits: 500 }] },
    ]);
    await repository.applyChanges(journeyId, {
      cursor: "legacy", serverTime: now,
      changes: [{ ...change, revision: 2, aggregate }],
    });
    expect(await repository.listHouseholds(journeyId)).toMatchObject([
      { members: [{ id: memberId, shareUnits: null }, { id: child, shareUnits: null }] },
    ]);
  } finally {
    sqlite.close();
  }
});

function database(
  existingExpenseStatus: string | null = null,
  existingCorrectionStatus: string | null = null,
  linkedExpenseLocalId: string | null = null,
  deferredExpenseChange: LedgerChangesResponse["changes"][number] | null = null,
) {
  const writes: { sql: string; params: unknown[] }[] = [];
  let transactions = 0;
  const db: LedgerReadDatabase = {
    async withTransactionAsync(task) {
      transactions += 1;
      await task();
    },
    async runAsync(sql: string, ...params: unknown[]) {
      writes.push({ sql, params });
      return {} as never;
    },
    async getFirstAsync(sql) {
      if (sql.includes("WHERE journey_id = ? AND server_id = ?")) {
        return linkedExpenseLocalId ? ({ id: linkedExpenseLocalId } as never) : null;
      }
      if (sql.includes("FROM ledger_expenses") && existingExpenseStatus) {
        return { id: "local-expense", syncStatus: existingExpenseStatus } as never;
      }
      if (sql.includes("FROM ledger_correction_requests") && existingCorrectionStatus) {
        return { id: correctionId, syncStatus: existingCorrectionStatus } as never;
      }
      if (sql.includes("ledger_sync_cursors")) return { cursor: "cursor-1" } as never;
      return null;
    },
    async getAllAsync(sql) {
      if (sql.includes("FROM ledger_deferred_server_changes") && deferredExpenseChange) {
        return [
          {
            entityId: deferredExpenseChange.entityId,
            revision: deferredExpenseChange.revision,
            payloadJson: JSON.stringify(deferredExpenseChange),
          },
        ] as never;
      }
      return [] as never;
    },
  };
  return { db, transactions: () => transactions, writes };
}

const expense = {
  id: expenseId,
  journeyId,
  creatorMemberId: null,
  payerMemberId: memberId,
  title: "Train",
  description: null,
  category: "transport",
  occurredAt: "2026-09-11T00:00:00.000Z",
  original: { minor: 1200, currency: "NZD", scale: 2 },
  businessStatus: "ACCEPTED",
  settlementParticipation: "INCLUDED",
  revision: 1,
  deletedAt: null,
  createdAt: "2026-09-11T00:00:00.000Z",
  updatedAt: "2026-09-11T00:00:00.000Z",
  participants: [{ memberId, displayNameSnapshot: "Leon", householdIdSnapshot: null }],
  splits: [
    {
      memberId,
      method: "EQUAL_PERSON",
      originalMinor: 1200,
      settlementMinor: 1200,
      weightUnits: null,
      percentageUnits: null,
      roundingAdjustmentMinor: 0,
    },
  ],
  valuation: null,
  paymentRecords: [],
  auditEvents: [],
} satisfies LedgerBootstrapResponse["expenses"][number];

const correction = {
  id: correctionId,
  journeyId,
  expenseId,
  baseExpenseRevision: 1,
  proposedExpense: {
    title: "Train corrected",
    description: null,
    category: "transport",
    occurredAt: "2026-09-11T00:00:00.000Z",
    payerMemberId: memberId,
    original: { minor: 1200, currency: "NZD", scale: 2 },
    businessStatus: "ACCEPTED" as const,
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
    valuation: null,
  },
  reason: "Wrong title",
  status: "OPEN" as const,
  requestedByUserId: memberId,
  requestedByMemberId: memberId,
  resolvedByUserId: null,
  resolvedByMemberId: null,
  resolutionReason: null,
  resultingExpenseRevision: null,
  revision: 1,
  createdAt: "2026-09-11T00:00:00.000Z",
  updatedAt: "2026-09-11T00:00:00.000Z",
  resolvedAt: null,
} satisfies LedgerBootstrapResponse["corrections"][number];

describe("Ledger read repository", () => {
  it("keeps a pending local receipt tombstone when a stale active server change arrives", async () => {
    const { db, writes } = database();
    db.getFirstAsync = async (sql) =>
      sql.includes("FROM ledger_receipt_assets")
        ? ({
            id: "local-receipt",
            localUri: "file:///only-copy.jpg",
            deletedAt: "2026-09-27T00:00:00Z",
            localOwnerUserId: await activeUser(),
            localDeletedByUserId: await activeUser(),
            originalFilename: "synthetic.heic",
            originalMimeType: "image/heic",
            originalSizeBytes: 930000,
            width: 2200,
            height: 1650,
          } as never)
        : null;
    await createLedgerReadRepository(db, activeUser).applyChanges(journeyId, {
      changes: [
        {
          entityType: "RECEIPT",
          entityId: "server-receipt",
          revision: 1,
          isTombstone: false,
          aggregate: {
            id: "server-receipt",
            localId: "local-receipt",
            journeyId,
            expenseId,
            objectPath: "private/path",
            mimeType: "image/jpeg",
            sizeBytes: 3,
            sha256: "a".repeat(64),
            uploadStatus: "UPLOADED",
            ocrStatus: "PENDING",
            ocrSuggestion: null,
            createdAt: "now",
            updatedAt: "now",
            deletedAt: null,
          },
        },
      ],
      cursor: "cursor-2",
      serverTime: "now",
    } as never);
    const receiptWrite = writes.find((write) =>
      write.sql.includes("INTO ledger_receipt_assets"),
    );
    expect(receiptWrite?.params[15]).toBe("2026-09-27T00:00:00Z");
    expect(receiptWrite?.params[16]).toBe(await activeUser());
    expect(receiptWrite?.params[14]).toBe(await activeUser());
    expect(receiptWrite?.params.slice(-5)).toEqual([
      "synthetic.heic",
      "image/heic",
      930000,
      2200,
      1650,
    ]);
  });
  it("applies another account's server tombstone to its local receipt projection", async () => {
    const { db, writes } = database();
    await createLedgerReadRepository(db, activeUser).applyChanges(journeyId, {
      changes: [
        {
          entityType: "RECEIPT",
          entityId: "server-receipt",
          revision: 2,
          isTombstone: false,
          aggregate: {
            id: "server-receipt",
            localId: "uploader-local",
            journeyId,
            expenseId,
            objectPath: "private/path",
            mimeType: "image/jpeg",
            sizeBytes: 3,
            sha256: "a".repeat(64),
            uploadStatus: "UPLOADED",
            ocrStatus: "PENDING",
            ocrSuggestion: null,
            createdAt: "now",
            updatedAt: "now",
            deletedAt: "2026-09-27T01:00:00Z",
          },
        },
      ],
      cursor: "cursor-3",
      serverTime: "now",
    } as never);
    const receiptWrite = writes.find((write) =>
      write.sql.includes("INTO ledger_receipt_assets"),
    );
    expect(receiptWrite?.params[15]).toBe("2026-09-27T01:00:00Z");
    expect(receiptWrite?.params[16]).toBeNull();
  });
  it("applies bootstrap data and advances the cursor in one transaction", async () => {
    const { db, transactions, writes } = database();
    const response: LedgerBootstrapResponse = {
      journey: {
        id: journeyId,
        title: "Europe",
        startDate: "2026-09-01",
        endDate: "2026-09-30",
        settlementCurrency: "NZD",
        settlementScale: 2,
        valuationPolicy: "REFERENCE_RATE",
        updatedAt: "2026-09-11T00:00:00.000Z",
      },
      members: [],
      households: [],
      expenses: [expense],
      corrections: [],
      rateQuotes: [],
      actor: {
        memberId: null,
        role: null,
        capabilities: {
          canRead: false,
          canCreateExpense: false,
          canEditOwnExpense: false,
          canCorrectAnyExpense: false,
          canSuggestCorrection: false,
          canResolveOwnExpenseConflict: false,
          canAddOwnPaymentEvidence: false,
          canManageExpenseValuation: false,
          canManageLedgerValuationPolicy: false,
        },
      },
      cursor: "cursor-2",
      serverTime: "2026-09-11T01:00:00.000Z",
    };
    response.members = [{
      id: memberId,
      displayName: "Previous name",
      role: "group_member",
      status: "unlinked",
      capabilities: response.actor.capabilities,
      updatedAt: "2026-09-11T00:00:00.000001Z",
    }];
    const read = db.getFirstAsync;
    db.getFirstAsync = async (sql) => sql.includes("display_name AS displayName")
      ? ({ journeyId, displayName: "Renamed", updatedAt: "2026-09-11T00:00:00.000002Z",
          active: null, revision: null } as never)
      : read(sql);
    response.expenses = [
      {
        ...expense,
        economicDate: "2026-07-12",
        original: { minor: 10000, currency: "EUR", scale: 2 },
        splits: [{ ...expense.splits[0]!, originalMinor: 10000, settlementMinor: 19608 }],
        valuation: {
          id: "60000000-0000-4000-8000-000000000001",
          policy: "REFERENCE_RATE",
          original: { minor: 10000, currency: "EUR", scale: 2 },
          settlement: { minor: 19608, currency: "NZD", scale: 2 },
          rateSnapshotId: "60000000-0000-4000-8000-000000000002",
          paymentRecordId: null,
          reason: null,
          referenceEvidence: {
            economicDate: "2026-07-12",
            referenceDate: "2026-07-10",
            source: "European Central Bank reference rate",
            sourceReference:
              "https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html",
            deliveryProvider: "Frankfurter",
            providerReference:
              "https://api.frankfurter.dev/v2/providers/ecb/rate/EUR/NZD?date=2026-07-12",
            observedAt: "2026-09-17T00:00:00Z",
            acceptedAt: "2026-09-17T01:00:00Z",
            automatic: true,
          },
        },
      },
    ];

    await createLedgerReadRepository(db, activeUser).applyBootstrap(response);

    expect(transactions()).toBe(1);
    expect(writes.find((write) => write.sql.includes("INSERT INTO ledger_members"))?.params)
      .toContain("Renamed");
    expect(writes.some((write) => write.sql.includes("ledger_expenses"))).toBe(true);
    expect(
      writes.some(
        (write) =>
          write.sql.includes("reference_evidence_json") &&
          write.params.some(
            (param) =>
              typeof param === "string" && param.includes('"referenceDate":"2026-07-10"'),
          ),
      ),
    ).toBe(true);
    expect(writes.at(-1)?.params.slice(0, 3)).toEqual([
      "90000000-0000-4000-8000-000000000001",
      journeyId,
      "cursor-2",
    ]);
  });

  it("defers a server change when the local aggregate is pending", async () => {
    const { db, writes } = database("PENDING_UPDATE");
    const response: LedgerChangesResponse = {
      changes: [
        {
          entityType: "EXPENSE",
          entityId: expenseId,
          revision: 2,
          isTombstone: false,
          aggregate: { ...expense, revision: 2 },
        },
      ],
      cursor: "cursor-3",
      serverTime: "2026-09-11T02:00:00.000Z",
    };

    await createLedgerReadRepository(db, activeUser).applyChanges(journeyId, response);

    expect(
      writes.some((write) => write.sql.includes("ledger_deferred_server_changes")),
    ).toBe(true);
    expect(writes.some((write) => write.sql.includes("DELETE FROM ledger_expense"))).toBe(
      false,
    );
    expect(writes.at(-1)?.params.slice(0, 3)).toEqual([
      "90000000-0000-4000-8000-000000000001",
      journeyId,
      "cursor-3",
    ]);
  });

  it("drains a deferred Expense change after local convergence", async () => {
    const deferred = {
      entityType: "EXPENSE" as const,
      entityId: expenseId,
      revision: 2,
      isTombstone: false,
      aggregate: { ...expense, revision: 2 },
    };
    const { db, writes } = database("SYNCED", null, null, deferred);
    await createLedgerReadRepository(db, activeUser).applyChanges(journeyId, {
      changes: [],
      cursor: "cursor-3",
      serverTime: "2026-09-11T02:00:00.000Z",
    });

    expect(
      writes.some((write) =>
        write.sql.includes("DELETE FROM ledger_deferred_server_changes"),
      ),
    ).toBe(true);
    expect(
      writes.some(
        (write) =>
          write.sql.includes("INSERT OR REPLACE INTO ledger_expenses") &&
          write.params.includes(2),
      ),
    ).toBe(true);
  });

  it("defers bootstrap expenses when a matching local aggregate is pending", async () => {
    const { db, writes } = database("PENDING_UPDATE");
    const response: LedgerBootstrapResponse = {
      journey: {
        id: journeyId,
        title: "Europe",
        startDate: "2026-09-01",
        endDate: "2026-09-30",
        settlementCurrency: "NZD",
        settlementScale: 2,
        valuationPolicy: "REFERENCE_RATE",
        updatedAt: "2026-09-11T00:00:00.000Z",
      },
      members: [],
      households: [],
      expenses: [expense],
      corrections: [],
      rateQuotes: [],
      actor: {
        memberId: null,
        role: null,
        capabilities: {
          canRead: false,
          canCreateExpense: false,
          canEditOwnExpense: false,
          canCorrectAnyExpense: false,
          canSuggestCorrection: false,
          canResolveOwnExpenseConflict: false,
          canAddOwnPaymentEvidence: false,
          canManageExpenseValuation: false,
          canManageLedgerValuationPolicy: false,
        },
      },
      cursor: "cursor-2",
      serverTime: "2026-09-11T01:00:00.000Z",
    };

    await createLedgerReadRepository(db, activeUser).applyBootstrap(response);

    expect(
      writes.some((write) => write.sql.includes("ledger_deferred_server_changes")),
    ).toBe(true);
    expect(writes.some((write) => write.sql.includes("DELETE FROM ledger_expense"))).toBe(
      false,
    );
  });

  it("preserves a synced local id when bootstrap refreshes its server aggregate", async () => {
    const { db, writes } = database("SYNCED");
    const response: LedgerBootstrapResponse = {
      journey: {
        id: journeyId,
        title: "Europe",
        startDate: "2026-09-01",
        endDate: "2026-09-30",
        settlementCurrency: "NZD",
        settlementScale: 2,
        valuationPolicy: "REFERENCE_RATE",
        updatedAt: "2026-09-11T00:00:00.000Z",
      },
      members: [],
      households: [],
      expenses: [expense],
      corrections: [],
      rateQuotes: [],
      actor: {
        memberId: null,
        role: null,
        capabilities: {
          canRead: false,
          canCreateExpense: false,
          canEditOwnExpense: false,
          canCorrectAnyExpense: false,
          canSuggestCorrection: false,
          canResolveOwnExpenseConflict: false,
          canAddOwnPaymentEvidence: false,
          canManageExpenseValuation: false,
          canManageLedgerValuationPolicy: false,
        },
      },
      cursor: "cursor-2",
      serverTime: "2026-09-11T01:00:00.000Z",
    };

    await createLedgerReadRepository(db, activeUser).applyBootstrap(response);

    const aggregate = writes.find((write) =>
      write.sql.includes("INSERT OR REPLACE INTO ledger_expenses"),
    );
    expect(aggregate?.params.slice(0, 2)).toEqual(["local-expense", expenseId]);
    expect(
      writes
        .filter((write) => write.sql.includes("INSERT INTO ledger_valuation_snapshots"))
        .every((write) => write.params.at(1) === "local-expense"),
    ).toBe(true);
  });

  it("maps a pulled receipt link back to the local Expense id", async () => {
    const { db, writes } = database(null, null, "local-expense");
    const response: LedgerBootstrapResponse = {
      journey: {
        id: journeyId,
        title: "Europe",
        startDate: "2026-09-01",
        endDate: "2026-09-30",
        settlementCurrency: "NZD",
        settlementScale: 2,
        valuationPolicy: "REFERENCE_RATE",
        updatedAt: "2026-09-11T00:00:00.000Z",
      },
      members: [],
      households: [],
      expenses: [],
      corrections: [],
      rateQuotes: [],
      receipts: [
        {
          id: "60000000-0000-4000-8000-000000000001",
          localId: "local-receipt",
          journeyId,
          expenseId,
          objectPath: `${journeyId}/receipt/original`,
          mimeType: "image/jpeg",
          sizeBytes: 4,
          sha256: "a".repeat(64),
          uploadStatus: "UPLOADED",
          ocrStatus: "SUCCEEDED",
          ocrSuggestion: null,
          createdAt: "2026-09-11T00:00:00.000Z",
          updatedAt: "2026-09-11T00:00:00.000Z",
        },
      ],
      actor: {
        memberId: null,
        role: null,
        capabilities: {
          canRead: false,
          canCreateExpense: false,
          canEditOwnExpense: false,
          canCorrectAnyExpense: false,
          canSuggestCorrection: false,
          canResolveOwnExpenseConflict: false,
          canAddOwnPaymentEvidence: false,
          canManageExpenseValuation: false,
          canManageLedgerValuationPolicy: false,
        },
      },
      cursor: "cursor-2",
      serverTime: "2026-09-11T01:00:00.000Z",
    };

    await createLedgerReadRepository(db, activeUser).applyBootstrap(response);

    const receiptWrite = writes.find((write) =>
      write.sql.includes("INSERT OR REPLACE INTO ledger_receipt_assets"),
    );
    expect(receiptWrite?.params[3]).toBe("local-expense");
  });

  it("defers correction changes while a local correction command is pending", async () => {
    const { db, writes } = database(null, "PENDING_UPDATE");
    const response: LedgerChangesResponse = {
      changes: [
        {
          entityType: "CORRECTION",
          entityId: correctionId,
          revision: 2,
          isTombstone: false,
          aggregate: { ...correction, revision: 2 },
        },
      ],
      cursor: "cursor-3",
      serverTime: "2026-09-11T02:00:00.000Z",
    };

    await createLedgerReadRepository(db, activeUser).applyChanges(journeyId, response);

    expect(
      writes.some((write) => write.sql.includes("ledger_deferred_server_changes")),
    ).toBe(true);
    expect(
      writes.some((write) =>
        write.sql.includes("INSERT OR REPLACE INTO ledger_correction"),
      ),
    ).toBe(false);
  });

  it("applies household changes from incremental pull", async () => {
    const { db, writes } = database();
    const response: LedgerChangesResponse = {
      changes: [
        {
          entityType: "HOUSEHOLD",
          entityId: householdId,
          revision: 2,
          isTombstone: false,
          aggregate: {
            id: householdId,
            name: "Crew",
            displayOrder: 1,
            updatedAt: "2026-09-11T02:00:00.000Z",
            memberIds: [memberId],
          },
        },
      ],
      cursor: "cursor-3",
      serverTime: "2026-09-11T02:00:00.000Z",
    };

    await createLedgerReadRepository(db, activeUser).applyChanges(journeyId, response);

    expect(writes.some((write) => write.sql.includes("ledger_households"))).toBe(true);
    expect(
      writes.some((write) => write.sql.includes("ledger_deferred_server_changes")),
    ).toBe(false);
    expect(writes.at(-1)?.params.slice(0, 3)).toEqual([
      "90000000-0000-4000-8000-000000000001",
      journeyId,
      "cursor-3",
    ]);
  });

  it("caches narrow My Ledger summaries without Journey detail hydration", async () => {
    const { db, writes } = database();
    const response: MyLedgerResponse = {
      period: "YEAR",
      from: "2026-01-01T00:00:00.000Z",
      to: "2026-09-12T00:00:00.000Z",
      journeys: [
        {
          journeyId,
          title: "Europe",
          startDate: "2026-09-01",
          endDate: "2026-09-30",
          currency: "NZD",
          scale: 2,
          mySpendMinor: 250,
          paidMinor: 1000,
          positionMinor: 750,
          unvaluedCount: 0,
          conflictCount: 0,
          updatedAt: "2026-09-11T00:00:00.000Z",
        },
      ],
      serverTime: "2026-09-11T00:00:00.000Z",
    };

    await createLedgerReadRepository(db, activeUser).cacheMyLedger(
      response,
      await captureAccountScope(activeUser),
    );

    expect(writes).toHaveLength(2);
    expect(writes[1].sql).toContain("ledger_my_journey_summaries");
  });
});

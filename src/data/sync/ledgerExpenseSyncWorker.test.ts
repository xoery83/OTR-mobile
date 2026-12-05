import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { ApiClientError } from "@/data/api/client";
import { advanceAccountGeneration } from "@/data/auth/accountGeneration";
import type {
  LedgerExpenseDatabase,
  LedgerExpenseRepository,
} from "@/data/repositories/ledgerExpenseRepository";
import { bindExpenseOperation } from "@/data/repositories/ledgerExpenseConsistency";
import { migrations } from "@/data/db/migrations";

import { createLedgerExpenseSyncWorker } from "./ledgerExpenseSyncWorker";
import type { SyncOperation } from "./syncOperationRepository";

const expense = {
  id: "ledger-expense-local-1",
  serverId: null,
  serverRevision: 0,
  journeyId: "10000000-0000-4000-8000-000000000001",
  creatorMemberId: "30000000-0000-4000-8000-000000000001",
  payerMemberId: "30000000-0000-4000-8000-000000000001",
  title: "Dinner",
  description: null,
  category: "food",
  occurredAt: "2026-09-11T19:00:00.000Z",
  economicDate: "2026-07-15",
  original: { minor: 1200, currency: "NZD", scale: 2 },
  participants: [
    {
      memberId: "30000000-0000-4000-8000-000000000001",
      displayNameSnapshot: "Alex",
      householdIdSnapshot: null,
    },
  ],
  splits: [
    {
      memberId: "30000000-0000-4000-8000-000000000001",
      method: "EQUAL_PERSON" as const,
      originalMinor: 1200,
      settlementMinor: 1200,
      weightUnits: null,
      percentageUnits: null,
      roundingAdjustmentMinor: 0,
    },
  ],
  valuation: {
    id: "valuation-local-1",
    policy: "SAME_CURRENCY" as const,
    original: { minor: 1200, currency: "NZD", scale: 2 },
    settlement: { minor: 1200, currency: "NZD", scale: 2 },
    rateSnapshotId: null,
    paymentRecordId: null,
    reason: null,
  },
  paymentRecords: [],
  status: "ACCEPTED" as const,
  settlementParticipation: "INCLUDED" as const,
  revision: 1,
  deletedAt: null,
  syncStatus: "PENDING_CREATE" as const,
  createdAt: "2026-09-11T19:00:00.000Z",
  updatedAt: "2026-09-11T19:00:00.000Z",
};

const operation: SyncOperation = {
  id: "operation-1",
  ownerUserId: "user-a",
  tripId: expense.journeyId,
  entityType: "ledger_expense",
  entityId: expense.id,
  operationType: "LEDGER_CREATE_EXPENSE",
  idempotencyKey: "stable-key-1",
  baseVersion: null,
  payloadJson: JSON.stringify({ expenseId: expense.id, revision: 1 }),
  status: "PENDING",
  attemptCount: 0,
  nextAttemptAt: null,
  createdAt: "2026-09-11T19:00:00.000Z",
  updatedAt: "2026-09-11T19:00:00.000Z",
};

function repository(): LedgerExpenseRepository {
  return {
    createExpense: vi.fn(),
    updateExpense: vi.fn(),
    completeEconomicDate: vi.fn(),
    listExpensesForJourney: vi.fn(),
    getExpense: vi.fn(async () => expense),
    getVisibleExpense: vi.fn(async () => null),
    listPreviousValuations: vi.fn(async () => []),
    tombstoneExpense: vi.fn(),
    restoreExpense: vi.fn(),
    markExpenseSyncing: vi.fn(),
    markExpenseSynced: vi.fn(),
    markExpensePending: vi.fn(),
    reconcileCanonicalExpenseInTransaction: vi.fn(),
    confirmConflictResolution: vi.fn(),
    confirmExpenseOperation: vi.fn(),
    getOperationResult: vi.fn(),
    listRateAcceptanceOperations: vi.fn(),
    getLatestOperationResult: vi.fn(),
    retryFailedPredecessor: vi.fn(),
    bindOperation: vi.fn(async (operation) => operation),
    reconcileCanonicalExpense: vi.fn(),
    markExpenseConflict: vi.fn(),
    markExpenseFailed: vi.fn(),
    cacheRateQuote: vi.fn(),
    listRateQuotes: vi.fn(),
    addPaymentRecord: vi.fn(),
    markPaymentRecordSynced: vi.fn(),
    getPaymentRecordServerId: vi.fn(),
    markValuationSynced: vi.fn(),
    applyValuation: vi.fn(),
  };
}

describe("Ledger Expense sync worker", () => {
  it("does not replay stale queued mutations for an immutable Replay", async () => {
    const repo = repository();
    const createExpense = vi.fn();
    await expect(
      createLedgerExpenseSyncWorker(repo, {
        createExpense,
        updateExpense: vi.fn(),
        deleteExpense: vi.fn(),
        restoreExpense: vi.fn(),
      }).push({
        ...operation,
        tripId: "ae2fb30d-6e31-8ff9-8b14-f8a1b275cf65",
      }),
    ).rejects.toThrow("immutable read-only fixture");
    expect(createExpense).not.toHaveBeenCalled();
  });

  it("pushes create with the durable idempotency key and reconciles canonical id", async () => {
    const repo = repository();
    const transport = {
      createExpense: vi.fn(async () => ({
        serverId: "40000000-0000-4000-8000-000000000001",
        revision: 1,
      })),
      updateExpense: vi.fn(),
      deleteExpense: vi.fn(),
      restoreExpense: vi.fn(),
    };

    await createLedgerExpenseSyncWorker(repo, transport).push(operation);

    expect(transport.createExpense).toHaveBeenCalledWith(
      expect.objectContaining({
        idempotencyKey: "stable-key-1",
        journeyId: expense.journeyId,
        expense: expect.objectContaining({ economicDate: "2026-07-15" }),
      }),
    );
    expect(repo.markExpenseSynced).toHaveBeenCalledWith(
      expense.id,
      "40000000-0000-4000-8000-000000000001",
      1,
      operation.id,
    );
  });

  it("pushes date completion without replaying the whole Expense aggregate", async () => {
    const repo = repository();
    const current = {
      ...expense,
      serverId: "server-expense",
      serverRevision: 3,
      revision: 4,
      economicDate: "2026-07-25",
      status: "RATE_REQUIRED" as const,
      valuation: null,
      syncStatus: "PENDING_UPDATE" as const,
    };
    vi.mocked(repo.getExpense).mockResolvedValue(current);
    const completeEconomicDate = vi.fn(async () => ({
      serverId: "server-expense",
      revision: 4,
    }));
    await createLedgerExpenseSyncWorker(repo, {
      createExpense: vi.fn(),
      updateExpense: vi.fn(),
      deleteExpense: vi.fn(),
      restoreExpense: vi.fn(),
      completeEconomicDate,
    }).push({
      ...operation,
      operationType: "LEDGER_COMPLETE_ECONOMIC_DATE",
      baseVersion: 3,
      payloadJson: JSON.stringify({
        reason: "USER_CONFIRMED_V1",
        expense: { economicDate: "2026-07-25" },
      }),
    });
    expect(completeEconomicDate).toHaveBeenCalledWith({
      journeyId: expense.journeyId,
      serverId: "server-expense",
      idempotencyKey: "stable-key-1",
      baseRevision: 3,
      economicDate: "2026-07-25",
      source: "USER_CONFIRMED_V1",
    });
    expect(repo.markExpenseSynced).toHaveBeenCalledWith(
      expense.id,
      "server-expense",
      4,
      operation.id,
    );
  });

  it("keeps the local aggregate pending when a post-commit response is lost", async () => {
    const repo = repository();
    const worker = createLedgerExpenseSyncWorker(repo, {
      createExpense: vi.fn(async () => {
        throw new Error("ambiguous response loss");
      }),
      updateExpense: vi.fn(),
      deleteExpense: vi.fn(),
      restoreExpense: vi.fn(),
    });

    await expect(worker.push(operation)).rejects.toThrow(/ambiguous/);
    expect(repo.markExpensePending).toHaveBeenCalledWith(
      expense.id,
      "LEDGER_CREATE_EXPENSE",
    );
    expect(repo.markExpenseFailed).not.toHaveBeenCalled();
  });

  it("uses the queued create payload even when the local aggregate was edited later", async () => {
    const repo = repository();
    vi.mocked(repo.getExpense).mockResolvedValue({
      ...expense,
      title: "Later offline edit",
      revision: 2,
      syncStatus: "PENDING_UPDATE",
    });
    const transport = {
      createExpense: vi.fn(async () => ({
        serverId: "40000000-0000-4000-8000-000000000001",
        revision: 1,
      })),
      updateExpense: vi.fn(),
      deleteExpense: vi.fn(),
      restoreExpense: vi.fn(),
    };
    const queuedCreate = {
      ...operation,
      payloadJson: JSON.stringify({
        expense: {
          title: "Original queued create",
          description: null,
          category: "food",
          occurredAt: expense.occurredAt,
          payerMemberId: expense.payerMemberId,
          original: expense.original,
          businessStatus: "ACCEPTED",
          participants: expense.participants,
          splits: expense.splits,
          valuation: null,
        },
      }),
    };

    await createLedgerExpenseSyncWorker(repo, transport).push(queuedCreate);

    const [input] = transport.createExpense.mock.calls[0] as unknown as [
      { expense: { title: string } },
    ];
    expect(input.expense.title).toBe("Original queued create");
  });

  it("marks stale update conflicts without treating them as retryable failures", async () => {
    const repo = repository();
    vi.mocked(repo.getExpense).mockResolvedValue({
      ...expense,
      serverId: "40000000-0000-4000-8000-000000000001",
      serverRevision: 1,
      syncStatus: "PENDING_UPDATE",
    });
    const transport = {
      createExpense: vi.fn(),
      updateExpense: vi.fn(async () => {
        throw new ApiClientError("conflict", "http", 409, "REVISION_CONFLICT");
      }),
      deleteExpense: vi.fn(),
      restoreExpense: vi.fn(),
    };

    await expect(
      createLedgerExpenseSyncWorker(repo, transport).push({
        ...operation,
        operationType: "LEDGER_UPDATE_EXPENSE",
        baseVersion: 1,
        payloadJson: JSON.stringify({ reason: null, expense: null }),
      }),
    ).rejects.toThrow(/conflict/i);

    expect(repo.markExpenseConflict).toHaveBeenCalledWith(expense.id);
    expect(repo.markExpenseFailed).not.toHaveBeenCalled();
  });

  it("syncs payment evidence independently without changing Expense transport state", async () => {
    const repo = repository();
    vi.mocked(repo.getExpense).mockResolvedValue({
      ...expense,
      serverId: "40000000-0000-4000-8000-000000000001",
      serverRevision: 1,
      status: "RATE_REQUIRED",
    });
    const addPaymentRecord = vi.fn(async () => ({
      serverId: "53000000-0000-4000-8000-000000000001",
    }));
    await createLedgerExpenseSyncWorker(repo, {
      createExpense: vi.fn(),
      updateExpense: vi.fn(),
      deleteExpense: vi.fn(),
      restoreExpense: vi.fn(),
      addPaymentRecord,
    }).push({
      ...operation,
      entityType: "ledger_payment_record",
      entityId: "payment-local-1",
      operationType: "LEDGER_ADD_PAYMENT_RECORD",
      payloadJson: JSON.stringify({
        id: "payment-local-1",
        expenseId: expense.id,
        instrumentLabel: "Visa NZ",
        authorization: null,
        posted: { minor: 19_943, currency: "NZD", scale: 2 },
        authorizedAt: null,
        postedAt: "2026-09-12T00:00:00.000Z",
        fee: null,
        bankFxRate: null,
        source: "manual",
        notes: null,
        supersedesPaymentRecordId: null,
      }),
    });

    expect(addPaymentRecord).toHaveBeenCalledOnce();
    expect(repo.markPaymentRecordSynced).toHaveBeenCalledWith(
      "payment-local-1",
      "53000000-0000-4000-8000-000000000001",
    );
    expect(repo.markExpenseSyncing).not.toHaveBeenCalled();
    expect(repo.markExpenseSynced).not.toHaveBeenCalled();
  });

  it("replays offline valuation against the latest synchronized base revision", async () => {
    const repo = repository();
    const synced = {
      ...expense,
      serverId: "40000000-0000-4000-8000-000000000001",
      serverRevision: 1,
      status: "ACCEPTED" as const,
    };
    vi.mocked(repo.getExpense).mockResolvedValue(synced);
    const applyValuation = vi.fn(async () => ({
      entity: {
        valuation: {
          id: "55000000-0000-4000-8000-000000000001",
          rateSnapshotId: "54000000-0000-4000-8000-000000000001",
        },
      } as never,
      serverId: synced.serverId!,
      revision: 2,
    }));
    await createLedgerExpenseSyncWorker(repo, {
      createExpense: vi.fn(),
      updateExpense: vi.fn(),
      deleteExpense: vi.fn(),
      restoreExpense: vi.fn(),
      applyValuation,
    }).push({
      ...operation,
      operationType: "LEDGER_APPLY_VALUATION",
      payloadJson: JSON.stringify({
        localValuationId: "valuation-local-1",
        localRateSnapshotId: "rate-local-1",
        baseRevision: 0,
        policy: "MANUAL_AGREED",
        rateQuoteId: null,
        paymentRecordId: null,
        manualRate: "1.95",
        reason: "Group agreed",
        previewSettlement: { minor: 19_500, currency: "NZD", scale: 2 },
      }),
    });

    expect(applyValuation).toHaveBeenCalledWith(
      expect.objectContaining({
        valuation: expect.objectContaining({ baseRevision: 1 }),
      }),
    );
    expect(repo.confirmExpenseOperation).toHaveBeenCalledOnce();
  });

  it("sends the canonical posted-payment ID for payer-cost valuation", async () => {
    const repo = repository();
    vi.mocked(repo.getExpense).mockResolvedValue({
      ...expense,
      serverId: "server-expense",
      serverRevision: 2,
    });
    vi.mocked(repo.getPaymentRecordServerId).mockResolvedValue("server-payment");
    const applyValuation = vi.fn(async () => ({
      entity: { valuation: { id: "v", rateSnapshotId: null } } as never,
      serverId: "server-expense",
      revision: 3,
    }));
    await createLedgerExpenseSyncWorker(repo, {
      createExpense: vi.fn(),
      updateExpense: vi.fn(),
      deleteExpense: vi.fn(),
      restoreExpense: vi.fn(),
      applyValuation,
    }).push({
      ...operation,
      operationType: "LEDGER_APPLY_VALUATION",
      payloadJson: JSON.stringify({
        policy: "ACTUAL_PAYER_COST",
        paymentRecordId: "local-payment",
        localValuationId: "local-v",
        localRateSnapshotId: null,
        previewSettlement: { minor: 12450, currency: "NZD", scale: 2 },
      }),
    });
    expect(applyValuation).toHaveBeenCalledWith(
      expect.objectContaining({
        valuation: expect.objectContaining({
          paymentRecordId: "server-payment",
          baseRevision: 2,
        }),
      }),
    );
  });
});

describe("typed Expense receipt-first recovery", () => {
  const targetId = "40000000-0000-4000-8000-000000000001";
  const envelope = {
    commandId: operation.id,
    intentVersion: 2,
    intentSequence: 1,
    predecessorOperationId: null,
    observedServerRevision: 1,
    observedBase: null,
    patchOrIntent: { type: "UPDATE", patch: { descriptive: { title: "Changed" } } },
    causalBaseReceipt: null,
    boundExecutionRevision: 1,
    idempotencyKey: operation.idempotencyKey,
  };
  const bound = {
    ...operation,
    operationType: "LEDGER_UPDATE_EXPENSE",
    payloadJson: JSON.stringify({ envelope, auditReason: null }),
  };
  const canonical = { ...expense, id: targetId, revision: 2 };
  const receipt = {
    operationId: operation.id,
    commandId: operation.id,
    idempotencyKey: operation.idempotencyKey,
    expenseId: targetId,
    commandType: "UPDATE",
    intentSequence: 1,
    disposition: "APPLIED",
    canonicalRevision: 2,
  };
  const accepted = { entity: canonical, receipt };
  const identity = {
    actorAccountId: operation.ownerUserId,
    tripId: expense.journeyId,
    operationId: operation.idempotencyKey,
  };
  function setup() {
    const repo = repository();
    vi.mocked(repo.getExpense).mockResolvedValue({ ...expense, serverId: targetId });
    vi.mocked(repo.bindOperation).mockResolvedValue({ ...bound, readOriginalReceipt: true });
    const transport = {
      createExpense: vi.fn(),
      updateExpense: vi.fn(),
      deleteExpense: vi.fn(),
      restoreExpense: vi.fn(),
      executeCommand: vi.fn(async () => accepted as never),
      readTypedOperation: vi.fn(async () => ({
        ...identity, state: "CONFIRMED", requestDigest: "a".repeat(64), receipt: accepted,
      }) as never),
    };
    return { repo, transport };
  }

  it("queries the original bound key before any retry and applies its exact accepted receipt", async () => {
    const { repo, transport } = setup();
    await createLedgerExpenseSyncWorker(repo, transport).push(bound);
    expect(repo.getVisibleExpense).not.toHaveBeenCalled();
    expect(transport.readTypedOperation).toHaveBeenCalledExactlyOnceWith({
      scope: expect.objectContaining({ accountId: operation.ownerUserId, tripId: expense.journeyId }),
      idempotencyKey: operation.idempotencyKey,
      targetId,
      valuation: false,
      exactKey: true,
    });
    expect(transport.executeCommand).not.toHaveBeenCalled();
    expect(repo.confirmExpenseOperation).toHaveBeenCalledExactlyOnceWith(
      operation.id, canonical, "APPLIED", receipt,
    );
  });

  it("dispatches one never-bound original request against the captured Account", async () => {
    const { repo, transport } = setup();
    vi.mocked(repo.bindOperation).mockResolvedValue(bound);
    await createLedgerExpenseSyncWorker(repo, transport).push(bound);
    expect(transport.readTypedOperation).not.toHaveBeenCalled();
    expect(transport.executeCommand).toHaveBeenCalledExactlyOnceWith({
      journeyId: expense.journeyId, serverId: targetId,
      command: { envelope, auditReason: null },
      scope: expect.objectContaining({ accountId: operation.ownerUserId, tripId: expense.journeyId }),
    });
  });

  it("keeps the same frozen request through SQLite reopen after a lost response", async () => {
    const { repo, transport } = setup();
    const folder = mkdtempSync(join(tmpdir(), "otr-expense-cold-receipt-"));
    const path = join(folder, "ledger.sqlite");
    let sqlite = new DatabaseSync(path);
    try {
      for (const migration of migrations) sqlite.exec(migration.sql);
      sqlite.prepare(`
        INSERT INTO sync_operations (id, trip_id, entity_type, entity_id, operation_type,
          idempotency_key, payload_json, status, attempt_count, created_at, updated_at, owner_user_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'PROCESSING', 0, ?, ?, ?)
      `).run(bound.id, bound.tripId, bound.entityType, bound.entityId, bound.operationType,
        bound.idempotencyKey, bound.payloadJson, bound.createdAt, bound.updatedAt, bound.ownerUserId);
      sqlite.prepare(`
        INSERT INTO ledger_expense_commands (account_id, expense_id, operation_id, intent_sequence,
          observed_server_revision, intent_json, projection_json)
        VALUES (?, ?, ?, 1, 1, ?, ?)
      `).run(bound.ownerUserId, bound.entityId, bound.id,
        JSON.stringify(envelope.patchOrIntent), JSON.stringify(expense));
      const database = {
        getAllAsync: async (sql: string, ...args: string[]) => sqlite.prepare(sql).all(...args),
        runAsync: async (sql: string, ...args: string[]) => sqlite.prepare(sql).run(...args),
      } as unknown as LedgerExpenseDatabase;
      vi.mocked(repo.bindOperation).mockImplementation((op, typed) =>
        bindExpenseOperation(database, bound.ownerUserId, op, typed),
      );
      transport.executeCommand.mockRejectedValueOnce(new Error("Simulated lost response."));
      const worker = createLedgerExpenseSyncWorker(repo, transport);
      await expect(worker.push(bound)).rejects.toThrow("Simulated lost response.");
      const boundLocal = () => sqlite.prepare(
        "SELECT bound_request_json,bound_execution_revision FROM ledger_expense_commands WHERE operation_id=?",
      ).get(bound.id);
      const first = boundLocal();
      expect(JSON.parse(String(first?.bound_request_json))).toEqual({ envelope, auditReason: null });
      expect(transport.readTypedOperation).not.toHaveBeenCalled();
      sqlite.close();
      sqlite = new DatabaseSync(path);
      await worker.push({ ...bound, status: "RETRYABLE", attemptCount: 1 });
      expect(transport.executeCommand).toHaveBeenCalledTimes(1);
      expect(transport.readTypedOperation).toHaveBeenCalledTimes(1);
      expect(repo.confirmExpenseOperation).toHaveBeenCalledWith(
        bound.id, canonical, "APPLIED", receipt,
      );
      expect(boundLocal()).toEqual(first);
    } finally {
      sqlite.close();
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it("records the immutable typed rejection through the existing conflict path", async () => {
    const { repo, transport } = setup();
    const rejection = { error: {
      code: "REVISION_CONFLICT",
      conflictId: "45000000-0000-4000-8000-000000000001",
      expenseId: targetId,
      commandId: operation.id,
      commandType: "UPDATE",
      submittedIntent: envelope.patchOrIntent,
      envelope,
      baseRevision: 1,
      currentRevision: 2,
      current: {
        ...canonical,
        businessStatus: "ACCEPTED",
        valuation: null,
        auditEvents: [],
        previousValuations: [],
      },
      changedGroups: ["DESCRIPTIVE"],
    }};
    transport.readTypedOperation.mockResolvedValueOnce({
      ...identity,
      state: "REJECTED",
      requestDigest: "a".repeat(64),
      receipt: { responseStatus: 409, responseBody: rejection },
    } as never);
    const collaboration = { recordConflict: vi.fn() };
    await expect(createLedgerExpenseSyncWorker(repo, transport, collaboration as never)
      .push(bound)).rejects.toThrow("unresolved conflict");
    expect(transport.executeCommand).not.toHaveBeenCalled();
    expect(repo.confirmExpenseOperation).not.toHaveBeenCalled();
    expect(collaboration.recordConflict).toHaveBeenCalledWith(
      expense.id, expect.objectContaining({ id: operation.id }), expect.objectContaining({
        error: expect.objectContaining({ conflictId: rejection.error.conflictId }),
      }),
    );
  });

  it("resubmits the identical bound request only after receiving strict exact-key absence", async () => {
    const { repo, transport } = setup();
    transport.readTypedOperation.mockResolvedValueOnce({
      ...identity, state: "NO_COMMITTED_RESULT", requestDigest: null, receipt: null,
    } as never);
    await createLedgerExpenseSyncWorker(repo, transport).push(bound);
    expect(transport.readTypedOperation.mock.invocationCallOrder[0])
      .toBeLessThan(transport.executeCommand.mock.invocationCallOrder[0]);
    expect(transport.executeCommand).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ command: JSON.parse(bound.payloadJson) }),
    );
  });

  it("never resubmits an earlier attempt without durable binding, even with a missing journal", async () => {
    const { repo, transport } = setup();
    vi.mocked(repo.bindOperation).mockResolvedValue({ ...bound, attemptCount: 1 });
    transport.readTypedOperation.mockResolvedValueOnce({
      ...identity, state: "NO_COMMITTED_RESULT", requestDigest: null, receipt: null,
    } as never);
    await expect(createLedgerExpenseSyncWorker(repo, transport).push(bound)).rejects.toThrow();
    expect(transport.executeCommand).not.toHaveBeenCalled();
    expect(repo.confirmExpenseOperation).not.toHaveBeenCalled();
  });

  it.each(["unknown", "wrong key", "account switched"] as const)(
    "keeps the original unsettled with zero write when the lookup yields %s",
    async (outcome) => {
      const { repo, transport } = setup();
      transport.readTypedOperation.mockImplementationOnce(async () => {
        if (outcome === "account switched") advanceAccountGeneration();
        if (outcome === "unknown")
          return { ...identity, state: "UNKNOWN", requestDigest: null, receipt: null } as never;
        return {
          ...identity, state: "CONFIRMED", requestDigest: "a".repeat(64),
          receipt: outcome === "wrong key" ? {
            ...accepted, receipt: { ...receipt, idempotencyKey: "other-key" },
          } : accepted,
        } as never;
      });
      await expect(createLedgerExpenseSyncWorker(repo, transport).push(bound)).rejects.toThrow();
      expect(transport.executeCommand).not.toHaveBeenCalled();
      expect(repo.confirmExpenseOperation).not.toHaveBeenCalled();
    },
  );
});

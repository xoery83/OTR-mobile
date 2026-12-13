import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  ledgerOperationReadBoundary,
  ledgerOperationQuerySchema,
  projectLedgerOperation,
  readLedgerOperationJournal,
  type LedgerOperationRow,
} from "./ledgerOperationRead";
const actor = randomUUID(),
  trip = randomUUID(),
  operation = randomUUID(),
  digest = "a".repeat(64);
const receipt = {
  changeId: randomUUID(),
  settlementCurrency: "NZD",
  settlementScale: 2,
  settingsRevision: 2,
  affectedExpenses: 0,
  unresolvedExpenses: 0,
  idempotentReplay: false,
};
const row: LedgerOperationRow = {
  id: randomUUID(),
  actor_user_id: actor,
  journey_id: trip,
  command_type: "CHANGE_JOURNEY_CURRENCY",
  idempotency_key: operation,
  payload_hash: digest,
  response_status: 200,
  response_body: receipt,
  completed_at: "2026-11-16T00:00:00Z",
};
it("returns the original journal digest/receipt and distinguishes UNKNOWN without first-send permission", () => {
  const result = projectLedgerOperation([row], actor, trip, operation, {
    kind: "CURRENCY",
    targetId: trip,
  });
  expect(result).toMatchObject({ state: "CONFIRMED", requestDigest: digest, receipt });
  expect(
    projectLedgerOperation([], actor, trip, operation, { kind: "CURRENCY" }),
  ).toEqual({
    operationId: operation,
    actorAccountId: actor,
    tripId: trip,
    state: "UNKNOWN",
    requestDigest: null,
    receipt: null,
  });
  expect(
    projectLedgerOperation(
      [{ ...row, completed_at: null, response_body: null, response_status: null }],
      actor,
      trip,
      operation,
      { kind: "CURRENCY" },
    ).state,
  ).toBe("UNKNOWN");
});
it("rejects wrong identity, wrong target, ambiguous originals and an unrepresentable frozen rejected receipt", () => {
  expect(() =>
    projectLedgerOperation(
      [{ ...row, actor_user_id: randomUUID() }],
      actor,
      trip,
      operation,
      { kind: "CURRENCY" },
    ),
  ).toThrow("RESULT_MISMATCH");
  expect(() =>
    projectLedgerOperation([row], actor, trip, operation, {
      kind: "CURRENCY",
      targetId: randomUUID(),
    }),
  ).toThrow("OPERATION_TARGET_MISMATCH");
  expect(() =>
    projectLedgerOperation([row, { ...row, id: randomUUID() }], actor, trip, operation, {
      kind: "CURRENCY",
    }),
  ).toThrow("OPERATION_LOOKUP_AMBIGUOUS");
  expect(() =>
    projectLedgerOperation(
      [
        {
          ...row,
          response_status: 409,
          response_body: { error: { code: "REVISION_CONFLICT" } },
        },
      ],
      actor,
      trip,
      operation,
      { kind: "CURRENCY" },
    ),
  ).toThrow();
});
it("looks up both original journal key and typed receipt identity, deduping one original row", async () => {
  const fields: string[] = [];
  const client = {
    from: (table: string) => {
      const q = {
        select: () => q,
        eq: (field: string) => {
          if (table === "ledger_idempotency_keys") fields.push(field);
          return q;
        },
        in: () => q,
        limit: async () => ({
          data:
            table === "ledger_changes"
              ? []
              : [{ ...row, command_type: "EXPENSE_COMMAND_V2" }],
          error: null,
        }),
      };
      return q;
    },
  } as unknown as SupabaseClient;
  const result = await readLedgerOperationJournal(client, actor, trip, operation, {
    kind: "EXPENSE",
  });
  expect(result).toHaveLength(1);
  expect(fields).toContain("idempotency_key");
  expect(fields).toContain("response_body->receipt->>operationId");
  expect(fields).toContain("response_body->error->>commandId");
});

it("exposes only the original Personal Payment journal snapshot under exact current account access", async () => {
  const targetId = randomUUID();
  const original = {
    ...row,
    command_type: "UPDATE_PERSONAL_SETTLEMENT_PAYMENT",
    response_body: {
      idempotentReplay: false,
      record: {
        id: targetId,
        journey_id: trip,
        owner_user_id: actor,
        owner_member_id: randomUUID(),
        counterparty_member_id: randomUUID(),
        direction: "PAID",
        amount_minor: 350,
        currency: "NZD",
        scale: 2,
        occurred_at: "2026-11-16T00:00:00Z",
        created_at: "2026-11-16T00:00:00Z",
        updated_at: "2026-11-16T00:00:00Z",
        deleted_at: null,
        revision: 2,
      },
    },
  };
  const query = { kind: "PERSONAL_PAYMENT", targetId } as const;
  const request = new Request(
    `https://dev.test/v2/trips/${trip}/ledger/operations/${operation}?kind=PERSONAL_PAYMENT&targetId=${targetId}`,
  );
  const read = vi.fn(async () =>
    projectLedgerOperation([original], actor, trip, operation, query),
  );
  const gateway = {
    canReadTrip: async (authenticated: string) => authenticated === actor,
    bootstrapLedger: async () =>
      ({
        journey: { id: trip },
        actor: { userId: actor, capabilities: { canRead: true } },
      }) as never,
    readLedgerOperation: read,
  };
  const denied = await ledgerOperationReadBoundary(request, randomUUID(), gateway);
  expect(denied.status).toBe(403);
  expect(read).not.toHaveBeenCalled();
  const confirmed = await ledgerOperationReadBoundary(request, actor, gateway);
  expect(confirmed.status).toBe(200);
  expect(confirmed.headers.get("Cache-Control")).toBe("private, no-store");
  expect(await confirmed.json()).toMatchObject({
    state: "CONFIRMED",
    operationId: operation,
    requestDigest: digest,
    receipt: {
      record: { id: targetId, ownerUserId: actor, revision: 2, amountMinor: 350 },
    },
  });
  expect(read).toHaveBeenCalledWith(actor, trip, operation, query);
  expect(() =>
    projectLedgerOperation([original], actor, trip, operation, {
      kind: "PERSONAL_PAYMENT",
      targetId: randomUUID(),
    }),
  ).toThrow("OPERATION_TARGET_MISMATCH");
  expect(() =>
    projectLedgerOperation(
      [
        {
          ...original,
          response_body: {
            ...original.response_body,
            record: { ...original.response_body.record, owner_user_id: randomUUID() },
          },
        },
      ],
      actor,
      trip,
      operation,
      query,
    ),
  ).toThrow("RESULT_MISMATCH");
  expect(projectLedgerOperation([], actor, trip, operation, query)).toMatchObject({
    state: "UNKNOWN",
    requestDigest: null,
    receipt: null,
  });
});

it("distinguishes empty exact-key reads from incomplete and mismatched journals", async () => {
  const filter: [string, unknown][] = [];
  const q = {
    select: () => q,
    eq: (field: string, value: unknown) => {
      filter.push([field, value]);
      return q;
    },
    in: () => q,
    limit: vi.fn(async () => ({ data: [], error: null })),
  };
  const client = { from: () => q } as unknown as SupabaseClient;
  const targetId = randomUUID();
  const query = { kind: "EXPENSE", targetId, exactKey: "1" } as const;
  const empty = await readLedgerOperationJournal(client, actor, trip, operation, query);
  expect(filter).toEqual([
    ["actor_user_id", actor],
    ["journey_id", trip],
    ["idempotency_key", operation],
  ]);
  expect(q.limit).toHaveBeenCalledTimes(1);
  expect(projectLedgerOperation(empty, actor, trip, operation, query)).toMatchObject({
    actorAccountId: actor,
    tripId: trip,
    operationId: operation,
    state: "NO_COMMITTED_RESULT",
    requestDigest: null,
    receipt: null,
  });
  expect(
    projectLedgerOperation(empty, actor, trip, operation, {
      kind: "EXPENSE",
      targetId,
    }),
  ).toMatchObject({ state: "UNKNOWN" });
  expect(
    projectLedgerOperation(
      [
        {
          ...row,
          command_type: "EXPENSE_COMMAND_V2",
          completed_at: null,
          response_body: null,
          response_status: null,
        },
      ],
      actor,
      trip,
      operation,
      query,
    ),
  ).toMatchObject({ state: "UNKNOWN" });
  expect(() =>
    projectLedgerOperation(
      [{ ...row, idempotency_key: "another-key" }],
      actor,
      trip,
      operation,
      query,
    ),
  ).toThrow("RESULT_MISMATCH");
  expect(() =>
    projectLedgerOperation(
      [{ ...row, actor_user_id: randomUUID() }],
      actor,
      trip,
      operation,
      query,
    ),
  ).toThrow("RESULT_MISMATCH");
});

it("never emits a continuation state for an unauthorized exact-key request", async () => {
  const request = new Request(
    `https://dev.test/v2/trips/${trip}/ledger/operations/${operation}?kind=EXPENSE&exactKey=1`,
  );
  const read = vi.fn();
  const response = await ledgerOperationReadBoundary(request, actor, {
    canReadTrip: async () => false,
    bootstrapLedger: vi.fn(),
    readLedgerOperation: read,
  });
  expect(response.status).toBe(403);
  expect(read).not.toHaveBeenCalled();
});

it("enables exact Expense resolution lookup only with the target Expense and original key", async () => {
  const targetId = randomUUID();
  const query = { kind: "EXPENSE_RESOLUTION", exactKey: "1", targetId } as const;
  expect(ledgerOperationQuerySchema.parse(query)).toEqual(query);
  expect(
    ledgerOperationQuerySchema.safeParse({ kind: query.kind, exactKey: "1" }).success,
  ).toBe(false);
  const filter: [string, unknown][] = [];
  const q = {
    select: () => q,
    eq: (field: string, value: unknown) => {
      filter.push([field, value]);
      return q;
    },
    in: () => q,
    limit: async () => ({ data: [], error: null }),
  };
  const service = { from: () => q } as unknown as SupabaseClient;
  const rows = await readLedgerOperationJournal(service, actor, trip, operation, query);
  expect(filter).toEqual([
    ["actor_user_id", actor],
    ["journey_id", trip],
    ["idempotency_key", operation],
  ]);
  expect(projectLedgerOperation(rows, actor, trip, operation, query).state).toBe(
    "NO_COMMITTED_RESULT",
  );
  const pending = {
    ...row,
    command_type: "RESOLVE_EXPENSE_CHAIN_V2",
    completed_at: null,
    response_status: null,
    response_body: null,
  };
  expect(projectLedgerOperation([pending], actor, trip, operation, query).state).toBe(
    "UNKNOWN",
  );
  expect(() =>
    projectLedgerOperation(
      [{ ...pending, idempotency_key: randomUUID() }],
      actor,
      trip,
      operation,
      query,
    ),
  ).toThrow("RESULT_MISMATCH");
});

it.each(["original", "resolution", "truncated registry", "unrelated hold"] as const)(
  "protects retained Ledger evidence through the real operation read boundary (%s)",
  async (scenario) => {
    const expenseId = randomUUID();
    const resolutionKey = randomUUID();
    const personId = randomUUID();
    const date = "2026-11-16T00:00:00Z";
    const canonical = {
      id: expenseId,
      journeyId: trip,
      creatorMemberId: personId,
      payerMemberId: personId,
      title: "Expense",
      description: null,
      category: "food",
      occurredAt: date,
      original: { minor: 1200, currency: "NZD", scale: 2 },
      businessStatus: "RATE_REQUIRED",
      revision: 2,
      deletedAt: null,
      createdAt: date,
      updatedAt: date,
      participants: [
        {
          memberId: personId,
          displayNameSnapshot: "Original synthetic name",
          householdIdSnapshot: null,
        },
      ],
      splits: [],
      valuation: null,
      paymentRecords: [],
      auditEvents: [],
    };
    const operationReceipt = {
      operationId: operation,
      commandId: operation,
      idempotencyKey: operation,
      expenseId,
      commandType: "UPDATE",
      intentSequence: 1,
      disposition: "KEPT_SERVER",
      canonicalRevision: 2,
    };
    const original = {
      ...row,
      command_type: "EXPENSE_COMMAND_V2",
      response_status: 409,
      response_body: { error: { expenseId, commandId: operation } },
    };
    let lookupIds: unknown;
    const held =
      scenario === "original" ? row.id : scenario === "resolution" ? resolutionKey : null;
    const service = {
      from: (table: string) => {
        const q = {
          select: () => q,
          eq: () => q,
          in: (field: string, ids: unknown) => {
            if (field === "receipt_id") lookupIds = ids;
            return q;
          },
          limit: async () => ({
            data: table === "ledger_changes" ? [{ sequence: 70 }] : [original],
            error: null,
          }),
          maybeSingle: async () => ({
            data:
              table === "expense_conflict_outcomes_v2"
                ? {
                    resolution_key_id: resolutionKey,
                    lifecycle: "RESOLVED",
                    resulting_revision: 2,
                    operation_receipt: operationReceipt,
                  }
                : {
                    journey_id: trip,
                    response_status: 200,
                    response_body: { canonical },
                  },
            error: null,
          }),
          then: (done: (value: unknown) => unknown) =>
            Promise.resolve(
              done({
                data: held ? [{ receipt_id: held }] : [],
                count: scenario === "truncated registry" ? 1 : Number(Boolean(held)),
                error: null,
              }),
            ),
        };
        return q;
      },
    } as unknown as SupabaseClient;
    const request = new Request(
      `https://dev.test/v2/trips/${trip}/ledger/operations/${operation}?kind=EXPENSE&targetId=${expenseId}&exactKey=1`,
    );
    const response = await ledgerOperationReadBoundary(request, actor, {
      canReadTrip: async () => true,
      bootstrapLedger: vi.fn(
        async () =>
          ({
            journey: { id: trip },
            actor: { userId: actor, capabilities: { canRead: true } },
          }) as never,
      ),
      readLedgerOperation: async (account, journey, key, query) =>
        projectLedgerOperation(
          await readLedgerOperationJournal(service, account, journey, key, query),
          account,
          journey,
          key,
          query,
        ),
    });
    expect(lookupIds).toEqual([row.id, resolutionKey]);
    const body = await response.json();
    if (scenario === "unrelated hold") {
      expect(response.status).toBe(200);
      expect(body).toMatchObject({
        state: "CONFIRMED",
        requestDigest: digest,
        receipt: { receipt: operationReceipt },
      });
    } else {
      expect(response.status).toBe(scenario === "truncated registry" ? 503 : 409);
      expect(body).toEqual({
        error: {
          code:
            scenario === "truncated registry"
              ? "CAPABILITY_UNAVAILABLE"
              : "LEDGER_RECEIPT_RESTRICTED",
          message:
            scenario === "truncated registry"
              ? "CAPABILITY_UNAVAILABLE"
              : "LEDGER_RECEIPT_RESTRICTED",
        },
      });
    }
  },
);

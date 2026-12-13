import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import {
  ledgerBetaReadBoundary,
  ledgerHistoryPageSchema,
  isLedgerBetaReadPath,
} from "./ledgerBetaRead";
import type { LedgerBootstrapResponse } from "../../src/data/api/ledgerReadContracts";
const trip = randomUUID(),
  actor = randomUUID(),
  id = randomUUID(),
  member = randomUUID();
const expense = {
  id,
  journeyId: trip,
  creatorMemberId: member,
  payerMemberId: member,
  title: "Retained",
  description: "Original",
  category: "food",
  occurredAt: "2026-11-01T00:00:00Z",
  original: { minor: 100, currency: "NZD", scale: 2 },
  businessStatus: "DRAFT",
  settlementParticipation: "INCLUDED",
  revision: 1,
  deletedAt: null,
  createdAt: "2026-11-01T00:00:00Z",
  updatedAt: "2026-11-01T00:00:00Z",
  participants: [],
  splits: [],
  valuation: null,
  paymentRecords: [],
  auditEvents: [],
};
function fixture(settlements: NonNullable<LedgerBootstrapResponse["settlements"]> = []) {
  const data = {
    journey: {
      id: trip,
      title: "Trip",
      startDate: null,
      endDate: null,
      settlementCurrency: "NZD",
      settlementScale: 2,
      valuationPolicy: "REFERENCE_RATE",
      updatedAt: "2026-11-01T00:00:00Z",
    },
    members: [],
    households: [],
    expenses: [expense, { ...expense, id: randomUUID() }],
    corrections: [],
    settlements,
    personalPayments: [],
    actor: {
      userId: actor,
      memberId: member,
      role: "owner",
      capabilities: {
        canRead: true,
        canCreateExpense: true,
        canEditOwnExpense: true,
        canCorrectAnyExpense: true,
        canSuggestCorrection: true,
        canResolveOwnExpenseConflict: true,
      },
    },
    cursor: null,
    serverTime: "2026-11-01T00:00:00Z",
  };
  return {
    data,
    gateway: {
      canReadTrip: vi.fn().mockResolvedValue(true),
      bootstrapLedger: vi.fn().mockImplementation(async () => data),
    },
  };
}
const request = (resource: string) =>
  new Request(`https://local.test/v2/trips/${trip}/${resource}`);
it("honors includeDeleted and binds Expense pagination to actor/filter/current authorized facts", async () => {
  const f = fixture();
  Object.assign(f.data.expenses[1], {
    businessStatus: "DELETED",
    deletedAt: "2026-11-02T00:00:00Z",
  });
  const normal = await ledgerBetaReadBoundary(request("expenses"), actor, f.gateway);
  expect((await normal.json()).expenses).toHaveLength(1);
  const first = await ledgerBetaReadBoundary(
    request("expenses?includeDeleted=true&limit=1"),
    actor,
    f.gateway,
  );
  const page = await first.json();
  expect(page.expenses).toHaveLength(1);
  expect(page.nextCursor).toBeTruthy();
  expect(
    (
      await ledgerBetaReadBoundary(
        request("expenses?includeDeleted=false&limit=1&cursor=" + page.nextCursor),
        actor,
        f.gateway,
      )
    ).status,
  ).toBe(409);
  expect(
    (await ledgerBetaReadBoundary(request("expenses?includeDeleted=1"), actor, f.gateway))
      .status,
  ).toBe(400);
  expect(
    (await ledgerBetaReadBoundary(request("expenses?from=2026-02-30"), actor, f.gateway))
      .status,
  ).toBe(400);
  expect(
    (await ledgerBetaReadBoundary(request("expenses?unknown=true"), actor, f.gateway))
      .status,
  ).toBe(400);
  expect(
    isLedgerBetaReadPath(
      `/v2/trips/${trip}/expenses`,
      new URLSearchParams("category=food"),
    ),
  ).toBe(false);
  expect(
    isLedgerBetaReadPath(
      `/v2/trips/${trip}/expenses`,
      new URLSearchParams("unknown=true"),
    ),
  ).toBe(true);
});
it("projects public Settlement and keeps native audit and cursor behavior", async () => {
  const settlement = randomUUID(),
    event = {
      id: randomUUID(),
      eventType: "FINALIZED" as const,
      actorUserId: actor,
      actorMemberId: member,
      reason: "Synthetic Settlement audit note",
      transferId: null,
      paymentId: null,
      dischargeId: null,
      authority: null,
      revision: 1,
      createdAt: "2026-11-01T00:00:00Z",
    };
  const peerAccountId = randomUUID();
  const confirmerAccountId = randomUUID();
  const transferId = randomUUID();
  const evidenceAssetId = randomUUID();
  const money = { minor: 1200, currency: "NZD", scale: 2 };
  const zero = { ...money, minor: 0 };
  const payment = {
    id: randomUUID(), transferId, status: "CONFIRMED" as const,
    payment: money, assertedDischarge: money, repaymentValuation: {
      id: randomUUID(), decimalRate: "1.000000000000000001", source: "MANUAL_AGREED" as const,
      sourceLabel: "Synthetic private rate label", effectiveAt: event.createdAt, reason: "Synthetic rate reason",
    }, feeTreatment: null,
    reportedByUserId: peerAccountId, reportedByMemberId: member,
    reportingAuthority: "PAYER" as const, reportingReason: "Synthetic reporting reason",
    paidAt: event.createdAt, evidenceAssetId, notes: "Synthetic payment note",
    supersedesPaymentId: null, revision: 1, createdAt: event.createdAt,
    syncStatus: "SYNCED" as const, discharge: {
      id: randomUUID(), amount: money, confirmationAuthority: "RECIPIENT" as const,
      confirmedByUserId: confirmerAccountId, confirmedByMemberId: member,
      reason: "Synthetic confirmation reason", confirmedAt: event.createdAt,
    },
  };
  const f = fixture([
    {
      id: settlement,
      journeyId: trip,
      status: "SETTLED",
      throughTimestamp: event.createdAt,
      settlementCurrency: "NZD",
      settlementScale: 2,
      settingsRevision: 1,
      algorithmVersion: "ledger-settlement-greedy-v1",
      inputDigest: "a".repeat(64),
      revision: 1,
      finalizedBy: actor,
      finalizedAt: event.createdAt,
      inputs: [],
      balances: [],
      transfers: [{
        id: transferId, fromMemberId: member, toMemberId: randomUUID(), amount: money,
        confirmedDischarge: money, confirmedRemaining: zero, awaitingAmount: zero,
        availableToReport: zero, status: "SETTLED", revision: 1,
        payments: [payment, { ...payment, id: randomUUID(), supersedesPaymentId: payment.id, revision: 2 }],
      }],
      auditEvents: [event],
    },
  ]);
  for (const route of [
    "settlements", `settlements/${settlement}`, `settlements/${settlement}/history`,
    `settlements/${settlement}/payments`, `ledger/export?scope=SETTLEMENT&targetId=${settlement}&format=JSON`,
  ]) {
    const response = await ledgerBetaReadBoundary(request(route), actor, f.gateway, true);
    expect(response.status).toBe(200);
    const body = JSON.stringify(await response.json());
    expect(body).not.toContain("Synthetic payment note");
    expect(body).not.toContain(peerAccountId);
    expect(body).not.toContain(evidenceAssetId);
    expect(body).toContain(payment.id);
    expect(body).toContain("1200");
    expect(body).toContain("1.000000000000000001");
    expect(body).not.toContain(confirmerAccountId);
    expect(body).not.toContain("Synthetic confirmation reason");
    expect(body).not.toContain("Synthetic rate reason");
    expect(body).not.toContain("Synthetic private rate label");
  }
  const audit = await ledgerBetaReadBoundary(
    request(`ledger/history?targetKind=SETTLEMENT&targetId=${settlement}`), actor, f.gateway, true);
  expect(audit.status).toBe(200);
  const publicAudit = (await audit.json()).events[0];
  expect(publicAudit).toMatchObject({ actorMemberId: member, eventType: event.eventType });
  expect(publicAudit).not.toHaveProperty("actorUserId");
  expect(publicAudit).not.toHaveProperty("reason");
  const childId = randomUUID();
  f.data.settlements.push({
    ...f.data.settlements[0],
    id: childId,
    kind: "ADJUSTMENT",
    rootSettlementId: settlement,
    finalizedAt: "2026-11-02T00:00:00Z",
  });
  const lineage = `settlements/${childId}/history?limit=1`;
  const rootPage = await ledgerBetaReadBoundary(request(lineage), actor, f.gateway, true);
  expect(rootPage.status).toBe(200);
  const rootBody = await rootPage.json();
  expect(rootBody).toMatchObject({
    requestedSettlementId: childId, rootSettlementId: settlement, items: [{ id: settlement }],
  });
  const childPage = await ledgerBetaReadBoundary(
    request(lineage + "&cursor=" + rootBody.nextCursor), actor, f.gateway, true,
  );
  expect(childPage.status).toBe(200);
  expect(await childPage.json()).toMatchObject({
    requestedSettlementId: childId, rootSettlementId: settlement, items: [{ id: childId }],
  });
  const privateDetail = await ledgerBetaReadBoundary(request(`settlements/${settlement}`), actor, f.gateway);
  expect((await privateDetail.json()).transfers[0].payments[0]).toEqual(payment);
  const paymentPage = `settlements/${settlement}/payments?limit=1`;
  const first = await ledgerBetaReadBoundary(request(paymentPage), actor, f.gateway, true);
  const firstPage = await first.json();
  expect(first.status).toBe(200);
  expect(firstPage.nextCursor).toBeTruthy();
  payment.notes = "Updated hidden note only";
  const next = await ledgerBetaReadBoundary(request(paymentPage + "&cursor=" + firstPage.nextCursor), actor, f.gateway, true);
  expect(next.status).toBe(200);
  const nextPage = await next.json();
  expect(nextPage.snapshot).toBe(firstPage.snapshot);
  expect(nextPage.items[0].id).not.toBe(firstPage.items[0].id);
  const r = await ledgerBetaReadBoundary(
      request(`ledger/history?targetKind=SETTLEMENT&targetId=${settlement}`),
      actor,
      f.gateway,
    ),
    body = await r.json();
  expect(r.status).toBe(200);
  expect(body.targetKind).toBe("SETTLEMENT");
  expect(body.events).toEqual([event]);
  expect(body.events[0]).not.toHaveProperty("expenseId");
  expect(
    ledgerHistoryPageSchema.safeParse({ ...body, targetKind: "EXPENSE" }).success,
  ).toBe(false);
});
it("reads the complete authorized Expense and denies unknown targets", async () => {
  const f = fixture(),
    r = await ledgerBetaReadBoundary(request(`expenses/${id}`), actor, f.gateway);
  expect(r.status).toBe(200);
  expect((await r.json()).description).toBe("Original");
  expect(
    (await ledgerBetaReadBoundary(request(`expenses/${randomUUID()}`), actor, f.gateway))
      .status,
  ).toBe(404);
  f.gateway.canReadTrip.mockResolvedValue(false);
  expect(
    (await ledgerBetaReadBoundary(request(`expenses/${id}`), actor, f.gateway)).status,
  ).toBe(403);
});
it("rejects query duplication and unknown fields before reading owning data", async () => {
  const f = fixture();
  for (const path of [
    `expenses/${id}?actor=forged`,
    `ledger/export?scope=EXPENSES&format=JSON&limit=1&limit=2`,
    `settlements?limit=101`,
    `ledger/export?scope=SETTLEMENT&format=JSON`,
  ])
    expect((await ledgerBetaReadBoundary(request(path), actor, f.gateway)).status).toBe(
      400,
    );
  expect(f.gateway.bootstrapLedger).not.toHaveBeenCalled();
});
it("binds an export cursor to exact actor, filters and current authorized facts", async () => {
  const f = fixture(),
    prefix = "ledger/export?scope=EXPENSES&format=JSON&limit=1",
    r = await ledgerBetaReadBoundary(request(prefix), actor, f.gateway),
    page = await r.json();
  expect(r.status).toBe(200);
  expect(page.rows).toHaveLength(1);
  expect(page.nextCursor).toBeTruthy();
  const cursor = encodeURIComponent(page.nextCursor);
  const second = await ledgerBetaReadBoundary(
    request(prefix + "&cursor=" + cursor),
    actor,
    f.gateway,
  );
  expect(second.status).toBe(200);
  expect((await second.json()).rows[0].id).not.toBe(page.rows[0].id);
  f.data.expenses[0] = { ...expense, revision: 2 };
  expect(
    (
      await ledgerBetaReadBoundary(
        request(prefix + "&cursor=" + cursor),
        actor,
        f.gateway,
      )
    ).status,
  ).toBe(409);
  expect(
    (
      await ledgerBetaReadBoundary(
        request(
          "ledger/export?scope=PERSONAL_PAYMENTS&format=JSON&limit=1&cursor=" + cursor,
        ),
        actor,
        f.gateway,
      )
    ).status,
  ).toBe(409);
});
it("produces typed empty authorized read projections and does not invent history events", async () => {
  const f = fixture();
  const list = await ledgerBetaReadBoundary(request("settlements"), actor, f.gateway);
  expect(list.status).toBe(200);
  expect((await list.json()).items).toEqual([]);
  const history = await ledgerBetaReadBoundary(
    request(`ledger/history?targetKind=EXPENSE&targetId=${id}`),
    actor,
    f.gateway,
  );
  expect(history.status).toBe(200);
  expect((await history.json()).events).toEqual([]);
  expect(
    (
      await ledgerBetaReadBoundary(
        request(`ledger/history?targetKind=SETTLEMENT&targetId=${randomUUID()}`),
        actor,
        f.gateway,
      )
    ).status,
  ).toBe(404);
});

it("reads typed Personal Payment history with exact decimal evidence and rejects mismatched scope", async () => {
  const f = fixture();
  const payment = {
    id: randomUUID(),
    journeyId: trip,
    ownerUserId: actor,
    note: "Synthetic private record note",
    referenceProvenance: { source: "Synthetic record provenance" },
    ownerMemberId: member,
    counterpartyMemberId: randomUUID(),
    direction: "PAID" as const,
    amountMinor: 100,
    currency: "NZD",
    scale: 2,
    occurredAt: "2026-11-16T00:00:00Z",
    revision: 1,
    createdAt: "2026-11-16T00:00:00Z",
    updatedAt: "2026-11-16T00:00:00Z",
    deletedAt: null,
  };
  (f.data as unknown as LedgerBootstrapResponse).personalPayments = [payment];
  const data = f.data as unknown as LedgerBootstrapResponse;
  const exportPath = "ledger/export?scope=PERSONAL_PAYMENTS&format=JSON&limit=1";
  const otherPayment = { ...payment, id: randomUUID() };
  data.personalPayments = [payment, otherPayment];
  const exportPage = async (path: string, publicProjection: boolean) => {
    const response = await ledgerBetaReadBoundary(request(path), actor, f.gateway, publicProjection);
    expect(response.status).toBe(200);
    return response.json();
  };
  const native = await exportPage(exportPath + "&targetId=" + payment.id, false);
  expect(native.rows[0]).toMatchObject({ ownerUserId: actor, note: payment.note });
  const firstExport = await exportPage(exportPath, true);
  expect(firstExport.nextCursor).toBeTruthy();
  expect(firstExport.rows[0]).toMatchObject({ amountMinor: 100, ownerMemberId: member });
  expect(firstExport.rows[0]).not.toHaveProperty("ownerUserId");
  expect(firstExport.rows[0]).not.toHaveProperty("note");
  expect(firstExport.rows[0]).not.toHaveProperty("referenceProvenance");
  data.personalPayments = [{ ...payment, note: "Changed hidden record note" }, otherPayment];
  const secondExport = await exportPage(exportPath + "&cursor=" + firstExport.nextCursor, true);
  expect(secondExport.snapshot).toBe(firstExport.snapshot);
  expect(secondExport.rows[0].id).not.toBe(firstExport.rows[0].id);
  const op = randomUUID();
  const snapshot =
    JSON.stringify({
      id: payment.id,
      journey_id: trip,
      revision: 1,
      last_operation_id: op,
      owner_user_id: actor,
      note: "Synthetic private evidence",
      reference_provenance: { trace: "Synthetic internal provenance" },
    }).slice(0, -1) + ',"amount_minor":9007199254740993,"reference_rate_decimal":1.123456789012345678}';
  const event = {
    id: randomUUID(),
    recordId: payment.id,
    journeyId: trip,
    priorRevision: null,
    revision: 1,
    eventType: "CREATED",
    actorUserId: actor,
    actorMemberId: member,
    operationId: op,
    reason: "Synthetic audit reason",
    changedFields: ["amount"],
    recordSnapshotJson: snapshot,
    createdAt: "2026-11-16T00:00:00Z",
  };
  const reader = vi.fn().mockResolvedValue([event]);
  const gateway = { ...f.gateway, readPersonalPaymentAudit: reader };
  const path = `ledger/history?targetKind=PERSONAL_PAYMENT&targetId=${payment.id}`;
  const result = await ledgerBetaReadBoundary(request(path), actor, gateway);
  expect(result.status).toBe(200);
  const body = await result.json();
  expect(body.events).toEqual([event]);
  expect(body.events[0].recordSnapshotJson).toContain("1.123456789012345678");
  expect(body.events[0]).not.toHaveProperty("expenseId");
  const publicRead = async (query: string) => {
    const response = await ledgerBetaReadBoundary(request(query), actor, gateway, true);
    expect(response.status).toBe(200);
    return response.json();
  };
  const nextOperation = randomUUID();
  const secondEvent = {
    ...event,
    id: randomUUID(),
    priorRevision: 1,
    revision: 2,
    eventType: "UPDATED",
    operationId: nextOperation,
    recordSnapshotJson: snapshot
      .replace('"revision":1', '"revision":2')
      .replace(op, nextOperation),
    createdAt: "2026-11-17T00:00:00Z",
  };
  reader.mockResolvedValue([event, secondEvent]);
  const first = await publicRead(path + "&limit=1");
  expect(first.nextCursor).toBeTruthy();
  expect(first.events[0]).toMatchObject({
    actorMemberId: member,
    operationId: op,
    revision: 1,
    reason: null,
  });
  expect(first.events[0]).not.toHaveProperty("actorUserId");
  expect(first.events[0].recordSnapshotJson).toContain("9007199254740993");
  expect(first.events[0].recordSnapshotJson).toContain("1.123456789012345678");
  expect(JSON.parse(first.events[0].recordSnapshotJson)).toMatchObject({
    id: payment.id, journey_id: trip, revision: 1, last_operation_id: op,
  });
  expect(first.events[0].recordSnapshotJson).not.toContain("Synthetic");
  expect(first.events[0].recordSnapshotJson).not.toContain(actor);
  reader.mockResolvedValue([{
    ...event,
    actorUserId: randomUUID(),
    reason: "Changed hidden reason",
    recordSnapshotJson: snapshot.replace("Synthetic private evidence", "Changed hidden note"),
  }, secondEvent]);
  const second = await publicRead(path + "&limit=1&cursor=" + first.nextCursor);
  expect(second.snapshot).toBe(first.snapshot);
  expect(second.events[0].operationId).toBe(nextOperation);
  expect(reader).toHaveBeenCalledWith(actor, trip, payment.id);
  reader.mockResolvedValue([{ ...event, journeyId: randomUUID() }]);
  expect((await ledgerBetaReadBoundary(request(path), actor, gateway)).status).toBe(503);
  reader.mockClear();
  expect(
    (
      await ledgerBetaReadBoundary(
        request(path.replace(payment.id, randomUUID())),
        actor,
        gateway,
      )
    ).status,
  ).toBe(404);
  expect(reader).not.toHaveBeenCalled();
  f.gateway.canReadTrip.mockResolvedValue(false);
  expect((await ledgerBetaReadBoundary(request(path), actor, gateway)).status).toBe(403);
  expect(reader).not.toHaveBeenCalled();
});

it("scopes payment text and internal audit actor IDs to the internal ledger view", async () => {
  const f = fixture();
  const event = {
    id: randomUUID(),
    expenseId: id,
    actorUserId: actor,
    actorMemberId: member,
    eventType: "PAYMENT_RECORD_ADDED",
    reason: "Synthetic payment note",
    changedGroups: ["EVIDENCE"],
    revision: 1,
    createdAt: expense.occurredAt,
  };
  const payment = {
    id: randomUUID(),
    auditEvent: event,
    instrumentLabel: "Synthetic instrument label",
    authorization: null,
    posted: expense.original,
    postedAt: expense.occurredAt,
    fee: null,
    notes: "Synthetic payment note",
    supersedesPaymentRecordId: null,
  };
  f.data.expenses[0] = { ...expense };
  Object.assign(f.data.expenses[0], { paymentRecords: [payment], auditEvents: [event] });

  const publicRead = async (path: string) => {
    const response = await ledgerBetaReadBoundary(request(path), actor, f.gateway, true);
    expect(response.status).toBe(200);
    return response.json();
  };
  const detail = await publicRead(`expenses/${id}`);
  const projectedEvent = { ...event, actorUserId: null, reason: null };
  expect(detail.paymentRecords).toEqual([
    { ...payment, instrumentLabel: null, notes: null, auditEvent: projectedEvent },
  ]);
  const history = await publicRead(`ledger/history?targetKind=EXPENSE&targetId=${id}`);
  expect(history.events).toEqual([projectedEvent]);
  const path = "ledger/export?scope=EXPENSES&format=JSON&limit=1";
  const first = await publicRead(path);
  expect(first.nextCursor).toBeTruthy();
  const exactExport = await publicRead(path + "&targetId=" + id);
  expect(exactExport.rows[0].auditEvents).toEqual([projectedEvent]);
  const internal = await ledgerBetaReadBoundary(request(`expenses/${id}`), actor, f.gateway);
  expect((await internal.json()).paymentRecords).toEqual([payment]);
  payment.notes = "Changed private note after page one";
  event.actorUserId = randomUUID();
  event.reason = payment.notes;
  const second = await publicRead(path + "&cursor=" + first.nextCursor);
  expect(second.snapshot).toEqual(first.snapshot);
  expect(second.rows).toHaveLength(1);
  expect(second.rows[0].id).not.toBe(first.rows[0].id);
  expect(detail.original).toEqual(expense.original);
});

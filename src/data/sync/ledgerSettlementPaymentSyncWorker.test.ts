import { describe, expect, it, vi } from "vitest";

import { createLedgerSettlementPaymentSyncWorker } from "./ledgerSettlementPaymentSyncWorker";
import { advanceAccountGeneration } from "@/data/auth/accountGeneration";
import { ApiClientError } from "@/data/api/client";
import { SyncConflictError } from "./syncEngine";

const operation = {
  id: "operation-1",
  ownerUserId: "user-a",
  tripId: "10000000-0000-4000-8000-000000000001",
  entityType: "ledger_settlement_payment",
  entityId: "73000000-0000-4000-8000-000000000001",
  operationType: "LEDGER_RECORD_TRANSFER_PAYMENT",
  idempotencyKey: "idempotency-1",
  baseVersion: 1,
  payloadJson: JSON.stringify({
    transferId: "72000000-0000-4000-8000-000000000001",
    localId: "73000000-0000-4000-8000-000000000001",
    baseTransferRevision: 1,
  }),
  status: "PENDING" as const,
  attemptCount: 0,
  nextAttemptAt: null,
  createdAt: "2026-09-12T00:00:00.000Z",
  updatedAt: "2026-09-12T00:00:00.000Z",
};

const activeAccount = async () => operation.ownerUserId;

describe("Settlement Payment sync worker", () => {
  it("does not replay stale queued Payment mutations for an immutable Replay", async () => {
    const recordPayment = vi.fn();
    await expect(
      createLedgerSettlementPaymentSyncWorker(
        { applyPaymentMutation: vi.fn() } as never,
        { recordPayment } as never,
      activeAccount,
      ).push({
        ...operation,
        tripId: "ec3ae448-3fa5-84a9-a986-655a243cf3ad",
      }),
    ).rejects.toThrow("immutable read-only fixture");
    expect(recordPayment).not.toHaveBeenCalled();
  });

  it("reuses the durable operation identity and reconciles the canonical aggregate", async () => {
    const applyPaymentMutation = vi.fn();
    const recordPayment = vi.fn(async () => ({ entity: { id: "settlement", journeyId: operation.tripId } }));
    const worker = createLedgerSettlementPaymentSyncWorker(
      { applyPaymentMutation } as never,
      { recordPayment } as never,
      activeAccount,
    );

    await worker.push(operation);
    await worker.push(operation);

    expect(recordPayment).toHaveBeenCalledTimes(2);
    expect(recordPayment).toHaveBeenLastCalledWith(
      operation.tripId,
      "72000000-0000-4000-8000-000000000001",
      expect.objectContaining({ localId: operation.entityId }),
      operation.idempotencyKey,
      expect.objectContaining({ accountId: operation.ownerUserId, tripId: operation.tripId }),
    );
    expect(applyPaymentMutation).toHaveBeenCalledTimes(2);
  });

  it("keeps Received as a separate queued command", async () => {
    const applyPaymentMutation = vi.fn();
    const actOnPayment = vi.fn(async () => ({ entity: { id: "settlement", journeyId: operation.tripId } }));
    const worker = createLedgerSettlementPaymentSyncWorker(
      { applyPaymentMutation } as never,
      { actOnPayment } as never,
      activeAccount,
    );
    await worker.push({
      ...operation,
      operationType: "LEDGER_CONFIRM_TRANSFER_PAYMENT",
      payloadJson: JSON.stringify({
        basePaymentRevision: 1,
        authority: "RECIPIENT",
        reason: null,
      }),
    });

    expect(actOnPayment).toHaveBeenCalledWith(
      operation.tripId,
      operation.entityId,
      "confirm",
      expect.objectContaining({ authority: "RECIPIENT" }),
      operation.idempotencyKey,
      expect.objectContaining({ accountId: operation.ownerUserId, tripId: operation.tripId }),
    );
    expect(applyPaymentMutation).toHaveBeenCalledOnce();
  });

  it("replays durable Adjustment identity and makes a stale head terminal", async () => {
    const applyPaymentMutation = vi.fn();
    const finalizeAdjustment = vi.fn(async () => ({ entity: { id: "adjustment", journeyId: operation.tripId } }));
    const worker = createLedgerSettlementPaymentSyncWorker(
      { applyPaymentMutation } as never,
      { finalizeAdjustment } as never,
      activeAccount,
    );
    const adjustment = {
      ...operation,
      entityType: "ledger_settlement_adjustment",
      entityId: "70000000-0000-4000-8000-000000000001",
      operationType: "LEDGER_FINALIZE_SETTLEMENT_ADJUSTMENT",
      payloadJson: JSON.stringify({
        rootSettlementId: "70000000-0000-4000-8000-000000000001",
        expectedHeadId: null,
        inputDigest: "a".repeat(64),
        reason: "Corrected expense",
        allowZeroTransfer: false,
      }),
    };

    await worker.push(adjustment);
    expect(finalizeAdjustment).toHaveBeenCalledWith(
      operation.tripId,
      adjustment.entityId,
      expect.objectContaining({ reason: "Corrected expense" }),
      operation.idempotencyKey,
      expect.objectContaining({ accountId: operation.ownerUserId, tripId: operation.tripId }),
    );
    finalizeAdjustment.mockRejectedValueOnce(
      new ApiClientError("stale", "http", 409, "SETTLEMENT_INPUT_STALE") as never,
    );
    await expect(worker.push(adjustment)).rejects.toBeInstanceOf(SyncConflictError);
  });
});


it.each(["account changed", "other Trip"] as const)(
  "declines the late response and makes no local projection write when %s",
  async (outcome) => {
    const applyPaymentMutation = vi.fn();
    const recordPayment = vi.fn(async () => {
      if (outcome === "account changed") advanceAccountGeneration();
      return { entity: { id: "settlement", journeyId: outcome === "other Trip" ? "other" : operation.tripId } };
    });
    await expect(createLedgerSettlementPaymentSyncWorker(
      { applyPaymentMutation } as never,
      { recordPayment } as never,
      activeAccount,
    ).push(operation)).rejects.toThrow();
    expect(applyPaymentMutation).not.toHaveBeenCalled();
  },
);

it("rejects a foreign Account operation before starting network work", async () => {
  const recordPayment = vi.fn();
  await expect(createLedgerSettlementPaymentSyncWorker(
    { applyPaymentMutation: vi.fn() } as never,
    { recordPayment } as never,
    async () => "different-account",
  ).push(operation)).rejects.toThrow("belongs to another Account");
  expect(recordPayment).not.toHaveBeenCalled();
});

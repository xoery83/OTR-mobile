import type { createLedgerSettlementRepository } from "@/data/repositories/ledgerSettlementRepository";
import { assertAccountRequestContext, captureAccountRequestContext } from "@/data/auth/accountRequestContext";
import { ApiClientError } from "@/data/api/client";
import { assertReplayFixtureWritable } from "@/data/repositories/replayFixtureGuard";

import type { SyncOperation } from "./syncOperationRepository";
import { SyncConflictError, type SyncWorker } from "./syncEngine";
import { createLedgerSettlementTransport } from "./ledgerSettlementTransport";

type Repository = ReturnType<typeof createLedgerSettlementRepository>;
type Transport = ReturnType<typeof createLedgerSettlementTransport>;

export function createLedgerSettlementPaymentSyncWorker(
  repository: Repository,
  transport: Transport,
  getActiveUserId: () => Promise<string>,
): SyncWorker {
  return {
    async push(operation: SyncOperation) {
      if (operation.tripId) assertReplayFixtureWritable(operation.tripId);
      if (
        !operation.tripId ||
        !["ledger_settlement_payment", "ledger_settlement_adjustment"].includes(
          operation.entityType,
        )
      )
        throw new Error("Settlement Payment worker received an unsupported operation.");
      const scope = await captureAccountRequestContext(operation.tripId, getActiveUserId);
      if (scope.accountId !== operation.ownerUserId)
        throw new Error("Settlement operation belongs to another Account.");
      const payload = JSON.parse(operation.payloadJson);
      let response;
      try {
        if (operation.operationType === "LEDGER_FINALIZE_SETTLEMENT_ADJUSTMENT") {
          response = await transport.finalizeAdjustment(
            scope.tripId,
            String(payload.rootSettlementId),
            payload,
            operation.idempotencyKey,
            scope,
          );
        } else if (operation.operationType === "LEDGER_RECORD_TRANSFER_PAYMENT") {
          response = await transport.recordPayment(
            scope.tripId,
            String(payload.transferId),
            payload,
            operation.idempotencyKey,
            scope,
          );
        } else if (
          [
            "LEDGER_CONFIRM_TRANSFER_PAYMENT",
            "LEDGER_REJECT_TRANSFER_PAYMENT",
            "LEDGER_DISPUTE_TRANSFER_PAYMENT",
          ].includes(operation.operationType)
        ) {
          const action = operation.operationType
            .replace("LEDGER_", "")
            .replace("_TRANSFER_PAYMENT", "")
            .toLowerCase() as "confirm" | "reject" | "dispute";
          response = await transport.actOnPayment(
            scope.tripId,
            operation.entityId,
            action,
            payload,
            operation.idempotencyKey,
            scope,
          );
        } else if (operation.operationType === "LEDGER_CORRECT_TRANSFER_PAYMENT") {
          response = await transport.correctPayment(
            scope.tripId,
            String(payload.paymentId),
            payload,
            operation.idempotencyKey,
            scope,
          );
        } else {
          throw new Error("Settlement Payment operation is unsupported.");
        }
      } catch (error) {
        if (
          error instanceof ApiClientError &&
          ["SETTLEMENT_INPUT_STALE", "ADJUSTMENT_NOT_REQUIRED"].includes(error.code ?? "")
        ) {
          throw new SyncConflictError(error.code);
        }
        throw error;
      }
      await assertAccountRequestContext(scope, getActiveUserId);
      if (response.entity.journeyId !== scope.tripId)
        throw new Error("Settlement response does not match the original Trip.");
      await repository.applyPaymentMutation(response.entity, scope);
    },
  };
}

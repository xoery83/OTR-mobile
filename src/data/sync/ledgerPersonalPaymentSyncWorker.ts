import { CryptoDigestAlgorithm, digestStringAsync } from "expo-crypto";
import { ApiClientError } from "@/data/api/client";
import {
  assertAccountRequestContext,
  captureAccountRequestContext,
  withAccountApplyGate,
  type AccountRequestContext,
} from "@/data/auth/accountRequestContext";
import {
  createPersonalSettlementPaymentRequestSchema,
  deletePersonalSettlementPaymentRequestSchema,
  updatePersonalSettlementPaymentRequestSchema,
} from "@/data/api/ledgerSettlementContracts";
import {
  personalPaymentOperations,
  type createLedgerPersonalPaymentRepository,
  type LedgerPersonalPaymentDatabase,
} from "@/data/repositories/ledgerPersonalPaymentRepository";

import {
  SyncConflictError,
  SyncDependencyError,
  syncFailureClass,
  type SyncWorker,
} from "./syncEngine";
import type { SyncOperation } from "./syncOperationRepository";
import type { createLedgerPersonalPaymentTransport } from "./ledgerPersonalPaymentTransport";

type Repository = ReturnType<typeof createLedgerPersonalPaymentRepository>;
type Transport = ReturnType<typeof createLedgerPersonalPaymentTransport>;

export function createLedgerPersonalPaymentSyncWorker(
  repository: Repository,
  createTransport: (scope: AccountRequestContext) => Transport,
  getActiveUserId: () => Promise<string>,
  database: Pick<LedgerPersonalPaymentDatabase, "withTransactionAsync">,
): SyncWorker {
  return {
    async push(operation: SyncOperation) {
      if (
        operation.entityType !== "ledger_personal_payment" ||
        !operation.tripId ||
        !Object.values(personalPaymentOperations).includes(
          operation.operationType as (typeof personalPaymentOperations)[keyof typeof personalPaymentOperations],
        )
      )
        throw new Error("Personal Payment worker received an unsupported operation.");
      const scope = await captureAccountRequestContext(operation.tripId, getActiveUserId);
      if (scope.accountId !== operation.ownerUserId)
        throw new Error("Personal Payment belongs to another Account.");
      const assertCurrent = () => assertAccountRequestContext(scope, getActiveUserId);
      const apply = (write: () => Promise<void>) => withAccountApplyGate(() =>
        database.withTransactionAsync(async () => {
          await assertCurrent();
          await write();
          await assertCurrent();
        }),
      );
      const record = await repository.get(operation.entityId);
      await assertCurrent();
      if (!record || record.journeyId !== scope.tripId || record.ownerUserId !== scope.accountId)
        throw new Error("Personal Payment is missing from local storage.");
      await apply(() => repository.markSyncing(record.id));
      try {
        await assertCurrent();
        const transport = createTransport(scope);
        const dispatch = await repository.readDispatch(operation);
        if (!dispatch) throw new Error("Personal Payment dispatch claim changed.");
        const creating = operation.operationType === personalPaymentOperations.create;
        const updating = operation.operationType === personalPaymentOperations.update;
        const parseInput = (input: unknown) => creating
          ? createPersonalSettlementPaymentRequestSchema.parse(input)
          : updating
            ? updatePersonalSettlementPaymentRequestSchema.parse(input)
            : deletePersonalSettlementPaymentRequestSchema.parse(input);
        const originalInput = JSON.parse(operation.payloadJson) as Record<string, unknown>;
        const inputAt = (baseRevision: number | null) =>
          parseInput(creating ? originalInput : { ...originalInput, baseRevision });
        const read = async (key: string, exactKey = false) => {
          const result = await transport.readOperation(scope.tripId, record.id, key, exactKey);
          await assertCurrent();
          if (
            result.operationId !== key ||
            result.actorAccountId !== scope.accountId ||
            result.tripId !== scope.tripId ||
            (result.state === "CONFIRMED" && (
              result.receipt.record.id !== record.id ||
              result.receipt.record.journeyId !== scope.tripId ||
              result.receipt.record.ownerUserId !== scope.accountId
            ))
          ) throw new Error("Personal Payment receipt does not match the original operation.");
          return result;
        };
        const sendOriginal = async (input: unknown) => {
          await assertCurrent();
          return creating
            ? transport.create(
                scope.tripId,
                createPersonalSettlementPaymentRequestSchema.parse(input),
                operation.idempotencyKey,
              )
            : updating
              ? transport.update(
                  scope.tripId,
                  record.id,
                  updatePersonalSettlementPaymentRequestSchema.parse(input),
                  operation.idempotencyKey,
                )
              : transport.remove(
                  scope.tripId,
                  record.id,
                  deletePersonalSettlementPaymentRequestSchema.parse(input),
                  operation.idempotencyKey,
                );
        };
        let response: Awaited<ReturnType<Transport["create"]>>;
        if (dispatch.wire !== "null") {
          const result = await read(operation.idempotencyKey, dispatch.wire !== null);
          if (result.state === "CONFIRMED") {
            const input = dispatch.wire
              ? JSON.parse(dispatch.wire)
              : inputAt(result.receipt.record.revision - 1);
            const digest = await digestStringAsync(
              CryptoDigestAlgorithm.SHA256,
              JSON.stringify({ paymentId: record.id, input }),
            );
            if (digest !== result.requestDigest)
              throw new Error("Personal Payment receipt request digest does not match.");
            response = result.receipt;
          } else if (result.state === "NO_COMMITTED_RESULT" && dispatch.wire) {
            const input = parseInput(JSON.parse(dispatch.wire));
            if (JSON.stringify(input) !== dispatch.wire)
              throw new Error("Frozen Personal Payment request no longer matches the contract.");
            response = await sendOriginal(input);
          } else {
            throw new Error("Original Personal Payment result is unknown.");
          }
        } else {
          let baseRevision = operation.baseVersion;
          if (operation.dependencyOperationId) {
            if (!dispatch.predecessorKey)
              throw new SyncDependencyError(
                "Personal Payment predecessor has not completed.",
                operation.dependencyOperationId,
              );
            const predecessor = await read(dispatch.predecessorKey);
            if (predecessor.state !== "CONFIRMED")
              throw new Error("Personal Payment predecessor receipt is unavailable.");
            baseRevision = predecessor.receipt.record.revision;
          }
          if (!creating && (!baseRevision || baseRevision < 1))
            throw new SyncDependencyError(
              "Personal Payment base revision has not been confirmed.",
              operation.dependencyOperationId ?? undefined,
            );
          const input = inputAt(baseRevision);
          await apply(() => repository.bindDispatch(operation, JSON.stringify(input)));
          response = await sendOriginal(input);
        }
        if (
          response.record.id !== record.id ||
          response.record.journeyId !== scope.tripId ||
          response.record.ownerUserId !== scope.accountId ||
          response.projections?.some(
            (projection) => projection.paymentId !== record.id ||
              projection.journeyId !== scope.tripId,
          )
        )
          throw new Error("Personal Payment response does not match the original operation.");
        await apply(async () => {
          await repository.applyCanonical(response.record, operation.id);
          await repository.applyFxProjections?.(response.projections ?? []);
        });
      } catch (error) {
        const normalized = error instanceof Error ? error : new Error("Sync failed.");
        if (
          normalized instanceof ApiClientError &&
          (normalized.code === "REVISION_CONFLICT" ||
            normalized.code === "IDEMPOTENCY_CONFLICT" ||
            normalized.code === "PERSONAL_PAYMENT_IDENTITY_CONFLICT")
        ) {
          await apply(() => repository.markConflict(record.id, normalized.code));
          throw new SyncConflictError(normalized.code);
        }
        const failure = syncFailureClass(normalized);
        if (failure === "auth" || failure === "retryable" || failure === "dependency") {
          await apply(() => repository.markPending(record.id, operation.operationType));
        } else {
          await apply(() => repository.markFailed(
            record.id,
            normalized instanceof ApiClientError
              ? (normalized.code ?? `HTTP_${normalized.status ?? "ERROR"}`)
              : normalized.name,
          ));
        }
        throw normalized;
      }
    },
  };
}

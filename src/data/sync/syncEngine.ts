import { getAccountGeneration } from "@/data/auth/accountGeneration";
import type { AuthState } from "@/domain/auth/authState";
import { ApiClientError } from "@/data/api/client";

import type { SyncOperation } from "./syncOperationRepository";
import { intelligenceWakeKind } from "@/domain/intelligence/persistence";

export type SyncEngineStatus = "idle" | "paused_auth" | "syncing";

export function getSyncEngineStatus(authState: AuthState): SyncEngineStatus {
  return authState === "AUTHENTICATED_ONLINE" ? "syncing" : "paused_auth";
}

export type SyncOperationRepository = {
  listPending(): Promise<SyncOperation[]>;
  markProcessing(id: string): Promise<void>;
  markCompleted(id: string, claim?: SyncOperation): Promise<void>;
  markConflict?(id: string, error: Error, claim?: SyncOperation): Promise<void>;
  markRetryable(id: string, error: Error, nextAttemptAt: string, claim?: SyncOperation): Promise<void>;
  recoverInterrupted?(): Promise<void>;
  claim?(id: string, expected?: SyncOperation): Promise<boolean>;
  claimOperation?(operation: SyncOperation): Promise<boolean>;
  settleOperation?(
    operation: SyncOperation,
    error?: Error,
    nextAttemptAt?: string,
  ): Promise<void>;
  markFailed?(id: string, error: Error, claim?: SyncOperation): Promise<void>;
  markPending?(id: string, error?: Error, claim?: SyncOperation): Promise<void>;
  markDependencyBlocked?(id: string, dependencyOperationId?: string, reason?: string, claim?: SyncOperation): Promise<void>;
};

export type SyncWorker = {
  push(operation: SyncOperation): Promise<void>;
};

export type SyncRunResult = {
  status: SyncEngineStatus;
  processedCount: number;
};

export class SyncConflictError extends Error {}
export class SyncDependencyError extends Error {
  constructor(
    message: string,
    public readonly dependencyOperationId?: string,
  ) {
    super(message);
  }
}

export type SyncFailureCategory =
  | "NETWORK"
  | "TIMEOUT"
  | "SERVER"
  | "RATE_LIMIT"
  | "AUTH"
  | "VALIDATION"
  | "PERMISSION"
  | "CONFLICT"
  | "DEPENDENCY"
  | "RESPONSE_INVALID"
  | "UNKNOWN";

const validationCodes = new Set([
  "AMOUNT_NOT_POSITIVE",
  "INVALID_ORIGINAL_MONEY",
  "INVALID_PARTICIPANTS",
  "INVALID_PAYER",
  "INVALID_PAYLOAD",
  "PERSON_MANAGEMENT_INVALID",
  "PERSON_MANAGEMENT_NOT_FOUND",
  "INVALID_SETTLEMENT_PARTICIPATION",
  "ORIGINAL_SPLIT_MISMATCH",
  "PARTICIPANT_OUTSIDE_JOURNEY",
  "RATE_REQUIRED_HAS_VALUATION",
  "SETTLEMENT_SPLIT_MISMATCH",
  "SPLIT_PARTICIPANT_MISMATCH",
  "VALUATION_CURRENCY_MISMATCH",
  "VALUATION_ORIGINAL_MISMATCH",
  "VALUATION_REQUIRED",
]);
const permissionCodes = new Set([
  "TRIP_READ_FORBIDDEN",
  "TRIP_WRITE_FORBIDDEN",
  "PERSON_MANAGEMENT_FORBIDDEN",
]);
const conflictCodes = new Set([
  "CONFLICT_CHAIN_DRIFT",
  "UNVERIFIED_OBSERVED_BASE",
  "EXPENSE_DELETED",
  "TYPED_RESOLUTION_REQUIRED",
  "INVALID_RESTORE",
  "INVALID_CAUSAL_RECEIPT",
  "REVISION_CONFLICT",
  "IDEMPOTENCY_CONFLICT",
  "PERSONAL_PAYMENT_IDENTITY_CONFLICT",
]);
export const NORMAL_SYNC_BACKOFF_ATTEMPT_LIMIT = 6;

export function nextSyncAttemptAt(
  attempt: number,
  now = Date.now(),
  random = Math.random(),
) {
  const base =
    attempt <= NORMAL_SYNC_BACKOFF_ATTEMPT_LIMIT
      ? Math.min(30_000 * 2 ** Math.max(0, attempt - 1), 30 * 60_000)
      : Math.min(
          6 * 60 * 60_000 * 2 ** Math.floor((attempt - 7) / 3),
          7 * 24 * 60 * 60_000,
        );
  return new Date(now + Math.round(base * (0.5 + random))).toISOString();
}

export function syncFailureClass(error: Error) {
  return syncFailureDetails(error).classification;
}

export function syncFailureDetails(error: Error) {
  if (error instanceof SyncDependencyError)
    return { classification: "dependency", category: "DEPENDENCY" } as const;
  if (!(error instanceof ApiClientError))
    return { classification: "retryable", category: "UNKNOWN" } as const;
  if (error.status === 401) return { classification: "auth", category: "AUTH" } as const;
  if (error.status === 409) return { classification: "conflict", category: "CONFLICT" } as const;
  if (error.kind === "network")
    return { classification: "retryable", category: "NETWORK" } as const;
  if (error.kind === "timeout")
    return { classification: "retryable", category: "TIMEOUT" } as const;
  if (error.kind === "validation")
    return { classification: "retryable", category: "RESPONSE_INVALID" } as const;
  if (error.status === 429)
    return { classification: "retryable", category: "RATE_LIMIT" } as const;
  if (error.status !== undefined && error.status >= 500)
    return { classification: "retryable", category: "SERVER" } as const;
  if (error.code && conflictCodes.has(error.code))
    return { classification: "conflict", category: "CONFLICT" } as const;
  if (error.code && validationCodes.has(error.code))
    return { classification: "terminal", category: "VALIDATION" } as const;
  if (error.code && permissionCodes.has(error.code))
    return { classification: "terminal", category: "PERMISSION" } as const;
  return { classification: "retryable", category: "UNKNOWN" } as const;
}

const closedImportOperations = new Set([
  "LOCAL_CORE_COMMIT",
  "TRIP_COVER_LOCAL_SAVE",
  "TRIP_DESTINATIONS_LOCAL_SAVE",
  "TRIP_PERSON_CREATE",
  "TRIP_NORMAL_READBACK",
  "TRIP_METADATA_DEFERRED",
  "C_PREPARE_CONFIRMATION",
  "C_EXECUTE_EVENT_SLOT",
  "C_FINALIZE_EVENT_SLOT",
  "C_ADMIT_CAPTURE_SOURCE",
  "C_REVOKE_EVENT_SLOT",
]);
export const captureProcessingValidationKind = "CAPTURE_PROCESSING_VALIDATE";
export const captureLocalInterpretationKind = "CAPTURE_LOCAL_INTERPRET";

function claimed(operation: SyncOperation): [] | [SyncOperation] {
  return operation.claimOwner ? [operation] : [];
}

function withServerRetryDeadline(nextAttemptAt: string, error: Error): string {
  const deadline = error instanceof ApiClientError ? error.retryAfterAt : undefined;
  // SQLite compares the stored UTC timestamp as text, so its year must have four digits.
  if (deadline === undefined || !Number.isSafeInteger(deadline) ||
      deadline > Date.UTC(9999, 11, 31, 23, 59, 59, 999)) return nextAttemptAt;
  return deadline > Date.parse(nextAttemptAt) ? new Date(deadline).toISOString() : nextAttemptAt;
}

export function createSyncEngine(
  repository: SyncOperationRepository,
  worker: SyncWorker,
  calculateNextAttemptAt: (attemptCount: number, error: Error) => string =
    (attemptCount) => nextSyncAttemptAt(attemptCount),
  shouldProcess: (operation: SyncOperation) => boolean = (operation) =>
    operation.operationType !== "DOCUMENT_ORIGINAL_V21" &&
    operation.operationType !== "CORE_V2_COMMAND" &&
    operation.operationType !== "CREATE_TRIP" &&
    operation.operationType !== "UPDATE_TRIP_METADATA" &&
    operation.operationType !== "DELETE_TRIP" &&
    operation.operationType !== "TRIP_PERSON_CLOUD_CREATE" &&
    operation.operationType !== "TRIP_PERSON_MANAGE",
  localCaptureProcessing = false,
) {
  return {
    async run(authState: AuthState): Promise<SyncRunResult> {
      if (getSyncEngineStatus(authState) !== "syncing") {
        return { status: "paused_auth", processedCount: 0 };
      }

      const generation = getAccountGeneration();
      await repository.recoverInterrupted?.();

      const seen = new Set<string>();
      let processedCount = 0;
      while (true) {
        if (generation !== getAccountGeneration())
          return { status: "paused_auth", processedCount };
        const operations = (await repository.listPending()).filter(
          (operation) =>
            !closedImportOperations.has(operation.operationType) &&
            (![captureProcessingValidationKind, captureLocalInterpretationKind].includes(
              operation.operationType,
            ) ||
              (localCaptureProcessing &&
                !!repository.claimOperation &&
                !!repository.settleOperation)) &&
            (operation.operationType !== intelligenceWakeKind ||
              (!!repository.claimOperation && !!repository.settleOperation)) &&
            shouldProcess(operation) &&
            !seen.has(operation.id),
        );
        if (operations.length === 0) break;
        for (const operation of operations) {
          if (generation !== getAccountGeneration())
            return { status: "paused_auth", processedCount };
          seen.add(operation.id);
          if (!repository.claimOperation) {
            if (repository.claim) {
              if (!(await repository.claim(operation.id, operation))) continue;
            } else await repository.markProcessing(operation.id);
          }
          try {
            if (
              repository.claimOperation &&
              !(await repository.claimOperation(operation))
            )
              continue;
            if (generation !== getAccountGeneration())
              return { status: "paused_auth", processedCount };
            processedCount += 1;

            await worker.push(operation);
            if (generation !== getAccountGeneration())
              return { status: "paused_auth", processedCount };
            if (repository.settleOperation) await repository.settleOperation(operation);
            else await repository.markCompleted(operation.id, ...claimed(operation));
          } catch (error) {
            if (generation !== getAccountGeneration())
              return { status: "paused_auth", processedCount };
            const normalized = error instanceof Error ? error : new Error("Sync failed.");
            const failure = syncFailureClass(normalized);
            if (repository.settleOperation) {
              const nextAttemptAt = calculateNextAttemptAt(operation.attemptCount + 1, normalized);
              await repository.settleOperation(
                operation,
                normalized,
                failure === "retryable" ? withServerRetryDeadline(nextAttemptAt, normalized) : nextAttemptAt,
              );
              continue;
            }
            if (normalized instanceof SyncConflictError) {
              if (!repository.markConflict)
                throw new Error("Sync repository cannot store conflicts.");
              await repository.markConflict(operation.id, normalized, ...claimed(operation));
            } else if (failure === "dependency") {
              await repository.markDependencyBlocked?.(
                operation.id,
                normalized instanceof SyncDependencyError
                  ? normalized.dependencyOperationId
                  : undefined,
                normalized.message,
                ...claimed(operation),
              );
            } else if (failure === "retryable") {
              await repository.markRetryable(
                operation.id,
                normalized,
                withServerRetryDeadline(calculateNextAttemptAt(operation.attemptCount + 1, normalized), normalized),
                ...claimed(operation),
              );
            } else if (failure === "auth") {
              await repository.markPending?.(operation.id, normalized, ...claimed(operation));
              return { status: "paused_auth", processedCount };
            } else if (failure === "conflict" && repository.markConflict) {
              await repository.markConflict(operation.id, normalized, ...claimed(operation));
            } else if (repository.markFailed) {
              await repository.markFailed(operation.id, normalized, ...claimed(operation));
            } else {
              throw normalized;
            }
          }
        }
      }

      return { status: "syncing", processedCount };
    },
  };
}

import { scheduleDocumentCacheCleanup } from "./documentCache";
import { createAuthenticatedApiClient } from "@/data/api/authenticatedClient";
import { ApiClientError } from "@/data/api/client";
import {
  assertAccountRequestContext,
  captureAccountScope,
  withAccountApplyGate,
  type AccountScope,
} from "@/data/auth/accountRequestContext";
import { requireActiveUserId } from "@/data/auth/authRepository";
import { coreUuid } from "@/domain/trip/tripCoreV2";
import { canonicalCoreJson, type Json } from "@/domain/trip/tripCoreV2Json";
import {
  tripLifecycleBaseSchema,
  tripLifecycleReceiptSchema,
  tripLifecycleRequestSchema,
  type TripLifecycleReceipt,
  type TripLifecycleRequest,
} from "@/domain/trip/tripLifecycleContract";
import { createUuid } from "@/domain/localId";
import {
  revokeTripAccessWithinTransaction,
  type CoreDatabase,
} from "./tripCoreV2Repository";
import { notifyTripInvitationReadback } from "../sync/tripInvitationReadback";
import { readInitializedDatabase } from "../db/database";
import { createSyncEngine, nextSyncAttemptAt, SyncConflictError } from "../sync/syncEngine";
import { createSyncOperationRepository } from "../sync/syncOperationRepository";

const reason = "Owner confirmed deletion in Trip.XO";
const kind = "DELETE_TRIP";

export type TripDeleteStatus = "DELETED" | "PENDING" | "FAILED";

export function createTripDeleteRepository(
  database: CoreDatabase,
  account: () => Promise<string>,
  client = (scope: AccountScope) => createAuthenticatedApiClient({}, undefined, scope),
  now = () => new Date().toISOString(),
) {
  const route = (tripId: string) => `/v2/trips/${tripId}/delete`;
  async function original(scope: AccountScope, tripId: string) {
    return database.getFirstAsync<{ id: string; payload_json: string }>(
      `SELECT id,payload_json FROM sync_operations
       WHERE owner_user_id=? AND trip_id=? AND entity_type='TRIP' AND operation_type=?
         AND status IN ('PENDING','PROCESSING','RETRYABLE')
       ORDER BY created_at LIMIT 1`,
      scope.accountId,
      tripId,
      kind,
    );
  }
  async function deleted(scope: AccountScope, tripId: string) {
    return !!(await database.getFirstAsync(
      "SELECT 1 FROM trip_deletion_tombstones WHERE account_id=? AND trip_id=?",
      scope.accountId,
      tripId,
    ));
  }
  async function lookup(scope: AccountScope, request: TripLifecycleRequest) {
    try {
      return await client(scope).get(
        `/v2/trips/${request.tripId}/delete-operations/${request.operationId}`,
        tripLifecycleReceiptSchema,
      );
    } catch (error) {
      if (
        error instanceof ApiClientError &&
        error.status === 404 &&
        error.code === "OPERATION_UNKNOWN"
      )
        return null;
      throw error;
    }
  }
  async function accept(
    scope: AccountScope,
    request: TripLifecycleRequest,
    receipt: TripLifecycleReceipt,
    background: boolean,
  ) {
    if (
      receipt.actorAccountId !== scope.accountId ||
      canonicalCoreJson(receipt.request as Json) !== canonicalCoreJson(request as Json)
    )
      throw Error("TRIP_DELETE_RECEIPT_MISMATCH");
    if (!["APPLIED", "NO_CHANGE"].includes(receipt.outcome))
      throw new SyncConflictError("TRIP_DELETE_NOT_APPLIED");
    if (
      receipt.state !== "DELETED" ||
      receipt.resultMetadataRevision < request.expectedMetadataRevision ||
      (receipt.outcome === "APPLIED" &&
        receipt.resultMetadataRevision <= request.expectedMetadataRevision)
    )
      throw Error("TRIP_DELETE_RECEIPT_MISMATCH");
    const context = { ...scope, tripId: request.tripId };
    await withAccountApplyGate(
      async () => {
        await assertAccountRequestContext(scope, account);
        await database.withTransactionAsync(async () => {
          await revokeTripAccessWithinTransaction(database, context);
          await database.runAsync(
            `INSERT INTO trip_deletion_tombstones(account_id,trip_id,deleted_at)
           VALUES(?,?,?) ON CONFLICT(account_id,trip_id) DO NOTHING`,
            scope.accountId,
            request.tripId,
            receipt.committedAt,
          );
          await assertAccountRequestContext(scope, account);
        });
      },
      () => {
        notifyTripInvitationReadback(context);
        scheduleDocumentCacheCleanup(database, context);
        if (background) {
          void import("../sync/ledgerOperationalSync")
            .then(({ notifyLedgerReadCompletion }) => {
              notifyLedgerReadCompletion({
                ...scope,
                journeyIds: [request.tripId],
                discoveryChanged: true,
                accessRevoked: true,
              });
            })
            .catch(() => undefined);
        }
      },
    );
  }
  async function run(scope: AccountScope, tripId?: string) {
    const queue = createSyncOperationRepository(database, account, now);
    const engine = createSyncEngine(
      queue,
      {
        async push(operation) {
          const request = tripLifecycleRequestSchema.parse(
            JSON.parse(operation.payloadJson),
          );
          if (
            request.action !== "DELETE" ||
            request.operationId !== operation.id ||
            request.operationId !== operation.idempotencyKey ||
            request.tripId !== operation.tripId ||
            request.tripId !== operation.entityId ||
            operation.ownerUserId !== scope.accountId
          )
            throw Error("TRIP_DELETE_QUEUE_MISMATCH");
          const existing = await lookup(scope, request).catch((error) => {
            // Receipt access can fail temporarily even after the delete was accepted.
            throw Error("TRIP_DELETE_RECEIPT_UNAVAILABLE", { cause: error });
          });
          await assertAccountRequestContext(scope, account);
          if (existing) {
            await accept(scope, request, existing, tripId === undefined);
            return;
          }
          // The durable marker is written before the one authorized POST. Unknown outcomes recover by receipt.
          const fence = await withAccountApplyGate(async () => {
            await assertAccountRequestContext(scope, account);
            return database.getFirstAsync<{ id: string }>(
              `UPDATE sync_operations SET trip_delete_dispatched_at=?
             WHERE owner_user_id=? AND id=? AND operation_type=? AND trip_delete_dispatched_at IS NULL
               AND status='PROCESSING' AND claim_owner=?
             RETURNING id`,
              now(),
              scope.accountId,
              request.operationId,
              kind,
              operation.claimOwner ?? null,
            );
          });
          if (!fence) throw Error("TRIP_DELETE_OUTCOME_UNKNOWN");
          await assertAccountRequestContext(scope, account);
          let receipt;
          try {
            receipt = await client(scope).post(
              route(request.tripId),
              request,
              tripLifecycleReceiptSchema,
              { "Idempotency-Key": request.operationId },
            );
          } catch (error) {
            // A gateway rejection is terminal only when confirmed by the original owning receipt.
            const originalReceipt = await lookup(scope, request).catch(() => null);
            if (!originalReceipt)
              throw Error("TRIP_DELETE_OUTCOME_UNKNOWN", { cause: error });
            receipt = originalReceipt;
          }
          await accept(scope, request, receipt, tripId === undefined);
        },
      },
      (attempt) => nextSyncAttemptAt(attempt, Date.parse(now())),
      (operation) =>
        operation.entityType === "TRIP" &&
        operation.operationType === kind &&
        (!tripId || operation.tripId === tripId),
    );
    return engine.run("AUTHENTICATED_ONLINE");
  }
  return {
    async isPending(tripId: string) {
      coreUuid.parse(tripId);
      const scope = await captureAccountScope(account);
      const pending = await original(scope, tripId);
      await assertAccountRequestContext(scope, account);
      return !!pending;
    },
    async prepare(tripId: string) {
      coreUuid.parse(tripId);
      const scope = await captureAccountScope(account);
      const existing = await original(scope, tripId);
      let request: TripLifecycleRequest;
      if (existing) {
        request = tripLifecycleRequestSchema.parse(JSON.parse(existing.payload_json));
      } else {
        const base = await client(scope).get(route(tripId), tripLifecycleBaseSchema);
        if (
          base.actorAccountId !== scope.accountId ||
          base.tripId !== tripId ||
          !base.availableActions.includes("DELETE") ||
          base.state === "DELETED"
        )
          throw Error("TRIP_DELETE_UNAVAILABLE");
        request = {
          action: "DELETE",
          operationId: createUuid(),
          tripId,
          expectedMetadataRevision: base.metadataRevision,
          graphHash: base.graphHash,
          reason,
        };
      }
      await assertAccountRequestContext(scope, account);
      return {
        recovering: !!existing,
        async execute(): Promise<TripDeleteStatus> {
          await withAccountApplyGate(async () => {
            await assertAccountRequestContext(scope, account);
            await database.withTransactionAsync(async () => {
              if (await deleted(scope, tripId)) return;
              const pending = await original(scope, tripId);
              if (pending) {
                if (existing?.id === pending.id) {
                  // The explicit status check can poll sooner than the automatic backoff.
                  await database.runAsync(
                    `UPDATE sync_operations SET next_attempt_at=NULL
                     WHERE owner_user_id=? AND trip_id=? AND id=?
                       AND operation_type=? AND status='RETRYABLE'`,
                    scope.accountId,
                    tripId,
                    pending.id,
                    kind,
                  );
                }
              } else {
                const stamped = now();
                await database.runAsync(
                  `INSERT OR IGNORE INTO sync_operations
                    (id,trip_id,entity_type,entity_id,operation_type,idempotency_key,payload_json,
                     owner_user_id,status,attempt_count,created_at,updated_at)
                   VALUES(?,?,'TRIP',?,?,?,?,?,'PENDING',0,?,?)`,
                  request.operationId,
                  tripId,
                  tripId,
                  kind,
                  request.operationId,
                  JSON.stringify(request),
                  scope.accountId,
                  stamped,
                  stamped,
                );
              }
              await assertAccountRequestContext(scope, account);
            });
          });
          await run(scope, tripId);
          await assertAccountRequestContext(scope, account);
          const status = (await deleted(scope, tripId))
            ? "DELETED"
            : (await original(scope, tripId))
              ? "PENDING"
              : "FAILED";
          await assertAccountRequestContext(scope, account);
          return status;
        },
      };
    },
    resume: run,
  };
}

export async function readTripDeleteRepository() {
  return createTripDeleteRepository(await readInitializedDatabase(), requireActiveUserId);
}

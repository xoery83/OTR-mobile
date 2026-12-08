import {
  captureAccountRequestContext,
  assertAccountRequestContext,
  withAccountApplyGate,
  type AccountRequestContext,
} from "@/data/auth/accountRequestContext";
import { requireActiveUserId } from "@/data/auth/authRepository";
import { subscribeAccountGeneration } from "@/data/auth/accountGeneration";
import { openDatabase } from "@/data/db/database";
import { createPersonalSettlementReviewRepository } from "@/data/repositories/personalSettlementReviewRepository";
import { ApiClientError } from "@/data/api/client";

import { createPersonalSettlementReviewTransport } from "./personalSettlementReviewTransport";
import { createSyncEngine } from "./syncEngine";
import { createSyncOperationRepository } from "./syncOperationRepository";
import { readRetryDeadline } from "./readBackoff";

type ReviewRead = {
  running?: Promise<void>;
  failure?: ApiClientError;
  failures: number;
  next: number;
};

const reads = new Map<string, ReviewRead>();
subscribeAccountGeneration(() => reads.clear());

export async function refreshPersonalSettlementReview(
  journeyId: string,
  requestContext?: AccountRequestContext,
  options: { onRequest?: () => void; afterCheckpoint?: boolean } = {},
) {
  const context =
    requestContext ??
    (await captureAccountRequestContext(journeyId, requireActiveUserId));
  await assertAccountRequestContext(context, requireActiveUserId);
  if (context.tripId !== journeyId) throw Error("Settlement Review context mismatch.");
  const key = `${context.generation}:${context.accountId}:${journeyId}`;
  const state: ReviewRead = reads.get(key) ?? { failures: 0, next: 0 };
  if (state.running) {
    if (!options.afterCheckpoint) return state.running;
    // A read begun before the checkpoint cannot confirm its result.
    await state.running.catch(() => undefined);
    return refreshPersonalSettlementReview(journeyId, context, { onRequest: options.onRequest });
  }
  if (state.failure && Date.now() < state.next) throw state.failure;
  reads.set(key, state);
  state.running = readReview(context, options.onRequest)
    .then(() => { reads.delete(key); })
    .catch((error: unknown) => {
      if (error instanceof ApiClientError &&
          (error.kind === "network" || error.kind === "timeout" || error.status === 429 ||
            (error.status !== undefined && error.status >= 500))) {
        state.next = readRetryDeadline(state.failures++, error);
        state.failure = error;
      } else reads.delete(key);
      throw error;
    })
    .finally(() => { delete state.running; });
  return state.running;
}

async function readReview(context: AccountRequestContext, onRequest?: () => void) {
  const journeyId = context.tripId;
  const database = await openDatabase();
  const repository = createPersonalSettlementReviewRepository(
    database,
    async () => context.accountId,
  );
  await assertAccountRequestContext(context, requireActiveUserId);
  onRequest?.();
  const response = await createPersonalSettlementReviewTransport().read(
    journeyId,
    context,
  );
  await withAccountApplyGate(async () => {
    await assertAccountRequestContext(context, requireActiveUserId);
    await database.withTransactionAsync(async () => {
      await repository.applyRemote(journeyId, response);
      await assertAccountRequestContext(context, requireActiveUserId);
    });
  });
}

export async function runPersonalSettlementReviewSync(journeyId?: string) {
  const database = await openDatabase();
  const repository = createPersonalSettlementReviewRepository(
    database,
    requireActiveUserId,
  );
  const transport = createPersonalSettlementReviewTransport();
  return createSyncEngine(
    createSyncOperationRepository(database, requireActiveUserId),
    {
      async push(operation) {
        try {
          const response = await transport.checkpoint(
            operation.tripId!,
            operation.idempotencyKey,
            JSON.parse(operation.payloadJson),
          );
          await repository.markSynced(operation.tripId!, operation.id, response);
        } catch (error) {
          if (error instanceof ApiClientError && error.status === 409)
            await repository.markRejected(
              operation.tripId!,
              error.code ?? "STALE_REVIEW_CHECKPOINT",
              operation.id,
            );
          throw error;
        }
      },
    },
    undefined,
    (operation) =>
      operation.entityType === "settlement_review" &&
      operation.operationType === "CREATE_SETTLEMENT_REVIEW_CHECKPOINT" &&
      (!journeyId || operation.tripId === journeyId),
  ).run("AUTHENTICATED_ONLINE");
}

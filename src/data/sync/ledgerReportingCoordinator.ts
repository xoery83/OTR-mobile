import { requireActiveUserId } from "@/data/auth/authRepository";
import {
  captureAccountRequestContext,
  captureAccountScope,
  assertAccountRequestGeneration,
  type AccountScope,
  assertAccountRequestContext,
  type AccountRequestContext,
} from "@/data/auth/accountRequestContext";
import type { LedgerChangesResponse, MyLedgerPeriod } from "@/data/api/ledgerReadContracts";
import { getDefaultLedgerReadRepository } from "@/data/repositories/defaultLedgerReadRepository";
import { getDefaultLedgerReportingRepository } from "@/data/repositories/defaultLedgerReportingRepository";
import { createLedgerReadTransport } from "@/data/sync/ledgerReadTransport";
import { ApiClientError } from "@/data/api/client";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import { refreshLedgerPersonalPayments } from "./ledgerPersonalPaymentCoordinator";
import { refreshPersonalSettlementReview } from "./personalSettlementReviewCoordinator";
import type {
  ParticipationCommand,
  ParticipationResult,
} from "@/domain/trip/personParticipationCommand";

type JourneyPullResult = {
  changed: boolean;
  incomplete: boolean;
  auxiliaryErrors?: readonly unknown[];
  pullApiRequestCount: number;
  reviewOutcome: "review_success" | "review_blocked_stable" | "review_error";
};
const activePulls = new Map<string, Promise<JourneyPullResult>>();
const activeExpensePulls = new Map<string, Promise<{ changed: boolean; requestCount: number }>>();
let deniedExpenseReadGeneration = -1;
const deniedExpenseReads = new Set<string>();
const cycleTails = new Map<string, Promise<void>>();
function scopedCycle<T>(
  journeyId: string,
  task: (context: AccountRequestContext) => Promise<T>,
  requestContext?: AccountRequestContext,
) {
  const context = requestContext
    ? Promise.resolve(requestContext)
    : captureAccountRequestContext(journeyId, requireActiveUserId);
  void context.catch(() => undefined);
  const key = `${requestContext?.generation ?? getAccountGeneration()}:${journeyId}`;
  const previous = cycleTails.get(key) ?? Promise.resolve();
  const run = previous.then(async () => {
    const captured = await context;
    await assertAccountRequestContext(captured, requireActiveUserId);
    return task(captured);
  });
  const tail = run.then(
    () => undefined,
    () => undefined,
  );
  cycleTails.set(key, tail);
  void tail.then(() => {
    if (cycleTails.get(key) === tail) cycleTails.delete(key);
  });
  return run;
}

// No runtime caller/dispatcher is installed. The result barrier and its new
// refresh share the existing cycle tail, so an older in-flight read drains first.
export function reconcileTripPersonParticipationResult(
  command: ParticipationCommand,
  result: ParticipationResult,
  context: AccountRequestContext,
) {
  if (context.tripId !== command.tripId) throw new Error("Participation Trip mismatch.");
  return scopedCycle(
    command.tripId,
    async (captured) => {
      const applied = await (
        await getDefaultLedgerReadRepository()
      ).applyParticipationResult(command, result, captured);
      if (!applied) return { applied: false, refresh: "UNCHANGED" as const };
      // Network runs only after the atomic repository apply has released its gate.
      try {
        await pullJourneyLedger(command.tripId, captured);
        const certificate = await (
          await getDefaultLedgerReadRepository()
        ).getParticipationCertificate(command.tripId);
        await assertAccountRequestContext(captured, requireActiveUserId);
        return {
          applied: true,
          refresh: certificate ? ("COMPLETE" as const) : ("PENDING" as const),
        };
      } catch {
        await assertAccountRequestContext(captured, requireActiveUserId);
        return { applied: true, refresh: "PENDING" as const };
      }
    },
    context,
  );
}

export async function ensureJourneyLedgerActor(
  journeyId: string,
  requestContext?: AccountRequestContext,
) {
  const context =
    requestContext ??
    (await captureAccountRequestContext(journeyId, requireActiveUserId));
  if (context.tripId !== journeyId) throw new Error("Journey context mismatch.");
  await assertAccountRequestContext(context, requireActiveUserId);
  const repository = await getDefaultLedgerReportingRepository();
  const cached = await repository.getActorMemberId(journeyId);
  await assertAccountRequestContext(context, requireActiveUserId);
  if (cached?.memberId) return cached;
  await refreshJourneyLedgerWithStatus(journeyId, context);
  await assertAccountRequestContext(context, requireActiveUserId);
  const hydrated = await repository.getActorMemberId(journeyId);
  await assertAccountRequestContext(context, requireActiveUserId);
  return hydrated;
}

export function refreshJourneyLedger(journeyId: string) {
  return refreshJourneyLedgerWithStatus(journeyId).then((result) => result.changed);
}

export function refreshJourneyLedgerWithStatus(
  journeyId: string,
  requestContext?: AccountRequestContext,
) {
  if (requestContext) {
    if (requestContext.tripId !== journeyId) throw new Error("Journey context mismatch.");
    assertAccountRequestGeneration(requestContext);
  }
  const key = `${requestContext?.generation ?? getAccountGeneration()}:${journeyId}`;
  const active = activePulls.get(key);
  if (active) return active;
  const pull = scopedCycle(
    journeyId,
    (context) => pullJourneyLedger(journeyId, context),
    requestContext,
  ).finally(() => {
    if (activePulls.get(key) === pull) activePulls.delete(key);
  });
  activePulls.set(key, pull);
  return pull;
}

async function pullJourneyLedger(journeyId: string, context: AccountRequestContext) {
  let personalChanged = false;
  let personalError: unknown;
  let reviewError: unknown;
  let reviewOutcome: JourneyPullResult["reviewOutcome"] = "review_success";
  let pullApiRequestCount = 0;
  const countRequest = () => {
    pullApiRequestCount += 1;
  };
  try {
    personalChanged = await refreshLedgerPersonalPayments(
      journeyId,
      countRequest,
      context,
    );
  } catch (error) {
    personalError = error;
  }
  try {
    await refreshPersonalSettlementReview(journeyId, context, { onRequest: countRequest });
  } catch (error) {
    if (
      error instanceof ApiClientError &&
      error.status === 409 &&
      error.code === "SETTLEMENT_REVIEW_BLOCKED"
    ) {
      reviewOutcome = "review_blocked_stable";
    } else {
      reviewOutcome = "review_error";
      reviewError = error;
    }
  }
  const finish = (changed: boolean): JourneyPullResult => ({
    changed,
    incomplete: Boolean(personalError) || Boolean(reviewError),
    ...(personalError || reviewError
      ? {
          auxiliaryErrors: [personalError, reviewError].filter(
            (error) => error !== undefined,
          ),
        }
      : {}),
    pullApiRequestCount,
    reviewOutcome,
  });
  let readForbidden = false;
  const changed = await pullLedgerChanges(journeyId, context, countRequest, {
    onTripReadForbidden: () => {
      readForbidden = true;
      if (personalError) throw personalError;
      return false;
    },
  });
  if (!readForbidden && context.generation === getAccountGeneration() &&
      isFocusedExpenseLedgerReadDenied(journeyId)) deniedExpenseReads.delete(journeyId);
  return finish(changed || personalChanged);
}

export function isTripReadForbidden(error: unknown) {
  return error instanceof ApiClientError &&
    error.status === 403 && error.code === "TRIP_READ_FORBIDDEN";
}

export function isFocusedExpenseLedgerReadDenied(journeyId: string) {
  return deniedExpenseReadGeneration === getAccountGeneration() && deniedExpenseReads.has(journeyId);
}

function rememberLedgerReadDenial(journeyId: string, generation: number) {
  if (generation !== getAccountGeneration()) return;
  if (deniedExpenseReadGeneration !== generation) {
    deniedExpenseReadGeneration = generation;
    deniedExpenseReads.clear();
  }
  deniedExpenseReads.add(journeyId);
}

export function refreshFocusedExpenseLedger(
  journeyId: string,
  canDispatch: () => boolean,
) {
  const key = `${getAccountGeneration()}:${journeyId}`;
  const active = activeExpensePulls.get(key);
  if (active) return active;
  const pull = scopedCycle(journeyId, async (context) => {
    let requestCount = 0;
    try {
      const changed = await pullLedgerChanges(journeyId, context, () => {
        requestCount += 1;
      }, { canDispatch });
      const restoredAccess = requestCount > 0 && isFocusedExpenseLedgerReadDenied(journeyId);
      if (restoredAccess) deniedExpenseReads.delete(journeyId);
      return { changed: changed || restoredAccess, requestCount };
    } catch (error) {
      if (isTripReadForbidden(error)) rememberLedgerReadDenial(journeyId, context.generation);
      throw error;
    }
  }).finally(() => {
    if (activeExpensePulls.get(key) === pull) activeExpensePulls.delete(key);
  });
  activeExpensePulls.set(key, pull);
  return pull;
}

async function pullLedgerChanges(
  journeyId: string,
  context: AccountRequestContext,
  countRequest: () => void,
  {
    canDispatch,
    onTripReadForbidden,
  }: {
    canDispatch?: () => boolean;
    onTripReadForbidden?: () => boolean;
  } = {},
) {
  await assertAccountRequestContext(context, requireActiveUserId);
  const repository = await getDefaultLedgerReadRepository();
  const cursor = (await repository.getCursor(journeyId))?.cursor ?? null;
  if (canDispatch && !canDispatch()) return false;
  const assertRequestCurrent = canDispatch && (() => {
    if (!canDispatch()) throw new Error("Focused Expense read no longer current.");
  });
  const transport = createLedgerReadTransport();
  const rememberDenial = async () => {
    rememberLedgerReadDenial(journeyId, context.generation);
    await repository.recordReadDenial(context);
  };
  const handleDenied = async (error: unknown): Promise<boolean> => {
    await rememberDenial();
    if (onTripReadForbidden) return onTripReadForbidden();
    throw error;
  };
  const bootstrap = async () => {
    countRequest();
    try {
      const response = await (assertRequestCurrent
        ? transport.bootstrap(journeyId, context, assertRequestCurrent)
        : transport.bootstrap(journeyId, context));
      await assertAccountRequestContext(context, requireActiveUserId);
      await repository.applyBootstrap(response, context);
      return true;
    } catch (error) {
      if (isTripReadForbidden(error)) return handleDenied(error);
      throw error;
    }
  };
  if (!cursor) return bootstrap();
  let nextCursor: string | null = cursor;
  let changed = false;
  try {
    while (!canDispatch || canDispatch()) {
      countRequest();
      const response: LedgerChangesResponse = await (assertRequestCurrent
        ? transport.pull(journeyId, nextCursor, context, assertRequestCurrent)
        : transport.pull(journeyId, nextCursor, context));
      await assertAccountRequestContext(context, requireActiveUserId);
      if (response.householdShareProtocol === 1 &&
          await repository.hasUnverifiedHouseholdShares(journeyId)) {
        if (canDispatch && !canDispatch()) return changed;
        return await bootstrap();
      }
      await repository.applyChanges(journeyId, response, context, nextCursor);
      changed ||= response.changes.length > 0;
      nextCursor = response.cursor;
      if (!response.hasMore) break;
    }
  } catch (error) {
    if (isTripReadForbidden(error)) return handleDenied(error);
    if (!(error instanceof ApiClientError) || error.code !== "INVALID_CURSOR")
      throw error;
    if (!canDispatch || canDispatch()) return bootstrap();
  }
  return changed;
}

export function revalidateJourneyLedger(journeyId: string, requestContext?: AccountRequestContext) {
  if (requestContext && requestContext.tripId !== journeyId) throw new Error("Journey context mismatch.");
  return scopedCycle(journeyId, async (context) => {
    const repository = await getDefaultLedgerReadRepository();
    try {
      const response = await createLedgerReadTransport().bootstrap(journeyId, context);
      await assertAccountRequestContext(context, requireActiveUserId);
      await repository.applyBootstrap(response, context);
      if (context.generation === getAccountGeneration() &&
          isFocusedExpenseLedgerReadDenied(journeyId)) deniedExpenseReads.delete(journeyId);
      return response;
    } catch (error) {
      if (isTripReadForbidden(error)) {
        rememberLedgerReadDenial(journeyId, context.generation);
        await repository.recordReadDenial(context);
      }
      throw error;
    }
  }, requestContext);
}

const summaryReads = new Map<string, Promise<void>>();
export async function refreshMyLedger(
  period: MyLedgerPeriod,
  bounds: { from: string | null; to: string | null },
  requestContext?: AccountScope,
) {
  const context = requestContext ?? (await captureAccountScope(requireActiveUserId));
  await assertAccountRequestContext(context, requireActiveUserId);
  const key = JSON.stringify([context.accountId, context.generation, period, bounds]);
  let read = summaryReads.get(key);
  if (!read) {
    read = (async () => {
      const response = await createLedgerReadTransport().myLedger(
        period,
        bounds,
        context,
      );
      await assertAccountRequestContext(context, requireActiveUserId);
      const repository = await getDefaultLedgerReadRepository();
      await repository.cacheMyLedger(response, context);
    })().finally(() => {
      summaryReads.delete(key);
    });
    summaryReads.set(key, read);
  }
  await read;
  await assertAccountRequestContext(context, requireActiveUserId);
}

import {
  getNativeTripQaQueueActivity,
  hasNativeTripQaScope,
  isGeneralAccountCloudSyncEnabled,
  runNativeTripQaSync,
} from "./nativeTripQaScope";
import {
  runNativeTripMetadataSync,
  isTripMetadataSyncEnabled,
} from "./tripMetadataCoordinator";
import { assertAccountRequestGeneration } from "@/data/auth/accountRequestContext";
import { openDatabase } from "@/data/db/database";
import { requireActiveUserId } from "@/data/auth/authRepository";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import {
  cleanupReconstructibleLedgerData,
  enforceReceiptCacheLimit,
} from "@/data/operations/ledgerMaintenance";
import { createLedgerReceiptRepository } from "@/data/repositories/ledgerReceiptRepository";

import { runLedgerExpenseSync } from "./ledgerExpenseDemoCoordinator";
import { runLedgerReceiptSync } from "./ledgerReceiptCoordinator";
import { runLedgerReviewSync } from "./ledgerReviewCoordinator";
import { runLedgerSettlementPaymentSync } from "./ledgerSettlementPaymentCoordinator";
import { runLedgerPersonalPaymentSync } from "./ledgerPersonalPaymentCoordinator";
import { runPersonalSettlementReviewSync } from "./personalSettlementReviewCoordinator";
import { createSyncOperationRepository } from "./syncOperationRepository";
import {
  getLedgerQueueActivity,
  getTripMetadataQueueActivity,
  subscribeLedgerQueueWorkAvailable,
} from "./ledgerQueueActivity";

export type IntelligenceSchedulingAdapter = {
  resume(reason: "COLD_START" | "RECONNECT"): Promise<void>;
  run(): Promise<unknown>;
  activity(): Promise<{
    scope: "INTELLIGENCE";
    actionableNow: number;
    nextActionableAt: number | null;
  }>;
};
let intelligenceScheduling: IntelligenceSchedulingAdapter | null = null;
let tripCreateSync: (() => Promise<unknown>) | null = null;
// No startup caller. An explicitly approved composition reuses this cycle's lifecycle.
export function setTripCreateSyncRunner(runner: (() => Promise<unknown>) | null) {
  tripCreateSync = runner;
}
// Closed injection only. No provider factory, executor activation or new lifecycle owner.
export async function setIntelligenceSchedulingAdapter(
  adapter: IntelligenceSchedulingAdapter | null,
) {
  intelligenceScheduling = adapter;
  if (adapter && !hasNativeTripQaScope() && !isGeneralAccountCloudSyncEnabled()) {
    await adapter.resume("COLD_START");
    if (intelligenceScheduling === adapter) kickLedgerOperationalSync();
  }
}
async function scheduledQueueActivity() {
  if (hasNativeTripQaScope()) return { ...await getNativeTripQaQueueActivity(), readFailed: false };
  const general = isGeneralAccountCloudSyncEnabled();
  const reads: Promise<{ actionableNow: number; nextActionableAt: number | null } | null>[] = [
    getLedgerQueueActivity(),
    (async () => (await isTripMetadataSyncEnabled())
      ? getTripMetadataQueueActivity(await openDatabase(), await requireActiveUserId())
      : null)(),
  ];
  if (general) reads.push(getNativeTripQaQueueActivity());
  if (intelligenceScheduling && !general) reads.push(intelligenceScheduling.activity());

  let actionableNow = 0;
  let nextActionableAt: number | null = null;
  let readFailed = false;
  // Scheduling one queue must survive a failed read of a different queue.
  for (const read of await Promise.allSettled(reads)) {
    if (read.status === "rejected") {
      readFailed = true;
      continue;
    }
    if (!read.value) continue;
    const activity = read.value;
    actionableNow += activity.actionableNow;
    if (activity.nextActionableAt !== null)
      nextActionableAt = Math.min(nextActionableAt ?? Infinity, activity.nextActionableAt);
  }
  return { actionableNow, nextActionableAt, readFailed };
}

let running: Promise<void> | null = null;
let paused = false;
let queueTimer: ReturnType<typeof setTimeout> | null = null;
let queueDeadline: { at: number; generation: number } | null = null;
let workSignaledDuringRun = false;
let queueScheduleVersion = 0;
let readRetry: { at: number; generation: number; run(): Promise<unknown> } | null = null;

// Read retries share the queue owner's one timer; they never author queue rows.
export function scheduleOperationalReadRetry(retry: typeof readRetry) {
  readRetry = retry;
  void scheduleQueueWake();
}

export function notifyLedgerReadCompletion(event: LedgerOperationalSyncCompletion) {
  try {
    assertAccountRequestGeneration(event);
  } catch {
    return;
  }
  for (const listener of completionListeners) {
    try {
      listener(event);
    } catch {
      /* A view cannot invalidate a completed cache apply. */
    }
  }
}

function clearQueueTimer() {
  if (queueTimer) clearTimeout(queueTimer);
  queueTimer = null;
}

async function scheduleQueueWake() {
  const generation = getAccountGeneration();
  const version = ++queueScheduleVersion;
  try {
    const activity = await scheduledQueueActivity();
    if (
      paused ||
      generation !== getAccountGeneration() ||
      version !== queueScheduleVersion
    )
      return;
    const now = Date.now();
    let queueDelay =
      workSignaledDuringRun && activity.actionableNow > 0
        ? 0
        : activity.actionableNow > 0
          ? Math.min(
              60_000,
              activity.nextActionableAt === null
                ? 60_000
                : Math.max(0, activity.nextActionableAt - now),
            )
          : activity.nextActionableAt !== null
            ? Math.max(0, activity.nextActionableAt - now)
            : null;
    if (activity.readFailed && queueDeadline?.generation === generation) {
      const retainedDelay = Math.max(0, queueDeadline.at - now);
      queueDelay = queueDelay === null ? retainedDelay : Math.min(queueDelay, retainedDelay);
    }
    queueDeadline = queueDelay === null ? null : { at: now + queueDelay, generation };
    if (readRetry?.generation !== generation) readRetry = null;
    const readDelay = readRetry ? Math.max(0, readRetry.at - now) : null;
    const delay =
      queueDelay === null
        ? readDelay
        : readDelay === null
          ? queueDelay
          : Math.min(queueDelay, readDelay);
    workSignaledDuringRun = false;
    clearQueueTimer();
    if (delay === null) return;
    queueTimer = setTimeout(() => {
      queueTimer = null;
      if (paused || generation !== getAccountGeneration()) return;
      if (readRetry && readRetry.at <= Date.now()) {
        const retry = readRetry;
        readRetry = null;
        void retry.run().catch(() => undefined);
      } else void runLedgerOperationalSync().catch(() => undefined);
    }, delay);
  } catch {
    // No active account or unavailable SQLite: lifecycle recovery will retry.
  }
}

subscribeLedgerQueueWorkAvailable(() => {
  if (paused) return;
  if (running) {
    workSignaledDuringRun = true;
    return;
  }
  queueScheduleVersion += 1;
  clearQueueTimer();
  const generation = getAccountGeneration();
  queueTimer = setTimeout(() => {
    queueTimer = null;
    if (!paused && generation === getAccountGeneration())
      void runLedgerOperationalSync().catch(() => undefined);
  }, 0);
});

export type LedgerOperationalSyncOrigin = "NORMAL" | "DATA_HEALTH";
export type LedgerOperationalSyncCompletion = {
  accountId: string;
  generation: number;
  journeyIds: string[];
  discoveryChanged?: boolean;
};

export function isLedgerOperationalSyncPaused() {
  return paused;
}

const completionListeners = new Set<(event: LedgerOperationalSyncCompletion) => void>();
const kickListeners = new Set<(generation: number) => void>();

export function subscribeLedgerOperationalSyncKick(
  listener: (generation: number) => void,
) {
  kickListeners.add(listener);
  return () => {
    kickListeners.delete(listener);
  };
}

export function subscribeLedgerOperationalSyncCompletion(
  listener: (event: LedgerOperationalSyncCompletion) => void,
) {
  completionListeners.add(listener);
  return () => {
    completionListeners.delete(listener);
  };
}

export function runLedgerOperationalSync(
  input: {
    origin?: LedgerOperationalSyncOrigin;
  } = {},
) {
  if (paused) return Promise.resolve();
  if (!running) {
    queueScheduleVersion += 1;
    clearQueueTimer();
    if (queueDeadline && queueDeadline.at <= Date.now()) queueDeadline = null;
    running = runOperationalCycle(input.origin ?? "NORMAL").finally(() => {
      running = null;
      void scheduleQueueWake();
    });
  }
  return running;
}

async function runOperationalCycle(origin: LedgerOperationalSyncOrigin) {
  if (hasNativeTripQaScope()) {
    const completion = await runNativeTripQaSync({
      manualRetry: origin === "DATA_HEALTH",
    });
    if (completion) notifyLedgerReadCompletion(completion);
    return;
  }
  if (isGeneralAccountCloudSyncEnabled()) {
    const normal = await runNativeTripQaSync({ manualRetry: origin === "DATA_HEALTH" });
    if (normal) notifyLedgerReadCompletion(normal);
  }
  const completion = await captureEligibleScopes();
  // Receipt mapping commits before any dependent Expense can be selected for dispatch.
  await tripCreateSync?.().catch(() => undefined);
  await runNativeTripMetadataSync().catch(() => undefined);
  await Promise.allSettled([
    Promise.resolve().then(() => runLedgerPersonalPaymentSync()),
    runLedgerExpenseSync().then(() => runLedgerReceiptSync()),
    runLedgerSettlementPaymentSync(),
    runLedgerReviewSync(),
    runPersonalSettlementReviewSync(),
    ...(intelligenceScheduling && !isGeneralAccountCloudSyncEnabled()
      ? [intelligenceScheduling.run()]
      : []),
  ])
    .then(async () => {
      try {
        const database = await openDatabase();
        await cleanupReconstructibleLedgerData(
          database,
          new Date(Date.now() - 30 * 24 * 60 * 60_000).toISOString(),
        );
        await enforceReceiptCacheLimit(database, 250 * 1024 * 1024);
      } catch {
        // Maintenance is best-effort and must never block cached startup or sync.
      }
    })
    .then(() => undefined);
  if (origin === "DATA_HEALTH" || !completion?.journeyIds.length) return;
  for (const listener of completionListeners) listener(completion);
}

async function captureEligibleScopes(): Promise<LedgerOperationalSyncCompletion | null> {
  try {
    const [database, accountId] = await Promise.all([
      openDatabase(),
      requireActiveUserId(),
    ]);
    const timestamp = new Date().toISOString();
    const rows = await database.getAllAsync<{ journeyId: string }>(
      `SELECT DISTINCT journeyId FROM (
         SELECT operation.trip_id AS journeyId
         FROM sync_operations operation
         LEFT JOIN sync_operations dependency
           ON dependency.id = operation.dependency_operation_id
          AND dependency.owner_user_id = operation.owner_user_id
         WHERE operation.owner_user_id = ? AND operation.trip_id IS NOT NULL
           AND operation.entity_type <> 'INTELLIGENCE_CONTINUATION'
           AND operation.failure_category IS NOT 'AUTH'
           AND (
             operation.status = 'PENDING'
             OR (operation.status = 'RETRYABLE' AND (
               operation.next_attempt_at IS NULL OR operation.next_attempt_at <= ?
             ))
             OR (operation.status = 'PROCESSING'
               AND operation.lease_expires_at IS NOT NULL
               AND operation.lease_expires_at <= ?)
             OR (operation.status = 'DEPENDENCY_BLOCKED'
               AND dependency.status = 'COMPLETED'
               AND dependency.operation_type <> 'INTELLIGENCE_CONTINUATION_WAKE')
           )
         UNION
         SELECT operation.journey_id
         FROM ledger_asset_operations operation
         LEFT JOIN ledger_asset_operations dependency
           ON dependency.id = operation.dependency_operation_id
          AND dependency.owner_user_id = operation.owner_user_id
         WHERE operation.owner_user_id = ?
           AND operation.failure_category IS NOT 'AUTH'
           AND (
             operation.status = 'PENDING'
             OR (operation.status = 'RETRYABLE' AND (
               operation.next_attempt_at IS NULL OR operation.next_attempt_at <= ?
             ))
             OR (operation.status = 'PROCESSING'
               AND operation.lease_expires_at IS NOT NULL
               AND operation.lease_expires_at <= ?)
           )
         UNION
         SELECT change.journey_id
         FROM ledger_deferred_server_changes change
         JOIN ledger_actor_context actor ON actor.journey_id = change.journey_id
         WHERE actor.user_id = ?
       ) WHERE journeyId IS NOT NULL ORDER BY journeyId`,
      accountId,
      timestamp,
      timestamp,
      accountId,
      timestamp,
      timestamp,
      accountId,
    );
    return {
      accountId,
      generation: getAccountGeneration(),
      journeyIds: rows.map((row) => row.journeyId),
    };
  } catch {
    return null;
  }
}

export async function pauseLedgerOperationalSync() {
  paused = true;
  queueScheduleVersion += 1;
  clearQueueTimer();
  queueDeadline = null;
  workSignaledDuringRun = false;
  readRetry = null;
  await running;
}

export function allowLedgerOperationalSync() {
  paused = false;
  if (
    intelligenceScheduling &&
    !hasNativeTripQaScope() &&
    !isGeneralAccountCloudSyncEnabled()
  )
    void intelligenceScheduling
      .resume("RECONNECT")
      .then(() => kickLedgerOperationalSync())
      .catch(() => undefined);
}

export async function reactivateLongLivedLedgerFailures() {
  if (hasNativeTripQaScope()) return;
  const database = await openDatabase();
  await Promise.all([
    createSyncOperationRepository(
      database,
      requireActiveUserId,
    ).reactivateLongLivedFailures(),
    createLedgerReceiptRepository(
      database,
      requireActiveUserId,
    ).reactivateLongLivedFailures(),
  ]);
  if (intelligenceScheduling) await intelligenceScheduling.resume("RECONNECT");
}

export function kickLedgerOperationalSync(
  run: () => Promise<unknown> = runLedgerOperationalSync,
) {
  void run().catch(() => undefined);
  if (!paused) {
    const generation = getAccountGeneration();
    for (const listener of kickListeners) {
      try {
        listener(generation);
      } catch {
        // A polling hint must not turn a durable local write into a failure.
      }
    }
  }
}

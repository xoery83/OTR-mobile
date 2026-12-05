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
type QueueName = "ledger" | "metadata" | "trip" | "intelligence";
type QueueActivity = { actionableNow: number; nextActionableAt: number | null };

async function scheduledQueueActivities() {
  const reads: [QueueName, Promise<QueueActivity | null>][] = [];
  if (hasNativeTripQaScope()) {
    reads.push(["trip", getNativeTripQaQueueActivity()]);
  } else {
    const general = isGeneralAccountCloudSyncEnabled();
    reads.push(["ledger", getLedgerQueueActivity()]);
    reads.push(["metadata", (async () => (await isTripMetadataSyncEnabled())
      ? getTripMetadataQueueActivity(await openDatabase(), await requireActiveUserId())
      : null)()]);
    if (general) reads.push(["trip", getNativeTripQaQueueActivity()]);
    if (intelligenceScheduling && !general)
      reads.push(["intelligence", intelligenceScheduling.activity()]);
  }
  const settled = await Promise.allSettled(reads.map(([, read]) => read));
  return reads.map(([queue], index) => ({ queue, read: settled[index] }));
}

let running: Promise<void> | null = null;
let paused = false;
let online = true;
let queueTimer: ReturnType<typeof setTimeout> | null = null;
let queueDeadlines = new Map<QueueName, { at: number; generation: number }>();
let workSignaledDuringRun = false;
let deferredIdleReadGeneration: number | null = null;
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

export function setOperationalSyncOnline(next: boolean) {
  if (next === online) return;
  online = next;
  if (next) {
    // A still-running foreground discovery may deduplicate the lifecycle resume.
    workSignaledDuringRun = true;
    if (!running) void scheduleQueueWake();
    return;
  }
  queueScheduleVersion += 1;
  clearQueueTimer();
}

async function scheduleQueueWake() {
  if (paused || !online) return;
  const generation = getAccountGeneration();
  const version = ++queueScheduleVersion;
  try {
    const activities = await scheduledQueueActivities();
    if (
      paused ||
      generation !== getAccountGeneration() ||
      version !== queueScheduleVersion
    )
      return;
    const now = Date.now();
    const deadlines = new Map<QueueName, { at: number; generation: number }>();
    let queueDelay: number | null = null;
    for (const { queue, read } of activities) {
      const previous = queueDeadlines.get(queue);
      const retainedDelay = previous?.generation === generation ? Math.max(0, previous.at - now) : null;
      let delay: number | null = null;
      if (read.status === "rejected") {
        // One queue's failed read cannot replace another queue's known deadline.
        delay = retainedDelay;
      } else if (read.value) {
        const { actionableNow, nextActionableAt } = read.value;
        delay = nextActionableAt === null ? null : Math.max(0, nextActionableAt - now);
        if (actionableNow > 0)
          delay = workSignaledDuringRun ? 0 : Math.min(60_000, delay ?? Infinity, retainedDelay ?? Infinity);
      }
      if (delay === null) continue;
      deadlines.set(queue, { at: now + delay, generation });
      queueDelay = Math.min(queueDelay ?? Infinity, delay);
    }
    queueDeadlines = deadlines;
    if (readRetry?.generation !== generation) readRetry = null;
    const readDelay = readRetry ? Math.max(0, readRetry.at - now) : null;
    const resumeIdleReads = deferredIdleReadGeneration === generation;
    const delay = resumeIdleReads
      ? 0
      : queueDelay === null
        ? readDelay
        : readDelay === null
          ? queueDelay
          : Math.min(queueDelay, readDelay);
    if (!running) workSignaledDuringRun = false;
    clearQueueTimer();
    if (delay === null) return;
    const queueWakeAt = queueDelay === null ? Infinity : now + queueDelay;
    queueTimer = setTimeout(() => {
      queueTimer = null;
      if (paused || generation !== getAccountGeneration()) return;
      const firedAt = Date.now();
      const retry = readRetry?.generation === generation && readRetry.at <= firedAt ? readRetry : null;
      if (retry) readRetry = null;
      if (!retry || queueWakeAt <= firedAt) {
        void runLedgerOperationalSync().catch(() => undefined);
      } else {
        // Keep the known write wake armed while queue activity is refreshed.
        if (Number.isFinite(queueWakeAt)) {
          queueTimer = setTimeout(() => {
            queueTimer = null;
            if (!paused && generation === getAccountGeneration())
              void runLedgerOperationalSync().catch(() => undefined);
          }, queueWakeAt - firedAt);
        }
        void scheduleQueueWake();
      }
      if (retry && !paused && generation === getAccountGeneration())
        void retry.run().catch(() => undefined);
    }, delay);
  } catch {
    // No active account or unavailable SQLite: lifecycle recovery will retry.
  }
}

subscribeLedgerQueueWorkAvailable(() => {
  if (paused || !online) return;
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
  accessRevoked?: true;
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
  if (paused || !online) return Promise.resolve();
  if (!running) {
    queueScheduleVersion += 1;
    clearQueueTimer();
    const now = Date.now();
    const generation = getAccountGeneration();
    deferredIdleReadGeneration = null;
    for (const [queue, deadline] of queueDeadlines) {
      if (deadline.generation !== generation || deadline.at <= now) queueDeadlines.delete(queue);
    }
    running = runOperationalCycle(input.origin ?? "NORMAL").finally(() => {
      running = null;
      void scheduleQueueWake();
    });
  }
  return running;
}

async function runOperationalCycle(origin: LedgerOperationalSyncOrigin) {
  const generation = getAccountGeneration();
  const current = () => generation === getAccountGeneration() && !paused;
  if (hasNativeTripQaScope()) {
    const completion = await runNativeTripQaSync({
      manualRetry: origin === "DATA_HEALTH",
    });
    if (current() && completion) notifyLedgerReadCompletion(completion);
    return;
  }
  if (isGeneralAccountCloudSyncEnabled()) {
    try {
      const normal = await runNativeTripQaSync({
        manualRetry: origin === "DATA_HEALTH",
        shouldYieldIdleReads: origin === "NORMAL" ? () => {
          if (!current() || !workSignaledDuringRun) return false;
          // An idle pass was deferred even if this cycle drains the work signal.
          deferredIdleReadGeneration = generation;
          return true;
        } : undefined,
      });
      if (current() && normal) notifyLedgerReadCompletion(normal);
    } catch {
      // A failed Trip lane must not suppress other independently authorized work.
    }
  }
  if (!current() || !online) return;
  const completion = await captureEligibleScopes();
  if (!current() || !online) return;
  // Receipt mapping commits before any dependent Expense can be selected for dispatch.
  await tripCreateSync?.().catch(() => undefined);
  if (!current() || !online) return;
  await runNativeTripMetadataSync().catch(() => undefined);
  if (!current() || !online) return;

  const runCurrent = (run: () => unknown) =>
    Promise.resolve().then(() => current() && online ? run() : undefined);
  await Promise.allSettled([
    runCurrent(() => runLedgerPersonalPaymentSync()),
    runCurrent(() => runLedgerExpenseSync())
      .catch(() => undefined)
      .then(() => runCurrent(() => runLedgerReceiptSync())),
    runCurrent(() => runLedgerSettlementPaymentSync()),
    runCurrent(() => runLedgerReviewSync()),
    runCurrent(() => runPersonalSettlementReviewSync()),
    ...(intelligenceScheduling && !isGeneralAccountCloudSyncEnabled()
      ? [runCurrent(() => intelligenceScheduling?.run())]
      : []),
  ]);
  if (current() && isGeneralAccountCloudSyncEnabled()) {
    try {
      const [{ createTripCoreV2Repository }, { tripCoreSha256Hex }, database, accountId] =
        await Promise.all([
          import("../repositories/tripCoreV2Repository"),
          import("../repositories/tripCoreSha256"),
          openDatabase(),
          requireActiveUserId(),
        ]);
      if (current())
        await createTripCoreV2Repository(database, requireActiveUserId, tripCoreSha256Hex)
          .materializeDeferredExpenseItemRelations({ accountId, generation });
    } catch {
      // Ordinary lifecycle and receipt wakes can re-evaluate the same durable local requests.
    }
  }
  if (!current()) return;
  try {
    const database = await openDatabase();
    if (!current()) return;
    await cleanupReconstructibleLedgerData(
      database,
      new Date(Date.now() - 30 * 24 * 60 * 60_000).toISOString(),
    );
    if (!current()) return;
    await enforceReceiptCacheLimit(database, 250 * 1024 * 1024);
  } catch {
    // Maintenance is best-effort and must never block cached startup or sync.
  }
  if (!current() || origin === "DATA_HEALTH" || !completion?.journeyIds.length) return;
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
  queueDeadlines.clear();
  workSignaledDuringRun = false;
  deferredIdleReadGeneration = null;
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

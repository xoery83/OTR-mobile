import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  qaConfigured: false,
  generalEnabled: false,
  qaRun: vi.fn(),
  qaActivity: vi.fn(),
  openDatabase: vi.fn(),
  reactivateOperations: vi.fn(),
  reactivateAssets: vi.fn(),
  requireActiveUserId: vi.fn(),
  getAllAsync: vi.fn(),
  getQueueActivity: vi.fn(),
  getMetadataActivity: vi.fn(),
  metadataEnabled: vi.fn(),
  metadataRun: vi.fn(),
  queueListeners: new Set<() => void>(),
  generation: 7,
}));

vi.mock("./nativeTripQaScope", () => ({
  hasNativeTripQaScope: () => mocks.qaConfigured,
  isGeneralAccountCloudSyncEnabled: () => mocks.generalEnabled,
  runNativeTripQaSync: mocks.qaRun,
  getNativeTripQaQueueActivity: mocks.qaActivity,
}));

vi.mock("./tripMetadataCoordinator", () => ({
  isTripMetadataSyncEnabled: mocks.metadataEnabled,
  runNativeTripMetadataSync: mocks.metadataRun,
}));
vi.mock("./ledgerQueueActivity", () => ({
  getLedgerQueueActivity: mocks.getQueueActivity,
  getTripMetadataQueueActivity: mocks.getMetadataActivity,
  subscribeLedgerQueueWorkAvailable: (listener: () => void) => {
    mocks.queueListeners.add(listener);
    return () => mocks.queueListeners.delete(listener);
  },
}));

vi.mock("@/data/db/database", () => ({ openDatabase: mocks.openDatabase }));
vi.mock("@/data/auth/authRepository", () => ({
  requireActiveUserId: mocks.requireActiveUserId,
}));
vi.mock("@/data/auth/accountGeneration", () => ({
  getAccountGeneration: () => mocks.generation,
}));
vi.mock("@/data/repositories/ledgerReceiptRepository", () => ({
  createLedgerReceiptRepository: () => ({
    reactivateLongLivedFailures: mocks.reactivateAssets,
  }),
}));
vi.mock("./syncOperationRepository", () => ({
  createSyncOperationRepository: () => ({
    reactivateLongLivedFailures: mocks.reactivateOperations,
  }),
}));
vi.mock("@/data/operations/ledgerMaintenance", () => ({
  cleanupReconstructibleLedgerData: vi.fn(),
  enforceReceiptCacheLimit: vi.fn(),
}));
vi.mock("./ledgerExpenseDemoCoordinator", () => ({ runLedgerExpenseSync: vi.fn() }));
vi.mock("./ledgerReceiptCoordinator", () => ({ runLedgerReceiptSync: vi.fn() }));
vi.mock("./ledgerReviewCoordinator", () => ({ runLedgerReviewSync: vi.fn() }));
vi.mock("./ledgerSettlementPaymentCoordinator", () => ({
  runLedgerSettlementPaymentSync: vi.fn(),
}));
vi.mock("./ledgerPersonalPaymentCoordinator", () => ({
  runLedgerPersonalPaymentSync: vi.fn(),
}));
vi.mock("./personalSettlementReviewCoordinator", () => ({
  runPersonalSettlementReviewSync: vi.fn(),
}));

/* eslint-disable import/first */
import { runLedgerExpenseSync } from "./ledgerExpenseDemoCoordinator";
import { runLedgerReceiptSync } from "./ledgerReceiptCoordinator";
import { runLedgerPersonalPaymentSync } from "./ledgerPersonalPaymentCoordinator";
import {
  allowLedgerOperationalSync,
  scheduleOperationalReadRetry,
  setOperationalSyncOnline,
  notifyLedgerReadCompletion,
  setIntelligenceSchedulingAdapter,
  setTripCreateSyncRunner,
  kickLedgerOperationalSync,
  pauseLedgerOperationalSync,
  reactivateLongLivedLedgerFailures,
  runLedgerOperationalSync,
  subscribeLedgerOperationalSyncCompletion,
  subscribeLedgerOperationalSyncKick,
} from "./ledgerOperationalSync";
/* eslint-enable import/first */

describe("Ledger mutation sync kick", () => {
  beforeEach(() => {
    setTripCreateSyncRunner(null);
    vi.clearAllMocks();
    mocks.qaConfigured = false;
    mocks.generalEnabled = false;
    setOperationalSyncOnline(true);
    mocks.qaRun.mockResolvedValue(null);
    mocks.qaActivity.mockReset().mockResolvedValue({ actionableNow: 0, nextActionableAt: null });
    mocks.metadataEnabled.mockResolvedValue(false);
    mocks.metadataRun.mockResolvedValue({ status: "closed", processedCount: 0 });
    mocks.getMetadataActivity.mockResolvedValue({
      unresolvedCount: 0,
      actionableNow: 0,
      nextActionableAt: null,
    });
    vi.mocked(runLedgerExpenseSync).mockResolvedValue({
      status: "syncing",
      processedCount: 0,
    });
    allowLedgerOperationalSync();
    mocks.openDatabase.mockResolvedValue({ getAllAsync: mocks.getAllAsync });
    mocks.requireActiveUserId.mockResolvedValue("user-a");
    mocks.getAllAsync.mockResolvedValue([]);
    mocks.getQueueActivity.mockReset().mockResolvedValue({
      unresolvedCount: 0,
      actionableNow: 0,
      nextActionableAt: null,
    });
    mocks.generation = 7;
  });

  it("leaves due Trip and Ledger work untouched until a reconnect wake", async () => {
    mocks.generalEnabled = true;
    setOperationalSyncOnline(false);
    await runLedgerOperationalSync();
    expect(mocks.qaRun).not.toHaveBeenCalled();
    expect(runLedgerExpenseSync).not.toHaveBeenCalled();

    setOperationalSyncOnline(true);
    await runLedgerOperationalSync();
    expect(mocks.qaRun).toHaveBeenCalledOnce();
    expect(runLedgerExpenseSync).toHaveBeenCalledOnce();
    expect(mocks.reactivateOperations).not.toHaveBeenCalled();
    expect(mocks.reactivateAssets).not.toHaveBeenCalled();
  });

  it("rearms the queue on reconnect even without a second foreground resume", async () => {
    vi.useFakeTimers();
    mocks.generalEnabled = true;
    const backoffAt = Date.now() + 60_000;
    mocks.qaActivity.mockResolvedValue({ actionableNow: 0, nextActionableAt: backoffAt });
    try {
      await runLedgerOperationalSync();
      setOperationalSyncOnline(false);
      mocks.qaActivity.mockResolvedValue({ actionableNow: 1, nextActionableAt: backoffAt });
      for (const listener of mocks.queueListeners) listener();
      await vi.advanceTimersByTimeAsync(0);
      expect(mocks.qaRun).toHaveBeenCalledOnce();

      setOperationalSyncOnline(true);
      mocks.qaRun.mockImplementationOnce(async () => {
        mocks.qaActivity.mockResolvedValue({ actionableNow: 0, nextActionableAt: backoffAt });
        return null;
      });
      await vi.advanceTimersByTimeAsync(1);
      expect(mocks.qaRun).toHaveBeenCalledTimes(2);
      expect(mocks.reactivateOperations).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1_000);
      expect(mocks.qaRun).toHaveBeenCalledTimes(2);
    } finally {
      await pauseLedgerOperationalSync();
      vi.useRealTimers();
    }
  });

  it("lets an in-flight Trip write settle without starting Ledger or Metadata after a disconnect", async () => {
    mocks.generalEnabled = true;
    let finishTrip!: () => void;
    mocks.qaRun.mockImplementationOnce(() => new Promise<void>((resolve) => { finishTrip = resolve; }));
    const cycle = runLedgerOperationalSync();
    setOperationalSyncOnline(false);
    finishTrip();
    await cycle;
    expect(mocks.metadataRun).not.toHaveBeenCalled();
    expect(runLedgerExpenseSync).not.toHaveBeenCalled();
  });

  it("composes normal Manual sync with the existing Ledger executors without enabling AI", async () => {
    mocks.generalEnabled = true;
    const ai = {
      resume: vi.fn().mockResolvedValue(undefined),
      run: vi.fn(),
      activity: vi.fn(),
    };
    await setIntelligenceSchedulingAdapter(ai as never);
    await runLedgerOperationalSync();
    expect(mocks.qaRun).toHaveBeenCalledExactlyOnceWith({
      manualRetry: false,
      shouldYieldIdleReads: expect.any(Function),
    });
    expect(runLedgerExpenseSync).toHaveBeenCalledOnce();
    expect(runLedgerReceiptSync).toHaveBeenCalledOnce();
    expect(ai.resume).not.toHaveBeenCalled();
    expect(ai.run).not.toHaveBeenCalled();
    await setIntelligenceSchedulingAdapter(null);
  });
  it.each(["trip", "expense"] as const)("keeps independent queues running after %s fails", async (lane) => {
    mocks.generalEnabled = true;
    if (lane === "trip") mocks.qaRun.mockRejectedValueOnce(Error("Trip failed"));
    else vi.mocked(runLedgerExpenseSync).mockRejectedValueOnce(Error("Expense failed"));
    await runLedgerOperationalSync();
    expect(runLedgerPersonalPaymentSync).toHaveBeenCalledOnce();
    expect(runLedgerExpenseSync).toHaveBeenCalledOnce();
    expect(runLedgerReceiptSync).toHaveBeenCalledOnce();
  });

  it.each(["trip", "expense"] as const)("does not continue an old Account wake after %s changes generation", async (lane) => {
    mocks.generalEnabled = true;
    const changeAccount = async () => {
      mocks.generation += 2;
      throw Error("Account changed");
    };
    if (lane === "trip") mocks.qaRun.mockImplementationOnce(changeAccount);
    else vi.mocked(runLedgerExpenseSync).mockImplementationOnce(changeAccount);
    await runLedgerOperationalSync();
    expect(runLedgerExpenseSync).toHaveBeenCalledTimes(lane === "trip" ? 0 : 1);
    expect(runLedgerReceiptSync).not.toHaveBeenCalled();
  });

  it("passes explicit Health intent to scoped sync without changing automatic retry behavior", async () => {
    mocks.qaConfigured = true;
    await runLedgerOperationalSync({ origin: "DATA_HEALTH" });
    expect(mocks.qaRun).toHaveBeenLastCalledWith({ manualRetry: true });
    await runLedgerOperationalSync();
    expect(mocks.qaRun).toHaveBeenLastCalledWith({ manualRetry: false });
  });

  it.each(["expired", "malformed", "active"])(
    "never drains historical queues when a %s QA configuration is present",
    async () => {
      mocks.qaConfigured = true;
      const oldCreate = vi.fn();
      setTripCreateSyncRunner(oldCreate);
      await runLedgerOperationalSync();
      expect(mocks.qaRun).toHaveBeenCalledOnce();
      expect(oldCreate).not.toHaveBeenCalled();
      expect(mocks.metadataRun).not.toHaveBeenCalled();
      expect(runLedgerExpenseSync).not.toHaveBeenCalled();
      expect(runLedgerReceiptSync).not.toHaveBeenCalled();
      expect(runLedgerPersonalPaymentSync).not.toHaveBeenCalled();
      expect(mocks.getAllAsync).not.toHaveBeenCalled();
      expect(mocks.getQueueActivity).not.toHaveBeenCalled();
    },
  );

  it("awaits the explicitly installed Trip receipt/mapping runner before selecting Expenses", async () => {
    let finish!: () => void;
    const trip = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    setTripCreateSyncRunner(trip);
    const run = runLedgerOperationalSync();
    await vi.waitFor(() => expect(trip).toHaveBeenCalledOnce());
    expect(runLedgerExpenseSync).not.toHaveBeenCalled();
    finish();
    await run;
    expect(runLedgerExpenseSync).toHaveBeenCalledOnce();
    setTripCreateSyncRunner(null);
  });

  it("retries normal Trip work on the existing timer without waking historical Ledger queues", async () => {
    vi.useFakeTimers();
    try {
      mocks.qaConfigured = true;
      mocks.qaActivity.mockResolvedValue({
        actionableNow: 0,
        nextActionableAt: Date.now() + 4000,
      });
      await runLedgerOperationalSync();
      expect(mocks.qaRun).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(1);
      await vi.advanceTimersByTimeAsync(3999);
      expect(mocks.qaRun).toHaveBeenCalledOnce();
      mocks.qaActivity.mockResolvedValue({ actionableNow: 0, nextActionableAt: null });
      await vi.advanceTimersByTimeAsync(1);
      expect(mocks.qaRun).toHaveBeenCalledTimes(2);
      expect(runLedgerExpenseSync).not.toHaveBeenCalled();
      expect(mocks.getQueueActivity).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      await pauseLedgerOperationalSync();
      vi.useRealTimers();
    }
  });

  it("does not lose a deferred successor queued during normal Trip dispatch", async () => {
    vi.useFakeTimers();
    try {
      mocks.qaConfigured = true;
      let release!: () => void;
      mocks.qaRun.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            release = resolve;
          }),
      );
      const first = runLedgerOperationalSync();
      await vi.advanceTimersByTimeAsync(0);
      mocks.qaActivity.mockResolvedValue({ actionableNow: 1, nextActionableAt: null });
      for (const listener of mocks.queueListeners) listener();
      release();
      await first;
      mocks.qaActivity.mockResolvedValue({ actionableNow: 0, nextActionableAt: null });
      await vi.advanceTimersByTimeAsync(0);
      expect(mocks.qaRun).toHaveBeenCalledTimes(2);
      expect(runLedgerExpenseSync).not.toHaveBeenCalled();
    } finally {
      await pauseLedgerOperationalSync();
      vi.useRealTimers();
    }
  });

  it("drops a scheduled normal Trip retry after Account generation changes", async () => {
    vi.useFakeTimers();
    try {
      mocks.qaConfigured = true;
      mocks.qaActivity.mockResolvedValue({
        actionableNow: 0,
        nextActionableAt: Date.now() + 4000,
      });
      await runLedgerOperationalSync();
      mocks.generation += 2;
      await vi.advanceTimersByTimeAsync(4000);
      expect(mocks.qaRun).toHaveBeenCalledOnce();
    } finally {
      await pauseLedgerOperationalSync();
      vi.useRealTimers();
    }
  });

  it.each(["Ledger", "Trip"])("still schedules the other normal queue when the %s queue read fails", async (failed) => {
    vi.useFakeTimers();
    try {
      mocks.generalEnabled = true;
      const due = { actionableNow: 0, nextActionableAt: Date.now() + 4_000 };
      const broken = failed === "Ledger" ? mocks.getQueueActivity : mocks.qaActivity;
      const ready = failed === "Ledger" ? mocks.qaActivity : mocks.getQueueActivity;
      broken.mockRejectedValueOnce(Error("Queue read unavailable"));
      ready.mockResolvedValueOnce(due);
      await runLedgerOperationalSync();
      await vi.advanceTimersByTimeAsync(3_999);
      expect(mocks.qaRun).toHaveBeenCalledTimes(1);
      expect(runLedgerExpenseSync).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(mocks.qaRun).toHaveBeenCalledTimes(2);
      expect(runLedgerExpenseSync).toHaveBeenCalledTimes(2);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      await pauseLedgerOperationalSync();
      vi.useRealTimers();
    }
  });

  it.each(["Ledger", "Trip"])("keeps the known %s deadline after a transient queue read failure", async (queue) => {
    vi.useFakeTimers();
    try {
      mocks.generalEnabled = true;
      const read = queue === "Ledger" ? mocks.getQueueActivity : mocks.qaActivity;
      read.mockResolvedValueOnce({ actionableNow: 0, nextActionableAt: Date.now() + 4_000 });
      await runLedgerOperationalSync();
      await vi.advanceTimersByTimeAsync(100);
      read.mockRejectedValueOnce(Error("Queue read unavailable"));
      scheduleOperationalReadRetry(null);
      await vi.advanceTimersByTimeAsync(3_899);
      expect(mocks.qaRun).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(1);
      expect(mocks.qaRun).toHaveBeenCalledTimes(2);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      await pauseLedgerOperationalSync();
      vi.useRealTimers();
    }
  });

  it.each(["Ledger", "Trip"])("keeps a later %s deadline when the other queue wakes first", async (queue) => {
    vi.useFakeTimers();
    try {
      mocks.generalEnabled = true;
      const later = queue === "Ledger" ? mocks.getQueueActivity : mocks.qaActivity;
      const earlier = queue === "Ledger" ? mocks.qaActivity : mocks.getQueueActivity;
      const start = Date.now();
      later.mockResolvedValueOnce({ actionableNow: 0, nextActionableAt: start + 4_000 });
      await runLedgerOperationalSync();
      await vi.advanceTimersByTimeAsync(100);
      later.mockRejectedValue(Error("Queue read unavailable"));
      earlier.mockResolvedValueOnce({ actionableNow: 0, nextActionableAt: start + 2_000 });
      scheduleOperationalReadRetry(null);
      await vi.advanceTimersByTimeAsync(1_900);
      expect(mocks.qaRun).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(1_999);
      expect(mocks.qaRun).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(1);
      expect(mocks.qaRun).toHaveBeenCalledTimes(3);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      await pauseLedgerOperationalSync();
      vi.useRealTimers();
    }
  });

  it("keeps the scheduled deadline through an early sync cycle without spinning at expiry", async () => {
    vi.useFakeTimers();
    try {
      mocks.generalEnabled = true;
      mocks.qaActivity.mockResolvedValueOnce({ actionableNow: 0, nextActionableAt: Date.now() + 4_000 });
      await runLedgerOperationalSync();
      await vi.advanceTimersByTimeAsync(100);
      mocks.qaActivity.mockRejectedValue(Error("Queue read unavailable"));
      await runLedgerOperationalSync();
      await vi.advanceTimersByTimeAsync(3_899);
      expect(mocks.qaRun).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(1);
      expect(mocks.qaRun).toHaveBeenCalledTimes(3);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      await pauseLedgerOperationalSync();
      vi.useRealTimers();
    }
  });

  it("does not retain another Account generation's deadline on a partial read", async () => {
    vi.useFakeTimers();
    try {
      mocks.generalEnabled = true;
      mocks.qaActivity.mockResolvedValueOnce({ actionableNow: 0, nextActionableAt: Date.now() + 4_000 });
      await runLedgerOperationalSync();
      mocks.generation += 2;
      mocks.qaActivity.mockRejectedValueOnce(Error("Queue read unavailable"));
      scheduleOperationalReadRetry(null);
      await vi.advanceTimersByTimeAsync(4_000);
      expect(mocks.qaRun).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      await pauseLedgerOperationalSync();
      vi.useRealTimers();
    }
  });

  it("a closed/failing Trip runner leaves unrelated Ledger work available", async () => {
    setTripCreateSyncRunner(
      vi.fn(async () => {
        throw new Error("TRIP_CREATE_CLOSED");
      }),
    );
    await runLedgerOperationalSync();
    expect(runLedgerExpenseSync).toHaveBeenCalledOnce();
    setTripCreateSyncRunner(null);
  });

  it("does not change historical failure statuses in a finite QA preview", async () => {
    mocks.qaConfigured = true;
    await reactivateLongLivedLedgerFailures();
    expect(mocks.reactivateOperations).not.toHaveBeenCalled();
    expect(mocks.reactivateAssets).not.toHaveBeenCalled();
    expect(mocks.openDatabase).not.toHaveBeenCalled();
  });

  it("reactivates sparse user and asset mutations on a recovery event", async () => {
    await reactivateLongLivedLedgerFailures();
    expect(mocks.reactivateOperations).toHaveBeenCalledOnce();
    expect(mocks.reactivateAssets).toHaveBeenCalledOnce();
  });

  it("starts asynchronously and harmlessly absorbs an offline failure", async () => {
    const run = vi.fn().mockRejectedValue(new Error("offline"));
    expect(kickLedgerOperationalSync(run)).toBeUndefined();
    expect(run).toHaveBeenCalledOnce();
    await Promise.resolve();
  });

  it("announces mutation kicks once with the active account generation", async () => {
    const listener = vi.fn();
    const unsubscribe = subscribeLedgerOperationalSyncKick(listener);
    kickLedgerOperationalSync(async () => undefined);
    expect(listener).toHaveBeenCalledOnce();
    expect(listener).toHaveBeenCalledWith(7);
    unsubscribe();
    kickLedgerOperationalSync(async () => undefined);
    expect(listener).toHaveBeenCalledOnce();
  });

  it("blocks direct mutation kicks during an account transition", async () => {
    vi.mocked(runLedgerExpenseSync).mockClear();
    await pauseLedgerOperationalSync();
    await runLedgerOperationalSync();
    expect(runLedgerExpenseSync).not.toHaveBeenCalled();

    allowLedgerOperationalSync();
    await runLedgerOperationalSync();
    expect(runLedgerExpenseSync).toHaveBeenCalledOnce();
  });

  it("publishes the eligible touched scopes after normal sync", async () => {
    mocks.getAllAsync.mockResolvedValue([{ journeyId: "journey-a" }]);
    const listener = vi.fn();
    const unsubscribe = subscribeLedgerOperationalSyncCompletion(listener);

    await runLedgerOperationalSync();

    expect(listener).toHaveBeenCalledWith({
      accountId: "user-a",
      generation: 7,
      journeyIds: ["journey-a"],
    });
    unsubscribe();
  });

  it("waits for Expense sync before starting receipt upload", async () => {
    let release!: () => void;
    vi.mocked(runLedgerExpenseSync).mockReturnValueOnce(
      new Promise((resolve) => {
        release = () => resolve({ status: "syncing", processedCount: 1 });
      }) as never,
    );

    const run = runLedgerOperationalSync();
    await vi.waitFor(() => expect(runLedgerExpenseSync).toHaveBeenCalledOnce());
    expect(runLedgerReceiptSync).not.toHaveBeenCalled();
    release();
    await run;
    expect(runLedgerReceiptSync).toHaveBeenCalledOnce();
  });

  it("starts Expense sync while a Personal Payment batch is still running", async () => {
    let release!: () => void;
    vi.mocked(runLedgerPersonalPaymentSync).mockReturnValueOnce(
      new Promise((resolve) => {
        release = () => resolve({ status: "syncing", processedCount: 1 });
      }) as never,
    );
    const run = runLedgerOperationalSync();
    await vi.waitFor(() => expect(runLedgerExpenseSync).toHaveBeenCalledOnce());
    release();
    await run;
  });

  it("does not recurse from a health-origin operational sync", async () => {
    mocks.getAllAsync.mockResolvedValue([{ journeyId: "journey-a" }]);
    const listener = vi.fn();
    const unsubscribe = subscribeLedgerOperationalSyncCompletion(listener);

    await runLedgerOperationalSync({ origin: "DATA_HEALTH" });

    expect(listener).not.toHaveBeenCalled();
    unsubscribe();
  });

  it("wakes metadata retry on the existing timer and isolates its failure from Ledger", async () => {
    vi.useFakeTimers();
    mocks.metadataEnabled.mockResolvedValue(true);
    mocks.metadataRun.mockRejectedValueOnce(new Error("503"));
    mocks.getMetadataActivity.mockResolvedValue({
      unresolvedCount: 1,
      actionableNow: 0,
      nextActionableAt: Date.now() + 4000,
    });
    await runLedgerOperationalSync();
    expect(runLedgerExpenseSync).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(3999);
    expect(mocks.metadataRun).toHaveBeenCalledOnce();
    mocks.getMetadataActivity.mockResolvedValue({
      unresolvedCount: 0,
      actionableNow: 0,
      nextActionableAt: null,
    });
    await vi.advanceTimersByTimeAsync(1);
    expect(mocks.metadataRun).toHaveBeenCalledTimes(2);
    await pauseLedgerOperationalSync();
    vi.useRealTimers();
  });
  it("does not lose metadata queued while the normal operational cycle is running", async () => {
    vi.useFakeTimers();
    mocks.metadataEnabled.mockResolvedValue(true);
    let release!: () => void;
    vi.mocked(runLedgerExpenseSync).mockReturnValueOnce(
      new Promise((resolve) => {
        release = () => resolve({ status: "syncing", processedCount: 0 });
      }) as never,
    );
    const first = runLedgerOperationalSync();
    await vi.advanceTimersByTimeAsync(0);
    mocks.getMetadataActivity.mockResolvedValue({
      unresolvedCount: 1,
      actionableNow: 1,
      nextActionableAt: null,
    });
    for (const listener of mocks.queueListeners) listener();
    release();
    await first;
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.metadataRun).toHaveBeenCalledTimes(2);
    await pauseLedgerOperationalSync();
    vi.useRealTimers();
  });

  it("wakes a due retry independently of foreground reads", async () => {
    vi.useFakeTimers();
    const due = Date.now() + 4_000;
    mocks.getQueueActivity.mockResolvedValue({
      unresolvedCount: 1,
      actionableNow: 0,
      nextActionableAt: due,
    });
    vi.mocked(runLedgerExpenseSync).mockClear();
    await runLedgerOperationalSync();
    await vi.advanceTimersByTimeAsync(3_999);
    expect(runLedgerExpenseSync).toHaveBeenCalledOnce();
    mocks.getQueueActivity.mockResolvedValue({
      unresolvedCount: 0,
      actionableNow: 0,
      nextActionableAt: null,
    });
    await vi.advanceTimersByTimeAsync(1);
    expect(runLedgerExpenseSync).toHaveBeenCalledTimes(2);
    await pauseLedgerOperationalSync();
    vi.useRealTimers();
  });

  it("does not run an old account's due timer after an account switch", async () => {
    vi.useFakeTimers();
    mocks.getQueueActivity.mockResolvedValue({
      unresolvedCount: 1,
      actionableNow: 0,
      nextActionableAt: Date.now() + 4_000,
    });
    vi.mocked(runLedgerExpenseSync).mockClear();
    await runLedgerOperationalSync();
    mocks.generation = 8;
    await vi.advanceTimersByTimeAsync(4_000);
    expect(runLedgerExpenseSync).toHaveBeenCalledOnce();
    await pauseLedgerOperationalSync();
    vi.useRealTimers();
  });

  it("cancels a future retry timer while auth is paused", async () => {
    vi.useFakeTimers();
    mocks.getQueueActivity.mockResolvedValue({
      unresolvedCount: 1,
      actionableNow: 0,
      nextActionableAt: Date.now() + 4_000,
    });
    vi.mocked(runLedgerExpenseSync).mockClear();
    await runLedgerOperationalSync();
    await pauseLedgerOperationalSync();
    await vi.advanceTimersByTimeAsync(4_000);
    expect(runLedgerExpenseSync).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
  });

  it("coalesces dependency wakeups while operational work is in flight", async () => {
    vi.useFakeTimers();
    let release!: () => void;
    vi.mocked(runLedgerExpenseSync).mockReturnValueOnce(
      new Promise((resolve) => {
        release = () => resolve({ status: "syncing", processedCount: 1 });
      }) as never,
    );
    const first = runLedgerOperationalSync();
    await vi.advanceTimersByTimeAsync(0);
    for (const listener of mocks.queueListeners) {
      listener();
      listener();
    }
    expect(runLedgerExpenseSync).toHaveBeenCalledOnce();
    mocks.getQueueActivity.mockResolvedValue({
      unresolvedCount: 1,
      actionableNow: 1,
      nextActionableAt: null,
    });
    release();
    await first;
    await vi.advanceTimersByTimeAsync(0);
    expect(runLedgerExpenseSync).toHaveBeenCalledTimes(2);
    await pauseLedgerOperationalSync();
    vi.useRealTimers();
  });
  it.each([
    { actionableNow: 0, dueRead: false },
    { actionableNow: 1, dueRead: false },
    { actionableNow: 0, dueRead: true },
  ])("resumes yielded idle Trip reads with $actionableNow actionable writes and dueRead=$dueRead", async ({ actionableNow, dueRead }) => {
    vi.useFakeTimers();
    mocks.generalEnabled = true;
    let releaseRead!: () => void;
    const idleRead = new Promise<void>((resolve) => {
      releaseRead = resolve;
    });
    const observedYield: boolean[] = [];
    const readRetry = vi.fn(async () => undefined);
    mocks.qaRun.mockImplementationOnce(async ({ shouldYieldIdleReads }) => {
      observedYield.push(shouldYieldIdleReads());
      await idleRead;
      observedYield.push(shouldYieldIdleReads());
    });
    try {
      const first = runLedgerOperationalSync();
      await vi.advanceTimersByTimeAsync(0);
      expect(observedYield).toEqual([false]);

      for (const listener of mocks.queueListeners) {
        listener();
        listener();
      }
      if (dueRead) {
        scheduleOperationalReadRetry({ at: Date.now() + 1, generation: 7, run: readRetry });
        await vi.advanceTimersByTimeAsync(0);
        vi.setSystemTime(Date.now() + 1);
      }
      mocks.qaActivity.mockResolvedValueOnce({ actionableNow, nextActionableAt: null });
      expect(mocks.qaRun).toHaveBeenCalledOnce();

      releaseRead();
      await first;
      await vi.advanceTimersByTimeAsync(2);
      expect(observedYield).toEqual([false, true]);
      expect(readRetry).toHaveBeenCalledTimes(dueRead ? 1 : 0);
      expect(mocks.qaRun).toHaveBeenCalledTimes(2);
    } finally {
      releaseRead();
      await pauseLedgerOperationalSync();
      vi.useRealTimers();
    }
  });

  it("keeps an independent Trip write deadline while a discovery retry is still reading", async () => {
    vi.useFakeTimers();
    mocks.generalEnabled = true;
    let finishRead!: () => void;
    const heldRead = new Promise<void>((resolve) => { finishRead = resolve; });
    const retry = vi.fn(() => heldRead);
    const start = Date.now();
    mocks.qaActivity.mockImplementation(async () => ({
      actionableNow: 0,
      nextActionableAt: mocks.qaRun.mock.calls.length === 1 ? start + 2_000 : null,
    }));
    try {
      await runLedgerOperationalSync();
      scheduleOperationalReadRetry({ at: start + 1_000, generation: 7, run: retry });
      await vi.advanceTimersByTimeAsync(1_000);
      expect(retry).toHaveBeenCalledOnce();
      expect(mocks.qaRun).toHaveBeenCalledOnce();

      await vi.advanceTimersByTimeAsync(999);
      expect(mocks.qaRun).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(1);
      expect(mocks.qaRun).toHaveBeenCalledTimes(2);
      expect(retry).toHaveBeenCalledOnce();
    } finally {
      finishRead();
      await pauseLedgerOperationalSync();
      vi.useRealTimers();
    }
  });

  it("keeps the known Ledger wake when a post-discovery Trip activity census is held", async () => {
    vi.useFakeTimers();
    mocks.generalEnabled = true;
    let releaseCensus!: () => void;
    const heldTripCensus = new Promise<void>((resolve) => { releaseCensus = resolve; });
    const retry = vi.fn(async () => undefined);
    const start = Date.now();
    mocks.qaActivity.mockImplementation(async () => {
      if (Date.now() >= start + 1_000) await heldTripCensus;
      return { actionableNow: 0, nextActionableAt: null };
    });
    mocks.getQueueActivity.mockResolvedValue({
      unresolvedCount: 1,
      actionableNow: 0,
      nextActionableAt: start + 2_000,
    });
    vi.mocked(runLedgerExpenseSync).mockClear();
    try {
      await runLedgerOperationalSync();
      scheduleOperationalReadRetry({ at: start + 1_000, generation: 7, run: retry });
      await vi.advanceTimersByTimeAsync(1_000);
      expect(retry).toHaveBeenCalledOnce();
      expect(runLedgerExpenseSync).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(1_000);
      expect(runLedgerExpenseSync).toHaveBeenCalledTimes(2);
    } finally {
      releaseCensus();
      await pauseLedgerOperationalSync();
      vi.useRealTimers();
    }
  });

  it("dispatches the due write before a discovery retry at the same deadline", async () => {
    vi.useFakeTimers();
    mocks.generalEnabled = true;
    const start = Date.now();
    const observed: number[] = [];
    const retry = vi.fn(async () => { observed.push(mocks.qaRun.mock.calls.length); });
    let finishWrite!: () => void;
    const heldWrite = new Promise<void>((resolve) => { finishWrite = resolve; });
    mocks.qaRun.mockResolvedValueOnce(null).mockImplementationOnce(() => heldWrite);
    mocks.qaActivity.mockImplementation(async () => ({
      actionableNow: 0,
      nextActionableAt: mocks.qaRun.mock.calls.length === 1 ? start + 1_000 : null,
    }));
    try {
      await runLedgerOperationalSync();
      scheduleOperationalReadRetry({ at: start + 1_000, generation: 7, run: retry });
      await vi.advanceTimersByTimeAsync(1_001);
      expect(mocks.qaRun).toHaveBeenCalledTimes(2);
      expect(observed).toEqual([2]);
    } finally {
      finishWrite();
      await pauseLedgerOperationalSync();
      vi.useRealTimers();
    }
  });

  it("uses one existing timer for an idle read retry and cancels it on Account pause", async () => {
    vi.useFakeTimers();
    const retry = vi.fn(async () => undefined);
    try {
      scheduleOperationalReadRetry({ at: Date.now() + 15000, generation: 7, run: retry });
      await vi.advanceTimersByTimeAsync(0);
      expect(vi.getTimerCount()).toBe(1);
      await vi.advanceTimersByTimeAsync(14999);
      expect(retry).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(retry).toHaveBeenCalledOnce();
      scheduleOperationalReadRetry({ at: Date.now() + 15000, generation: 7, run: retry });
      await vi.advanceTimersByTimeAsync(0);
      await pauseLedgerOperationalSync();
      await vi.advanceTimersByTimeAsync(15000);
      expect(retry).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
  it("announces zero-known-Journey discovery and drops ABA-stale notifications/retries", async () => {
    vi.useFakeTimers();
    const listener = vi.fn(),
      retry = vi.fn(async () => undefined);
    const unsubscribe = subscribeLedgerOperationalSyncCompletion(listener);
    try {
      notifyLedgerReadCompletion({
        accountId: "user-a",
        generation: 7,
        journeyIds: [],
        discoveryChanged: true,
      });
      expect(listener).toHaveBeenCalledOnce();
      scheduleOperationalReadRetry({ at: Date.now() + 15000, generation: 7, run: retry });
      await vi.advanceTimersByTimeAsync(0);
      mocks.generation += 2;
      notifyLedgerReadCompletion({
        accountId: "user-a",
        generation: 7,
        journeyIds: ["old"],
        discoveryChanged: true,
      });
      await vi.advanceTimersByTimeAsync(15000);
      expect(listener).toHaveBeenCalledOnce();
      expect(retry).not.toHaveBeenCalled();
    } finally {
      scheduleOperationalReadRetry(null);
      unsubscribe();
      vi.useRealTimers();
    }
  });
});

it("central owner schedules injected cold/reconnect wakes on its existing timer only", async () => {
  vi.useFakeTimers();
  const adapter = {
    resume: vi.fn(async () => {}),
    run: vi.fn(async () => {}),
    activity: vi.fn(async () => ({
      scope: "INTELLIGENCE" as const,
      actionableNow: 0,
      nextActionableAt: Date.now() + 4000,
    })),
  };
  try {
    allowLedgerOperationalSync();
    await setIntelligenceSchedulingAdapter(adapter);
    await runLedgerOperationalSync();
    await vi.advanceTimersByTimeAsync(0);
    expect(adapter.resume).toHaveBeenCalledWith("COLD_START");
    expect(adapter.run).toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(1);
    const before = adapter.run.mock.calls.length;
    await vi.advanceTimersByTimeAsync(4000);
    expect(adapter.run.mock.calls.length).toBeGreaterThan(before);
    await reactivateLongLivedLedgerFailures();
    expect(adapter.resume).toHaveBeenCalledWith("RECONNECT");
    await pauseLedgerOperationalSync();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    await setIntelligenceSchedulingAdapter(null);
    vi.useRealTimers();
  }
});

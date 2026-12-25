import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CaptureJobReadModel } from "@/domain/capture/captureSubmission";
import { useUniversalCapture } from "./useUniversalCapture";
import { readLocalSession } from "@/data/auth/authRepository";
import { ApiClientError } from "@/data/api/client";
const h = vi.hoisted(() => ({
  slots: [] as unknown[],
  cursor: 0,
  layout: [] as (() => void)[],
  effects: [] as (() => void)[],
  appState: "active",
  appStateListener: undefined as ((state: string) => void) | undefined,
  generation: 1,
  recover: vi.fn(),
  start: vi.fn(),
  resumeExisting: vi.fn(),
  transport: vi.fn(),
  readSubmission: vi.fn(),
  retainTask: vi.fn(),
  legacyContext: vi.fn(),
  stageV3: vi.fn(),
  validateV3Formats: vi.fn(),
  consent: vi.fn(),
  sourcePrepare: vi.fn(),
  pngPrepare: vi.fn(),
  pngTransport: vi.fn(),
  hash: vi.fn(),
  options: null as any,
  consumer: { activity: null as unknown, queued: true, canDispatch: true, taskObserved: false },
}));
vi.mock("react-native", () => ({
  AppState: {
    get currentState() { return h.appState; },
    addEventListener(_event: string, listener: (state: string) => void) {
      h.appStateListener = listener;
      return { remove() { h.appStateListener = undefined; } };
    },
  },
}));
vi.mock("react", () => ({
  useState(initial: unknown) {
    const i = h.cursor++;
    if (!(i in h.slots)) h.slots[i] = initial;
    return [
      h.slots[i],
      (value: unknown) => {
        h.slots[i] = value;
      },
    ];
  },
  useRef(initial: unknown) {
    const i = h.cursor++;
    if (!(i in h.slots)) h.slots[i] = { current: initial };
    return h.slots[i];
  },
  useLayoutEffect(effect: () => void) {
    h.cursor++;
    h.layout.push(effect);
  },
  useEffect(effect: () => (() => void) | void, deps: unknown[]) {
    const i = h.cursor++;
    const old = h.slots[i] as { deps: unknown[]; cleanup?: () => void } | undefined;
    if (!old || deps.some((dep, j) => !Object.is(dep, old.deps[j]))) {
      h.effects.push(() => {
        old?.cleanup?.();
        h.slots[i] = { deps, cleanup: effect() };
      });
    }
  },
}));
vi.mock("@/data/auth/accountGeneration", () => ({
  getAccountGeneration: () => h.generation,
}));
vi.mock("@/data/auth/authRepository", () => ({ readLocalSession: vi.fn() }));
vi.mock("@/data/api/universalImportTransport", () => ({
  createUniversalImportTransport: (...args: unknown[]) => ({
    context: h.legacyContext,
    localFirstCapability: async () => ({
      localFirst: false, existing: null, legacyEndpointMissing: true,
    }),
    ...h.transport(...args),
  }),
}));
vi.mock("@/data/repositories/importSubmissionRepository", () => ({
  readImportSubmission: h.readSubmission,
  retainImportTaskObservation: h.retainTask,
}));
vi.mock("@/data/operations/universalV3Capture", () => ({
  stageLocalFirstCapture: h.stageV3,
  validateLocalFirstCaptureFormats: h.validateV3Formats,
}));
vi.mock("@/data/operations/universalCaptureConsumer", async (original) => ({
  ...(await original<typeof import("@/data/operations/universalCaptureConsumer")>()),
  createUniversalCaptureConsumer: (options: any) => {
    h.options = options;
    return {
      get activity() {
        return h.consumer.activity;
      },
      get queued() {
        return h.consumer.queued;
      },
      canDispatch: true,
      get taskObserved() {
        return h.consumer.taskObserved;
      },
      recover: h.recover,
      start: h.start,
      resumeExisting: h.resumeExisting,
    };
  },
}));
vi.mock("@/data/operations/defaultUniversalPhotoConsent", () => ({
  assertDefaultUniversalPhotoConsent: h.consent,
}));
vi.mock("@/data/operations/defaultUniversalOriginalSource", () => ({
  prepareDefaultUniversalCaptureSources: h.sourcePrepare,
}));
vi.mock("@/data/operations/universalPngOriginalPreparation", () => ({
  prepareAdmittedPngOriginal: h.pngPrepare,
}));
vi.mock("@/data/api/sourcePngPreparationTransport", () => ({
  createSourcePngPreparationTransport: h.pngTransport,
}));
vi.mock("@/data/repositories/defaultLocalCaptureInboxRepository", () => ({
  captureStorageDependencies: { sha256: h.hash },
}));
function Harness(batchId = "batch-a", current = () => true, assignedTripId?: string, hasTripPrior = !assignedTripId, historical = false) {
  h.cursor = 0;
  h.layout = [];
  h.effects = [];
  const output = useUniversalCapture(
    {
      allInputsAccepted: true,
      assignedTripId,
      inputs: [],
      batch: {
        accountId: "qa",
        batchId,
        context: { tripPrior: hasTripPrior ? { id: "trip" } : null },
      },
    } as unknown as CaptureJobReadModel,
    current,
    historical,
  );
  h.layout.forEach((effect) => effect());
  h.effects.forEach((effect) => effect());
  return output;
}
function setAppState(state: string) {
  h.appState = state;
  h.appStateListener?.(state);
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  h.slots = [];
  h.appState = "active";
  h.appStateListener = undefined;
  h.transport.mockReset();
  h.readSubmission.mockReset().mockResolvedValue(null);
  h.retainTask.mockReset().mockResolvedValue(undefined);
  h.validateV3Formats.mockReset().mockResolvedValue(undefined);
  h.legacyContext.mockReset().mockRejectedValue(
    new ApiClientError("missing", "http", 404, "TASK_NOT_FOUND"),
  );
  vi.mocked(readLocalSession).mockResolvedValue({ identity: { userId: "qa" } } as never);
  h.generation = 1;
  h.consent.mockReset();
  h.consumer.activity = { state: "PROCESSING" };
  h.consumer.queued = true;
  h.consumer.taskObserved = false;
  h.resumeExisting.mockResolvedValue(null);
  h.recover.mockResolvedValue(null);
  vi.stubEnv("EXPO_PUBLIC_OTR_API_BASE_URL", "https://dev.invalid");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});
it("reopens with GET recovery and polls real pending state, never Start", async () => {
  Harness();
  await vi.advanceTimersByTimeAsync(0);
  expect(h.recover).toHaveBeenCalledOnce();
  Harness();
  await vi.advanceTimersByTimeAsync(5000);
  expect(h.recover).toHaveBeenCalledTimes(2);
  expect(h.start).not.toHaveBeenCalled();
  h.consumer.activity = { state: "FAILED" };
  Harness();
  await vi.advanceTimersByTimeAsync(5000);
  Harness();
  await vi.advanceTimersByTimeAsync(10000);
  expect(h.recover).toHaveBeenCalledTimes(3);
  expect(h.start).not.toHaveBeenCalled();
});
it("polls passively while the queued receipt has no activity, and stops on result", async () => {
  h.consumer.activity = null;
  Harness();
  await vi.advanceTimersByTimeAsync(0);
  expect(Harness().queued).toBe(true);
  const result = { status: "CANDIDATES_READY" };
  h.recover.mockImplementationOnce(async () => {
    h.consumer.queued = false;
    return result;
  });
  await vi.advanceTimersByTimeAsync(5000);
  expect(h.recover).toHaveBeenCalledTimes(2);
  expect(Harness().result).toBe(result);
  await vi.advanceTimersByTimeAsync(10000);
  expect(h.recover).toHaveBeenCalledTimes(2);
  expect(h.start).not.toHaveBeenCalled();
});

it("passes back the owning Task prepare receipt, including unconfirmed transport outcome", async () => {
  vi.stubEnv("EXPO_PUBLIC_OTR_UNIVERSAL_CONTINUOUS_ENABLED", "true");
  const receipt = { status: "QUEUED", context: { taskId: "owning-task" } };
  const prepare = vi
    .fn()
    .mockResolvedValueOnce(receipt)
    .mockRejectedValueOnce(Error("lost response"));
  h.transport.mockReturnValue({ prepare });
  h.sourcePrepare
    .mockImplementationOnce((_context, _model, options) => options.prepareTask({}))
    .mockImplementationOnce((_context, _model, options) => options.prepareTask({}));
  Harness();
  await vi.advanceTimersByTimeAsync(0);
  const context = { accountId: "qa", tripId: "trip" };
  expect(await h.options.prepareSources(context, {})).toBe(receipt);
  expect(await h.options.prepareSources(context, {})).toBeNull();
  expect(prepare).toHaveBeenCalledTimes(2);
});

it("stops retained polling on changed Batch or Account generation", async () => {
  Harness();
  await vi.advanceTimersByTimeAsync(0);
  Harness();
  Harness("batch-b");
  await vi.advanceTimersByTimeAsync(5000);
  expect(h.recover).toHaveBeenCalledOnce();
  h.generation++;
  await Harness("batch-b").start();
  expect(h.start).not.toHaveBeenCalled();
});
it("does not overlap an outstanding recovery or let a hidden view poll", async () => {
  let finish!: (value: null) => void;
  h.recover.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  Harness();
  await vi.advanceTimersByTimeAsync(0);
  await Harness().recover();
  expect(h.recover).toHaveBeenCalledOnce();
  finish(null);
  await vi.advanceTimersByTimeAsync(0);
  Harness("batch-a", () => false);
  await vi.advanceTimersByTimeAsync(10000);
  expect(h.recover).toHaveBeenCalledOnce();
});

it("resumes GET polling after hide, request completion and showing the same mounted Batch", async () => {
  let visible = true;
  Harness("batch-a", () => visible);
  await vi.advanceTimersByTimeAsync(0);
  Harness("batch-a", () => visible);
  visible = false;
  await vi.advanceTimersByTimeAsync(5000);
  expect(h.recover).toHaveBeenCalledOnce();
  visible = true;
  Harness("batch-a", () => visible);
  await vi.advanceTimersByTimeAsync(5000);
  expect(h.recover).toHaveBeenCalledTimes(2);
  expect(h.start).not.toHaveBeenCalled();
});

it("keeps owning GET recovery alive when Results arrive before terminal Task activity", async () => {
  const result = { status: "CANDIDATES_READY" };
  h.recover.mockResolvedValueOnce(result).mockImplementationOnce(async () => {
    h.consumer.activity = { state: "RESULTS_READY" };
    return result;
  });
  Harness();
  await vi.advanceTimersByTimeAsync(0);
  expect(Harness().result).toBe(result);
  await vi.advanceTimersByTimeAsync(5000);
  expect(h.recover).toHaveBeenCalledTimes(2);
  expect(Harness().activity).toEqual({ state: "RESULTS_READY" });
  await vi.advanceTimersByTimeAsync(15000);
  expect(h.recover).toHaveBeenCalledTimes(2);
  expect(h.start).not.toHaveBeenCalled();
});

it("never starts the legacy consumer after a denied V3 capability read", async () => {
  vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "dev");
  vi.mocked(readLocalSession).mockResolvedValue({ identity: { userId: "qa" } } as never);
  h.transport.mockReturnValue({
    localFirstCapability: async () => {
      throw new ApiClientError("capability unavailable", "http", 404);
    },
  });
  try {
    Harness();
    await vi.advanceTimersByTimeAsync(0);
    await Harness().start();
    expect(Harness().unavailable).toBe(true);
    expect(h.recover).not.toHaveBeenCalled();
    expect(h.start).not.toHaveBeenCalled();
    expect(h.stageV3).not.toHaveBeenCalled();
  } finally {
    h.transport.mockReset();
  }
});

it("a modern server with closed V3 can recover history and later open V3 on the original Batch", async () => {
  vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "dev");
  const unavailable = { localFirst: false, existing: null };
  const capability = vi.fn().mockResolvedValue(unavailable);
  const read = vi.fn().mockResolvedValue({ state: "NEEDS_ACTION" });
  h.transport.mockReturnValue({ localFirstCapability: capability, readLocalFirstExecution: read });
  Harness("original-batch");
  await vi.advanceTimersByTimeAsync(0);
  expect(h.recover).toHaveBeenCalledOnce();
  await Harness("original-batch").start();
  expect(h.start).not.toHaveBeenCalled();
  expect(h.resumeExisting).toHaveBeenCalledOnce();
  expect(h.stageV3).not.toHaveBeenCalled();
  capability.mockResolvedValue({ localFirst: true, existing: null });
  await Harness("original-batch").recover();
  expect(Harness("original-batch").localFirstSelected).toBe(true);
  expect(capability.mock.calls.map(([, batchId]) => batchId)).toEqual(Array(3).fill("original-batch"));
  await Harness("original-batch").start();
  expect(h.stageV3).toHaveBeenCalledOnce();
  expect(h.start).not.toHaveBeenCalled();
});

it("keeps a modern closed server read-only even with the V3 transport disabled", async () => {
  vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "fake");
  h.transport.mockReturnValue({
    localFirstCapability: async () => ({ localFirst: false, existing: null }),
  });
  Harness();
  await vi.advanceTimersByTimeAsync(0);
  expect(h.recover).toHaveBeenCalledOnce();
  expect(Harness().canStart).toBe(false);
  await Harness().start();
  expect(h.start).not.toHaveBeenCalled();
  expect(h.resumeExisting).not.toHaveBeenCalled();
  expect(h.stageV3).not.toHaveBeenCalled();
});

it.each([null, { state: "NEEDS_ACTION" }, { state: "PROCESSING", taskId: "v3-task" }])(
  "keeps a verified legacy Task available when V3 reopens with %j",
  async (existing) => {
    vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "dev");
    const capability = vi.fn().mockResolvedValue({ localFirst: false, existing: null });
    h.transport.mockReturnValue({ localFirstCapability: capability, readLocalFirstExecution: vi.fn() });
    Harness();
    await vi.advanceTimersByTimeAsync(0);
    h.consumer.taskObserved = true;
    capability.mockResolvedValue({ localFirst: true, existing });
    await Harness().start();
    expect(Harness().localFirstSelected).toBe(false);
    expect(h.resumeExisting).toHaveBeenCalledTimes(existing ? 0 : 1);
    expect(h.recover).toHaveBeenCalledTimes(existing ? 2 : 1);
    expect(h.start).not.toHaveBeenCalled();
    expect(h.stageV3).not.toHaveBeenCalled();
  },
);

it.each([
  ["UNIVERSAL_SOURCE_PREPARATION_BLOCKED", "UNIVERSAL_SOURCE_PREPARATION_BLOCKED", false],
  ["SOURCE_PRIVATE_ORIGINAL_NAME", "UNCLASSIFIED", false],
  ["UNIVERSAL_SOURCE_PREPARATION_BLOCKED", "UNIVERSAL_SOURCE_PREPARATION_BLOCKED", true],
])(
  "retains a safe failure class for explicit Start without logging material",
  async (message, code, loggerThrows) => {
    h.consumer.activity = null;
    const log = vi.spyOn(console, "info").mockImplementation(() => {
      if (loggerThrows) throw Error("SYNTHETIC_LOGGER_FAILURE");
    });
    try {
      Harness();
      await vi.advanceTimersByTimeAsync(0);
      h.start.mockRejectedValueOnce(Error(message));
      await Harness().start();
      expect(Harness().unavailable).toBe(true);
      expect(log).toHaveBeenCalledExactlyOnceWith(
        JSON.stringify({ event: "universal_capture_failed", code }),
      );
      expect(h.start).toHaveBeenCalledOnce();
    } finally {
      log.mockRestore();
    }
  },
);

it("coalesces one explicit Start behind a pending GET, without overlapping or automatic starts", async () => {
  h.consumer.activity = null;
  let finish!: (v: null) => void;
  h.recover.mockImplementationOnce(
    () =>
      new Promise((r) => {
        finish = r;
      }),
  );
  Harness();
  await vi.advanceTimersByTimeAsync(0);
  expect(Harness().canStartDuringRead).toBe(true);
  await Harness().start();
  await Harness().start();
  expect(Harness().canStartDuringRead).toBe(false);
  expect(h.start).not.toHaveBeenCalled();
  finish(null);
  await vi.advanceTimersByTimeAsync(0);
  expect(h.start).toHaveBeenCalledOnce();
});

it.each(["hidden", "account", "batch"] as const)(
  "drops deferred Start across %s boundary",
  async (boundary) => {
    h.consumer.activity = null;
    let visible = true;
    let finish!: (v: null) => void;
    h.recover.mockImplementationOnce(
      () =>
        new Promise((r) => {
          finish = r;
        }),
    );
    Harness("batch-a", () => visible);
    await vi.advanceTimersByTimeAsync(0);
    await Harness("batch-a", () => visible).start();
    if (boundary === "hidden") visible = false;
    if (boundary === "account") h.generation++;
    Harness(boundary === "batch" ? "batch-b" : "batch-a", () => visible);
    finish(null);
    await vi.advanceTimersByTimeAsync(0);
    visible = true;
    Harness("batch-a", () => visible);
    expect(h.start).not.toHaveBeenCalled();
  },
);

it.each(["hidden", "batch"] as const)(
  "does not resurrect explicit Start after %s returns before GET settles",
  async (boundary) => {
    h.consumer.activity = null;
    let visible = true;
    let finish!: (v: null) => void;
    h.recover.mockImplementationOnce(
      () =>
        new Promise((r) => {
          finish = r;
        }),
    );
    Harness("batch-a", () => visible);
    await vi.advanceTimersByTimeAsync(0);
    await Harness("batch-a", () => visible).start();
    if (boundary === "hidden") visible = false;
    Harness(boundary === "batch" ? "batch-b" : "batch-a", () => visible);
    visible = true;
    Harness("batch-a", () => visible);
    finish(null);
    await vi.advanceTimersByTimeAsync(0);
    expect(h.start).not.toHaveBeenCalled();
  },
);

it("checks current Photo consent before resuming the same Task and rejects a late hidden view", async () => {
  const resume = vi.fn();
  h.transport.mockReturnValue({ resume });
  let visible = true;
  Harness("batch-a", () => visible);
  await vi.advanceTimersByTimeAsync(0);
  const context = { accountId: "qa", tripId: "trip", generation: 1 },
    binding = { taskId: "same-task" };
  h.consent.mockRejectedValueOnce(Error("UNIVERSAL_PHOTO_REVIEW_REQUIRED"));
  await expect(h.options.resumeTask(context, binding)).rejects.toThrow(
    "PHOTO_REVIEW_REQUIRED",
  );
  expect(resume).not.toHaveBeenCalled();
  await h.options.resumeTask(context, binding);
  expect(resume).toHaveBeenCalledExactlyOnceWith(context, binding);
  resume.mockClear();
  h.consent.mockImplementationOnce(async () => {
    visible = false;
  });
  await expect(h.options.resumeTask(context, binding)).rejects.toThrow(
    "UNIVERSAL_CAPTURE_STALE",
  );
  expect(resume).not.toHaveBeenCalled();
});

it("discards in-flight recovery when the same Batch retained Journey changes", async () => {
  h.consumer.activity = null;
  let finish!: (v: null) => void;
  h.recover.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  Harness("batch-a", () => true, "trip-a");
  await vi.advanceTimersByTimeAsync(0);
  await Harness("batch-a", () => true, "trip-a").start();
  Harness("batch-a", () => true, "trip-b");
  expect(h.options.isCurrent()).toBe(false);
  finish(null);
  await vi.advanceTimersByTimeAsync(0);
  expect(h.start).not.toHaveBeenCalled();
  expect(Harness("batch-a", () => true, "trip-b").result).toBeNull();
});

it("retained read-only attribution never offers or queues Analyze", async () => {
  let finish!: (value: null) => void;
  h.recover.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const reading = Harness("batch-a", () => true, "retained-trip");
  await vi.advanceTimersByTimeAsync(0);
  const active = Harness("batch-a", () => true, "retained-trip");
  expect(reading.canStart).toBe(false);
  expect(active.canStartDuringRead).toBe(false);
  await active.start();
  expect(h.start).not.toHaveBeenCalled();
  finish(null);
  await vi.advanceTimersByTimeAsync(0);
  expect(h.start).not.toHaveBeenCalled();
});

it("shows an actionable photo confirmation state without treating it as an unknown AI failure or retrying", async () => {
  Harness();
  await vi.advanceTimersByTimeAsync(0);
  h.start.mockRejectedValueOnce(Error("UNIVERSAL_PHOTO_REVIEW_REQUIRED"));
  await Harness().start();
  expect(Harness().photoReviewRequired).toBe(true);
  expect(Harness().unavailable).toBe(false);
  await vi.advanceTimersByTimeAsync(5000);
  expect(h.start).toHaveBeenCalledOnce();
  expect(Harness().photoReviewRequired).toBe(true);
  h.start.mockResolvedValueOnce(null);
  await Harness().start();
  expect(Harness().photoReviewRequired).toBe(false);
});

it("clears an earlier photo prompt when a real result is recovered", async () => {
  Harness();
  await vi.advanceTimersByTimeAsync(0);
  h.start.mockRejectedValueOnce(Error("UNIVERSAL_PHOTO_REVIEW_REQUIRED"));
  await Harness().start();
  expect(Harness().photoReviewRequired).toBe(true);
  h.recover.mockResolvedValueOnce({ status: "INTERPRETED" });
  await Harness().recover();
  expect(Harness().photoReviewRequired).toBe(false);
  expect(h.start).toHaveBeenCalledOnce();
});

it.each([false, true])(
  "restores the existing PNG continuation only under its existing build option (%s)",
  async (enabled) => {
    vi.stubEnv("EXPO_PUBLIC_OTR_UNIVERSAL_PNG_ENABLED", enabled ? "true" : "false");
    let visible = true;
    Harness("batch-a", () => visible);
    await vi.advanceTimersByTimeAsync(0);
    const context = { accountId: "qa", tripId: "trip" },
      job = { batch: "same-job" };
    await h.options.prepareSources(context, job);
    expect(h.sourcePrepare).toHaveBeenCalledOnce();
    const options = h.sourcePrepare.mock.calls[0][2];
    if (!enabled) {
      expect(options).not.toHaveProperty("pendingPngProfile");
      expect(options).not.toHaveProperty("preparePngOriginal");
      return;
    }
    const port = { existing: "Source port" },
      input = { existing: "original binding" };
    h.pngTransport.mockReturnValue(port);
    await options.preparePngOriginal(context, input);
    expect(h.pngPrepare).toHaveBeenCalledExactlyOnceWith(
      context,
      input,
      expect.objectContaining({ port, hash: h.hash }),
    );
    visible = false;
    await expect(options.preparePngOriginal(context, input)).rejects.toThrow(
      "UNIVERSAL_CAPTURE_STALE",
    );
    expect(h.pngPrepare).toHaveBeenCalledOnce();
  },
);

it("keeps the failed status visible until a successful GET confirms the original Task is still processing", async () => {
  vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "dev");
  const processing = { state: "PROCESSING", taskId: "original-task" } as const;
  let finishRead!: () => void;
  const read = vi.fn()
    .mockResolvedValueOnce(processing)
    .mockRejectedValueOnce(new ApiClientError("offline", "network"))
    .mockImplementationOnce(() => new Promise((resolve) => {
      finishRead = () => resolve(processing);
    }));
  h.transport.mockReturnValueOnce({
    localFirstCapability: async () => ({ localFirst: true, existing: processing }),
    readLocalFirstExecution: read,
  });
  Harness("original-batch");
  await vi.advanceTimersByTimeAsync(0);
  expect(Harness("original-batch").localFirst).toEqual(processing);
  await vi.advanceTimersByTimeAsync(5000);
  expect(Harness("original-batch").unavailable).toBe(true);
  await vi.advanceTimersByTimeAsync(5000);
  expect(Harness("original-batch")).toMatchObject({
    busy: true, unavailable: true, localFirst: processing,
  });
  finishRead();
  await vi.advanceTimersByTimeAsync(0);
  expect(Harness("original-batch")).toMatchObject({
    busy: false, unavailable: false, localFirst: processing,
  });
  expect(read.mock.calls.map(([, batchId]) => batchId)).toEqual(Array(3).fill("original-batch"));
  expect(h.stageV3).not.toHaveBeenCalled();
  expect(h.start).not.toHaveBeenCalled();
});

it("checks the original waiting Batch on foreground and does not poll or stage it in the background", async () => {
  vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "dev");
  const processing = { state: "PROCESSING", taskId: "original-task" };
  const waiting = { state: "WAITING_INPUT", taskId: processing.taskId, missingFiles: ["original-file"] };
  const ready = { state: "REVIEW_READY", taskId: "original-task", candidates: [] };
  const read = vi.fn().mockResolvedValueOnce(processing).mockResolvedValueOnce(waiting).mockResolvedValue(ready);
  h.transport.mockReturnValue({
    localFirstCapability: async () => ({ localFirst: true, existing: null }),
    readLocalFirstExecution: read,
  });
  Harness("original-batch");
  await vi.advanceTimersByTimeAsync(0);
  expect(Harness("original-batch").localFirst).toEqual(processing);
  setAppState("background");
  await vi.advanceTimersByTimeAsync(20_000);
  expect(read).toHaveBeenCalledTimes(1);

  setAppState("active");
  await vi.advanceTimersByTimeAsync(0);
  expect(Harness("original-batch").localFirst).toEqual(waiting);
  await vi.advanceTimersByTimeAsync(20_000);
  expect(read).toHaveBeenCalledTimes(2);

  setAppState("inactive");
  setAppState("active");
  await vi.advanceTimersByTimeAsync(0);
  expect(Harness("original-batch").localFirst).toEqual(ready);
  setAppState("background");
  setAppState("active");
  await vi.advanceTimersByTimeAsync(20_000);
  expect(read.mock.calls.map(([, id]) => id)).toEqual(Array(3).fill("original-batch"));
  expect(h.stageV3).not.toHaveBeenCalled();
  expect(h.start).not.toHaveBeenCalled();
  expect(h.resumeExisting).not.toHaveBeenCalled();
});

it("only an explicit continuation hands retained V3 intake back to the upload path", async () => {
  vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "dev");
  const waiting = { state: "WAITING_INPUT", missingFiles: ["existing-file"] };
  const read = vi.fn().mockResolvedValue(waiting);
  const transport = {
    localFirstCapability: vi.fn().mockResolvedValue({ localFirst: true, existing: waiting }),
    readLocalFirstExecution: read,
  };
  h.transport.mockReturnValue(transport);
  Harness("original-batch");
  await vi.advanceTimersByTimeAsync(0);
  await Harness("original-batch").recover();
  expect(h.stageV3).not.toHaveBeenCalled();
  await Harness("original-batch").continueUpload();
  expect(h.stageV3).toHaveBeenCalledExactlyOnceWith(
    expect.anything(),
    expect.objectContaining({ batch: expect.objectContaining({ batchId: "original-batch" }) }),
    expect.objectContaining({ resumeRetained: true }),
  );
  expect(read.mock.calls.map(([, id]) => id)).toEqual(Array(3).fill("original-batch"));
  expect(h.start).not.toHaveBeenCalled();
  read.mockResolvedValue({ state: "NEEDS_ACTION" });
  await Harness("original-batch").recover();
  await Harness("original-batch").continueUpload();
  expect(h.stageV3).toHaveBeenCalledOnce();
});

const history = () => Harness("original-batch", undefined, undefined, true, true);

it("keeps a rejected PDF on the original Batch without resuming its upload", async () => {
  vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "dev");
  const rejected = { state: "NEEDS_ACTION", materialFailure: "PDF_REJECTED" };
  h.readSubmission.mockResolvedValue({ analysisOwner: "LOCAL_FIRST", confirmed: false });
  h.transport.mockReturnValue({
    localFirstCapability: async () => ({ localFirst: true, existing: rejected }),
    readLocalFirstExecution: async () => rejected,
  });
  history();
  await vi.advanceTimersByTimeAsync(0);
  expect(history()).toMatchObject({ localFirst: rejected, canResumeUnstarted: false });
  await history().recover();
  await history().continueUpload();
  expect(h.stageV3).not.toHaveBeenCalled();
  expect(h.start).not.toHaveBeenCalled();
});

it.each([true, false])("reports a confirmed historical format rejection with admission available: %s", async (available) => {
  vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "dev");
  h.readSubmission.mockResolvedValue({ analysisOwner: "LOCAL_FIRST", confirmed: false });
  h.transport.mockReturnValue({
    localFirstCapability: async () => ({ localFirst: available, existing: null }),
    readLocalFirstExecution: async () => ({ state: "NEEDS_ACTION" }),
    readLocalFirst: vi.fn().mockRejectedValue(
      new ApiClientError("missing", "http", 404, "UNIVERSAL_V3_INTAKE_UNAVAILABLE"),
    ),
  });
  h.validateV3Formats.mockRejectedValue(Error("UNIVERSAL_V3_FILE_FORMAT"));
  history();
  await vi.advanceTimersByTimeAsync(0);
  expect(history()).toMatchObject({ formatUnavailable: true, unavailable: false, canResumeUnstarted: false });
  expect(h.validateV3Formats).toHaveBeenCalledOnce();
  expect(h.stageV3).not.toHaveBeenCalled();
  expect(h.start).not.toHaveBeenCalled();
});

it.each(["empty", "hosted execution", "hosted intake", "legacy owner", "403", "503", "scope changed"])(
  "starts only the original historical Batch when fresh owning reads prove it empty (%s)",
  async (boundary) => {
    vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "dev");
    const proof = { state: "NEEDS_ACTION" };
    const execution = vi.fn().mockResolvedValue(proof);
    const intake = vi.fn().mockRejectedValue(new ApiClientError(
      "missing", "http", 404, "UNIVERSAL_V3_INTAKE_UNAVAILABLE",
    ));
    const capability = vi.fn().mockResolvedValue({ localFirst: true, existing: null });
    h.readSubmission.mockResolvedValue({ analysisOwner: "LOCAL_FIRST", confirmed: false });
    h.stageV3.mockResolvedValue(undefined);
    h.transport.mockReturnValue({
      localFirstCapability: capability,
      readLocalFirstExecution: execution,
      readLocalFirst: intake,
    });
    history();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.stageV3).not.toHaveBeenCalled();
    expect(history().canResumeUnstarted).toBe(true);

    if (boundary === "hosted execution") execution.mockResolvedValue({ state: "OUTCOME_UNKNOWN", taskId: "old-task" });
    if (boundary === "hosted intake") intake.mockResolvedValue({ missingFiles: [] });
    if (boundary === "legacy owner") h.legacyContext.mockResolvedValue({ taskId: "old-legacy" });
    if (boundary === "403" || boundary === "503") h.legacyContext.mockRejectedValue(
      new ApiClientError("read unavailable", "http", Number(boundary), "TASK_NOT_FOUND"),
    );
    if (boundary === "scope changed") intake.mockImplementation(async () => {
      h.generation++;
      throw new ApiClientError("stale", "http", 404, "UNIVERSAL_V3_INTAKE_UNAVAILABLE");
    });

    const attempt = history().resumeUnstarted;
    await Promise.all([attempt(), attempt()]);
    await attempt();
    expect(capability.mock.calls.map(([, id]) => id)).toEqual(["original-batch", "original-batch"]);
    expect(execution.mock.calls.every(([, id]) => id === "original-batch")).toBe(true);
    expect(h.start).not.toHaveBeenCalled();
    expect(h.resumeExisting).not.toHaveBeenCalled();
    expect(history().canResumeUnstarted).toBe(false);
    if (boundary === "empty") {
      expect(h.legacyContext.mock.calls.map(([, id]) => id)).toEqual(["original-batch", "original-batch"]);
      expect(h.stageV3).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ accountId: "qa", tripId: "trip" }),
        expect.objectContaining({ batch: expect.objectContaining({ batchId: "original-batch" }) }),
        expect.objectContaining({ resumeRetained: false }),
      );
    } else {
      expect(h.stageV3).not.toHaveBeenCalled();
    }
  },
);

it("does not offer Analyze when a hosted draft has unbound NEEDS_ACTION without a Task", async () => {
  vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "dev");
  const status = { state: "NEEDS_ACTION" };
  const intake = vi.fn().mockResolvedValue({ missingFiles: [] });
  h.readSubmission.mockResolvedValue({ analysisOwner: "LOCAL_FIRST", confirmed: false });
  h.transport.mockReturnValue({
    localFirstCapability: async () => ({ localFirst: true, existing: null }),
    readLocalFirstExecution: async () => status,
    readLocalFirst: intake,
  });
  Harness("original-batch");
  await vi.advanceTimersByTimeAsync(0);
  expect(intake).not.toHaveBeenCalled();
  history();
  await vi.advanceTimersByTimeAsync(0);
  expect(history()).toMatchObject({ localFirst: status, canResumeUnstarted: false });
  expect(intake).toHaveBeenCalledExactlyOnceWith(expect.anything(), "original-batch");
  expect(h.legacyContext).not.toHaveBeenCalled();
  expect(h.stageV3).not.toHaveBeenCalled();
});

it.each([null, { confirmed: true, analysisOwner: "LOCAL_FIRST" }, { confirmed: false }])(
  "leaves history passive without an unconfirmed, locally owned Submit (%j)",
  async (submission) => {
    vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "dev");
    h.readSubmission.mockResolvedValue(submission);
    h.transport.mockReturnValue({
      localFirstCapability: async () => ({ localFirst: true, existing: null }),
      readLocalFirstExecution: async () => ({ state: "NEEDS_ACTION" }),
    });
    history();
    await vi.advanceTimersByTimeAsync(0);
    expect(history().canResumeUnstarted).toBe(false);
    expect(h.stageV3).not.toHaveBeenCalled();
  },
);

it("honors an explicit V3 Analyze once when tapped during the passive status read", async () => {
  vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "dev");
  for (const flag of ["CONTINUOUS", "PDF", "PNG"])
    vi.stubEnv(`EXPO_PUBLIC_OTR_UNIVERSAL_${flag}_ENABLED`, "true");
  vi.mocked(readLocalSession)
    .mockResolvedValueOnce({ identity: { userId: "qa" } } as never)
    .mockResolvedValueOnce({ identity: { userId: "qa" } } as never);
  let finishRead!: () => void;
  const post = vi.fn();
  const read = vi.fn();
  h.transport.mockImplementationOnce((_account, options: { signal: AbortSignal }) => {
    read.mockImplementationOnce(
      () =>
        new Promise((resolve, reject) => {
          finishRead = () => resolve(null);
          options.signal.addEventListener(
            "abort",
            () => reject(Error("REQUEST_CANCELED")),
            { once: true },
          );
        }),
    );
    read.mockResolvedValueOnce({ state: "PROCESSING", taskId: "task" });
    return {
      localFirstCapability: async () => ({ localFirst: true, existing: null }),
      readLocalFirstExecution: read,
      startLocalFirst: () => {
        options.signal.throwIfAborted();
        post();
      },
    };
  });
  h.stageV3.mockImplementationOnce(async (_context, _model, deps) => {
    await deps.transport.startLocalFirst();
  });
  Harness();
  await vi.advanceTimersByTimeAsync(0);
  expect(read).toHaveBeenCalledTimes(1);
  expect(Harness().canStartDuringRead).toBe(true);
  await Harness().start();
  await Harness().start();
  finishRead();
  await vi.advanceTimersByTimeAsync(0);
  expect(h.stageV3).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledTimes(1);
  expect(Harness().unavailable).toBe(false);
  expect(Harness().localFirst?.state).toBe("PROCESSING");
});

it.each([
  [{ state: "OUTCOME_UNKNOWN", taskId: "original-task" }, false, 2, "network"],
  [{ state: "WAITING_INPUT", missingFiles: ["original-file"] }, true, 2, "network"],
  [null, true, 2, "unreadable"],
  [null, true, 1, "denied"],
] as const)("checks the original V3 batch after an ambiguous stage failure (%j)", async (
  status, unavailable, reads, failure,
) => {
  vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "dev");
  vi.mocked(readLocalSession).mockResolvedValue({ identity: { userId: "qa" } } as never);
  const read = vi.fn().mockResolvedValueOnce(null);
  if (failure === "unreadable")
    read.mockRejectedValueOnce(new ApiClientError("task not found", "http", 404, "TASK_NOT_FOUND"));
  else read.mockResolvedValueOnce(status);
  h.transport.mockReturnValueOnce({
    localFirstCapability: async () => ({ localFirst: true, existing: null }),
    readLocalFirstExecution: read,
  });
  h.stageV3.mockRejectedValueOnce(
    failure === "denied"
      ? new ApiClientError("forbidden", "http", 403)
      : new ApiClientError("response lost", "network"),
  );
  const visible = () => true;
  Harness("original-batch", visible);
  await vi.advanceTimersByTimeAsync(0);
  await Harness("original-batch", visible).start();

  const result = Harness("original-batch", visible);
  expect(read).toHaveBeenCalledTimes(reads);
  expect(read).toHaveBeenLastCalledWith(expect.objectContaining({ tripId: "trip" }), "original-batch");
  expect(result.localFirst).toEqual(status);
  expect(result.unavailable).toBe(unavailable);
  expect(h.stageV3).toHaveBeenCalledOnce();
  expect(h.start).not.toHaveBeenCalled();
});

it.each(
  ["PROCESSING", "REVIEW_READY", "NEEDS_ACTION"].flatMap((state) =>
    ["false", undefined].map((flag) => ({ state, flag })),
  ),
)(
  "opens existing $state history in the local test configuration ($flag) and cannot Start",
  async ({ state, flag }) => {
    vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", flag === "true" ? "dev" : "fake");
    const existing = {
      state,
      taskId: "original-task",
      ...(state === "REVIEW_READY" ? { candidates: [] } : {}),
    };
    const capability = vi.fn(async () => ({ localFirst: false, existing }));
    const read = vi.fn(async () => existing);
    h.transport.mockReturnValue({
      localFirstCapability: capability,
      readLocalFirstExecution: read,
    });
    Harness();
    await vi.advanceTimersByTimeAsync(0);
    const reopened = Harness();
    expect(reopened.localFirstSelected).toBe(true);
    expect(reopened.localFirst).toEqual(existing);
    expect(reopened.canStart).toBe(false);
    expect(reopened.canStartDuringRead).toBe(false);
    await reopened.start();
    expect(h.stageV3).not.toHaveBeenCalled();
    expect(h.start).not.toHaveBeenCalled();
    expect(h.recover).not.toHaveBeenCalled();
    expect(read).toHaveBeenCalledOnce();
    if (state === "PROCESSING") {
      await vi.advanceTimersByTimeAsync(5000);
      expect(read).toHaveBeenCalledTimes(2);
      expect(h.stageV3).not.toHaveBeenCalled();
      expect(h.start).not.toHaveBeenCalled();
    }
  },
);

it("keeps an unassigned Batch on the ordinary legacy screen when disabled", async () => {
  vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "fake");
  const draft = Harness("unassigned", () => true, undefined, false);
  expect(draft.localFirstSelected).toBe(false);
  expect(draft.canStart).toBe(false);
  await vi.advanceTimersByTimeAsync(0);
  expect(h.transport).not.toHaveBeenCalled();
  expect(h.recover).not.toHaveBeenCalled();
});

it("keeps a disabled flag's no-existing Batch on its original read path", async () => {
  vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "fake");
  h.transport.mockReturnValue({
    localFirstCapability: async () => ({ localFirst: true, existing: null }),
  });
  Harness();
  await vi.advanceTimersByTimeAsync(0);
  expect(Harness().localFirstSelected).toBe(false);
  expect(h.recover).toHaveBeenCalledOnce();
  expect(h.stageV3).not.toHaveBeenCalled();
  expect(h.start).not.toHaveBeenCalled();
});

it.each([401, 403, 404, 503])(
  "never falls back or dispatches after a passive history capability failure %s",
  async (status) => {
    vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "fake");
    h.transport.mockReturnValue({
      localFirstCapability: async () => {
        throw new ApiClientError(
          "unavailable",
          "http",
          status,
          "UNIVERSAL_V3_INTAKE_UNAVAILABLE",
        );
      },
    });
    Harness();
    await vi.advanceTimersByTimeAsync(0);
    expect(Harness().unavailable).toBe(true);
    await Harness().start();
    expect(h.recover).not.toHaveBeenCalled();
    expect(h.start).not.toHaveBeenCalled();
    expect(h.stageV3).not.toHaveBeenCalled();
  },
);

it("does not allow a disabled Start while passive Task identity is still unresolved", async () => {
  vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "fake");
  let resolve!: (v: unknown) => void;
  h.transport.mockReturnValue({
    localFirstCapability: () =>
      new Promise((done) => {
        resolve = done;
      }),
  });
  Harness();
  await vi.advanceTimersByTimeAsync(0);
  expect(Harness().canStart).toBe(false);
  await Harness().start();
  resolve({ localFirst: false, existing: { state: "NEEDS_ACTION", taskId: "original" } });
  await vi.advanceTimersByTimeAsync(0);
  expect(Harness().localFirstSelected).toBe(true);
  expect(h.start).not.toHaveBeenCalled();
  expect(h.stageV3).not.toHaveBeenCalled();
});


it.each(
  (["capability", "execution"] as const).flatMap((phase) =>
    (["network", 401, 403, 503] as const).map((failure) => [phase, failure] as const)),
)(
  "drops a queued V3 Analyze when its passive %s read fails with %s",
  async (phase, failure) => {
    vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "dev");
    let rejectRead!: (error: Error) => void;
    const pending = () => new Promise<never>((_resolve, reject) => { rejectRead = reject; });
    const capability = vi.fn().mockResolvedValue({ localFirst: true, existing: null });
    const read = vi.fn().mockResolvedValue(null);
    if (phase === "capability") capability.mockImplementationOnce(pending);
    else read.mockImplementationOnce(pending);
    h.transport.mockReturnValue({
      localFirstCapability: capability,
      readLocalFirstExecution: read,
    });
    Harness();
    await vi.advanceTimersByTimeAsync(0);
    expect(Harness().canStartDuringRead).toBe(true);
    await Harness().start();
    rejectRead(failure === "network"
      ? new ApiClientError("status response lost", "network")
      : new ApiClientError("status rejected", "http", failure));
    await vi.advanceTimersByTimeAsync(0);
    expect(h.stageV3).not.toHaveBeenCalled();
    expect(h.start).not.toHaveBeenCalled();
    expect(Harness().unavailable).toBe(true);
    expect(Harness().busy).toBe(false);
    // A later explicit read recovers the same batch without reviving the old click.
    await Harness().recover();
    expect(h.stageV3).not.toHaveBeenCalled();
    expect(h.start).not.toHaveBeenCalled();
  },
);

it("cold-reopens the original Legacy UNKNOWN when the V3 capability reports no owning execution", async () => {
  vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "dev");
  const original = { status: "EXECUTION_OUTCOME_UNKNOWN", providerOutcome: "UNKNOWN" };
  h.legacyContext.mockResolvedValue({ taskId: "legacy-task" });
  h.recover.mockImplementationOnce(async () => {
    h.consumer.taskObserved = true;
    h.consumer.activity = { state: "UNKNOWN" };
    return original;
  });
  h.transport.mockReturnValue({
    localFirstCapability: async () => ({ localFirst: true, existing: null }),
    readLocalFirstExecution: vi.fn().mockResolvedValue({ state: "NEEDS_ACTION" }),
  });
  Harness("legacy-batch");
  await vi.advanceTimersByTimeAsync(0);
  const reopened = Harness("legacy-batch");
  expect(h.legacyContext).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ accountId: "qa", tripId: "trip" }),
    "legacy-batch",
  );
  expect(reopened.activity).toEqual({ state: "UNKNOWN" });
  expect(reopened.canStart).toBe(false);
  await reopened.start();
  expect({
    legacyReads: h.recover.mock.calls.length,
    v3Stages: h.stageV3.mock.calls.length,
    legacyStarts: h.start.mock.calls.length,
    originalVisible: reopened.result === original,
  }).toEqual({ legacyReads: 1, v3Stages: 0, legacyStarts: 0, originalVisible: true });
});


it.each([
  new ApiClientError("lost", "network"),
  new ApiClientError("denied", "http", 403, "TRIP_READ_FORBIDDEN"),
  new ApiClientError("closed", "http", 503, "UNIVERSAL_IMPORT_CLOSED"),
  new ApiClientError("no route", "http", 404, "NOT_FOUND"),
])("withholds an unpinned Batch on an ambiguous original Legacy check", async (failure) => {
  vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "dev");
  const read = vi.fn();
  h.legacyContext.mockRejectedValue(failure);
  h.transport.mockReturnValue({
    localFirstCapability: async () => ({ localFirst: true, existing: null }),
    readLocalFirstExecution: read,
  });
  Harness();
  await vi.advanceTimersByTimeAsync(0);
  expect(Harness().unavailable).toBe(true);
  await Harness().start();
  expect(h.stageV3).not.toHaveBeenCalled();
  expect(h.start).not.toHaveBeenCalled();
  expect(read).not.toHaveBeenCalled();
});

it("an exact fresh durable pin works on a V3-only deployment without probing closed Legacy", async () => {
  vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "dev");
  h.readSubmission.mockResolvedValue({ analysisOwner: "LOCAL_FIRST" });
  h.legacyContext.mockRejectedValue(
    new ApiClientError("closed", "http", 503, "UNIVERSAL_IMPORT_CLOSED"),
  );
  h.transport.mockReturnValue({
    localFirstCapability: async () => ({ localFirst: true, existing: null }),
    readLocalFirstExecution: vi.fn().mockResolvedValue({ state: "NEEDS_ACTION" }),
  });
  Harness();
  await vi.advanceTimersByTimeAsync(0);
  expect(Harness().localFirstSelected).toBe(true);
  await Harness().start();
  expect(h.stageV3).toHaveBeenCalledOnce();
  expect(h.legacyContext).not.toHaveBeenCalled();
  expect(h.recover).not.toHaveBeenCalled();
});

it("uses the original existing V3 Task without reading Legacy", async () => {
  vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "dev");
  const state = { state: "OUTCOME_UNKNOWN", taskId: "original-v3-task" };
  h.transport.mockReturnValue({
    localFirstCapability: async () => ({ localFirst: true, existing: state }),
    readLocalFirstExecution: vi.fn().mockResolvedValue(state),
  });
  Harness();
  await vi.advanceTimersByTimeAsync(0);
  expect(Harness().localFirst).toEqual(state);
  await Harness().start();
  expect(h.readSubmission).toHaveBeenCalledOnce();
  expect(h.legacyContext).not.toHaveBeenCalled();
  expect(h.recover).not.toHaveBeenCalled();
  expect(h.stageV3).not.toHaveBeenCalled();
});

it("does not fall back to Legacy when a pinned V3 Batch reopens on an old host with dispatch disabled", async () => {
  h.readSubmission.mockResolvedValue({ analysisOwner: "LOCAL_FIRST" });
  Harness("pinned-original");
  await vi.advanceTimersByTimeAsync(0);
  const reopened = Harness("pinned-original");
  expect(reopened.unavailable).toBe(true);
  expect(reopened.canStart).toBe(false);
  await reopened.start();
  expect(h.recover).not.toHaveBeenCalled();
  expect(h.start).not.toHaveBeenCalled();
  expect(h.resumeExisting).not.toHaveBeenCalled();
  expect(h.stageV3).not.toHaveBeenCalled();
});

it.each([
  null,
  { state: "NEEDS_ACTION" },
  { state: "NEEDS_ACTION", taskId: "original-v3-task" },
  { state: "PROCESSING", taskId: "original-v3-task" },
  { state: "REVIEW_READY", taskId: "wrong-v3-task", candidates: [] },
])("retains a known V3 Task when the next read is missing or contradicts its identity (%j)", async (unbound) => {
  vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "dev");
  const state = { state: "OUTCOME_UNKNOWN", taskId: "original-v3-task" };
  const read = vi.fn().mockResolvedValue(unbound);
  h.transport.mockReturnValue({
    localFirstCapability: async () => ({ localFirst: true, existing: state }),
    readLocalFirstExecution: read,
  });
  Harness("pinned-original");
  await vi.advanceTimersByTimeAsync(0);
  const reopened = Harness("pinned-original");
  expect(reopened.localFirst).toEqual(state);
  expect(reopened.unavailable).toBe(true);
  await reopened.start();
  expect(h.stageV3).not.toHaveBeenCalled();
  expect(read).toHaveBeenCalledTimes(2);
  read.mockResolvedValue(state);
  await Harness("pinned-original").recover();
  expect(Harness("pinned-original").unavailable).toBe(false);
  expect(h.stageV3).not.toHaveBeenCalled();
});


it("only restages a known PROCESSING Task after its exact pre-attempt proof", async () => {
  vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "dev");
  const processing = { state: "PROCESSING", taskId: "original-v3-task" };
  const unbound = { state: "NEEDS_ACTION" };
  const read = vi.fn().mockResolvedValue(unbound);
  h.transport.mockReturnValue({
    localFirstCapability: async () => ({ localFirst: true, existing: processing }),
    readLocalFirstExecution: read,
  });
  Harness("pinned-original");
  await vi.advanceTimersByTimeAsync(0);
  expect(Harness("pinned-original").localFirst).toEqual(processing);
  await Harness("pinned-original").start();
  expect(h.stageV3).not.toHaveBeenCalled();

  const retryable = { ...unbound, taskId: processing.taskId };
  read.mockResolvedValue(retryable);
  await Harness("pinned-original").recover();
  expect(Harness("pinned-original").localFirst).toEqual(retryable);
  read.mockResolvedValue(unbound);
  await Harness("pinned-original").start();
  expect(h.stageV3).not.toHaveBeenCalled();
  expect(Harness("pinned-original").localFirst).toEqual(retryable);

  const result = { state: "REVIEW_READY", taskId: processing.taskId, candidates: [] };
  read.mockResolvedValueOnce(retryable).mockResolvedValue(result);
  await Harness("pinned-original").start();
  expect(h.stageV3).toHaveBeenCalledExactlyOnceWith(
    expect.anything(),
    expect.objectContaining({ batch: expect.objectContaining({ batchId: "pinned-original" }) }),
    expect.anything(),
  );
  expect(Harness("pinned-original").localFirst).toEqual(result);
  read.mockResolvedValue({ state: "OUTCOME_UNKNOWN", taskId: processing.taskId });
  await Harness("pinned-original").recover();
  expect(Harness("pinned-original").localFirst).toEqual(result);
  expect(Harness("pinned-original").unavailable).toBe(true);
});

it("keeps an original UNKNOWN Task bound after cold remount and refuses a taskless compatibility response", async () => {
  vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "dev");
  const analysisTask = { taskId: "original-v3-task", state: "OUTCOME_UNKNOWN" };
  h.readSubmission.mockResolvedValue({ analysisOwner: "LOCAL_FIRST", analysisTask });
  const run = vi.fn().mockResolvedValue({ state: "NEEDS_ACTION" });
  h.transport.mockReturnValue({
    localFirstCapability: async () => ({ localFirst: true, existing: null }),
    readLocalFirstExecution: run,
  });
  Harness("pinned-original");
  await vi.advanceTimersByTimeAsync(0);
  const reopened = Harness("pinned-original");
  expect(reopened.unavailable).toBe(true);
  await reopened.start();
  expect(h.stageV3).not.toHaveBeenCalled();
  expect(h.start).not.toHaveBeenCalled();
  expect(run.mock.calls.map(([, id]) => id)).toEqual(["pinned-original", "pinned-original"]);
  const verified = { state: "REVIEW_READY", taskId: analysisTask.taskId, candidates: [] };
  run.mockResolvedValue(verified);
  await Harness("pinned-original").recover();
  expect(Harness("pinned-original").localFirst).toEqual(verified);
  expect(h.retainTask).toHaveBeenCalledWith(
    expect.objectContaining({ batch: expect.objectContaining({ batchId: "pinned-original" }) }),
    verified,
    expect.any(Function),
  );
});

it("rechecks the durable pin after another reader wins before local persistence", async () => {
  vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "dev");
  const original = { state: "OUTCOME_UNKNOWN", taskId: "original-v3-task" };
  const other = { state: "PROCESSING", taskId: "other-v3-task" };
  h.readSubmission.mockResolvedValueOnce({ analysisOwner: "LOCAL_FIRST" })
    .mockResolvedValue({ analysisOwner: "LOCAL_FIRST", analysisTask: original });
  h.retainTask.mockRejectedValueOnce(Error("IMPORT_SUBMISSION_TASK_MISMATCH"));
  h.transport.mockReturnValue({
    localFirstCapability: async () => ({ localFirst: true, existing: other }),
    readLocalFirstExecution: vi.fn().mockResolvedValue(original),
  });
  Harness("pinned-original");
  await vi.advanceTimersByTimeAsync(0);
  expect(Harness("pinned-original").unavailable).toBe(true);
  await Harness("pinned-original").start();
  expect(h.stageV3).not.toHaveBeenCalled();
  expect(h.readSubmission).toHaveBeenCalledTimes(2);
  expect(Harness("pinned-original").localFirst).toEqual(original);
});

it("does not stage a taskless response when the first observation could not be written", async () => {
  vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "dev");
  const original = { state: "OUTCOME_UNKNOWN", taskId: "original-v3-task" };
  h.readSubmission.mockResolvedValue({ analysisOwner: "LOCAL_FIRST" });
  h.retainTask.mockRejectedValueOnce(Error("IMPORT_SUBMISSION_WRITE"));
  h.transport.mockReturnValue({
    localFirstCapability: vi.fn()
      .mockResolvedValueOnce({ localFirst: true, existing: original })
      .mockResolvedValue({ localFirst: true, existing: null }),
    readLocalFirstExecution: vi.fn()
      .mockResolvedValueOnce({ state: "NEEDS_ACTION" })
      .mockResolvedValue(original),
  });
  Harness("pinned-original");
  await vi.advanceTimersByTimeAsync(0);
  await Harness("pinned-original").start();
  expect(Harness("pinned-original").unavailable).toBe(true);
  await Harness("pinned-original").start();
  expect(Harness("pinned-original").localFirst).toEqual(original);
  expect(h.stageV3).not.toHaveBeenCalled();
});

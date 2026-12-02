import { afterEach, expect, it, vi } from "vitest";
import { CaptureContent } from "./CaptureContent";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import { createCaptureStaging } from "./captureStaging";
import { announceCaptureProcessingActivity } from "@/data/operations/captureProcessingActivity";
import type { ImportManualRequest } from "./hostedImportManual";

const qa = vi.hoisted(() => {
  type Effect = { values?: unknown[]; clean?: () => void };
  return {
    refs: [] as { current: unknown }[],
    states: [] as { value: unknown }[],
    memos: [] as { deps: unknown[]; value: unknown }[],
    effects: [] as Effect[],
    scheduled: [] as (() => void)[],
    indexes: { ref: 0, state: 0, effect: 0, memo: 0 },
    reopen: vi.fn(),
    revoked: new Set<string>(),
    listen: undefined as ((event: { accountId: string; generation: number; journeyIds: string[] }) => void) | undefined,
    createRecovery: vi.fn(),
    createSubmission: vi.fn(),
    createLocalSubmission: vi.fn(),
    retainImport: vi.fn(),
  };
});
function scheduleEffect(callback: () => (() => void) | undefined, values?: unknown[]) {
  const position = qa.indexes.effect++;
  const previous = qa.effects[position];
  if (previous && values && previous.values?.length === values.length &&
    values.every((value, index) => Object.is(value, previous.values?.[index]))) return;
  qa.scheduled.push(() => {
    previous?.clean?.();
    qa.effects[position] = { values, clean: callback() };
  });
}
vi.mock("react", async (original) => ({
  ...await original<typeof import("react")>(),
  useRef(init: unknown) {
    return qa.refs[qa.indexes.ref++] ??= { current: init };
  },
  useState(init: unknown) {
    const position = qa.indexes.state++;
    const state = qa.states[position] ??= { value: typeof init === "function" ? init() : init };
    return [state.value, (next: unknown) => {
      state.value = typeof next === "function" ? next(state.value) : next;
    }];
  },
  useEffect: scheduleEffect,
  useLayoutEffect: scheduleEffect,
  useMemo(factory: () => unknown, deps: unknown[]) {
    const position = qa.indexes.memo++;
    const prior = qa.memos[position];
    if (prior && deps.length === prior.deps.length &&
        deps.every((value, index) => Object.is(value, prior.deps[index]))) return prior.value;
    const value = factory();
    qa.memos[position] = { deps, value };
    return value;
  },
  useSyncExternalStore: (_: unknown, getSnapshot: () => unknown) => getSnapshot(),
}));
vi.mock("@/data/operations/ledgerActivity", () => ({
  subscribeLedgerOperationalSyncCompletion: (listener: typeof qa.listen) => {
    qa.listen = listener;
    return () => { qa.listen = undefined; };
  },
}));
vi.mock("@/data/repositories/tripDiscoveryRepository", () => ({
  readLocalTripDiscoveryRepository: async () => ({ readRevokedTripIds: async () => new Set(qa.revoked) }),
}));
vi.mock("react-native", () => ({ ScrollView: "ScrollView", Text: "Text", View: "View", StyleSheet: { create: (styles: unknown) => styles } }));
vi.mock("@/ui/controls", () => ({ UiButton: "Button", UiSection: "Section", UiText: "Text" }));
vi.mock("@/ui/theme", () => ({ useThemedStyles: () => ({}) }));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale: vi.fn() }));
vi.mock("@/features/day-feed/LocalItemImportOriginals", () => ({ LocalItemImportOriginals: "Originals" }));
vi.mock("@/features/documents/ImportDocumentsPanel", () => ({ ImportDocumentsPanel: "Documents" }));
vi.mock("@/native/capturePicker", () => ({ pickCaptureMaterial: vi.fn() }));
vi.mock("./CaptureActivity", () => ({ CaptureActivity: "Activity", captureJobTitle: vi.fn() }));
vi.mock("./CaptureComposer", () => ({ CaptureComposer: "Composer" }));
vi.mock("./CaptureProgress", () => ({ CaptureProgress: "Progress" }));
vi.mock("@/data/operations/defaultCaptureSubmission", () => ({
  reopenDefaultCaptureJob: qa.reopen,
  createDefaultCaptureRecoveryAction: qa.createRecovery,
  createDefaultCaptureSubmissionSession: qa.createSubmission,
  createLocalCaptureSubmissionSession: qa.createLocalSubmission,
}));
vi.mock("@/data/repositories/importSubmissionRepository", () => ({
  retainImportSubmission: qa.retainImport,
}));

function render(props: Parameters<typeof CaptureContent>[0]) {
  qa.indexes = { ref: 0, state: 0, effect: 0, memo: 0 };
  const element = CaptureContent(props);
  qa.scheduled.splice(0).forEach(effect => effect());
  return element;
}

afterEach(() => {
  qa.effects.splice(0).forEach(effect => effect.clean?.());
  qa.refs.length = 0;
  qa.states.length = 0;
  qa.memos.length = 0;
  qa.reopen.mockReset();
  qa.createRecovery.mockReset();
  qa.createSubmission.mockReset();
  qa.createLocalSubmission.mockReset();
  qa.retainImport.mockReset();
  vi.unstubAllEnvs();
  qa.revoked.clear();
});

it("keeps the root composer interactive if its hosted cancellation fails to remove the sheet", () => {
  const staging = createCaptureStaging(vi.fn(), () => true, { accountId: "account-a", tripPrior: null });
  const hide = vi.spyOn(staging, "hide");
  const onCancel = vi.fn();
  const props = { draftStaging: staging, isCurrent: () => true, onCancel, hostedComposer: true };
  const composer = render(props);
  composer.props.onClose();
  expect(onCancel).toHaveBeenCalledOnce();
  expect(hide).not.toHaveBeenCalled();
  composer.props.onText("Retained locally");
  expect(staging.getDraftSnapshot().editorText).toBe("Retained locally");
});

it("requalifies the same retained job on Review return and ignores events while its old lease is closed", async () => {
  const staging = createCaptureStaging(vi.fn(), () => true, { accountId: "account-a", tripPrior: null });
  const model = { batch: { accountId: "account-a", jobId: "job-a", context: {} }, inputs: [] };
  qa.reopen.mockResolvedValue(model);
  const first = vi.fn(() => true);
  const props = {
    draftStaging: staging, isCurrent: first, activityScope: first, onCancel: vi.fn(),
    hostedComposer: true, accountId: "account-a", jobId: "job-a",
  };
  render(props);
  await vi.waitFor(() => expect(qa.reopen).toHaveBeenCalledExactlyOnceWith("job-a"));
  render(props);

  first.mockReturnValue(false);
  announceCaptureProcessingActivity("account-a", "job-a");
  expect(qa.reopen).toHaveBeenCalledTimes(1);
  const returned = () => true;
  render({ ...props, isCurrent: returned, activityScope: returned });
  await vi.waitFor(() => expect(qa.reopen).toHaveBeenCalledTimes(2));

  announceCaptureProcessingActivity("account-b", "job-a");
  announceCaptureProcessingActivity("account-a", "job-b");
  announceCaptureProcessingActivity("account-a", "job-a");
  await vi.waitFor(() => expect(qa.reopen).toHaveBeenCalledTimes(3));
  expect(qa.reopen.mock.calls).toEqual([["job-a"], ["job-a"], ["job-a"]]);
});

it("keeps a covered manual fallback lease only for the original Batch and Trip assignment", async () => {
  const staging = createCaptureStaging(vi.fn(), () => true, { accountId: "account-a", tripPrior: null });
  const model = {
    batch: { accountId: "account-a", jobId: "job-a", batchId: "batch-a", context: {} },
    inputs: [], assignedTripId: "trip-a",
  };
  qa.reopen.mockResolvedValue(model);
  const admission = vi.fn(() => true);
  const open = vi.fn<(request: ImportManualRequest) => void>();
  const props = {
    draftStaging: staging, isCurrent: admission, activityScope: () => true, onCancel: vi.fn(),
    onOpenManualFallback: open, hostedComposer: true, accountId: "account-a", jobId: "job-a",
  };
  render(props);
  await vi.waitFor(() => expect(qa.reopen).toHaveBeenCalledOnce());
  let progress: any;
  await vi.waitFor(() => {
    progress = render(props).props.content.props.children[0]?.props.children.props;
    expect(progress?.isCurrent()).toBe(true);
  });
  progress.onOpenManualFallback();
  expect(open).toHaveBeenCalledOnce();
  const lease = open.mock.calls[0][0];
  expect(lease.tripId).toBe("trip-a");

  admission.mockReturnValue(false);
  expect(lease.isBatchCurrent()).toBe(true);
  progress.onOpenManualFallback();
  expect(open).toHaveBeenCalledOnce();

  qa.reopen.mockResolvedValue({ ...model, assignedTripId: "trip-b" });
  announceCaptureProcessingActivity("account-a", "job-a");
  await vi.waitFor(() => expect(qa.reopen).toHaveBeenCalledTimes(2));
  render(props);
  expect(lease.isBatchCurrent()).toBe(false);

  admission.mockReturnValue(true);
  qa.reopen.mockResolvedValue(model);
  announceCaptureProcessingActivity("account-a", "job-a");
  await vi.waitFor(() => expect(qa.reopen).toHaveBeenCalledTimes(3));
  await vi.waitFor(() => {
    progress = render(props).props.content.props.children[0]?.props.children.props;
    expect(progress?.model).toEqual(model);
    expect(progress.isCurrent()).toBe(true);
  });
  expect(lease.isBatchCurrent()).toBe(false);
  progress.onOpenManualFallback();
  expect(open).toHaveBeenCalledTimes(2);
  expect(open.mock.calls[1][0].isBatchCurrent()).toBe(true);
});

it("removes an open historical original and invalidates its old preview and recovery callbacks", async () => {
  const accountId = "account-a", tripId = "trip-a", jobId = "job-a";
  const staging = createCaptureStaging(vi.fn(), () => true, { accountId, tripPrior: null });
  const model = {
    batch: { accountId, jobId, batchId: "batch-a", context: {} },
    assignedTripId: tripId,
    inputs: [{ id: "input-a", revision: 1 }],
    availableActions: { reacquireInputIds: ["input-a"] },
  };
  qa.reopen.mockResolvedValue(model);
  let acquisitionCurrent: (() => boolean) | undefined;
  let release: (() => void) | undefined;
  const run = vi.fn(async (_progress, current: () => boolean) => {
    acquisitionCurrent = current;
    await new Promise<void>((resolve) => { release = resolve; });
    if (!current()) throw Error("Capture recovery acquisition closed");
    return model;
  });
  const readReceipt = vi.fn();
  qa.createRecovery.mockResolvedValue({ run, recover: readReceipt });
  const props = { accountId, jobId, draftStaging: staging, isCurrent: () => true,
    onCancel: vi.fn(), hostedComposer: true };
  const draw = () => render(props).props.content;
  draw();
  let progress: any;
  await vi.waitFor(() => {
    progress = draw().props.children[0]?.props.children.props;
    expect(progress?.model).toEqual(model);
    expect(progress.isCurrent()).toBe(true);
  });
  progress.onOpenHistoricalMaterial("capture-original", tripId);
  const original = draw().props.children[1];
  expect(original.type).toBe("Documents");
  expect(original.props).toMatchObject({
    accountId, tripId, captureId: "capture-original", originalBatchId: "batch-a",
  });
  progress.onRecover("input-a");
  await vi.waitFor(() => expect(acquisitionCurrent?.()).toBe(true));
  qa.revoked.add(tripId);
  const generation = getAccountGeneration();
  qa.listen?.({ accountId: "someone-else", generation, journeyIds: [tripId] });
  qa.listen?.({ accountId, generation: generation + 1, journeyIds: [tripId] });
  qa.listen?.({ accountId, generation, journeyIds: ["other-trip"] });
  expect(draw().props.children[1]?.type).toBe("Documents");
  qa.listen?.({ accountId, generation, journeyIds: [tripId] });
  await vi.waitFor(() => expect(draw().props.accessibilityRole).toBe("alert"));
  expect(original.props.isCurrent()).toBe(false);
  expect(acquisitionCurrent?.()).toBe(false);
  release?.();
  await vi.waitFor(() => expect(run).toHaveBeenCalledOnce());
  expect(readReceipt).not.toHaveBeenCalled();
  progress.onRecover("input-a");
  expect(qa.createRecovery).toHaveBeenCalledOnce();
});

it("keeps a cold-reopened denied Trip history closed from its first qualified render", async () => {
  const accountId = "account-a", tripId = "trip-a", jobId = "job-a";
  const staging = createCaptureStaging(vi.fn(), () => true, { accountId, tripPrior: null });
  qa.revoked.add(tripId);
  qa.reopen.mockResolvedValue({
    batch: { accountId, jobId, batchId: "batch-a", context: {} },
    assignedTripId: tripId, inputs: [],
  });
  const props = { accountId, jobId, draftStaging: staging, isCurrent: () => true,
    onCancel: vi.fn(), hostedComposer: true };
  render(props);
  await vi.waitFor(() => expect(render(props).props.content.props.accessibilityRole).toBe("alert"));
  expect(qa.reopen).toHaveBeenCalledExactlyOnceWith(jobId);
  expect(qa.createRecovery).not.toHaveBeenCalled();
});


it.each([false, true])("only ordinary fresh Capture waits for a durable owner pin (localOnly %s)", async (localOnly) => {
  vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "dev");
  const accountId = "account-a", tripId = "trip-a";
  const staging = createCaptureStaging(vi.fn(), () => true, { accountId, tripPrior: tripId });
  const model = {
    batch: { accountId, jobId: "fresh-job", batchId: "fresh-batch", context: { tripPrior: { id: tripId } } },
    allInputsAccepted: true,
    inputs: [],
  };
  const submit = vi.fn(async (_roster: unknown, progress: (value: typeof model) => void) => {
    progress(model);
    return model;
  });
  qa.createSubmission.mockResolvedValue({ submit });
  qa.createLocalSubmission.mockResolvedValue({ submit });
  let retained!: () => void;
  qa.retainImport.mockImplementation(() => new Promise<void>((resolve) => { retained = resolve; }));
  const props = {
    accountId, tripPrior: tripId, draftStaging: staging, isCurrent: () => true,
    onCancel: vi.fn(), hostedComposer: true, validateTripPrior: async () => true,
    ...(localOnly && { localScope: { accountId, generation: getAccountGeneration() } }),
  };
  render(props).props.onText("source");
  render(props).props.onSubmit();
  await vi.waitFor(() => expect(submit).toHaveBeenCalledOnce());
  if (localOnly) {
    expect(qa.createSubmission).not.toHaveBeenCalled();
    expect(qa.createLocalSubmission).toHaveBeenCalledOnce();
    expect(qa.retainImport).not.toHaveBeenCalled();
  } else {
    expect(qa.createLocalSubmission).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(qa.retainImport).toHaveBeenCalledExactlyOnceWith(model, "LOCAL_FIRST"));
    expect(render(props).props.content.props.model).toBeNull();
    retained();
  }
  await vi.waitFor(() => expect(render(props).props.content.props.model).toEqual(model));
});

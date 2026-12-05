import { beforeEach, expect, it, vi } from "vitest";
import { Children, isValidElement, type ReactNode } from "react";
import type { CaptureJobReadModel } from "@/domain/capture/captureSubmission";
import { UniversalCaptureResults, type HistoricalAnalysisStatus, type ImportProgressAction } from "./UniversalCaptureResults";

const h = vi.hoisted(() => ({
  refs: [] as { current: unknown }[],
  cursor: 0,
  effects: [] as (() => void | (() => void))[],
  read: vi.fn(),
  start: vi.fn(),
  recover: vi.fn(),
  continueUpload: vi.fn(),
  resumeUnstarted: vi.fn(),
  onProgressAction: vi.fn<(action: ImportProgressAction | null) => void>(),
  submitStarted: false,
  current: true,
  state: {} as Record<string, unknown>,
}));
// Reuse the existing Capture lifecycle hook harness; no renderer or transport replacement.
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useRef(initial: unknown) {
    return h.refs[h.cursor++] ?? (h.refs[h.cursor - 1] = { current: initial });
  },
  useEffect(effect: () => void | (() => void)) {
    h.effects.push(effect);
  },
  useLayoutEffect(effect: () => void | (() => void)) {
    h.effects.push(effect);
  },
  useState() {
    return [h.submitStarted, (value: boolean) => { h.submitStarted = value; }];
  },
}));
vi.mock("react-native", () => ({
  AppState: {},
  View: "div",
  StyleSheet: { create: (v: unknown) => v },
}));
vi.mock("./useUniversalCapture", () => ({ useUniversalCapture: () => h.state }));
vi.mock("./ImportActivityList", () => ({ ImportActivityList: () => null }));
vi.mock("./UniversalP1SourceReviewForm", () => ({
  UniversalP1SourceReviewForm: () => null,
}));
vi.mock("./useUniversalP1Admission", () => ({ useUniversalP1Admission: () => ({}) }));
vi.mock("@/data/repositories/importSubmissionRepository", () => ({
  readImportSubmission: h.read,
}));
vi.mock("@/data/operations/universalV3Review", () => ({
  openUniversalV3Review: vi.fn(),
  applyUniversalV3Batch: vi.fn(),
}));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale: () => "en" }));
vi.mock("@/ui/theme", () => ({ useThemedStyles: () => ({}), useUiTheme: () => ({}) }));
vi.mock("@/ui/controls", () => ({
  UiText: "span",
  UiSection: "section",
  UiButton: "button",
}));
vi.mock("@/components/AppIcon", () => ({ AppIcon: "i" }));
const model = {
  allInputsAccepted: true,
  batch: { batchId: "original", jobId: "job", context: { tripPrior: { id: "trip" } } },
} as CaptureJobReadModel;
const current = () => h.current;
let rendered: ReactNode;
function draw(historical = false, originalAnalysisOnly = false, onHistoricalAnalysisStatus?: (action: HistoricalAnalysisStatus | null) => void) {
  h.cursor = 0;
  h.effects = [];
  rendered = UniversalCaptureResults({ model, isCurrent: current, historical, originalAnalysisOnly, onHistoricalAnalysisStatus, onProgressAction: h.onProgressAction });
  return h.effects.map((effect) => effect());
}
beforeEach(() => {
  vi.clearAllMocks();
  h.refs = [];
  h.submitStarted = false;
  h.current = true;
  h.read.mockResolvedValue({ batchId: "original", confirmed: false });
  h.state = {
    localFirstSelected: true,
    localFirst: { state: "NEEDS_ACTION" },
    busy: false,
    canStart: true,
    unavailable: false,
    start: h.start,
    recover: h.recover,
    continueUpload: h.continueUpload,
    resumeUnstarted: h.resumeUnstarted,
  };
});
it.each(["NEEDS_ACTION", "WAITING_INPUT"])(
  "continues retained Submit from %s once, without confirming Save",
  async (state) => {
    h.state.localFirst = { state };
    draw();
    await Promise.resolve();
    draw();
    await Promise.resolve();
    expect(h.read).toHaveBeenCalledOnce();
    expect(h.start).toHaveBeenCalledOnce();
  },
);
it.each(["PROCESSING", "OUTCOME_UNKNOWN", "REVIEW_READY"])(
  "never restarts %s",
  async (state) => {
    h.state.localFirst = { state };
    draw();
    await Promise.resolve();
    expect(h.read).not.toHaveBeenCalled();
    expect(h.start).not.toHaveBeenCalled();
  },
);
it("keeps historical Activity read-only without an owning no-intake check", async () => {
  h.state.localFirst = null;
  draw(true);
  await Promise.resolve();
  expect(h.read).not.toHaveBeenCalled();
  expect(h.start).not.toHaveBeenCalled();
  expect(resumeButton()).toBeUndefined();
});
function resumeButton() {
  return isValidElement<{ children: ReactNode }>(rendered)
    ? Children.toArray(rendered.props.children).find((child) =>
        isValidElement<{ label?: string; onPress(): void }>(child) &&
        child.props.label === "Analyze saved materials")
    : undefined;
}
it("offers explicit Analyze for one eligible historical Submit without auto-starting", () => {
  h.state.canResumeUnstarted = true;
  draw(true, true);
  expect(h.start).not.toHaveBeenCalled();
  const button = resumeButton();
  expect(isValidElement<{ onPress(): void }>(button)).toBe(true);
  if (isValidElement<{ onPress(): void }>(button)) button.props.onPress();
  expect(h.resumeUnstarted).toHaveBeenCalledOnce();
});
it("keeps the original text history path read-only when the legacy transport offers Start", () => {
  h.state.localFirstSelected = false;
  h.state.localFirst = null;
  h.state.attempted = true;
  h.state.canStart = true;
  draw(true, true);
  expect(rendered).toMatchObject({ type: "section" });
  expect(h.start).not.toHaveBeenCalled();
  expect(resumeButton()).toBeUndefined();
});
it("never starts Analyze from a composer without a retained Submit", async () => {
  h.read.mockResolvedValue(null);
  draw();
  await Promise.resolve();
  expect(h.start).not.toHaveBeenCalled();
});
it("discards a retained-intent read when its Form scope closes", async () => {
  let resolve!: (value: unknown) => void;
  h.read.mockReturnValue(
    new Promise((done) => {
      resolve = done;
    }),
  );
  const cleanup = draw();
  cleanup.forEach((stop) => stop?.());
  resolve({ batchId: "original", confirmed: false });
  await Promise.resolve();
  expect(h.start).not.toHaveBeenCalled();
});


it("offers read-only status in the top bar when progress cannot confirm a batch state", () => {
  h.state.unavailable = true;
  h.state.localFirst = { state: "WAITING_INPUT" };
  draw();
  const action = h.onProgressAction.mock.lastCall?.[0];
  expect(action).toMatchObject({ label: "Check processing status", jobId: "job" });
  action?.onPress();
  expect(h.recover).toHaveBeenCalledOnce();
  expect(h.read).not.toHaveBeenCalled();
  expect(h.continueUpload).not.toHaveBeenCalled();
});

it("continues a confirmed partial upload from the top bar only after rechecking the original Submit", async () => {
  h.state.localFirst = { state: "WAITING_INPUT" };
  draw();
  await Promise.resolve();
  expect(h.start).toHaveBeenCalledOnce();

  const cleanup = draw();
  const action = h.onProgressAction.mock.lastCall?.[0];
  expect(action).toMatchObject({ label: "Continue upload", jobId: "job" });
  action?.onPress();
  action?.onPress();
  await Promise.resolve();
  expect(h.read).toHaveBeenCalledTimes(2);
  expect(h.continueUpload).toHaveBeenCalledOnce();

  cleanup.forEach((stop) => stop?.());
  action?.onPress();
  expect(h.onProgressAction).toHaveBeenLastCalledWith(null);
  expect(h.continueUpload).toHaveBeenCalledOnce();
});

it.each(["missing intent", "closed view", "exit pending"] as const)(
  "keeps an explicit continue read-only if its check finds %s",
  async (failure) => {
    h.submitStarted = true;
    h.state.localFirst = { state: "WAITING_INPUT" };
    // Isolate the toolbar from the automatic foreground Submit.
    h.state.unavailable = true;
    let settle!: (value: unknown) => void;
    h.read.mockReturnValueOnce(new Promise((resolve) => { settle = resolve; }));
    const cleanup = draw();
    h.onProgressAction.mock.lastCall?.[0]?.onPress();
    expect(h.read).toHaveBeenCalledOnce();
    if (failure === "closed view") cleanup.forEach((stop) => stop?.());
    if (failure === "exit pending") h.current = false;
    settle(failure === "missing intent" ? null : { batchId: "original" });
    await Promise.resolve();
    expect(h.continueUpload).not.toHaveBeenCalled();
    expect(h.start).not.toHaveBeenCalled();
  },
);

it.each(["PROCESSING", "OUTCOME_UNKNOWN", "REVIEW_READY"])(
  "does not offer a new upload for %s or on historical Activity",
  (state) => {
    h.submitStarted = true;
    h.state.localFirst = { state };
    draw();
    h.state.localFirst = { state: "WAITING_INPUT" };
    draw(true);
    expect(h.onProgressAction).not.toHaveBeenCalled();
    expect(h.continueUpload).not.toHaveBeenCalled();
  },
);


it("exposes only original read recovery to the historical status card on UNKNOWN", () => {
  h.state.localFirst = { state: "OUTCOME_UNKNOWN" };
  const observe = vi.fn<(action: HistoricalAnalysisStatus | null) => void>();
  const cleanups = draw(true, true, observe);
  const action = observe.mock.lastCall?.[0]?.action;
  expect(action?.kind).toBe("check");
  expect(rendered).toBeNull();
  action?.onPress();
  expect(h.recover).toHaveBeenCalledOnce();
  expect(h.start).not.toHaveBeenCalled();
  expect(h.resumeUnstarted).not.toHaveBeenCalled();
  cleanups.forEach((cleanup) => cleanup?.());
  action?.onPress();
  expect(h.recover).toHaveBeenCalledOnce();
});

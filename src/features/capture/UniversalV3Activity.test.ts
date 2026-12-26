import { createElement } from "react";
import { createRequire } from "node:module";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { UniversalV3Activity } from "./UniversalCaptureResults";
import type { CaptureJobReadModel } from "@/domain/capture/captureSubmission";
import type { UniversalV3ExecutionStatus } from "@/data/api/universalV3Contracts";
import { emptyCoreGraph } from "@/domain/trip/tripCoreV2Mutation";
import { setUiLocale, t } from "@/ui/locale";
const { renderToStaticMarkup } = createRequire(import.meta.url)("react-dom/server");
const h = vi.hoisted(() => ({
  slots: [] as any[],
  cursor: 0,
  effects: [] as (() => void)[],
  check: vi.fn(),
  open: vi.fn(),
  confirm: vi.fn(),
  current: true,
  children: [] as any[],
  retained: vi.fn(),
  submission: vi.fn(),
  updateSubmission: vi.fn(),
  buttons: new Map<string, any>(),
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  lazy: () => (p: any) => {
    h.children.push(p);
    return null;
  },
  useState: (initial: unknown) => {
    const i = h.cursor++;
    if (!(i in h.slots)) h.slots[i] = initial;
    return [
      h.slots[i],
      (v: any) => {
        h.slots[i] = typeof v === "function" ? v(h.slots[i]) : v;
      },
    ];
  },
  useRef: (initial: unknown) => {
    const i = h.cursor++;
    if (!(i in h.slots)) h.slots[i] = { current: initial };
    return h.slots[i];
  },
  useEffect: (effect: () => (() => void) | void, deps: unknown[]) => {
    const i = h.cursor++,
      old = h.slots[i];
    if (!old || deps.some((v, j) => !Object.is(v, old.deps[j])))
      h.effects.push(() => {
        old?.cleanup?.();
        h.slots[i] = { deps, cleanup: effect() };
      });
  },
}));
vi.mock("@/data/operations/universalV3Activity", async (original) => ({
  ...(await original<typeof import("@/data/operations/universalV3Activity")>()),
  readV3UnknownCandidates: async () => new Set(),
  readRetainedUniversalV3Results: h.retained,
}));
vi.mock("@/components/AppIcon", () => ({ AppIcon: () => null }));
vi.mock("@/ui/theme", () => ({ useThemedStyles: () => ({}), useUiTheme: () => ({}) }));
vi.mock("./useUniversalCapture", () => ({ useUniversalCapture: vi.fn() }));
vi.mock("./useUniversalP1Admission", () => ({ useUniversalP1Admission: vi.fn() }));
vi.mock("@/data/repositories/importSubmissionRepository", () => ({
  readImportSubmission: h.submission,
  updateImportSubmission: h.updateSubmission,
}));
vi.mock("@/data/operations/universalV3Review", async (original) => ({
  ...(await original<typeof import("@/data/operations/universalV3Review")>()),
  openUniversalV3Review: h.open,
}));
vi.mock("react-native", () => ({
  ActivityIndicator: () => null,
  View: "div",
  Pressable: "button",
  StyleSheet: { create: (v: unknown) => v },
  AppState: { currentState: "active", addEventListener: () => ({ remove: vi.fn() }) },
}));
vi.mock("@/ui/controls", () => ({
  UiText: (p: any) => createElement("span", {}, p.children),
  UiSection: (p: any) => createElement("section", {}, p.title, p.children),
  UiButton: (p: any) => {
    h.buttons.set(p.label, p);
    return createElement("button", {}, p.label);
  },
}));
const model = {
  batch: {
    createdAt: "2026-11-14T00:00:00Z",
    accountId: "actor",
    batchId: "batch-a",
    jobId: "original-job",
    context: { tripPrior: { id: "original-trip" } },
  },
  inputs: [],
} as unknown as CaptureJobReadModel;
const execution = {
  state: "REVIEW_READY",
  taskId: "original-task",
  candidates: [
    {
      candidateId: "a",
      kind: "P1",
      subtype: "PLAN",
      documentIds: [],
      fields: { title: "Harbour walk", "schedule.start.local_date": "2026-11-23" },
    },
  ],
} as Extract<UniversalV3ExecutionStatus, { state: "REVIEW_READY" }>;
function render(extra: Partial<Parameters<typeof UniversalV3Activity>[0]> = {}) {
  h.cursor = 0;
  h.effects = [];
  h.children = [];
  h.buttons.clear();
  const html = renderToStaticMarkup(
    createElement(UniversalV3Activity, {
      model,
      execution,
      unavailable: false,
      formatUnavailable: false,
      isCurrent: () => h.current,
      ...extra,
    }),
  );
  h.effects.forEach((run) => run());
  return html;
}

it("shows actionable format guidance before any model result", () => {
  const html = render({ execution: null, formatUnavailable: true });
  expect(html).toContain(t("capture.ai.v3.formatUnavailable"));
  expect(html).not.toContain(t("capture.progress.closeHint"));
});

it("shows the specific instruction after the backend rejects the retained PDF", () => {
  const html = render({ execution: { state: "NEEDS_ACTION", materialFailure: "PDF_REJECTED" }, formatUnavailable: true });
  expect(html).toContain(t("capture.ai.v3.pdfRejected"));
  expect(html).not.toContain(t("capture.ai.v3.formatUnavailable"));
});
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  h.slots = [];
  h.current = true;
  h.retained.mockResolvedValue(null);
  h.submission.mockResolvedValue(null);
  h.check.mockResolvedValue("VERIFIED");
  h.open.mockResolvedValue({
    resultOperations: async () => ({
      snapshot: { actor: { active: true }, graph: emptyCoreGraph() },
      operations: [],
    }),
    check: h.check,
    confirm: h.confirm,
    batch: (candidates: typeof execution.candidates) =>
      candidates.map((candidate) => ({
        candidate,
        members: [candidate.candidateId],
        disposition: "NEW",
        decision: { action: "NEW" },
      })),
  });
  setUiLocale("en");
});
afterEach(() => {
  h.slots.forEach((s) => s?.cleanup?.());
  vi.useRealTimers();
});
it.each([true, false])("checks a retained confirmed candidate with readOnly=%s", async (readOnly) => {
  h.submission.mockResolvedValue({
    version: 1,
    accountId: model.batch.accountId,
    batchId: model.batch.batchId,
    tripId: "original-trip",
    confirmed: true,
    resolutions: {},
  });
  h.check.mockResolvedValue("UNCONFIRMED");
  h.confirm.mockResolvedValue("VERIFIED");
  render({ readOnly });
  await vi.advanceTimersByTimeAsync(0);
  expect(h.check).toHaveBeenCalledWith(execution.candidates[0]);
  expect(h.confirm).toHaveBeenCalledTimes(readOnly ? 0 : 1);
});

it("reopen reads original receipts automatically and never invokes Confirm or dispatch", async () => {
  render();
  await vi.advanceTimersByTimeAsync(0);
  expect(render()).toContain(t("capture.activityStatus.complete"));
  expect(h.open).toHaveBeenCalledExactlyOnceWith(model, "MANUAL");
  expect(h.check).toHaveBeenCalledExactlyOnceWith(execution.candidates[0]);
  await vi.advanceTimersByTimeAsync(15000);
  expect(h.check).toHaveBeenCalledOnce();
  expect(h.confirm).not.toHaveBeenCalled();
});

it("refreshes the mounted progress from original receipts when returning from Review", async () => {
  const onOpenReview = vi.fn();
  h.check.mockResolvedValue("REVIEW_REQUIRED");
  render({ onOpenReview });
  await vi.advanceTimersByTimeAsync(0);
  expect(render({ onOpenReview })).toContain(t("capture.results.awaitingReview"));
  h.buttons.get(t("capture.results.reviewPlans")).onPress();
  expect(onOpenReview).toHaveBeenCalledExactlyOnceWith("original-job");
  render({ onOpenReview, progressFocused: false });
  h.retained.mockResolvedValue({
    results: [{
      itemId: "saved-item", title: "Harbour walk", family: "P1",
      action: "created", state: "complete", documentIds: [],
    }],
    operations: [],
    observations: { a: "VERIFIED" },
  });
  render({ onOpenReview, progressFocused: true });
  await vi.advanceTimersByTimeAsync(0);
  const returned = render({ onOpenReview, progressFocused: true });
  expect(returned).toContain(t("capture.activityStatus.complete"));
  expect(returned).not.toContain(t("capture.results.awaitingReview"));
  expect(h.retained).toHaveBeenLastCalledWith(model, execution.candidates);
  expect(h.confirm).not.toHaveBeenCalled();
});

it("keeps checking the reviewed operation without reapplying a confirmed plan", async () => {
  const onOpenReview = vi.fn();
  h.check.mockResolvedValue("REVIEW_REQUIRED");
  render({ onOpenReview });
  await vi.advanceTimersByTimeAsync(0);
  render({ onOpenReview });
  h.buttons.get(t("capture.results.reviewPlans")).onPress();
  render({ onOpenReview, progressFocused: false });
  h.submission.mockResolvedValue({
    version: 1, accountId: model.batch.accountId, batchId: model.batch.batchId,
    tripId: "original-trip", confirmed: true,
    resolutions: { a: { candidate: execution.candidates[0], decision: { action: "NEW" } } },
  });
  h.check.mockResolvedValue("UNCONFIRMED");
  render({ onOpenReview, progressFocused: true });
  await vi.advanceTimersByTimeAsync(0);
  expect(h.check).toHaveBeenCalledTimes(2);
  expect(h.confirm).not.toHaveBeenCalled();
  h.check.mockResolvedValue("REVIEW_REQUIRED");
  await vi.advanceTimersByTimeAsync(5000);
  render({ onOpenReview, progressFocused: true });
  expect(h.check).toHaveBeenCalledTimes(3);
  expect(h.confirm).not.toHaveBeenCalled();
  h.buttons.get(t("capture.results.reviewPlans")).onPress();
  expect(onOpenReview).toHaveBeenCalledTimes(2);
});

it("honors a new explicit Progress confirmation after a canceled Review", async () => {
  const onOpenReview = vi.fn();
  const intent = {
    version: 1, accountId: model.batch.accountId, batchId: model.batch.batchId,
    tripId: "original-trip", confirmed: false, resolutions: {},
  };
  h.submission.mockResolvedValue(intent);
  h.check.mockResolvedValue("REVIEW_REQUIRED");
  render({ onOpenReview });
  await vi.advanceTimersByTimeAsync(0);
  render({ onOpenReview });
  h.buttons.get(t("capture.results.reviewPlans")).onPress();
  render({ onOpenReview, progressFocused: false });
  h.check.mockResolvedValue("UNCONFIRMED");
  render({ onOpenReview, progressFocused: true });
  await vi.advanceTimersByTimeAsync(0);
  render({ onOpenReview, progressFocused: true });
  expect(h.confirm).not.toHaveBeenCalled();
  h.updateSubmission.mockImplementationOnce(async (_model, edit) => {
    const confirmed = edit(intent);
    h.submission.mockResolvedValue(confirmed);
    return confirmed;
  });
  h.confirm.mockResolvedValue("VERIFIED");
  h.buttons.get(t("capture.admission.confirmBatch")).onPress();
  await vi.advanceTimersByTimeAsync(0);
  render({ onOpenReview, progressFocused: true });
  await vi.advanceTimersByTimeAsync(0);
  expect(h.updateSubmission).toHaveBeenCalledTimes(1);
  expect(h.confirm).toHaveBeenCalledExactlyOnceWith(execution.candidates[0], { action: "NEW" });
});
it("association-pending stays incomplete and only polls receipts; dismissal stops reads", async () => {
  h.check.mockResolvedValue("ITEM_VERIFIED_RELATION_PENDING");
  render();
  await vi.advanceTimersByTimeAsync(0);
  expect(render()).toContain(t("capture.activityStatus.association"));
  expect(render()).not.toContain(t("capture.activityStatus.complete"));
  await vi.advanceTimersByTimeAsync(5000);
  expect(h.check).toHaveBeenCalledTimes(2);
  expect(h.open).toHaveBeenCalledOnce();
  h.slots.forEach((s) => s?.cleanup?.());
  await vi.advanceTimersByTimeAsync(20000);
  expect(h.check).toHaveBeenCalledTimes(2);
  expect(h.confirm).not.toHaveBeenCalled();
});
it("only shows recognition in progress after an owning processing status", () => {
  const waiting = render({ execution: { state: "NEEDS_ACTION" } });
  expect(waiting).toContain(t("capture.steps.next"));
  expect(waiting).not.toContain(t("capture.steps.current"));

  const processing = { state: "PROCESSING", taskId: "original-task" } as const;
  const failedRead = render({ execution: processing, unavailable: true });
  expect(failedRead).toContain(t("capture.steps.paused"));
  expect(failedRead).not.toContain(t("capture.steps.current"));

  expect(render({ execution: processing })).toContain(t("capture.steps.current"));
});

it("offline pre-confirmation reads retain recognized facts without inventing an UNKNOWN write", async () => {
  h.open.mockRejectedValue(Error("OFFLINE"));
  render();
  await vi.advanceTimersByTimeAsync(0);
  const html = render();
  expect(html).toContain(t("capture.activityStatus.checking"));
  expect(html).toContain(t("capture.ux.reviewReadUnavailable"));
  expect(html).toContain("Harbour walk");
  expect(html).toContain("2026-11-23");
  expect(h.confirm).not.toHaveBeenCalled();
});
it("an invalidated account/sheet discards late results", async () => {
  let resolve!: (owner: unknown) => void;
  h.open.mockReturnValue(
    new Promise((r) => {
      resolve = r;
    }),
  );
  render();
  h.current = false;
  resolve({ check: h.check, batch: () => [] });
  await vi.advanceTimersByTimeAsync(0);
  expect(h.check).not.toHaveBeenCalled();
});

it.each(["en", "zh-Hans"] as const)(
  "renders localized checking and verified copy in %s",
  async (locale) => {
    setUiLocale(locale);
    expect(render()).toContain(t("capture.activityStatus.checking"));
    await vi.advanceTimersByTimeAsync(0);
    const verified = render();
    expect(verified).toContain(t("capture.activityStatus.complete"));
    expect(verified).not.toContain(t("capture.results.noNew"));
  },
);

it("return navigation uses the Batch Trip/job identity and ignores invalidated clicks", async () => {
  const go = vi.fn();
  h.retained.mockResolvedValue({
    results: [{
      itemId: "saved-item",
      title: "Harbour walk",
      family: "P1",
      action: "created",
      state: "complete",
      documentIds: [],
    }],
    operations: [],
    observations: { a: "VERIFIED" },
  });
  render({ onReturnToTrip: go });
  expect(h.buttons.has(t("capture.results.day"))).toBe(false);
  await vi.advanceTimersByTimeAsync(0);
  render({ onReturnToTrip: go });
  h.buttons.get(t("capture.results.day")).onPress();
  expect(go).toHaveBeenCalledExactlyOnceWith("day", "original-trip", "original-job", [
    "saved-item",
  ]);
  go.mockClear();
  h.current = false;
  h.buttons.get(t("capture.results.day")).onPress();
  expect(go).not.toHaveBeenCalled();
});

vi.mock("./ImportActivityList", () => ({ ImportActivityList: () => null }));
vi.mock("./UniversalP1SourceReviewForm", () => ({
  UniversalP1SourceReviewForm: () => null,
}));

it("an explicit execution UNKNOWN survives a previous pre-confirmation read failure", async () => {
  h.open.mockRejectedValue(Error("OFFLINE"));
  render();
  await vi.advanceTimersByTimeAsync(0);
  const html = render({
    execution: { state: "OUTCOME_UNKNOWN" } as UniversalV3ExecutionStatus,
  });
  expect(html).toContain(t("capture.activityStatus.uncertain"));
  expect(html).not.toContain(t("capture.ux.reviewReadUnavailable"));
  expect(h.confirm).not.toHaveBeenCalled();
});

it("cold results use formal retained evidence even when the Backend is unavailable", async () => {
  h.retained.mockResolvedValue({
    results: [],
    operations: [],
    observations: { a: "VERIFIED" },
  });
  h.open.mockRejectedValue(Error("OFFLINE"));
  render();
  await vi.advanceTimersByTimeAsync(0);
  expect(render()).toContain(t("capture.activityStatus.complete"));
  expect(h.open).not.toHaveBeenCalled();
  expect(h.confirm).not.toHaveBeenCalled();
});

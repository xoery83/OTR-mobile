import { createElement, type ReactNode } from "react";
import { createRequire } from "node:module";
import { beforeEach, expect, it, vi } from "vitest";
import { setUiLocale, t } from "@/ui/locale";
import { uiPalette } from "@/ui/palette";
import { HistoricalImportBatchDetail } from "./HistoricalImportBatchDetail";

const { renderToStaticMarkup } = createRequire(import.meta.url)("react-dom/server");
const mock = vi.hoisted(() => ({
  readback: null as unknown,
  request: "loaded",
  analysisProgress: "checking",
  localFormat: "unverified",
  expanded: false,
  buttons: new Map<string, () => void>(),
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (initial: unknown) => [
    initial === null
      ? mock.readback
      : initial === "loading"
        ? mock.request
        : initial === "checking"
          ? mock.analysisProgress
          : initial === "unverified"
            ? mock.localFormat
          : initial === false
            ? mock.expanded
          : typeof initial === "function" ? initial() : initial,
    vi.fn(),
  ],
}));
vi.mock("@/components/AppIcon", () => ({ AppIcon: () => null }));
vi.mock("./CaptureActivity", () => ({ captureActivityTime: () => "Original time" }));
vi.mock("react-native", () => ({
  Pressable: ({ children }: { children: ReactNode }) =>
    createElement("div", null, children),
  View: "div",
  ActivityIndicator: () => null,
  StyleSheet: { create: (styles: object) => styles, hairlineWidth: 1 },
}));
vi.mock("@/ui/theme", () => ({
  useUiTheme: () => uiPalette("light"),
  useThemedStyles: (styles: (colors: ReturnType<typeof uiPalette>) => unknown) =>
    styles(uiPalette("light")),
}));
vi.mock("@/ui/controls", () => ({
  UiText: ({ children }: { children: ReactNode }) =>
    createElement("span", null, children),
  UiSection: ({ title, children }: { title?: string; children: ReactNode }) =>
    createElement("section", null, title, children),
  UiButton: ({ label, onPress }: { label: string; onPress(): void }) => {
    mock.buttons.set(label, onPress);
    return createElement("button", null, label);
  },
}));

const saved = {
  itemId: "item-a",
  title: "Harbour walk",
  family: "P1",
  eventType: "activity",
  action: "created",
  state: "complete",
};
const props = {
  model: {
    batch: { context: { tripPrior: { id: "trip-a" } }, jobId: "original-job" },
    inputs: [{ id: "input-a", kind: "TEXT", state: "ACCEPTED", captureId: "capture-a" }],
  },
  activity: {
    recordedAt: "2026-11-21T02:46:00Z",
    counts: { selected: 1, accepted: 1 },
    recordedFacts: [],
  },
  tripName: "Original trip",
  isCurrent: () => true,
  onReview: vi.fn(),
  onOpenMaterial: vi.fn(),
  onOpenItem: vi.fn(),
} as unknown as Parameters<typeof HistoricalImportBatchDetail>[0];
const render = (options = props) =>
  renderToStaticMarkup(createElement(HistoricalImportBatchDetail, options)) as string;
beforeEach(() => {
  setUiLocale("en");
  mock.buttons.clear();
  mock.request = "loaded";
  mock.analysisProgress = "checking";
  mock.localFormat = "unverified";
  mock.expanded = false;
  vi.clearAllMocks();
});

it("explains an unsupported local original while keeping its unresolved remote status", () => {
  mock.readback = { state: "OUTCOME_UNKNOWN", items: [] };
  mock.localFormat = "unsupported";
  const result = render();
  expect(result).toContain(t("capture.ai.v3.originalFormatUnsupported"));
  expect(result).not.toContain(t("capture.ai.v3.formatUnavailable"));
  expect([...mock.buttons.keys()]).toContain(t("capture.importStatus.check"));
  expect(result).toContain(t("capture.importStatus.pendingHint"));
  expect(render({ ...props, focused: false })).not.toContain(t("capture.ai.v3.originalFormatUnsupported"));
});

it("renders a verified item before its retained material and leaves the batch outcome unconfirmed", () => {
  mock.readback = { state: "REVIEW_READY", items: [saved] };
  const result = render();
  expect(result).toContain("Partially added");
  expect(result).toContain("Added to trip · 1");
  expect(result).toContain("Plan");
  expect(result.indexOf("Harbour walk")).toBeLessThan(result.indexOf("Submitted text"));
  expect(result.match(/Original time/g)).toHaveLength(1);
  expect(result).not.toContain("Completed");
  expect([...mock.buttons.keys()]).toEqual(["Check status"]);
  expect(result).not.toContain("Processing history");
});

it("keeps saved results visible beside review and explicit unknown outcomes", () => {
  mock.readback = {
    state: "REVIEW_READY",
    items: [
      saved,
      { ...saved, itemId: "item-b", title: "Existing tour", action: "linked" },
    ],
    planned: { needsReview: 1 },
    observations: { original: "VERIFIED", other: "OUTCOME_UNKNOWN" },
  };
  const result = render();
  expect(result).toContain("Harbour walk");
  expect(result).toContain("Existing tour");
  expect(result).toContain("Needs Review · 1");
  expect(result).toContain("Some save outcomes are still unknown");
  expect([...mock.buttons.keys()]).toEqual(["Check status"]);
});

it.each(["en", "zh-Hans"] as const)(
  "shows the recorded failure beside the original and its recovery action in %s",
  (locale) => {
    setUiLocale(locale);
    mock.readback = null;
    const recoverInput = vi.fn();
    const options: Parameters<typeof HistoricalImportBatchDetail>[0] = {
      ...props,
      model: {
        ...props.model,
        inputs: [
          ...props.model.inputs,
          {
            ...props.model.inputs[0],
            id: "failed-file",
            kind: "FILE",
            state: "FAILED",
            captureId: null,
            acquisitionSource: "files",
            failureCode: "PAYLOAD_TOO_LARGE",
            originalFilename: "oversize.pdf",
          },
        ],
      },
      activity: {
        ...props.activity,
        counts: { selected: 2, accepted: 1, failed: 1, pending: 0 },
        recoveryInputIds: ["failed-file"],
      },
      recoverInput,
    };
    const result = render(options);
    expect(result).toContain(t("capture.accepted"));
    expect(result).toContain("oversize.pdf");
    expect(result).toContain(t("capture.failure.PAYLOAD_TOO_LARGE"));
    expect(result.split(t("capture.failure.PAYLOAD_TOO_LARGE"))).toHaveLength(2);
    expect(recoverInput).not.toHaveBeenCalled();
    mock.buttons.get(t("capture.continueMissing"))?.();
    expect(recoverInput).toHaveBeenCalledExactlyOnceWith("failed-file");
  },
);

it("does not treat an analysis abstention as a user decision and shows the rejected save", () => {
  mock.readback = {
    state: "REVIEW_READY",
    items: [],
    planned: { abstained: 1, needsReview: 0 },
    observations: { other: "REVIEW_REQUIRED" },
    operations: [{
      candidateId: "other",
      command: { target: { kind: "ITEM", id: "item-b" } },
      receipt: { operationId: "op-b", committedAt: props.activity.recordedAt, outcome: "REJECTED" },
    }],
  };
  const result = render();
  expect(result).toContain("Not added · 1");
  expect(result).toContain("The save request was rejected");
  expect(result).toContain("Import needs attention");
  expect(result).toContain("Submitted text");
  expect(result).not.toContain("Needs Review");
});

it("distinguishes the pending read from a retryable read error", () => {
  mock.readback = null;
  mock.request = "loading";
  expect(render()).toContain("Analysis pending");
  expect(mock.buttons.size).toBe(0);
  mock.request = "failed";
  expect(render()).toContain("Couldn’t check import results");
  expect([...mock.buttons.keys()]).toEqual(["Check status"]);
});

it("routes an unconfirmed text batch through the existing analysis flow without reopening settled or unknown work", () => {
  const renderAnalysis = vi.fn(() => createElement("aside", null, "Original analysis"));
  mock.readback = { state: "UNAVAILABLE", items: [] };
  expect(render({ ...props, renderAnalysis })).toContain("Original analysis");
  expect(renderAnalysis).toHaveBeenCalledOnce();
  renderAnalysis.mockClear();
  mock.readback = { state: "OUTCOME_UNKNOWN", items: [] };
  expect(render({ ...props, renderAnalysis })).not.toContain("Original analysis");
  mock.readback = { state: "REVIEW_READY", items: [saved] };
  expect(render({ ...props, renderAnalysis })).not.toContain("Original analysis");
  expect(renderAnalysis).not.toHaveBeenCalled();
});

it("puts expanded recorded events immediately under the disclosure", () => {
  vi.stubGlobal("__DEV__", false);
  try {
    mock.readback = { state: "REVIEW_READY", items: [] };
    const options = {
      ...props,
      activity: {
        ...props.activity,
        recordedFacts: [
          {
            id: "record-a",
            kind: "SUBMISSION_RECORDED" as const,
          inputId: null,
            at: props.activity.recordedAt,
          },
        ],
      },
    };
    expect(render(options)).not.toContain("Materials received");
    mock.expanded = true;
    expect(render(options)).toMatch(/Processing history.*Materials received/);
  } finally {
    vi.unstubAllGlobals();
  }
});

it.each(["en", "zh-Hans"] as const)("keeps item creation and document reconciliation distinct in %s import history", (locale) => {
  setUiLocale(locale);
  mock.expanded = true;
  const item = { kind: "ITEM", id: saved.itemId };
  const operation = (operationId: string, command: string, outcome: string, created: typeof item[] = [], changed: typeof item[] = []) => ({
    command: { command, target: item },
    receipt: { operationId, committedAt: props.activity.recordedAt, command, outcome, result: { created, changed } },
  });
  mock.readback = {
    state: "REVIEW_READY", items: [saved],
    operations: [
      operation("create-stay", "CREATE_ITEM", "APPLIED", [item]),
      operation("link-original", "RECONCILE_ITEM_DOCUMENTS", "APPLIED", [], [item]),
      operation("update-details", "SET_ITEM_TEXT", "APPLIED", [], [item]),
      operation("same-links", "RECONCILE_ITEM_DOCUMENTS", "NO_CHANGE"),
    ],
  };
  const result = render();
  expect(result).not.toContain(`>${t("capture.importStatus.addToTrip")}<`);
  for (const label of ["capture.history.itemAdded", "capture.history.documentLinksUpdated", "capture.history.itemUpdated", "capture.history.noChange"] as const)
    expect(result.split(`>${t(label)}<`)).toHaveLength(2);
});

it("keeps confirmed rows and a read-only Retry after a later read fails", () => {
  mock.readback = { state: "REVIEW_READY", items: [saved] };
  mock.request = "failed";
  const result = render();
  expect(result).toContain("Harbour walk");
  expect(result).toContain("Couldn’t check import results");
  expect([...mock.buttons.keys()]).toEqual(["Check status"]);
});
it("shows a reopened Guest batch as saved locally and keeps the original available", () => {
  mock.readback = null;
  const options = {
    ...props,
    model: { ...props.model, allInputsAccepted: true },
    localOnly: true,
  };
  const result = render(options);
  expect(result).toMatch(/<span>Saved locally<\/span><span>Original time<\/span>/);
  expect(result).not.toContain("Waiting to analyze");
  expect(result).toContain("Submitted text");
  expect(mock.buttons.has("Check status")).toBe(false);
});

it("shows Waiting and Processing distinctly and can check the original uncertain batch", () => {
  mock.readback = { state: "WAITING_INPUT", items: [] };
  expect(render()).toContain("Waiting to analyze");
  mock.readback = { state: "PROCESSING", items: [] };
  expect(render()).toContain("Analyzing");
  mock.readback = { state: "OUTCOME_UNKNOWN", items: [] };
  expect(render()).toContain("Analysis pending");
  expect([...mock.buttons.keys()]).toEqual(["Check status"]);
});

it("shows an uncertain original save separately from a pending analysis", () => {
  mock.readback = { state: "REVIEW_READY", items: [], recognizedCount: 1,
    observations: { stay: "OUTCOME_UNKNOWN" } };
  const result = render();
  expect(result).toContain("We couldn’t confirm what was added yet");
  expect(result).toContain("Outcome not yet confirmed. The original operation is being checked.");
  expect(result).not.toContain("Analysis pending");
  expect([...mock.buttons.keys()]).toEqual(["Check status"]);
});

it("shows analysis progress before the Review eligibility check finishes", () => {
  mock.request = "loading";
  mock.analysisProgress = "suggestions";
  mock.readback = null;
  const html = render();
  expect(html).toContain("Plans found. Checking what needs review");
  expect(html).not.toContain("No results could be verified");
  expect(mock.buttons.has("Review plans")).toBe(false);
});

it("offers an original status check when suggestions are available but the outcome cannot be verified", () => {
  mock.readback = { state: "REVIEW_READY", hasSuggestions: true, items: [] };
  const html = render();
  expect(html).toContain("The latest result is still awaiting confirmation.");
  expect(html).not.toContain("Overall result not yet confirmed");
  expect([...mock.buttons.keys()]).toEqual(["Check status"]);
  mock.buttons.get("Check status")?.();
  expect(props.onReview).not.toHaveBeenCalled();
});

it("shows a fully verified historical batch as saved after reopening", () => {
  mock.readback = {
    state: "REVIEW_READY",
    items: [saved],
    observations: { original: "VERIFIED" },
    planned: { abstained: 0, needsReview: 0 },
  };
  const result = render();
  expect(result).toContain("Import complete");
  expect(result).toContain("Added to trip · 1");
  expect(result).not.toContain("overall outcome unknown");
});


it("offers the existing original Review when the retained candidates actually need a decision", () => {
  mock.readback = {
    state: "REVIEW_READY",
    recognizedCount: 2,
    items: [],
    planned: { needsReview: 2 },
    observations: { a: "UNCONFIRMED", b: "UNCONFIRMED" },
  };
  expect(render()).toContain("Ready to review");
  expect([...mock.buttons.keys()]).toEqual(["Review plans"]);
  mock.buttons.get("Review plans")?.();
  expect(props.onReview).toHaveBeenCalledExactlyOnceWith("original-job");
});

it("distinguishes an explicit empty analysis from applying a recognized plan", () => {
  mock.readback = { state: "REVIEW_READY", recognizedCount: 0, items: [] };
  expect(render()).toContain("No plans recognized");
  mock.readback = {
    state: "REVIEW_READY", recognizedCount: 1, items: [],
    observations: { a: "PENDING" },
  };
  const applying = render();
  expect(applying).toContain("Adding to trip");
  expect(applying).not.toContain("Not added");
  expect(applying).not.toContain("No plans recognized");
});

it("resumes the original batch when eligible plans still need explicit confirmation", () => {
  mock.readback = {
    state: "REVIEW_READY", recognizedCount: 3, items: [],
    planned: { needsReview: 0, needsConfirmation: true },
    observations: { a: "UNCONFIRMED", b: "UNCONFIRMED", c: "UNCONFIRMED" },
  };
  const result = render();
  expect(result).toContain("Ready to add");
  expect(result).not.toContain("Analysis pending");
  expect([...mock.buttons.keys()]).toEqual(["Review before adding"]);
  expect(props.onReview).not.toHaveBeenCalled();
  mock.buttons.get("Review before adding")?.();
  expect(props.onReview).toHaveBeenCalledExactlyOnceWith("original-job");
});

it("keeps confirmation unavailable when the original save outcome or route is unavailable", () => {
  mock.readback = {
    state: "REVIEW_READY", recognizedCount: 2, items: [],
    planned: { needsReview: 0, needsConfirmation: true },
    observations: { a: "UNCONFIRMED", b: "OUTCOME_UNKNOWN" },
  };
  render();
  expect(mock.buttons.has("Review before adding")).toBe(false);
  expect(mock.buttons.has("Check status")).toBe(true);
  mock.buttons.clear();
  mock.readback = { ...mock.readback as object, observations: { a: "UNCONFIRMED" } };
  render({ ...props, onReview: undefined });
  expect(mock.buttons.has("Review before adding")).toBe(false);
  expect(props.onReview).not.toHaveBeenCalled();
});

it("checks the current hosted authorization before reopening the original confirmation", () => {
  mock.readback = {
    state: "REVIEW_READY", recognizedCount: 1, items: [],
    planned: { needsReview: 0, needsConfirmation: true },
    observations: { a: "UNCONFIRMED" },
  };
  let authorized = true;
  render({ ...props, isCurrent: () => authorized });
  const reopen = mock.buttons.get("Review before adding");
  expect(reopen).toBeDefined();
  authorized = false;
  reopen?.();
  expect(props.onReview).not.toHaveBeenCalled();
});

it("shows a verified grouped save once while keeping any unsettled original member visible", () => {
  const grouped = {
    state: "REVIEW_READY", items: [saved], verificationRepresentatives: ["representative"],
    planned: { abstained: 0, needsReview: 0, needsConfirmation: false },
  };
  mock.readback = { ...grouped, observations: { representative: "VERIFIED", sibling: "UNCONFIRMED" } };
  expect(render()).toContain("Import complete");
  expect(mock.buttons.has("Check status")).toBe(false);
  mock.buttons.clear();
  mock.readback = { ...grouped, observations: { representative: "VERIFIED", sibling: "OUTCOME_UNKNOWN" } };
  expect(render()).not.toContain("Import complete");
  expect(mock.buttons.has("Check status")).toBe(true);
});

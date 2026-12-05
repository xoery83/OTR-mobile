import { createElement, type ReactNode } from "react";
import { createRequire } from "node:module";
import { beforeEach, expect, it, vi } from "vitest";
import { setUiLocale } from "@/ui/locale";
import { uiPalette } from "@/ui/palette";
import { HistoricalImportBatchDetail } from "./HistoricalImportBatchDetail";

const { renderToStaticMarkup } = createRequire(import.meta.url)("react-dom/server");
const mock = vi.hoisted(() => ({
  readback: null as unknown,
  request: "loaded",
  analysisProgress: "checking",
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
  mock.expanded = false;
  vi.clearAllMocks();
});

it("renders a verified item before its retained material and leaves the batch outcome unconfirmed", () => {
  mock.readback = { state: "REVIEW_READY", items: [saved] };
  const result = render();
  expect(result).toContain("Some results confirmed");
  expect(result).toContain("Results · 1 confirmed");
  expect(result).toContain("Activity");
  expect(result.indexOf("Harbour walk")).toBeLessThan(result.indexOf("Submitted text"));
  expect(result.match(/Original time/g)).toHaveLength(1);
  expect(result).not.toContain("Completed");
  expect([...mock.buttons.keys()]).toEqual([]);
  expect(result).not.toContain("Processing record");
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
  expect([...mock.buttons.keys()]).toEqual(["Retry", "Review plans"]);
  mock.buttons.get("Review plans")?.();
  expect(props.onReview).toHaveBeenCalledExactlyOnceWith("original-job");
});

it("separates an explicitly abstained candidate from save failure and retains the material row", () => {
  mock.readback = {
    state: "REVIEW_READY",
    items: [],
    planned: { abstained: 1, needsReview: 0 },
    observations: { other: "REVIEW_REQUIRED" },
    operations: [{ candidateId: "other", receipt: { outcome: "REJECTED" } }],
  };
  const result = render();
  expect(result).toContain("Not created · 1");
  expect(result).toContain("Save failed · 1");
  expect(result).toContain("Overall result not yet confirmed");
  expect(result).toContain("Submitted text");
  expect(result).not.toContain("Needs Review");
});

it("distinguishes the pending read from a retryable read error", () => {
  mock.readback = null;
  mock.request = "loading";
  expect(render()).toContain("Checking import results");
  expect(mock.buttons.size).toBe(0);
  mock.request = "failed";
  expect(render()).toContain("Couldn’t check import results");
  expect([...mock.buttons.keys()]).toEqual(["Retry"]);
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
    expect(render(options)).not.toContain("Submission registered");
    mock.expanded = true;
    expect(render(options)).toMatch(/Processing record.*Submission registered/);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("keeps confirmed rows and a read-only Retry after a later read fails", () => {
  mock.readback = { state: "REVIEW_READY", items: [saved] };
  mock.request = "failed";
  const result = render();
  expect(result).toContain("Harbour walk");
  expect(result).toContain("Couldn’t check import results");
  expect([...mock.buttons.keys()]).toEqual(["Retry"]);
});
it("shows Waiting and Processing distinctly and can check the original uncertain batch", () => {
  mock.readback = { state: "WAITING_INPUT", items: [] };
  expect(render()).toContain("Waiting to analyze");
  mock.readback = { state: "PROCESSING", items: [] };
  expect(render()).toContain("Analyzing");
  mock.readback = { state: "OUTCOME_UNKNOWN", items: [] };
  expect(render()).toContain("Outcome not yet confirmed");
  expect([...mock.buttons.keys()]).toEqual(["Retry"]);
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
  expect(html).toContain("Plans found. We couldn’t confirm whether they were added.");
  expect(html).not.toContain("Overall result not yet confirmed");
  expect([...mock.buttons.keys()]).toEqual(["Check import status"]);
  mock.buttons.get("Check import status")?.();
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
  expect(result).toContain("Saved to your trip");
  expect(result).toContain("Results · 1 confirmed");
  expect(result).not.toContain("overall outcome unknown");
});

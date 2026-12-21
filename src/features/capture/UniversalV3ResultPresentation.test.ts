import { createElement } from "react";
import { createRequire } from "node:module";
import { beforeEach, expect, it, vi } from "vitest";
import { UniversalV3ResultPresentation } from "./UniversalV3ResultPresentation";
import { setUiLocale, t } from "@/ui/locale";
import { uiPalette } from "@/ui/palette";
const { renderToStaticMarkup } = createRequire(import.meta.url)("react-dom/server");
const h = vi.hoisted(() => ({ buttons: new Map<string, any>(), recovery: false }));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: () => [h.recovery, () => {}],
}));
vi.mock("react-native", () => ({
  View: "div",
  ActivityIndicator: ({ color }: { color: string }) =>
    createElement("span", { "data-color": color }, "loading-spinner"),
  Pressable: "button",
  StyleSheet: { create: (s: unknown) => s, hairlineWidth: 1 },
}));
vi.mock("@/components/AppIcon", () => ({ AppIcon: () => null }));
vi.mock("@/ui/theme", () => ({ useThemedStyles: () => ({}), useUiTheme: () => uiPalette("light") }));
vi.mock("@/ui/controls", () => ({
  UiText: (p: any) => createElement("span", { "data-color": p.style?.at?.(-1)?.color }, p.children),
  UiButton: (p: any) => {
    h.buttons.set(p.label, p);
    return createElement("button", {}, p.label);
  },
}));
const model = {
  batch: {
    createdAt: "2026-11-14T00:00:00Z",
    accountId: "actor",
    jobId: "job",
    context: { tripPrior: { id: "trip" } },
  },
  inputs: [],
} as any;
const base = {
  model,
  resultReady: true,
  state: "attention" as const,
  results: [
    {
      itemId: "item",
      title: "Hotel",
      family: "P3",
      action: "linked" as const,
      state: "complete" as const,
      documentIds: ["a", "b"],
      recordedAt: "2026-11-14T00:02:00Z",
      businessDate: "2026-12-18",
      place: "Auckland",
    },
  ],
  operations: [],
  reviewCount: 1,
  abstainCount: 1,
  isCurrent: () => true,
  onReconcile: vi.fn(),
};
beforeEach(() => {
  setUiLocale("en");
  h.buttons.clear();
  h.recovery = false;
});
it.each(["en", "zh-Hans"] as const)(
  "separates business categories from operation outcomes and keeps Close separate from Review in %s",
  (locale) => {
    setUiLocale(locale);
    const done = vi.fn(),
      review = vi.fn();
    const html = renderToStaticMarkup(
      createElement(UniversalV3ResultPresentation, {
        ...base,
        onDone: done,
        onReview: review,
      }),
    );
    expect(html).toContain(
      t("capture.results.group", { label: t("formEntry.stay"), count: 1 }),
    );
    expect(html).toContain(
      t("capture.results.group", { label: t("capture.results.linked"), count: 1 }),
    );
    expect(html).not.toContain(
      t("capture.results.group", { label: t("capture.results.created"), count: 0 }),
    );
    expect(html).toContain("Auckland");
    expect(html).toContain(t("capture.results.notCreated", { count: 1 }));
    expect(h.buttons.get(t("common.close")).variant).toBe("text");
    expect(h.buttons.has(t("common.done"))).toBe(false);
    h.buttons.get(t("common.close")).onPress();
    expect(done).toHaveBeenCalledOnce();
    expect(review).not.toHaveBeenCalled();
  },
);
it("shows UNKNOWN without failure recovery or a second Analyze action", () => {
  const html = renderToStaticMarkup(
    createElement(UniversalV3ResultPresentation, {
      ...base,
      state: "uncertain",
      results: [{ ...base.results[0], state: "unknown" }],
      reviewCount: 0,
    }),
  );
  expect(html).toContain(t("capture.results.unknown"));
  expect(html).not.toContain(t("capture.ux.failed"));
  expect(h.buttons.has(t("capture.ai.process"))).toBe(false);
});
it("rejected original operation opens only its recovery details, not semantic Review", () => {
  h.recovery = true;
  const reconcile = vi.fn();
  const html = renderToStaticMarkup(
    createElement(UniversalV3ResultPresentation, {
      ...base,
      reviewCount: 0,
      onReconcile: reconcile,
      operations: [
        {
          candidateId: "c",
          documentIds: [],
          command: { operationId: "original-op" },
          receipt: { outcome: "REJECTED", errorCode: "PAYLOAD_INVALID" },
        },
      ] as any,
    }),
  );
  expect(html).toContain("original-op");
  expect(html).toContain("PAYLOAD_INVALID");
  expect(h.buttons.has(t("capture.results.reviewCount", { count: 0 }))).toBe(false);
  h.buttons.get(t("capture.ux.reconcile")).onPress();
  expect(reconcile).toHaveBeenCalledOnce();
});
it("shows only the numbered steps and active spinner during live recognition", () => {
  const html = renderToStaticMarkup(
    createElement(UniversalV3ResultPresentation, {
      ...base,
      resultReady: false,
      steps: true,
      state: "analyzing",
      reviewCount: 0,
      onDone: vi.fn(),
    }),
  );
  expect(html).toContain(t("capture.steps.current"));
  const colors = uiPalette("light");
  expect(html).toContain(`data-color="${colors.info}">loading-spinner`);
  expect(html).toContain(`data-color="${colors.info}">${t("capture.steps.current")}`);
  expect(html).toContain(`data-color="${colors.success}">${t("capture.steps.done")}`);
  expect(html).toContain(`data-color="${colors.textSecondary}">${t("capture.steps.next")}`);
  expect(html).not.toContain(t("capture.activityStatus.analyzing"));
  expect(html).not.toContain(t("capture.progress.closeHint"));
  expect(h.buttons.has(t("common.close"))).toBe(false);
  expect(h.buttons.has(t("common.done"))).toBe(false);
});
it("shows a waiting step without a spinner before recognition starts", () => {
  const html = renderToStaticMarkup(createElement(UniversalV3ResultPresentation, {
    ...base, resultReady: false, steps: true, state: "waiting", reviewCount: 0,
  }));
  expect(html).toContain(t("capture.steps.next"));
  expect(html).not.toContain("loading-spinner");
  expect(html).not.toContain(t("capture.activityStatus.waiting"));
});

vi.mock("./ImportActivityList", () => ({ ImportActivityList: () => null }));

it("manual recovery uses the existing form callback and never changes Batch result counts", () => {
  const manual = vi.fn();
  const html = renderToStaticMarkup(
    createElement(UniversalV3ResultPresentation, { ...base, state: "empty", results: [], reviewCount: 0, onAddManually: manual }),
  );
  expect(html).toContain(t("capture.results.manualReminder"));
  h.buttons.get(t("capture.results.addManually")).onPress();
  expect(manual).toHaveBeenCalledOnce();
  expect(html).not.toContain(t("capture.ux.savedResults"));
});

it.each(["en", "zh-Hans"] as const)(
  "ends a zero-plan import at recognition and reports no recognized plans in history (%s)",
  (locale) => {
    setUiLocale(locale);
    h.recovery = true;
    const html = renderToStaticMarkup(createElement(UniversalV3ResultPresentation, {
      ...base, steps: true, state: "empty", results: [], reviewCount: 0, onAddManually: vi.fn(),
    }));
    expect(html).toContain(t("capture.steps.receive"));
    expect(html).toContain(t("capture.steps.analyze"));
    expect(html).toContain(t("capture.importStatus.empty"));
    expect(html).toContain(t("capture.activityStatus.empty"));
    expect(html).not.toContain(t("capture.steps.review"));
    expect(html).not.toContain(t("capture.steps.add"));
    expect(html).not.toContain(t("capture.steps.paused"));
    expect(html).not.toContain(t("capture.steps.next"));
    expect(html).not.toContain(t("capture.ux.recognitionReady"));
    expect(h.buttons.has(t("capture.results.addManually"))).toBe(true);
  },
);

it.each(["confirmation", "checking"] as const)(
  "shows a readable unsaved preview during %s",
  (state) => {
    const locale = "en";
    setUiLocale(locale);
    const html = renderToStaticMarkup(
      createElement(
        UniversalV3ResultPresentation,
        {
          ...base,
          state,
          results: [],
          reviewCount: 0,
          abstainCount: 0,
          onAddManually: vi.fn(),
          onUpdates: vi.fn(),
          onDone: vi.fn(),
        },
        createElement("section", {}, "Harbour walk · 23 November 2026"),
      ),
    );
    expect(html).toContain("Harbour walk");
    expect(html).toContain(t(`capture.activityStatus.${state}`));
    expect(html).not.toContain(t("capture.results.noNew"));
    expect(h.buttons.has(t("capture.results.addManually"))).toBe(false);
    expect(h.buttons.has(t("updates.relatedActivity"))).toBe(false);
    expect(h.buttons.get(t("common.close")).variant).toBe("text");
  },
);

it("makes Review the only forward action for a recognized but unsaved plan", () => {
  const onReview = vi.fn();
  const html = renderToStaticMarkup(
    createElement(
      UniversalV3ResultPresentation,
      {
        ...base,
        results: [],
        abstainCount: 0,
        onReview,
        onDone: vi.fn(),
        onDay: vi.fn(),
        onUpdates: vi.fn(),
        onAddManually: vi.fn(),
      },
      createElement("span", {}, "接闺女 · 17:00"),
    ),
  );
  expect(html).toContain("接闺女 · 17:00");
  expect(html).toContain(t("capture.results.awaitingReview"));
  expect(h.buttons.has(t("capture.results.day"))).toBe(false);
  expect(h.buttons.has(t("capture.results.addManually"))).toBe(false);
  expect(h.buttons.has(t("updates.relatedActivity"))).toBe(false);
  expect(h.buttons.has(t("common.done"))).toBe(false);
  h.buttons.get(t("capture.results.reviewPlans")).onPress();
  expect(onReview).toHaveBeenCalledOnce();
});

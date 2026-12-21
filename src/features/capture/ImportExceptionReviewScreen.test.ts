import { createElement } from "react";
import { createRequire } from "node:module";
import { beforeEach, expect, it, vi } from "vitest";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import { reopenDefaultCaptureJob } from "@/data/operations/defaultCaptureSubmission";
import { ImportExceptionReviewScreen, ImportExceptionReviewContent } from "./ImportExceptionReviewScreen";
import { ImportReviewDraftContext, type ImportReviewDraft } from "./importReviewDraft";
import { setUiLocale, t } from "@/ui/locale";
import { localImportDocumentId } from "@/domain/trip/universalImportIdentity";
import {
  completeUniversalV3RequiredFields,
  universalV3ReviewFields,
} from "@/data/operations/universalV3Review";
const { renderToStaticMarkup } = createRequire(import.meta.url)("react-dom/server");
const h = vi.hoisted(() => ({
  hooks: [] as any[],
  cursor: 0,
  buttons: [] as any[],
  inputs: [] as any[],
  scrolls: [] as any[],
  reviewListKey: null as string | null,
  effects: [] as (() => void | (() => void))[],
  calendars: [] as any[],
  overlays: [] as any[],
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useLayoutEffect: (effect: () => void) => { h.effects.push(effect); },
  useEffect: (effect: () => void | (() => void)) => { h.effects.push(effect); },
  useRef: (initial: unknown) => ({ current: initial }),
  useState: (initial: any) => {
    const index = h.cursor++;
    if (!(index in h.hooks)) h.hooks[index] = typeof initial === "function" ? initial() : initial;
    return [
      h.hooks[index],
      (value: any) => {
        h.hooks[index] = typeof value === "function" ? value(h.hooks[index]) : value;
      },
    ];
  },
}));
vi.mock("react-native", () => ({
  AppState: { currentState: "active", addEventListener: () => ({ remove() {} }) },
  Platform: { OS: "ios" },
  StyleSheet: { create: (s: any) => s, hairlineWidth: 1 },
  View: "div",
  KeyboardAvoidingView: (p: { children: React.ReactElement[] }) => {
    h.reviewListKey = p.children[1].key;
    return createElement("div", {}, p.children);
  },
  Pressable: (p: any) => {
    h.buttons.push(p);
    return createElement("button", {}, p.children);
  },
  ScrollView: (p: any) => {
    h.scrolls.push(p);
    return createElement("div", { "data-review-scroll": true }, p.children);
  },
}));
vi.mock("react-native-safe-area-context", () => ({ SafeAreaView: "div" }));
vi.mock("expo-router/react-navigation", () => ({ usePreventRemove: () => {} }));
vi.mock("expo-router", () => ({
  Stack: { Screen: () => null },
  useLocalSearchParams: () => ({ jobId: "qa-retained-job" }),
}));
vi.mock("@/components/navigationChrome", () => ({ NavigationContextTitle: () => null }));
vi.mock("@/components/AppIcon", () => ({ AppIcon: () => null }));
vi.mock("@/ui/theme", () => ({ useThemedStyles: () => ({}), useUiTheme: () => ({}) }));
vi.mock("@/ui/controls", () => ({
  UiText: (p: any) => createElement("span", {}, p.children),
  UiButton: (p: any) => {
    h.buttons.push(p);
    return createElement("button", {}, p.label);
  },
}));
vi.mock("@/ui/forms", () => ({
  UiChoiceChip: (p: any) => {
    h.buttons.push(p);
    return createElement("button", {}, p.label);
  },
  UiDatePicker: (props: any) => { h.calendars.push(props); return null; },
  UiTextInput: (p: any) => {
    h.inputs.push(p);
    return createElement("input", {});
  },
}));
vi.mock("@/data/operations/defaultCaptureSubmission", () => ({
  reopenDefaultCaptureJob: vi.fn(),
}));
vi.mock("@/data/api/universalImportTransport", () => ({
  createUniversalImportTransport: vi.fn(),
}));
vi.mock("@/data/auth/accountRequestContext", () => ({
  captureAccountRequestContext: vi.fn(),
}));
vi.mock("@/data/auth/authRepository", () => ({ requireAdoptedUserId: vi.fn() }));
vi.mock("@/data/repositories/importSubmissionRepository", () => ({
  readImportSubmission: vi.fn(),
  updateImportSubmission: vi.fn(),
}));
vi.mock("@/components/SheetActionOverlay", () => ({
  SheetActionOverlay: (props: any) => {
    h.overlays.push(props);
    return createElement("aside", {}, props.children);
  },
}));
vi.mock("@/components/SheetRoutePanel", () => ({
  SheetRoutePanel: ({ children, onBack }: { children: React.ReactNode; onBack?: () => void }) =>
    createElement("section", { "data-nav": onBack ? "child" : "root" }, children),
}));
vi.mock("./CaptureActivity", () => ({ captureActivityTime: (at: string) => at }));
const account = "00000000-0000-4000-8000-000000000001",
  trip = "00000000-0000-4000-8000-000000000002";
const docs = [
  localImportDocumentId(account, trip, "a".repeat(64)),
  localImportDocumentId(account, trip, "b".repeat(64)),
];
function fixture() {
  const model = {
    batch: {
      accountId: account,
      createdAt: "2026-11-14T00:00:00Z",
      context: { tripPrior: { id: trip } },
    },
    inputs: ["a", "b"].map((sha, i) => ({
      contentSha256: sha.repeat(64),
      originalFilename: i ? "Hotel confirmation.pdf" : "Trip notes.txt",
    })),
  } as any;
  const rows = [0, 1, 2].map((i) => ({
    candidate: {
      candidateId: `00000000-0000-4000-8000-00000000000${i + 3}`,
      kind: "P1" as const,
      subtype: "ACTIVITY",
      fields: { "activity.name": `Museum ${i + 1}` },
      documentIds: docs,
    },
    members: [],
    disposition: "REVIEW" as const,
    reason: "missing" as const,
  }));
  const props = {
    model,
    rows,
    intent: { confirmed: true, resolutions: {} } as any,
    statuses: {} as any,
    owner: {
      actions: (candidate: any) => ({ NEW: !!universalV3ReviewFields(candidate).start }),
      targets: () => [],
    },
    isCurrent: () => true,
    onConfirm: vi.fn(async (..._args: any[]) => {}),
  };
  return props;
}
function render(
  props: Omit<Parameters<typeof ImportExceptionReviewContent>[0], keyof ReturnType<typeof fixture>> &
    Omit<ReturnType<typeof fixture>, "owner" | "rows"> & {
      owner?: ReturnType<typeof fixture>["owner"];
      rows: Parameters<typeof ImportExceptionReviewContent>[0]["rows"];
    },
  drafts?: Map<string, ImportReviewDraft>,
) {
  h.cursor = 0;
  h.buttons = [];
  h.inputs = [];
  h.scrolls = [];
  return renderToStaticMarkup(
    createElement(ImportReviewDraftContext.Provider, { value: drafts ?? null },
      createElement(ImportExceptionReviewContent, props)),
  );
}
const button = (label: string) =>
  h.buttons.find((b) => b.label === label || b.accessibilityLabel?.startsWith(label));
beforeEach(() => {
  h.hooks = [];
  h.effects = [];
  h.cursor = 0;
  vi.mocked(reopenDefaultCaptureJob).mockClear();
  setUiLocale("en");
});
it("starts the mixed confirmation and exception list independently of the recognition preview", () => {
  const p = fixture();
  const recognized = p.rows.map(({ candidate }) => candidate);
  render({ ...p, owner: undefined, rows: [], recognized });
  const previewKey = h.reviewListKey;

  const ready = {
    ...p,
    rows: [
      p.rows[0],
      { candidate: recognized[1], members: [], disposition: "NEW" as const, decision: { action: "NEW" as const } },
    ],
    intent: { ...p.intent, confirmed: false },
    statuses: { [p.rows[1].candidate.candidateId]: "UNCONFIRMED" as const },
    onAddPlans: vi.fn(async () => {}),
    recognized,
  };
  const html = render(ready);
  expect(html).toContain(t("capture.review.remaining", { count: 1 }));
  expect(button(t("capture.review.question.missing") + ", Museum 1")).toBeDefined();
  expect(button(t("capture.admission.confirmBatch"))).toBeDefined();
  expect(h.reviewListKey).not.toBe(previewKey);
  const readyKey = h.reviewListKey;

  button(t("capture.review.question.missing") + ", Museum 1").onPress();
  render(ready);
  expect(h.reviewListKey).toBe(readyKey);
  expect(h.inputs).toHaveLength(1);
});
it("keeps the source arrival time visible when reviewing a water taxi match", () => {
  const p = fixture();
  const candidate = {
    ...p.rows[0].candidate,
    kind: "P5" as const,
    subtype: "WATER_TAXI",
    fields: {
      title: "Nelson Fixture Water Taxi",
      "origin.local_date": "2026-12-16",
      "origin.local_time": "08:30",
      "origin.place_label": "Marahau QA Wharf",
      "destination.local_date": "2026-12-16",
      "destination.local_time": "09:20",
      "destination.place_label": "Anchorage QA Jetty",
    },
  };
  const props = {
    ...p,
    rows: [{ ...p.rows[0], candidate, reason: "conflict" as const }],
    recognized: [candidate],
  };
  expect(render({ ...props, owner: undefined })).toContain("09:20");
  render(props);
  button(t("capture.review.question.conflict") + ", Nelson Fixture Water Taxi").onPress();
  const html = render(props);
  expect(html).toContain("08:30");
  expect(html).toContain("09:20");
  expect(html).toContain("Anchorage QA Jetty");
  expect(p.onConfirm).not.toHaveBeenCalled();
});
it.each(["en", "zh-Hans"] as const)(
  "UX-C2 uses one continuous list, one expanded row and named source panel in %s",
  (locale) => {
    setUiLocale(locale);
    const p = fixture();
    let html = render(p);
    expect(html).toContain(t("capture.review.remaining", { count: 3 }));
    expect(h.scrolls.filter((s) => !s.horizontal)).toHaveLength(1);
    expect(h.scrolls.find((s) => !s.horizontal).maintainVisibleContentPosition).toEqual({
      minIndexForVisible: 0,
    });
    button(t("capture.review.question.missing") + ", Museum 1").onPress();
    html = render(p);
    expect(h.scrolls.filter((s) => s.horizontal)).toHaveLength(1);
    expect(h.inputs).toHaveLength(1);
    expect(button("Trip notes.txt").selected).toBe(true);
    button("Hotel confirmation.pdf").onPress();
    render(p);
    expect(button("Hotel confirmation.pdf").selected).toBe(true);
    button(t("capture.review.question.missing") + ", Museum 2").onPress();
    render(p);
    expect(h.inputs).toHaveLength(1);
    expect(h.buttons.filter((b) => b.accessibilityState?.expanded)).toHaveLength(1);
  },
);
it("UX-C2 TYPE-05 retains the inline date, collapses only after durable save, and remaining changes only on VERIFIED", async () => {
  const p = fixture();
  render(p);
  button(t("capture.review.question.missing") + ", Museum 1").onPress();
  render(p);
  expect(button(t("ui.confirm")).disabled).toBe(true);
  h.inputs[0].onChangeText("2026-12-18");
  render(p);
  expect(button(t("ui.confirm")).disabled).toBe(false);
  p.onConfirm.mockImplementation(
    async (candidate: any, decision: any, manual: any, durable: any) => {
      expect(universalV3ReviewFields(candidate).start).toBe("2026-12-18");
      expect(manual).toBe(true);
      p.intent.resolutions[candidate.candidateId] = { candidate, decision, manual };
      durable();
      p.statuses[candidate.candidateId] = "PENDING";
    },
  );
  button(t("ui.confirm")).onPress();
  await vi.waitFor(() => expect(p.onConfirm).toHaveBeenCalledOnce());
  await Promise.resolve();
  let html = render(p);
  expect(html).toContain(t("capture.review.status.applying"));
  expect(html).toContain(t("capture.review.remaining", { count: 3 }));
  expect(h.inputs).toHaveLength(0);
  p.statuses[p.rows[0].candidate.candidateId] = "VERIFIED";
  html = render(p);
  expect(html).toContain(t("capture.review.remaining", { count: 2 }));
  expect(html).toContain(t("capture.review.resolvedCount", { count: 1 }));
  expect(h.buttons.some((b) => b.accessibilityState?.expanded)).toBe(false);
});
it("UX-C2 offline, unknown and version conflict retain the original answer and unresolved count", () => {
  const p = fixture(),
    id = p.rows[0].candidate.candidateId;
  p.intent.resolutions[id] = {
    candidate: completeUniversalV3RequiredFields(p.rows[0].candidate, {
      "schedule.start.local_date": "2026-12-18",
    }),
    decision: { action: "NEW" },
    manual: true,
  };
  let html = render(p);
  expect(html).toContain(t("capture.review.status.waiting"));
  expect(html).toContain(t("capture.review.remaining", { count: 3 }));
  p.statuses[id] = "OUTCOME_UNKNOWN";
  html = render(p);
  expect(html).toContain(t("capture.review.status.unknown"));
  expect(p.onConfirm).not.toHaveBeenCalled();
  p.statuses[id] = "REVIEW_REQUIRED";
  html = render(p);
  expect(html).toContain(t("capture.review.status.recheck"));
  button(t("capture.review.question.missing") + ", Museum 1").onPress();
  const previous = render(p);
  expect(previous).toContain("2026-12-18");
  expect(h.inputs).toHaveLength(0);
  expect(button(t("ui.confirm"))).toBeUndefined();
});


it("uses root Close and refuses reader work for a stale direct Updates Review", () => {
  type ReviewProps = NonNullable<Parameters<typeof ImportExceptionReviewScreen>[0]>;
  const review = createElement<ReviewProps>(ImportExceptionReviewScreen, {
    hosted: true,
    requiredGeneration: String(getAccountGeneration() + 1),
  });
  const html = renderToStaticMarkup(review);
  expect(html).toContain('data-nav="root"');
  expect(html).toContain(t("capture.review.batchUnavailable"));
  expect(html).not.toContain(t("capture.jobLoading"));
  expect(html).not.toContain(t("capture.review.remaining", { count: 0 }));
  expect(h.effects.length).toBeGreaterThan(0);
  const cleanups = h.effects.splice(0).map(effect => effect());
  expect(reopenDefaultCaptureJob).not.toHaveBeenCalled();
  for (const cleanup of cleanups) cleanup?.();
});


it("restores an unsaved answer only when reopening the same parent Batch review", () => {
  const tracker = new Map<string, ImportReviewDraft>();
  const props = { ...fixture(), draftKey: "same-account:parent:job" };
  render(props, tracker);
  button(t("capture.review.question.missing") + ", Museum 1").onPress();
  render(props, tracker);
  h.inputs[0].onChangeText("2026-12-02");
  render(props, tracker);
  for (const effect of h.effects.splice(0)) effect();

  h.hooks = [];
  render(props, tracker);
  expect(h.inputs[0].value).toBe("2026-12-02");
  expect(props.onConfirm).not.toHaveBeenCalled();

  h.hooks = [];
  render({ ...props, draftKey: "different-account:parent:job" }, tracker);
  expect(h.inputs).toHaveLength(0);

  h.hooks = [];
  render(props, new Map());
  expect(h.inputs).toHaveLength(0);
});

it("forwards the hosted Batch draft scope to the Review editor", () => {
  const drafts = new Map<string, ImportReviewDraft>();
  renderToStaticMarkup(createElement(ImportReviewDraftContext.Provider, { value: drafts },
    createElement<NonNullable<Parameters<typeof ImportExceptionReviewScreen>[0]>>(
      ImportExceptionReviewScreen, { hosted: true, draftKey: "original-batch" },
    )));
  h.effects.at(-1)?.();
  expect(drafts.has("original-batch")).toBe(true);
});

it("keeps calendar changes in the popup until confirmed and offers one explicit Add for a single missing date", async () => {
  const p = fixture();
  p.rows = [p.rows[0]];
  p.intent.confirmed = false;
  p.rows[0].candidate.fields = { ...p.rows[0].candidate.fields, "activity.time": "16:00" } as typeof p.rows[0]["candidate"]["fields"];
  h.overlays = [];
  h.calendars = [];
  render(p);
  button(t("capture.review.question.missing") + ", Museum 1").onPress();
  render(p);
  expect(button(t("capture.admission.confirmBatch")).disabled).toBe(true);
  button(t("capture.review.chooseDate")).onPress();
  render(p);
  h.calendars.at(-1).onChange(undefined, new Date(2026, 11, 3, 12));
  render(p);
  expect(h.inputs[0].value).toBe("");
  h.overlays.at(-1).action.onPress();
  render(p);
  expect(h.inputs[0].value).toBe("2026-12-03");
  const add = button(t("capture.admission.confirmBatch"));
  expect(add.disabled).toBe(false);
  expect(p.onConfirm).not.toHaveBeenCalled();
  add.onPress();
  await vi.waitFor(() => expect(p.onConfirm).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ fields: expect.objectContaining({ "schedule.start.local_date": "2026-12-03" }) }),
    { action: "NEW" }, true, expect.any(Function), true,
  ));
});

it("shows real recognized details while checking review without reporting zero remaining", () => {
  const p = fixture();
  const html = render({ ...p, owner: undefined, rows: [], recognized: [p.rows[0].candidate] });
  expect(html).toContain("Museum 1");
  expect(html).toContain(t("capture.review.checkingRecognized"));
  expect(html).not.toContain(t("capture.review.remaining", { count: 0 }));
  expect(html).not.toContain(t("capture.review.none"));
});


it("keeps explicit batch confirmation visible outside the candidate scroll anchor", () => {
  const p = fixture();
  const row = { ...p.rows[0], disposition: "NEW", decision: { action: "NEW" } };
  const onAddPlans = vi.fn(async () => {});
  p.intent.confirmed = false;
  p.statuses[row.candidate.candidateId] = "UNCONFIRMED";
  const html = render({ ...p, rows: [row] as unknown as typeof p.rows, onAddPlans });
  const add = t("capture.admission.confirmBatch");
  const scroll = html.indexOf('data-review-scroll="true"');
  expect(scroll).toBeGreaterThan(0);
  expect(html.slice(0, scroll)).toContain(add);
  expect(onAddPlans).not.toHaveBeenCalled();
  button(add).onPress();
  expect(onAddPlans).toHaveBeenCalledOnce();
});

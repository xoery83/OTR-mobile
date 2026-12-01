import { Children, isValidElement, type ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { fixture, sha256 } from "@/data/repositories/__fixtures__/captureBatchAssessment";
import {
  createCaptureSubmissionRepository,
  createCaptureSubmissionTransactionStore,
} from "@/data/repositories/captureSubmissionRepository";
import { createUpdatesInboxRepository } from "@/data/repositories/updatesInboxRepository";
import { captureAccountRequestContext } from "@/data/auth/accountRequestContext";
import {
  getAccountGeneration,
  advanceAccountGeneration,
} from "@/data/auth/accountGeneration";
import { randomUUID } from "node:crypto";
import { ImportUpdatesSection } from "./ImportUpdatesSection";
import { UpdatesInboxScreen, updatesNoticeTime } from "./UpdatesInboxScreen";
import { setUiLocale, t } from "@/ui/locale";

const s = vi.hoisted(() => ({
  slots: [] as any[],
  cursor: 0,
  queued: [] as (() => void)[],
  open: vi.fn(),
  push: vi.fn(),
  trip: null as any,
  fontScale: 1,
  bottomShellHeight: 0,
  params: {} as Record<string, string>,
  bindAction: vi.fn(),
  platform: "ios",
}));
vi.mock("@/features/people/TripInvitationUpdates", () => ({ TripInvitationUpdates: "TripInvitationUpdates" }));
vi.mock("@/data/operations/tripInvitations", () => ({ refreshTripInvitations: async () => undefined }));
const same = (a: any[], b: any[]) =>
  a?.length === b.length && a.every((value, i) => Object.is(value, b[i]));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useContext: () => s.bindAction,
  useSyncExternalStore: (_: unknown, snapshot: () => unknown) => snapshot(),
  useState: (initial: any) => {
    const i = s.cursor++;
    s.slots[i] ??= { value: typeof initial === "function" ? initial() : initial };
    return [
      s.slots[i].value,
      (next: any) => {
        s.slots[i].value = typeof next === "function" ? next(s.slots[i].value) : next;
      },
    ];
  },
  useRef: (initial: any) => {
    const i = s.cursor++;
    return (s.slots[i] ??= { current: initial });
  },
  useMemo: (make: () => any, deps: any[]) => {
    const i = s.cursor++;
    if (!s.slots[i] || !same(s.slots[i].deps, deps)) s.slots[i] = { value: make(), deps };
    return s.slots[i].value;
  },
  useCallback: (value: any, deps: any[]) => {
    const i = s.cursor++;
    if (!s.slots[i] || !same(s.slots[i].deps, deps)) s.slots[i] = { value, deps };
    return s.slots[i].value;
  },
  useLayoutEffect: (callback: () => any, deps?: any[]) => {
    const i = s.cursor++;
    if (!deps || !s.slots[i] || !same(s.slots[i].deps, deps)) {
      s.slots[i]?.cleanup?.();
      s.slots[i] = { deps, cleanup: callback() };
    }
  },
}));
vi.mock("@/components/SheetHost", () => ({ useSheetScrollDismissal: () => ({}) }));
vi.mock("expo-router", () => ({
  Stack: { Screen: "StackScreen", Toolbar: Object.assign(() => null, { Button: "ToolbarButton" }) },
  router: { push: s.push, setParams: vi.fn() },
  useLocalSearchParams: () => s.params,
  useFocusEffect: (callback: () => any) => {
    const i = s.cursor++;
    if (s.slots[i]?.callback !== callback) {
      s.slots[i]?.cleanup?.();
      s.slots[i] = { callback };
      s.queued.push(() => {
        s.slots[i].cleanup = callback();
      });
    }
  },
}));
vi.mock("react-native", () => ({
  Platform: { get OS() { return s.platform; } },
  View: "View",
  ScrollView: "Scroll",
  Pressable: "Row",
  RefreshControl: "RefreshControl",
  Switch: "Switch",
  useWindowDimensions: () => ({ fontScale: s.fontScale }),
  StyleSheet: { create: (value: any) => value, hairlineWidth: 1 },
}));
vi.mock("react-native-safe-area-context", () => ({ SafeAreaView: "Safe" }));
vi.mock("@/components/AppIcon", () => ({ AppIcon: "Icon" }));
vi.mock("@/ui/useBottomShellHeight", () => ({
  useBottomShellHeight: () => s.bottomShellHeight,
}));
vi.mock("@/ui/controls", () => ({ UiButton: "Button", UiText: "Text" }));
vi.mock("@/ui/forms", () => ({ UiChoiceChip: "Chip", UiTextInput: "Input" }));
vi.mock("@/ui/theme", () => ({ useThemedStyles: () => ({}), useUiTheme: () => ({}) }));
vi.mock("@/features/day-feed/TripViewContext", () => ({
  useTripView: () => ({ workingTrip: s.trip }),
}));
vi.mock("@/data/operations/defaultUpdatesInbox", () => ({
  openDefaultUpdatesInbox: () => s.open(),
}));

let key: string | null = null;
function render(props?: Parameters<typeof UpdatesInboxScreen>[0]): any {
  const outer = UpdatesInboxScreen(props);
  if (String(outer.key) !== key) {
    s.slots.forEach((slot) => slot?.cleanup?.());
    s.slots = [];
    s.queued = [];
    key = String(outer.key);
  }
  s.cursor = 0;
  const Content = outer.type as (props: any) => ReactNode;
  const node = Content(outer.props);
  s.queued.splice(0).forEach((effect) => effect());
  return node;
}
const flush = async () => {
  for (let i = 0; i < 60; i++) await Promise.resolve();
};
function nodes(node: ReactNode, type: string | typeof ImportUpdatesSection): any[] {
  if (!isValidElement(node)) return [];
  return [
    ...(node.type === type ? [node.props] : []),
    ...Children.toArray((node.props as any).children).flatMap((child) =>
      nodes(child, type),
    ),
    ...((node.props as any).otherRows ?? []).flatMap((row: any) =>
      nodes(row.content, type),
    ),
  ];
}
const refreshControl = (node: ReactNode) =>
  nodes(node, "Scroll").find((props) => props.refreshControl)!.refreshControl.props;
const button = (node: ReactNode, label: string) =>
  nodes(node, "Button").find((props) => props.label === label)!;
beforeEach(() => {
  s.slots.forEach((slot) => slot?.cleanup?.());
  s.slots = [];
  s.cursor = 0;
  s.fontScale = 1;
  s.platform = "ios";
  s.bottomShellHeight = 0;
  s.params = {};
  s.queued = [];
  key = null;
  s.bindAction.mockReset();
  s.open.mockReset();
  s.push.mockReset();
  s.trip = { tripId: randomUUID(), generation: getAccountGeneration() };
  setUiLocale("en");
});

it("reserves the floating shell once and keeps the standalone bottom safe area", () => {
  expect(render().props.edges).toEqual(["bottom", "left", "right"]);
  expect(render().props.style).toContainEqual({ paddingBottom: 0 });
  s.bottomShellHeight = 176;
  expect(render().props.edges).toEqual(["left", "right"]);
  expect(render().props.style).toContainEqual({ paddingBottom: 176 });
});

async function setup(withFailure = true) {
  const f = fixture(),
    deps = { sha256, now: () => "2026-10-15T04:25:36.000Z", newId: randomUUID };
  const submissions = createCaptureSubmissionRepository(f.db, f.getAccount, deps);
  const source = createCaptureSubmissionTransactionStore(f.db, deps);
  const repository = createUpdatesInboxRepository(f.db, f.getAccount, source);
  const request = f.request();
  if (withFailure)
    await submissions.submit(
      request,
      new Map([[request.inputs[0].id, async () => ({ text: "" })]]),
    );
  const context = await captureAccountRequestContext("", f.getAccount);
  s.open.mockResolvedValue({ context, repository });
  render();
  await flush();
  return { f, submissions, source, repository, context, request };
}
it("marks only the current search results through the bottom-shell action", async () => {
  const data = await setup();
  const second = data.f.request(2);
  await data.submissions.submit(
    second,
    new Map(second.inputs.map((input) => [input.id, async () => ({ text: "" })])),
  );

  const props = { navigationChrome: true };
  let node = render(props);
  await flush();
  node = render(props);
  expect(nodes(node, "Input")).toHaveLength(0);
  expect(button(node, t("updates.markAll"))).toBeUndefined();
  const unfilteredMark = s.bindAction.mock.lastCall?.[0];
  expect(unfilteredMark?.disabled).toBe(false);

  const search = nodes(node, "ToolbarButton")[0];
  expect(search.icon).toBe("magnifyingglass");
  search.onPress();
  node = render(props);
  const input = nodes(node, "Input")[0];
  input.onChangeText(t("updates.needsInput", { count: 1 }));
  render(props);
  await flush();
  node = render(props);
  expect(nodes(node, "Row")).toHaveLength(1);
  const filteredMark = s.bindAction.mock.lastCall?.[0];
  expect(filteredMark?.disabled).toBe(false);

  const unread = () => data.repository.list(
    { category: "ALL", unreadOnly: true, query: "", currentTripId: null },
    data.context,
  );
  unfilteredMark.onPress();
  await flush();
  expect((await unread()).cards).toHaveLength(2);

  filteredMark.onPress();
  await flush();
  node = render(props);
  expect((await unread()).cards.map((card) => card.jobId)).toEqual([second.jobId]);
  expect(s.bindAction.mock.lastCall?.[0]?.disabled).toBe(true);

  const close = nodes(node, "ToolbarButton")[0];
  expect(close.icon).toBe("xmark");
  close.onPress();
  expect(nodes(render(props), "Input")).toHaveLength(0);
  await flush();
  expect(nodes(render(props), "Row")).toHaveLength(2);
  expect(s.bindAction.mock.lastCall?.[0]?.disabled).toBe(false);
});

it.each(["search", "batch", "job"])("stops the active mark action when the %s changes during the Import write", async (scope) => {
  const data = await setup();
  const props = { navigationChrome: true };
  if (scope !== "search") {
    s.params = {
      activityId: data.request.batchId,
      activityJobId: data.request.jobId,
      originGeneration: String(data.context.generation),
    };
  }
  let node = render(props);
  nodes(node, "ToolbarButton")[0].onPress();
  await flush();
  node = render(props);
  let finishImport!: () => void;
  const markImport = vi.fn(() => new Promise<void>((resolve) => { finishImport = resolve; }));
  nodes(node, ImportUpdatesSection)[0].onReadControls(1, markImport, 1);

  render(props);
  s.bindAction.mock.lastCall?.[0].onPress();
  expect(markImport).toHaveBeenCalledOnce();
  if (scope === "search") {
    nodes(render(props), "Input")[0].onChangeText("no-matching-notice");
  } else {
    s.params = {
      ...s.params,
      activityId: scope === "batch" ? "different-batch" : data.request.batchId,
      activityJobId: "different-job",
    };
  }
  render(props);
  await flush();

  finishImport();
  await flush();
  const unread = await data.repository.list(
    { category: "ALL", unreadOnly: true, query: "", currentTripId: null },
    data.context,
  );
  expect(unread.cards.map((card) => card.jobId)).toEqual([data.request.jobId]);
});

it("opens search from the Android header using a supported symbol", async () => {
  s.platform = "android";
  await setup();
  const props = { navigationChrome: true };
  const node = render(props);
  expect(nodes(node, "ToolbarButton")).toHaveLength(0);
  const search = nodes(node, "StackScreen")[0].options.headerRight();
  expect(nodes(search, "Icon")[0].name.android).toBe("search");
  search.props.onPress();
  expect(nodes(render(props), "Input")).toHaveLength(1);
});

it("loads actual owning personal notices without marking read and formats persisted seconds", async () => {
  const data = await setup();
  const node = render();
  expect(nodes(node, "Row")).toHaveLength(1);
  expect(
    nodes(node, "Text").some((props) => props.children === t("updates.personalCapture")),
  ).toBe(true);
  expect(
    nodes(node, "Text").some(
      (props) => props.children === updatesNoticeTime("2026-10-15T04:25:36.000Z"),
    ),
  ).toBe(true);
  expect(updatesNoticeTime("2026-10-15T04:25:36Z")).not.toBe(
    updatesNoticeTime("2026-10-15T04:25:37Z"),
  );
  expect(
    (
      await data.repository.list(
        { category: "ALL", unreadOnly: false, query: "", currentTripId: null },
        data.context,
      )
    ).cards[0].unread,
  ).toBe(true);
});
it("query/category/unread Mark All passes the exact current filter and never resolves C3", async () => {
  const data = await setup(),
    before = await data.submissions.reopen(data.request.jobId);
  const mark = vi.spyOn(data.repository, "markAllRead");
  nodes(render(), "Chip")
    .find((props) => props.label === t("updates.category.NEEDS_ATTENTION"))!
    .onPress();
  render();
  await flush();
  nodes(render(), "Chip").find((item) => item.label === t("updates.unreadOnly")).onPress();
  render();
  await flush();
  nodes(render(), "Input")[0].onChangeText("EMPTY_PAYLOAD");
  render();
  await flush();
  const target = button(render(), t("updates.markAll"));
  expect(target.disabled).toBe(false);
  target.onPress();
  await flush();
  render();
  await flush();
  expect(mark).toHaveBeenCalledWith(
    {
      category: "NEEDS_ATTENTION",
      unreadOnly: true,
      query: "EMPTY_PAYLOAD",
      currentTripId: s.trip.tripId,
    },
    data.context,
    {
      presentationText: expect.any(Function),
      notifications: expect.arrayContaining([
        expect.objectContaining({
          notificationId: expect.any(String),
          materialVersion: expect.any(Number),
        }),
      ]),
    },
  );
  expect(await data.submissions.reopen(data.request.jobId)).toEqual(before);
  expect(button(render(), t("updates.markAll")).disabled).toBe(true);
});
it("card opens the normal same Job with a bounded Updates return origin, preserving filters and Trip", async () => {
  const data = await setup(),
    trip = s.trip;
  nodes(render(), "Input")[0].onChangeText("capture");
  render();
  await flush();
  nodes(render(), "Row")[0].onPress();
  await flush();
  expect(s.push).toHaveBeenCalledWith({
    pathname: "/import-plans",
    params: {
      jobId: data.request.jobId,
      origin: "UPDATES",
      originGeneration: String(data.context.generation),
    },
  });
  expect(s.trip).toBe(trip);
  expect(nodes(render(), "Input")[0].value).toBe("capture");
});
it("an old A→B→A filter intent cannot navigate after its awaited owning open", async () => {
  const data = await setup();
  const original = data.repository.open.bind(data.repository);
  let release!: () => void;
  vi.spyOn(data.repository, "open").mockImplementation(async (...args) => {
    const result = await original(...args);
    await new Promise<void>((done) => {
      release = done;
    });
    return result;
  });
  nodes(render(), "Row")[0].onPress();
  await flush();
  nodes(render(), "Input")[0].onChangeText("other");
  render();
  await flush();
  nodes(render(), "Input")[0].onChangeText("");
  render();
  await flush();
  release();
  await flush();
  expect(s.push).not.toHaveBeenCalled();
  expect(refreshControl(render()).refreshing).toBe(false);
});
it("Account generation drift denies awaited navigation and removes the old account rows", async () => {
  const data = await setup();
  const original = data.repository.open.bind(data.repository);
  vi.spyOn(data.repository, "open").mockImplementation(async (...args) => {
    const result = await original(...args);
    advanceAccountGeneration();
    return result;
  });
  nodes(render(), "Row")[0].onPress();
  await flush();
  expect(s.push).not.toHaveBeenCalled();
  s.open.mockRejectedValue(new Error("not current"));
  render();
  await flush();
  expect(nodes(render(), "Row")).toHaveLength(0);
});
it("zero unread retains a disabled action, and unavailable source never becomes a completed result", async () => {
  await setup(false);
  const node = render();
  expect(button(node, t("updates.markAll")).disabled).toBe(true);
  expect(refreshControl(node).onRefresh).toBeTypeOf("function");
  expect(
    nodes(node, "Text").some(
      (props) => props.children === t("capture.ai.task.RESULTS_READY"),
    ),
  ).toBe(false);
  for (const locale of ["en", "zh-Hans"] as const) {
    setUiLocale(locale);
    expect(button(render(), t("updates.markAll")).disabled).toBe(true);
  }
});

it("failed current owning revalidation disables an unavailable card and exposes no false completed outcome", async () => {
  const data = await setup();
  vi.spyOn(data.source, "load").mockRejectedValue(
    new Error("current source unavailable"),
  );
  refreshControl(render()).onRefresh();
  await flush();
  const node = render();
  expect(nodes(node, "Row")[0].disabled).toBe(true);
  expect(button(node, t("updates.markAll")).disabled).toBe(true);
  expect(
    nodes(node, "Text").some(
      (props) => props.children === t("updates.state.UNAVAILABLE"),
    ),
  ).toBe(true);
  expect(s.push).not.toHaveBeenCalled();
});

it("reviewer: an old Mark All handler cannot mark its former category/query after a new filter commits", async () => {
  const data = await setup();
  const old = button(render(), t("updates.markAll"));
  expect(old.disabled).toBe(false);
  nodes(render(), "Input")[0].onChangeText("no-matching-notice");
  render();
  await flush();
  expect(button(render(), t("updates.markAll")).disabled).toBe(true);
  old.onPress();
  await flush();
  expect(
    (
      await data.repository.list(
        { category: "ALL", unreadOnly: false, query: "", currentTripId: null },
        data.context,
      )
    ).cards[0].unread,
  ).toBe(true);
});
it.each(["en", "zh-Hans"] as const)(
  "reviewer: localized visible card title is searchable in %s",
  async (locale) => {
    await setup();
    setUiLocale(locale);
    render();
    await flush();
    expect(nodes(render(), "Row")).toHaveLength(1);
    nodes(render(), "Input")[0].onChangeText(t("updates.needsInput", { count: 1 }));
    render();
    await flush();
    expect(nodes(render(), "Row")).toHaveLength(1);
  },
);
it.each(["en", "zh-Hans"] as const)(
  "localized title query Mark All preserves nonmatching batches in %s",
  async (locale) => {
    const data = await setup();
    const second = data.f.request(2);
    await data.submissions.submit(
      second,
      new Map(second.inputs.map((input) => [input.id, async () => ({ text: "" })])),
    );
    setUiLocale(locale);
    render();
    await flush();
    nodes(render(), "Input")[0].onChangeText(t("updates.needsInput", { count: 1 }));
    render();
    await flush();
    expect(nodes(render(), "Row")).toHaveLength(1);
    button(render(), t("updates.markAll")).onPress();
    await flush();
    const unread = await data.repository.list(
      { category: "ALL", unreadOnly: true, query: "", currentTripId: null },
      data.context,
    );
    expect(unread.cards.map((card) => card.jobId)).toEqual([second.jobId]);
  },
);

it("reviewer: stale Refresh cannot invalidate the current matching filter or leave it permanently loading", async () => {
  const data = await setup();
  const oldRefresh = refreshControl(render());
  nodes(render(), "Input")[0].onChangeText("EMPTY_PAYLOAD");
  render();
  await flush();
  expect(button(render(), t("updates.markAll")).disabled).toBe(false);
  const list = vi.spyOn(data.repository, "list");
  oldRefresh.onRefresh();
  await flush();
  expect(list).not.toHaveBeenCalled();
  expect(button(render(), t("updates.markAll")).disabled).toBe(false);
});


it("keeps the Updates search editable as the input grows and returns to its default height", () => {
  const input = () => nodes(render(), "Input")[0];
  expect(input().style).toBeUndefined();
  input().onChangeText("QA");
  s.fontScale = 3;
  expect(input().style.minHeight).toBeGreaterThan(52);
  expect(input().value).toBe("QA");
  s.fontScale = 1;
  s.platform = "ios";
  s.params = {};
  expect(input().style).toBeUndefined();
  expect(input().value).toBe("QA");
});

it("routes an authorized Updates Review to the Import Sheet", async () => {
  const { request, context } = await setup();
  const openReview = nodes(render(), ImportUpdatesSection)[0].onOpen;
  openReview(request.jobId, context.generation, "REVIEW");
  expect(s.push).toHaveBeenCalledExactlyOnceWith({
    pathname: "/import-plans/review",
    params: { jobId: request.jobId, origin: "UPDATES", originGeneration: String(context.generation) },
  });
  advanceAccountGeneration();
  openReview(request.jobId, context.generation, "REVIEW");
  expect(s.push).toHaveBeenCalledOnce();
});

it("keeps the batch scope on the hosted Updates route and hands authorized navigation to that Sheet", async () => {
  const { request, context } = await setup();
  s.params = {
    activityId: "related-batch",
    activityJobId: request.jobId,
    originGeneration: String(context.generation),
  };
  const onOpenImport = vi.fn();
  const related = render({ onOpenImport });
  expect(nodes(related, ImportUpdatesSection)[0].batchId).toBe("related-batch");
  button(related, t("updates.batchScope")).onPress();
  const all = render({ onOpenImport });
  await flush();
  expect(nodes(all, ImportUpdatesSection)[0].batchId).toBeUndefined();
  expect(s.params.activityJobId).toBe(request.jobId);
  nodes(all, ImportUpdatesSection)[0].onOpen(request.jobId, context.generation, "REVIEW");
  expect(onOpenImport).toHaveBeenCalledExactlyOnceWith(request.jobId, context.generation, "REVIEW");
  expect(s.push).not.toHaveBeenCalled();
});

it("binds the hosted refresh without competing with the Sheet body dismissal gesture", async () => {
  const { repository } = await setup();
  const bindRefresh = vi.fn();
  const props = { bindRefresh };
  const screen = render(props);
  expect(nodes(screen, "Scroll").some(({ refreshControl }) => refreshControl)).toBe(false);
  nodes(screen, "Input")[0].onChangeText("retained query");
  render(props);
  await flush();
  const list = vi.spyOn(repository, "list");
  bindRefresh.mock.lastCall?.[0]?.();
  await flush();
  expect(list).toHaveBeenCalledWith(
    expect.objectContaining({ query: "retained query" }),
    expect.anything(),
    expect.anything(),
  );
  expect(nodes(render(props), "Input")[0].value).toBe("retained query");
});

it("keeps the native pull spinner idle during an automatic list read", async () => {
  const { repository } = await setup();
  const original = repository.list.bind(repository);
  let finish!: () => void;
  vi.spyOn(repository, "list").mockImplementation(async (...args) => {
    await new Promise<void>((resolve) => { finish = resolve; });
    return original(...args);
  });
  nodes(render(), "Input")[0].onChangeText("EMPTY_PAYLOAD");
  render();
  await flush();
  expect(refreshControl(render()).refreshing).toBe(false);
  finish();
  await flush();

  refreshControl(render()).onRefresh();
  await flush();
  expect(refreshControl(render()).refreshing).toBe(true);
  finish();
  await flush();
  expect(refreshControl(render()).refreshing).toBe(false);
});

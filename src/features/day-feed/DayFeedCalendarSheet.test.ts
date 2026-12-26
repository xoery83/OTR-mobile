import { createElement } from "react";
import DayCalendarRoute from "../../../app/day-calendar";
import { createRequire } from "node:module";
import { beforeEach, expect, it, vi } from "vitest";
import {
  DayFeedCalendarSheet,
  dayFeedCalendarBounds,
  dayFeedCalendarCells,
  dayFeedCalendarCoverage,
  dayFeedCalendarMonths,
} from "./DayFeedCalendarSheet";
const { renderToStaticMarkup } = createRequire(import.meta.url)("react-dom/server");
const state = vi.hoisted(() => ({
  nodes: [] as any[],
  effects: [] as (() => void | (() => void))[],
  layouts: [] as (() => void)[],
  hostedRefs: null as { current: unknown }[] | null,
  refIndex: 0,
  invocation: undefined as string | undefined,
  closeWithAction: vi.fn((action: () => void) => action()),
  scrollTo: vi.fn(),
  select: vi.fn(),
  close: vi.fn(),
  width: 375,
  fontScale: 1,
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useEffect: (fn: () => void) => state.effects.push(fn),
  useLayoutEffect: (fn: () => void) => state.layouts.push(fn),
  useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => unknown) => getSnapshot(),
  useRef: (value: any) => {
    const ref = { current: value === null && !state.hostedRefs ? { scrollTo: state.scrollTo } : value };
    return state.hostedRefs ? (state.hostedRefs[state.refIndex++] ??= ref) : ref;
  },
  useState: (initial: any) => [initial, vi.fn()],
}));
vi.mock("react-native", () => {
  const component = (kind: string) =>
    function MockNative(props: any) {
      state.nodes.push({ ...props, kind });
      return createElement("div", null, props.children);
    };
  return {
    View: component("View"),
    Modal: component("Modal"),
    ScrollView: component("ScrollView"),
    Pressable: component("Pressable"),
    StyleSheet: { create: (s: any) => s },
    useWindowDimensions: () => ({ width: state.width, fontScale: state.fontScale }),
  };
});
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ bottom: 34 }),
}));
vi.mock("@/components/SheetHeader", () => ({
  SheetHeader: (p: any) => createElement("header", null, p.title),
}));
vi.mock("@/ui/controls", () => ({
  UiText: (p: any) => createElement("span", null, p.children),
}));
vi.mock("@/ui/theme", () => ({ useThemedStyles: (fn: any) => fn({}) }));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale: () => "en" }));
const props = {
  visible: true,
  onClose: state.close,
  onSelect: state.select,
  tripName: "Authorized Trip",
  rangeLabel: "Actual range",
  tripStart: "2027-01-28",
  tripEnd: "2027-02-08",
  selectedDate: "2027-02-03",
  dates: ["2027-02-03"],
  summaries: [
    {
      date: "2027-02-03",
      placeTransitionLabel: "Sapporo",
      markers: ["Plans", "Plans", "Stay", "Transport"] as any,
    },
  ],
  copy: {
    unknownBounds: "Unknown bounds",
    markers: { Plans: "Plans", Stay: "Stay", Transport: "Transport" },
  },
};
const render = (overrides: Partial<Parameters<typeof DayFeedCalendarSheet>[0]> = {}) =>
  renderToStaticMarkup(createElement(DayFeedCalendarSheet, { ...props, ...overrides }));
beforeEach(() => {
  state.nodes = [];
  state.effects = [];
  state.layouts = [];
  state.hostedRefs = null;
  state.refIndex = 0;
  state.invocation = undefined;
  state.closeWithAction.mockClear();
  state.scrollTo.mockReset();
  state.close.mockReset();
  state.select.mockReset();
  state.width = 375;
  state.fontScale = 1;
});
it("uses chronological conventional month grids across year boundaries and leap days", () => {
  expect(
    dayFeedCalendarMonths(dayFeedCalendarBounds("2026-12-29", "2027-02-03")!),
  ).toEqual(["2026-12", "2027-01", "2027-02"]);
  expect(dayFeedCalendarCells("2027-02").slice(0, 7)).toEqual([
    "2027-02-01",
    "2027-02-02",
    "2027-02-03",
    "2027-02-04",
    "2027-02-05",
    "2027-02-06",
    "2027-02-07",
  ]);
  expect(dayFeedCalendarCells("2028-02")).toContain("2028-02-29");
  expect(dayFeedCalendarCells("2027-02")).not.toContain("2027-02-29");
  expect(dayFeedCalendarBounds(null, "2027-02-03")).toBeNull();
  expect(dayFeedCalendarBounds("2027-02-30", "2027-03-03")).toBeNull();
});
it("selects an empty in-range date once without confirmation and blocks off-range cells", () => {
  render();
  const cells = state.nodes.filter((p) => p.kind === "Pressable");
  const empty = cells.find(
    (p) =>
      p.accessibilityLabel ===
      new Intl.DateTimeFormat(undefined, { dateStyle: "full", timeZone: "UTC" }).format(
        new Date("2027-02-04T12:00:00Z"),
      ),
  );
  expect(empty.disabled).toBe(false);
  empty.onPress();
  expect(state.close).toHaveBeenCalledTimes(1);
  expect(state.select).toHaveBeenCalledExactlyOnceWith("2027-02-04");
  const disabled = cells.find((p) => p.disabled);
  disabled.onPress();
  expect(state.select).toHaveBeenCalledTimes(1);
  expect(state.nodes.find((p) => p.kind === "Modal")).toMatchObject({
    presentationStyle: "pageSheet",
    allowSwipeDismissal: true,
  });
});
it("uses only supplied transition labels and deduplicated markers; unknown core bounds stay honest", () => {
  let html = render();
  expect(html.match(/Sapporo/g)).toHaveLength(1);
  const inView = state.nodes.find(
    (p) => p.kind === "Pressable" && p.accessibilityLabel.includes("In view on the itinerary"),
  );
  expect(inView.accessibilityLabel).toContain("Sapporo, Plans, Stay, Transport");
  expect(
    inView.children.find((child: any) => Array.isArray(child?.props?.children)).props
      .children,
  ).toHaveLength(3);
  state.nodes = [];
  html = render({
    tripStart: null,
    tripEnd: null,
    selectedDate: undefined,
    summaries: [],
    dates: [],
  });
  expect(html).toContain("Unknown bounds");
  expect(state.nodes.some((p) => p.kind === "Pressable")).toBe(false);
});
it("keeps all 90 legitimate dates selectable without item-detail components and preserves minimum targets on small/large text", () => {
  state.width = 320;
  state.fontScale = 2;
  render({
    tripStart: "2027-01-01",
    tripEnd: "2027-03-31",
    selectedDate: "2027-03-17",
    summaries: [],
  });
  expect(state.nodes.filter((p) => p.kind === "Pressable" && !p.disabled)).toHaveLength(
    90,
  );
  const grids = state.nodes.filter(
    (p) => p.kind === "View" && Array.isArray(p.style) && p.style[1]?.width,
  );
  expect(grids).toHaveLength(3);
  expect(grids.every((p) => p.style[1].width / 7 >= 44)).toBe(true);
  const scroll = state.nodes.find((p) => p.kind === "ScrollView" && !p.horizontal);
  expect(scroll.contentContainerStyle[1].paddingBottom).toBeGreaterThan(34);
});
it("opens around the measured selected month once and never pulls back after sheet reading", () => {
  render({ tripStart: "2027-01-01", tripEnd: "2027-03-31", selectedDate: "2027-03-17" });
  const months = state.nodes.filter(
    (p) => p.kind === "View" && p.onLayout && p.style.gap === 12,
  );
  months[0].onLayout({ nativeEvent: { layout: { y: 0 } } });
  expect(state.scrollTo).not.toHaveBeenCalled();
  months[2].onLayout({ nativeEvent: { layout: { y: 780 } } });
  expect(state.scrollTo).toHaveBeenLastCalledWith({ y: 780, animated: false });
  state.nodes.find((p) => p.kind === "ScrollView" && !p.horizontal).onScrollBeginDrag();
  months[2].onLayout({ nativeEvent: { layout: { y: 920 } } });
  expect(state.scrollTo).toHaveBeenCalledTimes(1);
});

it("keeps eight confirmed core days while admitting lawful flights on Dec13 and Dec22", () => {
  const core = { start: "2026-12-14", end: "2026-12-21" };
  const summaries = [
    { date: "2026-12-13", markers: ["Transport"] as const },
    { date: "2026-12-22", markers: ["Transport"] as const },
  ];
  const coverage = dayFeedCalendarCoverage(
    core.start,
    core.end,
    summaries.map(({ date }) => date),
  );
  expect(coverage.core).toEqual(core);
  expect([...coverage.dates]).toHaveLength(10);
  render({
    tripStart: core.start,
    tripEnd: core.end,
    summaries,
    dates: summaries.map(({ date }) => date),
    selectedDate: core.start,
  });
  const cells = state.nodes.filter((p) => p.kind === "Pressable");
  for (const date of ["2026-12-13", "2026-12-22"]) {
    const label = new Intl.DateTimeFormat(undefined, {
      dateStyle: "full",
      timeZone: "UTC",
    }).format(new Date(`${date}T12:00:00Z`));
    const cell = cells.find((p) => p.accessibilityLabel.startsWith(label));
    expect(cell.disabled).toBe(false);
    cell.onPress();
    expect(state.select).toHaveBeenLastCalledWith(date);
  }
});
it("reaches item months outside the core year without making unrelated empty dates eligible", () => {
  const summaries = [{ date: "2026-12-31" }, { date: "2027-03-02" }];
  const coverage = dayFeedCalendarCoverage(
    "2027-01-02",
    "2027-01-04",
    summaries.map(({ date }) => date),
  );
  expect(coverage.months).toEqual(["2026-12", "2027-01", "2027-02", "2027-03"]);
  expect([...coverage.dates]).toEqual([
    "2026-12-31",
    "2027-01-02",
    "2027-01-03",
    "2027-01-04",
    "2027-03-02",
  ]);
  expect(coverage.core).toEqual({ start: "2027-01-02", end: "2027-01-04" });
});
it("undated Trips expose supplied date-only coverage without inferring core bounds or device time", () => {
  const coverage = dayFeedCalendarCoverage(null, null, ["2027-02-03"]);
  expect(coverage.core).toBeNull();
  expect([...coverage.dates]).toEqual(["2027-02-03"]);
  const html = render({ tripStart: null, tripEnd: null, selectedDate: undefined });
  expect(html).toContain("Unknown bounds");
  expect(state.nodes.filter((p) => p.kind === "Pressable" && !p.disabled)).toHaveLength(
    1,
  );
});
it("invalid evidence and route dates do not create selectable days", () => {
  const coverage = dayFeedCalendarCoverage(null, null, ["2027-02-30"], "bad");
  expect(coverage.dates.size).toBe(0);
  expect(coverage.months).toEqual([]);
  expect(dayFeedCalendarCoverage("2027-02-01", "2027-02-02", [], "bad").dates.size).toBe(
    2,
  );
});
it("an explicit empty date can remain selected without changing the core anchor", () => {
  const coverage = dayFeedCalendarCoverage("2027-02-01", "2027-02-02", [], "2027-03-04");
  expect([...coverage.dates]).toEqual(["2027-02-01", "2027-02-02", "2027-03-04"]);
  expect(coverage.core?.start).toBe("2027-02-01");
});

it("unscoped summary dates cannot expand the selectable coverage", () => {
  render({ dates: [], summaries: [{ date: "2027-05-09", markers: ["Transport"] }] });
  expect(state.nodes.filter((p) => p.kind === "Pressable")).not.toHaveLength(0);
  const coverage = dayFeedCalendarCoverage(
    props.tripStart,
    props.tripEnd,
    [],
    props.selectedDate,
  );
  expect(coverage.months).toEqual(["2027-01", "2027-02"]);
  expect(coverage.dates.has("2027-05-09")).toBe(false);
});

const calendarCell = (date: string) => {
  const fullDate = new Intl.DateTimeFormat(undefined, {
    dateStyle: "full", timeZone: "UTC",
  }).format(new Date(`${date}T12:00:00Z`));
  return state.nodes.find(
    (node) => node.kind === "Pressable" && node.accessibilityLabel.startsWith(fullDate),
  );
};
const outline = (node: any) => node.children[0]?.props?.style?.filter(Boolean);

it("puts the Today label after the marker row without changing date or marker layout", () => {
  render({ today: "2027-02-03" });
  const today = calendarCell("2027-02-03");
  const next = calendarCell("2027-02-04");
  expect(today.accessibilityLabel).toContain("Today, In view on the itinerary");
  expect(today.style).toEqual(next.style);
  expect(today.children[1].props.style).toEqual(next.children[1].props.style);
  expect(today.children[2].props.style).toEqual(next.children[2].props.style);
  expect(today.children[3].props).toMatchObject({
    children: "Today",
    style: [next.children[3].props.style[0], false],
  });
  expect(next.children[3].props.style[1]).toEqual({ opacity: 0 });
});

it("draws a connected outline on each week row of the visible itinerary range", () => {
  render({ visibleDates: { first: "2027-02-05", last: "2027-02-08" } });
  expect(outline(calendarCell("2027-02-03"))).toBeUndefined();
  expect(outline(calendarCell("2027-02-05"))).toMatchObject([
    { position: "absolute", borderTopWidth: 1, borderBottomWidth: 1 }, { borderLeftWidth: 1 },
  ]);
  expect(outline(calendarCell("2027-02-06"))).toHaveLength(1);
  expect(outline(calendarCell("2027-02-07"))?.[1]).toMatchObject({ borderRightWidth: 1 });
  expect(outline(calendarCell("2027-02-08"))).toMatchObject([
    { position: "absolute" }, { borderLeftWidth: 1 }, { borderRightWidth: 1 },
  ]);
});

it("labels Today outside the trip while keeping it unavailable as a jump destination", () => {
  render({
    today: "2027-02-09",
    visibleDates: { first: "2027-02-08", last: "2027-02-09" },
  });
  const today = calendarCell("2027-02-09");
  expect(today.accessibilityLabel).toContain("Today");
  expect(today.accessibilityLabel).not.toContain("In view on the itinerary");
  expect(today.disabled).toBe(true);
  expect(outline(today)).toBeUndefined();
  today.onPress();
  expect(state.select).not.toHaveBeenCalled();
});

it("opens at an eligible viewport month and keeps a stale viewport date unavailable", () => {
  const visibleDates = { first: "2027-02-03", last: "2027-02-03" };
  render({ selectedDate: "2027-01-29", visibleDates });
  const months = state.nodes.filter(
    (p) => p.kind === "View" && p.onLayout && p.style.gap === 12,
  );
  months[1].onLayout({ nativeEvent: { layout: { y: 400 } } });
  expect(state.scrollTo).toHaveBeenLastCalledWith({ y: 400, animated: false });

  state.nodes = [];
  render({ tripEnd: "2027-02-02", selectedDate: "2027-01-29", visibleDates, dates: [] });
  const stale = calendarCell("2027-02-03");
  expect(stale.disabled).toBe(true);
  expect(outline(stale)).toBeUndefined();
});

vi.mock("expo-router", () => ({
  router: { navigate: vi.fn(({ params }) => { state.invocation = params.invocation; }) },
  useLocalSearchParams: () => ({ invocation: state.invocation }),
}));
vi.mock("@/components/SheetHost", () => ({
  useSheetMotion: () => ({
    requestClose: state.close,
    requestCloseWithAction: state.closeWithAction,
    isExitPending: () => false,
  }),
}));
vi.mock("@/components/SheetRoutePanel", () => ({
  SheetRoutePanel: ({ children }: any) => createElement("section", null, children),
}));

function openHostedDateCalendar() {
  const selectedDate = "2027-02-03";
  const ownerRefs: { current: unknown }[] = [];
  const ownerRender = (dates: readonly string[]) => {
    state.hostedRefs = ownerRefs;
    state.refIndex = 0;
    render({ hostedScope: "trip", tripStart: null, tripEnd: null, selectedDate, dates });
    state.layouts.splice(0).forEach(apply => apply());
    state.hostedRefs = null;
  };
  ownerRender([selectedDate]);
  const cleanup = state.effects.splice(0).map(open => open())[0];
  state.hostedRefs = null;
  const cells = () => {
    state.nodes = [];
    renderToStaticMarkup(createElement(DayCalendarRoute));
    return state.nodes.filter(p => p.kind === "Pressable");
  };
  return { ownerRender, cells, cleanup };
}

it("refreshes displayed date eligibility for the same open hosted calendar when the Day dates arrive", () => {
  const { ownerRender, cells, cleanup } = openHostedDateCalendar();
  const invocation = state.invocation;
  try {
    const later = () => cells().find(p => p.accessibilityLabel.startsWith("Friday, February 5, 2027"));
    expect(later().disabled).toBe(true);
    ownerRender(["2027-02-03", "2027-02-05"]);
    expect(state.invocation).toBe(invocation);
    expect(later().disabled).toBe(false);
  } finally {
    cleanup?.();
  }
});

it("routes a tap on the current date through close-with-action", () => {
  const { ownerRender, cells, cleanup } = openHostedDateCalendar();
  try {
    state.closeWithAction.mockImplementationOnce(action => {
      ownerRender(["2027-02-03", "2027-02-05"]);
      action();
    });
    const current = cells().find(p => p.accessibilityLabel.includes("In view on the itinerary"));
    expect(current.disabled).toBe(false);
    current.onPress();
    expect(state.closeWithAction).toHaveBeenCalledTimes(1);
    expect(state.select).toHaveBeenCalledExactlyOnceWith("2027-02-03");
  } finally {
    cleanup?.();
  }
});

vi.mock("@/components/SheetScrollView", () => ({
  SheetScrollView: ({ children }: any) => createElement("div", null, children),
}));

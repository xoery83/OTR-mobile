import { createElement, type ReactNode } from "react";
import { createRequire } from "node:module";
import { beforeEach, expect, it, vi } from "vitest";
import { P1Row } from "./P1Row";
import { LocalManualDayRows } from "./LocalManualDayFeed";
import { place, boundary } from "@/features/day-feed-lab/fixtureFacts";
import { lightPalette } from "@/ui/palette";
const state = vi.hoisted(() => ({ nodes: [] as any[], scale: 1, pending: vi.fn() }));
vi.mock("react-native", () => ({
  View: (p: any) => createElement("div", null, p.children),
  Pressable: (p: any) => {
    state.nodes.push(p);
    return createElement("button", null, p.children);
  },
  useWindowDimensions: () => ({ fontScale: state.scale }),
  StyleSheet: { create: (s: any) => s, hairlineWidth: 1 },
}));
vi.mock("./ScheduledTransportRow", () => ({
  ScheduledTransportContent: ({ facts }: { facts: { pending: boolean } }) => {
    state.pending("P5", facts.pending);
    return null;
  },
}));
vi.mock("./RentalRow", () => ({
  RentalContent: ({ pending }: { pending: boolean }) => {
    state.pending("P4", pending);
    return null;
  },
}));
vi.mock("./FlightJourneyView", () => ({
  FlightLegRow: ({ pending }: { pending: boolean }) => {
    state.pending("P2", pending);
    return null;
  },
}));
vi.mock("./TicketedActivityRow", () => ({
  TicketedActivityContent: ({ facts }: { facts: { pending: boolean } }) => {
    state.pending("P6", facts.pending);
    return null;
  },
}));
vi.mock("./StayReadView", () => ({ StayReadRow: () => null }));
vi.mock("./WindowedDayList", () => ({ WindowedDayList: () => null }));
vi.mock("./TripCalendarField", () => ({ calendarDate: () => "2026-10-28" }));
vi.mock("@/components/AppIcon", () => ({ AppIcon: () => null }));
vi.mock("@/components/SheetHeader", () => ({ SheetHeader: () => null }));
vi.mock("@/ui/controls", () => ({
  UiSection: (p: any) => p.children,
  UiText: (p: any) => createElement("span", null, p.children),
  UiButton: (p: any) => {
    state.nodes.push({ ...p, accessibilityLabel: p.label });
    return createElement("button", null, p.label);
  },
}));
vi.mock("@/ui/theme", () => ({
  useUiTheme: () => lightPalette,
  useThemedStyles: (fn: any) => fn(lightPalette),
}));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale: () => "en" }));
const { renderToStaticMarkup } = createRequire(import.meta.url)("react-dom/server") as {
  renderToStaticMarkup(node: ReactNode): string;
};
const event = () => ({
  ...place("one", "Botanical garden visit", "2027-01-16", "10:30", "12:00"),
  authored_label: "Queen's Gardens",
  authored_address: "99 Garden Street",
});
const facts = () => ({
  itemId: "one",
  semanticRevision: 1,
  note: "Original full note",
  participation: { mode: "WHOLE_GROUP" as const },
  photoIds: ["a", "a", "b"],
  expenseIds: ["e"],
  documentIds: [],
  navigationQualified: true,
});
const node = (label: string) => state.nodes.find((n) => n.accessibilityLabel === label);
beforeEach(() => {
  state.nodes = [];
  state.scale = 1;
  state.pending.mockClear();
});

it.each([
  { family: "P2", projectionRole: "ORIGIN", localOnly: true },
  { family: "P2", projectionRole: "ORIGIN", localOnly: false },
  { family: "P4", projectionRole: "PICKUP", localOnly: true },
  { family: "P4", projectionRole: "PICKUP", localOnly: false },
  { family: "P5", projectionRole: "ORIGIN", localOnly: true },
  { family: "P5", projectionRole: "ORIGIN", localOnly: false },
  { family: "P6", projectionRole: "START", localOnly: true },
  { family: "P6", projectionRole: "START", localOnly: false },
] as const)("local Day $family uses the pending indicator only for Account work (localOnly=$localOnly)", ({ family, projectionRole, localOnly }) => {
  const date = "2026-12-22";
  const itemId = "trip-item";
  const row = {
    itemRef: itemId,
    rowKey: { itemId, projectionRole, localDate: date },
    family,
    position: "TNS",
  };
  const item = {
    itemId,
    family,
    title: "Synthetic booking",
    status: "planned",
    hidden: false,
    localState: "PENDING",
    details: { flightNumberLiteral: "QA2203" },
    bookingSummaries: [],
    participation: { mode: "WHOLE_GROUP" },
    schedule: {
      start: { localDate: date },
      origin: { time: { localDate: date } },
    },
  };
  renderToStaticMarkup(createElement(LocalManualDayRows, {
    read: { items: [item], rows: () => [row] } as any,
    onlyRow: row as any,
    localOnly,
    date,
  }));
  expect(state.pending.mock.calls).toEqual([[family, !localOnly]]);
});
it("uses a neutral count for a SELF participant on the read-only P1 Day row", () => {
  const html = renderToStaticMarkup(createElement(P1Row, {
    event: event(),
    depth: "F",
    onDepth: vi.fn(),
    facts: { ...facts(), participation: { mode: "SELF", selfPersonId: "owner" } },
  }));
  expect(html).toContain("1 person");
  expect(html).not.toContain("Only me");
});

it.each(["FUTURE", "TODAY", "PAST"] as const)(
  "P1 %s Focus uses only the approved context facts/actions",
  (context) => {
    const actions = { map: vi.fn(), navigate: vi.fn() };
    const html = renderToStaticMarkup(
      createElement(P1Row, {
        event: event(),
        depth: "F",
        onDepth: vi.fn(),
        context,
        facts: facts(),
        actions,
      }),
    );
    expect(html).toContain("Everyone");
    expect(html).not.toContain("Planned");
    expect(node("Open place details")).toBeDefined();
    expect(!!node("View on Map")).toBe(context === "FUTURE");
    expect(!!node("Directions")).toBe(context === "TODAY");
    expect(html.includes("Original full note")).toBe(context !== "PAST");
    expect(html.includes("2 photos")).toBe(context !== "FUTURE");
  },
);
it("stale supplemental facts and actions never disclose Note, linked IDs or navigation", () => {
  const html = renderToStaticMarkup(
    createElement(P1Row, {
      event: event(),
      depth: "F",
      onDepth: vi.fn(),
      context: "TODAY",
      facts: { ...facts(), semanticRevision: 2 },
      actions: { navigate: vi.fn() },
    }),
  );
  expect(html).not.toContain("Original full note");
  expect(html).not.toContain("Everyone");
  expect(node("Directions")).toBeUndefined();
});
it("Browse and Immersive show the authored clock without a timezone warning", () => {
  const e = event();
  e.boundaries = [
    {
      ...boundary("START", "2027-01-16"),
      local_time: "15:00:00",
      clock_precision: 0,
      quality: "EXACT",
    },
  ];
  const props = { event: e, onDepth: vi.fn() };
  expect(renderToStaticMarkup(createElement(P1Row, { ...props, depth: "B" }))).toContain(
    "15:00",
  );
  const html = renderToStaticMarkup(createElement(P1Row, { ...props, depth: "I" }));
  expect(html).toContain("15:00");
  expect(html).not.toContain("Timezone not confirmed");
});
it("keeps the local end clock and end labels when Core stores it as unqualified", () => {
  const e = event();
  e.boundaries = [
    boundary("START", "2027-01-16", "10:30"),
    {
      ...boundary("END", "2027-01-17", "08:00"),
      instant: null,
      source_instant: null,
      civil_resolution: "PENDING",
      zone_id: null,
      quality: "ESTIMATED",
    },
  ];
  const props = { event: e, depth: "B" as const, onDepth: vi.fn() };
  renderToStaticMarkup(createElement(P1Row, props));
  expect(node("Botanical garden visit, 10:30, 08:00, +1")).toBeDefined();
  const end = renderToStaticMarkup(createElement(P1Row, { ...props, occurrence: "END" }));
  expect(end).toContain(">08:00<");
  expect(node("Botanical garden visit, End at 08:00")).toBeDefined();
});
it("cross-day accessible labels include end clock/offset and identify the independent END projection", () => {
  const e = event();
  e.boundaries = [
    boundary("START", "2027-01-16", "18:00"),
    boundary("END", "2027-01-17", "08:00"),
  ];
  renderToStaticMarkup(createElement(P1Row, { event: e, depth: "B", onDepth: vi.fn() }));
  expect(node("Botanical garden visit, 18:00, 08:00, +1")).toBeDefined();
  state.nodes = [];
  state.scale = 1;
  renderToStaticMarkup(
    createElement(P1Row, { event: e, depth: "B", onDepth: vi.fn(), occurrence: "END" }),
  );
  expect(node("Botanical garden visit, End at 08:00")).toBeDefined();
});

it("retains meaningful real status without adding a generic Planned badge", () => {
  const html = renderToStaticMarkup(
    createElement(P1Row, {
      event: { ...event(), status: "cancelled" },
      depth: "F",
      onDepth: vi.fn(),
    }),
  );
  expect(html).toContain("Cancelled");
  expect(html).not.toContain("Planned");
});

it("uses singular linked-record counts in Focus and accessible Immersive actions", () => {
  const one = { ...facts(), photoIds: ["a", "a"], documentIds: ["d", "d"] };
  const actions = { photos: vi.fn(), attachments: vi.fn(), expenses: vi.fn() };
  const html = renderToStaticMarkup(
    createElement(P1Row, {
      event: event(),
      depth: "F",
      context: "TODAY",
      facts: one,
      actions,
      onDepth: vi.fn(),
    }),
  );
  expect(html).toContain("1 expense");
  expect(html).toContain("1 photo");
  expect(html).not.toContain("1 expenses");
  expect(html).not.toContain("1 photos");
  renderToStaticMarkup(
    createElement(P1Row, {
      event: event(),
      depth: "I",
      facts: one,
      actions,
      onDepth: vi.fn(),
    }),
  );
  for (const label of ["1 expense", "1 photo", "1 attachment"])
    expect(node(label)).toBeDefined();
});

it("retains both civil clocks without a timezone prompt when END is unqualified", () => {
  const value = event();
  value.boundaries[1] = {
    ...value.boundaries[1],
    instant: null,
    source_instant: null,
    zone_id: null,
    civil_resolution: "PENDING",
  };
  const html = renderToStaticMarkup(
    createElement(P1Row, { event: value, depth: "F", onDepth: vi.fn() }),
  );
  expect(html).toContain("10:30");
  expect(html).toContain("12:00");
  expect(html).not.toContain("Timezone not confirmed");
});
it("registers the row for a held move while preserving ordinary tap focus", () => {
  const onDepth = vi.fn();
  const prepare = vi.fn();
  renderToStaticMarkup(createElement(P1Row, {
    event: event(), depth: "B", context: "TODAY", onDepth,
    moveGesture: { start: vi.fn(), prepare },
  }));
  const target = state.nodes.find((entry) => entry.onPressIn);
  const touch = { nativeEvent: { pageX: 200, pageY: 450 } };
  target.onPressIn(touch);
  target.onPress();
  expect(onDepth).toHaveBeenCalledExactlyOnceWith("F");
  target.onPressIn(touch);
  expect(prepare).toHaveBeenLastCalledWith({ x: 200, y: 450 }, expect.any(Function));
  prepare.mock.lastCall?.[1]();
  target.onPress();
  expect(onDepth).toHaveBeenCalledOnce();
});
it("Focus has independent single-tap actions for collapse and immersive detail", () => {
  const props = { event: event(), depth: "F" as const, onDepth: vi.fn() };
  renderToStaticMarkup(createElement(P1Row, props));

  state.nodes.find((entry) => entry.onPressIn).onPress();
  expect(props.onDepth).toHaveBeenCalledExactlyOnceWith("B");

  props.onDepth.mockClear();
  node("Open place details").onPress();
  expect(props.onDepth).toHaveBeenCalledExactlyOnceWith("I");
});
it("Immersive hides link expense without a callback and disables unavailable add actions", () => {
  const addExpense = vi.fn();
  const html = renderToStaticMarkup(
    createElement(P1Row, {
      event: event(),
      depth: "I",
      onDepth: vi.fn(),
      context: "TODAY",
      facts: { ...facts(), photoIds: [], documentIds: [], expenseIds: [], note: "   " },
      actions: { addExpense },
    }),
  );
  expect(html).not.toContain("Original full note");
  expect(html).not.toContain("Photos</span>");
  expect(html).not.toContain("Attachments</span>");
  expect(html).not.toContain("Expenses</span>");
  for (const label of ["Add photo", "Add attachment"])
    expect(node(label)?.disabled).toBe(true);
  expect(node("Link existing expense")).toBeUndefined();
  expect(node("Add expense")?.disabled).toBe(false);
  node("Add expense").onPress();
  expect(addExpense).toHaveBeenCalledOnce();
});

it("Immersive exposes link expense when its callback is available", () => {
  const linkExpense = vi.fn();
  renderToStaticMarkup(createElement(P1Row, {
    event: event(),
    depth: "I",
    context: "TODAY",
    onDepth: vi.fn(),
    facts: facts(),
    actions: { linkExpense },
  }));
  expect(node("Link existing expense")?.disabled).toBe(false);
  node("Link existing expense").onPress();
  expect(linkExpense).toHaveBeenCalledOnce();
});

it.each(["TODAY", "FUTURE"] as const)(
  "real pending local P1 %s Focus forwards both quick-add intents without a timezone",
  (context) => {
    const date = "2026-11-05";
    const rowKey = { itemId: "local-p1", projectionRole: "START", localDate: date };
    const row = {
      itemRef: "local-p1",
      rowKey,
      family: "P1",
      title: "City tour",
      position: "TNS",
    };
    const item = {
      itemId: "local-p1",
      itemRevision: 1,
      family: "P1",
      status: "planned",
      hidden: false,
      title: "City tour",
      localState: "PENDING",
      participation: { mode: "WHOLE_GROUP", personIds: [] },
      documentSummaries: [],
      schedule: {
        start: { localDate: date, localTime: "07:27:00", comparable: false },
        end: { localDate: date, localTime: "09:28:00", comparable: false },
      },
    };
    const onInsert = vi.fn();
    renderToStaticMarkup(
      createElement(LocalManualDayRows, {
        read: { items: [item], rows: () => [row] } as any,
        onlyRow: row as any,
        date,
        context,
        p1Focus: JSON.stringify(rowKey),
        onInsert,
      }),
    );
    expect(node("Add above")).toBeDefined();
    expect(node("Add below")).toBeDefined();
    node("Add above").onPress();
    node("Add below").onPress();
    expect(onInsert.mock.calls).toEqual([
      ["local-p1", "START", date, "BEFORE"],
      ["local-p1", "START", date, "AFTER"],
    ]);
  },
);
it.each(["B", "I"] as const)("does not show quick-add outside Focus (%s)", (depth) => {
  renderToStaticMarkup(
    createElement(P1Row, {
      event: event(),
      depth,
      context: "FUTURE",
      onDepth: vi.fn(),
      onInsert: vi.fn(),
    }),
  );
  expect(node("Add above")).toBeUndefined();
  expect(node("Add below")).toBeUndefined();
});

it("floating accepted Focus exposes quick-add from an explicit appearance date only", () => {
  const plan = event();
  plan.boundaries.forEach((boundary) => {
    boundary.instant = null;
    boundary.source_instant = null;
    boundary.zone_id = null;
  });
  const onInsert = vi.fn();
  renderToStaticMarkup(
    createElement(P1Row, {
      event: plan,
      depth: "F",
      context: "UNKNOWN",
      insertionToday: "2027-01-16",
      onDepth: vi.fn(),
      onInsert,
    }),
  );
  node("Add above").onPress();
  node("Add below").onPress();
  expect(onInsert.mock.calls).toEqual([["BEFORE"], ["AFTER"]]);
  expect(
    plan.boundaries.every(
      (boundary) => boundary.instant === null && boundary.zone_id === null,
    ),
  ).toBe(true);
});

it.each([false, true])(
  "keeps pending facts but only Account presentation shows cloud waiting (%s)",
  (localOnly) => {
    const date = "2026-11-05";
    const row = {
      itemRef: "local-p1",
      rowKey: { itemId: "local-p1", projectionRole: "START", localDate: date },
      family: "P1",
      title: "Guest plan",
      position: "TNS",
    };
    const item = {
      itemId: "local-p1",
      itemRevision: 1,
      family: "P1",
      status: "planned",
      hidden: false,
      title: "Guest plan",
      localState: "PENDING",
      participation: { mode: "WHOLE_GROUP", personIds: [] },
      documentSummaries: [],
      schedule: { start: { localDate: date, localTime: "07:00:00", comparable: false } },
    };
    const html = renderToStaticMarkup(
      createElement(LocalManualDayRows, {
        localOnly,
        read: { items: [item], rows: () => [row] } as any,
        onlyRow: row as any,
        date,
        context: "UNKNOWN",
      }),
    );
    expect(html.includes("●")).toBe(!localOnly);
    expect(item.localState).toBe("PENDING");
  },
);

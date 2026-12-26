import { Children, cloneElement, isValidElement, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TodaysJourneyWidget } from "./TodaysJourneyWidget";
const state = vi.hoisted(() => ({
  hooks: [] as unknown[],
  cursor: 0,
  refs: [] as { current: any }[],
  refCursor: 0,
  generation: 1,
  readDebug: vi.fn(),
  appState: undefined as ((state: string) => void) | undefined,
  effects: [] as (() => () => void)[],
  cleanups: [] as (() => void)[],
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useCallback: (callback: unknown) => callback,
  useMemo: <T>(factory: () => T) => factory(),
  useState: (initial: unknown) => {
    const i = state.cursor++;
    if (!(i in state.hooks)) state.hooks[i] = initial;
    return [
      state.hooks[i],
      (next: unknown) => {
        state.hooks[i] = typeof next === "function" ? next(state.hooks[i]) : next;
      },
    ];
  },
  useRef: (value: unknown) => (state.refs[state.refCursor++] ??= { current: value }),
  useSyncExternalStore: () => state.generation,
  useEffect: (effect: () => () => void) => {
    state.effects.push(effect);
  },
}));
vi.mock("react-native", () => ({
  View: "View",
  useWindowDimensions: () => ({ fontScale: 1 }),
  Pressable: "Pressable",
  AppState: { addEventListener: (_name: string, cb: (state: string) => void) => {
    state.appState = cb;
    return { remove: vi.fn() };
  } },
  StyleSheet: { create: (s: unknown) => s },
}));
vi.mock("expo-router/react-navigation", () => ({ useIsFocused: () => true }));
vi.mock("./ScheduledTransportRow", () => ({ transportMode: vi.fn() }));
vi.mock("./FlightRows", () => ({ durationLabel: vi.fn() }));
vi.mock("@/components/AppIcon", () => ({ AppIcon: "Icon" }));
vi.mock("@/ui/controls", () => ({ UiButton: "Button", UiText: "Text" }));
vi.mock("@/ui/locale", () => ({ t: (k: string) => k, formatUiDate: (value: Date, options: Intl.DateTimeFormatOptions) => options.hour ? value.toISOString().slice(11, 16) : "date", formatUiNumber: String }));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale: () => {} }));
vi.mock("@/ui/theme", () => ({ useThemedStyles: () => ({}), useUiTheme: () => ({}) }));
vi.mock("@/data/auth/accountGeneration", () => ({
  getAccountGeneration: () => state.generation,
  subscribeAccountGeneration: () => () => {},
}));
vi.mock("@/data/repositories/tripTodaysJourneyRepository", () => ({
  readTripTodaysJourney: vi.fn(),
}));
vi.mock("@/data/repositories/defaultLedgerReportingRepository", () => ({
  readDiagnosticsDebugMode: state.readDebug,
}));
beforeEach(() => {
  state.hooks = [];
  state.refs = [];
  state.effects = [];
  state.cleanups = [];
  state.cursor = state.refCursor = 0;
  state.generation = 1;
  state.readDebug.mockReset().mockResolvedValue(false);
  vi.useFakeTimers();
});
afterEach(() => {
  state.cleanups.forEach((cleanup) => cleanup());
  vi.useRealTimers();
});
function rendered(node: ReactNode): ReactNode {
  if (!isValidElement<{ children?: ReactNode }>(node)) return node;
  if (typeof node.type === "function" && node.type.name === "TodayPlanCard")
    return rendered((node.type as (props: unknown) => ReactNode)(node.props));
  return cloneElement(node, {}, Children.map(node.props.children, rendered));
}
function buttons(node: ReactNode): any[] {
  return Children.toArray(node).flatMap((child) => {
    if (!isValidElement<{ children?: ReactNode }>(child)) return [];
    return [
      ...(child.type === "Button" ? [child.props] : []),
      ...buttons(child.props.children),
    ];
  });
}
it("opens accepted-only unknown-zone plans directly through the normal reader", async () => {
  const choose = vi.fn(),
    open = vi.fn();
  state.cursor = 0;
  state.hooks = [
    "1/trip/null/2026-10-16/",
    {
      scope: { tripId: "trip", generation: 1 },
      source: { epoch: "accepted" },
      today: {
        date: "2026-10-16",
        zone: null,
        primary: null,
        primaryKind: "FREE",
        later: [],
        tonight: null,
      },
    },
    "READY",
  ];
  const { readTripTodaysJourney } =
    await import("@/data/repositories/tripTodaysJourneyRepository");
  vi.mocked(readTripTodaysJourney).mockResolvedValue({
    read: async () => state.hooks[1],
  } as any);
  const renderWidget = () =>
    TodaysJourneyWidget({
      tripId: "trip",
      zone: null,
      planningDate: "2026-10-16",
      onOpenDayChooser: choose,
      onOpenToday: open,
      onOpenItem: vi.fn(),
      copy: {
        title: "Today",
        openToday: "Open Today",
        upcoming: "Next",
        plans: "Plans",
        free: "Free",
        later: "Later",
        tonight: "Stay",
        multipleStays: "Many",
        loading: "Loading",
        unavailable: "Unavailable",
        chooseDay: "Choose date",
        timezoneUnknown: "Internal timezone diagnostic",
        planningDate: "Internal planning diagnostic",
      },
    });
  const actions = buttons(renderWidget());
  state.cursor = 0;
  expect(JSON.stringify(rendered(renderWidget()))).not.toContain("Internal timezone diagnostic");
  state.cursor = 0;
  expect(JSON.stringify(rendered(renderWidget()))).not.toContain("Internal planning diagnostic");
  expect(actions).toHaveLength(1);
  expect(actions[0]).toMatchObject({
    label: "Open Today",
    variant: "text",
  });
  await actions[0].onPress();
  for (let i = 0; i < 8; i++) await Promise.resolve();
  expect(choose).not.toHaveBeenCalled();
  expect(open).toHaveBeenCalledOnce();
  (state.hooks[1] as any).today.tonight = { itemRef: "hotel", family: "P3", title: "Sky City Hotel", rowKey: { projectionRole: "TONIGHT", localDate: "2026-10-16" } };
  state.cursor = 0;
  (state.hooks[1] as any).today.items = [
    { itemId: "hotel", schedule: {}, details: { propertyName: "Original property" } },
  ];
  const withStay = JSON.stringify(rendered(renderWidget()));
  expect(withStay).not.toContain("Original property");
  expect(withStay).toContain("Sky City Hotel");
  expect(withStay).toContain('"Free"');
});

const copy = {
  title: "Today",
  openToday: "Open Today",
  upcoming: "Next",
  plans: "Plans",
  free: "Free",
  later: "Later",
  tonight: "Stay",
  multipleStays: "Many",
  loading: "Loading",
  unavailable: "Unavailable",
};
const snapshot = () => ({
  scope: { tripId: "trip", generation: 1 },
  source: { epoch: "accepted" },
  today: {
    date: "2026-10-16",
    zone: null,
    primary: null,
    primaryKind: "FREE",
    later: [],
    tonight: { itemRef: "hotel", family: "P3", title: "Sky City Hotel", rowKey: { projectionRole: "TONIGHT", localDate: "2026-10-16" } },
  },
});
function renderRefresh(
  overrides: Partial<Parameters<typeof TodaysJourneyWidget>[0]> = {},
) {
  state.cursor = state.refCursor = 0;
  return rendered(TodaysJourneyWidget({
    tripId: "trip",
    zone: null,
    planningDate: "2026-10-16",
    onOpenToday: vi.fn(),
    onOpenItem: vi.fn(),
    copy,
    ...overrides,
  }));
}
const settle = async () => {
  for (let i = 0; i < 15; i++) await Promise.resolve();
};
function runEffect() {
  state.cleanups.push(state.effects.at(-1)!());
}
async function loadReady() {
  const { readTripTodaysJourney } =
    await import("@/data/repositories/tripTodaysJourneyRepository");
  const reader = {
    readLocal: vi.fn(async (): Promise<any> => snapshot()),
    read: vi.fn(async () => null),
  };
  vi.mocked(readTripTodaysJourney).mockResolvedValue(reader as any);
  renderRefresh();
  runEffect();
  await settle();
  expect(JSON.stringify(renderRefresh())).toContain("Sky City Hotel");
  return reader;
}

it.each(["same occurrence", "changed occurrence", "changed account"])(
  "revalidates a tapped secondary plan after local sync promotion: %s",
  async (change) => {
    const { readTripTodaysJourney } =
      await import("@/data/repositories/tripTodaysJourneyRepository");
    const row = {
      itemRef: "plan",
      title: "Secondary plan",
      family: "P1",
      rowKey: { projectionRole: "START", localDate: "2026-10-16" },
    };
    const original = {
      ...snapshot(),
      scope: { tripId: "trip", accountId: "owner", generation: 1 },
      source: { kind: "LOCAL_MANUAL_COMMITTED", fingerprint: "pending" },
      today: { ...snapshot().today, later: [row] },
    };
    const current = {
      ...original,
      scope: {
        ...original.scope,
        accountId: change === "changed account" ? "other" : "owner",
      },
      source: { epoch: "accepted" },
      today: {
        ...original.today,
        later: [{
          ...row,
          rowKey: {
            ...row.rowKey,
            projectionRole: change === "changed occurrence" ? "END" : "START",
          },
        }],
      },
    };
    const resolved = { item: { itemId: row.itemRef } };
    const reader = {
      readLocal: vi.fn().mockResolvedValueOnce(original).mockResolvedValue(null),
      read: vi.fn().mockResolvedValue(current),
      resolveLocalItem: vi.fn().mockResolvedValue(null),
      resolveItem: vi.fn().mockResolvedValue(resolved),
    };
    vi.mocked(readTripTodaysJourney).mockResolvedValue(reader);
    const onOpenLocalItem = vi.fn();
    const onOpenItem = vi.fn();
    const props = { onOpenLocalItem, onOpenItem };
    renderRefresh(props);
    runEffect();
    await settle();
    const findPress = (node: ReactNode): (() => void) | undefined => {
      for (const child of Children.toArray(node)) {
        if (!isValidElement<{ accessibilityLabel?: string; onPress?: () => void; children?: ReactNode }>(child)) continue;
        if (child.props.accessibilityLabel === row.title) return child.props.onPress;
        const nested = findPress(child.props.children);
        if (nested) return nested;
      }
    };
    const press = findPress(renderRefresh(props));
    expect(press).toBeTypeOf("function");
    press?.();
    await settle();
    expect(reader.resolveLocalItem).toHaveBeenCalledWith("trip", "plan", original);
    expect(onOpenLocalItem).not.toHaveBeenCalled();
    if (change === "same occurrence") {
      expect(reader.resolveItem).toHaveBeenCalledWith("trip", "plan", current, expect.any(Object));
      expect(onOpenItem).toHaveBeenCalledWith(resolved, { role: "START", date: "2026-10-16" });
    } else {
      expect(reader.resolveItem).not.toHaveBeenCalled();
      expect(onOpenItem).not.toHaveBeenCalled();
    }
    expect(JSON.stringify(renderRefresh(props)).includes(row.title)).toBe(
      change !== "changed account",
    );
  },
);

it("keeps the mounted same-scope projection while an explicit refresh is pending and refreshes on foreground without a timer", async () => {
  const reader = await loadReady();
  reader.readLocal.mockImplementation(() => new Promise(() => {}));
  state.cleanups.pop()!();
  expect(JSON.stringify(renderRefresh({ refreshKey: 1 }))).toContain("Sky City Hotel");
  runEffect();
  await settle();
  expect(reader.readLocal).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(renderRefresh({ refreshKey: 1 }))).toContain("Sky City Hotel");
  vi.advanceTimersByTime(60000);
  await settle();
  expect(reader.readLocal).toHaveBeenCalledTimes(2);
  state.appState?.("active");
  await settle();
  expect(reader.readLocal).toHaveBeenCalledTimes(3);
});
it("hides a cached projection immediately on Trip, planning-date, zone or generation change", async () => {
  await loadReady();
  for (const props of [
    { tripId: "other" },
    { planningDate: "2026-10-17" },
    { zone: "Pacific/Auckland" },
    { now: "2026-10-17T00:00:00Z" },
  ])
    expect(JSON.stringify(renderRefresh(props))).not.toContain("Sky City Hotel");
  state.generation = 2;
  expect(JSON.stringify(renderRefresh())).not.toContain("Sky City Hotel");
});
it.each(["null", "error"])(
  "clears the retained result after a confirmed %s refresh",
  async (outcome) => {
    const reader = await loadReady();
    if (outcome === "null") reader.readLocal.mockResolvedValue(null);
    else reader.readLocal.mockRejectedValue(new Error("Reader unavailable"));
    state.cleanups.pop()!();
    renderRefresh({ refreshKey: 1 });
    runEffect();
    await settle();
    const result = JSON.stringify(renderRefresh({ refreshKey: 1 }));
    expect(result).not.toContain("Sky City Hotel");
    expect(result).toContain("Unavailable");
  },
);

it("ignores the old refresh completion after the mounted Trip identity changes", async () => {
  const reader = await loadReady();
  let complete!: (value: any) => void;
  reader.readLocal.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        complete = resolve;
      }),
  );
  state.cleanups.pop()!();
  renderRefresh({ refreshKey: 1 });
  runEffect();
  await settle();
  state.cleanups.pop()!();
  reader.readLocal.mockResolvedValue(null);
  renderRefresh({ tripId: "other" });
  runEffect();
  await settle();
  complete(snapshot());
  await settle();
  expect(JSON.stringify(renderRefresh({ tripId: "other" }))).not.toContain(
    "Sky City Hotel",
  );
  expect(state.hooks[1]).toBeNull();
});

it.each(["on", "off", "failure"])(
  "shows technical Today diagnostics only with the existing Debug preference: %s",
  async (mode) => {
    if (mode === "failure")
      state.readDebug.mockRejectedValue(new Error("Preference unavailable"));
    else state.readDebug.mockResolvedValue(mode === "on");
    await loadReady();
    const result = JSON.stringify(
      renderRefresh({
        copy: {
          ...copy,
          timezoneUnknown: "Internal timezone detail",
          planningDate: "Internal planning detail",
        },
      }),
    );
    if (mode === "on") {
      expect(result).toContain("Internal timezone detail");
      expect(result).toContain("Internal planning detail");
    } else {
      expect(result).not.toContain("Internal timezone detail");
      expect(result).not.toContain("Internal planning detail");
    }
    expect(result).toContain("Sky City Hotel");
  },
);

it("does not show prior-scope Debug details after a generation change", async () => {
  state.readDebug.mockResolvedValue(true);
  await loadReady();
  state.generation = 2;
  expect(
    JSON.stringify(
      renderRefresh({ copy: { ...copy, timezoneUnknown: "Internal timezone detail" } }),
    ),
  ).not.toContain("Internal timezone detail");
});

it("ignores a late Debug preference read after effect cleanup", async () => {
  await loadReady();
  let complete!: (enabled: boolean) => void;
  state.readDebug.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        complete = resolve;
      }),
  );
  state.cleanups.pop()!();
  renderRefresh({ refreshKey: 1 });
  runEffect();
  await settle();
  const previousDebug = state.hooks[3];
  state.cleanups.pop()!();
  complete(true);
  await settle();
  expect(state.hooks[3]).toBe(previousDebug);
});

it.each(["date", "trip", "zone", "account"])(
  "shows loading, not an unavailable alert, during a new %s scope read",
  async (changed) => {
    const reader = await loadReady();
    reader.readLocal.mockImplementation(() => new Promise(() => {}));
    state.cleanups.pop()!();
    const props =
      changed === "date"
        ? { planningDate: "2026-10-17" }
        : changed === "trip"
          ? { tripId: "other" }
          : changed === "zone"
            ? { zone: "Pacific/Auckland" }
            : {};
    if (changed === "account") state.generation++;
    const before = JSON.stringify(renderRefresh(props));
    expect(before).not.toContain("Sky City Hotel");
    expect(before).not.toContain("Unavailable");
    runEffect();
    await settle();
    expect(JSON.stringify(renderRefresh(props))).not.toContain("Unavailable");
  },
);

it("shows a confirmed error after the new scope read fails", async () => {
  const reader = await loadReady();
  reader.readLocal.mockRejectedValue(new Error("Current scope unavailable"));
  state.cleanups.pop()!();
  renderRefresh({ planningDate: "2026-10-17" });
  runEffect();
  await settle();
  const result = JSON.stringify(renderRefresh({ planningDate: "2026-10-17" }));
  expect(result).not.toContain("Sky City Hotel");
  expect(result).toContain("Unavailable");
});

it("uses injected local Reader for a truthful empty Guest day and the existing Day action", async () => {
  const { readTripTodaysJourney } =
    await import("@/data/repositories/tripTodaysJourneyRepository");
  vi.mocked(readTripTodaysJourney).mockClear();
  const local = {
    ...snapshot(),
    scope: { accountId: "guest-a", tripId: "trip", generation: 1 },
    source: { kind: "LOCAL_MANUAL_COMMITTED", fingerprint: "guest-empty" },
    today: { ...snapshot().today, tonight: null },
  };
  const reader = {
    readLocal: vi.fn(async () => local),
    read: vi.fn(async () => null),
  };
  const loadReader = vi.fn(async () => reader as any),
    open = vi.fn(),
    openAccepted = vi.fn();
  const props = { loadReader, onOpenLocalToday: open, onOpenToday: openAccepted };
  renderRefresh(props);
  runEffect();
  await settle();
  const view = renderRefresh(props);
  expect(JSON.stringify(view)).toContain('"Free"');
  expect(JSON.stringify(view)).not.toContain("Unavailable");
  expect(JSON.stringify(view)).not.toContain("Sky City Hotel");
  expect(reader.read).not.toHaveBeenCalled();
  expect(readTripTodaysJourney).not.toHaveBeenCalled();
  await buttons(view)[0].onPress();
  await settle();
  expect(open).toHaveBeenCalledWith(local, "2026-10-16");
  expect(openAccepted).not.toHaveBeenCalled();
});

it("drops an injected Guest Reader's late response after principal generation changes", async () => {
  let complete!: (value: any) => void;
  const local = {
    ...snapshot(),
    scope: { accountId: "guest-a", tripId: "trip", generation: 1 },
    source: { kind: "LOCAL_MANUAL_COMMITTED", fingerprint: "guest-a" },
  };
  const reader = {
    readLocal: vi.fn(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    ),
    read: vi.fn(async () => null),
  };
  const loadReader = async () => reader as any;
  renderRefresh({ loadReader });
  runEffect();
  await settle();
  state.generation = 2;
  state.cleanups.pop()!();
  complete(local);
  await settle();
  const view = JSON.stringify(renderRefresh({ loadReader }));
  expect(view).not.toContain("Sky City Hotel");
  expect(view).not.toContain("guest-a");
  expect(state.hooks[1]).toBeNull();
});

it.each(["ORIGIN", "DESTINATION"])("shows both QA1206 endpoint clocks in the %s occurrence", async (role) => {
  const date = "2026-10-16";
  const row = { itemRef: "flight", title: "Shared flight", family: "P2",
    rowKey: { projectionRole: role, localDate: date } };
  const read = {
    ...snapshot(),
    today: { ...snapshot().today, zone: "Pacific/Auckland", primaryKind: role === "ORIGIN" ? "NOW" : "PLANS",
      primary: row, tonight: null,
      items: [{ itemId: "flight", details: { flightNumberLiteral: "QA1206" },
        schedule: {
          origin: { airportCode: "AKL", time: { localTime: "12:00:00" } },
          destination: { airportCode: "CHC", time: { localTime: "13:00:00" } },
        },
      }],
    },
  };
  state.hooks = [`1/trip/Pacific/Auckland/${date}/`, read, "READY"];
  const item = { item: { itemId: "flight" } };
  const open = vi.fn();
  const loadReader = async () => ({ resolveItem: async () => item }) as any;
  const view = renderRefresh({ loadReader, zone: "Pacific/Auckland", onOpenItem: open });
  const serialized = JSON.stringify(view);
  for (const value of ["QA1206", "AKL", "CHC", "12:00", "13:00", "12:00–13:00"])
    expect(serialized).toContain(value);
  expect(serialized).not.toContain("13:00:00");
  function buttonsWithLabel(node: ReactNode): any[] {
    return Children.toArray(node).flatMap(child => {
      if (!isValidElement<{ children?: ReactNode; accessibilityLabel?: string }>(child)) return [];
      return [ ...(child.props.accessibilityLabel?.startsWith("QA1206") ? [child.props] : []),
        ...buttonsWithLabel(child.props.children) ];
    });
  }
  buttonsWithLabel(view)[0].onPress();
  await settle();
  expect(open).toHaveBeenCalledWith(item, { role, date });
});

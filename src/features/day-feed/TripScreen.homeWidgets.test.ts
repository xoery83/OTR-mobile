import { TripDayHeading } from "./TripDayHeading";
import { readLocalTripPrincipal } from "@/data/auth/localTripAccess";
import { selectTodaysJourneyRows } from "@/domain/trip/todaysJourney";
// TEMP QA-tool caller test: explicit mocked normal-reader inputs, not certificate/Auth evidence.
import { Children, isValidElement, type ReactNode, type ReactElement } from "react";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { TripScreen } from "./TripScreen";
import { DayFeed } from "./DayFeed";
import { DayReadSkeleton } from "./DayReadSkeleton";
import { DayFeedCalendarSheet } from "./DayFeedCalendarSheet";
import { DayFeedIntroduction } from "./DayFeedShell";
import { JourneySnapshotWidget } from "./JourneySnapshotWidget";
import { LocalTripWorkspace } from "./LocalTripWorkspace";
import { createDefaultManualPlanRepository } from "@/data/repositories/manualPlanRepository";
import { createDefaultManualTransportRepository } from "@/data/repositories/manualTransportRepository";
vi.mock("expo-network", () => ({}));
vi.mock("@/native/p3FormScan", () => ({
  createP3SourceScanPort: vi.fn(() => undefined),
}));
vi.mock("./useMinuteClock", () => ({
  useMinuteClock: () => ({
    instant: state.clockInstant,
    deviceZone: "Pacific/Auckland",
  }),
}));
vi.mock("./useP1CivilMove", () => ({
  useP1CivilMove: () => ({
    confirmationModel: null,
    active: state.moveCapture,
    canMove: () => false,
    handlers: {},
    touchHandlers: { onMoveShouldSetResponderCapture: () => state.moveCapture },
    wrapRow: (_k: string, _d: string, c: any) => c,
    wrapClock: (_k: string, _d: string, _m: number, c: any) => c,
  }),
}));
vi.mock("./useP1Move", () => ({ P1MeasuredMoveRegion: "MeasuredRegion" }));
vi.mock("@/data/repositories/tripRepository", () => ({
  readLocalTripRepository: async () => ({
    getTrip: async () => state.localMetadata ?? ({ destinations: [{ displayLabel: "Auckland, New Zealand" }] }),
  }),
}));
vi.mock("./ManualFlightForm", () => ({
  ManualFlightEditor: (p: any) => ({ type: "ManualFlightEditor", props: p }),
}));
vi.mock("./ManualItineraryContent", () => ({ ManualItineraryContent: () => null }));
vi.mock("./TripDayHeading", () => ({ TripDayHeading: () => null }));
vi.mock("@/data/repositories/dayNavigationBookmarkRepository", () => ({
  dayNavigationBookmarkRepository: {
    list: vi.fn(async () => []),
    record: vi.fn(async () => []),
  },
}));
const reference = "b61a0000-0061-4000-8000-000000000001";
const actor = "3a44420f-ec2b-4d7e-9770-410a5ed5e77e";
const state = vi.hoisted(() => ({
  clockInstant: "2026-10-26T00:00:00Z",
  hostedDayCalendarEnabled: false,
  moveCapture: false,
  preventRemove: null as null | ((event: any) => void),
  focusEffect: null as unknown,
  focusCleanups: [] as (() => void)[],
  dispatch: vi.fn(),
  platform: "ios",
  appearance: "light",
  platformVersion: "25.0",
  hooks: [] as unknown[],
  setOptions: vi.fn(),
  refs: [] as { current: unknown }[],
  cursor: 0,
  refCursor: 0,
  callbackCursor: 0,
  callbacks: [] as { deps: readonly unknown[]; callback: unknown }[],
  mount: true,
  focused: true,
  navigation: null as any,
  effects: [] as (() => void)[],
  liveGeneration: 5,
  renderedGeneration: 5,
  view: { tripId: "", date: "2027-02-06", zone: "Asia/Tokyo", generation: 5 },
  result: null as any,
  read: vi.fn(),
  discovery: [] as any[],
  localMetadata: null as any,
  snapshot: null as any,
  snapshotRead: vi.fn(),
  resolveSnapshotItem: vi.fn(),
  resolveLocalItem: vi.fn(),
  resolveDay: vi.fn(),
  select: vi.fn(),
  enterHeader: vi.fn(),
  saveReading: vi.fn(),
  switchTrip: vi.fn(),
  retireTrip: vi.fn(),
  confirmTripAccess: vi.fn(),
  params: vi.fn(),
  push: vi.fn(),
  navigate: vi.fn(),
  back: vi.fn(),
  dismissTo: vi.fn(),
  replace: vi.fn(),
  canGoBack: true,
  routeTrip: null as string | null,
  routeMode: "home" as "home" | "day" | "create" | "trips",
  pathname: "/trip-home",
  headerHeight: 103,
  observeDates: vi.fn(),
  shellNavigationVisible: true,
  shellVisibleDates: null as null | { first: string; last: string },
  syncCompletion: null as
    | ((event: {
        accountId: string;
        generation: number;
        journeyIds: string[];
        discoveryChanged?: boolean;
        accessRevoked?: true;
      }) => void)
    | null,
  appActive: null as (() => void) | null,
  resume: null as any,
  quickActions: null as any,
  observeShellScroll: vi.fn(),
  observeReadingMotion: vi.fn(),
}));
vi.mock("@/data/sync/ledgerOperationalSync", () => ({
  subscribeLedgerOperationalSyncCompletion: (callback: typeof state.syncCompletion) => {
    state.syncCompletion = callback;
    return () => {
      state.syncCompletion = null;
    };
  },
}));
vi.mock("@/data/auth/guestLocalWorkspace", () => ({
  openGuestLocalWorkspace: async () => ({
    trips: { getTrip: async () => state.localMetadata },
  }),
}));
vi.mock("@/data/repositories/tripDiscoveryRepository", () => ({
  readLocalTripDiscoveryRepository: async () => ({
    readMerged: async () => ({ trips: state.discovery }),
  }),
}));
vi.mock("./dayCalendarHandoff", () => ({
  get hostedDayCalendarEnabled() { return state.hostedDayCalendarEnabled; },
}));
vi.mock("./DayFeedCalendarSheet", () => ({
  DayFeedCalendarSheet: () => null,
  dayFeedCalendarBounds: (start?: string, end?: string) =>
    start && end && start <= end ? { start, end } : null,
}));
vi.mock("./DayFeedShell", () => ({
  DayFeedIntroduction: () => null,
  DayFeedShellTitle: () => null,
  formatDayFeedVisibleDates: () => "visible dates",
  useDayFeedShellState: () => ({
    navigationVisible: state.shellNavigationVisible,
    visibleDates: state.shellVisibleDates,
    observeScroll: state.observeShellScroll,
    observeReadingMotion: state.observeReadingMotion,
    observeVisibleDates: state.observeDates,
  }),
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useSyncExternalStore: () => state.renderedGeneration,
  useMemo: (calculate: () => unknown) => calculate(),
  useCallback: (callback: unknown, deps: readonly unknown[]) => {
    const i = state.callbackCursor++;
    const previous = state.callbacks[i];
    if (
      !previous ||
      previous.deps.length !== deps.length ||
      deps.some((value, index) => !Object.is(value, previous.deps[index]))
    )
      state.callbacks[i] = { callback, deps };
    return state.callbacks[i].callback;
  },
  useLayoutEffect: (callback: () => void) => {
    if (state.mount) state.effects.push(callback);
  },
  useEffect: (callback: () => void) => {
    if (state.mount) state.effects.push(callback);
  },
  useState: (initial: unknown) => {
    const i = state.cursor++;
    if (!(i in state.hooks))
      state.hooks[i] = typeof initial === "function" ? initial() : initial;
    return [
      state.hooks[i],
      (next: unknown) => {
        state.hooks[i] = typeof next === "function" ? next(state.hooks[i]) : next;
      },
    ];
  },
  useRef: (initial: unknown) => (state.refs[state.refCursor++] ??= { current: initial }),
}));
vi.mock("react-native", () => ({
  Platform: {
    get OS() {
      return state.platform;
    },
    get Version() {
      return state.platformVersion;
    },
  },
  View: "View",
  Image: "Image",
  Text: "Text",
  ScrollView: "ScrollView",
  Modal: "Modal",
  useWindowDimensions: () => ({ width: 390 }),
  StyleSheet: { create: (s: unknown) => s },
  AppState: {
    addEventListener: (_: string, onChange: (state: string) => void) => {
      state.appActive = () => onChange("active");
      return { remove: vi.fn() };
    },
  },
}));
vi.mock("expo-router/react-navigation", () => ({
  useHeaderHeight: () => state.headerHeight,
  useRoute: () => ({ key: "trip" }),
  usePreventRemove: (enabled: boolean, callback: (event: any) => void) => {
    state.preventRemove = enabled ? callback : null;
  },
}));
vi.mock("@/ui/useBottomShellHeight", () => ({
  useBottomShellHeight: (visible = state.pathname === "/trip-home") => (visible ? 90 : 0),
}));
vi.mock("expo-router", () => ({
  usePathname: () => state.pathname,
  useNavigation: () => state.navigation,
  useFocusEffect: (callback: () => void | (() => void)) => {
    state.focusEffect = callback;
    if (state.mount && state.focused) state.effects.push(() => {
      const cleanup = callback();
      if (typeof cleanup === "function") state.focusCleanups.push(cleanup);
    });
  },
  useLocalSearchParams: () => ({
    tripId: state.routeTrip ?? state.view.tripId,
    date: state.view.date,
    zone: state.view.zone ?? "",
    viewMode: (state.view as any).viewMode,
    view: state.routeMode,
  }),
  router: {
    setParams: (...args: any[]) => state.params(...args),
    navigate: (...args: any[]) => state.navigate(...args),
    push: (...args: any[]) => state.push(...args),
    back: () => state.back(),
    dismissTo: state.dismissTo,
    replace: (...args: any[]) => state.replace(...args),
    canGoBack: () => state.canGoBack,
  },
}));
vi.mock("@/data/auth/accountGeneration", () => ({
  getAccountGeneration: () => state.liveGeneration,
  subscribeAccountGeneration: () => () => {},
}));
vi.mock("@/data/repositories/tripDayFeedRepository", () => ({
  readTripDayFeed: async () => ({ trip: state.read }),
}));
vi.mock("@/ui/locale", () => ({
  t: (key: string) => key,
  formatUiNumber: (value: number) => String(value),
  formatUiDate: (value: Date) => value.toISOString().slice(0, 10),
}));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale: () => {} }));
vi.mock("@/ui/theme", () => ({
  useThemedStyles: () => ({}),
  useUiAppearance: () => state.appearance,
  useUiTheme: () => ({
    transparent: "transparent",
    surface: "surface",
    floatingSurface: "floatingSurface",
    tripIntroduction: "tripIntroduction",
    dayPast: "dayPast",
    dayFuture: "dayFuture",
    background: "background",
  }),
}));
vi.mock("./TodaysJourneyWidget", () => ({ TodaysJourneyWidget: "TodaysJourney" }));
vi.mock("@/ui/UiGlassSurface", () => ({ UiGlassSurface: "GlassSurface" }));
vi.mock("@/ui/controls", () => ({ UiButton: "Button", UiText: "ThemedText" }));
vi.mock("@/ui/forms", () => ({ UiTextInput: "Input", UiChoiceChip: "Choice" }));
vi.mock("./LocalTripWorkspace", () => ({ LocalTripWorkspace: "Workspace" }));
vi.mock("./coreExperienceRenderer", () => ({
  createCoreExperienceRenderer: () => undefined,
}));
vi.mock("./JourneySnapshotWidget", () => ({ JourneySnapshotWidget: "Snapshot" }));
vi.mock("@/data/repositories/tripJourneySnapshotRepository", () => ({
  readTripJourneySnapshot: async () => ({
    read: state.snapshotRead,
    resolveDayContext: state.resolveDay,
    resolveItem: state.resolveSnapshotItem,
  }),
}));
vi.mock("./LocalCoreItemPreview", () => ({ LocalCoreItemPreview: "LocalItemPreview" }));
vi.mock("./P1PlanEditor", () => ({ P1PlanEditor: "PlanEditor" }));
vi.mock("./P3StayEditor", () => ({ P3StayEditor: "StayEditor" }));
vi.mock("./P4RentalEditor", () => ({ P4RentalEditor: "RentalEditor" }));
vi.mock("./P5TransportEditor", () => ({ P5TransportEditor: "TransportEditor" }));
vi.mock("@/data/repositories/manualPlanRepository", () => ({
  createDefaultManualPlanRepository: vi.fn(),
}));
vi.mock("@/data/repositories/manualStayRepository", () => ({
  createDefaultManualStayRepository: vi.fn(),
}));
vi.mock("@/data/repositories/manualRentalRepository", () => ({
  createDefaultManualRentalRepository: vi.fn(),
}));
vi.mock("@/data/repositories/manualTransportRepository", () => ({
  createDefaultManualTransportRepository: vi.fn(),
}));
vi.mock("@/data/repositories/tripTodaysJourneyRepository", async (original) => ({
  ...(await original<typeof import("@/data/repositories/tripTodaysJourneyRepository")>()),
  readTripTodaysJourney: async () => ({ resolveLocalItem: state.resolveLocalItem }),
}));
vi.mock("./DayFeed", () => ({ DayFeed: () => null }));
vi.mock("./TripViewContext", async (original) => ({
  ...(await original<typeof import("./TripViewContext")>()),
  useTripView: () => ({
    view: state.view,
    select: state.select,
    switchTrip: state.switchTrip,
    retireTrip: state.retireTrip,
    confirmTripAccess: state.confirmTripAccess,
    resumeView: state.resume,
    entry: undefined,
    saveReading: state.saveReading,
    enterHeader: state.enterHeader,
    publishDayShellChrome: vi.fn(),
    quickActions: state.quickActions,
  }),
}));
function render(contentFrameManaged = false, hasBottomShell = true, sectionDay = false) {
  state.cursor = state.refCursor = state.callbackCursor = 0;
  const outer = TripScreen({ contentFrameManaged, hasBottomShell, sectionDay });
  const content = outer.type as (props: typeof outer.props) => ReactElement;
  const node = content(outer.props);
  for (const effect of state.effects.splice(0)) effect();
  state.mount = false;
  return node;
}
function find(
  node: ReactNode,
  type: any,
  match: (props: any) => boolean = () => true,
): any {
  if (!isValidElement(node)) return null;
  if (
    (node.props as { accessibilityElementsHidden?: boolean }).accessibilityElementsHidden
  )
    return null;
  if (node.type === type) return node.props;
  for (const child of Children.toArray(
    (node.props as { children?: ReactNode }).children,
  )) {
    const found = find(child, type, match);
    if (found) return found;
  }
  return null;
}
async function loaded(contentFrameManaged = false) {
  render(contentFrameManaged);
  await new Promise<void>((resolve) => setImmediate(resolve));
  return render(contentFrameManaged);
}
beforeEach(() => {
  vi.mocked(readLocalTripPrincipal)
    .mockReset()
    .mockResolvedValue({ kind: "ACCOUNT", accountId: "test-account" });
  state.platform = "ios";
  state.platformVersion = "25.0";
  state.observeShellScroll.mockClear();
  state.observeReadingMotion.mockClear();
  vi.stubGlobal("__DEV__", true);
  state.appActive = null;
  state.appearance = "light";
  state.discovery = [];
  state.localMetadata = null;
  state.quickActions = null;
  state.focused = true;
  state.focusCleanups = [];
  state.navigation = {
    setOptions: state.setOptions,
    isFocused: () => state.focused,
    dispatch: state.dispatch,
  };
  state.hostedDayCalendarEnabled = false;
  state.routeMode = "home";
  state.pathname = "/trip-home";
  state.headerHeight = 103;
  state.clockInstant = "2026-10-26T00:00:00Z";
  state.shellVisibleDates = null;
  state.shellNavigationVisible = true;
  state.routeTrip = null;
  state.hooks = [];
  state.callbacks = [];
  state.refs = [];
  state.cursor = state.refCursor = state.callbackCursor = 0;
  state.mount = true;
  state.effects = [];
  state.liveGeneration = state.renderedGeneration = 5;
  state.view = {
    tripId: reference,
    date: "2027-02-06",
    zone: "Asia/Tokyo",
    generation: 5,
  };
  state.result = {
    scope: { accountId: actor, generation: 5 },
    observed: {
      sourceStatus: "CURRENTLY_MATCHES_SOURCE",
      projection: {
        version: 2,
        accountId: actor,
        tripId: reference,
        generation: 1,
        source: { epoch: "epoch", revision: "revision", accessRevision: 1, actorPersonBindingHash: "actor",
          participatingRosterHash: "roster", manifestSha256: "manifest" },
        events: [],
        items: [],
        flightFacts: {},
        query: (date: string, zone: string) => ({
          date,
          zone,
          timed: [],
          nonComparable: [],
          unresolved: [],
        }),
      },
    },
    services: {},
  };
  state.read.mockReset().mockImplementation(async () => state.result);
  state.snapshot = {
    scope: { accountId: actor, tripId: reference, generation: 5 },
    epoch: "epoch",
    coreSource: state.result.observed.projection.source,
    candidateDays: ["2026-01-01"],
    snapshot: { tags: [] },
  };
  state.snapshotRead.mockReset().mockImplementation(async () => state.snapshot);
  state.resolveDay.mockReset().mockResolvedValue({
    scope: state.snapshot.scope,
    date: "2026-01-01",
    zone: "Asia/Tokyo",
  });
  state.resolveLocalItem.mockReset();
  state.select.mockReset();
  state.enterHeader.mockReset();
  state.saveReading.mockReset();
  state.switchTrip.mockReset();
  state.params.mockReset();
  state.push.mockReset();
  state.navigate.mockReset();
  state.back.mockReset();
  state.dismissTo.mockReset();
  state.moveCapture = false;
  state.replace.mockReset();
  state.canGoBack = true;
  state.resume = null;
});
afterEach(() => vi.unstubAllGlobals());

const page = (node: ReactNode) =>
  find(node, LocalTripWorkspace)?.widgetsForHome(reference, "Past")[0];
async function openHomeFixtureItem<T extends { item: { itemId: string }; certificate: { epoch: string } | null }>(value: T) {
  state.resolveSnapshotItem.mockResolvedValueOnce(value);
  await find(render(), LocalTripWorkspace).onOpenHomeItem(reference, value.item.itemId, value.certificate?.epoch ?? null);
}
it("pushes Home without replacing My Trips params and returns through the native stack", async () => {
  state.view.tripId = "";
  const workspace = find(await loaded(), LocalTripWorkspace);
  workspace.onOpen(reference);
  expect(state.push).toHaveBeenCalledWith({
    pathname: "/trip-home",
    params: { tripId: reference, view: "home" },
  });
  expect(state.params).not.toHaveBeenCalled();
  workspace.onBackToTrips();
  expect(state.dismissTo).toHaveBeenCalledWith({
    pathname: "/trip",
    params: { view: "trips" },
  });
});
it("marks the Today destination explicitly so the ordinary root stays My Trips", async () => {
  const workspace = find(await loaded(), LocalTripWorkspace);
  workspace.onOpenToday(reference, { date: "2027-02-06", zone: "Asia/Tokyo" });
  expect(state.push).toHaveBeenCalledWith({
    pathname: "/trip-day",
    params: {
      view: "day",
      tripId: reference,
      date: "2027-02-06",
      zone: "Asia/Tokyo",
      viewMode: "NAMED_ZONE",
    },
  });
  expect(state.saveReading).not.toHaveBeenCalled();
});
function usePastDiscovery() {
  state.result.observed.projection.generation = state.liveGeneration;
  state.discovery = [{ id: reference, name: "Synthetic Past Trip",
    localStatus: "SYNCED", startDate: "2026-01-01", endDate: "2026-01-03" }];
}
it("opens a verified past itinerary in Floating mode when no named zone is known", async () => {
  usePastDiscovery();
  state.resolveDay.mockResolvedValueOnce({
    scope: state.snapshot.scope,
    date: "2026-01-01",
    zone: null,
    viewMode: "FLOATING",
  });
  const p = page(await loaded());
  expect(p.id).toBe("journey-snapshot");
  expect(p.content.type).toBe(JourneySnapshotWidget);
  expect(state.snapshotRead).not.toHaveBeenCalled();
  await p.content.props.onReviewItinerary(state.snapshot);
  expect(state.resolveDay).toHaveBeenCalledWith(reference, "epoch", "2026-01-01", {
    zone: null,
    viewMode: "FLOATING",
  });
  expect(state.enterHeader).toHaveBeenCalledWith(
    { tripId: reference, date: "2026-01-01", zone: null, viewMode: "FLOATING", generation: 5 },
    "FIRST_VALID_PAST_DAY_HEADER",
  );
  expect(state.push).toHaveBeenCalledWith({
    pathname: "/trip-day",
    params: { dayIntent: "top", tripId: reference, date: "2026-01-01", zone: "", viewMode: "FLOATING", view: "day" },
  });
  expect(state.saveReading).not.toHaveBeenCalled();
});
it.each(["null", "foreign"])(
  "omits the Snapshot when owning data is %s",
  async (kind) => {
    usePastDiscovery();
    if (kind === "null") state.result.observed = null;
    if (kind === "foreign") state.result.observed.projection.tripId = "other";
    expect(page(await loaded())).toBeUndefined();
  },
);
it("keeps the saved recap reader available while the itinerary source is historical", async () => {
  usePastDiscovery();
  state.result.observed.sourceStatus = "HISTORICAL_ACCEPTED_PROJECTION";
  const recap = page(await loaded())?.content;
  expect(recap?.type).toBe(JourneySnapshotWidget);
  expect(recap?.props).toMatchObject({ scope: state.snapshot.scope, recap: null });
  expect(recap?.props.onReviewItinerary).toBeUndefined();
});
it("Review rechecks whole candidate graph and enters its first qualified header without writing Day reading", async () => {
  usePastDiscovery();
  state.resume = { tripId: reference, zone: "Asia/Tokyo", generation: 5 };
  const p = page(await loaded());
  await p.content.props.onReviewItinerary(state.snapshot);
  expect(state.resolveDay).toHaveBeenCalledWith(
    reference,
    "epoch",
    "2026-01-01",
    "Asia/Tokyo",
  );
  expect(state.enterHeader).toHaveBeenCalledWith(
    { tripId: reference, date: "2026-01-01", zone: "Asia/Tokyo", generation: 5 },
    "FIRST_VALID_PAST_DAY_HEADER",
  );
  expect(state.saveReading).not.toHaveBeenCalled();
  expect(state.select).not.toHaveBeenCalled();
});
it("direct current P5 Item uses owning native Details without changing Home or Day bookmark", async () => {
  const event = {
    id: "item",
    status: "planned",
    boundaries: [{ zone_id: "Asia/Tokyo", local_date: "2026-01-01" }],
  };
  state.result.observed.projection.events = [event];
  state.result.observed.projection.items = [
    { itemId: "item", itemRevision: 1, family: "P5" },
  ];
  state.result.observed.projection.query = () => ({
    timed: [{ event }],
    nonComparable: [],
  });
  await loaded();
  await openHomeFixtureItem({
    scope: state.snapshot.scope,
    certificate: { epoch: "epoch" },
    item: { itemId: "item", itemRevision: 1 },
  });
  expect(state.push).toHaveBeenCalledWith({
    pathname: "/p5-detail",
    params: { tripId: reference, itemId: "item", occurrence: "ORIGIN" },
  });
  expect(find(render(), DayFeed)).toBeNull();
  expect(state.select).not.toHaveBeenCalled();
  expect(state.saveReading).not.toHaveBeenCalled();
  expect(state.switchTrip).not.toHaveBeenCalled();
  expect(state.params).not.toHaveBeenCalled();
});
it("a generation drift after async target read refuses an old tag without navigation", async () => {
  await loaded();
  state.read.mockImplementation(async () => {
    state.liveGeneration = 6;
    return state.result;
  });
  await expect(
    openHomeFixtureItem({
      scope: state.snapshot.scope,
      certificate: { epoch: "epoch" },
      item: { itemId: "item", itemRevision: 1 },
    }),
  ).rejects.toThrow("HOME_NAV_UNAVAILABLE");
  expect(state.params).not.toHaveBeenCalled();
});

it("reviewer: current same-epoch access/item removal closes the Home direct Immersive", async () => {
  const event = {
    id: "item",
    status: "planned",
    boundaries: [{ zone_id: "Asia/Tokyo", local_date: "2026-01-01" }],
  };
  state.result.observed.projection.events = [event];
  state.result.observed.projection.items = [
    { itemId: "item", itemRevision: 1, family: "FLEXIBLE" },
  ];
  state.result.observed.projection.query = () => ({
    timed: [{ event }],
    nonComparable: [],
  });
  await loaded();
  await openHomeFixtureItem({
    scope: state.snapshot.scope,
    certificate: { epoch: "epoch" },
    item: { itemId: "item", itemRevision: 1 },
  });
  expect(find(render(), DayFeed)).not.toBeNull();
  // Current owning reader returns a newly authorized snapshot in the SAME Trip epoch.
  state.result = {
    ...state.result,
    observed: {
      ...state.result.observed,
      projection: {
        ...state.result.observed.projection,
        items: [],
        events: [],
        query: () => ({ timed: [], nonComparable: [] }),
      },
    },
  };
  state.appActive!();
  for (let i = 0; i < 24; i++) await Promise.resolve();
  expect(find(render(), DayFeed)).toBeNull();
});

it.each(["revision", "hidden", "historical"])(
  "current same-epoch %s change withholds old Home Immersive",
  async (kind) => {
    const event = {
      id: "item",
      status: "planned",
      boundaries: [{ zone_id: "Asia/Tokyo", local_date: "2026-01-01" }],
    };
    state.result.observed.projection.events = [event];
    state.result.observed.projection.items = [
      { itemId: "item", itemRevision: 1, family: "FLEXIBLE" },
    ];
    state.result.observed.projection.query = () => ({
      timed: [{ event }],
      nonComparable: [],
    });
    await loaded();
    await openHomeFixtureItem({
      scope: state.snapshot.scope,
      certificate: { epoch: "epoch" },
      item: { itemId: "item", itemRevision: 1 },
    });
    state.result = {
      ...state.result,
      observed: {
        ...state.result.observed,
        sourceStatus:
          kind === "historical"
            ? "HISTORICAL_ACCEPTED_PROJECTION"
            : "CURRENTLY_MATCHES_SOURCE",
        projection: {
          ...state.result.observed.projection,
          items: [
            {
              itemId: "item",
              itemRevision: kind === "revision" ? 2 : 1,
              family: "FLEXIBLE",
              hidden: kind === "hidden",
            },
          ],
        },
      },
    };
    state.appActive!();
    for (let i = 0; i < 24; i++) await Promise.resolve();
    expect(find(render(), DayFeed)).toBeNull();
    expect(state.saveReading).not.toHaveBeenCalled();
  },
);
it("same-epoch authorized overlay uses the refreshed owning projection and services", async () => {
  const event = {
    id: "item",
    status: "planned",
    boundaries: [{ zone_id: "Asia/Tokyo", local_date: "2026-01-01" }],
  };
  state.result.observed.projection.events = [event];
  state.result.observed.projection.items = [
    { itemId: "item", itemRevision: 1, family: "FLEXIBLE" },
  ];
  state.result.observed.projection.query = () => ({
    timed: [{ event }],
    nonComparable: [],
  });
  await loaded();
  await openHomeFixtureItem({
    scope: state.snapshot.scope,
    certificate: { epoch: "epoch" },
    item: { itemId: "item", itemRevision: 1 },
  });
  state.result = {
    ...state.result,
    services: { updated: [] },
    observed: {
      ...state.result.observed,
      projection: { ...state.result.observed.projection },
    },
  };
  state.appActive!();
  for (let i = 0; i < 24; i++) await Promise.resolve();
  const overlay = find(render(), DayFeed);
  expect(overlay.projection).toBe(state.result.observed.projection);
  expect(overlay.services).toBe(state.result.services);
  expect(state.saveReading).not.toHaveBeenCalled();
});
it("opens a cross-date civil-only fallback item using the same-Trip saved presentation zone, without changing its facts or bookmark", async () => {
  state.resume = { tripId: reference, zone: "Asia/Tokyo", generation: 5 };
  const event = {
    id: "booking",
    status: "planned",
    boundaries: [{ zone_id: null, local_date: "2027-02-07" }],
  };
  state.result.observed.projection.events = [event];
  state.result.observed.projection.items = [
    { itemId: "booking", itemRevision: 1, family: "FLEXIBLE" },
  ];
  state.result.observed.projection.query = (date: string, zone: string) => ({
    timed: [],
    nonComparable: date === "2027-02-07" && zone === "Asia/Tokyo" ? [{ event }] : [],
  });
  await loaded();
  await openHomeFixtureItem({
    scope: state.snapshot.scope,
    certificate: { epoch: "epoch" },
    item: { itemId: "booking", itemRevision: 1 },
  });
  const overlay = find(render(), DayFeed);
  expect(overlay.date).toBe("2027-02-07");
  expect(overlay.zone).toBe("Asia/Tokyo");
  expect(overlay.directItem.itemId).toBe("booking");
  expect(event.boundaries[0].zone_id).toBeNull();
  expect(state.select).not.toHaveBeenCalled();
  expect(state.saveReading).not.toHaveBeenCalled();
  expect(state.params).not.toHaveBeenCalled();
});
it.each([
  null,
  { tripId: "foreign", zone: "Asia/Tokyo", generation: 5 },
  { tripId: reference, zone: "Asia/Tokyo", generation: 4 },
])(
  "does not borrow a missing, foreign or stale saved zone for civil-only tags",
  async (resume) => {
    state.resume = resume;
    const event = {
      id: "booking",
      status: "planned",
      boundaries: [{ zone_id: null, local_date: "2027-02-07" }],
    };
    state.result.observed.projection.events = [event];
    state.result.observed.projection.items = [{ itemId: "booking", itemRevision: 1 }];
    await loaded();
    await expect(
      openHomeFixtureItem({
        scope: state.snapshot.scope,
        certificate: { epoch: "epoch" },
        item: { itemId: "booking", itemRevision: 1 },
      }),
    ).rejects.toThrow("HOME_ITEM_DATE_UNAVAILABLE");
    expect(find(render(), DayFeed)).toBeNull();
  },
);

it("normal Day uses the full owning calendar only for current matching actor/generation/epoch", async () => {
  state.routeMode = "day";
  state.snapshot.trip = { startDate: "2027-02-01", endDate: "2027-02-12" };
  state.snapshot.candidateDays = ["2027-02-01", "2027-02-12"];
  const feed = find(await loaded(), DayFeed);
  expect(feed?.dates).toHaveLength(12);
  expect(feed?.dates[0]).toBe("2027-02-01");
  expect(feed?.dates[11]).toBe("2027-02-12");
  expect(feed?.zone).toBe("Asia/Tokyo");
  expect(state.saveReading).not.toHaveBeenCalled();
  state.snapshot.scope.accountId = "foreign";
  state.appActive!();
  for (let i = 0; i < 12; i++) await Promise.resolve();
  expect(find(render(), DayFeed)?.dates).toEqual([state.view.date]);
});

it.each(["untouched", "dragged before read", "dragged before frame"])(
  "restores a cancelled Calendar viewport only while the user has left it %s",
  async (reading) => {
    state.routeMode = "day";
    state.hostedDayCalendarEnabled = true;
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => frames.push(callback));
    const feed = find(await loaded(), DayFeed);
    const anchor = { key: "day:2027-02-06", date: "2027-02-06", within: 24 };
    const restoreAnchor = vi.fn(() => true);
    feed.presentation.listRef({ saveAnchor: () => anchor, restoreAnchor });
    find(feed.presentation.header, DayFeedIntroduction).onOpenCalendar();
    find(render(), DayFeedCalendarSheet).onClose();

    let finishRead!: (result: typeof state.result) => void;
    state.read.mockImplementationOnce(() => new Promise(resolve => { finishRead = resolve; }));
    const flush = () => new Promise<void>(resolve => setImmediate(resolve));
    state.appActive!();
    await flush();
    if (reading === "dragged before read") feed.presentation.onInteraction();
    finishRead(state.result);
    await flush();
    if (reading === "dragged before frame") feed.presentation.onInteraction();
    frames.splice(0).forEach(callback => callback(0));
    if (reading === "untouched") expect(restoreAnchor).toHaveBeenCalledExactlyOnceWith(anchor);
    else expect(restoreAnchor).not.toHaveBeenCalled();

    state.appActive!();
    await flush();
    expect(frames).toHaveLength(0);
  },
);

vi.mock("@/components/SheetHeader", () => ({ SheetHeader: () => null }));

it("Home Day action enters the saved plan directly without a date/zone sheet", async () => {
  const node = await loaded();
  expect(find(node, "Modal")).toBeNull();
  expect(JSON.stringify(node)).not.toContain("dayFeed.admitted");
  const workspace = find(node, LocalTripWorkspace);
  workspace.onChooseDay();
  for (let i = 0; i < 16; i++) await Promise.resolve();
  expect(state.push).toHaveBeenCalledWith({
    pathname: "/trip-day",
    params: {
      dayIntent: "continue",
      tripId: reference,
      date: "2027-02-06",
      zone: "Asia/Tokyo",
      viewMode: "NAMED_ZONE",
      view: "day",
    },
  });
  expect(find(render(), "Modal")).toBeNull();
});

vi.mock("react-native-safe-area-context", () => ({
  SafeAreaProvider: "div",
  useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 0, right: 0 }),
}));

it("Day entry prefers Trip start over item dates when no saved or explicit date exists", async () => {
  state.view = { ...state.view, tripId: "other", date: "", zone: "" };
  state.routeTrip = reference;
  const workspace = find(await loaded(), LocalTripWorkspace);
  workspace.onChooseDay("2026-10-16");
  for (let i = 0; i < 16; i++) await Promise.resolve();
  expect(state.push).toHaveBeenCalledWith({
    pathname: "/trip-day",
    params: {
      dayIntent: "continue",
      tripId: reference,
      date: "2026-10-16",
      zone: "",
      viewMode: "FLOATING",
      view: "day",
    },
  });
  expect(state.select).toHaveBeenCalledWith({
    tripId: reference,
    date: "2026-10-16",
    zone: null,
    viewMode: "FLOATING",
    generation: 5,
  });
  state.view = state.select.mock.lastCall![0];
  state.params.mockClear();
  state.liveGeneration = 6;
  workspace.onChooseDay("2026-10-16");
  expect(state.params).not.toHaveBeenCalled();
});
it("unknown-zone legacy accepted Day retains its owning projection and renderer", async () => {
  state.routeMode = "day";
  state.view.zone = "";
  state.result.observed.projection.version = 1;
  const feed = find(await loaded(), DayFeed);
  expect(feed.projection).toBe(state.result.observed.projection);
  expect(feed.zone).toBe("");
  expect(feed.date).toBe("2027-02-06");
});
it("an undated Trip opens the empty Day Feed directly on the local date", async () => {
  state.routeMode = "day";
  state.view = { ...state.view, date: "", zone: "" };
  state.snapshot = null;
  vi.setSystemTime(new Date(2026, 10, 29, 12));
  try {
    const page = await loaded();
    const feed = find(page, DayFeed);
    expect(feed.date).toBe("2026-11-29");
    expect(feed.projection).toBe(state.result.observed.projection);
    expect(find(page, "Modal")?.visible).not.toBe(true);
    expect(find(page, LocalTripWorkspace)).toBeNull();
    expect(find(page, "Input")).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

it("shows the iOS wordmark until the My Trips body heading leaves and restores it on return", async () => {
  state.view.tripId = "";
  state.setOptions.mockClear();
  const node = await loaded();
  const scroll = find(node, "ScrollView");
  const heading = find(node, "Text");
  expect(
    scroll.contentContainerStyle.find((style: any) => style?.paddingBottom)
      ?.paddingBottom,
  ).toBe(106);
  expect(scroll.scrollIndicatorInsets.bottom).toBe(90);
  const image = () => state.setOptions.mock.lastCall?.[0].headerTitle({});
  expect(image().type).toBe("Image");
  expect(image().props).toMatchObject({
    accessibilityLabel: "myTrips.iosAppTitle",
    resizeMode: "contain",
    accessible: true,
    accessibilityRole: "image",
  });
  expect(image().key).toBe("light");
  state.appearance = "dark";
  state.mount = true;
  render();
  expect(image().key).toBe("dark");
  state.appearance = "light";
  state.mount = true;
  render();
  expect(image().key).toBe("light");

  heading.onLayout({ nativeEvent: { layout: { y: 16, height: 32 } } });
  scroll.onScroll({ nativeEvent: { contentOffset: { y: 47 } } });
  state.mount = true;
  render();
  expect(image().type).toBe("Image");
  scroll.onScroll({ nativeEvent: { contentOffset: { y: 48 } } });
  state.mount = true;
  render();
  expect(state.setOptions.mock.lastCall?.[0].headerTitle({}).props.children).toBe(
    "dayFeed.myTrips",
  );
  scroll.onScroll({ nativeEvent: { contentOffset: { y: 0 } } });
  state.mount = true;
  render();
  expect(image().type).toBe("Image");
});

it("keeps status information readable after the measured Hero scrolls away and on return", async () => {
  state.discovery = [{ id: reference, name: "Actual saved Trip" }];
  const node = await loaded();
  expect(state.setOptions.mock.lastCall?.[0].statusBarStyle).toBe("dark");
  find(node, LocalTripWorkspace).onHomeHeroHeight(300);
  state.mount = true;
  render();
  const scroll = find(node, "ScrollView");
  expect(find(node, "View").style).toContainEqual({ paddingBottom: 90 });
  expect(scroll.scrollIndicatorInsets).toEqual({ bottom: 0 });
  expect(state.setOptions.mock.lastCall?.[0].statusBarStyle).toBe("light");
  expect(state.setOptions.mock.lastCall?.[0].headerBlurEffect).toBeUndefined();
  expect(state.setOptions.mock.lastCall?.[0].headerTransparent).toBe(true);
  expect(state.setOptions.mock.lastCall?.[0].headerStyle.backgroundColor).toBe(
    "transparent",
  );
  scroll.onScroll({ nativeEvent: { contentOffset: { y: 196 } } });
  state.mount = true;
  render();
  expect(state.setOptions.mock.lastCall?.[0].headerStyle.backgroundColor).toBe(
    "transparent",
  );
  scroll.onScroll({ nativeEvent: { contentOffset: { y: 197 } } });
  state.mount = true;
  render();
  expect(state.setOptions.mock.lastCall?.[0].headerStyle.backgroundColor).toBe(
    "background",
  );
  expect(state.setOptions.mock.lastCall?.[0].headerBlurEffect).toBeUndefined();
  expect(state.setOptions.mock.lastCall?.[0].title).toBe(
    "Actual saved Trip",
  );
  expect(state.setOptions.mock.lastCall?.[0].headerTransparent).toBe(true);
  state.quickActions = {
    tripId: reference,
    generation: 5,
    tripName: "Locally edited Trip",
  };
  state.mount = true;
  render();
  expect(state.setOptions.mock.lastCall?.[0].title).toBe(
    "Locally edited Trip",
  );
  state.quickActions = { tripId: "other-trip", generation: 5, tripName: "Other Trip" };
  state.mount = true;
  render();
  expect(state.setOptions.mock.lastCall?.[0].title).toBe(
    "Actual saved Trip",
  );
  scroll.onScroll({ nativeEvent: { contentOffset: { y: 242 } } });
  state.mount = true;
  render();
  expect(state.setOptions.mock.lastCall?.[0].statusBarStyle).toBe("dark");
  expect(state.setOptions.mock.lastCall?.[0].headerBlurEffect).toBeUndefined();
  find(node, LocalTripWorkspace).onHomeHeroHeight(500);
  state.mount = true;
  render();
  expect(state.setOptions.mock.lastCall?.[0].statusBarStyle).toBe("light");
  expect(state.setOptions.mock.lastCall?.[0].headerBlurEffect).toBeUndefined();
  find(node, LocalTripWorkspace).onHomeHeroHeight(300);
  state.mount = true;
  render();
  expect(state.setOptions.mock.lastCall?.[0].statusBarStyle).toBe("dark");
  expect(state.setOptions.mock.lastCall?.[0].headerBlurEffect).toBeUndefined();
  scroll.onScroll({ nativeEvent: { contentOffset: { y: 0 } } });
  state.mount = true;
  render();
  expect(state.setOptions.mock.lastCall?.[0].statusBarStyle).toBe("light");
  expect(state.setOptions.mock.lastCall?.[0].headerBlurEffect).toBeUndefined();
  expect(state.setOptions.mock.lastCall?.[0].title).toBe("");
  expect(state.setOptions.mock.lastCall?.[0].headerBlurEffect).toBeUndefined();
  expect(state.select).not.toHaveBeenCalled();
  expect(state.saveReading).not.toHaveBeenCalled();
});

function localRead() {
  return {
    scope: { accountId: actor, tripId: reference, generation: 5 },
    source: { kind: "LOCAL_MANUAL_COMMITTED", fingerprint: "pending-fingerprint" },
    items: [
      {
        itemId: "manual-hotel",
        itemRevision: 1,
        family: "P3",
        title: "Actual saved hotel",
        localState: "PENDING",
        schedule: {
          start: { localDate: "2026-10-16" },
          end: { localDate: "2026-10-17" },
        },
        details: {},
      },
    ],
    rows: () => [],
  };
}

it.each(["refreshed local", "accepted"])(
  "opens the tapped P1 END occurrence from Today with %s provenance",
  async (source) => {
    const item = {
      ...localRead().items[0],
      itemId: "plan",
      itemRevision: 2,
      family: "P1",
    };
    state.result.localManual = { ...localRead(), items: [item] };
    state.result.observed.projection.items = [item];
    const workspace = find(await loaded(), LocalTripWorkspace);
    const today = workspace.widgetsForHome(reference, "Active")[0].content.props;
    const occurrence = { role: "END", date: "2026-10-17" };
    if (source === "refreshed local") {
      const current = {
        ...state.result.localManual,
        source: { ...state.result.localManual.source, fingerprint: "refreshed" },
      };
      state.result = { ...state.result, localManual: current };
      state.resolveLocalItem.mockResolvedValue({ ...current, item });
      await today.onOpenLocalItem({ ...current, item }, occurrence);
      expect(state.resolveLocalItem).toHaveBeenCalledWith(
        reference, item.itemId, expect.objectContaining({ source: current.source }),
      );
    } else {
      await today.onOpenItem({
        scope: state.snapshot.scope,
        certificate: { epoch: "epoch" },
        item,
      }, occurrence);
    }
    expect(state.push).toHaveBeenCalledWith({
      pathname: "/p1-detail",
      params: { tripId: reference, itemId: item.itemId, occurrence: "END" },
    });
  },
);

it("a genuine local read selects explicit Floating context and connects actual reading", async () => {
  state.result.observed = null;
  state.result.localManual = localRead();
  state.result.localManualStatus = "AVAILABLE";
  state.view.zone = "";
  const workspace = find(await loaded(), LocalTripWorkspace);
  expect(workspace.onChooseDay).toBeTypeOf("function");
  workspace.onChooseDay();
  for (let i = 0; i < 16; i++) await Promise.resolve();
  expect(state.push).toHaveBeenCalledWith({
    pathname: "/trip-day",
    params: {
      dayIntent: "continue",
      tripId: reference,
      date: "2027-02-06",
      zone: "",
      viewMode: "FLOATING",
      view: "day",
    },
  });
  expect(state.select).toHaveBeenCalledWith({
    tripId: reference,
    date: "2027-02-06",
    zone: null,
    viewMode: "FLOATING",
    generation: 5,
  });
  state.view = state.select.mock.lastCall![0];
  state.routeMode = "day";
  const feed = find(render(), DayFeed);
  expect(feed.bottomInset).toBe(90);
  expect(feed.localManual).toBe(state.result.localManual);
  expect(feed.projection).toBeUndefined();
  expect(feed.zone).toBeNull();
  expect(feed.viewMode).toBe("FLOATING");
  expect(feed.onReadingChange).toBeTypeOf("function");
});
it("accepted Day passes pending increments into the original normal feed and save refreshes Today with generation fence", async () => {
  state.result.localManual = localRead();
  const workspace = find(await loaded(), LocalTripWorkspace);
  const before = workspace.widgetsForHome(reference, "Active")[0].content.props;
  expect(before.refreshKey).toBe(0);
  expect(workspace.refreshKey).toBe(0);
  workspace.onManualItemSaved(reference, 5);
  for (let i = 0; i < 16; i++) await Promise.resolve();
  const after = find(render(), LocalTripWorkspace).widgetsForHome(reference, "Active")[0]
    .content.props;
  expect(after.refreshKey).toBe(1);
  expect(find(render(), LocalTripWorkspace).refreshKey).toBe(1);
  workspace.onManualItemSaved(reference, 4);
  expect(
    find(render(), LocalTripWorkspace).widgetsForHome(reference, "Active")[0].content
      .props.refreshKey,
  ).toBe(1);
  state.routeMode = "day";
  const feed = find(render(), DayFeed);
  expect(feed.projection).toBe(state.result.observed.projection);
  expect(feed.bottomInset).toBe(90);
  expect(feed.localManual).toBe(state.result.localManual);
});
it("Today reuses only same Trip/generation saved zone and rejects stale local source before navigation", async () => {
  state.result.observed = null;
  state.result.localManual = localRead();
  state.view.zone = "Asia/Tokyo";
  const workspace = find(await loaded(), LocalTripWorkspace);
  const today = workspace.widgetsForHome(reference, "Active")[0].content.props;
  expect(today.zone).toBe("Asia/Tokyo");
  state.result = {
    ...state.result,
    localManual: {
      ...state.result.localManual,
      source: { ...state.result.localManual.source, fingerprint: "changed" },
    },
  };
  await expect(
    today.onOpenLocalToday({
      ...localRead(),
      today: { date: "2026-10-16", zone: "Asia/Tokyo" },
    }),
  ).rejects.toThrow("LOCAL_NAV_UNAVAILABLE");
  expect(state.navigate).not.toHaveBeenCalled();
});
it("current local Day Stay routes directly to owning detail without redundant source rereads", async () => {
  state.result.observed = null;
  state.result.localManual = localRead();
  state.routeMode = "day";
  state.view.zone = "";
  const resolved = { ...localRead(), item: localRead().items[0] };
  state.resolveLocalItem.mockResolvedValue(resolved);
  const feed = find(await loaded(), DayFeed);
  feed.onOpenLocalItem("manual-hotel", localRead());
  for (let i = 0; i < 24; i++) await Promise.resolve();
  expect(state.resolveLocalItem).not.toHaveBeenCalled();
  expect(state.push).toHaveBeenCalledWith({
    pathname: "/p3-detail",
    params: { tripId: reference, itemId: "manual-hotel", occurrence: "BASE" },
  });
  expect(find(render(), "LocalItemPreview")).toBeNull();
  state.result = {
    ...state.result,
    localManual: {
      ...localRead(),
      source: { kind: "LOCAL_MANUAL_COMMITTED", fingerprint: "changed" },
    },
  };
  state.appActive!();
  for (let i = 0; i < 24; i++) await Promise.resolve();
  expect(find(render(), "LocalItemPreview")).toBeNull();
});
it("normal accepted deep-link read establishes Shell Trip scope only after repository validation", async () => {
  state.routeTrip = reference;
  state.view = { ...state.view, tripId: "other-trip" };
  await loaded();
  expect(state.switchTrip).toHaveBeenCalledWith(reference, 5);
  expect(state.switchTrip).not.toHaveBeenCalledWith("other-trip", 5);
});
it("unvalidated raw Trip URL never establishes Shell context or local Day capability", async () => {
  state.routeTrip = reference;
  state.view = { ...state.view, tripId: "other-trip" };
  state.result.observed = null;
  const workspace = find(await loaded(), LocalTripWorkspace);
  expect(state.switchTrip).not.toHaveBeenCalled();
  expect(workspace.onChooseDay).toBeUndefined();
});

it("Today saved-zone fallback accepts only same Trip/current generation and never raw URL timezone", async () => {
  state.result.observed = null;
  state.result.localManual = localRead();
  state.routeTrip = reference;
  state.view = { ...state.view, tripId: "other-trip", zone: "America/New_York" };
  state.resume = { tripId: reference, generation: 5, zone: "Pacific/Auckland" };
  let node = await loaded();
  expect(
    find(node, LocalTripWorkspace).widgetsForHome(reference, "Active")[0].content.props
      .zone,
  ).toBe("Pacific/Auckland");
  state.resume = { ...state.resume, generation: 4 };
  node = render();
  expect(
    find(node, LocalTripWorkspace).widgetsForHome(reference, "Active")[0].content.props
      .zone,
  ).toBeNull();
});

it("defaults the local Home widget to device Today instead of the previous reading date without inventing an Item timezone", async () => {
  state.result.observed = null;
  state.result.localManual = localRead();
  state.view.zone = "";
  state.view.date = "2026-10-16";
  const workspace = find(await loaded(), LocalTripWorkspace);
  const today = workspace.widgetsForHome(reference, "Active", "2026-10-01")[0].content
    .props;
  expect(today.zone).toBeNull();
  expect(today.planningDate).toBe("2026-10-26");
  await today.onOpenLocalToday({
    ...localRead(),
    today: { date: "2026-10-16", zone: null },
  });
  expect(state.push).toHaveBeenCalledWith(
    expect.objectContaining({
      pathname: "/trip-day",
      params: expect.objectContaining({
        date: "2026-10-16",
        zone: "",
        view: "day",
        viewMode: "FLOATING",
      }),
    }),
  );
  expect(state.enterHeader).toHaveBeenCalledWith(
    expect.objectContaining({
      tripId: reference,
      date: "2026-10-16",
      zone: null,
      viewMode: "FLOATING",
    }),
    "EXPLICIT_TODAY_HEADER",
  );
});

it("keeps the Day action stable across quick-action publication rerenders", async () => {
  const initial = find(await loaded(), LocalTripWorkspace).onChooseDay;
  expect(initial).toBeTypeOf("function");
  for (let i = 0; i < 8; i++)
    expect(find(render(), LocalTripWorkspace).onChooseDay).toBe(initial);
  state.view = { ...state.view, date: "2027-02-07" };
  const changed = find(render(), LocalTripWorkspace).onChooseDay;
  expect(changed).not.toBe(initial);
  changed();
  for (let i = 0; i < 16; i++) await Promise.resolve();
  expect(state.push).toHaveBeenCalledWith({
    pathname: "/trip-day",
    params: expect.objectContaining({ date: "2027-02-07", view: "day" }),
  });
});

it("a retained unfocused Trip cannot replace the active working Trip", async () => {
  const workspace = find(await loaded(), LocalTripWorkspace);
  state.switchTrip.mockClear();
  state.focused = false;
  workspace.onKnownTrip("LOCAL");
  expect(state.switchTrip).not.toHaveBeenCalled();
  state.focused = true;
  find(render(), LocalTripWorkspace).onKnownTrip("LOCAL");
  expect(state.switchTrip).toHaveBeenCalledWith(reference, 5);
});
it("a blurred Trip with a late Day read cannot switch the new active Trip", async () => {
  let finish!: (value: unknown) => void;
  state.read.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  state.switchTrip.mockClear();
  state.view.tripId = "new-active-trip";
  state.routeTrip = reference;
  render();
  for (let i = 0; i < 8; i++) await Promise.resolve();
  state.focused = false;
  finish(state.result);
  for (let i = 0; i < 16; i++) await Promise.resolve();
  expect(state.switchTrip).not.toHaveBeenCalled();
});

it("keeps native compensation out of Shell direction and resets only at the whole-feed top", async () => {
  state.routeMode = "day";
  const feed = find(await loaded(), DayFeed);
  feed.presentation.onOffsetChange(899.6667);
  const viewport = {
    firstVisibleDate: "2027-02-06",
    lastVisibleDate: "2027-02-06",
    originIndex: 34,
    scrollOffset: 0,
  };
  feed.presentation.onViewportChange(viewport);
  expect(state.observeShellScroll).not.toHaveBeenCalled();
  feed.presentation.onReadingMotion(40);
  expect(state.observeReadingMotion).toHaveBeenCalledWith(40);
  // Settling a forward read must not re-show navigation; reverse motion owns that.
  expect(feed.presentation.onReadingStopped).toBeUndefined();
  feed.presentation.onViewportChange({ ...viewport, originIndex: 0 });
  expect(state.observeShellScroll).toHaveBeenCalledWith(0, false);
});

it("local-only calendar range has a real empty Header target, without optimistic date acknowledgement", async () => {
  state.result.observed = null;
  state.result.localManual = localRead();
  state.routeMode = "day";
  state.view.zone = "";
  state.discovery = [
    {
      id: reference,
      name: "Local trip",
      startDate: "2027-02-01",
      endDate: "2027-02-12",
      destination: null,
    },
  ];
  const tree = await loaded();
  const feed = find(tree, DayFeed);
  expect(feed.dates).toContain("2027-02-07");
  expect(feed.dates.filter((date: string) => date.startsWith("2027-02-"))).toHaveLength(
    12,
  );
  expect(feed.dates).toContain("2026-10-16");
});
it("historical accepted Day keeps the original localized disclosure", async () => {
  state.routeMode = "day";
  state.result.observed.sourceStatus = "HISTORICAL_ACCEPTED_PROJECTION";
  const feed = find(await loaded(), DayFeed);
  expect(feed.projection).toBe(state.result.observed.projection);
  expect(JSON.stringify(feed.presentation.header)).toContain("dayFeed.historical");
});

it("shows the Day Feed skeleton on the first paint and swaps it for the loaded itinerary", async () => {
  state.routeMode = "day";
  const node = render();
  expect(find(node, "ScrollView")).toBeNull();
  expect(find(node, LocalTripWorkspace)).toBeNull();
  expect(find(node, DayReadSkeleton)).toEqual({ layout: "feed" });
  expect(find(node, DayFeed)).toBeNull();
  expect(state.params).not.toHaveBeenCalled();
  await new Promise<void>((resolve) => setImmediate(resolve));
  const ready = render();
  expect(find(ready, DayReadSkeleton)).toBeNull();
  expect(find(ready, DayFeed)).not.toBeNull();
});

it("keeps Trip title until the textual introduction scrolls off, then shows the visible date range", async () => {
  state.routeMode = "day";
  const feed = find(await loaded(), DayFeed);
  state.mount = true;
  render();
  expect(state.setOptions.mock.lastCall?.[0].title).toBe("navigation.trip");
  expect(state.setOptions.mock.lastCall?.[0].headerTitle({})).not.toBeNull();
  feed.presentation.header.props.onLayout({ nativeEvent: { layout: { height: 303 } } });
  feed.presentation.onOffsetChange(199);
  state.mount = true;
  render();
  expect(state.setOptions.mock.lastCall?.[0].headerTitle({})).not.toBeNull();
  feed.presentation.onOffsetChange(200);
  // Visible dates are supplied by the real list; unresolved dates must not fall back to duplicate Trip name.
  state.mount = true;
  render();
  expect(state.setOptions.mock.lastCall?.[0].headerTitle({})).not.toBeNull();
  expect(state.setOptions.mock.lastCall?.[0].headerBlurEffect).toBe(
    "systemUltraThinMaterial",
  );
});

it("Home returns to the current same-Trip Floating bookmark before its stale entry date", async () => {
  state.result.observed = null;
  state.result.localManual = localRead();
  state.view = {
    tripId: reference,
    date: "2027-02-01",
    zone: "Asia/Tokyo",
    generation: 5,
  } as any;
  state.resume = { ...state.view, date: "2027-02-12", zone: null, viewMode: "FLOATING" };
  find(await loaded(), LocalTripWorkspace).onChooseDay();
  for (let i = 0; i < 16; i++) await Promise.resolve();
  expect(state.select).toHaveBeenCalledWith({ ...state.resume });
  expect(state.push).toHaveBeenCalledWith({
    pathname: "/trip-day",
    params: {
      dayIntent: "continue",
      tripId: reference,
      date: "2027-02-12",
      zone: "",
      viewMode: "FLOATING",
      view: "day",
    },
  });
});
it("does not discard accepted v1 when a local read coexists with an explicit Floating selection", async () => {
  state.result.observed.projection.version = 1;
  state.result.localManual = localRead();
  state.view = {
    tripId: reference,
    date: "2027-02-06",
    zone: null,
    viewMode: "FLOATING",
    generation: 5,
  } as any;
  const workspace = find(await loaded(), LocalTripWorkspace);
  workspace.onChooseDay();
  for (let i = 0; i < 16; i++) await Promise.resolve();
  expect(state.select).not.toHaveBeenCalled();
  expect(state.params).not.toHaveBeenCalled();
  state.routeMode = "day";
  expect(find(render(), DayFeed)).toBeNull();
});

it("keeps the native toolbar transparent with a single measured Day boundary", async () => {
  state.routeMode = "day";
  const node = await loaded();
  const options = state.setOptions.mock.lastCall![0];
  expect(options.headerTransparent).toBe(true);
  expect(options.headerShown).toBe(true);
  expect(options.fullScreenGestureEnabled).toBe(false);
  expect(options.headerBlurEffect).toBe("systemUltraThinMaterial");
  expect(options.headerStyle.backgroundColor).toBe("tripIntroduction");
  const title = options.headerTitle({});
  expect(title.type).toBe("ThemedText");
  expect(typeof title.props.children).toBe("string");
  expect(title.props.onPress).toBeUndefined();
  expect(title.props).toMatchObject({ numberOfLines: 2, ellipsizeMode: "tail" });
  expect(title.props.style.at(-1)).toEqual({ maxWidth: 252 });
  expect(find(node, DayFeed).presentation.topInset).toBe(103);
});

it("enables native right-swipe on Home and Day with Day removal intercepted", async () => {
  await loaded();
  expect(state.setOptions.mock.lastCall![0].fullScreenGestureEnabled).toBe(true);
  state.routeMode = "day";
  state.mount = true;
  render();
  expect(state.setOptions.mock.lastCall![0].fullScreenGestureEnabled).toBe(false);
});

it("keeps the native interactive swipe enabled for the dedicated Day section", async () => {
  await loaded();
  state.pathname = "/trip-day";
  state.routeMode = "day";
  state.mount = true;
  render(true, true, true);
  expect(state.setOptions.mock.lastCall![0]).toMatchObject({
    gestureEnabled: true,
    fullScreenGestureEnabled: true,
  });
});

it("Preparation local Recent opens the native Stay detail and preserves Home", async () => {
  state.result.observed = null;
  state.result.localManual = localRead();
  state.resolveLocalItem.mockResolvedValue({
    ...localRead(),
    item: localRead().items[0],
  });
  const workspace = find(await loaded(), LocalTripWorkspace);
  await workspace.onOpenLocalHomeItem(reference, "manual-hotel", localRead());
  expect(state.push).toHaveBeenCalledWith({
    pathname: "/p3-detail",
    params: { tripId: reference, itemId: "manual-hotel", occurrence: "BASE" },
  });
  expect(find(render(), "LocalItemPreview")).toBeNull();
  expect(find(render(), LocalTripWorkspace)).not.toBeNull();
});

it("routes a current local P1 to the native detail without inventing Edit authority", async () => {
  state.result.observed = null;
  const plan = {
    ...localRead().items[0],
    itemId: "manual-plan",
    family: "P1",
    title: "Actual saved plan",
  };
  state.result.localManual = { ...localRead(), items: [plan] };
  state.resolveLocalItem.mockResolvedValue({ ...localRead(), item: plan });
  const draft = {
    mode: "EDIT",
    itemId: "manual-plan",
    fields: {},
    participantOptions: [],
  };
  const repository = { read: vi.fn(async () => draft) };
  vi.mocked(createDefaultManualPlanRepository).mockResolvedValue(repository as any);
  const workspace = find(await loaded(), LocalTripWorkspace);
  await workspace.onOpenLocalHomeItem(reference, "manual-plan", localRead());
  expect(state.push).toHaveBeenCalledWith({
    pathname: "/p1-detail",
    params: { tripId: reference, itemId: "manual-plan", occurrence: "START" },
  });
  expect(find(render(), "LocalItemPreview")).toBeNull();
  expect(find(render(), "PlanEditor")).toBeNull();
});
it("routes P3 Edit through native Stay detail rather than granting editor authority in Home", async () => {
  state.result.observed = null;
  const stay = localRead().items[0];
  state.result.localManual = localRead();
  state.resolveLocalItem.mockResolvedValue({ ...localRead(), item: stay });
  const workspace = find(await loaded(), LocalTripWorkspace);
  await workspace.onOpenLocalHomeItem(reference, stay.itemId, localRead());
  expect(state.push).toHaveBeenCalledWith({
    pathname: "/p3-detail",
    params: { tripId: reference, itemId: stay.itemId, occurrence: "BASE" },
  });
  expect(find(render(), "LocalItemPreview")).toBeNull();
  expect(find(render(), "StayEditor")).toBeNull();
});

it("routes P4 through native Rental detail without granting editor authority in Home", async () => {
  state.result.observed = null;
  const rental = { ...localRead().items[0], family: "P4", itemId: "manual-rental" };
  state.result.localManual = { ...localRead(), items: [rental] };
  state.resolveLocalItem.mockResolvedValue({ ...localRead(), item: rental });
  const workspace = find(await loaded(), LocalTripWorkspace);
  await workspace.onOpenLocalHomeItem(reference, rental.itemId, state.result.localManual);
  expect(state.push).toHaveBeenCalledWith({
    pathname: "/p4-detail",
    params: { tripId: reference, itemId: rental.itemId, occurrence: "PICKUP" },
  });
  expect(find(render(), "LocalItemPreview")).toBeNull();
});
it("routes same-ID P5 through native Transport detail without granting editor authority in Home", async () => {
  state.result.observed = null;
  const transport = { ...localRead().items[0], family: "P5", itemId: "manual-transport" };
  state.result.localManual = { ...localRead(), items: [transport] };
  state.resolveLocalItem.mockResolvedValue({ ...localRead(), item: transport });
  const draft = { mode: "EDIT", itemId: transport.itemId, fields: {} };
  const repository = { read: vi.fn(async () => draft) };
  vi.mocked(createDefaultManualTransportRepository).mockResolvedValue(repository as any);
  const workspace = find(await loaded(), LocalTripWorkspace);
  await workspace.onOpenLocalHomeItem(
    reference,
    transport.itemId,
    state.result.localManual,
  );
  expect(state.push).toHaveBeenCalledWith({
    pathname: "/p5-detail",
    params: { tripId: reference, itemId: transport.itemId, occurrence: "ORIGIN" },
  });
  expect(repository.read).not.toHaveBeenCalled();
  expect(find(render(), "LocalItemPreview")).toBeNull();
  expect(find(render(), "TransportEditor")).toBeNull();
});
it("Preparation local Recent rejects a foreign Trip or late account before invoking local details", async () => {
  const workspace = find(await loaded(), LocalTripWorkspace);
  await workspace.onOpenLocalHomeItem("foreign", "manual-hotel", localRead());
  state.liveGeneration = 6;
  await workspace.onOpenLocalHomeItem(reference, "manual-hotel", localRead());
  expect(state.resolveLocalItem).not.toHaveBeenCalled();
  expect(find(render(), "LocalItemPreview")).toBeNull();
});

it.each([103, 147])(
  "reserves the measured %s native boundary once when the owning Frame is present",
  async (height) => {
    state.routeMode = "day";
    state.headerHeight = height;
    state.shellVisibleDates = { first: "2027-02-01", last: "2027-02-01" };
    const feed = find(await loaded(true), DayFeed);
    expect(feed.presentation.topInset).toBe(0);
    expect(feed.presentation.header.props.style.paddingTop).toBe(0);
    feed.presentation.header.props.onLayout({ nativeEvent: { layout: { height: 92 } } });
    expect(find(render(true), DayFeed).presentation.topInset).toBe(0);
    feed.presentation.onOffsetChange(91);
    state.mount = true;
    render(true);
    expect(state.setOptions.mock.lastCall?.[0].title).toBe("navigation.trip");
    feed.presentation.onOffsetChange(91.67);
    state.mount = true;
    render(true);
    expect(state.setOptions.mock.lastCall?.[0].title).toBe("visible dates");
    feed.presentation.onOffsetChange(0);
    state.mount = true;
    render(true);
    expect(state.setOptions.mock.lastCall?.[0].title).toBe("navigation.trip");
  },
);
it("retains the measured boundary for a route without an owning Frame", async () => {
  state.routeMode = "day";
  state.headerHeight = 147;
  const feed = find(await loaded(false), DayFeed);
  expect(feed.presentation.topInset).toBe(147);
  expect(feed.presentation.header.props.style.paddingTop).toBe(147);
});

it.each([103, 147])(
  "Day underlap keeps the same %s physical boundary and title-collapse offsets",
  async (height) => {
    state.routeMode = "day";
    state.headerHeight = height;
    state.shellVisibleDates = { first: "2027-02-01", last: "2027-02-01" };
    const feed = find(await loaded(false), DayFeed);
    expect(feed.presentation.topInset).toBe(height);
    expect(feed.presentation.header.props.style.paddingTop).toBe(height);
    feed.presentation.header.props.onLayout({
      nativeEvent: { layout: { height: height + 92 } },
    });
    feed.presentation.onOffsetChange(91);
    state.mount = true;
    render(false);
    expect(state.setOptions.mock.lastCall?.[0].title).toBe("navigation.trip");
    expect(state.setOptions.mock.lastCall?.[0].headerBlurEffect).toBe(
      "systemUltraThinMaterial",
    );
    feed.presentation.onOffsetChange(92);
    state.mount = true;
    render(false);
    expect(state.setOptions.mock.lastCall?.[0].title).toBe("visible dates");
    feed.presentation.onOffsetChange(0);
    state.mount = true;
    render(false);
    expect(state.setOptions.mock.lastCall?.[0].title).toBe("navigation.trip");
  },
);

it("separates native blur from edge effects and resets both on warm Home–Day switches", async () => {
  state.routeMode = "day";
  await loaded(false);
  expect(state.setOptions.mock.lastCall?.[0].headerBlurEffect).toBe(
    "systemUltraThinMaterial",
  );
  expect(state.setOptions.mock.lastCall?.[0].scrollEdgeEffects).toEqual({
    top: "hidden",
    bottom: "hidden",
    left: "hidden",
    right: "hidden",
  });
  state.routeMode = "home";
  state.mount = true;
  render(false);
  expect(state.setOptions.mock.lastCall?.[0]).toHaveProperty(
    "headerBlurEffect",
    undefined,
  );
  expect(state.setOptions.mock.lastCall?.[0]).toHaveProperty(
    "scrollEdgeEffects",
    undefined,
  );
  state.routeMode = "day";
  state.mount = true;
  render(false);
  expect(state.setOptions.mock.lastCall?.[0].headerBlurEffect).toBe(
    "systemUltraThinMaterial",
  );
  expect(state.setOptions.mock.lastCall?.[0].scrollEdgeEffects).toEqual({
    top: "hidden",
    bottom: "hidden",
    left: "hidden",
    right: "hidden",
  });
});

it.each(["26.0", "27.0"])(
  "uses the soft Day edge on iOS %s and a solid collapsed Home header",
  async (version) => {
    state.platformVersion = version;
    state.routeMode = "day";
    const day = await loaded(false);
    const feed = find(day, DayFeed);
    expect(feed.presentation.topInset).toBe(103);
    expect(feed.presentation.header.props.style.paddingTop).toBe(103);
    expect(state.setOptions.mock.lastCall?.[0]).toMatchObject({
      headerTransparent: true,
      headerStyle: { backgroundColor: "tripIntroduction" },
      headerBlurEffect: undefined,
      scrollEdgeEffects: {
        top: "soft",
        bottom: "hidden",
        left: "hidden",
        right: "hidden",
      },
    });
    state.routeMode = "home";
    state.mount = true;
    const home = render(false);
    expect(state.setOptions.mock.lastCall?.[0]).toHaveProperty(
      "scrollEdgeEffects",
      undefined,
    );
    expect(state.setOptions.mock.lastCall?.[0]).toHaveProperty(
      "headerBlurEffect",
      undefined,
    );
    find(home, LocalTripWorkspace).onHomeHeroHeight(500);
    find(home, "ScrollView").onScroll({ nativeEvent: { contentOffset: { y: 600 } } });
    state.mount = true;
    render(false);
    expect(state.setOptions.mock.lastCall?.[0].scrollEdgeEffects?.top).toBe("hidden");
    expect(state.setOptions.mock.lastCall?.[0].headerStyle.backgroundColor).toBe("background");
    expect(state.setOptions.mock.lastCall?.[0]).toHaveProperty(
      "headerBlurEffect",
      undefined,
    );
  },
);

it("accepted date-only P1 opens native detail without a fabricated zone", async () => {
  state.result.scope.tripId = reference;
  const item = {
    itemId: "accepted-plan",
    itemRevision: 4,
    family: "P1",
    localState: "ACCEPTED",
    title: "Garden",
    hidden: false,
    status: "planned",
    schedule: { start: { localDate: "2027-02-06" } },
    details: {},
  };
  state.result.observed.projection.items = [item];
  state.result.observed.projection.events = [
    {
      id: item.itemId,
      status: "planned",
      boundaries: [{ local_date: "2027-02-06", zone_id: null }],
    },
  ];
  const draft = { mode: "EDIT", itemId: item.itemId, fields: {}, participantOptions: [] };
  const repository = { read: vi.fn(async () => draft) };
  vi.mocked(createDefaultManualPlanRepository).mockResolvedValue(repository as any);
  await loaded();
  await openHomeFixtureItem({
    scope: state.snapshot.scope,
    certificate: { epoch: "epoch" },
    item,
  });
  expect(state.push).toHaveBeenCalledWith({
    pathname: "/p1-detail",
    params: { tripId: reference, itemId: item.itemId },
  });
  expect(find(render(), "LocalItemPreview")).toBeNull();
  expect(state.select).not.toHaveBeenCalled();
});
it("accepted readable P1 routes without opening an editor even when Creator editing is denied", async () => {
  state.result.scope.tripId = reference;
  const item = {
    itemId: "other-plan",
    itemRevision: 2,
    family: "P1",
    localState: "ACCEPTED",
    hidden: false,
    status: "planned",
  };
  state.result.observed.projection.items = [item];
  vi.mocked(createDefaultManualPlanRepository).mockResolvedValue({
    read: vi.fn(async () => {
      throw new Error("MANUAL_PLAN_UNAVAILABLE");
    }),
  } as any);
  await loaded();
  await openHomeFixtureItem({
    scope: state.snapshot.scope,
    certificate: { epoch: "epoch" },
    item,
  });
  expect(state.push).toHaveBeenCalledWith({
    pathname: "/p1-detail",
    params: { tripId: reference, itemId: item.itemId },
  });
  expect(find(render(), "PlanEditor")).toBeNull();
});

it("Day introduction reads structured destinations through the existing local Trip repository", async () => {
  state.routeMode = "day";
  state.discovery = [
    {
      id: reference,
      name: "QA Trip",
      destination: null,
      startDate: "2026-10-25",
      endDate: "2026-10-30",
    },
  ];
  const feed = find(await loaded(), DayFeed);
  const text = JSON.stringify(feed.presentation.header);
  expect(text).toContain("Auckland, New Zealand");
});
it("uses the display civil date for Day headings when Reader zone is unresolved", async () => {
  state.result.observed = null;
  state.result.localManual = localRead();
  state.routeMode = "day";
  state.view.zone = "";
  state.discovery = [
    {
      id: reference,
      name: "Local trip",
      startDate: "2026-10-25",
      endDate: "2026-10-30",
      destination: null,
    },
  ];
  const feed = find(await loaded(), DayFeed);
  const region = feed.presentation.renderDayHeading("2026-10-26", false);
  expect(region.props.children.props.today).toBe("2026-10-26");
  expect(state.view.zone).toBe("");
});

it.each(["25.0", "27.0"])(
  "reading-only topbar is transparent with explicit hidden native edges on iOS %s",
  async (version) => {
    state.platformVersion = version;
    state.routeMode = "day";
    state.shellVisibleDates = { first: "2027-02-01", last: "2027-02-03" };
    const feed = find(await loaded(false), DayFeed);
    feed.presentation.header.props.onLayout({ nativeEvent: { layout: { height: 195 } } });
    feed.presentation.onOffsetChange(150);
    state.shellNavigationVisible = false;
    state.mount = true;
    const hidden = render(false);
    const options = state.setOptions.mock.lastCall?.[0];
    expect(options.headerTransparent).toBe(true);
    expect(options.headerShown).toBe(false);
    expect(options.headerStyle.backgroundColor).toBe("transparent");
    expect(options.headerBlurEffect).toBe("none");
    expect(options.scrollEdgeEffects).toEqual({
      top: "hidden",
      bottom: "hidden",
      left: "hidden",
      right: "hidden",
    });
    const title = options.headerTitle({});
    expect(title.type).toBe("GlassSurface");
    expect(title.props.children.props.label).toBe("visible dates");
    expect(typeof title.props.children.props.onOpenCalendar).toBe("function");
    const island = find(hidden, "GlassSurface");
    expect(island.children.props.label).toBe("visible dates");
    state.headerHeight = 0;
    state.mount = true;
    const withoutNativeHeader = find(render(false), DayFeed);
    expect(withoutNativeHeader.presentation.topInset).toBe(103);
    state.shellNavigationVisible = true;
    state.mount = true;
    render(false);
    expect(state.setOptions.mock.lastCall?.[0].headerShown).toBe(true);
  },
);

it("opens real P2 through the native detail route with the originating Item", async () => {
  const local = localRead();
  local.items[0] = { ...local.items[0], family: "P2", title: "NZ99" };
  state.result.observed = null;
  state.result.localManual = local;
  state.routeMode = "day";
  state.view.zone = "";
  state.resolveLocalItem.mockResolvedValue({ ...local, item: local.items[0] });
  const node = await loaded();
  state.read.mockClear();
  find(node, DayFeed).onOpenLocalItem("manual-hotel", local);
  for (let i = 0; i < 24; i++) await Promise.resolve();
  expect(state.resolveLocalItem).not.toHaveBeenCalled();
  expect(state.read).not.toHaveBeenCalled();
  expect(state.push).toHaveBeenCalledWith({
    pathname: "/p2-detail",
    params: { tripId: reference, itemId: "manual-hotel" },
  });
});

it("keeps the native Day header and gesture configuration stable during a held move", async () => {
  state.routeMode = "day";
  state.pathname = "/trip-day";
  state.mount = true;
  render(true, true, true);
  const options = state.setOptions.mock.lastCall?.[0];
  expect(options.gestureEnabled).toBe(true);
  expect(state.preventRemove).toBeNull();
  state.moveCapture = true;
  state.mount = true;
  render(true, true, true);
  expect(state.setOptions.mock.lastCall?.[0]).toMatchObject({
    headerShown: options.headerShown,
    gestureEnabled: options.gestureEnabled,
    fullScreenGestureEnabled: options.fullScreenGestureEnabled,
  });
  state.moveCapture = false;
  state.mount = true;
  render(true, true, true);
  expect(state.setOptions.mock.lastCall?.[0].gestureEnabled).toBe(true);
});

it("keeps Home and Day in stable mounted slots across same-Trip switches", async () => {
  const home = await loaded();
  const slots = (node: ReactElement) =>
    Children.toArray((node.props as any).children).slice(0, 2) as ReactElement<any>[];
  const before = slots(home);
  expect(before[0].props.accessibilityElementsHidden).toBe(false);
  expect(before[1].props.accessibilityElementsHidden).toBe(true);
  state.routeMode = "day";
  const during = slots(render());
  expect(during.map((slot) => [slot.type, slot.key])).toEqual(
    before.map((slot) => [slot.type, slot.key]),
  );
  expect(during[0].props.children.type).toBe(before[0].props.children.type);
  expect(during[0].props.accessibilityElementsHidden).toBe(true);
  expect(during[1].props.accessibilityElementsHidden).toBe(false);
  state.routeMode = "home";
  const after = slots(render());
  expect(after[1].props.children.type).toBe(during[1].props.children.type);
});

it("does not restart the focused Reader when only the reading bookmark changes", async () => {
  await loaded();
  render();
  const before = state.focusEffect;
  state.view = { ...state.view, reading: { offset: 450 } } as typeof state.view;
  render();
  expect(state.focusEffect).toBe(before);
});
it("lets explicit My Trips and route replacement exit Day", async () => {
  state.routeMode = "day";
  const node = await loaded();
  const homeSlot = Children.toArray((node.props as any).children)[0] as ReactElement;
  const walk = (node: ReactNode): any => {
    if (!isValidElement(node)) return null;
    if (node.type === LocalTripWorkspace) return node.props;
    for (const child of Children.toArray((node.props as any).children)) {
      const found = walk(child);
      if (found) return found;
    }
    return null;
  };
  walk(homeSlot).onBackToTrips();
  expect(state.dismissTo).toHaveBeenCalledWith({
    pathname: "/trip",
    params: { view: "trips" },
  });
  expect(state.preventRemove).toBeNull();
});

it.each([
  ["P2", "/p2-detail", "ORIGIN"],
  ["P3", "/p3-detail", "CHECKIN"],
  ["P4", "/p4-detail", "PICKUP"],
  ["P5", "/p5-detail", "ORIGIN"],
])(
  "opens sparse accepted %s through its owning Details without a fabricated viewing zone",
  async (family, pathname, occurrence) => {
    state.result.observed.projection.items = [
      { itemId: "sparse", itemRevision: 3, family, status: "planned", hidden: false },
    ];
    state.result.observed.projection.events = [];
    await loaded();
    await openHomeFixtureItem({
      scope: state.snapshot.scope,
      certificate: { epoch: "epoch" },
      item: { itemId: "sparse", itemRevision: 3 },
    });
    expect(state.push).toHaveBeenCalledWith({
      pathname,
      params: { tripId: reference, itemId: "sparse", occurrence },
    });
    expect(state.select).not.toHaveBeenCalled();
    expect(state.saveReading).not.toHaveBeenCalled();
    expect(state.params).not.toHaveBeenCalled();
  },
);
it.each([
  ["P2", "/p2-detail", "ORIGIN"],
  ["P3", "/p3-detail", "CHECKIN"],
  ["P4", "/p4-detail", "PICKUP"],
  ["P5", "/p5-detail", "ORIGIN"],
])(
  "routes accepted %s with a civil Header through owning native Details",
  async (family, pathname, occurrence) => {
    const event = {
      id: "current",
      status: "planned",
      boundaries: [{ zone_id: "Asia/Tokyo", local_date: "2026-01-01" }],
    };
    state.result.observed.projection.events = [event];
    state.result.observed.projection.items = [
      { itemId: "current", itemRevision: 3, family, status: "planned", hidden: false },
    ];
    state.result.observed.projection.query = () => ({
      timed: [{ event }],
      nonComparable: [],
    });
    await loaded();
    await openHomeFixtureItem({
      scope: state.snapshot.scope,
      certificate: { epoch: "epoch" },
      item: { itemId: "current", itemRevision: 3 },
    });
    expect(state.push).toHaveBeenCalledWith({
      pathname,
      params: { tripId: reference, itemId: "current", occurrence },
    });
    expect(find(render(), DayFeed)).toBeNull();
    expect(state.saveReading).not.toHaveBeenCalled();
  },
);
it("routes current accepted P6 Home directly without requiring a comparable clock or changing bookmarks", async () => {
  state.result.observed.projection.items = [
    {
      itemId: "activity",
      itemRevision: 3,
      family: "P6",
      status: "planned",
      hidden: false,
    },
  ];
  await loaded();
  await openHomeFixtureItem({
    scope: state.snapshot.scope,
    certificate: { epoch: "epoch" },
    item: { itemId: "activity", itemRevision: 3 },
  });
  expect(state.push).toHaveBeenCalledWith({
    pathname: "/p6-detail",
    params: { tripId: reference, itemId: "activity", occurrence: "START" },
  });
  expect(find(render(), DayFeed)).toBeNull();
  expect(state.saveReading).not.toHaveBeenCalled();
  expect(state.select).not.toHaveBeenCalled();
});
it.each([{ hidden: true }, { status: "cancelled" }, { status: "skipped" }])(
  "does not route unavailable accepted P6: %j",
  async (changes) => {
    state.result.observed.projection.items = [
      {
        itemId: "activity",
        itemRevision: 3,
        family: "P6",
        status: "planned",
        ...changes,
      },
    ];
    await loaded();
    await expect(
      openHomeFixtureItem({
        scope: state.snapshot.scope,
        certificate: { epoch: "epoch" },
        item: { itemId: "activity", itemRevision: 3 },
      }),
    ).rejects.toThrow("HOME_ITEM_UNAVAILABLE");
    expect(state.push).not.toHaveBeenCalled();
  },
);
it("routes pending P6 Home to the same native Activity detail", async () => {
  state.result.observed = null;
  const activity = { ...localRead().items[0], family: "P6", itemId: "manual-activity" };
  state.result.localManual = { ...localRead(), items: [activity] };
  state.resolveLocalItem.mockResolvedValue({
    ...state.result.localManual,
    item: activity,
  });
  const workspace = find(await loaded(), LocalTripWorkspace);
  await workspace.onOpenLocalHomeItem(
    reference,
    activity.itemId,
    state.result.localManual,
  );
  expect(state.push).toHaveBeenCalledWith({
    pathname: "/p6-detail",
    params: { tripId: reference, itemId: activity.itemId, occurrence: "START" },
  });
  expect(find(render(), "LocalItemPreview")).toBeNull();
});

vi.mock("@/data/auth/localTripAccess", async () => ({
  readLocalTripPrincipal: vi.fn(async () => ({
    kind: "ACCOUNT",
    accountId: "test-account",
  })),
  ...(await import("@/data/repositories/tripRepository")),
  ...(await import("@/data/repositories/tripDayFeedRepository")),
  ...(await import("@/data/repositories/manualPlanRepository")),
  ...(await import("@/data/repositories/manualStayRepository")),
  kickLocalTripSync: vi.fn(async () => {}),
}));

const guestId = "00000000-0000-4000-8000-000000000001";
function guestRead(empty = false) {
  vi.mocked(readLocalTripPrincipal).mockResolvedValue({
    kind: "GUEST",
    localId: guestId,
  });
  const local = localRead();
  local.scope.accountId = guestId;
  local.items = empty
    ? []
    : [
        {
          ...local.items[0],
          itemId: "guest-plan",
          family: "P1",
          title: "Guest saved plan",
        },
      ];
  const today = (clock: any) =>
    selectTodaysJourneyRows(
      empty
        ? []
        : ([
            {
              itemRef: "guest-plan",
              title: "Guest saved plan",
              family: "P1",
              status: "planned",
              position: "NON_COMPARABLE",
              rowKey: { localDate: "2026-10-26" },
            },
          ] as any),
      clock.now,
      "2026-10-26",
      clock.zone,
      () => ({}),
    );
  state.result.scope.accountId = guestId;
  state.result.observed = null;
  state.result.localManual = { ...local, today };
  state.result.localManualStatus = "AVAILABLE";
  return state.result.localManual;
}
it("Guest mounts the existing Today widget through its real local Reader adapter and retains P1/Day callbacks", async () => {
  const local = guestRead();
  state.view.zone = "";
  const workspace = find(await loaded(), LocalTripWorkspace);
  const widgets = workspace.widgetsForHome(reference, "Active");
  expect(widgets).toHaveLength(1);
  const today = widgets[0].content.props;
  expect(today.loadReader).toBeTypeOf("function");
  const reader = await today.loadReader();
  const read = await reader.readLocal(reference, {
    now: "2026-10-26T00:00:00Z",
    zone: null,
    planningDate: "2026-10-26",
  });
  expect(read.scope).toEqual(local.scope);
  expect(read.source).toEqual(local.source);
  expect(read.today.primary.itemRef).toBe("guest-plan");
  expect(
    await reader.read(reference, {
      now: "2026-10-26T00:00:00Z",
      zone: null,
      planningDate: "2026-10-26",
    }),
  ).toBeNull();
  await today.onOpenLocalToday(read);
  expect(state.push).toHaveBeenCalledWith(
    expect.objectContaining({
      pathname: "/trip-day",
      params: expect.objectContaining({
        tripId: reference,
        date: "2026-10-26",
        view: "day",
        viewMode: "FLOATING",
      }),
    }),
  );
  await today.onOpenLocalItem({ ...read, item: local.items[0] });
  expect(state.push).toHaveBeenCalledWith({
    pathname: "/p1-detail",
    params: { tripId: reference, itemId: "guest-plan", occurrence: "START" },
  });
  expect(state.snapshotRead).toHaveBeenCalled();
  expect(workspace.widgetsForHome("other-trip", "Active")).toEqual([]);
  expect(workspace.widgetsForHome(reference, "Past")).toEqual([]);
});
it("Guest empty local Day produces the existing truthful FREE state without an accepted snapshot", async () => {
  guestRead(true);
  state.view.zone = "";
  const workspace = find(await loaded(), LocalTripWorkspace);
  const reader = await workspace
    .widgetsForHome(reference, "Active")[0]
    .content.props.loadReader();
  const read = await reader.readLocal(reference, {
    now: "2026-10-26T00:00:00Z",
    zone: null,
    planningDate: "2026-10-26",
  });
  expect(read.today).toMatchObject({
    date: "2026-10-26",
    zone: null,
    primary: null,
    primaryKind: "FREE",
    later: [],
    tonight: null,
  });
  expect(read.source.kind).toBe("LOCAL_MANUAL_COMMITTED");
  expect(state.snapshotRead).toHaveBeenCalled();
});
it.each(["GUEST", "ACCOUNT", "generation"])(
  "Guest Today rejects late local results after a %s switch",
  async (kind) => {
    const local = guestRead();
    const workspace = find(await loaded(), LocalTripWorkspace);
    const reader = await workspace
      .widgetsForHome(reference, "Active")[0]
      .content.props.loadReader();
    let complete!: (value: unknown) => void;
    state.read.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    const pending = reader.readLocal(reference, {
      now: "2026-10-26T00:00:00Z",
      zone: null,
      planningDate: "2026-10-26",
    });
    await Promise.resolve();
    if (kind === "GUEST")
      vi.mocked(readLocalTripPrincipal).mockResolvedValue({
        kind: "GUEST",
        localId: "00000000-0000-4000-8000-000000000002",
      });
    else if (kind === "ACCOUNT")
      vi.mocked(readLocalTripPrincipal).mockResolvedValue({
        kind: "ACCOUNT",
        accountId: actor,
      });
    else state.liveGeneration++;
    complete({ ...state.result, localManual: local });
    await expect(pending).rejects.toThrow("LOCAL_TODAY_SCOPE_CHANGED");
    expect(state.navigate).not.toHaveBeenCalled();
    expect(state.push).not.toHaveBeenCalled();
  },
);

it("shows the qualified Day read while the optional Home snapshot is still loading", async () => {
  state.routeMode = "day";
  let release!: (value: unknown) => void;
  state.snapshotRead.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  state.discovery = [{ id: reference, name: "Undated QA", localStatus: "SYNCED", startDate: null, endDate: null }];
  state.snapshot.candidateDays = [state.view.date, "2027-02-08"];
  const node = await loaded();
  try {
    expect(state.snapshotRead).toHaveBeenCalledOnce();
    expect(find(node, DayFeed)?.projection).toBe(state.result.observed.projection);
    expect(find(node, DayFeed)?.dates).toEqual([state.view.date]);
    expect(find(node, DayFeedCalendarSheet)?.dates).toEqual([state.view.date]);
  } finally {
    release?.(state.snapshot);
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  const settled = render();
  expect(find(settled, DayFeed)?.dates).toEqual([state.view.date, "2027-02-08"]);
  expect(find(settled, DayFeedCalendarSheet)?.dates).toEqual([state.view.date, "2027-02-08"]);
});

it.each([
  "current",
  "older Home",
  "empty Home",
  "stale",
  "foreign",
  "generation",
  "no certificate",
  "local unavailable",
])(
  "keeps scoped Day dates when the calendar opens before the optional Home read: %s",
  async (source) => {
    state.routeMode = "day";
    state.hostedDayCalendarEnabled = true;
    state.discovery = [
      {
        id: reference,
        name: "Undated QA",
        localStatus: source === "older Home" ? null : "SYNCED",
        startDate: source === "older Home" ? "2027-02-20" : null,
        endDate: null,
      },
    ];
    const nextDate = "2027-02-08";
    const operationalDate = "2027-02-09";
    const supersededDate = "2027-02-10";
    const pendingDate = "2027-02-11";
    const snapshotStartDate = "2027-02-12";
    const read = state.result;
    const projection = read.observed.projection;
    projection.generation = source === "generation" ? 4 : 5;
    projection.accountId = source === "foreign" ? "another-account" : actor;
    projection.source = {
      epoch: source === "no certificate" ? null : "epoch",
      revision: "3",
      accessRevision: 2,
      actorPersonBindingHash: "binding-sha",
      manifestSha256: "manifest-sha",
    };
    if (source === "stale") read.observed.sourceStatus = "HISTORICAL_ACCEPTED_PROJECTION";
    read.localManualStatus = source === "local unavailable" ? "UNAVAILABLE" : "AVAILABLE";
    read.localManual =
      source === "local unavailable"
        ? null
        : {
            ...localRead(),
            items: [
              {
                ...localRead().items[0],
                itemId: "changed",
                schedule: { start: { localDate: pendingDate } },
              },
            ],
            hasPendingItem: (id: string) => id === "changed",
          };
    projection.items = [
      {
        ...localRead().items[0],
        itemId: "accepted",
        family: "P5",
        schedule: { origin: { time: { localDate: nextDate } } },
        details: { operationalFacts: [{ time: { localDate: operationalDate } }] },
      },
      {
        ...localRead().items[0],
        itemId: "changed",
        schedule: { start: { localDate: supersededDate } },
      },
    ];
    state.snapshot.coreSource = projection.source;
    const homeArrives = source === "older Home" || source === "empty Home";
    if (source === "older Home")
      state.snapshot.trip = {
        id: reference,
        name: "Snapshot Trip",
        startDate: snapshotStartDate,
        endDate: null,
      };
    state.snapshot.candidateDays =
      source === "older Home" ? [state.view.date, supersededDate] : [];
    let release: ((value: unknown) => void) | undefined;
    state.snapshotRead.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );

    const day = find(await loaded(), DayFeed);
    find(day.presentation.header, DayFeedIntroduction).onOpenCalendar();
    expect(find(render(), DayFeedCalendarSheet).visible).toBe(true);
    if (!homeArrives) {
      state.focused = false;
      expect(state.focusCleanups).not.toHaveLength(0);
      state.focusCleanups.splice(0).forEach((cleanup) => cleanup());
    }
    release?.(state.snapshot);
    await new Promise<void>((resolve) => setImmediate(resolve));
    const expected = [
      state.view.date,
      ...(source === "current" || homeArrives ? [nextDate, operationalDate] : []),
      ...(source === "local unavailable" ? [] : [pendingDate]),
      ...(source === "older Home" ? [snapshotStartDate] : []),
    ];
    const updated = render();
    expect(find(updated, DayFeed)?.dates).toEqual(expected);
    expect(find(updated, DayFeedCalendarSheet)?.dates).toEqual(expected);
  },
);

it("refreshes the open Trip Home after metadata discovery for the current Account", async () => {
  await loaded();
  (state.focusEffect as () => void)();
  await new Promise<void>((resolve) => setImmediate(resolve));
  const revision = find(render(), LocalTripWorkspace).refreshKey;
  const event = { accountId: actor, generation: 5, journeyIds: [], discoveryChanged: true };
  state.syncCompletion?.({ ...event, accountId: "other-account" });
  state.syncCompletion?.({ ...event, generation: 4 });
  expect(find(render(), LocalTripWorkspace).refreshKey).toBe(revision);

  state.syncCompletion?.(event);
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(find(render(), LocalTripWorkspace).refreshKey).toBe(revision + 1);
});

it("hides the open Trip Home and cached header after a confirmed local revoke", async () => {
  state.quickActions = { tripId: reference, generation: 5, tripName: "Previously accessible trip" };
  await loaded();
  (state.focusEffect as () => void)();
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(find(render(), LocalTripWorkspace)).toBeTruthy();

  state.read.mockRejectedValue(Error("CORE_ACCESS_REVOKED"));
  state.syncCompletion?.({ accountId: actor, generation: 5, journeyIds: [reference], discoveryChanged: true });
  await new Promise<void>((resolve) => setImmediate(resolve));
  state.mount = true;
  const node = render();
  expect(find(node, LocalTripWorkspace)).toBeNull();
  expect(state.retireTrip).toHaveBeenCalledWith(reference, 5);
  expect(JSON.stringify(node)).toContain("dayFeed.unavailable");
  expect(state.setOptions).toHaveBeenLastCalledWith(expect.objectContaining({ title: "navigation.trip" }));
});

it("checks confirmed access loss even if the previous Day read failed", async () => {
  vi.mocked(readLocalTripPrincipal).mockResolvedValue({ kind: "ACCOUNT", accountId: actor });
  await loaded();
  state.read.mockRejectedValue(Error("LOCAL_READ_FAILED"));
  (state.focusEffect as () => void)();
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(find(render(), LocalTripWorkspace)).toBeTruthy();
  (state.focusEffect as () => void)();
  await new Promise<void>((resolve) => setImmediate(resolve));
  state.read.mockRejectedValue(Error("CORE_ACCESS_REVOKED"));
  const event = { accountId: actor, generation: 5, journeyIds: [reference] };
  state.syncCompletion?.({ ...event, accountId: "other-account" });
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(find(render(), LocalTripWorkspace)).toBeTruthy();
  state.syncCompletion?.(event);
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(find(render(), LocalTripWorkspace)).toBeNull();
});

it("publishes an acknowledged remote revision before an unrelated Home snapshot completes", async () => {
  state.routeMode = "day";
  await loaded();
  (state.focusEffect as () => void)();
  await new Promise<void>((resolve) => setImmediate(resolve));
  render();
  const updated = {
    ...state.result,
    observed: {
      ...state.result.observed,
      projection: { ...state.result.observed.projection, source: { epoch: "updated" } },
    },
  };
  state.result = updated;
  let release!: (value: unknown) => void;
  state.snapshotRead.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  state.syncCompletion?.({ accountId: actor, generation: 5, journeyIds: [reference] });
  await new Promise<void>((resolve) => setImmediate(resolve));
  try {
    expect(find(render(), DayFeed)?.projection).toBe(updated.observed.projection);
  } finally {
    release?.(state.snapshot);
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
});


function guestPastRead() {
  const local = guestRead();
  state.view.zone = "";
  state.localMetadata = { id: reference, name: "Guest Trip", startDate: "2026-10-16", endDate: "2026-10-17" };
  state.snapshot = {
    scope: local.scope, trip: state.localMetadata,
    epoch: null, localSource: { scope: local.scope, source: local.source },
    candidateDays: ["2026-10-16", "2026-10-17"],
    snapshot: { days: 2, activities: 1, places: null, itemCount: 1, tags: [{ itemId: "guest-plan", family: "P1", title: "Guest saved plan", slot: 0 }] },
  };
  return local;
}
it("Guest Past mounts Journey Recap and uses normal local P1 and Floating Day callbacks", async () => {
  const local = guestPastRead();
  const p = page(await loaded());
  expect(p.content.type).toBe(JourneySnapshotWidget);
  await openHomeFixtureItem({ scope: local.scope, certificate: null, localSource: { scope: local.scope, source: local.source }, item: local.items[0] });
  expect(state.push).toHaveBeenCalledWith({ pathname: "/p1-detail", params: { tripId: reference, itemId: "guest-plan", occurrence: "START" } });
  await p.content.props.onReviewItinerary({ scope: local.scope, epoch: null, localSource: { scope: local.scope, source: local.source }, candidateDays: state.snapshot.candidateDays });
  expect(state.push).toHaveBeenCalledWith({
    pathname: "/trip-day",
    params: expect.objectContaining({ view: "day", date: "2026-10-16", zone: "", viewMode: "FLOATING" }),
  });
  expect(state.resolveDay).not.toHaveBeenCalled();
});
it.each(["fingerprint", "revision", "removed", "generation"])("Guest Past rejects stale %s detail callbacks", async (kind) => {
  const local = guestPastRead();
  await loaded();
  const value = { scope: { ...local.scope }, certificate: null, localSource: { scope: { ...local.scope }, source: { ...local.source } }, item: { ...local.items[0] } };
  state.result = { ...state.result, localManual: { ...local, source: { ...local.source }, items: local.items.map((item: any) => ({ ...item })) } };
  if (kind === "fingerprint") state.result.localManual.source.fingerprint = "new-source";
  if (kind === "revision") state.result.localManual.items[0].itemRevision++;
  if (kind === "removed") state.result.localManual.items = [];
  if (kind === "generation") state.liveGeneration++;
  if (kind === "generation") await openHomeFixtureItem(value);
  else await expect(openHomeFixtureItem(value)).rejects.toThrow();
  expect(state.push).not.toHaveBeenCalled();
});
it.each(["foreign", "fingerprint", "generation"])("Guest Past withholds an unbound %s snapshot", async (kind) => {
  guestPastRead();
  if (kind === "foreign") state.result.localManual.scope = { ...state.snapshot.scope, accountId: "foreign" };
  if (kind === "fingerprint") state.result.localManual.source = { ...state.snapshot.localSource.source, fingerprint: "" };
  if (kind === "generation") state.result.scope = { ...state.result.scope, generation: 4 };
  const recap = page(await loaded())?.content.props.recap;
  expect(recap == null).toBe(true);
});

it("keeps the retained trip home viewport when Documents covers its Bottom Shell", async () => {
  state.routeTrip = reference;
  const home = await loaded();
  expect(find(home, "View")).toMatchObject({
    style: expect.arrayContaining([{ paddingBottom: 90 }]),
  });
  state.pathname = "/documents";
  const covered = render();
  expect(find(covered, "View")).toMatchObject({
    style: expect.arrayContaining([{ paddingBottom: 90 }]),
  });
});

it("does not reserve a Bottom Shell for the search-owned trip home", async () => {
  state.pathname = "/search-trip";
  state.routeTrip = reference;
  const home = render(false, false);
  expect(find(home, "View")).toMatchObject({
    style: expect.arrayContaining([{ paddingBottom: 0 }]),
  });
});

it("empty Guest My Trips opens the unified Create Sheet above the same route by default", async () => {
  const { readHostedTripCreate, releaseHostedTripCreate } = await import("./hostedTripCreate");
  guestRead(true);
  state.pathname = "/trip";
  state.routeMode = "trips";
  state.view.tripId = "";
  state.navigation.getState = () => ({ index: 0, routes: [{ key: "trip" }] });
  find(await loaded(), LocalTripWorkspace).onCreate();
  const invocation = state.push.mock.calls[0]?.[0].params.invocation;
  try {
    expect(state.push).toHaveBeenCalledExactlyOnceWith({
      pathname: "/trip-create",
      params: { invocation: expect.any(String) },
    });
    expect(readHostedTripCreate(invocation)).toMatchObject({
      originRouteKey: "trip",
      generation: state.liveGeneration,
    });
    expect(state.params).not.toHaveBeenCalled();
    expect(state.replace).not.toHaveBeenCalled();
  } finally {
    releaseHostedTripCreate(invocation);
  }
});

it("legacy direct Create Cancel restores only route params without replacing My Trips", async () => {
  guestRead(true);
  state.pathname = "/trip";
  state.routeMode = "create";
  state.view.tripId = "";
  const workspace = find(render(), LocalTripWorkspace);
  expect(workspace.mode).toBe("CREATE");
  workspace.onBackToTrips();
  expect(state.replace).not.toHaveBeenCalled();
  expect(state.params).toHaveBeenCalledExactlyOnceWith({ view: "trips", tripId: "", date: "", zone: "" });
  expect(state.back).not.toHaveBeenCalled();
  expect(state.push).not.toHaveBeenCalled();
});
it("a retired Create Cancel callback cannot navigate the next Account", async () => {
  state.pathname = "/trip";
  state.routeMode = "create";
  state.view.tripId = "";
  const cancel = find(await loaded(), LocalTripWorkspace).onBackToTrips;
  state.liveGeneration++;
  state.params.mockClear();
  cancel();
  expect(state.params).not.toHaveBeenCalled();
  expect(state.replace).not.toHaveBeenCalled();
  expect(state.back).not.toHaveBeenCalled();
});

it("refreshes retained Day range and calendar from local metadata commit while accepted snapshot is older", async () => {
  const original = {
    id: reference,
    name: "Range Trip",
    localStatus: "SYNCED",
    startDate: "2026-11-05",
    endDate: "2026-11-08",
    destination: null,
  };
  state.discovery = [original];
  const retainedLocal = localRead();
  state.result.localManual = retainedLocal;
  const retainedProjection = state.result.observed.projection;
  state.snapshot.trip = original;
  state.snapshot.candidateDays = ["2026-11-05"];
  state.view = { ...state.view, date: "2026-11-05" };
  const workspace = find(await loaded(), LocalTripWorkspace);
  expect(workspace.onTripMetadataSaved).toBeTypeOf("function");
  state.discovery = [{ ...original, startDate: "2026-11-02" }];
  const originalView = state.view;
  workspace.onTripMetadataSaved(reference, 5);
  await new Promise<void>((resolve) => setImmediate(resolve));
  state.routeMode = "day";
  const tree = render();
  const feed = find(tree, DayFeed);
  expect(feed.dates).toEqual([
    "2026-10-16",
    "2026-10-17",
    "2026-11-02",
    "2026-11-03",
    "2026-11-04",
    "2026-11-05",
    "2026-11-06",
    "2026-11-07",
    "2026-11-08",
  ]);
  expect(feed.date).toBe("2026-11-05");
  expect(find(tree, DayFeedCalendarSheet).tripStart).toBe("2026-11-02");
  expect(find(tree, DayFeedCalendarSheet).tripEnd).toBe("2026-11-08");
  expect(state.view).toBe(originalView);
  expect(state.snapshot.trip.startDate).toBe("2026-11-05");
  expect(feed.localManual).toBe(retainedLocal);
  expect(feed.projection).toBe(retainedProjection);
  feed.presentation.header.props.onLayout({ nativeEvent: { layout: { height: 303 } } });
  feed.presentation.onOffsetChange(500);
  state.shellVisibleDates = { first: "2026-11-05", last: "2026-11-06" };
  state.mount = true;
  render();
  expect(state.setOptions.mock.lastCall?.[0].title).toBe("visible dates");
});

it("ignores metadata notifications from a different Trip or Account generation", async () => {
  const workspace = find(await loaded(), LocalTripWorkspace);
  state.read.mockClear();
  workspace.onTripMetadataSaved("another-trip", 5);
  workspace.onTripMetadataSaved(reference, 4);
  state.liveGeneration = 6;
  workspace.onTripMetadataSaved(reference, 5);
  await Promise.resolve();
  expect(state.read).not.toHaveBeenCalled();
  expect(find(render(), LocalTripWorkspace).refreshKey).toBe(0);
});

it("does not resurrect an older accepted date range after a local clear", async () => {
  const original = {
    id: reference,
    name: "Range Trip",
    localStatus: "SYNCED",
    startDate: "2026-11-05",
    endDate: "2026-11-08",
    destination: null,
  };
  state.discovery = [original];
  state.snapshot.trip = original;
  state.snapshot.candidateDays = ["2026-11-05"];
  state.view = { ...state.view, date: "2026-11-05" };
  const workspace = find(await loaded(), LocalTripWorkspace);
  state.discovery = [{ ...original, startDate: null, endDate: null }];
  workspace.onTripMetadataSaved(reference, 5);
  await new Promise<void>((resolve) => setImmediate(resolve));
  state.routeMode = "day";
  const tree = render();
  expect(find(tree, DayFeed).dates).toEqual(["2026-11-05"]);
  expect(find(tree, DayFeedCalendarSheet).tripStart).toBeNull();
  expect(find(tree, DayFeedCalendarSheet).tripEnd).toBeNull();
});

it("keeps a newer qualified Snapshot range ahead of remote-only stale Discovery", async () => {
  state.discovery = [
    {
      id: reference,
      name: "Remote Trip",
      localStatus: null,
      startDate: "2026-11-05",
      endDate: "2026-11-08",
      destination: null,
    },
  ];
  state.localMetadata = null;
  state.snapshot.trip = { ...state.discovery[0], startDate: "2026-11-02" };
  state.snapshot.candidateDays = ["2026-11-05"];
  state.view = { ...state.view, date: "2026-11-05" };
  state.routeMode = "day";
  const feed = find(await loaded(), DayFeed);
  expect(feed.dates[0]).toBe("2026-11-02");
  expect(feed.dates.at(-1)).toBe("2026-11-08");
});

it("keeps committed local dates when metadata pending clears before the retained Snapshot catches up", async () => {
  const original = {
    id: reference,
    name: "Local Trip",
    localStatus: "SYNCED",
    startDate: "2026-11-05",
    endDate: "2026-11-08",
    destination: null,
  };
  state.discovery = [original];
  state.localMetadata = { ...original, syncStatus: "SYNCED" };
  state.snapshot.trip = original;
  state.snapshot.candidateDays = ["2026-11-05"];
  state.view = { ...state.view, date: "2026-11-05" };
  const workspace = find(await loaded(), LocalTripWorkspace);
  state.discovery = [{ ...original, startDate: "2026-11-02" }];
  state.localMetadata = { ...state.discovery[0], syncStatus: "PENDING_UPDATE" };
  workspace.onTripMetadataSaved(reference, 5);
  await new Promise<void>((resolve) => setImmediate(resolve));
  state.routeMode = "day";
  expect(find(render(), DayFeed).dates[0]).toBe("2026-11-02");
  state.localMetadata = { ...state.localMetadata, syncStatus: "SYNCED" };
  state.appActive!();
  await new Promise<void>((resolve) => setImmediate(resolve));
  const tree = render();
  expect(find(tree, DayFeed).dates[0]).toBe("2026-11-02");
  expect(find(tree, DayFeedCalendarSheet).tripStart).toBe("2026-11-02");
  expect(state.snapshot.trip.startDate).toBe("2026-11-05");
  expect(state.localMetadata.syncStatus).toBe("SYNCED");
});

it("refreshes the Owner Guest date range locally without an accepted Snapshot or a new Item", async () => {
  const local = guestRead(true);
  state.view = { ...state.view, date: "2026-11-05", zone: "" };
  state.localMetadata = {
    id: reference,
    name: "Guest range",
    startDate: "2026-11-05",
    endDate: "2026-11-08",
    destinations: [],
  };
  const workspace = find(await loaded(), LocalTripWorkspace);
  state.localMetadata = { ...state.localMetadata, startDate: "2026-11-02" };
  workspace.onTripMetadataSaved(reference, 5);
  await new Promise<void>((resolve) => setImmediate(resolve));
  state.routeMode = "day";
  const tree = render();
  expect(find(tree, DayFeed).dates).toEqual([
    "2026-11-02",
    "2026-11-03",
    "2026-11-04",
    "2026-11-05",
    "2026-11-06",
    "2026-11-07",
    "2026-11-08",
  ]);
  expect(find(tree, DayFeedCalendarSheet).tripStart).toBe("2026-11-02");
  expect(find(tree, DayFeed).localManual).toBe(local);
  expect(find(tree, DayFeed).projection).toBeUndefined();
  expect(local.items).toEqual([]);
  expect(state.view.date).toBe("2026-11-05");
});

it("keeps the owning Day header and phase transition when the Trip has no start date", async () => {
  state.routeMode = "day";
  state.snapshot.trip = { startDate: null, endDate: null };
  const feed = find(await loaded(), DayFeed);
  expect(feed.presentation.renderDayHeading).toBeTypeOf("function");
  const heading = find(feed.presentation.renderDayHeading(state.view.date, false), TripDayHeading);
  expect(heading.start).toBeNull();
  expect(heading.date).toBe(state.view.date);
  expect(heading.dayColor).toBe("dayFuture");
  expect(heading.previousColor).toBeDefined();
});

it("Past Recap attests the active access revision without invoking the legacy Snapshot reader", async () => {
  usePastDiscovery();
  state.snapshot.coreSource = { ...state.snapshot.coreSource, accessRevision: 3 };
  state.result.observed.projection.source = { ...state.result.observed.projection.source, accessRevision: 4 };
  const context = page(await loaded()).content.props.recap;
  expect(JSON.parse(context.sourceStamp)[4]).toBe(4);
  expect(state.snapshotRead).not.toHaveBeenCalled();
});

it("does not retire the displayed Trip when a different Trip loses access", async () => {
  state.retireTrip.mockClear();
  await loaded();
  (state.focusEffect as () => void)();
  await new Promise<void>((resolve) => setImmediate(resolve));
  state.syncCompletion?.({
    accountId: actor, generation: 5, journeyIds: ["other-trip"], discoveryChanged: true, accessRevoked: true,
  });
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(state.retireTrip).not.toHaveBeenCalled();
  expect(find(render(), LocalTripWorkspace)).toBeTruthy();
});

it("shows the qualified Home itinerary on the first Day frame while the replacement read waits", async () => {
  vi.mocked(readLocalTripPrincipal).mockResolvedValue({ kind: "ACCOUNT", accountId: actor });
  await loaded();
  const expected = state.result.observed.projection;
  for (const cleanup of state.focusCleanups.splice(0)) cleanup();
  state.hooks = [];
  state.refs = [];
  state.callbacks = [];
  state.mount = true;
  state.pathname = "/trip-day";
  state.routeMode = "day";
  state.read.mockImplementation(() => new Promise(() => {}));
  try {
    expect(find(render(false, true, true), DayFeed)?.projection).toBe(expected);
  } finally {
    for (const cleanup of state.focusCleanups.splice(0)) cleanup();
    // Retire the synthetic presentation so no other fixture can observe it.
    state.syncCompletion?.({ accountId: actor, generation: 5, journeyIds: [reference], accessRevoked: true });
  }
});

it.each([true, false])("Active Today is separate from the calendar with bars visible=%s", async visible => {
  state.routeMode = "day";
  state.view = { ...state.view, date: "2026-10-25" };
  state.discovery = [{ id: reference, name: "Fixture", destination: null,
    startDate: "2026-10-25", endDate: "2026-10-30" }];
  state.shellVisibleDates = { first: "2026-10-25", last: "2026-10-25" };
  const feed = find(await loaded(false), DayFeed);
  state.mount = true;
  render(false);
  state.view = state.select.mock.lastCall![0];
  const jumpToDayHeader = vi.fn(() => true);
  feed.presentation.listRef({ jumpToDayHeader });
  feed.presentation.header.props.onLayout({ nativeEvent: { layout: { height: 195 } } });
  feed.presentation.onOffsetChange(150);
  state.shellNavigationVisible = visible;
  state.mount = true;
  render(false);
  const tree = render(false);
  const controls = visible ? state.setOptions.mock.lastCall?.[0].headerTitle({}) : tree;
  const button = find(controls, "Button");
  expect(button?.label).toBe("dayShell.calendar.today");
  button.onPress();
  expect(jumpToDayHeader).toHaveBeenCalledWith("2026-10-26", false);
  expect(state.saveReading).toHaveBeenCalledWith(expect.objectContaining({ tripId: reference }),
    expect.objectContaining({ anchoredDate: "2026-10-26", focus: null }));
});

it.each(["intro", "bar", "reading"])("uses the calendar day for a floating 44-day Trip at %s", async mode => {
  state.routeMode = "day";
  state.clockInstant = "2026-12-25T22:00:00Z"; // Dec 26 on the Auckland device.
  state.view = { ...state.view, date: "2026-11-20", zone: null, viewMode: "FLOATING" } as any;
  state.discovery = [{ id: reference, name: "Fixture", destination: null,
    startDate: "2026-11-20", endDate: "2027-01-02" }];
  state.shellVisibleDates = mode === "intro" ? { first: "2026-11-20", last: "2026-11-23" }
    : mode === "bar" ? { first: "2026-11-27", last: "2026-12-03" }
    : { first: "2026-12-30", last: "2027-01-02" };
  const feed = find(await loaded(false), DayFeed);
  state.mount = true;
  render(false);
  state.view = state.select.mock.lastCall![0];
  const jumpToDayHeader = vi.fn(() => true);
  feed.presentation.listRef({ jumpToDayHeader });
  feed.presentation.header.props.onLayout({ nativeEvent: { layout: { height: 195 } } });
  feed.presentation.onOffsetChange(mode === "intro" ? 0 : 150);
  feed.presentation.onViewportChange({
    scrollOffset: 150, originIndex: 0,
    firstVisibleDate: state.shellVisibleDates.first, lastVisibleDate: state.shellVisibleDates.last,
  });
  expect(state.observeDates).toHaveBeenLastCalledWith(state.shellVisibleDates, true);
  state.shellNavigationVisible = mode !== "reading";
  state.mount = true;
  render(false);
  const tree = render(false);
  const current = find(tree, DayFeed);
  const controls = mode === "intro"
    ? find(current.presentation.header, DayFeedIntroduction).todayAction
    : mode === "bar" ? state.setOptions.mock.lastCall?.[0].headerTitle({}) : tree;
  const button = find(controls, "Button");
  expect(button?.label).toBe("dayShell.calendar.today");
  button.onPress();
  expect(jumpToDayHeader).toHaveBeenCalledWith("2026-12-26", false);
  expect(current.zone).toBeNull();
});

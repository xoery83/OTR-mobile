import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  localCalendarDate,
  validateCalendarDate,
  type DayEvent,
  type DayQuery,
  type DayViewContext,
} from "@/domain/trip/dayReadModel";
import {
  getAccountGeneration,
  subscribeAccountGeneration,
} from "@/data/auth/accountGeneration";
import {
  dayNavigationBookmarkRepository,
  type DayNavigationBookmark,
} from "@/data/repositories/dayNavigationBookmarkRepository";
import { dayPosition, type DayVisit } from "./dayFeedLanding";
export type TripView = DayViewContext & {
  tripId: string;
  date: string;
  generation: number;
};
export type DayReading = {
  offset: number;
  focus: string | null;
  layout?: "WHOLE_TRIP";
  anchoredDate?: string;
  anchor?: { key: string; date: string; within: number };
};
export type DayEntryKind =
  "RESUME" | "EXPLICIT_TODAY_HEADER" | "FIRST_VALID_PAST_DAY_HEADER";
export type DayEntry = { revision: number; kind: DayEntryKind; reading: DayReading };
type Bookmark = { view: TripView; reading: DayReading; phase?: DayVisit["phase"] };
export type TripNavigation = {
  visit?: DayVisit;
  view: TripView | null;
  entry: DayEntry;
  bookmarks: Record<string, Bookmark>;
  lastTrip: string | null;
  workingTrip?: { tripId: string; generation: number };
};
export const emptyTripNavigation: TripNavigation = {
  view: null,
  entry: { revision: 0, kind: "RESUME", reading: { offset: 0, focus: null } },
  bookmarks: {},
  lastTrip: null,
};
export function hydrateDayReadingHints(
  state: TripNavigation,
  hints: readonly DayNavigationBookmark[],
  generation: number,
): TripNavigation {
  if (generation !== getAccountGeneration()) return state;
  const bookmarks = { ...state.bookmarks };
  for (const hint of hints) {
    if (bookmarks[hint.tripId]?.view.generation === generation) continue;
    bookmarks[hint.tripId] = {
      phase: hint.phase,
      view: {
        tripId: hint.tripId,
        date: hint.date,
        generation,
        ...(hint.zone === null
          ? { zone: null, viewMode: "FLOATING" }
          : { zone: hint.zone }),
      },
      reading: {
        offset: 0,
        focus: null,
        layout: "WHOLE_TRIP",
        anchoredDate: hint.date,
        ...(hint.anchor ? { anchor: hint.anchor } : {}),
      },
    };
  }
  // Preferences never select a route, working Trip or an explicit Today entry.
  return { ...state, bookmarks };
}
export function dayReadingHint(state: TripNavigation): DayNavigationBookmark | null {
  if (!state.view) return null;
  const saved = state.bookmarks[state.view.tripId];
  if (
    !saved ||
    saved.view.generation !== state.view.generation ||
    saved.reading.layout !== "WHOLE_TRIP" ||
    !saved.reading.anchoredDate
  )
    return null;
  return {
    tripId: saved.view.tripId,
    ...(saved.phase ? { phase: saved.phase } : {}),
    date: saved.reading.anchoredDate,
    ...(saved.view.zone === null
      ? { zone: null, viewMode: "FLOATING" as const }
      : { zone: saved.view.zone }),
    ...(saved.reading.anchor ? { anchor: saved.reading.anchor } : {}),
  };
}
export function enterTripDay(
  state: TripNavigation,
  view: TripView | null,
  kind: DayEntryKind = "RESUME",
  landing?: { reading: DayReading; visit: DayVisit },
): TripNavigation {
  if (!view) return { ...state, view: null, visit: undefined };
  const saved = state.bookmarks[view.tripId];
  const prior = saved?.view.generation === view.generation ? saved : undefined;
  const reading = landing?.reading ?? (kind !== "RESUME"
    ? dayPosition(view.date, kind === "FIRST_VALID_PAST_DAY_HEADER")
    : prior && prior.view.date === view.date && prior.view.zone === view.zone &&
        (prior.view.viewMode ?? "NAMED_ZONE") === (view.viewMode ?? "NAMED_ZONE")
      ? prior.reading : { offset: 0, focus: null });
  return {
    ...state,
    view,
    workingTrip: { tripId: view.tripId, generation: view.generation },
    visit: landing?.visit ?? (state.visit?.tripId === view.tripId ? state.visit : undefined),
    entry: { revision: state.entry.revision + 1, kind, reading },
    bookmarks: { ...state.bookmarks, [view.tripId]: {
      view, reading, phase: landing?.visit.phase ?? prior?.phase,
    } },
    lastTrip: view.tripId,
  };
}
export function saveTripReading(
  state: TripNavigation,
  view: TripView,
  reading: DayReading,
  revision = state.entry.revision,
) {
  if (
    state.entry.revision !== revision ||
    state.view?.tripId !== view.tripId ||
    state.view.generation !== view.generation ||
    state.view.date !== view.date ||
    state.view.zone !== view.zone ||
    (state.view.viewMode ?? "NAMED_ZONE") !== (view.viewMode ?? "NAMED_ZONE")
  )
    return state;
  let anchoredDate: string | undefined;
  try {
    if (reading.layout === "WHOLE_TRIP" && reading.anchoredDate)
      anchoredDate = validateCalendarDate(reading.anchoredDate);
  } catch {
    /* Invalid layout hints never replace the known view date. */
  }
  const bookmarkView = anchoredDate ? { ...view, date: anchoredDate } : view;
  const nextReading: DayReading = {
    offset: Number.isFinite(reading.offset) ? Math.max(0, reading.offset) : 0,
    focus: reading.focus,
    ...(reading.anchor &&
    typeof reading.anchor.key === "string" &&
    reading.anchor.key.length > 0 &&
    reading.anchor.key.length <= 512 &&
    reading.anchor.date === anchoredDate &&
    Number.isFinite(reading.anchor.within) &&
    reading.anchor.within >= 0
      ? { anchor: reading.anchor }
      : {}),
    ...(reading.layout === "WHOLE_TRIP"
      ? { layout: reading.layout, ...(anchoredDate ? { anchoredDate } : {}) }
      : {}),
  };
  const previous = state.bookmarks[view.tripId];
  if (
    previous?.view.date === bookmarkView.date &&
    previous.view.zone === bookmarkView.zone &&
    previous.view.viewMode === bookmarkView.viewMode &&
    previous.view.generation === bookmarkView.generation &&
    previous.reading.offset === nextReading.offset &&
    previous.reading.focus === nextReading.focus &&
    previous.reading.layout === nextReading.layout &&
    previous.reading.anchoredDate === nextReading.anchoredDate &&
    previous.reading.anchor?.key === nextReading.anchor?.key &&
    previous.reading.anchor?.date === nextReading.anchor?.date &&
    previous.reading.anchor?.within === nextReading.anchor?.within
  ) return state;
  return {
    ...state,
    bookmarks: {
      ...state.bookmarks,
      [view.tripId]: { view: bookmarkView, reading: nextReading, phase: previous?.phase },
    },
  };
}
export function switchWorkingTrip(
  state: TripNavigation,
  tripId: string,
  generation: number,
): TripNavigation {
  if (state.workingTrip?.tripId === tripId && state.workingTrip.generation === generation)
    return state;
  const saved = state.bookmarks[tripId];
  return {
    ...state,
    workingTrip: { tripId, generation },
    visit: undefined,
    view: saved?.view.generation === generation ? saved.view : null,
    entry: {
      revision: state.entry.revision + 1,
      kind: "RESUME",
      reading:
        saved?.view.generation === generation
          ? saved.reading
          : { offset: 0, focus: null },
    },
  };
}
export type TripQuickActions = {
  editTrip?: () => void;
  members?: () => void;
  addTraveler?: { available(): boolean; open(): void };
  backToTrips?: () => void;
  chooseDay?: () => void;
  tripName: string;
  tripId: string;
  generation: number;
  owner: symbol;
  itinerary?: (date: string | null) => void;
  photos?: () => void;
};
export type DayShellChrome = {
  tripId: string;
  generation: number;
  owner: symbol;
  navigationVisible: boolean;
  resetDay?: () => void;
  getQuickAddDate?: () => string | undefined;
};
const Context = createContext<{
  dayShellChrome: DayShellChrome | null;
  publishDayShellChrome: (value: DayShellChrome | null, owner: symbol) => void;
  manualOutcome: { tripId: string; generation: number; itemId: string } | null;
  reportManualOutcome: (tripId: string, generation: number, itemId: string) => void;
  localOutcome: { tripId: string; generation: number; id: string } | null;
  reportLocalOutcome: (tripId: string, generation: number, id: string) => void;
  quickActions: TripQuickActions | null;
  publishQuickActions: (
    actions: TripQuickActions | null,
    owner: string,
    generation: number,
    token: symbol,
  ) => void;
  workingTrip: { tripId: string; generation: number } | null;
  switchTrip: (tripId: string, generation: number) => void;
  retireTrip: (tripId: string, generation: number) => void;
  confirmTripAccess: (tripId: string, generation: number) => void;
  retiredTripIds: ReadonlySet<string> | null;
  isTripRetired: (tripId: string, generation: number) => boolean;
  view: TripView | null;
  resumeView: TripView | null;
  entry: DayEntry;
  visit?: DayVisit;
  bookmarkFor?: (tripId: string) => Bookmark | undefined;
  endVisit?: () => void;
  select: (view: TripView | null, landing?: { reading: DayReading; visit: DayVisit }) => void;
  enterHeader: (view: TripView, kind: Exclude<DayEntryKind, "RESUME">) => void;
  resume: () => void;
  saveReading: (view: TripView, reading: DayReading) => void;
}>({
  dayShellChrome: null,
  publishDayShellChrome: () => {},
  manualOutcome: null,
  reportManualOutcome: () => {},
  localOutcome: null,
  reportLocalOutcome: () => {},
  quickActions: null,
  publishQuickActions: () => {},
  workingTrip: null,
  switchTrip: () => {},
  retireTrip: () => {},
  confirmTripAccess: () => {},
  retiredTripIds: null,
  isTripRetired: () => false,
  view: null,
  resumeView: null,
  entry: emptyTripNavigation.entry,
  select: () => {},
  enterHeader: () => {},
  resume: () => {},
  saveReading: () => {},
});
export function TripViewProvider({
  children,
  persistReading = true,
}: {
  children?: ReactNode;
  persistReading?: boolean;
}) {
  const generation = useSyncExternalStore(
    subscribeAccountGeneration,
    getAccountGeneration,
  );
  const [state, setState] = useState(emptyTripNavigation);
  const [retiredTrips, setRetiredTrips] = useState({ generation, tripIds: new Set<string>() });
  const retired = useRef(retiredTrips);
  const retiredTripIds = retiredTrips.generation === generation ? retiredTrips.tripIds : null;
  // Staged callbacks check the same retirement snapshot before React commits the render.
  const publishRetiredTrips = useCallback((captured: number, tripIds: Set<string>) => {
    const next = { generation: captured, tripIds };
    retired.current = next;
    setRetiredTrips(next);
  }, []);
  const isTripRetired = useCallback((tripId: string, captured: number) =>
    retired.current.generation === captured && retired.current.tripIds.has(tripId), []);
  const lastPersisted = useRef("");
  useEffect(() => {
    let cancelled = false;
    lastPersisted.current = "";
    if (!persistReading) return;
    void dayNavigationBookmarkRepository
      .list()
      .then((hints) => {
        if (!cancelled && generation === getAccountGeneration())
          setState((previous) => hydrateDayReadingHints(previous, hints, generation));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [generation, persistReading]);
  const hint = state.view?.generation === generation ? dayReadingHint(state) : null;
  const hintJson = hint ? JSON.stringify(hint) : "";
  const pendingHint = useRef<{
    json: string;
    tripId: string;
    generation: number;
    timer: ReturnType<typeof setTimeout> | null;
  } | null>(null);
  const flushHint = useCallback(() => {
    const pending = pendingHint.current;
    pendingHint.current = null;
    if (!pending || !persistReading) return;
    if (pending.timer !== null) clearTimeout(pending.timer);
    if (pending.generation !== getAccountGeneration()) return;
    void dayNavigationBookmarkRepository
      .record(JSON.parse(pending.json))
      .then((saved) => {
        if (
          pending.generation === getAccountGeneration() &&
          saved.some((hint) => JSON.stringify(hint) === pending.json)
        )
          lastPersisted.current = pending.json;
      })
      .catch(() => {});
  }, [persistReading]);
  useEffect(() => {
    if (!persistReading) return;
    const previous = pendingHint.current;
    if (previous) {
      if (
        previous.generation !== generation ||
        !hintJson ||
        JSON.parse(hintJson).tripId !== previous.tripId
      )
        flushHint();
      else {
        // Coalesce same-Trip reading frames; leaving the Trip must flush its last accepted hint.
        if (previous.timer !== null) clearTimeout(previous.timer);
        pendingHint.current = null;
      }
    }
    if (!hintJson || hintJson === lastPersisted.current) return;
    const pending = {
      json: hintJson,
      tripId: JSON.parse(hintJson).tripId as string,
      generation,
      timer: null as ReturnType<typeof setTimeout> | null,
    };
    pendingHint.current = pending;
    pending.timer = setTimeout(() => {
      if (pendingHint.current === pending) flushHint();
    }, 350);
  }, [generation, hintJson, flushHint, persistReading]);
  useEffect(() => () => flushHint(), [generation, flushHint]);
  const [manualOutcome, setManualOutcome] = useState<{
    tripId: string;
    generation: number;
    itemId: string;
  } | null>(null);
  const reportManualOutcome = useCallback(
    (tripId: string, generation: number, itemId: string) => {
      if (generation === getAccountGeneration())
        setManualOutcome({ tripId, generation, itemId });
    },
    [],
  );
  const [localOutcome, setLocalOutcome] = useState<{
    tripId: string;
    generation: number;
    id: string;
  } | null>(null);
  const reportLocalOutcome = useCallback(
    (tripId: string, captured: number, id: string) => {
      if (captured === getAccountGeneration())
        setLocalOutcome({ tripId, generation: captured, id });
    },
    [],
  );
  const [dayShellChrome, setDayShellChrome] = useState<DayShellChrome | null>(null);
  const publishDayShellChrome = useCallback(
    (value: DayShellChrome | null, owner: symbol) => {
      if (value && value.generation !== getAccountGeneration()) return;
      setDayShellChrome(
        (previous) => value ?? (previous?.owner === owner ? null : previous),
      );
    },
    [],
  );
  const [quickActions, setQuickActions] = useState<TripQuickActions | null>(null);
  const publishQuickActions = useCallback(
    (
      actions: TripQuickActions | null,
      owner: string,
      captured: number,
      token: symbol,
    ) => {
      if (captured !== getAccountGeneration()) return;
      setQuickActions(
        (previous) => {
          if (actions) return isTripRetired(actions.tripId, captured) ? previous : actions;
          return previous?.tripId === owner && previous.owner === token ? null : previous;
        },
      );
    },
    [isTripRetired],
  );
  const endVisit = useCallback(() => {
    setState(previous => previous.visit ? { ...previous, visit: undefined } : previous);
  }, []);
  const select = useCallback((view: TripView | null, landing?: { reading: DayReading; visit: DayVisit }) => {
    if (view && view.generation !== getAccountGeneration()) return;
    setState((previous) => {
      if (view && isTripRetired(view.tripId, view.generation)) return previous;
      return enterTripDay(previous, view, "RESUME", landing);
    });
  }, [isTripRetired]);
  const current = state.view?.generation === generation ? state.view : null;
  const workingTrip =
    state.workingTrip?.generation === generation ? state.workingTrip : null;
  const saved = workingTrip
    ? state.bookmarks[workingTrip.tripId]?.view
    : state.lastTrip
      ? state.bookmarks[state.lastTrip]?.view
      : null;
  const resumeView = saved?.generation === generation && !retiredTripIds?.has(saved.tripId)
    ? saved : null;
  const switchTrip = useCallback((tripId: string, captured: number) => {
    if (captured !== getAccountGeneration() || !tripId) return;
    setState((previous) => isTripRetired(tripId, captured)
      ? previous : switchWorkingTrip(previous, tripId, captured));
  }, [isTripRetired]);
  const confirmTripAccess = useCallback((tripId: string, captured: number) => {
    if (captured !== getAccountGeneration() || !isTripRetired(tripId, captured)) return;
    const next = new Set(retired.current.tripIds);
    next.delete(tripId);
    publishRetiredTrips(captured, next);
    switchTrip(tripId, captured);
  }, [isTripRetired, publishRetiredTrips, switchTrip]);
  const retireTrip = useCallback((tripId: string, captured: number) => {
    if (captured !== getAccountGeneration()) return;
    if (!isTripRetired(tripId, captured)) {
      const next = new Set(retired.current.generation === captured ? retired.current.tripIds : []);
      next.add(tripId);
      publishRetiredTrips(captured, next);
    }
    const matches = (value: { tripId: string; generation: number } | null | undefined) =>
      value?.tripId === tripId && value.generation === captured;
    setState((previous) => {
      const clearView = matches(previous.view);
      const clearWorkingTrip = matches(previous.workingTrip);
      if (!clearView && !clearWorkingTrip) return previous;
      return {
        ...previous,
        view: clearView ? null : previous.view,
        visit: undefined,
        workingTrip: clearWorkingTrip ? undefined : previous.workingTrip,
      };
    });
    setQuickActions((previous) => matches(previous) ? null : previous);
  }, [isTripRetired, publishRetiredTrips]);
  // One navigation owner; bounded account preferences confer no business/read authority.
  return (
    <Context.Provider
      value={{
        dayShellChrome: dayShellChrome?.generation === generation ? dayShellChrome : null,
        publishDayShellChrome,
        manualOutcome: manualOutcome?.generation === generation ? manualOutcome : null,
        reportManualOutcome,
        localOutcome: localOutcome?.generation === generation ? localOutcome : null,
        reportLocalOutcome,
        quickActions: quickActions?.generation === generation ? quickActions : null,
        publishQuickActions,
        workingTrip,
        switchTrip,
        retireTrip,
        confirmTripAccess,
        retiredTripIds,
        isTripRetired,
        visit: state.visit?.generation === generation ? state.visit : undefined,
        endVisit,
        bookmarkFor: id => !isTripRetired(id, generation) && state.bookmarks[id]?.view.generation === generation
          ? state.bookmarks[id] : undefined,
        view: current,
        resumeView,
        entry: state.entry,
        select,
        enterHeader: (view, kind) => {
          if (view.generation !== getAccountGeneration()) return;
          setState((previous) => isTripRetired(view.tripId, view.generation)
            ? previous : enterTripDay(previous, view, kind));
        },
        resume: () => {
          const target = resumeView ?? current;
          if (target && target.generation === getAccountGeneration())
            setState((previous) => isTripRetired(target.tripId, target.generation)
              ? previous : enterTripDay(previous, target));
        },
        saveReading: (view, reading) => {
          if (view.generation !== getAccountGeneration()) return;
          setState((previous) =>
            saveTripReading(previous, view, reading, state.entry.revision),
          );
        },
      }}
    >
      {children}
    </Context.Provider>
  );
}
export const useTripView = () => useContext(Context);
// Only explicit accepted endpoint zones/dates; this is not a Trip-today producer.
export function acceptedHomeHeader(
  events: readonly DayEvent[],
  query: (date: string, zone: string) => DayQuery,
  itemId?: string,
  viewZone?: string,
): { date: string; zone: string } | null {
  const candidates = events
    .filter(
      (event) =>
        (!itemId || event.id === itemId) &&
        !["cancelled", "skipped"].includes(event.status),
    )
    .flatMap((event) =>
      event.boundaries.flatMap((boundary) => {
        const zone = boundary.zone_id ?? viewZone;
        if (!zone || /^[+-]/.test(zone)) return [];
        try {
          const date = boundary.local_date
            ? validateCalendarDate(boundary.local_date)
            : boundary.instant
              ? localCalendarDate(boundary.instant, zone)
              : null;
          if (!date) return [];
          new Intl.DateTimeFormat("en", { timeZone: zone }).format(0);
          const result = query(date, zone);
          if (
            ![...result.timed, ...result.nonComparable].some(
              (row) => row.event.id === event.id,
            )
          )
            return [];
          return [{ date, zone }];
        } catch {
          return [];
        }
      }),
    )
    .sort((a, b) => a.date.localeCompare(b.date) || a.zone.localeCompare(b.zone));
  return candidates[0] ?? null;
}

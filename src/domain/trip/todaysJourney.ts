import {
  instantMicroseconds,
  localCalendarDate,
  nextCalendarDate,
  validateCalendarDate,
} from "./dayReadModel";
import type { projectCoreItem } from "./tripCoreV2Views";
import type { CoreDayRow, CoreBoundaryView } from "./tripCoreV2Day";
import type { CoreFlightDayProjection } from "./tripCoreV2DayFeed";

export type TodayClock = Readonly<{
  now: string;
  zone: string | null;
  planningDate?: string | null;
}>;
export type TodayItem = NonNullable<ReturnType<typeof projectCoreItem>>;
export type TodaysJourney = {
  date: string;
  zone: string | null;
  primary: CoreDayRow | null;
  primaryKind: "UPCOMING" | "NOW" | "PLANS" | "TIME_NOT_SET" | "FREE" | "EARLIER";
  later: CoreDayRow[];
  tonight: CoreDayRow | null;
  multipleStays: boolean;
  earlierCount?: number;
  remainingCount?: number;
  firstRemaining?: CoreDayRow;
  empty?: boolean;
  items?: readonly TodayItem[];
  tomorrow?: CoreDayRow;
  secondaryUntimed?: readonly string[];
};

// Unknown travel context needs an explicit planning date, never the phone's calendar.
export function journeyCalendarDate(clock: TodayClock): string | null {
  if (clock.zone === null) {
    if (!clock.planningDate) return null;
    validateCalendarDate(clock.planningDate);
    return clock.planningDate;
  }
  if (!clock.zone || clock.zone !== clock.zone.trim() || /^[+-]/.test(clock.zone))
    return null;
  return localCalendarDate(clock.now, clock.zone);
}

// Use the owning Day order and exact time facts; no NOW/Focus or attendance inference.
export function selectTodaysJourney(
  projection: CoreFlightDayProjection,
  clock: TodayClock,
): TodaysJourney | null {
  const date = journeyCalendarDate(clock);
  if (!date) return null;
  const context = clock.zone ?? { zone: null, viewMode: "FLOATING" as const };
  return selectTodaysJourneyRows(
    projection.query(date, context).coreRows,
    clock.now,
    date,
    clock.zone,
    (id) => {
      const item = projection.items?.find((item) => item.itemId === id);
      const event = projection.events.find((event) => event.id === id);
      return {
        from:
          item?.schedule.start?.localDate ??
          event?.boundaries.find((b) => b.role === "START")?.local_date,
        until:
          item?.schedule.end?.localDate ??
          event?.boundaries.find((b) => b.role === "END")?.local_date,
      };
    },
    {
      items: projection.items ?? [],
      nightStayCount: projection.nightStayCount?.(date),
      tomorrow: () => projection.query(nextCalendarDate(date), context).coreRows,
    },
  );
}

const exactInstant = (time?: CoreBoundaryView) =>
  time?.comparable && time.quality === "EXACT" && time.instant
    ? instantMicroseconds(time.instant)
    : null;
const usable = (row: CoreDayRow) => !["cancelled", "skipped"].includes(row.status);

// Reuses the owning Day order and available boundaries. It does not infer attendance.
export function selectTodaysJourneyRows(
  coreRows: CoreDayRow[],
  nowText: string,
  date: string,
  zone: string | null,
  stayCoverage: (id: string) => {
    from?: string | null;
    until?: string | null;
    applies?: boolean;
  },
  context: {
    items: readonly TodayItem[];
    tomorrow?: () => CoreDayRow[];
    nightStayCount?: number;
  } = { items: [] },
): TodaysJourney {
  const now = instantMicroseconds(nowText);
  const items = new Map(context.items.map((item) => [item.itemId, item]));
  const dayOrder = new Map(coreRows.map((row, index) => [row, index]));
  const groups = new Map<
    string,
    { row: CoreDayRow; kind: "NOW" | "UPCOMING" | "TIME_NOT_SET" | "PLANS" | "EARLIER" }
  >();
  const order = { NOW: 0, UPCOMING: 1, TIME_NOT_SET: 2, PLANS: 3, EARLIER: 4 } as const;
  const arrivalRoles = ["DESTINATION", "END", "RETURN", "CHECKOUT"];
  for (const row of coreRows) {
    if (!usable(row) || row.position === "BASE" || row.rowKey.localDate !== date)
      continue;
    const stay =
      row.family === "P3" && row.rowKey.projectionRole === "CHECKIN"
        ? stayCoverage(row.itemRef)
        : null;
    if (
      stay?.until &&
      stay.until > date &&
      row.stayAppliesToActor !== false &&
      !row.displayTime?.localTime &&
      !row.displayTime?.instant
    )
      continue;
    const item = items.get(row.itemRef);
    const anchor = zone ? exactInstant(row.displayTime) : null;
    const intervalEnd =
      row.family === "P2" || row.family === "P5"
        ? item?.schedule.destination?.time
        : row.family === "P1" || row.family === "P6"
          ? item?.schedule.end
          : undefined;
    const arrival = arrivalRoles.includes(row.rowKey.projectionRole);
    const startTime = item?.schedule.origin?.time ?? item?.schedule.start;
    const intervalStart =
      zone && arrival && startTime?.localDate && startTime.localDate < date
        ? exactInstant(startTime)
        : arrival
          ? null
          : anchor;
    const end = zone ? exactInstant(intervalEnd) : null;
    const kind =
      anchor !== null
        ? intervalStart !== null && intervalStart <= now && end !== null && now < end
          ? "NOW"
          : anchor >= now
            ? "UPCOMING"
            : "EARLIER"
        : row.displayTime?.localTime || row.displayTime?.instant
          ? "PLANS"
          : "TIME_NOT_SET";
    const prior = groups.get(row.itemRef);
    if (!prior || order[kind] < order[prior.kind]) groups.set(row.itemRef, { row, kind });
  }
  const classified = [...groups.values()].sort(
    (a, b) => dayOrder.get(a.row)! - dayOrder.get(b.row)!,
  );
  const upcoming = classified.filter((x) => x.kind === "UPCOMING");
  const active = classified.filter((x) => x.kind === "NOW");
  const untimed = classified.filter(
    (x) => x.kind === "TIME_NOT_SET" || x.kind === "PLANS",
  );
  const stays = new Map<string, CoreDayRow>();
  for (const row of coreRows) {
    if (
      row.family !== "P3" ||
      !usable(row) ||
      row.stayAppliesToActor === false ||
      row.rowKey.localDate !== date ||
      row.rowKey.projectionRole === "CHECKOUT" ||
      stays.has(row.itemRef)
    )
      continue;
    const { from, until, applies } = stayCoverage(row.itemRef);
    if (applies !== false && from && until && from <= date && date < until)
      stays.set(row.itemRef, row);
  }
  const multipleStays = (context.nightStayCount ?? stays.size) > 1;
  const singleStay = !multipleStays && stays.size === 1 ? [...stays.values()][0] : null;
  const earlierCount = classified.filter((x) => x.kind === "EARLIER").length;
  const empty = !classified.length;
  const selected = active[0] ?? upcoming[0] ?? untimed[0];
  const primary = selected?.row ?? null;
  const later = [...active, ...upcoming, ...untimed].filter(
    (x) => x.row.itemRef !== primary?.itemRef,
  );
  const tomorrow =
    zone && !active.length && !upcoming.length && !untimed.length
      ? context
          .tomorrow?.()
          .find(
            (row) =>
              row.rowKey.localDate === nextCalendarDate(date) &&
              usable(row) &&
              row.position !== "BASE",
          )
      : undefined;
  return {
    date,
    zone,
    primary,
    primaryKind:
      selected?.kind ?? (earlierCount ? "EARLIER" : primary ? "PLANS" : "FREE"),
    later: later.slice(0, 3).map((x) => x.row),
    earlierCount,
    remainingCount: Math.max(0, later.length - 3),
    firstRemaining: later[3]?.row,
    empty,
    tonight: singleStay && primary?.itemRef !== singleStay.itemRef ? singleStay : null,
    multipleStays,
    items: context.items,
    tomorrow,
    secondaryUntimed: later
      .filter((x) => x.kind === "TIME_NOT_SET")
      .map((x) => x.row.itemRef),
  };
}

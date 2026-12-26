import { dayFeedTripHeaderKey, type DayWindowRow } from "./dayFeedWindow";
import type { DayReading, TripView } from "./TripViewContext";

type Phase = "Upcoming" | "Active" | "Past" | "Unknown";
export type DayVisit = {
  routeKey?: string;
  tripId: string;
  generation: number;
  today: string | null;
  phase: Phase;
};
export type DayTarget = { ids: string[]; date?: string; role?: string };

export function dayVisit(
  { tripId, generation }: TripView,
  today: string | null,
  bounds: { start: string; end: string } | null,
): DayVisit {
  const phase =
    !today || !bounds
      ? "Unknown"
      : today < bounds.start
        ? "Upcoming"
        : today > bounds.end
          ? "Past"
          : "Active";
  return { tripId, generation, today, phase };
}

export function dayPosition(date: string, top = false): DayReading {
  return {
    layout: "WHOLE_TRIP",
    focus: null,
    offset: 0,
    anchoredDate: date,
    anchor: { key: top ? dayFeedTripHeaderKey : `day:${date}`, date, within: 0 },
  };
}

export function dayLanding(
  visit: DayVisit,
  dates: readonly string[],
  intent: "continue" | "reset" | "top" | "date",
  requested: string,
  saved?: DayReading,
  previous?: DayVisit,
  savedPhase?: Phase,
) {
  const top = () => dayPosition(dates[0] ?? requested, true);
  if (intent === "top") return top();
  if (intent === "date" && (dates.includes(requested) || visit.phase === "Unknown"))
    return dayPosition(requested);
  if (
    intent === "continue" &&
    saved?.anchoredDate &&
    dates.includes(saved.anchoredDate)
  ) {
    if (
      previous?.tripId === visit.tripId &&
      previous.generation === visit.generation &&
      previous.today === visit.today &&
      previous.phase === visit.phase
    )
      return saved;
    if (visit.phase !== "Active") {
      if (
        saved.anchor?.key === dayFeedTripHeaderKey ||
        (visit.phase === "Past" && savedPhase && savedPhase !== "Past")
      )
        return top();
      return dayPosition(saved.anchoredDate);
    }
  }
  return visit.phase === "Active" && visit.today ? dayPosition(visit.today) : top();
}

// Resolve only against rows already authorized and rendered by this itinerary.
export function targetAnchor<T>(rows: readonly DayWindowRow<T>[], target?: DayTarget) {
  if (!target?.ids.length) return null;
  const ids = new Set(target.ids);
  const row = rows.find(
    (r) =>
      (!target.date || r.date === target.date) &&
      r.sources?.some(
        (key) =>
          ids.has(key.itemId) && (!target.role || target.role === key.projectionRole),
      ),
  );
  return row ? { key: row.key, date: row.date, within: 0 } : null;
}

export function showTodayShortcut(
  visit: DayVisit | null,
  range: { first: string; last: string } | null,
) {
  return !!(
    visit?.phase === "Active" &&
    visit.today &&
    range &&
    (visit.today < range.first || visit.today > range.last)
  );
}

import { validateCalendarDate } from "./dayReadModel";
import type { JourneySnapshotItem as Item } from "./journeySnapshot";

export type DestinationArea = { identity: string; label: string; qualifier?: string };
type Area = DestinationArea;
export type DayDestination =
  | { kind: "unresolved" }
  | { kind: "single"; source: "activity" | "stay"; area: Area }
  | { kind: "route"; source: "stay"; from: Area; to: Area };
const unresolvedDayHeaderDestination = { kind: "unresolved" } as const;
function structuredArea(item: Item, source: "accepted" | "authored"): Area | null {
  const place = item.place;
  if (!place) return null;
  // Unconfirmed provider suggestions also occupy the authored address columns.
  if (
    source === "authored" &&
    place.spatialProvenanceRefs?.acceptance === "UNACCEPTED_PROVIDER_DRAFT"
  )
    return null;
  // Keep the three fields from one source. A partial address must never
  // acquire a country or locality from a different address.
  const locality = place[`${source}AddressLocality`]?.trim(),
    region = place[`${source}AddressRegion`]?.trim(),
    country = place[`${source}AddressCountry`]?.trim();
  if (!country || (!locality && !region)) return null;
  return {
    identity: JSON.stringify([country, region ?? null, locality ?? null]),
    label: locality || region!,
    qualifier: locality && region ? `${region}, ${country}` : country,
  };
}
export type DestinationEvidence = {
  family: "P1" | "P3";
  start: string;
  end: string;
  area: Area | null;
};
export function destinationEvidence(
  item: Item,
  tripId: string,
): DestinationEvidence | null {
  if (
    item.tripId !== tripId ||
    (item.family !== "P1" && item.family !== "P3") ||
    item.hidden ||
    ["cancelled", "skipped"].includes(String(item.status)) ||
    item.visibility !== "GROUP" ||
    item.participation.mode !== "WHOLE_GROUP"
  )
    return null;
  const schedule = item.schedule as {
    start?: { localDate?: string };
    end?: { localDate?: string };
  };
  const start = schedule.start?.localDate;
  const end = schedule.end?.localDate ?? (item.family === "P1" ? start : undefined);
  if (!start || !end || end < start) return null;
  try {
    validateCalendarDate(start);
    validateCalendarDate(end);
  } catch {
    return null;
  }
  const area = structuredArea(item, "accepted") ?? structuredArea(item, "authored");
  return { family: item.family, start, end, area };
}

type Areas = ReadonlyMap<string, Area>;
export function solveDestinationAreas({
  stays,
  missingStays,
  places,
  activities,
  departures,
  arrivals,
  endpointCount,
}: {
  stays: number;
  missingStays: number;
  places: Areas;
  activities: Areas;
  departures: Areas;
  arrivals: Areas;
  endpointCount: number;
}): DayDestination {
  if (!stays)
    return activities.size === 1
      ? { kind: "single", source: "activity", area: activities.values().next().value! }
      : unresolvedDayHeaderDestination;
  if (missingStays) return unresolvedDayHeaderDestination;
  if (places.size === 1)
    return { kind: "single", source: "stay", area: places.values().next().value! };
  if (endpointCount !== stays || departures.size !== 1 || arrivals.size !== 1)
    return unresolvedDayHeaderDestination;
  return {
    kind: "route",
    source: "stay",
    from: departures.values().next().value!,
    to: arrivals.values().next().value!,
  };
}

export function solveDayDestination(
  active: Iterable<DestinationEvidence>,
  date: string,
): DayDestination {
  const places = new Map<string, Area>(),
    activities = new Map<string, Area>(),
    departures = new Map<string, Area>(),
    arrivals = new Map<string, Area>();
  let stays = 0,
    missingStays = 0,
    endpointCount = 0;
  for (const { family, area, start, end } of active) {
    if (family === "P1") {
      if (area) activities.set(area.identity, area);
      continue;
    }
    stays++;
    if (!area) {
      missingStays++;
      continue;
    }
    places.set(area.identity, area);
    if (start < date && end === date) {
      departures.set(area.identity, area);
      endpointCount++;
    } else if (start === date && end > date) {
      arrivals.set(area.identity, area);
      endpointCount++;
    }
  }
  return solveDestinationAreas({
    stays,
    missingStays,
    places,
    activities,
    departures,
    arrivals,
    endpointCount,
  });
}

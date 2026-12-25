import type { createTripDayFeedReader } from "@/data/repositories/tripDayFeedRepository";
import type { JourneySnapshotItem as Item } from "@/domain/trip/journeySnapshot";
import { destinationEvidence, solveDayDestination } from "@/domain/trip/dayDestination";
import { validateCalendarDate } from "@/domain/trip/dayReadModel";
import {
  unresolvedDayHeaderDestination,
  type DayHeaderDestination,
} from "./dayHeaderPresentation";

type Read = Awaited<ReturnType<ReturnType<typeof createTripDayFeedReader>["trip"]>>;
export type DayHeaderDestinationRead = {
  tripId: string;
  accountId: string;
  generation: number;
  items: readonly Item[];
};
export function dayHeaderDestinationRead(
  read: Read | null,
): DayHeaderDestinationRead | null {
  if (!read) return null;
  const tripId = read.observed?.projection.tripId ?? read.localManual?.scope.tripId;
  if (!tripId) return null;
  const local = read.localManual?.items ?? [],
    localIds = new Set(local.map((item) => item.itemId));
  const accepted =
    read.observed?.projection.version === 2 ? read.observed.projection.items : [];
  return {
    ...read.scope,
    tripId,
    items: [...accepted.filter((item) => !localIds.has(item.itemId)), ...local],
  };
}
export function resolveDayHeaderDestination(
  read: DayHeaderDestinationRead,
  date: string,
): DayHeaderDestination {
  try {
    validateCalendarDate(date);
  } catch {
    return unresolvedDayHeaderDestination;
  }
  const evidence = read.items.flatMap((item) => {
    const entry = destinationEvidence(item, read.tripId);
    return entry && entry.start <= date && date <= entry.end ? [entry] : [];
  });
  const result = solveDayDestination(evidence, date);
  if (result.kind === "unresolved") return unresolvedDayHeaderDestination;
  return {
    kind: result.kind,
    source: result.source,
    label:
      result.kind === "single"
        ? result.area.label
        : `${result.from.label} → ${result.to.label}`,
  };
}

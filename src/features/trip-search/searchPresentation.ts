import type { SearchCategory, SearchResult } from "@/domain/trip/tripSearch";
import { manualItineraryTypes } from "@/features/day-feed/manualItineraryTypes";
import { transportMode } from "@/features/day-feed/transportReadPresentation";

export function searchResultType(item: SearchResult) {
  if (item.category === "TRIPS")
    return { icon: "suitcase", labelKey: "comprehensiveSearch.categoryTrips" } as const;
  if (item.family === "P5" && item.transportSubtype) {
    const { icon, key } = transportMode(item.transportSubtype);
    return { icon, labelKey: key };
  }
  return (
    manualItineraryTypes.find((type) => type.enabled && type.id === item.family) ??
    ({ icon: "list.bullet", labelKey: "comprehensiveSearch.categoryItinerary" } as const)
  );
}

export function searchRows(results: readonly SearchResult[]) {
  return [
    ...new Map(
      results.map((row) => [`${row.category}/${row.tripId}/${row.id}`, row]),
    ).values(),
  ].sort(
    (a, b) =>
      a.rank - b.rank || a.tripId.localeCompare(b.tripId) || a.id.localeCompare(b.id),
  );
}
export function filterSearchRows(
  results: readonly SearchResult[],
  category: SearchCategory,
) {
  return searchRows(results).filter(
    (row) => category === "ALL" || row.category === category,
  );
}

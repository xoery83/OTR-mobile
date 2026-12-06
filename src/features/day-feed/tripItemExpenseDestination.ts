import type { CoreItem } from "@/domain/trip/tripCoreV2";

export function tripItemExpenseDestination(
  tripId: string,
  itemId: string,
  generation: number,
  sourceItemFamily: CoreItem["experience_family"],
  suggestedTitle?: string,
  suggestedDate?: string,
) {
  return {
    pathname: "/trip-item-expense" as const,
    params: {
      journeyId: tripId,
      returnTo: "source",
      suggestedTitle,
      suggestedDate,
      mode: "manual",
      sourceItemId: itemId,
      sourceItemFamily,
      sourceItemGeneration: String(generation),
    },
  };
}

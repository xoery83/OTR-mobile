export function tripItemExpenseDestination(
  tripId: string,
  itemId: string,
  generation: number,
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
      sourceItemGeneration: String(generation),
    },
  };
}

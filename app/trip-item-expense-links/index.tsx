import { useLocalSearchParams } from "expo-router";
import { LinkedExpenseManagement } from "@/features/day-feed/LinkedItemExpenses";

export default function TripItemExpenseLinksRoute() {
  const params = useLocalSearchParams<{ tripId?: string; itemId?: string; generation?: string }>();
  const tripId = typeof params.tripId === "string" ? params.tripId : "";
  const itemId = typeof params.itemId === "string" ? params.itemId : "";
  const generation = Number(params.generation ?? NaN);
  return (
    <LinkedExpenseManagement key={JSON.stringify([tripId, itemId, generation])}
      tripId={tripId} itemId={itemId} generation={generation} />
  );
}

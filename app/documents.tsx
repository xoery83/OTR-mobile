import { useLocalSearchParams } from "expo-router";
import { TripSectionFrame } from "@/components/TripSectionFrame";
import DocumentsScreen from "@/features/documents/DocumentsScreen";

export default function DocumentsRoute() {
  const { fromTripHome } = useLocalSearchParams<{ fromTripHome?: string }>();
  return (
    <TripSectionFrame shell={false} expand={fromTripHome === "1"}>
      <DocumentsScreen />
    </TripSectionFrame>
  );
}

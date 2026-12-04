import { useLocalSearchParams, useSegments } from "expo-router";
import { SheetRouteLayout } from "@/components/SheetRouteLayout";
import { interceptTripMetadataClose } from "@/features/day-feed/tripMetadataSheet";
import { useUiTheme } from "@/ui/theme";

export default function TripMetadataSheetLayout() {
  const { invocation } = useLocalSearchParams<{ invocation?: string }>();
  const segments: readonly string[] = useSegments();
  const colors = useUiTheme();
  return (
    <SheetRouteLayout
      immersive
      safeAreaBackgroundColor={segments[1] === "dates" ? colors.background : undefined}
      interceptClose={() => interceptTripMetadataClose(invocation)}
    />
  );
}

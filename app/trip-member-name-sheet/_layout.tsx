import { useLocalSearchParams } from "expo-router";
import { SheetRouteLayout } from "@/components/SheetRouteLayout";
import { tripMembersInvocations } from "@/features/day-feed/hostedTripMembers";
import { useUiTheme } from "@/ui/theme";

export default function TripMemberNameSheetLayout() {
  const { invocation } = useLocalSearchParams<{ invocation?: string }>();
  const colors = useUiTheme();
  return <SheetRouteLayout fitToContent guardNativeBack dismissFromBody={false}
    safeAreaBackgroundColor={colors.surface}
    interceptClose={() => tripMembersInvocations.isNameEditorBusy(invocation)} />;
}

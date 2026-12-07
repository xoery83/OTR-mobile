import { Stack, usePathname } from "expo-router";
import { useCallback, useMemo, useRef } from "react";
import { SheetRouteLayout } from "@/components/SheetRouteLayout";
import { useUiTheme } from "@/ui/theme";
import { TripMembersExitContext } from "@/features/day-feed/hostedTripMembers";

export const unstable_settings = { initialRouteName: "index" };

export default function TripMembersSheetLayout() {
  const colors = useUiTheme();
  const pathname = usePathname();
  const compact = pathname === "/trip-members-sheet/invitation";
  const handler = useRef<(() => void) | null>(null);
  const allowed = useRef(false);
  const exit = useMemo(() => ({
    register(close: () => void) {
      handler.current = close;
      return () => { if (handler.current === close) handler.current = null; };
    },
    allowClose() { allowed.current = true; },
  }), []);
  const interceptClose = useCallback(() => {
    if (allowed.current) {
      allowed.current = false;
      return false;
    }
    if (!handler.current) return false;
    handler.current();
    return true;
  }, []);
  return (
    <TripMembersExitContext.Provider value={exit}>
      <SheetRouteLayout immersive={!compact} fitToContent={compact} interceptClose={interceptClose}
        safeAreaBackgroundColor={compact ? colors.surface : undefined}>
        <Stack.Screen name="person-actions" options={{
          presentation: "transparentModal",
          animation: "none",
          contentStyle: { backgroundColor: colors.transparent },
          headerShown: false,
        }} />
      </SheetRouteLayout>
    </TripMembersExitContext.Provider>
  );
}

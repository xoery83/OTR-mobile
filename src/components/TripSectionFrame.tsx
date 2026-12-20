import { useEffect, useState, type ReactNode } from "react";
import { AccessibilityInfo, Animated, Easing, StyleSheet } from "react-native";
import { useLocalSearchParams, usePathname } from "expo-router";
import {
  BottomTabBarHeightContext,
  BottomTabBarHeightCallbackContext,
} from "expo-router/js-tabs";
import { ExperienceBottomShell } from "./ExperienceBottomShell";
import { subscribeTripHomeExpansion } from "./tripHomeExpansion";
import { bottomBarVisible } from "./bottomBarVisibility";
import type { UpdatesAction } from "@/features/updates/UpdatesActionContext";
import type { LedgerExpenseTarget } from "@/features/ledger/LedgerExpenseTargetContext";

// Always leave the native navigator in charge of the interactive back transition.
export function TripSectionFrame({
  children,
  pathname: ownPath,
  shell = true,
  expand = false,
  updatesAction,
  ledgerExpenseTarget,
}: {
  children: ReactNode;
  pathname?: string;
  shell?: boolean;
  expand?: boolean;
  updatesAction?: UpdatesAction | null;
  ledgerExpenseTarget?: LedgerExpenseTarget | null;
}) {
  const activePath = usePathname();
  const localParams = useLocalSearchParams<{ tripId?: string; view?: string }>();
  const pathname = ownPath ?? activePath;
  const [height, setHeight] = useState(0);
  const [scale] = useState(() => new Animated.Value(1));

  useEffect(() => {
    let mounted = true;
    let animation: Animated.CompositeAnimation | undefined;
    const animate = () => {
      void AccessibilityInfo.isReduceMotionEnabled().then((reduceMotion) => {
        if (!mounted || reduceMotion) return;
        animation?.stop();
        scale.setValue(0.975);
        animation = Animated.timing(scale, {
          toValue: 1,
          duration: 220,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        });
        animation.start();
      }).catch(() => {});
    };
    if (expand) animate();
    const unsubscribe = ownPath === "/trip-home"
      ? subscribeTripHomeExpansion((tripId) => {
          if (tripId === localParams.tripId) animate();
        })
      : undefined;
    return () => {
      mounted = false;
      unsubscribe?.();
      animation?.stop();
    };
  }, [expand, localParams.tripId, ownPath, scale]);

  return (
    <BottomTabBarHeightContext.Provider value={height}>
      <BottomTabBarHeightCallbackContext.Provider value={setHeight}>
        <Animated.View style={[styles.fill, { transform: [{ scale }] }]}>
          {children}
          {shell && bottomBarVisible(pathname) ? (
            <ExperienceBottomShell
              visible
              pathname={pathname}
              updatesAction={updatesAction}
              ledgerExpenseTarget={ledgerExpenseTarget}
              routeParams={pathname === "/trip-home" || pathname === "/trip-day" ? localParams : undefined}
            />
          ) : null}
        </Animated.View>
      </BottomTabBarHeightCallbackContext.Provider>
    </BottomTabBarHeightContext.Provider>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});

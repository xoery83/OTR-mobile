import type { UpdatesAction } from "@/features/updates/UpdatesActionContext";
import type { LedgerExpenseTarget } from "@/features/ledger/LedgerExpenseTargetContext";
import { openHostedTripCreate } from "@/features/day-feed/hostedTripCreate";
import { releaseStartTrip, stageStartTrip } from "@/features/sheet-navigation/startTripHandoff";
import { releaseStaleHostedQuickAdd } from "@/features/sheet-navigation/quickAddHandoff";
import { openTripHome } from "./openTripHome";
import { openTripSection } from "./openTripSection";
import { isTripWorkspacePath } from "./tripShellNavigation";
import { shellShowsUpdates } from "./bottomBarVisibility";
import { useUpdatesSignal } from "@/features/updates/useUpdatesSignal";
import { requireOptionalNativeModule } from "expo-modules-core";
import type { ComponentType } from "react";
import type { GlassViewProps } from "expo-glass-effect";
import {
  getAccountGeneration,
  subscribeAccountGeneration,
} from "@/data/auth/accountGeneration";
import { TripQuickAddMenu } from "./TripQuickAddMenu";
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { BottomTabBarHeightCallbackContext } from "expo-router/js-tabs";
import {
  captureAccountScope,
  assertAccountRequestGeneration,
} from "@/data/auth/accountRequestContext";
import { requireActiveUserId } from "@/data/auth/authRepository";
import { getDefaultLedgerReportingRepository } from "@/data/repositories/defaultLedgerReportingRepository";
import { canEditLedgerExpense } from "@/data/repositories/ledgerExpenseEditAccess";
import { UiText as Text } from "@/ui/controls";
import { router, useGlobalSearchParams, useNavigationContainerRef, usePathname } from "expo-router";
import {
  AccessibilityInfo,
  Alert,
  Pressable,
  StyleSheet,
  View,
  useWindowDimensions,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { AppIcon } from "@/components/AppIcon";
import { useTripView } from "@/features/day-feed/TripViewContext";
import { formatUiNumber, t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { visual } from "@/ui/visual";

// S1 exposes only a selected, account-generation-scoped accepted Day.
// The Today route performs the owning read again after navigation.
function installedGlassView(): ComponentType<GlassViewProps> | null {
  try {
    const module = requireOptionalNativeModule<{
      isLiquidGlassAvailable?: boolean;
      isGlassEffectAPIAvailable?: boolean;
    }>("ExpoGlassEffect");
    if (
      module?.isLiquidGlassAvailable !== true ||
      module.isGlassEffectAPIAvailable !== true
    )
      return null;
    return (require("expo-glass-effect") as typeof import("expo-glass-effect")).GlassView;
  } catch {
    return null;
  }
}
const Glass = installedGlassView();
const Material = Glass ?? View;
type ShellParams = { journeyId?: string; view?: string; tripId?: string };

export function ExperienceBottomShell({
  visible,
  pathname,
  updatesAction,
  routeParams,
  ledgerExpenseTarget,
}: {
  visible: boolean;
  pathname: string;
  updatesAction?: UpdatesAction | null;
  routeParams?: ShellParams;
  ledgerExpenseTarget?: LedgerExpenseTarget | null;
}) {
  useUiLocale();
  const colors = useUiTheme();
  const styles = useThemedStyles(createStyles);
  const largeText = useWindowDimensions().fontScale > 1.5;
  const activePath = usePathname();
  const rootNavigation = useNavigationContainerRef() as { getCurrentRoute(): { key: string } | undefined };
  const onHeightChange = useContext(BottomTabBarHeightCallbackContext);
  const [reducedTransparency, setReducedTransparency] = useState(false);
  useEffect(() => {
    let active = true,
      eventObserved = false;
    const initial = AccessibilityInfo?.isReduceTransparencyEnabled?.();
    void initial
      ?.then((value) => {
        if (active && !eventObserved) setReducedTransparency(value);
      })
      .catch(() => {});
    const subscription = AccessibilityInfo?.addEventListener?.(
      "reduceTransparencyChanged",
      (value) => {
        eventObserved = true;
        if (active) setReducedTransparency(value);
      },
    );
    return () => {
      active = false;
      subscription?.remove();
    };
  }, []);
  const {
    view,
    workingTrip,
    resumeView,
    resume,
    quickActions,
    dayShellChrome,
    reportManualOutcome,
    retiredTripIds,
    isTripRetired,
  } = useTripView();
  const activeParams = useGlobalSearchParams<ShellParams>();
  const params = routeParams ?? activeParams;
  const isDay =
    pathname === "/" || pathname === "/trip-day" ||
    (isTripWorkspacePath(pathname) && params.view === "day");
  const generation = useSyncExternalStore(
    subscribeAccountGeneration,
    getAccountGeneration,
  );
  const routeTripId = isTripWorkspacePath(pathname) && typeof params.tripId === "string"
    ? params.tripId : null;
  const dayTripId = view?.tripId ??
    (workingTrip?.generation === generation ? workingTrip.tripId : null);
  const contextualTripId = isDay
    ? !routeTripId || routeTripId === dayTripId ? dayTripId : null
    : routeTripId && !["trips", "create"].includes(params.view ?? "") ? routeTripId : null;
  const matchesRoute = (tripId: string) =>
    (!routeTripId || tripId === routeTripId) && !retiredTripIds?.has(tripId);
  const activeQuickActions =
    quickActions?.tripId === contextualTripId &&
    quickActions.generation === generation && matchesRoute(quickActions.tripId)
      ? quickActions
      : null;
  const shellTripId =
    activeQuickActions?.tripId ??
    (workingTrip?.generation === generation && matchesRoute(workingTrip.tripId)
      ? workingTrip.tripId
      : view?.generation === generation && matchesRoute(view.tripId)
        ? view.tripId
        : null);
  const quickAddTripId = contextualTripId === shellTripId ? contextualTripId : null;
  const unreadActionable = useUpdatesSignal(
    shellTripId ?? null,
    pathname,
    visible && params.view !== "create" && workingTrip?.generation === generation,
  );
  const targetKey = JSON.stringify([
    pathname,
    ledgerExpenseTarget?.journeyId,
    workingTrip?.tripId,
    quickAddTripId,
    generation,
    visible,
    params.view,
  ]);
  const renderedTarget = useMemo(() => Symbol(targetKey), [targetKey]);
  const currentTarget = useRef<symbol | null>(null);
  const hostedStartTrip = useRef<string | undefined>(undefined);
  const pendingManualCreate = useRef<{ routeKey: string; generation: number } | null>(null);
  useLayoutEffect(() => {
    const pending = pendingManualCreate.current;
    if (!pending) return;
    if (pending.generation !== generation || (activePath && activePath !== "/trip" && !activePath.startsWith("/import-plans"))) {
      pendingManualCreate.current = null;
      return;
    }
    if (activePath !== "/trip") return;
    // Present the native Create modal after the restored My Trips view has committed.
    const frame = requestAnimationFrame(() => {
      if (pendingManualCreate.current !== pending) return;
      pendingManualCreate.current = null;
      if (pending.generation === getAccountGeneration() && rootNavigation.getCurrentRoute()?.key === pending.routeKey) {
        if (!openHostedTripCreate(pending.routeKey, pending.generation))
          router.setParams({ tripId: "", date: "", zone: "", view: "create" });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [activePath, generation, rootNavigation]);
  useLayoutEffect(() => () => {
    releaseStartTrip(hostedStartTrip.current);
    pendingManualCreate.current = null;
  }, []);
  const quickAddOwner = useRef<{ target: symbol; scope: string; tripId: string } | null>(null);
  const quickAddScope = JSON.stringify([generation, workingTrip?.tripId, view?.tripId]);
  const sheetActive = activePath === "/import-plans" || activePath.startsWith("/import-plans/");
  useLayoutEffect(() => {
    if (!sheetActive) {
      quickAddOwner.current = quickAddTripId ? { target: renderedTarget, scope: quickAddScope, tripId: quickAddTripId } : null;
    } else if (quickAddOwner.current?.scope !== quickAddScope ||
        (routeTripId && quickAddOwner.current?.tripId !== routeTripId)) {
      quickAddOwner.current = null;
    }
  }, [quickAddTripId, quickAddScope, renderedTarget, routeTripId, sheetActive]);
  useLayoutEffect(() => () => { quickAddOwner.current = null; }, []);
  const isQuickAddOwnerCurrent = () =>
    quickAddTripId !== null &&
    generation === getAccountGeneration() &&
    !isTripRetired(quickAddTripId, generation) &&
    (renderedTarget === currentTarget.current || quickAddOwner.current?.target === renderedTarget);
  useLayoutEffect(() => {
    currentTarget.current = renderedTarget;
    return () => {
      currentTarget.current = null;
    };
  }, [renderedTarget]);
  useLayoutEffect(() => {
    releaseStaleHostedQuickAdd();
    return () => { queueMicrotask(releaseStaleHostedQuickAdd); };
  }, [quickAddScope, renderedTarget, sheetActive]);
  useLayoutEffect(() => {
    if (!visible || params.view === "create") {
      onHeightChange?.(0);
    }
  }, [visible, params.view, onHeightChange]);
  const tripList =
    pathname === "/trip" &&
    (!params.tripId || params.view === "trips" || params.view === "create");
  const updates = pathname === "/updates";
  const updatesDisabled = updatesAction?.disabled ?? true;
  const updatesInk = updatesDisabled ? colors.textSecondary : colors.accent;
  const ledger = pathname.startsWith("/expenses") && ledgerExpenseTarget;
  const startTrip = () => {
    if (generation !== getAccountGeneration() || renderedTarget !== currentTarget.current)
      return;
    const originalKey = rootNavigation.getCurrentRoute()?.key;
    if (!originalKey) return;
    const invocation = stageStartTrip(() => {
      if (generation === getAccountGeneration() && rootNavigation.getCurrentRoute()?.key === originalKey) {
        pendingManualCreate.current = { routeKey: originalKey, generation };
      }
    }, originalKey);
    if (invocation) {
      hostedStartTrip.current = invocation;
      router.push({ pathname: "/import-plans/start-trip", params: { invocation } });
    }
  };

  const openExpense = async (
    targetId: string,
    suggestedDate: string | null = null,
    fromHome = false,
    isTargetCurrent = () => renderedTarget === currentTarget.current,
  ) => {
    if (!isTargetCurrent() || generation !== getAccountGeneration()) return;
    try {
      const scope = await captureAccountScope(requireActiveUserId);
      const repo = await getDefaultLedgerReportingRepository();
      const [journeys, actor] = await Promise.all([
        repo.listJourneys(),
        repo.getActorContext(targetId),
      ]);
      assertAccountRequestGeneration(scope);
      if (!isTargetCurrent()) return;
      if (
        !journeys.some((journey) => journey.journeyId === targetId) ||
        !actor?.memberId ||
        !canEditLedgerExpense(actor.role, false)
      ) {
        Alert.alert(t("actionIsland.expenseUnavailable"));
        return;
      }
      router.push({
        // Keep Quick Add on the Trip stack so Back reveals its original screen.
        pathname: fromHome ? "/trip-item-expense" : "/expenses/new",
        params: {
          journeyId: targetId,
          returnTo: fromHome ? "home" : "source",
          ...(suggestedDate ? { suggestedDate } : {}),
        },
      });
    } catch {
      /* Stale or unavailable authority cannot open a new Expense. */
    }
  };
  if (!visible || params.view === "create") return null;
  const openMyTrips = () => {
    if (generation !== getAccountGeneration() || renderedTarget !== currentTarget.current)
      return;
    if (shellTripId) {
      openTripHome(shellTripId, pathname, params.view);
      return;
    }
    if (pathname === "/trip") router.setParams({ view: "trips" });
    else router.navigate({ pathname: "/trip", params: { view: "trips" } });
  };
  const chromeHidden =
    isDay &&
    dayShellChrome?.tripId === shellTripId &&
    dayShellChrome.generation === generation &&
    !dayShellChrome.navigationVisible;
  const navigationGlass = largeText ? null : Glass;
  const NavigationMaterial = navigationGlass ?? View;
  const destinations = tripList
    ? []
    : [
        <Pressable
          key="home"
          accessibilityRole="button"
          accessibilityLabel={t(shellTripId ? "shell.home" : "dayFeed.myTrips")}
          accessibilityHint={shellTripId ? undefined : t("shell.openMyTrips")}
          accessibilityState={{ selected: isTripWorkspacePath(pathname) && !isDay }}
          onPress={openMyTrips}
          style={[
            styles.destination,
            largeText && styles.largeDestination,
            isTripWorkspacePath(pathname) && !isDay && styles.selectedDestination,
          ]}
        >
          <AppIcon
            size={visual.bottomShell.icon}
            name="house"
            color={
              isTripWorkspacePath(pathname) && !isDay ? colors.accent : colors.textPrimary
            }
          />
          <Text
            numberOfLines={largeText ? undefined : 1}
            style={[
              styles.label,
              isTripWorkspacePath(pathname) && !isDay && styles.activeLabel,
            ]}
          >
            {t(shellTripId ? "shell.home" : "dayFeed.myTrips")}
          </Text>
        </Pressable>,
        shellTripId ? (
          <Pressable
            key="day"
            accessibilityRole="button"
            accessibilityLabel={t("shell.day")}
            accessibilityHint={t("shell.openSelectedDay")}
            accessibilityState={{ selected: isDay }}
            onPress={() => {
              if (
                generation !== getAccountGeneration() ||
                renderedTarget !== currentTarget.current
              )
                return;
              if (isDay && dayShellChrome?.tripId === shellTripId &&
                  dayShellChrome.generation === generation && dayShellChrome.resetDay) {
                dayShellChrome.resetDay();
                return;
              }
              const savedDay = resumeView ?? view;
              if (
                savedDay?.tripId === shellTripId &&
                savedDay.generation === generation
              ) {
                resume();
                openTripSection(pathname, {
                  pathname: "/trip-day",
                  params: {
                    tripId: savedDay.tripId,
                    view: "day",
                    dayIntent: "continue",
                    date: savedDay.date,
                    zone: savedDay.zone ?? "",
                    viewMode: savedDay.zone === null ? "FLOATING" : "NAMED_ZONE",
                  },
                });
              } else if (activeQuickActions?.chooseDay) {
                activeQuickActions.chooseDay();
              } else {
                openTripSection(pathname, {
                  pathname: "/trip-day",
                  params: { tripId: shellTripId, view: "day" },
                });
              }
            }}
            style={[
              styles.destination,
              largeText && styles.largeDestination,
              isDay && styles.selectedDestination,
            ]}
          >
            <AppIcon
              size={visual.bottomShell.icon}
              name="calendar"
              color={isDay ? colors.accent : colors.textPrimary}
            />
            <Text
              numberOfLines={largeText ? undefined : 1}
              style={[styles.label, isDay && styles.activeLabel]}
            >
              {t("shell.day")}
            </Text>
          </Pressable>
        ) : null,
        shellTripId ? (
          <Pressable
            key="ledger"
            accessibilityRole="button"
            accessibilityLabel={t("navigation.ledger")}
            accessibilityState={{ selected: pathname.startsWith("/expenses") }}
            onPress={() => {
              if (
                generation !== getAccountGeneration() ||
                renderedTarget !== currentTarget.current
              )
                return;
              openTripSection(pathname, {
                pathname: "/expenses",
                params: { journeyId: shellTripId },
              });
            }}
            style={[
              styles.destination,
              largeText && styles.largeDestination,
              pathname.startsWith("/expenses") && styles.selectedDestination,
            ]}
          >
            <AppIcon
              size={visual.bottomShell.icon}
              name="list.bullet.rectangle"
              color={
                pathname.startsWith("/expenses") ? colors.accent : colors.textPrimary
              }
            />
            <Text
              numberOfLines={largeText ? undefined : 1}
              style={[
                styles.label,
                pathname.startsWith("/expenses") && styles.activeLabel,
              ]}
            >
              {t("navigation.ledger")}
            </Text>
          </Pressable>
        ) : null,
        shellShowsUpdates(pathname, params, Boolean(shellTripId)) ? (
          <Pressable
            key="updates"
            accessibilityRole="button"
            accessibilityLabel={t("updates.title")}
            accessibilityHint={
              unreadActionable && unreadActionable > 0
                ? t("updates.unreadActionableBadge", {
                    count: formatUiNumber(unreadActionable),
                  })
                : undefined
            }
            accessibilityState={{ selected: pathname === "/updates" }}
            onPress={() => {
              if (!shellTripId || generation !== getAccountGeneration() ||
                  renderedTarget !== currentTarget.current) return;
              openTripSection(pathname, {
                pathname: "/updates",
                params: { tripId: shellTripId },
              });
            }}
            style={[
              styles.destination,
              largeText && styles.largeDestination,
              pathname === "/updates" && styles.selectedDestination,
            ]}
          >
            <View style={styles.badgeAnchor}>
              <AppIcon
                size={visual.bottomShell.icon}
                name="bell"
                color={pathname === "/updates" ? colors.accent : colors.textPrimary}
              />
              {unreadActionable && unreadActionable > 0 ? (
                <View
                  style={styles.badge}
                  accessibilityElementsHidden
                  importantForAccessibility="no-hide-descendants"
                >
                  <Text style={styles.badgeText}>{formatUiNumber(unreadActionable)}</Text>
                </View>
              ) : null}
            </View>
            <Text
              numberOfLines={largeText ? undefined : 1}
              style={[styles.label, pathname === "/updates" && styles.activeLabel]}
            >
              {t("updates.title")}
            </Text>
          </Pressable>
        ) : null,
      ].filter(Boolean);
  return (
    <SafeAreaView
      edges={["bottom", "left", "right"]}
      pointerEvents="box-none"
      onLayout={({ nativeEvent }) => onHeightChange?.(nativeEvent.layout.height)}
      style={styles.safe}
    >
      <View
        pointerEvents={chromeHidden ? "none" : "box-none"}
        accessibilityElementsHidden={chromeHidden}
        importantForAccessibility={chromeHidden ? "no-hide-descendants" : "auto"}
        style={[
          styles.row,
          tripList && styles.actionsOnly,
          largeText && styles.largeRow,
          chromeHidden && { opacity: 0 },
        ]}
      >
        {!tripList ? (
          <NavigationMaterial
            {...(navigationGlass
              ? {
                  glassEffectStyle: "clear" as const,
                  isInteractive: true,
                  tintColor: reducedTransparency
                    ? colors.surface
                    : colors.floatingSurface,
                }
              : {})}
            style={[
              styles.navigationIsland,
              navigationGlass && styles.nativeMaterial,
              reducedTransparency && styles.reducedMaterial,
              largeText && styles.largeNavigationIsland,
            ]}
          >
            {largeText ? (
              <>
                <View style={styles.destinationRow}>{destinations.slice(0, 2)}</View>
                {destinations.length > 2 ? (
                  <View style={styles.destinationRow}>{destinations.slice(2)}</View>
                ) : null}
              </>
            ) : (
              destinations
            )}
          </NavigationMaterial>
        ) : null}
        {!tripList && !ledger && !updates && quickAddTripId ? (
          <Material
            {...(Glass
              ? {
                  glassEffectStyle: "clear" as const,
                  isInteractive: true,
                  tintColor: reducedTransparency
                    ? colors.surface
                    : colors.floatingSurface,
                }
              : {})}
            style={[
              styles.actionIsland,
              Glass && styles.nativeMaterial,
              reducedTransparency && styles.reducedMaterial,
            ]}
          >
            <TripQuickAddMenu
              key={`${targetKey}:${generation}`}
              tripId={quickAddTripId}
              date={
                isDay
                  ? resumeView?.tripId === view?.tripId &&
                    resumeView?.generation === view?.generation
                    ? resumeView?.date
                    : view?.date
                  : undefined
              }
              getSuggestedDate={
                isDay && dayShellChrome?.tripId === quickAddTripId &&
                dayShellChrome.generation === generation
                  ? dayShellChrome.getQuickAddDate
                  : undefined
              }
              showDate={isDay}
              triggerStyle={styles.action}
              onManualSaved={(id) => {
                if (!isQuickAddOwnerCurrent()) return;
                reportManualOutcome(quickAddTripId, generation, id);
              }}
              photos={
                activeQuickActions?.photos
                  ? () => {
                      if (!isQuickAddOwnerCurrent()) return;
                      router.navigate({
                        pathname: "/trip-home",
                        params: { tripId: quickAddTripId, view: "home" },
                      });
                      activeQuickActions.photos?.();
                    }
                  : undefined
              }
              addTraveler={!isDay && activeQuickActions?.addTraveler ? {
                available: () => isQuickAddOwnerCurrent() && activeQuickActions.addTraveler?.available() === true,
                open: () => {
                  if (isQuickAddOwnerCurrent()) activeQuickActions.addTraveler?.open();
                },
              } : undefined}
              canOpenCapture={isQuickAddOwnerCurrent}
              isCurrentOwner={isQuickAddOwnerCurrent}
              capture={() => {
                if (!isQuickAddOwnerCurrent()) return;
                router.navigate({
                  pathname: "/import-plans",
                  params: {
                    tripId: quickAddTripId,
                    origin: "TRIP",
                    originGeneration: String(generation),
                  },
                });
              }}
              expense={(date) => {
                void openExpense(quickAddTripId, date, true, isQuickAddOwnerCurrent);
              }}
            />
          </Material>
        ) : null}
        {tripList || ledger || updates ? (
          <Material
            {...(Glass
              ? {
                  glassEffectStyle: "clear" as const,
                  isInteractive: true,
                  tintColor: reducedTransparency
                    ? colors.surface
                    : colors.floatingSurface,
                }
              : {})}
            style={[
              styles.actionIsland,
              Glass && styles.nativeMaterial,
              reducedTransparency && styles.reducedMaterial,
            ]}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t(
                updates ? "updates.markAll" : ledger ? "ledger.addExpense" : "actionIsland.startTrip",
              )}
              disabled={updates && updatesDisabled}
              accessibilityState={updates ? { disabled: updatesDisabled } : undefined}
              onPress={
                updates ? updatesAction?.onPress : ledger
                  ? () => {
                      void openExpense(ledger.journeyId, null, false, () =>
                        renderedTarget === currentTarget.current &&
                        !isTripRetired(ledger.journeyId, generation) &&
                        ledger.isCurrent(),
                      );
                    }
                  : startTrip
              }
              style={styles.action}
            >
              {updates ? (
                <View style={styles.doubleCheck}>
                  <AppIcon size={visual.bottomShell.icon} name={{ ios: "checkmark", android: "check", web: "check" }} color={updatesInk} />
                  <View style={styles.overlappingCheck}>
                    <AppIcon size={visual.bottomShell.icon} name={{ ios: "checkmark", android: "check", web: "check" }} color={updatesInk} />
                  </View>
                </View>
              ) : <AppIcon size={visual.bottomShell.icon} name="plus" color={colors.accent} />}
            </Pressable>
          </Material>
        ) : null}
      </View>
    </SafeAreaView>
  );
}

const createStyles = (c: UiColors) =>
  StyleSheet.create({
    safe: {
      position: "absolute",
      bottom: 0,
      left: 0,
      right: 0,
      backgroundColor: c.transparent,
    },
    nativeMaterial: { backgroundColor: c.transparent },
    reducedMaterial: { backgroundColor: c.surface },
    actionsOnly: { justifyContent: "flex-end" },
    row: {
      paddingHorizontal: visual.space.page,
      paddingTop: visual.space.heading,
      paddingBottom: visual.space.heading,
      flexDirection: "row",
      justifyContent: "space-between",
      gap: visual.space.heading,
    },
    largeRow: { paddingBottom: visual.space.section },
    navigationIsland: {
      flex: 1,
      padding: visual.bottomShell.gap,
      minHeight: visual.bottomShell.height,
      shadowColor: c.shadow,
      shadowOpacity: 0.08,
      shadowRadius: visual.space.heading,
      shadowOffset: { width: 0, height: 2 },
      backgroundColor: c.surface,
      borderColor: c.separator,
      borderWidth: StyleSheet.hairlineWidth,
      borderRadius: visual.radius.pill,
      flexDirection: "row",
    },
    largeNavigationIsland: { flexDirection: "column", minWidth: 0 },
    destinationRow: { flexDirection: "row" },
    actionIsland: {
      alignSelf: "center",
      minWidth: visual.bottomShell.height,
      minHeight: visual.bottomShell.height,
      alignItems: "center",
      justifyContent: "center",
      shadowColor: c.shadow,
      shadowOpacity: 0.08,
      shadowRadius: visual.space.heading,
      shadowOffset: { width: 0, height: 2 },
      backgroundColor: c.surface,
      borderColor: c.separator,
      borderWidth: StyleSheet.hairlineWidth,
      borderRadius: visual.radius.pill,
    },
    doubleCheck: { flexDirection: "row", alignItems: "center" },
    overlappingCheck: { marginLeft: -visual.space.card },
    action: {
      minWidth: visual.bottomShell.height,
      minHeight: visual.bottomShell.height,
      alignItems: "center",
      justifyContent: "center",
    },
    destination: {
      flex: 1,
      minWidth: 0,
      minHeight: 44,
      paddingHorizontal: visual.bottomShell.gap,
      flexDirection: "column",
      paddingVertical: visual.bottomShell.gap,
      borderRadius: visual.radius.card,
      alignItems: "center",
      justifyContent: "center",
      gap: visual.bottomShell.gap,
    },
    largeDestination: {
      minHeight: 76,
      paddingVertical: visual.space.card,
    },
    badgeAnchor: { position: "relative" },
    badge: {
      position: "absolute",
      top: -visual.space.heading,
      right: -visual.space.card,
      borderRadius: visual.radius.pill,
      backgroundColor: c.destructiveSurface,
      paddingHorizontal: visual.space.heading / 2,
    },
    badgeText: { ...visual.type.meta, color: c.destructive },
    selectedDestination: { backgroundColor: c.floatingSelected },
    label: {
      ...visual.type.navigation,
      color: c.textSecondary,
      textShadowColor: c.background,
      textShadowOffset: { width: 0, height: 0 },
      textShadowRadius: 1,
      textAlign: "center",
      flexShrink: 1,
    },
    activeLabel: { color: c.accent },
  });

import { hostedManualItineraryEnabled, readManualItinerary, releaseManualItinerary, stageManualItinerary } from "@/features/day-feed/hostedManualItinerary";
import { router, useFocusEffect } from "expo-router";
import { SheetRoutePanel } from "@/components/SheetRoutePanel";
import { hostedImportEnabled } from "@/features/capture/hostedImport";
import { stageHostedQuickAdd } from "@/features/sheet-navigation/quickAddHandoff";
import { readLocalTripPrincipal } from "@/data/auth/localTripAccess";
import { ManualItineraryContent } from "@/features/day-feed/ManualItineraryContent";
import {
  getAccountGeneration,
  subscribeAccountGeneration,
} from "@/data/auth/accountGeneration";
import { readCaptureTripPrior } from "@/features/capture/captureTripPrior";
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { AppIcon } from "./AppIcon";
import { SheetHeader } from "./SheetHeader";
import { UiButton, UiText } from "@/ui/controls";
import { UiDatePicker, UiFormRow } from "@/ui/forms";
import { formatUiDate, t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { visual } from "@/ui/visual";
import { validateCalendarDate } from "@/domain/trip/dayReadModel";
import {
  captureAccountScope,
  assertAccountRequestGeneration,
} from "@/data/auth/accountRequestContext";
import { requireActiveUserId } from "@/data/auth/authRepository";
import { getDefaultLedgerReportingRepository } from "@/data/repositories/defaultLedgerReportingRepository";
import { canEditLedgerExpense } from "@/data/repositories/ledgerExpenseEditAccess";

export function validSuggestedDate(value: string): string | null {
  try {
    return validateCalendarDate(value);
  } catch {
    return null;
  }
}
export function shiftSuggestedDate(value: string, direction: -1 | 1): string | null {
  const known = validSuggestedDate(value);
  if (!known) return null;
  const date = new Date(`${known}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + direction);
  return validSuggestedDate(date.toISOString().slice(0, 10));
}
export type TripQuickAddProps = {
  tripId: string;
  date?: string;
  showDate: boolean;
  itinerary?: (date: string | null) => void;
  onManualSaved?: (itemId: string) => void;
  photos?: () => void;
  expense: (date: string | null) => void;
  capture?: () => void;
  canOpenCapture?: () => boolean;
  isCurrentOwner?: () => boolean;
  triggerStyle: StyleProp<ViewStyle>;
};

export function TripQuickAddMenu(props: TripQuickAddProps) {
  return hostedImportEnabled ? <HostedQuickAddTrigger {...props} /> : <TripQuickAddPanel {...props} />;
}

function HostedQuickAddTrigger(props: TripQuickAddProps) {
  useUiLocale();
  const colors = useUiTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("actionIsland.addToTrip")}
      style={props.triggerStyle}
      onPress={() => router.navigate({
        pathname: "/import-plans/quick-add",
        params: { invocation: stageHostedQuickAdd(props) },
      })}
    >
      <AppIcon size={visual.bottomShell.icon} name="plus" color={colors.accent} />
    </Pressable>
  );
}

// Only menu-local weak context; no Feed, Focus, bookmark or Capture fact mutation.
export function TripQuickAddPanel({
  tripId, date, showDate, itinerary, onManualSaved, photos, expense, capture, canOpenCapture, isCurrentOwner, triggerStyle,
  hosted = false, closeHosted,
}: TripQuickAddProps & { hosted?: boolean; closeHosted?(action: () => void): void }) {
  useUiLocale();
  const colors = useUiTheme(),
    styles = useThemedStyles(createStyles);
  const generation = useSyncExternalStore(
    subscribeAccountGeneration,
    getAccountGeneration,
  );
  const [manual, setManual] = useState(false);
  const [localOnly, setLocalOnly] = useState(true);
  const [openedScope, setOpenedScope] = useState<{
    tripId: string;
    generation: number;
  } | null>(null);
  const [visible, setVisible] = useState(hosted),
    [suggested, setSuggested] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerValue, setPickerValue] = useState(new Date());
  const [expenseReady, setExpenseReady] = useState(false);
  const [captureReady, setCaptureReady] = useState(false);
  const request = useRef(0);
  const openedContext = useRef<{ tripId: string; generation: number } | null>(null);
  const openingComposer = useRef(false);
  useFocusEffect(useCallback(() => { openingComposer.current = false; }, []));
  const itineraryInvocation = useRef<string | undefined>(undefined);
  const manualDismiss = useRef<(() => void) | null>(null);
  const current = () =>
    openedContext.current?.tripId === tripId &&
    openedContext.current.generation === getAccountGeneration() &&
    (!hosted || isCurrentOwner?.() !== false);
  const registerDismissHandler = (handler: () => void) => {
    manualDismiss.current = handler;
    return () => {
      if (manualDismiss.current === handler) manualDismiss.current = null;
    };
  };
  useLayoutEffect(
    () => () => {
      request.current += 1;
      const invocation = itineraryInvocation.current;
      queueMicrotask(() => releaseManualItinerary(invocation));
    },
    [],
  );
  const close = () => {
    request.current += 1;
    openedContext.current = null;
    setOpenedScope(null);
    manualDismiss.current = null;
    setVisible(false);
    setPickerOpen(false);
    setManual(false);
  };
  const open = async () => {
    const ticket = ++request.current;
    openedContext.current = { tripId, generation };
    setOpenedScope({ tripId, generation });
    setManual(false);
    setSuggested(validSuggestedDate(date ?? "") ?? "");
    setExpenseReady(false);
    setCaptureReady(false);
    setLocalOnly(true);
    setVisible(true);
    try {
      const principal = await readLocalTripPrincipal();
      if (ticket !== request.current || !current()) return;
      if (principal?.kind !== "ACCOUNT") return;
      setLocalOnly(false);
      const scope = await captureAccountScope(requireActiveUserId);
      const prior = await readCaptureTripPrior(tripId, scope);
      if (ticket !== request.current) return;
      setCaptureReady(Boolean(prior));
      const repo = await getDefaultLedgerReportingRepository();
      const [journeys, actor] = await Promise.all([
        repo.listJourneys(),
        repo.getActorContext(tripId),
      ]);
      assertAccountRequestGeneration(scope);
      if (ticket !== request.current) return;
      setExpenseReady(
        journeys.some((j) => j.journeyId === tripId) &&
          Boolean(actor?.memberId) &&
          canEditLedgerExpense(actor?.role, false),
      );
    } catch {
      /* Remains visibly unavailable; no inferred permission. */
    }
  };
  const admitHosted = useEffectEvent(open);
  useEffect(() => {
    if (!hosted) return;
    let active = true;
    queueMicrotask(() => { if (active) void admitHosted(); });
    return () => { active = false; };
  }, [hosted]);
  const invoke = (action: (() => void) | undefined) => {
    if (!action || !current()) return;
    close();
    action();
  };
  const { width, fontScale } = useWindowDimensions();
  const singleColumn = fontScale > 1.5 || width < 360 * fontScale;
  const knownDate = validSuggestedDate(suggested);
  const dateLabel = knownDate
    ? formatUiDate(new Date(`${knownDate}T12:00:00Z`), {
        year: "numeric",
        month: "short",
        day: "numeric",
        timeZone: "UTC",
      })
    : t("actionIsland.selectDate");
  const run = (action: (() => void) | undefined) => {
    if (!hosted) invoke(action);
    else if (action && current()) {
      closeHosted?.(() => {
        if (current()) action();
      });
    }
  };
  const commitPicker = () => {
    setSuggested([
      pickerValue.getFullYear(),
      String(pickerValue.getMonth() + 1).padStart(2, "0"),
      String(pickerValue.getDate()).padStart(2, "0"),
    ].join("-"));
    setPickerOpen(false);
  };
  const datePicker = (
    <UiDatePicker
      value={pickerValue}
      mode="date"
      display="spinner"
      style={styles.datePicker}
      accessibilityLabel={t("actionIsland.suggestedDate")}
      onChange={(_, value) => {
        if (value) setPickerValue(value);
      }}
    />
  );
  const menuBody = (
    <View style={styles.menuContent}>
      {showDate ? (
        <View style={styles.dates}>
          <View style={styles.dateRow}>
            {([-1, 0, 1] as const).map((direction) =>
              direction === 0 ? (
                <Pressable
                  key={direction}
                  accessibilityRole="button"
                  accessibilityLabel={t("quickAdd.selectedDay")}
                  accessibilityValue={{ text: dateLabel }}
                  style={styles.dateTarget}
                  onPress={() => {
                    setPickerValue(
                      knownDate
                        ? new Date(
                            +knownDate.slice(0, 4),
                            +knownDate.slice(5, 7) - 1,
                            +knownDate.slice(8, 10),
                            12,
                          )
                        : new Date(),
                    );
                    setPickerOpen(true);
                  }}
                >
                  <UiText style={styles.meta}>{dateLabel}</UiText>
                </Pressable>
              ) : (
                <Pressable
                  key={direction}
                  accessibilityRole="button"
                  accessibilityLabel={t(
                    direction === -1
                      ? "actionIsland.previousDate"
                      : "actionIsland.nextDate",
                  )}
                  accessibilityState={{ disabled: !knownDate }}
                  disabled={!knownDate}
                  onPress={() =>
                    setSuggested(
                      shiftSuggestedDate(suggested, direction) ?? "",
                    )
                  }
                  style={styles.dateArrow}
                >
                  <AppIcon
                    name={direction === -1 ? "chevron.left" : "chevron.right"}
                    size={12}
                    color={knownDate ? colors.textSecondary : colors.disabled}
                  />
                </Pressable>
              ),
            )}
          </View>
          {pickerOpen && !hosted ? (
            <View>
              {datePicker}
              <UiButton label={t("common.done")} onPress={commitPicker} />
            </View>
          ) : null}
        </View>
      ) : null}
      <UiFormRow
        variant="action"
        compact
        value={t(
          captureReady
            ? "quickAdd.importHint"
            : "actionIsland.tripCaptureUnavailable",
        )}
        label={t("actionIsland.importPlans")}
        leading={
          <View style={styles.icon}>
            <AppIcon
              name="doc.badge.arrow.up"
              size={26}
              color={colors.accent}
            />
          </View>
        }
        trailing={
          <AppIcon
            name="chevron.right"
            size={16}
            color={colors.textSecondary}
          />
        }
        disabled={!capture || !captureReady}
        onPress={() => {
          if (hosted) {
            if (!current() || !canOpenCapture?.() || openingComposer.current) return;
            openingComposer.current = true;
            router.push({
              pathname: "/import-plans/composer",
              params: { tripId, origin: "TRIP", originGeneration: String(generation) },
            });
          } else invoke(capture);
        }}
      />
      <View style={styles.grid}>
        <View style={[styles.tile, singleColumn && styles.fullTile]}>
          <UiFormRow
            variant="action"
            compact
            singleLineHint={!singleColumn}
            value={t("quickAdd.itineraryHint")}
            label={t("quickAdd.itinerary")}
            leading={
              <View style={styles.icon}>
                <AppIcon
                  name="calendar.badge.plus"
                  size={22}
                  color={colors.accent}
                />
              </View>
            }
            disabled={
              (!itinerary && !onManualSaved) || (showDate && !knownDate)
            }
            onPress={() => {
              if (!current()) return;
              if (!onManualSaved) {
                run(itinerary ? () => itinerary(knownDate) : undefined);
                return;
              }
              if (!hosted || !hostedManualItineraryEnabled) {
                setManual(true);
                return;
              }
              if (readManualItinerary(itineraryInvocation.current)) return;
              const entry = {
                tripId,
                generation,
                initialDate: showDate ? knownDate : null,
                localOnly,
                onClose: () => {},
                onSaved: onManualSaved,
              };
              const invocation = stageManualItinerary(() => current() ? entry : undefined);
              itineraryInvocation.current = invocation;
              router.push({ pathname: "/import-plans/quick-add-itinerary", params: { invocation } });
            }}
          />
        </View>
        <View style={[styles.tile, singleColumn && styles.fullTile]}>
          <UiFormRow
            variant="action"
            compact
            singleLineHint={!singleColumn}
            value={t("quickAdd.expenseHint")}
            label={t("quickAdd.expense")}
            leading={
              <View style={styles.expenseIcon}>
                <AppIcon name="banknote" size={22} color={colors.warning} />
              </View>
            }
            disabled={!expenseReady || (showDate && !knownDate)}
            onPress={() => run(() => expense(knownDate))}
          />
        </View>
        <View style={[styles.tile, singleColumn && styles.fullTile]}>
          <UiFormRow
            variant="action"
            compact
            singleLineHint={!singleColumn}
            value={t("quickAdd.membersHint")}
            label={t("quickAdd.member")}
            leading={
              <View style={styles.icon}>
                <AppIcon
                  name="person.badge.plus"
                  size={22}
                  color={colors.textSecondary}
                />
              </View>
            }
            disabled
            onPress={() => {}}
          />
        </View>
        <View style={[styles.tile, singleColumn && styles.fullTile]}>
          <UiFormRow
            variant="action"
            compact
            singleLineHint={!singleColumn}
            value={t("quickAdd.photosHint")}
            label={t("quickAdd.photos")}
            leading={
              <View style={styles.icon}>
                <AppIcon name="photo" size={22} color={colors.accent} />
              </View>
            }
            disabled={!photos}
            onPress={() => run(photos)}
          />
        </View>
      </View>
    </View>
  );
  if (hosted) {
    return (
      <>
        {manual && onManualSaved && isCurrentOwner?.() !== false ? (
          <Modal visible transparent presentationStyle="overFullScreen" animationType="slide" onRequestClose={() => manualDismiss.current?.()}>
            <SafeAreaProvider style={styles.modalHost}>
              <ManualItineraryContent
                localOnly={localOnly}
                tripId={tripId}
                generation={generation}
                initialDate={showDate ? knownDate : null}
                onClose={() => setManual(false)}
                registerDismissHandler={registerDismissHandler}
                onSaved={(id) => run(() => onManualSaved(id))}
              />
            </SafeAreaProvider>
          </Modal>
        ) : null}
        <SheetRoutePanel
          title={pickerOpen ? t("actionIsland.selectDate") : t("actionIsland.addToTrip")}
          onBack={pickerOpen ? () => setPickerOpen(false) : undefined}
          action={pickerOpen ? { label: t("common.done"), onPress: commitPicker } : undefined}
        >
          {pickerOpen ? datePicker : menuBody}
        </SheetRoutePanel>
      </>
    );
  }
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("actionIsland.addToTrip")}
        onPress={() => {
          void open();
        }}
        style={triggerStyle}
      >
        <AppIcon size={visual.bottomShell.icon} name="plus" color={colors.accent} />
      </Pressable>
      <Modal
        visible={
          visible &&
          openedScope?.tripId === tripId &&
          openedScope?.generation === generation
        }
        onRequestClose={() => {
          if (manualDismiss.current) manualDismiss.current();
          else close();
        }}
        animationType="slide"
        transparent
        presentationStyle="overFullScreen"
      >
        <SafeAreaProvider style={styles.modalHost}>
          {manual &&
          onManualSaved &&
          openedScope?.tripId === tripId &&
          openedScope?.generation === generation ? (
            <ManualItineraryContent
              multiple
              localOnly={localOnly}
              key={`${tripId}:${generation}`}
              tripId={tripId}
              generation={generation}
              initialDate={showDate ? knownDate : null}
              onClose={close}
              registerDismissHandler={registerDismissHandler}
              onSaved={(id) => {
                if (!current()) return;
                close();
                onManualSaved(id);
              }}
            />
          ) : (
            <View style={styles.backdrop}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("common.close")}
                style={StyleSheet.absoluteFill}
                onPress={close}
              />
              <SafeAreaView edges={["bottom", "left", "right"]} style={styles.menuSheet}>
                <SheetHeader
                  category="action"
                  surface="background"
                  title={t("actionIsland.addToTrip")}
                  leftLabel={t("common.cancel")}
                  onLeft={close}
                  safeTop={false}
                />
                <ScrollView
                  keyboardShouldPersistTaps="handled"
                  style={styles.menuScroll}
                >
                  {menuBody}
                </ScrollView>
              </SafeAreaView>
            </View>
          )}
        </SafeAreaProvider>
      </Modal>
    </>
  );
}
const createStyles = (c: UiColors) =>
  StyleSheet.create({
    body: { flex: 1, backgroundColor: c.background },
    modalHost: { flex: 1 },
    backdrop: { flex: 1, justifyContent: "flex-end", backgroundColor: c.overlay },
    menuSheet: {
      maxHeight: "90%",
      backgroundColor: c.background,
      borderTopLeftRadius: visual.radius.sheet,
      borderTopRightRadius: visual.radius.sheet,
      overflow: "hidden",
    },
    menuScroll: { flexGrow: 0, flexShrink: 1 },
    menuContent: { paddingHorizontal: visual.space.page, paddingVertical: visual.space.card, gap: visual.space.card },
    dates: { gap: visual.space.heading },
    grid: { flexDirection: "row", flexWrap: "wrap", marginTop: visual.space.card, gap: visual.space.heading },
    tile: { flexBasis: "47%", flexGrow: 1 },
    fullTile: { flexBasis: "100%" },
    icon: {
      width: 36,
      minHeight: 36,
      borderRadius: visual.radius.card,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.accentSurface,
    },
    expenseIcon: {
      width: 36,
      minHeight: 36,
      borderRadius: visual.radius.card,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.warningSurface,
    },
    datePicker: { alignSelf: "center", maxWidth: "100%" },
    dateRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
    },
    dateTarget: {
      minHeight: 44,
      justifyContent: "center",
      alignItems: "center",
      flexShrink: 1,
    },
    dateArrow: {
      minWidth: 44,
      minHeight: 44,
      borderRadius: visual.radius.pill,
      alignItems: "center",
      justifyContent: "center",
    },
    heading: { ...visual.type.section, color: c.textPrimary },
    meta: { ...visual.type.meta, color: c.textSecondary },
  });

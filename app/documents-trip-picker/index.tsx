import { Fragment, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useLocalSearchParams } from "expo-router";
import { StyleSheet, View } from "react-native";
import { SheetRoutePanel } from "@/components/SheetRoutePanel";
import { SheetScrollView } from "@/components/SheetScrollView";
import { TripChoiceRow, TripPickerSearch, TripPickerSectionTitle, TripPickerStatus } from "@/components/TripChoiceRow";
import { useSheetMotion } from "@/components/SheetHost";
import { getAccountGeneration, subscribeAccountGeneration } from "@/data/auth/accountGeneration";
import { listCaptureTripPriors, readCaptureTripPrior } from "@/features/capture/captureTripPrior";
import { readDocumentsTripPicker, releaseDocumentsTripPicker } from "@/features/documents/documentsTripPicker";
import { UiEmptyMessage, UiText } from "@/ui/controls";
import { localCalendarDate } from "@/domain/trip/dayReadModel";
import { groupLocalTrips } from "@/features/day-feed/tripListPresentation";
import { formatLedgerDateRange } from "@/features/ledger/format";
import type { UiColors } from "@/ui/palette";
import { useThemedStyles } from "@/ui/theme";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { visual } from "@/ui/visual";

export default function DocumentsTripPickerRoute() {
  useUiLocale();
  useSyncExternalStore(subscribeAccountGeneration, getAccountGeneration, getAccountGeneration);
  const { invocation } = useLocalSearchParams<{ invocation?: string }>();
  const picker = readDocumentsTripPicker(invocation);
  useEffect(() => () => {
    queueMicrotask(() => releaseDocumentsTripPicker(invocation));
  }, [invocation]);
  return (
    <SheetRoutePanel title={t("documents.chooseTrip")} ownsScroll>
      {picker ? <TripChoices key={invocation} invocation={invocation} picker={picker} /> : null}
    </SheetRoutePanel>
  );
}

function TripChoices({ invocation, picker }: {
  invocation?: string;
  picker: NonNullable<ReturnType<typeof readDocumentsTripPicker>>;
}) {
  const { accountId, generation } = picker;
  const { exitPending, isExitPending, getExitAttempt, requestCloseWithAction } = useSheetMotion();
  const [trips, setTrips] = useState<TripChoicesList>();
  const [error, setError] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [query, setQuery] = useState("");
  const busy = useRef(false);

  useEffect(() => {
    let live = true;
    void listCaptureTripPriors({ accountId, generation }, { refresh: "if-empty" }).then(
      rows => { if (live && readDocumentsTripPicker(invocation) === picker) setTrips(rows); },
      () => { if (live && readDocumentsTripPicker(invocation) === picker) setError(true); },
    );
    return () => { live = false; };
  }, [accountId, generation, invocation, picker]);

  const choose = async (id: string) => {
    if (busy.current || isExitPending() || readDocumentsTripPicker(invocation) !== picker) return;
    const exitAttempt = getExitAttempt();
    busy.current = true;
    setSelecting(true);
    try {
      const trip = await readCaptureTripPrior(id, { accountId, generation });
      if (exitAttempt !== getExitAttempt() || readDocumentsTripPicker(invocation) !== picker) return;
      if (!trip || trip.id !== id) {
        setError(true);
        return;
      }
      requestCloseWithAction(() => {
        if (readDocumentsTripPicker(invocation) === picker) picker.select(trip);
      });
    } catch {
      if (exitAttempt === getExitAttempt() && readDocumentsTripPicker(invocation) === picker) setError(true);
    } finally {
      busy.current = false;
      if (readDocumentsTripPicker(invocation) === picker) setSelecting(false);
    }
  };

  return <TripPickerContent
    trips={trips}
    error={error}
    query={query}
    onQuery={setQuery}
    selectedTripId={picker.currentTripId}
    disabled={selecting || exitPending}
    onChoose={choose}
  />;
}

type TripChoicesList = Awaited<ReturnType<typeof listCaptureTripPriors>>;

function TripPickerContent({ trips, error, query, onQuery, selectedTripId, disabled, onChoose }: {
  trips?: TripChoicesList;
  error: boolean;
  query: string;
  onQuery(query: string): void;
  selectedTripId?: string | null;
  disabled: boolean;
  onChoose(id: string): void;
}) {
  const styles = useThemedStyles(createStyles);
  const search = query.trim().toLocaleLowerCase();
  const matches = trips?.filter(({ name }) => name.toLocaleLowerCase().includes(search)) ?? [];
  const today = localCalendarDate(new Date().toISOString(), Intl.DateTimeFormat().resolvedOptions().timeZone);
  const groups = groupLocalTrips(matches, today);
  const rows = (["active", "upcoming", "past", "undated"] as const).flatMap(group =>
    groups[group].map((trip, index) => ({ trip, group, startsSection: index === 0 })),
  );
  return (
    <View style={styles.body}>
      <View style={styles.column}>
        {error ? <UiText style={styles.message} accessibilityRole="alert">{t("importDocuments.unavailable")}</UiText>
          : !trips ? <UiText style={styles.message} accessibilityLiveRegion="polite">{t("common.loading")}</UiText>
          : <>
            <TripPickerSearch label={t("documents.searchTrips")} value={query} onChangeText={onQuery} />
            <SheetScrollView
              automaticallyAdjustKeyboardInsets
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={[styles.list, !matches.length && styles.empty]}
            >
              {rows.length ? rows.map(({ trip, group, startsSection }) => {
                const statusLabel = group === "undated" ? null : t(`ledger.${group}`);
                const dates = trip.startDate || trip.endDate
                  ? formatLedgerDateRange(trip.startDate, trip.endDate)
                  : null;
                return (
                  <Fragment key={trip.id}>
                    {startsSection ? <TripPickerSectionTitle>{t(`myTrips.${group}`)}</TripPickerSectionTitle> : null}
                    <TripChoiceRow
                      title={trip.name}
                      accessibilityLabel={[trip.name, dates, statusLabel].filter(Boolean).join(", ")}
                      selected={trip.id === selectedTripId}
                      disabled={disabled}
                      onPress={() => onChoose(trip.id)}
                      status={group !== "undated" && statusLabel
                        ? <TripPickerStatus status={group} label={statusLabel} />
                        : undefined}
                    >
                      {dates ? <UiText style={styles.dates} maxFontSizeMultiplier={2}>{dates}</UiText> : null}
                    </TripChoiceRow>
                  </Fragment>
                );
              }) : <UiEmptyMessage>{t("documents.noMatchingTrips")}</UiEmptyMessage>}
            </SheetScrollView>
          </>}
      </View>
    </View>
  );
}

const createStyles = (colors: UiColors) => StyleSheet.create({
  body: { flex: 1, backgroundColor: colors.background },
  column: { flex: 1, alignSelf: "center", width: "100%", maxWidth: 680 },
  list: { padding: visual.space.page, paddingBottom: 40 },
  empty: { flexGrow: 1 },
  message: { padding: visual.space.page },
  dates: { color: colors.textSecondary, marginTop: 4, ...visual.type.meta },
});

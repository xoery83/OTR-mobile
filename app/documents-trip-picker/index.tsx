import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useLocalSearchParams } from "expo-router";
import { StyleSheet, View } from "react-native";
import { SheetRoutePanel } from "@/components/SheetRoutePanel";
import { SheetScrollView } from "@/components/SheetScrollView";
import { TripChoiceRow } from "@/components/TripChoiceRow";
import { useSheetMotion } from "@/components/SheetHost";
import { getAccountGeneration, subscribeAccountGeneration } from "@/data/auth/accountGeneration";
import { listCaptureTripPriors, readCaptureTripPrior } from "@/features/capture/captureTripPrior";
import { readDocumentsTripPicker, releaseDocumentsTripPicker } from "@/features/documents/documentsTripPicker";
import { UiEmptyMessage, UiText } from "@/ui/controls";
import { UiTextInput } from "@/ui/forms";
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
  const [trips, setTrips] = useState<Awaited<ReturnType<typeof listCaptureTripPriors>>>();
  const [error, setError] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [query, setQuery] = useState("");
  const busy = useRef(false);

  useEffect(() => {
    let live = true;
    void listCaptureTripPriors({ accountId, generation }).then(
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

  if (error) return <UiText style={styles.message} accessibilityRole="alert">{t("importDocuments.unavailable")}</UiText>;
  if (!trips) return <UiText style={styles.message} accessibilityLiveRegion="polite">{t("common.loading")}</UiText>;
  const search = query.trim().toLocaleLowerCase();
  const matches = trips.filter(({ name }) => name.toLocaleLowerCase().includes(search));
  return (
    <View style={styles.column}>
      <UiTextInput
        accessibilityLabel={t("documents.searchTrips")}
        placeholder={t("documents.searchTrips")}
        value={query}
        onChangeText={setQuery}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        style={styles.search}
      />
      <SheetScrollView
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.list, !matches.length && styles.empty]}
      >
        {matches.length ? matches.map(trip => (
          <TripChoiceRow
            key={trip.id}
            title={trip.name}
            selected={trip.id === picker.currentTripId}
            disabled={selecting || exitPending}
            onPress={() => void choose(trip.id)}
          />
        )) : <UiEmptyMessage>{t("documents.noMatchingTrips")}</UiEmptyMessage>}
      </SheetScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  column: { flex: 1, alignSelf: "center", width: "100%", maxWidth: 680 },
  search: { marginHorizontal: visual.space.page, marginVertical: 10 },
  list: { padding: visual.space.page, paddingBottom: 40 },
  empty: { flexGrow: 1 },
  message: { padding: visual.space.page },
});

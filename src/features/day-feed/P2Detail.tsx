import { LinkedItemExpenses } from "./LinkedItemExpenses";
import { LocalItemImportOriginals } from "./LocalItemImportOriginals";
import { useDetailCloudRefresh } from "./useDetailCloudRefresh";
import { DayReadSkeleton } from "./DayReadSkeleton";
import { flightAirportTargets, openFlightAirport } from "./flightAirportActions";
import { useCallback, useState, useSyncExternalStore } from "react";
import { ScrollView, StyleSheet } from "react-native";
import { router, Stack, useFocusEffect, useLocalSearchParams } from "expo-router";
import { NavigationContentFrame } from "@/components/navigationChrome";
import {
  getAccountGeneration,
  subscribeAccountGeneration,
} from "@/data/auth/accountGeneration";
import {
  readLocalManualFlightRepository,
  type ManualFlightRead,
  type LocalManualFlightRepository,
} from "@/data/repositories/localManualFlightRepository";
import { UiButton, UiText } from "@/ui/controls";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { visual } from "@/ui/visual";
import { FlightJourneyView } from "./FlightJourneyView";
import type { ReadParticipation } from "./bookingReadPresentation";

import { flightSegmentFromRead } from "./manualFlightFormFields";
import { ManualFlightEditor } from "./ManualFlightForm";
import { useTripView } from "./TripViewContext";
import type { DetailEditorPresentation } from "./hostedManualItinerary";
import { useHostedDetailItineraryEdit } from "./useHostedDetailItineraryEdit";

export function P2Detail() {
  useUiLocale();
  const params = useLocalSearchParams<{
    tripId?: string;
    itemId?: string;
    importJobId?: string;
  }>();
  const tripId = typeof params.tripId === "string" ? params.tripId : "";
  const itemId = typeof params.itemId === "string" ? params.itemId : "";
  const generation = useSyncExternalStore(
    subscribeAccountGeneration,
    getAccountGeneration,
  );
  const [state, setState] = useState<{
    item: ManualFlightRead;
    editable: boolean;
    generation: number;
    journey?: Awaited<ReturnType<LocalManualFlightRepository["readJourney"]>>;
  } | null>(null);
  const [editing, setEditing] = useState<"SINGLE" | "JOURNEY" | null>(null),
    [revision, setRevision] = useState(0),
    [failed, setFailed] = useState(false);
  const styles = useThemedStyles(createStyles),
    colors = useUiTheme();
  const { reportManualOutcome } = useTripView();
  const openHostedEdit = useHostedDetailItineraryEdit("P2", tripId, itemId, generation);
  useDetailCloudRefresh(tripId, generation, editing !== null, setRevision);
  useFocusEffect(
    useCallback(() => {
      let active = true;
      setState((previous) => (previous ? { ...previous, editable: false } : null));
      setFailed(false);
      setEditing(null);
      void (async () => {
        try {
          const repository = await readLocalManualFlightRepository();
          const item = await repository.readForForm(tripId, itemId);
          if (!active || generation !== getAccountGeneration()) return;
          setState({ item, editable: false, generation });
          let editable = false;
          try {
            await repository.createDraft(tripId, itemId, Number(item.itemRevision));
            editable = true;
          } catch {
            /* Owning repository denies accepted/Source edits; readonly details remain. */
          }
          const journey = params.importJobId
            ? null
            : await repository.readJourney(tripId, itemId).catch(() => null);
          if (active && generation === getAccountGeneration())
            setState({ item, editable, generation, journey });
        } catch {
          if (active && generation === getAccountGeneration()) {
            setState(null);
            setFailed(true);
          }
        }
      })();
      return () => {
        active = false;
      };
      // Save invalidates the read even while the same native screen remains focused.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [tripId, itemId, generation, revision]),
  );
  const visible =
    state?.generation === generation &&
    state.item.tripId === tripId &&
    state.item.itemId === itemId
      ? state
      : null;
  const segment = visible ? flightSegmentFromRead(visible.item) : null;
  const mode = visible?.item.participation.mode;
  const participation: ReadParticipation | undefined =
    visible && (mode === "WHOLE_GROUP" || mode === "SELF" || mode === "SELECTED_MEMBERS")
      ? {
          mode,
          personIds: visible.item.participation.personIds.filter(
            (id): id is string => typeof id === "string",
          ),
        }
      : undefined;
  const refreshSavedItem = (id: string) => {
    if (generation !== getAccountGeneration()) return;
    setEditing(null);
    reportManualOutcome(tripId, generation, id);
    setRevision((value) => value + 1);
  };
  const renderEditor = (presentation: DetailEditorPresentation, journey = false) => (journey ? visible?.journey?.editable : visible?.editable) && visible ? (
    <ManualFlightEditor
      tripId={tripId}
      itemId={itemId}
      expectedRevision={Number(visible.item.itemRevision)}
      initialDate={null}
      journeyMode={journey ? "EDIT" : undefined}
      expectedJourney={journey ? visible.journey ?? undefined : undefined}
      {...presentation}
    />
  ) : null;
  return (
    <>
      <Stack.Screen
        options={{
          headerShown: true,
          title: "",
          headerTitle: "",
          headerBackVisible: !params.importJobId,
          headerBackButtonDisplayMode: "minimal",
          headerTransparent: true,
          headerTintColor: colors.accent,
          headerStyle: { backgroundColor: colors.surface },
          headerShadowVisible: false,
        }}
      />
      {params.importJobId ? (
        <Stack.Toolbar placement="left">
          <Stack.Toolbar.Button
            icon="chevron.left"
            accessibilityLabel={t("common.back")}
            onPress={() => router.back()}
          />
        </Stack.Toolbar>
      ) : null}
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button
          icon="square.and.pencil"
          accessibilityLabel={t("manualFlight.editFlight")}
          disabled={!visible?.editable}
          onPress={() => {
            if (visible?.editable && !openHostedEdit(renderEditor, refreshSavedItem)) setEditing("SINGLE");
          }}
        />
      </Stack.Toolbar>
      <NavigationContentFrame>
        <ScrollView
          keyboardShouldPersistTaps="handled"
          style={styles.root}
          contentContainerStyle={styles.content}
        >
          {visible && segment ? (
            <FlightJourneyView
              {...(visible.journey
                ? {
                    manualJourney: {
                      legs: visible.journey.items.map((flight) => ({
                        id: flight.itemId,
                        flight: { authored: flightSegmentFromRead(flight) },
                        pending: flight.localState === "PENDING",
                        ...(flight.itemId === itemId
                          ? {}
                          : {
                              onOpen: () =>
                                router.push({
                                  pathname: "/p2-detail",
                                  params: { tripId, itemId: flight.itemId },
                                }),
                            }),
                      })),
                    },
                  }
                : {
                    single: {
                      id: visible.item.itemId,
                      flight: { authored: segment },
                      ...(flightAirportTargets({ authored: segment })
                        ? {
                            map: () =>
                              openFlightAirport(
                                flightAirportTargets({ authored: segment })!.map,
                              ),
                            navigate: () =>
                              openFlightAirport(
                                flightAirportTargets({ authored: segment })!.navigate,
                              ),
                          }
                        : {}),
                      pending: visible.item.localState === "PENDING",
                    },
                  })}
              facts={{
                participation,
                ...(typeof visible.item.description === "string"
                  ? { note: visible.item.description }
                  : {}),
                addExpense: () =>
                  router.push({
                    pathname: "/trip-item-expense",
                    params: {
                      journeyId: tripId,
                      returnTo: "source",
                      suggestedTitle:
                        typeof visible.item.title === "string"
                          ? visible.item.title
                          : segment.flightNumberLiteral,
                      suggestedDate: segment.departureDate,
                      mode: "manual",
                    },
                  }),
              }}
            />
          ) : failed ? (
            <UiText accessibilityRole="alert" style={styles.meta}>
              {t("dayFeed.unavailable")}
            </UiText>
          ) : (
            <DayReadSkeleton />
          )}
          {visible ? <LinkedItemExpenses tripId={tripId} itemId={itemId} generation={generation} /> : null}
          {visible?.journey?.editable ? (
            <UiButton
              label={t("manualFlight.editJourney")}
              variant="text"
              onPress={() => {
                if (!openHostedEdit((presentation) => renderEditor(presentation, true), refreshSavedItem))
                  setEditing("JOURNEY");
              }}
            />
          ) : null}
          {visible ? (
            <LocalItemImportOriginals
              includeManual
              tripId={tripId}
              itemId={itemId}
              generation={generation}
              revision={revision}
            />
          ) : null}
        </ScrollView>
      </NavigationContentFrame>
      {editing ? renderEditor({ embedded: false, onClose: () => setEditing(null), onSaved: refreshSavedItem }, editing === "JOURNEY") : null}
    </>
  );
}
const createStyles = (colors: UiColors) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.background },
    content: {
      paddingHorizontal: visual.space.feedGutter,
      paddingBottom: visual.space.section,
    },
    meta: { ...visual.type.meta, color: colors.textSecondary },
  });

import { ItineraryDetailActions, useFinishItineraryItemDelete } from "./ItineraryItemDelete";
import { DirectParticipantsEditor } from "./DirectParticipantsEditor";
import { tripItemExpenseDestination } from "./tripItemExpenseDestination";
import { LinkedItemExpenses } from "./LinkedItemExpenses";
import { LocalItemImportOriginals } from "./LocalItemImportOriginals";
import { useItemDocumentLinks } from "./P1DocumentLinkPicker";
import { useDetailCloudRefresh } from "./useDetailCloudRefresh";
import { DayReadSkeleton } from "./DayReadSkeleton";
import { flightAirportTargets, openFlightAirport } from "./flightAirportActions";
import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { router, Stack, useFocusEffect, useLocalSearchParams, useNavigation } from "expo-router";
import type { NavigationProp } from "expo-router/react-navigation";
import { NavigationContentFrame } from "@/components/navigationChrome";
import {
  getAccountGeneration,
  subscribeAccountGeneration,
} from "@/data/auth/accountGeneration";
import {
  readLocalManualFlightRepository,
  type ManualFlightRead,
  type LocalManualFlightRepository,
  type ManualFlightDraft,
} from "@/data/repositories/localManualFlightRepository";
import { readTripPreparationSetupRepository } from "@/data/repositories/tripPreparationSetupRepository";
import { readLocalTripPrincipal } from "@/data/auth/localTripAccess";
import type { ParticipantPickerProps } from "./participantPickerHandoff";
import { UiButton, UiText } from "@/ui/controls";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { visual } from "@/ui/visual";
import { FlightJourneyView } from "./FlightJourneyView";
import { FlightSegmentSummary } from "./FlightSegmentSummary";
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
    flightOnly?: string;
  }>();
  const navigation = useNavigation<NavigationProp<Record<string, { itemId?: string } | undefined>>>();
  const tripId = typeof params.tripId === "string" ? params.tripId : "";
  const itemId = typeof params.itemId === "string" ? params.itemId : "";
  const generation = useSyncExternalStore(
    subscribeAccountGeneration,
    getAccountGeneration,
  );
  const [state, setState] = useState<{
    item: ManualFlightRead;
    localOnly: boolean;
    editable: boolean;
    generation: number;
    participants?: {
      repository: LocalManualFlightRepository;
      draft: ManualFlightDraft;
      options: ParticipantPickerProps["options"];
    };
    journey?: Awaited<ReturnType<LocalManualFlightRepository["readJourney"]>>;
  } | null>(null);
  const [revision, setRevision] = useState(0);
  const [failed, setFailed] = useState(false);
  const openingSegment = useRef(true);
  const styles = useThemedStyles(createStyles),
    colors = useUiTheme();
  const { reportManualOutcome } = useTripView();
  const finishDelete = useFinishItineraryItemDelete(tripId, itemId, generation, reportManualOutcome);
  const openHostedEdit = useHostedDetailItineraryEdit("P2", tripId, itemId, generation);
  useDetailCloudRefresh(tripId, generation, setRevision);
  useFocusEffect(
    useCallback(() => {
      let active = true;
      openingSegment.current = false;
      setState((previous) => previous ? {
        ...previous,
        editable: false,
        participants: undefined,
        journey: previous.journey ? { ...previous.journey, editable: false } : previous.journey,
      } : null);
      setFailed(false);
      void (async () => {
        try {
          const localOnly = (await readLocalTripPrincipal())?.kind === "GUEST";
          if (!active || generation !== getAccountGeneration()) return;
          const repository = await readLocalManualFlightRepository();
          const item = await repository.readForForm(tripId, itemId);
          if (!active || generation !== getAccountGeneration()) return;
          const journey = params.importJobId || params.flightOnly === "1"
            ? null
            : await repository.readJourney(tripId, itemId).catch(() => null);
          if (!active || generation !== getAccountGeneration()) return;
          setState({ item, localOnly, editable: false, generation, journey: journey ? { ...journey, editable: false } : journey });
          let draft: ManualFlightDraft | undefined;
          try {
            draft = await repository.createDraft(tripId, itemId, Number(item.itemRevision));
          } catch {
            /* The owning repository can withhold edit access while the item remains readable. */
          }
          if (!active || generation !== getAccountGeneration()) return;
          const detail = { item, localOnly, editable: !!draft, generation, journey };
          setState(detail);
          if (draft?.persistence !== "FORMAL_MANUAL" || journey) return;
          try {
            const accepted = await repository.acceptedParticipantOptions(tripId);
            const setup = accepted === null
              ? await (await readTripPreparationSetupRepository()).read(tripId)
              : null;
            const options = accepted ?? (setup?.context.accountId === draft.accountId &&
              setup.context.tripId === tripId &&
              setup.context.generation === generation && setup.members.state === "AVAILABLE"
              ? setup.members.people.filter(person => person.isCurrentActor || person.displayName.trim())
              : null);
            if (active && generation === getAccountGeneration() && options)
              setState({ ...detail, participants: { repository, draft, options } });
          } catch {
            // The full editor remains available if the scoped roster cannot be read.
          }
        } catch {
          if (active && generation === getAccountGeneration()) {
            setState(null);
            setFailed(true);
          }
        }
      })();
      return () => {
        active = false;
        openingSegment.current = true;
      };
      // Save invalidates the read even while the same native screen remains focused.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [tripId, itemId, generation, revision, params.importJobId, params.flightOnly]),
  );
  const visible =
    state?.generation === generation &&
    state.item.tripId === tripId &&
    state.item.itemId === itemId
      ? state
      : null;
  const segment = visible ? flightSegmentFromRead(visible.item) : null;
  const documentLinks = useItemDocumentLinks(
    tripId,
    itemId,
    generation,
    revision,
    () => setRevision((value) => value + 1),
    Boolean(segment && !visible?.journey),
  );
  const mode = visible?.item.participation.mode;
  const participation: ReadParticipation | undefined =
    visible && (mode === "WHOLE_GROUP" || mode === "SELF" || mode === "SELECTED_MEMBERS")
      ? {
          mode,
          tripId,
          ...(mode === "SELF" && typeof visible.item.participation.selfPersonId === "string"
            ? { selfPersonId: visible.item.participation.selfPersonId }
            : {}),
          personIds: visible.item.participation.personIds.filter(
            (id): id is string => typeof id === "string",
          ),
        }
      : undefined;
  const refreshSavedItem = (id: string) => {
    if (generation !== getAccountGeneration()) return;
    reportManualOutcome(tripId, generation, id);
    if (id === itemId) setRevision((value) => value + 1);
    else navigation.setParams({ itemId: id });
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
      onDeleted={(id) => presentation.onClose(() => finishDelete(id))}
    />
  ) : null;
  const participantEditor = visible?.participants;
  if (participation && segment && participantEditor) {
    participation.onOpen = () => openHostedEdit(presentation => (
      <DirectParticipantsEditor
        {...presentation}
        selection={{ value: segment.participation, options: participantEditor.options }}
        save={(value, current) => participantEditor.repository.saveParticipation(participantEditor.draft, value, current)}
      />
    ), refreshSavedItem);
  }
  const addExpense = visible && segment
    ? () =>
        router.push(
          tripItemExpenseDestination(
            tripId,
            itemId,
            generation,
            "P2",
            typeof visible.item.title === "string"
              ? visible.item.title
              : segment.flightNumberLiteral,
            segment.departureDate,
          ),
        )
    : undefined;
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
      {visible ? (
        <ItineraryDetailActions
          family="P2"
          tripId={tripId}
          itemId={itemId}
          generation={generation}
          enabled={!visible.journey}
          onDeleted={finishDelete}
          editLabel={t(visible.journey ? "manualFlight.editJourney" : "manualFlight.editFlight")}
          onEdit={(visible.journey ? visible.journey.editable : visible.editable) ? () => {
            if (generation !== getAccountGeneration()) return;
            const journey = Boolean(visible.journey);
            openHostedEdit((presentation) => renderEditor(presentation, journey), refreshSavedItem, journey);
          } : undefined}
        />
      ) : null}
      <NavigationContentFrame>
        <ScrollView
          keyboardShouldPersistTaps="handled"
          style={styles.root}
          contentContainerStyle={styles.content}
        >
          {visible?.journey ? (
            <>
              <View style={styles.heading}>
                <UiText accessibilityRole="header" style={styles.title}>{t("bookingRead.flightJourney")}</UiText>
                <UiText style={styles.meta}>
                  {t("manualFlight.journeyLegCount", { count: visible.journey.items.length })}
                </UiText>
              </View>
              <View style={styles.segments}>
                {visible.journey.items.map((flight, index) => (
                  <FlightSegmentSummary
                    key={flight.itemId}
                    segment={flightSegmentFromRead(flight)}
                    index={index}
                    status={!visible.localOnly && flight.localState === "PENDING" ? "PENDING" : undefined}
                    onPress={() => {
                      if (openingSegment.current || !navigation.isFocused() || generation !== getAccountGeneration()) return;
                      openingSegment.current = true;
                      router.push({
                        pathname: "/p2-detail",
                        params: { tripId, itemId: flight.itemId, flightOnly: "1" },
                      });
                    }}
                  />
                ))}
              </View>
            </>
          ) : visible && segment ? (
            <FlightJourneyView
              sharedSections
              single={{
                id: visible.item.itemId,
                flight: { authored: segment },
                ...(flightAirportTargets({ authored: segment })
                  ? {
                      map: () => openFlightAirport(flightAirportTargets({ authored: segment })!.map),
                      navigate: () => openFlightAirport(flightAirportTargets({ authored: segment })!.navigate),
                    }
                  : {}),
                pending: !visible.localOnly && visible.item.localState === "PENDING",
              }}
              facts={{
                participation,
                ...(typeof visible.item.description === "string"
                  ? { note: visible.item.description }
                  : {}),
              }}
            />
          ) : failed ? (
            <View style={styles.heading}>
              <UiText accessibilityRole="alert" style={styles.meta}>
                {t("dayFeed.unavailable")}
              </UiText>
              <UiButton variant="secondary" label={t("common.tryAgain")} onPress={() => setRevision((value) => value + 1)} />
            </View>
          ) : (
            <DayReadSkeleton />
          )}
          {visible && !visible.journey ? (
            <>
              <LinkedItemExpenses tripId={tripId} itemId={itemId} generation={generation} onAdd={addExpense} />
              <LocalItemImportOriginals
                includeManual
                tripId={tripId}
                itemId={itemId}
                generation={generation}
                revision={revision}
                section={{ onAdd: documentLinks.open, pending: documentLinks.pending }}
              />
            </>
          ) : null}
        </ScrollView>
      </NavigationContentFrame>
      {visible && !visible.journey ? documentLinks.dialog : null}
    </>
  );
}
const createStyles = (colors: UiColors) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.background },
    content: {
      alignSelf: "center",
      width: "100%",
      maxWidth: 680,
      paddingHorizontal: visual.space.feedGutter,
      paddingBottom: visual.space.section,
    },
    heading: { paddingVertical: visual.space.section, gap: visual.space.heading },
    title: { ...visual.type.immersiveTitle, color: colors.textPrimary },
    segments: { gap: visual.space.heading },
    meta: { ...visual.type.meta, color: colors.textSecondary },
  });

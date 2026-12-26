import { ItineraryDetailActions, useFinishItineraryItemDelete } from "./ItineraryItemDelete";
import { DirectParticipantsEditor } from "./DirectParticipantsEditor";
import { tripItemExpenseDestination } from "./tripItemExpenseDestination";
import { LinkedItemExpenses } from "./LinkedItemExpenses";
import { LocalItemImportOriginals } from "./LocalItemImportOriginals";
import { useItemDocumentLinks } from "./P1DocumentLinkPicker";
import { useDetailCloudRefresh } from "./useDetailCloudRefresh";
import { DayReadSkeleton } from "./DayReadSkeleton";
import { useCallback, useState, useSyncExternalStore } from "react";
import { ScrollView, StyleSheet } from "react-native";
import { router, Stack, useFocusEffect, useLocalSearchParams } from "expo-router";
import { NavigationContentFrame } from "@/components/navigationChrome";
import {
  getAccountGeneration,
  subscribeAccountGeneration,
} from "@/data/auth/accountGeneration";
import { readLocalTripPrincipal, readTripDayFeed } from "@/data/auth/localTripAccess";
import { createDefaultManualTransportRepository } from "@/data/repositories/manualTransportRepository";
import { loadP5Detail, type P5DetailState } from "./p5DetailRead";
import { UiText } from "@/ui/controls";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { visual } from "@/ui/visual";
import { localCalendarDate } from "@/domain/trip/dayReadModel";
import { ScheduledTransportContent } from "./ScheduledTransportRow";
import { useMinuteClock } from "./useMinuteClock";
import { calendarDate } from "./TripCalendarField";

import { P5TransportEditor } from "./P5TransportEditor";
import { useTripView } from "./TripViewContext";

import type { DetailEditorPresentation } from "./hostedManualItinerary";
import { useHostedDetailItineraryEdit } from "./useHostedDetailItineraryEdit";

export function P5Detail() {
  useUiLocale();
  const params = useLocalSearchParams<{
    tripId?: string;
    importJobId?: string;
    itemId?: string;
    occurrence?: string;
    date?: string;
  }>();
  const tripId = typeof params.tripId === "string" ? params.tripId : "";
  const itemId = typeof params.itemId === "string" ? params.itemId : "";
  const generation = useSyncExternalStore(
    subscribeAccountGeneration,
    getAccountGeneration,
  );
  const { reportManualOutcome } = useTripView();
  const finishDelete = useFinishItineraryItemDelete(tripId, itemId, generation, reportManualOutcome);
  const openHostedEdit = useHostedDetailItineraryEdit("P5", tripId, itemId, generation);
  const [state, setState] = useState<P5DetailState | null>(null);
  const [localOnly, setLocalOnly] = useState(false);
  const [revision, setRevision] = useState(0);
  const documentLinks = useItemDocumentLinks(tripId, itemId, generation, revision, () =>
    setRevision((value) => value + 1),
  );
  const [failed, setFailed] = useState(false);
  const colors = useUiTheme(),
    styles = useThemedStyles(createStyles);
  useDetailCloudRefresh(tripId, generation, setRevision);
  useFocusEffect(
    useCallback(() => {
      let active = true;
      setState((previous) => (previous ? { ...previous, editor: null } : null));
      setFailed(false);
      void loadP5Detail(
        {
          tripId,
          itemId,
          generation,
        },
        {
          read: async (id) => {
            const principal = await readLocalTripPrincipal();
            const read = await (await readTripDayFeed()).trip(id);
            if (active && generation === getAccountGeneration())
              setLocalOnly(
                principal?.kind === "GUEST" &&
                  principal.localId === read.scope.accountId &&
                  read.scope.generation === generation,
              );
            return read;
          },
          repository: createDefaultManualTransportRepository,
          generation: getAccountGeneration,
          onReadable: (next) => {
            if (active && generation === getAccountGeneration()) setState(next);
          },
        },
      )
        .then((next) => {
          if (active && next) setState(next);
        })
        .catch(() => {
          if (active && generation === getAccountGeneration()) {
            setState(null);
            setFailed(true);
          }
        });
      return () => {
        active = false;
      };
      // A successful Repository save invalidates this same Item read.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [tripId, itemId, generation, params.occurrence, revision]),
  );
  const visible =
    state?.generation === generation && state.tripId === tripId && state.itemId === itemId
      ? state
      : null;
  const clock = useMinuteClock(null);
  const currentDate = calendarDate(new Date(clock.instant));
  const authored = visible?.presentation.facts;
  const today = authored?.origin.zone
    ? localCalendarDate(clock.instant, authored.origin.zone)
    : currentDate;
  const lastDate = authored?.destination.date ?? authored?.origin.date;
  const context = !authored?.origin.date
    ? "UNKNOWN"
    : lastDate && lastDate < today
      ? "PAST"
      : authored.origin.date > today
        ? "FUTURE"
        : "TODAY";
  const date =
    params.occurrence === "DESTINATION"
      ? authored?.destination.date
      : authored?.origin.date;
  const refreshSavedItem = (id: string) => {
    if (generation !== getAccountGeneration()) return;
    reportManualOutcome(tripId, generation, id);
    setRevision((value) => value + 1);
  };
  const editParticipants = visible?.editor ? () => {
    const editor = visible.editor!;
    openHostedEdit(presentation => (
      <DirectParticipantsEditor
        {...presentation}
        selection={{ value: editor.draft.fields.participation, options: editor.draft.participantOptions }}
        save={participation => editor.repository.save(editor.draft, { ...editor.draft.fields, participation })}
      />
    ), refreshSavedItem);
  } : undefined;
  const facts = visible
    ? {
        ...visible.presentation.facts,
        pending: !localOnly && visible.presentation.pending,
        onAddExpense: () =>
          router.push(
            tripItemExpenseDestination(
              tripId,
              itemId,
              generation,
              "P5",
              visible.presentation.title,
              date ?? visible.presentation.facts.origin.date,
            ),
          ),
      }
    : null;
  const renderEditor = (presentation: DetailEditorPresentation) => visible?.editor ? (
    <P5TransportEditor
      tripId={tripId}
      itemId={itemId}
      opened={visible.editor}
      {...presentation}
      onDeleted={(id) => presentation.onClose(() => finishDelete(id))}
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
      <ItineraryDetailActions
        family="P5"
        tripId={tripId}
        itemId={itemId}
        generation={generation}
        enabled={Boolean(visible)}
        onDeleted={finishDelete}
        editLabel={t("tripCreate.editTransport")}
        onEdit={visible?.editor ? () => openHostedEdit(renderEditor, refreshSavedItem) : undefined}
      />
      <NavigationContentFrame>
        <ScrollView
          keyboardShouldPersistTaps="handled"
          style={styles.root}
          contentContainerStyle={styles.content}
        >
          {visible ? (
            <ScheduledTransportContent
              facts={facts!}
              depth="I"
              sharedSections
              participation={visible.presentation.participation && {
                ...visible.presentation.participation, tripId, onOpen: editParticipants,
              }}
              context={context}
              onDepth={() => {}}
            />
          ) : failed ? (
            <UiText accessibilityRole="alert" style={styles.meta}>
              {t("dayFeed.unavailable")}
            </UiText>
          ) : (
            <DayReadSkeleton />
          )}
          {visible ? <LinkedItemExpenses tripId={tripId} itemId={itemId} generation={generation} onAdd={facts?.onAddExpense} /> : null}
          {visible ? (
            <LocalItemImportOriginals
              includeManual
              tripId={tripId}
              itemId={itemId}
              generation={generation}
              revision={revision}
              section={{ onAdd: documentLinks.open, pending: documentLinks.pending }}
            />
          ) : null}
        </ScrollView>
      </NavigationContentFrame>
      {visible ? documentLinks.dialog : null}
    </>
  );
}
const createStyles = (colors: UiColors) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.background },
    content: {
      alignSelf: "center", width: "100%", maxWidth: 680,
      paddingHorizontal: visual.space.feedGutter,
      paddingBottom: visual.space.section,
    },
    meta: {
      ...visual.type.meta,
      color: colors.textSecondary,
      padding: visual.space.page,
    },
  });

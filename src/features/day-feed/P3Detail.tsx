import { ItineraryDetailActions, useFinishItineraryItemDelete } from "./ItineraryItemDelete";
import { DirectParticipantsEditor } from "./DirectParticipantsEditor";
import { tripItemExpenseDestination } from "./tripItemExpenseDestination";
import { LinkedItemExpenses } from "./LinkedItemExpenses";
import { LocalItemImportOriginals } from "./LocalItemImportOriginals";
import { useItemDocumentLinks } from "./P1DocumentLinkPicker";
import { createP3SourceScanPort } from "@/native/p3FormScan";
import { useDetailCloudRefresh } from "./useDetailCloudRefresh";
import { DayReadSkeleton } from "./DayReadSkeleton";
import { useCallback, useState, useSyncExternalStore } from "react";
import { Alert, Linking, ScrollView, StyleSheet } from "react-native";
import { router, Stack, useFocusEffect, useLocalSearchParams } from "expo-router";
import { NavigationContentFrame } from "@/components/navigationChrome";
import {
  getAccountGeneration,
  subscribeAccountGeneration,
} from "@/data/auth/accountGeneration";
import {
  readTripDayFeed,
  createDefaultManualStayRepository,
  readLocalTripPrincipal,
} from "@/data/auth/localTripAccess";
import { loadP3Detail, type P3DetailState } from "./p3DetailRead";
import { UiText } from "@/ui/controls";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { visual } from "@/ui/visual";
import { StayReadView } from "./StayReadView";
import { useMinuteClock } from "./useMinuteClock";
import { localCalendarDate } from "@/domain/trip/dayReadModel";
import { P3StayEditor } from "./P3StayEditor";
import { useTripView } from "./TripViewContext";

import type { DetailEditorPresentation } from "./hostedManualItinerary";
import { useHostedDetailItineraryEdit } from "./useHostedDetailItineraryEdit";

export function P3Detail() {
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
  const openHostedEdit = useHostedDetailItineraryEdit("P3", tripId, itemId, generation);
  const [state, setState] = useState<P3DetailState | null>(null);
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
      void loadP3Detail(
        {
          tripId,
          itemId,
          generation,
          occurrence:
            params.occurrence === "CHECKOUT"
              ? "CHECKOUT"
              : params.occurrence === "BASE"
                ? "BASE"
                : "CHECKIN",
        },
        {
          read: async (id) => {
            const principal = await readLocalTripPrincipal();
            if (active && generation === getAccountGeneration())
              setLocalOnly(principal?.kind === "GUEST");
            return (await readTripDayFeed()).trip(id);
          },
          repository: createDefaultManualStayRepository,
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
  const clock = useMinuteClock(visible?.presentation.zone ?? null);
  const currentDate = visible?.presentation.zone
    ? localCalendarDate(clock.instant, visible.presentation.zone)
    : null;
  const role =
    params.occurrence === "CHECKOUT"
      ? "CHECKOUT"
      : params.occurrence === "BASE"
        ? "BASE"
        : "CHECKIN";
  const date =
    role === "CHECKOUT"
      ? visible?.presentation.end
      : role === "BASE" &&
          typeof params.date === "string" &&
          /^\d{4}-\d{2}-\d{2}$/.test(params.date) &&
          visible &&
          params.date >= visible.presentation.start &&
          params.date <= visible.presentation.end
        ? params.date
        : visible?.presentation.start;
  const context =
    currentDate && date
      ? date < currentDate
        ? "PAST"
        : date === currentDate
          ? "TODAY"
          : "FUTURE"
      : "UNKNOWN";
  const targets = visible?.mapTargets;
  const openMap = (url: string) => {
    void Linking.openURL(url).catch(() => Alert.alert(t("p3.mapUnavailable")));
  };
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
        save={participation => editor.repository.saveParticipation(editor.draft, participation)}
      />
    ), refreshSavedItem);
  } : undefined;
  const presentation = visible
    ? {
        ...visible.presentation,
        participation: visible.presentation.participation && {
          ...visible.presentation.participation, onOpen: editParticipants,
        },
        pending: !localOnly && visible.presentation.pending,
        addExpense: () =>
          router.push(
            tripItemExpenseDestination(
              tripId,
              itemId,
              generation,
              "P3",
              visible.presentation.title,
              date ?? visible.presentation.start,
            ),
          ),
        ...(targets
          ? {
              map: () => openMap(targets.map),
              ...(targets.navigate ? { navigate: () => openMap(targets.navigate!) } : {}),
            }
          : {}),
      }
    : null;
  const renderEditor = (presentation: DetailEditorPresentation) => visible?.editor ? (
    <P3StayEditor
      sourceScan={localOnly ? undefined : createP3SourceScanPort()}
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
        family="P3"
        tripId={tripId}
        itemId={itemId}
        generation={generation}
        enabled={Boolean(visible)}
        onDeleted={finishDelete}
        editLabel={t("tripCreate.editStay")}
        onEdit={visible?.editor ? () => openHostedEdit(renderEditor, refreshSavedItem) : undefined}
      />
      <NavigationContentFrame>
        <ScrollView
          keyboardShouldPersistTaps="handled"
          style={styles.root}
          contentContainerStyle={styles.content}
        >
          {visible ? (
            <StayReadView sharedSections stay={presentation!} role={role} context={context} />
          ) : failed ? (
            <UiText accessibilityRole="alert" style={styles.meta}>
              {t("dayFeed.unavailable")}
            </UiText>
          ) : (
            <DayReadSkeleton />
          )}
          {visible ? <LinkedItemExpenses tripId={tripId} itemId={itemId} generation={generation} onAdd={presentation?.addExpense} /> : null}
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

import { recordQaCoreTiming } from "@/data/sync/recordQaMetadataTiming";
import { DirectParticipantsEditor } from "./DirectParticipantsEditor";
import { tripItemExpenseDestination } from "./tripItemExpenseDestination";
import { LinkedItemExpenses } from "./LinkedItemExpenses";
import { LocalItemImportOriginals } from "./LocalItemImportOriginals";
import { useDetailCloudRefresh } from "./useDetailCloudRefresh";
import { DayReadSkeleton } from "./DayReadSkeleton";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { ScrollView, StyleSheet } from "react-native";
import { router, Stack, useFocusEffect, useLocalSearchParams } from "expo-router";
import { NavigationContentFrame } from "@/components/navigationChrome";
import {
  getAccountGeneration,
  subscribeAccountGeneration,
} from "@/data/auth/accountGeneration";
import {
  readTripDayFeed,
  createDefaultManualPlanRepository,
  readLocalTripPrincipal,
} from "@/data/auth/localTripAccess";
import { loadP1Detail, type P1DetailState } from "./p1DetailRead";
import { readCertifiedPlanAfterJournalMismatch } from "@/data/repositories/tripDayFeedRepository";
import { UiText } from "@/ui/controls";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { visual } from "@/ui/visual";
import { P1Row } from "./P1Row";
import { useItemDocumentLinks } from "./P1DocumentLinkPicker";
import { P1PlanEditor } from "./P1PlanEditor";
import { useTripView } from "./TripViewContext";

import type { DetailEditorPresentation } from "./hostedManualItinerary";
import { useHostedDetailItineraryEdit } from "./useHostedDetailItineraryEdit";

export function P1Detail() {
  useUiLocale();
  const params = useLocalSearchParams<{
    tripId?: string;
    importJobId?: string;
    itemId?: string;
    occurrence?: string;
  }>();
  const tripId = typeof params.tripId === "string" ? params.tripId : "";
  const itemId = typeof params.itemId === "string" ? params.itemId : "";
  const generation = useSyncExternalStore(
    subscribeAccountGeneration,
    getAccountGeneration,
  );
  const { reportManualOutcome } = useTripView();
  const openHostedEdit = useHostedDetailItineraryEdit("P1", tripId, itemId, generation);
  const [state, setState] = useState<P1DetailState | null>(null);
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
      void loadP1Detail(
        {
          tripId,
          itemId,
          generation,
          occurrence: params.occurrence === "END" ? "END" : "START",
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
          repository: createDefaultManualPlanRepository,
          readCertified: readCertifiedPlanAfterJournalMismatch,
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
  const detailRevision = visible?.presentation.display.semantic_revision;
  useEffect(() => {
    if (detailRevision !== undefined &&
        itemId === process.env.EXPO_PUBLIC_OTR_QA_CORE_TIMING_ITEM)
      recordQaCoreTiming(tripId, "DETAIL_STATE_COMMITTED", { revision: detailRevision });
  }, [tripId, itemId, detailRevision]);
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
  const renderEditor = (presentation: DetailEditorPresentation) => visible?.editor ? (
    <P1PlanEditor
      tripId={tripId}
      itemId={itemId}
      opened={visible.editor}
      {...presentation}
    />
  ) : null;
  const addExpense = visible
    ? () =>
        router.push(
          tripItemExpenseDestination(
            tripId,
            itemId,
            generation,
            "P1",
            visible.presentation.display.title,
            visible.presentation.display.clocks.start?.local_date ?? undefined,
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
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button
          icon="square.and.pencil"
          accessibilityLabel={t("tripCreate.editPlan")}
          disabled={!visible?.editor}
          onPress={() => {
            if (visible?.editor) openHostedEdit(renderEditor, refreshSavedItem);
          }}
        />
      </Stack.Toolbar>
      <NavigationContentFrame>
        <ScrollView
          keyboardShouldPersistTaps="handled"
          style={styles.root}
          contentContainerStyle={styles.content}
        >
          {visible ? (
            <P1Row
              {...visible.presentation}
              facts={{
                ...visible.presentation.facts,
                pending: !localOnly && visible.presentation.facts.pending,
              }}
              actions={editParticipants ? { participants: editParticipants } : undefined}
              depth="I"
              showHeader={false}
              sharedSections
              onDepth={() => router.back()}
            >
              <LinkedItemExpenses tripId={tripId} itemId={itemId} generation={generation} onAdd={addExpense} />
              <LocalItemImportOriginals
                tripId={tripId}
                itemId={itemId}
                generation={generation}
                revision={revision}
                section={{ onAdd: documentLinks.open, pending: documentLinks.pending }}
              />
            </P1Row>
          ) : failed ? (
            <UiText accessibilityRole="alert" style={styles.meta}>
              {t("dayFeed.unavailable")}
            </UiText>
          ) : (
            <DayReadSkeleton />
          )}
        </ScrollView>
      </NavigationContentFrame>
      {visible ? documentLinks.dialog : null}
    </>
  );
}
const createStyles = (colors: UiColors) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.background },
    content: { alignSelf: "center", width: "100%", maxWidth: 680, paddingBottom: visual.space.section },
    meta: {
      ...visual.type.meta,
      color: colors.textSecondary,
      padding: visual.space.page,
    },
  });

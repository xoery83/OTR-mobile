import { isDevSyncTransport } from "@/data/operations/transportMode";
import { SheetRoutePanel } from "@/components/SheetRoutePanel";
import {
  listCaptureTripPriors,
  readCaptureTripPrior,
} from "@/features/capture/captureTripPrior";
import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import { router, useFocusEffect, useIsFocused, useLocalSearchParams, useNavigation } from "expo-router";
import { useRoute, type NavigationProp, type NavigationState } from "expo-router/react-navigation";
import { SafeAreaView } from "react-native-safe-area-context";
import { StyleSheet, Text, View } from "react-native";
import { readCommittedLocalPrincipal } from "@/data/auth/authRepository";
import type { GuestLocalWorkspace } from "@/data/auth/guestLocalWorkspace";
import {
  getAccountGeneration,
  subscribeAccountGeneration,
} from "@/data/auth/accountGeneration";
import { assertAccountRequestGeneration } from "@/data/auth/accountRequestContext";
import { captureOriginPath } from "@/features/capture/captureOriginPath";
import { activeImportSheetPage, pushImportHistoryFromActivity } from "@/features/capture/importSheetNavigation";
import { createCaptureStaging } from "@/features/capture/captureStaging";
import { pickCaptureMaterial } from "@/native/capturePicker";
import { CaptureContent } from "@/features/capture/CaptureContent";
import { releaseImportManualFallback, stageImportManualFallback } from "@/features/capture/hostedImportManual";
import { TripSignInPrompt } from "@/features/auth/TripSignInPrompt";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { useThemedStyles } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { visual } from "@/ui/visual";

type Admission = {
  generation: number;
  accountId: string;
  staging: ReturnType<typeof createCaptureStaging>;
  tripPrior: string | null;
  tripName?: string;
  current: () => boolean;
  guest?: GuestLocalWorkspace;
};
// Only overlay invocations outlive their route. Purge on every account-generation change.
type RetainedDrafts = {
  current: {
    accountId: string;
    drafts: Map<string | null, ReturnType<typeof createCaptureStaging>>;
    activityPositions: Record<string, number>;
  } | null;
};
const overlayRetained: RetainedDrafts = { current: null };
const tabRetained: RetainedDrafts = { current: null };
subscribeAccountGeneration(() => {
  for (const retained of [overlayRetained, tabRetained]) {
    retained.current?.drafts.forEach((draft) => draft.cancel());
    retained.current = null;
  }
});
export default function CaptureRoute({ overlay = false, hosted = false, hostedChild = false, onHostedClose, canUseHostedSource, onReturningTripSignIn }: {
  overlay?: boolean; hosted?: boolean; hostedChild?: boolean; onHostedClose?: () => void;
  canUseHostedSource?: () => boolean;
  onReturningTripSignIn?: (generation: number, routeKey: string) => void;
} = {}) {
  const { jobId, origin, originGeneration, tripId, importOriginRouteKey } = useLocalSearchParams<{
    tripId?: string;
    jobId?: string;
    origin?: string;
    originGeneration?: string;
    importOriginRouteKey?: string;
  }>();
  const navigation = useNavigation<Omit<NavigationProp<{
    capture: { tripId?: string; jobId?: string; origin?: string; originGeneration?: string };
  }>, "getState"> & { getState(): NavigationState | undefined }>();
  const route = useRoute();
  useUiLocale();
  const focused = useIsFocused();
  const styles = useThemedStyles(createStyles);
  const generation = useSyncExternalStore(
    subscribeAccountGeneration,
    getAccountGeneration,
    getAccountGeneration,
  );
  const retained = overlay ? overlayRetained : tabRetained;
  const [admission, setAdmission] = useState<Admission | null>(null);
  const [preparation, setPreparation] = useState<{ generation: number; stage: "draft" | "done"; returning?: boolean } | null>(null);
  const [draftWarning, setDraftWarning] = useState(false);
  const openingHostedReview = useRef(false);
  const activityPositionsRef = useRef<Record<string, number>>({});
  useFocusEffect(
    useCallback(() => {
      let active = true;
      let visibleStaging: ReturnType<typeof createCaptureStaging> | null = null;
      let stopSaving: (() => void) | undefined;
      openingHostedReview.current = false;
      if (!hosted) setAdmission(null);
      setPreparation(null);
      setDraftWarning(false);
      void readCommittedLocalPrincipal()
        .then(async (principal) => {
          if (!active || getAccountGeneration() !== generation || canUseHostedSource?.() === false) return;
          if (principal?.kind === "ACCOUNT" || principal?.kind === "GUEST")
            setPreparation({ generation, stage: "draft" });
          const guest = principal?.kind === "GUEST"
            ? await (await import("@/data/auth/guestLocalWorkspace")).openGuestLocalWorkspace()
            : undefined;
          const accountId = principal?.kind === "ACCOUNT" ? principal.accountId : guest?.scope.localId;
          if (accountId) {
            if (guest && (principal?.kind !== "GUEST" || guest.scope.generation !== generation ||
                guest.scope.localId !== principal.localId))
              return;
            const next = { accountId, generation };
            assertAccountRequestGeneration({ ...next, tripId: "" });
            const readPrior = guest ? guest.trips.getTrip : (id: string) => readCaptureTripPrior(id, next);
            const prior =
              typeof tripId === "string" && tripId
                ? await readPrior(tripId)
                : null;
            if (!active || generation !== getAccountGeneration() || canUseHostedSource?.() === false) return;
            if (tripId && !prior) throw new Error("CAPTURE_PRIOR_UNAVAILABLE");
            const owner = { accountId, tripPrior: prior?.id ?? null };
            const lease = () => {
              try {
                assertAccountRequestGeneration({ ...next, tripId: "" });
                return active && next.generation === getAccountGeneration() && canUseHostedSource?.() !== false;
              } catch {
                return false;
              }
            };
            if (retained.current?.accountId !== accountId) {
              retained.current?.drafts.forEach((draft) => draft.cancel());
              retained.current = { accountId, drafts: new Map(), activityPositions: {} };
            }
            activityPositionsRef.current = retained.current.activityPositions;
            const persistDraft = Boolean(guest) ||
              isDevSyncTransport();
            const draftFiles = persistDraft ? await import("@/data/repositories/captureDraftRepository") : null;
            if (!lease()) return;
            let staging = retained.current.drafts.get(owner.tripPrior);
            if (staging) staging.resume(owner, lease);
            else {
              staging = createCaptureStaging(
                async (source, current) => {
                  const selections = await pickCaptureMaterial(source, current, Boolean(guest));
                  if (!draftFiles) return selections;
                  const retainedSelections = [];
                  try {
                    for (const selection of selections) {
                      if (!current?.()) break;
                      retainedSelections.push(
                        await draftFiles.retainCaptureDraftSelection(
                          accountId,
                          selection,
                          current,
                        ),
                      );
                    }
                    return retainedSelections;
                  } catch (error) {
                    selections.forEach((selection) => selection.release?.());
                    throw error;
                  }
                },
                lease,
                owner,
              );
              if (draftFiles) {
                try {
                  const saved = await draftFiles.readCaptureDraft(owner, { verifyOriginals: false });
                  if (!lease()) return;
                  if (
                    saved?.tripTarget &&
                    !(await readPrior(saved.tripTarget.id))
                  ) {
                    setDraftWarning(true);
                  } else if (saved) staging.restore(saved);
                } catch {
                  if (lease()) setDraftWarning(true);
                }
              }
              if (!lease()) return;
              retained.current.drafts.set(owner.tripPrior, staging);
            }
            visibleStaging = staging;
            if (draftFiles) {
              const currentStaging = staging;
              stopSaving = staging.subscribe(() => {
                if (!lease() || !currentStaging.isVisible()) return;
                try {
                  draftFiles.saveCaptureDraft(owner, currentStaging.getDraftSnapshot());
                } catch {
                  setDraftWarning(true);
                }
              });
            }
            setAdmission({
              ...next,
              staging,
              tripPrior: owner.tripPrior,
              tripName: prior?.name,
              current: lease,
              guest,
            });
          } else if (hosted) setAdmission(null);
          setPreparation({ generation, stage: "done", returning: principal?.kind === "SIGNED_OUT" });
        })
        .catch(() => {
          if (!active) return;
          if (hosted) setAdmission(null);
          setPreparation({ generation, stage: "done" });
        });
      return () => {
        stopSaving?.();
        active = false;
        // Dependency cleanup must not erase a newer focused invocation.
        const parent = hosted ? navigation.getState() : navigation.getParent()?.getState() ?? navigation.getState();
        const destination = parent?.routes[parent.index];
        const openingReview =
          (hosted && (openingHostedReview.current || destination?.name === "review")) ||
          destination?.name === "import-review" ||
          Boolean(destination?.params && "importJobId" in destination.params &&
            typeof destination.params.importJobId === "string");
        if (hosted || !openingReview) visibleStaging?.hide();
        if (!hosted && !openingReview) setAdmission(null);
        if (!overlay && !navigation.isFocused() && !openingReview)
          navigation.setParams({
            tripId: undefined,
            jobId: undefined,
            origin: undefined,
            originGeneration: undefined,
          });
      };
    }, [generation, navigation, tripId, retained, overlay, hosted, canUseHostedSource]),
  );
  const isCurrent = useCallback(() => {
    if (
      !admission ||
      (hosted && admission.tripPrior !== (tripId || null)) ||
      !admission.current() ||
      admission.generation !== getAccountGeneration()
    )
      return false;
    try {
      assertAccountRequestGeneration({ ...admission, tripId: "" });
      return true;
    } catch {
      return false;
    }
  }, [admission, hosted, tripId]);
  const readTripTargets = useCallback(async () => {
    if (!admission || !isCurrent()) throw new Error("CAPTURE_CONTEXT_STALE");
    // The composer opens on the same local discovery data as My Trips.
    // A foreground refresh must not block an existing Trip from the picker.
    const trips = await (admission.guest
      ? admission.guest.trips.listTrips()
      : listCaptureTripPriors(admission, { refresh: false }));
    if (!isCurrent()) throw new Error("CAPTURE_CONTEXT_STALE");
    return trips;
  }, [admission, isCurrent]);
  const validateTripPrior = useCallback(async (id: string) => {
    if (!admission || !isCurrent()) return false;
    const trip = await (admission.guest
      ? admission.guest.trips.getTrip(id)
      : readCaptureTripPrior(id, admission));
    return Boolean(trip) && isCurrent();
  }, [admission, isCurrent]);
  // An unfocused transparent overlay must not leak stale admission copy behind its destination.
  if (overlay && !hosted && !focused) return <></>;
  const admitted = admission?.generation === generation && (!hosted || admission.tripPrior === (tripId || null));
  const stage = preparation?.generation === generation ? preparation.stage : null;
  const body = admitted ? (
        <CaptureContent
          key={`${generation}:${jobId ?? ""}${admission.tripPrior ? `:${admission.tripPrior}` : ""}`}
          jobId={typeof jobId === "string" ? jobId : undefined}
          embeddedComposer={overlay}
          hostedComposer={hosted}
          progressFocused={focused}
          hostedChild={hostedChild}
          onHostedBack={hostedChild && onHostedClose ? () => {
            if (isCurrent()) onHostedClose();
          } : undefined}
          onOpenManualFallback={hosted ? request => {
            const state = activeImportSheetPage(navigation, route.key);
            if (!state || !isCurrent() || canUseHostedSource?.() === false) return;
            const sourceKey = route.key;
            const fallback = stageImportManualFallback({ ...request, generation, sourceKey });
            if (!fallback) return;
            navigation.dispatch({
              type: "PUSH", target: state.key, source: sourceKey,
              payload: { name: "manual", params: { fallback, editorKey: sourceKey } },
            });
            const next = navigation.getState();
            const top = next?.routes[next.index];
            if (next?.key !== state.key || top?.name !== "manual" ||
                next.routes[next.index - 1]?.key !== sourceKey ||
                !top.params || !("fallback" in top.params) || top.params.fallback !== fallback)
              releaseImportManualFallback(fallback);
          } : undefined}
          activityPositionsRef={activityPositionsRef}
          activityScope={hosted ? admission.current : undefined}
          onOpenAcceptedItem={(target) => {
            if (!isCurrent() || !target.family || !/^P[1-6]$/.test(target.family)) return;
            router.push({
              pathname: `/p${target.family.slice(1)}-detail`,
              params: {
                tripId: target.tripId,
                itemId: target.itemId,
                importJobId: target.jobId ?? jobId,
              },
            } as never);
          }}
          onReturnToTrip={(view, resultTripId, resultJobId, itemIds) => {
            if (isCurrent())
              router.push({
                pathname: "/trip-home",
                params: { tripId: resultTripId, view, importJobId: resultJobId,
                  ...(itemIds?.length ? { dayItems: itemIds.join(",") } : {}),
                },
              });
          }}
          isCurrent={isCurrent}
          draftStaging={admission.staging}
          draftPersistenceError={draftWarning}
          accountId={admission.accountId}
          localScope={admission.guest ? { accountId: admission.accountId, generation } : undefined}
          onSignInForConnections={admission.guest ? () => {
            if (isCurrent()) router.push("/foundation");
          } : undefined}
          tripName={admission.tripName}
          tripPrior={admission.tripPrior}
          readTripTargets={readTripTargets}
          validateTripPrior={validateTripPrior}
          onReopenJob={hosted || admission.guest ? undefined : (id) => navigation.setParams({ jobId: id })}
          onStartReplacement={(replacementTripId) => {
            if (!isCurrent() || canUseHostedSource?.() === false) return;
            router.replace({
              pathname: "/import-plans",
              params: { tripId: replacementTripId, origin: "TRIP", originGeneration: String(generation) },
            });
          }}
          onOpenActivityJob={hosted ? (id) => {
            if (!isCurrent() || canUseHostedSource?.() === false) return;
            pushImportHistoryFromActivity(navigation, route.key, {
              jobId: id,
              tripId: admission.tripPrior ?? undefined,
              originGeneration: String(generation),
            });
          } : undefined}
          onOpenRelatedUpdates={hosted ? ({ batchId, jobId, tripId }) => {
            const state = activeImportSheetPage(navigation, route.key);
            if (!state || !isCurrent() || canUseHostedSource?.() === false) return;
            navigation.dispatch({
              type: "PUSH", target: state.key, source: route.key,
              payload: {
                name: "updates",
                params: {
                  activityId: batchId, activityJobId: jobId, activityTripId: tripId,
                  originGeneration: String(generation), originKey: route.key,
                },
              },
            });
          } : undefined}
          onOpenReview={(id) => {
            if (!isCurrent()) return;
            if (hosted) {
              const state = activeImportSheetPage(navigation, route.key);
              if (openingHostedReview.current || !state || canUseHostedSource?.() === false) return;
              openingHostedReview.current = true;
              navigation.dispatch({
                type: "PUSH", target: state.key, source: route.key,
                payload: { name: "review", params: { jobId: id, originGeneration: String(generation), originKey: route.key } },
              });
            } else {
              navigation.setParams({ jobId: id });
              router.push({ pathname: "/import-review", params: { jobId: id } });
            }
          }}
          onCancel={() => {
            const target = captureOriginPath(
              origin,
              originGeneration,
              getAccountGeneration(),
            );
            if (!isCurrent()) return;
            if (onHostedClose) onHostedClose();
            else if (overlay && router.canGoBack()) router.back();
            else if (target) router.navigate(target as never);
            else if (admission.tripPrior)
              router.navigate({
                pathname: "/trip",
                params: { tripId: admission.tripPrior, view: "home" },
              });
            else if (router.canGoBack()) router.back();
            else router.navigate("/");
          }}
        />
      ) : stage === "done" ? (
        <TripSignInPrompt
          message={t(tripId ? "actionIsland.tripCaptureUnavailable"
            : preparation?.returning ? "tripCreate.returningImport" : "capture.signIn")}
          onSignIn={() => {
            if (!navigation.isFocused() || generation !== getAccountGeneration() ||
                canUseHostedSource?.() === false) return;
            if (origin === "TRIPS" && originGeneration !== String(generation)) return;
            if (preparation?.returning && onReturningTripSignIn && !tripId && origin === "TRIPS" && importOriginRouteKey) {
              onReturningTripSignIn(generation, importOriginRouteKey);
              return;
            }
            router.push("/foundation");
          }}
        />
      ) : (
        <Text style={styles.message}>
          {t(stage === "draft" ? "capture.preparingDraft" : "capture.checking")}
        </Text>
      );
  if (hosted) {
    return admitted ? <View style={styles.hosted}>{body}</View> : (
      <SheetRoutePanel
        title={t("capture.composer.title")}
        onBack={hostedChild ? (onHostedClose ?? (() => router.back())) : undefined}
      >
        {body}
      </SheetRoutePanel>
    );
  }
  return (
    <SafeAreaView edges={["bottom", "left", "right"]} style={[styles.body, overlay && styles.overlay]}>
      {body}
    </SafeAreaView>
  );
}

const createStyles = (colors: UiColors) =>
  StyleSheet.create({
    body: { flex: 1, backgroundColor: colors.background },
    overlay: { backgroundColor: colors.transparent },
  hosted: { flex: 1 },
    message: {
      padding: visual.space.page,
      color: colors.textSecondary,
      ...visual.type.row,
    },
  });

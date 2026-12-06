import { useEffect, useState, useSyncExternalStore } from "react";
import { router, Stack, useLocalSearchParams, useNavigation } from "expo-router";
import { View, StyleSheet } from "react-native";
import { readLocalAccountDisplayName } from "@/data/repositories/defaultAccountProfileRepository";
import { useSheetMotion } from "@/components/SheetHost";
import { SheetRoutePanel } from "@/components/SheetRoutePanel";
import { requireAdoptedUserId, readNativeDirectedInvitePorts } from "@/data/auth/authRepository";
import {
  captureAccountRequestContext,
  assertAccountRequestContext,
} from "@/data/auth/accountRequestContext";
import {
  getAccountGeneration,
  subscribeAccountGeneration,
} from "@/data/auth/accountGeneration";
import { coreUuid } from "@/domain/trip/tripCoreV2";
import { createPendingClaimSubmissionController } from "@/features/people/pendingClaimSubmissionController";
import { PendingClaimSubmissionScreen } from "@/features/people/PendingClaimSubmissionScreen";
import { UiText } from "@/ui/controls";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { useThemedStyles } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { visual } from "@/ui/visual";

type Controller = ReturnType<typeof createPendingClaimSubmissionController>;
// Only an actual incoming invitation is accepted; the controller re-reads its authorized facts.
export default function PendingClaimRoute() {
  useUiLocale();
  const navigation = useNavigation();
  const { requestCloseWithAction } = useSheetMotion();
  const hasSheetPredecessor = (navigation.getState()?.index ?? 0) > 0;
  const params = useLocalSearchParams<{ tripId?: string; inviteId?: string; generalRequestId?: string }>();
  const generation = useSyncExternalStore(
    subscribeAccountGeneration,
    getAccountGeneration,
    getAccountGeneration,
  );
  const tripId =
    typeof params.tripId === "string" && coreUuid.safeParse(params.tripId).success
      ? params.tripId
      : null;
  const inviteId =
    typeof params.inviteId === "string" && coreUuid.safeParse(params.inviteId).success
      ? params.inviteId
      : null;
  const generalRequestId = coreUuid.safeParse(params.generalRequestId);
  const rawGeneralRequestId = params.generalRequestId;
  const requestId = generalRequestId.success ? generalRequestId.data : null;
  const invalidGeneralRequest = rawGeneralRequestId !== undefined && !requestId;
  const key = JSON.stringify([tripId, inviteId, generation, requestId, invalidGeneralRequest]);
  const [entry, setEntry] = useState<{ key: string; controller: Controller; accountName?: string; issuerName?: string } | null>(
    null,
  );
  const [failure, setFailure] = useState<string | null>(null);
  const styles = useThemedStyles(createStyles);
  useEffect(() => {
    if (!tripId || !inviteId || invalidGeneralRequest) return;
    let alive = true;
    const abort = new AbortController();
    let controller: Controller | undefined;
    void (async () => {
      try {
        const context = await captureAccountRequestContext(tripId, requireAdoptedUserId);
        if (!alive || context.generation !== generation) return;
        const p = await readNativeDirectedInvitePorts();
        const ports = {
          account: p.account,
          invitations: p.reader,
          reader: p.resolutionReader,
          attempts: p.attempts,
        };
        await assertAccountRequestContext(context, requireAdoptedUserId);
        if (!alive || getAccountGeneration() !== generation) return;
        controller = createPendingClaimSubmissionController(context, inviteId, ports, requestId ? {
          requestId,
          verify: p.generalClaimIntake.verify,
          people: p.resolutionReader.initialPersons,
          release: p.generalClaimIntake.cancel,
          assertRequestWithinGate: p.generalClaimIntake.assertRequestWithinGate,
        } : undefined);
        setEntry({ key, controller });
        void controller.load();
        if (requestId) {
          const [profile, summary] = await Promise.allSettled([
            readLocalAccountDisplayName(context.accountId),
            p.generalClaimIntake.preview(requestId, abort.signal),
          ]);
          if (alive && generation === getAccountGeneration()) {
            const accountName = profile.status === "fulfilled" ? profile.value ?? undefined : undefined;
            const issuerName = summary.status === "fulfilled" && summary.value.status === "VALID"
              ? summary.value.issuerName : undefined;
            setEntry({ key, controller, accountName, issuerName });
          }
        }
      } catch {
        if (alive && getAccountGeneration() === generation) setFailure(key);
      }
    })();
    return () => {
      alive = false;
      abort.abort();
      controller?.dispose();
    };
  }, [tripId, inviteId, generation, key, invalidGeneralRequest, requestId]);
  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <SheetRoutePanel title={t("people.joinTrip.confirmTitle")} onBack={hasSheetPredecessor ? () => router.back() : undefined} ownsScroll compact>
        <View style={styles.screen}>
        {entry?.key === key ? (
          <PendingClaimSubmissionScreen controller={entry.controller} accountName={entry.accountName} issuerName={entry.issuerName} onMyTrips={() => {
            if (!navigation.isFocused() || generation !== getAccountGeneration()) return;
            requestCloseWithAction(() => {
              if (generation === getAccountGeneration()) router.dismissTo("/");
            });
          }} onReviewRequest={recordedRequestId => {
            if (tripId && navigation.isFocused() && generation === getAccountGeneration())
              router.replace({ pathname: "/trip-invitations/resolve", params: { tripId, requestId: recordedRequestId } });
          }} />
        ) : (
          <View>
            <UiText>
              {t(
                !tripId || !inviteId || invalidGeneralRequest || failure === key
                  ? "people.claimResolution.unavailable"
                  : "people.claimResolution.loading",
              )}
            </UiText>
          </View>
        )}
        </View>
      </SheetRoutePanel>
    </>
  );
}
const createStyles = (colors: UiColors) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.background, padding: visual.space.page },
  });

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { router, Stack, useLocalSearchParams, useNavigation } from "expo-router";
import { useIsFocused } from "expo-router/react-navigation";
import { View, StyleSheet } from "react-native";
import { AccountManagementScreen } from "@/components/AccountManagementScreen";
import { SheetRoutePanel } from "@/components/SheetRoutePanel";
import { readAdoptedLocalSession, requireAdoptedUserId, readNativeDirectedInvitePorts } from "@/data/auth/authRepository";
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
import { joinTripAccountLabel } from "@/features/people/JoinTripPreview";
import { PendingClaimSubmissionScreen } from "@/features/people/PendingClaimSubmissionScreen";
import { UiButton, UiSection, UiText } from "@/ui/controls";
import { maskEmail } from "@/components/globalMenuModel";
import { directedInvitationAccountReturn, hasOpenDirectedAccountAcceptance } from "@/data/repositories/incomingInvitationSelection";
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
  const focused = useIsFocused();
  const [inviteSignIn, setInviteSignIn] = useState(false);
  const finishInvitationSignIn = useCallback(() => setInviteSignIn(false), []);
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
  const directed = Boolean(tripId && inviteId && !requestId && !invalidGeneralRequest);
  const active = !directed || focused;
  const key = JSON.stringify([tripId, inviteId, generation, requestId, invalidGeneralRequest]);
  const [entry, setEntry] = useState<{
    key: string; controller: Controller; account?: { name: string; email: string | null };
  } | null>(
    null,
  );
  const [failure, setFailure] = useState<{ key: string; signIn: boolean } | null>(null);
  const styles = useThemedStyles(createStyles);
  useEffect(() => {
    if (!active || !tripId || !inviteId || invalidGeneralRequest) return;
    // The Account sheet restores focus after it has adopted the new session.
    setEntry(null);
    setFailure(null);
    let alive = true;
    let controller: Controller | undefined;
    void (async () => {
      try {
        const identity = requestId ? undefined : (await readAdoptedLocalSession())?.identity;
        if (!alive || generation !== getAccountGeneration()) return;
        if (!requestId && !identity) {
          setFailure({ key, signIn: true });
          return;
        }
        const context = await captureAccountRequestContext(tripId, requireAdoptedUserId);
        if (!alive || context.generation !== generation) return;
        const p = await readNativeDirectedInvitePorts();
        const ports = {
          account: p.account,
          invitations: p.reader,
          reader: p.resolutionReader,
          attempts: p.attempts,
          refreshAndReadPeople: p.refreshAndReadPeople,
          retainDirectedSelection: async (scope: typeof context, inviteId: string) => {
            const previous = await p.selection.read(scope);
            if (previous && (previous.tripId !== scope.tripId || previous.inviteId !== inviteId)) {
              const original = await p.attempts.readResolution({ ...scope, tripId: previous.tripId });
              if (hasOpenDirectedAccountAcceptance(original, previous.inviteId) ||
                  (original && !original.receipt && !(original.rejection && original.rejectionSource === "INITIAL_EXECUTION")))
                throw Error("PENDING_CLAIM_OTHER_ORIGINAL_REQUIRED");
              await p.selection.clear(scope, previous);
            }
            await p.selection.select(scope, { tripId: scope.tripId, inviteId });
          },
        };
        await assertAccountRequestContext(context, requireAdoptedUserId);
        if (!alive || getAccountGeneration() !== generation ||
            (identity && identity.userId !== context.accountId)) return;
        controller = createPendingClaimSubmissionController(context, inviteId, ports, requestId ? {
          requestId,
          reference: p.generalClaimIntake.generalReference,
          verify: p.generalClaimIntake.verify,
          people: p.resolutionReader.initialPersons,
          release: (scope, originalRequestId) => p.generalClaimIntake.cancel(scope, originalRequestId,
            lockedScope => p.attempts.assertRequestDiscardableWithinGate(lockedScope, originalRequestId)),
          assertRequestWithinGate: p.generalClaimIntake.assertRequestWithinGate,
        } : undefined);
        setEntry({
          key, controller,
          ...(identity ? { account: { name: joinTripAccountLabel(identity.displayName, identity.email), email: maskEmail(identity.email) } } : {}),
        });
        void controller.load();
      } catch {
        if (alive && getAccountGeneration() === generation) setFailure({ key, signIn: false });
      }
    })();
    return () => {
      alive = false;
      controller?.dispose();
    };
  }, [active, tripId, inviteId, generation, key, invalidGeneralRequest, requestId]);
  const openAccount = () => {
    if (!directed || !tripId || !inviteId || !navigation.isFocused() || generation !== getAccountGeneration()) return;
    router.push({ pathname: "/account", params: {
      returnTo: directedInvitationAccountReturn({ tripId, inviteId }),
    } });
  };
  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <SheetRoutePanel title={t(directed ? "people.directedAccountJoin.title" : "people.pendingClaim.title")} onBack={hasSheetPredecessor ? () => router.back() : undefined} ownsScroll>
        <View style={styles.screen}>
        {entry?.key === key ? (
          <PendingClaimSubmissionScreen
            controller={entry.controller}
            account={entry.account}
            onSwitchAccount={directed ? openAccount : undefined}
            onJoined={focused ? () => {
              const { phase } = entry.controller.getSnapshot();
              if (tripId && (phase === "JOINED" || phase === "ALREADY_JOINED") &&
                  navigation.isFocused() && generation === getAccountGeneration())
                router.dismissTo({ pathname: "/trip-home", params: { tripId, view: "home" } });
            } : undefined}
            onReviewRequest={recordedRequestId => {
              if (tripId && navigation.isFocused() && generation === getAccountGeneration())
                router.replace({ pathname: "/trip-invitations/resolve", params: { tripId, requestId: recordedRequestId } });
            }}
          />
        ) : directed && failure?.key === key && failure.signIn ? (
          <UiSection>
            <UiText>{t("people.directedAccountJoin.signInPrompt")}</UiText>
            <UiButton label={t("people.joinTrip.signIn")} disabled={inviteSignIn} onPress={() => setInviteSignIn(true)} />
          </UiSection>
        ) : (
          <View>
            <UiText>
              {t(
                !tripId || !inviteId || invalidGeneralRequest || failure?.key === key
                  ? "people.claimResolution.unavailable"
                  : "people.claimResolution.loading",
              )}
            </UiText>
          </View>
        )}
        {inviteSignIn ? <AccountManagementScreen finishEmbeddedSignIn={finishInvitationSignIn} /> : null}
        </View>
      </SheetRoutePanel>
    </>
  );
}
const createStyles = (colors: UiColors) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.background, padding: visual.space.page },
  });

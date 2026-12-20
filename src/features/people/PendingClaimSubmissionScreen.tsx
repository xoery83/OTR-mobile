import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { refreshTripInvitationsAfterClaim } from "@/data/operations/tripInvitations";
import {
  getAccountGeneration,
  subscribeAccountGeneration,
} from "@/data/auth/accountGeneration";
import { UiButton, UiSection, UiText } from "@/ui/controls";
import { t } from "@/ui/locale";
import { visual } from "@/ui/visual";
import { JoinTripAccountCard, JoinTripPreview } from "./JoinTripPreview";
import { useUiLocale } from "@/ui/useUiLocale";
import type { createPendingClaimSubmissionController } from "./pendingClaimSubmissionController";

const terminalInvitationMessage = {
  EXPIRED: "people.directedClaim.expired",
  CLAIMED: "people.directedClaim.claimed",
  REVOKED: "people.directedClaim.revoked",
} as const;
type Controller = ReturnType<typeof createPendingClaimSubmissionController>;
type DisplayAccount = { name: string; email: string | null };
// Auth owns the original intent, receipt and lifecycle; opening this view never submits.
export function PendingClaimSubmissionScreen({ controller, account, onJoined, onReviewRequest, onSwitchAccount }: {
  controller: Controller;
  account?: DisplayAccount;
  onJoined?(): void;
  onSwitchAccount?(): void;
  onReviewRequest?(requestId: string): void;
}) {
  useUiLocale();
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  );
  const generation = useSyncExternalStore(
    subscribeAccountGeneration,
    getAccountGeneration,
    getAccountGeneration,
  );
  const view = { state, controller };
  const notifiedJoin = useRef(false);
  const notifiedRecorded = useRef<Controller | null>(null);
  const latest = useRef<typeof view | null>(view);
  useLayoutEffect(() => {
    latest.current = view;
    return () => {
      latest.current = null;
    };
  });
  useEffect(() => {
    if (generation !== controller.context.generation) return;
    if (state.phase === "RECORDED" && notifiedRecorded.current !== controller) {
      notifiedRecorded.current = controller;
      refreshTripInvitationsAfterClaim(generation);
    }
    if (state.phase === "JOINED" && onJoined && !notifiedJoin.current) {
      notifiedJoin.current = true;
      refreshTripInvitationsAfterClaim(generation);
      onJoined();
    }
  }, [state.phase, generation, controller, onJoined]);
  if (generation !== controller.context.generation) return null;
  const current = () =>
    latest.current === view &&
    controller.getSnapshot() === state &&
    getAccountGeneration() === controller.context.generation;
  if (state.preview?.acceptDirectedAccount && state.invitation &&
      (state.phase === "READY" || state.phase === "BUSY")) return (
    <ScrollView keyboardShouldPersistTaps="handled">
      <DirectedAccountJoinContent
        tripId={controller.context.tripId}
        invitation={state.invitation}
        summary={state.preview.directedAccountSummary}
        account={account}
        busy={state.phase === "BUSY"}
        onSwitchAccount={onSwitchAccount}
        onAccept={() => { if (current() && state.phase === "READY") void controller.submit(); }}
      />
    </ScrollView>
  );
  const selectedPerson = state.generalPersons?.persons.find(person => person.personId === state.selectedGeneralPersonId);
  return (
    <ScrollView keyboardShouldPersistTaps="handled">
      <UiSection>
        <UiText accessibilityLiveRegion="polite">
          {t(
            state.phase === "CHOOSE_PERSON"
              ? (state.generalPersons?.persons.length ? "people.pendingClaim.choosePerson" : "people.pendingClaim.noPeople")
              : state.phase === "READY"
              ? "people.pendingClaim.ready"
              : state.phase === "RECORDED"
                ? "people.pendingClaim.recorded"
                : (state.phase === "JOINED" || state.phase === "ALREADY_JOINED")
                  ? "people.directedAccountJoin.joined"
                  : state.phase === "READBACK"
                    ? "people.directedClaim.readback"
                    : state.phase === "ACCOUNT_UNAVAILABLE"
                      ? "people.directedAccountJoin.accountUnavailable"
                      : state.phase === "UNKNOWN"
                  ? "people.claimResolution.unknown"
                  : state.phase === "BUSY" || state.phase === "LOADING"
                    ? "people.claimResolution.busy"
                    : state.phase === "EXPIRED" || state.phase === "CLAIMED" || state.phase === "REVOKED"
                      ? terminalInvitationMessage[state.phase]
                      : "people.claimResolution.unavailable",
          )}
        </UiText>
        {state.invitation ? (
          <>
            <UiText>{state.invitation.tripName}</UiText>
            <UiText>{state.invitation.personName}</UiText>
          </>
        ) : null}
        {state.phase === "CHOOSE_PERSON" && state.generalPersons ? (
          <>
            <UiText>{state.generalPersons.tripName}</UiText>
            {state.generalPersons.persons.map(person => (
              <UiButton key={person.personId} label={person.displayName} variant="secondary"
                onPress={() => { if (current()) controller.choosePerson(person.personId); }} />
            ))}
            {state.generalPersons.nextPersonId ? (
              <UiButton label={t("people.pendingClaim.morePeople")} variant="secondary"
                onPress={() => { if (current()) void controller.loadMorePeople(); }} />
            ) : null}
          </>
        ) : null}
        {state.phase === "READY" && selectedPerson ? (
          <>
            <UiText>{state.generalPersons?.tripName}</UiText>
            <UiText>{selectedPerson.displayName}</UiText>
          </>
        ) : null}
        {state.phase === "READY" ? (
          <UiButton
            label={t("people.pendingClaim.submit")}
            disabled={!selectedPerson && !(state.preview && state.invitation)}
            onPress={() => {
              if (current() && (selectedPerson || (state.preview && state.invitation)))
                void controller.submit();
            }}
          />
        ) : null}
        {state.phase === "RECORDED" && state.requestId && onReviewRequest ? (
          <UiButton label={t("people.pendingClaim.viewRequest")} variant="secondary" onPress={() => {
            if (current() && state.requestId) onReviewRequest(state.requestId);
          }} />
        ) : null}
        {state.phase === "ACCOUNT_UNAVAILABLE" && onSwitchAccount ? (
          <UiButton label={t("people.directedAccountJoin.switchAccount")}
            onPress={() => { if (current()) onSwitchAccount(); }} />
        ) : null}
        {(state.phase === "JOINED" || state.phase === "ALREADY_JOINED") && onJoined ? (
          <UiButton label={t("people.claimResolution.openTrip")}
            onPress={() => { if (current()) onJoined(); }} />
        ) : null}
        {state.phase === "UNKNOWN" || state.phase === "READBACK" ? (
          <UiButton
            label={t("people.claimResolution.check")}
            variant="secondary"
            onPress={() => {
              if (current()) void controller.checkOriginal();
            }}
          />
        ) : null}
      </UiSection>
    </ScrollView>
  );
}


function DirectedAccountJoinContent({ tripId, invitation, summary, account, busy, onAccept, onSwitchAccount }: {
  tripId: string;
  invitation: NonNullable<ReturnType<Controller["getSnapshot"]>["invitation"]>;
  summary: NonNullable<ReturnType<Controller["getSnapshot"]>["preview"]>["directedAccountSummary"];
  account?: DisplayAccount;
  busy: boolean;
  onAccept(): void;
  onSwitchAccount?(): void;
}) {
  return (
    <View style={styles.content}>
      <JoinTripPreview tripId={tripId} summary={{
        issuerName: summary?.inviterName,
        tripName: invitation.tripName,
        destination: summary?.destination,
        startDate: summary?.startDate,
        endDate: summary?.endDate,
      }} />
      <JoinTripAccountCard account={{ name: account?.name.trim() || t("common.currentAccount"), email: account?.email ?? null }} />
      <UiButton label={t(busy ? "people.claimResolution.busy" : "people.directedAccountJoin.accept")}
        disabled={busy} onPress={onAccept} />
      <UiText>{t("people.directedAccountJoin.joiningAs", { name: invitation.personName })}</UiText>
      {onSwitchAccount ? <UiButton label={t("people.joinTrip.changeAccount")} variant="text"
        disabled={busy} onPress={onSwitchAccount} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  content: { width: "100%", maxWidth: 520, alignSelf: "center", gap: visual.space.row, paddingBottom: visual.space.page },
});

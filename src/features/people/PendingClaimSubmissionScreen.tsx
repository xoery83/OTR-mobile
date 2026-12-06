import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { ScrollView } from "react-native";
import { refreshTripInvitationsAfterClaim } from "@/data/operations/tripInvitations";
import {
  getAccountGeneration,
  subscribeAccountGeneration,
} from "@/data/auth/accountGeneration";
import { UiButton, UiSection, UiText } from "@/ui/controls";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import type { createPendingClaimSubmissionController } from "./pendingClaimSubmissionController";

const terminalInvitationMessage = {
  EXPIRED: "people.directedClaim.expired",
  CLAIMED: "people.directedClaim.claimed",
  REVOKED: "people.directedClaim.revoked",
} as const;
type Controller = ReturnType<typeof createPendingClaimSubmissionController>;
// Auth owns the original intent, receipt and lifecycle; opening this view never submits.
export function PendingClaimSubmissionScreen({ controller, onReviewRequest, onMyTrips }: {
  controller: Controller;
  onReviewRequest?(requestId: string): void;
  onMyTrips?(): void;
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
  const latest = useRef<typeof view | null>(view);
  useLayoutEffect(() => {
    latest.current = view;
    return () => {
      latest.current = null;
    };
  });
  useEffect(() => {
    if (state.phase === "RECORDED")
      refreshTripInvitationsAfterClaim(controller.context.generation);
  }, [state.phase, controller.context.generation]);
  if (generation !== controller.context.generation) return null;
  const current = () =>
    latest.current === view &&
    controller.getSnapshot() === state &&
    getAccountGeneration() === controller.context.generation;
  const selectedPerson = state.generalPersons?.persons.find(person => person.personId === state.selectedGeneralPersonId);
  return (
    <ScrollView keyboardShouldPersistTaps="handled">
      <UiSection>
        {state.phase === "RECORDED" ? <UiText accessibilityRole="header">{t("people.joinTrip.pendingTitle")}</UiText> : null}
        {state.phase === "CHOOSE_PERSON" ? <UiText accessibilityRole="header">{t("people.joinTrip.confirmTitle")}</UiText> : null}
        {state.phase === "RECORDED" && (state.generalPersons?.tripName || state.invitation?.tripName) ? (
          <UiText>{state.generalPersons?.tripName ?? state.invitation?.tripName}</UiText>
        ) : null}
        <UiText accessibilityLiveRegion="polite">
          {t(
            state.phase === "CHOOSE_PERSON"
              ? (state.generalPersons?.persons.length ? "people.pendingClaim.choosePerson" : "people.pendingClaim.noPeople")
              : state.phase === "READY"
              ? "people.pendingClaim.ready"
              : state.phase === "RECORDED"
                ? "people.pendingClaim.recorded"
                : state.phase === "UNKNOWN"
                  ? "people.claimResolution.unknown"
                  : state.phase === "BUSY" || state.phase === "LOADING"
                    ? "people.claimResolution.busy"
                    : state.phase === "EXPIRED" || state.phase === "CLAIMED" || state.phase === "REVOKED"
                      ? terminalInvitationMessage[state.phase]
                      : "people.claimResolution.unavailable",
          )}
        </UiText>
        {state.invitation && state.phase !== "RECORDED" && state.phase !== "EXPIRED" && state.phase !== "REVOKED" ? (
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
        {state.phase === "RECORDED" && onMyTrips ? (
          <UiButton label={t("people.joinTrip.myTrips")} onPress={() => { if (current()) onMyTrips(); }} />
        ) : null}
        {state.phase === "RECORDED" && state.requestId && onReviewRequest ? (
          <UiButton label={t("people.pendingClaim.viewRequest")} variant={onMyTrips ? "text" : "secondary"} onPress={() => {
            if (current() && state.requestId) onReviewRequest(state.requestId);
          }} />
        ) : null}
        {state.phase === "UNKNOWN" ? (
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

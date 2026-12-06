import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { ScrollView, View } from "react-native";
import { refreshTripInvitationsAfterClaim } from "@/data/operations/tripInvitations";
import {
  getAccountGeneration,
  subscribeAccountGeneration,
} from "@/data/auth/accountGeneration";
import { UiButton, UiSection, UiText } from "@/ui/controls";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { ClaimIdentityCard, ClaimIdentityChoices, ClaimTripSummary } from "./ClaimIdentityChoices";
import { visual } from "@/ui/visual";
import type { createPendingClaimSubmissionController } from "./pendingClaimSubmissionController";

const terminalInvitationMessage = {
  EXPIRED: "people.directedClaim.expired",
  CLAIMED: "people.directedClaim.claimed",
  REVOKED: "people.directedClaim.revoked",
} as const;
type Controller = ReturnType<typeof createPendingClaimSubmissionController>;
// Auth owns the original intent, receipt and lifecycle; opening this view never submits.
export function PendingClaimSubmissionScreen({ controller, onReviewRequest, onMyTrips, accountName, issuerName }: {
  controller: Controller;
  onReviewRequest?(requestId: string): void;
  onMyTrips?(): void;
  accountName?: string;
  issuerName?: string;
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
  const tripName = state.generalPersons?.tripName ?? state.invitation?.tripName;
  const selectedName = selectedPerson?.displayName ?? state.requestedDisplayName ?? (state.preview ? state.invitation?.personName : undefined);
  const showTrip = tripName && ["CHOOSE_PERSON", "READY", "RECORDED"].includes(state.phase);
  return (
    <ScrollView keyboardShouldPersistTaps="handled">
      <View style={{ gap: visual.space.card }}>
        {showTrip ? <ClaimTripSummary tripName={tripName} issuerName={issuerName} /> : null}
        {state.phase === "CHOOSE_PERSON" && state.generalPersons ? <ClaimIdentityChoices
          people={state.generalPersons.persons} accountName={accountName} hasMore={!!state.generalPersons.nextPersonId}
          onChoose={personId => { if (current()) controller.choosePerson(personId); }}
          onMore={() => { if (current()) void controller.loadMorePeople(); }}
          onNew={name => { if (current()) controller.chooseNewPerson(name); }} /> : null}
        {selectedName && state.phase === "READY" ? <UiSection title={t("people.joinTrip.identity.who")}>
          <ClaimIdentityCard name={selectedName} isNew={!!state.requestedDisplayName} />
          {state.generalPersons ? (
          <UiButton label={t("people.joinTrip.identity.other")} variant="text"
            onPress={() => { if (current()) controller.chooseAnotherPerson(); }} />
          ) : null}
        </UiSection> : null}
        {state.phase !== "CHOOSE_PERSON" ? <UiSection>
        {state.phase === "RECORDED" ? <UiText accessibilityRole="header">{t("people.joinTrip.pendingTitle")}</UiText> : null}
        <UiText accessibilityLiveRegion="polite">
          {t(state.phase === "READY" ? "people.pendingClaim.ready"
            : state.phase === "RECORDED" ? "people.pendingClaim.recorded"
              : state.phase === "UNKNOWN" ? "people.claimResolution.unknown"
                : state.phase === "BUSY" || state.phase === "LOADING" ? "people.claimResolution.busy"
                  : state.phase === "EXPIRED" || state.phase === "CLAIMED" || state.phase === "REVOKED"
                    ? terminalInvitationMessage[state.phase] : "people.claimResolution.unavailable")}
        </UiText>
        {state.phase === "READY" ? (
          <UiButton
            label={t("people.pendingClaim.submit")}
            disabled={!selectedName}
            onPress={() => {
              if (current() && selectedName)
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
        </UiSection> : null}
      </View>
    </ScrollView>
  );
}

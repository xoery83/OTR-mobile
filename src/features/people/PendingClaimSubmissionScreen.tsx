import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { AppIcon } from "@/components/AppIcon";
import { refreshTripInvitationsAfterClaim } from "@/data/operations/tripInvitations";
import {
  getAccountGeneration,
  subscribeAccountGeneration,
} from "@/data/auth/accountGeneration";
import { UiButton, UiSection, UiText } from "@/ui/controls";
import { formatUiDate, formatUiNumber, t } from "@/ui/locale";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { visual } from "@/ui/visual";
import { PersonAvatar } from "./PersonRow";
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
        invitation={state.invitation}
        summary={state.preview.directedAccountSummary}
        account={account}
        busy={state.phase === "BUSY"}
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
                : state.phase === "JOINED"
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
        {state.phase === "JOINED" && onJoined ? (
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


function DirectedAccountJoinContent({ invitation, summary, account, busy, onAccept }: {
  invitation: NonNullable<ReturnType<Controller["getSnapshot"]>["invitation"]>;
  summary: NonNullable<ReturnType<Controller["getSnapshot"]>["preview"]>["directedAccountSummary"];
  account?: DisplayAccount;
  busy: boolean;
  onAccept(): void;
}) {
  const colors = useUiTheme();
  const styles = useThemedStyles(joinStyles);
  const accountName = account?.name.trim() || t("common.currentAccount");
  const start = summary?.startDate;
  const end = summary?.endDate ?? start;
  const formatDay = (day: string) => formatUiDate(new Date(day), {
    year: "numeric", month: "short", day: "numeric", timeZone: "UTC",
  });
  let dates: string | null = null;
  if (start && end && start <= end) {
    const range = start === end ? formatDay(start)
      : t("people.directedAccountJoin.dateRange", { start: formatDay(start), end: formatDay(end) });
    const days = 1 + (Date.parse(end) - Date.parse(start)) / 86_400_000;
    const duration = days === 1 ? t("people.directedAccountJoin.oneDay")
      : t("people.directedAccountJoin.days", { count: formatUiNumber(days) });
    dates = t("people.directedAccountJoin.dateRangeDuration", { range, duration });
  }
  return (
    <View style={styles.content}>
      <View style={styles.hero}>
        <View style={styles.inviteIcon} accessibilityElementsHidden>
          <AppIcon name="person.badge.plus" color={colors.accent} size={27} />
        </View>
        <UiText accessibilityRole="header" style={styles.heroTitle}>
          {summary?.inviterName ? t("people.directedAccountJoin.from", { name: summary.inviterName })
            : t("people.directedAccountJoin.forYou")}
        </UiText>
        {summary?.inviterName ?
          <UiText style={[styles.secondary, styles.center]}>{t("people.directedAccountJoin.forYou")}</UiText> : null}
      </View>
      <View style={styles.summary}>
        <UiText accessibilityRole="header" style={styles.tripTitle}>{invitation.tripName}</UiText>
        {summary?.destination ? (
          <View style={styles.row}>
            <AppIcon name="mappin" size={17} color={colors.textSecondary} />
            <UiText style={[styles.secondary, styles.rowLabel]}>{summary.destination}</UiText>
          </View>
        ) : null}
        {dates ? (
          <View style={styles.row}>
            <AppIcon name="calendar" size={17} color={colors.textSecondary} />
            <UiText style={[styles.secondary, styles.rowLabel]}>{dates}</UiText>
          </View>
        ) : null}
      </View>
      <UiText style={styles.secondary}>{t("people.directedAccountJoin.yourAccount")}</UiText>
      <View style={[styles.row, styles.accountCard]}>
        <PersonAvatar name={accountName} connected hidden />
        <View style={styles.accountLabels}>
          <UiText style={styles.accountName}>{accountName}</UiText>
          {account?.email ? <UiText style={styles.secondary}>{account.email}</UiText> : null}
        </View>
        <AppIcon name="checkmark.circle" color={colors.accent} />
      </View>
      <UiButton label={t(busy ? "people.claimResolution.busy" : "people.directedAccountJoin.accept")}
        disabled={busy} onPress={onAccept} />
      <UiText style={[styles.secondary, styles.center]}>
        {t("people.directedAccountJoin.joiningAs", { name: invitation.personName })}
      </UiText>
    </View>
  );
}

const joinStyles = (colors: UiColors) => StyleSheet.create({
  content: { width: "100%", maxWidth: 520, alignSelf: "center", gap: visual.space.row, paddingBottom: visual.space.page },
  hero: { alignItems: "center", paddingVertical: visual.space.card, gap: visual.space.heading },
  inviteIcon: { width: 52, height: 52, borderRadius: visual.radius.pill, alignItems: "center",
    justifyContent: "center", backgroundColor: colors.accentSurface },
  heroTitle: { ...visual.type.tripHeroTitle, color: colors.textPrimary, textAlign: "center" },
  center: { textAlign: "center" },
  summary: { padding: visual.space.page, borderRadius: visual.radius.card, gap: visual.space.heading,
    backgroundColor: colors.controlTrack },
  tripTitle: { ...visual.type.section, color: colors.textPrimary },
  row: { flexDirection: "row", alignItems: "center", gap: visual.space.heading },
  accountCard: { padding: visual.space.card, borderRadius: visual.radius.card,
    borderWidth: StyleSheet.hairlineWidth, borderColor: colors.separator, backgroundColor: colors.surface },
  rowLabel: { flexShrink: 1 },
  accountLabels: { flex: 1, minWidth: 0, gap: visual.space.heading / 2 },
  accountName: { ...visual.type.row, color: colors.textPrimary },
  secondary: { ...visual.type.meta, color: colors.textSecondary },
});

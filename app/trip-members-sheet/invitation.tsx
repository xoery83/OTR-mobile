import { router, useLocalSearchParams, useNavigation } from "expo-router";
import { useRoute } from "expo-router/react-navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Share } from "react-native";
import { SheetRoutePanel } from "@/components/SheetRoutePanel";
import { useSheetMotion } from "@/components/SheetHost";
import { captureAccountRequestContext } from "@/data/auth/accountRequestContext";
import { readNativeDirectedInvitePorts, requireAdoptedUserId } from "@/data/auth/authRepository";
import { tripMembersInvocations } from "@/features/day-feed/hostedTripMembers";
import { createGeneralTripInvitationController } from "@/features/people/generalTripInvitationController";
import { UiButton, UiSection, UiText } from "@/ui/controls";
import { formatUiDate, t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";

type Controller = ReturnType<typeof createGeneralTripInvitationController>;

export default function TripInvitationLinkRoute() {
  useUiLocale();
  const { invocation, rosterKey } = useLocalSearchParams<{ invocation?: string; rosterKey?: string }>();
  const navigation = useNavigation();
  const { key } = useRoute();
  const { isExitPending } = useSheetMotion();
  const read = () => tripMembersInvocations.read(invocation);
  const entry = useSyncExternalStore(tripMembersInvocations.subscribe, read);
  const tripId = entry?.onInvitePerson ? entry.tripId : undefined;
  const [loaded, setLoaded] = useState<{ tripId: string; invocation?: string; controller: Controller } | null>(null);
  const [failed, setFailed] = useState(false);
  function hasRosterPredecessor() {
    const state = navigation.getState();
    return !!rosterKey && state?.routes[state.index]?.key === key &&
      state.routes[state.index - 1]?.key === rosterKey;
  }
  function current() {
    const now = read();
    return hasRosterPredecessor() && navigation.isFocused() && !isExitPending() && !!now?.onInvitePerson && now.tripId === tripId;
  }
  useEffect(() => {
    if (!tripId) return;
    let active = true;
    let controller: Controller | undefined;
    void (async () => {
      const scope = await captureAccountRequestContext(tripId, requireAdoptedUserId);
      const ports = await readNativeDirectedInvitePorts();
      if (!active || !current()) return;
      controller = createGeneralTripInvitationController(scope, {
        account: ports.account, attempts: ports.attempts, delivery: ports.generalInviteDelivery,
      });
      setLoaded({ tripId, invocation, controller });
      await controller.load();
    })().catch(() => { if (active && current()) setFailed(true); });
    return () => { active = false; controller?.dispose(); };
    // The owning invocation and Trip fence all reads and actions.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [invocation, key, rosterKey, tripId]);
  return (
    <SheetRoutePanel title={t("people.tripLink.title")} onBack={hasRosterPredecessor() ? () => { router.back(); } : undefined}>
      {tripId && loaded?.tripId === tripId && loaded.invocation === invocation ? (
        <InvitationLinkContent controller={loaded.controller} isCurrent={current} />
      ) : (
        <UiSection><UiText>{t(!tripId || failed ? "people.directedInvite.unavailable" : "people.directedInvite.loading")}</UiText></UiSection>
      )}
    </SheetRoutePanel>
  );
}

function InvitationLinkContent({ controller, isCurrent }: { controller: Controller; isCurrent(): boolean }) {
  const { phase, expiresAt } = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const openShareSheet = (url: string) => Share.share({ message: url });
  return (
    <UiSection>
      <UiText>{t(phase === "LOADING" || phase === "BUSY" ? "people.directedInvite.loading" :
        phase === "UNKNOWN" ? "people.directedInvite.unknown" :
        phase === "OTHER_ORIGINAL" ? "people.tripLink.otherOriginal" :
        phase === "UNAVAILABLE" ? "people.directedInvite.unavailable" : "people.tripLink.description")}</UiText>
      {phase === "READY" && expiresAt ? (
        <UiText>{t("people.tripLink.expiry", { date: formatUiDate(new Date(expiresAt), { dateStyle: "medium", timeStyle: "short" }) })}</UiText>
      ) : null}
      {phase === "EMPTY" ? <UiButton label={t("people.tripLink.create")}
        onPress={() => { void controller.issueAndShare(isCurrent, openShareSheet); }} /> : null}
      {phase === "READY" ? (
        <>
          <UiButton label={t("people.tripLink.share")}
            onPress={() => { void controller.share(isCurrent, openShareSheet); }} />
          <UiText>{t("people.tripLink.replaceHint")}</UiText>
          <UiButton label={t("people.tripLink.replace")} variant="secondary"
            onPress={() => { void controller.rotate(isCurrent, openShareSheet); }} />
          <UiButton label={t("people.tripLink.close")} variant="secondary"
            onPress={() => { void controller.close(isCurrent); }} />
        </>
      ) : null}
      {phase === "UNAVAILABLE" ? <UiButton label={t("people.directedInvite.reload")} variant="secondary" onPress={() => { if (isCurrent()) void controller.load(); }} /> : null}
      {phase === "UNKNOWN" ? <UiButton label={t("people.directedInvite.check")}
        onPress={() => { void controller.checkOriginal(isCurrent); }} /> : null}
    </UiSection>
  );
}

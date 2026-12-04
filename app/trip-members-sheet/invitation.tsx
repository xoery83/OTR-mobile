import { router, useFocusEffect, useLocalSearchParams, useNavigation } from "expo-router";
import { useRoute } from "expo-router/react-navigation";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AppState, Clipboard, Platform, Share } from "react-native";
import { SheetRoutePanel } from "@/components/SheetRoutePanel";
import { useSheetMotion } from "@/components/SheetHost";
import { getAccountGeneration, subscribeAccountGeneration } from "@/data/auth/accountGeneration";
import { captureAccountRequestContext } from "@/data/auth/accountRequestContext";
import { readNativeDirectedInvitePorts, requireAdoptedUserId } from "@/data/auth/authRepository";
import { tripMembersInvocations } from "@/features/day-feed/hostedTripMembers";
import { createGeneralTripInvitationController } from "@/features/people/generalTripInvitationController";
import { encodeTripInvitationQr } from "@/features/people/encodeTripInvitationQr";
import { saveTripInvitationQr, shareTripInvitationQr } from "@/features/people/shareTripInvitationQr";
import { useCachedTripInvitation } from "@/features/people/useCachedTripInvitation";
import { TripInvitationQr } from "@/features/people/TripInvitationQr";
import { UiButton, UiSection, UiText } from "@/ui/controls";
import { formatUiDate, t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { awaitInvitationPhotosForeground } from "@/features/people/invitationPhotosForeground";

type Controller = ReturnType<typeof createGeneralTripInvitationController>;

export default function TripInvitationLinkRoute() {
  useUiLocale();
  const { invocation, rosterKey } = useLocalSearchParams<{ invocation?: string; rosterKey?: string }>();
  const navigation = useNavigation();
  const { key } = useRoute();
  const { isExitPending } = useSheetMotion();
  const read = () => tripMembersInvocations.read(invocation);
  const entry = useSyncExternalStore(tripMembersInvocations.subscribe, read);
  const cachedInvitation = useCachedTripInvitation(entry?.tripId);
  const tripId = entry?.onInvitePerson || cachedInvitation ? entry?.tripId : undefined;
  const [loaded, setLoaded] = useState<{ tripId: string; invocation?: string; controller: Controller } | null>(null);
  const [failed, setFailed] = useState(false);
  function hasRosterPredecessor() {
    const state = navigation.getState();
    return !!rosterKey && state?.routes[state.index]?.key === key &&
      state.routes[state.index - 1]?.key === rosterKey;
  }
  function current() {
    const now = read();
    return hasRosterPredecessor() && navigation.isFocused() && !isExitPending() &&
      (Boolean(now?.onInvitePerson) || cachedInvitation) && now?.tripId === tripId;
  }
  useEffect(() => {
    if (!tripId) return;
    let active = true;
    let controller: Controller | undefined;
    void (async () => {
      const scope = await captureAccountRequestContext(tripId, requireAdoptedUserId);
      const ports = await readNativeDirectedInvitePorts();
      if (!active || !current()) return;
      const stable = await ports.stableTripInvitation(scope);
      if (!active || !current()) return;
      controller = createGeneralTripInvitationController(scope, {
        account: ports.account, attempts: ports.attempts, delivery: ports.generalInviteDelivery, stable,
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
        <InvitationLinkContent controller={loaded.controller} isCurrent={current} canManage={() => current() && !!read()?.onInvitePerson} />
      ) : (
        <UiSection><UiText>{t(!tripId || failed ? "people.directedInvite.unavailable" : "people.directedInvite.loading")}</UiText></UiSection>
      )}
    </SheetRoutePanel>
  );
}

function InvitationLinkContent({ controller, isCurrent, canManage }: {
  controller: Controller; isCurrent(): boolean; canManage(): boolean;
}) {
  const { phase, inviteId, expiresAt, cached, cacheGeneration, shareFailed } = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const [qr, setQr] = useState<{
    code: ReturnType<typeof encodeTripInvitationQr>; inviteId: string; issueOperationId?: string; expiresAt: number | null; cacheGeneration: number;
  } | null>(null);
  const [showQr, setShowQr] = useState(false);
  const [copied, setCopied] = useState(false);
  const [exportFeedback, setExportFeedback] = useState<"saveFailed" | "shareFailed" | null>(null);
  const [savedToPhotos, setSavedToPhotos] = useState(false);
  const generation = useSyncExternalStore(subscribeAccountGeneration, getAccountGeneration, getAccountGeneration);
  const presentation = useRef(0);
  const photosFeedbackScope = useRef(0);
  const photosPrompt = useRef<AbortController | null>(null);
  const [photosPromptInactive, setPhotosPromptInactive] = useState(false);
  const openedFromCache = useRef(false);
  const retireQr = useCallback(() => {
    presentation.current++;
    photosPrompt.current?.abort();
    photosPrompt.current = null;
    setPhotosPromptInactive(false);
    setQr(null);
    setShowQr(false);
    setCopied(false);
    setExportFeedback(null);
  }, []);
  const clearPhotosFeedback = useCallback(() => {
    photosFeedbackScope.current++;
    setSavedToPhotos(false);
  }, []);
  const leaveInvitation = useCallback(() => {
    clearPhotosFeedback();
    retireQr();
  }, [clearPhotosFeedback, retireQr]);
  useFocusEffect(useCallback(() => {
    const listener = AppState.addEventListener("change", state => {
      if (state === "inactive" && photosPrompt.current) {
        setPhotosPromptInactive(true);
      } else if (state === "background") leaveInvitation();
      else if (state === "inactive") retireQr();
    });
    return () => { listener.remove(); leaveInvitation(); };
  }, [leaveInvitation, retireQr]));
  useEffect(() => subscribeAccountGeneration(leaveInvitation), [leaveInvitation]);
  useEffect(() => controller.subscribe(() => {
    const phase = controller.getSnapshot().phase;
    if (phase !== "BUSY" && phase !== "READY") retireQr();
  }), [controller, retireQr]);
  useEffect(() => {
    if (expiresAt === null) return;
    const deadline = Date.parse(expiresAt);
    let timer: ReturnType<typeof setTimeout>;
    function watchExpiry() {
      const remaining = deadline - Date.now();
      if (remaining > 0) timer = setTimeout(watchExpiry, Math.min(remaining, 2_147_483_647));
      else {
        retireQr();
        void controller.readCached();
      }
    }
    timer = setTimeout(watchExpiry, Math.max(0, Math.min(deadline - Date.now(), 2_147_483_647)));
    return () => clearTimeout(timer);
  }, [controller, expiresAt, retireQr]);
  const openShareSheet = async (url: string, deadline: string | null) => {
    if (canPresent() && (deadline === null || Date.parse(deadline) > Date.now()))
      await Share.share({ message: url });
  };
  function canPresent() {
    return isCurrent() && AppState.currentState === "active" &&
      getAccountGeneration() === controller.context.generation;
  }
  const activeQr = (phase === "READY" || phase === "BUSY") && qr && qr.inviteId === inviteId && qr.cacheGeneration === cacheGeneration &&
    qr.expiresAt === (expiresAt === null ? null : Date.parse(expiresAt)) &&
    // The timer retires the code. This also covers rendering before a delayed timer fires.
    (qr.expiresAt === null || qr.expiresAt > Date.now()) && generation === controller.context.generation ? qr : null;

  function requestQr(create: boolean, fromCache = false) {
    if (!canPresent()) return;
    const ticket = presentation.current;
    const show = async (url: string, deadline: string | null, identity?: { inviteId: string; issueOperationId: string }) => {
      const currentInviteId = identity?.inviteId ?? controller.getSnapshot().inviteId;
      const expiry = deadline === null ? null : Date.parse(deadline);
      if (ticket !== presentation.current || !canPresent() || !currentInviteId || (expiry !== null && expiry <= Date.now())) return;
      if (activeQr?.inviteId !== currentInviteId || activeQr.expiresAt !== expiry || activeQr.issueOperationId !== identity?.issueOperationId) {
        setQr({ code: encodeTripInvitationQr(url), inviteId: currentInviteId, issueOperationId: identity?.issueOperationId, expiresAt: expiry, cacheGeneration: controller.getSnapshot().cacheGeneration });
      }
      setShowQr(true);
      if (fromCache) openedFromCache.current = true;
    };
    if (create) void controller.issueAndShare(() => canPresent() && canManage(), show);
    else if (fromCache) controller.previewCached(canPresent, show);
    else void controller.share(canPresent, show);
  }

  useEffect(() => {
    if (!cached || phase !== "READY" || openedFromCache.current) return;
    requestQr(false, true);
    // This is a one-time opening of the already-cached invitation for this sheet.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cached, phase, inviteId, cacheGeneration]);

  function copyLink() {
    setCopied(false);
    void controller.share(canPresent, async (url, deadline) => {
      if (!canPresent() || (deadline !== null && Date.parse(deadline) <= Date.now())) return;
      Clipboard.setString(url);
      setCopied(true);
    });
  }

  async function authorizeQrSave(request: () => Promise<boolean>) {
    const prompt = new AbortController();
    photosPrompt.current = prompt;
    try {
      const allowed = await request();
      return await awaitInvitationPhotosForeground(prompt.signal) ? allowed : null;
    } finally {
      if (photosPrompt.current === prompt) {
        photosPrompt.current = null;
        setPhotosPromptInactive(false);
      }
    }
  }

  function exportQr(code: NonNullable<typeof activeQr>, action: "save" | "share") {
    clearPhotosFeedback();
    const feedbackScope = photosFeedbackScope.current;
    const ticket = presentation.current;
    const cacheGeneration = controller.getSnapshot().cacheGeneration;
    setExportFeedback(null);
    void controller.share(canPresent, async (_url, deadline, identity) => {
      const valid = () => ticket === presentation.current && canPresent() &&
        controller.getSnapshot().cacheGeneration === cacheGeneration &&
        (identity?.inviteId ?? controller.getSnapshot().inviteId) === code.inviteId &&
        identity?.issueOperationId === code.issueOperationId &&
        (deadline === null ? null : Date.parse(deadline)) === code.expiresAt &&
        (code.expiresAt === null || code.expiresAt > Date.now());
      if (!valid()) return;
      try {
        if (action === "share") {
          await shareTripInvitationQr(code.code, valid);
        } else {
          const saved = await saveTripInvitationQr(code.code, valid, authorizeQrSave);
          // Photos confirmed the write. The invitation can refresh independently afterward.
          if (saved && feedbackScope === photosFeedbackScope.current && isCurrent() &&
              getAccountGeneration() === controller.context.generation) setSavedToPhotos(true);
        }
      } catch {
        if (valid()) setExportFeedback(action === "share" ? "shareFailed" : "saveFailed");
      }
    });
  }

  const photosConfirmation = savedToPhotos && generation === controller.context.generation && isCurrent()
    ? <UiText accessibilityRole="alert">{t("people.tripLink.qrSaved")}</UiText> : null;

  // Keep the in-memory QR only while this invitation sheet stays active.
  if (showQr && activeQr && !photosPromptInactive) {
    return (
      <UiSection>
        <TripInvitationQr code={activeQr.code} />
        {shareFailed ? <UiText accessibilityRole="alert">{t("people.tripLink.shareFailed")}</UiText> : null}
        {copied ? <UiText accessibilityRole="alert">{t("people.tripLink.copied")}</UiText> : null}
        {photosConfirmation}
        {exportFeedback ? <UiText accessibilityRole="alert">{t(
          exportFeedback === "saveFailed" ? "people.tripLink.saveQrFailed" : "people.tripLink.shareQrFailed",
        )}</UiText> : null}
        {Platform.OS === "ios" ? (
          <UiButton label={t("people.tripLink.saveQr")} disabled={phase === "BUSY"} onPress={() => exportQr(activeQr, "save")} />
        ) : null}
        <UiButton label={t("people.tripLink.shareQr")} variant="secondary" disabled={phase === "BUSY"} onPress={() => exportQr(activeQr, "share")} />
        <UiButton label={t("people.tripLink.copy")} variant="secondary" disabled={phase === "BUSY"} onPress={copyLink} />
        <UiButton label={t("common.close")} variant="secondary" disabled={phase === "BUSY"} onPress={() => { presentation.current++; setShowQr(false); setExportFeedback(null); clearPhotosFeedback(); }} />
      </UiSection>
    );
  }
  return (
    <UiSection>
      {photosConfirmation}
      <UiText>{t(phase === "LOADING" || phase === "BUSY" ? "people.directedInvite.loading" :
        phase === "UNKNOWN" ? "people.directedInvite.unknown" :
        phase === "OTHER_ORIGINAL" ? "people.tripLink.otherOriginal" :
        phase === "MANAGE" ? "people.tripLink.managerView" :
        phase === "UNAVAILABLE" ? "people.directedInvite.unavailable" : "people.tripLink.description")}</UiText>
      {shareFailed ? <UiText accessibilityRole="alert">{t("people.tripLink.shareFailed")}</UiText> : null}
      {(phase === "READY" || phase === "MANAGE") && expiresAt ? (
        <UiText>{t("people.tripLink.expiry", { date: formatUiDate(new Date(expiresAt), { dateStyle: "medium", timeStyle: "short" }) })}</UiText>
      ) : null}
      {phase === "EMPTY" && canManage() ? (
        <>
          <UiButton label={t("people.tripLink.create")}
            onPress={() => { void controller.issueAndShare(canManage, openShareSheet); }} />
          <UiButton label={t("people.tripLink.createQr")} variant="secondary"
            onPress={() => requestQr(true)} />
        </>
      ) : null}
      {phase === "READY" ? (
        <>
          <UiButton label={t("people.tripLink.share")}
            onPress={() => { void controller.share(isCurrent, openShareSheet); }} />
          <UiButton label={t("people.tripLink.copy")} variant="secondary" onPress={copyLink} />
          {copied ? <UiText accessibilityRole="alert">{t("people.tripLink.copied")}</UiText> : null}
          <UiButton label={t("people.tripLink.showQr")} variant="secondary"
            onPress={() => requestQr(false)} />
        </>
      ) : null}
      {(phase === "READY" || phase === "MANAGE") && canManage() ? (
        <>
          <UiText>{t("people.tripLink.replaceHint")}</UiText>
          <UiButton label={t("people.tripLink.replace")} variant="secondary"
            onPress={() => { leaveInvitation(); void controller.rotate(canManage, openShareSheet); }} />
          <UiButton label={t("people.tripLink.close")} variant="secondary"
            onPress={() => { leaveInvitation(); void controller.close(canManage); }} />
        </>
      ) : null}
      {phase === "UNAVAILABLE" ? <UiButton label={t("people.directedInvite.reload")} variant="secondary" onPress={() => { if (isCurrent()) void controller.load(); }} /> : null}
      {phase === "UNKNOWN" ? <UiButton label={t("people.directedInvite.check")}
        onPress={() => { void controller.checkOriginal(isCurrent); }} /> : null}
    </UiSection>
  );
}

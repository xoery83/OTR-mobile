import { router, useFocusEffect, useLocalSearchParams, useNavigation } from "expo-router";
import { useRoute } from "expo-router/react-navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { AccessibilityInfo, AppState, Clipboard, Platform, Share, StyleSheet, View } from "react-native";
import { AppIcon } from "@/components/AppIcon";
import { SheetRoutePanel } from "@/components/SheetRoutePanel";
import { useSheetMotion } from "@/components/SheetHost";
import { useSheetRouteLayout } from "@/components/sheetRouteContext";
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
import type { UiColors } from "@/ui/palette";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import { visual } from "@/ui/visual";
import { useUiLocale } from "@/ui/useUiLocale";
import { awaitInvitationPhotosForeground } from "@/features/people/invitationPhotosForeground";

type Controller = ReturnType<typeof createGeneralTripInvitationController>;

export default function TripInvitationLinkRoute() {
  useUiLocale();
  const { invocation, rosterKey, shortcut } = useLocalSearchParams<{ invocation?: string; rosterKey?: string; shortcut?: string }>();
  const colors = useUiTheme();
  const navigation = useNavigation();
  const { key } = useRoute();
  const { isExitPending, requestClose } = useSheetMotion();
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
  const returnsToPeople = hasRosterPredecessor() && !(entry?.initialSection === "invitation" && shortcut === "1");
  return (
    <SheetRoutePanel title={t("people.tripLink.sheetTitle")}
      leadingIcon="close" bodyStyle={{ backgroundColor: colors.surface }} preferNativeScroll
      onBack={returnsToPeople ? () => { router.back(); } : requestClose}>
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
  const colors = useUiTheme();
  const styles = useThemedStyles(createStyles);
  const { phase, inviteId, expiresAt, cached, cacheGeneration, shareFailed } = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const [link, setLink] = useState<{
    url: string; inviteId: string; issueOperationId?: string; expiresAt: number | null; cacheGeneration: number;
  } | null>(null);
  const [qr, setQr] = useState<ReturnType<typeof encodeTripInvitationQr> | null>(null);
  const [showQr, setShowQr] = useState(false);
  const { reportFullEditor } = useSheetRouteLayout();
  useLayoutEffect(() => {
    if (!showQr) return;
    reportFullEditor?.(true);
    return () => reportFullEditor?.(false);
  }, [reportFullEditor, showQr]);
  const [copied, setCopied] = useState(false);
  const [foreground, setForeground] = useState(AppState.currentState === "active");
  const [exportFeedback, setExportFeedback] = useState<"saveFailed" | "shareFailed" | null>(null);
  const [savedToPhotos, setSavedToPhotos] = useState(false);
  const generation = useSyncExternalStore(subscribeAccountGeneration, getAccountGeneration, getAccountGeneration);
  const presentation = useRef(0);
  const photosFeedbackScope = useRef(0);
  const photosPrompt = useRef<AbortController | null>(null);
  const [photosPromptInactive, setPhotosPromptInactive] = useState(false);
  const requestedPreview = useRef<string | null>(null);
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
    setForeground(AppState.currentState === "active");
    const listener = AppState.addEventListener("change", state => {
      setForeground(state === "active");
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
      await Share.share(Platform.OS === "ios" ? { url } : { message: url });
  };
  function canPresent() {
    return isCurrent() && AppState.currentState === "active" &&
      getAccountGeneration() === controller.context.generation;
  }
  const activeLink = (phase === "READY" || phase === "BUSY") && link &&
    link.inviteId === inviteId && link.cacheGeneration === cacheGeneration &&
    link.expiresAt === (expiresAt === null ? null : Date.parse(expiresAt)) &&
    (link.expiresAt === null || link.expiresAt > Date.now()) &&
    generation === controller.context.generation ? link : null;
  const activeQr = activeLink && qr ? { ...activeLink, code: qr } : null;

  useEffect(() => {
    if (phase !== "READY" || !foreground || !inviteId || !canPresent()) return;
    const previewKey = JSON.stringify([inviteId, expiresAt, cacheGeneration]);
    if (requestedPreview.current === previewKey) return;
    requestedPreview.current = previewKey;
    const receive = async (url: string, deadline: string | null, identity?: { inviteId: string; issueOperationId: string }) => {
      const snapshot = controller.getSnapshot();
      const expiry = deadline === null ? null : Date.parse(deadline);
      if (!canPresent() || snapshot.inviteId !== inviteId || snapshot.cacheGeneration !== cacheGeneration ||
          (identity && identity.inviteId !== inviteId) || (expiry !== null && expiry <= Date.now())) {
        if (requestedPreview.current === previewKey) requestedPreview.current = null;
        return;
      }
      setLink({ url, inviteId, issueOperationId: identity?.issueOperationId, expiresAt: expiry, cacheGeneration });
      setShowQr(false);
      setQr(null);
    };
    if (cached) controller.previewCached(canPresent, receive);
    else void controller.share(canPresent, receive);
    // Resolve once per observed invitation generation, not on UI expansion or copy.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cached, cacheGeneration, controller, expiresAt, foreground, inviteId, phase]);

  function toggleQr() {
    if (!activeLink || !canPresent()) return;
    if (showQr) {
      retireQr();
      clearPhotosFeedback();
      return;
    }
    setQr(encodeTripInvitationQr(activeLink.url));
    setShowQr(true);
  }

  useEffect(() => {
    if (!copied) return;
    const timeout = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timeout);
  }, [copied]);

  function copyLink() {
    if (!activeLink || !canPresent()) return;
    const current = controller.getSnapshot();
    if (current.phase !== "READY" || current.inviteId !== activeLink.inviteId ||
        current.cacheGeneration !== activeLink.cacheGeneration ||
        (current.expiresAt === null ? null : Date.parse(current.expiresAt)) !== activeLink.expiresAt ||
        (activeLink.expiresAt !== null && activeLink.expiresAt <= Date.now())) return;
    Clipboard.setString(activeLink.url);
    setCopied(true);
    AccessibilityInfo.announceForAccessibility(t("people.tripLink.copied"));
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

  return (
    <View style={styles.content}>
      {activeLink ? (
        <>
          <UiSection>
            <View style={styles.heading}>
              <AppIcon name="link" color={colors.accent} size={17} />
              <UiText accessibilityRole="header" style={styles.title}>{t("people.tripLink.linkHeading")}</UiText>
            </View>
            <UiText style={styles.detail}>{t("people.tripLink.linkHelp")}</UiText>
            <View style={styles.linkBox}>
              <UiText numberOfLines={1} style={styles.url}>{activeLink.url}</UiText>
              <UiButton label={t(copied ? "people.tripLink.copied" : "people.tripLink.copy")}
                icon={<AppIcon name={copied ? "checkmark" : "doc.on.doc"} color={colors.accent} size={15} />}
                size="compact" variant="text" disabled={phase === "BUSY"} onPress={copyLink} />
            </View>
            <UiButton label={t("people.tripLink.share")} size="compact"
              icon={<AppIcon name="square.and.arrow.up" color={colors.onAccent} size={17} />}
              disabled={phase === "BUSY"} onPress={() => { void controller.share(canPresent, openShareSheet); }} />
            {expiresAt ? <UiText style={styles.detail}>{t("people.tripLink.expiry", { date: formatUiDate(new Date(expiresAt), { dateStyle: "medium", timeStyle: "short" }) })}</UiText> : null}
          </UiSection>
          <UiSection>
            <View style={styles.heading}>
              <AppIcon name="qrcode" color={colors.accent} size={18} />
              <UiText accessibilityRole="header" style={styles.title}>{t("people.tripLink.inPerson")}</UiText>
            </View>
            <UiText style={styles.detail}>{t("people.tripLink.inPersonHelp")}</UiText>
            <UiButton label={t(showQr ? "people.tripLink.hideQr" : "people.tripLink.showQr")} size="compact" variant="text"
              icon={<AppIcon name={showQr ? "chevron.up" : "chevron.down"} color={colors.accent} size={15} />}
              disabled={phase === "BUSY"} onPress={toggleQr} />
            {showQr && activeQr && !photosPromptInactive ? (
              <>
                <TripInvitationQr code={activeQr.code} />
                <UiText style={[styles.detail, styles.center]}>{t("people.tripLink.scan")}</UiText>
                <View style={styles.actions}>
                  {Platform.OS === "ios" ? <View style={styles.action}>
                    <UiButton label={t("people.tripLink.saveQr")} variant="outline" size="compact"
                      disabled={phase === "BUSY"} onPress={() => exportQr(activeQr, "save")} />
                  </View> : null}
                  <View style={styles.action}>
                    <UiButton label={t("people.tripLink.shareQr")} variant="outline" size="compact"
                      disabled={phase === "BUSY"} onPress={() => exportQr(activeQr, "share")} />
                  </View>
                </View>
              </>
            ) : null}
            {photosConfirmation}
            {exportFeedback ? <UiText accessibilityRole="alert">{t(
              exportFeedback === "saveFailed" ? "people.tripLink.saveQrFailed" : "people.tripLink.shareQrFailed",
            )}</UiText> : null}
          </UiSection>
        </>
      ) : (
        <UiSection>
          <UiText style={styles.detail}>{t(phase === "LOADING" || phase === "BUSY" ? "people.directedInvite.loading" :
            phase === "UNKNOWN" ? "people.directedInvite.unknown" :
            phase === "OTHER_ORIGINAL" ? "people.tripLink.otherOriginal" :
            phase === "MANAGE" ? "people.tripLink.managerView" :
            phase === "UNAVAILABLE" ? "people.directedInvite.unavailable" : "people.tripLink.description")}</UiText>
          {phase === "EMPTY" && canManage() ? <UiButton label={t("people.tripLink.create")}
            onPress={() => { void controller.issueAndShare(canManage, openShareSheet); }} /> : null}
          {phase === "READY" ? <UiButton label={t("people.directedInvite.reload")} variant="secondary"
            onPress={() => { requestedPreview.current = null; void controller.load(); }} /> : null}
          {phase === "UNAVAILABLE" ? <UiButton label={t("people.directedInvite.reload")} variant="secondary"
            onPress={() => { if (isCurrent()) void controller.load(); }} /> : null}
          {phase === "UNKNOWN" ? <UiButton label={t("people.directedInvite.check")}
            onPress={() => { void controller.checkOriginal(isCurrent); }} /> : null}
        </UiSection>
      )}
      {shareFailed ? <UiText style={styles.detail} accessibilityRole="alert">{t("people.tripLink.shareFailed")}</UiText> : null}
      {(phase === "READY" || phase === "MANAGE") && canManage() ? (
        <UiSection>
          <UiText style={styles.detail}>{t("people.tripLink.replaceHint")}</UiText>
          <View style={styles.actions}>
            <View style={styles.action}>
              <UiButton label={t("people.tripLink.replace")} variant="text" size="compact"
                onPress={() => { leaveInvitation(); void controller.rotate(canManage, openShareSheet); }} />
            </View>
            <View style={styles.action}>
              <UiButton label={t("people.tripLink.close")} variant="text" size="compact"
                onPress={() => { leaveInvitation(); void controller.close(canManage); }} />
            </View>
          </View>
        </UiSection>
      ) : null}
    </View>
  );
}

const createStyles = (colors: UiColors) => StyleSheet.create({
  content: { padding: visual.space.page, gap: visual.space.card },
  heading: { flexDirection: "row", alignItems: "center", gap: visual.space.heading },
  title: { ...visual.type.section, color: colors.textPrimary, flexShrink: 1 },
  detail: { ...visual.type.meta, color: colors.textSecondary },
  linkBox: {
    flexDirection: "row", alignItems: "center", gap: visual.space.heading,
    backgroundColor: colors.selected, borderRadius: visual.radius.control, paddingStart: visual.space.row,
  },
  url: { ...visual.type.meta, color: colors.textPrimary, flex: 1, minWidth: 0 },
  actions: { flexDirection: "row", gap: visual.space.heading },
  action: { flex: 1, minWidth: 0 },
  center: { textAlign: "center" },
});

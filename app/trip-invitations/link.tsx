import { useCallback, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { router, Stack, useFocusEffect, useLocalSearchParams, useNavigation } from "expo-router";
import { Alert, StyleSheet, View } from "react-native";
import { AccountManagementScreen } from "@/components/AccountManagementScreen";
import { useSheetMotion } from "@/components/SheetHost";
import { maskEmail } from "@/components/globalMenuModel";
import { JoinTripAccountCard, joinTripAccountLabel, JoinTripPreview, JoinTripSkeleton } from "@/features/people/JoinTripPreview";
import { readTripInvitationPreview, type InvitationPreviewResult } from "@/data/api/tripInvitationPreviewTransport";
import { visual } from "@/ui/visual";
import { SheetRoutePanel } from "@/components/SheetRoutePanel";
import {
  readAdoptedLocalSession,
  readNativeDirectedInvitePorts,
  requireAdoptedUserId,
} from "@/data/auth/authRepository";
import { captureAccountRequestContext } from "@/data/auth/accountRequestContext";
import { getAccountGeneration, subscribeAccountGeneration } from "@/data/auth/accountGeneration";
import { generalInvitationAccountReturn } from "@/data/repositories/incomingInvitationSelection";
import { readLocalAccountDisplayName } from "@/data/repositories/defaultAccountProfileRepository";
import { isDevTripInvitationEnvironment, readDevTripInvitationUrl, targetedMemberLinkToken } from "@/domain/trip/tripInvitationLink";
import { UiTextInput } from "@/ui/forms";
import { UiButton, UiSection, UiText } from "@/ui/controls";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";

import { verifiesDirectedClaimPerson } from "@/features/people/directedInviteControllers";
import { createTargetedMemberLinkRepository } from "@/data/repositories/targetedMemberLinkRepository";
import type { targetedMemberLinkPreview } from "@/data/api/targetedMemberLinkContracts";
import type { z } from "zod";

const targetedLinks = createTargetedMemberLinkRepository(requireAdoptedUserId);
type TargetedPreview = z.infer<typeof targetedMemberLinkPreview>;
type Intake = Awaited<ReturnType<typeof readNativeDirectedInvitePorts>>["generalClaimIntake"];
type Entry = NonNullable<Awaited<ReturnType<Intake["continuationReference"]>>>;
const pasteErrorLabel = {
  invalid: "people.pendingClaim.invalidLink",
  unavailable: "people.claimResolution.unavailable",
} as const;

export default function OpenTripInvitationRoute() {
  useUiLocale();
  const navigation = useNavigation();
  const { requestClose } = useSheetMotion();
  const [retry, setRetry] = useState(0);
  const [inviteSignIn, setInviteSignIn] = useState(false);
  const [targetedAction, setTargetedAction] = useState<{ requestId: string; state: "WORKING" | "RETRY" | "JOINED" }>();
  const finishInvitationSignIn = useCallback(() => setInviteSignIn(false), []);
  const { invalid, pending, requestId } = useLocalSearchParams<{ invalid?: string; pending?: string; requestId?: string }>();
  const generation = useSyncExternalStore(subscribeAccountGeneration, getAccountGeneration, getAccountGeneration);
  const scope = useMemo(() => ({ generation, invalid, pending, requestId, retry }), [generation, invalid, pending, requestId, retry]);
  const visibleScope = useRef<typeof scope | null>(scope);
  useLayoutEffect(() => {
    visibleScope.current = scope;
    return () => { visibleScope.current = null; };
  }, [scope]);
  const isCurrent = () => visibleScope.current === scope && navigation.isFocused() &&
    generation === getAccountGeneration();
  const [view, setView] = useState<{
    scope: typeof scope;
    entry: Entry | null;
    account?: { name: string; email: string | null };
    preview?: InvitationPreviewResult;
    targetedPreview?: TargetedPreview;
  } | null>(null);
  const opening = useRef(false);
  const focusEpoch = useRef(0);
  const [link, setLink] = useState("");
  const [linkError, setLinkError] = useState<
    (typeof pasteErrorLabel)[keyof typeof pasteErrorLabel] | null
  >(null);
  const pasteAvailable = isDevTripInvitationEnvironment(
    process.env.EXPO_PUBLIC_OTR_API_BASE_URL, process.env.EXPO_PUBLIC_OTR_SYNC_TRANSPORT,
  );
  useFocusEffect(useCallback(() => {
    const signal = new AbortController();
    const current = () => !signal.signal.aborted && visibleScope.current === scope && scope.generation === getAccountGeneration();
    // The rendered scope already hides old previews when the invitation or account changes.
    void (async () => {
      const { generalClaimIntake } = await readNativeDirectedInvitePorts();
      const pending = scope.invalid ? null : await generalClaimIntake.continuationReference();
      const entry = !scope.requestId || pending?.reference.requestId === scope.requestId ? pending : null;
      const identity = (await readAdoptedLocalSession())?.identity;
      const profileName = entry && identity
        ? await readLocalAccountDisplayName(identity.userId).catch(() => null) : null;
      if (!current()) return;
      const account = identity ? {
        name: joinTripAccountLabel(profileName?.trim() || identity.displayName, identity.email),
        email: maskEmail(identity.email),
      } : undefined;
      if (entry?.targeted) {
        const targetedPreview = identity && !entry.targetedPersonId ? await generalClaimIntake.readPreview(
          entry.reference.requestId, async source => {
            const token = targetedMemberLinkToken(source.token);
            if (!token || !current()) return undefined;
            const context = await captureAccountRequestContext(source.tripId, requireAdoptedUserId);
            if (!current() || context.accountId !== identity.userId) return undefined;
            return targetedLinks.inspect(context, source.inviteId, token);
          },
        ).catch(() => undefined) : undefined;
        if (current()) setView({ scope, entry, account, targetedPreview });
        return;
      }
      const preview = entry ? await generalClaimIntake.readPreview(
        entry.reference.requestId, source => readTripInvitationPreview(source, signal.signal),
      ).catch((): InvitationPreviewResult => ({ status: "TEMPORARY" })) : undefined;
      if (current()) setView({ scope, entry, account, preview });
    })().catch(() => {
      if (current()) setView({ scope, entry: null, preview: { status: "TEMPORARY" } });
    });
    return () => {
      signal.abort();
      focusEpoch.current++;
      setLink("");
      setLinkError(null);
      setTargetedAction(undefined);
    };
  }, [scope]));

  const current = view?.scope === scope ? view : null;
  const entry = current?.entry;
  const preview = current?.preview;
  async function pasteLink() {
    if (!pasteAvailable || opening.current || !isCurrent()) return;
    setLinkError(null);
    const source = readDevTripInvitationUrl(link.trim());
    setLink("");
    if (!source) { setLinkError(pasteErrorLabel.invalid); return; }
    opening.current = true;
    const submission = focusEpoch.current;
    const current = () => submission === focusEpoch.current && isCurrent();
    try {
      const { generalClaimIntake } = await readNativeDirectedInvitePorts();
      if (!current()) return;
      const reference = await generalClaimIntake.capture(source, current);
      if (current())
        router.replace({ pathname: "/trip-invitations/link", params: { requestId: reference.requestId } });
    } catch (caught) {
      if (current()) {
        const code = caught instanceof Error ? caught.message : null;
        if (code === "GENERAL_INTAKE_PENDING" || code === "GENERAL_INTAKE_OWNING_ACCOUNT_REQUIRED") {
          router.replace({ pathname: "/trip-invitations/link", params: { pending: code === "GENERAL_INTAKE_PENDING" ? "1" : "account" } });
        } else {
          setLinkError(code === "GENERAL_INTAKE_INVALID" ? pasteErrorLabel.invalid : pasteErrorLabel.unavailable);
        }
      }
    } finally { opening.current = false; }
  }

  async function open() {
    if (!entry || opening.current || !isCurrent()) return;
    if (!current?.account) {
      setInviteSignIn(true);
      return;
    }
    opening.current = true;
    try {
      const { reference } = entry;
      const context = await captureAccountRequestContext(reference.tripId, requireAdoptedUserId);
      if (!isCurrent() || generation !== context.generation) return;
      const { generalClaimIntake } = await readNativeDirectedInvitePorts();
      if (!isCurrent()) return;
      const accepted = entry.requiresAccountConfirmation
        ? await generalClaimIntake.confirmAccount(context, reference.requestId)
        : await generalClaimIntake.reference(context);
      if (!isCurrent() ||
          accepted.requestId !== reference.requestId || accepted.inviteId !== reference.inviteId) return;
      router.replace({ pathname: "/trip-invitations/request", params: {
        tripId: accepted.tripId, inviteId: accepted.inviteId, generalRequestId: accepted.requestId,
      } });
    } catch {
      if (isCurrent() && current) setView({ ...current, preview: { status: "TEMPORARY" } });
    } finally { opening.current = false; }
  }

  async function joinTargeted() {
    if (!entry?.targeted || !current?.account || opening.current || !isCurrent()) return;
    const personId = entry.targetedPersonId ?? current.targetedPreview?.personId;
    if (!personId) return;
    const { requestId, tripId } = entry.reference;
    opening.current = true;
    setTargetedAction({ requestId, state: "WORKING" });
    try {
      const context = await captureAccountRequestContext(tripId, requireAdoptedUserId);
      const { generalClaimIntake, refreshAndReadPeople } = await readNativeDirectedInvitePorts();
      if (!isCurrent() || generation !== context.generation) return;
      await generalClaimIntake.confirmAccount(context, requestId);
      await generalClaimIntake.acceptTargeted(context, requestId, personId, input => {
        if (!isCurrent()) throw Error("GENERAL_INTAKE_TARGET_CHANGED");
        return targetedLinks.accept(context, input);
      });
      if (!isCurrent()) return;
      const observed = await refreshAndReadPeople(context);
      if (!isCurrent()) return;
      if (!verifiesDirectedClaimPerson(observed, context, personId)) {
        setTargetedAction({ requestId, state: "RETRY" });
        return;
      }
      await generalClaimIntake.finishTargeted(context, requestId, personId);
      if (!isCurrent()) return;
      setTargetedAction({ requestId, state: "JOINED" });
    } catch {
      if (isCurrent()) setTargetedAction({ requestId, state: "RETRY" });
    } finally { opening.current = false; }
  }

  async function discard() {
    if (!entry || opening.current || !isCurrent()) return;
    opening.current = true;
    try {
      const { reference } = entry;
      const { generalClaimIntake, attempts } = await readNativeDirectedInvitePorts();
      if (!isCurrent()) return;
      if (entry.requiresAccountConfirmation) {
        await generalClaimIntake.discardBeforeLogin(reference.requestId);
      } else {
        const context = await captureAccountRequestContext(reference.tripId, requireAdoptedUserId);
        if (!isCurrent() || generation !== context.generation) return;
        await generalClaimIntake.cancel(context, reference.requestId,
          scope => attempts.assertRequestDiscardableWithinGate(scope, reference.requestId));
      }
      if (isCurrent()) {
        setView({ scope, entry: null });
        if (scope.pending) router.replace("/trip-invitations/link");
      }
    } catch { /* Keep the original available if it cannot be safely discarded. */ }
    finally { opening.current = false; }
  }

  function confirmDiscard() {
    Alert.alert(t("people.pendingClaim.discardLink"), undefined, [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("people.pendingClaim.discardLink"), style: "destructive", onPress: () => { void discard(); } },
    ]);
  }

  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <SheetRoutePanel title={t("people.directedAccountJoin.title")}>
        <View style={styles.content}>
          {!current ? <JoinTripSkeleton /> : entry?.targeted ? (
            <>
              {targetedAction?.requestId === entry.reference.requestId && targetedAction.state === "JOINED" ? (
                <UiText accessibilityLiveRegion="polite">{t("people.directedAccountJoin.joined")}</UiText>
              ) : current.account ? (
                <>
                  <JoinTripAccountCard account={current.account} />
                  {current.targetedPreview ? (
                    <UiSection title={current.targetedPreview.tripName}>
                      <UiText>{t("people.directedAccountJoin.joiningAs", { name: current.targetedPreview.personName })}</UiText>
                    </UiSection>
                  ) : null}
                  {current.targetedPreview || entry.targetedPersonId ? (
                    <UiButton label={t(entry.targetedPersonId || targetedAction?.state === "RETRY"
                      ? "people.joinTrip.retry" : "people.directedAccountJoin.accept")}
                      disabled={targetedAction?.state === "WORKING"} onPress={() => { void joinTargeted(); }} />
                  ) : (
                    <>
                      <UiText>{t("people.directedAccountJoin.accountUnavailable")}</UiText>
                      <UiButton label={t("people.joinTrip.retry")} onPress={() => setRetry(value => value + 1)} />
                    </>
                  )}
                  {entry.requiresAccountConfirmation ? (
                    <UiButton label={t("people.joinTrip.changeAccount")} variant="text" onPress={() => {
                      if (isCurrent()) router.push({ pathname: "/account", params: { returnTo: generalInvitationAccountReturn } });
                    }} />
                  ) : null}
                </>
              ) : (
                <>
                  <UiText>{t("people.directedAccountJoin.signInPrompt")}</UiText>
                  <UiButton label={t("people.joinTrip.signIn")} disabled={inviteSignIn} onPress={() => setInviteSignIn(true)} />
                </>
              )}
              <UiButton label={t("people.joinTrip.notNow")} variant="text" onPress={requestClose} />
              {!entry.targetedPersonId && targetedAction?.state !== "JOINED" ? (
                <UiButton label={t("people.pendingClaim.discardLink")} variant="text" onPress={confirmDiscard} />
              ) : null}
            </>
          ) : entry && preview?.status === "VALID" ? (
            <>
              <JoinTripPreview tripId={entry.reference.tripId} summary={preview} />
              {scope.pending === "1" ? <UiText>{t("people.pendingClaim.previousLink")}</UiText> : null}
              {current.account ? <JoinTripAccountCard account={current.account} /> : (
                <UiSection><UiText>{t("people.joinTrip.signInPrompt")}</UiText></UiSection>
              )}
              <UiButton label={t(current.account ? "people.pendingClaim.continueWithAccount" : "people.joinTrip.signIn")}
                disabled={inviteSignIn} onPress={() => { void open(); }} />
              {current.account && entry.requiresAccountConfirmation ? (
                <UiButton label={t("people.joinTrip.changeAccount")} variant="text" onPress={() => {
                  if (isCurrent()) router.push({ pathname: "/account", params: { returnTo: generalInvitationAccountReturn } });
                }} />
              ) : null}
              <UiButton label={t("people.joinTrip.notNow")} variant="text" onPress={requestClose} />
              {scope.pending === "1" ? (
                <UiButton label={t("people.pendingClaim.discardLink")} variant="text" onPress={confirmDiscard} />
              ) : null}
            </>
          ) : current.preview?.status === "TEMPORARY" ? (
            <>
              <UiText accessibilityLiveRegion="polite">{t("people.joinTrip.previewError")}</UiText>
              <UiButton label={t("people.joinTrip.retry")} onPress={() => setRetry(value => value + 1)} />
              {entry && scope.pending === "1" ? (
                <UiButton label={t("people.pendingClaim.discardLink")} variant="text" onPress={confirmDiscard} />
              ) : null}
            </>
          ) : entry ? (
            <>
              <UiText accessibilityLiveRegion="polite">
                {t(current.preview?.status === "EXPIRED" ? "people.directedClaim.expired" : "people.joinTrip.invalid")}
              </UiText>
              <UiButton label={t("people.pendingClaim.discardLink")} variant="text" onPress={confirmDiscard} />
            </>
          ) : scope.pending === "account" ? (
            <>
              <UiText>{t("people.pendingClaim.originalAccount")}</UiText>
              <UiButton label={t("navigation.account")} onPress={() => router.push({
                pathname: "/account", params: { returnTo: generalInvitationAccountReturn },
              })} />
            </>
          ) : (
            pasteAvailable ? (
              <>
                {scope.invalid || scope.pending || linkError ? (
                  <UiText accessibilityLiveRegion="polite">
                    {t(linkError ?? (scope.pending ? "people.pendingClaim.previousLink" : "people.pendingClaim.invalidLink"))}
                  </UiText>
                ) : null}
                <UiTextInput
                  accessibilityLabel={t("people.pendingClaim.linkInput")}
                  placeholder={t("people.pendingClaim.linkInput")}
                  value={link}
                  onChangeText={setLink}
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="off"
                  secureTextEntry
                  maxLength={24576}
                  onSubmitEditing={() => { void pasteLink(); }}
                />
                <UiButton label={t("people.pendingClaim.openLink")} disabled={!link.trim()}
                  onPress={() => { void pasteLink(); }} />
              </>
            ) : <UiText>{t("people.claimResolution.unavailable")}</UiText>
          )}
          {inviteSignIn ? <AccountManagementScreen finishEmbeddedSignIn={finishInvitationSignIn} /> : null}
        </View>
      </SheetRoutePanel>
    </>
  );
}

const styles = StyleSheet.create({
  content: { width: "100%", maxWidth: 520, alignSelf: "center", gap: visual.space.row, paddingHorizontal: visual.space.page, paddingBottom: visual.space.page },
});

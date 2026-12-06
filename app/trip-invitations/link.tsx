import { useCallback, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { router, Stack, useFocusEffect, useLocalSearchParams, useNavigation } from "expo-router";
import { SheetRoutePanel } from "@/components/SheetRoutePanel";
import {
  readAdoptedLocalSession,
  readNativeDirectedInvitePorts,
  requireAdoptedUserId,
} from "@/data/auth/authRepository";
import { captureAccountRequestContext } from "@/data/auth/accountRequestContext";
import { getAccountGeneration, subscribeAccountGeneration } from "@/data/auth/accountGeneration";
import { readLocalAccountDisplayName } from "@/data/repositories/defaultAccountProfileRepository";
import { isDevTripInvitationEnvironment, readDevTripInvitationUrl } from "@/domain/trip/tripInvitationLink";
import { UiTextInput } from "@/ui/forms";
import { UiButton, UiSection, UiText } from "@/ui/controls";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";

type Intake = Awaited<ReturnType<typeof readNativeDirectedInvitePorts>>["generalClaimIntake"];
type Entry = NonNullable<Awaited<ReturnType<Intake["continuationReference"]>>>;
const pasteErrorLabel = {
  invalid: "people.pendingClaim.invalidLink",
  unavailable: "people.claimResolution.unavailable",
} as const;

export default function OpenTripInvitationRoute() {
  useUiLocale();
  const navigation = useNavigation();
  const { invalid, pending, requestId } = useLocalSearchParams<{ invalid?: string; pending?: string; requestId?: string }>();
  const generation = useSyncExternalStore(subscribeAccountGeneration, getAccountGeneration, getAccountGeneration);
  const scope = useMemo(() => ({ generation, invalid, pending, requestId }), [generation, invalid, pending, requestId]);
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
    accountLabel?: string;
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
    let active = true;
    setView(null);
    void (async () => {
      const { generalClaimIntake } = await readNativeDirectedInvitePorts();
      const pending = scope.invalid ? null : await generalClaimIntake.continuationReference();
      const entry = !scope.requestId || pending?.reference.requestId === scope.requestId ? pending : null;
      const identity = (await readAdoptedLocalSession())?.identity;
      const profileName = entry && identity ? await readLocalAccountDisplayName(identity.userId) : null;
      if (active && visibleScope.current === scope && scope.generation === getAccountGeneration()) {
        setView({
          scope, entry,
          ...(identity ? { accountLabel: profileName || identity.displayName?.trim() || identity.email || t("common.currentAccount") } : {}),
        });
      }
    })().catch(() => {
      if (active && visibleScope.current === scope && scope.generation === getAccountGeneration()) setView({ scope, entry: null });
    });
    return () => {
      active = false;
      focusEpoch.current++;
      setLink("");
      setLinkError(null);
    };
  }, [scope]));

  const current = view?.scope === scope ? view : null;
  const entry = current?.entry;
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
    if (!current?.accountLabel) {
      router.push({ pathname: "/account", params: { returnTo: "/trip-invitations/link?pending=account" } });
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
      if (isCurrent()) setView({ scope, entry: null });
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

  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <SheetRoutePanel title={t("people.pendingClaim.title")}>
        <UiSection>
          {entry ? (
            <>
              {scope.pending === "1" ? <UiText>{t("people.pendingClaim.previousLink")}</UiText> : null}
              {current.accountLabel ? <UiText>{current.accountLabel}</UiText> : null}
              <UiButton label={t(current.accountLabel ? "people.pendingClaim.continueWithAccount" : "people.pendingClaim.signIn")}
                onPress={() => { void open(); }} />
              <UiButton label={t("people.pendingClaim.discardLink")} variant="secondary"
                onPress={() => { void discard(); }} />
            </>
          ) : current && scope.pending === "account" ? (
            <>
              <UiText>{t("people.pendingClaim.originalAccount")}</UiText>
              <UiButton label={t("navigation.account")} onPress={() => router.push({
                pathname: "/account", params: { returnTo: "/trip-invitations/link?pending=account" },
              })} />
            </>
          ) : (
            current && pasteAvailable ? (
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
            ) : <UiText>{t(current ? "people.claimResolution.unavailable" : "people.claimResolution.loading")}</UiText>
          )}
        </UiSection>
      </SheetRoutePanel>
    </>
  );
}

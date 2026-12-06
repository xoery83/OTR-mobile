import { useCallback, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { router, Stack, useFocusEffect, useLocalSearchParams, useNavigation } from "expo-router";
import { View } from "react-native";
import { useNetworkState } from "expo-network";
import { maskEmail } from "@/components/globalMenuModel";
import { JoinTripContent } from "@/features/people/JoinTripContent";
import type { InvitationPreviewResult } from "@/data/api/tripInvitationPreviewTransport";
import { useSheetMotion } from "@/components/SheetHost";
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
import { visual } from "@/ui/visual";
import { useUiLocale } from "@/ui/useUiLocale";

type Intake = Awaited<ReturnType<typeof readNativeDirectedInvitePorts>>["generalClaimIntake"];
type Entry = NonNullable<Awaited<ReturnType<Intake["continuationReference"]>>>;
const pasteErrorLabel = {
  invalid: "people.pendingClaim.invalidLink",
  unavailable: "people.claimResolution.unavailable",
} as const;

export default function OpenTripInvitationRoute() {
  useUiLocale();
  const network = useNetworkState();
  const navigation = useNavigation();
  const { requestCloseWithAction } = useSheetMotion();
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
    account?: { name?: string; identifier?: string };
    preview: InvitationPreviewResult | null;
    joined?: boolean;
  } | null>(null);
  const [previewAttempt, retryPreview] = useState(0);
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
    const abort = new AbortController();
    const isVisible = () => active && visibleScope.current === scope && scope.generation === getAccountGeneration();
    setView(null);
    void (async () => {
      const { generalClaimIntake, refreshAndReadPeople } = await readNativeDirectedInvitePorts();
      const pending = scope.invalid ? null : await generalClaimIntake.continuationReference();
      const entry = !scope.requestId || pending?.reference.requestId === scope.requestId ? pending : null;
      const identity = (await readAdoptedLocalSession())?.identity;
      const profileName = entry && identity ? await readLocalAccountDisplayName(identity.userId) : null;
      const safeName = [profileName, identity?.displayName].map(name => name?.trim()).find(value =>
        value && value !== identity?.userId && value !== identity?.email?.split("@")[0] && value !== "Account" &&
        !value.includes("@") && /^\p{L}[\p{L}\p{M} .’'·-]*$/u.test(value),
      );
      const identifier = identity?.email ? maskEmail(identity.email) ?? undefined : undefined;
      if (!isVisible()) return;
      setView({ scope, entry, preview: null, ...(identity ? {
        account: { name: safeName, identifier },
      } : {}) });
      if (!entry) return;
      const preview = await generalClaimIntake.preview(entry.reference.requestId, abort.signal).catch(() => ({ status: "TEMPORARY" as const }));
      if (!isVisible()) return;
      let joined = false;
      if (preview.status === "VALID" && identity && entry.requiresAccountConfirmation) {
        try {
          const context = await captureAccountRequestContext(entry.reference.tripId, requireAdoptedUserId);
          if (!isVisible() || context.accountId !== identity.userId || context.generation !== scope.generation) return;
          const read = await refreshAndReadPeople(context);
          joined = read.status === "EXECUTED" &&
            read.accepted?.people.filter(person => person.isCurrentActor && person.connected).length === 1;
        } catch { /* The ordinary Claim path still checks authorization. */ }
      }
      if (isVisible()) setView(previous => previous?.scope === scope ? { ...previous, preview, joined } : previous);
    })().catch(() => {
      if (isVisible()) setView({ scope, entry: null, preview: { status: "TEMPORARY" } });
    });
    return () => {
      active = false;
      abort.abort();
      focusEpoch.current++;
      setLink("");
      setLinkError(null);
    };
  }, [scope, previewAttempt]));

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
    if (!current?.account) {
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
      if (isCurrent()) setView(previous => previous?.scope === scope ? { ...previous, preview: { status: "TEMPORARY" } } : previous);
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
        setView({ scope, entry: null, preview: { status: "TEMPORARY" } });
        if (scope.pending) router.replace("/trip-invitations/link");
      }
    } catch { /* Keep the original available if it cannot be safely discarded. */ }
    finally { opening.current = false; }
  }

  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <SheetRoutePanel title={t("people.joinTrip.title")} keyboardInsets preferNativeScroll>
          {entry && current ? (
            <JoinTripContent preview={current.preview} account={current.account}
              canSwitch={entry.requiresAccountConfirmation} canRecover={!entry.requiresAccountConfirmation}
              offline={network.isConnected === false || network.isInternetReachable === false}
              joined={current.joined === true}
              onOpenTrip={() => {
                if (!isCurrent() || !current.joined) return;
                requestCloseWithAction(() => {
                  if (generation === getAccountGeneration())
                    router.push({ pathname: "/trip-home", params: { tripId: entry.reference.tripId, view: "home" } });
                });
              }}
              onAccept={() => { void open(); }}
              onSwitch={() => router.push({ pathname: "/account", params: { mode: "join-invitation", returnTo: "/trip-invitations/link?pending=account" } })}
              onRetry={() => retryPreview(count => count + 1)}
              onDiscard={() => { void discard(); }} hasPrevious={scope.pending === "1"} />
          ) : <View style={{ padding: visual.space.page }}><UiSection>{current && scope.pending === "account" ? (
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
          )}</UiSection></View>}
      </SheetRoutePanel>
    </>
  );
}

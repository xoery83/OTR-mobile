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
import { UiButton, UiSection, UiText } from "@/ui/controls";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";

type Intake = Awaited<ReturnType<typeof readNativeDirectedInvitePorts>>["generalClaimIntake"];
type Entry = NonNullable<Awaited<ReturnType<Intake["continuationReference"]>>>;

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
  useFocusEffect(useCallback(() => {
    let active = true;
    setView(null);
    void (async () => {
      const { generalClaimIntake } = await readNativeDirectedInvitePorts();
      const pending = scope.invalid ? null : await generalClaimIntake.continuationReference();
      const entry = !scope.requestId || pending?.reference.requestId === scope.requestId ? pending : null;
      const identity = (await readAdoptedLocalSession())?.identity;
      if (active && visibleScope.current === scope && scope.generation === getAccountGeneration()) {
        setView({
          scope, entry,
          ...(identity ? { accountLabel: identity.displayName?.trim() || identity.email || t("common.currentAccount") } : {}),
        });
      }
    })().catch(() => {
      if (active && visibleScope.current === scope && scope.generation === getAccountGeneration()) setView({ scope, entry: null });
    });
    return () => { active = false; };
  }, [scope]));

  const current = view?.scope === scope ? view : null;
  const entry = current?.entry;
  async function open() {
    if (!entry || opening.current || !isCurrent()) return;
    if (!current?.accountLabel) {
      router.push("/account");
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
      if (isCurrent())
        setView({ scope, entry: null });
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
              {scope.pending ? <UiText>{t("people.pendingClaim.previousLink")}</UiText> : null}
              {current.accountLabel ? <UiText>{current.accountLabel}</UiText> : null}
              <UiButton label={t(current.accountLabel ? "people.pendingClaim.continueWithAccount" : "people.pendingClaim.signIn")}
                onPress={() => { void open(); }} />
              <UiButton label={t("people.pendingClaim.discardLink")} variant="secondary"
                onPress={() => { void discard(); }} />
            </>
          ) : (
            <UiText>{t(current ? "people.claimResolution.unavailable" : "people.claimResolution.loading")}</UiText>
          )}
        </UiSection>
      </SheetRoutePanel>
    </>
  );
}

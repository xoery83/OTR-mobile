import { readTripInvitations, refreshTripInvitations } from "@/data/operations/tripInvitations";
import { useEffect, useRef, useState } from "react";
import { router, Stack, useLocalSearchParams, useNavigation } from "expo-router";
import { StyleSheet, View } from "react-native";
import { AppIcon } from "@/components/AppIcon";
import { SheetRoutePanel } from "@/components/SheetRoutePanel";
import { captureAccountScope, assertAccountRequestContext } from "@/data/auth/accountRequestContext";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import { readNativeDirectedInvitePorts, requireAdoptedUserId } from "@/data/auth/authRepository";
import { hasOpenDirectedAccountAcceptance, type IncomingInvitationReference } from "@/data/repositories/incomingInvitationSelection";
import { useTripInvitations } from "@/features/people/useTripInvitations";
import { UiText } from "@/ui/controls";
import { UiFormRow } from "@/ui/forms";
import { formatUiDate, t } from "@/ui/locale";
import { useUiTheme } from "@/ui/theme";
import { useUiLocale } from "@/ui/useUiLocale";
import { visual } from "@/ui/visual";

type InvitationRow = { reference: IncomingInvitationReference; tripName: string; personName: string; expiresAt: string };

export default function IncomingInvitationsRoute() {
  useUiLocale();
  const colors = useUiTheme();
  const navigation = useNavigation();
  const { tripId } = useLocalSearchParams<{ tripId?: string }>();
  const view = useTripInvitations();
  const selecting = useRef(false);
  const [selection, setSelection] = useState<string | null>(null);
  const [recovery, setRecovery] = useState<{ generation: number; reference: IncomingInvitationReference } | null>(null);
  const [details, setDetails] = useState<{
    source: typeof view;
    failed: boolean;
    items: readonly InvitationRow[];
  } | null>(null);
  useEffect(() => {
    if (view?.phase !== "ready" || !view.pending.length) return;
    let live = true;
    void (async () => {
      const scope = await captureAccountScope(requireAdoptedUserId);
      if (scope.generation !== view.generation) return;
      const { reader } = await readNativeDirectedInvitePorts();
      const items: InvitationRow[] = [];
      let failed = false;
      for (const reference of view.pending) {
        if (tripId && reference.tripId !== tripId) continue;
        if (!live || getAccountGeneration() !== scope.generation) return;
        const result = await reader.invitation(scope, reference.inviteId).catch(() => {
          failed = true;
          return null;
        });
        if (result?.invitation.status === "PENDING" && result.invitation.tripId === reference.tripId) {
          const { tripName, personName, expiresAt } = result.invitation;
          items.push({ reference, tripName, personName, expiresAt });
        }
      }
      if (live) setDetails({ source: view, items, failed });
    })().catch(() => { if (live) setDetails({ source: view, items: [], failed: true }); });
    return () => { live = false; };
  }, [view, tripId]);

  async function open(reference: IncomingInvitationReference) {
    if (!view || selecting.current || !navigation.isFocused() || view.generation !== getAccountGeneration()) return;
    selecting.current = true;
    setSelection(reference.inviteId);
    try {
      const scope = await captureAccountScope(requireAdoptedUserId);
      if (scope.generation !== view.generation) return;
      const { attempts, selection: retained } = await readNativeDirectedInvitePorts();
      const current = () => navigation.isFocused() && scope.generation === getAccountGeneration() &&
        readTripInvitations()?.pending.some((row) => row.inviteId === reference.inviteId && row.tripId === reference.tripId);
      const previous = await retained.read(scope);
      if (previous && previous.inviteId !== reference.inviteId) {
        const original = await attempts.readResolution({ ...scope, tripId: previous.tripId });
        if (hasOpenDirectedAccountAcceptance(original, previous.inviteId) ||
            (original && !original.receipt &&
              !(original.rejection && original.rejectionSource === "INITIAL_EXECUTION"))) {
          if (current())
            setRecovery({ generation: view.generation, reference: previous });
          return;
        }
        if (!current()) return;
        await retained.clear(scope, previous);
      }
      if (!current()) return;
      setRecovery(null);
      await retained.select(scope, reference);
      await assertAccountRequestContext(scope, requireAdoptedUserId);
      if (!current()) return;
      router.push({ pathname: "/trip-invitations/request", params: reference });
    } finally {
      selecting.current = false;
      setSelection(null);
    }
  }
  const current = details?.source === view ? details : null;
  const hasPending = view?.pending.some((row) => !tripId || row.tripId === tripId);
  const unavailable = view?.phase === "unavailable" || current?.failed;
  const previous = recovery?.generation === view?.generation ? recovery
    : view?.continuation && (!tripId || view.continuation.tripId === tripId)
      ? { generation: view.generation, reference: view.continuation } : null;
  const items = current?.items.filter(({ reference }) => reference.inviteId !== previous?.reference.inviteId) ?? [];
  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <SheetRoutePanel title={t("people.directedInvite.tripInvitations")}>
        <View style={styles.body}>
          {previous ? (
            <UiFormRow
              label={t("people.pendingClaim.continuePrevious")}
              value=""
              onPress={() => {
                if (navigation.isFocused() && previous.generation === getAccountGeneration())
                  router.push({ pathname: "/trip-invitations/request", params: previous.reference });
              }}
            />
          ) : null}
          {items.map(({ reference, tripName, personName, expiresAt }) => (
            <UiFormRow
              key={reference.inviteId}
              variant="action"
              compact
              label={tripName}
              value={[
                t("people.directedAccountJoin.joiningAs", { name: personName }),
                t("people.directedInvite.pendingUntil", {
                  date: formatUiDate(new Date(expiresAt), { dateStyle: "medium", timeStyle: "short" }),
                }),
              ].join("\n")}
              leading={<AppIcon name="envelope" size={20} color={colors.accent} />}
              trailing={<AppIcon name="chevron.right" size={14} color={colors.textSecondary} />}
              disabled={selection !== null}
              onPress={() => { void open(reference).catch(() => undefined); }}
            />
          ))}
          {!items.length && !previous ? (
            <UiText accessibilityLiveRegion="polite">
              {t(unavailable
                ? "people.directedInvite.unavailable"
                : view?.phase === "ready" && (!hasPending || current)
                  ? "people.directedInvite.incomingEmpty" : "common.loading")}
            </UiText>
          ) : null}
          {unavailable ? (
            <UiFormRow label={t("people.directedInvite.reload")} value="" onPress={() => { void refreshTripInvitations(); }} />
          ) : null}
        </View>
      </SheetRoutePanel>
    </>
  );
}
const styles = StyleSheet.create({
  body: {
    width: "100%", maxWidth: 520, alignSelf: "center", gap: visual.space.card,
    paddingHorizontal: visual.space.page, paddingTop: visual.space.card, paddingBottom: visual.space.page,
  },
});

import { router, useFocusEffect, useLocalSearchParams, useNavigation } from "expo-router";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useRoute } from "expo-router/react-navigation";
import { SheetRoutePanel } from "@/components/SheetRoutePanel";
import { useSheetMotion } from "@/components/SheetHost";
import { TripMembersRoster } from "@/features/day-feed/TripMembersSheet";
import { tripMembersInvocations } from "@/features/day-feed/hostedTripMembers";
import { useCachedTripInvitation } from "@/features/people/useCachedTripInvitation";
import { TripMemberManagement } from "@/features/people/TripMemberManagement";
import { UiFormRow } from "@/ui/forms";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";

export default function TripMembersSheetIndex() {
  useUiLocale();
  const { invocation } = useLocalSearchParams<{ invocation?: string }>();
  const read = () => tripMembersInvocations.read(invocation);
  const entry = useSyncExternalStore(tripMembersInvocations.subscribe, read);
  const navigation = useNavigation();
  const { key: rosterKey } = useRoute();
  const { requestCloseWithAction, isExitPending } = useSheetMotion();
  const [managed, setManaged] = useState<{ invocation?: string; personId: string; displayName: string } | null>(null);
  const current = () => navigation.isFocused() && !isExitPending() && Boolean(read());
  const cachedInvitation = useCachedTripInvitation(entry?.tripId);
  const launchedInvitation = useRef<string | undefined>(undefined);
  const wantsInvitation = entry?.initialSection === "invitation" && Boolean(entry.onInvitePerson || cachedInvitation);
  useFocusEffect(useCallback(() => {
    const latest = tripMembersInvocations.read(invocation);
    if (!wantsInvitation || !invocation || launchedInvitation.current === invocation ||
        latest?.initialSection !== "invitation" || !(latest.onInvitePerson || cachedInvitation) ||
        !navigation.isFocused() || isExitPending()) return;
    launchedInvitation.current = invocation;
    router.push({ pathname: "/trip-members-sheet/invitation", params: { invocation, rosterKey } });
  }, [cachedInvitation, invocation, isExitPending, navigation, rosterKey, wantsInvitation]));
  const managementEnabled = Boolean(entry?.tripId && entry.memberManagement);
  const managedPerson = managed?.invocation === invocation ? managed : null;
  useEffect(() => () => {
    queueMicrotask(() => tripMembersInvocations.read(invocation)?.onClose());
  }, [invocation]);

  return (
    <SheetRoutePanel title={t("people.title")} action={entry?.onAddTraveler && entry.members?.state === "AVAILABLE" ? {
      label: t("people.addTraveler"),
      // ui-foundation-exception: string -- Native SF Symbol for the Add Traveler action.
      icon: "plus",
      onPress: () => {
        const latest = read();
        if (!navigation.isFocused() || isExitPending() || !latest?.onAddTraveler || latest.members?.state !== "AVAILABLE") return;
        router.push({ pathname: "/trip-members-sheet/add", params: { invocation, rosterKey } });
      },
    } : undefined}>
      {managementEnabled && entry?.tripId ? (
        <TripMemberManagement key={JSON.stringify([invocation, managedPerson?.personId])} tripId={entry.tripId}
          person={managedPerson} isCurrent={current}
          onClose={() => setManaged(null)} />
      ) : null}
      {entry?.onInvitePerson || cachedInvitation ? (
        <UiFormRow label={t("people.tripLink.title")} value="" onPress={() => {
          if (current() && (read()?.onInvitePerson || cachedInvitation))
            router.push({ pathname: "/trip-members-sheet/invitation", params: { invocation, rosterKey } });
        }} />
      ) : null}
      <TripMembersRoster members={entry?.members ?? null}
        onManagePerson={managementEnabled ? person => {
          const members = read()?.members;
          if (current() && members?.state === "AVAILABLE" && members.canManageLinkedMembers &&
              members.people.some(row => row.personId === person.personId && !row.isCurrentActor &&
                !row.localState && row.connection === "CONNECTED"))
            setManaged({ ...person, invocation });
        } : undefined} onInvitePerson={entry?.onInvitePerson ? personId => {
        if (!navigation.isFocused() || isExitPending()) return;
        const latest = read();
        const person = latest?.members?.state === "AVAILABLE"
          ? latest.members.people.find(member => member.personId === personId) : undefined;
        if (!latest?.onInvitePerson || !person || person.isCurrentActor || person.localState || person.connection !== "NOT_CONNECTED") return;
        requestCloseWithAction(() => {
          const active = read();
          const activeMember = active?.members?.state === "AVAILABLE"
            ? active.members.people.find(member => member.personId === personId) : undefined;
          if (!active?.onInvitePerson || !activeMember || activeMember.isCurrentActor || activeMember.localState || activeMember.connection !== "NOT_CONNECTED") return;
          tripMembersInvocations.release(invocation);
          active.onClose();
          active.onInvitePerson?.(personId);
        });
      } : undefined} />
    </SheetRoutePanel>
  );
}

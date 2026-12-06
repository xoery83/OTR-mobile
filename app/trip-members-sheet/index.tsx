import { router, useFocusEffect, useLocalSearchParams, useNavigation } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { View, StyleSheet } from "react-native";
import { visual } from "@/ui/visual";
import { useRoute } from "expo-router/react-navigation";
import { SheetRoutePanel } from "@/components/SheetRoutePanel";
import { useSheetMotion } from "@/components/SheetHost";
import { TripMembersRoster } from "@/features/day-feed/TripMembersSheet";
import { tripMembersInvocations } from "@/features/day-feed/hostedTripMembers";
import { useCachedTripInvitation } from "@/features/people/useCachedTripInvitation";
import { TripMemberManagement } from "@/features/people/TripMemberManagement";
import type { PersonPresentation } from "@/features/people/PersonRow";
import { useOutgoingPersonInvitations, type OutgoingPersonInvite } from "@/features/people/useOutgoingPersonInvitations";
import { AppIcon } from "@/components/AppIcon";
import { useUiTheme } from "@/ui/theme";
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
  const { isExitPending } = useSheetMotion();
  const colors = useUiTheme();
  const [managed, setManaged] = useState<{ invocation?: string; personId: string } | null>(null);
  const current = () => navigation.isFocused() && !isExitPending() && Boolean(read());
  const cachedInvitation = useCachedTripInvitation(entry?.tripId);
  const launchedChild = useRef<string | undefined>(undefined);
  useFocusEffect(useCallback(() => {
    const latest = tripMembersInvocations.read(invocation);
    if (!latest || !invocation || launchedChild.current === invocation ||
        !navigation.isFocused() || isExitPending()) return;
    const section = latest.initialSection;
    const child = section === "add" && latest.onAddTraveler ? "/trip-members-sheet/add"
      : section === "invitation" && (latest.onInvitePerson || cachedInvitation)
        ? "/trip-members-sheet/invitation" : undefined;
    if (!child) return;
    launchedChild.current = invocation;
    router.push({ pathname: child, params: { invocation, rosterKey, ...(section === "invitation" && { shortcut: "1" }) } });
  }, [cachedInvitation, invocation, isExitPending, navigation, rosterKey]));
  const people = entry?.members?.state === "AVAILABLE" ? entry.members : null;
  const selected = managed?.invocation === invocation
    ? people?.people.find(person => person.personId === managed?.personId) : undefined;
  const outgoing = useOutgoingPersonInvitations(entry?.onInvitePerson ? entry.tripId : undefined);
  const pendingByPerson = useMemo(() => {
    const byPerson = new Map<string, OutgoingPersonInvite[]>();
    for (const invite of outgoing.invites ?? []) {
      let bucket = byPerson.get(invite.personId);
      if (!bucket) byPerson.set(invite.personId, bucket = []);
      bucket.push(invite);
    }
    return byPerson;
  }, [outgoing.invites]);
  const invitationStatus = (personId: string) => {
    const invites = pendingByPerson.get(personId);
    return invites?.some(invite => invite.status === "PENDING") ? "PENDING" as const
      : invites?.some(invite => invite.status === "EXPIRED") ? "EXPIRED" as const : undefined;
  };
  const canInvite = (person: PersonPresentation) => !person.isCurrentActor && !person.localState &&
    person.connection === "NOT_CONNECTED" && Boolean(read()?.onInvitePerson);
  const canManage = (person: PersonPresentation) => !person.isCurrentActor && !person.localState &&
    person.connection === "CONNECTED" && !!people?.canManageLinkedMembers;
  const canSelect = (person: PersonPresentation) => canInvite(person) || canManage(person);
  const managedPerson = selected && canSelect(selected)
    ? { ...selected, invitation: invitationStatus(selected.personId) } : null;
  const invite = (id: string) => {
    const latest = read();
    const person = latest?.members?.state === "AVAILABLE"
      ? latest.members.people.find(row => row.personId === id) : undefined;
    if (!invocation || !current() || !latest?.tripId || !person || !canInvite(person) || invitationStatus(id) === "PENDING") return;
    setManaged(null);
    router.push({ pathname: "/trip-members-sheet/direct-invite", params: { invocation, rosterKey, personId: id } });
  };
  useEffect(() => () => {
    queueMicrotask(() => tripMembersInvocations.read(invocation)?.onClose());
  }, [invocation]);

  // A nested modal must be a sibling of the roster scroll surface so its drag stays local.
  const management = entry?.tripId && (entry.memberManagement || managedPerson) ? (
    <TripMemberManagement key={JSON.stringify([invocation, managedPerson?.personId])}
      tripId={entry.tripId} person={managedPerson} isCurrent={current}
      canManageLinkedMembers={people?.canManageLinkedMembers}
      canEditUnlinked={people?.canManageTravelers}
      onPeopleChanged={() => read()?.onPeopleChanged?.()}
      outgoing={managedPerson ? pendingByPerson.get(managedPerson.personId) : undefined}
      cancellation={managedPerson && outgoing.cancellation?.personId === managedPerson.personId ? outgoing.cancellation : undefined}
      refreshInvitations={outgoing.refresh}
      onInvite={managedPerson && canInvite(managedPerson) ? () => invite(managedPerson.personId) : undefined}
      onClose={() => setManaged(null)} />
  ) : null;

  return (
    <SheetRoutePanel title={t("people.title")} overlay={managedPerson ? management : undefined}
      action={entry?.onAddTraveler && entry.members?.state === "AVAILABLE" ? {
        label: t("people.addTraveler"),
        // ui-foundation-exception: string -- Native SF Symbol for the Add Traveler action.
        icon: "plus",
        onPress: () => {
          const latest = read();
          if (!navigation.isFocused() || isExitPending() || !latest?.onAddTraveler || latest.members?.state !== "AVAILABLE") return;
          router.push({ pathname: "/trip-members-sheet/add", params: { invocation, rosterKey } });
        },
      } : undefined}>
      {!managedPerson ? management : null}
      {entry?.onInvitePerson || cachedInvitation ? (
        <View style={styles.tripLink}><UiFormRow variant="action" compact label={t("people.tripLink.title")} value={t("people.tripLink.hint")}
          leading={<AppIcon name="link" size={20} color={colors.accent} />}
          trailing={<AppIcon name="chevron.right" size={16} color={colors.textSecondary} />}
          onPress={() => {
            if (current() && (read()?.onInvitePerson || cachedInvitation))
              router.push({ pathname: "/trip-members-sheet/invitation", params: { invocation, rosterKey } });
          }} /></View>
      ) : null}
      <TripMembersRoster members={entry?.members ?? null} canSelect={canSelect} invitationStatus={invitationStatus} onSelect={person => {
        if (current() && canSelect(person)) setManaged({ personId: person.personId, invocation });
      }} />
    </SheetRoutePanel>
  );
}

const styles = StyleSheet.create({ tripLink: { paddingHorizontal: visual.space.page } });

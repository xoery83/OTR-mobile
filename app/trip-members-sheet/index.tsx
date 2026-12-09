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
import { OwnTripNameSheet } from "@/features/people/OwnTripNameSheet";
import { TripMemberManagement } from "@/features/people/TripMemberManagement";
import type { PersonPresentation } from "@/features/people/PersonRow";
import { useOutgoingPersonInvitations, type OutgoingPersonInvite } from "@/features/people/useOutgoingPersonInvitations";
import { AppIcon } from "@/components/AppIcon";
import { useUiTheme } from "@/ui/theme";
import { UiFormRow } from "@/ui/forms";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { captureAccountRequestContext } from "@/data/auth/accountRequestContext";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import { requireAdoptedUserId } from "@/data/auth/authRepository";
import { readTripMemberProfileDisplayNames } from "@/data/repositories/tripMemberProfileDisplayNameRepository";

export default function TripMembersSheetIndex() {
  useUiLocale();
  const { invocation } = useLocalSearchParams<{ invocation?: string }>();
  const read = () => tripMembersInvocations.read(invocation);
  const entry = useSyncExternalStore(tripMembersInvocations.subscribe, read);
  const navigation = useNavigation();
  const { key: rosterKey } = useRoute();
  const { isExitPending } = useSheetMotion();
  const colors = useUiTheme();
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
  const [editingPersonId, setEditingPersonId] = useState<string>();
  const linkedSelf = people?.people.find(person =>
    person.isCurrentActor && person.connection === "CONNECTED" && !person.localState);
  const ownName = useSyncExternalStore(tripMembersInvocations.subscribe,
    () => tripMembersInvocations.readOwnName(invocation));
  const confirmedOwnName = ownName?.personId === linkedSelf?.personId ? ownName?.name : undefined;
  const tripId = entry?.tripId;
  const generation = getAccountGeneration();
  const needsDisplayNames = people?.people.some(person => !person.isCurrentActor &&
    person.connection === "CONNECTED" && !person.displayName.trim()) ?? false;
  const [profileNames, setProfileNames] = useState<{ tripId: string; generation: number; names: ReadonlyMap<string, string> }>();
  useFocusEffect(useCallback(() => {
    if (!tripId || !linkedSelf?.personId || !needsDisplayNames) return;
    let active = true;
    void (async () => {
      const scope = await captureAccountRequestContext(tripId, requireAdoptedUserId);
      const names = await readTripMemberProfileDisplayNames(scope);
      if (active && generation === scope.generation && generation === getAccountGeneration())
        setProfileNames({ tripId, generation, names });
    })().catch(() => {});
    return () => { active = false; setProfileNames(undefined); };
  }, [generation, linkedSelf?.personId, needsDisplayNames, tripId]));
  const profileDisplayNames = profileNames?.tripId === tripId && profileNames?.generation === generation
    ? profileNames.names : undefined;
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
  const canSelect = (person: PersonPresentation) => person.isCurrentActor
    ? linkedSelf?.personId === person.personId
    : canInvite(person) || canManage(person);
  useEffect(() => () => {
    queueMicrotask(() => tripMembersInvocations.read(invocation)?.onClose());
  }, [invocation]);

  const management = entry?.tripId && entry.memberManagement ? (
    <TripMemberManagement key={invocation} tripId={entry.tripId} person={null} isCurrent={current}
      onPeopleChanged={() => read()?.onPeopleChanged?.()} onClose={() => {}} />
  ) : null;

  return (
    <>
      <SheetRoutePanel title={t("people.title")}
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
        {management}
        {entry?.onInvitePerson || cachedInvitation ? (
          <View style={styles.tripLink}><UiFormRow variant="action" compact label={t("people.tripLink.title")} value={t("people.tripLink.hint")}
            leading={<AppIcon name="link" size={20} color={colors.accent} />}
            trailing={<AppIcon name="chevron.right" size={16} color={colors.textSecondary} />}
            onPress={() => {
              if (current() && (read()?.onInvitePerson || cachedInvitation))
                router.push({ pathname: "/trip-members-sheet/invitation", params: { invocation, rosterKey } });
            }} /></View>
        ) : null}
        <TripMembersRoster members={entry?.members ?? null} profileDisplayNames={profileDisplayNames} confirmedOwnName={confirmedOwnName} canSelect={canSelect} invitationStatus={invitationStatus} onSelect={person => {
          if (!invocation || !current() || !canSelect(person)) return;
          if (person.isCurrentActor) setEditingPersonId(person.personId);
          else router.push({ pathname: "/trip-members-sheet/person-actions", params: { invocation, rosterKey, personId: person.personId } });
        }} />
      </SheetRoutePanel>
      {tripId && editingPersonId && editingPersonId === linkedSelf?.personId ? (
        <OwnTripNameSheet key={JSON.stringify([invocation, editingPersonId])}
          tripId={tripId} personId={editingPersonId} isCurrent={current}
          onClose={() => setEditingPersonId(undefined)}
          onConfirmed={name => tripMembersInvocations.rememberOwnName(invocation, editingPersonId, name)}
          onPeopleChanged={() => read()?.onPeopleChanged?.()} />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({ tripLink: { paddingHorizontal: visual.space.page } });

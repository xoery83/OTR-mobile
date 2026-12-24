import { router, useFocusEffect, useLocalSearchParams, useNavigation } from "expo-router";
import { usePreventRemove, useRoute } from "expo-router/react-navigation";
import { createContext, useCallback, useContext, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { View } from "react-native";
import { SheetRoutePanel } from "@/components/SheetRoutePanel";
import { useSheetMotion } from "@/components/SheetHost";
import { TripMembersExitContext, tripMembersInvocations } from "@/features/day-feed/hostedTripMembers";
import { TripMemberManagement } from "@/features/people/TripMemberManagement";
import type { PersonActionSheetProps } from "@/features/people/PersonActionSheet";
import { PersonAvatar, PersonStatus } from "@/features/people/PersonRow";
import { useOutgoingPersonInvitations } from "@/features/people/useOutgoingPersonInvitations";
import { t } from "@/ui/locale";
import { useUiTheme } from "@/ui/theme";
import { useUiLocale } from "@/ui/useUiLocale";
import { visual } from "@/ui/visual";

const AllowRosterReturn = createContext<() => boolean>(() => false);

export default function TripMemberActionsRoute() {
  useUiLocale();
  const { invocation, rosterKey, personId } = useLocalSearchParams<{
    invocation?: string;
    rosterKey?: string;
    personId?: string;
  }>();
  const navigation = useNavigation();
  const { key } = useRoute();
  const { isExitPending } = useSheetMotion();
  const read = () => tripMembersInvocations.read(invocation);
  const entry = useSyncExternalStore(tripMembersInvocations.subscribe, read);
  const owningStack = useCallback(() => {
    const state = navigation.getState();
    return rosterKey && state?.routes[state.index]?.key === key &&
      state.routes[state.index - 1]?.key === rosterKey ? state : undefined;
  }, [key, navigation, rosterKey]);
  const routeCurrent = useCallback(() => Boolean(owningStack() && navigation.isFocused() && !isExitPending()),
    [isExitPending, navigation, owningStack]);
  const current = () => routeCurrent() && Boolean(read());
  const approvedReturn = useRef(false);
  const close = useCallback(() => {
    const state = owningStack();
    if (!state || !routeCurrent()) return;
    approvedReturn.current = true;
    try {
      navigation.dispatch({ type: "GO_BACK", target: state.key, source: key });
    } finally {
      approvedReturn.current = false;
    }
  }, [key, navigation, owningStack, routeCurrent]);
  const roster = entry?.members?.state === "AVAILABLE" ? entry.members : null;
  const person = roster?.people.find((candidate) => candidate.personId === personId);
  const unlinked = person?.connection === "NOT_CONNECTED" && !!entry?.onInvitePerson;
  const linked = person?.connection === "CONNECTED" && roster?.canManageLinkedMembers;
  const canShowActions = Boolean(person && !person.isCurrentActor && !person.localState && (unlinked || linked));
  const shouldReturnToRoster = roster !== null && !canShowActions;
  useFocusEffect(useCallback(() => {
    if (shouldReturnToRoster) close();
  }, [close, shouldReturnToRoster]));
  const outgoing = useOutgoingPersonInvitations(owningStack() && entry?.onInvitePerson ? entry.tripId : undefined);
  if (!owningStack() || !entry?.tripId || !person || !canShowActions)
    return <SheetRoutePanel title={t("people.title")} leadingIcon="close" onBack={owningStack() ? close : undefined}>{null}</SheetRoutePanel>;

  const invitations = outgoing.invites?.filter((invitation) => invitation.personId === person.personId);
  const pending = invitations?.some((invitation) => invitation.status === "PENDING");
  const expired = invitations?.some((invitation) => invitation.status === "EXPIRED");
  return (
    <AllowRosterReturn.Provider value={() => approvedReturn.current}>
      <TripMemberManagement
        key={JSON.stringify([invocation, person.personId])}
        tripId={entry.tripId}
        person={{ ...person, invitation: pending ? "PENDING" : expired ? "EXPIRED" : undefined }}
        isCurrent={current}
        canManageLinkedMembers={roster?.canManageLinkedMembers}
        canEditUnlinked={roster?.canManageTravelers}
        onPeopleChanged={() => read()?.onPeopleChanged?.()}
        outgoing={invitations}
        cancellation={outgoing.cancellation?.personId === person.personId ? outgoing.cancellation : undefined}
        refreshInvitations={outgoing.refresh}
        onInvite={unlinked && !pending ? () => {
          if (current() && read()?.onInvitePerson)
            router.replace({ pathname: "/trip-members-sheet/direct-invite", params: { invocation, rosterKey, personId } });
        } : undefined}
        onClose={close}
        Surface={HostedPersonActionSheet}
      />
    </AllowRosterReturn.Provider>
  );
}

function HostedPersonActionSheet({ person, busy, isBusy, onClose, children }: PersonActionSheetProps) {
  const navigation = useNavigation();
  const exit = useContext(TripMembersExitContext);
  const colors = useUiTheme();
  const canReturn = useContext(AllowRosterReturn);
  const close = useCallback(() => { if (!(isBusy?.() ?? busy)) onClose(); }, [isBusy, busy, onClose]);
  usePreventRemove(true, ({ data: { action } }) => {
    if (canReturn() || !(isBusy?.() ?? busy)) navigation.dispatch(action);
  });
  useLayoutEffect(() => exit?.register(close), [exit, close]);
  return (
    <SheetRoutePanel title={person.displayName.trim() || t("common.traveller")} leadingIcon="close"
      onBack={close} leadingDisabled={busy} preferNativeScroll bodyStyle={{ backgroundColor: colors.surface }}>
      <View style={{ paddingHorizontal: visual.space.page, paddingBottom: visual.space.card }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: visual.space.card, paddingVertical: visual.space.heading }}>
          <PersonAvatar name={person.displayName} connected={person.connection === "CONNECTED"} hidden />
          <PersonStatus person={person} />
        </View>
        {children}
      </View>
    </SheetRoutePanel>
  );
}

import { useLocalSearchParams, useNavigation } from "expo-router";
import { useSyncExternalStore } from "react";
import { SheetRoutePanel } from "@/components/SheetRoutePanel";
import { useSheetMotion } from "@/components/SheetHost";
import { tripMembersInvocations } from "@/features/day-feed/hostedTripMembers";
import { OwnTripNameSheet } from "@/features/people/OwnTripNameSheet";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";

export default function TripMemberNameSheetRoute() {
  useUiLocale();
  const { invocation, personId, openerKey } = useLocalSearchParams<{
    invocation?: string;
    personId?: string;
    openerKey?: string;
  }>();
  const root = useNavigation("/");
  const navigation = useNavigation();
  const { isExitPending, requestClose } = useSheetMotion();
  const read = () => tripMembersInvocations.read(invocation);
  const entry = useSyncExternalStore(tripMembersInvocations.subscribe, read);
  const ownsRoster = () => {
    const state = root.getState();
    const previous = state && state.routes[state.index - 1];
    return Boolean(openerKey && previous?.key === openerKey && previous.name === "trip-members-sheet");
  };
  const ownPerson = (current: typeof entry) =>
    current?.members?.state === "AVAILABLE" && current.members.people.find(person =>
      person.personId === personId && person.isCurrentActor &&
      person.connection === "CONNECTED" && !person.localState);
  const person = ownPerson(entry);
  if (!entry?.tripId || !person || !ownsRoster())
    return <SheetRoutePanel title={t("people.selfTripName.title")}>{null}</SheetRoutePanel>;
  return <OwnTripNameSheet key={JSON.stringify([invocation, person.personId])}
    tripId={entry.tripId} personId={person.personId}
    isCurrent={() => navigation.isFocused() && !isExitPending() && ownsRoster() && Boolean(ownPerson(read()))}
    onClose={requestClose}
    onBusyChange={busy => tripMembersInvocations.setNameEditorBusy(invocation, busy)}
    onConfirmed={name => tripMembersInvocations.rememberOwnName(invocation, person.personId, name)}
    onPeopleChanged={() => read()?.onPeopleChanged?.(true)} />;
}

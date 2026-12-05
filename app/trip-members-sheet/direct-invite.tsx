import { router, useLocalSearchParams, useNavigation } from "expo-router";
import { useIsFocused, useRoute } from "expo-router/react-navigation";
import { useSyncExternalStore } from "react";
import { SheetRoutePanel } from "@/components/SheetRoutePanel";
import { useSheetMotion } from "@/components/SheetHost";
import { tripMembersInvocations } from "@/features/day-feed/hostedTripMembers";
import { DirectedInviteFlow } from "@/features/people/DirectedInviteFlow";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";

export default function TripMembersDirectedInviteRoute() {
  useUiLocale();
  const { invocation, rosterKey, personId } = useLocalSearchParams<{
    invocation?: string;
    rosterKey?: string;
    personId?: string;
  }>();
  const navigation = useNavigation();
  const { key } = useRoute();
  const focused = useIsFocused();
  const { exitPending } = useSheetMotion();
  const entry = useSyncExternalStore(
    tripMembersInvocations.subscribe,
    () => tripMembersInvocations.read(invocation),
  );
  const state = navigation.getState();
  const canReturn = !!rosterKey && state?.routes[state.index]?.key === key &&
    state.routes[state.index - 1]?.key === rosterKey;
  const person = entry?.members?.state === "AVAILABLE"
    ? entry.members.people.find(row => row.personId === personId)
    : undefined;
  const tripId = canReturn && focused && !exitPending && entry?.onInvitePerson &&
    person?.connection === "NOT_CONNECTED" && !person.isCurrentActor && !person.localState
    ? entry.tripId : undefined;
  return (
    <SheetRoutePanel title={t("people.directedInvite.title")} ownsScroll
      onBack={canReturn ? () => { if (navigation.isFocused()) router.back(); } : undefined}>
      <DirectedInviteFlow tripId={tripId} personId={personId} />
    </SheetRoutePanel>
  );
}

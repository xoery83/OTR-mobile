import { useLocalSearchParams, useNavigation } from "expo-router";
import { useIsFocused, useRoute } from "expo-router/react-navigation";
import { useSyncExternalStore } from "react";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import { SheetRoutePanel } from "@/components/SheetRoutePanel";
import { useSheetMotion } from "@/components/SheetHost";
import { tripMembersInvocations } from "@/features/day-feed/hostedTripMembers";
import { DirectedInviteFlow } from "@/features/people/DirectedInviteFlow";
import { UiSection, UiText } from "@/ui/controls";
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
  const owningStack = () => {
    const state = navigation.getState();
    return rosterKey && state?.routes[state.index]?.key === key &&
      state.routes[state.index - 1]?.key === rosterKey ? state : undefined;
  };
  const canReturn = Boolean(owningStack());
  const person = entry?.members?.state === "AVAILABLE"
    ? entry.members.people.find(row => row.personId === personId)
    : undefined;
  const tripId = canReturn && focused && !exitPending && entry?.onInvitePerson &&
    person?.connection === "NOT_CONNECTED" && !person.isCurrentActor && !person.localState
    ? entry.tripId : undefined;
  const presentation = tripId && person && entry?.accountId ? {
    context: { accountId: entry.accountId, tripId, generation: getAccountGeneration() },
    person,
    tripName: entry.tripName,
  } : undefined;
  return (
    <SheetRoutePanel title={person?.displayName
      ? t("people.targetedInvite.title", { name: person.displayName })
      : t("people.targetedInvite.genericTitle")} ownsScroll
      onBack={canReturn ? () => {
        const state = owningStack();
        if (state && navigation.isFocused())
          navigation.dispatch({ type: "GO_BACK", target: state.key, source: key });
      } : undefined}>
      {tripId
        ? <DirectedInviteFlow key={JSON.stringify([invocation, rosterKey, tripId, personId])}
          tripId={tripId} personId={personId} presentation={presentation} />
        : <UiSection><UiText>{t("people.directedInvite.unavailable")}</UiText></UiSection>}
    </SheetRoutePanel>
  );
}

import { router, Stack, useLocalSearchParams, useNavigation } from "expo-router";
import { useLayoutEffect, useRef, useState } from "react";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import { readTripPreparationSetupRepository, type TripPreparationSetup } from "@/data/repositories/tripPreparationSetupRepository";
import { TripMembersSheet } from "@/features/day-feed/TripMembersSheet";
import { DirectedInviteFlow } from "@/features/people/DirectedInviteFlow";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";

export default function DirectedInviteRoute() {
  useUiLocale();
  const { tripId, personId } = useLocalSearchParams<{ tripId?: string; personId?: string }>();
  const navigation = useNavigation();
  const [sharing, setSharing] = useState<TripPreparationSetup | null>(null);
  const opening = useRef(false);
  const currentTrip = useRef(tripId);
  useLayoutEffect(() => {
    currentTrip.current = tripId;
    return () => { currentTrip.current = undefined; };
  }, [tripId]);

  async function openTripLink() {
    if (!tripId || !navigation.isFocused() || opening.current || sharing) return;
    opening.current = true;
    const generation = getAccountGeneration();
    try {
      const repository = await readTripPreparationSetupRepository();
      const setup = await repository.read(tripId, { refreshTravelerAuthority: true });
      if (navigation.isFocused() && currentTrip.current === tripId &&
          generation === getAccountGeneration() && setup.context.generation === generation &&
          setup.context.tripId === tripId && setup.members.state === "AVAILABLE" && setup.members.canManageTravelers)
        setSharing(setup);
    } catch {
      // The existing directed screen remains available if this separate access check fails.
    } finally {
      opening.current = false;
    }
  }

  return (
    <>
      <Stack.Screen options={{ headerShown: true, title: t("people.directedInvite.title") }} />
      <DirectedInviteFlow key={JSON.stringify([tripId, personId])} tripId={tripId}
        personId={personId} onShareTripLink={() => { void openTripLink(); }} />
      {sharing && sharing.context.tripId === tripId ? (
        <TripMembersSheet
          visible tripId={tripId} members={sharing.members} accountId={sharing.context.accountId}
          initialSection="invitation" onClose={() => setSharing(null)} onSetup={setSharing}
          onInvitePerson={target => {
            if (sharing.context.generation === getAccountGeneration())
              router.push({ pathname: "/directed-invite", params: { tripId, personId: target } });
          }}
        />
      ) : null}
    </>
  );
}

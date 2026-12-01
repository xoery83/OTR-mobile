import { router, useNavigation } from "expo-router";
import { useRoute } from "expo-router/react-navigation";
import { useLayoutEffect, useRef } from "react";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import { readCommittedLocalSession } from "@/data/auth/authRepository";
import { subscribeLedgerOperationalSyncCompletion } from "@/data/operations/ledgerActivity";
import { readLocalTripDiscoveryRepository } from "@/data/repositories/tripDiscoveryRepository";
import type { ManualItineraryFamily } from "./ManualItineraryContent";
import {
  readManualItinerary, releaseManualItinerary,
  stageManualItinerary, type DetailEditorPresentation, type HostedManualItinerary,
} from "./hostedManualItinerary";

export function useHostedDetailItineraryEdit(
  family: ManualItineraryFamily,
  tripId: string,
  itemId: string,
  generation: number,
) {
  const navigation = useNavigation();
  const route = useRoute();
  const invocation = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    let active = true;
    // The owning detail stays mounted while the separate editor or one of its pickers is open.
    const stop = subscribeLedgerOperationalSyncCompletion(({ accountId, generation: observed, journeyIds }) => {
      const id = invocation.current;
      const current = () => active && getAccountGeneration() === generation &&
        invocation.current === id && !!readManualItinerary(id);
      if (!id || observed !== generation || !journeyIds.includes(tripId) || !current()) return;
      void (async () => {
        const session = await readCommittedLocalSession();
        if (!current() || session?.identity?.userId !== accountId) return;
        const reader = await readLocalTripDiscoveryRepository();
        const revoked = await reader.readRevokedTripIds({ accountId, generation });
        if (current() && revoked.has(tripId)) {
          invocation.current = undefined;
          releaseManualItinerary(id);
        }
      })().catch(() => undefined);
    });
    return () => {
      active = false;
      stop();
      releaseManualItinerary(invocation.current);
      invocation.current = undefined;
    };
  }, [generation, itemId, route.key, tripId]);

  return (
    render: NonNullable<HostedManualItinerary["detailEdit"]>["render"],
    onSaved: DetailEditorPresentation["onSaved"],
    allowJourneyRetarget = false,
  ) => {
    const originCurrent = () => {
      const params = navigation.getState()?.routes.find(candidate => candidate.key === route.key)?.params;
      return !!params && "tripId" in params && params.tripId === tripId &&
        "itemId" in params && params.itemId === itemId && getAccountGeneration() === generation;
    };
    const originFocused = () => originCurrent() && navigation.isFocused();
    if (!tripId || !itemId || !originFocused()) return;
    if (!readManualItinerary(invocation.current)) {
      const entry: HostedManualItinerary = {
        generation, tripId, initialDate: null, onClose: () => {},
        onSaved,
        detailEdit: { family, itemId, originKey: route.key, originFocused, render, ...(family === "P2" && allowJourneyRetarget ? { allowJourneyRetarget } : {}) },
      };
      invocation.current = stageManualItinerary(() => originCurrent() ? entry : undefined);
    }
    router.navigate({
      pathname: "/import-plans/quick-add-edit",
      params: { invocation: invocation.current, family, detail: 1 },
    });
  };
}

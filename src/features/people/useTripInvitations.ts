import { useCallback, useSyncExternalStore } from "react";
import { useFocusEffect } from "expo-router";
import { AppState } from "react-native";
import { getAccountGeneration, subscribeAccountGeneration } from "@/data/auth/accountGeneration";
import { readTripInvitations, refreshTripInvitations, subscribeTripInvitations } from "@/data/operations/tripInvitations";

export function useTripInvitations(enabled = true) {
  const value = useSyncExternalStore(subscribeTripInvitations, readTripInvitations, readTripInvitations);
  const generation = useSyncExternalStore(subscribeAccountGeneration, getAccountGeneration, getAccountGeneration);
  useFocusEffect(useCallback(() => {
    if (!enabled || generation !== getAccountGeneration()) return;
    void refreshTripInvitations();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void refreshTripInvitations();
    });
    return () => subscription.remove();
  }, [enabled, generation]));
  return value;
}

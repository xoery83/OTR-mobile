import { useCallback, type Dispatch, type SetStateAction } from "react";
import { useFocusEffect } from "expo-router";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import { readCommittedLocalPrincipal, readCommittedLocalSession } from "@/data/auth/authRepository";
import { subscribeLedgerOperationalSyncCompletion } from "@/data/operations/ledgerActivity";
import { observeForegroundTrip, refreshTripFromCloud } from "@/data/operations/tripReadActivity";

// The hosted editor has its own route. Only a focused detail subscribes.
export function useDetailCloudRefresh(
  tripId: string,
  generation: number,
  setRevision: Dispatch<SetStateAction<number>>,
) {
  useFocusEffect(
    useCallback(() => {
      let active = true;
      let releaseForeground: (() => void) | undefined;
      if (tripId) {
        void readCommittedLocalSession()
          .then((session) => {
            const accountId = session?.identity?.userId;
            if (!active || !accountId || generation !== getAccountGeneration()) return;
            const scope = { accountId, generation };
            releaseForeground = observeForegroundTrip({ ...scope, tripId });
            return refreshTripFromCloud(tripId, scope);
          })
          .catch(() => undefined);
      }
      const stop = subscribeLedgerOperationalSyncCompletion((event) => {
        if (
          event.generation !== generation ||
          generation !== getAccountGeneration() ||
          !event.journeyIds.includes(tripId)
        )
          return;
        void readCommittedLocalPrincipal()
          .then((principal) => {
            const accountId = principal?.kind === "GUEST"
              ? principal.localId
              : principal?.kind === "ACCOUNT" ? principal.accountId : null;
            if (
              !active ||
              generation !== getAccountGeneration() ||
              accountId !== event.accountId
            )
              return;
            setRevision((value) => value + 1);
          })
          .catch(() => undefined);
      });
      return () => {
        active = false;
        releaseForeground?.();
        stop();
      };
    }, [tripId, generation, setRevision]),
  );
}

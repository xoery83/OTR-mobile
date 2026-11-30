import { useCallback, type Dispatch, type SetStateAction } from "react";
import { useFocusEffect } from "expo-router";
import { getAccountGeneration } from "@/data/auth/accountGeneration";
import { readCommittedLocalSession } from "@/data/auth/authRepository";
import { subscribeLedgerOperationalSyncCompletion } from "@/data/operations/ledgerActivity";

// The hosted editor has its own route. Only a focused detail subscribes.
export function useDetailCloudRefresh(
  tripId: string,
  generation: number,
  setRevision: Dispatch<SetStateAction<number>>,
) {
  useFocusEffect(
    useCallback(() => {
      let active = true;
      const stop = subscribeLedgerOperationalSyncCompletion((event) => {
        if (
          event.generation !== generation ||
          generation !== getAccountGeneration() ||
          !event.journeyIds.includes(tripId)
        )
          return;
        void readCommittedLocalSession()
          .then((session) => {
            if (
              !active ||
              generation !== getAccountGeneration() ||
              session?.identity?.userId !== event.accountId
            )
              return;
            setRevision((value) => value + 1);
          })
          .catch(() => undefined);
      });
      return () => {
        active = false;
        stop();
      };
    }, [tripId, generation, setRevision]),
  );
}

import { getAccountGeneration } from "@/data/auth/accountGeneration";
import type { AccountRequestContext } from "@/data/auth/accountRequestContext";
import type { LedgerOperationalSyncCompletion } from "@/data/sync/ledgerOperationalSync";

// A bounded in-memory first frame. Destinations still use their own repository authorization.
export function createRetainedTripSection<T>() {
  const entries = new Map<string, { scope: AccountRequestContext; value: T }>();
  return {
    get(tripId: string | undefined, generation: number) {
      const entry = tripId ? entries.get(tripId) : undefined;
      return entry?.scope.generation === generation && generation === getAccountGeneration()
        ? entry.value : null;
    },
    retain(scope: AccountRequestContext, value: T) {
      if (scope.generation !== getAccountGeneration()) return;
      entries.delete(scope.tripId);
      entries.set(scope.tripId, { scope, value });
      if (entries.size > 3) {
        const first = entries.keys().next().value;
        if (first !== undefined) entries.delete(first);
      }
    },
    remove(tripId: string, generation: number) {
      if (entries.get(tripId)?.scope.generation === generation) entries.delete(tripId);
    },
    invalidate(event: LedgerOperationalSyncCompletion) {
      for (const tripId of event.journeyIds) {
        const entry = entries.get(tripId);
        if (entry?.scope.generation === event.generation && entry.scope.accountId === event.accountId)
          entries.delete(tripId);
      }
    },
    clear() { entries.clear(); },
  };
}

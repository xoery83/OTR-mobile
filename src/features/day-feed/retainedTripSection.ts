import { getAccountGeneration } from "@/data/auth/accountGeneration";
import type { AccountRequestContext } from "@/data/auth/accountRequestContext";
import type { LedgerOperationalSyncCompletion } from "@/data/sync/ledgerOperationalSync";

// A bounded in-memory first frame. Destinations still use their own repository authorization.
export function createRetainedTripSection<T>() {
  const entries = new Map<string, { scope: AccountRequestContext; value: T }>();
  const versions = new Map<string, number>();
  const version = (tripId: string) => versions.get(tripId) ?? 0;
  const invalidateTrip = (tripId: string) => {
    entries.delete(tripId);
    versions.set(tripId, version(tripId) + 1);
  };
  return {
    version,
    get(tripId: string | undefined, generation: number) {
      const entry = tripId ? entries.get(tripId) : undefined;
      return entry?.scope.generation === generation && generation === getAccountGeneration()
        ? entry.value : null;
    },
    retain(scope: AccountRequestContext, value: T, readVersion: number) {
      if (scope.generation !== getAccountGeneration() || readVersion !== version(scope.tripId)) return;
      entries.delete(scope.tripId);
      entries.set(scope.tripId, { scope, value });
      if (entries.size > 3) {
        const first = entries.keys().next().value;
        if (first !== undefined) entries.delete(first);
      }
    },
    remove(tripId: string, generation: number) {
      if (generation === getAccountGeneration()) invalidateTrip(tripId);
    },
    invalidate(event: LedgerOperationalSyncCompletion) {
      if (event.generation !== getAccountGeneration()) return;
      for (const tripId of event.journeyIds) {
        const entry = entries.get(tripId);
        if (!entry || entry.scope.accountId === event.accountId) invalidateTrip(tripId);
      }
    },
    clear() {
      entries.clear();
      versions.clear();
    },
  };
}

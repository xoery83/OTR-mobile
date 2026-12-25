import type { AccountRequestContext } from "@/data/auth/accountRequestContext";
import type { createTripJourneySnapshotReader } from "@/data/repositories/tripJourneySnapshotRepository";

type Read = Omit<NonNullable<Awaited<ReturnType<ReturnType<typeof createTripJourneySnapshotReader>["read"]>>>, "snapshot">;
const maxEntries = 8;

// Presentation only. Authority and action destinations always come from fresh repository reads.
export function createRetainedTripHomeSnapshots() {
  const entries = new Map<string, Read>();
  let generation: number | undefined;
  const key = (scope: AccountRequestContext) => JSON.stringify([scope.accountId, scope.tripId]);
  return {
    get(scope: AccountRequestContext) {
      return generation === scope.generation ? entries.get(key(scope)) ?? null : null;
    },
    retain(read: Read) {
      if (generation !== read.scope.generation) {
        entries.clear();
        generation = read.scope.generation;
      }
      const id = key(read.scope);
      entries.delete(id);
      entries.set(id, read);
      if (entries.size > maxEntries) {
        const oldest = entries.keys().next().value;
        if (oldest !== undefined) entries.delete(oldest);
      }
    },
    remove(scope: AccountRequestContext) {
      if (generation === scope.generation) entries.delete(key(scope));
    },
    invalidate(event: { accountId: string; generation: number; journeyIds: string[]; discoveryChanged?: boolean }) {
      if (event.generation !== generation) return;
      for (const [id, read] of entries) {
        if (read.scope.accountId === event.accountId &&
            (event.discoveryChanged || event.journeyIds.includes(read.scope.tripId))) entries.delete(id);
      }
    },
    clear() {
      entries.clear();
      generation = undefined;
    },
  };
}

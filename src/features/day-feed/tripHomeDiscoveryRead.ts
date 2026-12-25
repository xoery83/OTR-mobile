import { getAccountGeneration } from "@/data/auth/accountGeneration";
import { readLocalTripDiscoveryRepository } from "@/data/repositories/tripDiscoveryRepository";

type Discovery = Awaited<ReturnType<Awaited<ReturnType<typeof readLocalTripDiscoveryRepository>>["readMerged"]>>;
const pending = new Map<string, Promise<Discovery>>();

export function readTripHomeDiscovery(tripId: string, generation: number) {
  const key = JSON.stringify([generation, tripId]);
  const existing = pending.get(key);
  if (existing) return existing;
  const read = (async () => {
    try {
      const repository = await readLocalTripDiscoveryRepository();
      if (generation !== getAccountGeneration()) throw Error("TRIP_HOME_SCOPE_CHANGED");
      const result = await repository.readMerged(tripId);
      if (generation !== getAccountGeneration()) throw Error("TRIP_HOME_SCOPE_CHANGED");
      return result;
    } finally {
      pending.delete(key);
    }
  })();
  pending.set(key, read);
  return read;
}

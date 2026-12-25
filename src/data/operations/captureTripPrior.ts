import { ApiClientError } from "@/data/api/client";
import {
  readLocalTripDiscoveryRepository,
  refreshTripDiscoveryCache,
} from "@/data/repositories/tripDiscoveryRepository";
import { requireActiveUserId } from "@/data/auth/authRepository";
import {
  assertAccountRequestContext,
  type AccountScope,
} from "@/data/auth/accountRequestContext";
import { readLocalTripRepository } from "@/data/repositories/tripRepository";
import { isGeneralAccountCloudSyncEnabled } from "./transportMode";

// Readonly prior context is never a Trip association, admission or business-write grant.
export async function readCaptureTripPrior(tripId: string, scope: AccountScope) {
  await assertAccountRequestContext(scope, requireActiveUserId);
  const trip = await (await readLocalTripRepository()).getTrip(tripId);
  await assertAccountRequestContext(scope, requireActiveUserId);
  if (trip?.id === tripId) return { id: trip.id, name: trip.name };
  const cached = await (await readLocalTripDiscoveryRepository()).readMerged(tripId);
  await assertAccountRequestContext(scope, requireActiveUserId);
  const remote = cached.trips.find((item) => item.id === tripId);
  return remote ? { id: remote.id, name: remote.name } : null;
}

export async function listCaptureTripPriors(
  scope: AccountScope,
  options: { refresh?: boolean | "if-empty" } = {},
) {
  await assertAccountRequestContext(scope, requireActiveUserId);
  const read = async () => {
    // The shared catalog already merges local edits and excludes known revoked Trips.
    const cached = await (await readLocalTripDiscoveryRepository()).readMerged();
    await assertAccountRequestContext(scope, requireActiveUserId);
    return cached.trips.map(({ id, name, startDate, endDate, createdAt }) =>
      ({ id, name, startDate, endDate, createdAt }),
    );
  };
  if (
    options.refresh !== false &&
    (isGeneralAccountCloudSyncEnabled() ||
      process.env.EXPO_PUBLIC_OTR_UNIVERSAL_CONTINUOUS_ENABLED === "true")
  ) {
    if (options.refresh === "if-empty") {
      const cached = await read();
      if (cached.length) return cached;
    }
    try {
      await refreshTripDiscoveryCache(scope);
    } catch (error) {
      await assertAccountRequestContext(scope, requireActiveUserId);
      if (!(error instanceof ApiClientError &&
        (error.kind === "network" || error.kind === "timeout" || error.status === 503)))
        throw error;
    }
  }
  return read();
}

import { useEffect, useState, useSyncExternalStore } from "react";
import { parseTripPhotoCoverRef } from "@/domain/trip/tripCoverAssets";
import {
  getAccountGeneration,
  subscribeAccountGeneration,
} from "@/data/auth/accountGeneration";
import {
  readLocalTripPhotoRepository,
  type TripPhoto,
} from "@/data/repositories/tripPhotoRepository";

const pendingThumbnails = new Map<string, Promise<TripPhoto | null>>();
function readThumbnail(tripId: string, raw: string, generation: number) {
  const key = JSON.stringify([generation, tripId, raw]);
  const pending = pendingThumbnails.get(key);
  if (pending) return pending;
  const request = readLocalTripPhotoRepository().then((repository) =>
    generation === getAccountGeneration() ? repository.readSelectedTripCoverThumbnail(tripId, raw) : null,
  ).finally(() => pendingThumbnails.delete(key));
  pendingThumbnails.set(key, request);
  return request;
}

export function warmTripCoverThumbnails(
  trips: readonly { id: string; selectedCoverAssetIdRaw?: string | null }[],
  generation: number,
) {
  if (generation !== getAccountGeneration()) return;
  const covers = trips.flatMap(({ id, selectedCoverAssetIdRaw }) =>
    selectedCoverAssetIdRaw && parseTripPhotoCoverRef(selectedCoverAssetIdRaw)
      ? [{ id, raw: selectedCoverAssetIdRaw }] : [],
  );
  for (const { id, raw } of covers.slice(0, 3))
    void readThumbnail(id, raw, generation).catch(() => undefined);
}

export function useTripCoverPhoto(
  tripId?: string,
  raw?: string | null,
  enabled = true,
  compact = false,
) {
  const generation = useSyncExternalStore(
    subscribeAccountGeneration,
    getAccountGeneration,
  );
  const requested = enabled && parseTripPhotoCoverRef(raw) !== null;
  const key = JSON.stringify([generation, tripId, raw, compact]);
  const [read, setRead] = useState<{ key: string; photo: TripPhoto | null } | null>(null);
  useEffect(() => {
    let alive = true;
    if (requested && tripId) {
      void (async () => {
        try {
          const photo = compact && raw
            ? await readThumbnail(tripId, raw, generation)
            : await (async () => {
              const repository = await readLocalTripPhotoRepository();
              return alive && generation === getAccountGeneration()
                ? repository.readSelectedTripCoverPhoto(tripId, raw)
                : null;
            })();
          if (alive && generation === getAccountGeneration()) setRead({ key, photo });
        } catch {
          if (alive && generation === getAccountGeneration())
            setRead({ key, photo: null });
        }
      })();
    }
    return () => {
      alive = false;
    };
  }, [key, generation, requested, tripId, raw, compact]);
  const current = read?.key === key && generation === getAccountGeneration() ? read : null;
  return {
    requested,
    settled: !requested || !tripId || current !== null,
    photo: requested ? current?.photo ?? null : null,
  };
}

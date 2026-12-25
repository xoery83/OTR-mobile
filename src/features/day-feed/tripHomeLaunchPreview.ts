import type { ImageSourcePropType } from "react-native";
import type { TripCoverAssetId } from "@/domain/trip/tripCoverAssets";
import { getAccountGeneration } from "@/data/auth/accountGeneration";

export type TripHomeLaunchPreview = {
  tripId: string;
  generation: number;
  title: string;
  metadata: readonly string[];
  cover?: ImageSourcePropType;
  coverAssetId?: TripCoverAssetId;
};

let pending: { preview: TripHomeLaunchPreview; expires: number } | undefined;

// The transition can reuse what the tapped card already displayed. It never
// supplies Trip authorization or the resolved workspace's business data.
export function stageTripHomeLaunchPreview(preview: TripHomeLaunchPreview) {
  if (preview.generation === getAccountGeneration())
    pending = { preview, expires: performance.now() + 5000 };
}

export function readTripHomeLaunchPreview(tripId: string | null, generation: number) {
  if (!pending || pending.expires < performance.now()) return undefined;
  const { preview } = pending;
  return preview.tripId === tripId && preview.generation === generation &&
    generation === getAccountGeneration() ? preview : undefined;
}

export function clearTripHomeLaunchPreview(preview: TripHomeLaunchPreview) {
  if (pending?.preview === preview) pending = undefined;
}

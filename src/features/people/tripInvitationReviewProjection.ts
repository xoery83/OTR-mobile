import { getAccountGeneration, subscribeAccountGeneration } from "@/data/auth/accountGeneration";
import type { AccountRequestContext } from "@/data/auth/accountRequestContext";

import type { TripInvitationReview as Review } from "@/data/repositories/tripInvitationReviewIndex";
const empty: readonly Review[] = [];
const snapshots = new Map<string, { version: number; rows: readonly Review[] }>();
const listeners = new Set<() => void>();
const key = ({ accountId, tripId, generation }: AccountRequestContext) => JSON.stringify([accountId, tripId, generation]);
const publish = () => listeners.forEach(listener => listener());

subscribeAccountGeneration(() => {
  snapshots.clear();
  publish();
});

export function subscribeTripInvitationReviews(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function readTripInvitationReviews(context: AccountRequestContext | undefined) {
  return context?.generation === getAccountGeneration() ? snapshots.get(key(context))?.rows ?? empty : empty;
}

export function tripInvitationReviewVersion(context: AccountRequestContext) {
  return snapshots.get(key(context))?.version ?? 0;
}

export function publishTripInvitationReviews(context: AccountRequestContext, version: number, rows: readonly Review[]) {
  if (context.generation !== getAccountGeneration() || tripInvitationReviewVersion(context) !== version) return;
  const at = key(context);
  const previous = snapshots.get(at)?.rows ?? empty;
  const changed = previous.length !== rows.length || previous.some((old, i) =>
    old.requestId !== rows[i]?.requestId || old.expiresAt !== rows[i]?.expiresAt);
  snapshots.set(at, { version: version + 1, rows: changed ? rows : previous });
  if (changed) publish();
}

async function cache() {
  const [{ openDatabase }, { requireAdoptedUserId }, { createTripInvitationReviewCache }] = await Promise.all([
    import("@/data/db/database"),
    import("@/data/auth/authRepository"),
    import("@/data/repositories/tripInvitationReviewCache"),
  ]);
  return createTripInvitationReviewCache(await openDatabase(), requireAdoptedUserId);
}

export async function hydrateTripInvitationReviews(context: AccountRequestContext, current: () => boolean) {
  const at = key(context);
  // An observed projection (including an empty one) takes precedence over an older disk read.
  if (snapshots.has(at)) return;
  const rows = await (await cache()).read(context);
  if (!current() || context.generation !== getAccountGeneration() || snapshots.has(at)) return;
  snapshots.set(at, { version: 0, rows });
  if (rows.length) publish();
}

export async function replaceTripInvitationReviews(
  context: AccountRequestContext, version: number, rows: readonly Review[], current: () => boolean,
) {
  const valid = () => current() && tripInvitationReviewVersion(context) === version &&
    context.generation === getAccountGeneration();
  if (!valid()) return;
  const applied = await (await cache()).replace(context, rows, valid);
  if (applied && valid()) publishTripInvitationReviews(context, version, applied);
}

export function invalidateTripInvitationReview(context: AccountRequestContext, requestId: string) {
  if (context.generation !== getAccountGeneration()) return;
  const at = key(context), prior = snapshots.get(at);
  const previous = prior?.rows ?? empty;
  const changed = previous.some(row => row.requestId === requestId);
  snapshots.set(at, { version: (prior?.version ?? 0) + 1, rows: changed ? previous.filter(row => row.requestId !== requestId) : previous });
  if (changed) publish();
  void cache().then(store => store.remove(context, requestId)).catch(() => {});
}

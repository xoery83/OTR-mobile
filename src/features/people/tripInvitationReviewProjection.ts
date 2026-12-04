import { getAccountGeneration, subscribeAccountGeneration } from "@/data/auth/accountGeneration";
import type { AccountRequestContext } from "@/data/auth/accountRequestContext";

type Review = Readonly<{ requestId: string; expiresAt: number }>;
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

export function invalidateTripInvitationReview(context: AccountRequestContext, requestId: string) {
  if (context.generation !== getAccountGeneration()) return;
  const at = key(context), prior = snapshots.get(at);
  const previous = prior?.rows ?? empty;
  const changed = previous.some(row => row.requestId === requestId);
  snapshots.set(at, { version: (prior?.version ?? 0) + 1, rows: changed ? previous.filter(row => row.requestId !== requestId) : previous });
  if (changed) publish();
}

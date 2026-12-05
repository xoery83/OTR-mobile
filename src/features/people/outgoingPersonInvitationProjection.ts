import { getAccountGeneration, subscribeAccountGeneration } from "@/data/auth/accountGeneration";
import type { AccountRequestContext } from "@/data/auth/accountRequestContext";
import type { OutgoingPersonInvite } from "./useOutgoingPersonInvitations";

const snapshots = new Map<string, readonly OutgoingPersonInvite[]>();
const listeners = new Set<() => void>();
const key = ({ accountId, tripId, generation }: AccountRequestContext) => JSON.stringify([accountId, tripId, generation]);
const notify = () => listeners.forEach(listener => listener());

subscribeAccountGeneration(() => {
  snapshots.clear();
  notify();
});

export function subscribeOutgoingPersonInvitations(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function readObservedOutgoingPersonInvitations(scope?: AccountRequestContext) {
  return scope?.generation === getAccountGeneration() ? snapshots.get(key(scope)) : undefined;
}

export function publishObservedOutgoingPersonInvitations(
  scope: AccountRequestContext,
  rows: readonly OutgoingPersonInvite[] | undefined,
) {
  if (scope.generation !== getAccountGeneration()) return;
  if (rows) snapshots.set(key(scope), rows);
  else snapshots.delete(key(scope));
  notify();
}

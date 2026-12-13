import { getAccountGeneration, subscribeAccountGeneration } from "@/data/auth/accountGeneration";
import type { AccountRequestContext } from "@/data/auth/accountRequestContext";
import type { OutgoingPersonInvite } from "./useOutgoingPersonInvitations";

const snapshots = new Map<string, readonly OutgoingPersonInvite[]>();
const listeners = new Set<() => void>();
const loading = new Map<string, symbol>();
const key = ({ accountId, tripId, generation }: AccountRequestContext) => JSON.stringify([accountId, tripId, generation]);
const notify = () => listeners.forEach(listener => listener());

subscribeAccountGeneration(() => {
  snapshots.clear();
  loading.clear();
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
  const at = key(scope);
  loading.delete(at);
  if (rows) snapshots.set(at, rows);
  else snapshots.delete(at);
  notify();
}

export async function hydrateOutgoingPersonInvitations(
  scope: AccountRequestContext,
  isCurrent: () => boolean,
  force = false,
) {
  const at = key(scope);
  if (!isCurrent() || scope.generation !== getAccountGeneration() || (!force && snapshots.has(at))) return;
  const request = Symbol();
  loading.set(at, request);
  try {
    const { readNativeDirectedInvitePorts } = await import("@/data/auth/authRepository");
    const { reader } = await readNativeDirectedInvitePorts();
    const valid = () => isCurrent() && scope.generation === getAccountGeneration() && loading.get(at) === request;
    if (!valid()) return;
    const snapshot = await reader.outgoing(scope);
    if (valid()) publishObservedOutgoingPersonInvitations(scope, snapshot.invitations);
  } finally {
    if (loading.get(at) === request) loading.delete(at);
  }
}

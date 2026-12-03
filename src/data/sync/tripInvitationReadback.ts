import { ApiClientError } from "@/data/api/client";
import type { AccountRequestContext } from "@/data/auth/accountRequestContext";
import type { createGeneralInviteRepository } from "@/data/repositories/generalInviteRepository";
import type { createTripInvitationSharingCache } from "@/data/repositories/tripInvitationSharingCache";

type Cache = ReturnType<typeof createTripInvitationSharingCache>;
type FetchCurrent = ReturnType<typeof createGeneralInviteRepository>["current"];
type Availability = "AVAILABLE" | "UNSUPPORTED" | "FORBIDDEN" | "UNAVAILABLE";
const active = new Map<string, Promise<Availability>>();
const listeners = new Map<string, Set<() => void>>();
const scopeKey = ({ accountId, tripId, generation }: AccountRequestContext) => `${generation}:${accountId}:${tripId}`;

export function notifyTripInvitationReadback(scope: AccountRequestContext) {
  listeners.get(scopeKey(scope))?.forEach(handler => handler());
}

export function subscribeTripInvitation(scope: AccountRequestContext, onChange: () => void) {
  const key = scopeKey(scope);
  const handlers = listeners.get(key) ?? new Set();
  handlers.add(onChange);
  listeners.set(key, handlers);
  return () => {
    handlers.delete(onChange);
    if (!handlers.size) listeners.delete(key);
  };
}

export function refreshTripInvitation(
  cache: Cache,
  fetchCurrent: FetchCurrent,
  scope: AccountRequestContext,
  afterExistingRead = false,
): Promise<Availability> {
  const key = scopeKey(scope);
  const alreadyRefreshing = active.get(key);
  if (alreadyRefreshing) {
    return afterExistingRead
      ? alreadyRefreshing.then(() => refreshTripInvitation(cache, fetchCurrent, scope))
      : alreadyRefreshing;
  }
  const notify = () => notifyTripInvitationReadback(scope);
  const refresh = async (): Promise<Availability> => {
    try {
      const value = await fetchCurrent(scope);
      if (value && await cache.apply(scope, value)) notify();
      return "AVAILABLE";
    } catch (error) {
      if (!(error instanceof ApiClientError)) return "UNAVAILABLE";
      if (error.status === 405) return "UNSUPPORTED";
      if (error.status === 403) {
        try { await cache.invalidate(scope); notify(); }
        catch { return "UNAVAILABLE"; }
        return "FORBIDDEN";
      }
      return "UNAVAILABLE";
    }
  };
  const flight = refresh().finally(() => active.delete(key));
  active.set(key, flight);
  return flight;
}

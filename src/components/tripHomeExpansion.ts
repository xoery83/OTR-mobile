const listeners = new Set<(tripId: string) => void>();

export function subscribeTripHomeExpansion(listener: (tripId: string) => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function expandTripHome(tripId: string) {
  for (const listener of listeners) listener(tripId);
}

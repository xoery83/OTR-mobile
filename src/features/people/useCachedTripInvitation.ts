import { useEffect, useState, useSyncExternalStore } from "react";
import { getAccountGeneration, subscribeAccountGeneration } from "@/data/auth/accountGeneration";
import { captureAccountRequestContext } from "@/data/auth/accountRequestContext";
import { requireAdoptedUserId } from "@/data/auth/authRepository";
import { readInitializedDatabase } from "@/data/db/database";
import { createTripInvitationSharingCache } from "@/data/repositories/tripInvitationSharingCache";
import { subscribeTripInvitation } from "@/data/sync/tripInvitationReadback";

export function useCachedTripInvitation(tripId: string | undefined) {
  const generation = useSyncExternalStore(subscribeAccountGeneration, getAccountGeneration, getAccountGeneration);
  const [open, setOpen] = useState<{ tripId: string; generation: number } | null>(null);

  useEffect(() => {
    if (!tripId) return;
    let active = true;
    let refresh = 0;
    let unsubscribe: (() => void) | undefined;
    let expiryTimer: ReturnType<typeof setTimeout> | undefined;
    void (async () => {
      const context = await captureAccountRequestContext(tripId, requireAdoptedUserId);
      const cache = createTripInvitationSharingCache(await readInitializedDatabase(), requireAdoptedUserId);
      if (!active || context.generation !== generation) return;
      const update = () => {
        const ticket = ++refresh;
        void cache.read(context).then(row => {
          if (!active || ticket !== refresh) return;
          clearTimeout(expiryTimer);
          setOpen(row?.status === "OPEN" && row.url ? { tripId, generation } : null);
          if (row?.status === "OPEN" && row.expiresAt !== null)
            expiryTimer = setTimeout(update, Math.max(1, Math.min(Date.parse(row.expiresAt) - Date.now(), 2_147_483_647)));
        }).catch(() => { if (active && ticket === refresh) setOpen(null); });
      };
      unsubscribe = subscribeTripInvitation(context, update);
      update();
    })().catch(() => { if (active) setOpen(null); });
    return () => {
      active = false;
      unsubscribe?.();
      clearTimeout(expiryTimer);
    };
  }, [generation, tripId]);

  return !!open && open.tripId === tripId && open.generation === generation;
}

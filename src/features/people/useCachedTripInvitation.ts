import { useEffect, useState, useSyncExternalStore } from "react";
import { getAccountGeneration, subscribeAccountGeneration } from "@/data/auth/accountGeneration";
import { captureAccountRequestContext } from "@/data/auth/accountRequestContext";
import { readNativeDirectedInvitePorts, requireAdoptedUserId } from "@/data/auth/authRepository";
import { readInitializedDatabase } from "@/data/db/database";
import { createTripInvitationSharingCache } from "@/data/repositories/tripInvitationSharingCache";
import { subscribeTripInvitation } from "@/data/sync/tripInvitationReadback";
import { shareableGeneralInviteReceipt } from "@/domain/auth/generalInviteContracts";

export function useCachedTripInvitation(tripId: string | undefined) {
  return Boolean(useCachedTripInvitationState(tripId));
}

export function useCachedTripInvitationState(tripId: string | undefined, readIssueTime = false) {
  const generation = useSyncExternalStore(subscribeAccountGeneration, getAccountGeneration, getAccountGeneration);
  const [open, setOpen] = useState<{ tripId: string; generation: number; issuedAt?: number } | null>(null);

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
        void cache.read(context).then(async row => {
          if (!active || ticket !== refresh) return;
          clearTimeout(expiryTimer);
          setOpen(row?.status === "OPEN" && row.url ? { tripId, generation } : null);
          if (row?.status === "OPEN" && row.expiresAt !== null)
            expiryTimer = setTimeout(update, Math.max(1, Math.min(Date.parse(row.expiresAt) - Date.now(), 2_147_483_647)));
          if (!readIssueTime || row?.status !== "OPEN" || !row.url) return;
          try {
            const { attempts } = await readNativeDirectedInvitePorts();
            const saved = await attempts.readGeneralInvite(context, row.issueOperationId);
            const receipt = shareableGeneralInviteReceipt(saved?.receipt ?? null);
            if (!receipt || receipt.actorAccountId !== context.accountId || receipt.tripId !== tripId ||
                receipt.inviteId !== row.inviteId || receipt.operationId !== row.issueOperationId) return;
            const current = await cache.read(context);
            if (!active || ticket !== refresh || generation !== getAccountGeneration() ||
                current?.status !== "OPEN" || !current.url || current.inviteId !== row.inviteId ||
                current.issueOperationId !== row.issueOperationId) return;
            setOpen({ tripId, generation, issuedAt: Date.parse(receipt.acceptedAt) });
          } catch { /* The invitation remains available without a verified issue time. */ }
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
  }, [generation, readIssueTime, tripId]);

  return open && open.tripId === tripId && open.generation === generation ? open : null;
}

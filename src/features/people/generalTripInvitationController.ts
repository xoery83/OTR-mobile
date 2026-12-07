import type { AccountRequestContext } from "@/data/auth/accountRequestContext";
import { isRetryableGeneralInviteDeliveryError, type createGeneralInviteRepository } from "@/data/repositories/generalInviteRepository";
import type { createMemberClaimAttemptRepository } from "@/data/repositories/memberClaimAttemptRepository";
import { shareableGeneralInviteReceipt, type GeneralInviteCommand } from "@/domain/auth/generalInviteContracts";
import { compactDevTripInvitationUrl, isDevTripInvitationEnvironment, shareTripInvitationUrl } from "@/domain/trip/tripInvitationLink";
import { createUuid } from "@/domain/localId";
import type { createTripInvitationSharingCache } from "@/data/repositories/tripInvitationSharingCache";
import { createPeopleFlowView } from "./directedInviteControllers";

type Attempts = Pick<ReturnType<typeof createMemberClaimAttemptRepository>,
  "readGeneralInvite" | "executeGeneralInviteOnce" | "recoverGeneralInvite" | "clearResolvedGeneralInvite">;
type ShareIdentity = { inviteId: string; issueOperationId: string };
function sharePresentation(url: string) {
  return process.env.EXPO_PUBLIC_OTR_DEV_COMPACT_INVITATION_LINKS === "1" &&
    isDevTripInvitationEnvironment(process.env.EXPO_PUBLIC_OTR_API_BASE_URL, process.env.EXPO_PUBLIC_OTR_SYNC_TRANSPORT)
    ? compactDevTripInvitationUrl(url) : url;
}
type PresentLink = (url: string, expiresAt: string | null, identity?: ShareIdentity) => Promise<unknown>;
type Shareable = NonNullable<ReturnType<typeof shareableGeneralInviteReceipt>>;
type Phase = "LOADING" | "EMPTY" | "BUSY" | "MANAGE" | "READY" | "UNKNOWN" | "OTHER_ORIGINAL" | "UNAVAILABLE";
type StableSnapshot = Awaited<ReturnType<ReturnType<typeof createTripInvitationSharingCache>["read"]>>;
type StablePort = Readonly<{
  read(): Promise<StableSnapshot>;
  markAcceptedForRefresh(inviteId: string, issueOperationId: string, predecessor: string | null, closed: boolean): Promise<void>;
  refresh(afterExistingRead?: boolean): Promise<"AVAILABLE" | "UNSUPPORTED" | "FORBIDDEN" | "UNAVAILABLE">;
  subscribe(callback: () => void): () => void;
}>;
type Ports = Readonly<{
  account(): Promise<string>;
  attempts: Attempts;
  stable?: StablePort;
  delivery: ReturnType<typeof createGeneralInviteRepository>["delivery"];
}>;

export function createGeneralTripInvitationController(context: AccountRequestContext, ports: Ports) {
  const model = createPeopleFlowView<{ phase: Phase; inviteId: string | null; expiresAt: string | null; cacheGeneration: number; cached: boolean; shareFailed: boolean }>(
    context, ports.account, { phase: "LOADING", inviteId: null, expiresAt: null, cacheGeneration: 0, cached: false, shareFailed: false },
  );
  context = model.context;
  let running = false;
  let refreshPending = false;
  let stableReadGeneration = 0;
  let ready: { receipt: Shareable; operationId: string } | null = null;
  let stableSnapshot: StableSnapshot = null;
  let stableAvailability: Awaited<ReturnType<StablePort["refresh"]>> | undefined;

  async function retainStableAcceptance(original: GeneralInviteCommand, receipt: NonNullable<Awaited<ReturnType<Attempts["readGeneralInvite"]>>>["receipt"]) {
    if (!receipt || !ports.stable) return null;
    const shareable = shareableGeneralInviteReceipt(receipt);
    await ports.stable.markAcceptedForRefresh(
      shareable?.inviteId ?? receipt.inviteId, shareable?.operationId ?? receipt.operationId,
      "kind" in original ? original.inviteId : original.expectedInviteId ?? null,
      receipt.outcome === "GENERAL_INVITE_CLOSED",
    );
    return shareable;

  }

  async function refreshStable(afterExistingRead = false) {
    if (!ports.stable) return;
    const answer = await ports.stable.refresh(afterExistingRead);
    await model.guard();
    if (answer !== "UNAVAILABLE" || stableAvailability === undefined) stableAvailability = answer;
  }
  function installStablePresentation() {
    model.update({
      phase: stableSnapshot?.status === "OPEN" ? (stableSnapshot.url ? "READY" : "MANAGE") : "EMPTY",
      inviteId: stableSnapshot?.inviteId ?? null,
      expiresAt: stableSnapshot?.expiresAt ?? null,
      cached: stableSnapshot?.status === "OPEN" && stableSnapshot.url !== null,
    });
  }
  const unsubscribeStable = ports.stable?.subscribe(() => {
    model.update({ cacheGeneration: model.getSnapshot().cacheGeneration + 1 });
    if (running) refreshPending = true;
    else void run(restore, false);
  });

  async function restore(presentingOperationId?: string) {
    const saved = await ports.attempts.readGeneralInvite(context);
    await model.guard();
    const cacheGeneration = model.getSnapshot().cacheGeneration;
    if (saved?.original.lifetime === "TRIP" && saved.receipt && stableAvailability !== "FORBIDDEN")
      await retainStableAcceptance(saved.original, saved.receipt);
    const fresh = await ports.stable?.read() ?? null;
    await model.guard();
    if (cacheGeneration !== model.getSnapshot().cacheGeneration) return;
    ready = null;
    stableSnapshot = fresh;
    stableReadGeneration = cacheGeneration;
    if ((!saved || saved.receipt) && (stableSnapshot || saved?.original.lifetime === "TRIP")) {
      if (saved?.receipt) {
        await ports.attempts.clearResolvedGeneralInvite(context, saved.original.operationId);
        await model.guard();
      }
      const latest = saved?.receipt && shareableGeneralInviteReceipt(saved.receipt);
      const superseded = saved?.original.lifetime === "TRIP" && stableSnapshot?.status === "OPEN" &&
        ((saved.receipt?.outcome === "GENERAL_INVITE_CLOSED" && saved.receipt.inviteId === stableSnapshot.inviteId) ||
          (saved.receipt?.outcome === "GENERAL_INVITE_ROTATED" && saved.receipt.inviteId === stableSnapshot.inviteId) ||
          (latest && latest.inviteId === stableSnapshot.inviteId && latest.operationId !== stableSnapshot.issueOperationId));
      if (stableSnapshot && !superseded) installStablePresentation();
      else model.update({ phase: "UNAVAILABLE", inviteId: null, expiresAt: null, cached: false });
      return;
    }
    if (!saved) {
      const phase = !ports.stable || stableAvailability === "AVAILABLE" || stableAvailability === "UNSUPPORTED"
        ? "EMPTY" : stableAvailability === undefined ? "LOADING" : "UNAVAILABLE";
      model.update({ phase, inviteId: null, expiresAt: null, cached: false });
    } else if (saved.receipt) {
      await ports.attempts.clearResolvedGeneralInvite(context, saved.original.operationId);
      await model.guard();
      const receipt = shareableGeneralInviteReceipt(saved.receipt);
      if (!receipt || Date.parse(receipt.expiresAt) <= Date.now()) {
        model.update({ phase: "EMPTY", inviteId: null, expiresAt: null, cached: false });
      } else {
        ready = { receipt, operationId: saved.original.operationId };
        model.update({
          phase: presentingOperationId === saved.original.operationId ? "BUSY" : "READY",
          inviteId: receipt.inviteId,
          expiresAt: receipt.expiresAt,
          cached: false,
        });
      }
    } else if (saved.rejection && saved.rejectionSource === "INITIAL_EXECUTION") {
      await ports.attempts.clearResolvedGeneralInvite(context, saved.original.operationId);
      await model.guard();
      model.update({ phase: "UNAVAILABLE", inviteId: null, expiresAt: null, cached: false });
    } else {
      model.update({ phase: "UNKNOWN", inviteId: null, expiresAt: null, cached: false });
    }
  }

  async function run(action: () => Promise<void>, showBusy = true) {
    if (running) return;
    running = true;
    try {
      await model.guard();
      if (showBusy) model.update({ phase: "BUSY", shareFailed: false });
      await action();
    } catch (error) {
      const phase = error instanceof Error && error.message === "MEMBER_CLAIM_RECOVER_ORIGINAL_REQUIRED"
        ? "OTHER_ORIGINAL" : "UNAVAILABLE";
      await model.fail({ phase, inviteId: null, expiresAt: null, cached: false });
    } finally {
      running = false;
      if (refreshPending) {
        refreshPending = false;
        void run(restore, false);
      }
    }
  }

  async function presentLink(receipt: Shareable, isCurrent: () => boolean, openShareSheet: PresentLink) {
    let shareFailed = false;
    if (isCurrent()) {
      const delivery = await ports.delivery(context, {
        operationId: receipt.operationId, expiresAt: receipt.expiresAt, maxUses: receipt.maxUses,
      }, receipt).catch((error: unknown) => {
        if (!isRetryableGeneralInviteDeliveryError(error)) throw error;
        shareFailed = true;
        return null;
      });
      await model.guard();
      if (delivery && isCurrent() && Date.parse(delivery.expiresAt) > Date.now()) {
        const url = shareTripInvitationUrl({
          tripId: delivery.tripId, inviteId: delivery.inviteId, token: delivery.token,
        }, process.env.EXPO_PUBLIC_OTR_API_BASE_URL, process.env.EXPO_PUBLIC_OTR_SYNC_TRANSPORT);
        try { await openShareSheet(sharePresentation(url), delivery.expiresAt); }
        catch { shareFailed = true; }
      }
    }
    await restore();
    if (shareFailed && ready?.receipt.operationId === receipt.operationId) model.update({ shareFailed: true });
  }

  async function presentCachedLink(isCurrent: () => boolean, present: PresentLink) {
    const cacheGeneration = model.getSnapshot().cacheGeneration;
    const local = await ports.stable?.read();
    await model.guard();
    if (local?.status === "OPEN" && local.url && isCurrent() &&
        cacheGeneration === model.getSnapshot().cacheGeneration &&
        (local.expiresAt === null || Date.parse(local.expiresAt) > Date.now()))
      await present(sharePresentation(local.url), local.expiresAt, {
        inviteId: local.inviteId, issueOperationId: local.issueOperationId,
      });
  }

  async function dispatch(original: GeneralInviteCommand, isCurrent: () => boolean,
    openShareSheet?: PresentLink) {
    if (!isCurrent()) { await restore(); return; }
    try {
      await ports.attempts.executeGeneralInviteOnce(context, original);
    } catch (error) {
      if (error instanceof Error && error.message === "MEMBER_CLAIM_RECOVER_ORIGINAL_REQUIRED") throw error;
      // A lost response can still leave the exact operation retained.
      await restore();
      if (model.getSnapshot().phase === "EMPTY" || model.getSnapshot().phase === "READY") throw error;
      return;
    }
    if (original.lifetime === "TRIP" && ports.stable) {
      await model.guard();
      const settled = await ports.attempts.readGeneralInvite(context);
      let acceptedInvite: Shareable | null = null;
      if (settled?.receipt && settled.original.operationId === original.operationId) {
        acceptedInvite = await retainStableAcceptance(original, settled.receipt);
        await ports.attempts.clearResolvedGeneralInvite(context, original.operationId);
        await refreshStable(true);
      }
      await restore();
      if (openShareSheet && stableSnapshot?.status === "OPEN" && stableSnapshot.url &&
          isCurrent() && model.getSnapshot().phase === "READY" &&
          stableReadGeneration === model.getSnapshot().cacheGeneration &&
          (stableSnapshot.expiresAt === null || Date.parse(stableSnapshot.expiresAt) > Date.now()) &&
          acceptedInvite?.inviteId === stableSnapshot.inviteId && acceptedInvite.operationId === stableSnapshot.issueOperationId)
        await openShareSheet(sharePresentation(stableSnapshot.url), stableSnapshot.expiresAt, {
          inviteId: stableSnapshot.inviteId, issueOperationId: stableSnapshot.issueOperationId,
        });
      return;
    }
    await model.guard();
    await restore(openShareSheet ? original.operationId : undefined);
    const issued = ready;
    if (openShareSheet && issued?.operationId === original.operationId) {
      await presentLink(issued.receipt, isCurrent, openShareSheet);
    }
  }

  return {
    context, getSnapshot: model.getSnapshot, subscribe: model.subscribe,
    dispose() { unsubscribeStable?.(); model.dispose(); },
    readCached: () => run(restore, false),
    async load() {
      await run(restore);
      if (!ports.stable) return;
      try {
        await refreshStable();
        await run(restore, false);
      } catch { /* Keep the last valid snapshot when syncing is unavailable. */ }
    },
    issueAndShare(isCurrent: () => boolean, openShareSheet: PresentLink) {
      if (model.getSnapshot().phase !== "EMPTY") return;
      const stable = stableAvailability === "AVAILABLE" || stableSnapshot !== null;
      return run(() => dispatch({
        operationId: createUuid(), expiresAt: null, maxUses: null,
        ...(stable ? { lifetime: "TRIP", expectedInviteId: stableSnapshot?.inviteId ?? null } as const : {}),
      }, isCurrent, openShareSheet));
    },
    close(isCurrent: () => boolean) {
      const saved = ready;
      const inviteId = stableSnapshot?.inviteId ?? saved?.receipt.inviteId;
      const { phase } = model.getSnapshot();
      if ((phase !== "READY" && phase !== "MANAGE") || !inviteId) return;
      return run(() => dispatch({ operationId: createUuid(), kind: "CLOSE", inviteId,
        ...(stableSnapshot ? { lifetime: "TRIP" } as const : {}) }, isCurrent));
    },
    rotate(isCurrent: () => boolean, openShareSheet: PresentLink) {
      const saved = ready;
      const inviteId = stableSnapshot?.inviteId ?? saved?.receipt.inviteId;
      const { phase } = model.getSnapshot();
      if ((phase !== "READY" && phase !== "MANAGE") || !inviteId) return;
      return run(() => dispatch({ operationId: createUuid(), kind: "ROTATE", inviteId,
        ...(stableSnapshot ? { lifetime: "TRIP" } as const : {}),
        expiresAt: null, maxUses: stableSnapshot ? stableSnapshot.maxUses : saved?.receipt.maxUses ?? null }, isCurrent, openShareSheet));
    },
    checkOriginal(isCurrent: () => boolean) {
      if (model.getSnapshot().phase !== "UNKNOWN") return;
      return run(async () => {
        if (!isCurrent()) { await restore(); return; }
        try { await ports.attempts.recoverGeneralInvite(context); }
        catch { /* Preserve the original after an indeterminate read. */ }
        await model.guard();
        const saved = await ports.attempts.readGeneralInvite(context);
        if (saved?.original.lifetime === "TRIP" && saved.receipt) {
          await retainStableAcceptance(saved.original, saved.receipt);
          await refreshStable(true);
        }
        await restore();
      });
    },
    previewCached(isCurrent: () => boolean, show: PresentLink) {
      const canShow = () => {
        const current = model.getSnapshot();
        return current.phase === "READY" && current.cached && isCurrent();
      };
      if (canShow()) void presentCachedLink(canShow, show).catch(() => { /* Sheet or Account changed. */ });
    },
    share(isCurrent: () => boolean, openShareSheet: PresentLink) {
      if (model.getSnapshot().phase !== "READY") return;
      if (stableSnapshot && ports.stable) {
        return run(async () => {
          try {
            await presentCachedLink(isCurrent, openShareSheet);
          } finally {
            await restore();
          }
        });
      }
      const saved = ready;
      if (!saved?.receipt) return;
      return run(() => presentLink(saved.receipt, isCurrent, openShareSheet));
    },
  };
}

export async function copyGeneralTripInvitation(
  invitation: ReturnType<typeof createGeneralTripInvitationController>,
  isCurrent: () => boolean,
  write: (url: string) => void,
) {
  if (!isCurrent()) return false;
  await invitation.load();
  if (!isCurrent()) return false;
  let copied = false;
  const present: PresentLink = async (url, expiresAt) => {
    if (!isCurrent() || (expiresAt !== null && Date.parse(expiresAt) <= Date.now())) return;
    write(url);
    copied = true;
  };
  const { phase } = invitation.getSnapshot();
  if (phase === "READY") await invitation.share(isCurrent, present);
  else if (phase === "EMPTY") await invitation.issueAndShare(isCurrent, present);
  return copied;
}

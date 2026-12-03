import type { AccountRequestContext } from "@/data/auth/accountRequestContext";
import { isRetryableGeneralInviteDeliveryError, type createGeneralInviteRepository } from "@/data/repositories/generalInviteRepository";
import type { createMemberClaimAttemptRepository } from "@/data/repositories/memberClaimAttemptRepository";
import { shareableGeneralInviteReceipt, type GeneralInviteCommand } from "@/domain/auth/generalInviteContracts";
import { shareTripInvitationUrl } from "@/domain/trip/tripInvitationLink";
import { createUuid } from "@/domain/localId";
import { createPeopleFlowView } from "./directedInviteControllers";

type Attempts = Pick<ReturnType<typeof createMemberClaimAttemptRepository>,
  "readGeneralInvite" | "executeGeneralInviteOnce" | "recoverGeneralInvite" | "clearResolvedGeneralInvite">;
type PresentLink = (url: string, expiresAt: string) => Promise<unknown>;
type Shareable = NonNullable<ReturnType<typeof shareableGeneralInviteReceipt>>;
type Phase = "LOADING" | "EMPTY" | "BUSY" | "READY" | "UNKNOWN" | "OTHER_ORIGINAL" | "UNAVAILABLE";
type Ports = Readonly<{
  account(): Promise<string>;
  attempts: Attempts;
  delivery: ReturnType<typeof createGeneralInviteRepository>["delivery"];
}>;

export function createGeneralTripInvitationController(context: AccountRequestContext, ports: Ports) {
  const model = createPeopleFlowView<{ phase: Phase; inviteId: string | null; expiresAt: string | null; shareFailed: boolean }>(
    context, ports.account, { phase: "LOADING", inviteId: null, expiresAt: null, shareFailed: false },
  );
  context = model.context;
  let running = false;
  let ready: { receipt: Shareable; operationId: string } | null = null;

  async function restore(presentingOperationId?: string) {
    const saved = await ports.attempts.readGeneralInvite(context);
    await model.guard();
    ready = null;
    if (!saved) {
      model.update({ phase: "EMPTY", inviteId: null, expiresAt: null });
    } else if (saved.receipt) {
      await ports.attempts.clearResolvedGeneralInvite(context, saved.original.operationId);
      await model.guard();
      const receipt = shareableGeneralInviteReceipt(saved.receipt);
      if (!receipt || Date.parse(receipt.expiresAt) <= Date.now()) {
        model.update({ phase: "EMPTY", inviteId: null, expiresAt: null });
      } else {
        ready = { receipt, operationId: saved.original.operationId };
        model.update({
          phase: presentingOperationId === saved.original.operationId ? "BUSY" : "READY",
          inviteId: receipt.inviteId,
          expiresAt: receipt.expiresAt,
        });
      }
    } else if (saved.rejection && saved.rejectionSource === "INITIAL_EXECUTION") {
      await ports.attempts.clearResolvedGeneralInvite(context, saved.original.operationId);
      await model.guard();
      model.update({ phase: "UNAVAILABLE", inviteId: null, expiresAt: null });
    } else {
      model.update({ phase: "UNKNOWN", inviteId: null, expiresAt: null });
    }
  }

  async function run(action: () => Promise<void>) {
    if (running) return;
    running = true;
    try {
      await model.guard();
      model.update({ phase: "BUSY", shareFailed: false });
      await action();
    } catch (error) {
      const phase = error instanceof Error && error.message === "MEMBER_CLAIM_RECOVER_ORIGINAL_REQUIRED"
        ? "OTHER_ORIGINAL" : "UNAVAILABLE";
      await model.fail({ phase, inviteId: null, expiresAt: null });
    } finally {
      running = false;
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
        try { await openShareSheet(url, delivery.expiresAt); }
        catch { shareFailed = true; }
      }
    }
    await restore();
    if (shareFailed && ready?.receipt.operationId === receipt.operationId) model.update({ shareFailed: true });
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
    await model.guard();
    await restore(openShareSheet ? original.operationId : undefined);
    const issued = ready;
    if (openShareSheet && issued?.operationId === original.operationId) {
      await presentLink(issued.receipt, isCurrent, openShareSheet);
    }
  }

  return {
    context, getSnapshot: model.getSnapshot, subscribe: model.subscribe, dispose: model.dispose,
    load: () => run(restore),
    issueAndShare(isCurrent: () => boolean, openShareSheet: PresentLink) {
      if (model.getSnapshot().phase !== "EMPTY") return;
      return run(() => dispatch({ operationId: createUuid(), expiresAt: null, maxUses: null }, isCurrent, openShareSheet));
    },
    close(isCurrent: () => boolean) {
      const saved = ready;
      if (model.getSnapshot().phase !== "READY" || !saved) return;
      return run(() => dispatch({ operationId: createUuid(), kind: "CLOSE", inviteId: saved.receipt.inviteId }, isCurrent));
    },
    rotate(isCurrent: () => boolean, openShareSheet: PresentLink) {
      const saved = ready;
      if (model.getSnapshot().phase !== "READY" || !saved) return;
      return run(() => dispatch({ operationId: createUuid(), kind: "ROTATE", inviteId: saved.receipt.inviteId,
        expiresAt: null, maxUses: saved.receipt.maxUses }, isCurrent, openShareSheet));
    },
    checkOriginal(isCurrent: () => boolean) {
      if (model.getSnapshot().phase !== "UNKNOWN") return;
      return run(async () => {
        if (!isCurrent()) { await restore(); return; }
        try { await ports.attempts.recoverGeneralInvite(context); }
        catch { /* Preserve the original after an indeterminate read. */ }
        await model.guard();
        await restore();
      });
    },
    share(isCurrent: () => boolean, openShareSheet: PresentLink) {
      const saved = ready;
      if (model.getSnapshot().phase !== "READY" || !saved?.receipt) return;
      return run(() => presentLink(saved.receipt, isCurrent, openShareSheet));
    },
  };
}

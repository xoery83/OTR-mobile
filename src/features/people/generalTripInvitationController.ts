import type { AccountRequestContext } from "@/data/auth/accountRequestContext";
import type { createGeneralInviteRepository } from "@/data/repositories/generalInviteRepository";
import type { createMemberClaimAttemptRepository } from "@/data/repositories/memberClaimAttemptRepository";
import { createUuid } from "@/domain/localId";
import { createPeopleFlowView } from "./directedInviteControllers";

type Attempts = Pick<ReturnType<typeof createMemberClaimAttemptRepository>,
  "readGeneralInvite" | "issueGeneralInviteOnce" | "recoverGeneralInvite" | "clearResolvedGeneralInvite">;
type Saved = NonNullable<Awaited<ReturnType<Attempts["readGeneralInvite"]>>>;
type Phase = "LOADING" | "EMPTY" | "BUSY" | "READY" | "UNKNOWN" | "OTHER_ORIGINAL" | "UNAVAILABLE";
type Ports = Readonly<{
  account(): Promise<string>;
  attempts: Attempts;
  delivery: ReturnType<typeof createGeneralInviteRepository>["delivery"];
}>;

export function createGeneralTripInvitationController(context: AccountRequestContext, ports: Ports) {
  const model = createPeopleFlowView<{ phase: Phase; expiresAt: string | null }>(
    context, ports.account, { phase: "LOADING", expiresAt: null },
  );
  context = model.context;
  let running = false;
  let ready: Saved | null = null;

  async function restore() {
    const saved = await ports.attempts.readGeneralInvite(context);
    await model.guard();
    ready = null;
    if (!saved) {
      model.update({ phase: "EMPTY", expiresAt: null });
    } else if (saved.receipt) {
      await ports.attempts.clearResolvedGeneralInvite(context, saved.original.operationId);
      await model.guard();
      if (Date.parse(saved.receipt.expiresAt) <= Date.now()) {
        model.update({ phase: "EMPTY", expiresAt: null });
      } else {
        ready = saved;
        model.update({ phase: "READY", expiresAt: saved.receipt.expiresAt });
      }
    } else if (saved.rejection && saved.rejectionSource === "INITIAL_EXECUTION") {
      await ports.attempts.clearResolvedGeneralInvite(context, saved.original.operationId);
      await model.guard();
      model.update({ phase: "UNAVAILABLE", expiresAt: null });
    } else {
      model.update({ phase: "UNKNOWN", expiresAt: null });
    }
  }

  async function run(action: () => Promise<void>) {
    if (running) return;
    running = true;
    try {
      await model.guard();
      model.update({ phase: "BUSY" });
      await action();
    } catch (error) {
      const phase = error instanceof Error && error.message === "MEMBER_CLAIM_RECOVER_ORIGINAL_REQUIRED"
        ? "OTHER_ORIGINAL" : "UNAVAILABLE";
      await model.fail({ phase, expiresAt: null });
    } finally {
      running = false;
    }
  }

  async function openShare(saved: Saved, isCurrent: () => boolean, openShareSheet: (url: string) => Promise<unknown>) {
    if (!saved.receipt || !isCurrent()) return;
    const delivery = await ports.delivery(context, saved.original, saved.receipt);
    await model.guard();
    if (!isCurrent() || Date.parse(delivery.expiresAt) <= Date.now()) return;
    const query = new URLSearchParams({
      tripId: delivery.tripId, inviteId: delivery.inviteId, token: delivery.token,
    });
    await openShareSheet(`otrmobile:///trip-invitations/link?${query.toString()}`);
  }

  return {
    getSnapshot: model.getSnapshot, subscribe: model.subscribe, dispose: model.dispose,
    load: () => run(restore),
    issueAndShare(isCurrent: () => boolean, openShareSheet: (url: string) => Promise<unknown>) {
      if (model.getSnapshot().phase !== "EMPTY") return;
      return run(async () => {
        if (!isCurrent()) { await restore(); return; }
        const original = { operationId: createUuid(), expiresAt: null, maxUses: null };
        try {
          await ports.attempts.issueGeneralInviteOnce(context, original);
        } catch (error) {
          if (error instanceof Error && error.message === "MEMBER_CLAIM_RECOVER_ORIGINAL_REQUIRED") throw error;
          // If dispatch failed, the original may already be retained.
          await restore();
          if (model.getSnapshot().phase === "EMPTY") throw error;
          return;
        }
        await model.guard();
        await restore();
        const issued = ready;
        if (issued?.original.operationId === original.operationId) {
          await openShare(issued, isCurrent, openShareSheet);
          await restore();
        }
      });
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
    share(isCurrent: () => boolean, openShareSheet: (url: string) => Promise<unknown>) {
      const saved = ready;
      if (model.getSnapshot().phase !== "READY" || !saved?.receipt) return;
      return run(async () => {
        await openShare(saved, isCurrent, openShareSheet);
        await restore();
      });
    },
  };
}

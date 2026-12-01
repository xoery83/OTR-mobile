import type { LocalSession } from "@/domain/auth/localSession";
import { createUuid } from "@/domain/localId";
import { assertAccountRequestGeneration, withAccountApplyGate } from "./accountRequestContext";
import { guestCaptureBindingSchema } from "./guestCapturePartition";
import { createGuestCaptureAdoptionCheckpoint } from "./guestCaptureAdoptionCheckpoint";
import { openGuestAdoptionRecovery } from "./guestAdoptionRecovery";
import { createGuestAdoptionV2Publication } from "./guestAdoptionV2Publication";

type Binding = ReturnType<typeof guestCaptureBindingSchema.parse>;
type Scope = { kind: "GUEST"; localId: string; generation: number };

// Normal GuestAdoptionPanel attempt. Native supplies its existing owning scan.
export async function prepareGuestInertCaptureAdoption(
  input: LocalSession,
  confirmedTargetAccountId: string,
  generation: number,
  signal: AbortSignal,
  options: {
    readOriginalBinding(scope: Scope): Promise<Binding | null>;
    refreshGuestHold(scope: Scope): Promise<void>;
  } = {
    async readOriginalBinding(scope) {
      const recovery = await openGuestAdoptionRecovery(scope);
      const { legacy, capture } = await recovery.inspectPendingAttempts();
      if (legacy.length) throw Error("GUEST_ADOPTION_RECOVERY_REQUIRED");
      return capture?.binding ?? null;
    },
    async refreshGuestHold(scope) {
      const recovery = await openGuestAdoptionRecovery(scope);
      await recovery.inspectPublicationRequests();
    },
  },
) {
  const session = structuredClone(input);
  if (!session.identity || session.identity.userId !== confirmedTargetAccountId || !session.accessToken || !session.refreshToken)
    throw Error("GUEST_ADOPTION_TARGET_CONFIRMATION_REQUIRED");
  const [
    { guestVerificationSession, requireCommittedGuestPrincipal },
    { freezeGuestHandoffInventory }, { createGuestRecoveryFiles },
    { createGuestAdoptionTransport }, { openGuestCaptureCancellation },
    { revokeSupabaseDevSession, SupabaseDevAuthError },
  ] = await Promise.all([
    import("./authRepository"), import("./guestHandoffInventory"), import("./guestRecoveryFiles"),
    import("./guestAdoptionTransport"), import("./guestCaptureCancellation"), import("./devSupabaseAuth"),
  ]);
  const guest = await requireCommittedGuestPrincipal();
  const scope = { kind: "GUEST" as const, localId: guest.localId, generation };
  async function current() {
    const check = () => {
      if (signal.aborted) throw Error("AUTH_ACTIVATION_CANCELED");
      assertAccountRequestGeneration({ accountId: scope.localId, generation });
    };
    check();
    if ((await requireCommittedGuestPrincipal()).localId !== scope.localId)
      throw Error("GUEST_LOCAL_SCOPE_CHANGED");
    check();
  }
  await current();
  const original = await options.readOriginalBinding(scope);
  await current();
  if (original && (original.sourceGuestLocalId !== scope.localId ||
      original.targetAccountId !== confirmedTargetAccountId))
    throw Error("GUEST_ADOPTION_TARGET_MISMATCH");
  const binding = guestCaptureBindingSchema.parse(original ?? {
    sourceGuestLocalId: scope.localId, targetAccountId: confirmedTargetAccountId, adoptionId: createUuid(),
  });
  const files = createGuestRecoveryFiles(scope.localId);
  const transport = createGuestAdoptionTransport(scope, binding, { signal });

  async function scopeOnly() {
    await current();
    if (await transport.targetReads.account() !== binding.targetAccountId)
      throw Error("GUEST_ADOPTION_TARGET_MISMATCH");
    await current();
  }
  let handoff: Awaited<ReturnType<typeof freezeGuestHandoffInventory.prepareInertCapture>> | undefined;
  let preparationAttempted = false;
  async function hasDurableAttempt() {
    if (original) return true;
    if (!preparationAttempted) return false;
    return withAccountApplyGate(async () => {
      await current();
      for (const checkpoint of ["prepared", "preflight-requested", "publish-requested", "cancel-requested", "cancellation-receipt",
        "cancelled", "capture-mapped", "capture-restored"] as const)
        if (await files.read(binding.adoptionId, checkpoint) !== null) {
          await current();
          return true;
        }
      await current();
      return false;
    });
  }
  let settled: "PUBLISHED" | "CANCELLED" | undefined;
  let busy = false;
  async function exclusive<T>(work: () => Promise<T>) {
    await current();
    if (busy) throw Error("GUEST_ADOPTION_IN_PROGRESS");
    busy = true;
    try { return await work(); }
    finally { busy = false; }
  }
  const checkpoint = createGuestCaptureAdoptionCheckpoint({ binding, files, assertCurrent: current });
  async function ensureCredential() {
    const prior = await guestVerificationSession.readUnstartedForCleanup(binding);
    if (prior.status === "SESSION") return;
    if (prior.status !== "ABSENT" &&
        (prior.status !== "PENDING_WRITE" || !(await checkpoint.readLocalStatus()).canCancelLocally))
      throw Error("GUEST_ADOPTION_VERIFICATION_REQUIRED");
    await guestVerificationSession.store(binding, session);
  }
  return {
    targetAccountId: binding.targetAccountId,
    get canCancel() { return !settled; },
    publish() {
      return exclusive(async () => {
        if (settled === "CANCELLED") throw Error("GUEST_ADOPTION_ALREADY_SETTLED");
        const prior = await hasDurableAttempt() ? await checkpoint.readLocalStatus() : undefined;
        if (prior) {
          if (prior.cancelled || prior.cancellationReceipt || (prior.cancelRequested && !prior.requested))
            throw Error("GUEST_CAPTURE_CANCELLATION_RECONCILIATION_REQUIRED");
          if (prior.requested) {
            // The prior publication can only be recovered with its existing credential.
            const reader = createGuestAdoptionV2Publication(checkpoint, transport.v2, scopeOnly);
            const receipt = await reader.recover();
            settled = "PUBLISHED";
            return receipt;
          }
        }
        handoff ??= await freezeGuestHandoffInventory.prepareInertCapture({
          adoptionId: binding.adoptionId, targetAccountId: binding.targetAccountId,
        }, prior?.preparation);
        await handoff.assertCurrent();
        const owningRecovery = await openGuestAdoptionRecovery(scope);
        const prepare = createGuestCaptureAdoptionCheckpoint({
          binding, files, assertCurrent: handoff.assertCurrent, ...handoff.prepublishQualification,
          isRetiredLegacyAttemptWithinGate: owningRecovery.isRetiredLegacyAttemptWithinGate,
        });
        preparationAttempted = true;
        await prepare.prepare(handoff.preparation);
        await ensureCredential();
        await transport.targetReads.ensureProfile();
        const publisher = createGuestAdoptionV2Publication(
          createGuestCaptureAdoptionCheckpoint({ binding, files, assertCurrent: scopeOnly }),
          transport.v2, scopeOnly, handoff.assertCurrent,
        );
        const receipt = await publisher.publish(handoff.preflight, binding.targetAccountId);
        settled = "PUBLISHED";
        return receipt;
      });
    },
    cancel() {
      return exclusive(async () => {
        if (settled) throw Error("GUEST_ADOPTION_ALREADY_SETTLED");
        const durable = await hasDurableAttempt();
        await current();
        if (!durable) {
          try {
            await revokeSupabaseDevSession(session.accessToken!, { signal });
          } catch (error) {
            if (!(error instanceof SupabaseDevAuthError && error.kind === "invalid_session")) throw error;
          }
        } else {
          const action = await openGuestCaptureCancellation(binding, signal, session);
          await current();
          if (await action.cancel() === "PUBLISHED") {
            settled = "PUBLISHED";
            throw Error("GUEST_CAPTURE_PUBLICATION_WON");
          }
          await options.refreshGuestHold(scope);
        }
        await current();
        await handoff?.resumeGuestBeforePublication();
        settled = "CANCELLED";
      });
    },
  };
}

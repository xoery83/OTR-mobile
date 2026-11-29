import type { LocalSession } from "@/domain/auth/localSession";
import { createGuestCaptureAdoptionCheckpoint } from "./guestCaptureAdoptionCheckpoint";
import { guestCaptureBindingSchema } from "./guestCapturePartition";
import type { createGuestAdoptionTransport } from "./guestAdoptionTransport";
import { getAccountGeneration } from "./accountGeneration";
import { assertAccountRequestGeneration } from "./accountRequestContext";

type Checkpoint = ReturnType<typeof createGuestCaptureAdoptionCheckpoint>;
type Transport = Pick<ReturnType<typeof createGuestAdoptionTransport>["v2"], "status" | "receipt" | "cancel">;

// A cancel request is one-shot. An existing intent may only be reconciled.
export function createGuestCaptureCancellation(
  checkpoint: Pick<Checkpoint, "readLocalStatus" | "beginCancellation" | "recordServerCancellation" | "finishServerCancellation" | "finishLocalCancellation">,
  transport: Transport,
  deps: {
    assertCurrent(): Promise<void>;
    assertAuthorizedWithinGate(): Promise<void>;
    revoke(): Promise<void>;
    assertRevokedWithinGate(): Promise<void>;
    closeUnstartedCredential?(): Promise<void>;
    assertUnstartedCredentialClosedWithinGate?(): Promise<void>;
  },
) {
  async function run(send: boolean) {
    await deps.assertCurrent();
    const original = await checkpoint.readLocalStatus();
    if (original.cancelled) return "CANCELLED" as const;

    async function finish() {
      await deps.assertCurrent();
      await deps.revoke();
      await deps.assertCurrent();
      await checkpoint.finishServerCancellation(deps.assertRevokedWithinGate);
      return "CANCELLED" as const;
    }
    if (original.cancellationReceipt) return finish();
    async function finishUnstarted() {
      if (!deps.closeUnstartedCredential || !deps.assertUnstartedCredentialClosedWithinGate)
        throw Error("GUEST_CAPTURE_CANCELLATION_RECONCILIATION_REQUIRED");
      await deps.assertCurrent();
      await deps.closeUnstartedCredential();
      await deps.assertCurrent();
      await checkpoint.finishLocalCancellation(deps.assertUnstartedCredentialClosedWithinGate);
      return "CANCELLED" as const;
    }
    if (original.localCancellation) return finishUnstarted();

    const { adoptionId, sourceGuestLocalId, targetAccountId, inventorySha256 } = original.preparation;
    const expected = { contractVersion: 2 as const, adoptionId, sourceGuestLocalId, targetAccountId, inventorySha256 };
    let choice: Awaited<ReturnType<Checkpoint["beginCancellation"]>> = null;
    if (send && !original.cancelRequested && !original.mapped)
      choice = await checkpoint.beginCancellation(deps.assertAuthorizedWithinGate);
    if (choice === "LOCAL_UNSTARTED") return finishUnstarted();
    if (choice === "SERVER") {
      let receipt;
      try {
        await deps.assertCurrent();
        receipt = await transport.cancel(expected);
      } catch {
        // A lost response can also mean publication won. Read only the original status.
      }
      if (receipt) {
        await checkpoint.recordServerCancellation(receipt);
        return finish();
      }
    }
    await deps.assertCurrent();
    const status = await transport.status(expected);
    if (status.status !== "CANCELLED" && status.status !== "PUBLISHED")
      throw Error("GUEST_CAPTURE_CANCELLATION_OUTCOME_UNKNOWN");
    const receipt = await transport.receipt({ ...expected, ...status.receipt });
    await deps.assertCurrent();
    if (status.status === "PUBLISHED") {
      const current = await checkpoint.readLocalStatus();
      if (current.cancellationReceipt || receipt.outcome !== "PUBLISHED" ||
          receipt.preparationSha256 !== current.preparationSha256 ||
          receipt.planSha256 !== current.requested?.planSha256)
        throw Error("GUEST_CAPTURE_PUBLICATION_MISMATCH");
      return "PUBLISHED" as const;
    }
    if (receipt.outcome !== "CANCELLED")
      throw Error("GUEST_CAPTURE_CANCELLATION_RECONCILIATION_REQUIRED");
    await checkpoint.recordServerCancellation(receipt);
    return finish();
  }
  return { cancel: () => run(true), reconcile: () => run(false) };
}

export async function openGuestCaptureCancellation(
  input: ReturnType<typeof guestCaptureBindingSchema.parse>,
  signal?: AbortSignal,
  ephemeralSession?: LocalSession,
) {
  const binding = guestCaptureBindingSchema.parse(input);
  const ephemeral = ephemeralSession && structuredClone(ephemeralSession);
  const generation = getAccountGeneration();
  const scope = { kind: "GUEST" as const, localId: binding.sourceGuestLocalId, generation };
  const [
    { guestVerificationSession, requireCommittedGuestPrincipal },
    { createGuestRecoveryFiles },
    { createGuestAdoptionTransport },
    { refreshSupabaseDevSession, revokeSupabaseDevSession, SupabaseDevAuthError },
  ] = await Promise.all([
    import("./authRepository"), import("./guestRecoveryFiles"),
    import("./guestAdoptionTransport"), import("./devSupabaseAuth"),
  ]);
  async function assertCurrent() {
    const check = () => {
      if (signal?.aborted) throw Error("AUTH_ACTIVATION_CANCELED");
      assertAccountRequestGeneration({ accountId: scope.localId, generation });
    };
    check();
    if ((await requireCommittedGuestPrincipal()).localId !== scope.localId)
      throw Error("GUEST_LOCAL_SCOPE_CHANGED");
    check();
  }
  const checkpoint = createGuestCaptureAdoptionCheckpoint({
    binding, files: createGuestRecoveryFiles(scope.localId), assertCurrent,
  });
  const transport = createGuestAdoptionTransport(scope, binding, { signal });
  async function revoke(assertNeverDispatchedWithinGate?: () => Promise<void>) {
      await guestVerificationSession.revoke(binding, async session => {
        try {
          await revokeSupabaseDevSession(session.accessToken!, { signal });
        } catch (error) {
          if (!(error instanceof SupabaseDevAuthError && error.kind === "invalid_session")) throw error;
        }
      }, async session => {
        try {
          return await refreshSupabaseDevSession(session.refreshToken!, {
            signal, persistSession: async () => undefined,
          }, session.identity);
        } catch (error) {
          if (error instanceof SupabaseDevAuthError && error.kind === "invalid_session" &&
              error.invalidSessionReason === "provider_refresh_rejected") return null;
          throw error;
        }
      }, assertNeverDispatchedWithinGate);
  }

  return createGuestCaptureCancellation(checkpoint, transport.v2, {
    assertCurrent,
    async assertAuthorizedWithinGate() {
      await assertCurrent();
      if ((await guestVerificationSession.readForLocalCache(binding, generation)).status !== "SESSION")
        throw Error("GUEST_ADOPTION_VERIFICATION_REQUIRED");
    },
    async assertRevokedWithinGate() {
      await assertCurrent();
      if ((await guestVerificationSession.readForLocalCache(binding, generation)).status !== "REVOKED")
        throw Error("GUEST_VERIFICATION_REVOCATION_PENDING");
    },
    revoke: () => revoke(),
    async closeUnstartedCredential() {
      const verified = await guestVerificationSession.readUnstartedForCleanup(binding);
      if ((verified.status === "ABSENT" || verified.status === "PENDING_WRITE") && ephemeral) {
        if (ephemeral.identity?.userId !== binding.targetAccountId || !ephemeral.accessToken)
          throw Error("GUEST_ADOPTION_TARGET_MISMATCH");
        await assertCurrent();
        try {
          await revokeSupabaseDevSession(ephemeral.accessToken, { signal });
        } catch (error) {
          if (!(error instanceof SupabaseDevAuthError && error.kind === "invalid_session")) throw error;
        }
      }
      await revoke(async () => {
        const local = await checkpoint.readLocalStatusWithinGate();
        if (!local.localCancellation || !local.canCancelLocally)
          throw Error("GUEST_CAPTURE_CANCELLATION_RECONCILIATION_REQUIRED");
      });
    },
    assertUnstartedCredentialClosedWithinGate: () =>
      guestVerificationSession.assertUnstartedCredentialClosedWithinGate(binding, generation),
  });
}

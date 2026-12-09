import {
  guestVerificationSession,
  readCommittedLocalPrincipal,
} from "./authRepository";
import { getAccountGeneration } from "./accountGeneration";
import { assertAccountRequestGeneration } from "./accountRequestContext";
import { openGuestAdoptionRecovery } from "./guestAdoptionRecovery";
import { createGuestAdoptionTransport } from "./guestAdoptionTransport";
import { hasActiveGuestInventory } from "./guestLocalWorkspace";
import { refreshSupabaseDevSession, revokeSupabaseDevSession, SupabaseDevAuthError } from "./devSupabaseAuth";
import { prepareGuestTripP1Adoption } from "./guestTripP1Adoption";

// Restore the original attempt without automatically requesting adoption.
export async function readPendingGuestAdoption(signal: AbortSignal) {
  const generation = getAccountGeneration();
  const principal = await readCommittedLocalPrincipal();
  if (principal?.kind !== "GUEST") return null;
  const scope = { kind: "GUEST" as const, localId: principal.localId, generation };
  const current = () => {
    if (signal.aborted) throw Error("AUTH_ACTIVATION_CANCELED");
    assertAccountRequestGeneration({ accountId: scope.localId, generation });
  };
  current();
  const recovery = await openGuestAdoptionRecovery(scope);
  const { legacy: attempts, capture } = await recovery.inspectPendingAttempts();
  current();
  if (capture?.cancelRequested) {
    const { openGuestCaptureCancellation } = await import("./guestCaptureCancellation");
    const cancellation = await openGuestCaptureCancellation(capture.binding, signal);
    current();
    const outcome = await cancellation.reconcile();
    current();
    if (outcome === "CANCELLED") {
      await recovery.inspectPublicationRequests();
      current();
      return null;
    }
    if (!capture.publicationRequested)
      throw Error("GUEST_ADOPTION_RECOVERY_REQUIRED");
  }
  if (capture) {
    const { binding } = capture;
    const verified = capture.canCancelLocally
      ? await guestVerificationSession.readUnstartedForCleanup(binding)
      : await guestVerificationSession.read(binding);
    current();
    if (!capture.publicationRequested &&
        (verified.status === "ABSENT" || verified.status === "PENDING_WRITE")) return null;
    if (verified.status !== "SESSION" || verified.session.identity?.userId !== binding.targetAccountId)
      throw Error("GUEST_ADOPTION_VERIFICATION_REQUIRED");
    if (capture.publicationRequested)
      return { session: verified.session, generation, signal, attempt: undefined, resumePublishedCapture: true as const };
    const { prepareGuestInertCaptureAdoption } = await import("./guestInertCaptureAdoption");
    current();
    const attempt = await prepareGuestInertCaptureAdoption(
      verified.session, binding.targetAccountId, generation, signal,
    );
    current();
    return { session: verified.session, generation, signal, attempt };
  }
  if (!attempts.length) return null;
  if (attempts.length !== 1 || hasActiveGuestInventory(scope.localId))
    throw Error("GUEST_ADOPTION_RECOVERY_REQUIRED");
  const prior = attempts[0], p = prior.preparation;
  const binding = {
    sourceGuestLocalId: scope.localId,
    adoptionId: p.adoptionId,
    targetAccountId: p.targetAccountId,
  };
  const expected = { contractVersion: 1 as const, ...binding, inventorySha256: p.inventorySha256 };
  const transport = createGuestAdoptionTransport(scope, binding, { signal });
  async function finishCancellation(preparedOnly: boolean) {
    current();
    await guestVerificationSession.revoke(binding, async (session) => {
      try {
        await revokeSupabaseDevSession(session.accessToken!, { signal });
      } catch (error) {
        if (!(error instanceof SupabaseDevAuthError && error.kind === "invalid_session")) throw error;
      }
    }, async (session) => {
      try {
        return await refreshSupabaseDevSession(session.refreshToken!, {
          signal, persistSession: async () => undefined,
        }, session.identity);
      } catch (error) {
        if (error instanceof SupabaseDevAuthError && error.kind === "invalid_session" &&
            error.invalidSessionReason === "provider_refresh_rejected") return null;
        throw error;
      }
    }, preparedOnly ? () =>
      recovery.assertPreparedCancellationWithinGate(binding.adoptionId, binding.targetAccountId) : undefined);
    current();
    await recovery.finishServerCancellation(binding.adoptionId, binding.targetAccountId);
    await recovery.inspectPublicationRequests();
    current();
  }
  if (prior.cancellationReceipt || prior.preparedCancellationRequested) {
    await finishCancellation(prior.preparedCancellationRequested === true);
    return null;
  }
  const unstarted = prior.nextAction === "RESUME_PREFLIGHT";
  const verified = unstarted
    ? await guestVerificationSession.readUnstartedForCleanup(binding)
    : await guestVerificationSession.read(binding);
  current();
  // Old clients stored verification before the first network preflight.
  if (unstarted && verified.status === "ABSENT") {
    await recovery.cancelBeforePublication(binding.adoptionId, binding.targetAccountId, {
      requireClosedCredential: true,
    });
    current();
    return null;
  }
  if (unstarted && (verified.status === "PENDING_WRITE" || verified.status === "REVOKED")) {
    await recovery.requestUnpublishedCancellation(binding.adoptionId, binding.targetAccountId);
    await finishCancellation(true);
    return null;
  }
  if (verified.status !== "SESSION" || verified.session.identity?.userId !== binding.targetAccountId)
    throw Error("GUEST_ADOPTION_VERIFICATION_REQUIRED");
  let cancellationRecorded: "prepared" | "server" | null = null;
  async function cancelOriginal() {
    current();
    if (cancellationRecorded) return finishCancellation(cancellationRecorded === "prepared");
    const status = await transport.status(expected);
    current();
    if (status.status === "PUBLISHED")
      throw Error("GUEST_ADOPTION_AUTHORITATIVE_STATUS_REQUIRED");
    if (status.status === "NOT_FOUND" && unstarted) {
      await recovery.requestUnpublishedCancellation(binding.adoptionId, binding.targetAccountId);
      cancellationRecorded = "prepared";
      await finishCancellation(true);
      return;
    }
    const receipt = status.status === "CANCELLED"
      ? await transport.receipt({ ...expected, ...status.receipt })
      : await transport.cancel(expected);
    current();
    if (receipt.outcome !== "CANCELLED")
      throw Error("GUEST_ADOPTION_AUTHORITATIVE_STATUS_REQUIRED");
    await recovery.recordServerCancellation(binding.adoptionId, binding.targetAccountId, receipt);
    cancellationRecorded = "server";
    await finishCancellation(false);
  }
  if (prior.nextAction === "RESUME_PREFLIGHT") {
    const attempt = await prepareGuestTripP1Adoption(
      verified.session, binding.targetAccountId, generation, signal,
      { adoptionId: binding.adoptionId, cancel: cancelOriginal },
    );
    current();
    return { session: verified.session, generation, signal, attempt, restartSignIn: true as const };
  }
  let published = false;
  const attempt = {
    targetAccountId: binding.targetAccountId,
    get canCancel() { return !published; },
    async publish() {
      current();
      const status = await transport.status(expected);
      if (status.status !== "PUBLISHED") throw Error("GUEST_ADOPTION_AUTHORITATIVE_STATUS_REQUIRED");
      const receipt = await transport.receipt({ ...expected, ...status.receipt });
      current();
      if (receipt.outcome !== "PUBLISHED") throw Error("GUEST_ADOPTION_AUTHORITATIVE_STATUS_REQUIRED");
      published = true;
      return receipt;
    },
    async cancel() {
      current();
      if (published) throw Error("GUEST_ADOPTION_AUTHORITATIVE_STATUS_REQUIRED");
      // The existing server lock refuses cancellation if publication committed or is unresolved.
      await cancelOriginal();
    },
  };
  return { session: verified.session, generation, signal, attempt };
}

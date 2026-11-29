import { createGuestAdoptionV2Publication } from "./guestAdoptionV2Publication";
import type { createGuestAdoptionTransport } from "./guestAdoptionTransport";
import { verifyFrozenGuestCaptureSource } from "../repositories/guestCaptureSourceProof";
import { createGuestCaptureRestore } from "../repositories/guestCaptureRestore";
import { qualifyGuestAdoptionReceiptV2ForRecovery, type GuestAdoptionV2RecoveryPorts } from "./guestAdoptionReceiptV2Qualification";
import { createGuestCaptureAdoptionCheckpoint } from "./guestCaptureAdoptionCheckpoint";
import { guestCaptureBindingSchema, canonicalGuestCapture, guestCaptureDigest,
  type GuestCapturePreparation } from "./guestCapturePartition";
import { qualifyGuestTripP1ProjectionV2 } from "./guestTripP1ProjectionV2";
import type { GuestRecoveryFiles } from "./guestAdoptionRecovery";
import { assertAccountRequestContext, type AccountRequestContext } from "./accountRequestContext";
import { tripCoreSha256Hex } from "../repositories/tripCoreSha256";

type CaptureDependencies = Parameters<typeof createGuestCaptureRestore>[0];
type Binding = ReturnType<typeof guestCaptureBindingSchema.parse>;

// The optional publisher uses the same frozen checkpoint and provisional Account.
// Session installation remains with the existing Auth transition.
export function createGuestCaptureAdoptionRecovery(deps: {
  binding: Binding;
  context: AccountRequestContext;
  getAccountId(): Promise<string>;
  // Guest/principal scope must remain valid even after the original request is durable.
  assertCurrent(): Promise<void>;
  // Separate editor/file freeze guard that is valid only before the marker.
  assertFrozenBeforePublication?(): Promise<void>;
  files: GuestRecoveryFiles;
  qualification: Omit<GuestAdoptionV2RecoveryPorts, "assertCurrent">;
  transport?: Omit<ReturnType<typeof createGuestAdoptionTransport>["v2"], "cancel">;
  readOriginalPublication?(preparation: GuestCapturePreparation): Promise<{
    receipt: unknown; planSha256: string;
  }>;
  source: {
    database: Parameters<typeof verifyFrozenGuestCaptureSource>[0];
    scope: Parameters<typeof verifyFrozenGuestCaptureSource>[3];
  };
  capture: Omit<CaptureDependencies, "context" | "getAccountId" | "assertCurrent" | "qualifyMapped">;
}) {
  const binding = guestCaptureBindingSchema.parse(deps.binding);
  const context = Object.freeze({ ...deps.context });
  if (context.accountId !== binding.targetAccountId || binding.sourceGuestLocalId === binding.targetAccountId)
    throw Error("GUEST_CAPTURE_RECOVERY_TARGET_MISMATCH");
  const { qualifyPartition: qualifyWholePartition, qualifyRegistry, readAuthenticatedPublication } = deps.qualification;
  if (!qualifyWholePartition || !qualifyRegistry || !readAuthenticatedPublication ||
      (!deps.readOriginalPublication && !deps.transport))
    throw Error("GUEST_CAPTURE_RECOVERY_OWNING_PORT_CLOSED");
  const sourceScope = Object.freeze({ ...deps.source.scope });
  const qualifyPartition: NonNullable<GuestAdoptionV2RecoveryPorts["qualifyPartition"]> = async input => {
    await verifyFrozenGuestCaptureSource(deps.source.database, deps.capture.storage, input.manifest, sourceScope);
    return qualifyWholePartition(input);
  };
  async function current() {
    await assertAccountRequestContext(context, deps.getAccountId);
    await deps.assertCurrent();
    await assertAccountRequestContext(context, deps.getAccountId);
  }
  let capture: ReturnType<typeof createGuestCaptureRestore>;
  const checkpoint = createGuestCaptureAdoptionCheckpoint({
    binding, files: deps.files, assertCurrent: current,
    async qualifyPartition(input) {
      await current();
      const preparation = input.preparation;
      await qualifyGuestTripP1ProjectionV2(input.partition.serverProjection, {
        sourceGuestLocalId: preparation.sourceGuestLocalId, targetAccountId: preparation.targetAccountId,
        adoptionId: preparation.adoptionId, inventorySha256: preparation.inventorySha256,
        tripIds: preparation.tripIds,
      }, qualifyRegistry);
      await current();
      const proof = await qualifyPartition(input);
      await current();
      return proof;
    },
    async qualifyPublication({ preparation }) {
      await current();
      const original = publication
        ? await publication.recover().then((receipt) => ({ receipt, planSha256: receipt.planSha256 }))
        : await deps.readOriginalPublication!(preparation);
      await current();
      const canonicalText = canonicalGuestCapture(preparation);
      const qualified = await qualifyGuestAdoptionReceiptV2ForRecovery(original.receipt, {
        canonicalText, bytes: new TextEncoder().encode(canonicalText).byteLength,
        sha256: await guestCaptureDigest(canonicalText),
      }, { contractVersion: 2, ...binding, inventorySha256: preparation.inventorySha256 },
      original.planSha256, tripCoreSha256Hex,
      { assertCurrent: current, qualifyPartition, qualifyRegistry, readAuthenticatedPublication });
      await current();
      // Receipt v2 carries inventory; the frozen local publication DTO binds it via
      // preparationSha256/partitionSha256 and deliberately has no extra wire key.
      const { inventorySha256: _inventory, ...proof } = qualified.publication;
      return { ...proof, receipt: qualified.receipt };
    },
    // Capture owns the target transaction. Auth never hides a write inside this readback callback.
    verifyDestination: async () => capture.verifyDestination(),
  });
  const publication = deps.transport
    ? createGuestAdoptionV2Publication(checkpoint, deps.transport, current, deps.assertFrozenBeforePublication)
    : undefined;
  capture = createGuestCaptureRestore({
    ...deps.capture, context, getAccountId: deps.getAccountId, assertCurrent: current,
    async qualifyMapped() {
      await current();
      // Private Capture instance: resume/recordRestored has just requalified publication.
      // Re-reading local immutable binding here avoids another identical network qualification.
      const { preparation, mapped } = await checkpoint.read();
      if (!mapped) throw Error("GUEST_CAPTURE_MAPPING_REQUIRED");
      await current();
      return { preparation, mapped };
    },
  });
  let pending: Promise<Awaited<ReturnType<typeof resume>>> | null = null;
  async function resume() {
    await current();
    const saved = await checkpoint.read();
    // After a completed acknowledgement, a missing/changed target is an integrity failure.
    // Before it, a lost local COMMIT response may safely reconcile only the original fixed IDs.
    if (!saved.restored) {
      await checkpoint.recordMapped(undefined);
      await current();
      await capture.restore();
      await current();
    }
    // This already requalifies publication, performs the independent destination read,
    // and compares any existing immutable acknowledgement. Do not repeat that full read.
    const restored = await checkpoint.recordRestored(undefined);
    await current();
    return Object.freeze({ status: "LOCAL_READY" as const, authority: "NONE" as const,
      sourceRetained: true as const, restored });
  }
  return {
    // The caller must already hold all Guest writers frozen. Unsupported partitions remain closed.
    prepare: checkpoint.prepare,
    read: checkpoint.read,
    publication,
    resume() {
      if (pending) return pending;
      const work = resume();
      pending = work.finally(() => { pending = null; });
      return pending;
    },
  };
}

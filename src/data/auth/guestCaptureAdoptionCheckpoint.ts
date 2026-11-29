import { z } from "zod";
import { guestAdoptionReceiptV2Schema, guestAdoptionStatusV2RequestSchema, validateGuestAdoptionReceiptV2 } from "@/domain/auth/guestAdoptionReceiptV2";
import { tripCoreSha256Hex } from "../repositories/tripCoreSha256";
import { coreHash, coreUuid } from "@/domain/trip/tripCoreV2";
import { noteGuestPublicationRequested } from "./guestPublicationHold";
import { guestAdoptionPublicationV2RequestSchema } from "../api/guestAdoptionContracts";
import { withAccountApplyGate } from "./accountRequestContext";
import type { GuestRecoveryFiles, GuestRecoveryCheckpoint } from "./guestAdoptionRecovery";
import {
  guestCaptureBindingSchema,
  canonicalGuestCapture as canonical,
  guestCaptureDigest,
  readGuestCapturePreparation,
  qualifyGuestCapturePreparation,
  type GuestCapturePartitionQualifier,
} from "./guestCapturePartition";

const publicationFields = guestCaptureBindingSchema.extend({
  contractVersion: z.literal(2),
  preparationSha256: coreHash,
  planSha256: coreHash,
  receiptId: coreUuid,
  receiptSha256: coreHash,
});
// A projection from the owning authenticated status/receipt qualifier, not a raw receipt decoder.
export const guestCapturePublicationProofSchema = publicationFields.extend({
  schemaId: z.literal("otr.auth.guest-adoption-receipt/2"),
  outcome: z.literal("PUBLISHED"),
  receipt: guestAdoptionReceiptV2Schema.optional(),
});
export const guestCaptureMappedSchema = publicationFields.extend({
  schemaId: z.literal("otr.auth.guest-capture-checkpoint/1"),
  checkpoint: z.literal("CAPTURE_MAPPED"),
  receiptSchemaId: z.literal("otr.auth.guest-adoption-receipt/2"),
  partitionSha256: coreHash,
  manifestSha256: coreHash,
});
export const guestCaptureRestoredSchema = guestCaptureMappedSchema.extend({
  checkpoint: z.literal("CAPTURE_RESTORED"),
  destinationMetadataSha256: coreHash,
});
const requestedSchema = guestAdoptionPublicationV2RequestSchema.extend({
  checkpoint: z.literal("PUBLISH_REQUESTED"),
  preparationSha256: coreHash,
});
const cancellationRequestedSchema = guestAdoptionStatusV2RequestSchema.extend({
  checkpoint: z.literal("CANCEL_REQUESTED"),
  preparationSha256: coreHash,
  basis: z.literal("LOCAL_UNSTARTED").optional(),
});
const localPreflightSchema = cancellationRequestedSchema.omit({ basis: true }).extend({
  checkpoint: z.enum(["PREFLIGHT_LOCAL", "PREFLIGHT_REQUESTED"]),
});
const cancelledSchema = cancellationRequestedSchema.extend({
  checkpoint: z.literal("CANCELLED"),
  receiptSha256: coreHash.optional(),
});
// A crash between the two local writes may leave only the preflight-local bookmark.
// A dispatch/terminal marker without its preparation is never an empty attempt.
export async function assertNoV2PreparationHistoryConflict(
  files: GuestRecoveryFiles, sourceGuestLocalId: string, adoptionId: string,
) {
  for (const name of ["preflight-requested", "publish-requested", "cancel-requested",
    "cancellation-receipt", "publication-receipt", "cancelled", "capture-mapped", "capture-restored"] as const) {
    if (await files.read(adoptionId, name) !== null) {
      noteGuestPublicationRequested(sourceGuestLocalId);
      throw Error("GUEST_CAPTURE_PREPARATION_REQUIRED");
    }
  }
  const raw = await files.read(adoptionId, "preflight-local");
  if (raw === null) return;
  const marker = localPreflightSchema.parse(JSON.parse(raw));
  if (marker.checkpoint !== "PREFLIGHT_LOCAL" || marker.adoptionId !== adoptionId ||
      marker.sourceGuestLocalId !== sourceGuestLocalId || canonical(marker) !== raw)
    throw Error("GUEST_CAPTURE_PREFLIGHT_CHECKPOINT_MISMATCH");
}

type Mapped = z.infer<typeof guestCaptureMappedSchema>;
type Prepared = Awaited<ReturnType<typeof readGuestCapturePreparation>>;

// Unmounted interface over existing immutable recovery files. It cannot publish or submit Capture.
export function createGuestCaptureAdoptionCheckpoint(deps: {
  binding: z.infer<typeof guestCaptureBindingSchema>;
  files: GuestRecoveryFiles;
  assertCurrent(): Promise<void>;
  qualifyPartition?: GuestCapturePartitionQualifier;
  isRetiredLegacyAttemptWithinGate?(adoptionId: string): Promise<boolean>;
  qualifyPublication?(input: {
    preparation: Prepared["preparation"];
    preparationSha256: string;
    evidence: unknown;
  }): Promise<z.infer<typeof guestCapturePublicationProofSchema>>;
  // Readback only. Capture performs restoration separately under its own Account gate/transaction.
  verifyDestination?(input: {
    mapped: Mapped;
    evidence: unknown;
  }): Promise<z.infer<typeof guestCaptureRestoredSchema>>;
}) {
  const binding = Object.freeze(guestCaptureBindingSchema.parse(deps.binding));
  const id = binding.adoptionId;
  function assertBinding(input: unknown) {
    if (canonical(guestCaptureBindingSchema.strip().parse(input)) !== canonical(binding))
      throw Error("GUEST_CAPTURE_RECOVERY_SCOPE");
  }
  async function pinned<T>(work: () => Promise<T>) {
    return withAccountApplyGate(async () => {
      await deps.assertCurrent();
      const result = await work();
      await deps.assertCurrent();
      return result;
    });
  }
  async function immutable(name: GuestRecoveryCheckpoint, input: unknown) {
    const text = canonical(input);
    const old = await deps.files.read(id, name);
    if (old !== null && old !== text) throw Error("GUEST_CAPTURE_IMMUTABLE_CONFLICT");
    if (old === null) {
      await deps.assertCurrent();
      try { await deps.files.create(id, name, text); }
      catch (error) {
        if (await deps.files.read(id, name) !== text) throw error;
      }
    }
    await deps.assertCurrent();
    if (await deps.files.read(id, name) !== text) throw Error("GUEST_CAPTURE_WRITE_UNCONFIRMED");
  }
  async function load(allowCancellation = false) {
    const raw = await deps.files.read(id, "prepared");
    if (raw === null) throw Error("GUEST_CAPTURE_PREPARATION_REQUIRED");
    const prepared = await readGuestCapturePreparation(JSON.parse(raw));
    assertBinding(prepared.preparation);
    if (canonical(prepared.preparation) !== raw) throw Error("GUEST_CAPTURE_NONCANONICAL");
    if (!allowCancellation && (await deps.files.read(id, "cancelled") !== null ||
        await deps.files.read(id, "cancellation-receipt") !== null))
      throw Error("GUEST_CAPTURE_CANCELLATION_RECONCILIATION_REQUIRED");
    return { ...prepared, preparationSha256: await guestCaptureDigest(raw), raw };
  }
  async function readMapped(prepared: Awaited<ReturnType<typeof load>>) {
    const raw = await deps.files.read(id, "capture-mapped");
    if (raw === null) return null;
    const mapped = guestCaptureMappedSchema.parse(JSON.parse(raw));
    assertBinding(mapped);
    if (canonical(mapped) !== raw || mapped.preparationSha256 !== prepared.preparationSha256 ||
        mapped.partitionSha256 !== prepared.preparation.partition.sha256 ||
        mapped.manifestSha256 !== prepared.partition.captureManifest.sha256)
      throw Error("GUEST_CAPTURE_MAPPING_MISMATCH");
    return mapped;
  }
  async function mappedSnapshot() {
    return pinned(async () => {
      const prepared = await load();
      return { prepared, mapped: await readMapped(prepared) };
    });
  }
  async function readPublicationRequest(prepared: Awaited<ReturnType<typeof load>>, trackHold = true) {
    const raw = await deps.files.read(id, "publish-requested");
    if (raw === null) return null;
    if (trackHold) noteGuestPublicationRequested(binding.sourceGuestLocalId);
    const value = requestedSchema.parse(JSON.parse(raw));
    assertBinding(value);
    if (canonical(value) !== raw || value.preparationSha256 !== prepared.preparationSha256 ||
        value.inventorySha256 !== prepared.preparation.inventorySha256)
      throw Error("GUEST_CAPTURE_PUBLICATION_MISMATCH");
    const { checkpoint: _checkpoint, preparationSha256: _hash, ...request } = value;
    return request;
  }
  async function readLocalSnapshot(prepared: Awaited<ReturnType<typeof load>>) {
    const mapped = await readMapped(prepared);
    const raw = await deps.files.read(id, "capture-restored");
    const restored = raw === null ? null : guestCaptureRestoredSchema.parse(JSON.parse(raw));
    if (restored) {
      const { destinationMetadataSha256: _digest, ...parent } = restored;
      if (!mapped || canonical({ ...parent, checkpoint: "CAPTURE_MAPPED" }) !== canonical(mapped) ||
          canonical(restored) !== raw) throw Error("GUEST_CAPTURE_RESTORE_MISMATCH");
    }
    return { preparation: prepared.preparation, mapped, restored };
  }
  function expectedCancellation(prepared: Pick<Prepared, "preparation">) {
    return guestAdoptionStatusV2RequestSchema.parse({
      ...binding, contractVersion: 2, inventorySha256: prepared.preparation.inventorySha256,
    });
  }
  async function validateCancellation(
    raw: unknown, prepared: Pick<Prepared, "preparation"> & { preparationSha256: string },
    requested: Awaited<ReturnType<typeof readPublicationRequest>>,
  ) {
    const receipt = await validateGuestAdoptionReceiptV2(raw, expectedCancellation(prepared), tripCoreSha256Hex);
    if (receipt.outcome !== "CANCELLED") throw Error("GUEST_ADOPTION_CANCELLATION_OUTCOME_INVALID");
    const mustMatchPreparation = requested !== null || receipt.preparationSha256 !== null;
    if ((mustMatchPreparation && receipt.preparationSha256 !== prepared.preparationSha256) ||
        (requested && receipt.planSha256 !== requested.planSha256))
      throw Error("GUEST_ADOPTION_CANCELLATION_CHECKPOINT_MISMATCH");
    return receipt;
  }
  // Owning startup scans already hold the Account gate. Never acquire it here.
  async function readLocalStatusWithinGate() {
    await deps.assertCurrent();
    const prepared = await load(true);
    const requested = await readPublicationRequest(prepared, false);
    const snapshot = await readLocalSnapshot(prepared);
    const originalPin = { ...expectedCancellation(prepared), preparationSha256: prepared.preparationSha256 };
    const [rawLocal, rawPreflight] = await Promise.all([
      deps.files.read(id, "preflight-local"), deps.files.read(id, "preflight-requested"),
    ]);
    if ((rawLocal !== null && rawLocal !== canonical(localPreflightSchema.parse({
          ...originalPin, checkpoint: "PREFLIGHT_LOCAL",
        }))) || (rawPreflight !== null && rawPreflight !== canonical(localPreflightSchema.parse({
          ...originalPin, checkpoint: "PREFLIGHT_REQUESTED",
        })))) throw Error("GUEST_CAPTURE_PREFLIGHT_CHECKPOINT_MISMATCH");
    const canCancelLocally = rawLocal !== null && rawPreflight === null && !requested && !snapshot.mapped;
    const [rawCancelRequest, rawReceipt, rawCancelled] = await Promise.all([
      deps.files.read(id, "cancel-requested"),
      deps.files.read(id, "cancellation-receipt"),
      deps.files.read(id, "cancelled"),
    ]);
    if (rawCancelled === null && (requested || rawCancelRequest !== null || rawReceipt !== null))
      noteGuestPublicationRequested(binding.sourceGuestLocalId);
    if (!requested && snapshot.mapped)
      throw Error("GUEST_CAPTURE_PUBLICATION_REQUIRED");
    if (requested && snapshot.mapped && requested.planSha256 !== snapshot.mapped.planSha256)
      throw Error("GUEST_CAPTURE_PUBLICATION_MISMATCH");
    const parsedCancel = rawCancelRequest === null ? null : cancellationRequestedSchema.parse(JSON.parse(rawCancelRequest));
    const localCancellation = parsedCancel?.basis === "LOCAL_UNSTARTED";
    if (localCancellation && (!canCancelLocally || rawReceipt !== null))
      throw Error("GUEST_CAPTURE_CANCELLATION_RECONCILIATION_REQUIRED");
    const cancellation = cancellationRequestedSchema.parse({
      ...originalPin, checkpoint: "CANCEL_REQUESTED",
      ...(localCancellation ? { basis: "LOCAL_UNSTARTED" } : {}),
    });
    if (rawCancelRequest !== null && rawCancelRequest !== canonical(cancellation))
      throw Error("GUEST_ADOPTION_CANCELLATION_CHECKPOINT_MISMATCH");
    let cancellationReceipt = null;
    if (rawReceipt !== null) {
      if (rawCancelRequest === null || snapshot.mapped)
        throw Error("GUEST_CAPTURE_CANCELLATION_RECONCILIATION_REQUIRED");
      cancellationReceipt = await validateCancellation(JSON.parse(rawReceipt), prepared, requested);
      if (canonical(cancellationReceipt) !== rawReceipt)
        throw Error("GUEST_CAPTURE_NONCANONICAL");
    }
    if (rawCancelled !== null && (!(localCancellation || cancellationReceipt) ||
        rawCancelled !== canonical(cancelledSchema.parse({
          ...cancellation, checkpoint: "CANCELLED",
          ...(cancellationReceipt ? { receiptSha256: cancellationReceipt.receiptSha256 } : {}),
        }))))
      throw Error("GUEST_CAPTURE_CANCELLATION_RECONCILIATION_REQUIRED");
    await deps.assertCurrent();
    return { ...snapshot, requested, cancelRequested: rawCancelRequest !== null,
      cancellationReceipt, cancelled: rawCancelled !== null, canCancelLocally, localCancellation,
      preparationSha256: prepared.preparationSha256 };
  }
  const api = {
    // Readback is recovery material only; it does not issue a fresh authority proof.
    read: () => pinned(async () => readLocalSnapshot(await load())),
    readLocalStatus: () => pinned(readLocalStatusWithinGate),
    readLocalStatusWithinGate,
    async beginCancellation(assertAuthorizedWithinGate: () => Promise<void>) {
      return pinned(async () => {
        const local = await readLocalStatusWithinGate();
        if (local.cancelRequested || local.mapped) return null;
        const marker = cancellationRequestedSchema.parse({
          ...expectedCancellation(local),
          checkpoint: "CANCEL_REQUESTED",
          preparationSha256: local.preparationSha256,
          ...(local.canCancelLocally ? { basis: "LOCAL_UNSTARTED" } : {}),
        });
        if (!local.canCancelLocally) await assertAuthorizedWithinGate();
        // Only a successful creator may dispatch; an uncertain local write is read-only recovery.
        noteGuestPublicationRequested(binding.sourceGuestLocalId);
        await deps.files.create(id, "cancel-requested", canonical(marker));
        if (await deps.files.read(id, "cancel-requested") !== canonical(marker))
          throw Error("GUEST_CAPTURE_WRITE_UNCONFIRMED");
        return local.canCancelLocally ? "LOCAL_UNSTARTED" as const : "SERVER" as const;
      });
    },
    finishLocalCancellation(closeCredentialWithinGate: () => Promise<void>) {
      return pinned(async () => {
        const local = await readLocalStatusWithinGate();
        if (!local.localCancellation || !local.canCancelLocally)
          throw Error("GUEST_CAPTURE_CANCELLATION_RECONCILIATION_REQUIRED");
        await closeCredentialWithinGate();
        await immutable("cancelled", cancelledSchema.parse({
          ...expectedCancellation(local), checkpoint: "CANCELLED", basis: "LOCAL_UNSTARTED",
          preparationSha256: local.preparationSha256,
        }));
      });
    },
    beginPreflight(assertFrozen: () => Promise<void>) {
      return pinned(async () => {
        const local = await readLocalStatusWithinGate();
        if (local.cancelRequested || local.requested)
          throw Error("GUEST_CAPTURE_CANCELLATION_RECONCILIATION_REQUIRED");
        await assertFrozen();
        await immutable("preflight-requested", localPreflightSchema.parse({
          ...expectedCancellation(local), checkpoint: "PREFLIGHT_REQUESTED",
          preparationSha256: local.preparationSha256,
        }));
      });
    },
    recordServerCancellation(raw: unknown) {
      return pinned(async () => {
        const local = await readLocalStatusWithinGate();
        if (!local.cancelRequested || local.localCancellation || local.mapped)
          throw Error("GUEST_CAPTURE_CANCELLATION_RECONCILIATION_REQUIRED");
        const receipt = await validateCancellation(raw, local, local.requested);
        await immutable("cancellation-receipt", receipt);
        return receipt;
      });
    },
    finishServerCancellation(assertRevokedWithinGate: () => Promise<void>) {
      return pinned(async () => {
        const local = await readLocalStatusWithinGate();
        if (!local.cancellationReceipt)
          throw Error("GUEST_CAPTURE_CANCELLATION_RECONCILIATION_REQUIRED");
        await assertRevokedWithinGate();
        await immutable("cancelled", cancelledSchema.parse({
          ...expectedCancellation(local), checkpoint: "CANCELLED",
          preparationSha256: local.preparationSha256,
          receiptSha256: local.cancellationReceipt.receiptSha256,
        }));
      });
    },
    async prepare(input: unknown) {
      await deps.assertCurrent();
      const result = await qualifyGuestCapturePreparation(input, deps.qualifyPartition);
      assertBinding(result.preparation);
      await deps.assertCurrent();
      return pinned(async () => {
        for (const other of await deps.files.listAttempts()) {
          if (other === id) continue;
          const previous = await deps.files.read(other, "prepared");
          if (previous === null) {
            await assertNoV2PreparationHistoryConflict(deps.files, binding.sourceGuestLocalId, other);
            continue;
          }
          if (await deps.files.read(other, "cancel-requested") !== null &&
              await deps.files.read(other, "cancelled") !== null) {
            const previousBinding = guestCaptureBindingSchema.strip().parse(JSON.parse(previous));
            if (previousBinding.sourceGuestLocalId !== binding.sourceGuestLocalId ||
                previousBinding.adoptionId !== other)
              throw Error("GUEST_CAPTURE_RECOVERY_SCOPE");
            const previousStatus = await createGuestCaptureAdoptionCheckpoint({
              ...deps, binding: previousBinding,
            }).readLocalStatusWithinGate();
            if (previousStatus.cancelled) continue;
          }
          if (await deps.isRetiredLegacyAttemptWithinGate?.(other)) continue;
          throw Error("GUEST_CAPTURE_OTHER_ATTEMPT_REQUIRES_RECONCILIATION");
        }
        const preparationSha256 = await guestCaptureDigest(canonical(result.preparation));
        if (await deps.files.read(id, "prepared") === null) {
          // Mark only new local work. An older PREPARED cannot prove no send.
          await assertNoV2PreparationHistoryConflict(deps.files, binding.sourceGuestLocalId, id);
          await immutable("preflight-local", localPreflightSchema.parse({
            ...expectedCancellation(result), checkpoint: "PREFLIGHT_LOCAL", preparationSha256,
          }));
        }
        await immutable("prepared", result.preparation);
        return { preparation: result.preparation, preparationSha256 };
      });
    },
    publicationRequest: () => pinned(async () => {
      const requested = await readPublicationRequest(await load());
      if (!requested && await deps.files.read(id, "cancel-requested") !== null)
        throw Error("GUEST_CAPTURE_CANCELLATION_RECONCILIATION_REQUIRED");
      return requested;
    }),
    beginPublication(input: unknown, preparationSha256: string, assertFrozenBeforePublication?: () => Promise<void>) {
      const request = guestAdoptionPublicationV2RequestSchema.parse(input);
      assertBinding(request);
      return pinned(async () => {
        const prepared = await load();
        if (prepared.preparationSha256 !== preparationSha256 ||
            prepared.preparation.inventorySha256 !== request.inventorySha256)
          throw Error("GUEST_CAPTURE_PUBLICATION_MISMATCH");
        const prior = await readPublicationRequest(prepared);
        if (await deps.files.read(id, "cancel-requested") !== null)
          throw Error("GUEST_CAPTURE_CANCELLATION_RECONCILIATION_REQUIRED");
        if (prior) {
          if (canonical(prior) !== canonical(request)) throw Error("GUEST_CAPTURE_IMMUTABLE_CONFLICT");
          return false;
        }
        if (await readMapped(prepared)) throw Error("GUEST_CAPTURE_ALREADY_PUBLISHED");
        const value = requestedSchema.parse({ ...request, checkpoint: "PUBLISH_REQUESTED", preparationSha256 });
        const text = canonical(value);
        await deps.assertCurrent();
        // Called under this gate, before the immutable request makes Guest editing unavailable.
        await assertFrozenBeforePublication?.();
        noteGuestPublicationRequested(binding.sourceGuestLocalId);
        // An uncertain create means read-only recovery. Only the successful creator can send.
        await deps.files.create(id, "publish-requested", text);
        if (await deps.files.read(id, "publish-requested") !== text)
          throw Error("GUEST_CAPTURE_WRITE_UNCONFIRMED");
        return true;
      });
    },
    async recordMapped(evidence: unknown) {
      if (!deps.qualifyPublication) throw Error("GUEST_CAPTURE_OWNING_PORT_CLOSED");
      const { prepared } = await mappedSnapshot();
      const proof = guestCapturePublicationProofSchema.parse(await deps.qualifyPublication({
        preparation: JSON.parse(prepared.raw), preparationSha256: prepared.preparationSha256, evidence,
      }));
      await deps.assertCurrent();
      assertBinding(proof);
      if (proof.preparationSha256 !== prepared.preparationSha256)
        throw Error("GUEST_CAPTURE_PUBLICATION_MISMATCH");
      const { schemaId: receiptSchemaId, outcome: _outcome, receipt: original, ...publication } = proof;
      const receipt = original && await validateGuestAdoptionReceiptV2(
        original, {
          ...binding, contractVersion: 2, inventorySha256: prepared.preparation.inventorySha256,
        }, tripCoreSha256Hex,
      );
      if (receipt && (receipt.outcome !== "PUBLISHED" ||
        receipt.receiptId !== proof.receiptId || receipt.receiptSha256 !== proof.receiptSha256 ||
        receipt.planSha256 !== proof.planSha256 || receipt.preparationSha256 !== proof.preparationSha256))
        throw Error("GUEST_CAPTURE_PUBLICATION_MISMATCH");
      const mapped = guestCaptureMappedSchema.parse({
        ...publication, schemaId: "otr.auth.guest-capture-checkpoint/1", checkpoint: "CAPTURE_MAPPED",
        receiptSchemaId, partitionSha256: prepared.preparation.partition.sha256,
        manifestSha256: prepared.partition.captureManifest.sha256,
      });
      return pinned(async () => {
        const current = await load();
        if (current.raw !== prepared.raw) throw Error("GUEST_CAPTURE_ORIGINAL_CHANGED");
        const requested = await readPublicationRequest(current);
        if (requested && requested.planSha256 !== mapped.planSha256)
          throw Error("GUEST_CAPTURE_PUBLICATION_MISMATCH");
        if (receipt) await immutable("publication-receipt", receipt);
        await immutable("capture-mapped", mapped);
        return mapped;
      });
    },
    async recordRestored(evidence: unknown) {
      if (!deps.verifyDestination || !deps.qualifyPublication)
        throw Error("GUEST_CAPTURE_OWNING_PORT_CLOSED");
      // Requalify server provenance on cold recovery; a local checkpoint is not authority.
      await api.recordMapped(evidence);
      const snapshot = await mappedSnapshot();
      if (!snapshot.mapped) throw Error("GUEST_CAPTURE_MAPPING_REQUIRED");
      const restored = guestCaptureRestoredSchema.parse(await deps.verifyDestination({
        mapped: JSON.parse(canonical(snapshot.mapped)), evidence,
      }));
      await deps.assertCurrent();
      const { destinationMetadataSha256: _digest, ...parent } = restored;
      if (canonical({ ...parent, checkpoint: "CAPTURE_MAPPED" }) !== canonical(snapshot.mapped))
        throw Error("GUEST_CAPTURE_RESTORE_MISMATCH");
      return pinned(async () => {
        const current = await load();
        if (current.raw !== snapshot.prepared.raw ||
            canonical(await readMapped(current)) !== canonical(snapshot.mapped))
          throw Error("GUEST_CAPTURE_ORIGINAL_CHANGED");
        await immutable("capture-restored", restored);
        return restored;
      });
    },
  };
  return api;
}

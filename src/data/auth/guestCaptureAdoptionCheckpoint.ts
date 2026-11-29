import { z } from "zod";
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
type Mapped = z.infer<typeof guestCaptureMappedSchema>;
type Prepared = Awaited<ReturnType<typeof readGuestCapturePreparation>>;

// Unmounted interface over existing immutable recovery files. It cannot publish or submit Capture.
export function createGuestCaptureAdoptionCheckpoint(deps: {
  binding: z.infer<typeof guestCaptureBindingSchema>;
  files: GuestRecoveryFiles;
  assertCurrent(): Promise<void>;
  qualifyPartition?: GuestCapturePartitionQualifier;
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
  async function load() {
    const raw = await deps.files.read(id, "prepared");
    if (raw === null) throw Error("GUEST_CAPTURE_PREPARATION_REQUIRED");
    const prepared = await readGuestCapturePreparation(JSON.parse(raw));
    assertBinding(prepared.preparation);
    if (canonical(prepared.preparation) !== raw) throw Error("GUEST_CAPTURE_NONCANONICAL");
    if (await deps.files.read(id, "cancelled") !== null ||
        await deps.files.read(id, "cancellation-receipt") !== null)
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
  async function readPublicationRequest(prepared: Awaited<ReturnType<typeof load>>) {
    const raw = await deps.files.read(id, "publish-requested");
    if (raw === null) return null;
    noteGuestPublicationRequested(binding.sourceGuestLocalId);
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
  const api = {
    // Readback is recovery material only; it does not issue a fresh authority proof.
    read: () => pinned(async () => readLocalSnapshot(await load())),
    // Owning startup scans already hold the Account gate. Never acquire it here.
    async readLocalStatusWithinGate() {
      await deps.assertCurrent();
      const prepared = await load();
      const requested = await readPublicationRequest(prepared);
      const snapshot = await readLocalSnapshot(prepared);
      if (!requested && snapshot.mapped) {
        noteGuestPublicationRequested(binding.sourceGuestLocalId);
        throw Error("GUEST_CAPTURE_PUBLICATION_REQUIRED");
      }
      if (requested && snapshot.mapped && requested.planSha256 !== snapshot.mapped.planSha256)
        throw Error("GUEST_CAPTURE_PUBLICATION_MISMATCH");
      await deps.assertCurrent();
      return { ...snapshot, requested };
    },
    async prepare(input: unknown) {
      await deps.assertCurrent();
      const result = await qualifyGuestCapturePreparation(input, deps.qualifyPartition);
      assertBinding(result.preparation);
      await deps.assertCurrent();
      return pinned(async () => {
        for (const other of await deps.files.listAttempts())
          if (other !== id && await deps.files.read(other, "prepared") !== null)
            throw Error("GUEST_CAPTURE_OTHER_ATTEMPT_REQUIRES_RECONCILIATION");
        await immutable("prepared", result.preparation);
        return { preparation: result.preparation, preparationSha256: await guestCaptureDigest(canonical(result.preparation)) };
      });
    },
    publicationRequest: () => pinned(async () => readPublicationRequest(await load())),
    beginPublication(input: unknown, preparationSha256: string, assertFrozenBeforePublication?: () => Promise<void>) {
      const request = guestAdoptionPublicationV2RequestSchema.parse(input);
      assertBinding(request);
      return pinned(async () => {
        const prepared = await load();
        if (prepared.preparationSha256 !== preparationSha256 ||
            prepared.preparation.inventorySha256 !== request.inventorySha256)
          throw Error("GUEST_CAPTURE_PUBLICATION_MISMATCH");
        const prior = await readPublicationRequest(prepared);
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
      const { schemaId: receiptSchemaId, outcome: _outcome, ...publication } = proof;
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

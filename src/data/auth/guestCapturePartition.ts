import { z } from "zod";
import { canonicalCoreJson, type Json } from "@/domain/trip/tripCoreV2Json";
import { coreHash, coreUuid } from "@/domain/trip/tripCoreV2";
import { tripCoreSha256Hex } from "../repositories/tripCoreSha256";
import { guestSourceCheckpointSchema } from "./guestTripP1SourceSchema";
import { guestAdoptionDraftEntriesSchema, verifyGuestAdoptionDraftEntries } from "./guestAdoptionPreparation";

export const guestCaptureBindingSchema = z.strictObject({
  sourceGuestLocalId: coreUuid,
  targetAccountId: coreUuid,
  adoptionId: coreUuid,
});
export const guestCapturePartitionSchema = guestCaptureBindingSchema.extend({
  schemaId: z.literal("otr.auth.guest-adoption-partition/1"),
  inventorySha256: coreHash,
  serverProjection: guestSourceCheckpointSchema,
  captureManifest: guestSourceCheckpointSchema,
});
export const guestCapturePreparationSchema = guestCaptureBindingSchema.extend({
  schemaId: z.literal("otr.auth.guest-adoption-recovery/4"),
  sourceKind: z.literal("GUEST"),
  checkpoint: z.literal("PREPARED"),
  inventorySha256: coreHash,
  partition: guestSourceCheckpointSchema,
  source: guestSourceCheckpointSchema,
  tripIds: z.array(coreUuid),
  drafts: guestAdoptionDraftEntriesSchema.shape.drafts,
});
export type GuestCapturePreparation = z.infer<typeof guestCapturePreparationSchema>;
export const guestCapturePartitionProofSchema = guestCaptureBindingSchema.extend({
  inventorySha256: coreHash,
  serverProjectionSha256: coreHash,
  manifestSha256: coreHash,
  tripIds: z.array(coreUuid),
});
export type GuestCapturePartitionProof = z.infer<typeof guestCapturePartitionProofSchema>;
export const canonicalGuestCapture = (value: unknown) => canonicalCoreJson(value as Json);
export const guestCaptureDigest = (text: string) =>
  tripCoreSha256Hex(new TextEncoder().encode(text));

export async function readGuestCaptureCanonical(input: unknown) {
  const record = guestSourceCheckpointSchema.parse(input);
  const value: unknown = JSON.parse(record.canonicalText);
  if (canonicalGuestCapture(value) !== record.canonicalText ||
      new TextEncoder().encode(record.canonicalText).byteLength !== record.bytes ||
      await guestCaptureDigest(record.canonicalText) !== record.sha256)
    throw Error("GUEST_CAPTURE_CHECKPOINT_INTEGRITY");
  return value;
}

// Structural checks do not establish registry, complete coverage or publication authority.
export async function readGuestCapturePreparation(input: unknown) {
  const preparation = guestCapturePreparationSchema.parse(input);
  const partition = guestCapturePartitionSchema.parse(
    await readGuestCaptureCanonical(preparation.partition),
  );
  const projection = await readGuestCaptureCanonical(partition.serverProjection);
  const manifest = await readGuestCaptureCanonical(partition.captureManifest);
  const binding = guestCaptureBindingSchema.strip().parse(preparation);
  if (canonicalGuestCapture(guestCaptureBindingSchema.strip().parse(partition)) !== canonicalGuestCapture(binding) ||
      preparation.inventorySha256 !== partition.inventorySha256 ||
      canonicalGuestCapture(preparation.source) !== canonicalGuestCapture(partition.serverProjection) ||
      new Set(preparation.tripIds).size !== preparation.tripIds.length)
    throw Error("GUEST_CAPTURE_PARTITION_BINDING");
  await verifyGuestAdoptionDraftEntries(preparation);
  const expected = guestCapturePartitionProofSchema.parse({
    ...binding,
    inventorySha256: partition.inventorySha256,
    serverProjectionSha256: partition.serverProjection.sha256,
    manifestSha256: partition.captureManifest.sha256,
    tripIds: preparation.tripIds,
  });
  return { preparation, partition, projection, manifest, expected };
}

export type GuestCapturePartitionQualifier = (
  input: Awaited<ReturnType<typeof readGuestCapturePreparation>>,
) => Promise<GuestCapturePartitionProof>;

// Only a trusted Capture/Core composition can supply complete partition/schema qualification.
export async function qualifyGuestCapturePreparation(
  input: unknown,
  qualifyPartition?: GuestCapturePartitionQualifier,
) {
  if (!qualifyPartition) throw Error("GUEST_CAPTURE_OWNING_PORT_CLOSED");
  const result = await readGuestCapturePreparation(input);
  const proof = guestCapturePartitionProofSchema.parse(await qualifyPartition(
    JSON.parse(JSON.stringify(result)),
  ));
  if (canonicalGuestCapture(proof) !== canonicalGuestCapture(result.expected))
    throw Error("GUEST_CAPTURE_PARTITION_PROOF_MISMATCH");
  return result;
}

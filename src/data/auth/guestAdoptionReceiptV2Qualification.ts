import { coreHash } from "@/domain/trip/tripCoreV2";
import { canonicalCoreJson, type Json } from "@/domain/trip/tripCoreV2Json";
import { guestAdoptionStatusV2RequestSchema, guestAdoptionStatusV2ResultSchema,
  guestAdoptionReceiptV2Schema, validateGuestAdoptionReceiptV2 } from "@/domain/auth/guestAdoptionReceiptV2";
import { guestSourceCheckpointSchema } from "./guestTripP1SourceSchema";
import { qualifyGuestCapturePreparation, readGuestCaptureCanonical,
  type GuestCapturePartitionQualifier } from "./guestCapturePartition";
import { qualifyGuestTripP1ProjectionV2, type GuestTripP1ProjectionRegistryQualifier } from "./guestTripP1ProjectionV2";
import { verifyGuestAdoptionReceiptCoverage } from "./guestAdoptionReceiptQualification";

type Binding = ReturnType<typeof guestAdoptionStatusV2RequestSchema.parse>;
export type GuestAdoptionV2RecoveryPorts = {
  assertCurrent(): Promise<void>;
  qualifyPartition?: GuestCapturePartitionQualifier;
  qualifyRegistry?: GuestTripP1ProjectionRegistryQualifier;
  // Trusted normal Auth composition must read both through existing authenticated authority.
  // This callback is not supplied by request bodies, stored JSON or a feature screen.
  readAuthenticatedPublication?(input: Binding & { receiptId: string; receiptSha256: string }): Promise<{
    status: unknown; receipt: unknown;
  }>;
};
const canonical = (value: unknown) => canonicalCoreJson(value as Json);

// Pure, unmounted recovery verifier. No dispatch, Session change, restore or Capture write.
export async function qualifyGuestAdoptionReceiptV2ForRecovery(
  rawReceipt: unknown,
  rawCheckpoint: unknown,
  rawExpected: unknown,
  expectedPlanSha256: string,
  hash: (bytes: Uint8Array) => Promise<string>,
  ports: GuestAdoptionV2RecoveryPorts,
) {
  if (!ports.qualifyPartition || !ports.qualifyRegistry || !ports.readAuthenticatedPublication)
    throw Error("GUEST_ADOPTION_V2_OWNING_PORT_CLOSED");
  const readPublication = ports.readAuthenticatedPublication;
  const qualifyPartition = ports.qualifyPartition, qualifyRegistry = ports.qualifyRegistry;
  const assertCurrent = ports.assertCurrent;
  // Snapshot caller evidence before the first asynchronous boundary.
  const expected = guestAdoptionStatusV2RequestSchema.parse(rawExpected);
  const receiptSnapshot = guestAdoptionReceiptV2Schema.parse(rawReceipt);
  const checkpoint = guestSourceCheckpointSchema.parse(rawCheckpoint);
  const planSha256 = coreHash.parse(expectedPlanSha256);
  await assertCurrent();
  const rawPreparation = await readGuestCaptureCanonical(checkpoint);
  const { preparation, partition } = await qualifyGuestCapturePreparation(rawPreparation, qualifyPartition);
  await assertCurrent();
  const actual = { contractVersion: 2, sourceGuestLocalId: preparation.sourceGuestLocalId,
    targetAccountId: preparation.targetAccountId, adoptionId: preparation.adoptionId,
    inventorySha256: preparation.inventorySha256 };
  if (canonical(actual) !== canonical(expected)) throw Error("GUEST_ADOPTION_V2_LOCAL_BINDING_MISMATCH");
  const source = await qualifyGuestTripP1ProjectionV2(partition.serverProjection,
    { ...preparationBinding(preparation), tripIds: preparation.tripIds }, qualifyRegistry);
  await assertCurrent();
  const receipt = await validateGuestAdoptionReceiptV2(receiptSnapshot, expected, hash);
  if (receipt.outcome !== "PUBLISHED") throw Error("GUEST_ADOPTION_V2_PUBLICATION_REQUIRED");
  if (receipt.preparationSha256 !== await hash(new TextEncoder().encode(canonical(preparation))) ||
      receipt.planSha256 !== planSha256)
    throw Error("GUEST_ADOPTION_V2_PREPARATION_PLAN_MISMATCH");
  await verifyGuestAdoptionReceiptCoverage(source, receipt, hash);
  await assertCurrent();
  const provenance = await readPublication({ ...expected, receiptId: receipt.receiptId, receiptSha256: receipt.receiptSha256 });
  await assertCurrent();
  const status = guestAdoptionStatusV2ResultSchema.parse(provenance.status);
  const reread = await validateGuestAdoptionReceiptV2(provenance.receipt, expected, hash);
  if (status.status !== "PUBLISHED" || canonical(guestAdoptionStatusV2RequestSchema.parse(statusBinding(status))) !== canonical(expected) ||
      status.receipt.receiptId !== receipt.receiptId || status.receipt.receiptSha256 !== receipt.receiptSha256 ||
      canonical(reread) !== canonical(receipt)) throw Error("GUEST_ADOPTION_V2_PUBLICATION_MISMATCH");
  await assertCurrent();
  return Object.freeze({ receipt, source, authority: "NONE" as const, nextAction: "VERIFY_PUBLISHED_READBACK" as const,
    publication: Object.freeze({ ...expected, schemaId: "otr.auth.guest-adoption-receipt/2" as const,
      outcome: "PUBLISHED" as const, preparationSha256: receipt.preparationSha256, planSha256: receipt.planSha256,
      receiptId: receipt.receiptId, receiptSha256: receipt.receiptSha256 }) });
}

function preparationBinding(value: { sourceGuestLocalId: string; targetAccountId: string; adoptionId: string; inventorySha256: string }) {
  return { sourceGuestLocalId: value.sourceGuestLocalId, targetAccountId: value.targetAccountId,
    adoptionId: value.adoptionId, inventorySha256: value.inventorySha256 };
}
function statusBinding(value: Binding) {
  return { contractVersion: value.contractVersion, ...preparationBinding(value) };
}

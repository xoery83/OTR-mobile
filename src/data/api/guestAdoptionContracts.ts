import { z } from "zod";
import { coreHash, coreUuid } from "@/domain/trip/tripCoreV2";
import { guestAdoptionPreflightGrantSchema, guestAdoptionPreflightV2GrantSchema } from "@/domain/auth/guestAdoptionPreflight";
import { guestAdoptionStatusV2RequestSchema } from "@/domain/auth/guestAdoptionReceiptV2";
import { guestAdoptionStatusRequestSchema } from "@/domain/auth/guestAdoptionStatus";
import { guestSourceCheckpointSchema } from "@/data/auth/guestTripP1SourceSchema";

export const guestAdoptionContractVersionHeader = "X-OTR-Guest-Adoption-Version";
export const guestAdoptionTargetConfirmationHeader = "X-OTR-Guest-Target-Confirmed";
export const guestAdoptionStageRequestSchema = z.strictObject({
  grant: guestAdoptionPreflightGrantSchema,
  preparation: guestSourceCheckpointSchema,
});
export const guestAdoptionStageResultSchema = guestAdoptionStatusRequestSchema.extend({
  status: z.literal("STAGED"),
  grantId: coreUuid,
  preparationSha256: coreHash,
  planSha256: coreHash,
});
export const guestAdoptionPublicationRequestSchema =
  guestAdoptionStatusRequestSchema.extend({ planSha256: coreHash });


export const guestAdoptionStageV2RequestSchema = guestAdoptionStageRequestSchema.extend({
  grant: guestAdoptionPreflightV2GrantSchema,
});
export const guestAdoptionStageV2ResultSchema = guestAdoptionStageResultSchema.extend({
  contractVersion: z.literal(2),
});
export const guestAdoptionPublicationV2RequestSchema =
  guestAdoptionStatusV2RequestSchema.extend({ planSha256: coreHash });
export const guestAdoptionReceiptV2RequestSchema = guestAdoptionStatusV2RequestSchema.extend({
  receiptId: coreUuid,
  receiptSha256: coreHash,
});

import { z } from "zod";
import { coreHashValue } from "../trip/tripCoreV2Read";
import { canonicalCoreJson, type Json } from "../trip/tripCoreV2Json";
import { guestAdoptionStatusRequestSchema, guestAdoptionStatusResultSchema } from "./guestAdoptionStatus";
import { guestAdoptionReceiptSchema, validateGuestAdoptionReceiptReferences } from "./guestAdoptionReceipt";

// Explicit new envelopes; v1 callers and hash domain are unchanged.
export const guestAdoptionStatusV2RequestSchema = guestAdoptionStatusRequestSchema.extend({ contractVersion: z.literal(2) });
const statusVersion = { contractVersion: z.literal(2) };
export const guestAdoptionStatusV2ResultSchema = z.discriminatedUnion("status", [
  guestAdoptionStatusResultSchema.options[0].extend(statusVersion),
  guestAdoptionStatusResultSchema.options[1].extend(statusVersion),
  guestAdoptionStatusResultSchema.options[2].extend(statusVersion),
  guestAdoptionStatusResultSchema.options[3].extend(statusVersion),
]);
const receiptVersion = { contractVersion: z.literal(2), schemaId: z.literal("otr.auth.guest-adoption-receipt/2") };
export const guestAdoptionReceiptV2Schema = z.discriminatedUnion("outcome", [
  guestAdoptionReceiptSchema.options[0].extend({
    ...receiptVersion,
    // A prepared v2 partition can contain only local CREATE drafts.
    trips: z.array(guestAdoptionReceiptSchema.options[0].shape.trips.element),
  }),
  guestAdoptionReceiptSchema.options[1].extend(receiptVersion),
]).superRefine(validateGuestAdoptionReceiptReferences);
export type GuestAdoptionReceiptV2 = z.infer<typeof guestAdoptionReceiptV2Schema>;

// Integrity only. A receipt hash, including a valid v2 hash, cannot grant adoption authority.
export async function validateGuestAdoptionReceiptV2(
  input: unknown,
  expectedInput: unknown,
  hash: (bytes: Uint8Array) => Promise<string>,
) {
  const expected = guestAdoptionStatusV2RequestSchema.parse(expectedInput);
  const receipt = guestAdoptionReceiptV2Schema.parse(input);
  const binding = Object.fromEntries(Object.keys(expected).map(key => [key, receipt[key as keyof GuestAdoptionReceiptV2]]));
  if (canonicalCoreJson(binding as Json) !== canonicalCoreJson(expected as Json))
    throw Error("GUEST_ADOPTION_V2_RECEIPT_BINDING_MISMATCH");
  const { receiptSha256, ...unsigned } = receipt;
  if (await coreHashValue("otr-auth-guest-adoption-receipt-v2", unsigned as Json, hash) !== receiptSha256)
    throw Error("GUEST_ADOPTION_V2_RECEIPT_HASH_MISMATCH");
  return receipt;
}

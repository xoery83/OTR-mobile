import { z } from "zod";
import { coreUuid } from "@/domain/trip/tripCoreV2";
import type { TripInvitationSnapshot } from "./tripInvitationSnapshot";
import type { ClaimResolutionScope } from "./claimResolutionContracts";

const time = z.iso.datetime({ offset: true });
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const issueFields = z.strictObject({
  operationId: coreUuid, expiresAt: time.nullable(), maxUses: z.number().int().min(1).max(2147483647).nullable(),
  lifetime: z.literal("TRIP").optional(),
});
export const generalInviteIssueSchema = issueFields.extend({
  expectedInviteId: coreUuid.nullable().optional(),
}).refine(value => value.lifetime === "TRIP"
  ? value.expiresAt === null && value.expectedInviteId !== undefined
  : value.expectedInviteId === undefined);
export const generalInviteReceiptSchema = z.strictObject({
  receiptVersion: z.literal(3), operationId: coreUuid, actorAccountId: coreUuid, tripId: coreUuid, inviteId: coreUuid,
  intentDigest: digest, sourceFingerprint: digest, purpose: z.literal("PERSON_CLAIM"), outcome: z.literal("GENERAL_INVITE_ISSUED"),
  expiresAt: time, maxUses: issueFields.shape.maxUses, acceptedAt: time,
});
export const generalInviteResultSchema = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("RECORDED"), receipt: generalInviteReceiptSchema }),
  z.strictObject({ status: z.literal("CONFLICT") }), z.strictObject({ status: z.literal("DENIED") }),
  z.strictObject({ status: z.literal("CLOSED") }), z.strictObject({ status: z.literal("UNAVAILABLE") }),
]);
export const generalInviteLifecycleSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("CLOSE"), operationId: coreUuid, inviteId: coreUuid, lifetime: issueFields.shape.lifetime }),
  issueFields.extend({ kind: z.literal("ROTATE"), inviteId: coreUuid })
    .refine(value => value.lifetime !== "TRIP" || value.expiresAt === null),
]);
const lifecycleBase = generalInviteReceiptSchema.omit({ outcome: true, expiresAt: true, maxUses: true });
const closedReceipt = lifecycleBase.extend({ outcome: z.literal("GENERAL_INVITE_CLOSED") });
const rotatedReceipt = lifecycleBase.extend({
  outcome: z.literal("GENERAL_INVITE_ROTATED"),
  replacement: generalInviteReceiptSchema,
});
export const generalInviteLifecycleReceiptSchema = z.discriminatedUnion("outcome", [closedReceipt, rotatedReceipt]);
export const generalInviteLifecycleResultSchema = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("RECORDED"), receipt: generalInviteLifecycleReceiptSchema }),
  generalInviteResultSchema.options[1], generalInviteResultSchema.options[2],
  generalInviteResultSchema.options[3], generalInviteResultSchema.options[4],
]);
export const generalInviteOperationReceiptSchema = z.discriminatedUnion("outcome", [
  generalInviteReceiptSchema, closedReceipt, rotatedReceipt,
]);
export const generalInviteRecoverySchema = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("FOUND"), receipt: generalInviteOperationReceiptSchema }),
  z.strictObject({ status: z.literal("ABSENT_UNCONFIRMED") }), z.strictObject({ status: z.literal("CONFLICT") }),
  z.strictObject({ status: z.literal("CLOSED") }), z.strictObject({ status: z.literal("UNAVAILABLE") }),
]);
export const generalInviteDeliverySchema = z.strictObject({
  accountId: coreUuid, tripId: coreUuid, operationId: coreUuid, inviteId: coreUuid, token: z.string().min(1), expiresAt: time,
});
export type GeneralInviteIssue = z.infer<typeof generalInviteIssueSchema>;
export function generalInviteReceiptForOriginal(scope: ClaimResolutionScope, original: GeneralInviteIssue, raw: unknown) {
  const receipt = generalInviteReceiptSchema.parse(raw);
  if (receipt.actorAccountId !== scope.actorAccountId || receipt.tripId !== scope.tripId || receipt.operationId !== original.operationId ||
      receipt.maxUses !== original.maxUses || (original.expiresAt !== null && Date.parse(receipt.expiresAt) !== Date.parse(original.expiresAt)))
    throw Error("GENERAL_INVITE_RECEIPT_BINDING");
  return receipt;
}
export type GeneralInviteLifecycle = z.infer<typeof generalInviteLifecycleSchema>;
export function generalInviteLifecycleReceiptForOriginal(scope: ClaimResolutionScope, original: GeneralInviteLifecycle, raw: unknown) {
  const receipt = generalInviteLifecycleReceiptSchema.parse(raw);
  if (receipt.actorAccountId !== scope.actorAccountId || receipt.tripId !== scope.tripId ||
      receipt.operationId !== original.operationId || receipt.inviteId !== original.inviteId ||
      (original.kind === "CLOSE") !== (receipt.outcome === "GENERAL_INVITE_CLOSED"))
    throw Error("GENERAL_INVITE_LIFECYCLE_BINDING");
  if (original.kind === "ROTATE" && receipt.outcome === "GENERAL_INVITE_ROTATED") {
    const { replacement } = receipt;
    if (replacement.inviteId === receipt.inviteId || replacement.operationId === receipt.operationId)
      throw Error("GENERAL_INVITE_LIFECYCLE_BINDING");
    generalInviteReceiptForOriginal(scope, {
      operationId: replacement.operationId, expiresAt: original.expiresAt, maxUses: original.maxUses,
    }, replacement);
  }
  return receipt;
}
export const generalInviteCommandSchema = z.union([generalInviteIssueSchema, generalInviteLifecycleSchema]);
export type GeneralInviteCommand = z.infer<typeof generalInviteCommandSchema>;
export function generalInviteOperationReceiptForOriginal(scope: ClaimResolutionScope, original: GeneralInviteCommand, raw: unknown) {
  return "kind" in original ? generalInviteLifecycleReceiptForOriginal(scope, original, raw)
    : generalInviteReceiptForOriginal(scope, original, raw);
}

export function shareableGeneralInviteReceipt(receipt: z.infer<typeof generalInviteOperationReceiptSchema> | null) {
  if (!receipt || receipt.outcome === "GENERAL_INVITE_CLOSED") return null;
  return receipt.outcome === "GENERAL_INVITE_ROTATED" ? receipt.replacement : receipt;
}
export interface GeneralInviteAuthority {
  issue(scope: ClaimResolutionScope, input: GeneralInviteIssue): Promise<z.infer<typeof generalInviteResultSchema>>;
  lifecycle?(scope: ClaimResolutionScope, input: GeneralInviteLifecycle): Promise<z.infer<typeof generalInviteLifecycleResultSchema>>;
  recover(scope: ClaimResolutionScope, operationId: string): Promise<z.infer<typeof generalInviteRecoverySchema>>;
  current?(scope: ClaimResolutionScope): Promise<TripInvitationSnapshot | null>;
  delivery(scope: ClaimResolutionScope, operationId: string): Promise<z.infer<typeof generalInviteDeliverySchema> | null>;
}

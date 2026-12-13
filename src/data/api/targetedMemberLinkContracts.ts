import { z } from "zod";
import { coreUuid } from "../../domain/trip/tripCoreV2";
import {
  claimResolutionReceiptSchema,
  claimResolutionScopeSchema,
} from "./claimResolutionContracts";

const token = z.string().regex(/^[a-f0-9]{64}$/);
const person = { personId: coreUuid };
const source = { inviteId: coreUuid, token };
const reference = {
  tripId: coreUuid,
  inviteId: coreUuid,
  personId: coreUuid,
  expiresAt: z.iso.datetime({ offset: true }),
};
export const targetedMemberLinkInput = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("SEARCH"),
    query: z.string().trim().min(1).max(120),
  }),
  z.strictObject({ action: z.literal("CURRENT"), ...person }),
  z.strictObject({
    action: z.literal("ISSUE"),
    ...person,
    operationId: coreUuid,
    replaceInviteId: coreUuid.optional(),
  }),
  z.strictObject({ action: z.literal("REVOKE"), ...person, inviteId: coreUuid }),
  z.strictObject({ action: z.literal("INSPECT"), ...source }),
  z.strictObject({
    action: z.literal("ACCEPT"),
    ...source,
    ...person,
    operationId: coreUuid,
    explicitConsent: z.literal(true),
  }),
]);
export const targetedMemberHistoryMatches = z
  .array(
    z.strictObject({
      accountId: coreUuid,
      rank: z.union([z.literal(0), z.literal(1), z.literal(2)]),
    }),
  )
  .max(100);
export const targetedMemberLinkDelivery = z.strictObject({ ...reference, token });
export const targetedMemberLinkPreview = z.strictObject({
  ...reference,
  tripName: z.string().min(1).max(256),
  personName: z.string().min(1).max(256),
});
export const targetedMemberLinkRevoked = z.strictObject({ inviteId: coreUuid });
export const targetedMemberLinkAccepted = claimResolutionReceiptSchema.refine(
  (receipt) =>
    receipt.outcome === "LINKED" &&
    receipt.commandKind === "SUBMIT_PENDING_CLAIM" &&
    receipt.effects.linkedPersonId !== null &&
    receipt.effects.personCreateReceipt === null,
);
export type TargetedMemberLinkInput = z.infer<typeof targetedMemberLinkInput>;
export type TargetedMemberLinkAuthority = (
  scope: z.infer<typeof claimResolutionScopeSchema>,
  input: TargetedMemberLinkInput,
) => Promise<unknown>;
export function parseTargetedMemberLinkResult(
  scope: z.infer<typeof claimResolutionScopeSchema>,
  input: TargetedMemberLinkInput,
  raw: unknown,
) {
  if (input.action === "SEARCH") {
    const matches = targetedMemberHistoryMatches.parse(raw);
    if (
      matches.some((match) => match.accountId === scope.actorAccountId) ||
      new Set(matches.map((match) => match.accountId)).size !== matches.length
    )
      throw Error("MEMBER_LINK_HISTORY_SCOPE");
    return matches;
  }
  if (input.action === "ACCEPT") {
    const v = targetedMemberLinkAccepted.parse(raw);
    if (
      v.actorAccountId !== scope.actorAccountId ||
      v.tripId !== scope.tripId ||
      v.operationId !== input.operationId ||
      v.requestId !== input.operationId ||
      v.effects.linkedPersonId !== input.personId
    )
      throw Error("MEMBER_LINK_RECEIPT_SCOPE");
    return v;
  }
  if (input.action === "REVOKE") {
    const v = targetedMemberLinkRevoked.parse(raw);
    if (v.inviteId !== input.inviteId) throw Error("MEMBER_LINK_SCOPE");
    return v;
  }
  const v =
    input.action === "INSPECT"
      ? targetedMemberLinkPreview.parse(raw)
      : targetedMemberLinkDelivery.parse(raw);
  if (
    v.tripId !== scope.tripId ||
    ("inviteId" in input && v.inviteId !== input.inviteId) ||
    ("personId" in input && v.personId !== input.personId)
  )
    throw Error("MEMBER_LINK_SCOPE");
  return v;
}

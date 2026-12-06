import { z } from "zod";
import { coreUuid } from "../trip/tripCoreV2";
import {
  personCloudCreateSchema,
  personCloudCreateCommandSchema, personCloudCreateCommandReceiptSchema,
} from "../trip/tripPersonCloudCreate";

export const unlistedClaimSupportHeader = "X-OTR-Unlisted-Claim";

const revision = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const time = z.iso.datetime({ offset: true });
export const claimResolutionScopeSchema = z.strictObject({
  actorAccountId: coreUuid,
  tripId: coreUuid,
});
const requestedIdentity = { requestedPersonId: coreUuid.nullable(), requestedDisplayName: personCloudCreateSchema.shape.displayName.optional() };
const validRequestedIdentity = (value: { requestedPersonId: string | null; requestedDisplayName?: string }) =>
  value.requestedPersonId === null ? !!value.requestedDisplayName : value.requestedDisplayName === undefined;
export const pendingClaimPreviewInputSchema = z.strictObject({
  requestId: coreUuid,
  inviteId: coreUuid,
  ...requestedIdentity,
}).refine(validRequestedIdentity);
export const pendingClaimPreviewSchema = pendingClaimPreviewInputSchema.safeExtend({
  tripId: coreUuid,
  claimantAccountId: coreUuid,
  proposedAccess: z.enum(["READ", "COLLABORATE"]),
  previewDigest: digest,
  expiresAt: time,
});
const proposal = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("UNLISTED"), displayName: personCloudCreateSchema.shape.displayName }),
  z.strictObject({ kind: z.literal("EXISTING_PERSON"), personId: coreUuid }),
  z.strictObject({ kind: z.literal("NEW_PERSON"), create: personCloudCreateCommandSchema }),
]);
const decision = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("CONFIRM") }),
  z.strictObject({ kind: z.literal("CHOOSE_ANOTHER"), personId: coreUuid }),
  z.strictObject({ kind: z.literal("CREATE_NEW"), create: personCloudCreateCommandSchema }),
  z.strictObject({ kind: z.literal("REJECT") }),
]);
const state = z.enum([
  "PENDING_REVIEW",
  "AWAITING_CONSENT",
  "LINKED",
  "REJECTED",
  "EXPIRED",
]);
const grant = z.strictObject({
  grantId: coreUuid,
  requestId: coreUuid,
  tripId: coreUuid,
  claimantAccountId: coreUuid,
  revision,
  access: z.literal("SHARED_READ_ONLY"),
  state: z.enum(["ACTIVE", "REVOKED", "EXPIRED"]),
  expiresAt: time,
});
const revocation = z
  .strictObject({
    operationId: coreUuid,
    requestId: coreUuid,
    grantId: coreUuid,
    tripId: coreUuid,
    claimantAccountId: coreUuid,
    beforeRevision: revision,
    afterRevision: revision,
    reason: z.enum(["REQUEST_REJECTED", "REQUEST_LINKED"]),
    effectiveAt: time,
  })
  .refine((v) => v.afterRevision === v.beforeRevision + 1, "CLAIM_GRANT_REVISION");
export const claimRequestSnapshotSchema = z
  .strictObject({
    requestId: coreUuid,
    tripId: coreUuid,
    claimantAccountId: coreUuid,
    originalPersonId: coreUuid.nullable(),
    revision,
    state,
    proposal,
    proposalRevision: revision,
    proposalOperationId: coreUuid,
    proposedByAccountId: coreUuid,
    proposalDigest: digest,
    proposedAccess: z.enum(["READ", "COLLABORATE"]),
    consent: z.strictObject({
      state: z.enum(["REQUIRED", "RECORDED"]),
      proposalDigest: digest,
      operationId: coreUuid.nullable(),
    }),
    provisionalGrant: grant.nullable(),
    expiresAt: time,
  })
  .superRefine((v, c) => {
    if (
      v.consent.proposalDigest !== v.proposalDigest ||
      (v.consent.state === "RECORDED") !== (v.consent.operationId !== null) ||
      (v.state === "LINKED" && v.consent.state !== "RECORDED") ||
      (v.proposal.kind === "UNLISTED" && (v.originalPersonId !== null || !["PENDING_REVIEW", "REJECTED", "EXPIRED"].includes(v.state))) ||
      (v.proposal.kind === "NEW_PERSON" && v.proposal.create.tripId !== v.tripId) ||
      (v.provisionalGrant &&
        (v.provisionalGrant.requestId !== v.requestId ||
          v.provisionalGrant.tripId !== v.tripId ||
          v.provisionalGrant.claimantAccountId !== v.claimantAccountId ||
          (["LINKED", "REJECTED", "EXPIRED"].includes(v.state) &&
            v.provisionalGrant.state === "ACTIVE")))
    )
      c.addIssue({ code: "custom", message: "CLAIM_REQUEST_BINDING" });
  });
const intent = { operationId: coreUuid, requestId: coreUuid };
export const claimResolutionCommandSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    ...intent,
    kind: z.literal("SUBMIT_PENDING_CLAIM"),
    expectedRevision: z.null(),
    inviteId: coreUuid,
    ...requestedIdentity,
    expectedPreviewDigest: digest,
    explicitConsent: z.literal(true),
  }).refine(validRequestedIdentity),
  z.strictObject({
    ...intent,
    kind: z.literal("RESOLVE_CLAIM_REQUEST"),
    expectedRevision: revision,
    decision,
  }),
  z.strictObject({
    ...intent,
    kind: z.literal("CONSENT_TO_RESOLUTION"),
    expectedRevision: revision,
    proposalDigest: digest,
    explicitConsent: z.literal(true),
  }),
]);
// Additive candidate only: never feed this variant into the existing v1 receipt parser/store.
export const claimResolutionReceiptSchema = z
  .strictObject({
    receiptVersion: z.literal(2),
    operationId: coreUuid,
    actorAccountId: coreUuid,
    tripId: coreUuid,
    requestId: coreUuid,
    intentDigest: digest,
    commandKind: z.enum([
      "SUBMIT_PENDING_CLAIM",
      "RESOLVE_CLAIM_REQUEST",
      "CONSENT_TO_RESOLUTION",
    ]),
    beforeRevision: revision.nullable(),
    afterRevision: revision,
    outcome: state,
    acceptedAt: time,
    effects: z.strictObject({
      linkedPersonId: coreUuid.nullable(),
      personCreateReceipt: personCloudCreateCommandReceiptSchema.nullable(),
      provisionalRevocation: revocation.nullable(),
    }),
  })
  .superRefine((v, c) => {
    const child = v.effects.personCreateReceipt;
    const revoke = v.effects.provisionalRevocation;
    if (
      v.afterRevision !== (v.beforeRevision === null ? 1 : v.beforeRevision + 1) ||
      (v.outcome === "LINKED") !== (v.effects.linkedPersonId !== null) ||
      (child &&
        (v.outcome !== "LINKED" ||
          child.request.tripId !== v.tripId ||
          child.person.personId !== v.effects.linkedPersonId ||
          child.request.operationId === v.operationId)) ||
      (revoke &&
        (revoke.operationId !== v.operationId ||
          revoke.requestId !== v.requestId ||
          revoke.tripId !== v.tripId ||
          (revoke.reason === "REQUEST_REJECTED"
            ? v.outcome !== "REJECTED"
            : v.outcome !== "LINKED")))
    )
      c.addIssue({ code: "custom", message: "CLAIM_RESOLUTION_RECEIPT_BINDING" });
  });
const refusal = z.strictObject({ status: z.enum(["DENIED", "CLOSED", "UNAVAILABLE"]) });
export const claimResolutionResultSchema = z.union([
  z.strictObject({
    status: z.literal("RECORDED"),
    receipt: claimResolutionReceiptSchema,
    snapshot: claimRequestSnapshotSchema.nullable(),
  }),
  z.strictObject({ status: z.literal("CONFLICT"), currentRevision: revision.nullable() }),
  refusal,
]);
export const claimResolutionRecoveryInputSchema = z.strictObject({
  ...intent,
  intentDigest: digest,
});
export const claimResolutionRecoverySchema = z.union([
  z.strictObject({ status: z.literal("FOUND"), receipt: claimResolutionReceiptSchema }),
  z.strictObject({
    status: z.enum(["ABSENT_UNCONFIRMED", "CONFLICT", "DENIED", "CLOSED", "UNAVAILABLE"]),
  }),
]);
export type ClaimResolutionScope = z.infer<typeof claimResolutionScopeSchema>;
export type ClaimResolutionCommand = z.infer<typeof claimResolutionCommandSchema>;
// Exact approval can create and link in the organizer's own operation.
export function isApprovedUnlistedClaimReceipt(
  command: ClaimResolutionCommand,
  receipt: z.infer<typeof claimResolutionReceiptSchema>,
) {
  if (command.kind !== "RESOLVE_CLAIM_REQUEST" || command.decision.kind !== "CREATE_NEW" || receipt.outcome !== "LINKED")
    return false;
  const child = receipt.effects.personCreateReceipt;
  return child?.actorAccountId === receipt.actorAccountId &&
    JSON.stringify(child.request) === JSON.stringify(command.decision.create);
}
export const claimResolutionRequestViewSchema = z.strictObject({
  accountId: coreUuid, tripId: coreUuid, requestId: coreUuid,
  snapshot: claimRequestSnapshotSchema,
  eligibleActions: z.array(z.enum(["CONFIRM", "CHOOSE_ANOTHER", "CREATE_NEW", "REJECT"])).max(4),
  canConsent: z.boolean(),
  proposalPreview: z.strictObject({ personId: coreUuid, displayName: personCloudCreateSchema.shape.displayName }).nullable().optional(),
}).superRefine((v, c) => {
  if (v.snapshot.tripId !== v.tripId || v.snapshot.requestId !== v.requestId ||
      new Set(v.eligibleActions).size !== v.eligibleActions.length ||
      (["LINKED", "REJECTED", "EXPIRED"].includes(v.snapshot.state) && (v.eligibleActions.length > 0 || v.canConsent)) ||
      (v.eligibleActions.includes("CONFIRM") && (v.snapshot.state !== "PENDING_REVIEW" || v.snapshot.consent.state !== "RECORDED")) ||
      (v.canConsent && (v.snapshot.state !== "AWAITING_CONSENT" || v.snapshot.claimantAccountId !== v.accountId || v.snapshot.consent.state !== "REQUIRED")))
    c.addIssue({ code: "custom", message: "CLAIM_RESOLUTION_VIEW_BINDING" });
  const proposal = v.snapshot.proposal;
  const personId = proposal.kind === "EXISTING_PERSON" ? proposal.personId : proposal.kind === "NEW_PERSON" ? proposal.create.personId : null;
  if (v.proposalPreview && v.proposalPreview.personId !== personId)
    c.addIssue({ code: "custom", message: "CLAIM_RESOLUTION_PREVIEW_PERSON_BINDING" });
});
export const claimResolutionRequestIndexSchema = z.strictObject({
  accountId: coreUuid, tripId: coreUuid,
  entries: z.array(z.strictObject({
    requestId: coreUuid, inviteId: coreUuid, initialOperationId: coreUuid,
    claimantAccountId: coreUuid, originalPersonId: coreUuid.nullable(),
    revision, state: z.enum(["PENDING_REVIEW", "AWAITING_CONSENT"]), expiresAt: time,
  })).max(50),
  nextRequestId: coreUuid.nullable(),
}).superRefine((v, c) => {
  if (new Set(v.entries.map(entry => entry.requestId)).size !== v.entries.length ||
      (v.nextRequestId !== null && (v.entries.length !== 50 || v.entries.at(-1)?.requestId !== v.nextRequestId)))
    c.addIssue({ code: "custom", message: "CLAIM_RESOLUTION_INDEX_BINDING" });
});
export function claimResolutionIntentText(scope: unknown, command: unknown) {
  return "otr-claim-resolution-v1\n" + JSON.stringify({
    scope: claimResolutionScopeSchema.parse(scope),
    command: claimResolutionCommandSchema.parse(command),
  });
}
export const claimCreatePersonContextSchema = z.strictObject({
  version: z.literal(1), actorAccountId: coreUuid, tripId: coreUuid, requestId: coreUuid,
  requestRevision: revision, tripCreateOperationId: coreUuid.optional(),
  expectedEpoch: coreUuid.optional(), expectedAccessRevision: revision.optional(),
}).superRefine((v, c) => {
  const legacy = v.tripCreateOperationId !== undefined;
  if (legacy ? v.expectedEpoch !== undefined || v.expectedAccessRevision !== undefined
    : v.expectedEpoch === undefined || v.expectedAccessRevision === undefined)
    c.addIssue({ code: "custom", message: "CLAIM_PERSON_CONTEXT_BINDING" });
});

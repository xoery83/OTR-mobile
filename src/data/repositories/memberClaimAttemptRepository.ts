import { z } from "zod";
import type { SecureSessionStorage } from "@/data/auth/authSessionRepository";
import {
  assertAccountRequestContext,
  withAccountApplyGate,
  type AccountRequestContext,
  type AccountScope,
} from "@/data/auth/accountRequestContext";
import {
  memberClaimCommandSchema,
  memberClaimOutcomeSchema,
  type MemberClaimCommand,
} from "@/data/api/memberClaimContracts";
import { coreUuid } from "@/domain/trip/tripCoreV2";
import {
  createMemberClaimRepository,
  MemberClaimNoCommitError,
} from "./memberClaimRepository";
import {
  claimResolutionCommandSchema, claimResolutionReceiptSchema,
  type ClaimResolutionCommand,
} from "@/data/api/claimResolutionContracts";
import { createClaimResolutionRepository, resolutionIntentDigest, resolutionReceiptForCommand } from "./claimResolutionRepository";
import {
  generalInviteCommandSchema, generalInviteOperationReceiptSchema, generalInviteOperationReceiptForOriginal,
  shareableGeneralInviteReceipt, type GeneralInviteCommand,
} from "@/data/api/generalInviteContracts";
import { createGeneralInviteRepository } from "./generalInviteRepository";

import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex } from "@noble/hashes/utils";
import { coreMemberRevokeCommandSchema, coreOrganizerCommandSchema, coreMemberRevokeReceiptSchema, coreOrganizerReceiptSchema, validateCoreMemberAccessReceipt, type CoreMemberAccessCommand, type CoreMemberRevokeCommand } from "@/domain/trip/tripCoreMemberAccess";
import type { createMemberRemovalTransport } from "@/data/api/memberRemovalTransport";

type MemberAccessInput = NonNullable<Awaited<ReturnType<
  ReturnType<typeof createMemberRemovalTransport>["resolveMemberRemovalInput"]
>>>;
type MemberAccessAction = "REMOVE" | "APPOINT_ORGANIZER" | "DEMOTE_ORGANIZER";

const retainedSchema = z.strictObject({
  version: z.literal(1),
  accountId: coreUuid,
  tripId: coreUuid,
  original: memberClaimCommandSchema,
  outcome: memberClaimOutcomeSchema.nullable(),
  rejection: z
    .enum(["CLOSED_BEFORE_AUTHORITY", "DENIED_WITHOUT_MUTATION"])
    .nullable()
    .default(null),
});
type Retained = z.infer<typeof retainedSchema>;
const resolutionRetainedSchema = z.strictObject({
  version: z.literal(2), accountId: coreUuid, tripId: coreUuid,
  original: claimResolutionCommandSchema,
  intentDigest: z.string().regex(/^[a-f0-9]{64}$/),
  receipt: claimResolutionReceiptSchema.nullable(),
  rejectionSource: z.literal("INITIAL_EXECUTION").optional(),
  rejection: z.strictObject({
    kind: z.enum(["CONFLICT_WITHOUT_MUTATION", "DENIED_WITHOUT_MUTATION"]),
    currentRevision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).nullable(),
  }).nullable().default(null),
});
const generalRetainedSchema = z.strictObject({
  version: z.literal(3), accountId: coreUuid, tripId: coreUuid, original: generalInviteCommandSchema,
  receipt: generalInviteOperationReceiptSchema.nullable(),
  rejection: z.enum(["CONFLICT_WITHOUT_MUTATION", "DENIED_WITHOUT_MUTATION", "CLOSED_BEFORE_AUTHORITY"]).nullable(),
  rejectionSource: z.literal("INITIAL_EXECUTION").optional(),
});
const removalRetainedSchema = z.strictObject({
  version: z.literal(4), accountId: coreUuid, tripId: coreUuid,
  original: z.discriminatedUnion("command", [coreMemberRevokeCommandSchema, coreOrganizerCommandSchema]),
  receipt: z.discriminatedUnion("command", [coreMemberRevokeReceiptSchema, coreOrganizerReceiptSchema]).nullable(),
});
const removalHash = async (bytes: Uint8Array) => bytesToHex(sha256(bytes));
const anyRetainedSchema = z.discriminatedUnion("version", [retainedSchema, resolutionRetainedSchema, generalRetainedSchema, removalRetainedSchema]);

// A private recovery checkpoint for the existing online authority, never a sync queue or access grant.
export function createMemberClaimAttemptRepository(
  storage: Pick<SecureSessionStorage, "getItem" | "setItem" | "deleteItem">,
  account: () => Promise<string>,
  authority: Pick<
    ReturnType<typeof createMemberClaimRepository>,
    "execute" | "recover"
  > = createMemberClaimRepository(account),
  resolution: Pick<ReturnType<typeof createClaimResolutionRepository>, "execute" | "recover"> = createClaimResolutionRepository(account),
  general: Pick<ReturnType<typeof createGeneralInviteRepository>, "issue" | "recover"> & Partial<Pick<ReturnType<typeof createGeneralInviteRepository>, "lifecycle">> = createGeneralInviteRepository(account),
  removal?: ReturnType<typeof createMemberRemovalTransport>,
) {
  const key = (scope: AccountRequestContext, resolvedOperation?: string) =>
    `otr.member-claim-attempt.v1.${scope.accountId}.${scope.tripId}${resolvedOperation ? `.resolved.${resolvedOperation}` : ""}`;
  async function scoped<T>(
    input: AccountRequestContext,
    work: (scope: AccountRequestContext) => Promise<T>,
  ) {
    const scope = Object.freeze({ ...input });
    coreUuid.parse(scope.accountId);
    coreUuid.parse(scope.tripId);
    const result = await withAccountApplyGate(async () => {
      await assertAccountRequestContext(scope, account);
      const result = await work(scope);
      await assertAccountRequestContext(scope, account);
      return result;
    });
    await assertAccountRequestContext(scope, account);
    return result;
  }
  async function readAny(
    scope: AccountRequestContext,
    resolvedOperation?: string,
  ) {
    const raw = await storage.getItem(key(scope, resolvedOperation));
    if (raw === null) return null;
    const value = anyRetainedSchema.parse(JSON.parse(raw));
    if (
      value.accountId !== scope.accountId ||
      value.tripId !== scope.tripId ||
      (value.version === 1 && value.original.tripId !== scope.tripId) ||
      (resolvedOperation !== undefined &&
        value.original.operationId !== resolvedOperation)
    )
      throw Error("MEMBER_CLAIM_CHECKPOINT_SCOPE_MISMATCH");
    if (value.version === 2) {
      if (value.receipt && value.rejection) throw Error("CLAIM_RESOLUTION_CHECKPOINT_DISPOSITION_MISMATCH");
      if (value.intentDigest !== resolutionIntentDigest(scope, value.original))
        throw Error("CLAIM_RESOLUTION_CHECKPOINT_DIGEST_MISMATCH");
      if (value.receipt) resolutionReceiptForCommand(scope, value.original, value.receipt);
    }
    if (value.version === 3) {
      if (value.receipt && value.rejection) throw Error("GENERAL_INVITE_CHECKPOINT_DISPOSITION_MISMATCH");
      if (value.receipt) generalInviteOperationReceiptForOriginal({ actorAccountId: scope.accountId, tripId: scope.tripId }, value.original, value.receipt);
    }
    if (value.version === 4) {
      if (value.original.tripId !== scope.tripId || value.original.payload.targetAccountId === scope.accountId)
        throw Error("MEMBER_REMOVAL_SCOPE_MISMATCH");
      if (value.receipt) await validateCoreMemberAccessReceipt(value.receipt, scope.accountId,
        scope.tripId, value.original.operationId, removalHash, value.original);
    }
    return value;
  }
  async function readMemberAccess(scope: AccountRequestContext, operationId?: string, removalOnly = false) {
    const value = await readAny(scope, operationId);
    if (value && (value.version !== 4 || (removalOnly && value.original.command !== "REVOKE_LINKED_MEMBER_ACCESS")))
      throw Error("MEMBER_CLAIM_RECOVER_ORIGINAL_REQUIRED");
    return value;
  }
  async function retainRemoval(context: AccountRequestContext, original: CoreMemberAccessCommand, receipt: unknown) {
    const verified = await validateCoreMemberAccessReceipt(receipt, context.accountId,
      context.tripId, original.operationId, removalHash, original);
    await scoped(context, async scope => {
      const saved = await readMemberAccess(scope);
      if (!saved || JSON.stringify(saved.original) !== JSON.stringify(original)) throw Error("MEMBER_CLAIM_ORIGINAL_CHANGED");
      await storage.setItem(key(scope), JSON.stringify({ ...saved, receipt: verified }));
    });
    return verified;
  }
  async function readGeneral(scope: AccountRequestContext, operationId?: string) {
    const value = await readAny(scope, operationId);
    if (value && value.version !== 3) throw Error("MEMBER_CLAIM_RECOVER_ORIGINAL_REQUIRED");
    return value;
  }
  async function retainGeneral(context: AccountRequestContext, original: GeneralInviteCommand, disposition: {
    receipt: z.infer<typeof generalInviteOperationReceiptSchema> | null;
    rejection: z.infer<typeof generalRetainedSchema>["rejection"];
  }) {
    return scoped(context, async scope => {
      const prior = await readGeneral(scope);
      if (!prior || JSON.stringify(prior.original) !== JSON.stringify(original)) throw Error("MEMBER_CLAIM_ORIGINAL_CHANGED");
      const value = generalRetainedSchema.parse({ ...prior, ...disposition,
        rejectionSource: disposition.rejection ? "INITIAL_EXECUTION" : undefined });
      if (value.receipt) generalInviteOperationReceiptForOriginal({ actorAccountId: scope.accountId, tripId: scope.tripId }, original, value.receipt);
      await storage.setItem(key(scope), JSON.stringify(value));
    });
  }
  async function read(scope: AccountRequestContext, operationId?: string) {
    const value = await readAny(scope, operationId);
    if (value && value.version !== 1) throw Error("CLAIM_RESOLUTION_RECOVER_ORIGINAL_REQUIRED");
    return value;
  }
  async function readResolution(scope: AccountRequestContext, operationId?: string) {
    const value = await readAny(scope, operationId);
    if (value && value.version !== 2) throw Error("MEMBER_CLAIM_RECOVER_ORIGINAL_REQUIRED");
    return value;
  }
  // Navigation index only. Request status always comes from the existing decision view.
  const resolutionHistoryKey = (scope: AccountRequestContext) => `${key(scope)}.resolution-history`;
  const recipientHistoryKey = (scope: AccountScope) => `otr.member-claim-attempt.v1.${coreUuid.parse(scope.accountId)}.recipient-history`;
  async function readHistoryIds(historyKey: string) {
    const raw = await storage.getItem(historyKey);
    if (raw === null) return [];
    try {
      return z.array(coreUuid).max(50).parse(JSON.parse(raw));
    } catch {
      return [];
    }
  }
  async function rememberRecipientTrip(scope: AccountRequestContext) {
    const historyKey = recipientHistoryKey(scope);
    const previous = await readHistoryIds(historyKey);
    if (previous[0] === scope.tripId) return;
    const recent = [scope.tripId, ...previous.filter(tripId => tripId !== scope.tripId)].slice(0, 50);
    await storage.setItem(historyKey, JSON.stringify(recent));
  }
  async function retainResolutionReceipt(context: AccountRequestContext, command: ClaimResolutionCommand, input: unknown) {
    const receipt = resolutionReceiptForCommand(context, command, input);
    await scoped(context, async scope => {
      const prior = await readResolution(scope);
      if (!prior || (prior.rejection && prior.rejectionSource === "INITIAL_EXECUTION") || JSON.stringify(prior.original) !== JSON.stringify(command))
        throw Error("MEMBER_CLAIM_ORIGINAL_CHANGED");
      await storage.setItem(key(scope), JSON.stringify({ ...prior, receipt, rejection: null, rejectionSource: undefined }));
      if (command.kind === "SUBMIT_PENDING_CLAIM")
        await rememberRecipientTrip(scope).catch(() => undefined);
    });
    return receipt;
  }
  async function retainResolutionRejection(context: AccountRequestContext, original: ClaimResolutionCommand,
    rejection: NonNullable<z.infer<typeof resolutionRetainedSchema>["rejection"]>) {
    await scoped(context, async scope => {
      const prior = await readResolution(scope);
      if (!prior || prior.receipt || JSON.stringify(prior.original) !== JSON.stringify(original))
        throw Error("MEMBER_CLAIM_ORIGINAL_CHANGED");
      // Only the owning typed response proves this exact intent did not commit; never an arbitrary HTTP409.
      await storage.setItem(key(scope), JSON.stringify({ ...prior,
        rejection, rejectionSource: "INITIAL_EXECUTION" }));
    });
  }
  async function write(scope: AccountRequestContext, value: Retained) {
    await storage.setItem(key(scope), JSON.stringify(retainedSchema.parse(value)));
  }
  async function retainOutcome(
    context: AccountRequestContext,
    original: MemberClaimCommand,
    outcome: z.infer<typeof memberClaimOutcomeSchema>,
  ) {
    await scoped(context, async (scope) => {
      const prior = await read(scope);
      if (!prior || JSON.stringify(prior.original) !== JSON.stringify(original))
        throw Error("MEMBER_CLAIM_ORIGINAL_CHANGED");
      await write(scope, { ...prior, outcome });
    });
    return outcome;
  }
  async function executeMemberAccessOnce(context: AccountRequestContext, input: CoreMemberAccessCommand) {
      if (!removal) throw Error("MEMBER_REMOVAL_CAPABILITY_CLOSED");
      context = Object.freeze({ ...context });
      const original = removalRetainedSchema.shape.original.parse(input);
      if (original.tripId !== context.tripId || original.payload.targetAccountId === context.accountId)
        throw Error("MEMBER_REMOVAL_SCOPE_MISMATCH");
      await scoped(context, async scope => {
        if (await readAny(scope, original.operationId)) throw Error("MEMBER_CLAIM_OPERATION_ALREADY_RESOLVED");
        if (await readAny(scope)) throw Error("MEMBER_CLAIM_RECOVER_ORIGINAL_REQUIRED");
        await storage.setItem(key(scope), JSON.stringify(removalRetainedSchema.parse({
          version: 4, accountId: scope.accountId, tripId: scope.tripId, original, receipt: null,
        })));
      });
      const result = await removal.execute(context, original);
      await assertAccountRequestContext(context, account);
      if (!result) throw Error("MEMBER_REMOVAL_RECEIPT_REQUIRED");
      return retainRemoval(context, original, result.receipt);
  }
  function allowsMemberAccess(input: MemberAccessInput, action: MemberAccessAction) {
    if (action === "REMOVE") return input.canRemove;
    return input.canSetOrganizer && input.targetIsOrganizer === (action === "DEMOTE_ORGANIZER");
  }
  async function executeMemberAccessForPersonOnce(
    context: AccountRequestContext,
    operationId: string,
    confirmed: MemberAccessInput,
    action: MemberAccessAction,
  ) {
    if (!removal) throw Error("MEMBER_REMOVAL_CAPABILITY_CLOSED");
    context = Object.freeze({ ...context });
    coreUuid.parse(operationId);
    await scoped(context, async scope => {
      if (await readAny(scope, operationId)) throw Error("MEMBER_CLAIM_OPERATION_ALREADY_RESOLVED");
      if (await readAny(scope)) throw Error("MEMBER_CLAIM_RECOVER_ORIGINAL_REQUIRED");
    });
    const personId = confirmed.personId;
    const input = await removal.resolveMemberRemovalInput(context, personId);
    if (!input || input.targetAccountId !== confirmed.targetAccountId ||
      input.coreReference.epoch !== confirmed.coreReference.epoch ||
      input.coreReference.accessRevision !== confirmed.coreReference.accessRevision ||
      !allowsMemberAccess(confirmed, action) || !allowsMemberAccess(input, action))
      throw Error("MEMBER_ACCESS_TARGET_UNAVAILABLE");
    const target = { kind: "TRIP_ACCESS" as const, id: context.tripId };
    const base: Omit<CoreMemberAccessCommand, "command" | "payload"> = {
      contractVersion: 2 as const,
      intentVersion: 2 as const,
      operationId,
      tripId: context.tripId,
      target,
      baseVector: [{ ...target, revision: input.coreReference.accessRevision }],
      admission: { mode: "MANUAL" as const, sourceIntentId: null, policyVersion: null },
    };
    const payload = { personId, targetAccountId: input.targetAccountId, coreEpoch: input.coreReference.epoch };
    const receipt = await executeMemberAccessOnce(context, action === "REMOVE"
      ? { ...base, command: "REVOKE_LINKED_MEMBER_ACCESS", payload }
      : { ...base, command: "SET_TRIP_ORGANIZER", payload: { ...payload, enabled: action === "APPOINT_ORGANIZER" } });
    return { operationId: receipt.operationId, outcome: receipt.outcome };
  }

  async function recoverMemberAccess(context: AccountRequestContext, removalOnly = false) {
      context = Object.freeze({ ...context });
      const saved = await scoped(context, scope => readMemberAccess(scope, undefined, removalOnly));
      if (!saved) throw Error("MEMBER_CLAIM_ORIGINAL_REQUIRED");
      if (saved.receipt) return saved.receipt;
      if (!removal) throw Error("MEMBER_REMOVAL_CAPABILITY_CLOSED");
      const result = await removal.recover(context, saved.original);
      await assertAccountRequestContext(context, account);
      return result ? retainRemoval(context, saved.original, result.receipt) : null;
  }
  async function clearResolvedMemberAccess(context: AccountRequestContext, operationId: string, removalOnly = false) {
      coreUuid.parse(operationId);
      return scoped(context, async scope => {
        const saved = await readMemberAccess(scope, undefined, removalOnly);
        if (!saved?.receipt || saved.original.operationId !== operationId)
          throw Error("MEMBER_CLAIM_UNRESOLVED_OR_OPERATION_MISMATCH");
        const archived = await readAny(scope, operationId);
        if (archived && JSON.stringify(archived) !== JSON.stringify(saved)) throw Error("MEMBER_CLAIM_RESOLVED_HISTORY_MISMATCH");
        if (!archived) await storage.setItem(key(scope, operationId), JSON.stringify(saved));
        await storage.deleteItem(key(scope));
      });
  }
  return {
    async readMemberAccessActions(context: AccountRequestContext, personId: string) {
      context = Object.freeze({ ...context });
      const input = await removal?.resolveMemberRemovalInput(context, personId);
      if (!input) return null;
      return {
        canRemove: input.canRemove,
        canAppointOrganizer: input.canSetOrganizer && !input.targetIsOrganizer,
        canDemoteOrganizer: input.canSetOrganizer && input.targetIsOrganizer,
        execute: (operationId: string, action: MemberAccessAction) =>
          executeMemberAccessForPersonOnce(context, operationId, input, action),
      };
    },
    readMemberAccess: (context: AccountRequestContext) => scoped(context, readMemberAccess),
    executeMemberAccessOnce, recoverMemberAccess: (context: AccountRequestContext) => recoverMemberAccess(context),
    clearResolvedMemberAccess: (context: AccountRequestContext, operationId: string) => clearResolvedMemberAccess(context, operationId),
    readRemoval: (context: AccountRequestContext) => scoped(context, scope => readMemberAccess(scope, undefined, true)),
    executeRemovalOnce: async (context: AccountRequestContext, input: CoreMemberRevokeCommand) =>
      executeMemberAccessOnce(context, coreMemberRevokeCommandSchema.parse(input)),
    recoverRemoval: (context: AccountRequestContext) => recoverMemberAccess(context, true),
    clearResolvedRemoval: (context: AccountRequestContext, operationId: string) => clearResolvedMemberAccess(context, operationId, true),
    readGeneralInvite: (context: AccountRequestContext, operationId?: string) => scoped(context, async scope => {
      if (operationId) { coreUuid.parse(operationId); return readGeneral(scope, operationId); }
      const active = await readAny(scope);
      if (active?.version === 3) return active;
      const last = await storage.getItem(`${key(scope)}.general-last`);
      const saved = last === null ? null : await readGeneral(scope, coreUuid.parse(last));
      const shareable = shareableGeneralInviteReceipt(saved?.receipt ?? null);
      if (active && (!shareable || Date.parse(shareable.expiresAt) <= Date.now()))
        throw Error("MEMBER_CLAIM_RECOVER_ORIGINAL_REQUIRED");
      return saved;
    }),
    async executeGeneralInviteOnce(context: AccountRequestContext, input: GeneralInviteCommand) {
      context = Object.freeze({ ...context }); const original = generalInviteCommandSchema.parse(input);
      if ("kind" in original && !general.lifecycle) throw Error("GENERAL_INVITE_LIFECYCLE_CLOSED");
      await scoped(context, async scope => {
        if (await readAny(scope, original.operationId)) throw Error("MEMBER_CLAIM_OPERATION_ALREADY_RESOLVED");
        if (await readAny(scope)) throw Error("MEMBER_CLAIM_RECOVER_ORIGINAL_REQUIRED");
        await storage.setItem(key(scope), JSON.stringify(generalRetainedSchema.parse({ version: 3, accountId: scope.accountId,
          tripId: scope.tripId, original, receipt: null, rejection: null })));
      });
      const value = await ("kind" in original ? general.lifecycle!(context, original) : general.issue(context, original));
      await assertAccountRequestContext(context, account);
      if (value.status === "RECORDED") await retainGeneral(context, original, { receipt: value.receipt, rejection: null });
      if (["CONFLICT", "DENIED", "CLOSED"].includes(value.status)) await retainGeneral(context, original, { receipt: null,
        rejection: value.status === "CONFLICT" ? "CONFLICT_WITHOUT_MUTATION" : value.status === "DENIED" ? "DENIED_WITHOUT_MUTATION" : "CLOSED_BEFORE_AUTHORITY" });
      return value;
    },
    async recoverGeneralInvite(context: AccountRequestContext) {
      context = Object.freeze({ ...context }); const saved = await scoped(context, readGeneral);
      if (!saved) throw Error("MEMBER_CLAIM_ORIGINAL_REQUIRED");
      if (saved.receipt) return { status: "FOUND" as const, receipt: saved.receipt };
      if (saved.rejection && saved.rejectionSource === "INITIAL_EXECUTION") return { status: "CONFLICT" as const };
      const value = await general.recover(context, saved.original);
      await assertAccountRequestContext(context, account);
      if (value.status === "FOUND") await retainGeneral(context, saved.original, { receipt: value.receipt, rejection: null });
      return value;
    },
    async clearResolvedGeneralInvite(context: AccountRequestContext, operationId: string) {
      coreUuid.parse(operationId);
      return scoped(context, async scope => {
        const active = await readAny(scope);
        if (!active || active.version !== 3 || active.original.operationId !== operationId) {
          const archived = await readGeneral(scope, operationId);
          if (!archived?.receipt && !(archived?.rejection && archived.rejectionSource === "INITIAL_EXECUTION")) throw Error("MEMBER_CLAIM_UNRESOLVED_OR_OPERATION_MISMATCH");
          return;
        }
        const saved = active;
        if (!saved || saved.original.operationId !== operationId || (!saved.receipt && !(saved.rejection && saved.rejectionSource === "INITIAL_EXECUTION"))) throw Error("MEMBER_CLAIM_UNRESOLVED_OR_OPERATION_MISMATCH");
        const archived = await readAny(scope, operationId);
        if (archived && JSON.stringify(archived) !== JSON.stringify(saved)) throw Error("MEMBER_CLAIM_RESOLVED_HISTORY_MISMATCH");
        if (!archived) await storage.setItem(key(scope, operationId), JSON.stringify(saved));
        // A private navigation pointer only; current share permission still requires server delivery.
        if (saved.receipt) await storage.setItem(`${key(scope)}.general-last`, operationId);
        await storage.deleteItem(key(scope));
      });
    },
    readResolutionRecoveryTarget: (context: AccountRequestContext) => scoped(context, async scope => {
      const saved = await readAny(scope);
      return saved?.version === 2 ? { requestId: saved.original.requestId, operationId: saved.original.operationId } : null;
    }),
    readResolution: (context: AccountRequestContext) => scoped(context, readResolution),
    readSubmittedInvitationRequests: (context: AccountRequestContext) => scoped(context, async scope => {
      const requests = new Map<string, string>();
      const record = (saved: Awaited<ReturnType<typeof readAny>>) => {
        if (saved?.version === 2 && saved.original.kind === "SUBMIT_PENDING_CLAIM" &&
            saved.receipt?.outcome === "PENDING_REVIEW" && !requests.has(saved.original.inviteId)) {
          requests.set(saved.original.inviteId, saved.original.requestId);
        }
      };
      record(await readAny(scope));
      for (const operation of await readHistoryIds(resolutionHistoryKey(scope))) record(await readAny(scope, operation));
      return requests;
    }),
    readRecipientHistoryTrips: (input: AccountScope) => {
      const scope = Object.freeze({ ...input });
      return withAccountApplyGate(async () => {
        await assertAccountRequestContext(scope, account);
        const trips = await readHistoryIds(recipientHistoryKey(scope));
        await assertAccountRequestContext(scope, account);
        return trips;
      });
    },
    readResolutionHistory: (context: AccountRequestContext) => scoped(context, async scope => {
      const original = await readAny(scope);
      const ids = new Set<string>(original?.version === 2 ? [original.original.requestId] : []);
      for (const operation of await readHistoryIds(resolutionHistoryKey(scope))) {
        const archived = await readAny(scope, operation);
        if (archived?.version === 2 && archived.receipt) ids.add(archived.original.requestId);
      }
      return [...ids];
    }),
    // Only for callers already holding the Account apply gate.
    async assertRequestDiscardableWithinGate(scope: AccountRequestContext, requestId: string) {
      const saved = await readAny(scope);
      if (saved?.version === 2 && saved.original.requestId === requestId && !saved.receipt &&
          !(saved.rejection && saved.rejectionSource === "INITIAL_EXECUTION"))
        throw Error("MEMBER_CLAIM_RECOVER_ORIGINAL_REQUIRED");
    },
    async executeResolutionOnce(context: AccountRequestContext, input: ClaimResolutionCommand,
      checkWithinGate?: (scope: AccountRequestContext) => Promise<void>) {
      context = Object.freeze({ ...context });
      const original = claimResolutionCommandSchema.parse(input);
      await scoped(context, async scope => {
        if (await readAny(scope, original.operationId)) throw Error("MEMBER_CLAIM_OPERATION_ALREADY_RESOLVED");
        if (await readAny(scope)) throw Error("MEMBER_CLAIM_RECOVER_ORIGINAL_REQUIRED");
        await checkWithinGate?.(scope);
        await assertAccountRequestContext(scope, account);
        // Share the existing slot/key with v1: either protocol blocks a second dispatch after process loss.
        await storage.setItem(key(scope), JSON.stringify(resolutionRetainedSchema.parse({
          version: 2, accountId: scope.accountId, tripId: scope.tripId, original,
          intentDigest: resolutionIntentDigest(scope, original), receipt: null,
        })));
      });
      const result = await resolution.execute(context, original);
      await assertAccountRequestContext(context, account);
      if (result.status === "RECORDED") await retainResolutionReceipt(context, original, result.receipt);
      if (result.status === "CONFLICT" || result.status === "DENIED") await retainResolutionRejection(context, original,
        result.status === "CONFLICT" ? { kind: "CONFLICT_WITHOUT_MUTATION", currentRevision: result.currentRevision }
          : { kind: "DENIED_WITHOUT_MUTATION", currentRevision: null });
      return result;
    },
    async recoverResolution(context: AccountRequestContext) {
      context = Object.freeze({ ...context });
      const retained = await scoped(context, readResolution);
      if (!retained) throw Error("MEMBER_CLAIM_ORIGINAL_REQUIRED");
      if (retained.rejection && retained.rejectionSource === "INITIAL_EXECUTION") return retained.rejection.kind === "DENIED_WITHOUT_MUTATION"
        ? { status: "DENIED" as const } : { status: "CONFLICT" as const };
      const result = await resolution.recover(context, retained.original);
      await assertAccountRequestContext(context, account);
      if (result.status === "FOUND") await retainResolutionReceipt(context, retained.original, result.receipt);
      return result;
    },
    async clearResolvedResolution(context: AccountRequestContext, operationId: string) {
      coreUuid.parse(operationId);
      return scoped(context, async scope => {
        const retained = await readResolution(scope);
        if ((!retained?.receipt && !(retained?.rejection && retained.rejectionSource === "INITIAL_EXECUTION")) || retained.original.operationId !== operationId)
          throw Error("MEMBER_CLAIM_UNRESOLVED_OR_OPERATION_MISMATCH");
        const archived = await readAny(scope, operationId);
        if (archived && JSON.stringify(archived) !== JSON.stringify(retained))
          throw Error("MEMBER_CLAIM_RESOLVED_HISTORY_MISMATCH");
        if (!archived) await storage.setItem(key(scope, operationId), JSON.stringify(retained));
        if (retained.receipt) {
          // A missing history pointer must not prevent release of a verified attempt.
          try {
            const prior = await readHistoryIds(resolutionHistoryKey(scope));
            const recent = [operationId, ...prior.filter(id => id !== operationId)].slice(0, 50);
            await storage.setItem(resolutionHistoryKey(scope), JSON.stringify(recent));
            if (retained.original.kind === "SUBMIT_PENDING_CLAIM") await rememberRecipientTrip(scope);
          } catch { /* The retained archive remains the source of truth. */ }
        }
        await storage.deleteItem(key(scope));
      });
    },
    read: (context: AccountRequestContext) => scoped(context, read),
    async executeOnce(context: AccountRequestContext, input: MemberClaimCommand) {
      context = Object.freeze({ ...context });
      const original = memberClaimCommandSchema.parse(input);
      if (original.tripId !== context.tripId) throw Error("MEMBER_CLAIM_SCOPE_MISMATCH");
      await scoped(context, async (scope) => {
        if (await read(scope, original.operationId))
          throw Error("MEMBER_CLAIM_OPERATION_ALREADY_RESOLVED");
        if (await read(scope)) throw Error("MEMBER_CLAIM_RECOVER_ORIGINAL_REQUIRED");
        // Persist before dispatch: process loss at either side of POST must never authorize another POST.
        await write(scope, {
          version: 1,
          accountId: scope.accountId,
          tripId: scope.tripId,
          original,
          outcome: null,
          rejection: null,
        });
      });
      let outcome: z.infer<typeof memberClaimOutcomeSchema>;
      try {
        outcome = memberClaimOutcomeSchema.parse(
          await authority.execute(context, original),
        );
      } catch (error) {
        const rejection =
          error instanceof MemberClaimNoCommitError ? error.rejection : null;
        if (rejection)
          await scoped(context, async (scope) => {
            const prior = await read(scope);
            if (!prior || JSON.stringify(prior.original) !== JSON.stringify(original))
              throw Error("MEMBER_CLAIM_ORIGINAL_CHANGED");
            await write(scope, { ...prior, rejection });
          });
        throw error;
      }
      return retainOutcome(context, original, outcome);
    },
    async recover(context: AccountRequestContext) {
      context = Object.freeze({ ...context });
      const retained = await scoped(context, read);
      if (!retained) throw Error("MEMBER_CLAIM_ORIGINAL_REQUIRED");
      const outcome = await authority.recover(context, retained.original);
      if (outcome.status === "ABSENT_UNCONFIRMED") return outcome;
      return retainOutcome(context, retained.original, outcome);
    },
    // Frees only a confirmed/rejected active slot; immutable original history and accepted Core data remain.
    async clearResolved(context: AccountRequestContext, operationId: string) {
      coreUuid.parse(operationId);
      return scoped(context, async (scope) => {
        const retained = await read(scope);
        if (
          !retained ||
          (!retained.outcome && !retained.rejection) ||
          retained.original.operationId !== operationId
        )
          throw Error("MEMBER_CLAIM_UNRESOLVED_OR_OPERATION_MISMATCH");
        // Preserve the resolved original before freeing the active slot; it can never be sent again.
        const archived = await read(scope, operationId);
        if (
          archived &&
          (JSON.stringify(archived.original) !== JSON.stringify(retained.original) ||
            archived.rejection !== retained.rejection ||
            archived.outcome?.status !== retained.outcome?.status ||
            archived.outcome?.personId !== retained.outcome?.personId ||
            archived.outcome?.inviteId !== retained.outcome?.inviteId)
        )
          throw Error("MEMBER_CLAIM_RESOLVED_HISTORY_MISMATCH");
        // currentAccess is a mutable read observation, not part of the immutable disposition.
        if (!archived)
          await storage.setItem(key(scope, operationId), JSON.stringify(retained));
        await storage.deleteItem(key(scope));
      });
    },
  };
}

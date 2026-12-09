import {
  noteGuestPublicationRequested,
  noteInspectedGuestPublications,
} from "./guestPublicationHold";
import { z } from "zod";
import { coreUuid } from "@/domain/trip/tripCoreV2";
import { canonicalCoreJson, type Json } from "@/domain/trip/tripCoreV2Json";
import { tripCoreSha256Hex } from "../repositories/tripCoreSha256";
import {
  withAccountApplyGate,
  assertAccountRequestGeneration,
} from "./accountRequestContext";
import { guestVerificationSession, requireCommittedGuestPrincipal } from "./authRepository";
import { verifyGuestSourceCheckpoint } from "./guestTripP1SourceSchema";
import { guestCaptureBindingSchema, guestCapturePreparationSchema } from "./guestCapturePartition";
import { assertNoV2PreparationHistoryConflict, createGuestCaptureAdoptionCheckpoint } from "./guestCaptureAdoptionCheckpoint";
import { validateGuestAdoptionCancellationReceipt } from "@/domain/auth/guestAdoptionReceipt";
import {
  guestAdoptionBindingSchema as binding,
  guestAdoptionPreparationSchema,
  verifyGuestAdoptionDrafts,
  type GuestAdoptionPreparation,
} from "./guestAdoptionPreparation";
export {
  guestAdoptionPreparationSchema,
  verifyGuestAdoptionDrafts,
} from "./guestAdoptionPreparation";
export type { GuestAdoptionPreparation } from "./guestAdoptionPreparation";
const digest = z.string().regex(/^[0-9a-f]{64}$/);

const transitionSchema = binding.extend({
  checkpoint: z.enum(["PUBLISH_REQUESTED", "CANCEL_REQUESTED", "CANCELLED"]),
  preparationSha256: digest,
});
export type GuestRecoveryCheckpoint =
  | "prepared" | "preflight-local" | "preflight-requested"
  | "publish-requested" | "cancel-requested" | "cancelled"
  | "cancellation-receipt" | "publication-receipt" | "capture-mapped" | "capture-restored";
export type GuestRecoveryFiles = {
  listAttempts(): Promise<string[]>;
  read(adoptionId: string, checkpoint: GuestRecoveryCheckpoint): Promise<string | null>;
  create(
    adoptionId: string,
    checkpoint: GuestRecoveryCheckpoint,
    text: string,
  ): Promise<void>;
};
type Scope = Readonly<{ kind: "GUEST"; localId: string; generation: number }>;
const scopeSchema = z.strictObject({
  kind: z.literal("GUEST"),
  localId: coreUuid,
  generation: z.number().int().nonnegative().safe(),
});
const canonical = (value: unknown) => canonicalCoreJson(value as Json);
const sha = (text: string) => tripCoreSha256Hex(new TextEncoder().encode(text));

// Local recovery material only. A checkpoint never authorizes upload or Session installation.
export function createGuestAdoptionRecovery(deps: {
  scope: Scope;
  files: GuestRecoveryFiles;
  assertGuest(): Promise<void>;
}) {
  const scope = Object.freeze(scopeSchema.parse(deps.scope));
  async function pinned<T>(work: () => Promise<T>) {
    return withAccountApplyGate(async () => {
      await deps.assertGuest();
      const result = await work();
      await deps.assertGuest();
      return result;
    });
  }
  function assertBinding(
    value: Pick<z.infer<typeof binding>, "sourceGuestLocalId" | "adoptionId" | "targetAccountId">,
    adoptionId: string,
    targetAccountId?: string,
  ) {
    if (
      value.sourceGuestLocalId !== scope.localId ||
      value.adoptionId !== adoptionId ||
      (targetAccountId !== undefined && value.targetAccountId !== targetAccountId)
    )
      throw Error("GUEST_ADOPTION_RECOVERY_SCOPE");
  }
  async function checkedPreparation(
    raw: string,
    adoptionId: string,
    targetAccountId?: string,
  ) {
    const parsed = JSON.parse(raw) as unknown;
    assertBinding(binding.strip().parse(parsed), adoptionId, targetAccountId);
    const value = guestAdoptionPreparationSchema.parse(parsed);
    await verifyGuestAdoptionDrafts(value);
    if (value.source) await verifyGuestSourceCheckpoint(value.source, value);
    if (canonical(value) !== raw) throw Error("GUEST_ADOPTION_RECOVERY_NONCANONICAL");
    return { preparation: value, preparationSha256: await sha(raw) };
  }
  async function readState(adoptionId: string, targetAccountId?: string) {
    coreUuid.parse(adoptionId);
    if (targetAccountId !== undefined) coreUuid.parse(targetAccountId);
    const [raw, localPreflight, requestedPreflight, publish, cancelRequest, cancel, cancellation, publicationReceipt, captureMapped, captureRestored] = await Promise.all([
      deps.files.read(adoptionId, "prepared"),
      deps.files.read(adoptionId, "preflight-local"),
      deps.files.read(adoptionId, "preflight-requested"),
      deps.files.read(adoptionId, "publish-requested"),
      deps.files.read(adoptionId, "cancel-requested"),
      deps.files.read(adoptionId, "cancelled"),
      deps.files.read(adoptionId, "cancellation-receipt"),
      deps.files.read(adoptionId, "publication-receipt"),
      deps.files.read(adoptionId, "capture-mapped"),
      deps.files.read(adoptionId, "capture-restored"),
    ]);
    const candidate: unknown = raw === null ? null : JSON.parse(raw);
    const capture = guestCapturePreparationSchema.safeParse(candidate);
    if (capture.success) {
      const captureBinding = guestCaptureBindingSchema.strip().parse(capture.data);
      assertBinding(captureBinding, adoptionId, targetAccountId);
      const checkpoint = createGuestCaptureAdoptionCheckpoint({
        binding: captureBinding,
        files: deps.files,
        assertCurrent: deps.assertGuest,
      });
      const { requested, cancelRequested, cancelled, canCancelLocally } =
        await checkpoint.readLocalStatusWithinGate();
      if (cancelled) return null;
      return { captureBinding, publicationRequested: requested !== null, cancelRequested, canCancelLocally };
    }
    if (publicationReceipt !== null || captureMapped !== null || captureRestored !== null)
      throw Error("GUEST_ADOPTION_CAPTURE_VERSION_REQUIRED");
    if (raw === null) {
      if (requestedPreflight !== null || publish !== null ||
          cancelRequest !== null || cancel !== null || cancellation !== null)
        throw Error("GUEST_ADOPTION_RECOVERY_ORPHAN");
      if (localPreflight !== null)
        await assertNoV2PreparationHistoryConflict(deps.files, scope.localId, adoptionId);
      return null;
    }
    if (localPreflight !== null || requestedPreflight !== null)
      throw Error("GUEST_ADOPTION_CAPTURE_VERSION_REQUIRED");
    const prepared = await checkedPreparation(raw, adoptionId, targetAccountId);
    for (const [text, checkpoint] of [
      [publish, "PUBLISH_REQUESTED"],
      [cancelRequest, "CANCEL_REQUESTED"],
      [cancel, "CANCELLED"],
    ] as const) {
      if (text === null) continue;
      const record = transitionSchema.parse(JSON.parse(text));
      assertBinding(record, adoptionId, prepared.preparation.targetAccountId);
      if (
        record.checkpoint !== checkpoint ||
        record.schemaId !== prepared.preparation.schemaId ||
        record.preparationSha256 !== prepared.preparationSha256 ||
        canonical(record) !== text
      )
        throw Error("GUEST_ADOPTION_RECOVERY_CHECKPOINT_PIN");
    }
    let cancellationReceipt;
    if (cancellation !== null) {
      cancellationReceipt = await validateCancellation(JSON.parse(cancellation), prepared, publish === null);
      if (canonical(cancellationReceipt) !== cancellation)
        throw Error("GUEST_ADOPTION_RECOVERY_NONCANONICAL");
    }
    if ((publish !== null && cancel !== null && !cancellationReceipt) ||
        (cancelRequest !== null && (publish !== null || cancellationReceipt || prepared.preparation.drafts.length)))
      throw Error("GUEST_ADOPTION_RECOVERY_CONFLICT");
    return {
      ...prepared,
      ...(cancellationReceipt ? { cancellationReceipt } : {}),
      ...(cancelRequest !== null ? { preparedCancellationRequested: true as const } : {}),
      nextAction:
        cancel !== null
            ? ("REMAIN_GUEST" as const)
            : publish !== null
              ? ("QUERY_SERVER_STATUS" as const)
              : ("RESUME_PREFLIGHT" as const),
    };
  }
  async function read(adoptionId: string, targetAccountId?: string) {
    const state = await readState(adoptionId, targetAccountId);
    if (state?.captureBinding !== undefined)
      throw Error("GUEST_ADOPTION_CAPTURE_VERSION_REQUIRED");
    return state;
  }
  async function scan() {
    try {
      const legacy = [];
      let capture: {
        binding: z.infer<typeof guestCaptureBindingSchema>;
        publicationRequested: boolean;
        cancelRequested: boolean;
        canCancelLocally: boolean;
      } | null = null;
      for (const id of await deps.files.listAttempts()) {
        const state = await readState(id);
        if (state?.captureBinding !== undefined) {
          if (capture) throw Error("GUEST_ADOPTION_RECOVERY_CONFLICT");
          capture = {
            binding: state.captureBinding,
            publicationRequested: state.publicationRequested,
            cancelRequested: state.cancelRequested,
            canCancelLocally: state.canCancelLocally,
          };
        } else if (state && state.nextAction !== "REMAIN_GUEST") {
          legacy.push(state);
        }
      }
      if (capture && legacy.length > 0) throw Error("GUEST_ADOPTION_RECOVERY_CONFLICT");
      const publications = legacy.filter((state) => state.nextAction === "QUERY_SERVER_STATUS");
      const pendingIds = publications.map((state) => state.preparation.adoptionId);
      if (capture?.publicationRequested || capture?.cancelRequested)
        pendingIds.push(capture.binding.adoptionId);
      noteInspectedGuestPublications(scope.localId, pendingIds);
      return { legacy, publications, capture };
    } catch (error) {
      noteGuestPublicationRequested(scope.localId);
      throw error;
    }
  }
  async function validateCancellation(input: unknown, prepared: Awaited<ReturnType<typeof checkedPreparation>>, allowUnstaged = false) {
    const p = prepared.preparation;
    const receipt = await validateGuestAdoptionCancellationReceipt(input, {
      contractVersion: 1,
      adoptionId: p.adoptionId,
      sourceGuestLocalId: p.sourceGuestLocalId,
      targetAccountId: p.targetAccountId,
      inventorySha256: p.inventorySha256,
    }, tripCoreSha256Hex);
    if (allowUnstaged && receipt.preparationSha256 === null) return receipt;
    if (receipt.preparationSha256 !== prepared.preparationSha256 || !receipt.planSha256)
      throw Error("GUEST_ADOPTION_CANCELLATION_CHECKPOINT_MISMATCH");
    return receipt;
  }
  async function immutable(
    adoptionId: string,
    checkpoint: GuestRecoveryCheckpoint,
    text: string,
  ) {
    const existing = await deps.files.read(adoptionId, checkpoint);
    if (existing !== null) {
      if (existing !== text) throw Error("GUEST_ADOPTION_RECOVERY_REUSE_MISMATCH");
      return;
    }
    await deps.assertGuest();
    await deps.files.create(adoptionId, checkpoint, text);
    if ((await deps.files.read(adoptionId, checkpoint)) !== text)
      throw Error("GUEST_ADOPTION_RECOVERY_WRITE_UNVERIFIED");
  }
  return {
    async assertPreparedCancellationWithinGate(adoptionId: string, targetAccountId: string) {
      await deps.assertGuest();
      const prior = await read(adoptionId, targetAccountId);
      if (prior?.nextAction !== "RESUME_PREFLIGHT" || !prior.preparedCancellationRequested)
        throw Error("GUEST_ADOPTION_AUTHORITATIVE_STATUS_REQUIRED");
      await deps.assertGuest();
    },
    requestUnpublishedCancellation(adoptionId: string, targetAccountId: string) {
      return pinned(async () => {
        const prior = await read(adoptionId, targetAccountId);
        if (prior?.nextAction !== "RESUME_PREFLIGHT" || prior.cancellationReceipt ||
            prior.preparation.drafts.length)
          throw Error("GUEST_ADOPTION_AUTHORITATIVE_STATUS_REQUIRED");
        const { preparation: p, preparationSha256 } = prior;
        await immutable(adoptionId, "cancel-requested", canonical({
          schemaId: p.schemaId, sourceKind: p.sourceKind, sourceGuestLocalId: scope.localId,
          adoptionId, targetAccountId, checkpoint: "CANCEL_REQUESTED", preparationSha256,
        }));
      });
    },
    recordServerCancellation(adoptionId: string, targetAccountId: string, receipt: unknown) {
      return pinned(async () => {
        const prior = await read(adoptionId, targetAccountId);
        if (!prior || prior.nextAction === "REMAIN_GUEST" || prior.preparedCancellationRequested)
          throw Error("GUEST_ADOPTION_AUTHORITATIVE_STATUS_REQUIRED");
        const checked = await validateCancellation(receipt, prior, prior.nextAction === "RESUME_PREFLIGHT");
        await immutable(adoptionId, "cancellation-receipt", canonical(checked));
        return read(adoptionId, targetAccountId);
      });
    },
    finishServerCancellation(adoptionId: string, targetAccountId: string) {
      return pinned(async () => {
        const prior = await read(adoptionId, targetAccountId);
        if (!prior || (!prior.cancellationReceipt && !prior.preparedCancellationRequested))
          throw Error("GUEST_ADOPTION_AUTHORITATIVE_STATUS_REQUIRED");
        const p = prior.preparation;
        // This getter is already under the apply gate; do not acquire it recursively.
        const verification = await guestVerificationSession.readForLocalCache({
          sourceGuestLocalId: p.sourceGuestLocalId, targetAccountId,
          adoptionId,
        }, scope.generation);
        if (verification.status !== "REVOKED")
          throw Error("GUEST_VERIFICATION_REVOCATION_PENDING");
        await immutable(adoptionId, "cancelled", canonical({
          schemaId: p.schemaId, sourceKind: p.sourceKind,
          sourceGuestLocalId: p.sourceGuestLocalId, adoptionId, targetAccountId,
          checkpoint: "CANCELLED", preparationSha256: prior.preparationSha256,
        }));
        return read(adoptionId, targetAccountId);
      });
    },
    inspectPublicationRequests() {
      return pinned(async () => (await scan()).publications);
    },
    // The caller already owns the Account apply gate while admitting a new v2 attempt.
    async isRetiredLegacyAttemptWithinGate(adoptionId: string) {
      await deps.assertGuest();
      const state = await readState(adoptionId);
      await deps.assertGuest();
      return state !== null && "nextAction" in state && state.nextAction === "REMAIN_GUEST";
    },
    inspectPendingAttempts() {
      return pinned(async () => {
        const { legacy, capture } = await scan();
        return { legacy, capture };
      });
    },
    inspectPreparedAttempts() {
      return pinned(async () => (await scan()).legacy.filter(
        (state) => state.nextAction === "RESUME_PREFLIGHT",
      ));
    },
    read: (adoptionId: string, targetAccountId?: string) =>
      pinned(() => read(adoptionId, targetAccountId)),
    async prepare(input: GuestAdoptionPreparation) {
      const candidate = guestAdoptionPreparationSchema.parse(input);
      const text = canonical(candidate);
      return pinned(async () => {
        const checked = await checkedPreparation(
          text,
          candidate.adoptionId,
          candidate.targetAccountId,
        );
        const attempts = await deps.files.listAttempts();
        for (const attemptId of attempts) {
          const prior = await read(attemptId);
          if (
            attemptId !== checked.preparation.adoptionId &&
            prior &&
            prior.nextAction !== "REMAIN_GUEST"
          )
            throw Error("GUEST_ADOPTION_ALREADY_IN_PROGRESS");
        }
        await immutable(checked.preparation.adoptionId, "prepared", text);
        return read(checked.preparation.adoptionId, checked.preparation.targetAccountId);
      });
    },
    requestPublication(
      adoptionId: string,
      targetAccountId: string,
      preparationSha256: string,
    ) {
      return pinned(async () => {
        const prior = await read(adoptionId, targetAccountId);
        if (
          !prior ||
          prior.preparedCancellationRequested ||
          prior.preparationSha256 !== digest.parse(preparationSha256) ||
          prior.nextAction === "REMAIN_GUEST"
        )
          throw Error("GUEST_ADOPTION_PREPARATION_REQUIRED");
        const { preparation: p } = prior;
        noteGuestPublicationRequested(scope.localId);
        await immutable(
          adoptionId,
          "publish-requested",
          canonical({
            schemaId: p.schemaId,
            sourceKind: p.sourceKind,
            sourceGuestLocalId: p.sourceGuestLocalId,
            adoptionId,
            targetAccountId,
            checkpoint: "PUBLISH_REQUESTED",
            preparationSha256,
          }),
        );
        return read(adoptionId, targetAccountId);
      });
    },
    cancelBeforePublication(adoptionId: string, targetAccountId: string, options?: {
      requireClosedCredential: true;
    }) {
      return pinned(async () => {
        const prior = await read(adoptionId, targetAccountId);
        if (!prior || prior.nextAction === "QUERY_SERVER_STATUS")
          throw Error("GUEST_ADOPTION_AUTHORITATIVE_STATUS_REQUIRED");
        if (options?.requireClosedCredential) {
          if (prior.preparation.drafts.length)
            throw Error("GUEST_ADOPTION_DRAFT_RESTORE_REQUIRED");
          await guestVerificationSession.assertUnstartedCredentialClosedWithinGate({
            adoptionId, targetAccountId, sourceGuestLocalId: scope.localId,
          }, scope.generation);
        }
        const { preparation: p, preparationSha256 } = prior;
        await immutable(
          adoptionId,
          "cancelled",
          canonical({
            schemaId: p.schemaId,
            sourceKind: p.sourceKind,
            sourceGuestLocalId: p.sourceGuestLocalId,
            adoptionId,
            targetAccountId,
            checkpoint: "CANCELLED",
            preparationSha256,
          }),
        );
        return read(adoptionId, targetAccountId);
      });
    },
  };
}

export async function openGuestAdoptionRecovery(scope: Scope) {
  scope = Object.freeze(scopeSchema.parse(scope));
  const assertGuest = async () => {
    assertAccountRequestGeneration({
      accountId: scope.localId,
      generation: scope.generation,
    });
    const guest = await requireCommittedGuestPrincipal();
    if (guest.localId !== scope.localId) throw Error("GUEST_ADOPTION_RECOVERY_SCOPE");
    assertAccountRequestGeneration({
      accountId: scope.localId,
      generation: scope.generation,
    });
  };
  await assertGuest();
  const { createGuestRecoveryFiles } = await import("./guestRecoveryFiles");
  return createGuestAdoptionRecovery({
    scope,
    files: createGuestRecoveryFiles(scope.localId),
    assertGuest,
  });
}

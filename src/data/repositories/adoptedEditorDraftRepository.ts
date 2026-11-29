import { z } from "zod";
import { guestTripDraftSnapshotSchema } from "@/domain/auth/guestTripDraft";
import { guestP1DraftSnapshotSchema } from "@/domain/auth/guestP1Draft";
import { coreHash, coreUuid } from "@/domain/trip/tripCoreV2";
import {
  assertAccountRequestContext,
  assertAccountTransitionLease,
  withAccountApplyGate,
  type AccountScope,
  type AccountTransitionLease,
} from "../auth/accountRequestContext";
import type { SecureSessionStorage } from "../auth/authSessionRepository";
import type { GuestRecoveryFiles } from "../auth/guestAdoptionRecovery";
import {
  guestCaptureMappedSchema,
  guestCaptureRestoredSchema,
} from "../auth/guestCaptureAdoptionCheckpoint";
import {
  canonicalGuestCapture,
  guestCaptureDigest,
  readGuestCapturePreparation,
} from "../auth/guestCapturePartition";

const draftSchema = z.union([guestTripDraftSnapshotSchema, guestP1DraftSnapshotSchema]);
const slotSchema = z.strictObject({ adoptionId: coreUuid, id: coreUuid, sha256: coreHash });
export type AdoptedEditorDraftSlot = z.infer<typeof slotSchema>;
type DraftSlot = AdoptedEditorDraftSlot;
type TripCreate = Extract<z.infer<typeof guestTripDraftSnapshotSchema>, { mode: "CREATE" }>;
type P1Create = z.infer<typeof guestP1DraftSnapshotSchema> & { mode: "CREATE" };

export function createAdoptedEditorDraftRepository(
  storage: Pick<SecureSessionStorage, "getItem" | "setItem">,
  accounts: () => Promise<string>,
  openFiles: (sourceGuestId: string) => Pick<GuestRecoveryFiles, "read">,
) {
  const indexKey = (accountId: string) => `otr.adopted-editor-drafts.v1.${accountId}`;
  const dismissedKey = (accountId: string, slot: DraftSlot) =>
    `${indexKey(accountId)}.${slot.adoptionId}.${slot.id}`;

  async function readDrafts(proof: z.infer<typeof guestCaptureRestoredSchema>) {
    const files = openFiles(proof.sourceGuestLocalId);
    const [prepared, mapped, restored, cancelled, cancellationReceipt] = await Promise.all([
      files.read(proof.adoptionId, "prepared"),
      files.read(proof.adoptionId, "capture-mapped"),
      files.read(proof.adoptionId, "capture-restored"),
      files.read(proof.adoptionId, "cancelled"),
      files.read(proof.adoptionId, "cancellation-receipt"),
    ]);
    const { destinationMetadataSha256: _destination, ...parent } = proof;
    const expectedMapping = guestCaptureMappedSchema.parse({ ...parent, checkpoint: "CAPTURE_MAPPED" });
    if (!prepared || restored !== canonicalGuestCapture(proof) ||
      mapped !== canonicalGuestCapture(expectedMapping) ||
      cancelled !== null || cancellationReceipt !== null ||
      await guestCaptureDigest(prepared) !== proof.preparationSha256)
      throw Error("ADOPTED_EDITOR_DRAFT_CHECKPOINT_MISMATCH");
    const { preparation, partition } = await readGuestCapturePreparation(JSON.parse(prepared));
    if (canonicalGuestCapture(preparation) !== prepared ||
        preparation.targetAccountId !== proof.targetAccountId ||
        preparation.sourceGuestLocalId !== proof.sourceGuestLocalId ||
        preparation.adoptionId !== proof.adoptionId ||
        preparation.partition.sha256 !== proof.partitionSha256 ||
        partition.captureManifest.sha256 !== proof.manifestSha256)
      throw Error("ADOPTED_EDITOR_DRAFT_CHECKPOINT_MISMATCH");
    return preparation.drafts.map(({ id, sha256, canonicalText }) => {
      const snapshot = draftSchema.parse(JSON.parse(canonicalText));
      if (snapshot.mode !== "CREATE") throw Error("ADOPTED_EDITOR_EDIT_DRAFT_UNSUPPORTED");
      return { slot: { adoptionId: proof.adoptionId, id, sha256 }, snapshot };
    });
  }

  async function scoped<T>(input: AccountScope, work: (scope: AccountScope) => Promise<T>) {
    const context = Object.freeze({ ...input, accountId: coreUuid.parse(input.accountId) });
    const result = await withAccountApplyGate(async () => {
      await assertAccountRequestContext(context, accounts);
      const value = await work(context);
      await assertAccountRequestContext(context, accounts);
      return value;
    });
    await assertAccountRequestContext(context, accounts);
    return result;
  }

  async function readIndex(accountId: string) {
    const text = await storage.getItem(indexKey(accountId));
    if (text === null) return [];
    const index = z.array(guestCaptureRestoredSchema).parse(JSON.parse(text));
    if (index.some(proof => proof.targetAccountId !== accountId) ||
        new Set(index.map(proof => proof.adoptionId)).size !== index.length)
      throw Error("ADOPTED_EDITOR_DRAFT_BINDING_CONFLICT");
    return index;
  }

  async function available(accountId: string) {
    const result = [];
    for (const proof of await readIndex(accountId)) {
      for (const draft of await readDrafts(proof)) {
        const dismissed = await storage.getItem(dismissedKey(accountId, draft.slot));
        if (dismissed === null) result.push(draft);
        else if (dismissed !== draft.slot.sha256) throw Error("ADOPTED_EDITOR_DRAFT_DISMISSAL_MISMATCH");
      }
    }
    return result;
  }
  async function readTripCreateWithinGate(scope: AccountScope, rawSlot: DraftSlot) {
    const slot = slotSchema.parse(rawSlot);
    await assertAccountRequestContext(scope, accounts);
    const draft = (await available(scope.accountId)).find(candidate =>
      candidate.slot.adoptionId === slot.adoptionId && candidate.slot.id === slot.id &&
      candidate.slot.sha256 === slot.sha256);
    await assertAccountRequestContext(scope, accounts);
    if (!draft || draft.snapshot.schemaId !== "otr.auth.guest-trip-draft/1" ||
        draft.snapshot.mode !== "CREATE")
      throw Error("ADOPTED_EDITOR_DRAFT_SLOT_CHANGED");
    return draft.snapshot;
  }
  return {
    // Called by Auth's existing verified install, while it owns the transition lease.
    // The index is a locator only. Draft bytes stay in the immutable Guest checkpoint.
    async bindDuringInstall(lease: AccountTransitionLease, targetAccountId: string, rawRestored: unknown) {
      assertAccountTransitionLease(lease);
      const proof = guestCaptureRestoredSchema.parse(rawRestored);
      if (proof.targetAccountId !== coreUuid.parse(targetAccountId))
        throw Error("ADOPTED_EDITOR_DRAFT_TARGET_MISMATCH");
      if ((await readDrafts(proof)).length === 0) return;
      const key = indexKey(targetAccountId);
      const index = await readIndex(targetAccountId);
      const prior = index.find(row => row.adoptionId === proof.adoptionId);
      assertAccountTransitionLease(lease);
      if (prior && canonicalGuestCapture(prior) !== canonicalGuestCapture(proof))
        throw Error("ADOPTED_EDITOR_DRAFT_BINDING_CONFLICT");
      const value = canonicalGuestCapture(prior ? index : [...index, proof]);
      if (!prior) await storage.setItem(key, value);
      if (await storage.getItem(key) !== value)
        throw Error("ADOPTED_EDITOR_DRAFT_BINDING_UNCONFIRMED");
      assertAccountTransitionLease(lease);
    },
    listTripCreates(context: AccountScope) {
      return scoped(context, async ({ accountId }) => (await available(accountId)).filter(
        (draft): draft is { slot: DraftSlot; snapshot: TripCreate } =>
          draft.snapshot.schemaId === "otr.auth.guest-trip-draft/1",
      ));
    },
    readTripCreateWithinGate,
    readTripCreate(context: AccountScope, slot: DraftSlot) {
      return scoped(context, scope => readTripCreateWithinGate(scope, slot));
    },
    listP1Creates(context: AccountScope, tripId: string) {
      coreUuid.parse(tripId);
      return scoped(context, async ({ accountId }) => (await available(accountId)).filter(
        (draft): draft is { slot: DraftSlot; snapshot: P1Create } =>
          draft.snapshot.schemaId === "otr.auth.guest-p1-draft/1" && draft.snapshot.tripId === tripId,
      ));
    },
    // ManualPlan owns the existing serialized Account gate for opening and saving.
    async readP1CreateWithinGate(context: AccountScope, tripId: string, rawSlot: DraftSlot) {
      const slot = slotSchema.parse(rawSlot);
      coreUuid.parse(tripId);
      await assertAccountRequestContext(context, accounts);
      const draft = (await available(context.accountId)).find(({ slot: current, snapshot }) =>
        current.adoptionId === slot.adoptionId && current.id === slot.id &&
        current.sha256 === slot.sha256 && snapshot.tripId === tripId &&
        snapshot.schemaId === "otr.auth.guest-p1-draft/1",
      );
      await assertAccountRequestContext(context, accounts);
      if (!draft || draft.snapshot.schemaId !== "otr.auth.guest-p1-draft/1")
        throw Error("ADOPTED_EDITOR_DRAFT_SLOT_CHANGED");
      return draft.snapshot;
    },
    dismiss(context: AccountScope, rawSlot: DraftSlot) {
      const slot = slotSchema.parse(rawSlot);
      return scoped(context, async scope => {
        const accountId = scope.accountId;
        const key = dismissedKey(accountId, slot);
        if (await storage.getItem(key) === slot.sha256) return;
        const current = (await available(accountId)).find(draft =>
          draft.slot.adoptionId === slot.adoptionId && draft.slot.id === slot.id &&
          draft.slot.sha256 === slot.sha256);
        if (!current) throw Error("ADOPTED_EDITOR_DRAFT_SLOT_CHANGED");
        await assertAccountRequestContext(scope, accounts);
        await storage.setItem(key, slot.sha256);
        if (await storage.getItem(key) !== slot.sha256)
          throw Error("ADOPTED_EDITOR_DRAFT_DISMISSAL_UNCONFIRMED");
      });
    },
  };
}

export async function openAdoptedEditorDraftRepository() {
  const [store, { requireAdoptedUserId }, { createGuestRecoveryFiles }] = await Promise.all([
    import("expo-secure-store"),
    import("../auth/authRepository"),
    import("../auth/guestRecoveryFiles"),
  ]);
  return createAdoptedEditorDraftRepository({
    getItem: store.getItemAsync,
    setItem: store.setItemAsync,
  }, requireAdoptedUserId, createGuestRecoveryFiles);
}

import type { adoptCaptureDraftInventory } from "../repositories/captureDraftRepository";
import { assertGuestCaptureComposerTrips, guestCaptureComposerSha256 } from "./guestInertCapturePreparation";
import type { CoreDatabase } from "../repositories/tripCoreV2Repository";
import { guestCaptureHandoffSchema } from "@/domain/capture/guestCaptureHandoff";
import { guestAdoptionStatusV2RequestSchema } from "@/domain/auth/guestAdoptionReceiptV2";
import { readGuestPrivateProfile, seedAdoptedPrivateProfile } from "./privateAccountProfileLocal";
import { openDatabase } from "../db/database";
import { createScopedImportSubmissionReader } from "../repositories/importSubmissionRepository";
import { tripCoreSha256Hex } from "../repositories/tripCoreSha256";
import { createGuestCaptureAdoptionRecovery } from "./guestCaptureAdoptionRecovery";
import { createGuestAdoptionTransport } from "./guestAdoptionTransport";
import { preparePublishedGuestCaptureSession } from "./guestAdoptionRestore";
import { createGuestDatasetCensus } from "./guestDatasetCensus";
import { guestTripP1ProjectionV2Schema } from "./guestTripP1ProjectionV2";
import { withGuestCaptureSourceForPublicationRecovery } from "./guestLocalWorkspace";
import {
  canonicalGuestCapture, guestCaptureBindingSchema, readGuestCapturePreparation,
} from "./guestCapturePartition";
import type { GuestAdoptionV2RecoveryPorts } from "./guestAdoptionReceiptV2Qualification";

type Binding = ReturnType<typeof guestCaptureBindingSchema.parse>;

// Called by login before the Session transition. Owns the lifetime of the
// original read-only copy and can only recover an existing v2 publication.
export function createPublishedGuestCaptureLogin(deps: {
  withSource: typeof withGuestCaptureSourceForPublicationRecovery;
  openTarget(): Promise<CoreDatabase>;
  transport(
    ...args: Parameters<typeof createGuestAdoptionTransport>
  ): Pick<ReturnType<typeof createGuestAdoptionTransport>, "v2" | "targetReads">;
  targetFiles: typeof createScopedImportSubmissionReader;
  restoreComposer?: typeof adoptCaptureDraftInventory;
  bindEditorDrafts?: Parameters<typeof preparePublishedGuestCaptureSession>[5];
}) {
  return async function preparePublishedGuestCaptureLogin(input: Binding, signal?: AbortSignal) {
    const binding = guestCaptureBindingSchema.parse(input);
    const checkSignal = () => {
      if (signal?.aborted) throw Error("AUTH_ACTIVATION_CANCELED");
    };
    checkSignal();
    return deps.withSource(binding, async source => {
      const prepared = await readGuestCapturePreparation(source.preparation);
      if (prepared.preparation.drafts.length && !deps.bindEditorDrafts)
        throw Error("GUEST_ADOPTION_DRAFT_RESTORE_REQUIRED");
      const manifest = guestCaptureHandoffSchema.parse(prepared.manifest);
      const { coverage } = guestTripP1ProjectionV2Schema.parse(prepared.projection);
      const transport = deps.transport(source.scope, binding, { signal });
      const reads = transport.targetReads;
      async function assertSource() {
        checkSignal();
        await source.assertCurrent();
        checkSignal();
      }
      await assertSource();
      if (reads.scope.accountId !== binding.targetAccountId ||
          await reads.account() !== binding.targetAccountId)
        throw Error("GUEST_CAPTURE_RECOVERY_TARGET_MISMATCH");
      const census = createGuestDatasetCensus(source.database, async () => {
        await assertSource();
        return binding.sourceGuestLocalId;
      }, source.scope);
      const composer = await source.assertFilesCurrent();
      const composerSha = await guestCaptureComposerSha256(composer, source.scope, manifest.sourceGeneration);
      async function exactComposer(proof: typeof composer) {
        if (await guestCaptureComposerSha256(proof, source.scope, manifest.sourceGeneration) !== composerSha)
          throw Error("GUEST_CAPTURE_WORKSPACE_CHANGED");
      }
      assertGuestCaptureComposerTrips(composer, prepared.preparation.tripIds);
      if (composerSha && !deps.restoreComposer) throw Error("GUEST_CAPTURE_COMPOSER_RESTORE_REQUIRED");
      const original = await census({
        sourceGuestLocalId: binding.sourceGuestLocalId,
        generation: source.scope.generation,
        files: {
          status: "COMPLETE",
          entries: manifest.payloads.map(({ sourcePayloadId, sha256, byteCount }) => ({
            id: sourcePayloadId, sha256, bytes: byteCount,
          })),
        },
        liveDrafts: {
          status: "COMPLETE",
          entries: prepared.preparation.drafts.map(({ id, sha256, bytes }) => ({ id, sha256, bytes })),
        },
      }, "INERT_CAPTURE", composerSha, coverage === "SERVER_TRIP_PERSON_MANUAL_P1_P6");
      if (!original.readyForServerPreflight ||
          original.inventorySha256 !== prepared.preparation.inventorySha256 ||
          original.sqliteVersion !== manifest.sourceSqliteVersion ||
          canonicalGuestCapture(original.tripIds) !== canonicalGuestCapture(prepared.preparation.tripIds))
        throw Error("GUEST_CAPTURE_WORKSPACE_CHANGED");
      await exactComposer(await source.assertFilesCurrent());

      const pinned = canonicalGuestCapture(prepared.preparation);
      const qualification = {
        async qualifyPartition(candidate) {
          await assertSource();
          if (canonicalGuestCapture(candidate.preparation) !== pinned)
            throw Error("GUEST_CAPTURE_PARTITION_PROOF_MISMATCH");
          await exactComposer(await source.assertFilesCurrent());
          return structuredClone(prepared.expected);
        },
        async qualifyRegistry(projection) {
          await assertSource();
          // The source opener checked the registry on this same query-only copy.
          if (canonicalGuestCapture(projection) !== prepared.partition.serverProjection.canonicalText ||
              projection.registrySha256 !== manifest.registryQualificationSha256)
            throw Error("GUEST_CAPTURE_SCHEMA_UNSUPPORTED");
          return { ...binding, inventorySha256: projection.inventorySha256,
            sqliteVersion: projection.sqliteVersion, registrySha256: projection.registrySha256,
            projectionSha256: prepared.partition.serverProjection.sha256 };
        },
        async readAuthenticatedPublication(input) {
          const { receiptId, receiptSha256, ...request } = input;
          const status = await transport.v2.status(guestAdoptionStatusV2RequestSchema.parse(request));
          if (status.status !== "PUBLISHED" ||
              status.receipt.receiptId !== receiptId || status.receipt.receiptSha256 !== receiptSha256)
            throw Error("GUEST_CAPTURE_PUBLICATION_MISMATCH");
          const receipt = await transport.v2.receipt({ ...request, receiptId, receiptSha256 });
          await assertSource();
          return { status, receipt };
        },
      } satisfies Omit<Required<GuestAdoptionV2RecoveryPorts>, "assertCurrent">;

      const database = await deps.openTarget();
      await assertSource();
      const targetFiles = deps.targetFiles({
        ...reads.scope,
        async assertCurrent() {
          await assertSource();
          if (await reads.account() !== binding.targetAccountId)
            throw Error("GUEST_CAPTURE_RECOVERY_TARGET_MISMATCH");
        },
      });
      const recovery = createGuestCaptureAdoptionRecovery({
        binding,
        context: { ...reads.scope, tripId: "" },
        getAccountId: reads.account,
        assertCurrent: assertSource,
        files: source.files,
        qualification,
        transport: transport.v2,
        source: {
          database: source.database,
          scope: {
            accountId: binding.sourceGuestLocalId, generation: manifest.sourceGeneration,
            assertFrozen: assertSource, readSubmissionIntent: source.readSubmissionIntent,
          },
        },
        capture: {
          database,
          storage: {
            sha256: tripCoreSha256Hex,
            newId() { throw Error("GUEST_CAPTURE_RECOVERY_FIXED_ID_REQUIRED"); },
            now() { throw Error("GUEST_CAPTURE_RECOVERY_ORIGINAL_TIMESTAMP_REQUIRED"); },
          },
          async assertTripReadable(tripId) {
            await reads.core.collection({ ...reads.scope, tripId });
          },
          async sourceBytes(sourcePayloadId) {
            const row = await source.database.getFirstAsync<{ bytes: Uint8Array }>(
              "SELECT bytes FROM local_capture_payloads WHERE account_id=? AND id=?",
              binding.sourceGuestLocalId, sourcePayloadId,
            );
            if (!(row?.bytes instanceof Uint8Array)) throw Error("GUEST_CAPTURE_ORIGINAL_MISSING");
            return row.bytes;
          },
          async readSubmissionIntent(batch) {
            const pending = await targetFiles.inventory();
            return pending.find(entry => entry.batchId === batch.batchId)?.record ?? null;
          },
        },
      });
      const preparedSession = await preparePublishedGuestCaptureSession(binding, database, reads, recovery, {
        assertCurrent: assertSource,
        ...qualification,
      }, deps.bindEditorDrafts, composer && composerSha && deps.restoreComposer
        ? async receipt => {
          await deps.restoreComposer!(composer, {
            binding, context: reads.scope, account: reads.account, assertSourceGuest: assertSource,
            async assertSourceAuthorized(proof) {
              await exactComposer(proof);
              await exactComposer(await source.assertFilesCurrent());
              if (receipt.inventorySha256 !== original.inventorySha256)
                throw Error("GUEST_CAPTURE_PUBLICATION_MISMATCH");
              await assertSource();
            },
            async assertTripReadable(tripId) {
              await reads.core.collection({ ...reads.scope, tripId });
            },
          });
        } : undefined);
      if (original.tables.some(({ name, rows }) => name === "account_private_profile_local" && rows)) {
        const profile = await readGuestPrivateProfile(source.database, binding.sourceGuestLocalId);
        if (!profile) throw Error("GUEST_CAPTURE_WORKSPACE_CHANGED");
        await seedAdoptedPrivateProfile(database, binding.targetAccountId, profile, async () => {
          await assertSource();
          if (await reads.account() !== binding.targetAccountId) throw Error("GUEST_CAPTURE_RECOVERY_TARGET_MISMATCH");
        });
      }
      return preparedSession;
    });
  }
}

export const preparePublishedGuestCaptureLogin = createPublishedGuestCaptureLogin({
  withSource: withGuestCaptureSourceForPublicationRecovery,
  openTarget: openDatabase,
  transport: createGuestAdoptionTransport,
  targetFiles: createScopedImportSubmissionReader,
  async restoreComposer(...args) {
    return (await import("../repositories/captureDraftRepository")).adoptCaptureDraftInventory(...args);
  },
  async bindEditorDrafts(lease, targetAccountId, restored) {
    const [
      { guestVerificationSession },
      { openAdoptedEditorDraftRepository },
    ] = await Promise.all([
      import("./authRepository"), import("../repositories/adoptedEditorDraftRepository"),
    ]);
    const verified = await guestVerificationSession.readForTransition({
      sourceGuestLocalId: restored.sourceGuestLocalId,
      targetAccountId,
      adoptionId: restored.adoptionId,
    }, lease);
    if (verified.status !== "SESSION" || verified.session.identity?.userId !== targetAccountId)
      throw Error("GUEST_ADOPTION_VERIFICATION_REQUIRED");
    await (await openAdoptedEditorDraftRepository()).bindDuringInstall(lease, targetAccountId, restored);
  },
});

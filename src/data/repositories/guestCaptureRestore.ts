import type { z } from "zod";
import { equalCaptureBytes, CAPTURE_LIMITS } from "@/domain/capture/localCapture";
import {
  validateGuestCaptureHandoff,
  captureHandoffJson,
  type GuestCaptureHandoff,
} from "@/domain/capture/guestCaptureHandoff";
import {
  canonicalSubmission,
  type CaptureSubmissionInput,
  type SubmissionRequest,
} from "@/domain/capture/captureSubmission";
import {
  assertAccountRequestContext,
  withAccountApplyGate,
  type AccountRequestContext,
} from "../auth/accountRequestContext";
import {
  readGuestCapturePreparation,
  guestCaptureDigest,
} from "../auth/guestCapturePartition";
import {
  guestCaptureMappedSchema,
  guestCaptureRestoredSchema,
} from "../auth/guestCaptureAdoptionCheckpoint";
import {
  createLocalCaptureTransactionStore,
  type LocalCaptureDatabase,
  type LocalCaptureDependencies,
} from "./localCaptureInboxRepository";
import { createCaptureSubmissionTransactionStore } from "./captureSubmissionRepository";
import { hasGuestCaptureRecoveryRows } from "./guestCaptureSourceProof";

type Mapped = z.infer<typeof guestCaptureMappedSchema>;
type RestoreDependencies = {
  database: LocalCaptureDatabase;
  getAccountId(): Promise<string>;
  context: AccountRequestContext;
  storage: LocalCaptureDependencies;
  assertCurrent(): Promise<void>;
  assertTripReadable(tripId: string): Promise<void>;
  sourceBytes(sourcePayloadId: string): Promise<Uint8Array>;
  // Reads the existing Account ImportSubmission store; non-null intent is executable authority.
  readSubmissionIntent(batch: SubmissionRequest): Promise<unknown | null>;
};

function createRestoreStore(deps: RestoreDependencies) {
  const { database: db, storage } = deps;
  const context = Object.freeze({ ...deps.context });
  const captures = createLocalCaptureTransactionStore(db, storage);
  const submissions = createCaptureSubmissionTransactionStore(db, storage);
  const current = async () => {
    await assertAccountRequestContext(context, deps.getAccountId);
    await deps.assertCurrent();
    await assertAccountRequestContext(context, deps.getAccountId);
  };
  const conflict = () => {
    throw Error("GUEST_CAPTURE_DESTINATION_CONFLICT");
  };
  async function assertInert(manifest: GuestCaptureHandoff) {
    for (const batch of manifest.batches) {
      if ((await deps.readSubmissionIntent(batch.destination)) !== null)
        throw Error("GUEST_CAPTURE_EXECUTABLE_INTENT");
    }
    if (
      await hasGuestCaptureRecoveryRows(db, {
        accountId: context.accountId,
        batchIds: manifest.batches.map((b) => b.destination.batchId),
        captureIds: manifest.captures.map((c) => c.destination.id),
        inputIds: manifest.inputs.map((i) => i.destinationDeclaration.id),
      })
    )
      throw Error("GUEST_CAPTURE_EXECUTABLE_INTENT");
  }
  async function readSource(manifest: GuestCaptureHandoff) {
    await current();
    if (manifest.targetAccountId !== context.accountId)
      throw Error("GUEST_CAPTURE_RESTORE_SCOPE");
    for (const trip of manifest.trips) {
      await deps.assertTripReadable(trip.destinationTripId);
      await current();
    }
    await assertInert(manifest);
    const bytes = new Map<string, Uint8Array>();
    for (const payload of manifest.payloads) {
      const value = Uint8Array.from(await deps.sourceBytes(payload.sourcePayloadId));
      await current();
      if (
        value.length !== payload.byteCount ||
        (await storage.sha256(value)) !== payload.sha256
      )
        throw Error("GUEST_CAPTURE_ORIGINAL_CHANGED");
      const previous = bytes.get(payload.destinationPayloadId);
      if (previous && !equalCaptureBytes(previous, value)) conflict();
      bytes.set(payload.destinationPayloadId, value);
    }
    await current();
    return bytes;
  }
  async function readback(m: GuestCaptureHandoff, bytes: Map<string, Uint8Array>) {
    const observedCaptures = [];
    for (const c of m.captures) {
      const observed = await captures.load(context.accountId, c.destination.id);
      if (
        captureHandoffJson(observed.capture) !== captureHandoffJson(c.destination) ||
        !equalCaptureBytes(observed.bytes, bytes.get(c.destination.payloadId)!)
      )
        conflict();
      observedCaptures.push(observed.capture);
    }
    const observedBatches = [];
    for (const b of m.batches) {
      const observed = await submissions.load(context, b.destination.jobId);
      if (canonicalSubmission(observed.batch) !== canonicalSubmission(b.destination))
        conflict();
      for (const i of observed.inputs) {
        const expected = m.inputs.find((v) => v.destinationDeclaration.id === i.id);
        if (!expected) return conflict();
        const successor = m.inputs.filter(
          (v) => v.destinationDeclaration.continuesFromInputId === i.id,
        );
        const expectedInput: CaptureSubmissionInput = {
          ...expected.destinationDeclaration,
          revision: expected.destinationFinalRevision,
          contentSha256: expected.source.contentSha256,
          contentByteCount: expected.source.contentByteCount,
          state: expected.source.state,
          pendingReason: expected.source.pendingReason,
          failureCode: expected.source.failureCode,
          captureId: expected.destinationCaptureId,
          payloadId: expected.destinationPayloadId,
          captureRevision: expected.destinationAcceptedCaptureRevision,
          acceptedAt: expected.destinationAcceptedAt,
          continuesFromJobId: expected.source.continuesFromJobId,
          continuedIn: successor.map((v) => ({
            inputId: v.destinationDeclaration.id,
            jobId: m.batches.find((b) => b.destination.batchId === v.destinationBatchId)!
              .destination.jobId,
          })),
        };
        const normalize = (value: CaptureSubmissionInput) => ({
          ...value,
          continuedIn: [...value.continuedIn].sort((a, b) =>
            a.inputId.localeCompare(b.inputId),
          ),
        });
        if (
          captureHandoffJson(normalize(i)) !==
          captureHandoffJson(normalize(expectedInput))
        )
          conflict();
      }
      observedBatches.push({ batch: observed.batch, inputs: observed.inputs });
    }
    return storage.sha256(
      new TextEncoder().encode(
        captureHandoffJson({
          captures: observedCaptures,
          batches: observedBatches,
        }),
      ),
    );
  }
  async function insert(m: GuestCaptureHandoff, bytes: Map<string, Uint8Array>) {
    const counts = await db.getFirstAsync<{
      rows: number;
      accountBytes: number;
      deviceBytes: number;
    }>(
      `SELECT (SELECT count(*) FROM local_capture_inbox WHERE account_id=?) AS rows,
      (SELECT coalesce(sum(byte_count),0) FROM local_capture_payloads WHERE account_id=?) AS accountBytes,
      (SELECT coalesce(sum(byte_count),0) FROM local_capture_payloads) AS deviceBytes`,
      context.accountId,
      context.accountId,
    );
    const payloadIds = new Set<string>();
    let additional = 0;
    for (const p of m.payloads) {
      if (payloadIds.has(p.destinationPayloadId)) continue;
      payloadIds.add(p.destinationPayloadId);
      const old = await db.getFirstAsync<{
        bytes: Uint8Array;
        sha256: string;
        byte_count: number;
      }>(
        "SELECT bytes,sha256,byte_count FROM local_capture_payloads WHERE account_id=? AND id=?",
        context.accountId,
        p.destinationPayloadId,
      );
      if (p.reuseDestination) {
        if (
          !old ||
          old.sha256 !== p.sha256 ||
          old.byte_count !== p.byteCount ||
          !equalCaptureBytes(old.bytes, bytes.get(p.destinationPayloadId)!)
        )
          conflict();
      } else {
        if (old) conflict();
        additional += p.byteCount;
      }
    }
    if (
      !counts ||
      counts.rows + m.captures.length > CAPTURE_LIMITS.accountRows ||
      counts.accountBytes + additional > CAPTURE_LIMITS.accountBytes ||
      counts.deviceBytes + additional > CAPTURE_LIMITS.deviceBytes
    )
      throw Error("GUEST_CAPTURE_RESTORE_QUOTA");
    for (const id of payloadIds) {
      const p = m.payloads.find((v) => v.destinationPayloadId === id)!;
      if (!p.reuseDestination)
        await db.runAsync(
          "INSERT INTO local_capture_payloads(account_id,id,byte_count,sha256,bytes) VALUES(?,?,CAST(? AS INTEGER),?,?)",
          context.accountId,
          id,
          p.byteCount,
          p.sha256,
          bytes.get(id)!,
        );
    }
    for (const c of m.captures)
      await db.runAsync(
        `INSERT INTO local_capture_inbox(account_id,id,payload_id,kind,original_filename,declared_content_type,created_at,trip_id,state,revision)
       VALUES(?,?,?,?,?,?,?,NULL,'INBOX',1)`,
        context.accountId,
        c.destination.id,
        c.destination.payloadId,
        c.destination.kind,
        c.destination.originalFilename,
        c.destination.declaredContentType,
        c.destination.createdAt,
      );
    for (const b of m.batches) {
      const q = b.destination;
      await db.runAsync(
        `INSERT INTO capture_submission_batches(account_id,batch_id,job_id,submission_key,context_id,format_version,manifest_version,
        created_at,context_json,manifest_json,request_sha256,manifest_sha256) VALUES(?,?,?,?,?,CAST(? AS INTEGER),CAST(? AS INTEGER),?,?,?,?,?)`,
        context.accountId,
        q.batchId,
        q.jobId,
        q.submissionKey,
        q.context.id,
        q.formatVersion,
        q.manifestVersion,
        q.createdAt,
        JSON.stringify(q.context),
        JSON.stringify(q.inputs),
        b.destinationRequestSha256,
        b.destinationManifestSha256,
      );
      for (const declaration of q.inputs) {
        const i = m.inputs.find((v) => v.destinationDeclaration.id === declaration.id)!;
        await db.runAsync(
          `INSERT INTO capture_submission_inputs(account_id,input_id,batch_id,item_key,ordinal,declaration_sha256,
          acquisition_source,kind,original_filename,declared_content_type,continues_from_input_id,row_revision,acceptance_state,pending_reason)
          VALUES(?,?,?,?,CAST(? AS INTEGER),?,?,?,?,?,?,1,'PENDING','READ')`,
          context.accountId,
          declaration.id,
          q.batchId,
          declaration.itemKey,
          declaration.ordinal,
          i.destinationDeclarationSha256,
          declaration.acquisitionSource,
          declaration.kind,
          declaration.originalFilename,
          declaration.declaredContentType,
          declaration.continuesFromInputId,
        );
        if (i.destinationFinalRevision === 2)
          await db.runAsync(
            `UPDATE capture_submission_inputs SET row_revision=2,acceptance_state=?,pending_reason=?,failure_code=?,
          content_sha256=?,content_byte_count=CAST(? AS INTEGER),capture_id=?,accepted_payload_id=?,accepted_capture_revision=CAST(? AS INTEGER),accepted_at=?
          WHERE account_id=? AND input_id=? AND row_revision=1 AND acceptance_state='PENDING' AND pending_reason='READ'`,
            i.source.state,
            i.source.pendingReason,
            i.source.failureCode,
            i.source.contentSha256,
            i.source.contentByteCount,
            i.destinationCaptureId,
            i.destinationPayloadId,
            i.destinationAcceptedCaptureRevision,
            i.destinationAcceptedAt,
            context.accountId,
            declaration.id,
          );
      }
    }
    for (const c of m.captures)
      if (c.destination.tripId !== null)
        await db.runAsync(
          "UPDATE local_capture_inbox SET trip_id=?,state='ASSIGNED',revision=2 WHERE account_id=? AND id=? AND revision=1",
          c.destination.tripId,
          context.accountId,
          c.destination.id,
        );
  }
  async function apply(manifest: GuestCaptureHandoff, write: boolean) {
    const bytes = await readSource(manifest);
    return withAccountApplyGate(async () => {
      await current();
      let digest = "";
      await db.withTransactionAsync(async () => {
        let hasDestination = false;
        for (const c of manifest.captures) {
          if (
            await db.getFirstAsync(
              "SELECT 1 FROM local_capture_inbox WHERE account_id=? AND id=?",
              context.accountId,
              c.destination.id,
            )
          )
            hasDestination = true;
        }
        for (const b of manifest.batches) {
          if (
            await db.getFirstAsync(
              "SELECT 1 FROM capture_submission_batches WHERE account_id=? AND batch_id=?",
              context.accountId,
              b.destination.batchId,
            )
          )
            hasDestination = true;
        }
        // Any existing mapped record must verify completely; partial state is never overwritten.
        if (write && !hasDestination) await insert(manifest, bytes);
        digest = await readback(manifest, bytes);
        await assertInert(manifest);
        await current();
      });
      await current();
      return digest;
    });
  }
  return { apply, current, accountId: context.accountId };
}

// The publication caller owns the authenticated partition and mapped receipt.
export function createGuestCaptureRestore(deps: RestoreDependencies & {
  qualifyMapped(): Promise<{ preparation: unknown; mapped: Mapped }>;
}) {
  const store = createRestoreStore(deps);
  async function apply(write: boolean) {
    await store.current();
    const binding = await deps.qualifyMapped();
    const original = await readGuestCapturePreparation(binding.preparation);
    const mapped = guestCaptureMappedSchema.parse(binding.mapped);
    const manifest = await validateGuestCaptureHandoff(original.manifest, deps.storage.sha256);
    if (
      mapped.targetAccountId !== store.accountId ||
      mapped.targetAccountId !== manifest.targetAccountId ||
      mapped.sourceGuestLocalId !== manifest.sourceGuestLocalId ||
      mapped.adoptionId !== manifest.adoptionId ||
      manifest.inventorySha256 !== original.partition.inventorySha256 ||
      manifest.serverProjectionSha256 !== original.partition.serverProjection.sha256 ||
      mapped.manifestSha256 !== original.partition.captureManifest.sha256 ||
      mapped.partitionSha256 !== original.preparation.partition.sha256 ||
      mapped.preparationSha256 !==
        (await guestCaptureDigest(captureHandoffJson(original.preparation))) ||
      original.preparation.targetAccountId !== manifest.targetAccountId ||
      original.preparation.sourceGuestLocalId !== manifest.sourceGuestLocalId ||
      original.preparation.adoptionId !== manifest.adoptionId ||
      captureHandoffJson([...original.preparation.tripIds].sort()) !==
        captureHandoffJson(manifest.trips.map((t) => t.sourceTripId).sort())
    )
      throw Error("GUEST_CAPTURE_RESTORE_SCOPE");
    return guestCaptureRestoredSchema.parse({
      ...mapped,
      checkpoint: "CAPTURE_RESTORED",
      destinationMetadataSha256: await store.apply(manifest, write),
    });
  }
  return { restore: () => apply(true), verifyDestination: () => apply(false) };
}

// Only the owning Guest login may qualify standalone, never-dispatched custody.
export async function restoreStandaloneGuestCapture(
  deps: Omit<RestoreDependencies, "assertTripReadable">,
  input: GuestCaptureHandoff,
) {
  const manifest = await validateGuestCaptureHandoff(input, deps.storage.sha256);
  if (manifest.trips.length || manifest.captures.some(({ destination }) => destination.tripId !== null) ||
      manifest.batches.some(({ destination }) => destination.context.tripPrior !== null))
    throw Error("GUEST_CAPTURE_RESTORE_SCOPE");
  const store = createRestoreStore({ ...deps, async assertTripReadable() {
    throw Error("GUEST_CAPTURE_RESTORE_SCOPE");
  } });
  return store.apply(manifest, true);
}

import { canonicalSubmission } from "@/domain/capture/captureSubmission";
import {
  captureHandoffJson,
  validateGuestCaptureHandoff,
  type GuestCaptureHandoff,
} from "@/domain/capture/guestCaptureHandoff";
import { localImportDocumentId } from "@/domain/trip/universalImportIdentity";
import { getSchemaVersion } from "../db/migrationRunner";
import { createCaptureSubmissionTransactionStore } from "../repositories/captureSubmissionRepository";
import { hasGuestCaptureRecoveryRows } from "../repositories/guestCaptureSourceProof";
import { createLocalCaptureTransactionStore, type LocalCaptureDatabase } from "../repositories/localCaptureInboxRepository";
import { tripCoreSha256Hex } from "../repositories/tripCoreSha256";
import { guestCaptureDigest, readGuestCaptureCanonical } from "./guestCapturePartition";
import { guestSourceCheckpointSchema } from "./guestTripP1SourceSchema";
import { guestTripP1ProjectionV2Schema, type GuestTripP1ProjectionV2 } from "./guestTripP1ProjectionV2";

type Row = { id: string; account_id: string };

type FrozenCaptureOwner = {
  accountId: string;
  generation: number;
  assertCurrent(): Promise<void>;
  assertNoSubmissionFiles(): Promise<void>;
};

export async function buildFrozenGuestCaptureManifest(
  database: LocalCaptureDatabase,
  owner: FrozenCaptureOwner,
  rawProjection: unknown,
  sourceGeneration = owner.generation,
) {
  const checkpoint = guestSourceCheckpointSchema.parse(rawProjection);
  const projection = guestTripP1ProjectionV2Schema.parse(await readGuestCaptureCanonical(checkpoint));
  return buildGuestCaptureManifest(database, owner, projection, checkpoint.sha256, sourceGeneration);
}

// The same frozen manifest also describes local-only custody before Session install.
export async function buildGuestCaptureManifest(
  database: LocalCaptureDatabase,
  owner: FrozenCaptureOwner,
  projection: Pick<GuestTripP1ProjectionV2,
    "sourceGuestLocalId" | "targetAccountId" | "adoptionId" | "inventorySha256" | "sqliteVersion" | "registrySha256" | "trips">,
  projectionSha256: string,
  sourceGeneration = owner.generation,
) {
  if (projection.sourceGuestLocalId !== owner.accountId ||
      projection.targetAccountId === owner.accountId)
    throw Error("GUEST_CAPTURE_SOURCE_SCOPE");
  const tripIds = new Set(projection.trips.map(({ create }) => create.tripId));
  const trip = (id: string | null) => {
    if (id !== null && !tripIds.has(id)) throw Error("GUEST_CAPTURE_FOREIGN_TRIP");
    return id;
  };
  const forbidden = async (): Promise<never> => { throw Error("GUEST_CAPTURE_SOURCE_READ_ONLY"); };
  const storage = { sha256: tripCoreSha256Hex, newId: () => { throw Error("GUEST_CAPTURE_SOURCE_READ_ONLY"); },
    now: () => { throw Error("GUEST_CAPTURE_SOURCE_READ_ONLY"); } };
  const readOnly = {
    getFirstAsync: database.getFirstAsync.bind(database),
    getAllAsync: database.getAllAsync.bind(database),
    withTransactionAsync: database.withTransactionAsync.bind(database),
    runAsync: forbidden,
  };
  const captures = createLocalCaptureTransactionStore(readOnly, storage);
  const submissions = createCaptureSubmissionTransactionStore(readOnly, storage);
  const manifest: GuestCaptureHandoff = {
    schemaId: "otr.auth.guest-capture-handoff/1",
    sourceGuestLocalId: owner.accountId, sourceGeneration,
    sourceSqliteVersion: projection.sqliteVersion, registryQualificationSha256: projection.registrySha256,
    targetAccountId: projection.targetAccountId, adoptionId: projection.adoptionId,
    inventorySha256: projection.inventorySha256, serverProjectionSha256: projectionSha256,
    trips: [...tripIds].map(id => ({ sourceTripId: id, destinationTripId: id })),
    payloads: [], captures: [], batches: [], inputs: [], prospectiveDocuments: [], retainedRecovery: [],
  };
  if (tripIds.size !== projection.trips.length) throw Error("GUEST_CAPTURE_SOURCE_COVERAGE");
  await owner.assertCurrent();
  await owner.assertNoSubmissionFiles();
  await database.withTransactionAsync(async () => {
    if (await getSchemaVersion(database) !== projection.sqliteVersion)
      throw Error("GUEST_CAPTURE_SCHEMA_UNSUPPORTED");
    if (await hasGuestCaptureRecoveryRows(database))
      throw Error("GUEST_CAPTURE_SOURCE_RECOVERY_REQUIRED");
    const payloads = await database.getAllAsync<Row>("SELECT id,account_id FROM local_capture_payloads ORDER BY id");
    const roster = await database.getAllAsync<Row>("SELECT id,account_id FROM local_capture_inbox ORDER BY id");
    const batches = await database.getAllAsync<Row>("SELECT job_id AS id,account_id FROM capture_submission_batches ORDER BY rowid");
    const inputs = await database.getAllAsync<Row>("SELECT input_id AS id,account_id FROM capture_submission_inputs");
    if ([...payloads, ...roster, ...batches, ...inputs].some(row => row.account_id !== owner.accountId))
      throw Error("GUEST_CAPTURE_FOREIGN_OWNER");
    const payloadIds = new Set<string>();
    for (const row of roster) {
      const { capture: source } = await captures.load(owner.accountId, row.id);
      const tripId = trip(source.tripId);
      const destination = { ...source, accountId: projection.targetAccountId, tripId, revision: tripId === null ? 1 : 2 };
      if (!payloadIds.has(source.payloadId)) {
        payloadIds.add(source.payloadId);
        manifest.payloads.push({ sourcePayloadId: source.payloadId, destinationPayloadId: source.payloadId,
          sha256: source.sha256, byteCount: source.byteCount, reuseDestination: false });
      }
      manifest.captures.push({ source, destination, destinationInitialRevision: 1,
        sourceMetadataSha256: await guestCaptureDigest(captureHandoffJson(source)),
        destinationMetadataSha256: await guestCaptureDigest(captureHandoffJson(destination)) });
      if (tripId !== null) manifest.prospectiveDocuments.push({
        sourceCaptureId: source.id, destinationCaptureId: destination.id, destinationTripId: tripId,
        sha256: source.sha256, destinationDocumentId: localImportDocumentId(projection.targetAccountId, tripId, source.sha256),
      });
    }
    if (payloads.length !== payloadIds.size || payloads.some(row => !payloadIds.has(row.id)))
      throw Error("GUEST_CAPTURE_ORPHAN_PAYLOAD");
    for (const row of batches) {
      const { batch: source, inputs: originals } = await submissions.load({
        accountId: owner.accountId, generation: owner.generation, tripId: "",
      }, row.id);
      trip(source.context.tripPrior?.id ?? null);
      const destination = { ...source, accountId: projection.targetAccountId,
        context: { ...source.context, accountId: projection.targetAccountId } };
      manifest.batches.push({ source, destination,
        sourceRequestSha256: await guestCaptureDigest(canonicalSubmission(source)),
        destinationRequestSha256: await guestCaptureDigest(canonicalSubmission(destination)),
        sourceManifestSha256: await guestCaptureDigest(JSON.stringify(source.inputs)),
        destinationManifestSha256: await guestCaptureDigest(JSON.stringify(destination.inputs)) });
      for (const original of originals) {
        const declaration = source.inputs[original.ordinal];
        const accepted = original.state === "ACCEPTED";
        if (original.pendingReason === "RECOVER_COMMIT")
          throw Error("GUEST_CAPTURE_SOURCE_RECOVERY_REQUIRED");
        const initial = original.state === "PENDING" && original.pendingReason === "READ" &&
          original.contentSha256 === null && original.revision === 1;
        const digest = await guestCaptureDigest(JSON.stringify(declaration));
        manifest.inputs.push({
          sourceBatchId: source.batchId, destinationBatchId: source.batchId,
          source: { ...original, continuedIn: [...original.continuedIn] },
          destinationDeclaration: declaration, sourceDeclarationSha256: digest, destinationDeclarationSha256: digest,
          destinationInitialRevision: 1, destinationFinalRevision: initial ? 1 : 2,
          destinationCaptureId: original.captureId, destinationPayloadId: original.payloadId,
          destinationAcceptedCaptureRevision: accepted ? 1 : null, destinationAcceptedAt: original.acceptedAt,
        });
      }
    }
    const inputIds = new Set(manifest.inputs.map(input => input.source.id));
    if (inputIds.size !== inputs.length || inputs.some(row => !inputIds.has(row.id)))
      throw Error("GUEST_CAPTURE_SOURCE_COVERAGE");
    await owner.assertCurrent();
  });
  await owner.assertNoSubmissionFiles();
  const result = await validateGuestCaptureHandoff(manifest, tripCoreSha256Hex);
  await owner.assertCurrent();
  return result;
}

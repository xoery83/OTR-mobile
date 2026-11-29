import type { GuestCapturePreparation } from "../guestCapturePartition";
// Test-only adaptation of Capture38c5f290 fixture; valid source2 uses existing Core records.
import { fixture as coreFixture } from "../../../../backend/src/guestAdoptionCompositePlan.fixture";
import { createHash, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { expect, vi } from "vitest";
import { migrations } from "../../db/migrations";
import { captureAccountRequestContext } from "../accountRequestContext";
import { serializeDatabaseTransactions } from "../../db/databaseConnection";
import {
  guestCaptureDigest,
} from "../guestCapturePartition";
import {
  submissionRequestSchema,
  type InputDeclaration,
  canonicalSubmission,
} from "@/domain/capture/captureSubmission";
import {
  captureHandoffJson,
  guestCaptureHandoffSchema,
} from "@/domain/capture/guestCaptureHandoff";
import { localImportDocumentId } from "@/domain/trip/universalImportIdentity";
import { createGuestCaptureRestore } from "../../repositories/guestCaptureRestore";
import type { LocalCaptureDatabase } from "../../repositories/localCaptureInboxRepository";
const hash = async (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");
const cleanups: (() => void)[] = [];
export const cleanupGuestCaptureFixture = () => cleanups.splice(0).forEach((fn) => fn());

export async function guestCaptureRecoveryFixture(mode?: "MIXED_PENDING" | "PENDING_ONLY") {
  const directory = mkdtempSync(join(tmpdir(), "guest-capture-restore-"));
  const path = join(directory, "target.sqlite");
  let sql = new DatabaseSync(path);
  sql.exec("PRAGMA foreign_keys=ON");
  for (const migration of migrations) sql.exec(migration.sql);
  cleanups.push(() => {
    sql.close();
    rmSync(directory, { recursive: true, force: true });
  });
  let writes = 0,
    failAt = Infinity,
    rollbacks = 0,
    account = randomUUID();
  const db: LocalCaptureDatabase = serializeDatabaseTransactions({
    async getFirstAsync<T>(query: string, ...values: unknown[]) {
      return (sql.prepare(query).get(...(values as never[])) ?? null) as T | null;
    },
    async getAllAsync<T>(query: string, ...values: unknown[]) {
      return sql.prepare(query).all(...(values as never[])) as T[];
    },
    async runAsync(query: string, ...values: unknown[]) {
      if (++writes === failAt) throw Error("INJECTED_TRANSACTION_INTERRUPTION");
      const result = sql.prepare(query).run(...(values as never[]));
      return {
        changes: Number(result.changes),
        lastInsertRowId: Number(result.lastInsertRowid),
      };
    },
    async withTransactionAsync(work: () => Promise<void>) {
      sql.exec("BEGIN");
      try {
        await work();
        sql.exec("COMMIT");
      } catch (error) {
        sql.exec("ROLLBACK");
        rollbacks++;
        throw error;
      }
    },
  });
  const sourceAccount = randomUUID(),
    tripId = randomUUID(),
    destinationTrip = tripId,
    adoptionId = randomUUID();
  const now = "2026-11-23T00:00:00.000Z";
  const fixtureManifest = {
    materials: [
      {
        mediaType: "text/plain",
        name: "S14_MIXED_QA_HARBOUR_TEXT.txt",
        value: Buffer.from(
          "Synthetic OTR QA. On 18 December 2026, visit Test Harbour Lookout in Auckland, New Zealand. One activity. No start time, end time, street address, booking reference or price is provided.\n",
        ),
        sha256: "6469da143743e8087758b41597f54bee2b3993adf856c9feb25e66b7c4cec320",
      },
      {
        mediaType: "application/pdf",
        name: "universal-p6-activity-qa.pdf",
        value: readFileSync(
          new URL(
            "../../../../docs/ops/import-beta-20261103/owner-ux-preview/fixtures/universal-p6-activity-qa.pdf",
            import.meta.url,
          ),
        ),
        sha256: "f58061aa535c7a5585c4c953890c5d387cf20656cca7129e36861beb82ee1758",
      },
      {
        mediaType: "image/png",
        name: "universal-photo-activity-qa.png",
        value: readFileSync(
          new URL(
            "../../../../docs/ops/import-beta-20261103/owner-ux-preview/fixtures/universal-photo-activity-qa.png",
            import.meta.url,
          ),
        ),
        sha256: "078de830361d65bb3890b43fb30646aa6e6ebfa7088a0f2dc4c7bd7b343fa515",
      },
    ],
  };
  const bytes = new Map<string, Uint8Array>();
  const materials = mode === "PENDING_ONLY" ? [] : fixtureManifest.materials;
  const declarations = materials.map<InputDeclaration>((file, ordinal: number) => ({
    id: randomUUID(),
    itemKey: randomUUID(),
    ordinal,
    acquisitionSource: "files",
    kind:
      file.mediaType === "image/png"
        ? "IMAGE"
        : file.mediaType === "text/plain"
          ? "TEXT"
          : "FILE",
    originalFilename: file.name,
    declaredContentType: file.mediaType,
    continuesFromInputId: null,
  }));
  if (mode) {
    for (const kind of ["TEXT", "FILE", "IMAGE"] as const)
      declarations.push({
        id: randomUUID(),
        itemKey: randomUUID(),
        ordinal: declarations.length,
        acquisitionSource: "files",
        kind,
        originalFilename: null,
        declaredContentType: null,
        continuesFromInputId: null,
      });
  }
  const batchId = randomUUID();
  const sourceBatch = submissionRequestSchema.parse({
    formatVersion: 2,
    manifestVersion: 2,
    accountId: sourceAccount,
    batchId,
    jobId: randomUUID(),
    submissionKey: randomUUID(),
    createdAt: now,
    context: {
      id: randomUUID(),
      version: 1,
      accountId: sourceAccount,
      batchId,
      observedAt: now,
      clock: "DEVICE_WALL",
      entrySurface: "CAPTURE",
      tripPrior: { id: tripId, origin: "PRIOR", observedAt: now },
    },
    inputs: declarations,
  });
  const destinationBatch = submissionRequestSchema.parse({
    ...sourceBatch,
    accountId: account,
    context: {
      ...sourceBatch.context,
      accountId: account,
      tripPrior: { ...sourceBatch.context.tripPrior!, id: destinationTrip },
    },
  });
  const payloads = [],
    captures = [],
    inputs = [],
    documents = [];
  for (const [index, declaration] of sourceBatch.inputs.entries()) {
    if (index >= materials.length) {
      const stage = index - materials.length;
      const pinned = stage === 1 ? fixtureManifest.materials[1] : null;
      const digest = await guestCaptureDigest(JSON.stringify(declaration));
      inputs.push({
        sourceBatchId: sourceBatch.batchId,
        destinationBatchId: sourceBatch.batchId,
        source: {
          ...declaration,
          revision: stage === 0 ? 1 : 2,
          contentSha256: pinned?.sha256 ?? null,
          contentByteCount: pinned?.value.length ?? null,
          state: stage === 2 ? "FAILED" : "PENDING",
          pendingReason: stage === 0 ? "READ" : stage === 1 ? "RECOVER_COMMIT" : null,
          failureCode: stage === 2 ? "READER_FAILURE" : null,
          captureId: null, payloadId: null, captureRevision: null, acceptedAt: null,
          continuedIn: [], continuesFromJobId: null,
        },
        destinationDeclaration: declaration,
        sourceDeclarationSha256: digest,
        destinationDeclarationSha256: digest,
        destinationInitialRevision: 1,
        destinationFinalRevision: stage === 0 ? 1 : 2,
        destinationCaptureId: null, destinationPayloadId: null,
        destinationAcceptedCaptureRevision: null, destinationAcceptedAt: null,
      });
      continue;
    }
    const payloadId = "payload-" + randomUUID(),
      captureId = "capture-" + randomUUID();
    const value = fixtureManifest.materials[index].value;
    bytes.set(payloadId, value);
    const digest = await hash(value);
    expect(digest).toBe(fixtureManifest.materials[index].sha256);
    payloads.push({
      sourcePayloadId: payloadId,
      destinationPayloadId: payloadId,
      sha256: digest,
      byteCount: value.length,
      reuseDestination: false,
    });
    const source = {
      id: captureId,
      accountId: sourceAccount,
      payloadId,
      kind: declaration.kind,
      originalFilename: declaration.originalFilename,
      declaredContentType: declaration.declaredContentType,
      createdAt: now,
      tripId,
      state: "ASSIGNED",
      revision: 6,
      byteCount: value.length,
      sha256: digest,
    };
    const destination = {
      ...source,
      accountId: account,
      tripId: destinationTrip,
      revision: 2,
    };
    captures.push({
      source,
      destination,
      sourceMetadataSha256: await guestCaptureDigest(captureHandoffJson(source)),
      destinationMetadataSha256: await guestCaptureDigest(
        captureHandoffJson(destination),
      ),
      destinationInitialRevision: 1,
    });
    inputs.push({
      sourceBatchId: sourceBatch.batchId,
      destinationBatchId: sourceBatch.batchId,
      source: {
        ...declaration,
        revision: 5,
        contentSha256: digest,
        contentByteCount: value.length,
        state: "ACCEPTED",
        pendingReason: null,
        failureCode: null,
        captureId,
        payloadId,
        captureRevision: 3,
        acceptedAt: now,
        continuedIn: [],
        continuesFromJobId: null,
      },
      destinationDeclaration: declaration,
      sourceDeclarationSha256: await guestCaptureDigest(JSON.stringify(declaration)),
      destinationDeclarationSha256: await guestCaptureDigest(JSON.stringify(declaration)),
      destinationInitialRevision: 1,
      destinationFinalRevision: 2,
      destinationCaptureId: captureId,
      destinationPayloadId: payloadId,
      destinationAcceptedCaptureRevision: 1,
      destinationAcceptedAt: now,
    });
    documents.push({
      sourceCaptureId: captureId,
      destinationCaptureId: captureId,
      destinationTripId: destinationTrip,
      sha256: digest,
      destinationDocumentId: localImportDocumentId(account, destinationTrip, digest),
    });
  }
  const checkpoint = async (value: unknown) => {
    const canonicalText = captureHandoffJson(value);
    return {
      canonicalText,
      sha256: await guestCaptureDigest(canonicalText),
      bytes: new TextEncoder().encode(canonicalText).length,
    };
  };
  const core = coreFixture();
  core.body.sourceGuestLocalId = sourceAccount;
  core.body.trips[0].create.tripId = tripId;
  core.body.trips[0].ledgerInitialization.id = tripId;
  core.body.trips[0].coreIntents[0].command.tripId = tripId;
  await core.source();
  const { capabilityVersion: _capability, sourceTablesSha256: _tables, ...records } = core.body;
  const registrySha256 = await guestCaptureDigest(captureHandoffJson(migrations.map(({ id, name }) => ({ id, name }))));
  const projection = await checkpoint({ ...records,
    schemaId: "otr.auth.guest-trip-p1-source/2",
    capabilityVersion: "otr.auth.guest-trip-p1-partition/1",
    coverage: "SERVER_TRIP_PERSON_P1_ONLY", targetAccountId: account, adoptionId,
    inventorySha256: "b".repeat(64), sqliteVersion: migrations.at(-1)!.id,
    registrySha256,
  });
  const manifest = guestCaptureHandoffSchema.parse({
    schemaId: "otr.auth.guest-capture-handoff/1",
    sourceGuestLocalId: sourceAccount,
    sourceGeneration: 1,
    sourceSqliteVersion: migrations.at(-1)!.id,
    registryQualificationSha256: registrySha256,
    adoptionId,
    targetAccountId: account,
    inventorySha256: "b".repeat(64),
    serverProjectionSha256: projection.sha256,
    trips: [{ sourceTripId: tripId, destinationTripId: destinationTrip }],
    payloads,
    captures,
    batches: [
      {
        source: sourceBatch,
        destination: destinationBatch,
        sourceRequestSha256: await guestCaptureDigest(canonicalSubmission(sourceBatch)),
        destinationRequestSha256: await guestCaptureDigest(
          canonicalSubmission(destinationBatch),
        ),
        sourceManifestSha256: await guestCaptureDigest(
          JSON.stringify(sourceBatch.inputs),
        ),
        destinationManifestSha256: await guestCaptureDigest(
          JSON.stringify(destinationBatch.inputs),
        ),
      },
    ],
    inputs,
    prospectiveDocuments: documents,
    retainedRecovery: [],
  });
  const material = await checkpoint(manifest);
  const partition = await checkpoint({
    schemaId: "otr.auth.guest-adoption-partition/1",
    sourceGuestLocalId: sourceAccount,
    targetAccountId: account,
    adoptionId,
    inventorySha256: manifest.inventorySha256,
    serverProjection: projection,
    captureManifest: material,
  });
  const preparation: GuestCapturePreparation = {
    schemaId: "otr.auth.guest-adoption-recovery/4",
    sourceKind: "GUEST",
    checkpoint: "PREPARED",
    sourceGuestLocalId: sourceAccount,
    targetAccountId: account,
    adoptionId,
    inventorySha256: manifest.inventorySha256,
    partition,
    source: projection,
    tripIds: [tripId],
    drafts: [],
  };
  const mapped = {
    schemaId: "otr.auth.guest-capture-checkpoint/1" as const,
    checkpoint: "CAPTURE_MAPPED" as const,
    receiptSchemaId: "otr.auth.guest-adoption-receipt/2" as const,
    contractVersion: 2 as const,
    sourceGuestLocalId: sourceAccount,
    targetAccountId: account,
    adoptionId,
    partitionSha256: partition.sha256,
    manifestSha256: material.sha256,
    preparationSha256: await guestCaptureDigest(captureHandoffJson(preparation)),
    planSha256: "c".repeat(64),
    receiptId: randomUUID(),
    receiptSha256: "d".repeat(64),
  };
  const context = await captureAccountRequestContext("", async () => account);
  const deps = {
    database: db,
    getAccountId: async () => account,
    context,
    storage: {
      sha256: hash,
      newId: () => {
        throw Error("NO_NEW_IDS");
      },
      now: () => {
        throw Error("NO_NEW_CLOCK");
      },
    },
    assertCurrent: vi.fn(async () => {}),
    assertTripReadable: vi.fn(async () => {}),
    // Synthetic trusted-port stand-ins prove local contracts, not server publication or eligibility.
    qualifyMapped: vi.fn(async () => ({ preparation, mapped })),
    sourceBytes: vi.fn(async (id: string) => bytes.get(id)!),
    readSubmissionIntent: vi.fn<() => Promise<unknown | null>>(async () => null),
  };
  async function repin() {
    const material = await checkpoint(manifest);
    preparation.partition = await checkpoint({
      schemaId: "otr.auth.guest-adoption-partition/1",
      sourceGuestLocalId: sourceAccount,
      targetAccountId: mapped.targetAccountId,
      adoptionId,
      inventorySha256: manifest.inventorySha256,
      serverProjection: projection,
      captureManifest: material,
    });
    mapped.manifestSha256 = material.sha256;
    mapped.partitionSha256 = preparation.partition.sha256;
    mapped.preparationSha256 = await guestCaptureDigest(captureHandoffJson(preparation));
  }
  const owner = () => createGuestCaptureRestore(deps);
  return {
    directory, targetPath: path, core, projection,
    owner,
    repin,
    deps,
    manifest,
    mapped,
    preparation,
    bytes,
    get sql() {
      return sql;
    },
    get writes() {
      return writes;
    },
    get rollbacks() {
      return rollbacks;
    },
    interruptAt(n: number) {
      failAt = writes + n;
    },
    resume() {
      failAt = Infinity;
    },
    switchAccount() {
      account = randomUUID();
    },
    reopen() {
      sql.close();
      sql = new DatabaseSync(path);
      sql.exec("PRAGMA foreign_keys=ON");
    },
  };
}

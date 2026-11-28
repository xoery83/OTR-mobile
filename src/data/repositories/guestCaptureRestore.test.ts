import { createHash, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, expect, it, vi } from "vitest";
import { migrations } from "../db/migrations";
import { captureAccountRequestContext } from "../auth/accountRequestContext";
import { serializeDatabaseTransactions } from "../db/databaseConnection";
import {
  guestCaptureDigest,
  readGuestCapturePreparation,
} from "../auth/guestCapturePartition";
import { createGuestCaptureAdoptionCheckpoint } from "../auth/guestCaptureAdoptionCheckpoint";
import type { GuestRecoveryFiles } from "../auth/guestAdoptionRecovery";
import {
  submissionRequestSchema,
  canonicalSubmission,
} from "@/domain/capture/captureSubmission";
import {
  captureHandoffJson,
  guestCaptureHandoffSchema,
  validateGuestCaptureHandoff,
} from "@/domain/capture/guestCaptureHandoff";
import { localImportDocumentId } from "@/domain/trip/universalImportIdentity";
import { createGuestCaptureRestore } from "./guestCaptureRestore";
import type { LocalCaptureDatabase } from "./localCaptureInboxRepository";
const hash = async (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");
const cleanups: (() => void)[] = [];
afterEach(() => cleanups.splice(0).forEach((fn) => fn()));

async function fixture() {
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
    destinationTrip = randomUUID(),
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
            "../../../docs/ops/import-beta-20261103/owner-ux-preview/fixtures/universal-p6-activity-qa.pdf",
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
            "../../../docs/ops/import-beta-20261103/owner-ux-preview/fixtures/universal-photo-activity-qa.png",
            import.meta.url,
          ),
        ),
        sha256: "078de830361d65bb3890b43fb30646aa6e6ebfa7088a0f2dc4c7bd7b343fa515",
      },
    ],
  };
  const bytes = new Map<string, Uint8Array>();
  const declarations = fixtureManifest.materials.map((file, ordinal: number) => ({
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
      revision: 7,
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
  const projection = await checkpoint({
    schemaId: "SYNTHETIC_CORE_PARTITION_STAND_IN",
    tripIds: [tripId],
  });
  const manifest = guestCaptureHandoffSchema.parse({
    schemaId: "otr.auth.guest-capture-handoff/1",
    sourceGuestLocalId: sourceAccount,
    sourceGeneration: 1,
    sourceSqliteVersion: migrations.at(-1)!.id,
    registryQualificationSha256: "a".repeat(64),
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
  const preparation = {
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

it("restores S14 TEXT/PDF/PNG through real SQLite constraints and repeats the same readback after cold reopen", async () => {
  const f = await fixture();
  await expect(f.owner().verifyDestination()).rejects.toThrow();
  expect(f.writes).toBe(0);
  const result = await f.owner().restore();
  expect(result.checkpoint).toBe("CAPTURE_RESTORED");
  expect(f.sql.prepare("SELECT count(*) n FROM local_capture_payloads").get()).toEqual({
    n: 3,
  });
  expect(
    f.sql
      .prepare(
        "SELECT count(*) n FROM capture_submission_inputs WHERE row_revision=2 AND accepted_capture_revision=1",
      )
      .get(),
  ).toEqual({ n: 3 });
  expect(f.sql.prepare("SELECT count(*) n FROM sync_operations").get()).toEqual({ n: 0 });
  const writes = f.writes;
  f.reopen();
  expect(await f.owner().verifyDestination()).toEqual(result);
  expect(await f.owner().restore()).toEqual(result);
  expect(f.writes).toBe(writes);
});
it.each([1, 4, 8, 12, 15])(
  "rolls back all target visibility after interruption at write %i",
  async (at) => {
    const f = await fixture();
    f.interruptAt(at);
    await expect(f.owner().restore()).rejects.toThrow(
      "INJECTED_TRANSACTION_INTERRUPTION",
    );
    expect(f.sql.prepare("SELECT count(*) n FROM local_capture_payloads").get()).toEqual({
      n: 0,
    });
    expect(
      f.sql.prepare("SELECT count(*) n FROM capture_submission_batches").get(),
    ).toEqual({ n: 0 });
    expect(f.rollbacks).toBe(1);
    f.resume();
    await f.owner().restore();
  },
);
it("rejects changed source bytes, wrong Account and stale receipt bindings before mutation", async () => {
  const f = await fixture();
  const id = f.manifest.payloads[0].sourcePayloadId;
  const original = f.bytes.get(id)!;
  f.bytes.set(id, new Uint8Array(original.length));
  await expect(f.owner().restore()).rejects.toThrow("GUEST_CAPTURE_ORIGINAL_CHANGED");
  f.bytes.set(id, original);
  f.mapped.manifestSha256 = "0".repeat(64);
  await expect(f.owner().restore()).rejects.toThrow("GUEST_CAPTURE_RESTORE_SCOPE");
  f.switchAccount();
  await expect(f.owner().restore()).rejects.toThrow();
  expect(f.writes).toBe(0);
});
it("rejects target collisions without overwriting the existing bytes", async () => {
  const f = await fixture();
  await f.owner().restore();
  f.sql.exec("DROP TRIGGER local_capture_payload_immutable");
  f.sql.prepare("UPDATE local_capture_payloads SET bytes=zeroblob(byte_count)").run();
  const writes = f.writes;
  await expect(f.owner().restore()).rejects.toThrow();
  expect(f.writes).toBe(writes);
});
it("rejects declaration, revision, Document identity and unqualified recovery drift", async () => {
  const f = await fixture();
  for (const mutate of [
    (m: typeof f.manifest) => {
      m.inputs[0].destinationDeclaration.itemKey = randomUUID();
    },
    (m: typeof f.manifest) => {
      m.captures[0].destination.revision = 7;
    },
    (m: typeof f.manifest) => {
      m.prospectiveDocuments[0].destinationDocumentId = randomUUID();
    },
  ]) {
    const m = structuredClone(f.manifest);
    mutate(m);
    await expect(validateGuestCaptureHandoff(m, hash)).rejects.toThrow();
  }
  await expect(
    validateGuestCaptureHandoff({ ...f.manifest, retainedRecovery: [{}] }, hash),
  ).rejects.toThrow();
  expect(f.writes).toBe(0);
});

it("keeps two predecessor-related batches distinct while sharing the exact payload bytes", async () => {
  const f = await fixture();
  const first = f.manifest.batches[0];
  const oldInput = f.manifest.inputs[0];
  const nextBatchId = randomUUID();
  const sourceBatch = submissionRequestSchema.parse({
    ...first.source,
    batchId: nextBatchId,
    jobId: randomUUID(),
    submissionKey: randomUUID(),
    context: { ...first.source.context, id: randomUUID(), batchId: nextBatchId },
    inputs: [
      {
        ...first.source.inputs[0],
        id: randomUUID(),
        itemKey: randomUUID(),
        ordinal: 0,
        continuesFromInputId: oldInput.source.id,
      },
    ],
  } as unknown);
  sourceBatch.context.batchId = sourceBatch.batchId;
  const destination = submissionRequestSchema.parse({
    ...sourceBatch,
    accountId: f.mapped.targetAccountId,
    context: {
      ...sourceBatch.context,
      accountId: f.mapped.targetAccountId,
      tripPrior: first.destination.context.tripPrior,
    },
  });
  const newCapture = structuredClone(f.manifest.captures[0]);
  newCapture.source.id = "capture-" + randomUUID();
  newCapture.destination.id = newCapture.source.id;
  newCapture.sourceMetadataSha256 = await guestCaptureDigest(
    captureHandoffJson(newCapture.source),
  );
  newCapture.destinationMetadataSha256 = await guestCaptureDigest(
    captureHandoffJson(newCapture.destination),
  );
  f.manifest.captures.push(newCapture);
  oldInput.source.continuedIn.push({
    jobId: sourceBatch.jobId,
    inputId: sourceBatch.inputs[0].id,
  });
  const input = structuredClone(oldInput);
  input.source = {
    ...input.source,
    ...sourceBatch.inputs[0],
    captureId: newCapture.source.id,
    continuedIn: [],
    continuesFromJobId: first.source.jobId,
  };
  input.sourceBatchId = sourceBatch.batchId;
  input.destinationBatchId = sourceBatch.batchId;
  input.destinationDeclaration = destination.inputs[0];
  input.destinationCaptureId = newCapture.destination.id;
  input.sourceDeclarationSha256 = await guestCaptureDigest(
    JSON.stringify(sourceBatch.inputs[0]),
  );
  input.destinationDeclarationSha256 = await guestCaptureDigest(
    JSON.stringify(destination.inputs[0]),
  );
  f.manifest.inputs.push(input);
  f.manifest.batches.push({
    source: sourceBatch,
    destination,
    sourceRequestSha256: await guestCaptureDigest(canonicalSubmission(sourceBatch)),
    destinationRequestSha256: await guestCaptureDigest(canonicalSubmission(destination)),
    sourceManifestSha256: await guestCaptureDigest(JSON.stringify(sourceBatch.inputs)),
    destinationManifestSha256: await guestCaptureDigest(
      JSON.stringify(destination.inputs),
    ),
  });
  f.manifest.prospectiveDocuments.push({
    ...f.manifest.prospectiveDocuments[0],
    sourceCaptureId: newCapture.source.id,
    destinationCaptureId: newCapture.destination.id,
  });
  await f.repin();
  await f.owner().restore();
  expect(f.sql.prepare("SELECT count(*) n FROM local_capture_payloads").get()).toEqual({
    n: 3,
  });
  expect(f.sql.prepare("SELECT count(*) n FROM local_capture_inbox").get()).toEqual({
    n: 4,
  });
  expect(
    f.sql.prepare("SELECT count(*) n FROM capture_submission_batches").get(),
  ).toEqual({ n: 2 });
  f.reopen();
  await f.owner().verifyDestination();
  const reversed = structuredClone(f.manifest);
  reversed.batches.reverse();
  await expect(validateGuestCaptureHandoff(reversed, hash)).rejects.toThrow();
});

it("rolls back before commit when the owning fence closes after all inserts", async () => {
  const f = await fixture();
  f.deps.assertCurrent.mockImplementation(async () => {
    if (f.sql.prepare("SELECT count(*) n FROM capture_submission_inputs").get()?.n === 3)
      throw Error("RESTORE_FENCE_CLOSED");
  });
  await expect(f.owner().restore()).rejects.toThrow("RESTORE_FENCE_CLOSED");
  expect(f.sql.prepare("SELECT count(*) n FROM local_capture_inbox").get()).toEqual({
    n: 0,
  });
  expect(f.sql.prepare("SELECT count(*) n FROM capture_submission_inputs").get()).toEqual(
    { n: 0 },
  );
});

it("refuses an executable submission before restore and during final readback", async () => {
  const f = await fixture();
  f.deps.readSubmissionIntent.mockResolvedValueOnce({ confirmed: false });
  await expect(f.owner().restore()).rejects.toThrow("GUEST_CAPTURE_EXECUTABLE_INTENT");
  expect(f.writes).toBe(0);
  f.deps.readSubmissionIntent
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ confirmed: false });
  await expect(f.owner().restore()).rejects.toThrow("GUEST_CAPTURE_EXECUTABLE_INTENT");
  expect(f.sql.prepare("SELECT count(*) n FROM local_capture_inbox").get()).toEqual({
    n: 0,
  });
  f.deps.readSubmissionIntent.mockResolvedValue(null);
  await f.owner().restore();
  const writes = f.writes;
  f.deps.readSubmissionIntent.mockResolvedValue({ confirmed: false });
  await expect(f.owner().verifyDestination()).rejects.toThrow(
    "GUEST_CAPTURE_EXECUTABLE_INTENT",
  );
  expect(f.writes).toBe(writes);
});

it("joins actual Auth immutable checkpoints to separate restore and read-only completion without nested gates", async () => {
  const f = await fixture();
  const rows = new Map<string, string>();
  const files: GuestRecoveryFiles = {
    listAttempts: async () => (rows.size ? [f.mapped.adoptionId] : []),
    read: async (id, name) => rows.get(id + ":" + name) ?? null,
    create: async (id, name, text) => {
      const key = id + ":" + name;
      if (rows.has(key)) throw Error("CHECKPOINT_EXISTS");
      rows.set(key, text);
    },
  };
  const open = () =>
    createGuestCaptureAdoptionCheckpoint({
      binding: {
        sourceGuestLocalId: f.mapped.sourceGuestLocalId,
        targetAccountId: f.mapped.targetAccountId,
        adoptionId: f.mapped.adoptionId,
      },
      files,
      assertCurrent: f.deps.assertCurrent,
      qualifyPartition: async (input) => {
        await validateGuestCaptureHandoff(input.manifest, hash);
        // Core registry/server eligibility is an explicit synthetic stand-in, never a live proof.
        return input.expected;
      },
      qualifyPublication: async () => ({
        schemaId: "otr.auth.guest-adoption-receipt/2",
        contractVersion: 2,
        outcome: "PUBLISHED",
        sourceGuestLocalId: f.mapped.sourceGuestLocalId,
        targetAccountId: f.mapped.targetAccountId,
        adoptionId: f.mapped.adoptionId,
        preparationSha256: f.mapped.preparationSha256,
        planSha256: f.mapped.planSha256,
        receiptId: f.mapped.receiptId,
        receiptSha256: f.mapped.receiptSha256,
      }),
      verifyDestination: async () => f.owner().verifyDestination(),
    });
  await open().prepare(f.preparation);
  expect((await readGuestCapturePreparation(f.preparation)).manifest).toEqual(f.manifest);
  const mapped = await open().recordMapped({ syntheticOriginalEvidence: true });
  expect(mapped).toEqual(f.mapped);
  await expect(
    open().recordRestored({ syntheticOriginalEvidence: true }),
  ).rejects.toThrow();
  expect(rows.has(f.mapped.adoptionId + ":capture-restored")).toBe(false);
  const restored = await f.owner().restore();
  const writes = f.writes;
  f.reopen();
  expect(await open().recordRestored({ syntheticOriginalEvidence: true })).toEqual(
    restored,
  );
  expect((await open().read()).restored).toEqual(restored);
  expect(f.writes).toBe(writes);
  const exactFiles = new Map(rows);
  await open().recordRestored({ syntheticOriginalEvidence: true });
  expect(rows).toEqual(exactFiles);
  expect(f.writes).toBe(writes);
});

it("retains unassigned custody privately and does not invent a Document identity", async () => {
  const f = await fixture();
  const c = f.manifest.captures[0];
  Object.assign(c.source, { tripId: null, state: "INBOX", revision: 3 });
  Object.assign(c.destination, { tripId: null, state: "INBOX", revision: 1 });
  c.sourceMetadataSha256 = await guestCaptureDigest(captureHandoffJson(c.source));
  c.destinationMetadataSha256 = await guestCaptureDigest(
    captureHandoffJson(c.destination),
  );
  f.manifest.prospectiveDocuments = f.manifest.prospectiveDocuments.filter(
    (v) => v.sourceCaptureId !== c.source.id,
  );
  await f.repin();
  await f.owner().restore();
  expect(
    f.sql
      .prepare("SELECT trip_id,state,revision FROM local_capture_inbox WHERE id=?")
      .get(c.destination.id),
  ).toEqual({ trip_id: null, state: "INBOX", revision: 1 });
  expect(
    f.sql.prepare("SELECT count(*) n FROM trip_core_trip_operational_documents").get(),
  ).toEqual({ n: 0 });
  expect(
    f.sql.prepare("SELECT count(*) n FROM intelligence_continuations").get(),
  ).toEqual({ n: 0 });
});

it("reuses only an explicitly fixed byte-identical target payload and preserves all capture memberships", async () => {
  const f = await fixture();
  const p = f.manifest.payloads[0],
    c = f.manifest.captures[0];
  p.destinationPayloadId = "existing-account-payload";
  p.reuseDestination = true;
  c.destination.payloadId = p.destinationPayloadId;
  c.destinationMetadataSha256 = await guestCaptureDigest(
    captureHandoffJson(c.destination),
  );
  f.manifest.inputs[0].destinationPayloadId = p.destinationPayloadId;
  f.sql
    .prepare(
      "INSERT INTO local_capture_payloads(account_id,id,byte_count,sha256,bytes) VALUES(?,?,CAST(? AS INTEGER),?,?)",
    )
    .run(
      f.mapped.targetAccountId,
      p.destinationPayloadId,
      p.byteCount,
      p.sha256,
      f.bytes.get(p.sourcePayloadId)!,
    );
  await f.repin();
  await f.owner().restore();
  expect(f.sql.prepare("SELECT count(*) n FROM local_capture_payloads").get()).toEqual({
    n: 3,
  });
  expect(f.sql.prepare("SELECT count(*) n FROM local_capture_inbox").get()).toEqual({
    n: 3,
  });
  const writes = f.writes;
  await f.owner().restore();
  expect(f.writes).toBe(writes);
});

it("requires current Trip read authority and the original qualified publication", async () => {
  const f = await fixture();
  f.deps.assertTripReadable.mockRejectedValueOnce(Error("TRIP_ACCESS_REVOKED"));
  await expect(f.owner().restore()).rejects.toThrow("TRIP_ACCESS_REVOKED");
  f.deps.qualifyMapped.mockRejectedValueOnce(Error("ORIGINAL_PUBLICATION_UNKNOWN"));
  await expect(f.owner().restore()).rejects.toThrow("ORIGINAL_PUBLICATION_UNKNOWN");
  expect(f.writes).toBe(0);
});

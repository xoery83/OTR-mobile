import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, it, vi } from "vitest";
import { fixture, seal } from "../../../backend/src/guestAdoptionCompositePlan.fixture";
import { executeCoreCommandV2 } from "../../../backend/src/tripCoreV2Commands";
import { verifyGuestAdoptionRetainedCore } from "./guestAdoptionRetainedCore";
import { tripImportCatalogSchemas } from "../api/tripImportCatalogContracts";
import importCatalog from "../repositories/__fixtures__/tripImportCatalogs.json";
import { buildCoreActorCollection } from "../../../backend/src/tripCoreV2Collection";
import { applyCoreCommand, emptyCoreGraph } from "@/domain/trip/tripCoreV2Mutation";
import { validateCoreCommand } from "@/domain/trip/tripCoreV2Commands";
import { mapGuestAdoptionCommandIdentity } from "@/domain/auth/guestAdoptionIdentityMapping";
import { coreHashValue } from "@/domain/trip/tripCoreV2Read";
import { tripCoreSha256Hex as hash } from "../repositories/tripCoreSha256";
import { migrations } from "../db/migrations";
import { serializeDatabaseTransactions } from "../db/databaseConnection";
import type { CoreDatabase } from "../repositories/tripCoreV2Repository";
import { createTripCoreV2Repository } from "../repositories/tripCoreV2Repository";
import { getAccountGeneration } from "./accountGeneration";
import type { createGuestAdoptionTransport } from "./guestAdoptionTransport";
import { preparePublishedGuestCaptureSession, restoreGuestAdoption, restoreGuestAdoptionV2 } from "./guestAdoptionRestore";
vi.mock("./authRepository", () => ({ requireActiveUserId: vi.fn() }));
vi.mock("../db/database", () => ({ readInitializedDatabase: vi.fn() }));
const databases: DatabaseSync[] = [];
afterEach(() => databases.splice(0).forEach((db) => db.close()));
async function setup() {
  const f = fixture(),
    checkpoint = await f.source(),
    owner = randomUUID();
  const original = f.body.trips[0],
    accountId = f.user.id,
    tripId = original.create.tripId;
  const command = mapGuestAdoptionCommandIdentity(
    validateCoreCommand(original.coreIntents[0].command),
    new Map([[f.person, owner]]),
  );
  const expected = {
    contractVersion: 1 as const,
    adoptionId: f.grant.adoptionId,
    sourceGuestLocalId: f.grant.sourceGuestLocalId,
    targetAccountId: accountId,
    inventorySha256: f.grant.inventorySha256,
  };
  const unsigned = {
    ...expected,
    schemaId: "otr.auth.guest-adoption-receipt/1" as const,
    receiptId: randomUUID(),
    grantId: f.grant.grantId,
    policyVersion: f.grant.policyVersion,
    recordedAt: "2026-10-30T00:00:00Z",
    outcome: "PUBLISHED" as const,
    preparationSha256: checkpoint.sha256,
    planSha256: "c".repeat(64),
    executionSha256: "d".repeat(64),
    trips: [
      {
        tripId,
        createOperationId: original.create.operationId,
        sourceCreatorPersonId: f.person,
        ownerPersonId: owner,
        personMappings: [{ sourcePersonId: f.person, targetPersonId: owner }],
        ledgerSnapshotSha256: "e".repeat(64),
        operations: [
          {
            queueId: original.create.operationId,
            operationId: original.create.operationId,
            kind: "TRIP_CREATE" as const,
            owningReceiptSha256: "f".repeat(64),
            domainReceiptId: null,
            sourceIntentSha256: null,
            mappedIntentSha256: null,
          },
          {
            queueId: command.operationId,
            operationId: command.operationId,
            kind: "CORE" as const,
            owningReceiptSha256: "f".repeat(64),
            domainReceiptId: randomUUID(),
            sourceIntentSha256: original.coreIntents[0].sha256,
            mappedIntentSha256: await coreHashValue(
              "otr-trip-core-intent-v2",
              command,
              hash,
            ),
          },
        ],
      },
    ],
  };
  const receipt = {
    ...unsigned,
    receiptSha256: await coreHashValue(
      "otr-auth-guest-adoption-receipt-v1",
      unsigned,
      hash,
    ),
  };
  const sql = new DatabaseSync(":memory:");
  databases.push(sql);
  for (const migration of migrations) sql.exec(migration.sql);
  const database: CoreDatabase = serializeDatabaseTransactions({
    async getFirstAsync<T>(query: string, ...params: unknown[]) {
      return (sql.prepare(query).get(...(params as never[])) ?? null) as T | null;
    },
    async getAllAsync<T>(query: string, ...params: unknown[]) {
      return sql.prepare(query).all(...(params as never[])) as T[];
    },
    async runAsync(query: string, ...params: unknown[]) {
      return sql.prepare(query).run(...(params as never[])) as never;
    },
    async withTransactionAsync(work: () => Promise<void>) {
      sql.exec("BEGIN");
      try {
        await work();
        sql.exec("COMMIT");
      } catch (error) {
        sql.exec("ROLLBACK");
        throw error;
      }
    },
  });
  const actor = {
    accountId,
    tripId,
    active: true,
    canManageShared: false,
    personId: owner,
    personIds: [owner],
  };
  const graph = applyCoreCommand(
    emptyCoreGraph(),
    command,
    actor,
    unsigned.recordedAt,
  ).graph;
  const collection = await buildCoreActorCollection(
    graph,
    actor,
    {
      epoch: randomUUID(),
      revision: 1,
      accessRevision: 1,
      generatedAt: unsigned.recordedAt,
    },
    [
      {
        person_id: owner,
        account_id: accountId,
        active: true,
        participating: true,
        revision: 1,
      },
    ],
    hash,
  );
  const transport = {
    status: vi.fn(async () => ({
      ...expected,
      status: "PUBLISHED",
      nextAction: "READ_PUBLICATION_RECEIPT",
      receipt: { receiptId: receipt.receiptId, receiptSha256: receipt.receiptSha256 },
    })),
    receipt: vi.fn(async () => receipt),
    targetReads: {
      scope: { accountId, generation: getAccountGeneration() },
      account: vi.fn(async () => accountId),
      ensureProfile: vi.fn(async () => undefined),
      discovery: {
        page: vi.fn(async () => ({
          trips: [
            {
              id: tripId,
              name: original.create.name,
              destination: null,
              startDate: null,
              endDate: null,
              createdAt: unsigned.recordedAt,
            },
          ],
          nextCursor: null,
        })),
      },
      core: { collection: vi.fn(async () => collection) },
    },
  } as unknown as ReturnType<typeof createGuestAdoptionTransport>;
  return {
    sql,
    database,
    transport,
    expected,
    checkpoint,
    accountId,
    tripId,
    owner,
    graph,
    collection,
    command,
    receipt,
    actor,
  };
}
it("restores the normal Discovery/Core caches without manufacturing a local Trip or queue", async () => {
  const f = await setup();
  expect(
    (await restoreGuestAdoption(f.database, f.transport, f.expected, f.checkpoint))
      .authority,
  ).toBe("NONE");
  const repo = createTripCoreV2Repository(
    f.database,
    f.transport.targetReads.account,
    hash,
  );
  const accepted = await repo.acceptedSnapshot({
    ...f.transport.targetReads.scope,
    tripId: f.tripId,
  });
  expect(accepted?.actor.personId).toBe(f.owner);
  expect(accepted?.graph.itinerary_events[0].title).toBe("Guest walk");
  expect(
    f.sql
      .prepare("SELECT count(*) AS n FROM trip_discovery_summaries WHERE account_id=?")
      .get(f.accountId),
  ).toEqual({ n: 1 });
  for (const table of ["local_trip_containers", "sync_operations"])
    expect(f.sql.prepare(`SELECT count(*) AS n FROM ${table}`).get()).toEqual({ n: 0 });
  await restoreGuestAdoption(f.database, f.transport, f.expected, f.checkpoint);
  expect(
    f.sql.prepare("SELECT count(*) AS n FROM trip_discovery_summaries").get(),
  ).toEqual({ n: 1 });
});
it("refuses a different target before any request or cache write", async () => {
  const f = await setup();
  await expect(
    restoreGuestAdoption(
      f.database,
      f.transport,
      { ...f.expected, targetAccountId: randomUUID() },
      f.checkpoint,
    ),
  ).rejects.toThrow("TARGET_MISMATCH");
  expect(f.transport.status).not.toHaveBeenCalled();
});
it("retains source and refuses readiness when normal Discovery omits the adopted Trip", async () => {
  const f = await setup();
  vi.mocked(f.transport.targetReads.discovery.page).mockResolvedValue({
    trips: [],
    nextCursor: null,
  });
  await expect(
    restoreGuestAdoption(f.database, f.transport, f.expected, f.checkpoint),
  ).rejects.toThrow("TRIP_READBACK_MISSING");
  expect(f.transport.targetReads.core.collection).not.toHaveBeenCalled();
  expect(
    f.sql.prepare("SELECT count(*) AS n FROM trip_discovery_snapshots").get(),
  ).toEqual({ n: 0 });
});
it("does not accept a valid but empty owning Core collection as successful restore", async () => {
  const f = await setup();
  const actor = {
    accountId: f.accountId,
    tripId: f.tripId,
    personId: f.owner,
    personIds: [f.owner],
    active: true,
    canManageShared: false,
  };
  const empty = await buildCoreActorCollection(
    emptyCoreGraph(),
    actor,
    {
      epoch: randomUUID(),
      revision: 2,
      accessRevision: 1,
      generatedAt: "2026-10-30T00:00:00Z",
    },
    [
      {
        person_id: f.owner,
        account_id: f.accountId,
        active: true,
        participating: true,
        revision: 1,
      },
    ],
    hash,
  );
  vi.mocked(f.transport.targetReads.core.collection).mockResolvedValue(empty);
  await expect(
    restoreGuestAdoption(f.database, f.transport, f.expected, f.checkpoint),
  ).rejects.toThrow("CORE_READBACK_MISMATCH");
});

it("pins the checkpoint before the first network await", async () => {
  const f = await setup();
  const status = f.transport.status;
  f.transport.status = async (request) => {
    f.checkpoint.canonicalText = "{}";
    return status(request);
  };
  await expect(
    restoreGuestAdoption(f.database, f.transport, f.expected, f.checkpoint),
  ).resolves.toMatchObject({ authority: "NONE" });
});

it("does not alter another Account's Discovery cache", async () => {
  const f = await setup(),
    other = randomUUID(),
    otherTrip = randomUUID();
  f.sql
    .prepare("INSERT INTO trip_discovery_snapshots(account_id,refreshed_at) VALUES(?,?)")
    .run(other, "original");
  f.sql
    .prepare(
      "INSERT INTO trip_discovery_summaries(account_id,id,name,destination,start_date,end_date,created_at) VALUES(?,?,?,NULL,NULL,NULL,NULL)",
    )
    .run(other, otherTrip, "Private other account");
  await restoreGuestAdoption(f.database, f.transport, f.expected, f.checkpoint);
  expect(
    f.sql
      .prepare("SELECT id,name FROM trip_discovery_summaries WHERE account_id=?")
      .get(other),
  ).toEqual({ id: otherTrip, name: "Private other account" });
  expect(
    f.sql
      .prepare("SELECT refreshed_at FROM trip_discovery_snapshots WHERE account_id=?")
      .get(other),
  ).toEqual({ refreshed_at: "original" });
});

it.each(["unchanged", "certificate", "revoked", "person", "item", "refresh-generation"])(
  "checks restored Core cache under the real transition lease: %s",
  async (change) => {
    const f = await setup();
    const restored = await restoreGuestAdoption(
      f.database,
      f.transport,
      f.expected,
      f.checkpoint,
    );
    const { beginAccountTransition, endAccountTransition } =
      await import("./accountRequestContext");
    if (change === "certificate")
      f.sql
        .prepare(
          "UPDATE trip_core_read_certificates SET manifest_sha256=? WHERE account_id=?",
        )
        .run("0".repeat(64), f.accountId);
    if (change === "revoked")
      f.sql
        .prepare("UPDATE trip_core_scopes SET revoked=1 WHERE account_id=?")
        .run(f.accountId);
    if (change === "person")
      f.sql
        .prepare(
          "UPDATE trip_core_person_bindings SET linked_account_id=NULL WHERE account_id=?",
        )
        .run(f.accountId);
    if (change === "item")
      f.sql
        .prepare(
          "UPDATE trip_core_itinerary_events SET owner_account_id=? WHERE cache_account_id=?",
        )
        .run(randomUUID(), f.accountId);
    if (change === "refresh-generation")
      f.sql
        .prepare(
          "UPDATE trip_core_scopes SET refresh_generation=refresh_generation+1 WHERE account_id=?",
        )
        .run(f.accountId);
    const lease = await beginAccountTransition();
    try {
      if (change === "unchanged")
        await expect(restored.qualifyLocalCache(lease)).resolves.toBeUndefined();
      else
        await expect(restored.qualifyLocalCache(lease)).rejects.toThrow(
          "CORE_TRANSITION_CACHE_",
        );
    } finally {
      endAccountTransition(lease);
    }
    await expect(restored.qualifyLocalCache(lease)).rejects.toThrow(
      "lease is not active",
    );
  },
);

it("rejects a missing mapped traveler during the local Session lease", async () => {
  const f = await setup();
  await restoreGuestAdoption(f.database, f.transport, f.expected, f.checkpoint);
  const reads = f.transport.targetReads;
  const traveler = randomUUID();
  f.sql.prepare(`INSERT INTO trip_core_person_bindings
    (account_id,trip_id,person_id,linked_account_id,active,participating)
    VALUES(?,?,?,NULL,1,1)`).run(f.accountId, f.tripId, traveler);
  const repo = createTripCoreV2Repository(f.database, reads.account, hash);
  const snapshot = await repo.acceptedSnapshot({ ...reads.scope, tripId: f.tripId });
  expect(snapshot?.actor.personIds).toContain(traveler);
  const { prepareCoreCacheTransitionCheck } = await import("../repositories/tripCoreTransitionQualification");
  const prepare = prepareCoreCacheTransitionCheck(f.database, reads.scope, snapshot!,
    [f.command.target.id], [f.owner, traveler]);
  const { beginAccountTransition, endAccountTransition } = await import("./accountRequestContext");
  const lease = await beginAccountTransition();
  try {
    await expect(prepare(lease)).resolves.toBeUndefined();
    f.sql.prepare("DELETE FROM trip_core_person_bindings WHERE account_id=? AND trip_id=? AND person_id=?")
      .run(f.accountId, f.tripId, traveler);
    await expect(prepare(lease)).rejects.toThrow("CORE_TRANSITION_CACHE_MISMATCH");
  } finally {
    endAccountTransition(lease);
  }
});

it("installs the same normal Core cache from the verified v2 original publication", async () => {
  const f = await setup();
  const old = JSON.parse(f.checkpoint.canonicalText);
  const previous = JSON.parse(old.source.canonicalText);
  const { sourceTablesSha256: _tables, ...records } = previous;
  const { contractVersion: _version, ...binding } = f.expected;
  const expected = { contractVersion: 2, ...binding };
  const source = seal({
    ...records, ...binding,
    schemaId: "otr.auth.guest-trip-p1-source/2",
    capabilityVersion: "otr.auth.guest-trip-p1-partition/1",
    coverage: "SERVER_TRIP_PERSON_P1_ONLY",
    sqliteVersion: 83,
    registrySha256: "c".repeat(64),
  });
  const manifest = seal({ synthetic: true });
  const partition = seal({
    ...binding, schemaId: "otr.auth.guest-adoption-partition/1",
    serverProjection: source, captureManifest: manifest,
  });
  const checkpoint = seal({ ...old, source, partition, schemaId: "otr.auth.guest-adoption-recovery/4" });
  const { receiptSha256: _legacyHash, ...legacy } = f.receipt;
  const body = { ...legacy, ...expected, schemaId: "otr.auth.guest-adoption-receipt/2",
    preparationSha256: checkpoint.sha256 };
  const receipt = { ...body,
    receiptSha256: await coreHashValue("otr-auth-guest-adoption-receipt-v2", body, hash) };
  const status = { ...expected, status: "PUBLISHED", nextAction: "READ_PUBLICATION_RECEIPT",
    receipt: { receiptId: receipt.receiptId, receiptSha256: receipt.receiptSha256 } };
  const ports = {
    assertCurrent: async () => {},
    qualifyPartition: async () => ({ ...binding, serverProjectionSha256: source.sha256,
      manifestSha256: manifest.sha256, tripIds: [f.tripId] }),
    qualifyRegistry: async () => ({ ...binding, sqliteVersion: 83,
      registrySha256: "c".repeat(64), projectionSha256: source.sha256 }),
    readAuthenticatedPublication: vi.fn(async () => ({ status, receipt })),
  };
  const reads = f.transport.targetReads;
  const recover = () => restoreGuestAdoptionV2(
    f.database, reads, checkpoint, expected, { receipt, planSha256: receipt.planSha256 }, ports);
  expect((await recover()).authority).toBe("NONE");
  const readDiscovery = vi.mocked(reads.discovery.page);
  readDiscovery.mockClear();
  const prepared = JSON.parse(checkpoint.canonicalText);
  const capture = {
    read: vi.fn(async () => ({ preparation: prepared, mapped: null, restored: null })),
    publication: {
      recover: vi.fn(async () => receipt as Awaited<ReturnType<
        NonNullable<Parameters<typeof preparePublishedGuestCaptureSession>[3]["publication"]>["recover"]
      >>),
      publish: vi.fn(async (): Promise<never> => { throw Error("NO_PUBLICATION_WRITE"); }),
    },
    resume: vi.fn(async () => ({
      status: "LOCAL_READY" as const, authority: "NONE" as const, sourceRetained: true as const,
      restored: {
        ...binding, schemaId: "otr.auth.guest-capture-checkpoint/1" as const,
        checkpoint: "CAPTURE_RESTORED" as const, contractVersion: 2 as const,
        receiptSchemaId: "otr.auth.guest-adoption-receipt/2" as const,
        receiptId: receipt.receiptId, receiptSha256: receipt.receiptSha256,
        preparationSha256: checkpoint.sha256, planSha256: receipt.planSha256,
        partitionSha256: partition.sha256, manifestSha256: manifest.sha256,
        destinationMetadataSha256: "d".repeat(64),
      },
    })),
  };
  const { inventorySha256: _inventory, ...sessionBinding } = binding;
  const prepare = () => preparePublishedGuestCaptureSession(sessionBinding, f.database, reads, capture, ports);
  capture.read.mockResolvedValueOnce({ preparation: { ...prepared, drafts: [{}] }, mapped: null, restored: null });
  await expect(prepare()).rejects.toThrow("DRAFT_RESTORE_REQUIRED");
  expect(capture.publication.recover).not.toHaveBeenCalled();
  capture.publication.recover.mockRejectedValueOnce(Error("GUEST_ADOPTION_PUBLICATION_OUTCOME_UNKNOWN"));
  await expect(prepare()).rejects.toThrow("PUBLICATION_OUTCOME_UNKNOWN");
  expect(capture.resume).not.toHaveBeenCalled();
  const captureReady = await capture.resume();
  capture.resume.mockClear();
  capture.resume.mockResolvedValueOnce({
    ...captureReady, restored: { ...captureReady.restored, receiptId: randomUUID() },
  });
  await expect(prepare()).rejects.toThrow("GUEST_CAPTURE_PUBLICATION_MISMATCH");
  expect(reads.discovery.page).not.toHaveBeenCalled();
  expect(capture.publication.publish).not.toHaveBeenCalled();
  const session = await prepare();
  expect(session.binding).toEqual({
    sourceGuestLocalId: binding.sourceGuestLocalId, targetAccountId: binding.targetAccountId, adoptionId: binding.adoptionId,
  });
  expect(reads.discovery.page).toHaveBeenCalledTimes(1);
  expect(capture.resume.mock.invocationCallOrder.at(-1)).toBeLessThan(readDiscovery.mock.invocationCallOrder[0]);
  const repo = createTripCoreV2Repository(f.database, reads.account, hash);
  const accepted = await repo.acceptedSnapshot({ ...reads.scope, tripId: f.tripId });
  expect(accepted?.actor.personId).toBe(f.owner);
  expect(accepted?.graph.itinerary_events[0].id).toBe(f.command.target.id);
  expect(f.sql.prepare("SELECT count(*) AS n FROM sync_operations").get()).toEqual({ n: 0 });
  expect(f.transport.status).not.toHaveBeenCalled();
  const { beginAccountTransition, endAccountTransition } = await import("./accountRequestContext");
  const serverReads = ports.readAuthenticatedPublication.mock.calls.length;
  const lease = await beginAccountTransition();
  try {
    await expect(session.qualifyLocalCache(lease)).resolves.toBeUndefined();
  } finally {
    endAccountTransition(lease);
  }
  expect(ports.readAuthenticatedPublication).toHaveBeenCalledTimes(serverReads);
  expect(reads.discovery.page).toHaveBeenCalledTimes(1);
});

async function retainedFixture() {
  const f = await setup();
  const domainReceiptId = randomUUID();
  const response = await executeCoreCommandV2({
    withLockedCommand: async (_scope, work) => work({
      actor: f.actor,
      async readReceipt() { return null; },
      async hasLegacyOperation() { return false; },
      async canReadReceipt() { return true; },
      async enabledCommands() { return ["CREATE_ITEM"]; },
      async readLockedGraph() { return emptyCoreGraph(); },
      async verifyAdmission() {},
      async lifecycleGraphHash() { return undefined; },
      async commit() { return domainReceiptId; },
    }),
  }, f.accountId, f.tripId, f.command, hash, () => f.receipt.recordedAt);
  const context = { ...f.transport.targetReads.scope, tripId: f.tripId };
  const retained = {
    targetAccountId: f.accountId, tripId: f.tripId, ownerPersonId: f.owner,
    operationId: f.command.operationId, itemId: f.command.target.id,
    intentSha256: await coreHashValue("otr-trip-core-intent-v2", f.command, hash),
  };
  const reads = {
    account: f.transport.targetReads.account,
    core: {
      receipt: vi.fn<typeof f.transport.targetReads.core.receipt>().mockResolvedValue(response),
      collection: vi.fn<typeof f.transport.targetReads.core.collection>().mockResolvedValue(f.collection),
    },
  };
  return { ...f, context, retained, reads, response, domainReceiptId };
}

it("recovers the exact Core operation using only original Receipt and independent Reader", async () => {
  const f = await retainedFixture();
  const recover = () => verifyGuestAdoptionRetainedCore(f.context, f.retained, f.reads);
  expect(await recover()).toMatchObject({ domainReceiptId: f.domainReceiptId });
  expect(await recover()).toMatchObject({ domainReceiptId: f.domainReceiptId });
  expect(f.reads.core.receipt.mock.calls).toEqual([
    [f.context, f.retained.operationId], [f.context, f.retained.operationId],
  ]);
  expect(f.reads.core.collection).toHaveBeenCalledTimes(2);
  expect(f.sql.prepare("SELECT count(*) AS n FROM sync_operations").get()).toEqual({ n: 0 });
});

it.each(["wrong-account", "wrong-trip", "missing", "wrong-digest", "wrong-person", "revoked"] as const)(
  "keeps recovery incomplete for %s without another operation", async (kind) => {
    const f = await retainedFixture();
    if (kind === "wrong-account") f.retained.targetAccountId = randomUUID();
    if (kind === "wrong-trip") f.retained.tripId = randomUUID();
    if (kind === "missing") f.reads.core.receipt.mockResolvedValue(null);
    if (kind === "wrong-digest") f.retained.intentSha256 = "e".repeat(64);
    if (kind === "wrong-person") f.retained.ownerPersonId = randomUUID();
    if (kind === "revoked") f.reads.core.collection.mockRejectedValue(Error("NOT_VISIBLE"));
    await expect(verifyGuestAdoptionRetainedCore(f.context, f.retained, f.reads)).rejects.toThrow();
    expect(f.reads.core.receipt.mock.calls.length).toBeLessThanOrEqual(1);
    if (kind !== "wrong-person" && kind !== "revoked")
      expect(f.reads.core.collection).not.toHaveBeenCalled();
  },
);

it("requires the retained original Source and active Item/Document relation in both normal Readers", async () => {
  const f = await retainedFixture();
  const storedRepresentation = importCatalog.trip_source_representations.find(
    (row) => row.source_id === importCatalog.trip_sources[0].id && row.role === "ORIGINAL",
  )!;
  const original = {
    documentId: randomUUID(), sourceId: storedRepresentation.source_id,
    representationId: storedRepresentation.id, sha256: storedRepresentation.payload_sha256!,
  };
  f.graph.trip_operational_documents.push({
    id: original.documentId, trip_id: f.tripId, revision: 1,
    owner_account_id: f.accountId, visibility: "PRIVATE", hidden_at: null,
    created_at: f.receipt.recordedAt, updated_at: f.receipt.recordedAt, field_state: {},
    title: "Synthetic original", media_type: "text/plain", byte_size: storedRepresentation.byte_count!,
    sha256: original.sha256, custody: "PRIVATE_SOURCE_REFERENCE", source_representation_id: original.representationId,
    storage_object_key: null, content_version: 1, ticket_face_index: null, qr_region: null, custody_receipt_id: randomUUID(),
  });
  const edge = {
    trip_id: f.tripId, item_id: f.retained.itemId, document_id: original.documentId, active: true,
    linked_by: f.accountId, linked_at: f.receipt.recordedAt,
  };
  f.graph.trip_item_document_links.push(edge);
  const collection = () => buildCoreActorCollection(
    f.graph, f.actor, {
      epoch: f.collection.manifest.epoch, revision: f.collection.manifest.revision,
      accessRevision: f.collection.manifest.accessRevision, generatedAt: f.collection.manifest.generatedAt,
    },
    [{ person_id: f.owner, account_id: f.accountId, active: true, participating: true, revision: 1 }],
    hash, [original.documentId],
  );
  f.reads.core.collection.mockImplementation(collection);
  const snapshot = {
    ...Object.fromEntries(Object.keys(tripImportCatalogSchemas).map((key) => [key, []])),
    version: 2, actor_account_id: f.accountId, trip_id: f.tripId,
    trip_sources: [{ ...importCatalog.trip_sources[0], acquired_by: f.accountId, trip_id: f.tripId }],
    trip_source_representations: [storedRepresentation],
  };
  const catalog = { readUniversal: vi.fn(async () => JSON.stringify(snapshot)) };
  const run = () => verifyGuestAdoptionRetainedCore(f.context, { ...f.retained, original }, f.reads, catalog);
  expect(await run()).toMatchObject({ domainReceiptId: f.domainReceiptId });
  expect(catalog.readUniversal).toHaveBeenCalledOnce();
  snapshot.trip_sources[0].acquired_by = randomUUID();
  await expect(run()).rejects.toThrow("GUEST_ADOPTION_SOURCE_READBACK_MISMATCH");
  edge.active = false;
  await expect(run()).rejects.toThrow("GUEST_ADOPTION_DOCUMENT_READBACK_MISMATCH");
});

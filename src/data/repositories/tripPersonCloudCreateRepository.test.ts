import { createTripDiscoveryRepository } from "./tripDiscoveryRepository";
import {
  createTripMetadataRepository,
  readServerParentMetadataEditBase,
  saveServerParentTripMetadata,
} from "./tripMetadataRepository";
import { DatabaseSync } from "node:sqlite";
import { randomUUID, createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { migrations } from "../db/migrations";
import { serializeDatabaseTransactions } from "../db/databaseConnection";
import {
  captureAccountRequestContext,
  withAccountApplyGate,
} from "../auth/accountRequestContext";
import { advanceAccountGeneration } from "../auth/accountGeneration";
import { createTripRepository } from "./tripRepository";
import { createTripPreparationSetupRepository } from "./tripPreparationSetupRepository";
import { createTripCoreV2Repository } from "./tripCoreV2Repository";
import { createTripPersonRepository } from "./tripPersonRepository";
import {
  createTripPersonCloudCreateRepository,
  saveAuthoredTripTraveler,
  saveLocalCreatorTripTraveler,
  saveServerParentTripTraveler,
  readServerParentPeopleContext,
  readExistingTravelerAuthority,
} from "./tripPersonCloudCreateRepository";
import { requireAdoptedUserId } from "../auth/authRepository";
import { readInitializedDatabase } from "../db/database";
import {
  createLocalTripPersonRepository,
  readLocalTripPersonRosterWithinTransaction,
} from "./localTripPersonRepository";
import { ApiClientError } from "../api/client";
import { createPersonCloudSyncWorker, createPersonCloudTransport, reconcileRejectedPersonCreate, resumePersonCloudCreate } from "../sync/tripPersonCloudCreateSync";
import { createSyncOperationRepository } from "../sync/syncOperationRepository";
import { createSyncEngine } from "../sync/syncEngine";
import { createNormalTripSyncWake } from "../sync/tripNormalSync";
import { getNormalTripQueueActivity } from "../sync/tripNormalQueueActivity";
import { buildCoreActorCollection } from "../../../backend/src/tripCoreV2Collection";
import { emptyCoreGraph } from "@/domain/trip/tripCoreV2Mutation";
import {
  personCloudCreateKind,
  type PersonCloudCreate,
  type PersonCloudCreateReceipt,
  type PersonCloudCreateAdditiveReceipt,
  type PersonCloudCreateCommandReceipt,
} from "@/domain/trip/tripPersonCloudCreate";
const rosterRead = vi.hoisted(() => vi.fn());
const createClient = vi.hoisted(() => vi.fn());
const refreshTrip = vi.hoisted(() => vi.fn());
const parentRead = vi.hoisted(() => vi.fn());
const ensureActor = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("../sync/ledgerReportingCoordinator", () => ({
  ensureJourneyLedgerActor: ensureActor,
}));
vi.mock("../api/authenticatedClient", () => ({
  createAuthenticatedApiClient: createClient,
}));
vi.mock("../sync/tripDownstreamCoordinator", () => ({ refreshTripFromCloud: refreshTrip }));
vi.mock("../sync/tripCreateTransport", () => ({
  createTripCreateTransport: () => ({ parentReceipt: parentRead }),
}));
vi.mock("expo-crypto", () => ({
  CryptoDigestAlgorithm: { SHA256: "SHA256" },
  digestStringAsync: async (_a: string, v: string) =>
    createHash("sha256").update(v).digest("hex"),
}));
vi.mock("../auth/authRepository", () => ({ requireAdoptedUserId: vi.fn() }));
vi.mock("../db/database", () => ({ readInitializedDatabase: vi.fn() }));
const handles: DatabaseSync[] = [];
const folders: string[] = [];
afterEach(() => {
  vi.mocked(requireAdoptedUserId).mockReset();
  vi.mocked(readInitializedDatabase).mockReset();
  parentRead.mockReset();
  rosterRead.mockReset().mockResolvedValue({});
  createClient.mockReset().mockReturnValue({ get: rosterRead });
  refreshTrip.mockReset();
  ensureActor.mockReset().mockResolvedValue(undefined);
  handles.splice(0).forEach((db) => db.close());
  folders.splice(0).forEach((p) => rmSync(p, { recursive: true }));
});
async function fixture(
  slots: { operationId: string; personId: string; displayName: string }[] = [],
) {
  const folder = mkdtempSync(join(tmpdir(), "otr-owned-person-"));
  folders.push(folder);
  const path = join(folder, "person.db");
  let sql = new DatabaseSync(path);
  handles.push(sql);
  for (const m of migrations) sql.exec(m.sql);
  let account = randomUUID();
  const originalAccount = account;
  let failWrite = false;
  let confirmationFault: "archive" | "insert" | "aba" | null = null;
  const db = serializeDatabaseTransactions({
    async getFirstAsync<T>(q: string, ...a: unknown[]) {
      return (sql.prepare(q).get(...(a as never[])) ?? null) as T;
    },
    async getAllAsync<T>(q: string, ...a: unknown[]) {
      return sql.prepare(q).all(...(a as never[])) as T[];
    },
    async runAsync(q: string, ...a: unknown[]) {
      const r = sql.prepare(q).run(...(a as never[]));
      if (failWrite && q.includes("INSERT INTO ledger_members")) {
        failWrite = false;
        advanceAccountGeneration();
      }
      if (
        confirmationFault &&
        ((confirmationFault === "archive" && q.includes("PERSON_SHARED_CONFIRMED")) ||
          (confirmationFault !== "archive" &&
            q.includes("INSERT INTO sync_operations") &&
            a.includes(personCloudCreateKind)))
      ) {
        const selected = confirmationFault;
        confirmationFault = null;
        if (selected === "aba") advanceAccountGeneration();
        else throw Error("CONFIRMATION_TEST_WRITE_FAILURE");
      }
      return r as never;
    },
    async withTransactionAsync(work: () => Promise<void>) {
      sql.exec("BEGIN");
      try {
        await work();
        sql.exec("COMMIT");
      } catch (e) {
        sql.exec("ROLLBACK");
        throw e;
      }
    },
  });
  const readAccount = async () => account;
  const hash = async (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
  const trip = randomUUID(),
    create = randomUUID();
  const trips = createTripRepository(
    db,
    readAccount,
    createTripCoreV2Repository(db, readAccount, hash),
  );
  await trips.createTrip({
    tripId: trip,
    operationId: create,
    name: "New authored Trip",
    syncFormatVersion: 2,
    destinations: [],
    ...(slots.length
      ? { cloudTravelers: { dataOwnership: "CLOUD_SHARED_AUTHORED" as const, slots } }
      : {}),
  });
  const repo = createTripPersonCloudCreateRepository(db, readAccount);
  const personRepo = createTripPersonRepository(db, readAccount);
  const authored = (name = "Same name") => ({
    tripId: trip,
    personId: randomUUID(),
    operationId: randomUUID(),
    dataOwnership: "CLOUD_SHARED_AUTHORED" as const,
    displayName: name,
  });
  const accept = (r: PersonCloudCreate): PersonCloudCreateReceipt => ({
    receiptVersion: 1,
    actorAccountId: originalAccount,
    request: r,
    person: {
      personId: r.personId,
      tripId: r.tripId,
      displayName: r.displayName,
      status: "unlinked",
      userId: null,
      participationActive: true,
      participationRevision: 0,
    },
    acceptedAt: "2026-10-24T01:00:00.000Z",
  });
  return {
    db,
    get sql() {
      return sql;
    },
    readAccount,
    account: originalAccount,
    trip,
    create,
    trips,
    repo,
    personRepo,
    authored,
    accept,
    failConfirmation(at: "archive" | "insert" | "aba") {
      confirmationFault = at;
    },
    failNextMemberWrite() {
      failWrite = true;
    },
    switchAccount() {
      account = randomUUID();
      advanceAccountGeneration();
    },
    reopen() {
      sql.close();
      handles.splice(handles.indexOf(sql), 1);
      sql = new DatabaseSync(path);
      handles.push(sql);
    },
  };
}

async function serverParentFixture() {
  const f = await fixture();
  const owner = f.sql
    .prepare(
      "SELECT member_id FROM ledger_actor_context WHERE user_id=? AND journey_id=?",
    )
    .get(f.account, f.trip)!.member_id as string;
  const hash = async (bytes: Uint8Array) =>
    createHash("sha256").update(bytes).digest("hex");
  const parent = {
    operationId: f.create,
    tripId: f.trip,
    actorAccountId: f.account,
    ownerPersonId: owner,
    coreEpoch: randomUUID(),
    coreRevision: 1,
    coreAccessRevision: 1,
    name: "New authored Trip",
    destination: null,
    startDate: null,
    endDate: null,
    formatVersion: 2 as const,
    destinations: [],
    metadataRevision: 0 as const,
  };
  const actor = {
    accountId: f.account,
    tripId: f.trip,
    personId: owner,
    personIds: [owner],
    active: true,
    canManageShared: false,
  };
  const buildCollection = (revision: number, acceptedUnlinkedPerson?: string, accessRevision = revision) => buildCoreActorCollection(
    emptyCoreGraph(),
    actor,
    {
      epoch: parent.coreEpoch,
      revision,
      accessRevision,
      generatedAt: "2026-10-31T00:00:00Z",
    },
    [
      {
        person_id: owner,
        account_id: f.account,
        active: true,
        participating: true,
        revision: 1,
      },
      ...(acceptedUnlinkedPerson ? [{
        person_id: acceptedUnlinkedPerson, account_id: null, active: true,
        participating: true, revision,
      }] : []),
    ],
    hash,
  );
  const bundle = await buildCollection(1);
  const core = createTripCoreV2Repository(f.db, f.readAccount, hash);
  const scope = await captureAccountRequestContext(f.trip, f.readAccount);
  const refresh = await core.beginRefresh(scope, 1);
  await core.install(refresh, bundle.manifest, bundle.pages);
  // Synthetic remote-origin fixture only: no local Trip or CREATE_TRIP lineage remains.
  f.sql
    .prepare("DELETE FROM local_trip_ledger_bindings WHERE account_id=? AND trip_id=?")
    .run(f.account, f.trip);
  f.sql
    .prepare("DELETE FROM local_trip_containers WHERE account_id=? AND id=?")
    .run(f.account, f.trip);
  f.sql.prepare("DELETE FROM sync_operations WHERE id=?").run(f.create);
  f.sql.prepare("UPDATE ledger_members SET status='linked' WHERE id=?").run(owner);
  return Object.assign(f, { parent, scope, core, bundle, buildCollection });
}

it("queues an explicit Person against a real parent read without inventing local Trip lineage", async () => {
  const f = await serverParentFixture(),
    input = f.authored("同行人 林");
  const request = await f.repo.createAuthoredFromParentReceipt(input, f.parent);
  expect(request.tripCreateOperationId).toBe(f.parent.operationId);
  expect(await f.repo.createAuthoredFromParentReceipt(input, f.parent)).toEqual(request);
  expect(
    f.sql
      .prepare("SELECT status,dependency_operation_id FROM sync_operations WHERE id=?")
      .get(request.operationId),
  ).toEqual({ status: "PENDING", dependency_operation_id: null });
  expect(
    f.sql
      .prepare(
        "SELECT count(*) n FROM sync_operations WHERE operation_type='CREATE_TRIP'",
      )
      .get()?.n,
  ).toBe(0);
  expect(f.sql.prepare("SELECT count(*) n FROM local_trip_containers").get()?.n).toBe(0);
  expect(
    f.sql.prepare("SELECT status FROM ledger_members WHERE id=?").get(request.personId)
      ?.status,
  ).toBe("local");
});

it("queues from the verified legacy parent even when the network is unavailable at Save", async () => {
  const f = await serverParentFixture(),
    input = f.authored("正式同行人");
  vi.mocked(requireAdoptedUserId).mockImplementation(f.readAccount);
  vi.mocked(readInitializedDatabase).mockResolvedValue(f.db as never);
  parentRead.mockResolvedValue(f.parent);
  const proof = await readServerParentPeopleContext(f.scope);
  parentRead.mockRejectedValue(new Error("offline at Save"));
  const result = await saveServerParentTripTraveler(proof.context, input, async () => proof);
  const qualifyAgain = vi.fn().mockRejectedValue(Error("offline at retry"));
  const retried = await saveServerParentTripTraveler(f.scope, input, qualifyAgain);
  expect(retried.request).toEqual(result.request);
  expect(qualifyAgain).not.toHaveBeenCalled();
  expect(parentRead).toHaveBeenCalledExactlyOnceWith(f.scope);
  expect(result.request).toMatchObject({ version: 1, tripCreateOperationId: f.parent.operationId });
  expect(result.people.find((p) => p.personId === input.personId)).toMatchObject({
    displayName: input.displayName,
    localState: "LOCAL_PENDING",
  });
});

it.each(["OWNER", "ORGANIZER"] as const)("uses the existing Trip and retains the v2 Person command for %s", async (role) => {
  const f = await serverParentFixture();
  vi.mocked(requireAdoptedUserId).mockImplementation(f.readAccount);
  vi.mocked(readInitializedDatabase).mockResolvedValue(f.db as never);
  createClient.mockReturnValue({ get: rosterRead });
  const roster = {
    actorAccountId: f.account,
    tripId: f.trip,
    complete: true,
    existingPersonV2: true,
    people: [{ personId: f.parent.ownerPersonId, role, participationActive: true }],
  };
  rosterRead.mockResolvedValue(roster);
  if (role === "ORGANIZER") {
    // The legacy Ledger role is not the Core Organizer grant.
    f.sql.prepare("UPDATE ledger_actor_context SET role='group_member' WHERE user_id=? AND journey_id=?")
      .run(f.account, f.trip);
  }
  const input = f.authored("New traveler");
  const proof = role === "ORGANIZER" ? await readServerParentPeopleContext(f.scope) : null;
  if (proof) rosterRead.mockRejectedValue(new Error("offline at Save"));
  const save = () => proof
    ? saveServerParentTripTraveler(proof.context, input, async () => proof)
    : saveAuthoredTripTraveler(f.scope, input);
  const saved = await save();
  expect(saved.request).toMatchObject({
    version: 2, expectedEpoch: f.parent.coreEpoch, expectedAccessRevision: 1,
    personId: input.personId, operationId: input.operationId,
  });
  expect(parentRead).not.toHaveBeenCalled();
  expect(f.sql.prepare("SELECT status,dependency_operation_id FROM sync_operations WHERE id=?")
    .get(input.operationId)).toEqual({ status: "PENDING", dependency_operation_id: null });
  f.reopen();
  rosterRead.mockRejectedValue(new Error("The original Save must not request new qualification"));
  expect((await save()).request).toEqual(saved.request);
  expect(rosterRead).toHaveBeenCalledTimes(1);
  await f.repo.resume(f.scope, input.operationId);
  const receipt = {
    receiptVersion: 2 as const,
    actorAccountId: f.account,
    request: saved.request,
    person: {
      personId: input.personId, tripId: f.trip, displayName: input.displayName,
      status: "unlinked" as const, userId: null, participationActive: true as const,
      participationRevision: 0 as const,
    },
    acceptedAt: "2026-11-29T01:00:00Z",
  };
  if (receipt.request.version !== 2) throw Error("Fixture did not prepare a v2 request");
  const accepted = { ...receipt, request: receipt.request };
  const create = vi.fn(async () => accepted);
  const readOriginal = vi.fn(async () => accepted);
  const queue = createSyncOperationRepository(f.db, f.readAccount, undefined, {
    accountId: f.account, tripId: f.trip, operationId: input.operationId,
  });
  await createSyncEngine(queue, createPersonCloudSyncWorker(
    f.repo, { create, receipt: readOriginal }, f.readAccount,
  ), undefined, (operation) => operation.operationType === personCloudCreateKind)
    .run("AUTHENTICATED_ONLINE");
  expect(create).not.toHaveBeenCalled();
  expect(readOriginal).toHaveBeenCalledWith(f.scope, input.operationId);
  expect(f.sql.prepare("SELECT status FROM sync_operations WHERE id=?")
    .get(input.operationId)).toEqual({ status: "COMPLETED" });

  if (role === "ORGANIZER") {
    // Historical offline saves retain their existing locally cached role check.
    f.sql.prepare("UPDATE ledger_actor_context SET role='organizer' WHERE user_id=? AND journey_id=?")
      .run(f.account, f.trip);
  }
  f.reopen();
  const reads = rosterRead.mock.calls.length;
  const second = f.authored("Another traveler");
  // The next Save works on a cold SQLite reopen with the network unavailable.
  const next = await saveAuthoredTripTraveler(f.scope, second);
  expect(next.request).toMatchObject({
    operationId: second.operationId,
    version: 2,
    expectedEpoch: f.parent.coreEpoch,
    expectedAccessRevision: 2,
  });
  expect(next.people.find((person) => person.personId === second.personId)?.localState).toBe("LOCAL_PENDING");
  expect(rosterRead).toHaveBeenCalledTimes(reads);

  if (role === "ORGANIZER") rosterRead.mockResolvedValueOnce(roster);
  const cached = await readServerParentPeopleContext(f.scope);
  const qualifiedReads = rosterRead.mock.calls.length;
  f.sql.prepare("UPDATE trip_core_person_bindings SET participating=0 WHERE account_id=? AND trip_id=?")
    .run(f.account, f.trip);
  const inactive = f.authored("Inactive actor");
  await expect(saveServerParentTripTraveler(f.scope, inactive, async () => cached))
    .rejects.toThrow("PERSON_CREATE_CONTEXT_CHANGED");
  expect(f.sql.prepare("SELECT 1 FROM sync_operations WHERE id=?").get(inactive.operationId)).toBeUndefined();
  f.sql.prepare("UPDATE trip_core_person_bindings SET participating=1 WHERE account_id=? AND trip_id=?")
    .run(f.account, f.trip);
  f.sql.prepare("UPDATE trip_core_scopes SET access_revision=2 WHERE account_id=? AND trip_id=?")
    .run(f.account, f.trip);
  const denied = f.authored("No longer a manager");
  await expect(saveServerParentTripTraveler(f.scope, denied, async () => cached))
    .rejects.toThrow("PERSON_CREATE_CONTEXT_CHANGED");
  expect(f.sql.prepare("SELECT 1 FROM sync_operations WHERE id=?").get(denied.operationId)).toBeUndefined();
  expect(rosterRead).toHaveBeenCalledTimes(qualifiedReads);
});

it.each(["accepted", "stale-access", "missing-receipt", "lost-first-reply"] as const)(
  "orders existing-Trip People saves across reconnect (%s)",
  async (outcome) => {
    const f = await serverParentFixture();
    vi.mocked(requireAdoptedUserId).mockImplementation(f.readAccount);
    vi.mocked(readInitializedDatabase).mockResolvedValue(f.db as never);
    createClient.mockReturnValue({ get: rosterRead });
    rosterRead.mockResolvedValue({
      actorAccountId: f.account, tripId: f.trip, complete: true, existingPersonV2: true,
      people: [{ personId: f.parent.ownerPersonId, role: "OWNER", participationActive: true }],
    });
    const first = await saveAuthoredTripTraveler(f.scope, f.authored("First traveler"));
    const second = await saveAuthoredTripTraveler(f.scope, f.authored("Second traveler"));
    const third = await saveAuthoredTripTraveler(f.scope, f.authored("Third traveler"));
    expect(first.request).toMatchObject({ version: 2, expectedAccessRevision: 1 });
    expect(second.request).toMatchObject({ version: 2, expectedAccessRevision: 2 });
    expect(third.request).toMatchObject({ version: 2, expectedAccessRevision: 3 });

    f.reopen();
    const operation = (id: string) => f.sql.prepare(
      "SELECT status,dependency_operation_id,last_error_code,payload_json FROM sync_operations WHERE id=?",
    ).get(id);
    const secondId = second.request.operationId;
    expect(operation(secondId)).toMatchObject({
      status: "DEPENDENCY_BLOCKED", dependency_operation_id: first.request.operationId,
    });
    const thirdId = third.request.operationId;
    expect(operation(thirdId)).toMatchObject({
      status: "DEPENDENCY_BLOCKED", dependency_operation_id: secondId,
    });
    expect(await f.repo.resume(f.scope, secondId)).toBe(false);
    expect(await f.repo.resume(f.scope, thirdId)).toBe(false);
    const receipts = new Map<string, PersonCloudCreateCommandReceipt>();
    let accessRevision = 1;
    const transport: Parameters<typeof createPersonCloudSyncWorker>[1] = {
      async create(_scope, request) {
        if (request.version !== 2) throw Error("Expected a v2 Person");
        if (request.expectedAccessRevision !== accessRevision) {
          throw new ApiClientError("Stale access", "http", 409, "PERSON_CREATE_STALE");
        }
        accessRevision++;
        const receipt = {
          receiptVersion: 2 as const, actorAccountId: f.account, request,
          acceptedAt: "2026-12-03T00:00:00Z",
          person: {
            personId: request.personId, tripId: f.trip, displayName: request.displayName,
            status: "unlinked" as const, userId: null, participationActive: true as const,
            participationRevision: 0 as const,
          },
        };
        receipts.set(request.operationId, receipt);
        if (outcome === "lost-first-reply" && request.operationId === first.request.operationId)
          throw new ApiClientError("Connection lost after acceptance", "network");
        return receipt;
      },
      async receipt(_scope, operationId) {
        return receipts.get(operationId) ?? null;
      },
    };
    const post = vi.spyOn(transport, "create");
    async function runPerson(operationId: string) {
      if (!(await f.repo.resume(f.scope, operationId))) return;
      const queue = createSyncOperationRepository(f.db, f.readAccount, undefined, {
        accountId: f.account, tripId: f.trip, operationId,
      });
      await createSyncEngine(queue, createPersonCloudSyncWorker(f.repo, transport, f.readAccount),
        undefined, (op) => op.operationType === personCloudCreateKind)
        .run("AUTHENTICATED_ONLINE");
    }
    await runPerson(secondId);
    expect(post).not.toHaveBeenCalled();
    const firstId = first.request.operationId;
    await runPerson(firstId);
    let afterRefresh;
    if (outcome === "lost-first-reply") {
      expect(operation(firstId)).toMatchObject({ status: "RETRYABLE" });
      expect(await f.repo.resume(f.scope, secondId)).toBe(false);
      const bundle = await f.buildCollection(accessRevision);
      await f.core.install(await f.core.beginRefresh(f.scope, accessRevision), bundle.manifest, bundle.pages);
      afterRefresh = await saveAuthoredTripTraveler(f.scope, f.authored("Saved after lost reply"));
      expect(afterRefresh.request).toMatchObject({ version: 2, expectedAccessRevision: 4 });
      expect(operation(afterRefresh.request.operationId)).toMatchObject({
        status: "DEPENDENCY_BLOCKED", dependency_operation_id: thirdId,
      });
      f.sql.prepare("UPDATE sync_operations SET next_attempt_at=NULL WHERE id=?").run(firstId);
      f.reopen();
      await runPerson(firstId);
      expect(post).toHaveBeenCalledExactlyOnceWith(f.scope, first.request);
    }
    expect(operation(firstId)).toMatchObject({ status: "COMPLETED" });

    if (outcome === "stale-access") accessRevision++;
    if (outcome === "missing-receipt") f.sql.prepare(
      "DELETE FROM trip_person_cloud_create_receipts WHERE operation_id=?",
    ).run(first.request.operationId);

    const activity = () => getNormalTripQueueActivity(f.db, {
      accountId: f.account, newTripsFrom: "1970-01-01T00:00:00.000Z",
    });
    expect((await activity()).actionableNow).toBe(outcome === "missing-receipt" ? 0 : 1);
    if (outcome === "missing-receipt")
      expect((await activity()).nextActionableAt).toBeNull();
    await runPerson(secondId);
    const completed = outcome === "accepted" || outcome === "lost-first-reply";
    expect(operation(secondId)).toMatchObject({
      status: completed ? "COMPLETED" :
        outcome === "stale-access" ? "CONFLICT" : "DEPENDENCY_BLOCKED",
    });
    await runPerson(thirdId);
    expect(operation(thirdId)).toMatchObject({
      status: completed ? "COMPLETED" : "DEPENDENCY_BLOCKED",
    });
    expect(JSON.parse(String(operation(secondId)?.payload_json))).toEqual(second.request);
    expect(JSON.parse(String(operation(thirdId)?.payload_json))).toEqual(third.request);
    const expectedCalls = [first.request];
    if (outcome !== "missing-receipt") expectedCalls.push(second.request);
    if (completed) expectedCalls.push(third.request);
    if (afterRefresh) {
      await runPerson(afterRefresh.request.operationId);
      expect(operation(afterRefresh.request.operationId)).toMatchObject({ status: "COMPLETED" });
      expectedCalls.push(afterRefresh.request);
    }
    expect(post.mock.calls.map(([, request]) => request)).toEqual(expectedCalls);
    expect(receipts.size).toBe(completed ? expectedCalls.length : 1);

    if (outcome === "stale-access") {
      const bundle = await f.buildCollection(accessRevision);
      await f.core.install(await f.core.beginRefresh(f.scope, accessRevision), bundle.manifest, bundle.pages);
      const fresh = await saveAuthoredTripTraveler(f.scope, f.authored("New after refresh"));
      expect(fresh.request).toMatchObject({ version: 2, expectedAccessRevision: 3 });
      expect(operation(fresh.request.operationId)).toMatchObject({
        status: "PENDING", dependency_operation_id: null,
      });
      await runPerson(fresh.request.operationId);
      expect(operation(fresh.request.operationId)).toMatchObject({ status: "COMPLETED" });
      expect(operation(secondId)).toMatchObject({ status: "CONFLICT" });
      expect(operation(thirdId)).toMatchObject({
        status: "DEPENDENCY_BLOCKED", dependency_operation_id: secondId,
      });
    }
  },
);

it.each(["certificate", "account"] as const)(
  "does not authorize a delegated Person save after the %s changes during the roster read",
  async (changed) => {
    const f = await serverParentFixture();
    vi.mocked(requireAdoptedUserId).mockImplementation(f.readAccount);
    vi.mocked(readInitializedDatabase).mockResolvedValue(f.db as never);
    rosterRead.mockImplementationOnce(async () => {
      if (changed === "account") f.switchAccount();
      else f.sql.prepare("UPDATE trip_core_read_certificates SET applied_generation=applied_generation+1").run();
      return {
        actorAccountId: f.account, tripId: f.trip, complete: true, existingPersonV2: true,
        people: [{ personId: f.parent.ownerPersonId, role: "ORGANIZER", participationActive: true }],
      };
    });
    const request = f.authored("Stale delegated save");
    await expect(saveServerParentTripTraveler(f.scope, request, () => readServerParentPeopleContext(f.scope)))
      .rejects.toThrow(changed === "certificate" ? "PERSON_CREATE_CONTEXT_CHANGED" : "Account changed during Ledger request.");
    expect(rosterRead).toHaveBeenCalledOnce();
    expect(parentRead).not.toHaveBeenCalled();
    expect(f.sql.prepare("SELECT 1 FROM sync_operations WHERE id=?").get(request.operationId)).toBeUndefined();
    expect(f.sql.prepare("SELECT 1 FROM ledger_members WHERE id=?").get(request.personId)).toBeUndefined();
  },
);

it("rejects a locally observed access loss after the editor opened without trying the network", async () => {
  const f = await serverParentFixture();
  vi.mocked(requireAdoptedUserId).mockImplementation(f.readAccount);
  vi.mocked(readInitializedDatabase).mockResolvedValue(f.db as never);
  rosterRead.mockResolvedValue({
    actorAccountId: f.account, tripId: f.trip, complete: true, existingPersonV2: true,
    people: [{ personId: f.parent.ownerPersonId, role: "OWNER", participationActive: true }],
  });
  const proof = await readServerParentPeopleContext(f.scope);
  f.sql.prepare("UPDATE trip_core_scopes SET revoked=1 WHERE account_id=? AND trip_id=?")
    .run(f.account, f.trip);
  await expect(saveServerParentTripTraveler(proof.context, f.authored("Denied"), async () => proof))
    .rejects.toThrow("CORE_ACCESS_REVOKED");
  expect(rosterRead).toHaveBeenCalledOnce();
  expect(parentRead).not.toHaveBeenCalled();
  expect(f.sql.prepare("SELECT count(*) n FROM sync_operations").get()?.n).toBe(0);
});
it("qualifies the owner after a normal scoped Core refresh restores the current People certificate", async () => {
  const f = await serverParentFixture();
  vi.mocked(requireAdoptedUserId).mockImplementation(f.readAccount);
  vi.mocked(readInitializedDatabase).mockResolvedValue(f.db as never);
  f.sql.prepare("UPDATE trip_core_scopes SET access_revision=2").run();
  refreshTrip.mockImplementationOnce(async () => {
    // The downstream SQLite tests cover validation and installation of the replacement collection.
    f.sql.prepare("UPDATE trip_core_read_certificates SET access_revision=2").run();
  });
  rosterRead.mockResolvedValue({
    actorAccountId: f.account, tripId: f.trip, complete: true, existingPersonV2: true,
    people: [{ personId: f.parent.ownerPersonId, role: "OWNER", participationActive: true }],
  });
  const proof = await readServerParentPeopleContext(f.scope);
  expect(proof).toMatchObject({ ownerPersonId: f.parent.ownerPersonId, authority: { certificate: { access_revision: 2 } } });
  expect(refreshTrip).toHaveBeenCalledExactlyOnceWith(f.trip, f.scope);
  expect(createClient).toHaveBeenCalledExactlyOnceWith({ timeoutMs: 30_000 }, undefined, f.scope);
  expect(parentRead).not.toHaveBeenCalled();
});
it("does not use the legacy parent when an enabled v2 roster denies the caller", async () => {
  const f = await serverParentFixture();
  vi.mocked(requireAdoptedUserId).mockImplementation(f.readAccount);
  vi.mocked(readInitializedDatabase).mockResolvedValue(f.db as never);
  rosterRead.mockResolvedValue({
    actorAccountId: f.account, tripId: f.trip, complete: true, existingPersonV2: true,
    people: [{ personId: f.parent.ownerPersonId, role: "MEMBER", participationActive: true }],
  });
  await expect(readServerParentPeopleContext(f.scope))
    .rejects.toThrow("PERSON_CREATE_FORBIDDEN");
  expect(parentRead).not.toHaveBeenCalled();
  expect(f.sql.prepare("SELECT count(*) n FROM sync_operations").get()?.n).toBe(0);
});

it.each([true, false])("uses the normal Core read for a v2 Trip with no accepted certificate (restored: %s)", async (restored) => {
  const f = await serverParentFixture();
  vi.mocked(requireAdoptedUserId).mockImplementation(f.readAccount);
  vi.mocked(readInitializedDatabase).mockResolvedValue(f.db as never);
  f.sql.prepare("DELETE FROM trip_core_read_certificates WHERE account_id=? AND trip_id=?").run(f.account, f.trip);
  if (restored) refreshTrip.mockImplementationOnce(async () => {
    await f.core.install(await f.core.beginRefresh(f.scope, 1), f.bundle.manifest, f.bundle.pages);
  });
  rosterRead.mockResolvedValue({
    actorAccountId: f.account, tripId: f.trip, complete: true, existingPersonV2: true,
    people: [{ personId: f.parent.ownerPersonId, role: "OWNER", participationActive: true }],
  });
  if (restored) {
    await expect(readServerParentPeopleContext(f.scope)).resolves.toMatchObject({
      ownerPersonId: f.parent.ownerPersonId, authority: { certificate: { access_revision: 1 } },
    });
  } else {
    await expect(readServerParentPeopleContext(f.scope)).rejects.toThrow("PERSON_CREATE_CONTEXT_CHANGED");
  }
  expect(refreshTrip).toHaveBeenCalledExactlyOnceWith(f.trip, f.scope);
  expect(refreshTrip.mock.invocationCallOrder[0]).toBeLessThan(rosterRead.mock.invocationCallOrder[0]);
  expect(parentRead).not.toHaveBeenCalled();
});

it("qualifies only the original Owner through an owning parent read without creating a Person or queue", async () => {
  const f = await serverParentFixture();
  vi.mocked(requireAdoptedUserId).mockImplementation(f.readAccount);
  vi.mocked(readInitializedDatabase).mockResolvedValue(f.db as never);
  parentRead.mockResolvedValue(f.parent);
  expect(await readServerParentPeopleContext(f.scope)).toEqual({
    context: f.scope,
    ownerPersonId: f.parent.ownerPersonId,
    parent: f.parent,
  });
  expect(ensureActor).toHaveBeenCalledWith(f.scope.tripId, f.scope);
  expect(ensureActor.mock.invocationCallOrder[0]).toBeLessThan(
    parentRead.mock.invocationCallOrder[0],
  );
  expect(parentRead).toHaveBeenCalledWith(f.scope);
  expect(f.sql.prepare("SELECT count(*) n FROM sync_operations").get()?.n).toBe(0);
  expect(f.sql.prepare("SELECT count(*) n FROM local_trip_containers").get()?.n).toBe(0);
  expect(f.sql.prepare("SELECT count(*) n FROM ledger_members").get()?.n).toBe(1);
});

it.each(["failed", "account-switch"])(
  "stops parent qualification when roster hydration is %s",
  async (kind) => {
    const f = await serverParentFixture();
    vi.mocked(requireAdoptedUserId).mockImplementation(f.readAccount);
    vi.mocked(readInitializedDatabase).mockResolvedValue(f.db as never);
    parentRead.mockResolvedValue(f.parent);
    ensureActor.mockImplementation(async () => {
      if (kind === "failed") throw Error("ROSTER_UNAVAILABLE");
      f.switchAccount();
    });
    await expect(readServerParentPeopleContext(f.scope)).rejects.toThrow();
    expect(ensureActor).toHaveBeenCalledWith(f.scope.tripId, f.scope);
    expect(parentRead).not.toHaveBeenCalled();
    expect(f.sql.prepare("SELECT count(*) n FROM sync_operations").get()?.n).toBe(0);
  },
);

it.each(["missing", "closed", "generation"] as const)(
  "does not qualify an unavailable or stale parent reader: %s",
  async (kind) => {
    const f = await serverParentFixture();
    vi.mocked(requireAdoptedUserId).mockImplementation(f.readAccount);
    vi.mocked(readInitializedDatabase).mockResolvedValue(f.db as never);
    parentRead.mockImplementation(async () => {
      if (kind === "closed") throw Error("TRIP_CREATE_CLOSED");
      if (kind === "generation") f.switchAccount();
      return kind === "missing" ? null : f.parent;
    });
    await expect(readServerParentPeopleContext(f.scope)).rejects.toThrow();
    expect(f.sql.prepare("SELECT count(*) n FROM sync_operations").get()?.n).toBe(0);
  },
);

it.each(["actor", "owner", "revoked", "organizer", "epoch"] as const)(
  "refuses local authoring qualification without exact parent and Owner continuity: %s",
  async (kind) => {
    const f = await serverParentFixture(),
      parent = { ...f.parent };
    if (kind === "actor") parent.actorAccountId = randomUUID();
    if (kind === "owner") parent.ownerPersonId = randomUUID();
    if (kind === "epoch") parent.coreEpoch = randomUUID();
    if (kind === "revoked") f.sql.exec("UPDATE trip_core_scopes SET revoked=1");
    if (kind === "organizer")
      f.sql.exec("UPDATE ledger_actor_context SET role='organizer'");
    await expect(f.repo.readServerParentCreator(f.trip, parent)).rejects.toThrow();
    expect(f.sql.prepare("SELECT count(*) n FROM sync_operations").get()?.n).toBe(0);
  },
);

it.each(["missing", "closed", "generation"] as const)(
  "keeps the existing dataset unchanged after an unqualified parent read: %s",
  async (kind) => {
    const f = await serverParentFixture();
    vi.mocked(requireAdoptedUserId).mockImplementation(f.readAccount);
    vi.mocked(readInitializedDatabase).mockResolvedValue(f.db as never);
    parentRead.mockImplementation(async () => {
      if (kind === "closed") throw Error("TRIP_CREATE_CLOSED");
      if (kind === "generation") advanceAccountGeneration();
      return kind === "missing" ? null : f.parent;
    });
    await expect(readServerParentPeopleContext(f.scope)).rejects.toThrow();
    expect(f.sql.prepare("SELECT count(*) n FROM sync_operations").get()?.n).toBe(0);
    expect(f.sql.prepare("SELECT count(*) n FROM ledger_members").get()?.n).toBe(1);
  },
);

it.each(["account", "trip", "owner", "epoch", "collection", "ledger-owner"] as const)(
  "rejects a mismatched server-parent or receiving context before retaining a Person: %s",
  async (kind) => {
    const f = await serverParentFixture(),
      parent = { ...f.parent };
    if (kind === "account") parent.actorAccountId = randomUUID();
    if (kind === "trip") parent.tripId = randomUUID();
    if (kind === "owner") parent.ownerPersonId = randomUUID();
    if (kind === "epoch") parent.coreEpoch = randomUUID();
    if (kind === "collection") f.sql.exec("DELETE FROM trip_core_read_certificates");
    if (kind === "ledger-owner")
      f.sql
        .prepare("UPDATE ledger_members SET role='group_member' WHERE id=?")
        .run(parent.ownerPersonId);
    await expect(
      f.repo.createAuthoredFromParentReceipt(f.authored(), parent),
    ).rejects.toThrow();
    expect(f.sql.prepare("SELECT count(*) n FROM sync_operations").get()?.n).toBe(0);
    expect(f.sql.prepare("SELECT count(*) n FROM ledger_members").get()?.n).toBe(1);
  },
);

it("rolls back both Person and queue if Account generation changes during the parent-based save", async () => {
  const f = await serverParentFixture();
  f.failNextMemberWrite();
  await expect(
    f.repo.createAuthoredFromParentReceipt(f.authored(), f.parent),
  ).rejects.toThrow();
  expect(f.sql.prepare("SELECT count(*) n FROM sync_operations").get()?.n).toBe(0);
  expect(f.sql.prepare("SELECT count(*) n FROM ledger_members").get()?.n).toBe(1);
});

it("fences a changed receiving cache between accepted snapshot read and Person transaction", async () => {
  const f = await serverParentFixture();
  const transaction = f.db.withTransactionAsync.bind(f.db);
  let calls = 0;
  const spy = vi.spyOn(f.db, "withTransactionAsync").mockImplementation(async (work) => {
    if (++calls === 2)
      f.sql
        .prepare(
          "UPDATE trip_core_scopes SET access_revision=access_revision+1 WHERE account_id=? AND trip_id=?",
        )
        .run(f.account, f.trip);
    await transaction(work);
  });
  await expect(
    f.repo.createAuthoredFromParentReceipt(f.authored(), f.parent),
  ).rejects.toThrow("PERSON_PARENT_CONTEXT_CHANGED");
  spy.mockRestore();
  expect(f.sql.prepare("SELECT count(*) n FROM sync_operations").get()?.n).toBe(0);
  expect(f.sql.prepare("SELECT count(*) n FROM ledger_members").get()?.n).toBe(1);
});

it("cold-reconciles an UNKNOWN Person on the existing worker without replaying Trip or Person Create", async () => {
  const f = await serverParentFixture();
  const request = await f.repo.createAuthoredFromParentReceipt(f.authored(), f.parent);
  const receipt = f.accept(request);
  const transport = {
    receipt: vi.fn().mockResolvedValueOnce(null).mockResolvedValue(receipt),
    create: vi.fn().mockRejectedValue(Error("UNKNOWN")),
  };
  const engine = () =>
    createSyncEngine(
      createSyncOperationRepository(f.db, f.readAccount, undefined, {
        accountId: f.account,
        tripId: f.trip,
        operationId: request.operationId,
      }),
      createPersonCloudSyncWorker(f.repo, transport, f.readAccount),
      () => new Date(0).toISOString(),
      (op) => op.operationType === personCloudCreateKind,
    );
  await engine().run("AUTHENTICATED_ONLINE");
  f.reopen();
  await f.repo.resume(f.scope, request.operationId);
  await engine().run("AUTHENTICATED_ONLINE");
  expect(transport.create).toHaveBeenCalledOnce();
  expect(
    f.sql
      .prepare("SELECT status FROM sync_operations WHERE id=?")
      .get(request.operationId)?.status,
  ).toBe("COMPLETED");
  expect(
    f.sql.prepare("SELECT count(*) n FROM trip_person_cloud_create_receipts").get()?.n,
  ).toBe(1);
});

it("restores an editor attempt after a lost local reply and reuses exactly one adopted Person queue row", async () => {
  const f = await serverParentFixture();
  const values = new Map<string, string>();
  const storage = {
    getItem: async (key: string) => values.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      values.set(key, value);
    },
    deleteItem: async (key: string) => {
      values.delete(key);
    },
  };
  const reopen = () =>
    createTripPersonCloudCreateRepository(f.db, f.readAccount, undefined, storage);
  let repo = reopen();
  const input = f.authored("Same Unicode 林 e\u0301");
  const attempt = {
    operationId: input.operationId,
    personId: input.personId,
    displayName: input.displayName,
  };
  await repo.drafts!.saveName(f.scope, input.displayName);
  await repo.drafts!.retainAttempt(f.scope, attempt);
  await repo.createAuthoredFromParentReceipt(input, f.parent);
  // The queue commit happened, but its UI reply was lost before draft cleanup.
  f.reopen();
  repo = reopen();
  const recovered = await repo.drafts!.read(f.scope);
  expect(recovered?.attempt).toEqual(attempt);
  await repo.createAuthoredFromParentReceipt(
    { ...input, ...recovered!.attempt },
    f.parent,
  );
  expect(
    f.sql
      .prepare("SELECT count(*) n FROM sync_operations WHERE id=?")
      .get(input.operationId)?.n,
  ).toBe(1);
  expect(
    f.sql.prepare("SELECT count(*) n FROM ledger_members WHERE id=?").get(input.personId)
      ?.n,
  ).toBe(1);
  await repo.drafts!.complete(f.scope, input.operationId);
  expect(await repo.drafts!.read(f.scope)).toBeNull();
});
it("the UI adapter binds one authoring operation to its opening Account and existing Trip lineage", async () => {
  const f = await fixture();
  const scope = await captureAccountRequestContext(f.trip, f.readAccount);
  vi.mocked(requireAdoptedUserId).mockImplementation(f.readAccount);
  vi.mocked(readInitializedDatabase).mockResolvedValue(f.db as never);
  const { operationId, personId, displayName } = f.authored("同行人 林");
  const input = Object.freeze({ operationId, personId, displayName });
  const first = await saveAuthoredTripTraveler(scope, input);
  expect(await saveAuthoredTripTraveler(scope, input)).toEqual(first);
  expect(first.request).toMatchObject({ version: 1, tripCreateOperationId: f.create });
  expect(first.request.tripId).toBe(f.trip);
  expect(first.request.dataOwnership).toBe("CLOUD_SHARED_AUTHORED");
  expect(first.people.find((person) => person.personId === personId)).toMatchObject({
    displayName,
    localState: "LOCAL_PENDING",
  });
  const row = f.sql
    .prepare("SELECT owner_user_id,status,attempt_count FROM sync_operations WHERE id=?")
    .get(operationId);
  expect(row).toMatchObject({
    owner_user_id: f.account,
    status: "DEPENDENCY_BLOCKED",
    attempt_count: 0,
  });
  expect(
    f.sql.prepare("SELECT count(*) AS n FROM ledger_members WHERE id=?").get(personId),
  ).toMatchObject({ n: 1 });
});

it("offers the new Trip creator local Add and keeps the dependent original operation through a cold reopen", async () => {
  const f = await fixture();
  const scope = await captureAccountRequestContext(f.trip, f.readAccount);
  vi.mocked(requireAdoptedUserId).mockImplementation(f.readAccount);
  vi.mocked(readInitializedDatabase).mockResolvedValue(f.db as never);
  const setup = createTripPreparationSetupRepository(f.db, f.readAccount);
  expect((await setup.read(f.trip)).members).toMatchObject({
    state: "AVAILABLE", canAddTravelersOffline: true,
  });
  const { operationId, personId, displayName } = f.authored("Offline traveler");
  const input = { operationId, personId, displayName };
  const first = await saveLocalCreatorTripTraveler(scope, input);
  expect(first.request).toMatchObject({ version: 1, tripCreateOperationId: f.create });
  expect(createClient).not.toHaveBeenCalled();
  expect(refreshTrip).not.toHaveBeenCalled();
  expect(parentRead).not.toHaveBeenCalled();
  f.reopen();
  expect(await saveLocalCreatorTripTraveler(scope, input)).toEqual(first);
  expect(f.sql.prepare(
    "SELECT status,attempt_count,dependency_operation_id FROM sync_operations WHERE id=?"
  ).get(operationId)).toMatchObject({
    status: "DEPENDENCY_BLOCKED", attempt_count: 0, dependency_operation_id: f.create,
  });
  expect((await setup.read(f.trip)).members).toMatchObject({
    people: expect.arrayContaining([
      expect.objectContaining({ personId, displayName, localState: "LOCAL_PENDING" }),
    ]),
  });
  f.sql.prepare("UPDATE sync_operations SET status='FAILED' WHERE id=?").run(f.create);
  expect((await setup.read(f.trip)).members).not.toHaveProperty("canAddTravelersOffline");
  const second = f.authored("Never queued");
  await expect(saveLocalCreatorTripTraveler(scope, second)).rejects.toThrow("TRIP_PERSON_LOCAL_CREATOR_REQUIRED");
  expect(f.sql.prepare("SELECT id FROM sync_operations WHERE id=?").get(second.operationId)).toBeUndefined();
});

it("syncs the locally bound Owner’s first offline traveler after Trip acceptance and cold reopen", async () => {
  const f = await fixture();
  await f.trips.acceptCreate({
    actorAccountId: f.account,
    tripId: f.trip,
    operationId: f.create,
    ownerPersonId: randomUUID(),
    coreEpoch: randomUUID(),
    coreRevision: 1,
    coreAccessRevision: 1,
    name: "New authored Trip",
    destination: null,
    startDate: null,
    endDate: null,
    formatVersion: 2,
    destinations: [],
    metadataRevision: 0,
  });
  f.reopen();
  vi.mocked(requireAdoptedUserId).mockImplementation(f.readAccount);
  vi.mocked(readInitializedDatabase).mockResolvedValue(f.db as never);
  const setup = await createTripPreparationSetupRepository(f.db, f.readAccount)
    .read(f.trip, { refreshTravelerAuthority: true });
  expect(setup.members).toMatchObject({ state: "AVAILABLE", canAddTravelersOffline: true });
  const input = f.authored("Offline after acceptance");
  const saved = await saveLocalCreatorTripTraveler(setup.context, input);
  expect(saved.request).toMatchObject({
    operationId: input.operationId,
    version: 1,
    tripCreateOperationId: f.create,
  });
  expect(createClient).not.toHaveBeenCalled();
  expect(parentRead).not.toHaveBeenCalled();
  expect(refreshTrip).not.toHaveBeenCalled();
  expect(f.sql.prepare("SELECT dependency_operation_id,attempt_count FROM sync_operations WHERE id=?")
    .get(input.operationId)).toMatchObject({ dependency_operation_id: f.create, attempt_count: 0 });

  const originalPayload = f.sql.prepare("SELECT payload_json FROM sync_operations WHERE id=?")
    .get(input.operationId)?.payload_json;
  expect(JSON.parse(String(originalPayload))).toEqual(saved.request);
  f.reopen();
  if (saved.request.version !== 1) throw Error("EXPECTED_ORIGINAL_PERSON_V1_COMMAND");
  const receipt = f.accept(saved.request);
  const transport = {
    receipt: vi.fn().mockResolvedValueOnce(null).mockResolvedValue(receipt),
    create: vi.fn().mockResolvedValue(receipt),
  };
  const runPerson = vi.fn(async (target: { accountId: string; tripId: string; operationId: string }) => {
    const scope = await captureAccountRequestContext(target.tripId, f.readAccount);
    await f.repo.resume(scope, target.operationId);
    const queue = createSyncOperationRepository(f.db, f.readAccount, undefined, target);
    await createSyncEngine(
      queue,
      createPersonCloudSyncWorker(f.repo, transport, f.readAccount),
      undefined,
      (operation) => operation.id === target.operationId && operation.operationType === personCloudCreateKind,
    ).run("AUTHENTICATED_ONLINE");
  });
  const runP1 = vi.fn();
  const wake = createNormalTripSyncWake({
    database: f.db,
    account: f.readAccount,
    enabled: () => true,
    deferred: { materializeDeferredMetadata: vi.fn() },
    recoverP1Readback: vi.fn(),
    recoverTripReadback: vi.fn(),
    runCreate: vi.fn(),
    runMetadata: vi.fn(),
    runP1,
    runPerson,
    isManualItem: async () => false,
    participantsReady: async () => false,
  }, { accountId: f.account, newTripsFrom: "1970-01-01T00:00:00.000Z", manualOnly: true });
  expect(await wake("AUTHENTICATED_OFFLINE")).toMatchObject({ status: "closed", runnerCalls: 0 });
  expect(transport.receipt).not.toHaveBeenCalled();
  await wake("AUTHENTICATED_ONLINE");
  await wake("AUTHENTICATED_ONLINE");
  expect(runPerson).toHaveBeenCalledExactlyOnceWith({
    accountId: f.account, tripId: f.trip, operationId: input.operationId,
  });
  expect(runP1).not.toHaveBeenCalled();
  expect(transport.create).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ accountId: f.account, tripId: f.trip }), saved.request,
  );
  expect(transport.receipt).toHaveBeenCalledTimes(2);
  f.reopen();
  const operation = f.sql.prepare("SELECT status,payload_json FROM sync_operations WHERE id=?").get(input.operationId);
  expect(operation).toMatchObject({ status: "COMPLETED", payload_json: originalPayload });
  expect(f.sql.prepare("SELECT person_id FROM trip_person_cloud_create_receipts WHERE operation_id=?")
    .all(input.operationId)).toEqual([{ person_id: input.personId }]);
  expect(await f.personRepo.listTripPersons(f.trip)).toEqual(expect.arrayContaining([
    expect.objectContaining({ personId: input.personId, displayName: input.displayName, connection: "NOT_CONNECTED" }),
  ]));
});

it("withdraws local Add when the pending creator's Trip access is revoked", async () => {
  const f = await fixture();
  const scope = await captureAccountRequestContext(f.trip, f.readAccount);
  vi.mocked(requireAdoptedUserId).mockImplementation(f.readAccount);
  vi.mocked(readInitializedDatabase).mockResolvedValue(f.db as never);
  f.sql.prepare(
    "INSERT INTO trip_core_scopes(account_id,trip_id,refresh_generation,access_revision,revoked) VALUES(?,?,1,1,1)"
  ).run(f.account, f.trip);
  const setup = await createTripPreparationSetupRepository(f.db, f.readAccount).read(f.trip);
  expect(setup.members).not.toHaveProperty("canAddTravelersOffline");
  const input = f.authored();
  await expect(saveLocalCreatorTripTraveler(scope, input)).rejects.toThrow("PERSON_LOCAL_PARENT_REQUIRED");
  expect(f.sql.prepare("SELECT id FROM sync_operations WHERE id=?").get(input.operationId)).toBeUndefined();
});

it.each(["before-open", "during-open"] as const)(
  "the UI adapter rejects a changed Account %s without creating a Person",
  async (when) => {
    const f = await fixture();
    const scope = await captureAccountRequestContext(f.trip, f.readAccount);
    vi.mocked(requireAdoptedUserId).mockImplementation(f.readAccount);
    const { operationId, personId, displayName } = f.authored();
    if (when === "before-open") f.switchAccount();
    vi.mocked(readInitializedDatabase).mockImplementation(async () => {
      if (when === "during-open") f.switchAccount();
      return f.db as never;
    });
    await expect(
      saveAuthoredTripTraveler(scope, { operationId, personId, displayName }),
    ).rejects.toThrow();
    if (when === "before-open") expect(readInitializedDatabase).not.toHaveBeenCalled();
    expect(
      f.sql.prepare("SELECT count(*) AS n FROM ledger_members WHERE id=?").get(personId),
    ).toMatchObject({ n: 0 });
    expect(
      f.sql
        .prepare("SELECT count(*) AS n FROM sync_operations WHERE id=?")
        .get(operationId),
    ).toMatchObject({ n: 0 });
  },
);

it("new Create retains explicit Cloud Traveler operations atomically without changing Trip wire", async () => {
  const slots = [
    { personId: randomUUID(), operationId: randomUUID(), displayName: "Same name" },
    { personId: randomUUID(), operationId: randomUUID(), displayName: "Same name" },
  ];
  const f = await fixture(slots);
  const create = f.sql
    .prepare("SELECT payload_json FROM sync_operations WHERE id=?")
    .get(f.create) as { payload_json: string };
  expect(JSON.parse(create.payload_json)).not.toHaveProperty("cloudTravelers");
  expect(JSON.parse(create.payload_json)).not.toHaveProperty("travelers");
  expect(
    f.sql
      .prepare("SELECT count(*) AS n FROM sync_operations WHERE operation_type=?")
      .get(personCloudCreateKind),
  ).toMatchObject({ n: 2 });
  expect(
    (await f.personRepo.listTripPersons(f.trip))
      .filter((p) => slots.some((s) => s.personId === p.personId))
      .every((p) => p.localState === "LOCAL_PENDING"),
  ).toBe(true);
});
it("never translates old private names; same display names retain distinct identity", async () => {
  const f = await fixture();
  const legacy = {
    operationId: randomUUID(),
    personId: randomUUID(),
    displayName: "Same name",
  };
  await createLocalTripPersonRepository(f.db, f.readAccount).initialize(f.trip, [legacy]);
  const a = await f.repo.createAuthored(f.authored()),
    b = await f.repo.createAuthored(f.authored());
  expect(a.personId).not.toBe(b.personId);
  expect(
    f.sql
      .prepare("SELECT operation_type FROM sync_operations WHERE id=?")
      .get(legacy.operationId),
  ).toMatchObject({ operation_type: "TRIP_PERSON_CREATE" });
  expect(
    f.sql
      .prepare("SELECT count(*) AS n FROM sync_operations WHERE operation_type=?")
      .get(personCloudCreateKind),
  ).toMatchObject({ n: 2 });
});
it("exact authoring replay preserves IDs and rejects reused operation or Person identity", async () => {
  const f = await fixture(),
    input = f.authored();
  expect(await f.repo.createAuthored(input)).toEqual(await f.repo.createAuthored(input));
  await expect(f.repo.createAuthored({ ...input, displayName: "Other" })).rejects.toThrow(
    "PERSON_OPERATION_COLLISION",
  );
  await expect(
    f.repo.createAuthored({ ...input, operationId: randomUUID() }),
  ).rejects.toThrow("PERSON_ID_COLLISION");
});
it("waits Create then accepts only independent matching readback, restoring durable receipt after cold reopen", async () => {
  const f = await fixture(),
    request = await f.repo.createAuthored(f.authored());
  const scope = await captureAccountRequestContext(f.trip, f.readAccount);
  await f.repo.resume(scope, request.operationId);
  expect(
    f.sql
      .prepare("SELECT status FROM sync_operations WHERE id=?")
      .get(request.operationId),
  ).toMatchObject({ status: "DEPENDENCY_BLOCKED" });
  f.sql.prepare("UPDATE sync_operations SET status='COMPLETED' WHERE id=?").run(f.create);
  await f.repo.resume(scope, request.operationId);
  const receipt = f.accept(request);
  const transport = {
    receipt: vi.fn().mockResolvedValueOnce(null).mockResolvedValue(receipt),
    create: vi.fn().mockResolvedValue(receipt),
  };
  const queue = createSyncOperationRepository(f.db, f.readAccount, undefined, {
    accountId: f.account,
    tripId: f.trip,
    operationId: request.operationId,
  });
  await createSyncEngine(
    queue,
    createPersonCloudSyncWorker(f.repo, transport, f.readAccount),
    undefined,
    (op) => op.operationType === personCloudCreateKind,
  ).run("AUTHENTICATED_ONLINE");
  expect(transport.create).toHaveBeenCalledTimes(1);
  expect(transport.receipt).toHaveBeenCalledTimes(2);
  f.reopen();
  expect(
    f.sql
      .prepare("SELECT status FROM sync_operations WHERE id=?")
      .get(request.operationId),
  ).toMatchObject({ status: "COMPLETED" });
  expect(
    (await f.personRepo.listTripPersons(f.trip)).find(
      (p) => p.personId === request.personId,
    ),
  ).toMatchObject({
    displayName: request.displayName,
    participation: { isParticipating: true, revision: 0 },
  });
  const roster = await readLocalTripPersonRosterWithinTransaction(
    f.db,
    scope,
    f.readAccount,
    f.create,
  );
  expect(roster.some((p) => p.personId === request.personId)).toBe(true);
});
it("does not dispatch an Organizer Person create when its original receipt GET is forbidden", async () => {
  const f = await serverParentFixture();
  createClient.mockReturnValue({ get: rosterRead });
  vi.mocked(requireAdoptedUserId).mockImplementation(f.readAccount);
  vi.mocked(readInitializedDatabase).mockResolvedValue(f.db as never);
  rosterRead.mockResolvedValueOnce({
    actorAccountId: f.account, tripId: f.trip, complete: true, existingPersonV2: true,
    people: [{ personId: f.parent.ownerPersonId, role: "ORGANIZER", participationActive: true }],
  });
  const saved = await saveServerParentTripTraveler(
    f.scope, f.authored(), () => readServerParentPeopleContext(f.scope),
  );
  expect(saved.request.version).toBe(2);
  const operationId = saved.request.operationId;
  const get = vi.fn().mockRejectedValue(
    new ApiClientError("Forbidden", "http", 403, "PERSON_CREATE_FORBIDDEN"),
  );
  const post = vi.fn();
  createClient.mockReturnValue({ get, post });
  const queue = createSyncOperationRepository(f.db, f.readAccount, undefined, {
    accountId: f.account, tripId: f.trip, operationId,
  });
  const transport = createPersonCloudTransport(f.readAccount, () => true);
  await createSyncEngine(queue, createPersonCloudSyncWorker(f.repo, transport, f.readAccount),
    undefined, (op) => op.operationType === personCloudCreateKind).run("AUTHENTICATED_ONLINE");
  expect(get).toHaveBeenCalledExactlyOnceWith(
    `/v2/trips/${f.trip}/person-create-operations/${operationId}`, expect.anything(),
  );
  expect(post).not.toHaveBeenCalled();
  expect(f.sql.prepare("SELECT 1 FROM trip_person_cloud_create_receipts WHERE operation_id=?")
    .get(operationId)).toBeUndefined();
  const retained = f.sql.prepare("SELECT payload_json FROM sync_operations WHERE id=?")
    .get(operationId) as { payload_json: string };
  expect(JSON.parse(retained.payload_json)).toEqual(saved.request);
});

it.each([
  { outcome: "one unavailable read", expectedReads: 3, completed: true },
  { outcome: "two unavailable reads", expectedReads: 3, completed: false },
  { outcome: "access denied", expectedReads: 2, completed: false },
  { outcome: "different acknowledgement", expectedReads: 1, completed: false },
])("bounds original receipt confirmation after a POST acknowledgement: $outcome", async (test) => {
  const f = await fixture();
  const request = await f.repo.createAuthored(f.authored());
  const scope = await captureAccountRequestContext(f.trip, f.readAccount);
  f.sql.prepare("UPDATE sync_operations SET status='COMPLETED' WHERE id=?").run(f.create);
  await f.repo.resume(scope, request.operationId);

  const receipt = f.accept(request);
  const unavailable = new ApiClientError("Unavailable", "http", 503, "PERSON_CREATE_UNAVAILABLE");
  const read = vi.fn().mockResolvedValueOnce(null).mockResolvedValue(receipt);
  if (test.outcome === "access denied") {
    read.mockRejectedValueOnce(new ApiClientError("Forbidden", "http", 403, "PERSON_CREATE_FORBIDDEN"));
  } else {
    read.mockRejectedValueOnce(unavailable);
  }
  if (test.outcome === "two unavailable reads") read.mockRejectedValueOnce(unavailable);
  const create = vi.fn().mockResolvedValue(test.outcome === "different acknowledgement"
    ? { ...receipt, actorAccountId: randomUUID() }
    : receipt);
  const queue = createSyncOperationRepository(f.db, f.readAccount, undefined, {
    accountId: f.account, tripId: f.trip, operationId: request.operationId,
  });
  const engine = createSyncEngine(
    queue,
    createPersonCloudSyncWorker(f.repo, { receipt: read, create }, f.readAccount),
    undefined,
    (op) => op.operationType === personCloudCreateKind,
  );

  await engine.run("AUTHENTICATED_ONLINE");

  expect(create).toHaveBeenCalledExactlyOnceWith(scope, request);
  expect(read.mock.calls).toEqual(Array.from({ length: test.expectedReads }, () => [scope, request.operationId]));
  f.reopen();
  expect(f.sql.prepare("SELECT status FROM sync_operations WHERE id=?").get(request.operationId))
    .toMatchObject({ status: test.completed ? "COMPLETED" : "RETRYABLE" });
  expect(f.sql.prepare("SELECT count(*) AS n FROM trip_person_cloud_create_receipts").get())
    .toMatchObject({ n: test.completed ? 1 : 0 });
});

it.each(["POST", "readback"])("recovers the original Person with one read after a lost %s response", async (lost) => {
  const f = await fixture(),
    request = await f.repo.createAuthored(f.authored()),
    scope = await captureAccountRequestContext(f.trip, f.readAccount);
  f.sql.prepare("UPDATE sync_operations SET status='COMPLETED' WHERE id=?").run(f.create);
  await f.repo.resume(scope, request.operationId);
  const receipt = f.accept(request);
  const read = vi.fn().mockResolvedValueOnce(null);
  const create = vi.fn().mockResolvedValue(receipt);
  if (lost === "POST") create.mockRejectedValueOnce(Error("UNKNOWN"));
  else read.mockRejectedValueOnce(Error("UNKNOWN"));
  read.mockResolvedValueOnce(receipt).mockRejectedValue(Error("Extra receipt read failed"));
  const transport = { receipt: read, create };
  const worker = createPersonCloudSyncWorker(f.repo, transport, f.readAccount),
    queue = createSyncOperationRepository(f.db, f.readAccount, undefined, {
      accountId: f.account,
      tripId: f.trip,
      operationId: request.operationId,
    });
  const engine = createSyncEngine(
    queue,
    worker,
    () => new Date(0).toISOString(),
    (op) => op.operationType === personCloudCreateKind,
  );
  await engine.run("AUTHENTICATED_ONLINE");
  expect(
    f.sql.prepare("SELECT count(*) AS n FROM trip_person_cloud_create_receipts").get(),
  ).toMatchObject({ n: 0 });
  read.mockClear();
  f.reopen();
  await engine.run("AUTHENTICATED_ONLINE");
  expect(read).toHaveBeenCalledExactlyOnceWith(scope, request.operationId);
  expect(create).toHaveBeenCalledExactlyOnceWith(scope, request);
  expect(
    f.sql.prepare("SELECT count(*) AS n FROM trip_person_cloud_create_receipts").get(),
  ).toMatchObject({ n: 1 });
  expect(f.sql.prepare("SELECT status FROM sync_operations WHERE id=?").get(request.operationId))
    .toMatchObject({ status: "COMPLETED" });
});
it("readback mismatch and Account ABA never promote a local Person", async () => {
  const f = await fixture(),
    request = await f.repo.createAuthored(f.authored()),
    scope = await captureAccountRequestContext(f.trip, f.readAccount);
  const receipt = f.accept(request);
  await expect(
    f.repo.accept({ ...receipt, actorAccountId: randomUUID() }, scope),
  ).rejects.toThrow("PERSON_RECEIPT_CONTEXT");
  f.switchAccount();
  await expect(f.repo.accept(receipt, scope)).rejects.toThrow();
  expect(
    f.sql.prepare("SELECT status FROM ledger_members WHERE id=?").get(request.personId),
  ).toMatchObject({ status: "local" });
});
it("Account generation change rolls back both current authoring row and queue", async () => {
  const f = await fixture(),
    input = f.authored();
  f.failNextMemberWrite();
  await expect(f.repo.createAuthored(input)).rejects.toThrow();
  expect(
    f.sql.prepare("SELECT id FROM ledger_members WHERE id=?").get(input.personId),
  ).toBeUndefined();
  expect(
    f.sql.prepare("SELECT id FROM sync_operations WHERE id=?").get(input.operationId),
  ).toBeUndefined();
});
it("mixed old/private and new/shared origin refuses the whole new Trip save", async () => {
  const f = await fixture(),
    trip = randomUUID(),
    operationId = randomUUID(),
    slot = {
      personId: randomUUID(),
      operationId: randomUUID(),
      displayName: "Current action",
    };
  await expect(
    f.trips.createTrip({
      tripId: trip,
      operationId,
      name: "Must not partially save",
      syncFormatVersion: 2,
      destinations: [],
      travelers: [slot],
      cloudTravelers: { dataOwnership: "CLOUD_SHARED_AUTHORED", slots: [slot] },
    }),
  ).rejects.toThrow("PERSON_OWNERSHIP_AMBIGUOUS");
  expect(
    f.sql.prepare("SELECT id FROM local_trip_containers WHERE id=?").get(trip),
  ).toBeUndefined();
});
it("a changed local name prevents receipt installation rather than falsely qualifying a Person", async () => {
  const f = await fixture(),
    request = await f.repo.createAuthored(f.authored()),
    scope = await captureAccountRequestContext(f.trip, f.readAccount);
  f.sql
    .prepare("UPDATE ledger_members SET display_name='newer local value' WHERE id=?")
    .run(request.personId);
  await expect(f.repo.accept(f.accept(request), scope)).rejects.toThrow(
    "PERSON_LOCAL_READBACK_CONFLICT",
  );
  expect(
    f.sql.prepare("SELECT count(*) AS n FROM trip_person_cloud_create_receipts").get(),
  ).toMatchObject({ n: 0 });
});
it("explicit local confirmation preserves identity, original intent and receipt-first recovery", async () => {
  const f = await fixture();
  const slot = {
    operationId: randomUUID(),
    personId: randomUUID(),
    displayName: "Confirmed traveler",
  };
  await createLocalTripPersonRepository(f.db, f.readAccount).initialize(f.trip, [slot]);
  for (let i = 0; i < 2; i++)
    await f.trips.addItem(f.trip, {
      operationId: randomUUID(),
      itemId: randomUUID(),
      family: "P1",
      title: `Preserved ${i}`,
      startDate: "2026-10-29",
    });
  const beforeItems = f.sql
    .prepare("SELECT * FROM trip_core_pending_intents ORDER BY operation_id")
    .all();
  const original = f.sql
    .prepare("SELECT payload_json FROM sync_operations WHERE id=?")
    .get(slot.operationId) as { payload_json: string };
  const input = {
    tripId: f.trip,
    localOperationId: slot.operationId,
    operationId: randomUUID(),
    confirmedDisplayNameSha256: createHash("sha256")
      .update(slot.displayName)
      .digest("hex"),
    dataOwnership: "CLOUD_SHARED_AUTHORED" as const,
  };
  const request = await f.repo.confirmLocalShared(input);
  expect(request.personId).toBe(slot.personId);
  expect(await f.repo.confirmLocalShared(input)).toEqual(request);
  expect(
    f.sql
      .prepare(
        "SELECT payload_json,status,last_error_code,attempt_count FROM sync_operations WHERE id=?",
      )
      .get(slot.operationId),
  ).toMatchObject({
    ...original,
    status: "COMPLETED",
    last_error_code: "PERSON_SHARED_CONFIRMED",
    attempt_count: 0,
  });
  const scope = await captureAccountRequestContext(f.trip, f.readAccount);
  expect(
    (
      await readLocalTripPersonRosterWithinTransaction(
        f.db,
        scope,
        f.readAccount,
        f.create,
      )
    ).filter((p) => p.personId === slot.personId),
  ).toHaveLength(1);
  expect(
    (await f.personRepo.listTripPersons(f.trip)).find((p) => p.personId === slot.personId)
      ?.localState,
  ).toBe("LOCAL_PENDING");
  f.reopen();
  expect(await f.repo.confirmLocalShared(input)).toEqual(request);
  f.sql.prepare("UPDATE sync_operations SET status='COMPLETED' WHERE id=?").run(f.create);
  await f.repo.resume(scope, request.operationId);
  const receipt = f.accept(request);
  const transport = {
    receipt: vi.fn().mockResolvedValueOnce(null).mockResolvedValue(receipt),
    create: vi.fn().mockResolvedValue(receipt),
  };
  await createSyncEngine(
    createSyncOperationRepository(f.db, f.readAccount, undefined, {
      accountId: f.account,
      tripId: f.trip,
      operationId: request.operationId,
    }),
    createPersonCloudSyncWorker(f.repo, transport, f.readAccount),
    undefined,
    (op) => op.operationType === personCloudCreateKind,
  ).run("AUTHENTICATED_ONLINE");
  expect(await f.repo.confirmLocalShared(input)).toEqual(request);
  await expect(
    f.repo.confirmLocalShared({ ...input, operationId: randomUUID() }),
  ).rejects.toThrow();
  expect(
    f.sql.prepare("SELECT * FROM trip_core_pending_intents ORDER BY operation_id").all(),
  ).toEqual(beforeItems);
  expect(transport.create).toHaveBeenCalledTimes(1);
  expect(transport.receipt).toHaveBeenCalledTimes(2);
  f.reopen();
  expect(
    (await f.personRepo.listTripPersons(f.trip)).find(
      (p) => p.personId === slot.personId,
    ),
  ).toMatchObject({ participation: { isParticipating: true, revision: 0 } });
  expect(
    f.sql
      .prepare("SELECT count(*) AS n FROM ledger_members WHERE id=?")
      .get(slot.personId),
  ).toMatchObject({ n: 1 });
});
it.each(["name", "attempted", "claimed", "modified", "foreign", "collision"])(
  "refuses unsafe local confirmation %s without partial conversion",
  async (kind) => {
    const f = await fixture();
    const slot = {
      operationId: randomUUID(),
      personId: randomUUID(),
      displayName: "Private traveler",
    };
    await createLocalTripPersonRepository(f.db, f.readAccount).initialize(f.trip, [slot]);
    const input = {
      tripId: f.trip,
      localOperationId: slot.operationId,
      operationId: randomUUID(),
      confirmedDisplayNameSha256: createHash("sha256")
        .update(slot.displayName)
        .digest("hex"),
      dataOwnership: "CLOUD_SHARED_AUTHORED" as const,
    };
    if (kind === "name") input.confirmedDisplayNameSha256 = "0".repeat(64);
    if (kind === "attempted")
      f.sql
        .prepare("UPDATE sync_operations SET attempt_count=1 WHERE id=?")
        .run(slot.operationId);
    if (kind === "claimed")
      f.sql
        .prepare("UPDATE sync_operations SET claim_owner='other' WHERE id=?")
        .run(slot.operationId);
    if (kind === "modified")
      f.sql
        .prepare("UPDATE ledger_members SET display_name='newer' WHERE id=?")
        .run(slot.personId);
    if (kind === "collision") input.operationId = f.create;
    if (kind === "foreign") f.switchAccount();
    await expect(f.repo.confirmLocalShared(input)).rejects.toThrow();
    expect(
      f.sql
        .prepare("SELECT status FROM sync_operations WHERE id=?")
        .get(slot.operationId),
    ).toMatchObject({ status: "DEPENDENCY_BLOCKED" });
    expect(
      f.sql
        .prepare("SELECT count(*) AS n FROM sync_operations WHERE operation_type=?")
        .get(personCloudCreateKind),
    ).toMatchObject({ n: 0 });
  },
);

it.each(["archive", "insert", "aba"] as const)(
  "confirmation %s fault rolls back both old archive and new Cloud intent",
  async (at) => {
    const f = await fixture();
    const slot = {
      operationId: randomUUID(),
      personId: randomUUID(),
      displayName: "Confirmed traveler",
    };
    await createLocalTripPersonRepository(f.db, f.readAccount).initialize(f.trip, [slot]);
    const before = f.sql
      .prepare("SELECT * FROM sync_operations WHERE id=?")
      .get(slot.operationId);
    f.failConfirmation(at);
    await expect(
      f.repo.confirmLocalShared({
        tripId: f.trip,
        localOperationId: slot.operationId,
        operationId: randomUUID(),
        confirmedDisplayNameSha256: createHash("sha256")
          .update(slot.displayName)
          .digest("hex"),
        dataOwnership: "CLOUD_SHARED_AUTHORED",
      }),
    ).rejects.toThrow();
    expect(
      f.sql.prepare("SELECT * FROM sync_operations WHERE id=?").get(slot.operationId),
    ).toEqual(before);
    expect(
      f.sql
        .prepare("SELECT count(*) AS n FROM sync_operations WHERE operation_type=?")
        .get(personCloudCreateKind),
    ).toMatchObject({ n: 0 });
  },
);

it("snapshots explicit confirmation before awaiting the Account apply gate", async () => {
  const f = await fixture();
  const a = {
      operationId: randomUUID(),
      personId: randomUUID(),
      displayName: "Confirmed A",
    },
    b = {
      operationId: randomUUID(),
      personId: randomUUID(),
      displayName: "Unconfirmed B",
    };
  await createLocalTripPersonRepository(f.db, f.readAccount).initialize(f.trip, [a, b]);
  const beforeB = f.sql
    .prepare("SELECT * FROM sync_operations WHERE id=?")
    .get(b.operationId);
  const originalOperationId = randomUUID();
  const input = {
    tripId: f.trip,
    localOperationId: a.operationId,
    operationId: originalOperationId,
    confirmedDisplayNameSha256: createHash("sha256").update(a.displayName).digest("hex"),
    dataOwnership: "CLOUD_SHARED_AUTHORED" as const,
  };
  let release!: () => void, entered!: () => void;
  const ready = new Promise<void>((r) => {
    entered = r;
  });
  const gate = withAccountApplyGate(async () => {
    entered();
    await new Promise<void>((r) => {
      release = r;
    });
  });
  await ready;
  const pending = f.repo.confirmLocalShared(input);
  input.localOperationId = b.operationId;
  input.operationId = randomUUID();
  input.confirmedDisplayNameSha256 = createHash("sha256")
    .update(b.displayName)
    .digest("hex");
  release();
  await gate;
  const result = await pending;
  expect(result.personId).toBe(a.personId);
  expect(result.operationId).toBe(originalOperationId);
  expect(
    f.sql.prepare("SELECT * FROM sync_operations WHERE id=?").get(b.operationId),
  ).toEqual(beforeB);
  expect(
    f.sql
      .prepare(
        "SELECT count(*) AS n FROM sync_operations WHERE entity_id=? AND operation_type=?",
      )
      .get(b.personId, personCloudCreateKind),
  ).toMatchObject({ n: 0 });
});

// Reuse the real server-parent/Core/SQLite fixture; no second provenance fixture.

it("reopens the authorized server parent offline and queues the original Metadata CAS and receipt", async () => {
  const f = await serverParentFixture();
  const repo = createTripMetadataRepository(
    f.db,
    f.readAccount,
    () => "2026-11-14T00:00:00Z",
  );
  const metadata = {
    name: f.parent.name,
    destination: null,
    destinations: [],
    startDate: null,
    endDate: null,
  };
  await repo.retainMetadataSnapshot(
    {
      formatVersion: 3,
      actorAccountId: f.account,
      tripId: f.trip,
      metadataRevision: 0,
      metadata,
    },
    randomUUID(),
    f.parent,
  );
  const request = {
    formatVersion: 3 as const,
    operationId: randomUUID(),
    tripId: f.trip,
    expectedMetadataRevision: 0,
    before: metadata,
    after: {
      ...metadata,
      name: "Adopted edited",
      destinations: [{ destinationId: randomUUID(), displayLabel: "Nelson", source: "MANUAL" as const }],
    },
  };
  f.reopen();
  vi.mocked(requireAdoptedUserId).mockImplementation(f.readAccount);
  vi.mocked(readInitializedDatabase).mockResolvedValue(f.db as never);
  parentRead.mockRejectedValue(Error("offline"));
  const discovery = createTripDiscoveryRepository(f.db, f.readAccount);
  const staleSummary = {
    id: f.trip, name: f.parent.name, destination: null, startDate: null, endDate: null, createdAt: null,
  };
  await discovery.replaceSnapshot(f.scope, [staleSummary]);
  expect((await readServerParentMetadataEditBase(f.scope, true)).snapshot.metadata).toEqual(metadata);
  await saveServerParentTripMetadata(f.scope, request);
  await saveServerParentTripMetadata(f.scope, request);
  expect(parentRead).not.toHaveBeenCalled();
  expect(ensureActor).not.toHaveBeenCalled();
  expect(
    f.sql
      .prepare("SELECT COUNT(*) AS n FROM sync_operations WHERE id=?")
      .get(request.operationId)!.n,
  ).toBe(1);
  expect(f.sql.prepare("SELECT COUNT(*) AS n FROM local_trip_containers").get()!.n).toBe(
    0,
  );
  expect((await discovery.readMerged(f.trip)).trips[0]).toMatchObject(request.after);
  expect((await discovery.readMerged()).trips[0]).toMatchObject({
    name: staleSummary.name, destinations: request.after.destinations,
  });
  const newerDiscovery = {
    ...staleSummary,
    name: "Shared revision 2",
    destinations: [{ destinationId: randomUUID(), displayLabel: "Blenheim", source: "MANUAL" as const }],
    metadataRevision: 2,
  };
  await discovery.replaceSnapshot(f.scope, [newerDiscovery]);
  expect((await discovery.readMerged(f.trip)).trips[0]).toMatchObject(request.after);
  expect((await discovery.readMerged()).trips[0]).toMatchObject({
    name: newerDiscovery.name, destinations: request.after.destinations,
  });
  f.reopen();
  await discovery.replaceSnapshot(f.scope, [{ ...staleSummary, destination: "Other destination" }]);
  expect((await discovery.readMerged()).trips[0]).toMatchObject({ destination: "Other destination" });
  expect((await discovery.readMerged()).trips[0]?.destinations).toBeUndefined();
  await discovery.replaceSnapshot(f.scope, [{ ...staleSummary, name: "New discovery name" }]);
  expect((await discovery.readMerged()).trips[0]).toMatchObject({
    name: "New discovery name", destinations: request.after.destinations,
  });
  f.sql.prepare("UPDATE sync_operations SET status='CONFLICT' WHERE id=?").run(request.operationId);
  expect((await discovery.readMerged(f.trip)).trips[0]?.destinations).toEqual([]);
  await discovery.replaceSnapshot(f.scope, [newerDiscovery]);
  expect((await discovery.readMerged(f.trip)).trips[0]).toMatchObject(newerDiscovery);
  await discovery.replaceSnapshot(f.scope, [{ ...staleSummary, name: "New discovery name" }]);
  f.sql.prepare("UPDATE sync_operations SET status='DEPENDENCY_BLOCKED' WHERE id=?").run(request.operationId);
  expect(await readServerParentMetadataEditBase(f.scope, true)).toMatchObject({
    snapshot: { metadataRevision: 0, metadata }, editMetadata: request.after, pendingOperationIds: [request.operationId],
  });
  await repo.acceptMetadataUpdate({
    ...request,
    actorAccountId: f.account,
    resultMetadataRevision: 1,
  });
  expect((await repo.readMetadataEditBase(f.trip)).confirmed?.metadata.name).toBe(
    "Adopted edited",
  );
  expect((await discovery.readMerged()).trips[0]).toMatchObject({
    name: "New discovery name", destinations: request.after.destinations,
  });
  await discovery.replaceSnapshot(f.scope, [newerDiscovery]);
  expect((await discovery.readMerged(f.trip)).trips[0]).toMatchObject(newerDiscovery);
  expect((await discovery.readMerged()).trips[0]).toMatchObject(newerDiscovery);
  const rename = {
    ...request,
    operationId: randomUUID(),
    expectedMetadataRevision: 1,
    before: request.after,
    after: { ...request.after, name: "Pending title only" },
  };
  await saveServerParentTripMetadata(f.scope, rename);
  expect((await discovery.readMerged(f.trip)).trips[0]).toMatchObject({
    ...newerDiscovery, name: rename.after.name,
  });
  expect((await discovery.readMerged()).trips[0]).toMatchObject(newerDiscovery);
  f.sql.prepare("UPDATE trip_core_scopes SET revoked=1 WHERE account_id=? AND trip_id=?").run(f.account, f.trip);
  expect((await discovery.readMerged()).trips[0]?.destinations).toBeUndefined();
  expect(
    f.sql
      .prepare("SELECT status FROM sync_operations WHERE id=?")
      .get(request.operationId)!.status,
  ).toBe("COMPLETED");
});

it("refuses retained offline Trip metadata after access loss without calling the network", async () => {
  const f = await serverParentFixture();
  const repo = createTripMetadataRepository(f.db, f.readAccount, () => "2026-11-14T00:00:00Z");
  const before = {
    name: f.parent.name, destination: null, destinations: [], startDate: null, endDate: null,
  };
  await repo.retainMetadataSnapshot({
    formatVersion: 3, actorAccountId: f.account, tripId: f.trip, metadataRevision: 0, metadata: before,
  }, randomUUID(), f.parent);
  f.sql.prepare("UPDATE trip_core_scopes SET revoked=1 WHERE account_id=? AND trip_id=?").run(f.account, f.trip);
  vi.mocked(requireAdoptedUserId).mockImplementation(f.readAccount);
  vi.mocked(readInitializedDatabase).mockResolvedValue(f.db as never);
  await expect(readServerParentMetadataEditBase(f.scope, true)).rejects.toThrow("CORE_ACCESS_REVOKED");
  await expect(saveServerParentTripMetadata(f.scope, {
    formatVersion: 3, operationId: randomUUID(), tripId: f.trip,
    expectedMetadataRevision: 0, before, after: { ...before, name: "Denied" },
  })).rejects.toThrow("CORE_ACCESS_REVOKED");
  expect(parentRead).not.toHaveBeenCalled();
  expect(f.sql.prepare("SELECT count(*) AS n FROM sync_operations WHERE operation_type='UPDATE_TRIP_METADATA'").get()!.n).toBe(0);
});

it("does not accept a server-parent snapshot from another Account or revoked Core scope", async () => {
  const f = await serverParentFixture();
  const repo = createTripMetadataRepository(
    f.db,
    f.readAccount,
    () => "2026-11-14T00:00:00Z",
  );
  const snapshot = {
    formatVersion: 3 as const,
    actorAccountId: f.account,
    tripId: f.trip,
    metadataRevision: 0,
    metadata: {
      name: f.parent.name,
      destination: null,
      destinations: [],
      startDate: null,
      endDate: null,
    },
  };
  await expect(
    repo.retainMetadataSnapshot(snapshot, randomUUID(), {
      ...f.parent,
      actorAccountId: randomUUID(),
    }),
  ).rejects.toThrow();
  f.sql
    .prepare("UPDATE trip_core_scopes SET revoked=1 WHERE account_id=? AND trip_id=?")
    .run(f.account, f.trip);
  await expect(
    repo.retainMetadataSnapshot(snapshot, randomUUID(), f.parent),
  ).rejects.toThrow();
  expect(
    f.sql.prepare("SELECT COUNT(*) AS n FROM local_trip_metadata_confirmations").get()!.n,
  ).toBe(0);
});

it("rejects unconfirmed server-parent CAS and changed Account without creating local lineage", async () => {
  const f = await serverParentFixture();
  const repo = createTripMetadataRepository(
    f.db,
    f.readAccount,
    () => "2026-11-14T00:00:00Z",
  );
  const metadata = {
    name: f.parent.name,
    destination: null,
    destinations: [],
    startDate: null,
    endDate: null,
  };
  const request = {
    formatVersion: 3 as const,
    operationId: randomUUID(),
    tripId: f.trip,
    expectedMetadataRevision: 0,
    before: metadata,
    after: { ...metadata, name: "Must not save" },
  };
  await expect(
    repo.updateMetadata(request, undefined, undefined, f.parent),
  ).rejects.toThrow("TRIP_METADATA_CONFIRMED_BASE_REQUIRED");
  f.switchAccount();
  await expect(
    repo.updateMetadata(request, undefined, undefined, f.parent),
  ).rejects.toThrow();
  expect(
    f.sql
      .prepare("SELECT COUNT(*) AS n FROM sync_operations WHERE id=?")
      .get(request.operationId)!.n,
  ).toBe(0);
});

it("freezes the original server-parent Metadata operation before the asynchronous account check", async () => {
  const f = await serverParentFixture();
  const repo = createTripMetadataRepository(
    f.db,
    f.readAccount,
    () => "2026-11-14T00:00:00Z",
  );
  const metadata = {
    name: f.parent.name,
    destination: null,
    destinations: [],
    startDate: null,
    endDate: null,
  };
  await repo.retainMetadataSnapshot(
    {
      formatVersion: 3,
      actorAccountId: f.account,
      tripId: f.trip,
      metadataRevision: 0,
      metadata,
    },
    randomUUID(),
    f.parent,
  );
  vi.mocked(requireAdoptedUserId).mockImplementation(f.readAccount);
  vi.mocked(readInitializedDatabase).mockResolvedValue(f.db as never);
  let release!: (value: string) => void, started!: () => void;
  const requested = new Promise<void>((resolve) => {
    started = resolve;
  });
  vi.mocked(requireAdoptedUserId).mockImplementationOnce(() => {
    started();
    return new Promise((resolve) => {
      release = resolve;
    });
  });
  const operationId = randomUUID();
  const request = {
    formatVersion: 3 as const,
    operationId,
    tripId: f.trip,
    expectedMetadataRevision: 0,
    before: metadata,
    after: { ...metadata, name: "Original submitted edit" },
  };
  const task = saveServerParentTripMetadata(f.scope, request);
  await requested;
  request.operationId = randomUUID();
  request.after.name = "Mutated during wait";
  release(f.account);
  await task;
  const stored = f.sql
    .prepare(
      "SELECT id,payload_json FROM sync_operations WHERE operation_type='UPDATE_TRIP_METADATA'",
    )
    .all();
  expect(stored).toHaveLength(1);
  expect(stored[0].id).toBe(operationId);
  expect(JSON.parse(stored[0].payload_json as string).after.name).toBe(
    "Original submitted edit",
  );
});

it("keeps a queued Person off the network after confirmed Trip access loss", async () => {
  const f = await serverParentFixture();
  vi.mocked(requireAdoptedUserId).mockImplementation(f.readAccount);
  vi.mocked(readInitializedDatabase).mockResolvedValue(f.db as never);
  createClient.mockReturnValue({ get: rosterRead });
  rosterRead.mockResolvedValue({
    actorAccountId: f.account, tripId: f.trip, complete: true, existingPersonV2: true,
    people: [{ personId: f.parent.ownerPersonId, role: "OWNER", participationActive: true }],
  });
  const original = await saveAuthoredTripTraveler(f.scope, f.authored("Saved locally first"));
  await f.core.revoke(f.scope, 2);
  const result = vi.fn().mockResolvedValue(null);
  const create = vi.fn().mockRejectedValue(new ApiClientError("Denied", "http", 403, "PERSON_CREATE_FORBIDDEN"));
  const noop = vi.fn().mockResolvedValue(undefined);
  const runPerson = vi.fn(async (target: { accountId: string; tripId: string; operationId: string }) => {
    if (!(await f.repo.resume(f.scope, target.operationId))) return;
    const queue = createSyncOperationRepository(f.db, f.readAccount, undefined, target);
    return createSyncEngine(queue, createPersonCloudSyncWorker(f.repo, { receipt: result, create }, f.readAccount),
      undefined, (op) => op.operationType === personCloudCreateKind).run("AUTHENTICATED_ONLINE");
  });
  const before = f.sql.prepare("SELECT * FROM sync_operations WHERE id=?").get(original.request.operationId);
  await createNormalTripSyncWake({
    database: f.db, account: f.readAccount, enabled: () => true,
    deferred: { materializeDeferredMetadata: noop },
    recoverP1Readback: noop, recoverTripReadback: noop,
    runCreate: noop, runMetadata: noop, runP1: noop, runPerson,
    isManualItem: vi.fn().mockResolvedValue(false), participantsReady: vi.fn().mockResolvedValue(false),
  }, { accountId: f.account, newTripsFrom: "2026-10-24T00:00:00.000Z" })("AUTHENTICATED_ONLINE");
  expect({
    runner: runPerson.mock.calls.length, receiptGets: result.mock.calls.length, createPosts: create.mock.calls.length,
  }).toEqual({ runner: 0, receiptGets: 0, createPosts: 0 });
  expect(f.sql.prepare("SELECT * FROM sync_operations WHERE id=?").get(original.request.operationId)).toEqual(before);
});

it("retains twelve independent offline additions and reconciles a lost original response after cold reopen", async () => {
  const f = await serverParentFixture();
  createClient.mockReturnValue({ get: rosterRead });
  rosterRead.mockResolvedValue({
    actorAccountId: f.account, tripId: f.trip, complete: true, existingPersonV2: true, additivePersonV3: true,
    people: [{ personId: f.parent.ownerPersonId, role: "OWNER", participationActive: true }],
  });
  const proof = await readExistingTravelerAuthority(f.db, f.scope, f.readAccount, { preferAdditive: true });
  expect(proof).toMatchObject({ additive: true });
  const inputs = Array.from({ length: 12 }, (_, index) => f.authored(`Traveler ${index + 1}`));
  const receipts = new Map<string, PersonCloudCreateAdditiveReceipt>();
  const read = vi.fn(async (_scope, operationId: string, version?: 3) => {
    expect(version).toBe(3);
    return receipts.get(operationId) ?? null;
  });
  const post = vi.fn<Parameters<typeof createPersonCloudSyncWorker>[1]["create"]>(
    async (scope, request) => {
      expect(scope).toEqual(f.scope);
      if (request.version !== 3) throw Error("Expected additive request");
      expect(receipts.has(request.operationId)).toBe(false);
      const receipt: PersonCloudCreateAdditiveReceipt = {
        ...f.accept({ ...request, version: 1, tripCreateOperationId: f.create }),
        receiptVersion: 3,
        request,
      };
      receipts.set(request.operationId, receipt);
      if (inputs.slice(0, 6).some((input) => input.operationId === request.operationId))
        throw new ApiClientError("Response lost after acceptance", "network");
      return receipt;
    },
  );
  const saved = await Promise.all(inputs.map((input) => f.repo.createLocallyForExistingTrip(f.scope, input, proof!)));
  expect(saved).toEqual(inputs.map((input) => ({
    ...input, version: 3, expectedEpoch: f.parent.coreEpoch,
  })));
  expect(new Set(saved.map((request) => request?.personId)).size).toBe(12);
  expect(post).not.toHaveBeenCalled();
  expect(f.sql.prepare(
    "SELECT DISTINCT status,dependency_operation_id FROM sync_operations WHERE operation_type=?",
  ).all(personCloudCreateKind)).toEqual([{ status: "PENDING", dependency_operation_id: null }]);

  let now = "2026-12-03T00:00:00.000Z";
  async function runPerson(operationId: string) {
    expect(await f.repo.resume(f.scope, operationId)).toBe(true);
    const queue = createSyncOperationRepository(f.db, f.readAccount, () => now, {
      accountId: f.account, tripId: f.trip, operationId,
    });
    await createSyncEngine(queue, createPersonCloudSyncWorker(f.repo, {
      receipt: read, create: post,
    }, f.readAccount), () => "2026-12-04T00:00:00.000Z", (op) => op.operationType === personCloudCreateKind)
      .run("AUTHENTICATED_ONLINE");
  }
  for (const input of inputs.slice(0, 7)) await runPerson(input.operationId);
  expect(post).toHaveBeenCalledTimes(7);
  const status = (index: number) => f.sql.prepare("SELECT status FROM sync_operations WHERE id=?")
    .get(inputs[index].operationId);
  for (let index = 0; index < 6; index++) expect(status(index)).toMatchObject({ status: "RETRYABLE" });
  expect(status(6)).toMatchObject({ status: "COMPLETED" });

  // Model authoritative readback received by another client before recovery.
  f.sql.prepare("UPDATE ledger_members SET status='linked',role='group_member' WHERE id=?").run(inputs[1].personId);
  f.sql.prepare("UPDATE ledger_members SET display_name='Later name' WHERE id=?").run(inputs[2].personId);
  f.sql.prepare("UPDATE ledger_members SET status='unlinked',participation_active=0,participation_revision=3 WHERE id=?")
    .run(inputs[3].personId);
  f.sql.prepare("DELETE FROM ledger_members WHERE id=?").run(inputs[4].personId);
  f.sql.prepare(`INSERT INTO trip_core_person_bindings
    (account_id,trip_id,person_id,linked_account_id,active,participating) VALUES(?,?,?,?,1,1)`)
    .run(f.account, f.trip, inputs[5].personId, randomUUID());
  const currentPeople = () => inputs.slice(1, 6).map(({ personId }) =>
    f.sql.prepare("SELECT * FROM ledger_members WHERE id=?").get(personId));
  const newer = currentPeople();
  f.reopen();
  now = "2026-12-05T00:00:00.000Z";
  for (const input of inputs.slice(0, 6)) await runPerson(input.operationId);
  expect(post).toHaveBeenCalledTimes(7);
  expect(currentPeople()).toEqual(newer);
  expect(f.sql.prepare("SELECT status,participation_active,participation_revision FROM ledger_members WHERE id=?")
    .get(inputs[0].personId)).toEqual({ status: "unlinked", participation_active: 1, participation_revision: 0 });
  for (const input of inputs.slice(7)) await runPerson(input.operationId);
  expect(post.mock.calls.map(([, request]) => request)).toEqual(saved);
  expect(receipts.size).toBe(12);
  for (const original of receipts.values()) {
    const stored = f.sql.prepare("SELECT request_json,receipt_json FROM trip_person_cloud_create_receipts WHERE account_id=? AND operation_id=?")
      .get(f.account, original.request.operationId);
    expect(JSON.parse(String(stored?.request_json))).toEqual(original.request);
    expect(JSON.parse(String(stored?.receipt_json))).toEqual(original);
  }
  expect(f.sql.prepare("SELECT COUNT(*) AS count FROM trip_person_cloud_create_receipts").get())
    .toMatchObject({ count: 12 });
  expect(f.sql.prepare(
    "SELECT DISTINCT status FROM sync_operations WHERE operation_type=?",
  ).all(personCloudCreateKind)).toEqual([{ status: "COMPLETED" }]);
});

it("supersedes only a stale, unaccepted v2 command with a durable operation for the same Person", async () => {
  const f = await serverParentFixture();
  const input = f.authored("Original Person");
  vi.mocked(requireAdoptedUserId).mockImplementation(f.readAccount);
  vi.mocked(readInitializedDatabase).mockResolvedValue(f.db as never);
  createClient.mockReturnValue({ get: rosterRead });
  rosterRead.mockResolvedValue({
    actorAccountId: f.account, tripId: f.trip, complete: true, existingPersonV2: true, additivePersonV3: true,
    people: [{ personId: f.parent.ownerPersonId, role: "OWNER", participationActive: true }],
  });
  const original = (await saveAuthoredTripTraveler(f.scope, input)).request;
  expect(original).toMatchObject({ version: 2, expectedAccessRevision: 1 });
  const queue = createSyncOperationRepository(f.db, f.readAccount, () => "2026-12-03T00:00:00Z", {
    accountId: f.account, tripId: f.trip, operationId: input.operationId,
  });
  const receipt = vi.fn(async () => null);
  const post = vi.fn().mockRejectedValue(new ApiClientError("Rejected", "http", 409, "PERSON_CREATE_STALE"));
  await createSyncEngine(queue, createPersonCloudSyncWorker(f.repo, { receipt, create: post }, f.readAccount),
    undefined, (op) => op.operationType === personCloudCreateKind).run("AUTHENTICATED_ONLINE");
  const retained = () => f.sql.prepare("SELECT * FROM sync_operations WHERE id=?").get(input.operationId);
  const before = retained();
  expect(before).toMatchObject({ status: "CONFLICT", last_error_code: "PERSON_CREATE_STALE" });
  const authority = () => readExistingTravelerAuthority(f.db, f.scope, f.readAccount, {
    refreshMissing: false, reuseReceipt: false, excludePersonId: input.personId, preferAdditive: true,
  });
  const reconcile = () => reconcileRejectedPersonCreate(f.repo, { receipt }, f.scope, input.operationId, authority);
  expect(await reconcile()).toBeNull();
  const bundle = await f.buildCollection(3);
  await f.core.install(await f.core.beginRefresh(f.scope, 3), bundle.manifest, bundle.pages);

  let pendingWrite = false;
  const heldAuthority = vi.fn(async () => {
    const result = await authority();
    pendingWrite = true;
    return result;
  });
  const receiptReads = receipt.mock.calls.length;
  expect(await reconcileRejectedPersonCreate(
    f.repo, { receipt }, f.scope, input.operationId, heldAuthority, () => pendingWrite,
  )).toBeNull();
  expect(heldAuthority).toHaveBeenCalledExactlyOnceWith(input.personId);
  expect(receipt).toHaveBeenCalledTimes(receiptReads);
  expect(retained()).toEqual(before);
  expect(f.sql.prepare("SELECT COUNT(*) AS count FROM sync_operations").get()).toMatchObject({ count: 1 });

  receipt.mockRejectedValueOnce(new ApiClientError("Unavailable", "http", 503));
  await expect(reconcile()).rejects.toMatchObject({ status: 503 });
  expect(retained()).toEqual(before);
  expect(f.sql.prepare("SELECT COUNT(*) AS count FROM sync_operations").get()).toMatchObject({ count: 1 });
  const successorId = await reconcile();
  expect(successorId).toEqual(expect.any(String));
  expect(successorId).not.toBe(input.operationId);
  f.reopen();
  expect(await reconcile()).toBe(successorId);
  expect(retained()).toEqual(before);
  const successor = f.sql.prepare("SELECT * FROM sync_operations WHERE id=?").get(successorId!);
  expect(successor).toMatchObject({ entity_id: input.personId, status: "PENDING", dependency_operation_id: null });
  expect(JSON.parse(String(successor?.payload_json))).toEqual({
    ...input, version: 3, operationId: successorId, expectedEpoch: f.parent.coreEpoch,
  });
  expect(post).toHaveBeenCalledExactlyOnceWith(f.scope, original);
  expect(f.sql.prepare("SELECT COUNT(*) AS count FROM ledger_members WHERE id=?").get(input.personId))
    .toMatchObject({ count: 1 });
});

it("resumes only an unsent dependent v2 after its predecessor has a verified v3 successor", async () => {
  const f = await serverParentFixture();
  const input = f.authored("Original Person");
  vi.mocked(requireAdoptedUserId).mockImplementation(f.readAccount);
  vi.mocked(readInitializedDatabase).mockResolvedValue(f.db as never);
  createClient.mockReturnValue({ get: rosterRead });
  rosterRead.mockResolvedValue({
    actorAccountId: f.account, tripId: f.trip, complete: true, existingPersonV2: true, additivePersonV3: true,
    people: [{ personId: f.parent.ownerPersonId, role: "OWNER", participationActive: true }],
  });
  const original = (await saveAuthoredTripTraveler(f.scope, input)).request;
  expect(original).toMatchObject({ version: 2, expectedAccessRevision: 1 });
  const second = f.authored("Dependent Person");
  const secondSaved = (await saveAuthoredTripTraveler(f.scope, second)).request;
  const third = f.authored("Third dependent Person");
  const thirdSaved = (await saveAuthoredTripTraveler(f.scope, third)).request;
  expect(thirdSaved).toMatchObject({ version: 2, expectedAccessRevision: 3 });
  expect(secondSaved).toMatchObject({ version: 2, expectedAccessRevision: 2 });
  const childRow = () => f.sql.prepare("SELECT * FROM sync_operations WHERE id=?").get(second.operationId);
  const childBefore = childRow();
  expect(childBefore).toMatchObject({ status: "DEPENDENCY_BLOCKED", dependency_operation_id: input.operationId, attempt_count: 0, last_attempt_at: null });
  const queue = createSyncOperationRepository(f.db, f.readAccount, () => "2026-12-03T00:00:00Z", {
    accountId: f.account, tripId: f.trip, operationId: input.operationId,
  });
  const receipt = vi.fn(async () => null);
  const post = vi.fn().mockRejectedValue(new ApiClientError("Rejected", "http", 409, "PERSON_CREATE_STALE"));
  await createSyncEngine(queue, createPersonCloudSyncWorker(f.repo, { receipt, create: post }, f.readAccount),
    undefined, (op) => op.operationType === personCloudCreateKind).run("AUTHENTICATED_ONLINE");
  const retained = () => f.sql.prepare("SELECT * FROM sync_operations WHERE id=?").get(input.operationId);
  const before = retained();
  expect(before).toMatchObject({ status: "CONFLICT", last_error_code: "PERSON_CREATE_STALE" });
  const authority = () => readExistingTravelerAuthority(f.db, f.scope, f.readAccount, {
    refreshMissing: false, reuseReceipt: false, excludePersonId: input.personId, preferAdditive: true,
  });
  const reconcile = () => reconcileRejectedPersonCreate(f.repo, { receipt }, f.scope, input.operationId, authority);
  expect(await reconcile()).toBeNull();
  const bundle = await f.buildCollection(3);
  await f.core.install(await f.core.beginRefresh(f.scope, 3), bundle.manifest, bundle.pages);


  const successorId = await reconcile();
  expect(successorId).toEqual(expect.any(String));
  const successorRow = f.sql.prepare("SELECT payload_json FROM sync_operations WHERE id=?").get(successorId!);
  const successor = JSON.parse(String(successorRow?.payload_json));
  expect(successor).toMatchObject({ version: 3, personId: input.personId, expectedEpoch: f.parent.coreEpoch });
  const successorReceipt: PersonCloudCreateAdditiveReceipt = {
    ...f.accept({ ...successor, version: 1, tripCreateOperationId: f.create }),
    receiptVersion: 3,
    request: successor,
  };
  const successorQueue = createSyncOperationRepository(f.db, f.readAccount, () => "2026-12-04T00:00:00Z", {
    accountId: f.account, tripId: f.trip, operationId: successorId!,
  });
  const unexpectedWrite = vi.fn();
  await createSyncEngine(successorQueue, createPersonCloudSyncWorker(f.repo, {
    receipt: vi.fn(async () => successorReceipt), create: unexpectedWrite,
  }, f.readAccount), undefined, (op) => op.operationType === personCloudCreateKind)
    .run("AUTHENTICATED_ONLINE");
  expect(unexpectedWrite).not.toHaveBeenCalled();
  expect(f.sql.prepare("SELECT status FROM sync_operations WHERE id=?").get(successorId!)).toEqual({ status: "COMPLETED" });
  expect(f.sql.prepare("SELECT operation_id FROM trip_person_cloud_create_receipts ORDER BY operation_id").all())
    .toEqual([{ operation_id: successorId }]);
  // The additive Person changes its owning read revision without advancing the v2 access revision.
  const readback = await f.buildCollection(4, input.personId, 3);
  await f.core.install(await f.core.beginRefresh(f.scope, 3), readback.manifest, readback.pages);
  f.reopen();
  expect(await f.repo.resume(f.scope, second.operationId)).toBe(false);
  const readDependentAuthority = (personId: string) => readExistingTravelerAuthority(f.db, f.scope, f.readAccount, {
    refreshMissing: false, reuseReceipt: false, excludePersonId: personId, preferAdditive: true,
  });
  const resumeSecond = () => resumePersonCloudCreate(f.repo, f.scope, second.operationId, readDependentAuthority);
  const readQueueActivity = () => getNormalTripQueueActivity(f.db, {
    accountId: f.account, newTripsFrom: "2026-10-24T00:00:00.000Z",
  });
  const readyCount = (await readQueueActivity()).actionableNow;
  expect(await resumePersonCloudCreate(f.repo, f.scope, third.operationId, readDependentAuthority)).toBeNull();
  f.sql.prepare("UPDATE sync_operations SET last_attempt_at=? WHERE id=?")
    .run("2026-12-04T00:00:00Z", second.operationId);
  expect(await resumeSecond()).toBeNull();
  expect((await readQueueActivity()).actionableNow).toBe(readyCount - 1);
  f.sql.prepare("UPDATE sync_operations SET last_attempt_at=NULL WHERE id=?").run(second.operationId);

  const closedAuthority = await readDependentAuthority(second.personId);
  expect(closedAuthority?.additive).toBe(true);
  expect(await resumePersonCloudCreate(f.repo, f.scope, second.operationId,
    async () => ({ ...closedAuthority!, additive: false }))).toBeNull();
  expect(childRow()).toEqual(childBefore);

  const secondReplacementId = await resumeSecond();
  expect(secondReplacementId).toEqual(expect.any(String));
  expect(secondReplacementId).not.toBe(second.operationId);
  const secondReplacement = JSON.parse(String(f.sql.prepare("SELECT payload_json FROM sync_operations WHERE id=?")
    .get(secondReplacementId!)?.payload_json));
  expect(secondReplacement).toEqual({ ...second, version: 3, operationId: secondReplacementId,
    tripId: f.trip, expectedEpoch: f.parent.coreEpoch, dataOwnership: "CLOUD_SHARED_AUTHORED" });
  f.reopen();
  expect(await resumeSecond()).toBeNull();
  expect(await f.repo.resume(f.scope, secondReplacementId!)).toBe(true);

  const secondReceipt: PersonCloudCreateAdditiveReceipt = {
    ...f.accept({ ...secondReplacement, version: 1, tripCreateOperationId: f.create }),
    receiptVersion: 3,
    request: secondReplacement,
  };
  const submitSecond = vi.fn(async () => secondReceipt);
  const readSecond = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(secondReceipt);
  const secondQueue = createSyncOperationRepository(f.db, f.readAccount, () => "2026-12-04T00:01:00Z", {
    accountId: f.account, tripId: f.trip, operationId: secondReplacementId!,
  });
  await createSyncEngine(secondQueue, createPersonCloudSyncWorker(f.repo, {
    receipt: readSecond, create: submitSecond,
  }, f.readAccount), undefined, (op) => op.operationType === personCloudCreateKind)
    .run("AUTHENTICATED_ONLINE");
  expect(submitSecond).toHaveBeenCalledExactlyOnceWith(f.scope, secondReplacement);
  expect(readSecond).toHaveBeenNthCalledWith(1, f.scope, secondReplacementId, 3);
  expect(readSecond).toHaveBeenNthCalledWith(2, f.scope, secondReplacementId, 3);
  expect(await resumePersonCloudCreate(f.repo, f.scope, third.operationId, readDependentAuthority))
    .toEqual(expect.any(String));
  expect(childRow()).toEqual(childBefore);
  expect(retained()).toEqual(before);
  expect(f.sql.prepare("SELECT COUNT(*) AS count FROM trip_person_cloud_create_receipts WHERE operation_id IN (?,?)")
    .get(input.operationId, second.operationId)).toEqual({ count: 0 });
  expect(post).toHaveBeenCalledExactlyOnceWith(f.scope, original);
});

it("requires an owning v3 missing receipt before dispatch can proceed", async () => {
  const f = await serverParentFixture();
  const get = vi.fn().mockRejectedValue(new ApiClientError("Old endpoint", "http", 404, "PERSON_CREATE_NOT_FOUND"));
  const post = vi.fn();
  createClient.mockReturnValue({ get, post });
  const transport = createPersonCloudTransport(f.readAccount, () => true);
  const operationId = f.authored().operationId;
  await expect(transport.receipt(f.scope, operationId, 3))
    .rejects.toMatchObject({ status: 503, code: "PERSON_CREATE_V3_CLOSED" });
  get.mockRejectedValueOnce(new ApiClientError("v3 missing", "http", 404, "PERSON_CREATE_V3_NOT_FOUND"));
  await expect(transport.receipt(f.scope, operationId, 3)).resolves.toBeNull();
  expect(post).not.toHaveBeenCalled();
});

it.each(["normal", "remote-revert", "local-revert"])("keeps the next date edit bound to its predecessor (%s)", async mode => {
  const f = await serverParentFixture();
  const repo = createTripMetadataRepository(f.db, f.readAccount, () => "2026-12-26T07:50:00Z");
  vi.mocked(requireAdoptedUserId).mockImplementation(f.readAccount);
  vi.mocked(readInitializedDatabase).mockResolvedValue(f.db as never);
  const metadata = {
    name: f.parent.name, destination: null, destinations: [],
    startDate: "2026-11-20", endDate: "2026-11-27",
  };
  await repo.retainMetadataSnapshot({
    formatVersion: 3, actorAccountId: f.account, tripId: f.trip, metadataRevision: 2, metadata,
  }, randomUUID(), f.parent);
  const first = {
    formatVersion: 3 as const, operationId: randomUUID(), tripId: f.trip,
    expectedMetadataRevision: 2, before: metadata, after: { ...metadata, endDate: "2026-12-04" },
  };
  await saveServerParentTripMetadata(f.scope, first);
  const editor = await readServerParentMetadataEditBase(f.scope, true);
  expect(editor.editMetadata).toEqual(first.after);
  const second = {
    ...first, operationId: randomUUID(), expectedMetadataRevision: editor.snapshot.metadataRevision,
    before: editor.editMetadata, after: { ...editor.editMetadata, endDate: "2026-12-26" },
  };
  const conflict = "TRIP_METADATA_CONFIRMED_BASE_REQUIRED";
  if (mode === "local-revert") {
    await saveServerParentTripMetadata(f.scope, { ...second, operationId: randomUUID() }, undefined, first.operationId);
    const pending = await readServerParentMetadataEditBase(f.scope, true);
    await saveServerParentTripMetadata(f.scope, {
      ...second, operationId: randomUUID(), before: second.after, after: first.after,
    }, undefined, pending.predecessorOperationId!);
    await expect(saveServerParentTripMetadata(f.scope, second, undefined, first.operationId)).rejects.toThrow(conflict);
    return;
  }
  await repo.acceptMetadataUpdate({ ...first, actorAccountId: f.account, resultMetadataRevision: 3 });
  await expect(saveServerParentTripMetadata(f.scope, second)).rejects.toThrow(conflict);
  await expect(saveServerParentTripMetadata(f.scope, second, undefined, randomUUID())).rejects.toThrow(conflict);
  await expect(saveServerParentTripMetadata(f.scope, {
    ...second, before: metadata,
  }, undefined, first.operationId)).rejects.toThrow(conflict);
  expect(editor.predecessorOperationId).toBe(first.operationId);
  const save = () => saveServerParentTripMetadata(f.scope, second, undefined, editor.predecessorOperationId ?? undefined);
  await save();
  await save();
  expect((await readServerParentMetadataEditBase(f.scope, true)).editMetadata).toEqual(second.after);
  if (mode === "remote-revert") {
    await repo.retainMetadataSnapshot({
      formatVersion: 3, actorAccountId: f.account, tripId: f.trip, metadataRevision: 5, metadata: first.after,
    }, randomUUID(), f.parent);
    const { readyServerParentDeferredMetadata, serverParentQueueSql } = await import("../sync/tripNormalSync");
    const actions = await f.db.getAllAsync<Parameters<typeof readyServerParentDeferredMetadata>[2]>(
      serverParentQueueSql, f.account, "1970-01-01T00:00:00Z",
    );
    const row = actions.find(action => action.operation_type === "TRIP_METADATA_DEFERRED")!;
    expect(await readyServerParentDeferredMetadata(f.db, f.account, row)).toBeNull();
    await expect(repo.materializeDeferredMetadata(f.trip)).rejects.toThrow("TRIP_METADATA_CONFIRMED_BASE_CONFLICT");
    expect(f.sql.prepare("SELECT id FROM sync_operations WHERE id=?").get(second.operationId)).toBeUndefined();
    return;
  }
  await repo.resumeMetadataUpdates({ accountId: f.account, tripId: f.trip, operationId: second.operationId });
  const queued = f.sql.prepare("SELECT payload_json FROM sync_operations WHERE id=?").get(second.operationId);
  const wire = { ...second, expectedMetadataRevision: 3 };
  expect(JSON.parse(String(queued!.payload_json))).toEqual(wire);
  await save();
  await repo.acceptMetadataUpdate({ ...wire, actorAccountId: f.account, resultMetadataRevision: 4 });
  // Another device changed the dates back. Equal values cannot authorize a stale edit.
  await repo.retainMetadataSnapshot({
    formatVersion: 3, actorAccountId: f.account, tripId: f.trip, metadataRevision: 5, metadata: first.after,
  }, randomUUID(), f.parent);
  await expect(saveServerParentTripMetadata(f.scope, {
    ...second, operationId: randomUUID(),
  }, undefined, first.operationId)).rejects.toThrow(conflict);
  expect(f.sql.prepare("SELECT count(*) AS n FROM sync_operations WHERE operation_type='UPDATE_TRIP_METADATA'").get()!.n).toBe(2);
  expect(parentRead).not.toHaveBeenCalled();
});

it("retains multiple server-parent Metadata edits without rewriting an earlier wire request", async () => {
  const f = await serverParentFixture();
  const repo = createTripMetadataRepository(f.db, f.readAccount, () => "2026-11-14T00:00:00Z");
  const metadata = { name: f.parent.name, destination: null, destinations: [], startDate: null, endDate: null };
  await repo.retainMetadataSnapshot({
    formatVersion: 3, actorAccountId: f.account, tripId: f.trip, metadataRevision: 0, metadata,
  }, randomUUID(), f.parent);
  const first = {
    formatVersion: 3 as const, operationId: randomUUID(), tripId: f.trip,
    expectedMetadataRevision: 0, before: metadata, after: { ...metadata, name: "First authoring" },
  };
  const second = {
    ...first, operationId: randomUUID(), before: first.after, after: { ...first.after, name: "Second authoring" },
  };
  const third = {
    ...second, operationId: randomUUID(), before: second.after, after: { ...second.after, name: "Third authoring" },
  };
  const queue = (operationId: string) => f.sql.prepare("SELECT * FROM sync_operations WHERE id=?").get(operationId);
  const deferred = () => f.sql.prepare("SELECT * FROM sync_operations WHERE operation_type='TRIP_METADATA_DEFERRED' ORDER BY rowid").all();
  await repo.updateMetadata(first, undefined, undefined, f.parent);
  const firstBytes = queue(first.operationId)!.payload_json;
  await repo.updateMetadata(second, undefined, undefined, f.parent);
  await repo.updateMetadata(second, undefined, undefined, f.parent);
  await repo.updateMetadata(third, undefined, undefined, f.parent);
  expect(deferred()).toHaveLength(2);
  expect(queue(second.operationId)).toBeUndefined();
  expect(queue(third.operationId)).toBeUndefined();
  expect(await repo.readRetainedServerParentEditBase(f.trip)).toMatchObject({
    snapshot: { metadataRevision: 0, metadata }, editMetadata: third.after,
  });
  f.reopen();
  expect(await repo.materializeDeferredMetadata(f.trip)).toBe(0);
  const { serverParentQueueSql, readyServerParentDeferredMetadata } = await import("../sync/tripNormalSync");
  const rawRows = async () => f.db.getAllAsync<Parameters<typeof readyServerParentDeferredMetadata>[2]>(
    serverParentQueueSql, f.account, "1970-01-01T00:00:00Z",
  );
  const actions = async () => (await rawRows()).filter(({ operation_type }) => operation_type === "TRIP_METADATA_DEFERRED");
  expect((await actions())).toHaveLength(2);
  for (const row of await actions()) expect(await readyServerParentDeferredMetadata(f.db, f.account, row)).toBeNull();
  await repo.acceptMetadataUpdate({ ...first, actorAccountId: f.account, resultMetadataRevision: 1 });
  const ready = await Promise.all((await actions()).map(row => readyServerParentDeferredMetadata(f.db, f.account, row)));
  expect(ready.filter(Boolean)).toEqual([second.operationId]);
  await repo.resumeMetadataUpdates({ accountId: f.account, tripId: f.trip, operationId: second.operationId });
  const secondWire = { ...second, expectedMetadataRevision: 1 };
  expect(JSON.parse(String(queue(second.operationId)!.payload_json))).toEqual(secondWire);
  expect(queue(second.operationId)).toMatchObject({ status: "PENDING", dependency_operation_id: first.operationId });
  expect(queue(first.operationId)!.payload_json).toBe(firstBytes);
  expect((await repo.readRetainedServerParentEditBase(f.trip))?.editMetadata).toEqual(third.after);
  await repo.updateMetadata(second, undefined, undefined, f.parent);
  expect(deferred()).toHaveLength(2);
  await repo.acceptMetadataUpdate({ ...secondWire, actorAccountId: f.account, resultMetadataRevision: 2 });
  await repo.resumeMetadataUpdates({ accountId: f.account, tripId: f.trip, operationId: third.operationId });
  expect(JSON.parse(String(queue(third.operationId)!.payload_json))).toEqual({ ...third, expectedMetadataRevision: 2 });
  expect(queue(third.operationId)).toMatchObject({ dependency_operation_id: second.operationId });
  expect(f.sql.prepare("SELECT COUNT(*) AS n FROM local_trip_containers").get()!.n).toBe(0);
});

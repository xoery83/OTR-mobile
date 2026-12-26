import { privateProfileDraft } from "@/domain/auth/privateAccountProfile";
import { readGuestCapturePreparation } from "./guestCapturePartition";
import * as authRepository from "./authRepository";
import { createCaptureSubmissionRepository } from "../repositories/captureSubmissionRepository";
import { createCaptureSubmissionSession } from "../operations/captureSubmission";
import { guestP1DraftSnapshotSchema } from "@/domain/auth/guestP1Draft";
import { createGuestHandoffInventory } from "./guestHandoffInventory";
import { createGuestTripDraftInventory } from "./guestTripDraftInventory";
import { createGuestP1DraftInventory } from "./guestP1DraftInventory";
import {
  createGuestAdoptionRecovery,
  type GuestRecoveryFiles,
} from "./guestAdoptionRecovery";
import { createGuestCaptureAdoptionCheckpoint } from "./guestCaptureAdoptionCheckpoint";
import { hasGuestPublicationHold, noteInspectedGuestPublications } from "./guestPublicationHold";
import { verifyGuestSourceCheckpoint } from "./guestTripP1SourceSchema";
import { prepareGuestHandoffCheckpoint } from "./guestHandoffCheckpoint";
import { canonicalCoreJson, type Json } from "@/domain/trip/tripCoreV2Json";
import { randomUUID } from "node:crypto";
import {
  mkdtempSync,
  rmSync,
  existsSync,
  readdirSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, it, vi } from "vitest";
import { createTripCoreV2Repository } from "../repositories/tripCoreV2Repository";
import { createTripRepository } from "../repositories/tripRepository";
import { tripCoreSha256Hex } from "../repositories/tripCoreSha256";
import { runMigrations } from "../db/migrationRunner";
import { migrations } from "../db/migrations";
import { serializeDatabaseTransactions } from "../db/databaseConnection";
import { createGuestLocalWorkspaceOpener, hasActiveGuestInventory } from "./guestLocalWorkspace";
import { advanceAccountGeneration, getAccountGeneration } from "./accountGeneration";
import type { LaunchIdentity } from "./guestPrincipalRepository";
import type { CoreDatabase } from "../repositories/tripCoreV2Repository";
import type { MigrationDatabase } from "../db/migrationRunner";

const accountOpener = vi.hoisted(() =>
  vi.fn(() => {
    throw Error("ACCOUNT_DATABASE_FORBIDDEN");
  }),
);
// Existing nonempty source fixtures remain the qualified schema74, even after App migrations advance.
vi.mock("../db/migrations", async (loadOriginal) => {
  const actual = await loadOriginal<typeof import("../db/migrations")>();
  return {
    ...actual,
    migrations: actual.migrations.filter((migration) => migration.id <= 74),
  };
});
vi.mock("../db/database", () => ({
  openDatabase: accountOpener,
  readInitializedDatabase: accountOpener,
}));
vi.mock("./authRepository", () => ({
  requireActiveUserId: accountOpener,
  guestVerificationSession: { readForLocalCache: vi.fn() },
  requireCommittedGuestPrincipal: vi.fn(() => {
    throw Error("GUEST_PRINCIPAL_NOT_CONFIGURED");
  }),
}));
vi.mock("./guestAdoptionTransport", () => ({ createGuestAdoptionTransport: accountOpener }));
vi.mock("expo-file-system", () => ({
  File: vi.fn(), Directory: vi.fn(), Paths: {},
}));
vi.mock("../files/tripPhotoFileStore", () => ({
  retainTripPhoto: accountOpener,
  resolveRetainedTripPhoto: accountOpener,
  probeRetainedTripPhotoIdentity: accountOpener,
  discardRetainedTripPhoto: accountOpener,
}));
const cleanups: (() => void)[] = [];
afterEach(() => {
  cleanups
    .splice(0)
    .reverse()
    .forEach((clean) => clean());
  vi.restoreAllMocks();
  expect(accountOpener).not.toHaveBeenCalled();
});
function fixture() {
  const directory = mkdtempSync(join(tmpdir(), "otr-guest-vault-"));
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  const opened: { name: string; sql: DatabaseSync }[] = [];
  cleanups.push(() => opened.splice(0).forEach(({ sql }) => sql.close()));
  let principal: LaunchIdentity | null = { kind: "GUEST", localId: randomUUID() };
  const guestId = principal.localId;
  let afterRead: (() => void) | undefined;
  let afterTripInsert: (() => void) | undefined;
  const connect = async (name: string): Promise<CoreDatabase & MigrationDatabase> => {
    const sql = new DatabaseSync(join(directory, name));
    opened.push({ name, sql });
    sql.exec("PRAGMA foreign_keys=ON");
    return {
      async execAsync(q) {
        sql.exec(q);
      },
      async getFirstAsync<T>(q: string, ...params: unknown[]) {
        const result = sql.prepare(q).get(...(params as never[])) ?? null;
        const callback = afterRead;
        afterRead = undefined;
        callback?.();
        return result as T | null;
      },
      async getAllAsync<T>(q: string, ...params: unknown[]) {
        return sql.prepare(q).all(...(params as never[])) as T[];
      },
      async runAsync(q: string, ...params: unknown[]) {
        const result = sql.prepare(q).run(...(params as never[]));
        if (q.startsWith("INSERT INTO local_trip_containers")) {
          const callback = afterTripInsert;
          afterTripInsert = undefined;
          callback?.();
        }
        return result as never;
      },
      async withTransactionAsync(work) {
        sql.exec("BEGIN");
        try {
          await work();
          sql.exec("COMMIT");
        } catch (error) {
          sql.exec("ROLLBACK");
          throw error;
        }
      },
    };
  };
  const open = vi.fn(async (name: string) => {
    expect(name).toMatch(/^otr-guest-[0-9a-f-]+\.db$/);
    return connect(name);
  });
  function recoveryFiles(localId: string): GuestRecoveryFiles {
    const recoveryRoot = join(directory, "auth-recovery", localId);
    return {
      async listAttempts() {
        return existsSync(recoveryRoot) ? readdirSync(recoveryRoot) : [];
      },
      async read(id, checkpoint) {
        const file = join(recoveryRoot, id, checkpoint + ".json");
        return existsSync(file) ? readFileSync(file, "utf8") : null;
      },
      async create(id, checkpoint, text) {
        const folder = join(recoveryRoot, id);
        mkdirSync(folder, { recursive: true });
        writeFileSync(join(folder, checkpoint + ".json"), text, { flag: "wx" });
      },
    };
  }
  const files = recoveryFiles(guestId);
  const readImportInventory = vi.fn(
    async ({ assertCurrent }: { assertCurrent(): Promise<void> }) => {
      await assertCurrent();
      return [];
    },
  );
  const newOpener = () =>
    createGuestLocalWorkspaceOpener({
      readPrincipal: async () => principal,
      open,
      recoveryFiles,
      assertNoGuestExternalFiles: async () => {},
      submissionReader: owner => ({
        read: async () => null,
        inventory: () => readImportInventory(owner),
      }),
    });
  return {
    guestId,
    files,
    readImportInventory,
    databasePath: join(directory, `otr-guest-${guestId}.db`),
    opened,
    open,
    newOpener,
    connect,
    setPrincipal(next: LaunchIdentity | null) {
      principal = next;
    },
    afterTripInsert(callback: () => void) {
      afterTripInsert = callback;
    },
    afterRead(callback: () => void) {
      afterRead = callback;
    },
    close() {
      opened.splice(0).forEach(({ sql }) => sql.close());
    },
  };
}
const tripInput = () => ({
  tripId: randomUUID(),
  operationId: randomUUID(),
  name: "Guest local trip",
  creatorDisplayName: "旅人",
  destination: null,
  startDate: "2026-10-29",
  endDate: "2026-10-30",
});

it("saves a mixed Capture in the Guest store, reopens the same originals, and fences it after an Account change", async () => {
  const network = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
    throw Error("NETWORK_FORBIDDEN");
  });
  const f = fixture();
  const workspace = await f.newOpener()();
  const trip = tripInput();
  await workspace.trips.createTrip(trip);
  const dependencies = {
    sha256: tripCoreSha256Hex,
    now: () => "2026-10-30T00:00:00.000Z",
    newId: randomUUID,
  };
  const bytes = Uint8Array.of(255, 216, 255, 1, 2);
  const session = createCaptureSubmissionSession({
    ...workspace.capture(dependencies),
    ...dependencies,
    context: { accountId: f.guestId, generation: workspace.scope.generation, tripId: "" },
    open: async () => ({ bytes }),
  });
  const saved = await session.submit([
    { source: "magic_input", text: "Synthetic museum plan", stagingId: 1 },
    { source: "photos", name: "qa.jpg", typeHint: "image/jpeg", temporaryUri: "file:///qa.jpg", size: bytes.length },
  ], () => undefined, trip.tripId);
  expect(saved.allInputsAccepted).toBe(true);
  expect(saved.batch.context.tripPrior?.id).toBe(trip.tripId);
  expect(saved.processing.capability).toBe("NOT_INSTALLED");
  expect(f.opened[0].sql.prepare("SELECT operation_type,attempt_count FROM sync_operations").all())
    .toEqual([{ operation_type: "CREATE_TRIP", attempt_count: 0 }]);
  f.close();
  const reopened = (await f.newOpener()()).capture(dependencies);
  expect(await reopened.repository.reopen(saved.batch.jobId)).toEqual(saved);
  const original = await reopened.originals.getForSourceHandoff(saved.inputs[1].captureId!);
  expect(original.bytes).toEqual(bytes);
  expect(original.capture.tripId).toBeNull();
  f.setPrincipal({ kind: "ACCOUNT", accountId: randomUUID() });
  advanceAccountGeneration();
  await expect(reopened.repository.reopen(saved.batch.jobId)).rejects.toThrow();
  expect(network).not.toHaveBeenCalled();
});

it("persists Trip edit and P1 through a real file close/reopen with no Accepted authority or network", async () => {
  const network = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
    throw Error("NETWORK_FORBIDDEN");
  });
  const f = fixture();
  const workspace = await f.newOpener()();
  const input = tripInput();
  await workspace.trips.createTrip(input);
  await workspace.trips.createTrip(input);
  expect(await workspace.trips.listTrips()).toHaveLength(1);
  const before = {
    name: input.name,
    destination: null,
    startDate: input.startDate,
    endDate: input.endDate,
  };
  await workspace.trips.updateMetadata({
    operationId: randomUUID(),
    tripId: input.tripId,
    before,
    after: { ...before, name: "Edited Guest trip" },
  });
  const draft = await workspace.plan.createDraft(input.tripId);
  const saved = await workspace.plan.save(draft, {
    ...draft.fields,
    title: "Guest walk",
    startDate: input.startDate,
  });
  expect(saved.localStatus).toBe("PENDING");
  const day = await workspace.days.trip(input.tripId);
  expect(day.observed).toBeNull();
  expect(day.localManual?.items[0]).toMatchObject({
    itemId: saved.itemId,
    title: "Guest walk",
    localState: "PENDING",
  });
  expect(day.localManual?.rows(input.startDate)[0]).toMatchObject({
    itemRef: saved.itemId,
    localState: "PENDING",
  });
  const sql = f.opened[0].sql;
  expect(sql.prepare("SELECT accepted_at FROM local_trip_containers").get()).toEqual({
    accepted_at: null,
  });
  expect(
    sql.prepare("SELECT count(*) AS n FROM trip_core_read_certificates").get(),
  ).toEqual({ n: 0 });
  expect(
    sql
      .prepare("SELECT count(*) AS n FROM sync_operations WHERE status='COMPLETED'")
      .get(),
  ).toEqual({ n: 0 });
  expect(
    sql.prepare("SELECT display_name,status FROM ledger_members").get(),
  ).toMatchObject({ display_name: "旅人", status: "local" });
  f.close();
  advanceAccountGeneration();
  const cold = await f.newOpener()();
  expect((await cold.trips.listTrips())[0].name).toBe("Edited Guest trip");
  expect((await cold.plan.read(input.tripId, saved.itemId)).fields.title).toBe(
    "Guest walk",
  );
  expect((await cold.days.trip(input.tripId)).localManual?.items).toHaveLength(1);
  expect(cold).toMatchObject({ kind: "GUEST_LOCAL", syncAllowed: false });
  expect("resumeCreateTrips" in cold.trips).toBe(false);
  expect(network).not.toHaveBeenCalled();
});

it("rejects Account, signed-out, unchosen and malformed Guest before opening any vault", async () => {
  const f = fixture();
  const open = f.newOpener();
  for (const principal of [
    null,
    { kind: "SIGNED_OUT" as const },
    { kind: "ACCOUNT" as const, accountId: f.guestId },
    { kind: "GUEST" as const, localId: "../otr-mobile" },
  ]) {
    f.setPrincipal(principal);
    await expect(open()).rejects.toThrow();
  }
  expect(f.open).not.toHaveBeenCalled();
});

it("invalidates old handles on same-UUID Account, Guest replacement and failed transition generation", async () => {
  const f = fixture();
  const open = f.newOpener();
  const first = await open();
  const trip = tripInput();
  await first.trips.createTrip(trip);
  f.setPrincipal({ kind: "ACCOUNT", accountId: f.guestId });
  await expect(first.trips.listTrips()).rejects.toThrow("GUEST_LOCAL_SCOPE_CHANGED");
  f.setPrincipal({ kind: "GUEST", localId: f.guestId });
  advanceAccountGeneration();
  await expect(first.trips.createTrip(tripInput())).rejects.toThrow();
  const recovered = await open();
  expect(await recovered.trips.listTrips()).toHaveLength(1);
  expect(f.open).toHaveBeenCalledTimes(1);
  const otherId = randomUUID();
  f.setPrincipal({ kind: "GUEST", localId: otherId });
  await expect(recovered.days.trip(trip.tripId)).rejects.toThrow();
  const other = await open();
  expect(await other.trips.listTrips()).toEqual([]);
  expect(await other.trips.getTrip(trip.tripId)).toBeNull();
  expect(f.opened[0].name).not.toBe(f.opened[1].name);
});

it("adds a Guest traveler to an existing Trip and reopens the same Person without sharing", async () => {
  const f = fixture();
  const open = f.newOpener();
  const workspace = await open();
  const trip = tripInput();
  await workspace.trips.createTrip(trip);
  const otherTrip = tripInput();
  await workspace.trips.createTrip(otherTrip);
  const { context } = await workspace.currency.readSetup(trip.tripId);
  const person = {
    operationId: randomUUID(),
    personId: randomUUID(),
    displayName: "旅客",
  };
  await workspace.currency.addTraveler(context, person);
  await workspace.currency.addTraveler(context, person);
  f.close();
  const reopened = await f.newOpener()();
  expect((await reopened.currency.readSetup(trip.tripId)).members).toMatchObject({
    state: "AVAILABLE",
    people: [
      expect.objectContaining({ isCurrentActor: true }),
      {
        personId: person.personId,
        displayName: person.displayName,
        isCurrentActor: false,
      },
    ],
  });
  expect((await reopened.currency.readSetup(otherTrip.tripId)).members).toMatchObject({
    state: "AVAILABLE",
    people: [expect.objectContaining({ isCurrentActor: true })],
  });
  expect((await reopened.plan.createDraft(trip.tripId)).participantOptions).toEqual(
    expect.arrayContaining([expect.objectContaining({ personId: person.personId })]),
  );
});

it("discards stale async reads across kind changes and retains the original local data", async () => {
  const f = fixture();
  const open = f.newOpener();
  const workspace = await open();
  const trip = tripInput();
  await workspace.trips.createTrip(trip);
  f.afterRead(() => f.setPrincipal({ kind: "ACCOUNT", accountId: f.guestId }));
  await expect(workspace.trips.getTrip(trip.tripId)).rejects.toThrow(
    "GUEST_LOCAL_SCOPE_CHANGED",
  );
  f.setPrincipal({ kind: "GUEST", localId: f.guestId });
  advanceAccountGeneration();
  expect(await (await open()).trips.listTrips()).toHaveLength(1);
});

it("keeps an existing Account vault unchanged even when its Account UUID equals Guest UUID", async () => {
  const f = fixture();
  const database = await f.connect("otr-mobile.db");
  await runMigrations(database);
  serializeDatabaseTransactions(database);
  const account = async () => f.guestId;
  const core = createTripCoreV2Repository(database, account, tripCoreSha256Hex);
  const accountTrips = createTripRepository(database, account, core);
  const privateTrip = tripInput();
  await accountTrips.createTrip({ ...privateTrip, name: "Account private" });
  const workspace = await f.newOpener()();
  expect(await workspace.trips.listTrips()).toEqual([]);
  expect(await workspace.trips.getTrip(privateTrip.tripId)).toBeNull();
  const guestTrip = tripInput();
  await workspace.trips.createTrip(guestTrip);
  expect(await accountTrips.getTrip(guestTrip.tripId)).toBeNull();
  expect((await accountTrips.listTrips()).map((trip) => trip.name)).toEqual([
    "Account private",
  ]);
});

it("allows local P1 without requiring an Account profile or creator display name", async () => {
  const f = fixture();
  const workspace = await f.newOpener()();
  const { creatorDisplayName: _omitted, ...trip } = tripInput();
  await workspace.trips.createTrip(trip);
  const draft = await workspace.plan.createDraft(trip.tripId);
  await workspace.plan.save(draft, {
    ...draft.fields,
    title: "Anonymous local plan",
    startDate: trip.startDate,
  });
  expect((await workspace.days.trip(trip.tripId)).localManual?.items[0].title).toBe(
    "Anonymous local plan",
  );
});

it("rolls back a partial Trip transaction when its Guest scope changes and permits clean retry", async () => {
  const f = fixture();
  const open = f.newOpener();
  const workspace = await open();
  const trip = tripInput();
  f.afterTripInsert(() => {
    f.setPrincipal({ kind: "ACCOUNT", accountId: f.guestId });
    advanceAccountGeneration();
  });
  await expect(workspace.trips.createTrip(trip)).rejects.toThrow();
  const sql = f.opened[0].sql;
  expect(sql.prepare("SELECT count(*) AS n FROM local_trip_containers").get()).toEqual({
    n: 0,
  });
  expect(sql.prepare("SELECT count(*) AS n FROM sync_operations").get()).toEqual({
    n: 0,
  });
  expect(sql.prepare("SELECT count(*) AS n FROM ledger_members").get()).toEqual({ n: 0 });
  f.setPrincipal({ kind: "GUEST", localId: f.guestId });
  const recovered = await open();
  await recovered.trips.createTrip(trip);
  expect(await recovered.trips.listTrips()).toHaveLength(1);
});

it("uses the existing structured Trip deferred edit without manufacturing a cloud metadata revision", async () => {
  const f = fixture();
  const workspace = await f.newOpener()();
  const trip = { ...tripInput(), syncFormatVersion: 2 as const, destinations: [] };
  await workspace.trips.createTrip(trip);
  const base = await workspace.trips.readDeferredMetadataEditBase(trip.tripId);
  const action = {
    localActionVersion: 1 as const,
    actionId: randomUUID(),
    operationId: randomUUID(),
    tripId: trip.tripId,
    before: base.metadata,
    after: { ...base.metadata, name: "Edited structured Guest trip" },
  };
  await workspace.trips.deferMetadataUpdate(action);
  await workspace.trips.deferMetadataUpdate(action);
  expect((await workspace.trips.getTrip(trip.tripId))?.name).toBe(action.after.name);
  const sql = f.opened[0].sql;
  expect(
    sql.prepare("SELECT count(*) AS n FROM local_trip_metadata_confirmations").get(),
  ).toEqual({ n: 0 });
  expect(
    sql
      .prepare(
        "SELECT count(*) AS n FROM sync_operations WHERE operation_type='TRIP_METADATA_DEFERRED'",
      )
      .get(),
  ).toEqual({ n: 1 });
  expect(() =>
    workspace.trips.deferMetadataUpdate({
      ...action,
      cover: { before: null, after: null },
    }),
  ).toThrow("GUEST_PHOTO_STORAGE_NOT_AVAILABLE");
});

const completeExternalInventory = (
  workspace: Awaited<ReturnType<ReturnType<typeof createGuestLocalWorkspaceOpener>>>,
) => ({
  sourceGuestLocalId: workspace.scope.localId,
  generation: workspace.scope.generation,
  files: { status: "COMPLETE" as const, entries: [] },
  liveDrafts: { status: "COMPLETE" as const, entries: [] },
});

it("censuses the real Trip/P1 closure including automatic Ledger and cover rows, without treating missing collectors as empty", async () => {
  const f = fixture();
  const workspace = await f.newOpener()();
  const trip = tripInput();
  await workspace.trips.createTrip(trip);
  const draft = await workspace.plan.createDraft(trip.tripId);
  await workspace.plan.save(draft, {
    ...draft.fields,
    title: "Inventory P1",
    startDate: trip.startDate,
  });
  const partial = await workspace.readCensus();
  expect(partial.readyForServerPreflight).toBe(false);
  expect(partial.inventorySha256).toBeNull();
  expect(partial.totals.files).toBeNull();
  expect(partial.blockers).toContain("FILE_AND_LIVE_DRAFT_COLLECTORS_REQUIRED");
  const complete = await workspace.readCensus(completeExternalInventory(workspace));
  expect(complete.readyForServerPreflight).toBe(true);
  expect(complete.inventorySha256).toMatch(/^[a-f0-9]{64}$/);
  expect(complete.totals).toEqual({
    trips: 1,
    people: 1,
    p1Items: 1,
    files: 0,
    fileBytes: 0,
    liveDrafts: 0,
  });
  expect(
    complete.tables.find((table) => table.name === "account_trip_cover_preferences")
      ?.rows,
  ).toBe(1);
  expect(
    complete.tables.find((table) => table.name === "ledger_actor_context")?.rows,
  ).toBe(1);
  expect(
    (await workspace.readCensus(completeExternalInventory(workspace))).inventorySha256,
  ).toBe(complete.inventorySha256);
});

it("preserves unknown nonempty data as an explicit whole-dataset blocker", async () => {
  const f = fixture();
  const workspace = await f.newOpener()();
  f.opened[0].sql.exec(
    "CREATE TABLE unregistered_guest_data(value TEXT); INSERT INTO unregistered_guest_data VALUES('retain original');",
  );
  const census = await workspace.readCensus(completeExternalInventory(workspace));
  expect(census.readyForServerPreflight).toBe(false);
  expect(census.inventorySha256).toBeNull();
  expect(census.blockers).toContain("UNSUPPORTED_TABLE:unregistered_guest_data");
  expect(census.tables.find((table) => table.name === "unregistered_guest_data")).toEqual(
    { name: "unregistered_guest_data", rows: 1, sha256: null },
  );
  expect(
    f.opened[0].sql.prepare("SELECT value FROM unregistered_guest_data").get(),
  ).toEqual({ value: "retain original" });
});

it("refuses a foreign owner row rather than relabeling it as Guest data", async () => {
  const f = fixture();
  const workspace = await f.newOpener()();
  f.opened[0].sql
    .prepare(
      "INSERT INTO local_trip_containers(account_id,id,create_operation_id,name,created_at,updated_at) VALUES(?,?,?,'Foreign private Trip','2026-10-29','2026-10-29')",
    )
    .run(randomUUID(), randomUUID(), randomUUID());
  await expect(
    workspace.readCensus(completeExternalInventory(workspace)),
  ).rejects.toThrow("GUEST_CENSUS_FOREIGN_OWNER");
});

it("requires live draft and file attestations from the exact Guest scope and preserves concrete external counts", async () => {
  const f = fixture();
  const workspace = await f.newOpener()();
  const external = completeExternalInventory(workspace);
  await expect(
    workspace.readCensus({ ...external, sourceGuestLocalId: randomUUID() }),
  ).rejects.toThrow("GUEST_CENSUS_EXTERNAL_SCOPE");
  await expect(
    workspace.readCensus({ ...external, generation: external.generation + 1 }),
  ).rejects.toThrow("GUEST_CENSUS_EXTERNAL_SCOPE");
  const file = { id: randomUUID(), sha256: "a".repeat(64), bytes: 125 };
  const draft = { id: randomUUID(), sha256: "b".repeat(64), bytes: 32 };
  const census = await workspace.readCensus({
    ...external,
    files: { status: "COMPLETE", entries: [file] },
    liveDrafts: { status: "COMPLETE", entries: [draft] },
  });
  expect(census.totals).toMatchObject({ files: 1, fileBytes: 125, liveDrafts: 1 });
  await expect(
    workspace.readCensus({
      ...external,
      files: { status: "COMPLETE", entries: [file, file] },
    }),
  ).rejects.toThrow("GUEST_CENSUS_DUPLICATE_EXTERNAL_ID");
});

it("keeps the data digest stable across a new runtime generation but changes it for actual Guest edits", async () => {
  const f = fixture();
  const open = f.newOpener();
  const workspace = await open();
  const trip = { ...tripInput(), syncFormatVersion: 2 as const, destinations: [] };
  await workspace.trips.createTrip(trip);
  const original = await workspace.readCensus(completeExternalInventory(workspace));
  advanceAccountGeneration();
  await expect(
    workspace.readCensus(completeExternalInventory(workspace)),
  ).rejects.toThrow();
  const rebound = await open();
  expect(
    (await rebound.readCensus(completeExternalInventory(rebound))).inventorySha256,
  ).toBe(original.inventorySha256);
  const base = await rebound.trips.readDeferredMetadataEditBase(trip.tripId);
  await rebound.trips.deferMetadataUpdate({
    localActionVersion: 1,
    actionId: randomUUID(),
    operationId: randomUUID(),
    tripId: trip.tripId,
    before: base.metadata,
    after: { ...base.metadata, name: "Changed before preflight" },
  });
  expect(
    (await rebound.readCensus(completeExternalInventory(rebound))).inventorySha256,
  ).not.toBe(original.inventorySha256);
});

it.each(["operation", "entity"] as const)(
  "blocks an unsupported queue %s without silently dropping it",
  async (variant) => {
    const f = fixture();
    const workspace = await f.newOpener()();
    await workspace.trips.createTrip(tripInput());
    const sql = f.opened[0].sql;
    const row = sql.prepare("SELECT * FROM sync_operations").get()!;
    const columns = Object.keys(row);
    const next = {
      ...row,
      id: randomUUID(),
      idempotency_key: randomUUID(),
      ...(variant === "operation"
        ? { operation_type: "UNREGISTERED_MUTATION" }
        : { entity_type: "FUTURE_ENTITY" }),
    };
    sql
      .prepare(
        `INSERT INTO sync_operations(${columns.join(",")}) VALUES(${columns.map(() => "?").join(",")})`,
      )
      .run(...(columns.map((key) => next[key as keyof typeof next]) as never[]));
    const census = await workspace.readCensus(completeExternalInventory(workspace));
    expect(census.blockers).toContain("UNSUPPORTED_OPERATION");
    expect(census.inventorySha256).toBeNull();
    expect(census.tables.find((table) => table.name === "sync_operations")?.rows).toBe(2);
  },
);

it("rejects a same-Guest preference that points outside its owned Trip set", async () => {
  const f = fixture();
  const workspace = await f.newOpener()();
  f.opened[0].sql
    .prepare(
      "INSERT INTO account_trip_cover_preferences(account_id,trip_id,updated_at) VALUES(?,?,'2026-10-29')",
    )
    .run(f.guestId, randomUUID());
  await expect(
    workspace.readCensus(completeExternalInventory(workspace)),
  ).rejects.toThrow("GUEST_CENSUS_FOREIGN_TRIP");
});

it.each(["foreign trip", "non-P1 create", "unregistered P1 command"] as const)(
  "does not qualify a %s Core intent for whole-dataset preflight",
  async (variant) => {
    const f = fixture();
    const workspace = await f.newOpener()();
    const trip = tripInput();
    await workspace.trips.createTrip(trip);
    const draft = await workspace.plan.createDraft(trip.tripId);
    await workspace.plan.save(draft, {
      ...draft.fields,
      title: "Original",
      startDate: trip.startDate,
    });
    const sql = f.opened[0].sql;
    const row = sql.prepare("SELECT * FROM trip_core_pending_intents").get()!;
    const intent = JSON.parse(row.canonical_intent_text as string);
    if (variant === "foreign trip") intent.tripId = randomUUID();
    else if (variant === "non-P1 create") intent.payload.family = "P6";
    else {
      intent.command = "SET_ITEM_STATUS";
      intent.payload = { status: "completed" };
    }
    // Retain the real schema's immutable UPDATE guard; insert a separate malformed fixture.
    intent.operationId = randomUUID();
    const columns = Object.keys(row);
    const next = {
      ...row,
      operation_id: intent.operationId,
      queue_operation_id: intent.operationId,
      canonical_intent_text: JSON.stringify(intent),
    };
    sql
      .prepare(
        `INSERT INTO trip_core_pending_intents(${columns.join(",")}) VALUES(${columns.map(() => "?").join(",")})`,
      )
      .run(...(columns.map((key) => next[key as keyof typeof next]) as never[]));
    const read = workspace.readCensus(completeExternalInventory(workspace));
    if (variant === "foreign trip")
      await expect(read).rejects.toThrow("GUEST_CENSUS_INTENT_SCOPE");
    else {
      const census = await read;
      expect(census.readyForServerPreflight).toBe(false);
      expect(census.inventorySha256).toBeNull();
      expect(census.blockers).toContain(
        variant === "non-P1 create"
          ? "UNSUPPORTED_CORE_FAMILY"
          : "UNSUPPORTED_CORE_INTENT",
      );
    }
  },
);

// Synthetic disk fixtures validate only this reader, never Native Guest file production/adoption.
async function captureFixture(
  f: ReturnType<typeof fixture>,
  options: {
    owner?: string;
    tripId?: string | null;
    captureId?: string;
    payloadId?: string;
    bytes?: Uint8Array;
    sha256?: string;
    orphan?: boolean;
  } = {},
) {
  const owner = options.owner ?? f.guestId,
    captureId = options.captureId ?? randomUUID(),
    payloadId = options.payloadId ?? randomUUID();
  const bytes = options.bytes ?? new TextEncoder().encode("Guest original 旅程");
  const sha256 = options.sha256 ?? (await tripCoreSha256Hex(bytes));
  const sql = f.opened[0].sql;
  if (
    !sql
      .prepare("SELECT 1 FROM local_capture_payloads WHERE account_id=? AND id=?")
      .get(owner, payloadId)
  )
    sql
      .prepare(
        "INSERT INTO local_capture_payloads(account_id,id,byte_count,sha256,bytes) VALUES(?,?,CAST(? AS INTEGER),?,?)",
      )
      .run(owner, payloadId, bytes.byteLength, sha256, bytes);
  const tripId = options.tripId ?? null;
  if (!options.orphan)
    sql
      .prepare(
        "INSERT INTO local_capture_inbox(account_id,id,payload_id,kind,original_filename,declared_content_type,created_at,trip_id,state,revision) VALUES(?,?,?,'TEXT',NULL,'text/plain','2026-10-29T00:00:00.000Z',?,?,1)",
      )
      .run(owner, captureId, payloadId, tripId, tripId === null ? "INBOX" : "ASSIGNED");
  return { captureId, payloadId, bytes, sha256 };
}

it("reports an empty Capture family without claiming all Guest files or disk directories are empty", async () => {
  const f = fixture(),
    workspace = await f.newOpener()();
  const result = await workspace.readCaptureInventory();
  expect(result).toMatchObject({
    coverage: "CAPTURE_ONLY",
    status: "CAPTURE_COMPLETE",
    totalPayloads: 0,
    verifiedBytes: 0,
    entries: [],
  });
  expect((await workspace.readCensus()).readyForServerPreflight).toBe(false);
});

it("verifies Guest originals through the owning load seam and retains revisions/metadata hashes without exposing raw bytes", async () => {
  const f = fixture(),
    workspace = await f.newOpener()(),
    trip = tripInput();
  await workspace.trips.createTrip(trip);
  const first = await captureFixture(f, {
    tripId: trip.tripId,
    payloadId: "opaque/payload:id",
    captureId: "opaque-capture",
  });
  await captureFixture(f, { payloadId: first.payloadId });
  const before = f.opened[0].sql
    .prepare("SELECT count(*) AS n FROM sync_operations")
    .get();
  const result = await workspace.readCaptureInventory();
  expect(result.status).toBe("CAPTURE_COMPLETE");
  expect(result.entries).toHaveLength(1);
  expect(result.verifiedBytes).toBe(first.bytes.byteLength);
  expect(result.entries[0]).toMatchObject({
    id: first.payloadId,
    sha256: first.sha256,
    bytes: first.bytes.byteLength,
  });
  expect(result.entries[0].references).toHaveLength(2);
  expect(
    result.entries[0].references.find(
      (reference) => reference.captureId === first.captureId,
    ),
  ).toMatchObject({
    captureId: first.captureId,
    tripId: trip.tripId,
    revision: 1,
    kind: "TEXT",
  });
  expect(JSON.stringify(result)).not.toContain("Guest original");
  expect((await workspace.readCaptureInventory()).inventorySha256).toBe(
    result.inventorySha256,
  );
  expect(
    f.opened[0].sql.prepare("SELECT count(*) AS n FROM sync_operations").get(),
  ).toEqual(before);
  const full = await workspace.readCensus(completeExternalInventory(workspace));
  expect(full.blockers).toContain("UNSUPPORTED_TABLE:local_capture_payloads");
  expect(full.readyForServerPreflight).toBe(false);
});

it("blocks orphan Guest payloads and retains their exact bytes without adopting a partial file selection", async () => {
  const f = fixture(),
    workspace = await f.newOpener()();
  const original = await captureFixture(f, { orphan: true });
  const result = await workspace.readCaptureInventory();
  expect(result).toMatchObject({
    status: "BLOCKED",
    orphanPayloads: 1,
    totalPayloads: 1,
    inventorySha256: null,
    blockers: ["ORPHAN_CAPTURE_PAYLOAD"],
  });
  expect(
    f.opened[0].sql.prepare("SELECT bytes FROM local_capture_payloads").get()?.bytes,
  ).toEqual(original.bytes);
});

it.each(["foreign owner", "foreign trip", "wrong hash", "invalid UTF8"] as const)(
  "rejects %s before qualifying the Capture family",
  async (variant) => {
    const f = fixture(),
      workspace = await f.newOpener()();
    await captureFixture(f, {
      ...(variant === "foreign owner" ? { owner: randomUUID() } : {}),
      ...(variant === "foreign trip" ? { tripId: randomUUID() } : {}),
      ...(variant === "wrong hash" ? { sha256: "b".repeat(64) } : {}),
      ...(variant === "invalid UTF8" ? { bytes: new Uint8Array([255]) } : {}),
    });
    await expect(workspace.readCaptureInventory()).rejects.toThrow();
  },
);

it("rejects a stale Guest reader when the same UUID is now an Account, without returning file metadata", async () => {
  const f = fixture(),
    workspace = await f.newOpener()();
  await captureFixture(f);
  f.afterRead(() => {
    f.setPrincipal({ kind: "ACCOUNT", accountId: f.guestId });
    advanceAccountGeneration();
  });
  await expect(workspace.readCaptureInventory()).rejects.toThrow();
  f.setPrincipal({ kind: "GUEST", localId: f.guestId });
  const rebound = await f.newOpener()();
  expect((await rebound.readCaptureInventory()).entries).toHaveLength(1);
});

it("freezes real Guest Trip/P1 writes while its owning inventory stays readable; release resumes the same draft", async () => {
  const f = fixture(),
    workspace = await f.newOpener()();
  const input = tripInput();
  await workspace.trips.createTrip(input);
  const draft = await workspace.plan.createDraft(input.tripId);
  const lease = await workspace.freezeForInventory();
  const before = (await lease.readCensus()).tables;
  await expect(workspace.trips.createTrip(tripInput())).rejects.toThrow(
    "GUEST_INVENTORY_FROZEN",
  );
  await expect(workspace.trips.selectBuiltInCover(input.tripId, null)).rejects.toThrow(
    "GUEST_INVENTORY_FROZEN",
  );
  await expect(
    workspace.plan.save(draft, {
      ...draft.fields,
      title: "Held draft",
      startDate: input.startDate,
    }),
  ).rejects.toThrow("GUEST_INVENTORY_FROZEN");
  expect((await lease.readCensus()).tables).toEqual(before);
  expect((await lease.readCaptureInventory()).coverage).toBe("CAPTURE_ONLY");
  await expect(workspace.freezeForInventory()).rejects.toThrow(
    "GUEST_INVENTORY_FREEZE_ACTIVE",
  );
  expect(await lease.release()).toBe(true);
  expect(await lease.release()).toBe(false);
  const saved = await workspace.plan.save(draft, {
    ...draft.fields,
    title: "Held draft",
    startDate: input.startDate,
  });
  expect(saved.localStatus).toBe("PENDING");
  await expect(lease.readCensus()).rejects.toThrow("GUEST_INVENTORY_FREEZE_RELEASED");
});
it("shares the write fence across two workspace openers of the same Guest", async () => {
  const f = fixture(),
    a = await f.newOpener()(),
    b = await f.newOpener()();
  const first = await a.freezeForInventory();
  await expect(b.trips.createTrip(tripInput())).rejects.toThrow("GUEST_INVENTORY_FROZEN");
  await expect(b.freezeForInventory()).rejects.toThrow("GUEST_INVENTORY_FREEZE_ACTIVE");
  await first.release();
  const second = await b.freezeForInventory();
  expect(await first.release()).toBe(false);
  await expect(a.trips.createTrip(tripInput())).rejects.toThrow("GUEST_INVENTORY_FROZEN");
  await second.release();
  await a.trips.createTrip(tripInput());
});
it("waits for the currently committing Guest write before taking its inventory freeze", async () => {
  const f = fixture(),
    workspace = await f.newOpener()();
  let pending!: ReturnType<typeof workspace.freezeForInventory>;
  f.afterTripInsert(() => {
    pending = workspace.freezeForInventory();
  });
  await workspace.trips.createTrip(tripInput());
  const lease = await pending;
  expect((await lease.readCensus()).totals.trips).toBe(1);
  await lease.release();
});
it("rejects a stale freeze after the principal changes without opening an Account vault", async () => {
  const f = fixture(),
    workspace = await f.newOpener()(),
    lease = await workspace.freezeForInventory();
  f.setPrincipal({ kind: "ACCOUNT", accountId: randomUUID() });
  await expect(lease.readCensus()).rejects.toThrow("GUEST_LOCAL_SCOPE_CHANGED");
  await expect(lease.release()).rejects.toThrow("GUEST_LOCAL_SCOPE_CHANGED");
});

it("recovers an obsolete prepublication freeze only through a new current Guest scope", async () => {
  const f = fixture(),
    original = await f.newOpener()(),
    old = await original.freezeForInventory();
  advanceAccountGeneration();
  const current = await f.newOpener()(),
    lease = await current.freezeForInventory();
  await expect(old.release()).rejects.toThrow("Account changed");
  await expect(current.trips.createTrip(tripInput())).rejects.toThrow(
    "GUEST_INVENTORY_FROZEN",
  );
  await lease.release();
  await current.trips.createTrip(tripInput());
});

async function preparedPublication(
  f: ReturnType<typeof fixture>,
  workspace: Awaited<ReturnType<ReturnType<typeof f.newOpener>>>,
  schemaId:
    | "otr.auth.guest-adoption-recovery/1"
    | "otr.auth.guest-adoption-recovery/2" = "otr.auth.guest-adoption-recovery/1",
) {
  const recovery = createGuestAdoptionRecovery({
    scope: workspace.scope,
    files: f.files,
    assertGuest: async () => undefined,
  });
  const preparation = {
    schemaId,
    sourceKind: "GUEST" as const,
    sourceGuestLocalId: f.guestId,
    adoptionId: randomUUID(),
    targetAccountId: randomUUID(),
    checkpoint: "PREPARED" as const,
    inventorySha256: "a".repeat(64),
    tripIds: [],
    drafts: [],
  };
  const prepared = await recovery.prepare(preparation);
  return { recovery, preparation, prepared: prepared! };
}
it.each([
  "otr.auth.guest-adoption-recovery/1",
  "otr.auth.guest-adoption-recovery/2",
] as const)(
  "restores a publication hold from %s disk checkpoint without process memory",
  async (schemaId) => {
    const f = fixture(),
      original = await f.newOpener()();
    await original.trips.createTrip(tripInput());
    const { preparation, prepared } = await preparedPublication(f, original, schemaId);
    expect(hasGuestPublicationHold(f.guestId)).toBe(false);
    // Component recovery fixture only: no server request, Provider identity or Adoption PASS.
    await f.files.create(
      preparation.adoptionId,
      "publish-requested",
      canonicalCoreJson({
        schemaId: preparation.schemaId,
        sourceKind: "GUEST",
        sourceGuestLocalId: f.guestId,
        adoptionId: preparation.adoptionId,
        targetAccountId: preparation.targetAccountId,
        checkpoint: "PUBLISH_REQUESTED",
        preparationSha256: prepared.preparationSha256,
      } as Json),
    );
    f.close();
    advanceAccountGeneration();
    const opensBefore = f.open.mock.calls.length;
    await expect(f.newOpener()()).rejects.toThrow("GUEST_PUBLICATION_STATUS_REQUIRED");
    expect(f.open).toHaveBeenCalledTimes(opensBefore);
    const readonly = new DatabaseSync(f.databasePath, { readOnly: true });
    try {
      expect(
        readonly.prepare("SELECT count(*) AS n FROM local_trip_containers").get(),
      ).toEqual({ n: 1 });
    } finally {
      readonly.close();
    }
  },
);
it("immediately fences existing Guest repository references and refuses inventory release after publication request", async () => {
  const f = fixture(),
    workspace = await f.newOpener()(),
    lease = await workspace.freezeForInventory();
  const { recovery, preparation, prepared } = await preparedPublication(f, workspace);
  await recovery.requestPublication(
    preparation.adoptionId,
    preparation.targetAccountId,
    prepared.preparationSha256,
  );
  await expect(lease.release()).rejects.toThrow("GUEST_PUBLICATION_STATUS_REQUIRED");
  await expect(workspace.trips.createTrip(tripInput())).rejects.toThrow(
    "GUEST_PUBLICATION_STATUS_REQUIRED",
  );
  await expect(
    recovery.cancelBeforePublication(preparation.adoptionId, preparation.targetAccountId),
  ).rejects.toThrow("GUEST_ADOPTION_AUTHORITATIVE_STATUS_REQUIRED");
  expect((await lease.readCensus()).totals.trips).toBe(0);
});
it("keeps recovery corruption fail-closed for both new and already-open Guest handles", async () => {
  const f = fixture(),
    workspace = await f.newOpener()();
  await f.files.create(randomUUID(), "prepared", "{}");
  await expect(f.newOpener()()).rejects.toThrow();
  await expect(workspace.trips.createTrip(tripInput())).rejects.toThrow(
    "GUEST_PUBLICATION_STATUS_REQUIRED",
  );
});
it("does not treat a cancelled prepublication attempt as a publication request", async () => {
  const f = fixture(),
    workspace = await f.newOpener()();
  const { recovery, preparation } = await preparedPublication(f, workspace);
  await recovery.cancelBeforePublication(
    preparation.adoptionId,
    preparation.targetAccountId,
  );
  const restored = await f.newOpener()();
  expect(await restored.inspectPublicationRequests()).toEqual([]);
  await restored.trips.createTrip(tripInput());
});

it("serializes opening and migration checks before a queued publication checkpoint", async () => {
  const f = fixture(),
    original = await f.newOpener()();
  const { recovery, preparation, prepared } = await preparedPublication(f, original);
  let entered!: () => void, release!: () => void;
  const ready = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  const events: string[] = [];
  f.open.mockImplementationOnce(async (name) => {
    events.push("OPEN_ENTER");
    entered();
    await waiting;
    events.push("OPEN_FINISHED");
    return f.connect(name);
  });
  f.afterRead(() => {
    events.push("MIGRATIONS_CHECKED");
  });
  const create = f.files.create;
  f.files.create = async (id, checkpoint, text) => {
    if (checkpoint === "publish-requested") events.push("PUBLISH_REQUESTED");
    await create(id, checkpoint, text);
  };
  const opening = f.newOpener()();
  await ready;
  const publishing = recovery.requestPublication(
    preparation.adoptionId,
    preparation.targetAccountId,
    prepared.preparationSha256,
  );
  expect(hasGuestPublicationHold(f.guestId)).toBe(false);
  release();
  const opened = await opening;
  await publishing;
  expect(events).toEqual([
    "OPEN_ENTER",
    "OPEN_FINISHED",
    "MIGRATIONS_CHECKED",
    "PUBLISH_REQUESTED",
  ]);
  await expect(opened.trips.createTrip(tripInput())).rejects.toThrow(
    "GUEST_PUBLICATION_STATUS_REQUIRED",
  );
});

it("does not apply one Guest's recovery hold or files to another Guest scope", async () => {
  const f = fixture(),
    a = await f.newOpener()();
  const { recovery, preparation, prepared } = await preparedPublication(f, a);
  await recovery.requestPublication(
    preparation.adoptionId,
    preparation.targetAccountId,
    prepared.preparationSha256,
  );
  f.setPrincipal({ kind: "GUEST", localId: randomUUID() });
  advanceAccountGeneration();
  const b = await f.newOpener()();
  expect(await b.inspectPublicationRequests()).toEqual([]);
  await b.trips.createTrip(tripInput());
  expect(await b.trips.listTrips()).toHaveLength(1);
});

it.each(["local_trip_containers", "account_trip_cover_preferences"])(
  "blocks retained/unknown cover refs in %s without rewriting the original",
  async (table) => {
    const f = fixture(),
      workspace = await f.newOpener()(),
      trip = tripInput();
    await workspace.trips.createTrip(trip);
    const sql = f.opened[0].sql;
    for (const cover of [`photo-${randomUUID()}`, "unknown-retained-cover"]) {
      sql.prepare(`UPDATE ${table} SET selected_cover_asset_id=?`).run(cover);
      if (table === "local_trip_containers")
        sql
          .prepare(
            "UPDATE account_trip_cover_preferences SET selected_cover_asset_id=NULL",
          )
          .run();
      const census = await workspace.readCensus(completeExternalInventory(workspace));
      expect(census.readyForServerPreflight).toBe(false);
      expect(census.blockers).toContain("UNSUPPORTED_GUEST_COVER_REFERENCE");
      expect(
        sql.prepare(`SELECT selected_cover_asset_id AS cover FROM ${table}`).get(),
      ).toEqual({ cover });
    }
  },
);
it("permits registered static owner-photo assets without treating their names as retained device photos", async () => {
  const f = fixture(),
    workspace = await f.newOpener()(),
    trip = tripInput();
  await workspace.trips.createTrip(trip);
  await workspace.trips.selectBuiltInCover(trip.tripId, "owner-photo-a348f66b8ca5");
  expect(
    (await workspace.readCensus(completeExternalInventory(workspace)))
      .readyForServerPreflight,
  ).toBe(true);
});
it("checks cover references inside the owning deferred operation even when both Trip cover columns are null", async () => {
  const f = fixture(),
    workspace = await f.newOpener()(),
    trip = { ...tripInput(), syncFormatVersion: 2 as const, destinations: [] };
  await workspace.trips.createTrip(trip);
  const base = await workspace.trips.readDeferredMetadataEditBase(trip.tripId);
  const action = {
    localActionVersion: 1 as const,
    actionId: randomUUID(),
    operationId: randomUUID(),
    tripId: trip.tripId,
    before: base.metadata,
    after: { ...base.metadata, name: "Guest edited" },
  };
  await workspace.trips.deferMetadataUpdate(action);
  const sql = f.opened[0].sql;
  const original = sql
    .prepare("SELECT payload_json AS payload FROM sync_operations WHERE id=?")
    .get(action.actionId) as { payload: string };
  for (const cover of [`photo-${randomUUID()}`, "unknown-retained-cover"]) {
    const payload = JSON.stringify({
      ...JSON.parse(original.payload),
      cover: { before: null, after: cover },
    });
    sql
      .prepare("UPDATE sync_operations SET payload_json=? WHERE id=?")
      .run(payload, action.actionId);
    const census = await workspace.readCensus(completeExternalInventory(workspace));
    expect(census.readyForServerPreflight).toBe(false);
    expect(census.blockers).toContain("UNSUPPORTED_GUEST_COVER_REFERENCE");
    expect(
      sql
        .prepare("SELECT payload_json AS payload FROM sync_operations WHERE id=?")
        .get(action.actionId),
    ).toEqual({ payload });
  }
});

it("derives a scoped registered-files-zero qualification from real frozen readers, not supplied COMPLETE metadata", async () => {
  const f = fixture(),
    workspace = await f.newOpener()(),
    trip = tripInput();
  await workspace.trips.createTrip(trip);
  const draft = await workspace.plan.createDraft(trip.tripId);
  await workspace.plan.save(draft, {
    ...draft.fields,
    title: "Qualified Guest P1",
    startDate: trip.startDate,
  });
  expect("readRegisteredFileQualification" in workspace).toBe(false);
  const lease = await workspace.freezeForInventory();
  const proof = await lease.readRegisteredFileQualification();
  expect(proof).toMatchObject({
    schemaId: "otr.auth.guest-registered-file-qualification/1",
    scope: workspace.scope,
    capabilityVersion: "otr.auth.guest-trip-p1-no-file-producers/1",
    coverage: "CURRENT_GUEST_TRIP_P1_REGISTERED_FILES",
    registeredFileCount: 0,
    entries: [],
    physicalDiskEmptyClaim: false,
    accountDirectoriesInspected: false,
  });
  expect(proof.sourceTablesSha256).toMatch(/^[a-f0-9]{64}$/);
  await lease.release();
  await expect(lease.readRegisteredFileQualification()).rejects.toThrow(
    "GUEST_INVENTORY_FREEZE_RELEASED",
  );
});
it.each(["unknown family", "Capture", "photo cover"])(
  "keeps registered-file qualification closed for %s even if a caller supplies empty metadata",
  async (reason) => {
    const f = fixture(),
      workspace = await f.newOpener()(),
      trip = tripInput();
    await workspace.trips.createTrip(trip);
    if (reason === "unknown family")
      f.opened[0].sql.exec(
        "CREATE TABLE unknown_file_refs(id TEXT); INSERT INTO unknown_file_refs VALUES('retained-unknown-reference')",
      );
    if (reason === "Capture") await captureFixture(f);
    if (reason === "photo cover")
      f.opened[0].sql
        .prepare("UPDATE account_trip_cover_preferences SET selected_cover_asset_id=?")
        .run(`photo-${randomUUID()}`);
    const lease = await workspace.freezeForInventory();
    await expect(
      (lease.readRegisteredFileQualification as any)(
        completeExternalInventory(workspace),
      ),
    ).rejects.toThrow("GUEST_REGISTERED_FILES_QUALIFICATION_REQUIRED");
    await lease.release();
    expect(await workspace.trips.listTrips()).toHaveLength(1);
  },
);
it("rejects registered-file qualification after a same-UUID switch to Account kind", async () => {
  const f = fixture(),
    workspace = await f.newOpener()();
  const lease = await workspace.freezeForInventory();
  f.setPrincipal({ kind: "ACCOUNT", accountId: f.guestId });
  await expect(lease.readRegisteredFileQualification()).rejects.toThrow(
    "GUEST_LOCAL_SCOPE_CHANGED",
  );
  f.setPrincipal({ kind: "GUEST", localId: f.guestId });
  await lease.release();
});

async function handoffFixture() {
  const f = fixture(),
    workspace = await f.newOpener()();
  const trip = { ...tripInput(), syncFormatVersion: 2 as const, destinations: [] };
  await workspace.trips.createTrip(trip);
  const base = await workspace.trips.readDeferredMetadataEditBase(trip.tripId);
  const action = {
    localActionVersion: 1 as const,
    actionId: randomUUID(),
    operationId: randomUUID(),
    tripId: trip.tripId,
    before: base.metadata,
    after: { ...base.metadata, name: "Guest deferred metadata" },
  };
  await workspace.trips.deferMetadataUpdate(action);
  const plan = await workspace.plan.createDraft(trip.tripId);
  const saved = await workspace.plan.save(plan, {
    ...plan.fields,
    title: "Guest committed P1",
    startDate: trip.startDate,
  });
  const draft = await workspace.plan.read(trip.tripId, saved.itemId);
  const assertScope = async (scope: typeof workspace.scope) => {
    if (
      scope.localId !== workspace.scope.localId ||
      scope.generation !== workspace.scope.generation ||
      scope.generation !== getAccountGeneration()
    )
      throw Error("OLD_UI_SCOPE");
  };
  const trips = createGuestTripDraftInventory(assertScope),
    p1 = createGuestP1DraftInventory(assertScope);
  const tripResume = vi.fn(),
    p1Resume = vi.fn();
  const tripSnapshot = {
    schemaId: "otr.auth.guest-trip-draft/1" as const,
    draftId: randomUUID(),
    tripId: trip.tripId,
    mode: "EDIT" as const,
    value: {
      fields: {
        before: {
          name: action.after.name,
          destination: null,
          startDate: trip.startDate,
          endDate: trip.endDate,
        },
        beforeCover: null as string | null,
        draftCover: null as string | null,
        coverChanged: false,
        initialDestinations: [],
        destinationItems: [],
        destinationsBefore: [],
        name: "  Unsubmitted Trip edit  ",
        destination: "",
        start: trip.startDate,
        end: trip.endDate,
      },
      context: {
        tripId: trip.tripId,
        syncFormatVersion: 2 as const,
        metadataBase: null,
        deferredMetadataBase: action.after,
        deferredActionId: randomUUID(),
      },
    },
  };
  trips.register({
    freeze: () => ({
      snapshot: structuredClone(tripSnapshot),
      isCurrent: () => true,
      resume: tripResume,
    }),
  });
  p1.register({
    freeze: () => ({
      snapshot: {
        schemaId: "otr.auth.guest-p1-draft/1",
        tripId: trip.tripId,
        itemId: draft.itemId,
        mode: "EDIT",
        fields: { ...draft.fields, title: "  Unsubmitted P1 edit  " },
        initialFields: draft.fields,
        firstAttempt: null,
        placeSelection: null,
      },
      isCurrent: () => true,
      resume: p1Resume,
    }),
  });
  const deps = { openWorkspace: async () => workspace, tripDrafts: trips, p1Drafts: p1 };
  return {
    f,
    workspace,
    trip,
    trips,
    p1,
    tripResume,
    p1Resume,
    tripSnapshot,
    saved,
    deps,
  };
}
it("combines actual Guest Trip/P1/deferred SQL with both UI snapshots and a calculated file qualification under one held source", async () => {
  const f = await handoffFixture();
  const inventory = await createGuestHandoffInventory(f.deps)();
  expect(inventory.cloudAuthority).toBe(false);
  expect(inventory.census.readyForServerPreflight).toBe(true);
  expect(inventory.census.tripIds).toEqual([f.trip.tripId]);
  expect(inventory.census.totals).toMatchObject({
    trips: 1,
    people: 1,
    p1Items: 1,
    files: 0,
    fileBytes: 0,
    liveDrafts: 2,
  });
  expect(inventory.drafts).toHaveLength(2);
  expect(
    inventory.drafts.map((entry) => JSON.parse(entry.canonicalText).schemaId).sort(),
  ).toEqual(["otr.auth.guest-p1-draft/1", "otr.auth.guest-trip-draft/1"]);
  expect(Object.isFrozen(inventory.census.totals)).toBe(true);
  expect(Object.isFrozen(inventory.drafts[0])).toBe(true);
  await expect(f.workspace.trips.listTrips()).rejects.toThrow("GUEST_INVENTORY_FROZEN");
  await inventory.assertCurrent();
  await Promise.all([
    inventory.resumeGuestBeforePublication(),
    inventory.resumeGuestBeforePublication(),
  ]);
  expect(f.tripResume).toHaveBeenCalledOnce();
  expect(f.p1Resume).toHaveBeenCalledOnce();
  await expect(inventory.assertCurrent()).rejects.toThrow(
    "GUEST_HANDOFF_INVENTORY_RELEASED",
  );
  expect(await f.workspace.trips.listTrips()).toHaveLength(1);
  expect(
    f.f.opened[0].sql.prepare("SELECT count(*) AS n FROM sync_operations").get(),
  ).toEqual({ n: 3 });
});
it.each(["live photo ref", "unconfirmed picker", "unknown persisted family"])(
  "resumes the same source and every frozen editor after unsupported %s",
  async (reason) => {
    const f = await handoffFixture();
    if (reason === "live photo ref")
      f.tripSnapshot.value.fields.beforeCover = `photo-${randomUUID()}`;
    if (reason === "unconfirmed picker")
      f.p1.register({
        freeze() {
          throw Error("UNCONFIRMED_PICKER");
        },
      });
    if (reason === "unknown persisted family")
      f.f.opened[0].sql.exec(
        "CREATE TABLE unsupported_guest_file(value TEXT); INSERT INTO unsupported_guest_file VALUES('retain original')",
      );
    await expect(createGuestHandoffInventory(f.deps)()).rejects.toThrow();
    expect(f.tripResume).toHaveBeenCalledOnce();
    expect(f.p1Resume).toHaveBeenCalledOnce();
    expect(await f.workspace.trips.listTrips()).toHaveLength(1);
  },
);
it("requires authoritative status and retains all source/UI locks after a publish-request marker", async () => {
  const f = await handoffFixture(),
    inventory = await createGuestHandoffInventory(f.deps)();
  const recovery = createGuestAdoptionRecovery({
    scope: inventory.scope,
    files: f.f.files,
    assertGuest: async () => undefined,
  });
  const input = {
    schemaId: "otr.auth.guest-adoption-recovery/2" as const,
    sourceKind: "GUEST" as const,
    sourceGuestLocalId: inventory.scope.localId,
    adoptionId: randomUUID(),
    targetAccountId: randomUUID(),
    checkpoint: "PREPARED" as const,
    inventorySha256: inventory.census.inventorySha256!,
    tripIds: [...inventory.census.tripIds],
    drafts: [...inventory.drafts],
  };
  const prepared = await recovery.prepare(input);
  await recovery.requestPublication(
    input.adoptionId,
    input.targetAccountId,
    prepared!.preparationSha256,
  );
  await expect(inventory.assertCurrent()).rejects.toThrow(
    "GUEST_HANDOFF_STATUS_REQUIRED",
  );
  await expect(inventory.resumeGuestBeforePublication()).rejects.toThrow(
    "GUEST_HANDOFF_STATUS_REQUIRED",
  );
  expect(f.tripResume).not.toHaveBeenCalled();
  expect(f.p1Resume).not.toHaveBeenCalled();
  await expect(f.workspace.trips.listTrips()).rejects.toThrow(
    "GUEST_PUBLICATION_STATUS_REQUIRED",
  );
});
it("rejects a source row changed between qualification and final census and releases the invalid inventory", async () => {
  const f = await handoffFixture();
  const openWorkspace = async () => ({
    ...f.workspace,
    freezeForInventory: async () => {
      const lease = await f.workspace.freezeForInventory();
      return {
        ...lease,
        readTripP1Source: async () => {
          const proof = await lease.readTripP1Source();
          f.f.opened[0].sql
            .prepare("UPDATE local_trip_containers SET name='retained concurrent change'")
            .run();
          return proof;
        },
      };
    },
  });
  await expect(
    createGuestHandoffInventory({ ...f.deps, openWorkspace })(),
  ).rejects.toThrow("GUEST_HANDOFF_DATASET_CHANGED_OR_UNSUPPORTED");
  expect(f.tripResume).toHaveBeenCalledOnce();
  expect(f.p1Resume).toHaveBeenCalledOnce();
  expect((await f.workspace.trips.getTrip(f.trip.tripId))!.name).toBe(
    "retained concurrent change",
  );
});

it("retires superseded editor leases after an Account transition without unlocking another Guest scope", async () => {
  const f = await handoffFixture(),
    inventory = await createGuestHandoffInventory(f.deps)();
  f.f.setPrincipal({ kind: "ACCOUNT", accountId: randomUUID() });
  advanceAccountGeneration();
  await expect(inventory.resumeGuestBeforePublication()).rejects.toThrow(
    "GUEST_HANDOFF_INVENTORY_RECOVERY_REQUIRED",
  );
  expect(f.tripResume).toHaveBeenCalledOnce();
  expect(f.p1Resume).toHaveBeenCalledOnce();
  await expect(inventory.assertCurrent()).rejects.toThrow(
    "GUEST_HANDOFF_INVENTORY_RELEASED",
  );
  f.f.setPrincipal({ kind: "GUEST", localId: f.f.guestId });
  const recovered = await f.f.newOpener()();
  expect((await recovered.trips.listTrips())[0].id).toBe(f.trip.tripId);
});

it("serializes a queued publication marker after UI resume under the source release gate", async () => {
  const f = await handoffFixture(),
    events: string[] = [];
  let finishResume!: () => void;
  const waiting = new Promise<void>((resolve) => {
    finishResume = resolve;
  });
  const inventory = await createGuestHandoffInventory({
    ...f.deps,
    tripDrafts: {
      freeze: async (scope) => {
        const lease = await f.trips.freeze(scope);
        return {
          ...lease,
          resume: async () => {
            events.push("UI_RESUME_BEGIN");
            await waiting;
            await lease.resume();
            events.push("UI_RESUMED");
          },
        };
      },
    },
  })();
  const create = f.f.files.create.bind(f.f.files);
  f.f.files.create = async (...args) => {
    if (args[1] === "publish-requested") events.push("PUBLISH_MARKER");
    return create(...args);
  };
  const recovery = createGuestAdoptionRecovery({
    scope: inventory.scope,
    files: f.f.files,
    assertGuest: async () => undefined,
  });
  const input = {
    schemaId: "otr.auth.guest-adoption-recovery/2" as const,
    sourceKind: "GUEST" as const,
    sourceGuestLocalId: inventory.scope.localId,
    adoptionId: randomUUID(),
    targetAccountId: randomUUID(),
    checkpoint: "PREPARED" as const,
    inventorySha256: inventory.census.inventorySha256!,
    tripIds: [...inventory.census.tripIds],
    drafts: [...inventory.drafts],
  };
  const prepared = await recovery.prepare(input);
  const resuming = inventory.resumeGuestBeforePublication();
  await vi.waitFor(() => expect(events).toContain("UI_RESUME_BEGIN"));
  const publishing = recovery.requestPublication(
    input.adoptionId,
    input.targetAccountId,
    prepared!.preparationSha256,
  );
  for (let i = 0; i < 12; i++) await Promise.resolve();
  expect(events).not.toContain("PUBLISH_MARKER");
  finishResume();
  await Promise.all([resuming, publishing]);
  expect(events.indexOf("UI_RESUMED")).toBeLessThan(events.indexOf("PUBLISH_MARKER"));
  await expect(inventory.assertCurrent()).rejects.toThrow(
    "GUEST_HANDOFF_INVENTORY_RELEASED",
  );
  await expect(f.workspace.trips.listTrips()).rejects.toThrow(
    "GUEST_PUBLICATION_STATUS_REQUIRED",
  );
  // Ordering fixture only: no network publisher; cancelled inventory cannot grant publication.
});

it("restores a journal-verified Guest Create after actual file close/reopen and saves only through its new workspace repository", async () => {
  const network = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
    throw Error("NETWORK_FORBIDDEN");
  });
  const f = fixture(),
    workspace = await f.newOpener()();
  const input = { ...tripInput(), syncFormatVersion: 2 as const, destinations: [] };
  await workspace.trips.createTrip(input);
  const draft = await workspace.plan.createDraft(input.tripId);
  const snapshot = {
    schemaId: "otr.auth.guest-p1-draft/1" as const,
    tripId: input.tripId,
    itemId: draft.itemId,
    mode: "CREATE" as const,
    fields: {
      ...draft.fields,
      title: "  恢复🚆" + "a".repeat(197) + "  ",
      location: "  🚆" + "b".repeat(499) + "  ",
      startDate: "2026-",
    },
    initialFields: draft.fields,
    firstAttempt: null,
    placeSelection: null,
  };
  const canonicalText = canonicalCoreJson(snapshot as Json),
    bytes = new TextEncoder().encode(canonicalText);
  const adoptionId = randomUUID(),
    targetAccountId = randomUUID();
  const openJournal = (scope: typeof workspace.scope) =>
    createGuestAdoptionRecovery({
      scope,
      files: f.files,
      assertGuest: async () => {
        if (scope.localId !== f.guestId || scope.generation !== getAccountGeneration())
          throw Error("WRONG_GUEST");
      },
    });
  // Component checkpoint fixture; this digest grants neither inventory nor server authority.
  await openJournal(workspace.scope).prepare({
    schemaId: "otr.auth.guest-adoption-recovery/2",
    sourceKind: "GUEST",
    sourceGuestLocalId: f.guestId,
    adoptionId,
    targetAccountId,
    checkpoint: "PREPARED",
    inventorySha256: "a".repeat(64),
    tripIds: [input.tripId],
    drafts: [
      {
        id: draft.itemId,
        canonicalText,
        sha256: await tripCoreSha256Hex(bytes),
        bytes: bytes.byteLength,
      },
    ],
  });
  await openJournal(workspace.scope).cancelBeforePublication(adoptionId, targetAccountId);
  const baseline = f.opened[0].sql
    .prepare("SELECT count(*) AS n FROM trip_core_pending_intents")
    .get();
  f.close();
  advanceAccountGeneration();
  const reopened = await f.newOpener()();
  const recovered = await openJournal(reopened.scope).read(adoptionId, targetAccountId);
  expect(recovered?.nextAction).toBe("REMAIN_GUEST");
  const raw = guestP1DraftSnapshotSchema.parse(
    JSON.parse(recovered!.preparation.drafts[0].canonicalText),
  );
  vi.spyOn(authRepository, "requireCommittedGuestPrincipal").mockResolvedValue({
    kind: "GUEST",
    localId: f.guestId,
  } as never);
  const restored = await reopened.plan.restoreGuestCreateDraft(reopened.scope, raw);
  expect(restored.itemId).toBe(draft.itemId);
  expect(restored.fields).toEqual(snapshot.fields);
  expect(restored.initialFields).toEqual(snapshot.initialFields);
  expect(
    f.opened[0].sql.prepare("SELECT count(*) AS n FROM trip_core_pending_intents").get(),
  ).toEqual(baseline);
  const saved = await reopened.plan.save(restored, {
    ...restored.fields,
    startDate: "2026-10-29",
  });
  expect(saved.itemId).toBe(draft.itemId);
  expect(saved.localStatus).toBe("PENDING");
  const census = await reopened.readCensus();
  expect(census.totals.p1Items).toBe(1);
  expect(network).not.toHaveBeenCalled();
});

it("projects persisted Guest Trip/P1 domain source with original operation identities only under the freeze", async () => {
  const f = await handoffFixture();
  const vault = await f.workspace.freezeForInventory();
  const source = await vault.readTripP1Source();
  expect(source.schemaId).toBe("otr.auth.guest-trip-p1-source/1");
  expect(source.sourceGuestLocalId).toBe(f.f.guestId);
  expect(source.cloudAuthority).toBe(false);
  const projected = JSON.parse(source.canonicalText);
  expect(projected.trips).toHaveLength(1);
  expect(projected.trips[0].create.tripId).toBe(f.trip.tripId);
  expect(projected.trips[0].create.operationId).toBe(f.trip.operationId);
  expect(projected.trips[0].metadata.name).toBe("Guest deferred metadata");
  expect(projected.trips[0].deferredMetadata).toHaveLength(1);
  expect(projected.trips[0].coreIntents).toHaveLength(1);
  expect(projected.trips[0].coreIntents[0].command.target.id).toBe(f.saved.itemId);
  expect(source.totals.queueOperations).toBe(3);
  await vault.release();
  await expect(vault.readTripP1Source()).rejects.toThrow(
    "GUEST_INVENTORY_FREEZE_RELEASED",
  );
});

it("checks the actual frozen source's canonical bytes using owning contracts before retaining it", async () => {
  const f = await handoffFixture();
  const vault = await f.workspace.freezeForInventory();
  const source = await vault.readTripP1Source();
  const record = {
    canonicalText: source.canonicalText,
    sha256: source.sha256,
    bytes: Buffer.byteLength(source.canonicalText),
  };
  const body = await verifyGuestSourceCheckpoint(record, {
    sourceGuestLocalId: f.f.guestId,
    tripIds: [f.trip.tripId],
  });
  expect(body.trips[0].coreIntents[0].command.target.id).toBe(f.saved.itemId);
  expect(body.trips[0].deferredMetadata).toHaveLength(1);
  expect(body.cloudAuthority).toBe(false);
  await vault.release();
});

it("version3 cold recovery retains exact semantic source while publication keeps original Guest SQLite closed", async () => {
  const f = await handoffFixture();
  const inventory = await createGuestHandoffInventory(f.deps)();
  const input = {
    schemaId: "otr.auth.guest-adoption-recovery/3" as const,
    sourceKind: "GUEST" as const,
    sourceGuestLocalId: f.f.guestId,
    adoptionId: randomUUID(),
    targetAccountId: randomUUID(),
    checkpoint: "PREPARED" as const,
    inventorySha256: inventory.census.inventorySha256!,
    tripIds: [...inventory.census.tripIds],
    drafts: [...inventory.drafts],
    source: {
      canonicalText: inventory.source.canonicalText,
      sha256: inventory.source.sha256,
      bytes: Buffer.byteLength(inventory.source.canonicalText),
    },
  };
  const openRecovery = () =>
    createGuestAdoptionRecovery({
      scope: inventory.scope,
      files: f.f.files,
      assertGuest: async () => undefined,
    });
  const prepared = await openRecovery().prepare(input);
  await openRecovery().requestPublication(
    input.adoptionId,
    input.targetAccountId,
    prepared!.preparationSha256,
  );
  f.f.close();
  const opens = f.f.open.mock.calls.length;
  await expect(f.f.newOpener()()).rejects.toThrow("GUEST_PUBLICATION_STATUS_REQUIRED");
  expect(f.f.open).toHaveBeenCalledTimes(opens);
  const recovered = await openRecovery().read(input.adoptionId, input.targetAccountId);
  expect(recovered?.nextAction).toBe("QUERY_SERVER_STATUS");
  expect(recovered?.preparation).toEqual(input);
  await expect(
    openRecovery().cancelBeforePublication(input.adoptionId, input.targetAccountId),
  ).rejects.toThrow("GUEST_ADOPTION_AUTHORITATIVE_STATUS_REQUIRED");
  expect(f.f.open).toHaveBeenCalledTimes(opens);
  expect(f.tripResume).not.toHaveBeenCalled();
  expect(f.p1Resume).not.toHaveBeenCalled();
});

it.each([
  "wrong hash",
  "wrong bytes",
  "wrong Guest",
  "wrong Trip",
  "unknown credential field",
  "cloud authority",
  "foreign Person",
  "missing queue",
  "duplicate queue",
  "invalid command",
  "Core hash",
  "non-P1",
  "metadata chain",
  "wrong totals",
  "non-static cover",
  "missing v3 source",
  "source on v2",
])(
  "refuses %s without writing a source checkpoint or changing Guest business data",
  async (reason) => {
    const f = await handoffFixture();
    const inventory = await createGuestHandoffInventory(f.deps)();
    const body = JSON.parse(inventory.source.canonicalText);
    if (reason === "wrong Guest") body.sourceGuestLocalId = randomUUID();
    if (reason === "wrong Trip") body.trips[0].create.tripId = randomUUID();
    if (reason === "unknown credential field") body.session = "FORBIDDEN_FIXTURE_VALUE";
    if (reason === "cloud authority") body.cloudAuthority = true;
    if (reason === "foreign Person")
      body.trips[0].people.push({
        version: 1,
        operationId: randomUUID(),
        personId: randomUUID(),
        tripId: f.trip.tripId,
        accountId: randomUUID(),
        tripCreateOperationId: f.trip.operationId,
        displayName: "Other",
      });
    if (reason === "missing queue") body.trips[0].queueOperationIds.pop();
    if (reason === "duplicate queue")
      body.trips[0].queueOperationIds.push(body.trips[0].queueOperationIds[0]);
    if (reason === "invalid command") body.trips[0].coreIntents[0].command.payload = {};
    if (reason === "Core hash") body.trips[0].coreIntents[0].sha256 = "0".repeat(64);
    if (reason === "non-P1") body.trips[0].coreIntents[0].command.payload.family = "P2";
    if (reason === "metadata chain")
      body.trips[0].deferredMetadata[0].dependencyOperationId = randomUUID();
    if (reason === "wrong totals") body.totals.people++;
    if (reason === "non-static cover")
      body.trips[0].selectedCoverAssetId = "file:///private/not-a-cover";
    const text = canonicalCoreJson(body),
      sha256 = await tripCoreSha256Hex(new TextEncoder().encode(text));
    const input = {
      schemaId:
        reason === "source on v2"
          ? ("otr.auth.guest-adoption-recovery/2" as const)
          : ("otr.auth.guest-adoption-recovery/3" as const),
      sourceKind: "GUEST" as const,
      sourceGuestLocalId: f.f.guestId,
      adoptionId: randomUUID(),
      targetAccountId: randomUUID(),
      checkpoint: "PREPARED" as const,
      inventorySha256: inventory.census.inventorySha256!,
      tripIds: [...inventory.census.tripIds],
      drafts: [...inventory.drafts],
      ...(reason === "missing v3 source"
        ? {}
        : {
            source: {
              canonicalText: text,
              sha256: reason === "wrong hash" ? "0".repeat(64) : sha256,
              bytes: Buffer.byteLength(text) + (reason === "wrong bytes" ? 1 : 0),
            },
          }),
    };
    const before = await f.f.opened[0].sql
      .prepare("SELECT count(*) AS count FROM sync_operations")
      .get();
    const recovery = createGuestAdoptionRecovery({
      scope: inventory.scope,
      files: f.f.files,
      assertGuest: async () => undefined,
    });
    await expect(recovery.prepare(input)).rejects.toThrow();
    expect(await f.f.files.read(input.adoptionId, "prepared")).toBeNull();
    expect(
      f.f.opened[0].sql.prepare("SELECT count(*) AS count FROM sync_operations").get(),
    ).toEqual(before);
    await inventory.resumeGuestBeforePublication();
  },
);

it.each([
  "dispatched queue",
  "claimed queue",
  "linked Person",
  "unrecorded Person",
  "intent hash readback",
  "queue payload",
  "metadata predecessor",
  "operation collision",
  "unrecorded metadata",
])("preserves source and refuses a complete domain projection for %s", async (reason) => {
  const f = await handoffFixture(),
    sql = f.f.opened[0].sql;
  if (reason === "dispatched queue")
    sql.exec(
      "UPDATE sync_operations SET attempt_count=1 WHERE operation_type='CORE_V2_COMMAND'",
    );
  if (reason === "claimed queue")
    sql.exec(
      "UPDATE sync_operations SET claim_owner='unknown-worker' WHERE operation_type='CORE_V2_COMMAND'",
    );
  if (reason === "linked Person") sql.exec("UPDATE ledger_members SET status='linked'");
  if (reason === "unrecorded Person")
    sql
      .prepare(
        "INSERT INTO ledger_members(id,journey_id,display_name,status,updated_at) VALUES(?,?,?,'local',?)",
      )
      .run(randomUUID(), f.trip.tripId, "保留的同行人", new Date(0).toISOString());
  if (reason === "intent hash readback") {
    const prepare = sql.prepare.bind(sql);
    vi.spyOn(sql, "prepare").mockImplementation((query) => {
      const statement = prepare(query);
      if (query.startsWith("SELECT operation_id,queue_operation_id,intent_sha256"))
        return {
          all: (...args: never[]) =>
            statement
              .all(...args)
              .map((row) => ({ ...row, intent_sha256: "b".repeat(64) })),
        } as never;
      return statement;
    });
  }
  if (reason === "queue payload") {
    const row = sql
      .prepare(
        "SELECT id,payload_json FROM sync_operations WHERE operation_type='CORE_V2_COMMAND'",
      )
      .get() as { id: string; payload_json: string };
    const command = JSON.parse(row.payload_json);
    command.payload.title = "Different queue text";
    sql
      .prepare("UPDATE sync_operations SET payload_json=? WHERE id=?")
      .run(JSON.stringify(command), row.id);
  }
  if (reason === "operation collision") {
    const row = sql
      .prepare(
        "SELECT id,payload_json FROM sync_operations WHERE operation_type='TRIP_METADATA_DEFERRED'",
      )
      .get() as { id: string; payload_json: string };
    const core = sql
      .prepare("SELECT operation_id FROM trip_core_pending_intents")
      .get() as { operation_id: string };
    const action = JSON.parse(row.payload_json);
    action.operationId = core.operation_id;
    sql
      .prepare("UPDATE sync_operations SET payload_json=? WHERE id=?")
      .run(JSON.stringify(action), row.id);
  }
  if (reason === "metadata predecessor") {
    const row = sql
      .prepare(
        "SELECT id,payload_json FROM sync_operations WHERE operation_type='TRIP_METADATA_DEFERRED'",
      )
      .get() as { id: string; payload_json: string };
    const action = JSON.parse(row.payload_json);
    action.dependencyOperationId = randomUUID();
    sql
      .prepare("UPDATE sync_operations SET payload_json=? WHERE id=?")
      .run(JSON.stringify(action), row.id);
  }
  if (reason === "unrecorded metadata")
    sql.exec("UPDATE local_trip_containers SET name='Preserve unmatched Trip name'");
  const before = [
    "sync_operations",
    "trip_core_pending_intents",
    "local_trip_containers",
    "ledger_members",
  ].map((table) => sql.prepare("SELECT * FROM " + table).all());
  const lease = await f.workspace.freezeForInventory();
  await expect(lease.readTripP1Source()).rejects.toThrow();
  const after = [
    "sync_operations",
    "trip_core_pending_intents",
    "local_trip_containers",
    "ledger_members",
  ].map((table) => sql.prepare("SELECT * FROM " + table).all());
  expect(after).toEqual(before);
  await lease.release();
});
it("accounts for the normal Guest traveler creation records without connecting them to an Account", async () => {
  const f = fixture(),
    workspace = await f.newOpener()();
  const person = {
    operationId: randomUUID(),
    personId: randomUUID(),
    displayName: "旅人 Å",
  };
  const trip = {
    ...tripInput(),
    syncFormatVersion: 2 as const,
    destinations: [],
    travelers: [person],
  };
  await workspace.trips.createTrip(trip);
  const lease = await workspace.freezeForInventory(),
    source = await lease.readTripP1Source();
  const body = JSON.parse(source.canonicalText);
  expect(source.totals.people).toBe(2);
  expect(source.totals.queueOperations).toBe(2);
  expect(body.trips[0].people).toEqual([
    expect.objectContaining({
      ...person,
      accountId: f.guestId,
      tripCreateOperationId: trip.operationId,
    }),
  ]);
  expect(body.targetAccountId).toBeUndefined();
  expect(body.cloudAuthority).toBe(false);
  await lease.release();
});

it("reads the existing Guest Ledger with the same local Person identity after reopen", async () => {
  const f = fixture();
  const workspace = await f.newOpener()();
  const trip = { ...tripInput(), syncFormatVersion: 2 as const, destinations: [] };
  await workspace.trips.createTrip(trip);
  const person = { operationId: randomUUID(), personId: randomUUID(), displayName: "Guest Traveller" };
  const setup = await workspace.currency.readSetup(trip.tripId);
  await workspace.currency.addTraveler(setup.context, person);
  const reopened = await f.newOpener()();
  const before = f.opened[1].sql.prepare("SELECT id,status FROM sync_operations ORDER BY id").all();
  const report = await reopened.readLedger(trip.tripId);
  expect(report).toMatchObject({
    currency: "NZD",
    people: expect.arrayContaining([expect.objectContaining({
      personId: person.personId,
      displayName: person.displayName,
      isCurrentActor: false,
    })]),
    expenses: [],
  });
  expect(f.opened[1].sql.prepare("SELECT id,status FROM sync_operations ORDER BY id").all())
    .toEqual(before);
  await expect(reopened.readLedger(randomUUID())).rejects.toThrow();
  const hold = await reopened.freezeForInventory();
  await expect(reopened.readLedger(trip.tripId)).rejects.toThrow("GUEST_INVENTORY_FROZEN");
  await hold.release();
});

it("retains Ledger initialization settings and source timestamps as data, without manufacturing a new cloud policy", async () => {
  const f = await handoffFixture();
  f.f.opened[0].sql.exec(
    "UPDATE ledger_journeys SET settlement_currency='JPY',settlement_scale=0,valuation_policy='REFERENCE_RATE'",
  );
  const trip = await f.workspace.trips.getTrip(f.trip.tripId);
  const lease = await f.workspace.freezeForInventory(),
    source = await lease.readTripP1Source();
  const body = JSON.parse(source.canonicalText);
  expect(body.trips[0].ledgerInitialization).toMatchObject({
    id: f.trip.tripId,
    settlementCurrency: "JPY",
    settlementScale: 0,
    valuationPolicy: "REFERENCE_RATE",
  });
  expect(body.trips[0].sourceTimeline).toEqual({
    createdAt: trip!.createdAt,
    updatedAt: trip!.updatedAt,
  });
  expect(body.cloudAuthority).toBe(false);
  await lease.release();
});
it("orders every retained Metadata action by its owning dependency, even when queue timestamps tie", async () => {
  const f = await handoffFixture();
  const before = await f.workspace.trips.readDeferredMetadataEditBase(f.trip.tripId);
  const next = {
    localActionVersion: 1 as const,
    actionId: randomUUID(),
    operationId: randomUUID(),
    tripId: f.trip.tripId,
    before: before.metadata,
    after: { ...before.metadata, name: "第二次改名" },
  };
  await f.workspace.trips.deferMetadataUpdate(next);
  f.f.opened[0].sql.exec(
    "UPDATE sync_operations SET created_at='2026-10-29T00:00:00.000Z'",
  );
  const lease = await f.workspace.freezeForInventory(),
    source = await lease.readTripP1Source();
  const trip = JSON.parse(source.canonicalText).trips[0];
  expect(trip.metadata.name).toBe("第二次改名");
  expect(trip.deferredMetadata).toHaveLength(2);
  expect(trip.deferredMetadata[1].dependencyOperationId).toBe(
    trip.deferredMetadata[0].operationId,
  );
  expect(trip.deferredMetadata[1].operationId).toBe(next.operationId);
  expect(source.totals.queueOperations).toBe(4);
  await lease.release();
});

it("does not read a frozen Guest source after a same-UUID formal Account transition", async () => {
  const f = await handoffFixture(),
    lease = await f.workspace.freezeForInventory();
  f.f.setPrincipal({ kind: "ACCOUNT", accountId: f.f.guestId } as LaunchIdentity);
  await expect(lease.readTripP1Source()).rejects.toThrow("GUEST_LOCAL_SCOPE_CHANGED");
  f.f.setPrincipal({ kind: "GUEST", localId: f.f.guestId });
  await lease.release();
});
it("preserves a normal legacy Guest Trip Create without inventing structured destinations", async () => {
  const f = fixture(),
    workspace = await f.newOpener()();
  const input = { ...tripInput(), destination: "京 都" };
  await workspace.trips.createTrip(input);
  const lease = await workspace.freezeForInventory(),
    source = await lease.readTripP1Source();
  const trip = JSON.parse(source.canonicalText).trips[0];
  expect(trip.create.destination).toBe("京 都");
  expect(trip.create.formatVersion).toBeUndefined();
  expect(trip.metadata.destination).toBe("京 都");
  expect(trip.metadata.destinations).toBeUndefined();
  expect(source.sha256).toBe(
    await tripCoreSha256Hex(new TextEncoder().encode(source.canonicalText)),
  );
  expect(Object.isFrozen(source)).toBe(true);
  expect(Object.isFrozen(source.totals)).toBe(true);
  await lease.release();
});

it.each(["empty", "legacy", "two Trips and People"])(
  "accepts an owning %s source without inventing Account or default Ledger values",
  async (variant) => {
    const f = fixture(),
      workspace = await f.newOpener()();
    const ids: string[] = [];
    if (variant !== "empty") {
      const trip = tripInput();
      ids.push(trip.tripId);
      await workspace.trips.createTrip({ ...trip, destination: "京 都" });
    }
    if (variant === "two Trips and People") {
      const trip = tripInput();
      ids.push(trip.tripId);
      await workspace.trips.createTrip({
        ...trip,
        syncFormatVersion: 2,
        destinations: [],
        travelers: [
          { operationId: randomUUID(), personId: randomUUID(), displayName: "旅人 Å" },
        ],
      });
      f.opened[0].sql.exec(
        "UPDATE ledger_journeys SET settlement_currency='JPY',settlement_scale=0,valuation_policy='REFERENCE_RATE'",
      );
    }
    const lease = await workspace.freezeForInventory(),
      source = await lease.readTripP1Source();
    const body = await verifyGuestSourceCheckpoint(
      {
        canonicalText: source.canonicalText,
        sha256: source.sha256,
        bytes: Buffer.byteLength(source.canonicalText),
      },
      { sourceGuestLocalId: f.guestId, tripIds: ids },
    );
    expect(body.totals.trips).toBe(ids.length);
    expect(body.totals.people).toBe(variant === "two Trips and People" ? 3 : ids.length);
    if (variant === "two Trips and People")
      expect(
        body.trips.every(
          (trip) =>
            trip.ledgerInitialization.settlementCurrency === "JPY" &&
            trip.ledgerInitialization.settlementScale === 0,
        ),
      ).toBe(true);
    await lease.release();
  },
);

it("refuses a corrupted source on journal read before opening any Guest database", async () => {
  const f = await handoffFixture(),
    inventory = await createGuestHandoffInventory(f.deps)();
  const input = {
    schemaId: "otr.auth.guest-adoption-recovery/3" as const,
    sourceKind: "GUEST" as const,
    sourceGuestLocalId: f.f.guestId,
    adoptionId: randomUUID(),
    targetAccountId: randomUUID(),
    checkpoint: "PREPARED" as const,
    inventorySha256: inventory.census.inventorySha256!,
    tripIds: [...inventory.census.tripIds],
    drafts: [...inventory.drafts],
    source: {
      canonicalText: inventory.source.canonicalText,
      sha256: inventory.source.sha256,
      bytes: Buffer.byteLength(inventory.source.canonicalText),
    },
  };
  const openRecovery = () =>
    createGuestAdoptionRecovery({
      scope: inventory.scope,
      files: f.f.files,
      assertGuest: async () => undefined,
    });
  await openRecovery().prepare(input);
  const corrupted = { ...input, source: { ...input.source, sha256: "0".repeat(64) } };
  const root = join(f.f.databasePath, "..");
  writeFileSync(
    join(root, "auth-recovery", f.f.guestId, input.adoptionId, "prepared.json"),
    canonicalCoreJson(corrupted),
  );
  f.f.close();
  const opens = f.f.open.mock.calls.length;
  await expect(
    openRecovery().read(input.adoptionId, input.targetAccountId),
  ).rejects.toThrow("GUEST_ADOPTION_RECOVERY_SOURCE_PIN");
  await expect(f.f.newOpener()()).rejects.toThrow("GUEST_ADOPTION_RECOVERY_SOURCE_PIN");
  expect(f.f.open).toHaveBeenCalledTimes(opens);
  expect(hasGuestPublicationHold(f.f.guestId)).toBe(true);
});

it("assembles a v3 checkpoint from actual held Guest inventory without accepting source fields from a caller", async () => {
  const f = await handoffFixture(),
    inventory = await createGuestHandoffInventory(f.deps)();
  const recovery = createGuestAdoptionRecovery({
    scope: inventory.scope,
    files: f.f.files,
    assertGuest: async () => undefined,
  });
  const target = { adoptionId: randomUUID(), targetAccountId: randomUUID() },
    original = { ...target };
  const result = await prepareGuestHandoffCheckpoint(inventory, target, async () => {
    target.targetAccountId = randomUUID();
    return recovery;
  });
  expect(result.preparation).toMatchObject({
    ...original,
    schemaId: "otr.auth.guest-adoption-recovery/3",
    sourceGuestLocalId: f.f.guestId,
    inventorySha256: inventory.census.inventorySha256,
    drafts: inventory.drafts,
    tripIds: inventory.census.tripIds,
    source: {
      canonicalText: inventory.source.canonicalText,
      sha256: inventory.source.sha256,
    },
  });
  expect(result.nextAction).toBe("RESUME_PREFLIGHT");
  expect(result.preflight).toEqual({
    contractVersion: 1,
    ...original,
    sourceGuestLocalId: f.f.guestId,
    inventorySha256: inventory.census.inventorySha256,
    resources: { trips: 1, people: 1, items: 1, files: 0, fileBytes: 0, liveDrafts: 2 },
  });
  expect(hasGuestPublicationHold(f.f.guestId)).toBe(false);
  await inventory.resumeGuestBeforePublication();
});
it.each(["released", "superseded", "publication requested"])(
  "does not write or unlock a %s handoff",
  async (variant) => {
    const f = await handoffFixture(),
      inventory = await createGuestHandoffInventory(f.deps)();
    const recovery = createGuestAdoptionRecovery({
      scope: inventory.scope,
      files: f.f.files,
      assertGuest: async () => undefined,
    });
    const target = { adoptionId: randomUUID(), targetAccountId: randomUUID() };
    const open = vi.fn(async () => recovery);
    if (variant === "released") await inventory.resumeGuestBeforePublication();
    if (variant === "superseded") advanceAccountGeneration();
    if (variant === "publication requested") {
      const first = await prepareGuestHandoffCheckpoint(inventory, target, open);
      await recovery.requestPublication(
        target.adoptionId,
        target.targetAccountId,
        first.preparationSha256,
      );
      open.mockClear();
      target.adoptionId = randomUUID();
    }
    await expect(
      prepareGuestHandoffCheckpoint(inventory, target, open),
    ).rejects.toThrow();
    expect(open).not.toHaveBeenCalled();
    expect(await f.f.files.read(target.adoptionId, "prepared")).toBeNull();
    if (variant === "publication requested")
      expect(hasGuestPublicationHold(f.f.guestId)).toBe(true);
  },
);
it("does not return ready or resume Guest UI if its hold was released while recovery was opening", async () => {
  const f = await handoffFixture(),
    inventory = await createGuestHandoffInventory(f.deps)();
  const recovery = createGuestAdoptionRecovery({
      scope: inventory.scope,
      files: f.f.files,
      assertGuest: async () => undefined,
    }),
    prepare = vi.spyOn(recovery, "prepare");
  const target = { adoptionId: randomUUID(), targetAccountId: randomUUID() };
  await expect(
    prepareGuestHandoffCheckpoint(inventory, target, async () => {
      await inventory.resumeGuestBeforePublication();
      return recovery;
    }),
  ).rejects.toThrow("GUEST_HANDOFF_INVENTORY_RELEASED");
  expect(prepare).not.toHaveBeenCalled();
  expect(await f.f.files.read(target.adoptionId, "prepared")).toBeNull();
});

it("refuses to reuse a cancelled checkpoint as a fresh ready handoff and preserves its exact journal", async () => {
  const f = await handoffFixture(),
    inventory = await createGuestHandoffInventory(f.deps)();
  const recovery = createGuestAdoptionRecovery({
    scope: inventory.scope,
    files: f.f.files,
    assertGuest: async () => undefined,
  });
  const target = { adoptionId: randomUUID(), targetAccountId: randomUUID() },
    open = async () => recovery;
  await prepareGuestHandoffCheckpoint(inventory, target, open);
  await recovery.cancelBeforePublication(target.adoptionId, target.targetAccountId);
  const before = await f.f.files.read(target.adoptionId, "cancelled");
  await expect(prepareGuestHandoffCheckpoint(inventory, target, open)).rejects.toThrow(
    "GUEST_HANDOFF_CHECKPOINT_RECOVERY_REQUIRED",
  );
  expect(await f.f.files.read(target.adoptionId, "cancelled")).toBe(before);
  expect(
    (await recovery.read(target.adoptionId, target.targetAccountId))?.nextAction,
  ).toBe("REMAIN_GUEST");
  expect(hasGuestPublicationHold(f.f.guestId)).toBe(false);
  expect(f.tripResume).not.toHaveBeenCalled();
  expect(f.p1Resume).not.toHaveBeenCalled();
  await inventory.resumeGuestBeforePublication();
});

async function useRegisteredSchema76() {
  const actual = await vi.importActual<typeof import("../db/migrations")>(
    "../db/migrations",
  );
  const registered = actual.migrations.filter(({ id }) => id <= 76);
  expect(registered.at(-1)).toMatchObject({
    id: 76,
    name: "capture_file_png_photo_decisions",
  });
  const previous = migrations.splice(0, migrations.length, ...registered);
  cleanups.push(() => {
    migrations.splice(0, migrations.length, ...previous);
  });
}

const guestSchemaNames = {
  80: "account_private_profile_local",
  83: "manual_form_local_documents",
  85: "trip_invitation_sharing_cache",
  86: "trip_invitation_management_cache",
  87: "trip_person_management_context",
  88: "core_document_item_dependency",
  91: "account_private_profile_operation",
  92: "ledger_household_share_authority",
  93: "trip_actor_role_observations",
  94: "trip_discovery_structured_destinations",
  95: "ledger_settlement_member_name_sources",
  96: "local_journey_recap",
  97: "document_managed_copies",
  98: "personal_document_directory",
} as const;

async function useRegisteredGuestSchema(version: keyof typeof guestSchemaNames = 80) {
  const actual = await vi.importActual<typeof import("../db/migrations")>("../db/migrations");
  const registered = actual.migrations.filter(({ id }) => id <= version);
  expect(registered.at(-1)).toMatchObject({
    id: version,
    name: guestSchemaNames[version],
  });
  const previous = migrations.splice(0, migrations.length, ...registered);
  cleanups.push(() => { migrations.splice(0, migrations.length, ...previous); });
}

it("excludes the derived Past recap from Guest adoption inventory", async () => {
  await useRegisteredGuestSchema(96);
  const f = fixture();
  const workspace = await f.newOpener()();
  const trip = tripInput();
  await workspace.trips.createTrip(trip);
  const before = await workspace.readCensus();
  f.opened[0].sql.prepare(
    "INSERT INTO local_journey_recaps VALUES (?,?,?,?)",
  ).run(f.guestId, trip.tripId, "synthetic-revision", JSON.stringify({ schema: 1 }));
  const after = await workspace.readCensus();
  expect(after.tables).toEqual(before.tables);
  expect(after.blockers).toEqual(before.blockers);
  expect(after.tripIds).toEqual(before.tripIds);
});

it.each([76, 80, 83, 85, 86, 87, 88, 91, 92, 93, 94, 95, 96, 97, 98] as const)("installs and cold-restores a normal local Session from an empty migrated schema%i Guest", async (version) => {
  if (version === 76) await useRegisteredSchema76();
  else await useRegisteredGuestSchema(version);
  const { createAuthRepository } = await import("./authSessionRepository");
  const { createAccountSwitchCoordinator } = await import("./accountSwitchCoordinator");
  const f = fixture();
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
  const open = f.newOpener();
  const repo = createAuthRepository(storage, () => f.guestId, {
    async prepareEmptyGuest(localId, target) {
      expect(localId).toBe(f.guestId);
      return (await open()).prepareEmptySessionInstall(target);
    },
  });
  expect((await repo.readLocalAuthSnapshot()).principal).toEqual({
    kind: "GUEST",
    localId: f.guestId,
  });
  const workspace = await open();
  const observer = await open.readInitializedGuestOwner();
  expect(await observer.readEmptySessionInstallMetadata()).toEqual({
    sqliteVersion: version,
    knownLayout: true,
    nonBookkeepingTableCount: expect.any(Number),
    anyNonempty: false,
    capture: { status: "COUNTED", inboxRows: 0, payloadRows: 0 },
  });
  expect(
    f.opened[0].sql.prepare("SELECT id, name FROM schema_migrations ORDER BY id").all(),
  ).toEqual(migrations.map(({ id, name }) => ({ id, name })));
  const blockers = (await workspace.readCensus(completeExternalInventory(workspace))).blockers;
  if (version === 76 || (version >= 85 && version <= 88)) expect(blockers).toContain("SQLITE_SCHEMA_UNSUPPORTED");
  else expect(blockers).not.toContain("SQLITE_SCHEMA_UNSUPPORTED");

  if (version === 91) {
    const { readGuestPrivateProfile } = await import("./privateAccountProfileLocal");
    const { isKnownGuestSqliteSchema } = await import("./guestSqliteSchema");
    const database = await f.connect(`otr-guest-${f.guestId}.db`);
    await database.withTransactionAsync(async () => {
      await database.runAsync(
        "INSERT INTO account_private_profile_local(account_id,draft_json,updated_at,pending_operation_json) VALUES(?,?,?,?)",
        f.guestId, '{"displayName":"Guest"}', "test", "{}",
      );
      await expect(readGuestPrivateProfile(database, f.guestId))
        .rejects.toThrow("GUEST_PRIVATE_PROFILE_SCOPE");
      await database.runAsync("DELETE FROM account_private_profile_local WHERE account_id=?", f.guestId);
      await database.execAsync("ALTER TABLE account_private_profile_local RENAME COLUMN pending_operation_json TO unknown_operation_json");
      expect(await isKnownGuestSqliteSchema(database, 91)).toBe(false);
      await database.execAsync("ALTER TABLE account_private_profile_local RENAME COLUMN unknown_operation_json TO pending_operation_json");
    });
  }

  const accountId = randomUUID();
  const coordinator = createAccountSwitchCoordinator({
    pauseSync: async () => {},
    restartSync: async () => {},
    readSession: repo.readLocalSession,
    writeSession: repo.writeLocalSession,
    prepareSessionInstall: repo.prepareSessionInstall,
    clearSession: repo.clearLocalSession,
    selectAccount: repo.selectAccount,
    adoptLocalState: vi.fn(),
    clearInMemoryState: vi.fn(),
    bootstrapAccount: async () => {},
  });
  await coordinator.activateSession({
    accessToken: "unit-no-network",
    refreshToken: "unit-no-network",
    expiresAt: "2026-11-06T00:00:00Z",
    identity: { userId: accountId, displayName: "", email: "qa@example.test" },
  });
  expect((await createAuthRepository(storage).readLocalAuthSnapshot()).principal).toEqual({
    kind: "ACCOUNT",
    accountId,
  });
});

it.each(["retained cache", "wrong registration", "wrong layout"] as const)(
  "keeps schema86 Guest installation blocked for %s", async (condition) => {
    await useRegisteredGuestSchema(86);
    const f = fixture(), opener = f.newOpener(), workspace = await opener();
    const { sql } = f.opened[0];
    if (condition === "retained cache") {
      sql.prepare(`INSERT INTO trip_invitation_sharing_cache
        (account_id, trip_id, revision, status, invite_id, issue_operation_id, url)
        VALUES (?, ?, 0, 'OPEN', ?, ?, 'https://example.test/invite')`)
        .run(f.guestId, randomUUID(), randomUUID(), randomUUID());
    }
    if (condition === "wrong registration")
      sql.exec("UPDATE schema_migrations SET name='unqualified' WHERE id=85");
    if (condition === "wrong layout")
      sql.exec("ALTER TABLE trip_invitation_sharing_cache ADD COLUMN unknown TEXT");
    const before = sql.prepare("SELECT * FROM trip_invitation_sharing_cache").all();
    await expect(workspace.prepareEmptySessionInstall()).rejects.toThrow("PREFLIGHT_REQUIRED");
    expect(sql.prepare("SELECT * FROM trip_invitation_sharing_cache").all()).toEqual(before);
  },
);

it("rebuilds a composer-only writer freeze from the durable target at Guest startup", async () => {
  const { createAuthRepository } = await import("./authSessionRepository");
  const values = new Map<string, string>();
  const storage = {
    getItem: async (key: string) => values.get(key) ?? null,
    setItem: async (key: string, value: string) => { values.set(key, value); },
    deleteItem: async (key: string) => { values.delete(key); },
  };
  const localId = randomUUID();
  await createAuthRepository(storage, () => localId).readLocalAuthSnapshot();
  expect(hasActiveGuestInventory(localId)).toBe(false);
  values.set(`otr.mobile.guest-composer-target.v1.${localId}`, JSON.stringify({
    targetAccountId: randomUUID(), operationId: randomUUID(), inventorySha256: "a".repeat(64),
  }));
  expect((await createAuthRepository(storage).readLocalAuthSnapshot()).principal)
    .toEqual({ kind: "GUEST", localId });
  expect(hasActiveGuestInventory(localId)).toBe(true);
  expect(hasActiveGuestInventory(randomUUID())).toBe(false);
});

it.each(["ready", "uncovered", "prior-operation", "trip-bound", "pin-write-before", "pin-write-lost"] as const)(
  "qualifies composer-only login through the normal transition: %s", async (kind) => {
    await useRegisteredGuestSchema(83);
    const f = fixture();
    const { createAuthRepository } = await import("./authSessionRepository");
    const { createAccountSwitchCoordinator } = await import("./accountSwitchCoordinator");
    const values = new Map<string, string>();
    let failPinWrite = kind === "pin-write-before" || kind === "pin-write-lost";
    const storage = {
      getItem: async (key: string) => values.get(key) ?? null,
      setItem: async (key: string, value: string) => {
        if (failPinWrite && key.includes("guest-composer-target")) {
          failPinWrite = false;
          if (kind === "pin-write-before") throw Error("PIN_WRITE_BEFORE");
          values.set(key, value);
          throw Error("PIN_WRITE_RESPONSE_LOST");
        }
        values.set(key, value);
      },
      deleteItem: async (key: string) => { values.delete(key); },
    };
    const firstAccount = randomUUID();
    const secondAccount = randomUUID();
    const input = (userId: string) => ({
      accessToken: "isolated-normal-login", refreshToken: "isolated-normal-login",
      expiresAt: "2026-12-01T00:00:00Z",
      identity: { userId, email: "composer@example.test", displayName: "" },
    });
    const draft = {
      version: 1 as const, owner: {
        accountId: f.guestId, tripPrior: kind === "trip-bound" ? randomUUID() : null,
      },
      editorText: "  complete later  ", items: [{ stagingId: 8, source: "files" as const,
        original: { sha256: "b".repeat(64), byteCount: 5 } }],
    };
    const originals = new Map<string, string>();
    const copies: { accountId: string; operationId: string }[] = [];
    let currentRepo: ReturnType<typeof createAuthRepository>;
    const restore = vi.fn<typeof import("../repositories/captureDraftRepository").adoptCaptureDraftInventory>(
      async (proof, auth) => {
        await auth.assertSourceAuthorized(proof);
        expect(await currentRepo.readLocalSession()).toBeNull();
        expect(auth.context.generation).toBe(getAccountGeneration());
        expect(await auth.account()).toBe(firstAccount);
        expect(proof.files.find(file => file.draft)?.draft).toEqual(draft);
        expect(proof.files.find(file => file.store === "import-originals")?.byteCount).toBe(5);
        originals.set(auth.context.accountId, proof.files[0].sha256);
        copies.push({ accountId: auth.context.accountId, operationId: auth.binding.adoptionId });
        if (kind === "ready" && copies.length === 1) throw Error("SIMULATED_INTERRUPTED_COPY");
        await auth.assertSourceAuthorized(proof);
        return { drafts: [], readback: { canonicalText: "{}", sha256: "b".repeat(64), bytes: 2 } };
      });
    const open = createGuestLocalWorkspaceOpener({
      open: f.open,
      readPrincipal: async () => ({ kind: "GUEST", localId: f.guestId }),
      recoveryFiles: () => f.files,
      async assertNoGuestExternalFiles() {},
      submissionReader: () => ({ async inventory() { return []; }, async read() { return null; } }),
      async readCaptureDraftInventory({ accountId, generation, assertCurrent }) {
        await assertCurrent();
        return { accountId, generation, uncovered: kind === "uncovered" ? ["unknown"] : [],
          files: [
            { store: "import-originals", name: "b".repeat(64), sha256: "b".repeat(64), byteCount: 5 },
            { store: "import-drafts", name: "unassigned.json", sha256: "c".repeat(64), byteCount: 66, draft },
          ] };
      },
      adoptCaptureDraftInventory: restore,
    });
    function createCoordinator() {
      currentRepo = createAuthRepository(storage, () => f.guestId, {
        async prepareEmptyGuest(localId, target) {
          expect(localId).toBe(f.guestId);
          return (await open()).prepareEmptySessionInstall(target);
        },
      });
      const repo = currentRepo;
      return createAccountSwitchCoordinator({
        pauseSync: async () => {}, restartSync: async () => {},
        readSession: repo.readLocalSession, writeSession: repo.writeLocalSession,
        prepareSessionInstall: repo.prepareSessionInstall, clearSession: repo.clearLocalSession,
        selectAccount: repo.selectAccount, adoptLocalState: vi.fn(), clearInMemoryState: vi.fn(),
        bootstrapAccount: async () => {},
      });
    }
    const coordinator = createCoordinator();
    expect((await currentRepo!.readLocalAuthSnapshot()).principal).toMatchObject({ kind: "GUEST" });
    if (kind === "prior-operation") await f.files.create(randomUUID(), "preflight-requested", "{}");
    const failure = {
      ready: "SIMULATED_INTERRUPTED_COPY",
      uncovered: "GUEST_CAPTURE_COMPOSER_SCOPE",
      "prior-operation": "GUEST_ADOPTION_RECOVERY_ORPHAN",
      "trip-bound": "GUEST_CAPTURE_COMPOSER_TRIP_SCOPE",
      "pin-write-before": "PIN_WRITE_BEFORE",
      "pin-write-lost": "PIN_WRITE_RESPONSE_LOST",
    }[kind];
    await expect(coordinator.activateSession(input(firstAccount))).rejects.toThrow(failure);
    if (kind === "pin-write-lost") expect(hasActiveGuestInventory(f.guestId)).toBe(true);
    expect((await currentRepo!.readLocalAuthSnapshot()).principal).toMatchObject({ kind: "GUEST" });
    if (kind !== "ready" && kind !== "pin-write-lost") {
      if (kind === "pin-write-before") {
        expect(hasActiveGuestInventory(f.guestId)).toBe(false);
        const saved = tripInput();
        await (await open()).trips.createTrip(saved);
        expect(await (await open()).trips.getTrip(saved.tripId)).toBeTruthy();
      }
      expect(restore).not.toHaveBeenCalled();
      expect([...values.keys()].filter(key => key.includes("guest-composer-target"))).toEqual([]);
      return;
    }
    const durable = [...values.entries()].find(([key]) => key.includes("guest-composer-target"))!;
    expect(durable[1]).toContain(firstAccount);
    const initialCopies = kind === "ready" ? 1 : 0;
    const restarted = createCoordinator();
    advanceAccountGeneration();
    expect(hasActiveGuestInventory(f.guestId)).toBe(true);
    await expect((await open()).trips.listTrips()).resolves.toEqual([]);
    await expect((await open()).trips.createTrip(tripInput())).rejects.toThrow("GUEST_INVENTORY_FROZEN");
    await expect((await open()).freezeForInventory()).rejects.toThrow("GUEST_INVENTORY_FREEZE_ACTIVE");
    await expect(restarted.activateSession(input(secondAccount))).rejects.toThrow("GUEST_ADOPTION_LOCAL_TARGET_MISMATCH");
    expect(restore).toHaveBeenCalledTimes(initialCopies);
    // Model a process exit after writing the same target Session, before the index commit.
    await storage.setItem(`otr.mobile.session.v2.${firstAccount}`, JSON.stringify(input(firstAccount)));
    await restarted.activateSession(input(firstAccount));
    expect(copies).toEqual(Array.from({ length: initialCopies + 1 }, () => ({
      accountId: firstAccount, operationId: JSON.parse(durable[1]).operationId,
    })));
    expect([...originals]).toEqual([[firstAccount, "b".repeat(64)]]);
    expect(await f.files.listAttempts()).toEqual([]);
    expect((await createAuthRepository(storage).readLocalAuthSnapshot()).principal)
      .toEqual({ kind: "ACCOUNT", accountId: firstAccount });
  },
);

it.each([
  "wrong migration name",
  "missing prior migration",
  "missing trigger",
  "altered trigger",
  "saved Trip",
] as const)("rejects a migrated schema76 Guest with %s", async (kind) => {
  await useRegisteredSchema76();
  const f = fixture();
  const opener = f.newOpener();
  const workspace = await opener();
  const observer = await opener.readInitializedGuestOwner();
  const { sql } = f.opened[0];
  if (kind === "wrong migration name")
    sql.exec("UPDATE schema_migrations SET name='unqualified' WHERE id=76");
  if (kind === "missing prior migration")
    sql.exec("DELETE FROM schema_migrations WHERE id=74");
  if (kind === "missing trigger" || kind === "altered trigger")
    sql.exec("DROP TRIGGER capture_photo_decision_scope_insert");
  if (kind === "altered trigger")
    sql.exec(
      "CREATE TRIGGER capture_photo_decision_scope_insert BEFORE INSERT ON capture_photo_import_decisions BEGIN SELECT 1; END",
    );
  if (kind === "saved Trip") await workspace.trips.createTrip(tripInput());

  expect(await observer.readEmptySessionInstallMetadata()).toMatchObject({
    sqliteVersion: 76,
    knownLayout: kind === "saved Trip",
    anyNonempty: kind === "saved Trip",
  });
  const before = sql.prepare("SELECT * FROM local_trip_containers").all();
  await expect(workspace.prepareEmptySessionInstall()).rejects.toThrow(
    "GUEST_ADOPTION_PREFLIGHT_REQUIRED",
  );
  expect(sql.prepare("SELECT * FROM local_trip_containers").all()).toEqual(before);
  expect(await workspace.trips.listTrips()).toHaveLength(kind === "saved Trip" ? 1 : 0);
});

it("counts nonempty schema76 Capture tables without selecting any business data", async () => {
  await useRegisteredSchema76();
  const f = fixture();
  const opener = f.newOpener();
  const workspace = await opener();
  await captureFixture(f);
  await captureFixture(f, { orphan: true });
  const observer = await opener.readInitializedGuestOwner();
  const database: CoreDatabase & MigrationDatabase = await f.open.mock.results[0].value;
  const first = vi.spyOn(database, "getFirstAsync");
  const all = vi.spyOn(database, "getAllAsync");
  const execute = vi.spyOn(database, "execAsync");
  const run = vi.spyOn(database, "runAsync");
  const transaction = vi.spyOn(database, "withTransactionAsync");
  const metadata = await observer.readEmptySessionInstallMetadata();
  expect(metadata).toEqual({
    sqliteVersion: 76,
    knownLayout: true,
    nonBookkeepingTableCount: expect.any(Number),
    anyNonempty: true,
    capture: { status: "COUNTED", inboxRows: 1, payloadRows: 2 },
  });
  const selects = [...first.mock.calls, ...all.mock.calls].map(([sql]) => sql);
  expect(selects).toContain('SELECT count(*) AS n FROM "local_capture_inbox"');
  expect(selects).toContain('SELECT count(*) AS n FROM "local_capture_payloads"');
  expect(selects.every((sql) =>
    /^(SELECT MAX\(id\) AS id FROM schema_migrations|SELECT (?:id, )?name FROM schema_migrations|SELECT (?:1 AS present|name|sql) FROM sqlite_master|SELECT count\(\*\) AS n FROM ")/.test(sql),
  )).toBe(true);
  expect(transaction).toHaveBeenCalledOnce();
  expect(execute).not.toHaveBeenCalled();
  expect(run).not.toHaveBeenCalled();
  expect(f.open).toHaveBeenCalledOnce();
  await expect(workspace.prepareEmptySessionInstall()).rejects.toThrow(
    "GUEST_ADOPTION_PREFLIGHT_REQUIRED",
  );
});

it.each(["local_capture_inbox", "local_capture_payloads"] as const)(
  "reports unknown schema76 Capture counts when %s is missing",
  async (table) => {
    await useRegisteredSchema76();
    const f = fixture();
    const opener = f.newOpener();
    await opener();
    const { sql } = f.opened[0];
    sql.exec(`PRAGMA foreign_keys=OFF; DROP TABLE ${table}; PRAGMA foreign_keys=ON;`);
    const observer = await opener.readInitializedGuestOwner();
    expect(await observer.readEmptySessionInstallMetadata()).toMatchObject({
      sqliteVersion: 76,
      capture: { status: "UNKNOWN" },
    });
  },
);

it("rejects an unavailable schema76 business row count instead of reporting an empty result", async () => {
  await useRegisteredSchema76();
  const f = fixture();
  const opener = f.newOpener();
  await opener();
  const observer = await opener.readInitializedGuestOwner();
  const database: CoreDatabase & MigrationDatabase = await f.open.mock.results[0].value;
  const original = database.getFirstAsync.bind(database);
  vi.spyOn(database, "getFirstAsync").mockImplementation((sql, ...params) =>
    sql === 'SELECT count(*) AS n FROM "local_capture_payloads"'
      ? Promise.resolve(null)
      : original(sql, ...params),
  );
  await expect(observer.readEmptySessionInstallMetadata()).rejects.toThrow(
    "GUEST_EMPTY_SESSION_COUNT_UNAVAILABLE",
  );
});

it("qualifies only real empty schema74 under the exact transition without nested gate", async () => {
  const { beginAccountTransition, endAccountTransition } =
    await import("./accountRequestContext");
  const f = fixture(),
    workspace = await f.newOpener()();
  const prepared = await workspace.prepareEmptySessionInstall();
  const lease = await beginAccountTransition();
  try {
    const qualified = await prepared.qualify(lease);
    await qualified.assertCurrent();
    f.setPrincipal({ kind: "ACCOUNT", accountId: randomUUID() });
    prepared.release(); // Must work after identity changes.
    await expect(qualified.assertCurrent()).rejects.toThrow();
  } finally {
    endAccountTransition(lease);
    prepared.release();
  }
});
it("rejects a real saved Guest Trip without modifying SQLite or source identity", async () => {
  const f = fixture(),
    workspace = await f.newOpener()();
  await workspace.trips.createTrip({
    operationId: randomUUID(),
    tripId: randomUUID(),
    name: "Retained Guest",
    destination: null,
    startDate: null,
    endDate: null,
  });
  const before = f.opened[0].sql.prepare("SELECT * FROM local_trip_containers").all();
  await expect(workspace.prepareEmptySessionInstall()).rejects.toThrow(
    "PREFLIGHT_REQUIRED",
  );
  expect(f.opened[0].sql.prepare("SELECT * FROM local_trip_containers").all()).toEqual(
    before,
  );
});
it("rejects an unknown nonempty family rather than treating empty Trip discovery as empty", async () => {
  const f = fixture(),
    workspace = await f.newOpener()();
  f.opened[0].sql.exec(
    "CREATE TABLE future_private_family(value TEXT);INSERT INTO future_private_family VALUES('retain');",
  );
  await expect(workspace.prepareEmptySessionInstall()).rejects.toThrow(
    "PREFLIGHT_REQUIRED",
  );
  expect(
    f.opened[0].sql.prepare("SELECT value FROM future_private_family").get(),
  ).toEqual({ value: "retain" });
});
it("rejects any retained recovery attempt and preserves its bytes", async () => {
  const f = fixture(),
    workspace = await f.newOpener()(),
    id = randomUUID();
  await f.files.create(id, "prepared", "retained unknown recovery");
  await expect(workspace.prepareEmptySessionInstall()).rejects.toThrow(
    "PREFLIGHT_REQUIRED",
  );
  expect(await f.files.read(id, "prepared")).toBe("retained unknown recovery");
});
it("detects a business row created between empty preparation and actual transition", async () => {
  const { beginAccountTransition, endAccountTransition } =
    await import("./accountRequestContext");
  const f = fixture(),
    workspace = await f.newOpener()(),
    prepared = await workspace.prepareEmptySessionInstall();
  f.opened[0].sql.exec(
    "CREATE TABLE future_family(value TEXT);INSERT INTO future_family VALUES('retain');",
  );
  const lease = await beginAccountTransition();
  try {
    await expect(prepared.qualify(lease)).rejects.toThrow("PREFLIGHT_REQUIRED");
  } finally {
    endAccountTransition(lease);
    prepared.release();
  }
});
it("keeps the Guest active when an orphan Import intent appears before Session install", async () => {
  const { beginAccountTransition, endAccountTransition } =
    await import("./accountRequestContext");
  const f = fixture();
  const workspace = await f.newOpener()();
  const prepared = await workspace.prepareEmptySessionInstall();
  const lease = await beginAccountTransition();
  try {
    f.readImportInventory.mockImplementationOnce(async ({ assertCurrent }) => {
      await assertCurrent();
      throw Error("GUEST_ADOPTION_PREFLIGHT_REQUIRED");
    });
    await expect(prepared.qualify(lease)).rejects.toThrow("PREFLIGHT_REQUIRED");
    expect(f.readImportInventory).toHaveBeenCalledTimes(2);
    expect(f.readImportInventory).toHaveBeenLastCalledWith(expect.objectContaining({
      accountId: f.guestId,
      generation: workspace.scope.generation,
    }));
  } finally {
    endAccountTransition(lease);
    prepared.release();
  }
});

it("cannot replay an empty preparation after an intervening account generation", async () => {
  const { beginAccountTransition, endAccountTransition } =
    await import("./accountRequestContext");
  const f = fixture(),
    workspace = await f.newOpener()(),
    prepared = await workspace.prepareEmptySessionInstall();
  const old = await beginAccountTransition();
  endAccountTransition(old);
  const next = await beginAccountTransition();
  try {
    await expect(prepared.qualify(next)).rejects.toThrow("SCOPE_CHANGED");
  } finally {
    endAccountTransition(next);
    prepared.release();
  }
});

// Reuse the frozen Photo75 definition; Auth does not own or change its migration.
function installPhoto75(f: ReturnType<typeof fixture>) {
  const sql = f.opened[0].sql;
  const source = readFileSync(
    new URL("./__fixtures__/capturePhotoImportDecisions75.sql", import.meta.url),
    "utf8",
  );
  sql.exec(source);
  sql
    .prepare(
      "INSERT INTO schema_migrations(id,name,applied_at) VALUES(75,'capture_photo_import_decisions',?)",
    )
    .run("2026-10-30T00:00:00.000Z");
  return source;
}
it("qualifies entirely empty registered Photo75 while preserving existing Session install fences", async () => {
  const { beginAccountTransition, endAccountTransition } =
    await import("./accountRequestContext");
  const f = fixture(),
    workspace = await f.newOpener()();
  const ddl = installPhoto75(f);
  expect(await tripCoreSha256Hex(new TextEncoder().encode(ddl))).toBe(
    "45a7e26d82aaddd99100bcff64bb2b8591ba1365351931bfdbf0f966b2a18b1f",
  );
  migrations.push({ id: 75, name: "capture_photo_import_decisions", sql: ddl });
  cleanups.push(() => {
    migrations.pop();
  });
  expect(
    (await workspace.readCensus(completeExternalInventory(workspace))).blockers,
  ).not.toContain("SQLITE_SCHEMA_UNSUPPORTED");
  const prepared = await workspace.prepareEmptySessionInstall();
  const lease = await beginAccountTransition();
  try {
    await (await prepared.qualify(lease)).assertCurrent();
  } finally {
    endAccountTransition(lease);
    prepared.release();
  }
});
it.each(["wrong-name", "missing-table", "unknown76"])(
  "rejects %s even with no business rows",
  async (kind) => {
    const f = fixture(),
      workspace = await f.newOpener()();
    if (kind !== "missing-table") installPhoto75(f);
    else
      f.opened[0].sql.exec(
        "INSERT INTO schema_migrations VALUES(75,'capture_photo_import_decisions','2026-10-30T00:00:00.000Z');",
      );
    if (kind === "wrong-name")
      f.opened[0].sql.exec(
        "UPDATE schema_migrations SET name='unqualified' WHERE id=75;",
      );
    if (kind === "unknown76")
      f.opened[0].sql.exec(
        "INSERT INTO schema_migrations VALUES(76,'unqualified','2026-10-30T00:00:00.000Z');",
      );
    await expect(workspace.prepareEmptySessionInstall()).rejects.toThrow(
      "PREFLIGHT_REQUIRED",
    );
  },
);
it("retains a real Photo75 table row and its local C3 original rather than allowing empty login", async () => {
  const f = fixture(),
    workspace = await f.newOpener()();
  installPhoto75(f);
  const db = await f.open.mock.results[0].value;
  const repository = createCaptureSubmissionRepository(db, async () => f.guestId, {
    sha256: tripCoreSha256Hex,
    now: () => "2026-10-30T00:00:00.000Z",
    newId: randomUUID,
  });
  const batchId = randomUUID(),
    inputId = randomUUID(),
    jobId = randomUUID();
  await repository.submit(
    {
      formatVersion: 1,
      manifestVersion: 1,
      accountId: f.guestId,
      batchId,
      jobId,
      submissionKey: randomUUID(),
      createdAt: "2026-10-30T00:00:00.000Z",
      context: {
        id: randomUUID(),
        version: 1,
        accountId: f.guestId,
        batchId,
        observedAt: "2026-10-30T00:00:00.000Z",
        clock: "DEVICE_WALL",
        entrySurface: "CAPTURE",
        tripPrior: null,
      },
      inputs: [
        {
          id: inputId,
          itemKey: randomUUID(),
          ordinal: 0,
          acquisitionSource: "photos",
          kind: "IMAGE",
          originalFilename: null,
          declaredContentType: "image/jpeg",
          continuesFromInputId: null,
        },
      ],
    },
    new Map([[inputId, async () => ({ bytes: Uint8Array.of(255, 216, 255, 1, 2) })]]),
  );
  const accepted = (await repository.read(jobId)).inputs[0];
  expect(accepted.state).toBe("ACCEPTED");
  const pin = {
    accountId: f.guestId,
    batchId,
    inputId,
    ordinal: 0,
    captureId: accepted.captureId,
    captureRevision: accepted.captureRevision,
    payloadId: accepted.payloadId,
    sha256: accepted.contentSha256,
    byteCount: accepted.contentByteCount,
    mediaType: "image/jpeg",
  };
  const body = JSON.stringify({ version: 1, pin });
  f.opened[0].sql
    .prepare(
      "INSERT INTO capture_photo_import_decisions VALUES(?,?,CAST(1 AS INTEGER),?,?)",
    )
    .run(f.guestId, inputId, body, "2026-10-30T00:00:00.000Z");
  const before = f.opened[0].sql
    .prepare("SELECT * FROM capture_photo_import_decisions")
    .all();
  await expect(workspace.prepareEmptySessionInstall()).rejects.toThrow(
    "PREFLIGHT_REQUIRED",
  );
  expect(
    f.opened[0].sql.prepare("SELECT * FROM capture_photo_import_decisions").all(),
  ).toEqual(before);
  expect((await repository.read(jobId)).inputs[0].state).toBe("ACCEPTED");
  expect((await workspace.readCensus()).blockers).toContain(
    "UNSUPPORTED_TABLE:capture_photo_import_decisions",
  );
  const vault = await workspace.freezeForInventory();
  await expect(vault.readTripP1Source()).rejects.toThrow("QUALIFICATION_REQUIRED");
  await vault.release();
});

it("retains the same saved Trip/P1 source across schema75 close/reopen with an empty Photo table", async () => {
  const f = await handoffFixture();
  const ddl = installPhoto75(f.f);
  migrations.push({ id: 75, name: "capture_photo_import_decisions", sql: ddl });
  cleanups.push(() => {
    migrations.pop();
  });
  const vault = await f.workspace.freezeForInventory(),
    source = await vault.readTripP1Source();
  const record = {
    canonicalText: source.canonicalText,
    sha256: source.sha256,
    bytes: Buffer.byteLength(source.canonicalText),
  };
  const verified = await verifyGuestSourceCheckpoint(record, {
    sourceGuestLocalId: f.f.guestId,
    tripIds: [f.trip.tripId],
  });
  expect(verified.sqliteVersion).toBe(75);
  expect(verified.trips[0].create.tripId).toBe(f.trip.tripId);
  expect(verified.trips[0].coreIntents[0].command.target.id).toBe(f.saved.itemId);
  expect(source.cloudAuthority).toBe(false);
  await vault.release();
  f.f.close();
  advanceAccountGeneration();
  const reopened = await f.f.newOpener()(),
    again = await reopened.freezeForInventory();
  expect((await again.readTripP1Source()).canonicalText).toBe(source.canonicalText);
  await again.release();
});
it.each(["wrong-name", "missing-table", "unknown76"])(
  "rejects saved source on %s without altering Trip/P1",
  async (kind) => {
    const f = await handoffFixture();
    installPhoto75(f.f);
    const db = f.f.opened[0].sql;
    if (kind === "wrong-name")
      db.exec("UPDATE schema_migrations SET name='unqualified' WHERE id=75");
    if (kind === "missing-table") db.exec("DROP TABLE capture_photo_import_decisions");
    if (kind === "unknown76")
      db.exec(
        "INSERT INTO schema_migrations VALUES(76,'unknown','2026-10-30T00:00:00Z')",
      );
    const before = db.prepare("SELECT * FROM local_trip_containers").all();
    const vault = await f.workspace.freezeForInventory();
    await expect(vault.readTripP1Source()).rejects.toThrow("QUALIFICATION_REQUIRED");
    expect(db.prepare("SELECT * FROM local_trip_containers").all()).toEqual(before);
    await vault.release();
  },
);


it("readonly owner refuses uninitialized and wrong-scope owners without opening or recovery", async () => {
  const f = fixture();
  let principal: LaunchIdentity | null = { kind: "GUEST", localId: f.guestId };
  const recoveryFiles = vi.fn(() => { throw Error("RECOVERY_FORBIDDEN"); });
  const opener = createGuestLocalWorkspaceOpener({
    readPrincipal: async () => principal, open: f.open, recoveryFiles,
  });
  await expect(opener.readInitializedGuestOwner()).rejects.toThrow("DATABASE_NOT_INITIALIZED");
  principal = null;
  await expect(opener.readInitializedGuestOwner()).rejects.toThrow("GUEST_LOCAL_SCOPE_REQUIRED");
  principal = { kind: "GUEST", localId: randomUUID() };
  await expect(opener.readInitializedGuestOwner()).rejects.toThrow("DATABASE_NOT_INITIALIZED");
  expect(f.open).not.toHaveBeenCalled();
  expect(recoveryFiles).not.toHaveBeenCalled();
});

it("readonly owner reuses initialized SQLite and reads census without writes, migration or recovery", async () => {
  const f = fixture();
  const recoveryFiles = vi.fn(() => f.files);
  const opener = createGuestLocalWorkspaceOpener({
    readPrincipal: async () => ({ kind: "GUEST", localId: f.guestId }),
    open: f.open, recoveryFiles,
  });
  const workspace = await opener();
  await workspace.trips.createTrip(tripInput());
  const sql = f.opened[0].sql;
  const before = sql.prepare("SELECT total_changes() AS n").get();
  const schema = sql.prepare("SELECT * FROM schema_migrations ORDER BY id").all();
  const owner = await opener.readInitializedGuestOwner();
  expect(Object.keys(owner).sort()).toEqual([
    "readCaptureInventory",
    "readCensus",
    "readEmptySessionInstallMetadata",
    "scope",
  ]);
  expect(owner.scope).toEqual(workspace.scope);
  expect((await owner.readCensus()).totals.trips).toBe(1);
  expect(await owner.readCaptureInventory()).toEqual(await workspace.readCaptureInventory());
  expect(sql.prepare("SELECT total_changes() AS n").get()).toEqual(before);
  expect(sql.prepare("SELECT * FROM schema_migrations ORDER BY id").all()).toEqual(schema);
  expect(f.open).toHaveBeenCalledTimes(1);
  expect(recoveryFiles).toHaveBeenCalledTimes(1);
  const freeze = await workspace.freezeForInventory();
  await expect(opener.readInitializedGuestOwner()).rejects.toThrow("GUEST_INVENTORY_FROZEN");
  expect(await freeze.assertCurrent()).toBeUndefined();
  await freeze.release();
});

it("readonly owner fences an existing handle after principal or generation changes", async () => {
  const f = fixture();
  const opener = f.newOpener();
  await opener();
  const owner = await opener.readInitializedGuestOwner();
  f.setPrincipal({ kind: "GUEST", localId: randomUUID() });
  await expect(owner.readCensus()).rejects.toThrow("GUEST_LOCAL_SCOPE_CHANGED");
  await expect(owner.readEmptySessionInstallMetadata()).rejects.toThrow(
    "GUEST_LOCAL_SCOPE_CHANGED",
  );
  f.setPrincipal({ kind: "GUEST", localId: f.guestId });
  advanceAccountGeneration();
  await expect(owner.readCaptureInventory()).rejects.toThrow("Account changed");
  await expect(owner.readEmptySessionInstallMetadata()).rejects.toThrow("Account changed");
  expect(f.open).toHaveBeenCalledTimes(1);
});

it("readonly owner observes pending initialization but rejects a generation change across its await", async () => {
  const f = fixture();
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  const open = vi.fn(async (name: string) => { await pending; return f.connect(name); });
  const readPrincipal = vi.fn(async (): Promise<LaunchIdentity> => ({ kind: "GUEST", localId: f.guestId }));
  const opener = createGuestLocalWorkspaceOpener({
    readPrincipal, open, recoveryFiles: () => f.files,
  });
  const opening = opener();
  await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(1));
  const principalReads = readPrincipal.mock.calls.length;
  const observing = opener.readInitializedGuestOwner();
  await vi.waitFor(() => expect(readPrincipal).toHaveBeenCalledTimes(principalReads + 2));
  // Observe the original promise only; do not start a second database initialization.
  const openingResult = expect(opening).rejects.toThrow("Account changed");
  const observingResult = expect(observing).rejects.toThrow("Account changed");
  advanceAccountGeneration();
  release();
  await Promise.all([openingResult, observingResult]);
  expect(open).toHaveBeenCalledTimes(1);
});

it("readonly owner never retries a failed initialization", async () => {
  const f = fixture();
  const open = vi.fn(async () => { throw Error("SYNTHETIC_OPEN_FAILED"); });
  const opener = createGuestLocalWorkspaceOpener({
    readPrincipal: async () => ({ kind: "GUEST", localId: f.guestId }),
    open, recoveryFiles: () => f.files,
  });
  await expect(opener()).rejects.toThrow("SYNTHETIC_OPEN_FAILED");
  await expect(opener.readInitializedGuestOwner()).rejects.toThrow("DATABASE_NOT_INITIALIZED");
  expect(open).toHaveBeenCalledTimes(1);
});


it.each(["wrong name", "missing table", "wrong columns", "missing79", "unknown81"])(
  "rejects unqualified Profile80 layout: %s", async (kind) => {
    await useRegisteredGuestSchema();
    const f = fixture(), opener = f.newOpener(), workspace = await opener();
    const { sql } = f.opened[0];
    if (kind === "wrong name") sql.exec("UPDATE schema_migrations SET name='unqualified' WHERE id=80");
    if (kind === "missing table") sql.exec("DROP TABLE account_private_profile_local");
    if (kind === "wrong columns") sql.exec("DROP TABLE account_private_profile_local; CREATE TABLE account_private_profile_local(account_id TEXT,accepted_snapshot_json TEXT,draft_json TEXT,updated_at TEXT)");
    if (kind === "missing79") sql.exec("DELETE FROM schema_migrations WHERE id=79");
    if (kind === "unknown81") sql.exec("INSERT INTO schema_migrations VALUES(81,'unknown','2026-11-21T00:00:00Z')");
    expect((await (await opener.readInitializedGuestOwner()).readEmptySessionInstallMetadata()).knownLayout).toBe(false);
    await expect(workspace.prepareEmptySessionInstall()).rejects.toThrow("PREFLIGHT_REQUIRED");
  },
);
it.each([80, 83] as const)("retains another Account private Profile and refuses empty Guest installation on schema%i", async (version) => {
  await useRegisteredGuestSchema(version);
  const f = fixture(), opener = f.newOpener(), workspace = await opener();
  const { sql } = f.opened[0];
  sql.prepare("INSERT INTO account_private_profile_local VALUES(?,NULL,'{}','2026-11-21T00:00:00Z')").run(randomUUID());
  const before = sql.prepare("SELECT * FROM account_private_profile_local").all();
  expect(await (await opener.readInitializedGuestOwner()).readEmptySessionInstallMetadata()).toMatchObject({knownLayout:true,anyNonempty:true});
  await expect(workspace.prepareEmptySessionInstall()).rejects.toThrow("PREFLIGHT_REQUIRED");
  expect((await workspace.readCensus(completeExternalInventory(workspace))).readyForServerPreflight).toBe(false);
  expect(sql.prepare("SELECT * FROM account_private_profile_local").all()).toEqual(before);
});
it.each([80, 83] as const)("upgrades existing schema79 to schema%i without changing its retained rows or old migration markers", async (version) => {
  await useRegisteredGuestSchema(version);
  const upgrade = migrations.splice(migrations.findIndex(({ id }) => id === 80));
  const f = fixture();
  await f.newOpener()();
  const { sql } = f.opened[0];
  sql.exec("CREATE TABLE retained_qa(value TEXT); INSERT INTO retained_qa VALUES('original local intent')");
  const before = sql.prepare("SELECT * FROM schema_migrations ORDER BY id").all();
  f.close();
  migrations.push(...upgrade);
  await f.newOpener()();
  const reopened = f.opened[0].sql;
  expect(reopened.prepare("SELECT * FROM schema_migrations WHERE id<80 ORDER BY id").all()).toEqual(before);
  expect(reopened.prepare("SELECT * FROM retained_qa").all()).toEqual([{value:"original local intent"}]);
  expect(reopened.prepare("SELECT id, name FROM schema_migrations WHERE id>=80 ORDER BY id").all())
    .toEqual(upgrade.map(({ id, name }) => ({ id, name })));
});

it("preserves an existing schema94 Guest when the settlement name cache is added", async () => {
  await useRegisteredGuestSchema(94);
  const f = fixture();
  const prior = await f.newOpener()();
  const trip = tripInput();
  await prior.trips.createTrip(trip);
  f.close();
  advanceAccountGeneration();
  await useRegisteredGuestSchema(95);
  const current = await f.newOpener()();
  expect(await current.trips.getTrip(trip.tripId)).toMatchObject({ id: trip.tripId, serverId: null });
  expect(f.opened[0].sql.prepare("SELECT MAX(id) AS version FROM schema_migrations").get()).toEqual({ version: 95 });
});

it.each([false, true])("preserves the original legacy adoption after a schema95 upgrade (publication requested: %s)", async (publicationRequested) => {
  const f = fixture();
  const old = await f.newOpener()();
  const trip = { ...tripInput(), syncFormatVersion: 2 as const, destinations: [] };
  await old.trips.createTrip(trip);
  const queuedOperations = () => f.opened[0].sql.prepare(
    "SELECT id, operation_type, owner_user_id, entity_id, idempotency_key, payload_json, status, attempt_count FROM sync_operations ORDER BY id",
  ).all();
  const before = queuedOperations();
  const inventory = await createGuestHandoffInventory({
    openWorkspace: async () => old,
    tripDrafts: createGuestTripDraftInventory(async () => {}),
    p1Drafts: createGuestP1DraftInventory(async () => {}),
  })();
  const openRecovery = (scope: typeof old.scope) => createGuestAdoptionRecovery({
    scope,
    files: f.files,
    assertGuest: async () => {},
  });
  const original = openRecovery(old.scope);
  const target = { adoptionId: randomUUID(), targetAccountId: randomUUID() };
  const checkpoint = await prepareGuestHandoffCheckpoint(inventory, target, async () => original);
  await inventory.resumeGuestBeforePublication();
  if (publicationRequested)
    await original.requestPublication(target.adoptionId, target.targetAccountId, checkpoint.preparationSha256);
  const originalBytes = await f.files.read(target.adoptionId, "prepared");
  f.close();
  advanceAccountGeneration();
  noteInspectedGuestPublications(f.guestId, []);
  expect(hasGuestPublicationHold(f.guestId)).toBe(false);
  await useRegisteredGuestSchema(95);

  const recovery = openRecovery({ ...old.scope, generation: getAccountGeneration() });
  const reopened = await recovery.read(target.adoptionId, target.targetAccountId);
  expect(reopened).toMatchObject({
    preparation: checkpoint.preparation,
    preparationSha256: checkpoint.preparationSha256,
    nextAction: publicationRequested ? "QUERY_SERVER_STATUS" : "RESUME_PREFLIGHT",
  });
  if (publicationRequested) {
    const opens = f.open.mock.calls.length;
    await expect(f.newOpener()()).rejects.toThrow("GUEST_PUBLICATION_STATUS_REQUIRED");
    expect(f.open).toHaveBeenCalledTimes(opens);
    expect(hasGuestPublicationHold(f.guestId)).toBe(true);
  } else {
    const current = await f.newOpener()();
    expect(await current.trips.getTrip(trip.tripId)).toMatchObject({ id: trip.tripId, serverId: null });
    expect(f.opened[0].sql.prepare("SELECT MAX(id) AS version FROM schema_migrations").get()).toEqual({ version: 95 });
    expect(queuedOperations()).toEqual(before);
    const freeze = await current.freezeForInventory();
    try {
      await expect(freeze.readTripP1Source()).rejects.toThrow("GUEST_REGISTERED_FILES_QUALIFICATION_REQUIRED");
    } finally {
      await freeze.release();
    }
    await recovery.requestUnpublishedCancellation(target.adoptionId, target.targetAccountId);
    await expect(recovery.requestPublication(target.adoptionId, target.targetAccountId, checkpoint.preparationSha256))
      .rejects.toThrow("GUEST_ADOPTION_PREPARATION_REQUIRED");
    const readCredential = vi.mocked(authRepository.guestVerificationSession.readForLocalCache);
    readCredential.mockResolvedValueOnce({ status: "REVOKED" });
    await recovery.finishServerCancellation(target.adoptionId, target.targetAccountId);
    const originalAttempt = await recovery.read(target.adoptionId);
    expect(originalAttempt?.nextAction).toBe("REMAIN_GUEST");
    const restart = { ...target, adoptionId: randomUUID() };
    const restartInventory = createGuestHandoffInventory({
      openWorkspace: async () => current,
      tripDrafts: createGuestTripDraftInventory(async () => {}),
      p1Drafts: createGuestP1DraftInventory(async () => {}),
    });
    const handoff = await restartInventory.prepareInertCapture(restart);
    try {
      const binding = { ...restart, sourceGuestLocalId: f.guestId };
      const nextCheckpoint = createGuestCaptureAdoptionCheckpoint({
        binding, files: f.files, assertCurrent: handoff.assertCurrent,
        qualifyPartition: handoff.prepublishQualification.qualifyPartition,
        isRetiredLegacyAttemptWithinGate: recovery.isRetiredLegacyAttemptWithinGate,
      });
      await nextCheckpoint.prepare(handoff.preparation);
      expect((await readGuestCapturePreparation(handoff.preparation)).projection)
        .toMatchObject({ trips: [{ create: { tripId: trip.tripId, operationId: trip.operationId } }] });
      expect(queuedOperations()).toEqual(before);
    } finally {
      await handoff.resumeGuestBeforePublication();
    }
  }
  expect(await f.files.read(target.adoptionId, "prepared")).toBe(originalBytes);
  expect(await f.files.listAttempts()).toHaveLength(publicationRequested ? 1 : 2);
});

it("reads every frozen Submission file and blocks orphan attempted work without changing the original workspace", async () => {
  const f = fixture();
  const batchId = randomUUID();
  const files = [{ batchId, variant: "pending", record: {
    version: 2 as const, accountId: f.guestId, tripId: randomUUID(), batchId,
    confirmBeforeSave: true, confirmed: false, resolutions: {},
  } }];
  const opener = createGuestLocalWorkspaceOpener({
    readPrincipal: async () => ({ kind: "GUEST", localId: f.guestId }),
    open: f.open,
    recoveryFiles: () => ({ listAttempts: async () => [], read: async () => null, create: vi.fn() }),
    submissionReader: owner => ({
      read: async () => { throw Error("SCOPED_READ_NOT_REACHED"); },
      inventory: async () => { await owner.assertCurrent(); return files; },
    }),
  });
  const vault = await (await opener()).freezeForInventory();
  try {
    expect(await vault.readSubmissionInventory()).toEqual(files);
    await expect(vault.verifyCaptureSource({})).rejects.toThrow("SOURCE_RECOVERY_REQUIRED");
    expect(await vault.readSubmissionInventory()).toEqual(files);
  } finally { await vault.release(); }
  await expect(vault.readSubmissionInventory()).rejects.toThrow("FREEZE_RELEASED");
});

it("does not open or migrate Guest SQLite for an absent original v2 publication marker", async () => {
  const f = fixture();
  const openCaptureRecoveryReadOnly = vi.fn();
  const opener = createGuestLocalWorkspaceOpener({
    readPrincipal: async () => ({ kind: "GUEST", localId: f.guestId }),
    open: f.open,
    openCaptureRecoveryReadOnly,
    recoveryFiles: () => ({ listAttempts: async () => [], read: async () => null, create: vi.fn() }),
  });
  await expect(opener.verifyCaptureSourceForPublicationRecovery({
    sourceGuestLocalId: f.guestId, targetAccountId: randomUUID(), adoptionId: randomUUID(),
  })).rejects.toThrow("GUEST_CAPTURE_PUBLICATION_REQUIRED");
  expect(openCaptureRecoveryReadOnly).not.toHaveBeenCalled();
  expect(f.open).not.toHaveBeenCalled();
});

it("seals current SQLite Trip, People, P1 and accepted text into the existing v2 preparation", async () => {
  await useRegisteredGuestSchema(83);
  const f = fixture();
  const checkFiles = vi.fn(async (id: string) => { expect(id).toBe(f.guestId); });
  const opener = createGuestLocalWorkspaceOpener({
    readPrincipal: async () => ({ kind: "GUEST", localId: f.guestId }),
    open: f.open,
    recoveryFiles: () => ({ listAttempts: async () => [], read: async () => null, create: vi.fn() }),
    assertNoGuestExternalFiles: checkFiles,
    submissionReader: owner => ({
      read: async () => null,
      inventory: async () => { await owner.assertCurrent(); return []; },
    }),
  });
  const workspace = await opener();
  const trip = { ...tripInput(), syncFormatVersion: 2 as const, destinations: [] };
  await workspace.trips.createTrip(trip);
  const p1 = await workspace.plan.createDraft(trip.tripId);
  await workspace.plan.save(p1, { ...p1.fields, title: "Frozen local walk", startDate: trip.startDate });
  const person = { operationId: randomUUID(), personId: randomUUID(), displayName: "Guest Traveller" };
  const setup = await workspace.currency.readSetup(trip.tripId);
  await workspace.currency.addTraveler(setup.context, person);
  const dependencies = {
    sha256: tripCoreSha256Hex,
    now: () => "2026-10-30T00:00:00.000Z",
    newId: randomUUID,
  };
  const session = createCaptureSubmissionSession({
    ...workspace.capture(dependencies),
    ...dependencies,
    context: { accountId: f.guestId, generation: workspace.scope.generation, tripId: "" },
    open: async () => { throw Error("UNEXPECTED_EXTERNAL_FILE"); },
  });
  const originalText = "12月3日，下午4点接旅客";
  const originalBytes = new TextEncoder().encode(originalText);
  const saved = await session.submit(
    [{ source: "magic_input", text: originalText, stagingId: 1 }],
    () => undefined,
    trip.tripId,
  );
  expect(saved.allInputsAccepted).toBe(true);
  expect(saved.processing.capability).toBe("NOT_INSTALLED");
  const [original] = saved.inputs;
  const before = f.opened[0].sql.prepare("SELECT * FROM local_capture_payloads").all();
  const pending = f.opened[0].sql.prepare("SELECT id,entity_id FROM sync_operations ORDER BY id").all();
  const target = { adoptionId: randomUUID(), targetAccountId: randomUUID() };
  const renew = createGuestHandoffInventory({
    openWorkspace: async () => workspace,
    tripDrafts: createGuestTripDraftInventory(async () => {}),
    p1Drafts: createGuestP1DraftInventory(async () => {}),
  });
  const handoff = await renew.prepareInertCapture(target);
  try {
    const { preparation, preflight } = handoff;
    const prepared = await readGuestCapturePreparation(preparation);
    expect(preflight).toMatchObject({ ...target, sourceGuestLocalId: f.guestId,
      contractVersion: 2, inventorySha256: preparation.inventorySha256,
      resources: { trips: 1, people: 2, items: 1, files: 1, fileBytes: originalBytes.length, liveDrafts: 0 } });
    expect(prepared.projection).toMatchObject({ sqliteVersion: 83, coverage: "SERVER_TRIP_PERSON_P1_ONLY",
      trips: [{
        create: { tripId: trip.tripId },
        people: [{ ...person, tripId: trip.tripId, tripCreateOperationId: trip.operationId }],
        coreIntents: [{ command: { target: { id: p1.itemId } } }],
      }] });
    const { qualifyPartition, qualifyRegistry } = handoff.prepublishQualification;
    await expect(qualifyPartition(prepared)).resolves.toEqual(prepared.expected);
    await expect(qualifyPartition({
      ...prepared, preparation: { ...prepared.preparation, adoptionId: randomUUID() },
    })).rejects.toThrow("PARTITION_PROOF_MISMATCH");
    const projection = prepared.projection as Parameters<typeof qualifyRegistry>[0];
    await expect(qualifyRegistry(projection)).resolves.toMatchObject({ projectionSha256: preparation.source.sha256 });
    await expect(qualifyRegistry({ ...projection, registrySha256: "d".repeat(64) }))
      .rejects.toThrow("SCHEMA_UNSUPPORTED");
    expect(prepared.manifest).toMatchObject({ sourceGuestLocalId: f.guestId,
      registryQualificationSha256: (prepared.projection as { registrySha256: string }).registrySha256,
      payloads: [{
        sourcePayloadId: original.payloadId, destinationPayloadId: original.payloadId,
        sha256: await tripCoreSha256Hex(originalBytes), byteCount: originalBytes.length,
      }],
      batches: [{
        source: { jobId: saved.batch.jobId, batchId: saved.batch.batchId, accountId: f.guestId },
        destination: { jobId: saved.batch.jobId, batchId: saved.batch.batchId, accountId: target.targetAccountId },
      }],
      inputs: [{
        source: { id: original.id, state: "ACCEPTED", captureId: original.captureId },
        destinationCaptureId: original.captureId,
      }],
    });
    await handoff.resumeGuestBeforePublication();
    const duplicate = await renew.prepareInertCapture(target);
    expect(duplicate.preparation).toEqual(preparation);
    expect(duplicate.preflight).toEqual(preflight);
    checkFiles.mockRejectedValueOnce(Error("GUEST_CAPTURE_EXTERNAL_FILES_REQUIRE_RESTORE"));
    await expect(duplicate.assertCurrent()).rejects.toThrow("EXTERNAL_FILES_REQUIRE_RESTORE");
    await duplicate.resumeGuestBeforePublication();
    advanceAccountGeneration();
    const recovered = createGuestHandoffInventory({
      openWorkspace: opener,
      tripDrafts: createGuestTripDraftInventory(async () => {}),
      p1Drafts: createGuestP1DraftInventory(async () => {}),
    });
    const previous = await recovered.prepareInertCapture(target, preparation);
    expect(previous.scope.generation).toBeGreaterThan(handoff.scope.generation);
    expect(previous.preparation).toEqual(preparation);
    expect(previous.preflight).toEqual(preflight);
    await previous.resumeGuestBeforePublication();
    checkFiles.mockRejectedValueOnce(Error("GUEST_CAPTURE_EXTERNAL_FILES_REQUIRE_RESTORE"));
    await expect(recovered.prepareInertCapture(target, preparation)).rejects.toThrow("EXTERNAL_FILES_REQUIRE_RESTORE");
    expect(f.opened[0].sql.prepare("SELECT * FROM local_capture_payloads").all()).toEqual(before);
    expect(f.opened[0].sql.prepare("SELECT id,entity_id FROM sync_operations ORDER BY id").all()).toEqual(pending);
  } finally { await handoff.resumeGuestBeforePublication(); }
});

it("freezes original Trip and P1 EDIT snapshots in a normal v2 adoption", async () => {
  await useRegisteredGuestSchema(83);
  const f = await handoffFixture();
  const openWorkspace = createGuestLocalWorkspaceOpener({
    readPrincipal: async () => ({ kind: "GUEST", localId: f.f.guestId }),
    open: f.f.open, recoveryFiles: () => f.f.files,
    async assertNoGuestExternalFiles() {},
    submissionReader: owner => ({
      async read() { await owner.assertCurrent(); return null; },
      async inventory() { await owner.assertCurrent(); return []; },
    }),
  });
  const handoff = await createGuestHandoffInventory({
    ...f.deps, openWorkspace,
  }).prepareInertCapture({
    targetAccountId: randomUUID(), adoptionId: randomUUID(),
  });
  try {
    expect(handoff.preflight.resources).toMatchObject({ trips: 1, items: 1, liveDrafts: 2 });
    const drafts = handoff.preparation.drafts.map(({ canonicalText }) => JSON.parse(canonicalText));
    expect(drafts).toEqual(expect.arrayContaining([
      f.tripSnapshot,
      expect.objectContaining({ mode: "EDIT", itemId: f.saved.itemId,
        fields: expect.objectContaining({ title: "  Unsubmitted P1 edit  " }) }),
    ]));
    expect(f.tripResume).not.toHaveBeenCalled();
    expect(f.p1Resume).not.toHaveBeenCalled();
  } finally { await handoff.resumeGuestBeforePublication(); }
  expect(f.tripResume).toHaveBeenCalledOnce();
  expect(f.p1Resume).toHaveBeenCalledOnce();
});

it("does not fall back with an orphan v2 publication marker or open a Guest database", async () => {
  const f = fixture();
  const adoptionId = randomUUID();
  const opener = createGuestLocalWorkspaceOpener({
    readPrincipal: async () => ({ kind: "GUEST", localId: f.guestId }),
    open: f.open,
    recoveryFiles: () => ({ listAttempts: async () => [adoptionId],
      read: async (_id, checkpoint) => checkpoint === "publish-requested" ? "{}" : null,
      create: vi.fn(),
    }),
  });
  await expect(opener()).rejects.toThrow("RECOVERY_ORPHAN");
  expect(hasGuestPublicationHold(f.guestId)).toBe(true);
  expect(f.open).not.toHaveBeenCalled();
});

it("prepares an unsaved Trip Create from real Guest SQLite without inventing a saved Trip", async () => {
  await useRegisteredGuestSchema(83);
  const f = fixture();
  const openWorkspace = createGuestLocalWorkspaceOpener({
    readPrincipal: async () => ({ kind: "GUEST", localId: f.guestId }),
    open: f.open,
    recoveryFiles: () => f.files,
    async assertNoGuestExternalFiles() {},
    submissionReader: owner => ({
      async read() { await owner.assertCurrent(); return null; },
      async inventory() { await owner.assertCurrent(); return []; },
    }),
  });
  const tripDrafts = createGuestTripDraftInventory(async () => {});
  const operation = { tripId: randomUUID(), operationId: randomUUID() };
  const snapshot = {
    schemaId: "otr.auth.guest-trip-draft/1" as const,
    mode: "CREATE" as const, tripId: operation.tripId, draftId: randomUUID(),
    value: { operation, name: "  Unfinished trip  ", start: "2026-", end: "",
      destinations: [], selfNickname: "", knownSelfName: "", travelers: [] },
  };
  tripDrafts.register({
    freeze: () => ({ snapshot, isCurrent: () => true, resume: vi.fn() }),
  });
  const handoff = await createGuestHandoffInventory({
    openWorkspace, tripDrafts, p1Drafts: createGuestP1DraftInventory(async () => {}),
  }).prepareInertCapture({ adoptionId: randomUUID(), targetAccountId: randomUUID() });
  try {
    expect(handoff.preflight.resources).toEqual({
      trips: 0, people: 0, items: 0, files: 0, fileBytes: 0, liveDrafts: 1,
    });
    expect(handoff.preparation.tripIds).toEqual([]);
    expect(JSON.parse(handoff.preparation.drafts[0].canonicalText)).toEqual(snapshot);
    expect(f.opened[0].sql.prepare("SELECT count(*) AS n FROM sync_operations").get()?.n).toBe(0);
  } finally {
    await handoff.resumeGuestBeforePublication();
  }
});

it("keeps a composer-only workspace intact before a grant can be sent", async () => {
  await useRegisteredGuestSchema(83);
  const f = fixture();
  const sha256 = "e".repeat(64);
  const workspace = createGuestLocalWorkspaceOpener({
    readPrincipal: async () => ({ kind: "GUEST", localId: f.guestId }),
    open: f.open, recoveryFiles: () => f.files,
    async assertNoGuestExternalFiles() {},
    async readCaptureDraftInventory({ accountId, generation, assertCurrent }) {
      await assertCurrent();
      return { accountId, generation, uncovered: [],
        files: [{ store: "import-originals", name: sha256, byteCount: 3, sha256 }] };
    },
    submissionReader: owner => ({
      async read() { await owner.assertCurrent(); return null; },
      async inventory() { await owner.assertCurrent(); return []; },
    }),
  });
  const inventory = createGuestHandoffInventory({
    openWorkspace: workspace,
    tripDrafts: createGuestTripDraftInventory(async () => {}),
    p1Drafts: createGuestP1DraftInventory(async () => {}),
  });
  await expect(inventory.prepareInertCapture({
    adoptionId: randomUUID(), targetAccountId: randomUUID(),
  })).rejects.toThrow("WORKSPACE_UNSUPPORTED");
  expect(await f.files.listAttempts()).toEqual([]);
  expect(hasGuestPublicationHold(f.guestId)).toBe(false);
});

it.each([
  { withComposer: false, withStay: false },
  { withComposer: true, withStay: false },
  { withComposer: true, withStay: true },
])("rechecks the sealed Guest census before v2 login ($withComposer composer, $withStay stay)", async ({ withComposer, withStay }) => {
  await useRegisteredGuestSchema(83);
  const f = fixture();
  const { createPublishedGuestCaptureLogin } = await import("./guestCaptureLoginRecovery");
  const { createGuestCaptureAdoptionCheckpoint } = await import("./guestCaptureAdoptionCheckpoint");
  const { buildCoreActorCollection } = await import("../../../backend/src/tripCoreV2Collection");
  const { emptyCoreGraph } = await import("@/domain/trip/tripCoreV2Mutation");
  const { coreHashValue } = await import("@/domain/trip/tripCoreV2Read");
  const { guestTripP1ProjectionV2Schema } = await import("./guestTripP1ProjectionV2");
  const { beginAccountTransition, endAccountTransition } = await import("./accountRequestContext");
  const binding = { sourceGuestLocalId: f.guestId, adoptionId: randomUUID(), targetAccountId: randomUUID() };
  const scope = { accountId: binding.targetAccountId, generation: getAccountGeneration() };
  const openCopy = vi.fn(async () => {
    const db = new DatabaseSync(f.databasePath, { readOnly: true });
    return {
      async getFirstAsync<T>(sql: string, ...params: never[]) { return (db.prepare(sql).get(...params) ?? null) as T | null; },
      async getAllAsync<T>(sql: string, ...params: never[]) { return db.prepare(sql).all(...params) as T[]; },
      async runAsync(): Promise<never> { throw Error("FIXTURE_READ_ONLY"); },
      async withTransactionAsync(work: () => Promise<void>) { await work(); },
      async closeAsync() { db.close(); },
    };
  });
  const submissionReader: typeof import("../repositories/importSubmissionRepository").createScopedImportSubmissionReader =
    (owner) => ({
      async read() { await owner.assertCurrent(); return null; },
      async inventory() { await owner.assertCurrent(); return []; },
    });
  let composerSha256 = "a".repeat(64);
  const workspace = createGuestLocalWorkspaceOpener({
    readPrincipal: async () => ({ kind: "GUEST", localId: f.guestId }),
    open: f.open,
    recoveryFiles: () => f.files,
    openCaptureRecoveryReadOnly: openCopy,
    async assertNoGuestExternalFiles() {},
    async readCaptureDraftInventory({ accountId, generation, assertCurrent }) {
      await assertCurrent();
      return { accountId, generation, uncovered: [], files: withComposer ? [{
        store: "import-originals", name: composerSha256, byteCount: 3, sha256: composerSha256,
      }] : [] };
    },
    submissionReader,
    async verifyCaptureRecoveryTarget() { return scope.accountId; },
  });
  const guest = await workspace();
  const profile = { ...privateProfileDraft(), displayName: "旅行者 Zoë" };
  await guest.profile.saveDraft({ accountId: f.guestId, generation: guest.scope.generation }, profile);
  const trip = { ...tripInput(), syncFormatVersion: 2 as const, destinations: [] };
  await guest.trips.createTrip(trip);
  if (withStay) {
    const stay = await guest.stay.createDraft(trip.tripId);
    await guest.stay.save(stay, {
      ...stay.fields, title: "Saved guest stay", startDate: "2026-11-08", endDate: "2026-11-09",
    });
  }
  const original = await captureFixture(f);
  const p1 = await guest.plan.createDraft(trip.tripId);
  const live = createGuestP1DraftInventory(async () => {});
  live.register({
    freeze: () => ({
      snapshot: { schemaId: "otr.auth.guest-p1-draft/1", tripId: trip.tripId, itemId: p1.itemId,
        mode: "CREATE", fields: { ...p1.fields, title: "  原草稿  " },
        initialFields: p1.fields, firstAttempt: null, placeSelection: null },
      isCurrent: () => true,
      resume: vi.fn(),
    }),
  });
  const originalDatabase = readFileSync(f.databasePath);
  const handoff = await createGuestHandoffInventory({
    openWorkspace: async () => guest,
    tripDrafts: createGuestTripDraftInventory(async () => {}),
    p1Drafts: live,
  }).prepareInertCapture({ adoptionId: binding.adoptionId, targetAccountId: scope.accountId });
  expect(handoff.preflight.resources.liveDrafts).toBe(1);
  expect(JSON.stringify(handoff.preflight)).not.toContain(profile.displayName);
  expect(JSON.stringify(handoff.preparation)).not.toContain(profile.displayName);
  expect(handoff.preparation.drafts[0].id).toBe(p1.itemId);
  const checkpoint = createGuestCaptureAdoptionCheckpoint({
    binding, files: f.files, assertCurrent: async () => {}, ...handoff.prepublishQualification,
  });
  const { preparationSha256 } = await checkpoint.prepare(handoff.preparation);
  const planSha256 = "c".repeat(64);
  const { resources: _resources, ...request } = handoff.preflight;
  const source = guestTripP1ProjectionV2Schema.parse(JSON.parse(handoff.preparation.source.canonicalText));
  expect(source.coverage).toBe(withStay ? "SERVER_TRIP_PERSON_MANUAL_P1_P6" : "SERVER_TRIP_PERSON_P1_ONLY");
  const owner = randomUUID();
  const time = "2026-11-29T00:00:00Z";
  const body = {
    ...request, schemaId: "otr.auth.guest-adoption-receipt/2" as const, receiptId: randomUUID(),
    grantId: randomUUID(), policyVersion: "ISOLATED_LOCAL_TEST", recordedAt: time,
    outcome: "PUBLISHED" as const, preparationSha256, planSha256, executionSha256: "d".repeat(64),
    trips: [{
      tripId: trip.tripId, createOperationId: trip.operationId,
      ownerPersonId: owner, sourceCreatorPersonId: source.trips[0].creator.personId,
      personMappings: [{ sourcePersonId: source.trips[0].creator.personId, targetPersonId: owner }],
      ledgerSnapshotSha256: "e".repeat(64),
      operations: [{ queueId: trip.operationId, operationId: trip.operationId, kind: "TRIP_CREATE" as const,
        owningReceiptSha256: "f".repeat(64), domainReceiptId: null, sourceIntentSha256: null, mappedIntentSha256: null }],
    }],
  };
  const receipt = { ...body, receiptSha256: await coreHashValue("otr-auth-guest-adoption-receipt-v2", body, tripCoreSha256Hex) };
  const actor = { accountId: scope.accountId, tripId: trip.tripId, active: true,
    canManageShared: false, personId: owner, personIds: [owner] };
  const collection = await buildCoreActorCollection(emptyCoreGraph(), actor, {
    epoch: randomUUID(), revision: 1, accessRevision: 1, generatedAt: time,
  }, [{ person_id: owner, account_id: scope.accountId, active: true, participating: true, revision: 1 }], tripCoreSha256Hex);
  const target = serializeDatabaseTransactions(await f.connect("isolated-target.db"));
  const actual = await vi.importActual<typeof import("../db/migrations")>("../db/migrations");
  const priorMigrations = migrations.splice(0, migrations.length, ...actual.migrations);
  try {
    await runMigrations(target);
  } finally {
    migrations.splice(0, migrations.length, ...priorMigrations);
  }
  const targetSql = f.opened.at(-1)!.sql;
  const published = { ...request, status: "PUBLISHED" as const,
    nextAction: "READ_PUBLICATION_RECEIPT" as const, receipt: { receiptId: receipt.receiptId, receiptSha256: receipt.receiptSha256 } };
  const status = vi.fn(async () => published);
  const recoverReceipt = vi.fn(async () => receipt);
  const forbidden = vi.fn(async (): Promise<never> => { throw Error("NO_NEW_ORIGINAL_OPERATION"); });
  const { createAdoptedEditorDraftRepository } = await import("../repositories/adoptedEditorDraftRepository");
  const draftStorage = new Map<string, string>();
  const adoptedDrafts = createAdoptedEditorDraftRepository({
    async getItem(key) { return draftStorage.get(key) ?? null; },
    async setItem(key, value) { draftStorage.set(key, value); },
  }, async () => scope.accountId, () => f.files);
  const bindEditorDrafts = vi.fn(adoptedDrafts.bindDuringInstall);
  const restoreComposer: typeof import("../repositories/captureDraftRepository").adoptCaptureDraftInventory =
    vi.fn(async (proof, auth) => {
      await auth.assertSourceAuthorized(proof);
      await auth.assertTripReadable(trip.tripId);
      expect(auth.binding).toEqual(binding);
      expect(await auth.account()).toBe(binding.targetAccountId);
      const readback = { canonicalText: "{}", sha256: "f".repeat(64), bytes: 2 };
      return { drafts: [], readback };
    });
  const prepareLogin = createPublishedGuestCaptureLogin({
    withSource: workspace.withCaptureSourceForPublicationRecovery,
    async openTarget() {
      if (withStay) throw Error("VERIFIED_TYPED_CENSUS_REACHED_TARGET");
      return target;
    },
    targetFiles: submissionReader,
    bindEditorDrafts, restoreComposer,
    transport: () => ({
      v2: { preflight: forbidden, stage: forbidden, publish: forbidden, cancel: forbidden, status, receipt: recoverReceipt },
      targetReads: {
        scope, async account() { return scope.accountId; },
        async ensureProfile() { return null as never; },
        discovery: { async page() {
          return { trips: [{ id: trip.tripId, name: trip.name, destination: null, startDate: trip.startDate,
            endDate: trip.endDate, createdAt: time }], nextCursor: null };
        } },
        core: { async collection() { return collection; }, async receipt() { return null; } },
      },
    }),
  });
  try {
    await expect(prepareLogin(binding)).rejects.toThrow("PUBLICATION_REQUIRED");
    expect(openCopy).not.toHaveBeenCalled();
    expect(status).not.toHaveBeenCalled();
    await checkpoint.beginPublication({ ...request, planSha256 }, preparationSha256);
    advanceAccountGeneration();
    scope.generation = getAccountGeneration();
    expect(scope.generation).toBeGreaterThan(handoff.scope.generation);
    if (withComposer) {
      composerSha256 = "b".repeat(64);
      await expect(prepareLogin(binding)).rejects.toThrow("GUEST_CAPTURE_WORKSPACE_CHANGED");
      expect(status).not.toHaveBeenCalled();
      expect(restoreComposer).not.toHaveBeenCalled();
      composerSha256 = "a".repeat(64);
    }
    if (withStay) {
      await expect(prepareLogin(binding)).rejects.toThrow("VERIFIED_TYPED_CENSUS_REACHED_TARGET");
      expect(status).not.toHaveBeenCalled();
      expect(forbidden).not.toHaveBeenCalled();
      expect(readFileSync(f.databasePath)).toEqual(originalDatabase);
      return;
    }
    status.mockResolvedValueOnce({ ...request, status: "IN_PROGRESS", nextAction: "QUERY_SERVER_STATUS" } as unknown as typeof published);
    await expect(prepareLogin(binding)).rejects.toThrow("PUBLICATION_OUTCOME_UNKNOWN");
    expect(recoverReceipt).not.toHaveBeenCalled();
    expect(restoreComposer).not.toHaveBeenCalled();
    expect(targetSql.prepare("SELECT count(*) n FROM local_capture_payloads").get()).toEqual({ n: 0 });
    expect(targetSql.prepare("SELECT count(*) n FROM account_private_profile_local").get()).toEqual({ n: 0 });
    const first = await prepareLogin(binding);
    const retry = await prepareLogin(binding);
    expect(first.binding).toEqual(binding);
    expect(retry.binding).toEqual(binding);
    expect(targetSql.prepare("SELECT account_id,accepted_snapshot_json,draft_json FROM account_private_profile_local").all())
      .toEqual([{ account_id: binding.targetAccountId, accepted_snapshot_json: null, draft_json: JSON.stringify(profile) }]);
    expect(restoreComposer).toHaveBeenCalledTimes(withComposer ? 2 : 0);
    expect(targetSql.prepare("SELECT id,sha256,bytes FROM local_capture_payloads WHERE account_id=?").all(scope.accountId))
      .toEqual([{ id: original.payloadId, sha256: original.sha256, bytes: original.bytes }]);
    expect(targetSql.prepare("SELECT count(*) n FROM sync_operations").get()).toEqual({ n: 0 });
    const requestCount = status.mock.calls.length;
    expect(bindEditorDrafts).not.toHaveBeenCalled();
    expect(await adoptedDrafts.listP1Creates(scope, trip.tripId)).toEqual([]);
    const lease = await beginAccountTransition();
    try { await expect(retry.qualifyLocalCache(lease)).resolves.toBeUndefined(); }
    finally { endAccountTransition(lease); }
    expect(bindEditorDrafts).toHaveBeenCalledExactlyOnceWith(lease, scope.accountId,
      expect.objectContaining({ adoptionId: binding.adoptionId, receiptId: receipt.receiptId,
        checkpoint: "CAPTURE_RESTORED" }));
    expect(await adoptedDrafts.listP1Creates({ ...scope, generation: getAccountGeneration() }, trip.tripId))
      .toEqual([{ slot: { id: p1.itemId, adoptionId: binding.adoptionId,
        sha256: handoff.preparation.drafts[0].sha256 },
        snapshot: expect.objectContaining({ itemId: p1.itemId, fields: expect.objectContaining({ title: "  原草稿  " }) }) }]);
    expect(status).toHaveBeenCalledTimes(requestCount);
    expect(restoreComposer).toHaveBeenCalledTimes(withComposer ? 2 : 0);
    expect(forbidden).not.toHaveBeenCalled();
    expect(readFileSync(f.databasePath)).toEqual(originalDatabase);
  } finally {
    if (!hasGuestPublicationHold(f.guestId)) await handoff.resumeGuestBeforePublication();
  }
}, 15000);

it.each(["cold-retry", "attempted", "foreign-prior"] as const)("uses normal login for standalone saved Guest Capture: %s", async (kind) => {
  await useRegisteredGuestSchema(83);
  const network = vi.spyOn(globalThis, "fetch").mockImplementation(() => { throw Error("NETWORK_FORBIDDEN"); });
  const { createAuthRepository } = await import("./authSessionRepository");
  const { beginAccountTransition, endAccountTransition } = await import("./accountRequestContext");
  const f = fixture();
  const values = new Map<string, string>();
  const storage = {
    getItem: async (key: string) => values.get(key) ?? null,
    setItem: async (key: string, value: string) => { values.set(key, value); },
    deleteItem: async (key: string) => { values.delete(key); },
  };
  const target = randomUUID();
  const bytes = Uint8Array.of(255, 216, 255, 1, 2);
  const digest = await tripCoreSha256Hex(bytes);
  const dependencies = { sha256: tripCoreSha256Hex, now: () => "2026-12-01T00:00:00.000Z", newId: randomUUID };
  let repo!: ReturnType<typeof createAuthRepository>;
  let failCopyResponse = true;
  let retainedAttempt: { batchId: string; tripId: string } | undefined;
  const openTarget = vi.fn(async () => {
    const db = await f.connect("account.db");
    await runMigrations(db);
    return db;
  });
  const open = () => createGuestLocalWorkspaceOpener({
    readPrincipal: () => repo.readCommittedLocalPrincipal(),
    open: f.open, recoveryFiles: () => f.files, openCaptureTarget: openTarget,
    assertNoGuestExternalFiles: async () => {},
    submissionReader: owner => ({ read: async () => null, inventory: async () => {
      await owner.assertCurrent();
      return retainedAttempt && owner.accountId === f.guestId
        ? [{ batchId: retainedAttempt.batchId, variant: "pending", record: {
          ...retainedAttempt, version: 2, accountId: f.guestId,
          confirmBeforeSave: true, confirmed: false, resolutions: {},
        } }]
        : [];
    } }),
    readCaptureDraftInventory: async ({ accountId, generation, assertCurrent }) => {
      await assertCurrent();
      return { accountId, generation, uncovered: [], files: [
        { store: "import-originals", name: digest, sha256: digest, byteCount: bytes.length },
      ] };
    },
    adoptCaptureDraftInventory: async (proof, auth) => {
      await auth.assertSourceAuthorized(proof);
      if (failCopyResponse) { failCopyResponse = false; throw Error("INTERRUPTED_AFTER_SQLITE_RESTORE"); }
      return { drafts: [], readback: { canonicalText: "{}", bytes: 2, sha256: digest } };
    },
  });
  const createRepo = () => {
    const workspace = open();
    repo = createAuthRepository(storage, () => f.guestId, {
      async prepareEmptyGuest(_localId, candidate) {
        return (await workspace()).prepareEmptySessionInstall(candidate);
      },
    });
    return workspace;
  };
  const openSource = createRepo();
  await repo.readLocalAuthSnapshot();
  const workspace = await openSource();
  const capture = createCaptureSubmissionSession({ ...workspace.capture(dependencies), ...dependencies,
    context: { accountId: f.guestId, generation: workspace.scope.generation, tripId: "" }, open: async () => ({ bytes }) });
  const saved = await capture.submit([{ source: "photos", name: "qa.jpg", typeHint: "image/jpeg", temporaryUri: "file:///qa.jpg", size: bytes.length }], () => undefined,
    kind === "foreign-prior" ? randomUUID() : null);
  expect(saved.allInputsAccepted).toBe(true);
  const original = f.opened[0].sql.prepare("SELECT * FROM capture_submission_inputs").all();
  if (kind === "attempted") retainedAttempt = { batchId: saved.batch.batchId, tripId: randomUUID() };
  const signIn = (userId: string) => repo.prepareSessionInstall({
    accessToken: "isolated-normal-login", refreshToken: "isolated-normal-login", expiresAt: "2026-12-02T00:00:00Z",
    identity: { userId, displayName: "", email: "qa@example.test" },
  });
  if (kind !== "cold-retry") {
    await expect(signIn(target)).rejects.toThrow(kind === "attempted"
      ? "GUEST_ADOPTION_PREFLIGHT_REQUIRED" : "GUEST_CAPTURE_FOREIGN_TRIP");
    expect([...values.keys()].some(key => key.includes("guest-composer-target"))).toBe(false);
    expect(openTarget).not.toHaveBeenCalled();
    expect(f.opened[0].sql.prepare("SELECT * FROM capture_submission_inputs").all()).toEqual(original);
    expect(network).not.toHaveBeenCalled();
    return;
  }
  await expect(signIn(target)).rejects.toThrow("INTERRUPTED_AFTER_SQLITE_RESTORE");
  expect(await repo.readCommittedLocalPrincipal()).toEqual({ kind: "GUEST", localId: f.guestId });
  expect(f.opened[0].sql.prepare("SELECT * FROM capture_submission_inputs").all()).toEqual(original);
  f.close();
  advanceAccountGeneration();
  createRepo();
  await expect(signIn(randomUUID())).rejects.toThrow("GUEST_ADOPTION_LOCAL_TARGET_MISMATCH");
  const prepared = await signIn(target);
  const lease = await beginAccountTransition();
  try { await prepared.install(lease); } finally { endAccountTransition(lease); prepared.release(); }
  expect(await createAuthRepository(storage).readCommittedLocalPrincipal()).toEqual({ kind: "ACCOUNT", accountId: target });
  const targetDb = await f.connect("account.db");
  const restored = await createCaptureSubmissionRepository(targetDb, async () => target, dependencies).reopen(saved.batch.jobId);
  expect(restored.batch).toMatchObject({ accountId: target, jobId: saved.batch.jobId, batchId: saved.batch.batchId });
  expect(restored.inputs).toEqual(saved.inputs.map(input => ({ ...input, revision: 2 })));
  const targets = f.opened.at(-1)!.sql;
  expect(targets.prepare("SELECT bytes FROM local_capture_payloads WHERE account_id=?").get(target)?.bytes).toEqual(bytes);
  expect(targets.prepare("SELECT count(*) AS n FROM capture_submission_batches").get()?.n).toBe(1);
  expect(targets.prepare("SELECT count(*) AS n FROM sync_operations").get()?.n).toBe(0);
  expect(await f.files.listAttempts()).toEqual([]);
  expect(network).not.toHaveBeenCalled();
});

it.each([false, true])("retains a local-only Guest Profile through ordinary login, existing target draft: %s", async (hasExisting) => {
  await useRegisteredGuestSchema(83);
  const { createAuthRepository } = await import("./authSessionRepository");
  const { beginAccountTransition, endAccountTransition } = await import("./accountRequestContext");
  const f = fixture();
  const values = new Map<string, string>();
  const storage = {
    getItem: async (key: string) => values.get(key) ?? null,
    setItem: async (key: string, value: string) => { values.set(key, value); },
    deleteItem: async (key: string) => { values.delete(key); },
  };
  const target = randomUUID();
  const draft = { ...privateProfileDraft(), mode: "UNSPLIT" as const, fullName: "林 e\u0301" };
  const existing = { ...privateProfileDraft(), displayName: "Existing private draft" };
  const openTarget = async () => {
    const db = await f.connect("account.db");
    await runMigrations(db);
    return db;
  };
  const createRuntime = () => {
    const repo = createAuthRepository(storage, () => f.guestId, {
      async prepareEmptyGuest(_localId, candidate) {
        return (await workspace()).prepareEmptySessionInstall(candidate);
      },
    });
    const workspace = createGuestLocalWorkspaceOpener({
      readPrincipal: () => repo.readCommittedLocalPrincipal(),
      open: f.open, recoveryFiles: () => f.files, openCaptureTarget: openTarget,
      submissionReader: () => ({ read: async () => null, inventory: async () => [] }),
      async readCaptureDraftInventory(scope) {
        await scope.assertCurrent();
        return { accountId: scope.accountId, generation: scope.generation, uncovered: [], files: [] };
      },
    });
    return { repo, workspace };
  };
  const active = createRuntime();
  await active.repo.readLocalAuthSnapshot();
  const first = await active.workspace();
  await first.profile.saveDraft({ accountId: f.guestId, generation: first.scope.generation }, draft);
  f.close();
  advanceAccountGeneration();
  const cold = createRuntime();
  const restored = await cold.workspace();
  const guestScope = { accountId: f.guestId, generation: restored.scope.generation };
  await expect(restored.profile.read(guestScope)).resolves.toEqual({ accountId: f.guestId, accepted: null, draft });
  if (hasExisting) {
    await (await openTarget()).runAsync("INSERT INTO account_private_profile_local VALUES(?,NULL,?,?)",
      target, JSON.stringify(existing), "2026-12-01T00:00:00Z");
  }
  const login = (repo: ReturnType<typeof createAuthRepository>, userId: string) => repo.prepareSessionInstall({
    accessToken: "isolated", refreshToken: "isolated", expiresAt: "2026-12-02T00:00:00Z",
    identity: { userId, email: "qa@example.test", displayName: "" },
  });
  const interrupted = await login(cold.repo, target);
  interrupted.release();
  await expect(restored.profile.read(guestScope)).resolves.toMatchObject({ draft });
  await expect(restored.profile.saveDraft(guestScope, existing)).rejects.toThrow("GUEST_INVENTORY_FROZEN");
  f.close();
  advanceAccountGeneration();
  const resumed = createRuntime();
  await expect(login(resumed.repo, randomUUID())).rejects.toThrow("GUEST_ADOPTION_LOCAL_TARGET_MISMATCH");
  const prepared = await login(resumed.repo, target);
  const lease = await beginAccountTransition();
  try { await prepared.install(lease); }
  finally { endAccountTransition(lease); prepared.release(); }
  expect(await resumed.repo.readCommittedLocalPrincipal()).toEqual({ kind: "ACCOUNT", accountId: target });
  const targetDb = await openTarget();
  expect(await targetDb.getAllAsync("SELECT account_id,accepted_snapshot_json,draft_json FROM account_private_profile_local"))
    .toEqual([{ account_id: target, accepted_snapshot_json: null, draft_json: JSON.stringify(hasExisting ? existing : draft) }]);
  const sourceDb = await f.connect(`otr-guest-${f.guestId}.db`);
  expect(await sourceDb.getAllAsync("SELECT account_id,draft_json FROM account_private_profile_local"))
    .toEqual([{ account_id: f.guestId, draft_json: JSON.stringify(draft) }]);
  await expect(restored.profile.read(guestScope)).rejects.toThrow();
  expect(await f.files.listAttempts()).toEqual([]);
});

it("keeps a Guest Trip deleted after cold reopen without adopting its retained graph", async () => {
  const network = vi.spyOn(globalThis, "fetch").mockRejectedValue(Error("OFFLINE"));
  const f = fixture();
  const workspace = await f.newOpener()();
  const removed = tripInput();
  const kept = tripInput();
  await workspace.trips.createTrip(removed);
  await workspace.trips.createTrip(kept);
  const draft = await workspace.plan.createDraft(removed.tripId);
  await workspace.plan.save(draft, { ...draft.fields, title: "Deleted Trip plan", startDate: removed.startDate });

  const actual = await vi.importActual<typeof import("../db/migrations")>("../db/migrations");
  const db = f.opened.at(-1)!.sql;
  for (const migration of actual.migrations.filter(({ id }) => id > 74)) {
    db.exec(migration.sql);
    db.prepare("INSERT INTO schema_migrations VALUES(?,?,?)")
      .run(migration.id, migration.name, "test");
  }
  f.close();
  const latest = await f.newOpener()();
  await expect(latest.trips.deleteLocalTrip(randomUUID()))
    .rejects.toThrow("TRIP_PERSON_LOCAL_CREATOR_REQUIRED");
  await latest.trips.deleteLocalTrip(removed.tripId);
  await latest.trips.deleteLocalTrip(removed.tripId);
  f.close();

  const restored = await f.newOpener()();
  expect(await restored.trips.getTrip(removed.tripId)).toBeNull();
  expect((await restored.trips.listTrips()).map(({ id }) => id)).toEqual([kept.tripId]);
  const census = await restored.readCensus(completeExternalInventory(restored));
  expect(census.tripIds).toEqual([kept.tripId]);
  expect(census.totals).toMatchObject({ trips: 1, people: 1, p1Items: 0 });

  const { readGuestTripP1Records } = await import("./guestTripP1Source");
  const { guestCensusTablesSha256 } = await import("./guestRegisteredFileQualification");
  const owner = async () => f.guestId;
  const projected = await readGuestTripP1Records({
    database: await f.connect(`otr-guest-${f.guestId}.db`),
    scope: restored.scope,
    owner,
    assertCurrent: async () => {
      expect(getAccountGeneration()).toBe(restored.scope.generation);
    },
    readCensus: restored.readCensus,
  }, await guestCensusTablesSha256(census.tables));
  expect(projected.trips.map(({ create }) => create.tripId)).toEqual([kept.tripId]);
  expect(projected.trips[0]?.coreIntents).toEqual([]);
  expect(network).not.toHaveBeenCalled();
  const { sql } = f.opened.at(-1)!;
  expect(sql.prepare("SELECT count(*) AS n FROM trip_deletion_tombstones").get()).toEqual({ n: 1 });
  expect(sql.prepare("SELECT count(*) AS n FROM sync_operations WHERE trip_id=?").get(removed.tripId))
    .toEqual({ n: 2 });
});

it("Guest Item deletion survives a cold workspace reopen and never enables dispatch", async () => {
  const f = fixture();
  const workspace = await f.newOpener()();
  const input = tripInput();
  await workspace.trips.createTrip(input);
  const draft = await workspace.plan.createDraft(input.tripId);
  const saved = await workspace.plan.save(draft, {
    ...draft.fields, title: "Synthetic Guest outing", startDate: input.startDate,
  });
  const preview = await workspace.itemDelete.preview(input.tripId, saved.itemId, "P1");
  expect(preview).toMatchObject({ blocked: null, shared: false, title: "Synthetic Guest outing" });
  await workspace.itemDelete.commit(preview!);
  f.close();
  advanceAccountGeneration();
  const cold = await f.newOpener()();
  expect(cold.syncAllowed).toBe(false);
  expect((await cold.days.trip(input.tripId)).localManual?.items).toEqual([]);
  expect(await cold.itemDelete.preview(input.tripId, saved.itemId, "P1")).toBeNull();
});

import { coreDateBoundary } from "../../domain/trip/tripCoreV2Temporal";
import {
  emptyFlightSegment,
  sparseFlightSavePlan,
  flightSegmentFromRead,
} from "../../features/day-feed/manualFlightFormFields";
import { runMigrations } from "../db/migrationRunner";
import { createTripLocalManualReader } from "./tripLocalManualReadRepository";
import { createCoreP6DayFeedReader } from "./tripCoreV2P6DayFeedRepository";
import { createManualStayRepository } from "./manualStayRepository";
import { createManualRentalRepository } from "./manualRentalRepository";
import { createManualActivityRepository } from "./manualActivityRepository";
import { createManualTransportRepository } from "./manualTransportRepository";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { migrations } from "../db/migrations";
import { serializeDatabaseTransactions } from "../db/databaseConnection";
import { advanceAccountGeneration } from "../auth/accountGeneration";
import { createTripCoreV2Repository, type CoreDatabase } from "./tripCoreV2Repository";
import { createTripRepository } from "./tripRepository";
import { createLocalManualFlightRepository } from "./localManualFlightRepository";
import {
  localTestHash,
  localTestStamp,
} from "../../domain/trip/__fixtures__/localCoreAuthority";
vi.mock("../files/tripPhotoFileStore", () => ({
  retainTripPhoto: vi.fn(),
  resolveRetainedTripPhoto: vi.fn(),
  probeRetainedTripPhotoIdentity: vi.fn(),
  discardRetainedTripPhoto: vi.fn(),
}));
vi.mock("../auth/authRepository", () => ({ requireActiveUserId: vi.fn() }));
vi.mock("../auth/sessionAccessToken", () => ({ sessionAccessToken: vi.fn() }));
vi.mock("../db/database", () => ({ readInitializedDatabase: vi.fn() }));
const opened = new Set<DatabaseSync>(),
  directories: string[] = [];
afterEach(() => {
  for (const sql of opened) sql.close();
  opened.clear();
  for (const path of directories.splice(0))
    rmSync(path, { recursive: true, force: true });
});
function fixture(
  path = ":memory:",
  initialize: boolean | "gap" = true,
  accountId = randomUUID(),
) {
  const sql = new DatabaseSync(path);
  opened.add(sql);
  sql.exec("PRAGMA foreign_keys=ON");
  if (initialize) {
    if (initialize === "gap")
      sql.exec(
        "CREATE TABLE schema_migrations(id INTEGER PRIMARY KEY,name TEXT NOT NULL,applied_at TEXT NOT NULL)",
      );
    for (const m of migrations) {
      // Keep later independent Trip tables;69 must be repaired before73's dependent trigger hardening.
      if (initialize === "gap" && (m.id === 69 || m.id >= 73)) continue;
      sql.exec(m.sql);
      if (initialize === "gap")
        sql
          .prepare("INSERT INTO schema_migrations VALUES(?,?,?)")
          .run(m.id, m.name, localTestStamp);
    }
  }
  let active = accountId,
    failQueue = false;
  const db: CoreDatabase = serializeDatabaseTransactions({
    async isInTransactionAsync() {
      return sql.isTransaction;
    },
    async getFirstAsync<T>(q: string, ...args: unknown[]) {
      return (sql.prepare(q).get(...(args as never[])) ?? null) as T | null;
    },
    async getAllAsync<T>(q: string, ...args: unknown[]) {
      return sql.prepare(q).all(...(args as never[])) as T[];
    },
    async runAsync(q: string, ...args: unknown[]) {
      if (failQueue && q.includes("INSERT INTO sync_operations")) {
        failQueue = false;
        throw new Error("QUEUE_FAILURE");
      }
      return sql.prepare(q).run(...(args as never[])) as never;
    },
    async withTransactionAsync(fn) {
      sql.exec("BEGIN");
      try {
        await fn();
        sql.exec("COMMIT");
      } catch (e) {
        sql.exec("ROLLBACK");
        throw e;
      }
    },
  });
  const account = async () => active;
  const core = createTripCoreV2Repository(
    db,
    account,
    localTestHash,
    () => localTestStamp,
  );
  const repo = createLocalManualFlightRepository(core, account);
  const trips = createTripRepository(db, account, core, () => localTestStamp);
  return {
    sql,
    db,
    core,
    repo,
    trips,
    accountId,
    account,
    close() {
      sql.close();
      opened.delete(sql);
    },
    failQueue() {
      failQueue = true;
    },
    switchAccount() {
      active = randomUUID();
      advanceAccountGeneration();
    },
  };
}
async function draft(f: ReturnType<typeof fixture>) {
  const tripId = randomUUID();
  await f.trips.createTrip({
    operationId: randomUUID(),
    tripId,
    name: "Winter journey",
    destination: null,
    startDate: null,
    endDate: null,
  });
  return f.repo.createDraft(tripId);
}
const fields = { flightNumberLiteral: "NZ5069", departureDate: "2027-02-06" };
it("normal manual save survives a real close/reopen with the same journal receipt and no duplicate queue", async () => {
  const folder = mkdtempSync(join(tmpdir(), "otr-manual-flight-"));
  directories.push(folder);
  const path = join(folder, "local.sqlite"),
    f = fixture(path),
    d = await draft(f);
  const result = await f.repo.save(d, fields, () => true);
  expect(result.status).toBe("LOCAL_COMMITTED");
  const account = f.accountId;
  f.close();
  const cold = fixture(path, false, account),
    restored = JSON.parse(JSON.stringify(d));
  expect(await cold.repo.recover(restored)).toEqual(result);
  expect(await cold.repo.save(restored, fields, () => true)).toEqual(result);
  const snapshot = await cold.core.combinedSnapshot(
    await cold.core.captureContext(d.tripId),
  );
  expect(snapshot?.certificate).toBeNull();
  expect(snapshot?.graph.trip_flight_intents[0].flight_number_literal).toBe("NZ5069");
  expect(snapshot?.graph.itinerary_events[0].start_local_date).toBe(fields.departureDate);
  expect(
    cold.sql.prepare("SELECT count(*) AS n FROM local_core_authority_slots").get()?.n,
  ).toBe(1);
  expect(
    cold.sql
      .prepare(
        "SELECT count(*) AS n FROM sync_operations WHERE operation_type='LOCAL_CORE_COMMIT' AND status='DEPENDENCY_BLOCKED'",
      )
      .get()?.n,
  ).toBe(1);
  await expect(
    cold.repo.save(restored, { ...fields, flightNumberLiteral: "NZ5070" }, () => true),
  ).rejects.toThrow("OUTCOME_MISMATCH");
});
it("queue failure rolls back, retains exact attempt IDs and input, and retry commits once", async () => {
  const f = fixture(),
    d = await draft(f);
  f.failQueue();
  await expect(f.repo.save(d, fields, () => true)).rejects.toThrow("QUEUE_FAILURE");
  expect(await f.repo.recover(d)).toBeNull();
  await expect(
    f.repo.save(d, { ...fields, departureDate: "2027-02-07" }, () => true),
  ).rejects.toThrow("DRAFT_FROZEN");
  const result = await f.repo.save(d, fields, () => true);
  if (!("receipt" in result)) throw Error("LOCAL_RECEIPT_REQUIRED");
  expect(result.receipt.operationId).toBe(d.operationId);
  const restoredReceipt = await f.repo.recover(d);
  expect(
    restoredReceipt && "receipt" in restoredReceipt ? restoredReceipt.receipt : null,
  ).toEqual(result.receipt);
});
it("rejects invalid/closed/foreign intents and permits a second explicitly Manual sparse flight", async () => {
  const f = fixture(),
    d = await draft(f);
  await expect(
    f.repo.save(d, { ...fields, departureDate: "2027-02-30" }, () => true),
  ).rejects.toThrow();
  await expect(f.repo.save(d, fields, () => false)).rejects.toThrow("INTENT_CLOSED");
  await f.repo.save(d, fields, () => true);
  const second = await f.repo.createDraft(d.tripId);
  await expect(
    f.repo.save(second, { ...fields, flightNumberLiteral: "NZ5070" }, () => true),
  ).resolves.toMatchObject({
    status: "LOCAL_COMMITTED",
    itemId: second.itemId,
  });
  f.switchAccount();
  await expect(f.repo.recover(d)).rejects.toThrow("ACCOUNT_CHANGED");
  expect(
    f.sql.prepare("SELECT count(*) AS n FROM local_core_authority_slots").get()?.n,
  ).toBe(2);
});
it("rechecks the captured intent and Account generation after owning preparation and before mutation", async () => {
  const f = fixture(),
    d = await draft(f);
  let checks = 0;
  await expect(f.repo.save(d, fields, () => ++checks < 3)).rejects.toThrow(
    "INTENT_CLOSED",
  );
  expect(await f.repo.recover(d)).toBeNull();
  const aba = createLocalManualFlightRepository(
    {
      ...f.core,
      async prepareLocalManualSparse(
        ...args: Parameters<typeof f.core.prepareLocalManualSparse>
      ) {
        const envelope = await f.core.prepareLocalManualSparse(...args);
        advanceAccountGeneration();
        advanceAccountGeneration();
        return envelope;
      },
    },
    async () => f.accountId,
  );
  const second = await aba.createDraft(d.tripId);
  await expect(aba.save(second, fields, () => true)).rejects.toThrow();
  expect(
    f.sql.prepare("SELECT count(*) AS n FROM local_core_authority_slots").get()?.n,
  ).toBe(0);
});

it("fills the real 68+70 registry gap transactionally, preserving photos and four pending Forms through repeat/cold P2 reads", async () => {
  const folder = mkdtempSync(join(tmpdir(), "otr-p2-gap69-"));
  directories.push(folder);
  const path = join(folder, "db.sqlite"),
    f = fixture(path, "gap"),
    d = await draft(f);
  await f.trips.addItem(d.tripId, {
    operationId: randomUUID(),
    itemId: randomUUID(),
    family: "P1",
    title: "Plan",
    startDate: "2027-02-06",
  });
  const identity = async () => f.accountId;
  const stay = createManualStayRepository(f.db, identity, f.core),
    sd = await stay.createDraft(d.tripId);
  await stay.save(sd, {
    ...sd.fields,
    title: "Stay",
    startDate: "2027-02-06",
    endDate: "2027-02-08",
  });
  const rental = createManualRentalRepository(f.db, identity, f.core),
    rd = await rental.createDraft(d.tripId);
  await rental.save(rd, {
    ...rd.fields,
    title: "Rental",
    startDate: "2027-02-06",
    endDate: "2027-02-08",
    startTime: "09:00",
    endTime: "17:00",
    pickupLocation: "Airport",
    returnLocation: "City",
  });
  const transport = createManualTransportRepository(f.db, identity, f.core),
    td = await transport.createDraft(d.tripId);
  await transport.save(td, {
    ...td.fields,
    title: "Train",
    transportType: "TRAIN",
    departureDate: "2027-02-06",
    departureLocation: "Station",
  });
  f.sql
    .prepare(
      "INSERT INTO local_trip_photos VALUES(?,?,?,'image/jpeg',12,?,'file:///owned/photo.jpg',?)",
    )
    .run(f.accountId, d.tripId, "photo-owned", "a".repeat(64), localTestStamp);
  const preservedTables = (
    f.sql
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'local_core_%' AND name<>'schema_migrations' ORDER BY name",
      )
      .all() as { name: string }[]
  ).map((row) => row.name);
  const originalColumns = new Map(
    ["sync_operations", "trip_core_pending_intents"].map((table) => [
      table,
      (f.sql.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[])
        .map(({ name }) => `"${name}"`).join(","),
    ]),
  );
  const preserved = () =>
    Object.fromEntries(
      preservedTables.map((name) => [
        name,
        f.sql.prepare(
          `SELECT ${originalColumns.get(name) ?? "*"} FROM "${name}" ORDER BY rowid`,
        ).all(),
      ]),
    );
  const before = preserved();
  const coverSchema = () =>
    f.sql
      .prepare(
        "SELECT type,name,tbl_name,sql FROM sqlite_master WHERE name GLOB '*_cover_*' OR name='local_trip_photos' ORDER BY name",
      )
      .all();
  const schema = coverSchema();
  const adapter = {
    ...f.db,
    execAsync: async (q: string) => f.sql.exec(q),
    runAsync: async (q: string, ...args: unknown[]) => {
      if (args[0] === 69) throw Error("MIGRATION_MARKER_FAILURE");
      return f.sql.prepare(q).run(...(args as never[]));
    },
  };
  await expect(runMigrations(adapter)).rejects.toThrow("MIGRATION_MARKER_FAILURE");
  expect(
    f.sql.prepare("SELECT name FROM sqlite_master WHERE name LIKE 'local_core_%'").all(),
  ).toEqual([]);
  expect(preserved()).toEqual(before);
  await runMigrations({ ...adapter, runAsync: f.db.runAsync });
  expect(preserved()).toEqual(before);
  expect(f.sql.prepare(
    "SELECT count(*) AS n FROM sync_operations WHERE personal_payment_wire_json IS NOT NULL",
  ).get()).toEqual({ n: 0 });
  expect(f.sql.prepare(
    "SELECT count(*) AS n FROM trip_core_pending_intents WHERE item_dependency_operation_id IS NOT NULL",
  ).get()).toEqual({ n: 0 });
  expect(coverSchema()).toEqual(schema);
  expect(f.sql.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  expect(
    f.sql
      .prepare("SELECT id FROM schema_migrations WHERE id IN (68,69,70) ORDER BY id")
      .all()
      .map((r) => r.id),
  ).toEqual([68, 69, 70]);
  await runMigrations({ ...adapter, runAsync: f.db.runAsync });
  const saved = await f.repo.save(d, fields, () => true);
  expect(saved.status).toBe("LOCAL_COMMITTED");
  const read = createTripLocalManualReader(f.db, identity, f.core);
  expect((await read(d.tripId))?.items.map((i) => i.family).sort()).toEqual([
    "P1",
    "P2",
    "P3",
    "P4",
    "P5",
  ]);
  expect(
    (await createCoreP6DayFeedReader(f.core)(d.tripId))?.projection.items.map(
      (i) => i.family,
    ),
  ).toEqual(["P2"]);
  f.close();
  const cold = fixture(path, false, f.accountId);
  expect(await cold.repo.recover(d)).toEqual(saved);
  expect(
    (await createTripLocalManualReader(cold.db, identity, cold.core)(d.tripId))?.items,
  ).toHaveLength(5);
  expect(
    (await createCoreP6DayFeedReader(cold.core)(d.tripId))?.projection.items[0].itemId,
  ).toBe(d.itemId);
});
it("saves a Flight beside verified pending P6 activity commands without changing the activity", async () => {
  const f = fixture(),
    d = await draft(f);
  const activity = createManualActivityRepository(
    f.db,
    f.account,
    f.core,
    () => localTestStamp,
  );
  const a = await activity.createDraft(d.tripId);
  await activity.save(a, {
    ...a.fields,
    title: "Museum",
    startDate: fields.departureDate,
    startTime: "09:00",
    endDate: fields.departureDate,
    endTime: "11:00",
    location: "Museum entrance",
  });
  const edit = await activity.read(d.tripId, a.itemId);
  await activity.save(edit, {
    ...edit.fields,
    title: "Museum edited",
    activityDetails: {
      ...edit.fields.activityDetails,
      sessionLabel: "Morning",
    },
  });
  const before = f.sql
    .prepare(
      "SELECT canonical_intent_text FROM trip_core_pending_intents ORDER BY operation_id",
    )
    .all();
  expect(before.length).toBeGreaterThan(0);
  const result = await f.repo.save(d, fields, () => true);
  expect(result.status).toBe("LOCAL_COMMITTED");
  expect(
    f.sql
      .prepare(
        "SELECT canonical_intent_text FROM trip_core_pending_intents ORDER BY operation_id",
      )
      .all(),
  ).toEqual(before);
  expect(await f.repo.recover(d)).toEqual(result);
});
it("does not infer non-Flight coverage from an unpinned SET or corrupted Manual creation", async () => {
  for (const corruption of ["queue", "set-only"] as const) {
    const f = fixture(),
      d = await draft(f),
      itemId = randomUUID();
    await f.trips.addItem(d.tripId, {
      operationId: randomUUID(),
      itemId,
      family: "P1",
      title: "Plan",
      startDate: "2027-02-06",
    });
    if (corruption === "queue")
      f.sql
        .prepare(
          "UPDATE sync_operations SET payload_json='{}' WHERE entity_type='TRIP_CORE_V2'",
        )
        .run();
    else
      f.sql
        .prepare("DELETE FROM trip_core_pending_intents WHERE account_id=? AND trip_id=?")
        .run(f.accountId, d.tripId);
    if (corruption === "set-only")
      await f.core.enqueue(await f.core.captureContext(d.tripId), {
        contractVersion: 2,
        intentVersion: 2,
        operationId: randomUUID(),
        tripId: d.tripId,
        command: "SET_ITEM_TEXT",
        target: { kind: "ITEM", id: itemId },
        baseVector: [{ kind: "ITEM", id: itemId, revision: 1 }],
        admission: {
          mode: "MANUAL",
          sourceIntentId: null,
          policyVersion: null,
        },
        payload: { title: "Unknown", description: null },
      });
    await expect(f.repo.save(d, fields, () => true)).rejects.toThrow();
    expect(
      f.sql.prepare("SELECT count(*) n FROM local_core_authority_commits").get()?.n,
    ).toBe(0);
  }
});

it("preserves explicit P1-style Everyone participation through normal sparse save and recovery", async () => {
  const f = fixture(),
    d = await draft(f);
  const input = {
    ...fields,
    participation: {
      mode: "WHOLE_GROUP" as const,
      people: [],
      selfPersonId: null,
    },
  };
  const saved = await f.repo.save(d, input, () => true);
  expect(await f.repo.save(d, input, () => true)).toEqual(saved);
  const snapshot = await f.core.combinedSnapshot(await f.core.captureContext(d.tripId));
  expect(snapshot!.graph.itinerary_events[0].participation_mode).toBe("WHOLE_GROUP");
  await expect(
    f.repo.save(
      d,
      {
        ...input,
        participation: { mode: "SELF", people: [], selfPersonId: null },
      },
      () => true,
    ),
  ).rejects.toThrow("LOCAL_MANUAL_OUTCOME_MISMATCH");
});
it("preserves selected authorized people without duplicate local commits", async () => {
  const f = fixture(),
    d = await draft(f);
  const person = (
    f.sql
      .prepare(
        "SELECT person_id FROM local_trip_ledger_bindings WHERE account_id=? AND trip_id=?",
      )
      .get(f.accountId, d.tripId) as { person_id: string }
  ).person_id;
  const input = {
    ...fields,
    participation: {
      mode: "SELECTED_MEMBERS" as const,
      people: [person],
      selfPersonId: null,
    },
  };
  const saved = await f.repo.save(d, input, () => true);
  expect(await f.repo.save(d, input, () => true)).toEqual(saved);
  const snapshot = await f.core.combinedSnapshot(await f.core.captureContext(d.tripId));
  expect(
    snapshot!.graph.trip_item_participants
      .filter((row) => row.active)
      .map((row) => row.person_id),
  ).toEqual([person]);
});
it("rejects unsupported extra fields before committing rather than silently saving a truncated flight", async () => {
  const f = fixture(),
    d = await draft(f);
  await expect(
    f.repo.save(d, { ...fields, departureTime: "09:00" } as any, () => true),
  ).rejects.toThrow();
  const snapshot = await f.core.combinedSnapshot(await f.core.captureContext(d.tripId));
  expect(snapshot?.graph.trip_flight_intents ?? []).toHaveLength(0);
  expect(
    f.sql.prepare("SELECT count(*) AS n FROM local_core_authority_slots").get()?.n,
  ).toBe(0);
});

it("loads only an actor-readable P2 Form snapshot and pins the requested revision", async () => {
  const f = fixture(),
    d = await draft(f);
  await f.repo.save(d, fields, () => true);
  const read = await f.repo.readForForm(d.tripId, d.itemId, 1);
  expect(read).toMatchObject({
    itemId: d.itemId,
    tripId: d.tripId,
    family: "P2",
    itemRevision: 1,
    details: { flightNumberLiteral: "NZ5069" },
  });
  await expect(f.repo.readForForm(d.tripId, d.itemId, 2)).rejects.toThrow(
    "MANUAL_FLIGHT_READ_CHANGED",
  );
  expect(read.capabilities).not.toMatchObject({ edit: true });
  expect(flightSegmentFromRead(read)).toMatchObject({
    flightNumberLiteral: fields.flightNumberLiteral,
    departureDate: fields.departureDate,
    departureTime: "",
    departureZone: "",
  });
});
it("never returns the previous Account's flight through Form loading", async () => {
  const f = fixture(),
    d = await draft(f);
  await f.repo.save(d, fields, () => true);
  f.switchAccount();
  await expect(f.repo.readForForm(d.tripId, d.itemId)).rejects.toThrow();
});

it("rejects participants outside the existing actor roster without creating a flight", async () => {
  const f = fixture(),
    d = await draft(f);
  await expect(
    f.repo.save(
      d,
      {
        ...fields,
        participation: {
          mode: "SELECTED_MEMBERS",
          people: [randomUUID()],
          selfPersonId: null,
        },
      },
      () => true,
    ),
  ).rejects.toThrow();
  expect(
    f.sql.prepare("SELECT count(*) AS n FROM local_core_authority_slots").get()?.n,
  ).toBe(0);
});

function fullFields() {
  const plan = sparseFlightSavePlan([
    {
      ...emptyFlightSegment("one", "2026-11-01"),
      flightNumberLiteral: "NZ99",
      originCode: "AKL",
      originName: "Auckland International Airport",
      originTerminal: "I",
      destinationCode: "JFK",
      destinationName: "John F. Kennedy International Airport",
      destinationTerminal: "4",
      departureTime: "23:30",
      departureZone: "Pacific/Auckland",
      arrivalDate: "2026-11-01",
      arrivalTime: "01:30",
      arrivalZone: "America/New_York",
    },
  ]);
  if (plan.kind !== "READY") throw Error("Expected full lawful plan");
  return plan.fields;
}
it("persists full authored airports, unresolved DST clocks, same-ID Edit, another flight and cold recovery", async () => {
  const folder = mkdtempSync(join(tmpdir(), "otr-full-manual-flight-"));
  directories.push(folder);
  const path = join(folder, "local.sqlite"),
    f = fixture(path),
    d = await draft(f);
  const value = fullFields();
  const saved = await f.repo.save(d, value, () => true);
  expect(await f.repo.save(d, value, () => true)).toEqual(saved);
  const read = await f.repo.readForForm(d.tripId, d.itemId);
  expect(flightSegmentFromRead(read)).toMatchObject({
    flightNumberLiteral: "NZ99",
    originCode: "AKL",
    destinationCode: "JFK",
    originTerminal: "I",
    destinationTerminal: "4",
    departureTime: "23:30",
    arrivalTime: "01:30",
    arrivalZone: "America/New_York",
  });
  const edit = await f.repo.createDraft(d.tripId, d.itemId, Number(read.itemRevision));
  const edited = {
    ...value,
    flightNumberLiteral: "NZ101",
    destination: { ...value.destination!, terminal: "8" },
  };
  const result = await f.repo.save(edit, edited, () => true);
  expect(result.itemId).toBe(d.itemId);
  if (!("receipt" in result)) throw Error("LOCAL_RECEIPT_REQUIRED");
  expect(result.receipt.localRevision).toBe(2);
  const second = await f.repo.createDraft(d.tripId);
  await f.repo.save(second, value, () => true);
  const account = f.accountId;
  f.close();
  const cold = fixture(path, false, account);
  expect(await cold.repo.recover(JSON.parse(JSON.stringify(edit)))).toEqual(result);
  const reread = await cold.repo.readForForm(d.tripId, d.itemId);
  expect(flightSegmentFromRead(reread)).toMatchObject({
    flightNumberLiteral: "NZ101",
    destinationTerminal: "8",
  });
  const snapshot = await cold.core.combinedSnapshot(
    await cold.core.captureContext(d.tripId),
  );
  expect(snapshot?.graph.itinerary_events).toHaveLength(2);
  expect(snapshot?.graph.itinerary_transport_endpoints).toHaveLength(4);
  expect(snapshot?.graph.itinerary_transport_services).toHaveLength(0);
  expect(
    snapshot?.graph.trip_flight_intents.every((x) => x.qualification === "SPARSE"),
  ).toBe(true);
  expect(
    snapshot?.graph.itinerary_transport_endpoints.every(
      (x) =>
        x.instant === null &&
        x.source_instant === null &&
        x.civil_resolution === "PENDING",
    ),
  ).toBe(true);
  const local = await createTripLocalManualReader(
    cold.db,
    cold.account,
    cold.core,
  )(d.tripId);
  expect(local?.rows("2026-11-01").some((r) => r.itemRef === d.itemId)).toBe(true);
});
it("rejects stale full edits, a foreign Account and malformed authored temporal authority", async () => {
  const f = fixture(),
    d = await draft(f),
    value = fullFields();
  await f.repo.save(d, value, () => true);
  const first = await f.repo.createDraft(d.tripId, d.itemId, 1);
  const stale = await f.repo.createDraft(d.tripId, d.itemId, 1);
  await f.repo.save(first, { ...value, flightNumberLiteral: "NZ100" }, () => true);
  await expect(
    f.repo.save(stale, { ...value, flightNumberLiteral: "NZ101" }, () => true),
  ).rejects.toThrow("REVISION_CONFLICT");
  const next = await f.repo.createDraft(d.tripId);
  await expect(
    f.repo.save(
      next,
      {
        ...value,
        origin: {
          ...value.origin!,
          time: { ...value.origin!.time, instant: "2026-11-01T01:00:00Z" },
        },
      },
      () => true,
    ),
  ).rejects.toThrow();
  await expect(
    f.repo.save(
      next,
      {
        ...value,
        origin: {
          ...value.origin!,
          time: { ...value.origin!.time, zone_id: "Not/AZone" },
        },
      },
      () => true,
    ),
  ).rejects.toThrow();
  await expect(
    f.repo.save(
      next,
      {
        ...value,
        origin: {
          ...value.origin!,
          time: { ...value.origin!.time, zone_id: "+05:30" },
        },
      },
      () => true,
    ),
  ).rejects.toThrow();
  f.switchAccount();
  await expect(f.repo.save(next, value, () => true)).rejects.toThrow();
});

async function normalFormalTrip(f: ReturnType<typeof fixture>) {
  const tripId = randomUUID();
  await f.trips.createTrip({
    tripId,
    operationId: randomUUID(),
    syncFormatVersion: 2,
    destinations: [],
    name: "Formal QA Trip",
    destination: null,
    startDate: null,
    endDate: null,
  });
  const repo = createLocalManualFlightRepository(f.core, f.account, randomUUID, {
    database: f.db,
    scope: (accountId) =>
      accountId === f.accountId
        ? { accountId, newTripsFrom: "2020-01-01T00:00:00.000Z" }
        : null,
  });
  return { repo, tripId };
}
const formalFields = () => ({
  ...fields,
  origin: {
    airportCode: "AKL",
    name: "Auckland International Airport",
    terminal: "I",
    time: {
      ...coreDateBoundary("2027-02-06"),
      local_time: "23:10",
      clock_precision: -1,
      quality: "ESTIMATED" as const,
      zone_id: "Pacific/Auckland",
    },
  },
  destination: {
    airportCode: "NRT",
    name: "Tokyo Narita",
    terminal: "2",
    time: {
      ...coreDateBoundary("2027-02-07"),
      local_time: "06:20",
      clock_precision: -1,
      quality: "ESTIMATED" as const,
      zone_id: "Asia/Tokyo",
    },
  },
});
it("explicit formal P2 commits Sparse+authored same-ID atomically and preserves every supplied field without qualification", async () => {
  const f = fixture(),
    { repo, tripId } = await normalFormalTrip(f),
    draft = await repo.createDraft(tripId);
  expect(draft.persistence).toBe("FORMAL_MANUAL");
  const saved = await repo.save(draft, formalFields(), () => true);
  expect(saved).toMatchObject({
    status: "LOCAL_COMMITTED",
    authority: "MANUAL_QUEUE",
    localStatus: "PENDING",
    itemId: draft.itemId,
  });
  expect("receipt" in saved).toBe(false);
  const pending = await f.core.pending(await f.core.captureContext(tripId));
  expect(
    pending.map((p) => [
      p.command.command,
      p.command.target.id,
      p.command.baseVector[0].revision,
    ]),
  ).toEqual([
    ["CREATE_SPARSE_FLIGHT", draft.itemId, null],
    ["SET_AUTHORED_FLIGHT_DETAILS", draft.itemId, 1],
  ]);
  const read = await repo.readForForm(tripId, draft.itemId);
  expect(read.details.qualification).toBe("SPARSE");
  const restored = flightSegmentFromRead(read);
  expect(restored).toMatchObject({
    originCode: "AKL",
    originName: "Auckland International Airport",
    originTerminal: "I",
    departureTime: "23:10",
    departureZone: "Pacific/Auckland",
    destinationCode: "NRT",
    destinationName: "Tokyo Narita",
    destinationTerminal: "2",
    arrivalDate: "2027-02-07",
    arrivalTime: "06:20",
    arrivalZone: "Asia/Tokyo",
  });
  expect(await repo.save(draft, formalFields(), () => true)).toEqual(saved);
  expect(await repo.recover(JSON.parse(JSON.stringify(draft)))).toEqual(saved);
  expect(
    f.sql.prepare("SELECT COUNT(*) n FROM local_core_authority_commits").get()!.n,
  ).toBe(0);
  await expect(
    repo.save(
      draft,
      {
        ...formalFields(),
        origin: { ...formalFields().origin, terminal: "CHANGED" },
      },
      () => true,
    ),
  ).rejects.toThrow("LOCAL_MANUAL_DRAFT_FROZEN");
});
it.each(["CREATE", "EDIT"] as const)(
  "formal P2 %s retains its draft when an unrelated Stay saves",
  async (mode) => {
    const f = fixture(), { repo, tripId } = await normalFormalTrip(f);
    const first = await repo.createDraft(tripId);
    await repo.save(first, formalFields(), () => true);
    const draft = mode === "EDIT"
      ? await repo.createDraft(tripId, first.itemId)
      : await repo.createDraft(tripId);
    const stays = createManualStayRepository(f.db, f.account, f.core);
    const stay = await stays.createDraft(tripId);
    await stays.save(stay, {
      ...stay.fields, title: "Independent QA stay", startDate: "2027-02-06",
      endDate: "2027-02-07",
    });
    const fields = { ...formalFields(), flightNumberLiteral: "NZ5099" };
    const saved = await repo.save(draft, fields, () => true);
    expect(saved.itemId).toBe(draft.itemId);
    expect(await repo.save(draft, fields, () => true)).toEqual(saved);
  },
);
it("formal P2 queue failure rolls back both commands and exact draft retry preserves IDs", async () => {
  const f = fixture(),
    { repo, tripId } = await normalFormalTrip(f),
    draft = await repo.createDraft(tripId);
  f.failQueue();
  await expect(repo.save(draft, formalFields(), () => true)).rejects.toThrow(
    "QUEUE_FAILURE",
  );
  expect(await f.core.pending(await f.core.captureContext(tripId))).toEqual([]);
  const saved = await repo.save(draft, formalFields(), () => true);
  expect("operationIds" in saved && saved.operationIds).toEqual(draft.formalOperationIds);
});
it("formal P2 default remains local and opted-in repository never upgrades existing local journal targets", async () => {
  const f = fixture(),
    localDraft = await draft(f);
  await f.repo.save(localDraft, formalFields(), () => true);
  const { repo } = await normalFormalTrip(f);
  const edit = await repo.createDraft(localDraft.tripId, localDraft.itemId, 1);
  expect(edit.persistence).toBeUndefined();
  await repo.save(edit, { ...formalFields(), flightNumberLiteral: "NZ5070" }, () => true);
  expect(
    (await f.core.pending(await f.core.captureContext(localDraft.tripId))).length,
  ).toBe(0);
});
it("formal P2 refuses stale open drafts, changed account, closed intent and old Trip cutoff", async () => {
  const f = fixture(),
    { repo, tripId } = await normalFormalTrip(f),
    d = await repo.createDraft(tripId);
  await expect(repo.save(d, formalFields(), () => false)).rejects.toThrow(
    "LOCAL_MANUAL_INTENT_CLOSED",
  );
  f.switchAccount();
  await expect(repo.save(d, formalFields(), () => true)).rejects.toThrow(
    "LOCAL_MANUAL_ACCOUNT_CHANGED",
  );
  const g = fixture(),
    normal = await normalFormalTrip(g);
  const closed = createLocalManualFlightRepository(g.core, g.account, randomUUID, {
    database: g.db,
    scope: (accountId) => ({
      accountId,
      newTripsFrom: "2099-01-01T00:00:00Z",
    }),
  });
  expect((await closed.createDraft(normal.tripId)).persistence).toBeUndefined();
});

async function acceptedFormalFlight(
  f: ReturnType<typeof fixture>,
  source = false,
  sparseOnly = false,
  options?: {
    companionPersonId: string;
    beforeAccept?(create: Parameters<ReturnType<typeof createLocalManualFlightRepository>["save"]>[0]): Promise<void>;
  },
) {
  const { repo, tripId } = await normalFormalTrip(f);
  const { companionPersonId } = options ?? {};
  const ctx = await f.core.captureContext(tripId);
  const { readLocalManualSnapshotWithinTransaction } =
    await import("./tripLocalManualReadRepository");
  const snapshot = (await readLocalManualSnapshotWithinTransaction(
    f.db,
    f.account,
    f.core,
    ctx,
    null,
  ))!;
  const { executeCoreCommandV2 } =
    await import("../../../backend/src/tripCoreV2Commands");
  const { emptyCoreGraph } = await import("../../domain/trip/tripCoreV2Mutation");
  const { buildCoreActorCollection } =
    await import("../../../backend/src/tripCoreV2Collection");
  let graph = emptyCoreGraph();
  const actor = companionPersonId
    ? { ...snapshot.actor, personIds: [...snapshot.actor.personIds, companionPersonId] }
    : snapshot.actor;
  const bindings = [{
    person_id: snapshot.actor.personId!,
    account_id: f.accountId as string | null,
    active: true,
    participating: true,
    revision: 1,
  }];
  if (companionPersonId) bindings.push({
    person_id: companionPersonId,
    account_id: null,
    active: true,
    participating: true,
    revision: 1,
  });
  const epoch = randomUUID();
  if (options?.beforeAccept) {
    const initial = await buildCoreActorCollection(
      graph, actor, { epoch, revision: 1, accessRevision: 1, generatedAt: localTestStamp },
      bindings, localTestHash,
    );
    await f.core.refresh(ctx, { collection: async () => initial });
  }
  const draft = await repo.createDraft(tripId);
  await repo.save(draft, options ? fields : formalFields(), () => true);
  await options?.beforeAccept?.(draft);
  const commands = (await f.core.pending(ctx)).map((x) => x.command);
  for (const command of sparseOnly ? commands.slice(0, 1) : commands) {
    const result = await executeCoreCommandV2(
      {
        withLockedCommand: async (_scope, work) =>
          work({
            actor,
            readReceipt: async () => null,
            hasLegacyOperation: async () => false,
            canReadReceipt: async () => true,
            enabledCommands: async () => [
              "CREATE_SPARSE_FLIGHT",
              "SET_AUTHORED_FLIGHT_DETAILS",
            ],
            readLockedGraph: async () => graph,
            verifyAdmission: async () => {},
            lifecycleGraphHash: async () => undefined,
            commit: async (m) => {
              if (m) graph = m.graph;
              return randomUUID();
            },
          }),
      },
      f.accountId,
      tripId,
      command,
      localTestHash,
      () => localTestStamp,
    );
    if (result.projection !== "FULL") throw Error("FULL_RECEIPT_REQUIRED");
    await f.core.applyReceipt(ctx, result.receipt);
    f.sql
      .prepare("UPDATE sync_operations SET status='COMPLETED' WHERE id=?")
      .run(command.operationId);
  }
  const bundle = await buildCoreActorCollection(
    graph, actor, { epoch, revision: 2, accessRevision: 1, generatedAt: localTestStamp },
    bindings, localTestHash,
  );
  await f.core.refresh(ctx, { collection: async () => bundle });
  if (source) {
    // A readable Source Item is not a manual Create receipt. Remove only the fixture's manual proof.
    f.sql.exec("DROP TRIGGER trip_core_intent_binding_immutable");
    f.sql
      .prepare(
        "UPDATE trip_core_pending_intents SET canonical_intent_text=json_set(canonical_intent_text,'$.admission.mode','REVIEWED_SOURCE','$.admission.sourceIntentId',?) WHERE operation_id=?",
      )
      .run(randomUUID(), draft.operationId);
  }
  return { repo, tripId, itemId: draft.itemId, bundle };
}
it("accepted same-Creator SPARSE edit requires completed immutable MANUAL SparseCreate proof and remains SPARSE", async () => {
  const f = fixture(),
    { repo, tripId, itemId } = await acceptedFormalFlight(f);
  const read = await repo.readForForm(tripId, itemId);
  expect(read.itemRevision).toBe(2);
  const edit = await repo.createDraft(tripId, itemId, 2);
  await repo.save(
    edit,
    {
      ...formalFields(),
      flightNumberLiteral: "NZ5071",
      origin: { ...formalFields().origin, terminal: "D" },
    },
    () => true,
  );
  const pending = await f.core.pending(await f.core.captureContext(tripId));
  expect(
    pending.map((p) => [
      p.command.command,
      p.command.target.id,
      p.command.baseVector[0].revision,
    ]),
  ).toEqual([
    ["SET_AUTHORED_FLIGHT_DETAILS", itemId, 2],
    ["SET_ITEM_PARTICIPATION", itemId, 3],
  ]);
  expect((await repo.readForForm(tripId, itemId)).details.qualification).toBe("SPARSE");
  expect(flightSegmentFromRead(await repo.readForForm(tripId, itemId))).toMatchObject({
    flightNumberLiteral: "NZ5071",
    originTerminal: "D",
  });
  await expect(repo.createDraft(tripId, itemId, 2)).rejects.toThrow(
    "MANUAL_FLIGHT_READ_CHANGED",
  );
});
it("opens and saves an accepted P2 after a clean device cold start without either Create journal", async () => {
  const author = fixture();
  const { tripId, itemId, bundle } = await acceptedFormalFlight(author);
  const folder = mkdtempSync(join(tmpdir(), "otr-p2-clean-device-"));
  directories.push(folder);
  const path = join(folder, "local.sqlite");
  const newDevice = fixture(path, true, author.accountId);
  await newDevice.core.refresh(await newDevice.core.captureContext(tripId), {
    collection: async () => bundle,
  });
  newDevice.close();

  const cold = fixture(path, false, author.accountId);
  const repo = createLocalManualFlightRepository(cold.core, cold.account, randomUUID, {
    database: cold.db,
    scope: (accountId) => ({
      accountId, newTripsFrom: "1970-01-01T00:00:00.000Z",
      acceptedCloudTrip: true, journeyEnabled: false,
    }),
  });
  expect(cold.sql.prepare("SELECT count(*) AS count FROM local_trip_containers").get()?.count).toBe(0);
  expect(cold.sql.prepare("SELECT count(*) AS count FROM sync_operations").get()?.count).toBe(0);
  expect(await repo.journeyDraft(tripId)).toBeNull();
  const item = await repo.readForForm(tripId, itemId);
  const edit = await repo.createDraft(tripId, itemId, Number(item.itemRevision));
  const fields = { ...formalFields(), flightNumberLiteral: "NZ127" };
  const result = await repo.save(edit, fields, () => true);
  expect(await repo.save(edit, fields, () => true)).toEqual(result);
  expect(flightSegmentFromRead(await repo.readForForm(tripId, itemId)).flightNumberLiteral).toBe("NZ127");
  const create = await repo.createDraft(tripId);
  const createFields = {
    ...formalFields(),
    participation: { mode: "SELF" as const, people: [], selfPersonId: null },
  };
  const created = await repo.save(create, createFields, () => true);
  expect(await repo.save(create, createFields, () => true)).toEqual(created);
  if (!("operationIds" in created)) throw Error("FORMAL_SAVE_REQUIRED");
  const [sparseId, detailsId] = created.operationIds;
  const ctx = await cold.core.captureContext(tripId);
  await cold.core.resume(ctx, detailsId);
  expect(cold.sql.prepare("SELECT dependency_operation_id,status FROM sync_operations WHERE id=?").get(detailsId))
    .toEqual({ dependency_operation_id: sparseId, status: "DEPENDENCY_BLOCKED" });
  const queued = await cold.core.pending(ctx);
  const accepted = await cold.core.acceptedSnapshot(ctx);
  expect(queued.find(({ command }) => command.command === "CREATE_SPARSE_FLIGHT")?.command.payload).toMatchObject({
    participation: { selfPersonId: accepted?.actor.personId },
  });
  expect(queued.map(({ command }) => [command.command, command.target.id, command.baseVector[0].revision])).toEqual([
    ["SET_AUTHORED_FLIGHT_DETAILS", itemId, 2],
    ["CREATE_SPARSE_FLIGHT", create.itemId, null],
    ["SET_AUTHORED_FLIGHT_DETAILS", create.itemId, 1],
  ]);
  await expect(repo.createDraft(tripId, itemId, 2)).rejects.toThrow("MANUAL_FLIGHT_READ_CHANGED");
  await cold.core.revoke(ctx, 2);
  await expect(repo.createDraft(tripId)).rejects.toThrow("CORE_ACCESS_REVOKED");
  await expect(repo.save(edit, fields, () => true)).rejects.toThrow("CORE_ACCESS_REVOKED");
  cold.switchAccount();
  await expect(repo.save(edit, fields, () => true)).rejects.toThrow("LOCAL_MANUAL_ACCOUNT_CHANGED");
});

it("binds a second accepted P2 edit to the original UNKNOWN after file SQLite cold reopen", async () => {
  const author = fixture();
  const { tripId, itemId, bundle } = await acceptedFormalFlight(author);
  const folder = mkdtempSync(join(tmpdir(), "otr-p2-successive-device-"));
  directories.push(folder);
  const path = join(folder, "local.sqlite");
  const makeRepo = (device: ReturnType<typeof fixture>) =>
    createLocalManualFlightRepository(device.core, device.account, randomUUID, {
      database: device.db,
      scope: (accountId) => ({
        accountId, newTripsFrom: "1970-01-01T00:00:00.000Z",
        acceptedCloudTrip: true, journeyEnabled: false,
      }),
    });
  const local = fixture(path, true, author.accountId);
  await local.core.refresh(await local.core.captureContext(tripId), {
    collection: async () => bundle,
  });
  const repo = makeRepo(local);
  const draft = await repo.createDraft(tripId, itemId, 2);
  const fields = { ...formalFields(), flightNumberLiteral: "NZ127" };
  const first = await repo.save(draft, fields, () => true);
  if (!("operationIds" in first)) throw Error("FORMAL_SAVE_REQUIRED");
  const firstId = first.operationIds[0];
  local.sql.prepare("UPDATE sync_operations SET status='RETRYABLE',failure_category='UNKNOWN',attempt_count=1 WHERE id=?")
    .run(firstId);
  const retained = local.sql.prepare("SELECT * FROM sync_operations WHERE id=?").get(firstId);
  local.close();

  const cold = fixture(path, false, author.accountId);
  const coldRepo = makeRepo(cold);
  expect(flightSegmentFromRead(await coldRepo.readForForm(tripId, itemId)).flightNumberLiteral).toBe("NZ127");
  const next = await coldRepo.createDraft(tripId, itemId, 3);
  const second = await coldRepo.save(next, { ...fields, flightNumberLiteral: "NZ128" }, () => true);
  if (!("operationIds" in second)) throw Error("FORMAL_SAVE_REQUIRED");
  expect(cold.sql.prepare("SELECT dependency_operation_id,status FROM sync_operations WHERE id=?").get(second.operationIds[0]))
    .toEqual({ dependency_operation_id: firstId, status: "DEPENDENCY_BLOCKED" });
  expect(cold.sql.prepare("SELECT * FROM sync_operations WHERE id=?").get(firstId)).toEqual(retained);
  expect(flightSegmentFromRead(await coldRepo.readForForm(tripId, itemId)).flightNumberLiteral).toBe("NZ128");
  const ctx = await cold.core.captureContext(tripId);
  const secondId = second.operationIds[0];
  const status = () => cold.sql.prepare("SELECT status FROM sync_operations WHERE id=?").get(secondId);
  await cold.core.resume(ctx, secondId);
  expect(status()).toEqual({ status: "DEPENDENCY_BLOCKED" });

  const original = (await cold.core.pending(ctx, firstId))[0].command;
  const accepted = (await cold.core.acceptedSnapshot(ctx))!;
  const { executeCoreCommandV2 } = await import("../../../backend/src/tripCoreV2Commands");
  const written = await executeCoreCommandV2({
    withLockedCommand: async (_scope, work) => work({
      actor: accepted.actor,
      readReceipt: async () => null,
      hasLegacyOperation: async () => false,
      canReadReceipt: async () => true,
      enabledCommands: async () => ["SET_AUTHORED_FLIGHT_DETAILS"],
      readLockedGraph: async () => accepted.graph,
      verifyAdmission: async () => {},
      lifecycleGraphHash: async () => undefined,
      commit: async () => randomUUID(),
    }),
  }, author.accountId, tripId, original, localTestHash, () => localTestStamp);
  if (written.projection !== "FULL") throw Error("FULL_RECEIPT_REQUIRED");
  expect(written.receipt.outcome).toBe("APPLIED");
  await cold.core.applyReceipt(ctx, written.receipt);
  cold.sql.prepare("UPDATE sync_operations SET status='COMPLETED' WHERE id=?").run(firstId);
  await cold.core.resume(ctx, secondId);
  expect(status()).toEqual({ status: "PENDING" });
});

it("edits a synchronized sparse P2 that has only its original date and number", async () => {
  const author = fixture();
  const { tripId, itemId, bundle } = await acceptedFormalFlight(author, false, true);
  const reader = fixture(":memory:", true, author.accountId);
  await reader.core.refresh(await reader.core.captureContext(tripId), {
    collection: async () => bundle,
  });
  const repo = createLocalManualFlightRepository(reader.core, reader.account, randomUUID, {
    database: reader.db,
    scope: (accountId) => ({ accountId, newTripsFrom: "1970-01-01T00:00:00Z", acceptedCloudTrip: true }),
  });
  const draft = await repo.createDraft(tripId, itemId, 1);
  await repo.save(draft, formalFields(), () => true);
  expect((await repo.readForForm(tripId, itemId)).itemRevision).toBeGreaterThan(1);
});

it("uses an accepted sparse flight without a Manual create proof and patches only the edited field", async () => {
  const f = fixture();
  const { tripId, itemId } = await acceptedFormalFlight(f, true);
  let newerRead = false;
  const core = {
    ...f.core,
    manualReadSnapshot: async (...args: Parameters<typeof f.core.manualReadSnapshot>) => {
      const snapshot = await f.core.manualReadSnapshot(...args);
      if (newerRead)
        snapshot.graph.trip_flight_intents.find(row => row.event_id === itemId)!.flight_number_literal = "NZ777";
      return snapshot;
    },
  };
  const repo = createLocalManualFlightRepository(core, f.account, randomUUID, {
    database: f.db,
    scope: accountId => ({
      accountId, newTripsFrom: "1970-01-01T00:00:00Z", acceptedCloudTrip: true,
    }),
  });
  const before = await repo.readForForm(tripId, itemId);
  const edit = await repo.createDraft(tripId, itemId, Number(before.itemRevision));
  const fields = { ...formalFields(), flightNumberLiteral: "NZ127" };
  const saved = await repo.save(edit, fields, () => true);
  const context = await f.core.captureContext(tripId);
  expect(saved).toMatchObject({ operationIds: [edit.operationId] });
  expect((await f.core.pending(context)).map(({ command }) => command)).toMatchObject([{
    operationId: edit.operationId, command: "SET_AUTHORED_FLIGHT_DETAILS",
    baseVector: [{ kind: "ITEM", id: itemId, revision: before.itemRevision }],
    payload: { patch: { flightNumberLiteral: "NZ127" } },
  }]);
  expect((await f.core.pending(context))[0].command.payload).toEqual({ patch: { flightNumberLiteral: "NZ127" } });
  expect((await repo.readForForm(tripId, itemId)).schedule).toEqual(before.schedule);
  expect(await repo.recover(structuredClone(edit))).toEqual(saved);
  newerRead = true;
  expect(await repo.save(edit, fields, () => true)).toEqual(saved);
  await expect(repo.save(edit, { ...fields, flightNumberLiteral: "NZ128" }, () => true))
    .rejects.toThrow("LOCAL_MANUAL_DRAFT_FROZEN");
  expect(await f.core.pending(context)).toHaveLength(1);
});

it("changes participation on an accepted sparse P2 without rewriting its flight details", async () => {
  const f = fixture();
  const { tripId, itemId } = await acceptedFormalFlight(f, true);
  const repo = createLocalManualFlightRepository(f.core, f.account, randomUUID, {
    database: f.db,
    scope: accountId => ({
      accountId, newTripsFrom: "1970-01-01T00:00:00Z", acceptedCloudTrip: true,
    }),
  });
  const before = await repo.readForForm(tripId, itemId);
  const edit = await repo.createDraft(tripId, itemId, Number(before.itemRevision));
  const ctx = await f.core.captureContext(tripId);
  const saved = await repo.save(edit, {
    ...formalFields(), participation: { mode: "WHOLE_GROUP", people: [], selfPersonId: null },
  }, () => true);
  const queued = await f.core.pending(ctx);
  expect(await repo.recover(structuredClone(edit))).toEqual(saved);
  expect(queued.map(({ command }) => command)).toMatchObject([{
    operationId: edit.operationId, command: "SET_ITEM_PARTICIPATION",
    payload: { participation: { mode: "WHOLE_GROUP", people: [], selfPersonId: null } },
  }]);
  expect((await repo.readForForm(tripId, itemId)).schedule).toEqual(before.schedule);
});

it("direct P2 participants retain the precise admitted authored segment and original flight intent", async () => {
  const f = fixture();
  const { tripId, itemId } = await acceptedFormalFlight(f, true);
  const repo = createLocalManualFlightRepository(f.core, f.account, randomUUID, {
    database: f.db,
    scope: accountId => ({
      accountId, newTripsFrom: "1970-01-01T00:00:00Z", acceptedCloudTrip: true,
    }),
  });
  const before = await repo.readForForm(tripId, itemId);
  const edit = await repo.createDraft(tripId, itemId, Number(before.itemRevision));
  const participation = { mode: "WHOLE_GROUP" as const, people: [], selfPersonId: null };
  const ctx = await f.core.captureContext(tripId);
  await expect(repo.saveParticipation(edit, participation, () => false)).rejects.toThrow("INTENT_CLOSED");
  expect(await f.core.pending(ctx)).toHaveLength(0);
  const saved = await repo.saveParticipation(edit, participation, () => true);
  expect(await repo.saveParticipation(edit, participation, () => true)).toEqual(saved);
  expect((await f.core.pending(ctx)).map(({ command }) => command)).toMatchObject([{
    operationId: edit.operationId, command: "SET_ITEM_PARTICIPATION", target: { id: itemId },
    payload: { participation },
  }]);
  const after = await repo.readForForm(tripId, itemId);
  expect(after.schedule).toEqual(before.schedule);
  expect(after.details).toEqual(before.details);
});

it("saves an open Participants edit after the same sparse Create is acknowledged", async () => {
  const f = fixture();
  const companion = randomUUID();
  const repo = createLocalManualFlightRepository(f.core, f.account, randomUUID, {
    database: f.db,
    scope: accountId => ({
      accountId, newTripsFrom: "1970-01-01T00:00:00Z", acceptedCloudTrip: true,
    }),
  });
  let edit: Awaited<ReturnType<typeof repo.createDraft>> | undefined;
  let original: Awaited<ReturnType<typeof repo.readForForm>> | undefined;
  const { tripId, itemId } = await acceptedFormalFlight(f, false, false, {
    companionPersonId: companion,
    beforeAccept: async ({ tripId, itemId }) => {
      original = await repo.readForForm(tripId, itemId);
      expect(await repo.acceptedParticipantOptions(tripId)).toContainEqual(
        expect.objectContaining({ personId: companion }),
      );
      edit = await repo.createDraft(tripId, itemId, Number(original.itemRevision));
    },
  });
  const participation = { mode: "SELECTED_MEMBERS" as const, people: [companion], selfPersonId: null };
  if (!edit) throw Error("PARTICIPANTS_DRAFT_REQUIRED");
  await expect(repo.saveParticipation(edit, participation, () => true)).resolves.toMatchObject({ itemId });
  const ctx = await f.core.captureContext(tripId);
  expect((await f.core.pending(ctx)).map(({ command }) => command)).toMatchObject([{
    operationId: edit.operationId, command: "SET_ITEM_PARTICIPATION", target: { id: itemId },
    payload: { participation },
  }]);
  const after = await repo.readForForm(tripId, itemId);
  expect(after.schedule).toEqual(original?.schedule);
  expect(after.details).toEqual(original?.details);
});

it("existing Trip without an active linked Person cannot enter normal P2 creation", async () => {
  const author = fixture();
  const { tripId, bundle } = await acceptedFormalFlight(author);
  const reader = fixture(":memory:", true, author.accountId);
  await reader.core.refresh(await reader.core.captureContext(tripId), {
    collection: async () => bundle,
  });
  reader.sql.prepare("UPDATE trip_core_person_bindings SET active=0 WHERE account_id=? AND trip_id=?")
    .run(reader.accountId, tripId);
  const repo = createLocalManualFlightRepository(reader.core, reader.account, randomUUID, {
    database: reader.db,
    scope: (accountId) => ({ accountId, newTripsFrom: "1970-01-01T00:00:00Z", acceptedCloudTrip: true }),
  });
  await expect(repo.createDraft(tripId)).rejects.toThrow("MANUAL_FLIGHT_EDIT_UNAVAILABLE");
  expect(reader.sql.prepare("SELECT count(*) AS count FROM sync_operations").get()?.count).toBe(0);
});

it.each(["Source", "Qualified", "Creator", "Service", "ActiveBooking"])(
  "accepted P2 %s never receives Manual Edit permission",
  async (kind) => {
    const f = fixture(),
      { tripId, itemId } = await acceptedFormalFlight(f, kind === "Source");
    const core = {
      ...f.core,
      manualReadSnapshot: async (
        ...args: Parameters<typeof f.core.manualReadSnapshot>
      ) => {
        const value = await f.core.manualReadSnapshot(...args);
        if (kind === "Qualified")
          value.graph.trip_flight_intents.find(
            (r) => r.event_id === itemId,
          )!.qualification = "QUALIFIED";
        if (kind === "Service")
          value.graph.itinerary_transport_services.push({ event_id: itemId } as never);
        if (kind === "ActiveBooking")
          value.graph.trip_booking_item_links.push({
            item_id: itemId,
            active: true,
          } as never);
        if (kind === "Creator")
          value.graph.itinerary_events.find((r) => r.id === itemId)!.owner_account_id =
            randomUUID();
        return value;
      },
    };
    const repo = createLocalManualFlightRepository(core, f.account, randomUUID, {
      database: f.db,
      scope: (accountId) => ({
        accountId,
        newTripsFrom: "2020-01-01T00:00:00Z",
      }),
    });
    await expect(repo.createDraft(tripId, itemId, 2)).rejects.toThrow();
  },
);
it("formal P2 pending save and all fields recover through actual SQLite close/reopen without local journal promotion", async () => {
  const folder = mkdtempSync(join(tmpdir(), "otr-formal-p2-"));
  directories.push(folder);
  const path = join(folder, "local.sqlite"),
    f = fixture(path),
    { repo, tripId } = await normalFormalTrip(f),
    d = await repo.createDraft(tripId);
  const result = await repo.save(d, formalFields(), () => true),
    accountId = f.accountId;
  f.close();
  const cold = fixture(path, false, accountId),
    coldRepo = createLocalManualFlightRepository(cold.core, cold.account, randomUUID, {
      database: cold.db,
      scope: (id) => ({
        accountId: id,
        newTripsFrom: "2020-01-01T00:00:00Z",
      }),
    }),
    restored = JSON.parse(JSON.stringify(d));
  expect(await coldRepo.recover(restored)).toEqual(result);
  expect(await coldRepo.save(restored, formalFields(), () => true)).toEqual(result);
  expect(
    flightSegmentFromRead(await coldRepo.readForForm(tripId, d.itemId)),
  ).toMatchObject({
    originCode: "AKL",
    destinationCode: "NRT",
    originTerminal: "I",
    arrivalDate: "2027-02-07",
  });
});
it("owning formal batch denies P2 root schedule/place and cross-family authored payload without queue writes", async () => {
  const f = fixture(),
    { repo, tripId } = await normalFormalTrip(f),
    d = await repo.createDraft(tripId);
  await repo.save(d, formalFields(), () => true);
  const ctx = await f.core.captureContext(tripId),
    before = f.sql.prepare("SELECT COUNT(*) n FROM trip_core_pending_intents").get()!.n;
  for (const command of ["SET_ITEM_SCHEDULE", "SET_ITEM_PLACE"]) {
    const { corePlaceSchema } = await import("../../domain/trip/tripCoreV2");
    await expect(
      f.core.commitManualBatch(ctx, async () => ({
        commands: [
          {
            contractVersion: 2,
            intentVersion: 2,
            operationId: randomUUID(),
            tripId,
            command,
            target: { kind: "ITEM", id: d.itemId },
            baseVector: [{ kind: "ITEM", id: d.itemId, revision: 2 }],
            admission: {
              mode: "MANUAL",
              sourceIntentId: null,
              policyVersion: null,
            },
            payload:
              command === "SET_ITEM_SCHEDULE"
                ? { schedule: { start: coreDateBoundary("2027-02-06") } }
                : {
                    place: Object.fromEntries(
                      Object.keys(corePlaceSchema.shape).map((k) => [k, null]),
                    ),
                  },
          },
        ],
        result: async () => null,
      })),
    ).rejects.toThrow("MANUAL_BATCH_INVALID");
  }
  expect(f.sql.prepare("SELECT COUNT(*) n FROM trip_core_pending_intents").get()!.n).toBe(
    before,
  );
});
it("enabling formal scope on the same eligible V2 Trip never promotes its existing local Flight journal", async () => {
  const f = fixture(),
    { repo, tripId } = await normalFormalTrip(f);
  const local = await f.repo.createDraft(tripId);
  await f.repo.save(local, formalFields(), () => true);
  const before = f.sql
    .prepare("SELECT COUNT(*) n FROM local_core_authority_commits")
    .get()!.n;
  const edit = await repo.createDraft(tripId, local.itemId, 1);
  expect(edit.persistence).toBeUndefined();
  await repo.save(edit, { ...formalFields(), flightNumberLiteral: "NZ5077" }, () => true);
  expect((await f.core.pending(await f.core.captureContext(tripId))).length).toBe(0);
  expect(
    f.sql.prepare("SELECT COUNT(*) n FROM local_core_authority_commits").get()!.n,
  ).toBe(Number(before) + 1);
});

it("normal V2 Trip between P1 and P2 cutoffs remains local with no formal intents", async () => {
  const f = fixture(),
    tripId = randomUUID();
  const trips = createTripRepository(
    f.db,
    f.account,
    f.core,
    () => "2026-10-27T12:00:00.000Z",
  );
  await trips.createTrip({
    tripId,
    operationId: randomUUID(),
    syncFormatVersion: 2,
    destinations: [],
    name: "Between cutoffs",
    destination: null,
    startDate: null,
    endDate: null,
  });
  try {
    vi.stubEnv("EXPO_PUBLIC_OTR_SYNC_TRANSPORT", "dev");
    vi.stubEnv("EXPO_PUBLIC_OTR_API_BASE_URL", "https://api-dev.xoery.art");
    vi.stubEnv("EXPO_PUBLIC_OTR_MANUAL_P2_FORMAL_ENABLED", "true");
    vi.stubEnv(
      "EXPO_PUBLIC_OTR_NATIVE_QA_SCOPE",
      JSON.stringify({
        version: 2,
        accountId: f.accountId,
        normal: { newTripsFrom: "2026-10-27T06:30:00Z" },
      }),
    );
    const { nativeTripQaFormalManualFlightScope } =
      await import("../sync/nativeTripQaScope");
    const repo = createLocalManualFlightRepository(f.core, f.account, randomUUID, {
      database: f.db,
      scope: nativeTripQaFormalManualFlightScope,
    });
    const d = await repo.createDraft(tripId);
    expect(d.persistence).toBeUndefined();
    await repo.save(d, formalFields(), () => true);
    expect(await f.core.pending(await f.core.captureContext(tripId))).toEqual([]);
    expect(
      f.sql.prepare("SELECT COUNT(*) n FROM local_core_authority_commits").get()!.n,
    ).toBe(1);
  } finally {
    vi.unstubAllEnvs();
  }
});

it("queues only the original Sparse Create when the user enters no endpoint details", async () => {
  const f = fixture(), { repo, tripId } = await normalFormalTrip(f);
  const draft = await repo.createDraft(tripId);
  const segment = {
    ...emptyFlightSegment("sparse", "2026-10-29"),
    flightNumberLiteral: "NZ9401",
  };
  const plan = sparseFlightSavePlan([segment]);
  if (plan.kind !== "READY") throw Error("PLAN_NOT_READY");
  const saved = await repo.save(draft, plan.fields, () => true);
  expect(saved).toMatchObject({ itemId: draft.itemId, operationIds: [draft.operationId] });
  const pending = await f.core.pending(await f.core.captureContext(tripId));
  expect(pending.map(({ command }) => [command.command, command.operationId])).toEqual([
    ["CREATE_SPARSE_FLIGHT", draft.operationId],
  ]);
  const recovered = JSON.parse(JSON.stringify(draft));
  expect(await repo.recover(recovered)).toEqual(saved);
  expect(await repo.save(recovered, plan.fields, () => true)).toEqual(saved);
  const restored = flightSegmentFromRead(await repo.readForForm(tripId, draft.itemId));
  expect(restored).toMatchObject({
    flightNumberLiteral: "NZ9401",
    departureDate: "2026-10-29",
    arrivalDate: "",
    originCode: "",
    destinationCode: "",
  });
  await expect(repo.save(recovered, { ...plan.fields, flightNumberLiteral: "NZ9402" }, () => true))
    .rejects.toThrow("LOCAL_MANUAL_DRAFT_FROZEN");
  await expect(repo.save(recovered, { ...plan.fields, ...formalFields() }, () => true))
    .rejects.toThrow("LOCAL_MANUAL_DRAFT_FROZEN");
});

it("retains both original commands when recovering an older date-only flight save", async () => {
  const f = fixture(), { repo, tripId } = await normalFormalTrip(f);
  const draft = await repo.createDraft(tripId);
  const departureDate = "2026-10-29";
  const fields = { departureDate, flightNumberLiteral: "NZ9401" };
  const origin = {
    airportCode: null, name: null, terminal: null, time: coreDateBoundary(departureDate),
  };
  const saved = await repo.save(draft, {
    ...fields, origin, destination: { ...origin, time: { ...origin.time, local_date: null } },
  }, () => true);
  const recovered = JSON.parse(JSON.stringify(draft));
  expect(saved).toMatchObject({ operationIds: draft.formalOperationIds });
  expect(await repo.recover(recovered)).toEqual(saved);
  expect(await repo.save(recovered, fields, () => true)).toEqual(saved);
  const pending = await f.core.pending(await f.core.captureContext(tripId));
  expect(pending.map(({ command }) => command.command)).toEqual([
    "CREATE_SPARSE_FLIGHT", "SET_AUTHORED_FLIGHT_DETAILS",
  ]);
});

it("routes a journal-only flight through the same deletion preview without an Account upload", async () => {
  const { createTripItemDeleteRepository } = await import("./tripItemDeleteRepository");
  const f = fixture();
  const d = await draft(f);
  await f.repo.save(d, fields, () => true);
  const repo = createTripItemDeleteRepository(f.db, f.account, f.core);
  const stay = randomUUID();
  await f.trips.addItem(d.tripId, {
    itemId: stay, operationId: randomUUID(), family: "P3", title: "Synthetic hotel",
    startDate: "2027-02-06", endDate: "2027-02-08",
  });
  await repo.commit((await repo.preview(d.tripId, stay, "P3"))!);
  const before = await f.core.pending(await f.core.captureContext(d.tripId));
  expect(before.map(i => i.command.command)).toEqual(["CREATE_ITEM", "DELETE_ITEM"]);
  const preview = await repo.preview(d.tripId, d.itemId, "P2");
  expect(preview).toMatchObject({ blocked: null, shared: false });
  await repo.commit(preview!);
  expect(await repo.preview(d.tripId, d.itemId, "P2")).toBeNull();
  await expect(f.repo.createDraft(d.tripId, d.itemId)).rejects.toThrow();
  expect(await f.core.pending(await f.core.captureContext(d.tripId))).toEqual(before);
});

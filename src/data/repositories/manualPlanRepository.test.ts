import * as adoptedDrafts from "./adoptedEditorDraftRepository";
import type { SQLiteBindValue } from "expo-sqlite";
import { noteGuestPublicationRequested } from "../auth/guestPublicationHold";
import { createManualRentalRepository } from "./manualRentalRepository";
import { createManualStayRepository } from "./manualStayRepository";
import { p1CivilMoveItem, p1CivilProposal } from "@/features/day-feed/p1CivilMove";
import { createHash, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { migrations } from "../db/migrations";
import { serializeDatabaseTransactions } from "../db/databaseConnection";
import {
  advanceAccountGeneration,
  getAccountGeneration,
} from "../auth/accountGeneration";
import { requireCommittedGuestPrincipal } from "../auth/authRepository";
import { createTripCoreV2Repository, type CoreDatabase } from "./tripCoreV2Repository";
import { createTripRepository } from "./tripRepository";
import { createLocalTripPersonRepository } from "./localTripPersonRepository";
import { createTripPersonRepository } from "./tripPersonRepository";
import { createTripLocalManualReader } from "./tripLocalManualReadRepository";
import { createTripDayFeedReader } from "./tripDayFeedRepository";
import {
  createManualPlanRepository,
  createManualItemRepository,
  type ManualPlanFields,
} from "./manualPlanRepository";
vi.mock("../auth/authRepository", () => ({
  requireActiveUserId: vi.fn(),
  requireCommittedGuestPrincipal: vi.fn(),
}));
vi.mock("../db/database", () => ({ readInitializedDatabase: vi.fn() }));
vi.mock("../files/tripPhotoFileStore", () => ({
  retainTripPhoto: vi.fn(),
  resolveRetainedTripPhoto: vi.fn(),
  probeRetainedTripPhotoIdentity: vi.fn(),
  discardRetainedTripPhoto: vi.fn(),
}));
const opened: DatabaseSync[] = [];
const testDirectories: string[] = [];
afterEach(() => {
  opened.splice(0).forEach((s) => s.close());
  testDirectories.splice(0).forEach((path) => rmSync(path, { recursive: true }));
});
async function fixture(structured = false, fileBacked = false) {
  const directory = fileBacked
    ? mkdtempSync(join(tmpdir(), "otr-manual-durability-test-"))
    : null;
  if (directory) testDirectories.push(directory);
  const filename = directory ? join(directory, "fixture.sqlite") : ":memory:";
  let sql = new DatabaseSync(filename);
  opened.push(sql);
  sql.exec("PRAGMA foreign_keys=ON");
  for (const m of migrations) sql.exec(m.sql);
  let accountId = randomUUID(),
    failAt = 0,
    inserts = 0,
    aba = false;
  const originalAccount = accountId;
  const database: CoreDatabase = serializeDatabaseTransactions({
    async getFirstAsync<T>(q: string, ...args: unknown[]) {
      const result = sql.prepare(q).get(...(args as never[])) ?? null;
      if (aba && q.includes("FROM local_trip_containers")) {
        aba = false;
        advanceAccountGeneration();
        advanceAccountGeneration();
      }
      return result as T | null;
    },
    async getAllAsync<T>(q: string, ...args: unknown[]) {
      return sql.prepare(q).all(...(args as never[])) as T[];
    },
    async runAsync(q: string, ...args: unknown[]) {
      if (q.startsWith("INSERT INTO trip_core_pending_intents") && ++inserts === failAt)
        throw new Error("TEST_WRITE_FAILURE");
      return sql.prepare(q).run(...(args as never[])) as never;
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
  const identity = async () => accountId;
  const clock = () => "2026-10-20T00:00:00.000Z";
  const core = createTripCoreV2Repository(
    database,
    identity,
    async (b) => createHash("sha256").update(b).digest("hex"),
    clock,
  );
  const trips = createTripRepository(database, identity, core, clock);
  const tripId = randomUUID();
  await trips.createTrip({
    tripId,
    operationId: randomUUID(),
    name: "Winter trip",
    ...(structured ? { syncFormatVersion: 2 as const, destinations: [] } : {}),
    destination: null,
    startDate: "2026-12-30",
    endDate: "2027-04-28",
  });
  const repo = () => createManualPlanRepository(database, identity, core, clock);
  const read = createTripLocalManualReader(database, identity, core);
  const days = createTripDayFeedReader({
    account: identity,
    localManual: read,
    projection: async () => null,
    candidates: async () => [],
    services: async () => ({}),
  });
  return {
    get sql() {
      return sql;
    },
    coreDatabase: database,
    identity,
    core,
    trips,
    tripId,
    repo,
    read,
    days,
    originalAccount,
    reopenDatabase() {
      if (!directory) throw Error("FILE_BACKED_TEST_REQUIRED");
      sql.close();
      opened.splice(opened.indexOf(sql), 1);
      sql = new DatabaseSync(filename);
      opened.push(sql);
      sql.exec("PRAGMA foreign_keys=ON");
    },
    failNext(n: number) {
      inserts = 0;
      failAt = n;
    },
    switchAccount() {
      accountId = randomUUID();
      advanceAccountGeneration();
    },
    aba() {
      aba = true;
    },
  };
}
const values = (
  fields: ManualPlanFields,
  title = "Botanic garden",
): ManualPlanFields => ({
  ...fields,
  title,
  startDate: "2026-10-20",
  location: "Nelson gardens",
  description: "Meet at the gate",
});
const count = (sql: DatabaseSync) =>
  sql.prepare("SELECT COUNT(*) n FROM trip_core_pending_intents").get()!.n;

it("normal P1 Create persists rich date-only MANUAL fields and reads the same Item via normal Day without changing Trip dates", async () => {
  const f = await fixture(),
    repo = f.repo(),
    draft = await repo.createDraft(f.tripId);
  const input = values(draft.fields);
  const result = await repo.save(draft, input);
  expect(result).toMatchObject({ localStatus: "PENDING", itemId: draft.itemId });
  expect(result.operationIds).toHaveLength(1);
  const local = (await f.read(f.tripId))!;
  expect(local.items[0]).toMatchObject({
    itemId: draft.itemId,
    title: input.title,
    localState: "PENDING",
  });
  expect(local.rows(input.startDate)[0]).toMatchObject({
    itemRef: draft.itemId,
    localState: "PENDING",
  });
  const day = await f.days.trip(f.tripId);
  expect(day.observed).toBeNull();
  expect(day.localManual?.items[0].itemId).toBe(draft.itemId);
  const reopened = await f.repo().read(f.tripId, draft.itemId);
  expect(reopened.fields).toEqual(input);
  expect(
    f.sql
      .prepare("SELECT start_date,end_date FROM local_trip_containers WHERE id=?")
      .get(f.tripId),
  ).toEqual({ start_date: "2026-12-30", end_date: "2027-04-28" });
  expect(
    f.sql.prepare("SELECT COUNT(*) n FROM trip_core_read_certificates").get()!.n,
  ).toBe(0);
});

it("persists the full Unicode scalar limits and rejects one additional scalar before queueing", async () => {
  const f = await fixture(false, true);
  const repo = f.repo();
  const draft = await repo.createDraft(f.tripId);
  const input = {
    ...values(draft.fields, "🚆" + "a".repeat(198) + "Z"),
    location: "🚆" + "b".repeat(498) + "Z",
    description: "🚆" + "c".repeat(4998) + "Z",
  };
  await expect(repo.save(draft, { ...input, title: input.title + "X" })).rejects.toThrow();
  expect(count(f.sql)).toBe(0);
  const accepted = await repo.save(draft, input);
  expect(accepted.operationIds).toHaveLength(1);
  f.reopenDatabase();
  const reopened = await f.repo().read(f.tripId, draft.itemId);
  expect(reopened.fields).toEqual(input);
  expect(count(f.sql)).toBe(1);
});

it("ordered same-ID multi-field edit is atomic, revision-CASed and cold-reader recoverable with no fake certificate", async () => {
  const f = await fixture(),
    repo = f.repo(),
    create = await repo.createDraft(f.tripId);
  await repo.save(create, values(create.fields));
  const originalCreate = f.sql
    .prepare("SELECT canonical_intent_text FROM trip_core_pending_intents")
    .get();
  const draft = await repo.read(f.tripId, create.itemId);
  const self = draft.participantOptions[0].personId;
  const changed = {
    ...draft.fields,
    title: "Garden lunch",
    startDate: "2026-10-21",
    startTime: "10:00",
    endDate: "2026-10-21",
    endTime: "11:00",
    location: "Garden cafe",
    description: "Bring water",
    participation: {
      mode: "SELECTED_MEMBERS" as const,
      people: [self],
      selfPersonId: null,
    },
  };
  const result = await repo.save(draft, changed);
  expect(result.itemId).toBe(create.itemId);
  expect(result.operationIds).toHaveLength(4);
  const rows = f.sql
    .prepare(
      "SELECT canonical_intent_text FROM trip_core_pending_intents ORDER BY created_at,operation_id",
    )
    .all();
  expect(rows[0]).toEqual(originalCreate);
  expect(rows.map((r) => JSON.parse(String(r.canonical_intent_text)).command)).toEqual([
    "CREATE_ITEM",
    "SET_ITEM_TEXT",
    "SET_ITEM_SCHEDULE",
    "SET_ITEM_PLACE",
    "SET_ITEM_PARTICIPATION",
  ]);
  expect(
    rows
      .slice(1)
      .map((r) => JSON.parse(String(r.canonical_intent_text)).baseVector[0].revision),
  ).toEqual([1, 2, 3, 4]);
  const queued = f.sql
    .prepare(
      "SELECT payload_json FROM sync_operations WHERE operation_type='CORE_V2_COMMAND' ORDER BY created_at,id",
    )
    .all();
  expect(queued.map((r) => r.payload_json)).toEqual(
    rows.map((r) => r.canonical_intent_text),
  );
  const cold = await f.repo().read(f.tripId, create.itemId);
  expect(cold.fields).toEqual(changed);
  const local = (await f.read(f.tripId))!;
  expect(local.items[0]).toMatchObject({ itemId: create.itemId, itemRevision: 5 });
  expect(local.rows("2026-10-20")).toEqual([]);
  expect(local.rows("2026-10-21")[0].itemRef).toBe(create.itemId);
  const schedule = JSON.parse(String(rows[2].canonical_intent_text)).payload.schedule;
  expect(schedule.start).toMatchObject({
    local_time: "10:00",
    clock_precision: -1,
    quality: "ESTIMATED",
    instant: null,
    zone_id: null,
    interpretation_key: null,
  });
  expect(
    f.sql.prepare("SELECT COUNT(*) n FROM trip_core_read_certificates").get()!.n,
  ).toBe(0);
});

it("Cancel writes nothing, unknown-success retry uses identical IDs/fields, changed retry is rejected", async () => {
  const f = await fixture(),
    repo = f.repo();
  await repo.createDraft(f.tripId);
  expect(count(f.sql)).toBe(0);
  const draft = await repo.createDraft(f.tripId),
    input = values(draft.fields);
  const first = await repo.save(draft, input);
  expect(await repo.save(draft, input)).toEqual(first);
  expect(count(f.sql)).toBe(1);
  await expect(repo.save(draft, { ...input, title: "Other answer" })).rejects.toThrow(
    "DRAFT_FROZEN",
  );
  expect(count(f.sql)).toBe(1);
});

it("second write failure rolls back the complete edit and exact retry retains operation IDs", async () => {
  const f = await fixture(),
    repo = f.repo(),
    create = await repo.createDraft(f.tripId);
  await repo.save(create, values(create.fields));
  const draft = await repo.read(f.tripId, create.itemId),
    changed = {
      ...draft.fields,
      title: "New name",
      startDate: "2026-10-22",
      location: "New place",
    };
  const before = f.sql.prepare("SELECT * FROM sync_operations ORDER BY id").all();
  f.failNext(2);
  await expect(repo.save(draft, changed)).rejects.toThrow("TEST_WRITE_FAILURE");
  expect(count(f.sql)).toBe(1);
  expect(f.sql.prepare("SELECT * FROM sync_operations ORDER BY id").all()).toEqual(
    before,
  );
  expect((await f.repo().read(f.tripId, create.itemId)).fields.title).toBe(
    create.fields.title || "Botanic garden",
  );
  await expect(
    repo.save(draft, { ...changed, title: "Changed after failure" }),
  ).rejects.toThrow("DRAFT_FROZEN");
  f.failNext(0);
  const saved = await repo.save(draft, changed);
  expect(saved.operationIds).toHaveLength(3);
  expect(await repo.save(draft, changed)).toEqual(saved);
});

it("stale edit conflicts instead of overwriting newer data; foreign person cannot be selected", async () => {
  const f = await fixture(),
    repo = f.repo(),
    d = await repo.createDraft(f.tripId);
  await repo.save(d, values(d.fields));
  const a = await repo.read(f.tripId, d.itemId),
    b = await repo.read(f.tripId, d.itemId);
  await repo.save(b, { ...b.fields, title: "Current" });
  await expect(repo.save(a, { ...a.fields, title: "Stale" })).rejects.toThrow(
    "MANUAL_PLAN_CONFLICT",
  );
  const current = await repo.read(f.tripId, d.itemId),
    n = count(f.sql);
  await expect(
    repo.save(current, {
      ...current.fields,
      participation: {
        mode: "SELECTED_MEMBERS",
        people: [randomUUID()],
        selfPersonId: null,
      },
    }),
  ).rejects.toThrow("CROSS_TRIP_PERSON");
  expect(count(f.sql)).toBe(n);
});

it("account switch, account ABA and revocation all reject without writes", async () => {
  const f = await fixture(),
    repo = f.repo(),
    draft = await repo.createDraft(f.tripId);
  f.aba();
  await expect(repo.save(draft, values(draft.fields))).rejects.toThrow("Account changed");
  expect(count(f.sql)).toBe(0);
  const next = await repo.createDraft(f.tripId);
  f.switchAccount();
  await expect(repo.save(next, values(next.fields))).rejects.toThrow("Account changed");
  expect(count(f.sql)).toBe(0);
  const g = await fixture(),
    r = g.repo(),
    d = await r.createDraft(g.tripId);
  await g.core.revoke(await g.core.captureContext(g.tripId), 1);
  await expect(r.save(d, values(d.fields))).rejects.toThrow("CORE_ACCESS_REVOKED");
  expect(count(g.sql)).toBe(0);
});

it("invalid dates/clocks and unknown target cannot save; same-ID canceled Item cannot be revived by Form", async () => {
  const f = await fixture(),
    repo = f.repo(),
    draft = await repo.createDraft(f.tripId);
  await expect(
    repo.save(draft, { ...values(draft.fields), startDate: "" }),
  ).rejects.toThrow();
  await expect(
    repo.save(draft, { ...values(draft.fields), startTime: "25:00" }),
  ).rejects.toThrow();
  await expect(
    repo.save(draft, { ...values(draft.fields), endDate: "2026-10-19" }),
  ).rejects.toThrow();
  await expect(repo.read(f.tripId, randomUUID())).rejects.toThrow(
    "MANUAL_PLAN_UNAVAILABLE",
  );
  expect(count(f.sql)).toBe(0);
  await repo.save(draft, values(draft.fields));
  // The upstream strict projection may become hidden/canceled between openings.
  for (const change of [{ status: "cancelled" }, { hidden_at: "2026-10-20T00:00:00Z" }]) {
    const guarded = createManualPlanRepository(f.coreDatabase, f.identity, {
      ...f.core,
      manualReadSnapshot: async (...args) => {
        const snapshot = await f.core.manualReadSnapshot(...args);
        Object.assign(
          snapshot.graph.itinerary_events.find((r) => r.id === draft.itemId)!,
          change,
        );
        return snapshot;
      },
    });
    await expect(guarded.read(f.tripId, draft.itemId)).rejects.toThrow(
      "MANUAL_PLAN_UNAVAILABLE",
    );
  }
});

it("unchanged edit is a verified no-write result; clearing an end boundary really removes its old date/clock", async () => {
  const f = await fixture(),
    repo = f.repo(),
    draft = await repo.createDraft(f.tripId);
  await repo.save(draft, {
    ...values(draft.fields),
    startTime: "08:00",
    endDate: "2026-10-20",
    endTime: "09:00",
  });
  const edit = await repo.read(f.tripId, draft.itemId),
    n = count(f.sql);
  expect((await repo.save(edit, edit.fields)).operationIds).toEqual([]);
  expect(count(f.sql)).toBe(n);
  const clear = await repo.read(f.tripId, draft.itemId);
  await repo.save(clear, { ...clear.fields, endDate: null, endTime: null });
  expect((await f.repo().read(f.tripId, draft.itemId)).fields).toMatchObject({
    endDate: null,
    endTime: null,
  });
});

it("has no public transaction-bypass writer and rolls back an intent when the owning batch queue write fails", async () => {
  const f = await fixture(),
    repo = f.repo(),
    draft = await repo.createDraft(f.tripId);
  expect(f.core).not.toHaveProperty("enqueueWithinTransaction");
  const before = f.sql.prepare("SELECT * FROM sync_operations ORDER BY id").all();
  f.sql.exec(`CREATE TEMP TRIGGER fail_core_queue BEFORE INSERT ON sync_operations
    WHEN NEW.operation_type='CORE_V2_COMMAND'
    BEGIN SELECT RAISE(ABORT,'TEST_QUEUE_FAILURE'); END;`);
  await expect(repo.save(draft, values(draft.fields))).rejects.toThrow(
    "TEST_QUEUE_FAILURE",
  );
  expect(count(f.sql)).toBe(0);
  expect(f.sql.prepare("SELECT * FROM sync_operations ORDER BY id").all()).toEqual(
    before,
  );
  f.sql.exec("DROP TRIGGER fail_core_queue");
  expect((await repo.save(draft, values(draft.fields))).localStatus).toBe("PENDING");
  expect(count(f.sql)).toBe(1);
});

it("changing only a date retains an unchanged authored seconds tuple while clearing date-specific resolution", async () => {
  const f = await fixture(),
    itemId = randomUUID();
  const boundary = {
    instant: "2026-10-19T21:00:30Z",
    local_date: "2026-10-20",
    local_time: "10:00:30",
    clock_precision: 0,
    quality: "EXACT",
    basis: "DERIVED_CIVIL",
    zone_id: "Pacific/Auckland",
    supplied_offset_seconds: 46800,
    source_instant: null,
    source_instant_precision: null,
    civil_resolution: "UNIQUE",
    resolution_offset_seconds: 46800,
    interpretation_key: "test-immutable-existing-interpretation",
    interpretation_input_sha256: "a".repeat(64),
    provenance_refs: null,
  };
  // Existing valid MANUAL boundary fixture, not a newly minted production certificate.
  await f.core.enqueue(await f.core.captureContext(f.tripId), {
    contractVersion: 2,
    intentVersion: 2,
    operationId: randomUUID(),
    tripId: f.tripId,
    command: "CREATE_ITEM",
    target: { kind: "ITEM", id: itemId },
    baseVector: [{ kind: "ITEM", id: itemId, revision: null }],
    admission: { mode: "MANUAL", sourceIntentId: null, policyVersion: null },
    payload: {
      family: "P1",
      core: { title: "Precise planned visit" },
      participation: { mode: "WHOLE_GROUP", people: [], selfPersonId: null },
      acl: { visibility: "GROUP", people: [] },
      schedule: { start: boundary },
    },
  });
  const repo = f.repo(),
    draft = await repo.read(f.tripId, itemId);
  expect(draft.fields.startTime).toBe("10:00");
  await repo.save(draft, { ...draft.fields, startDate: "2026-10-21" });
  const edits = f.sql
    .prepare(
      "SELECT canonical_intent_text FROM trip_core_pending_intents ORDER BY created_at,operation_id",
    )
    .all();
  const after = JSON.parse(String(edits[1].canonical_intent_text)).payload.schedule.start;
  expect(after).toMatchObject({
    local_date: "2026-10-21",
    local_time: "10:00:30",
    clock_precision: 0,
    zone_id: "Pacific/Auckland",
    quality: "ESTIMATED",
    instant: null,
    supplied_offset_seconds: null,
    source_instant: null,
    civil_resolution: "PENDING",
    resolution_offset_seconds: null,
    interpretation_key: null,
    interpretation_input_sha256: null,
  });
  expect((await f.repo().read(f.tripId, itemId)).fields).toMatchObject({
    startDate: "2026-10-21",
    startTime: "10:00",
  });
});

async function namedPeople(f: Awaited<ReturnType<typeof fixture>>) {
  const people = ["Other named traveller", "第三位旅客"].map((displayName) => ({
    personId: randomUUID(),
    operationId: randomUUID(),
    displayName,
  }));
  await createLocalTripPersonRepository(f.coreDatabase, f.identity).initialize(
    f.tripId,
    people,
  );
  return people;
}
it("uses qualified retained local Person intents for multi-person P1 Save/reopen without inventing accepted membership", async () => {
  const f = await fixture(),
    people = await namedPeople(f);
  const roster = await createTripPersonRepository(
    f.coreDatabase,
    f.identity,
  ).listTripPersons(f.tripId);
  expect(roster).toHaveLength(3);
  expect(roster.filter((p) => p.localState === "LOCAL_PENDING")).toHaveLength(2);
  const repo = f.repo(),
    draft = await repo.createDraft(f.tripId);
  expect(draft.participantOptions).toHaveLength(3);
  const participation = {
    mode: "SELECTED_MEMBERS" as const,
    people: people.map((p) => p.personId).sort(),
    selfPersonId: null,
  };
  await repo.save(draft, { ...values(draft.fields), participation });
  const reopened = await f.repo().read(f.tripId, draft.itemId);
  expect(reopened.fields.participation).toEqual(participation);
  expect(reopened.participantOptions).toHaveLength(3);
  expect((await f.read(f.tripId))?.items).toHaveLength(1);
  const operations = f.sql
    .prepare(
      "SELECT status,last_error_code FROM sync_operations WHERE entity_type='TRIP_PERSON'",
    )
    .all();
  expect(operations).toEqual(
    Array(2).fill({
      status: "DEPENDENCY_BLOCKED",
      last_error_code: "PERSON_CREATE_HOSTED_UNAVAILABLE",
    }),
  );
  expect(
    f.sql.prepare("SELECT count(*) n FROM trip_core_read_certificates").get()!.n,
  ).toBe(0);
  expect(f.sql.prepare("SELECT count(*) n FROM trip_core_person_bindings").get()!.n).toBe(
    0,
  );
  expect(
    f.sql
      .prepare("SELECT role,status FROM ledger_members WHERE id=?")
      .get(people[0].personId),
  ).toEqual({ role: null, status: "local" });
});

it.each([
  ["failed intent", "UPDATE sync_operations SET status='FAILED' WHERE id=?", "operation"],
  ["deleted name", "DELETE FROM ledger_members WHERE id=?", "person"],
  ["inactive name", "UPDATE ledger_members SET status='inactive' WHERE id=?", "person"],
  [
    "observed revoked participation",
    "UPDATE ledger_members SET participation_active=0,participation_revision=1 WHERE id=?",
    "person",
  ],
  [
    "foreign Account",
    "UPDATE sync_operations SET owner_user_id='10000000-0000-4000-8000-000000000099' WHERE id=?",
    "operation",
  ],
  [
    "foreign Trip",
    "UPDATE sync_operations SET trip_id='10000000-0000-4000-8000-000000000099' WHERE id=?",
    "operation",
  ],
  [
    "changed idempotency key",
    "UPDATE sync_operations SET idempotency_key='10000000-0000-4000-8000-000000000099' WHERE id=?",
    "operation",
  ],
] as const)(
  "rejects a stale selected local participant after %s",
  async (_label, query, target) => {
    const f = await fixture(),
      people = await namedPeople(f),
      repo = f.repo(),
      draft = await repo.createDraft(f.tripId);
    f.sql
      .prepare(query)
      .run(target === "person" ? people[0].personId : people[0].operationId);
    await expect(
      repo.save(draft, {
        ...values(draft.fields),
        participation: {
          mode: "SELECTED_MEMBERS",
          people: [people[0].personId],
          selfPersonId: null,
        },
      }),
    ).rejects.toThrow();
    expect(count(f.sql)).toBe(0);
    const next = await f.repo().createDraft(f.tripId);
    expect(next.participantOptions.some((p) => p.personId === people[0].personId)).toBe(
      false,
    );
  },
);

it("pins the full retained Person intent, including same-ID changed name, during an open draft", async () => {
  const f = await fixture(),
    people = await namedPeople(f),
    repo = f.repo(),
    draft = await repo.createDraft(f.tripId);
  const row = f.sql
    .prepare("SELECT payload_json FROM sync_operations WHERE id=?")
    .get(people[0].operationId)!;
  const changed = {
    ...JSON.parse(row.payload_json as string),
    displayName: "Replaced name",
  };
  f.sql
    .prepare("UPDATE sync_operations SET payload_json=? WHERE id=?")
    .run(JSON.stringify(changed), people[0].operationId);
  f.sql
    .prepare("UPDATE ledger_members SET display_name=? WHERE id=?")
    .run(changed.displayName, people[0].personId);
  await expect(
    repo.save(draft, {
      ...values(draft.fields),
      participation: {
        mode: "SELECTED_MEMBERS",
        people: [people[0].personId],
        selfPersonId: null,
      },
    }),
  ).rejects.toThrow("MANUAL_PLAN_CONFLICT");
  expect(count(f.sql)).toBe(0);
});

it("rejects mismatched retained Person payload rather than trusting a cached display row", async () => {
  const f = await fixture(),
    people = await namedPeople(f);
  const row = f.sql
    .prepare("SELECT payload_json FROM sync_operations WHERE id=?")
    .get(people[0].operationId)!;
  f.sql.prepare("UPDATE sync_operations SET payload_json=? WHERE id=?").run(
    JSON.stringify({
      ...JSON.parse(row.payload_json as string),
      tripCreateOperationId: randomUUID(),
    }),
    people[0].operationId,
  );
  await expect(f.repo().createDraft(f.tripId)).rejects.toThrow(
    "TRIP_PERSON_INTENT_REUSE_MISMATCH",
  );
  expect(count(f.sql)).toBe(0);
});

it("retains Account/generation/creator fences with a qualified local Person roster", async () => {
  const f = await fixture();
  await namedPeople(f);
  const repo = f.repo(),
    draft = await repo.createDraft(f.tripId);
  f.switchAccount();
  await expect(repo.save(draft, values(draft.fields))).rejects.toThrow();
  expect(count(f.sql)).toBe(0);
  const g = await fixture();
  await namedPeople(g);
  g.aba();
  await expect(g.repo().createDraft(g.tripId)).rejects.toThrow();
  expect(count(g.sql)).toBe(0);
  const h = await fixture();
  await namedPeople(h);
  h.sql
    .prepare("UPDATE ledger_actor_context SET role='member' WHERE journey_id=?")
    .run(h.tripId);
  await expect(h.repo().createDraft(h.tripId)).rejects.toThrow();
  expect(count(h.sql)).toBe(0);
});

async function acceptedPlanFixture(
  foreignOwner = false,
  withPerson = false,
  family: "P1" | "P3" | "P4" | "P6" = "P1",
  fileBacked = false,
  sourceTemporalProof: boolean | "named-civil" = false,
  personParticipating = true,
) {
  const f = await fixture(true, fileBacked);
  const repo =
      family === "P4"
        ? createManualRentalRepository(f.coreDatabase, f.identity, f.core)
        : family === "P3"
          ? createManualStayRepository(f.coreDatabase, f.identity, f.core)
          : family === "P6"
            ? (await import("./manualActivityRepository")).createManualActivityRepository(f.coreDatabase, f.identity, f.core)
            : f.repo(),
    draft = await repo.createDraft(f.tripId);
  const saved = await repo.save(draft, {
    ...values(draft.fields),
    ...(["P3", "P4"].includes(family) ? { endDate: "2026-12-31" } : {}),
    ...(family === "P4"
      ? {
          location: null,
          startTime: "09:00",
          endTime: "10:00",
          pickupLocation: "QA Pickup",
          returnLocation: "QA Return",
        }
      : {}),
  } as never);
  const context = await f.core.captureContext(f.tripId);
  const { readLocalManualSnapshotWithinTransaction } =
    await import("./tripLocalManualReadRepository");
  const snapshot = (await readLocalManualSnapshotWithinTransaction(
    f.coreDatabase,
    f.identity,
    f.core,
    context,
    null,
  ))!;
  const command = (await f.core.pending(context))[0].command;
  const { executeCoreCommandV2 } =
    await import("../../../backend/src/tripCoreV2Commands");
  const { emptyCoreGraph } = await import("@/domain/trip/tripCoreV2Mutation");
  const { buildCoreActorCollection } =
    await import("../../../backend/src/tripCoreV2Collection");
  const hash = async (bytes: Uint8Array) =>
    createHash("sha256").update(bytes).digest("hex");
  let graph = emptyCoreGraph();
  const result = await executeCoreCommandV2(
    {
      withLockedCommand: async (_scope, work) =>
        work({
          actor: snapshot.actor,
          readReceipt: async () => null,
          hasLegacyOperation: async () => false,
          canReadReceipt: async () => true,
          enabledCommands: async () => ["CREATE_ITEM"],
          readLockedGraph: async () => graph,
          verifyAdmission: async () => {},
          lifecycleGraphHash: async () => undefined,
          commit: async (mutation) => {
            if (mutation) graph = mutation.graph;
            return randomUUID();
          },
        }),
    },
    f.originalAccount,
    f.tripId,
    command,
    hash,
    () => "2026-10-20T00:00:00.000Z",
  );
  if (result.projection !== "FULL") throw new Error("TEST_RECEIPT");
  await f.core.applyReceipt(context, result.receipt);
  f.sql
    .prepare("UPDATE sync_operations SET status='COMPLETED' WHERE id=?")
    .run(saved.operationIds[0]);
  if (foreignOwner) graph.itinerary_events[0].owner_account_id = randomUUID();
  let personId: string | undefined;
  if (withPerson) {
    const { createTripPersonCloudCreateRepository } =
      await import("./tripPersonCloudCreateRepository");
    const repo = createTripPersonCloudCreateRepository(f.coreDatabase, f.identity);
    const request = await repo.createAuthored({
      tripId: f.tripId,
      operationId: randomUUID(),
      personId: randomUUID(),
      displayName: "Accepted traveller",
      dataOwnership: "CLOUD_SHARED_AUTHORED",
    });
    await repo.accept(
      {
        receiptVersion: 1,
        actorAccountId: f.originalAccount,
        request,
        person: {
          personId: request.personId,
          tripId: f.tripId,
          displayName: request.displayName,
          status: "unlinked",
          userId: null,
          participationActive: true,
          participationRevision: 0,
        },
        acceptedAt: "2026-10-20T00:00:00.000Z",
      },
      context,
    );
    f.sql
      .prepare("UPDATE sync_operations SET status='COMPLETED' WHERE id=?")
      .run(request.operationId);
    personId = request.personId;
  }
  if (sourceTemporalProof === "named-civil")
    Object.assign(graph.itinerary_events[0], {
      semantic_revision: 2,
      start_zone_id: "Pacific/Auckland",
      start_local_time: "10:00",
      start_clock_precision: -1,
      start_quality: "ESTIMATED",
      temporal_shape: "POINT",
    });
  if (sourceTemporalProof === true)
    Object.assign(graph.itinerary_events[0], {
      start_local_time: "10:00:30",
      start_clock_precision: 0,
      start_quality: "EXACT",
      start_basis: "DERIVED_CIVIL",
      start_zone_id: "Pacific/Auckland",
      start_supplied_offset_seconds: 46800,
      start_source_instant: null,
      start_source_instant_precision: null,
      start_civil_resolution: "UNIQUE",
      start_resolution_offset_seconds: 46800,
      start_interpretation_key: "test-immutable-existing-interpretation",
      start_interpretation_input_sha256: "a".repeat(64),
      planned_start: "2026-10-19T21:00:30Z",
    });
  const bundle = await buildCoreActorCollection(
    graph,
    snapshot.actor,
    {
      epoch: randomUUID(),
      revision: Number(graph.itinerary_events[0].semantic_revision),
      accessRevision: 1,
      generatedAt: "2026-10-20T00:00:00.000Z",
    },
    [
      {
        person_id: snapshot.actor.personId!,
        account_id: f.originalAccount,
        active: true,
        participating: true,
        revision: 1,
      },
      ...(personId
        ? [
            {
              person_id: personId,
              account_id: null,
              active: true,
              participating: personParticipating,
              revision: 0,
            },
          ]
        : []),
    ],
    hash,
  );
  await f.core.refresh(context, { collection: async () => bundle });
  return {
    ...f,
    get sql() { return f.sql; },
    itemId: draft.itemId,
    personId,
    acceptedGraph: graph,
    acceptedActor: snapshot.actor,
    acceptedEpoch: bundle.manifest.epoch,
    revision: Number(graph.itinerary_events[0].semantic_revision),
  };
}
it("reopens a receipted accepted P3 for same-Creator Edit and rejects missing provenance or another Creator", async () => {
  const f = await acceptedPlanFixture(false, false, "P3");
  const repo = createManualStayRepository(f.coreDatabase, f.identity, f.core);
  const draft = await repo.read(f.tripId, f.itemId, f.revision);
  await repo.save(draft, {
    ...draft.fields,
    title: "Accepted Stay edited",
    startTime: "17:00",
    endTime: "10:00",
  });
  const pending = await f.core.pending(await f.core.captureContext(f.tripId));
  expect(pending.map((p) => p.command.command)).toContain("SET_ITEM_TEXT");
  expect(pending.map((p) => p.command.command)).toContain("SET_ITEM_SCHEDULE");
  const foreign = await acceptedPlanFixture(true, false, "P3");
  await expect(
    createManualStayRepository(foreign.coreDatabase, foreign.identity, foreign.core).read(
      foreign.tripId,
      foreign.itemId,
    ),
  ).rejects.toThrow("MANUAL_PLAN_UNAVAILABLE");
  const unproven = await acceptedPlanFixture(false, false, "P3");
  unproven.sql.exec("DROP TRIGGER trip_core_intent_binding_immutable");
  unproven.sql.exec(
    "UPDATE trip_core_pending_intents SET canonical_intent_text='{}' WHERE reconciled_revision IS NOT NULL",
  );
  await expect(
    createManualStayRepository(
      unproven.coreDatabase,
      unproven.identity,
      unproven.core,
    ).read(unproven.tripId, unproven.itemId),
  ).rejects.toThrow();
});
it("reopens reconciled accepted self-Creator P1 at its actual revision and saves a normal edit", async () => {
  const f = await acceptedPlanFixture(),
    repo = f.repo();
  expect(await f.core.pending(await f.core.captureContext(f.tripId))).toEqual([]);
  const draft = await repo.read(f.tripId, f.itemId, f.revision);
  expect(draft.mode).toBe("EDIT");
  await repo.save(draft, { ...draft.fields, title: "Accepted plan edited" });
  const pending = await f.core.pending(await f.core.captureContext(f.tripId));
  expect(pending).toHaveLength(1);
  expect(pending[0].command).toMatchObject({
    command: "SET_ITEM_TEXT",
    baseVector: [{ id: f.itemId, revision: f.revision }],
  });
});
it("uses the owning Edit queue and original Core receipt for a named civil move", async () => {
  const f = await acceptedPlanFixture(false, false, "P1", false, "named-civil");
  const repo = f.repo();
  const context = await f.core.captureContext(f.tripId);
  const actor = f.acceptedActor;
  const draft = await repo.read(f.tripId, f.itemId, f.revision);
  const { p1CivilProposal } = await import("../../features/day-feed/p1CivilMove");
  const proposal = p1CivilProposal(
    {
      availability: "AVAILABLE",
      date: draft.fields.startDate!,
      time: draft.fields.startTime,
      zone: "Pacific/Auckland",
    },
    "2026-09-27",
    150,
  );
  expect(proposal).toMatchObject({ status: "READY", time: "02:30", instant: null });
  const fields = {
    ...draft.fields,
    startDate: proposal.date!,
    startTime: proposal.time!,
  };
  const saved = await repo.save(draft, fields);
  expect(await repo.save(draft, fields)).toEqual(saved);
  const [pending] = await f.core.pending(context);
  expect(pending.command).toMatchObject({
    operationId: saved.operationIds[0],
    command: "SET_ITEM_SCHEDULE",
    target: { kind: "ITEM", id: f.itemId },
    baseVector: [{ id: f.itemId, revision: f.revision }],
    payload: {
      schedule: {
        start: {
          local_date: "2026-09-27",
          local_time: "02:30",
          zone_id: "Pacific/Auckland",
          civil_resolution: "PENDING",
          instant: null,
          interpretation_key: null,
        },
      },
    },
  });

  const { executeCoreCommandV2 } =
    await import("../../../backend/src/tripCoreV2Commands");
  const hash = async (bytes: Uint8Array) =>
    createHash("sha256").update(bytes).digest("hex");
  let graph = f.acceptedGraph;
  const receipts = new Map<string, { domainReceiptId: string; receiptText: string }>();
  let commits = 0;
  const storage: import("../../../backend/src/tripCoreV2Commands").CoreCommandStorage = {
    withLockedCommand: async (scope, work) =>
      work({
        actor,
        readReceipt: async () => receipts.get(scope.operationId) ?? null,
        hasLegacyOperation: async () => false,
        canReadReceipt: async () => true,
        enabledCommands: async () => ["SET_ITEM_SCHEDULE"],
        readLockedGraph: async () => graph,
        verifyAdmission: async () => {},
        lifecycleGraphHash: async () => undefined,
        commit: async (mutation, receipt) => {
          if (mutation) graph = mutation.graph;
          ++commits;
          const domainReceiptId = randomUUID();
          receipts.set(scope.operationId, {
            domainReceiptId,
            receiptText: JSON.stringify(receipt),
          });
          return domainReceiptId;
        },
      }),
  };
  const run = (command = pending.command, account = f.originalAccount) =>
    executeCoreCommandV2(storage, account, f.tripId, command, hash);
  const result = await run();
  expect(result).toMatchObject({ projection: "FULL", receipt: { outcome: "APPLIED" } });
  expect(await run()).toEqual(result);
  expect(commits).toBe(1);
  const stale = { ...pending.command, operationId: randomUUID() };
  await expect(run(stale, randomUUID())).rejects.toThrow("NOT_VISIBLE");
  expect(await run(stale)).toMatchObject({
    receipt: { outcome: "CONFLICT", errorCode: "REVISION_CONFLICT" },
  });
  const { buildCoreActorCollection } =
    await import("../../../backend/src/tripCoreV2Collection");
  const collection = await buildCoreActorCollection(
    graph,
    actor,
    {
      epoch: f.acceptedEpoch,
      revision: f.revision + 1,
      accessRevision: 1,
      generatedAt: "2026-10-20T00:00:00Z",
    },
    [],
    hash,
  );
  const before = f.acceptedGraph.itinerary_events[0];
  expect(
    collection.pages.flatMap((p) => p.records).find((r) => r.id === f.itemId),
  ).toMatchObject({
    revision: f.revision + 1,
    body: {
      start_local_date: "2026-09-27",
      start_local_time: "02:30:00",
      start_zone_id: "Pacific/Auckland",
      planned_start: null,
      description: before.description,
      participation_mode: before.participation_mode,
      authored_label: before.authored_label,
    },
  });
});

it("rejects accepted P1 stale revision and missing immutable manual Create provenance", async () => {
  const f = await acceptedPlanFixture(),
    repo = f.repo();
  await expect(repo.read(f.tripId, f.itemId, f.revision + 1)).rejects.toThrow(
    "MANUAL_PLAN_CONFLICT",
  );
  f.sql.exec("DROP TRIGGER trip_core_intent_binding_immutable");
  f.sql
    .prepare(
      "UPDATE trip_core_pending_intents SET canonical_intent_text='{}' WHERE reconciled_revision IS NOT NULL",
    )
    .run();
  await expect(repo.read(f.tripId, f.itemId, f.revision)).rejects.toThrow();
});
it("accepted P1 cannot be opened under another Account", async () => {
  const f = await acceptedPlanFixture();
  f.switchAccount();
  await expect(f.repo().read(f.tripId, f.itemId, f.revision)).rejects.toThrow();
});

it("does not edit an accepted P1 owned by another Creator even with local Create history", async () => {
  const f = await acceptedPlanFixture(true);
  await expect(f.repo().read(f.tripId, f.itemId, f.revision)).rejects.toThrow(
    "MANUAL_PLAN_UNAVAILABLE",
  );
});

it("accepted P1 picker includes exact receipted unlinked Person without claiming an Account", async () => {
  const f = await acceptedPlanFixture(false, true),
    repo = f.repo();
  const draft = await repo.read(f.tripId, f.itemId, f.revision);
  expect(draft.participantOptions).toContainEqual({
    personId: f.personId,
    displayName: "Accepted traveller",
  });
  await repo.save(draft, {
    ...draft.fields,
    participation: {
      mode: "SELECTED_MEMBERS",
      people: [f.personId!],
      selfPersonId: null,
    },
  });
  const pending = await f.core.pending(await f.core.captureContext(f.tripId));
  expect(pending[0].command).toMatchObject({
    command: "SET_ITEM_PARTICIPATION",
    payload: { participation: { people: [f.personId] } },
  });
  expect(
    f.sql.prepare("SELECT status FROM ledger_members WHERE id=?").get(f.personId!),
  ).toEqual({ status: "unlinked" });
  expect(
    f.sql
      .prepare(
        "SELECT linked_account_id FROM trip_core_person_bindings WHERE account_id=? AND trip_id=? AND person_id=?",
      )
      .get(f.originalAccount, f.tripId, f.personId!),
  ).toEqual({ linked_account_id: null });
});
it("does not expose a non-participating Person even when the name cache says active", async () => {
  const f = await acceptedPlanFixture(false, true, "P1", false, false, false);
  expect(f.sql.prepare("SELECT participation_active FROM ledger_members WHERE id=?").get(f.personId!))
    .toEqual({ participation_active: 1 });
  expect((await f.repo().read(f.tripId, f.itemId, f.revision)).participantOptions)
    .toEqual([expect.objectContaining({ isCurrentActor: true })]);
});

it.each(["P1", "P3", "P6"] as const)(
  "restores the accepted %s roster after a cold read without a completed local Person operation",
  async (family) => {
    const f = await acceptedPlanFixture(false, true, family, true);
    f.sql.prepare("UPDATE sync_operations SET status='RETRYABLE' WHERE entity_type='TRIP_PERSON'").run();
    f.reopenDatabase();
    const repo = family === "P1" ? f.repo() : family === "P3"
      ? createManualStayRepository(f.coreDatabase, f.identity, f.core)
      : createManualItemRepository("P6", f.coreDatabase, f.identity, f.core);
    const draft = await repo.read(f.tripId, f.itemId, f.revision);
    expect(draft.fields.participation.mode).toBe("WHOLE_GROUP");
    expect(draft.participantOptions).toEqual(expect.arrayContaining([
      expect.objectContaining({ isCurrentActor: true }),
      { personId: f.personId, displayName: "Accepted traveller" },
    ]));
    expect(draft.participantOptions).toHaveLength(2);
    await repo.save(draft as never, {
      ...draft.fields,
      participation: { mode: "SELECTED_MEMBERS", people: [f.personId!], selfPersonId: null },
    } as never);
    expect((await f.core.pending(await f.core.captureContext(f.tripId)))[0].command)
      .toMatchObject({ command: "SET_ITEM_PARTICIPATION", payload: { participation: { people: [f.personId] } } });
  },
);

it("uses the same certified roster for the P2 editor when a certified traveller has no cached name", async () => {
  const f = await acceptedPlanFixture(false, true);
  const { createLocalManualFlightRepository } = await import("./localManualFlightRepository");
  const flights = createLocalManualFlightRepository(f.core, f.identity, undefined, {
    database: f.coreDatabase, scope: () => null,
  });
  f.sql.prepare("DELETE FROM ledger_members WHERE id=?").run(f.personId!);
  expect(await flights.acceptedParticipantOptions(f.tripId)).toEqual(expect.arrayContaining([
    expect.objectContaining({ isCurrentActor: true }),
    { personId: f.personId, displayName: "" },
  ]));
  f.switchAccount();
  expect(await flights.acceptedParticipantOptions(f.tripId)).toBeNull();
});

it("real civil move persists the same local P1 and a cancelled frozen attempt can re-read a fresh draft", async () => {
  const f = await fixture(),
    repo = f.repo(),
    created = await repo.createDraft(f.tripId);
  await repo.save(created, {
    ...values(created.fields),
    startTime: "23:30",
    endDate: "2026-10-21",
    endTime: "01:00",
  });
  const local = (await f.read(f.tripId))!,
    item = p1CivilMoveItem(local.items[0])!;
  const proposal = p1CivilProposal(item, "2026-10-25", 1410);
  const opened = await repo.read(f.tripId, created.itemId);
  const fields = {
    ...opened.fields,
    startDate: proposal.date!,
    startTime: proposal.time!,
    endDate: proposal.endDate!,
    endTime: proposal.endTime!,
  };
  f.failNext(1);
  await expect(repo.save(opened, fields)).rejects.toThrow("TEST_WRITE_FAILURE");
  await expect(repo.save(opened, { ...fields, startTime: "23:35" })).rejects.toThrow(
    "MANUAL_PLAN_DRAFT_FROZEN",
  );
  const fresh = await repo.read(f.tripId, created.itemId);
  f.failNext(0);
  const result = await repo.save(fresh, { ...fields, startTime: "23:35" });
  expect(result.itemId).toBe(created.itemId);
  const restored = (await f.read(f.tripId))!;
  expect(restored.items).toHaveLength(1);
  expect(restored.items[0].schedule).toMatchObject({
    start: { localDate: "2026-10-25", localTime: "23:35:00", comparable: false },
    end: { localDate: "2026-10-26", localTime: "01:00:00", comparable: false },
  });
  expect(restored.items[0].place?.authoredLabel).toBe("Nelson gardens");
  expect(count(f.sql)).toBe(2);
});

it("reopens receipted accepted P4 at the same ID, preserves rental facts, and rejects foreign Creator/provenance loss", async () => {
  const f = await acceptedPlanFixture(false, false, "P4");
  const repo = createManualRentalRepository(f.coreDatabase, f.identity, f.core);
  const draft = await repo.read(f.tripId, f.itemId, f.revision);
  await repo.save(draft, {
    ...draft.fields,
    title: "Accepted rental edited",
    startTime: "11:00",
    pickupLocation: "Other Pickup",
    rentalDetails: { ...draft.fields.rentalDetails, supplier: "QA Supplier" },
  });
  const pending = await f.core.pending(await f.core.captureContext(f.tripId));
  expect(pending.map((p) => p.command.command)).toEqual([
    "SET_ITEM_TEXT",
    "SET_ITEM_SCHEDULE",
    "SET_RENTAL_DETAILS",
  ]);
  const cold = await createManualRentalRepository(
    f.coreDatabase,
    f.identity,
    f.core,
  ).read(f.tripId, f.itemId);
  expect(cold.itemId).toBe(f.itemId);
  expect(cold.fields).toMatchObject({
    title: "Accepted rental edited",
    pickupLocation: "Other Pickup",
    returnLocation: "QA Return",
    startTime: "11:00",
    rentalDetails: { supplier: "QA Supplier" },
  });
  const foreign = await acceptedPlanFixture(true, false, "P4");
  await expect(
    createManualRentalRepository(
      foreign.coreDatabase,
      foreign.identity,
      foreign.core,
    ).read(foreign.tripId, foreign.itemId),
  ).rejects.toThrow("MANUAL_PLAN_UNAVAILABLE");
  const unproven = await acceptedPlanFixture(false, false, "P4");
  unproven.sql.exec("DROP TRIGGER trip_core_intent_binding_immutable");
  unproven.sql.exec(
    "UPDATE trip_core_pending_intents SET canonical_intent_text='{}' WHERE reconciled_revision IS NOT NULL",
  );
  await expect(
    createManualRentalRepository(
      unproven.coreDatabase,
      unproven.identity,
      unproven.core,
    ).read(unproven.tripId, unproven.itemId),
  ).rejects.toThrow();
});

it.each(["P1", "P3", "P4"] as const)(
  "retains two unsent accepted %s edits across database close/reopen without duplicate operations or stale overwrite",
  async (family) => {
    const f = await acceptedPlanFixture(false, false, family, true);
    const hash = async (bytes: Uint8Array) =>
      createHash("sha256").update(bytes).digest("hex");
    const open = (core = f.core) =>
      family === "P4"
        ? createManualRentalRepository(f.coreDatabase, f.identity, core)
        : family === "P3"
          ? createManualStayRepository(f.coreDatabase, f.identity, core)
          : createManualPlanRepository(f.coreDatabase, f.identity, core);
    const repo = open();
    const firstDraft = await repo.read(f.tripId, f.itemId, f.revision);
    const staleDraft = await repo.read(f.tripId, f.itemId, f.revision);
    const firstFields = {
      ...firstDraft.fields,
      title: `${family} pending title`,
      description: "First unsent note",
    };
    const first = await repo.save(firstDraft, firstFields);
    f.reopenDatabase();
    const freshCore = createTripCoreV2Repository(f.coreDatabase, f.identity, hash);
    const freshRepo = open(freshCore);
    const secondDraft = await freshRepo.read(f.tripId, f.itemId);
    expect(secondDraft.fields).toMatchObject({
      title: firstFields.title,
      description: "First unsent note",
    });
    const second = await freshRepo.save(secondDraft, {
      ...secondDraft.fields,
      description: "Latest unsent note",
    });
    const beforeRetry = await freshCore.pending(await freshCore.captureContext(f.tripId));
    expect(beforeRetry.map((intent) => intent.command.operationId)).toEqual([
      ...first.operationIds,
      ...second.operationIds,
    ]);
    expect(beforeRetry.map((intent) => intent.command.baseVector[0].revision)).toEqual([
      f.revision,
      f.revision + 1,
    ]);
    expect(await repo.save(firstDraft, firstFields)).toEqual(first);
    await expect(
      repo.save(staleDraft, { ...staleDraft.fields, title: "Stale overwrite" }),
    ).rejects.toThrow("MANUAL_PLAN_CONFLICT");
    f.reopenDatabase();
    const reopened = await open(
      createTripCoreV2Repository(f.coreDatabase, f.identity, hash),
    ).read(f.tripId, f.itemId);
    expect(reopened.fields).toMatchObject({
      title: firstFields.title,
      description: "Latest unsent note",
    });
    const afterRetry = await freshCore.pending(await freshCore.captureContext(f.tripId));
    expect(afterRetry.map((intent) => intent.command.operationId)).toEqual(
      beforeRetry.map((intent) => intent.command.operationId),
    );
    const snapshot = await freshCore.combinedSnapshot(
      await freshCore.captureContext(f.tripId),
    );
    expect(
      snapshot?.graph.itinerary_events.filter((item) => item.id === f.itemId),
    ).toHaveLength(1);
  },
);

it("reopens a Guest P1 Create draft with its original Item ID and no write until normal Save", async () => {
  const f = await fixture(true, true);
  vi.mocked(requireCommittedGuestPrincipal).mockResolvedValue({
    kind: "GUEST",
    localId: f.originalAccount,
  } as never);
  const scope = {
    kind: "GUEST" as const,
    localId: f.originalAccount,
    generation: getAccountGeneration(),
  };
  const original = await f.repo().createDraft(f.tripId);
  const snapshot = {
    schemaId: "otr.auth.guest-p1-draft/1" as const,
    tripId: f.tripId,
    itemId: original.itemId,
    mode: "CREATE" as const,
    fields: { ...original.fields, title: "  未完成  ", startDate: "" },
    initialFields: original.fields,
    firstAttempt: null,
    placeSelection: null,
  };
  const before = f.sql
    .prepare("SELECT count(*) AS n FROM trip_core_pending_intents")
    .get();
  f.reopenDatabase();
  const repo = f.repo();
  const restored = await repo.restoreGuestCreateDraft(scope, snapshot);
  expect(restored.itemId).toBe(original.itemId);
  expect(restored.fields).toEqual(snapshot.fields);
  expect(restored.initialFields).toEqual(snapshot.initialFields);
  expect(
    f.sql.prepare("SELECT count(*) AS n FROM trip_core_pending_intents").get(),
  ).toEqual(before);
  const saved = await repo.save(restored, {
    ...snapshot.fields,
    title: "Restored plan",
    startDate: "2026-12-30",
  });
  expect(saved.itemId).toBe(original.itemId);
  expect(saved.localStatus).toBe("PENDING");
});

async function guestRestoreFixture() {
  const f = await fixture(true);
  vi.mocked(requireCommittedGuestPrincipal).mockResolvedValue({
    kind: "GUEST",
    localId: f.originalAccount,
  } as never);
  const original = await f.repo().createDraft(f.tripId);
  const scope = {
    kind: "GUEST" as const,
    localId: f.originalAccount,
    generation: getAccountGeneration(),
  };
  const snapshot = {
    schemaId: "otr.auth.guest-p1-draft/1" as const,
    tripId: f.tripId,
    itemId: original.itemId,
    mode: "CREATE" as const,
    fields: { ...original.fields, title: "原始草稿  ", startDate: "2026-12-30" },
    initialFields: original.fields,
    firstAttempt: null,
    placeSelection: null,
  };
  return { f, scope, snapshot };
}
it.each([
  "same UUID Account",
  "another Guest",
  "stale generation",
  "Edit",
  "pending attempt",
])("refuses Guest Create recovery for %s without writing", async (reason) => {
  const { f, scope, snapshot } = await guestRestoreFixture();
  if (reason === "same UUID Account")
    vi.mocked(requireCommittedGuestPrincipal).mockResolvedValue({
      kind: "ACCOUNT",
      localId: f.originalAccount,
    } as never);
  if (reason === "another Guest")
    vi.mocked(requireCommittedGuestPrincipal).mockResolvedValue({
      kind: "GUEST",
      localId: randomUUID(),
    } as never);
  if (reason === "stale generation") advanceAccountGeneration();
  const raw =
    reason === "Edit"
      ? { ...snapshot, mode: "EDIT" }
      : reason === "pending attempt"
        ? { ...snapshot, firstAttempt: snapshot.fields }
        : snapshot;
  const before = count(f.sql);
  await expect(
    f.repo().restoreGuestCreateDraft(scope, raw as typeof snapshot),
  ).rejects.toThrow();
  expect(count(f.sql)).toBe(before);
});
it("does not reopen an already saved Item as Guest Create or transfer its WeakMap draft", async () => {
  const { f, scope, snapshot } = await guestRestoreFixture(),
    repo = f.repo();
  const restored = await repo.restoreGuestCreateDraft(scope, snapshot);
  await expect(f.repo().save(restored, snapshot.fields)).rejects.toThrow(
    "MANUAL_PLAN_DRAFT_UNAVAILABLE",
  );
  await repo.save(restored, snapshot.fields);
  const before = count(f.sql);
  await expect(f.repo().restoreGuestCreateDraft(scope, snapshot)).rejects.toThrow(
    "GUEST_P1_RESTORE_ITEM_EXISTS",
  );
  expect(count(f.sql)).toBe(before);
});
it("rejects a restored Guest draft after transition to a same UUID formal Account", async () => {
  const { f, scope, snapshot } = await guestRestoreFixture(),
    repo = f.repo();
  const restored = await repo.restoreGuestCreateDraft(scope, snapshot),
    before = count(f.sql);
  vi.mocked(requireCommittedGuestPrincipal).mockResolvedValue({
    kind: "ACCOUNT",
    localId: f.originalAccount,
  } as never);
  await expect(repo.save(restored, snapshot.fields)).rejects.toThrow(
    "GUEST_P1_RESTORE_SCOPE",
  );
  expect(count(f.sql)).toBe(before);
});
it("rolls back a restored Create if Guest identity is lost at the transaction result check", async () => {
  const { f, scope, snapshot } = await guestRestoreFixture(),
    repo = f.repo();
  const restored = await repo.restoreGuestCreateDraft(scope, snapshot),
    before = count(f.sql);
  vi.mocked(requireCommittedGuestPrincipal)
    .mockResolvedValueOnce({ kind: "GUEST", localId: f.originalAccount } as never)
    .mockResolvedValue({ kind: "ACCOUNT", localId: f.originalAccount } as never);
  await expect(repo.save(restored, snapshot.fields)).rejects.toThrow(
    "GUEST_P1_RESTORE_SCOPE",
  );
  expect(count(f.sql)).toBe(before);
});
it("rejects a Guest recovery open when the Account generation changes during repository reads", async () => {
  const { f, scope, snapshot } = await guestRestoreFixture();
  f.aba();
  const before = count(f.sql);
  await expect(f.repo().restoreGuestCreateDraft(scope, snapshot)).rejects.toThrow();
  expect(count(f.sql)).toBe(before);
});

it.each(["P3", "P4", "P6"] as const)(
  "keeps Guest restore closed for %s",
  async (family) => {
    const { f, scope, snapshot } = await guestRestoreFixture();
    const repo =
      family === "P3"
        ? createManualItemRepository("P3", f.coreDatabase, f.identity, f.core)
        : family === "P4"
          ? createManualItemRepository("P4", f.coreDatabase, f.identity, f.core)
          : createManualItemRepository("P6", f.coreDatabase, f.identity, f.core);
    await expect(repo.restoreGuestCreateDraft(scope, snapshot)).rejects.toThrow(
      "GUEST_P1_RESTORE_CREATE_ONLY",
    );
  },
);
it("keeps a published Guest source locked against Create recovery", async () => {
  const { f, scope, snapshot } = await guestRestoreFixture();
  const before = count(f.sql);
  noteGuestPublicationRequested(scope.localId);
  await expect(f.repo().restoreGuestCreateDraft(scope, snapshot)).rejects.toThrow(
    "GUEST_PUBLICATION_STATUS_REQUIRED",
  );
  expect(count(f.sql)).toBe(before);
});

async function vn04Snapshot(f: Awaited<ReturnType<typeof fixture>>) {
  const context = await f.core.captureContext(f.tripId);
  const { readLocalManualSnapshotWithinTransaction } =
    await import("./tripLocalManualReadRepository");
  const accepted = await f.core.readAcceptedSnapshotWithinTransaction(context);
  return (await readLocalManualSnapshotWithinTransaction(
    f.coreDatabase,
    f.identity,
    f.core,
    context,
    accepted,
  ))!;
}
async function vn04Accepted(
  f: Awaited<ReturnType<typeof fixture>>,
  change?: "PERSON" | "PEOPLE" | "GRAPH",
) {
  const before = await vn04Snapshot(f);
  const { buildCoreActorCollection } =
    await import("../../../backend/src/tripCoreV2Collection");
  const { emptyCoreGraph } = await import("@/domain/trip/tripCoreV2Mutation");
  const graph = change === "GRAPH" ? structuredClone(before.graph) : emptyCoreGraph();
  if (change === "GRAPH")
    graph.itinerary_events[0].title = "Synthetic independent remote change";
  const bundle = await buildCoreActorCollection(
    graph,
    before.actor,
    {
      epoch: randomUUID(),
      revision: 1,
      accessRevision: 1,
      generatedAt: "2026-10-20T00:00:00.000Z",
    },
    [
      {
        person_id: change === "PERSON" ? randomUUID() : before.actor.personId!,
        account_id: f.originalAccount,
        active: true,
        participating: true,
        revision: 1,
      },
      ...(change === "PEOPLE"
        ? [
            {
              person_id: randomUUID(),
              account_id: null,
              active: true,
              participating: true,
              revision: 1,
            },
          ]
        : []),
    ],
    async (bytes) => createHash("sha256").update(bytes).digest("hex"),
  );
  await f.core.refresh(await f.core.captureContext(f.tripId), {
    collection: async () => bundle,
  });
  return { before, after: await vn04Snapshot(f) };
}

it.each([true, false])(
  "VN04 first P1 Create preserves entered fields when initial Accepted read arrives during editor=%s",
  async (duringEditor) => {
    const f = await fixture(true),
      repo = f.repo();
    const draft = duringEditor ? await repo.createDraft(f.tripId) : null;
    const { before, after } = await vn04Accepted(f);
    expect(before.cert).toBeNull();
    expect(after.cert).not.toBeNull();
    expect(after.graph).toEqual(before.graph);
    expect(after.operations).toEqual(before.operations);
    expect(after.actor).toEqual({ ...before.actor, canManageShared: false });
    const saveDraft = draft ?? (await repo.createDraft(f.tripId));
    const input = {
      ...values(saveDraft.fields),
      title: "Synthetic Sky Tower",
      startDate: "2026-11-05",
      endDate: "2026-11-05",
      location: "Synthetic Apple-selected Auckland address",
    };
    const saved = await repo.save(saveDraft, input);
    expect(saved.itemId).toBe(saveDraft.itemId);
    expect(saved.localStatus).toBe("PENDING");
    expect(
      (await f.read(f.tripId))?.items.find((item) => item.itemId === saved.itemId),
    ).toMatchObject({
      title: input.title,
      place: { authoredLabel: input.location },
      schedule: {
        start: { localDate: input.startDate },
        end: { localDate: input.endDate },
      },
    });
    const pending = await f.core.pending(await f.core.captureContext(f.tripId));
    expect(pending).toHaveLength(1);
    expect(pending[0].command.target.id).toBe(saveDraft.itemId);
    expect(pending[0].command.operationId).toBe(saved.operationIds[0]);
    expect(after.actor.canManageShared).toBe(false);
    expect(await repo.save(saveDraft, input)).toEqual(saved);
    expect(count(f.sql)).toBe(1);
  },
);

it("VN04 first Accepted rebind also proves nonempty graph and original pending operations are unchanged", async () => {
  const f = await fixture(true),
    repo = f.repo();
  const previous = await repo.createDraft(f.tripId);
  await repo.save(previous, values(previous.fields, "Existing synthetic pending plan"));
  const target = await repo.createDraft(f.tripId);
  const { before, after } = await vn04Accepted(f);
  expect(before.graph.itinerary_events).toHaveLength(1);
  expect(before.operations).toHaveLength(1);
  expect(after.graph).toEqual(before.graph);
  expect(after.operations).toEqual(before.operations);
  const saved = await repo.save(target, values(target.fields, "New synthetic plan"));
  expect(saved.itemId).toBe(target.itemId);
  expect(await repo.save(target, values(target.fields, "New synthetic plan"))).toEqual(
    saved,
  );
  expect(count(f.sql)).toBe(2);
});

it.each(["PERSON", "PEOPLE", "GRAPH"] as const)(
  "VN04 first Accepted arrival cannot rebind changed %s",
  async (change) => {
    const f = await fixture(true),
      repo = f.repo();
    if (change === "GRAPH") {
      const old = await repo.createDraft(f.tripId);
      await repo.save(old, values(old.fields));
    }
    const target = await repo.createDraft(f.tripId),
      n = count(f.sql);
    const { before, after } = await vn04Accepted(f, change);
    if (change === "GRAPH") {
      expect(after.operations).toEqual(before.operations);
      expect(after.graph).not.toEqual(before.graph);
    }
    await expect(repo.save(target, values(target.fields))).rejects.toThrow(
      "MANUAL_PLAN_SCOPE_CHANGED",
    );
    expect(count(f.sql)).toBe(n);
  },
);

it("VN04 rejects a pending operation state change even when the business graph is identical", async () => {
  const f = await fixture(true),
    repo = f.repo();
  const old = await repo.createDraft(f.tripId);
  await repo.save(old, values(old.fields));
  const target = await repo.createDraft(f.tripId);
  const basis = await vn04Snapshot(f);
  f.sql.exec("UPDATE trip_core_pending_intents SET state='IN_FLIGHT'");
  const { after } = await vn04Accepted(f);
  expect(after.graph).toEqual(basis.graph);
  expect(after.operations).not.toEqual(basis.operations);
  await expect(repo.save(target, values(target.fields))).rejects.toThrow(
    "MANUAL_PLAN_SCOPE_CHANGED",
  );
  expect(count(f.sql)).toBe(1);
});

it("VN04 cannot rebind an already attempted Create after rollback or an existing Edit", async () => {
  const f = await fixture(true),
    repo = f.repo(),
    target = await repo.createDraft(f.tripId);
  f.failNext(1);
  await expect(repo.save(target, values(target.fields))).rejects.toThrow(
    "TEST_WRITE_FAILURE",
  );
  await vn04Accepted(f);
  await expect(repo.save(target, values(target.fields))).rejects.toThrow(
    "MANUAL_PLAN_SCOPE_CHANGED",
  );
  expect(count(f.sql)).toBe(0);
  const g = await fixture(true),
    otherRepo = g.repo(),
    initial = await otherRepo.createDraft(g.tripId);
  await otherRepo.save(initial, values(initial.fields));
  const edit = await otherRepo.read(g.tripId, initial.itemId);
  await vn04Accepted(g);
  await expect(
    otherRepo.save(edit, { ...edit.fields, title: "Must not overwrite" }),
  ).rejects.toThrow("MANUAL_PLAN_SCOPE_CHANGED");
  expect(count(g.sql)).toBe(1);
});

it("VN04 rebind never bypasses revocation, account switch or current participant validation", async () => {
  const f = await fixture(true),
    repo = f.repo(),
    target = await repo.createDraft(f.tripId);
  await vn04Accepted(f);
  await f.core.revoke(await f.core.captureContext(f.tripId), 2);
  await expect(repo.save(target, values(target.fields))).rejects.toThrow(
    "CORE_ACCESS_REVOKED",
  );
  expect(count(f.sql)).toBe(0);
  const g = await fixture(true),
    otherRepo = g.repo(),
    other = await otherRepo.createDraft(g.tripId);
  await vn04Accepted(g);
  g.switchAccount();
  await expect(otherRepo.save(other, values(other.fields))).rejects.toThrow(
    "Account changed",
  );
  expect(count(g.sql)).toBe(0);
  const h = await fixture(true),
    thirdRepo = h.repo(),
    third = await thirdRepo.createDraft(h.tripId);
  await vn04Accepted(h);
  await expect(
    thirdRepo.save(third, {
      ...values(third.fields),
      participation: {
        mode: "SELECTED_MEMBERS",
        people: [randomUUID()],
        selfPersonId: null,
      },
    }),
  ).rejects.toThrow("CROSS_TRIP_PERSON");
  expect(count(h.sql)).toBe(0);
});

it("VN04 retries the same rebound Create after SQL rollback with original Item/Operation and entered fields", async () => {
  const f = await fixture(true),
    repo = f.repo(),
    draft = await repo.createDraft(f.tripId);
  const input = {
    ...values(draft.fields),
    title: "Synthetic rebound retry",
    description: "Keep Unicode 林 é and original text",
    startDate: "2026-11-05",
    endDate: "2026-11-05",
    startTime: "10:15",
    endTime: "11:20",
    location: "Synthetic selected place",
  };
  const { after } = await vn04Accepted(f);
  expect(after.actor.canManageShared).toBe(false);
  const writes = vi.spyOn(f.coreDatabase, "runAsync");
  f.failNext(1);
  await expect(repo.save(draft, input)).rejects.toThrow("TEST_WRITE_FAILURE");
  const failedInsert = writes.mock.calls.find(([query]) =>
    query.startsWith("INSERT INTO trip_core_pending_intents"),
  )!;
  const operationId = failedInsert[3];
  const intent = JSON.parse(String(failedInsert[4]));
  expect(intent).toMatchObject({
    operationId,
    target: { kind: "ITEM", id: draft.itemId },
    admission: { mode: "MANUAL" },
  });
  expect(count(f.sql)).toBe(0);
  expect(await f.read(f.tripId)).toBeNull();
  const saved = await repo.save(draft, input);
  expect(saved).toMatchObject({
    itemId: draft.itemId,
    operationIds: [operationId],
    localStatus: "PENDING",
  });
  expect(await repo.save(draft, input)).toEqual(saved);
  const pending = await f.core.pending(await f.core.captureContext(f.tripId));
  expect(pending.map((entry) => entry.command)).toEqual([intent]);
  expect(count(f.sql)).toBe(1);
  const read = (await f.read(f.tripId))!;
  expect(read.items).toHaveLength(1);
  expect(read.items[0]).toMatchObject({
    itemId: draft.itemId,
    title: input.title,
    description: input.description,
    place: { authoredLabel: input.location },
    schedule: {
      start: { localDate: input.startDate, localTime: "10:15:00" },
      end: { localDate: input.endDate, localTime: "11:20:00" },
    },
  });
  const accepted = await f.core.readAcceptedSnapshotWithinTransaction(
    await f.core.captureContext(f.tripId),
  );
  expect(accepted?.actor.canManageShared).toBe(false);
  writes.mockRestore();
});

it("persists reviewed P1 Apple city through original SQLite Save and Day Reader into Header across reopen", async () => {
  const { dayHeaderDestinationRead, resolveDayHeaderDestination } =
    await import("@/features/day-feed/dayHeaderDestinationRead");
  const f = await fixture(false, true),
    repo = f.repo(),
    draft = await repo.createDraft(f.tripId);
  const address = "181 Westhaven Dr, Westhaven, Auckland 1011, New Zealand";
  const input = {
    ...values(draft.fields, "Harbour Walk QA"),
    startDate: "2026-11-05",
    endDate: "2026-11-05",
    location: address,
  };
  const selection = (itemId: string) => ({
    authority: "UNACCEPTED_PROVIDER_DRAFT" as const,
    binding: {
      tripId: f.tripId,
      itemId,
      location: address,
      accountGeneration: getAccountGeneration(),
      inputRevision: 1,
    },
    provider: "apple" as const,
    selectionSessionId: randomUUID(),
    selectionGeneration: 1,
    addressComponents: {
      locality: "Auckland",
      administrativeArea: "Auckland",
      country: "New Zealand",
      countryCode: "NZ",
    },
    point: { latitude: -36.836, longitude: 174.747 },
  });
  const reviewed = {
    intent: "ACCEPT_SELECTED_APPLE_PLACE_V1" as const,
    draft: selection(draft.itemId),
  };
  const saved = await repo.save(draft, input, reviewed);
  const replay = await repo.save(draft, input, reviewed);
  expect(replay).toEqual(saved);
  expect(saved.itemId).toBe(draft.itemId);
  const projected = (await f.read(f.tripId))!.items.find(
    (item) => item.itemId === draft.itemId,
  )!;
  expect(projected.place).toMatchObject({
    acceptedAddressLocality: "Auckland",
    acceptedAddressCountry: "New Zealand",
    spatialProvenanceRefs: {
      source: "MANUAL_USER_REVIEWED_APPLE_SELECTION_V1",
      acceptance: "USER_CONFIRMED_SAVE",
    },
  });
  const header = async (date: string) =>
    resolveDayHeaderDestination(
      dayHeaderDestinationRead(await f.days.trip(f.tripId))!,
      date,
    );
  expect(await header("2026-11-05")).toEqual({
    kind: "single",
    source: "activity",
    label: "Auckland",
  });
  expect((await header("2026-11-06")).kind).toBe("unresolved");
  const stays = createManualStayRepository(
      f.coreDatabase,
      f.identity,
      f.core,
      () => "2026-10-20T00:00:00.000Z",
    ),
    stay = await stays.createDraft(f.tripId);
  await stays.save(
    stay,
    {
      ...stay.fields,
      title: "Harbour Stay QA",
      startDate: "2026-11-06",
      endDate: "2026-11-08",
      location: address,
    },
    { intent: "ACCEPT_SELECTED_APPLE_PLACE_V1", draft: selection(stay.itemId) },
  );
  expect(await header("2026-11-06")).toEqual({
    kind: "single",
    source: "stay",
    label: "Auckland",
  });
  f.reopenDatabase();
  expect((await f.repo().read(f.tripId, draft.itemId)).fields).toMatchObject(input);
  expect(await header("2026-11-05")).toEqual({
    kind: "single",
    source: "activity",
    label: "Auckland",
  });
  expect(await header("2026-11-06")).toEqual({
    kind: "single",
    source: "stay",
    label: "Auckland",
  });
  const reopenedRepo = f.repo();
  const manual = await reopenedRepo.createDraft(f.tripId);
  await reopenedRepo.save(manual, {
    ...input,
    startDate: "2026-11-09",
    endDate: "2026-11-09",
  });
  expect((await header("2026-11-09")).kind).toBe("unresolved");
  // Re-selecting the identical address is an explicit new confirmation, not text inference.
  const legacyEdit = await reopenedRepo.read(f.tripId, manual.itemId);
  const repaired = await reopenedRepo.save(legacyEdit, legacyEdit.fields, {
    intent: "ACCEPT_SELECTED_APPLE_PLACE_V1",
    draft: selection(manual.itemId),
  });
  expect(repaired.itemId).toBe(manual.itemId);
  expect(await header("2026-11-09")).toEqual({
    kind: "single",
    source: "activity",
    label: "Auckland",
  });
  f.reopenDatabase();
  expect((await f.repo().read(f.tripId, manual.itemId)).fields.location).toBe(address);
  expect(await header("2026-11-09")).toEqual({
    kind: "single",
    source: "activity",
    label: "Auckland",
  });
  const untouched = await reopenedRepo.createDraft(f.tripId),
    pendingBefore = count(f.sql);
  const originalSelection = selection(untouched.itemId);
  for (const invalid of [
    { tripId: randomUUID() },
    { itemId: randomUUID() },
    { accountGeneration: getAccountGeneration() + 1 },
    { location: "Different location" },
  ]) {
    await expect(
      reopenedRepo.save(untouched, input, {
        intent: "ACCEPT_SELECTED_APPLE_PLACE_V1",
        draft: {
          ...originalSelection,
          binding: { ...originalSelection.binding, ...invalid },
        },
      }),
    ).rejects.toThrow("MANUAL_PLACE_DRAFT_BINDING");
    expect(count(f.sql)).toBe(pendingBefore);
  }
});

it("opens a same-Creator accepted P1 on a device without Create history and queues a normal revision-bound text edit", async () => {
  const f = await acceptedPlanFixture();
  forgetSyntheticItemHistory(f);
  const repo = f.repo(),
    draft = await repo.read(f.tripId, f.itemId, f.revision);
  await expect(repo.read(f.tripId, f.itemId, f.revision + 1)).rejects.toThrow(
    "MANUAL_PLAN_CONFLICT",
  );
  await repo.save(draft, { ...draft.fields, title: "Owner-authored correction" });
  const pending = await f.core.pending(await f.core.captureContext(f.tripId));
  expect(pending).toHaveLength(1);
  expect(pending[0].command).toMatchObject({
    command: "SET_ITEM_TEXT",
    admission: { mode: "MANUAL" },
    baseVector: [{ id: f.itemId, revision: f.revision }],
    payload: { title: "Owner-authored correction" },
  });
  expect(pending[0].command.payload).not.toHaveProperty("schedule");
  expect(pending[0].command.payload).not.toHaveProperty("place");
});

function forgetSyntheticItemHistory(f: Awaited<ReturnType<typeof acceptedPlanFixture>>) {
  // Only this synthetic fixture loses local command history, as on another device.
  const triggers = f.sql
    .prepare(
      "SELECT name,sql FROM sqlite_master WHERE type='trigger' AND tbl_name IN ('trip_core_pending_intents','trip_core_trip_core_command_receipts')",
    )
    .all() as { name: string; sql: string }[];
  for (const trigger of triggers) f.sql.exec(`DROP TRIGGER "${trigger.name}"`);
  f.sql
    .prepare(
      "DELETE FROM trip_core_trip_core_command_receipts WHERE account_id=? AND trip_id=?",
    )
    .run(f.originalAccount, f.tripId);
  f.sql
    .prepare("DELETE FROM trip_core_pending_intents WHERE account_id=? AND trip_id=?")
    .run(f.originalAccount, f.tripId);
  f.sql
    .prepare(
      "DELETE FROM sync_operations WHERE owner_user_id=? AND trip_id=? AND entity_id=?",
    )
    .run(f.originalAccount, f.tripId, f.itemId);
  for (const trigger of triggers) f.sql.exec(trigger.sql);
}

it.each([["P1", "TEXT"], ["P1", "TIME"], ["P6", "TEXT"], ["P6", "TIME"]] as const)(
  "fresh accepted %s retains Source temporal proof during %s edit",
  async (family, change) => {
    const f = await acceptedPlanFixture(false, false, family, false, true);
    forgetSyntheticItemHistory(f);
    const context = await f.core.captureContext(f.tripId);
    const before = (await f.core.combinedSnapshot(context))!.graph.itinerary_events.find(
      (i) => i.id === f.itemId,
    )!;
    const repo = family === "P1" ? f.repo()
      : (await import("./manualActivityRepository")).createManualActivityRepository(f.coreDatabase, f.identity, f.core),
      draft = await repo.read(f.tripId, f.itemId, f.revision);
    if (change === "TIME") {
      const queued = count(f.sql);
      await expect(
        repo.save(draft as never, { ...draft.fields, startDate: "2026-10-21" } as never),
      ).rejects.toThrow("MANUAL_PLAN_TEMPORAL_AUTHORITY_REQUIRED");
      expect(count(f.sql)).toBe(queued);
    } else {
      await repo.save(draft as never, { ...draft.fields, title: "Explicit text correction" } as never);
      const pending = await f.core.pending(context);
      expect(pending).toHaveLength(1);
      expect(pending[0].command.command).toBe("SET_ITEM_TEXT");
    }
    const after = (await f.core.combinedSnapshot(context))!.graph.itinerary_events.find(
      (i) => i.id === f.itemId,
    )!;
    const temporal = (row: typeof before) =>
      Object.fromEntries(
        Object.entries(row).filter(([key]) => /^(start_|end_|planned_)/.test(key)),
      );
    expect(temporal(after)).toEqual(temporal(before));
  },
);

async function importedP1ProofFixture(foreignOwner = false) {
  const f = await acceptedPlanFixture(foreignOwner);
  const row = f.sql
    .prepare(
      `SELECT i.operation_id,i.canonical_intent_text,i.intent_sha256,op.payload_json,r.body_json,r.receipt_sha256
    FROM trip_core_pending_intents i JOIN sync_operations op ON op.id=i.queue_operation_id
    JOIN trip_core_trip_core_command_receipts r ON r.operation_id=i.operation_id
    WHERE op.entity_id=? AND op.status='COMPLETED' AND i.state='APPLIED'`,
    )
    .get(f.itemId) as Record<string, string>;
  const { coreHashValue } = await import("@/domain/trip/tripCoreV2Read");
  const hash = async (bytes: Uint8Array) =>
    createHash("sha256").update(bytes).digest("hex");
  const command = JSON.parse(row.canonical_intent_text);
  command.admission = {
    mode: "IMPORT",
    sourceIntentId: null,
    policyVersion: null,
  };
  row.canonical_intent_text = row.payload_json = JSON.stringify(command);
  row.intent_sha256 = await coreHashValue("otr-trip-core-intent-v2", command, hash);
  const receipt = JSON.parse(row.body_json);
  receipt.intentSha256 = row.intent_sha256;
  const { receiptSha256: _previous, ...body } = receipt;
  row.receipt_sha256 = receipt.receiptSha256 = await coreHashValue(
    "otr-trip-core-receipt-v2",
    body,
    hash,
  );
  row.body_json = JSON.stringify(receipt);
  // Synthetic retained-record fixture: never rewrite real immutable history.
  const database: CoreDatabase = {
    ...f.coreDatabase,
    getAllAsync: async <T>(query: string, ...args: unknown[]) =>
      query.includes("SELECT i.operation_id,i.canonical_intent_text")
        ? ([row] as T[])
        : f.coreDatabase.getAllAsync<T>(query, ...(args as SQLiteBindValue[])),
  };
  return {
    ...f,
    row,
    importedRepo: createManualPlanRepository(database, f.identity, f.core),
  };
}
it("edits an own accepted IMPORT P1 through the original Manual repository without changing its Source proof", async () => {
  const f = await importedP1ProofFixture();
  const original = JSON.stringify(f.row);
  const draft = await f.importedRepo.read(f.tripId, f.itemId, f.revision);
  await f.importedRepo.save(draft, {
    ...draft.fields,
    title: "My corrected imported plan",
  });
  const commands = await f.core.pending(await f.core.captureContext(f.tripId));
  expect(commands).toHaveLength(1);
  expect(commands[0].command).toMatchObject({
    command: "SET_ITEM_TEXT",
    admission: { mode: "MANUAL", sourceIntentId: null },
    target: { id: f.itemId },
    baseVector: [{ id: f.itemId, revision: f.revision }],
  });
  expect(JSON.stringify(f.row)).toBe(original);
});
it("an IMPORT Create proof does not authorize editing another Creator's P1", async () => {
  const f = await importedP1ProofFixture(true);
  await expect(f.importedRepo.read(f.tripId, f.itemId, f.revision)).rejects.toThrow(
    "MANUAL_PLAN_UNAVAILABLE",
  );
});
it.each(["receipt_sha256", "intent_sha256", "payload_json"])(
  "rejects imported P1 with mismatched retained %s",
  async (field) => {
    const f = await importedP1ProofFixture();
    f.row[field] = field === "payload_json" ? "{}" : "0".repeat(64);
    await expect(f.importedRepo.read(f.tripId, f.itemId, f.revision)).rejects.toThrow();
  },
);
it("keeps Account and revision fences when accepting IMPORT P1 proof", async () => {
  const f = await importedP1ProofFixture();
  await expect(f.importedRepo.read(f.tripId, f.itemId, f.revision + 1)).rejects.toThrow(
    "MANUAL_PLAN_CONFLICT",
  );
  f.switchAccount();
  await expect(f.importedRepo.read(f.tripId, f.itemId, f.revision)).rejects.toThrow();
});

it("restores an adopted P1 draft in the normal target repository without enqueueing until Save", async () => {
  const f = await acceptedPlanFixture(false, false, "P1", true);
  const before = await f.coreDatabase.getFirstAsync("SELECT count(*) AS n FROM trip_core_pending_intents");
  const reserved = randomUUID();
  const ordinary = await f.repo().createDraft(f.tripId);
  const snapshot = {
    schemaId: "otr.auth.guest-p1-draft/1" as const, mode: "CREATE" as const,
    tripId: f.tripId, itemId: reserved, fields: { ...ordinary.fields, title: " Preserved draft " },
    initialFields: ordinary.fields, firstAttempt: null, placeSelection: null,
  };
  const slot = { adoptionId: randomUUID(), id: reserved, sha256: "d".repeat(64) };
  let dismissed = false;
  const readP1CreateWithinGate = vi.fn(async (_scope, _trip, selected: adoptedDrafts.AdoptedEditorDraftSlot) => {
    if (dismissed || selected.id !== slot.id) throw Error("ADOPTED_EDITOR_DRAFT_SLOT_CHANGED");
    return snapshot;
  });
  const port = vi.spyOn(adoptedDrafts, "openAdoptedEditorDraftRepository").mockResolvedValue({
    readP1CreateWithinGate, readP1EditWithinGate: vi.fn(), listEdits: vi.fn(), restoreTripEdit: vi.fn(), readTripEditWithinGate: vi.fn(), listP1Creates: vi.fn(), bindDuringInstall: vi.fn(), listTripCreates: vi.fn(),
    readTripCreate: vi.fn(), readTripCreateWithinGate: vi.fn(), dismiss: vi.fn(),
  });
  try {
    f.reopenDatabase();
    const repo = f.repo();
    await expect(repo.restoreAdoptedCreateDraft(f.tripId, { ...slot, id: randomUUID() }))
      .rejects.toThrow("ADOPTED_EDITOR_DRAFT_SLOT_CHANGED");
    const restored = await repo.restoreAdoptedCreateDraft(f.tripId, slot);
    expect(restored.itemId).toBe(reserved);
    expect(restored.fields).toEqual(snapshot.fields);
    expect(restored.initialFields).toEqual(snapshot.initialFields);
    expect(await f.coreDatabase.getFirstAsync("SELECT count(*) AS n FROM trip_core_pending_intents")).toEqual(before);
    dismissed = true;
    await expect(repo.save(restored, { ...snapshot.fields, startDate: "2026-12-30" }))
      .rejects.toThrow("ADOPTED_EDITOR_DRAFT_SLOT_CHANGED");
    expect(await f.coreDatabase.getFirstAsync("SELECT count(*) AS n FROM trip_core_pending_intents")).toEqual(before);
    dismissed = false;
    const saved = await repo.save(restored, { ...snapshot.fields, startDate: "2026-12-30" });
    expect(saved.itemId).toBe(reserved);
    await expect(repo.restoreAdoptedCreateDraft(f.tripId, slot)).rejects.toThrow("ITEM_EXISTS");
  } finally {
    port.mockRestore();
  }
});

it("restores only an adopted P1 edit whose entire baseline matches a current accepted Item", async () => {
  const f = await acceptedPlanFixture(false, false, "P1", true);
  const current = await f.repo().read(f.tripId, f.itemId, f.revision);
  const snapshot = {
    schemaId: "otr.auth.guest-p1-draft/1" as const, mode: "EDIT" as const,
    tripId: f.tripId, itemId: f.itemId, fields: { ...current.fields, title: " Preserved edit " },
    initialFields: current.fields, firstAttempt: null, placeSelection: null,
  };
  const slot = { adoptionId: randomUUID(), id: f.itemId, sha256: "e".repeat(64) };
  const readP1EditWithinGate = vi.fn().mockResolvedValue(snapshot);
  const port = vi.spyOn(adoptedDrafts, "openAdoptedEditorDraftRepository").mockResolvedValue({
    readP1EditWithinGate, readP1CreateWithinGate: vi.fn(), listEdits: vi.fn(), restoreTripEdit: vi.fn(), readTripEditWithinGate: vi.fn(),
    readTripCreate: vi.fn(), readTripCreateWithinGate: vi.fn(),
    listP1Creates: vi.fn(), bindDuringInstall: vi.fn(), listTripCreates: vi.fn(), dismiss: vi.fn(),
  });
  try {
    f.reopenDatabase();
    const repo = f.repo();
    readP1EditWithinGate.mockResolvedValueOnce({
      ...snapshot, initialFields: { ...snapshot.initialFields, description: "Older description" },
    });
    await expect(repo.restoreAdoptedEditDraft(f.tripId, f.itemId, slot)).rejects.toThrow("DRAFT_CONFLICT");
    readP1EditWithinGate.mockResolvedValueOnce({ ...snapshot, itemId: randomUUID() });
    await expect(repo.restoreAdoptedEditDraft(f.tripId, f.itemId, slot)).rejects.toThrow("DRAFT_CONFLICT");
    const restored = await repo.restoreAdoptedEditDraft(f.tripId, f.itemId, slot);
    expect(restored).toMatchObject({ mode: "EDIT", itemId: f.itemId, baseRevision: f.revision,
      initialFields: snapshot.initialFields, fields: snapshot.fields });
    const context = await f.core.captureContext(f.tripId);
    expect(await f.core.pending(context)).toEqual([]);
    const saved = await repo.save(restored, restored.fields);
    const [entry] = await f.core.pending(context);
    expect(saved.itemId).toBe(f.itemId);
    expect(entry.command).toMatchObject({
      command: "SET_ITEM_TEXT", baseVector: [{ id: f.itemId, revision: f.revision }],
      target: { id: f.itemId },
    });
    await expect(repo.restoreAdoptedEditDraft(f.tripId, f.itemId, slot)).rejects.toThrow("DRAFT_CONFLICT");
    f.switchAccount();
    await expect(repo.restoreAdoptedEditDraft(f.tripId, f.itemId, slot)).rejects.toThrow();
  } finally {
    port.mockRestore();
  }
});

it.each(["location", "entryLocation"] as const)(
  "reopens an accepted P6 after saving %s while its original edit is still pending",
  async (field) => {
    const f = await acceptedPlanFixture(false, false, "P6", true);
    forgetSyntheticItemHistory(f);
    const { createManualActivityRepository } = await import("./manualActivityRepository");
    const { createCoreP6DayFeedReader } = await import("./tripCoreV2P6DayFeedRepository");
    const { loadP6Detail } = await import("@/features/day-feed/p6DetailRead");
    const getRepo = () => createManualActivityRepository(f.coreDatabase, f.identity, f.core);
    const read = createTripDayFeedReader({
      account: f.identity,
      projection: async () => null,
      coreProjection: createCoreP6DayFeedReader(f.core),
      localManual: f.read,
      candidates: async () => [],
      services: async () => ({}),
    });
    const context = await f.core.captureContext(f.tripId);
    const load = () => loadP6Detail(
      { tripId: f.tripId, itemId: f.itemId, generation: context.generation },
      { read: read.trip, repository: async () => getRepo(), generation: getAccountGeneration },
    );
    const initial = (await load())!.editor!;
    expect(initial.draft.baseRevision).toBe(f.revision);
    const place = "Museum gate";
    const fields = initial.draft.fields;
    const edited = field === "location"
      ? { ...fields, location: place }
      : { ...fields, activityDetails: { ...fields.activityDetails, entryLocation: place } };
    const firstSave = await initial.repository.save(initial.draft, edited);
    f.reopenDatabase();

    const reopened = (await load())!;
    expect(reopened.presentation.pending).toBe(true);
    expect(reopened.editor?.draft).toMatchObject({
      itemId: f.itemId, baseRevision: f.revision + 1, fields: edited,
    });
    const second = reopened.editor!;
    const secondSave = await second.repository.save(second.draft, {
      ...second.draft.fields, title: "Activity updated again",
    });
    expect(secondSave.itemId).toBe(f.itemId);
    expect(secondSave.operationIds[0]).not.toBe(firstSave.operationIds[0]);
    expect(await f.core.pending(context)).toEqual(expect.arrayContaining([
      expect.objectContaining({ command: expect.objectContaining({
        operationId: firstSave.operationIds[0], command: field === "location" ? "SET_ITEM_PLACE" : "SET_ACTIVITY_DETAILS",
        baseVector: [{ kind: "ITEM", id: f.itemId, revision: f.revision }],
      }) }),
      expect.objectContaining({ command: expect.objectContaining({
        operationId: secondSave.operationIds[0], command: "SET_ITEM_TEXT",
        baseVector: [{ kind: "ITEM", id: f.itemId, revision: f.revision + 1 }],
      }) }),
    ]));
  },
);

it.each(["CONFLICT", "REVIEW"] as const)(
  "keeps an accepted P6 location editor closed while its original edit is %s",
  async (outcome) => {
    const f = await acceptedPlanFixture(false, false, "P6");
    forgetSyntheticItemHistory(f);
    const { createManualActivityRepository } = await import("./manualActivityRepository");
    const repo = createManualActivityRepository(f.coreDatabase, f.identity, f.core);
    const draft = await repo.read(f.tripId, f.itemId, f.revision);
    const { operationIds: [operationId] } = await repo.save(draft, {
      ...draft.fields, location: "Museum gate",
    });

    f.sql.prepare("UPDATE trip_core_pending_intents SET state=? WHERE operation_id=?")
      .run(outcome, operationId);

    await expect(repo.read(f.tripId, f.itemId)).rejects.toThrow("MANUAL_PLAN_UNAVAILABLE");
  },
);

it.each(["P1", "P3", "P4"] as const)("fresh accepted %s keeps successive same-item edits and the original UNKNOWN after SQLite reopen", async (family) => {
  const f = await acceptedPlanFixture(false, false, family, true);
  forgetSyntheticItemHistory(f);
  const makeRepo = () => family === "P3"
    ? createManualStayRepository(f.coreDatabase, f.identity, f.core)
    : family === "P4"
      ? createManualRentalRepository(f.coreDatabase, f.identity, f.core)
      : f.repo();
  const originalRepo = makeRepo();
  const draft = await originalRepo.read(f.tripId, f.itemId, f.revision);
  const { operationIds: [original] } = await originalRepo.save(draft, {
    ...draft.fields, title: "First local title",
  });
  f.sql.prepare(
    "UPDATE sync_operations SET status='RETRYABLE',failure_category='UNKNOWN',attempt_count=1 WHERE id=?",
  ).run(original);
  const retained = f.sql.prepare("SELECT * FROM sync_operations WHERE id=?").get(original);
  f.reopenDatabase();
  expect(f.sql.prepare("SELECT * FROM sync_operations WHERE id=?").get(original)).toEqual(retained);
  const row = f.sql.prepare("SELECT dependency_operation_id,status FROM sync_operations WHERE id=?");
  let parent = original;
  for (const title of ["Second local title", "Third local title"]) {
    const repo = makeRepo();
    const next = await repo.read(f.tripId, f.itemId);
    const { operationIds: [child] } = await repo.save(next, { ...next.fields, title });
    expect(row.get(child)).toMatchObject({
      dependency_operation_id: parent,
      status: "DEPENDENCY_BLOCKED",
    });
    parent = child;
  }
  expect((await makeRepo().read(f.tripId, f.itemId, f.revision + 3)).fields.title).toBe("Third local title");
});

it.each(["HEADER_THEN_NOTE", "MIXED_THEN_HEADER"] as const)(
  "keeps a P3 instruction and a separate pending Header save on their owning bases (%s)",
  async (sequence) => {
    const f = await acceptedPlanFixture(false, false, "P3", true);
    forgetSyntheticItemHistory(f);
    const repo = createManualStayRepository(f.coreDatabase, f.identity, f.core);
    const original = await repo.read(f.tripId, f.itemId, f.revision);
    const initial = await repo.save(original, { ...original.fields, title: "Pending Stay title",
      ...(sequence === "MIXED_THEN_HEADER" ? { checkInInstruction: "Use the keypad" } : {}) });
    const context = await f.core.captureContext(f.tripId);
    expect((await f.core.pending(context)).map((p) => p.command.command)).toEqual(
      sequence === "MIXED_THEN_HEADER" ? ["SET_ITEM_TEXT", "APPEND_INSTRUCTION"] : ["SET_ITEM_TEXT"],
    );
    const readQueue = () => initial.operationIds.map((id) =>
      f.sql.prepare("SELECT * FROM sync_operations WHERE id=?").get(id));
    const retained = readQueue();
    f.reopenDatabase();
    if (sequence === "MIXED_THEN_HEADER") {
      await expect(repo.read(f.tripId, f.itemId)).rejects.toThrow("MANUAL_STAY_INSTRUCTION_STALE");
    } else {
      const next = await repo.read(f.tripId, f.itemId, f.revision + 1);
      await expect(repo.save(next, { ...next.fields, checkInInstruction: "Use the keypad" }))
        .rejects.toThrow("MANUAL_STAY_INSTRUCTION_STALE");
    }
    expect(readQueue()).toEqual(retained);
    expect(await f.core.pending(context)).toHaveLength(initial.operationIds.length);
  },
);

it.each(["BEFORE_POST", "AFTER_POST"] as const)(
  "cold Core recovery preserves the original operation after interruption %s",
  async (phase) => {
    const f = await acceptedPlanFixture(false, false, "P1", true);
    const repo = f.repo();
    const draft = await repo.read(f.tripId, f.itemId, f.revision);
    const { operationIds: [id] } = await repo.save(draft, {
      ...draft.fields, title: "Retained during interruption",
    });
    const { createCoreV2SyncWorker } = await import("../sync/tripCoreV2SyncWorker");
    const { createSyncOperationRepository } = await import("../sync/syncOperationRepository");
    const { coreClosedCapabilities } = await import("@/domain/trip/tripCoreV2Commands");
    const hash = async (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
    const context = await f.core.captureContext(f.tripId);
    const target = { accountId: f.originalAccount, tripId: f.tripId, operationId: id };
    const makeQueue = (now: string) =>
      createSyncOperationRepository(f.coreDatabase, f.identity, () => now, target);
    const queue = makeQueue("2026-10-20T00:00:00.000Z");
    await f.core.resume(context, id);
    const [original] = await queue.listPending();
    expect(await queue.claim(id, original)).toBe(true);
    const digest = String(f.sql.prepare(
      "SELECT intent_sha256 FROM trip_core_pending_intents WHERE operation_id=?",
    ).get(id)?.intent_sha256);
    await expect(f.core.recordCoreDispatch(context, { ...original, claimOwner: "stale-claim" }, digest))
      .rejects.toThrow("CORE_DISPATCH_CLAIM_CHANGED");
    await expect(f.core.recordCoreDispatch(context, original, "0".repeat(64)))
      .rejects.toThrow("CORE_DISPATCH_CLAIM_CHANGED");
    const receipt = vi.fn(async () => null);
    const submit = vi.fn<import("../sync/tripCoreV2SyncWorker").CoreSyncTransport["submit"]>(
      async (_context, _command, beforeFirstFetch) => {
        await beforeFirstFetch?.(() => {});
        throw Error("Interrupted after request started");
      },
    );
    const capabilities = vi.fn(async () => ({
      ...coreClosedCapabilities,
      activationState: "ENABLED",
      enabledCommands: ["SET_ITEM_TEXT"],
      enabledFamilies: ["P1"],
      enabledAdmissionModes: ["MANUAL"],
    }));
    if (phase === "BEFORE_POST")
      capabilities.mockRejectedValueOnce(Error("Interrupted at capability read"));
    const makeWorker = () => createCoreV2SyncWorker(
      f.core, { receipt, submit, capabilities }, f.identity, hash,
    );
    await expect(makeWorker().push(original)).rejects.toThrow(
      phase === "AFTER_POST" ? "Interrupted after request started" : "Interrupted at capability read",
    );
    expect(submit).toHaveBeenCalledTimes(phase === "AFTER_POST" ? 1 : 0);
    const [intent] = await f.core.pending(context, id);
    expect(intent.state).toBe(phase === "AFTER_POST" ? "IN_FLIGHT" : "BLOCKED");
    // The process never settled its lease or observed a response.
    f.reopenDatabase();
    const resumedQueue = makeQueue("2026-10-20T00:06:00.000Z");
    await resumedQueue.recoverInterrupted();
    const [retained] = await resumedQueue.listPending();
    expect(retained).toMatchObject({ id, payloadJson: original.payloadJson });
    expect(await resumedQueue.claim(id, retained)).toBe(true);
    await expect(makeWorker().push(retained)).rejects.toThrow(
      phase === "AFTER_POST" ? "CORE_OUTCOME_UNKNOWN" : "Interrupted after request started",
    );
    expect(submit).toHaveBeenCalledOnce();
    expect(capabilities).toHaveBeenCalledTimes(phase === "AFTER_POST" ? 1 : 2);
    expect(receipt.mock.calls).toEqual([[context, id], [context, id]]);
  },
);

it.each([
  ["WHOLE_GROUP", "none"],
  ["SELECTED_MEMBERS", "none"],
  ["WHOLE_GROUP", "pending"],
  ["WHOLE_GROUP", "conflict"],
] as const)(
  "uses certified %s P1 participation before Ledger hydrates with Person state %s",
  async (mode, personState) => {
    const f = await acceptedPlanFixture(false, true, "P1", personState === "conflict");
    const scope = { accountId: f.originalAccount, newTripsFrom: "2026-10-19T00:00:00Z" };
    const context = await f.core.captureContext(f.tripId);
    const accepted = (await f.core.acceptedSnapshot(context))!;
    expect(accepted.participatingPersonIds).toContain(f.personId);
    const roster = createTripPersonRepository(f.coreDatabase, f.identity);
    const { createTripPersonCloudCreateRepository } =
      await import("./tripPersonCloudCreateRepository");
    const pendingPerson = personState !== "none"
      ? await createTripPersonCloudCreateRepository(f.coreDatabase, f.identity).createAuthored({
          tripId: f.tripId,
          operationId: randomUUID(),
          personId: randomUUID(),
          displayName: "Pending traveller",
          dataOwnership: "CLOUD_SHARED_AUTHORED",
        })
      : null;
    if (pendingPerson) {
      f.sql.prepare("UPDATE sync_operations SET next_attempt_at=? WHERE id=?")
        .run("2026-10-20T01:00:00Z", pendingPerson.operationId);
    }
    if (pendingPerson && personState === "conflict") {
      f.sql.prepare("UPDATE sync_operations SET status='CONFLICT' WHERE id=?").run(pendingPerson.operationId);
      f.reopenDatabase();
    }
    f.sql.prepare("UPDATE sync_operations SET status='COMPLETED' WHERE trip_id=? AND operation_type='CREATE_TRIP'")
      .run(f.tripId);
    f.sql.prepare("DELETE FROM ledger_actor_context WHERE journey_id=? AND user_id=?")
      .run(f.tripId, f.originalAccount);
    expect(await roster.listTripPersons(f.tripId)).toEqual([]);
    expect(await roster.listLocalPendingPersonIds(f.tripId))
      .toEqual(pendingPerson ? [pendingPerson.personId] : []);
    const repo = f.repo(), draft = await repo.createDraft(f.tripId);
    expect(draft.participantOptions.some(({ personId }) => personId === f.personId)).toBe(true);
    const saved = await repo.save(draft, {
      ...values(draft.fields),
      participation: {
        mode, people: mode === "SELECTED_MEMBERS" ? [f.personId!] : [], selfPersonId: null,
      },
    });
    expect(saved.operationIds).toHaveLength(1);
    expect((await f.core.pending(context, saved.operationIds[0]))[0].command).toMatchObject({
      command: "CREATE_ITEM",
      target: { id: saved.itemId },
      payload: { participation: { mode } },
    });
    expect((await f.read(f.tripId))?.items.find(({ itemId }) => itemId === saved.itemId))
      .toMatchObject({ localState: "PENDING" });
    const { getNormalTripQueueActivity } = await import("../sync/tripNormalQueueActivity");
    expect((await getNormalTripQueueActivity(f.coreDatabase, scope, Date.parse("2026-10-20T00:00:01Z"))).actionableNow)
      .toBe(personState === "pending" ? 0 : 1);

    const { createNormalTripSyncWake } = await import("../sync/tripNormalSync");
    const { manualP1ParticipantsReady } = await import("../sync/p1SharedParticipantQualification");
    const runP1 = vi.fn(), runPerson = vi.fn();
    const personStateBeforeWake = pendingPerson
      ? f.sql.prepare("SELECT status,payload_json,attempt_count FROM sync_operations WHERE id=?").get(pendingPerson.operationId)
      : null;
    await createNormalTripSyncWake({
      database: f.coreDatabase,
      account: f.identity,
      enabled: () => true,
      deferred: { materializeDeferredMetadata: async () => 0 },
      recoverP1Readback: async () => {},
      recoverTripReadback: async () => {},
      runCreate: async () => {},
      runMetadata: async () => {},
      runPerson,
      runP1,
      isManualItem: async () => false,
      participantsReady: (_tripId, command) => manualP1ParticipantsReady(
        command,
        f.originalAccount,
        roster,
        () => f.core.acceptedSnapshot(context),
      ),
    }, scope)("AUTHENTICATED_ONLINE");
    if (personState === "conflict" && pendingPerson) {
      expect(runPerson).not.toHaveBeenCalled();
      expect(
        f.sql.prepare("SELECT status,payload_json,attempt_count FROM sync_operations WHERE id=?").get(pendingPerson.operationId),
      ).toEqual(personStateBeforeWake);
    }
    if (personState === "pending") expect(runP1).not.toHaveBeenCalled();
    else expect(runP1).toHaveBeenCalledExactlyOnceWith({
      accountId: f.originalAccount,
      tripId: f.tripId,
      operationId: saved.operationIds[0],
    });
  },
);

it.each(["token failure before fetch", "expired un-reclaimed lease"] as const)(
  "keeps the original Core operation unsent on %s",
  async (failure) => {
    const f = await acceptedPlanFixture(false, false, "P1", true);
    const repo = f.repo();
    const draft = await repo.read(f.tripId, f.itemId, f.revision);
    const { operationIds: [id] } = await repo.save(draft, { ...draft.fields, title: "Original unsent title" });
    const { createCoreV2SyncWorker } = await import("../sync/tripCoreV2SyncWorker");
    const { createSyncOperationRepository } = await import("../sync/syncOperationRepository");
    const { createCoreV2Transport } = await import("../api/tripCoreV2Transport");
    const { coreClosedCapabilities } = await import("@/domain/trip/tripCoreV2Commands");
    const hash = async (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
    const context = await f.core.captureContext(f.tripId);
    const target = { accountId: f.originalAccount, tripId: f.tripId, operationId: id };
    const makeQueue = (now: string) => createSyncOperationRepository(f.coreDatabase, f.identity, () => now, target);
    const queue = makeQueue("2026-10-20T00:00:00.000Z");
    await f.core.resume(context, id);
    const [original] = await queue.listPending();
    expect(await queue.claim(id, original)).toBe(true);
    const intent = () => f.sql.prepare("SELECT state FROM trip_core_pending_intents WHERE operation_id=?").get(id)?.state;
    if (failure === "expired un-reclaimed lease") {
      f.sql.prepare("UPDATE sync_operations SET lease_expires_at=? WHERE id=?").run("2000-01-01T00:00:00.000Z", id);
      const digest = String(f.sql.prepare("SELECT intent_sha256 FROM trip_core_pending_intents WHERE operation_id=?").get(id)?.intent_sha256);
      await expect(f.core.recordCoreDispatch(context, original, digest)).rejects.toThrow("CORE_DISPATCH_CLAIM_CHANGED");
      expect(intent()).toBe("BLOCKED");
      return;
    }
    const fetchImplementation = vi.fn<typeof fetch>().mockRejectedValue(Error("Synthetic interruption after fetch"));
    const tokenProvider = vi.fn(async () => ({ token: "synthetic", userId: f.originalAccount }));
    tokenProvider.mockRejectedValueOnce(Error("Synthetic session refresh failed before fetch"));
    const transport = createCoreV2Transport(f.identity, hash, { baseUrl: "https://unit.invalid", fetchImplementation }, tokenProvider);
    const receipt = vi.fn(async () => null);
    const capabilities = vi.fn(async () => ({
      ...coreClosedCapabilities, activationState: "ENABLED",
      enabledCommands: ["SET_ITEM_TEXT"], enabledFamilies: ["P1"], enabledAdmissionModes: ["MANUAL"],
    }));
    const makeWorker = () => createCoreV2SyncWorker(f.core, { ...transport, receipt, capabilities }, f.identity, hash);
    await expect(makeWorker().push(original)).rejects.toThrow();
    expect(tokenProvider).toHaveBeenCalledOnce();
    expect(fetchImplementation).not.toHaveBeenCalled();
    expect(intent()).toBe("BLOCKED");
    f.reopenDatabase();
    const recovered = makeQueue("2026-10-20T00:06:00.000Z");
    await recovered.recoverInterrupted();
    const [same] = await recovered.listPending();
    expect(await recovered.claim(id, same)).toBe(true);
    await expect(makeWorker().push(same)).rejects.toThrow();
    expect(fetchImplementation).toHaveBeenCalledOnce();
    expect(intent()).toBe("IN_FLIGHT");
    expect(same.payloadJson).toBe(original.payloadJson);
    expect(receipt.mock.calls).toEqual([[context, id], [context, id]]);
  },
);

it.each(["TYPED_BOTH", "GENERIC_FIRST", "GENERIC_SECOND"] as const)(
  "Core admits an original retry only for definitive auth rejections: %s",
  async (scenario) => {
    const f = await acceptedPlanFixture(false, false, "P1", true);
    const repo = f.repo();
    const draft = await repo.read(f.tripId, f.itemId, f.revision);
    const { operationIds: [id] } = await repo.save(draft, { ...draft.fields, title: "Original rejected title" });
    const { createCoreV2SyncWorker } = await import("../sync/tripCoreV2SyncWorker");
    const { createSyncOperationRepository } = await import("../sync/syncOperationRepository");
    const { createCoreV2Transport } = await import("../api/tripCoreV2Transport");
    const { coreClosedCapabilities } = await import("@/domain/trip/tripCoreV2Commands");
    const { createDevBackendHandler } = await import("../../../backend/src/app");
    const hash = async (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
    const context = await f.core.captureContext(f.tripId);
    const target = { accountId: f.originalAccount, tripId: f.tripId, operationId: id };
    const makeQueue = (now: string) => createSyncOperationRepository(f.coreDatabase, f.identity, () => now, target);
    const queue = makeQueue("2026-10-20T00:00:00.000Z");
    await f.core.resume(context, id);
    const [operation] = await queue.listPending();
    expect(await queue.claim(id, operation)).toBe(true);

    const enteredCore = vi.fn();
    const commit = vi.fn(async () => randomUUID());
    const readOperation = vi.fn(async () => null);
    const gate = vi.fn(async (token: string) =>
      token === "valid" ? { id: f.originalAccount, accountClass: "NORMAL_ACCOUNT" } : null);
    const handler = createDevBackendHandler({
      gateway: { validateAccessToken: gate, canReadTrip: async () => true } as never,
      coreConnection: {
        hash,
        commands: {
          async withLockedCommand(scope, work) {
            enteredCore(scope);
            return work({
              actor: f.acceptedActor,
              readReceipt: readOperation,
              hasLegacyOperation: async () => false,
              canReadReceipt: async () => true,
              enabledCommands: async () => ["SET_ITEM_TEXT"],
              readLockedGraph: async () => f.acceptedGraph,
              verifyAdmission: async () => {},
              lifecycleGraphHash: async () => undefined,
              commit,
            });
          },
        },
        readOperation,
      },
    });
    const responses: { method: string; status: number; code?: string }[] = [];
    const posts: string[] = [];
    const fetchImplementation = vi.fn<typeof fetch>(async (input, init) => {
      const request = new Request(input, init);
      if (request.method === "POST") posts.push(await request.clone().text());
      const generic = request.method === "POST" &&
        ((scenario === "GENERIC_FIRST" && posts.length === 1) ||
          (scenario === "GENERIC_SECOND" && posts.length === 2));
      const response = generic
        ? Response.json(scenario === "GENERIC_SECOND" ? { error: { code: "INVALID_SESSION" } } : {}, { status: 401 })
        : await handler(request);
      responses.push({ method: request.method, status: response.status, code: (await response.clone().json()).error?.code });
      return response;
    });
    const tokenProvider = vi.fn(async () => ({ token: "valid", userId: f.originalAccount }))
      .mockResolvedValueOnce({ token: "valid", userId: f.originalAccount })
      .mockResolvedValueOnce({ token: "expired-original", userId: f.originalAccount })
      .mockResolvedValueOnce({ token: "expired-refresh", userId: f.originalAccount });
    const transport = createCoreV2Transport(f.identity, hash, { baseUrl: "https://unit.invalid", fetchImplementation }, tokenProvider);
    const capabilities = async () => ({
      ...coreClosedCapabilities, activationState: "ENABLED",
      enabledCommands: ["SET_ITEM_TEXT"], enabledFamilies: ["P1"], enabledAdmissionModes: ["MANUAL"],
    });
    const makeWorker = () => createCoreV2SyncWorker(f.core, { ...transport, capabilities }, f.identity, hash);
    await expect(makeWorker().push(operation)).rejects.toMatchObject({ status: 401 });
    expect(responses.map(({ method, status, code }) => [method, status, code])).toEqual([
      ["GET", 404, "NOT_VISIBLE"],
      ["POST", 401, scenario === "GENERIC_FIRST" ? undefined : "INVALID_SESSION"],
      ...(scenario === "GENERIC_FIRST"
        ? []
        : [["POST", 401, "INVALID_SESSION"]]),
    ]);
    expect(enteredCore).not.toHaveBeenCalled();
    expect(f.sql.prepare("SELECT state FROM trip_core_pending_intents WHERE operation_id=?").get(id))
      .toEqual({ state: scenario === "TYPED_BOTH" ? "BLOCKED" : "IN_FLIGHT" });
    f.reopenDatabase();
    const resumedQueue = makeQueue("2026-10-20T00:06:00.000Z");
    await resumedQueue.recoverInterrupted();
    const [retained] = await resumedQueue.listPending();
    expect(retained).toMatchObject({ id, payloadJson: operation.payloadJson });
    expect(await resumedQueue.claim(id, retained)).toBe(true);
    // Restore only the original authorized test session.
    tokenProvider.mockReset().mockResolvedValue({ token: "valid", userId: f.originalAccount });
    if (scenario === "TYPED_BOTH") {
      await makeWorker().push(retained);
      expect(enteredCore).toHaveBeenCalledOnce();
      expect(commit).toHaveBeenCalledOnce();
      const [accepted] = await f.core.pending(context, id);
      expect(accepted.state).toBe("APPLIED");
      expect(posts).toHaveLength(3);
    } else {
      await expect(makeWorker().push(retained)).rejects.toThrow("CORE_OUTCOME_UNKNOWN");
      expect(enteredCore).not.toHaveBeenCalled();
      expect(posts).toHaveLength(scenario === "GENERIC_FIRST" ? 1 : 2);
    }
    expect(posts.every((body) => body === posts[0])).toBe(true);
  },
);

it.each(["text", "attachment", "attachment with unused base"] as const)("checks a fresh accepted Stay after a receipted %s conflict without resending the losing operation", async (conflictKind) => {
  const f = await acceptedPlanFixture(false, false, "P3", true);
  forgetSyntheticItemHistory(f);
  const repo = createManualStayRepository(f.coreDatabase, f.identity, f.core);
  const context = await f.core.captureContext(f.tripId);
  const { executeCoreCommandV2 } = await import("../../../backend/src/tripCoreV2Commands");
  const { buildCoreActorCollection } = await import("../../../backend/src/tripCoreV2Collection");
  const hash = async (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
  let graph = f.acceptedGraph;
  const commandBase = {
    contractVersion: 2,
    intentVersion: 2,
    tripId: f.tripId,
    admission: { mode: "MANUAL", sourceIntentId: null, policyVersion: null },
  } as const;
  const execute = (command: unknown) => executeCoreCommandV2({
    withLockedCommand: async (_scope, work) => work({
      actor: f.acceptedActor,
      readReceipt: async () => null,
      hasLegacyOperation: async () => false,
      canReadReceipt: async () => true,
      enabledCommands: async () => ["SET_ITEM_TEXT", "CREATE_DOCUMENT_METADATA", "RECONCILE_ITEM_DOCUMENTS"],
      readLockedGraph: async () => graph,
      verifyAdmission: async () => {},
      lifecycleGraphHash: async () => undefined,
      commit: async (mutation) => {
        if (mutation) graph = mutation.graph;
        return randomUUID();
      },
    }),
  }, f.originalAccount, f.tripId, command, hash);
  const publish = async (revision: number) => {
    const collection = await buildCoreActorCollection(
      graph,
      f.acceptedActor,
      {
        epoch: f.acceptedEpoch,
        revision,
        accessRevision: 1,
        generatedAt: "2026-10-20T00:00:00.000Z",
      },
      [{ person_id: f.acceptedActor.personId!, account_id: f.originalAccount, active: true, participating: true, revision: 1 }],
      hash,
    );
    await f.core.refresh(context, { collection: async () => collection });
  };
  let scopeRevision = f.revision;
  const withUnusedBase = conflictKind === "attachment with unused base";
  if (conflictKind !== "text") {
    const documentId = randomUUID();
    const documentIds = withUnusedBase ? [documentId, randomUUID()].sort() : [documentId];
    for (const [index, id] of documentIds.entries()) {
      await execute({
        ...commandBase,
        operationId: randomUUID(),
        command: "CREATE_DOCUMENT_METADATA",
        target: { kind: "DOCUMENT", id },
        baseVector: [{ kind: "DOCUMENT", id, revision: null }],
        payload: { title: "Retained QA original", media_type: "application/pdf", sha256: String(index).repeat(64), byte_size: 16 },
      });
    }
    await publish(++scopeRevision);
    await f.core.enqueue(context, {
      ...commandBase,
      operationId: randomUUID(),
      command: "RECONCILE_ITEM_DOCUMENTS",
      target: { kind: "ITEM", id: f.itemId },
      baseVector: [
        ...documentIds.map((id) => ({ kind: "DOCUMENT", id, revision: 1 })),
        { kind: "ITEM", id: f.itemId, revision: f.revision },
      ],
      payload: { add: [documentId], remove: [] },
    });
  } else {
    const draft = await repo.read(f.tripId, f.itemId, f.revision);
    await repo.save(draft, { ...draft.fields, title: "Losing device" });
  }
  const [{ command: losing }] = await f.core.pending(context);
  const loserId = losing.operationId;
  await execute({
    ...commandBase,
    operationId: randomUUID(),
    command: "SET_ITEM_TEXT",
    target: { kind: "ITEM", id: f.itemId },
    baseVector: [{ kind: "ITEM", id: f.itemId, revision: f.revision }],
    payload: { title: "Winning device" },
  });
  const result = await execute(losing);
  if (result.projection !== "FULL") throw Error("TEST_RECEIPT");
  expect(result.receipt).toMatchObject({ operationId: loserId, outcome: "CONFLICT", errorCode: "REVISION_CONFLICT" });
  expect(result.receipt.targetVector).toHaveLength(losing.baseVector.length);
  await f.core.applyReceipt(context, result.receipt);
  await expect(repo.read(f.tripId, f.itemId)).rejects.toThrow("MANUAL_PLAN_UNAVAILABLE");
  await publish(++scopeRevision);
  const retained = f.sql.prepare("SELECT * FROM sync_operations WHERE id=?").get(loserId);
  f.reopenDatabase();
  if (withUnusedBase) {
    await expect(repo.read(f.tripId, f.itemId, f.revision + 1)).rejects.toThrow("MANUAL_PLAN_UNAVAILABLE");
    expect(f.sql.prepare("SELECT * FROM sync_operations WHERE id=?").get(loserId)).toEqual(retained);
    expect(await f.core.retainedReceipt(context, losing)).toEqual(result.receipt);
    return;
  }
  const latest = await repo.read(f.tripId, f.itemId, f.revision + 1);
  expect(latest.fields.title).toBe("Winning device");
  const { operationIds: [freshId] } = await repo.save(latest, { ...latest.fields, title: "New deliberate edit" });
  expect(freshId).not.toBe(loserId);
  expect(f.sql.prepare("SELECT * FROM sync_operations WHERE id=?").get(loserId)).toEqual(retained);
  expect(await f.core.retainedReceipt(context, losing)).toEqual(result.receipt);
  expect((await f.core.pending(context, freshId)).find((entry) => entry.command.operationId === freshId))
    .toMatchObject({ dependency_operation_id: null, command: { baseVector: [{ kind: "ITEM", id: f.itemId, revision: f.revision + 1 }] } });
});

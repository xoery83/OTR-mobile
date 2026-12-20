import { createHash, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, it, vi } from "vitest";
import { corePlaceSchema } from "@/domain/trip/tripCoreV2";
import { coreDateBoundary } from "@/domain/trip/tripCoreV2Temporal";
import { migrations } from "../db/migrations";
import { serializeDatabaseTransactions } from "../db/databaseConnection";
import { advanceAccountGeneration } from "../auth/accountGeneration";
import { createTripCoreV2Repository, type CoreDatabase } from "./tripCoreV2Repository";
import { createTripRepository } from "./tripRepository";
import { createTripLocalManualReader } from "./tripLocalManualReadRepository";
import { createTripDayFeedReader } from "./tripDayFeedRepository";
import {
  createManualTransportRepository,
  type ManualTransportFields,
} from "./manualTransportRepository";
vi.mock("../auth/authRepository", () => ({ requireActiveUserId: vi.fn() }));
vi.mock("../db/database", () => ({ readInitializedDatabase: vi.fn() }));
vi.mock("../files/tripPhotoFileStore", () => ({
  retainTripPhoto: vi.fn(),
  resolveRetainedTripPhoto: vi.fn(),
  probeRetainedTripPhotoIdentity: vi.fn(),
  discardRetainedTripPhoto: vi.fn(),
}));
const opened: DatabaseSync[] = [];
afterEach(() => opened.splice(0).forEach((s) => s.close()));
async function fixture(
  structured = false,
  originalAccount = randomUUID(),
  createLocalTrip = true,
) {
  const sql = new DatabaseSync(":memory:");
  opened.push(sql);
  sql.exec("PRAGMA foreign_keys=ON");
  for (const m of migrations) sql.exec(m.sql);
  let accountId = originalAccount,
    failAt = 0,
    inserts = 0,
    aba = false;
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
  if (createLocalTrip) {
    await trips.createTrip({
      tripId,
      operationId: randomUUID(),
      name: "Winter trip",
      ...(structured ? { syncFormatVersion: 2 as const, destinations: [] } : {}),
      destination: null,
      startDate: "2026-12-30",
      endDate: "2027-04-28",
    });
  }
  const repo = () => createManualTransportRepository(database, identity, core, clock);
  const read = createTripLocalManualReader(database, identity, core);
  const days = createTripDayFeedReader({
    account: identity,
    localManual: read,
    projection: async () => null,
    candidates: async () => [],
    services: async () => ({}),
  });
  return {
    sql,
    coreDatabase: database,
    identity,
    core,
    trips,
    tripId,
    repo,
    read,
    days,
    originalAccount,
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
const inputFor = (fields: ManualTransportFields): ManualTransportFields => ({
  ...fields,
  title: "Nelson regional train",
  transportType: "TRAIN",
  departureDate: "2026-10-20",
  departureLocation: "Nelson station",
  departureTime: null,
  arrivalDate: null,
  arrivalTime: null,
  arrivalLocation: null,
  description: "Bring bags",
});
it.each(["CREATE", "EDIT"] as const)(
  "keeps a P5 %s draft when another Item changes",
  async (mode) => {
    const f = await fixture(), repo = f.repo();
    const first = await repo.createDraft(f.tripId);
    await repo.save(first, inputFor(first.fields));
    const draft = mode === "CREATE"
      ? await repo.createDraft(f.tripId)
      : await repo.read(f.tripId, first.itemId);
    const other = await repo.createDraft(f.tripId);
    await repo.save(other, { ...inputFor(other.fields), title: "Independent train" });
    const fields = { ...inputFor(draft.fields), title: "Retained transport draft" };
    const saved = await repo.save(draft, fields);
    expect(saved.itemId).toBe(draft.itemId);
    expect((await f.repo().read(f.tripId, draft.itemId)).fields.title).toBe(fields.title);
    expect(await repo.save(draft, fields)).toEqual(saved);
  },
);
const count = (sql: DatabaseSync) =>
  sql.prepare("SELECT COUNT(*) n FROM trip_core_pending_intents").get()!.n;
it("creates true departure-only NTC Segment, cold reads Notes, and never fills arrival or unknown operator", async () => {
  const f = await fixture(),
    repo = f.repo(),
    d = await repo.createDraft(f.tripId),
    input = inputFor(d.fields);
  const result = await repo.save(d, input);
  expect(result.operationIds).toHaveLength(1);
  expect(result.localStatus).toBe("PENDING");
  expect((await f.repo().read(f.tripId, d.itemId)).fields).toEqual(input);
  const local = (await f.read(f.tripId))!,
    item = local.items[0];
  expect(item).toMatchObject({
    itemId: d.itemId,
    family: "P5",
    title: input.title,
    description: input.description,
    localState: "PENDING",
  });
  expect(item.schedule).toMatchObject({
    shape: "TRANSPORT",
    origin: { time: { localDate: input.departureDate } },
    destination: { time: { comparable: false } },
  });
  const schedule = item.schedule as { destination: { time: Record<string, unknown> } };
  expect(schedule.destination.time).not.toHaveProperty("localDate");
  expect(schedule.destination.time).not.toHaveProperty("localTime");
  expect(
    local.rows(input.departureDate).map((r) => [r.itemRef, r.rowKey.projectionRole]),
  ).toEqual([[d.itemId, "ORIGIN"]]);
  expect(local.rows("2026-10-21")).toEqual([]);
  expect(item.bookingSummaries).toEqual([]);
  expect(item.entitlementSummaries).toEqual([]);
  const command = JSON.parse(
    String(
      f.sql.prepare("SELECT canonical_intent_text FROM trip_core_pending_intents").get()!
        .canonical_intent_text,
    ),
  );
  expect(command.payload.endpoints.destination.time).toMatchObject({
    local_date: null,
    local_time: null,
    instant: null,
    zone_id: null,
  });
  expect(command.payload.service).toMatchObject({
    operator_issuer: null,
    operator_value: null,
    operator_literal: null,
    service_number: null,
    service_literal: null,
  });
  expect((await f.days.trip(f.tripId)).localManual?.items[0].itemId).toBe(d.itemId);
  expect(
    f.sql.prepare("SELECT COUNT(*) n FROM trip_core_read_certificates").get()!.n,
  ).toBe(0);
});
it("performs ordered same-ID text/endpoints/participation transaction and exact retry with retained service identity", async () => {
  const f = await fixture(),
    repo = f.repo(),
    d = await repo.createDraft(f.tripId);
  await repo.save(d, inputFor(d.fields));
  const edit = await repo.read(f.tripId, d.itemId),
    self = edit.participantOptions[0].personId;
  const fields: ManualTransportFields = {
    ...edit.fields,
    title: "Ferry connection",
    transportType: "FERRY",
    departureTime: "11:30",
    arrivalDate: "2026-10-21",
    arrivalTime: "09:00",
    arrivalLocation: "Ferry terminal",
    participation: { mode: "SELECTED_MEMBERS", people: [self], selfPersonId: null },
  };
  const before = (await f.read(f.tripId))!.items[0].details.service;
  const saved = await repo.save(edit, fields);
  expect(saved.operationIds).toHaveLength(3);
  expect(await repo.save(edit, fields)).toEqual(saved);
  expect(count(f.sql)).toBe(4);
  expect((await f.repo().read(f.tripId, d.itemId)).fields).toEqual(fields);
  expect((await f.read(f.tripId))!.items[0].details.service).toMatchObject({
    ...(before as Record<string, unknown>),
    transportSubtype: "FERRY",
  });
  expect(
    f.sql
      .prepare(
        "SELECT canonical_intent_text FROM trip_core_pending_intents ORDER BY created_at,operation_id",
      )
      .all()
      .map((r) => JSON.parse(String(r.canonical_intent_text)).command),
  ).toEqual([
    "CREATE_ITEM",
    "SET_ITEM_TEXT",
    "SET_TRANSPORT_DETAILS",
    "SET_ITEM_PARTICIPATION",
  ]);
  expect((await f.read(f.tripId))!.rows("2026-10-21")[0]).toMatchObject({
    itemRef: d.itemId,
    rowKey: { projectionRole: "DESTINATION" },
  });
  await expect(repo.save(edit, { ...fields, title: "Different retry" })).rejects.toThrow(
    "DRAFT_FROZEN",
  );
});
it("late third write failure rolls back intents/queue/field changes, then retries exact frozen IDs", async () => {
  const f = await fixture(),
    repo = f.repo(),
    d = await repo.createDraft(f.tripId);
  await repo.save(d, inputFor(d.fields));
  const edit = await repo.read(f.tripId, d.itemId),
    before = f.sql.prepare("SELECT * FROM sync_operations ORDER BY id").all();
  const fields: ManualTransportFields = {
    ...edit.fields,
    title: "New title",
    departureLocation: "New station",
    participation: {
      mode: "SELECTED_MEMBERS",
      people: [edit.participantOptions[0].personId],
      selfPersonId: null,
    },
  };
  f.failNext(3);
  await expect(repo.save(edit, fields)).rejects.toThrow("TEST_WRITE_FAILURE");
  expect(count(f.sql)).toBe(1);
  expect(f.sql.prepare("SELECT * FROM sync_operations ORDER BY id").all()).toEqual(
    before,
  );
  expect((await f.repo().read(f.tripId, d.itemId)).fields).toEqual(edit.fields);
  f.failNext(0);
  const saved = await repo.save(edit, fields);
  expect(saved.operationIds).toHaveLength(3);
  expect(await repo.save(edit, fields)).toEqual(saved);
  expect(count(f.sql)).toBe(4);
});
it("validates required departure fields and existing six types while retaining independent partial arrival/NTC", async () => {
  const f = await fixture(),
    repo = f.repo(),
    d = await repo.createDraft(f.tripId),
    input = inputFor(d.fields);
  for (const invalid of [
    { title: "" },
    { departureDate: "" },
    { departureDate: "2026-02-30" },
    { departureLocation: " " },
    { departureTime: "25:00" },
    { arrivalDate: "2026-02-30" },
    { transportType: "CUSTOM" },
  ])
    await expect(
      repo.save(d, { ...input, ...invalid } as ManualTransportFields),
    ).rejects.toThrow();
  expect(count(f.sql)).toBe(0);
  await repo.save(d, {
    ...input,
    arrivalDate: null,
    arrivalTime: "09:00",
    arrivalLocation: "Unscheduled destination",
  });
  const cold = await f.repo().read(f.tripId, d.itemId);
  expect(cold.fields).toMatchObject({ arrivalDate: null, arrivalTime: "09:00" });
  expect(
    (await f.read(f.tripId))!
      .rows(input.departureDate)
      .map((r) => r.rowKey.projectionRole),
  ).toEqual(["ORIGIN"]);
});
it("same named/time segments have distinct Item/service keys and no inferred Ticket or Booking", async () => {
  const f = await fixture(),
    repo = f.repo(),
    a = await repo.createDraft(f.tripId);
  await repo.save(a, inputFor(a.fields));
  const b = await repo.createDraft(f.tripId);
  await repo.save(b, inputFor(b.fields));
  const local = (await f.read(f.tripId))!;
  expect(new Set(local.items.map((i) => i.itemId)).size).toBe(2);
  const keys = local.items.map(
    (i) => (i.details.service as Record<string, unknown>).serviceKey,
  );
  expect(new Set(keys).size).toBe(2);
  expect(keys.every((key) => typeof key === "string" && /^[0-9a-f]{32}$/.test(key))).toBe(
    true,
  );
  expect(
    local.items.every(
      (i) =>
        i.bookingSummaries.length === 0 &&
        i.entitlementSummaries.length === 0 &&
        i.documentSummaries.length === 0,
    ),
  ).toBe(true);
});
it("preserves service fields, endpoint seconds/full spatial data and annotations/operational facts across edits", async () => {
  const f = await fixture(),
    repo = f.repo(),
    d = await repo.createDraft(f.tripId),
    input = {
      ...inputFor(d.fields),
      departureTime: "09:00",
      arrivalDate: "2026-10-21",
      arrivalTime: "10:00",
      arrivalLocation: "City terminal",
    };
  await repo.save(d, input);
  const ctx = await f.core.captureContext(f.tripId),
    create = JSON.parse(
      String(
        f.sql
          .prepare("SELECT canonical_intent_text FROM trip_core_pending_intents")
          .get()!.canonical_intent_text,
      ),
    );
  const time = (date: string, clock: string) => ({
    ...coreDateBoundary(date),
    local_time: clock,
    clock_precision: 0,
    quality: "ESTIMATED",
  });
  const place = corePlaceSchema.parse(
    Object.fromEntries(Object.keys(corePlaceSchema.shape).map((k) => [k, null])),
  );
  const pickup = {
    ...place,
    authored_label: input.departureLocation,
    authored_address: "Retained address",
    accepted_address: "Original station",
    accepted_latitude: -41.27,
    accepted_longitude: 173.28,
    location_input_revision: 1,
    spatial_provenance_refs: { retained: "fixture-evidence-reference" },
  };
  const destination = {
    ...place,
    authored_label: input.arrivalLocation,
    authored_text: "Arrival counter",
  };
  const service = {
    ...create.payload.service,
    operator_namespace: "NAME",
    identity_state: {
      version: 1,
      fields: Object.fromEntries(
        Object.keys(create.payload.service.identity_state.fields).map((key) => [
          key,
          "KNOWN",
        ]),
      ),
    },
    operator_issuer: "Retained issuer",
    operator_value: "Rail operator",
    operator_literal: "Original operator",
    service_number: "12",
    service_literal: "Original 12",
  };
  await f.core.enqueue(ctx, {
    ...create,
    operationId: randomUUID(),
    command: "SET_TRANSPORT_DETAILS",
    baseVector: [{ kind: "ITEM", id: d.itemId, revision: 1 }],
    payload: {
      endpoints: {
        origin: { time: time(input.departureDate, "09:00:37"), place: pickup },
        destination: { time: time(input.arrivalDate, "10:00:42"), place: destination },
      },
      service,
      annotations: {
        origin: {
          airport_code: null,
          terminal: "Original terminal",
          platform: "3",
          pier: null,
        },
      },
      operationalFacts: [
        { role: "BOARDING_CUTOFF", time: coreDateBoundary(input.departureDate), place },
      ],
    },
  });
  const actor = {
    accountId: f.originalAccount,
    tripId: f.tripId,
    active: true,
    canManageShared: true,
    personId: d.participantOptions[0].personId,
    personIds: [d.participantOptions[0].personId],
  };
  const original = await f.core.manualReadSnapshot(ctx, actor);
  const edit = await repo.read(f.tripId, d.itemId);
  await repo.save(edit, {
    ...edit.fields,
    title: "Personal title",
    departureDate: "2026-10-22",
  });
  const changed = await f.core.manualReadSnapshot(ctx, actor);
  expect(
    changed.graph.itinerary_transport_endpoints.find((r) => r.role === "ORIGIN"),
  ).toMatchObject({
    ...pickup,
    local_time: "09:00:37",
    clock_precision: 0,
    local_date: "2026-10-22",
    instant: null,
    supplied_offset_seconds: null,
  });
  expect(
    changed.graph.itinerary_transport_endpoints.find((r) => r.role === "DESTINATION"),
  ).toEqual(
    original.graph.itinerary_transport_endpoints.find((r) => r.role === "DESTINATION"),
  );
  expect(changed.graph.itinerary_transport_services).toEqual(
    original.graph.itinerary_transport_services,
  );
  expect(changed.graph.trip_endpoint_details).toEqual(
    original.graph.trip_endpoint_details,
  );
  expect(changed.graph.trip_transport_operational_facts).toEqual(
    original.graph.trip_transport_operational_facts,
  );
  const next = await repo.read(f.tripId, d.itemId);
  await repo.save(next, { ...next.fields, transportType: "SHUTTLE" });
  const now = await f.core.manualReadSnapshot(ctx, actor);
  expect(now.graph.itinerary_transport_endpoints).toEqual(
    changed.graph.itinerary_transport_endpoints,
  );
  expect(now.graph.itinerary_transport_services[0]).toMatchObject({
    ...service,
    transport_subtype: "SHUTTLE",
  });
  const last = JSON.parse(
    String(
      f.sql
        .prepare(
          "SELECT canonical_intent_text FROM trip_core_pending_intents ORDER BY created_at DESC,operation_id DESC LIMIT 1",
        )
        .get()!.canonical_intent_text,
    ),
  );
  expect(last.payload).not.toHaveProperty("endpoints");
  const changePlace = await repo.read(f.tripId, d.itemId);
  await repo.save(changePlace, {
    ...changePlace.fields,
    departureLocation: "New authored origin",
  });
  const raw = await f.core.manualReadSnapshot(ctx, actor);
  expect(
    raw.graph.itinerary_transport_endpoints.find((r) => r.role === "ORIGIN"),
  ).toMatchObject({
    authored_label: "New authored origin",
    accepted_latitude: null,
    accepted_longitude: null,
    spatial_provenance_refs: null,
  });
  expect(
    raw.graph.itinerary_transport_endpoints.find((r) => r.role === "DESTINATION"),
  ).toEqual(
    now.graph.itinerary_transport_endpoints.find((r) => r.role === "DESTINATION"),
  );
});
it("rejects stale/foreign/revoked/account-generation/ABA writes without granting passenger rights", async () => {
  const f = await fixture(),
    repo = f.repo(),
    d = await repo.createDraft(f.tripId);
  await repo.save(d, inputFor(d.fields));
  const a = await repo.read(f.tripId, d.itemId),
    b = await repo.read(f.tripId, d.itemId);
  await repo.save(b, { ...b.fields, description: "Updated" });
  const n = count(f.sql);
  await expect(repo.save(a, { ...a.fields, title: "Stale" })).rejects.toThrow("CONFLICT");
  await expect(repo.read(f.tripId, randomUUID())).rejects.toThrow("UNAVAILABLE");
  const edit = await repo.read(f.tripId, d.itemId);
  await expect(
    repo.save(edit, {
      ...edit.fields,
      participation: {
        mode: "SELECTED_MEMBERS",
        people: [randomUUID()],
        selfPersonId: null,
      },
    }),
  ).rejects.toThrow("CROSS_TRIP_PERSON");
  expect(count(f.sql)).toBe(n);
  await f.core.revoke(await f.core.captureContext(f.tripId), 1);
  await expect(repo.save(edit, edit.fields)).rejects.toThrow("REVOKED");
  expect(count(f.sql)).toBe(n);
  const g = await fixture(),
    gr = g.repo(),
    gd = await gr.createDraft(g.tripId);
  g.switchAccount();
  await expect(gr.save(gd, inputFor(gd.fields))).rejects.toThrow("Account changed");
  expect(count(g.sql)).toBe(0);
  const h = await fixture(),
    hr = h.repo(),
    hd = await hr.createDraft(h.tripId);
  h.aba();
  await expect(hr.save(hd, inputFor(hd.fields))).rejects.toThrow();
  expect(count(h.sql)).toBe(0);
});
it("owning finite batch rejects legacy root SCHEDULE/PLACE commands for actual transport target", async () => {
  const f = await fixture(),
    repo = f.repo(),
    d = await repo.createDraft(f.tripId);
  await repo.save(d, inputFor(d.fields));
  const ctx = await f.core.captureContext(f.tripId),
    n = count(f.sql);
  for (const [command, payload] of [
    ["SET_ITEM_SCHEDULE", { schedule: { start: coreDateBoundary("2026-10-20") } }],
    [
      "SET_ITEM_PLACE",
      {
        place: corePlaceSchema.parse(
          Object.fromEntries(Object.keys(corePlaceSchema.shape).map((k) => [k, null])),
        ),
      },
    ],
  ] as const) {
    await expect(
      f.core.commitManualBatch(ctx, async () => ({
        commands: [
          {
            contractVersion: 2,
            intentVersion: 2,
            operationId: randomUUID(),
            tripId: f.tripId,
            command,
            target: { kind: "ITEM", id: d.itemId },
            baseVector: [{ kind: "ITEM", id: d.itemId, revision: 1 }],
            admission: { mode: "MANUAL", sourceIntentId: null, policyVersion: null },
            payload,
          },
        ],
        result: async () => true,
      })),
    ).rejects.toThrow("MANUAL_BATCH_INVALID");
  }
  expect(count(f.sql)).toBe(n);
});

it("serializes competing saves of one opaque draft without acknowledging different frozen inputs", async () => {
  const f = await fixture(),
    repo = f.repo(),
    d = await repo.createDraft(f.tripId);
  await repo.save(d, inputFor(d.fields));
  const edit = await repo.read(f.tripId, d.itemId);
  const first = { ...edit.fields, title: "First submitted title" },
    other = { ...edit.fields, title: "Later competing title" };
  const outcomes = await Promise.allSettled([
    repo.save(edit, first),
    repo.save(edit, other),
  ]);
  expect(outcomes[0].status).toBe("fulfilled");
  expect(outcomes[1]).toMatchObject({
    status: "rejected",
    reason: expect.objectContaining({ message: "MANUAL_TRANSPORT_DRAFT_FROZEN" }),
  });
  expect(count(f.sql)).toBe(2);
  expect((await f.repo().read(f.tripId, d.itemId)).fields.title).toBe(first.title);
});

async function acceptedTransportFixture(
  foreignOwner = false,
  origin: "MANUAL" | "SOURCE" | "PROVIDER" = "MANUAL",
  renamed = false,
  retainedTimeEvidence = false,
  extraPerson?: string,
) {
  const f = await fixture(true),
    repo = f.repo(),
    draft = await repo.createDraft(f.tripId);
  const saved = await repo.save(draft, inputFor(draft.fields));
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
  const { applyCoreCommand, emptyCoreGraph } = await import("@/domain/trip/tripCoreV2Mutation");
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
  const item = graph.itinerary_events[0];
  if (foreignOwner) item.owner_account_id = randomUUID();
  if (origin !== "MANUAL") {
    item.field_state = Object.fromEntries(
      Object.entries(item.field_state as Record<string, object>).map(([field, state]) => [
        field, { ...state, origin, protected: false },
      ]),
    );
  }
  if (renamed) {
    graph = applyCoreCommand(graph, {
      ...command,
      operationId: randomUUID(),
      command: "SET_ITEM_TEXT",
      baseVector: [{ kind: "ITEM", id: draft.itemId, revision: 1 }],
      payload: { title: "Renamed after creation" },
    }, snapshot.actor, "2026-10-20T01:00:00.000Z").graph;
  }

  if (retainedTimeEvidence) {
    graph.itinerary_transport_endpoints.find((row) => row.role === "ORIGIN")!
      .interpretation_input_sha256 = "a".repeat(64);
  }
  const bundle = await buildCoreActorCollection(
    graph,
    snapshot.actor,
    {
      epoch: randomUUID(),
      revision: 1,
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
      ...(extraPerson ? [{
        person_id: extraPerson,
        account_id: null,
        active: true,
        participating: true,
        revision: 1,
      }] : []),
    ],
    hash,
  );
  await f.core.refresh(context, { collection: async () => bundle });
  return { ...f, itemId: draft.itemId, bundle };
}
it("reopens receipted accepted P5 at the same ID/revision and saves normal transport details", async () => {
  const f = await acceptedTransportFixture(),
    repo = f.repo(),
    draft = await repo.read(f.tripId, f.itemId, 1);
  expect(draft.itemId).toBe(f.itemId);
  const saved = await repo.save(draft, {
    ...draft.fields,
    title: "Accepted train edited",
    departureTime: "10:20",
  });
  expect(saved.itemId).toBe(f.itemId);
  const pending = await f.core.pending(await f.core.captureContext(f.tripId));
  expect(
    pending
      .filter((p) => p.state !== "APPLIED")
      .map((p) => [
        p.command.command,
        p.command.target.id,
        p.command.baseVector[0].revision,
      ]),
  ).toEqual([
    ["SET_ITEM_TEXT", f.itemId, 1],
    ["SET_TRANSPORT_DETAILS", f.itemId, 2],
  ]);
});
it("keeps an accepted unlinked P5 traveller and identifies the current actor", async () => {
  const personId = randomUUID();
  const f = await acceptedTransportFixture(false, "MANUAL", false, false, personId);
  const cacheOnly = randomUUID();
  const insert = f.sql.prepare(
    "INSERT INTO ledger_members(id,journey_id,display_name,role,status,updated_at) VALUES(?,?,?,NULL,'unlinked','2026-10-20T00:00:00.000Z')",
  );
  insert.run(personId, f.tripId, "Accepted traveller");
  insert.run(cacheOnly, f.tripId, "Cache only");
  const repo = f.repo();
  const draft = await repo.read(f.tripId, f.itemId, 1);
  expect(draft.participantOptions).toEqual(expect.arrayContaining([
    expect.objectContaining({ isCurrentActor: true }),
    { personId, displayName: "Accepted traveller" },
  ]));
  expect(draft.participantOptions).toHaveLength(2);
  await expect(repo.save(draft, {
    ...draft.fields,
    participation: { mode: "SELECTED_MEMBERS", people: [cacheOnly], selfPersonId: null },
  })).rejects.toThrow("CROSS_TRIP_PERSON");
  expect(await f.core.pending(await f.core.captureContext(f.tripId))).toHaveLength(0);
  await repo.save(draft, {
    ...draft.fields,
    participation: { mode: "SELECTED_MEMBERS", people: [personId], selfPersonId: null },
  });
  expect((await f.core.pending(await f.core.captureContext(f.tripId)))[0].command)
    .toMatchObject({ command: "SET_ITEM_PARTICIPATION", payload: { participation: { people: [personId] } } });
});

it("defaults an accepted Traveler's new P5 to the bound Person and private visibility", async () => {
  const f = await acceptedTransportFixture(false, "MANUAL", false);
  const context = await f.core.captureContext(f.tripId);
  const personId = (await f.core.acceptedSnapshot(context))!.actor.personId!;
  f.sql.prepare(
    "INSERT INTO ledger_actor_context(user_id,journey_id,member_id,role,capabilities_json,updated_at) VALUES(?,?,?,'group_member','{}','2026-10-20') ON CONFLICT(user_id,journey_id) DO UPDATE SET member_id=excluded.member_id, role=excluded.role",
  ).run(context.accountId, context.tripId, personId);
  const repo = f.repo();
  const draft = await repo.createDraft(f.tripId);
  const participation = { mode: "SELF", people: [], selfPersonId: personId };
  expect(draft.fields.participation).toEqual(participation);
  const saved = await repo.save(draft, inputFor(draft.fields));
  expect((await f.core.pending(context)).find(({ command }) =>
    command.operationId === saved.operationIds[0],
  )?.command.payload).toMatchObject({ participation, acl: { visibility: "PRIVATE", people: [] } });
});

it.each([
  ["MANUAL", false], ["MANUAL", true],
  ["SOURCE", false], ["SOURCE", true], ["PROVIDER", true],
] as const)(
  "qualifies a clean device for an authorized P5 across creation sources (%s, renamed=%s)",
  async (origin, renamed) => {
    const original = await acceptedTransportFixture(false, origin, renamed);
    const revision = renamed ? 2 : 1;
    const clean = await fixture(true, original.originalAccount, false);
    const context = await clean.core.captureContext(original.tripId);
    await clean.core.refresh(context, { collection: async () => original.bundle });
    expect(clean.sql.prepare("SELECT count(*) AS count FROM sync_operations").get()?.count).toBe(0);
    expect(clean.sql.prepare("SELECT count(*) AS count FROM local_trip_containers").get()?.count).toBe(0);
    const repo = clean.repo();
    const edit = await repo.read(original.tripId, original.itemId, revision);
    const changed = { ...edit.fields, title: "Train on a second device" };
    const saved = await repo.save(edit, changed);
    expect(await repo.save(edit, changed)).toEqual(saved);
    expect(saved.itemId).toBe(original.itemId);
    const reopened = await repo.read(original.tripId, original.itemId, revision + 1);
    expect(reopened.fields.title).toBe(changed.title);
    const retained = clean.sql.prepare("SELECT * FROM sync_operations WHERE id=?").get(saved.operationIds[0]);
    const later = await repo.save(reopened, { ...reopened.fields, description: "Second local edit" });
    expect(clean.sql.prepare("SELECT dependency_operation_id,status FROM sync_operations WHERE id=?").get(later.operationIds[0]))
      .toEqual({ dependency_operation_id: saved.operationIds[0], status: "DEPENDENCY_BLOCKED" });
    expect(clean.sql.prepare("SELECT * FROM sync_operations WHERE id=?").get(saved.operationIds[0])).toEqual(retained);
    expect((await repo.read(original.tripId, original.itemId, revision + 2)).fields.description).toBe("Second local edit");
    expect((await clean.core.pending(context)).map(({ command }) => [command.command, command.baseVector[0].revision])).toEqual([
      ["SET_ITEM_TEXT", revision], ["SET_ITEM_TEXT", revision + 1],
    ]);
  },
);

it("allows accepted Source P5 text edits but will not restamp endpoint time evidence", async () => {
  const author = await acceptedTransportFixture(false, "SOURCE", false, true);
  const clean = await fixture(true, author.originalAccount, false);
  const context = await clean.core.captureContext(author.tripId);
  await clean.core.refresh(context, { collection: async () => author.bundle });
  const repo = clean.repo();
  const draft = await repo.read(author.tripId, author.itemId, 1);
  await expect(repo.save(draft, { ...draft.fields, departureLocation: "Different station" }))
    .rejects.toThrow("MANUAL_TRANSPORT_TEMPORAL_AUTHORITY_REQUIRED");
  expect(count(clean.sql)).toBe(0);
  await repo.save(draft, { ...draft.fields, description: "Bring the printed ticket" });
  expect((await clean.core.pending(context)).map(({ command }) => command.command))
    .toEqual(["SET_ITEM_TEXT"]);
});

it.each([
  "owner",
  "receipt",
  "payload",
  "hash",
  "queue",
  "mode",
  "stale",
  "account",
] as const)("denies accepted P5 with changed %s without new intents", async (kind) => {
  const f = await acceptedTransportFixture(kind === "owner"),
    before = count(f.sql);
  if (kind === "receipt") f.sql.exec("DROP TRIGGER trip_core_receipt_immutable");
  if (["hash", "mode"].includes(kind))
    f.sql.exec("DROP TRIGGER trip_core_intent_binding_immutable");
  if (kind === "receipt")
    f.sql
      .prepare("UPDATE trip_core_trip_core_command_receipts SET receipt_sha256=?")
      .run("0".repeat(64));
  if (kind === "payload")
    f.sql
      .prepare(
        "UPDATE sync_operations SET payload_json='{}' WHERE entity_type='TRIP_CORE_V2'",
      )
      .run();
  if (kind === "hash")
    f.sql
      .prepare("UPDATE trip_core_pending_intents SET intent_sha256=?")
      .run("0".repeat(64));
  if (kind === "queue")
    f.sql
      .prepare(
        "UPDATE sync_operations SET status='RETRYABLE' WHERE entity_type='TRIP_CORE_V2'",
      )
      .run();
  if (kind === "mode")
    f.sql
      .prepare(
        "UPDATE trip_core_pending_intents SET canonical_intent_text=json_set(canonical_intent_text,'$.admission.mode','REVIEWED_SOURCE')",
      )
      .run();
  if (kind === "account") f.switchAccount();
  await expect(
    f.repo().read(f.tripId, f.itemId, kind === "stale" ? 99 : 1),
  ).rejects.toThrow();
  expect(count(f.sql)).toBe(before);
});

it("rejects a stale same-Item Edit without a command and permits a fresh draft after reread", async () => {
  const f = await fixture(),
    repo = f.repo();
  const initial = await repo.createDraft(f.tripId);
  await repo.save(initial, inputFor(initial.fields));
  const stale = await repo.read(f.tripId, initial.itemId);
  const concurrent = await repo.read(f.tripId, initial.itemId);
  await repo.save(concurrent, { ...concurrent.fields, title: "Newer transport" });
  const before = count(f.sql);
  await expect(repo.save(stale, inputFor(stale.fields))).rejects.toThrow(
    "MANUAL_TRANSPORT_CONFLICT",
  );
  expect(count(f.sql)).toBe(before);
  const fresh = await repo.read(f.tripId, initial.itemId);
  const saved = await repo.save(fresh, { ...fresh.fields, title: "After reread" });
  expect(saved.localStatus).toBe("PENDING");
  expect(saved.itemId).toBe(fresh.itemId);
  expect(Number(count(f.sql))).toBeGreaterThan(Number(before));
});

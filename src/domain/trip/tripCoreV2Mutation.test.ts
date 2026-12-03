import { randomUUID } from "node:crypto";
import { describe, it, expect } from "vitest";
import {
  applyCoreCommand,
  coreCanRead,
  emptyCoreGraph,
  type CoreGraph,
  type CoreActor,
} from "./tripCoreV2Mutation";
import { coreDefaults, corePlaceSchema, isCoreFieldAddress } from "./tripCoreV2";
import { coreDateBoundary } from "./tripCoreV2Temporal";
const trip = randomUUID(),
  account = randomUUID(),
  person = randomUUID();
const actor: CoreActor = {
  accountId: account,
  tripId: trip,
  active: true,
  canManageShared: false,
  personId: person,
  personIds: [person],
};
const now = "2026-10-12T00:00:00Z";
function command(
  g: CoreGraph,
  name: string,
  id: string,
  payload: unknown,
  kind = "ITEM",
  extra: { kind: string; id: string; revision: number | null }[] = [],
) {
  const table =
    kind === "BOOKING"
      ? g.itinerary_reservations
      : kind === "ENTITLEMENT"
        ? g.trip_entitlements
        : g.itinerary_events;
  const row = table.find((x) => x.id === id);
  return {
    contractVersion: 2,
    intentVersion: 2,
    operationId: randomUUID(),
    tripId: trip,
    command: name,
    target: { kind, id },
    baseVector: [
      {
        kind,
        id,
        revision: row ? row[kind === "ITEM" ? "semantic_revision" : "revision"] : null,
      },
      ...extra,
    ].sort((a, b) => (a.kind + ":" + a.id).localeCompare(b.kind + ":" + b.id)),
    admission: {
      mode: "MANUAL",
      sourceIntentId: null as string | null,
      policyVersion: null,
    },
    payload,
  };
}
function create(g = emptyCoreGraph(), family = "P1", id = randomUUID(), end?: string) {
  const q = command(g, "CREATE_ITEM", id, {
    family,
    core: { title: "planned" },
    schedule: {
      start: coreDateBoundary("2026-12-14"),
      ...(end ? { end: coreDateBoundary(end) } : {}),
    },
    ...coreDefaults("member"),
  });
  return { id, q, result: applyCoreCommand(g, q, actor, now) };
}
describe("Core v2 finite mutation and access", () => {
  it("retains inactive participant history and reactivates the same relation identity", () => {
    const { id, result } = create();
    let graph = result.graph;
    for (const people of [[person], [], [person]])
      graph = applyCoreCommand(
        graph,
        command(graph, "SET_ITEM_PARTICIPATION", id, {
          participation: {
            mode: people.length ? "SELECTED_MEMBERS" : "WHOLE_GROUP",
            people,
            selfPersonId: null,
          },
        }),
        actor,
        now,
      ).graph;
    expect(graph.trip_item_participants).toHaveLength(1);
    expect(graph.trip_item_participants[0].active).toBe(true);
    graph = applyCoreCommand(
      graph,
      command(graph, "SET_ITEM_PARTICIPATION", id, {
        participation: { mode: "WHOLE_GROUP", people: [], selfPersonId: null },
      }),
      actor,
      now,
    ).graph;
    expect(graph.trip_item_participants[0].active).toBe(false);
  });

  it("accepts registered room and dotted service field addresses only", () => {
    expect(
      isCoreFieldAddress("itinerary_transport_services.operator.main.service_literal"),
    ).toBe(true);
    expect(isCoreFieldAddress(`trip_stay_rooms.${randomUUID()}.category`)).toBe(true);
    expect(isCoreFieldAddress("trip_stay_rooms.fake.category")).toBe(false);
    expect(isCoreFieldAddress("trip_rental_places.PICKUP.RETURN.authored_label")).toBe(
      false,
    );
  });
  it("preserves manually protected room facts and rejects source removal", () => {
    const id = randomUUID(),
      roomId = randomUUID();
    const room = { room_id: roomId, category: "Double", quantity: 1, capacity: null };
    const q = command(emptyCoreGraph(), "CREATE_ITEM", id, {
      family: "P3",
      core: { title: "Stay" },
      schedule: {
        start: coreDateBoundary("2026-12-14"),
        end: coreDateBoundary("2026-12-17"),
      },
      rooms: [room],
      ...coreDefaults("member"),
    });
    const g = applyCoreCommand(emptyCoreGraph(), q, actor, now).graph;
    const source = command(g, "SET_STAY_DETAILS", id, { details: {}, rooms: [] });
    source.admission = {
      mode: "REVIEWED_SOURCE",
      sourceIntentId: randomUUID(),
      policyVersion: null,
    };
    expect(() => applyCoreCommand(g, source, actor, now, true)).toThrow(
      "PROTECTED_FIELD",
    );
    expect(g.trip_stay_rooms[0].category).toBe("Double");
  });
  it("explicit null clears Rental place facts and records protected CLEARED leaves", () => {
    const id = randomUUID();
    const place = Object.fromEntries(
      Object.keys(corePlaceSchema.shape).map((k) => [
        k,
        k === "authored_label" ? "Depot" : null,
      ]),
    );
    const q = command(emptyCoreGraph(), "CREATE_ITEM", id, {
      family: "P4",
      core: { title: "Rental" },
      schedule: {
        start: coreDateBoundary("2026-12-14"),
        end: coreDateBoundary("2026-12-20"),
      },
      places: { pickup: place },
      ...coreDefaults("member"),
    });
    const g = applyCoreCommand(emptyCoreGraph(), q, actor, now).graph;
    const clear = command(g, "SET_RENTAL_DETAILS", id, {
      details: {},
      places: { pickup: null },
    });
    const after = applyCoreCommand(g, clear, actor, now).graph;
    expect(after.trip_rental_places[0].authored_label).toBeNull();
    expect(
      (after.itinerary_events[0].field_state as any)[
        "trip_rental_places.PICKUP.authored_label"
      ],
    ).toMatchObject({ state: "CLEARED", protected: true });
  });

  it("creates P1 date-only without fabricating a clock or instant", () => {
    const { result, id } = create();
    const row = result.graph.itinerary_events[0];
    expect(row.id).toBe(id);
    expect(row.planned_start).toBeNull();
    expect(row.start_local_time).toBeNull();
    expect(row.temporal_shape).toBe("CALENDAR");
    expect(row.self_person_id).toBe(person);
    expect(row.visibility).toBe("PRIVATE");
  });
  it("keeps the input graph immutable and increments CAS once", () => {
    const { result, id } = create();
    const before = structuredClone(result.graph);
    const q = command(before, "SET_ITEM_TEXT", id, { title: "changed" });
    const after = applyCoreCommand(before, q, actor, now);
    expect(before).toEqual(result.graph);
    expect(after.graph.itinerary_events[0].semantic_revision).toBe(2);
    expect(() => applyCoreCommand(after.graph, q, actor, now)).toThrow(
      "REVISION_CONFLICT",
    );
  });
  it("blocks cross-trip, revoked account and organizer reading private SELF", () => {
    const { result } = create();
    const row = result.graph.itinerary_events[0];
    expect(
      coreCanRead(
        result.graph,
        { ...actor, accountId: randomUUID(), canManageShared: true },
        "ITEM",
        row,
      ),
    ).toBe(false);
    expect(
      coreCanRead(result.graph, { ...actor, tripId: randomUUID() }, "ITEM", row),
    ).toBe(false);
    expect(coreCanRead(result.graph, { ...actor, active: false }, "ITEM", row)).toBe(
      false,
    );
  });
  it("rejects a foreign SELF person", () => {
    const g = emptyCoreGraph();
    const id = randomUUID();
    const q = command(g, "CREATE_SPARSE_FLIGHT", id, {
      flightNumberLiteral: "NZ5069",
      departureDate: "2026-12-14",
      ...coreDefaults("member"),
      participation: { mode: "SELF", people: [], selfPersonId: randomUUID() },
    });
    expect(() => applyCoreCommand(g, q, actor, now)).toThrow("INVALID_SELF_PERSON");
  });
  it("saves sparse Flight on the existing root without qualified endpoints", () => {
    const g = emptyCoreGraph(),
      id = randomUUID();
    const q = command(g, "CREATE_SPARSE_FLIGHT", id, {
      flightNumberLiteral: "NZ5069",
      departureDate: "2026-12-14",
      ...coreDefaults("member"),
    });
    const result = applyCoreCommand(g, q, actor, now);
    expect(result.graph.itinerary_events).toHaveLength(1);
    expect(result.graph.trip_flight_intents[0].qualification).toBe("SPARSE");
    expect(result.graph.itinerary_transport_endpoints).toEqual([]);
  });
  it("preserves agreeing-source manual protection and rejects subsequent overwrite", () => {
    const { result, id } = create();
    const q = command(result.graph, "SET_ITEM_TEXT", id, { title: "planned" });
    q.admission = {
      mode: "REVIEWED_SOURCE",
      sourceIntentId: randomUUID(),
      policyVersion: null,
    };
    const agrees = applyCoreCommand(result.graph, q, actor, now, true);
    expect(
      (
        agrees.graph.itinerary_events[0].field_state as Record<
          string,
          { protected: boolean }
        >
      )["itinerary_events.title"].protected,
    ).toBe(true);
    const next = command(agrees.graph, "SET_ITEM_TEXT", id, {
      title: "source overwrite",
    });
    next.admission = q.admission;
    expect(() => applyCoreCommand(agrees.graph, next, actor, now, true)).toThrow(
      "PROTECTED_FIELD",
    );
  });
  it("requires an owning source authorization before source changes", () => {
    const { result, id } = create();
    const q = command(result.graph, "SET_ITEM_TEXT", id, { title: "planned" });
    q.admission = {
      mode: "REVIEWED_SOURCE",
      sourceIntentId: randomUUID(),
      policyVersion: null,
    };
    expect(() => applyCoreCommand(result.graph, q, actor, now)).toThrow(
      "INVALID_PROVENANCE",
    );
  });
  it("keeps P3 nights in one Stay identity and rejects reversed range", () => {
    const { result } = create(emptyCoreGraph(), "P3", randomUUID(), "2026-12-17");
    expect(result.graph.itinerary_events).toHaveLength(1);
    expect(result.graph.trip_stay_details).toHaveLength(1);
    expect(() => create(emptyCoreGraph(), "P3", randomUUID(), "2026-12-13")).toThrow(
      "INVALID_RANGE",
    );
  });
  it("permits a Booking with zero Items and never infers paid from due", () => {
    const g = emptyCoreGraph(),
      id = randomUUID();
    const q = command(
      g,
      "CREATE_BOOKING",
      id,
      {
        fields: { title: "Rental", due_minor: 60608, due_currency: "NZD", due_scale: 2 },
        observations: [],
        itemIds: [],
        entitlementIds: [],
        documentIds: [],
        acl: coreDefaults("member").acl,
      },
      "BOOKING",
    );
    const result = applyCoreCommand(g, q, actor, now);
    expect(result.graph.itinerary_reservations[0].due_minor).toBe(60608);
    expect(result.graph.itinerary_reservations[0].commercial_status).toBe("ACTIVE");
    expect(result.graph.trip_booking_item_links).toEqual([]);
  });
  it("cancels a shared Booking only with its complete explicit Item scope and preserves Tickets", () => {
    const first = create(),
      second = create(first.result.graph);
    const booking = randomUUID();
    const graph = applyCoreCommand(
      second.result.graph,
      command(
        second.result.graph,
        "CREATE_BOOKING",
        booking,
        {
          fields: { title: "Shared" },
          observations: [],
          itemIds: [first.id, second.id],
          entitlementIds: [],
          documentIds: [],
          acl: coreDefaults("member").acl,
        },
        "BOOKING",
        [first.id, second.id].map((id) => ({ kind: "ITEM", id, revision: 1 })),
      ),
      actor,
      now,
    ).graph;
    const make = (scope: string, items: string[], bookings: string[]) =>
      command(
        graph,
        "CANCEL_ARRANGEMENT",
        first.id,
        {
          scope,
          affectedItems: items,
          affectedBookings: bookings,
          graphHash: "0".repeat(64),
        },
        "ITEM",
        [
          {
            kind: "ITEM",
            id: second.id,
            revision: graph.itinerary_events.find((r) => r.id === second.id)!
              .semantic_revision as number,
          },
          { kind: "BOOKING", id: booking, revision: 1 },
        ],
      );
    expect(() =>
      applyCoreCommand(
        graph,
        make("WHOLE_BOOKING", [first.id], [booking]),
        actor,
        now,
        false,
        "0".repeat(64),
      ),
    ).toThrow("GRAPH_CHANGED");
    expect(() =>
      applyCoreCommand(
        graph,
        make("EXCLUSIVE_ARRANGEMENT", [first.id, second.id], [booking]),
        actor,
        now,
        false,
        "0".repeat(64),
      ),
    ).toThrow("GRAPH_CHANGED");
    const cancelled = applyCoreCommand(
      graph,
      make("WHOLE_BOOKING", [first.id, second.id], [booking]),
      actor,
      now,
      false,
      "0".repeat(64),
    ).graph;
    expect(cancelled.itinerary_events.map((r) => r.status)).toEqual([
      "cancelled",
      "cancelled",
    ]);
    expect(cancelled.itinerary_reservations[0].commercial_status).toBe("CANCELLED");
    expect(cancelled.trip_booking_item_links.every((r) => r.active)).toBe(true);
    expect(cancelled.trip_entitlements).toEqual(graph.trip_entitlements);
  });
  it("rejects incomplete money facts", () => {
    const g = emptyCoreGraph(),
      id = randomUUID();
    const q = command(
      g,
      "CREATE_BOOKING",
      id,
      {
        fields: { title: "invalid", price_minor: 123 },
        observations: [],
        itemIds: [],
        entitlementIds: [],
        documentIds: [],
        acl: coreDefaults("member").acl,
      },
      "BOOKING",
    );
    expect(() => applyCoreCommand(g, q, actor, now)).toThrow("INVALID_MONEY");
  });
});

describe("owning private Document custody", () => {
  const documentId = randomUUID(),
    representationId = randomUUID(),
    proofId = randomUUID();
  const fields = {
    title: "Owned original",
    media_type: "text/plain",
    byte_size: 5,
    sha256: "a".repeat(64),
    custody: "PRIVATE_SOURCE_REFERENCE",
    source_representation_id: representationId,
    content_version: 1,
    ticket_face_index: null,
    qr_region: null,
  };
  const proof = {
    actorAccountId: account,
    tripId: trip,
    documentId,
    custodyProofId: proofId,
    sourceRepresentationId: representationId,
    sha256: fields.sha256,
    byteSize: 5,
    mediaType: "text/plain",
    contentVersion: 1,
  };
  const request = () =>
    command(
      emptyCoreGraph(),
      "CREATE_DOCUMENT",
      documentId,
      { fields, acl: { visibility: "PRIVATE", people: [] }, custodyProofId: proofId },
      "DOCUMENT",
    );
  it("requires owning evidence and rejects raw wire authority fields", () => {
    expect(() => applyCoreCommand(emptyCoreGraph(), request(), actor, now)).toThrow(
      "OWNING_CAPABILITY_REQUIRED",
    );
    expect(() =>
      applyCoreCommand(
        emptyCoreGraph(),
        { ...request(), privateDocumentCustody: proof },
        actor,
        now,
      ),
    ).toThrow();
  });
  it("creates the same immutable private Document identity from matching owning evidence", () => {
    const result = applyCoreCommand(
      emptyCoreGraph(),
      request(),
      actor,
      now,
      false,
      undefined,
      false,
      proof,
    );
    expect(result.graph.trip_operational_documents[0]).toMatchObject({
      ...fields,
      id: documentId,
      owner_account_id: account,
      trip_id: trip,
      custody_receipt_id: proofId,
      storage_object_key: null,
      visibility: "PRIVATE",
      revision: 1,
    });
    expect(result.changed).toEqual([
      { kind: "DOCUMENT", id: documentId, baseRevision: null, committedRevision: 1 },
    ]);
  });
  it.each([
    { actorAccountId: person },
    { tripId: person },
    { documentId: person },
    { custodyProofId: person },
    { sourceRepresentationId: person },
    { sha256: "b".repeat(64) },
    { byteSize: 6 },
    { mediaType: "application/pdf" },
    { contentVersion: 2 },
  ])("denies mismatched custody evidence %o", (change) => {
    expect(() =>
      applyCoreCommand(emptyCoreGraph(), request(), actor, now, false, undefined, false, {
        ...proof,
        ...change,
      }),
    ).toThrow("OWNING_CAPABILITY_REQUIRED");
  });
  it("does not widen private Source bytes to group or authorized-copy custody", () => {
    const q = request();
    expect(() =>
      applyCoreCommand(
        emptyCoreGraph(),
        {
          ...q,
          payload: { ...(q.payload as object), acl: { visibility: "GROUP", people: [] } },
        },
        actor,
        now,
        false,
        undefined,
        false,
        proof,
      ),
    ).toThrow("OWNING_CAPABILITY_REQUIRED");
  });
});

describe("People V1 Creator versus Everyone management", () => {
  const manager: CoreActor = { ...actor, accountId: randomUUID(), canManageShared: true };
  function shared(
    mode: "SELF" | "SELECTED_MEMBERS" | "WHOLE_GROUP",
    visibility = "GROUP",
  ) {
    const { id, result } = create();
    let graph = result.graph;
    graph = applyCoreCommand(
      graph,
      command(graph, "SET_ITEM_PARTICIPATION", id, {
        participation: {
          mode,
          people: mode === "SELECTED_MEMBERS" ? [person] : [],
          selfPersonId: mode === "SELF" ? person : null,
        },
      }),
      actor,
      now,
    ).graph;
    graph = applyCoreCommand(
      graph,
      command(graph, "SET_OBJECT_VISIBILITY", id, {
        acl: { visibility, people: visibility === "SELECTED_PERSONS" ? [person] : [] },
      }),
      actor,
      now,
    ).graph;
    return { id, graph };
  }
  it.each(["SELF", "SELECTED_MEMBERS"] as const)(
    "readable %s Item denies another creator's text and participation mutations",
    (mode) => {
      for (const visibility of ["GROUP", "SELECTED_PERSONS"]) {
        const { id, graph } = shared(mode, visibility),
          before = structuredClone(graph);
        expect(coreCanRead(graph, manager, "ITEM", graph.itinerary_events[0])).toBe(true);
        for (const [name, payload] of [
          ["SET_ITEM_TEXT", { title: "unauthorized" }],
          [
            "SET_ITEM_PARTICIPATION",
            { participation: { mode: "WHOLE_GROUP", people: [], selfPersonId: null } },
          ],
        ] as const)
          expect(() =>
            applyCoreCommand(graph, command(graph, name, id, payload), manager, now),
          ).toThrow("NOT_VISIBLE");
        expect(graph).toEqual(before);
        expect(
          applyCoreCommand(
            graph,
            command(graph, "SET_ITEM_TEXT", id, { title: "creator edit" }),
            actor,
            now,
          ).graph.itinerary_events[0].title,
        ).toBe("creator edit");
      }
    },
  );
  it("preserves authorized Everyone management and does not broaden ordinary members", () => {
    const { id, graph } = shared("WHOLE_GROUP");
    const q = command(graph, "SET_ITEM_TEXT", id, { title: "authorized" });
    expect(applyCoreCommand(graph, q, manager, now).graph.itinerary_events[0].title).toBe(
      "authorized",
    );
    expect(() =>
      applyCoreCommand(graph, q, { ...manager, canManageShared: false }, now),
    ).toThrow("NOT_VISIBLE");
  });
  it("parent Item management also gates real Instruction append and correction", () => {
    const { id, graph } = shared("SELF");
    const entry = randomUUID(),
      payload = {
        itemId: id,
        section: "DURING",
        body: "original",
        sensitivity: "NORMAL",
        sourceRepresentationId: null,
        acl: { visibility: "GROUP", people: [] },
      };
    const append = command(graph, "APPEND_INSTRUCTION", entry, payload, "INSTRUCTION", [
      {
        kind: "ITEM",
        id,
        revision: graph.itinerary_events[0].semantic_revision as number,
      },
    ]);
    expect(() => applyCoreCommand(graph, append, manager, now)).toThrow("NOT_VISIBLE");
    const added = applyCoreCommand(graph, append, actor, now).graph;
    const newEntryId = randomUUID();
    const correction = command(
      added,
      "CORRECT_INSTRUCTION",
      entry,
      {
        newEntryId,
        body: "replacement",
        sensitivity: "NORMAL",
        acl: { visibility: "GROUP", people: [] },
      },
      "INSTRUCTION",
      [
        {
          kind: "ITEM",
          id,
          revision: added.itinerary_events[0].semantic_revision as number,
        },
        { kind: "INSTRUCTION", id: newEntryId, revision: null },
      ],
    );
    correction.baseVector.find(
      (base) => base.kind === "INSTRUCTION" && base.id === entry,
    )!.revision = added.trip_instruction_entries[0].revision as number;
    expect(() => applyCoreCommand(added, correction, manager, now)).toThrow(
      "NOT_VISIBLE",
    );
    expect(
      applyCoreCommand(added, correction, actor, now).graph.trip_instruction_entries,
    ).toHaveLength(2);
  });
});

it("creates private local metadata and reuses the existing many-to-many Item relation", () => {
  const item = randomUUID();
  const document = randomUUID();
  const graph = create(emptyCoreGraph(), "P1", item).result.graph;
  const metadata = {
    title: "Local ticket",
    media_type: "application/pdf",
    byte_size: 20,
    sha256: "a".repeat(64),
  };
  const request = command(
    graph,
    "CREATE_DOCUMENT_METADATA",
    document,
    metadata,
    "DOCUMENT",
  );
  expect(() =>
    applyCoreCommand(
      graph,
      {
        ...request,
        payload: {
          ...metadata,
          storage_object_key: "would-be-proof",
        },
      },
      actor,
      now,
    ),
  ).toThrow();
  const created = applyCoreCommand(graph, request, actor, now).graph;
  expect(created.trip_operational_documents[0]).toMatchObject({
    id: document,
    owner_account_id: account,
    trip_id: trip,
    visibility: "PRIVATE",
    custody: "LOCAL_ONLY",
    source_representation_id: null,
    custody_receipt_id: null,
    storage_object_key: null,
  });
  const link = (state: CoreGraph, itemId: string) =>
    command(
      state,
      "RECONCILE_ITEM_DOCUMENTS",
      itemId,
      { add: [document], remove: [] },
      "ITEM",
      [{ kind: "DOCUMENT", id: document, revision: 1 }],
    );
  const linked = applyCoreCommand(created, link(created, item), actor, now).graph;
  expect(() => applyCoreCommand(linked, link(linked, item), actor, now)).toThrow(
    "DUPLICATE_LINK",
  );
  const second = randomUUID();
  const two = create(linked, "P1", second).result.graph;
  expect(
    applyCoreCommand(two, link(two, second), actor, now).graph.trip_item_document_links,
  ).toMatchObject([
    { item_id: item, document_id: document },
    { item_id: second, document_id: document },
  ]);
});

it.each(["P2", "P3", "P4", "P5", "P6"])(
  "links a private attachment to an existing %s without rewriting its business fields",
  (family) => {
    const g = emptyCoreGraph();
    const item = randomUUID();
    const document = randomUUID();
    const place = corePlaceSchema.parse(
      Object.fromEntries(Object.keys(corePlaceSchema.shape).map((key) => [key, null])),
    );
    const root = {
      family,
      core: { title: "Synthetic Item" },
      ...coreDefaults("member"),
    };
    const point = { time: coreDateBoundary("2026-12-14"), place };
    const request =
      family === "P2"
        ? command(g, "CREATE_SPARSE_FLIGHT", item, {
            flightNumberLiteral: "NZ5069",
            departureDate: "2026-12-14",
            ...coreDefaults("member"),
          })
        : family === "P5"
          ? command(g, "CREATE_ITEM", item, {
              ...root,
              endpoints: { origin: point, destination: point },
              service: {
                service_key: "main",
                transport_subtype: "BUS",
                attribution: "UNSPECIFIED",
                operator_namespace: "NAME",
                operator_issuer: "",
                operator_value: "",
                operator_literal: "",
                service_number: "",
                service_literal: "",
                codeshare_operating_key: null,
              },
            })
          : command(g, "CREATE_ITEM", item, {
              ...root,
              schedule: {
                start: point.time,
                ...(family === "P3" ? { end: coreDateBoundary("2026-12-15") } : {}),
              },
            });
    const existing = applyCoreCommand(g, request, actor, now).graph;
    const before = applyCoreCommand(
      existing,
      command(existing, "CREATE_DOCUMENT_METADATA", document, {
        title: "Local evidence",
        media_type: "text/plain",
        byte_size: 10,
        sha256: "a".repeat(64),
      }, "DOCUMENT"),
      actor,
      now,
    ).graph;
    const link = command(
      before,
      "RECONCILE_ITEM_DOCUMENTS",
      item,
      { add: [document], remove: [] },
      "ITEM",
      [{ kind: "DOCUMENT", id: document, revision: 1 }],
    );
    const after = applyCoreCommand(before, link, actor, now).graph;
    expect(after).toEqual({
      ...before,
      itinerary_events: [
        { ...before.itinerary_events[0], semantic_revision: 2 },
      ],
      trip_item_document_links: [
        expect.objectContaining({
          item_id: item,
          document_id: document,
          linked_by: actor.accountId,
          trip_id: trip,
          active: true,
        }),
      ],
    });
    expect(() => applyCoreCommand(after, link, actor, now)).toThrow("REVISION_CONFLICT");
  },
);

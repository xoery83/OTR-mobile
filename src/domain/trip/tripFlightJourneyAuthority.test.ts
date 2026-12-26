import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { coreDefaults } from "./tripCoreV2";
import {
  applyCoreCommand,
  coreCanRead,
  emptyCoreGraph,
  type CoreActor,
} from "./tripCoreV2Mutation";

const now = "2026-11-25T00:00:00Z";
function fixture() {
  const actor: CoreActor = {
    accountId: randomUUID(),
    tripId: randomUUID(),
    personId: randomUUID(),
    personIds: [],
    active: true,
    canManageShared: false,
  };
  actor.personIds = [actor.personId!];
  let graph = emptyCoreGraph();
  const ids = [randomUUID(), randomUUID(), randomUUID()];
  for (const id of ids)
    graph = applyCoreCommand(
      graph,
      {
        contractVersion: 2,
        intentVersion: 2,
        operationId: randomUUID(),
        tripId: actor.tripId,
        command: "CREATE_SPARSE_FLIGHT",
        target: { kind: "ITEM", id },
        baseVector: [{ kind: "ITEM", id, revision: null }],
        admission: { mode: "MANUAL", sourceIntentId: null, policyVersion: null },
        payload: {
          flightNumberLiteral: "NZ9001",
          departureDate: "2026-11-26",
          ...coreDefaults("member"),
        },
      },
      actor,
      now,
    ).graph;
  const command = (journeyId = randomUUID(), itemIds = ids.slice(0, 2)) => ({
    contractVersion: 2,
    intentVersion: 2,
    operationId: randomUUID(),
    tripId: actor.tripId,
    command: "SET_FLIGHT_JOURNEY",
    target: { kind: "FLIGHT_JOURNEY", id: journeyId },
    baseVector: [
      {
        kind: "FLIGHT_JOURNEY",
        id: journeyId,
        revision:
          graph.trip_flight_journeys.find((r) => r.id === journeyId)?.revision ?? null,
      },
      ...[
        ...new Set([
          ...((graph.trip_flight_journeys.find((r) => r.id === journeyId)
            ?.member_item_ids as string[]) ?? []),
          ...itemIds,
        ]),
      ].map((id) => ({
        kind: "ITEM",
        id,
        revision: graph.itinerary_events.find((r) => r.id === id)!.semantic_revision,
      })),
    ].sort((a, b) => (`${a.kind}:${a.id}` < `${b.kind}:${b.id}` ? -1 : 1)),
    admission: { mode: "MANUAL", sourceIntentId: null, policyVersion: null },
    payload: { itemIds },
  });
  return {
    actor,
    ids,
    get graph() {
      return graph;
    },
    set graph(value) {
      graph = value;
    },
    command,
  };
}

it("creates one private ordered Journey without changing the Flight or Booking identities", () => {
  const f = fixture(),
    q = f.command();
  const flights = structuredClone(f.graph.itinerary_events);
  const result = applyCoreCommand(f.graph, q, f.actor, now);
  expect(result.graph.trip_flight_journeys).toHaveLength(1);
  expect(result.graph.trip_flight_journeys[0]).toMatchObject({
    id: q.target.id,
    visibility: "PRIVATE",
    owner_account_id: f.actor.accountId,
    member_item_ids: f.ids.slice(0, 2),
  });
  expect(result.graph.itinerary_events).toEqual(flights);
  expect(result.graph.itinerary_reservations).toHaveLength(0);
  const row = result.graph.trip_flight_journeys[0];
  expect(coreCanRead(result.graph, f.actor, "FLIGHT_JOURNEY", row)).toBe(true);
  expect(
    coreCanRead(
      result.graph,
      { ...f.actor, accountId: randomUUID() },
      "FLIGHT_JOURNEY",
      row,
    ),
  ).toBe(false);
});

it("rejects a second Journey using already grouped member Flights", () => {
  const f = fixture();
  f.graph = applyCoreCommand(f.graph, f.command(), f.actor, now).graph;
  expect(() => applyCoreCommand(f.graph, f.command(), f.actor, now)).toThrow(
    "FLIGHT_JOURNEY_CONFLICT",
  );
});

it("rejects stale member CAS and an empty new Journey", () => {
  const f = fixture(),
    q = f.command();
  q.baseVector.find((v) => v.kind === "ITEM")!.revision = 99;
  expect(() => applyCoreCommand(f.graph, q, f.actor, now)).toThrow("REVISION_CONFLICT");
  expect(() =>
    applyCoreCommand(f.graph, f.command(randomUUID(), []), f.actor, now),
  ).toThrow("INVALID_FLIGHT_JOURNEY");
});

it("rejects duplicate members and non-MANUAL or foreign Trip input", () => {
  const f = fixture();
  expect(() =>
    applyCoreCommand(
      f.graph,
      f.command(randomUUID(), [f.ids[0], f.ids[0]]),
      f.actor,
      now,
    ),
  ).toThrow();
  expect(() =>
    applyCoreCommand(
      f.graph,
      {
        ...f.command(),
        admission: { mode: "IMPORT", sourceIntentId: null, policyVersion: null },
      },
      f.actor,
      now,
    ),
  ).toThrow();
  expect(() =>
    applyCoreCommand(f.graph, { ...f.command(), tripId: randomUUID() }, f.actor, now),
  ).toThrow();
});

it("denies inactive actors and private member Flights owned by another actor", () => {
  const f = fixture();
  expect(() =>
    applyCoreCommand(f.graph, f.command(), { ...f.actor, active: false }, now),
  ).toThrow();
  f.graph.itinerary_events[0].owner_account_id = randomUUID();
  expect(() => applyCoreCommand(f.graph, f.command(), f.actor, now)).toThrow(
    "NOT_VISIBLE",
  );
});

it("adds, reorders and detaches member Flights without rewriting their records", () => {
  const f = fixture();
  const initial = f.command();
  const journeyId = initial.target.id;
  const [first, second, third] = f.ids;
  const originalFlights = structuredClone(f.graph.itinerary_events);
  for (const [index, members] of [
    [first, second],
    [third, first, second],
    [third, first],
    [],
  ].entries()) {
    f.graph = applyCoreCommand(
      f.graph,
      f.command(journeyId, members),
      f.actor,
      now,
    ).graph;
    expect(f.graph.trip_flight_journeys).toEqual([
      expect.objectContaining({
        id: journeyId,
        member_item_ids: members,
        revision: index + 1,
      }),
    ]);
    expect(f.graph.itinerary_events).toEqual(originalFlights);
  }
});

it("rejects a previously confirmed deletion if another device grouped the leg without editing it", () => {
  const f = fixture();
  const group = f.command();
  const id = f.ids[0];
  const graphHash = "0".repeat(64);
  const remove = {
    ...group, command: "DELETE_ITEM", operationId: randomUUID(),
    target: { kind: "ITEM", id },
    baseVector: [{ kind: "ITEM", id, revision: 1 }],
    payload: { reason: "Synthetic offline deletion", graphHash },
  };
  const grouped = applyCoreCommand(f.graph, group, f.actor, now).graph;
  for (const local of [false, true])
    expect(() => applyCoreCommand(grouped, remove, f.actor, now, false, graphHash, local))
      .toThrow("GRAPH_CHANGED");
  expect(grouped.itinerary_events.every(r => !r.hidden_at)).toBe(true);
  f.graph = grouped;
  const detached = applyCoreCommand(grouped, f.command(group.target.id, []), f.actor, now).graph;
  const deleted = applyCoreCommand(detached, remove, f.actor, now, false, graphHash).graph;
  expect(deleted.itinerary_events.filter(r => !!r.hidden_at).map(r => r.id)).toEqual([id]);
});

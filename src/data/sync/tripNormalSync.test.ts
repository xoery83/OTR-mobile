import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { advanceAccountGeneration } from "../auth/accountGeneration";
import { coreDateBoundary } from "@/domain/trip/tripCoreV2Temporal";
import { coreDefaults, corePlaceSchema } from "@/domain/trip/tripCoreV2";
import { cloudSourceP1QueueSql, createNormalTripSyncWake, serverParentQueueSql } from "./tripNormalSync";
function fixture() {
  const accountId = randomUUID(),
    tripId = randomUUID(),
    operationId = randomUUID();
  const request = {
    formatVersion: 2,
    tripId,
    name: "New",
    destination: null,
    startDate: null,
    endDate: null,
    destinations: [],
  };
  const create = {
    id: operationId,
    trip_id: tripId,
    entity_id: tripId,
    idempotency_key: operationId,
    entity_type: "TRIP",
    operation_type: "CREATE_TRIP",
    payload_json: JSON.stringify(request),
  };
  const getAllAsync = vi.fn().mockResolvedValueOnce([create]).mockResolvedValue([]);
  let actor = accountId,
    enabled = true;
  const deps = {
    database: { getAllAsync },
    account: async () => actor,
    enabled: () => enabled,
    deferred: { materializeDeferredMetadata: vi.fn().mockResolvedValue(0) },
    recoverTripReadback: vi.fn().mockResolvedValue(undefined),
    recoverP1Readback: vi.fn().mockResolvedValue(undefined),
    runCreate: vi.fn().mockResolvedValue({}),
    runMetadata: vi.fn().mockResolvedValue({}),
    runPerson: vi.fn().mockResolvedValue({}),
    runP1: vi.fn().mockResolvedValue({}),
    isAcceptedExpenseItem: vi.fn(async (_trip: string, _item: string) => false),
    isManualItem: vi.fn().mockResolvedValue(false),
    participantsReady: vi.fn().mockResolvedValue(false),
  };
  const run = (shouldYieldIdleReads?: () => boolean) =>
    createNormalTripSyncWake(deps, {
      accountId,
      newTripsFrom: "2026-10-24T00:00:00.000Z",
    })("AUTHENTICATED_ONLINE", shouldYieldIdleReads);
  return {
    accountId,
    tripId,
    operationId,
    create,
    deps,
    run,
    switchAccount: () => {
      actor = randomUUID();
      advanceAccountGeneration();
    },
    close: () => {
      enabled = false;
    },
  };
}

it("stays closed offline or without explicit port without reading SQLite", async () => {
  const f = fixture();
  f.close();
  expect(await f.run()).toMatchObject({ status: "closed" });
  expect(f.deps.database.getAllAsync).not.toHaveBeenCalled();
});

it("selects only new V2 owning Trip roots, skips unknown/old payloads individually", async () => {
  const f = fixture();
  f.deps.database.getAllAsync
    .mockReset()
    .mockResolvedValueOnce([
      { ...f.create, payload_json: "{broken" },
      { ...f.create, payload_json: "{}" },
      f.create,
    ])
    .mockResolvedValue([]);
  await f.run();
  expect(f.deps.runCreate).toHaveBeenCalledExactlyOnceWith({
    accountId: f.accountId,
    tripId: f.tripId,
    operationId: f.operationId,
  });
  expect(f.deps.database.getAllAsync.mock.calls[0][0]).toContain("trip.created_at>=?");
  expect(f.deps.database.getAllAsync.mock.calls[0].slice(1)).toEqual([
    f.accountId,
    "2026-10-24T00:00:00.000Z",
  ]);
  expect(f.deps.runMetadata).not.toHaveBeenCalled();
  expect(f.deps.runP1).not.toHaveBeenCalled();
});

it.each([true, false])("orders normal P2 behind its offline Trip only when the owning parent is ready (%s)", async (parentReady) => {
  const f = fixture();
  const itemId = randomUUID();
  const operationId = randomUUID();
  const command = {
    contractVersion: 2,
    intentVersion: 2,
    operationId,
    tripId: f.tripId,
    command: "CREATE_SPARSE_FLIGHT",
    target: { kind: "ITEM", id: itemId },
    baseVector: [{ kind: "ITEM", id: itemId, revision: null }],
    admission: { mode: "MANUAL", sourceIntentId: null, policyVersion: null },
    payload: {
      ...coreDefaults("member"),
      flightNumberLiteral: "NZ127",
      departureDate: "2026-11-02",
    },
  };
  f.deps.database.getAllAsync.mockResolvedValueOnce([{
    id: operationId,
    idempotency_key: operationId,
    trip_id: f.tripId,
    entity_id: itemId,
    entity_type: "TRIP_CORE_V2",
    operation_type: "CORE_V2_COMMAND",
    payload_json: JSON.stringify(command),
  }]);
  f.deps.participantsReady.mockResolvedValue(true);
  if (!parentReady)
    f.deps.recoverTripReadback.mockRejectedValueOnce(Error("parent unavailable"));
  await f.run();
  expect(f.deps.runCreate).toHaveBeenCalledOnce();
  expect(f.deps.recoverTripReadback).toHaveBeenCalledWith(f.tripId, f.operationId);
  if (parentReady) {
    expect(f.deps.runP1).toHaveBeenCalledExactlyOnceWith({ accountId: f.accountId, tripId: f.tripId, operationId });
    expect(f.deps.recoverTripReadback.mock.invocationCallOrder[0]).toBeLessThan(f.deps.runP1.mock.invocationCallOrder[0]);
  } else {
    expect(f.deps.runP1).not.toHaveBeenCalled();
  }
});

it("fences Account changes before continuing any Metadata/Core call", async () => {
  const f = fixture();
  f.deps.runCreate.mockImplementation(async () => {
    f.switchAccount();
  });
  await expect(f.run()).rejects.toThrow();
  expect(f.deps.deferred.materializeDeferredMetadata).not.toHaveBeenCalled();
  expect(f.deps.runMetadata).not.toHaveBeenCalled();
  expect(f.deps.runP1).not.toHaveBeenCalled();
});

it("local deferred or unknown operations never reach transport; legitimate V3 is exact-targeted", async () => {
  const f = fixture(),
    metaId = randomUUID();
  const before = {
    name: "Before",
    destination: null,
    startDate: null,
    endDate: null,
    destinations: [],
  };
  const wire = {
    formatVersion: 3,
    operationId: metaId,
    tripId: f.tripId,
    expectedMetadataRevision: 4,
    before,
    after: { ...before, name: "After" },
  };
  f.deps.database.getAllAsync
    .mockReset()
    .mockResolvedValue([])
    .mockResolvedValueOnce([f.create])
    .mockResolvedValueOnce([
      {
        ...f.create,
        operation_type: "TRIP_METADATA_DEFERRED",
        payload_json: "{}",
      },
      {
        ...f.create,
        operation_type: "UPDATE_TRIP_METADATA",
        payload_json: "{broken",
      },
      {
        ...f.create,
        id: metaId,
        idempotency_key: metaId,
        operation_type: "UPDATE_TRIP_METADATA",
        payload_json: JSON.stringify(wire),
      },
    ]);
  await f.run();
  expect(f.deps.runMetadata).toHaveBeenCalledExactlyOnceWith({
    accountId: f.accountId,
    tripId: f.tripId,
    operationId: metaId,
  });
  expect(f.deps.runP1).not.toHaveBeenCalled();
});

it("only sends manual P1 after exact participant qualification, leaving local-private people untouched", async () => {
  const f = fixture(),
    coreId = randomUUID(),
    itemId = randomUUID();
  const c = {
    contractVersion: 2,
    intentVersion: 2,
    operationId: coreId,
    tripId: f.tripId,
    command: "CREATE_ITEM",
    target: { kind: "ITEM", id: itemId },
    baseVector: [{ kind: "ITEM", id: itemId, revision: null }],
    admission: { mode: "MANUAL", sourceIntentId: null, policyVersion: null },
    payload: {
      family: "P1",
      core: { title: "Manual plan" },
      schedule: { start: coreDateBoundary("2026-11-02") },
      ...coreDefaults("organizer"),
    },
  };
  const row = {
    ...f.create,
    id: coreId,
    entity_id: itemId,
    idempotency_key: coreId,
    entity_type: "TRIP_CORE_V2",
    operation_type: "CORE_V2_COMMAND",
    payload_json: JSON.stringify(c),
  };
  f.deps.database.getAllAsync
    .mockReset()
    .mockResolvedValue([])
    .mockResolvedValueOnce([f.create])
    .mockResolvedValueOnce([row]);
  await f.run();
  expect(f.deps.participantsReady).toHaveBeenCalledOnce();
  expect(f.deps.runP1).not.toHaveBeenCalled();
  f.deps.participantsReady.mockResolvedValue(true);
  f.deps.database.getAllAsync
    .mockResolvedValueOnce([f.create])
    .mockResolvedValueOnce([row]);
  await f.run();
  expect(f.deps.runP1).toHaveBeenCalledExactlyOnceWith({
    accountId: f.accountId,
    tripId: f.tripId,
    operationId: coreId,
  });
});

it("isolates an ordinary failed Trip without poisoning another eligible Trip", async () => {
  const f = fixture(),
    trip2 = randomUUID(),
    op2 = randomUUID(),
    second = {
      ...f.create,
      id: op2,
      trip_id: trip2,
      entity_id: trip2,
      idempotency_key: op2,
      payload_json: JSON.stringify({
        ...JSON.parse(f.create.payload_json),
        tripId: trip2,
      }),
    };
  f.deps.database.getAllAsync
    .mockReset()
    .mockResolvedValueOnce([f.create, second])
    .mockResolvedValue([]);
  f.deps.runCreate.mockRejectedValueOnce(Error("network")).mockResolvedValue({});
  const result = await f.run();
  expect(result.blockedTripIds).toEqual([f.tripId]);
  expect(f.deps.runCreate).toHaveBeenCalledTimes(2);
  expect(f.deps.recoverTripReadback).toHaveBeenCalledWith(trip2, op2);
});

it.each(["P3", "P4"] as const)(
  "normal wake qualifies only the current Manual %s checkpoint",
  async (family) => {
    const f = fixture(),
      operationId = randomUUID(),
      itemId = randomUUID();
    const command = {
      contractVersion: 2,
      intentVersion: 2,
      operationId,
      tripId: f.tripId,
      command: "CREATE_ITEM",
      target: { kind: "ITEM", id: itemId },
      baseVector: [{ kind: "ITEM", id: itemId, revision: null }],
      admission: { mode: "MANUAL", sourceIntentId: null, policyVersion: null },
      payload: {
        family,
        ...(family === "P4" ? { details: {}, places: {} } : {}),
        core: { title: "Manual Stay" },
        schedule: {
          start: coreDateBoundary("2026-11-02"),
          end: coreDateBoundary("2026-11-04"),
        },
        ...coreDefaults("member"),
      },
    };
    f.deps.participantsReady.mockResolvedValue(true);
    f.deps.database.getAllAsync
      .mockReset()
      .mockResolvedValue([])
      .mockResolvedValueOnce([f.create])
      .mockResolvedValueOnce([
        {
          ...f.create,
          id: operationId,
          entity_id: itemId,
          idempotency_key: operationId,
          entity_type: "TRIP_CORE_V2",
          operation_type: "CORE_V2_COMMAND",
          payload_json: JSON.stringify(command),
        },
      ]);
    await f.run();
    expect(f.deps.runP1).toHaveBeenCalledTimes(1);
  },
);

it.each([true, false])(
  "P3 SET_STAY_DETAILS dispatch requires verified target family (%s)",
  async (matching) => {
    const f = fixture(),
      operationId = randomUUID(),
      itemId = randomUUID();
    f.deps.isManualItem.mockImplementation(
      async (_trip, _item, family) => matching && family === "P3",
    );
    f.deps.participantsReady.mockResolvedValue(true);
    const command = {
      contractVersion: 2,
      intentVersion: 2,
      operationId,
      tripId: f.tripId,
      command: "SET_STAY_DETAILS",
      target: { kind: "ITEM", id: itemId },
      baseVector: [{ kind: "ITEM", id: itemId, revision: 1 }],
      admission: { mode: "MANUAL", sourceIntentId: null, policyVersion: null },
      payload: {
        details: {
          property_name: "QA Hotel",
          permitted_checkin_from: null,
          permitted_checkin_until: null,
          permitted_checkout_by: null,
        },
        rooms: [],
      },
    };
    f.deps.database.getAllAsync
      .mockReset()
      .mockResolvedValue([])
      .mockResolvedValueOnce([f.create])
      .mockResolvedValueOnce([
        {
          ...f.create,
          id: operationId,
          entity_id: itemId,
          idempotency_key: operationId,
          entity_type: "TRIP_CORE_V2",
          operation_type: "CORE_V2_COMMAND",
          payload_json: JSON.stringify(command),
        },
      ]);
    await f.run();
    expect(f.deps.runP1).toHaveBeenCalledTimes(matching ? 1 : 0);
  },
);

it.each([true, false])(
  "P4 SET_RENTAL_DETAILS dispatch requires verified target family (%s)",
  async (matching) => {
    const f = fixture(),
      operationId = randomUUID(),
      itemId = randomUUID();
    f.deps.isManualItem.mockImplementation(
      async (_trip, _item, family) => matching && family === "P4",
    );
    f.deps.participantsReady.mockResolvedValue(true);
    const command = {
      contractVersion: 2,
      intentVersion: 2,
      operationId,
      tripId: f.tripId,
      command: "SET_RENTAL_DETAILS",
      target: { kind: "ITEM", id: itemId },
      baseVector: [{ kind: "ITEM", id: itemId, revision: 1 }],
      admission: { mode: "MANUAL", sourceIntentId: null, policyVersion: null },
      payload: { details: { supplier: "QA Rental" }, places: {} },
    };
    f.deps.database.getAllAsync
      .mockReset()
      .mockResolvedValue([])
      .mockResolvedValueOnce([f.create])
      .mockResolvedValueOnce([
        {
          ...f.create,
          id: operationId,
          entity_id: itemId,
          idempotency_key: operationId,
          entity_type: "TRIP_CORE_V2",
          operation_type: "CORE_V2_COMMAND",
          payload_json: JSON.stringify(command),
        },
      ]);
    await f.run();
    expect(f.deps.runP1).toHaveBeenCalledTimes(matching ? 1 : 0);
  },
);

it.each([true, false])(
  "P5 dispatch requires matching family and exact edit commands (%s)",
  async (matching) => {
    for (const name of [
      "SET_ITEM_TEXT",
      "SET_ITEM_PARTICIPATION",
      "SET_TRANSPORT_DETAILS",
      "SET_ITEM_SCHEDULE",
      "SET_ITEM_PLACE",
    ]) {
      const f = fixture(),
        operationId = randomUUID(),
        itemId = randomUUID();
      f.deps.isManualItem.mockImplementation(
        async (_trip, _item, family) => matching && family === "P5",
      );
      f.deps.participantsReady.mockResolvedValue(true);
      const payload =
        name === "SET_ITEM_TEXT"
          ? { title: "Updated" }
          : name === "SET_ITEM_PARTICIPATION"
            ? { participation: coreDefaults("organizer").participation }
            : name === "SET_TRANSPORT_DETAILS"
              ? {
                  service: {
                    service_key: "a".repeat(32),
                    transport_subtype: "TRAIN",
                    attribution: "UNSPECIFIED",
                    operator_namespace: "NAME",
                    operator_issuer: "",
                    operator_value: "",
                    operator_literal: "",
                    service_number: "",
                    service_literal: "",
                    codeshare_operating_key: null,
                  },
                }
              : name === "SET_ITEM_SCHEDULE"
                ? {
                    schedule: {
                      start: coreDateBoundary("2026-11-02"),
                      end: coreDateBoundary("2026-11-03"),
                    },
                  }
                : { place: {} };
      const command = {
        contractVersion: 2,
        intentVersion: 2,
        operationId,
        tripId: f.tripId,
        command: name,
        target: { kind: "ITEM", id: itemId },
        baseVector: [{ kind: "ITEM", id: itemId, revision: 1 }],
        admission: {
          mode: "MANUAL",
          sourceIntentId: null,
          policyVersion: null,
        },
        payload,
      };
      f.deps.database.getAllAsync
        .mockReset()
        .mockResolvedValue([])
        .mockResolvedValueOnce([f.create])
        .mockResolvedValueOnce([
          {
            ...f.create,
            id: operationId,
            entity_id: itemId,
            idempotency_key: operationId,
            entity_type: "TRIP_CORE_V2",
            operation_type: "CORE_V2_COMMAND",
            payload_json: JSON.stringify(command),
          },
        ]);
      await f.run();
      expect(f.deps.runP1).toHaveBeenCalledTimes(
        matching &&
          ["SET_ITEM_TEXT", "SET_ITEM_PARTICIPATION", "SET_TRANSPORT_DETAILS"].includes(
            name,
          )
          ? 1
          : 0,
      );
    }
  },
);

it.each(["TRAIN", "BUS", "FERRY", "WATER_TAXI", "SHUTTLE", "TRANSFER"])(
  "normal P5 %s Create reuses exact existing Core worker",
  async (transportType) => {
    const f = fixture(),
      operationId = randomUUID(),
      itemId = randomUUID();
    const place = Object.fromEntries(
      Object.keys(corePlaceSchema.shape).map((k) => [k, null]),
    );
    const command = {
      contractVersion: 2,
      intentVersion: 2,
      operationId,
      tripId: f.tripId,
      command: "CREATE_ITEM",
      target: { kind: "ITEM", id: itemId },
      baseVector: [{ kind: "ITEM", id: itemId, revision: null }],
      admission: { mode: "MANUAL", sourceIntentId: null, policyVersion: null },
      payload: {
        family: "P5",
        core: { title: "Transport" },
        endpoints: {
          origin: {
            time: coreDateBoundary("2026-11-02"),
            place: { ...place, authored_label: "Station" },
          },
          destination: {
            time: { ...coreDateBoundary("2026-11-02"), local_date: null },
            place,
          },
        },
        service: {
          service_key: "a".repeat(32),
          transport_subtype: transportType,
          attribution: "UNSPECIFIED",
          operator_namespace: "NAME",
          operator_issuer: "",
          operator_value: "",
          operator_literal: "",
          service_number: "",
          service_literal: "",
          codeshare_operating_key: null,
        },
        ...coreDefaults("organizer"),
      },
    };
    f.deps.participantsReady.mockResolvedValue(true);
    f.deps.database.getAllAsync
      .mockReset()
      .mockResolvedValue([])
      .mockResolvedValueOnce([f.create])
      .mockResolvedValueOnce([
        {
          ...f.create,
          id: operationId,
          entity_id: itemId,
          idempotency_key: operationId,
          entity_type: "TRIP_CORE_V2",
          operation_type: "CORE_V2_COMMAND",
          payload_json: JSON.stringify(command),
        },
      ]);
    await f.run();
    expect(f.deps.runP1).toHaveBeenCalledOnce();
  },
);

it.each([true, false])(
  "P6 exact normal edit selection requires target family (%s)",
  async (matching) => {
    for (const [name, payload] of Object.entries(p6DispatchPayloads)) {
      const f = fixture(),
        operationId = randomUUID(),
        itemId = randomUUID();
      f.deps.isManualItem.mockImplementation(
        async (_trip, _item, family) => matching && family === "P6",
      );
      f.deps.participantsReady.mockResolvedValue(true);
      const command = {
        contractVersion: 2,
        intentVersion: 2,
        operationId,
        tripId: f.tripId,
        command: name,
        target: { kind: "ITEM", id: itemId },
        baseVector: [{ kind: "ITEM", id: itemId, revision: 1 }],
        admission: {
          mode: "MANUAL",
          sourceIntentId: null,
          policyVersion: null,
        },
        payload,
      };
      f.deps.database.getAllAsync
        .mockReset()
        .mockResolvedValue([])
        .mockResolvedValueOnce([f.create])
        .mockResolvedValueOnce([
          {
            ...f.create,
            id: operationId,
            entity_id: itemId,
            idempotency_key: operationId,
            entity_type: "TRIP_CORE_V2",
            operation_type: "CORE_V2_COMMAND",
            payload_json: JSON.stringify(command),
          },
        ]);
      await f.run();
      expect(f.deps.runP1).toHaveBeenCalledTimes(
        matching && p6DispatchCommands.includes(name) ? 1 : 0,
      );
    }
  },
);

it("P6 minimum Create uses existing formal Core worker without Source evidence", async () => {
  const f = fixture(),
    operationId = randomUUID(),
    itemId = randomUUID();
  const command = {
    contractVersion: 2,
    intentVersion: 2,
    operationId,
    tripId: f.tripId,
    command: "CREATE_ITEM",
    target: { kind: "ITEM", id: itemId },
    baseVector: [{ kind: "ITEM", id: itemId, revision: null }],
    admission: { mode: "MANUAL", sourceIntentId: null, policyVersion: null },
    payload: {
      family: "P6",
      core: { title: "Museum" },
      schedule: { start: coreDateBoundary("2026-11-02") },
      ...coreDefaults("organizer"),
    },
  };
  f.deps.participantsReady.mockResolvedValue(true);
  f.deps.database.getAllAsync
    .mockReset()
    .mockResolvedValue([])
    .mockResolvedValueOnce([f.create])
    .mockResolvedValueOnce([
      {
        ...f.create,
        id: operationId,
        entity_id: itemId,
        idempotency_key: operationId,
        entity_type: "TRIP_CORE_V2",
        operation_type: "CORE_V2_COMMAND",
        payload_json: JSON.stringify(command),
      },
    ]);
  await f.run();
  expect(f.deps.runP1).toHaveBeenCalledOnce();
});

it.each([true, false])(
  "normal P2 manual Create/authored edit uses only owning family and existing runner (%s)",
  async (matching) => {
    for (const name of [
      "CREATE_SPARSE_FLIGHT",
      "SET_AUTHORED_FLIGHT_DETAILS",
      "SET_ITEM_PARTICIPATION",
      "SET_ITEM_SCHEDULE",
      "SET_ITEM_PLACE",
    ]) {
      const f = fixture(),
        operationId = randomUUID(),
        itemId = randomUUID();
      f.deps.isManualItem.mockImplementation(
        async (_trip, _id, family) => matching && family === "P2",
      );
      f.deps.participantsReady.mockResolvedValue(true);
      const payload =
        name === "CREATE_SPARSE_FLIGHT"
          ? {
              flightNumberLiteral: "NZ5069",
              departureDate: "2026-11-02",
              ...coreDefaults("organizer"),
            }
          : name === "SET_AUTHORED_FLIGHT_DETAILS"
            ? {
                flightNumberLiteral: "NZ5069",
                origin: {
                  airportCode: "AKL",
                  name: "Auckland",
                  terminal: null,
                  time: coreDateBoundary("2026-11-02"),
                },
                destination: {
                  airportCode: null,
                  name: null,
                  terminal: null,
                  time: { ...coreDateBoundary("2026-11-02"), local_date: null },
                },
              }
            : name === "SET_ITEM_PARTICIPATION"
              ? { participation: coreDefaults("organizer").participation }
              : name === "SET_ITEM_SCHEDULE"
                ? { schedule: { start: coreDateBoundary("2026-11-02") } }
                : {
                    place: Object.fromEntries(
                      Object.keys(corePlaceSchema.shape).map((k) => [k, null]),
                    ),
                  };
      const command = {
        contractVersion: 2,
        intentVersion: 2,
        operationId,
        tripId: f.tripId,
        command: name,
        target: { kind: "ITEM", id: itemId },
        baseVector: [
          {
            kind: "ITEM",
            id: itemId,
            revision: name === "CREATE_SPARSE_FLIGHT" ? null : 1,
          },
        ],
        admission: {
          mode: "MANUAL",
          sourceIntentId: null,
          policyVersion: null,
        },
        payload,
      };
      f.deps.database.getAllAsync
        .mockReset()
        .mockResolvedValue([])
        .mockResolvedValueOnce([f.create])
        .mockResolvedValueOnce([
          {
            ...f.create,
            id: operationId,
            entity_id: itemId,
            idempotency_key: operationId,
            entity_type: "TRIP_CORE_V2",
            operation_type: "CORE_V2_COMMAND",
            payload_json: JSON.stringify(command),
          },
        ]);
      await f.run();
      expect(f.deps.runP1).toHaveBeenCalledTimes(
        name === "CREATE_SPARSE_FLIGHT" ||
          (matching &&
            ["SET_AUTHORED_FLIGHT_DETAILS", "SET_ITEM_PARTICIPATION"].includes(name))
          ? 1
          : 0,
      );
    }
  },
);

it("dispatches a server-parent Metadata operation with no local Create and keeps its original id", async () => {
  const f = fixture();
  const operationId = randomUUID();
  const before = {
    name: "Adopted",
    destination: null,
    startDate: null,
    endDate: null,
    destinations: [],
  };
  const row = {
    ...f.create,
    id: operationId,
    idempotency_key: operationId,
    operation_type: "UPDATE_TRIP_METADATA",
    payload_json: JSON.stringify({
      formatVersion: 3,
      operationId,
      tripId: f.tripId,
      expectedMetadataRevision: 0,
      before,
      after: { ...before, name: "Edited" },
    }),
  };
  f.deps.database.getAllAsync
    .mockReset()
    .mockImplementation(async (query: string) =>
      query.includes("op.operation_type='UPDATE_TRIP_METADATA'") ? [row] : [],
    );
  await f.run();
  expect(f.deps.runCreate).not.toHaveBeenCalled();
  expect(f.deps.runMetadata).toHaveBeenCalledExactlyOnceWith({
    accountId: f.accountId,
    tripId: f.tripId,
    operationId,
  });
  expect(f.deps.recoverTripReadback).toHaveBeenCalledWith(f.tripId, operationId);
  row.idempotency_key = randomUUID();
  f.deps.runMetadata.mockClear();
  await f.run();
  expect(f.deps.runMetadata).not.toHaveBeenCalled();
});

it("dispatches the explicit server-parent Person unchanged through the owning runner", async () => {
  const f = fixture(),
    operationId = randomUUID(),
    personId = randomUUID(),
    parentId = randomUUID();
  const request = {
    version: 1,
    operationId,
    tripId: f.tripId,
    personId,
    tripCreateOperationId: parentId,
    displayName: "Synthetic Person",
    dataOwnership: "CLOUD_SHARED_AUTHORED",
  };
  const row = {
    ...f.create,
    id: operationId,
    idempotency_key: operationId,
    entity_id: personId,
    entity_type: "TRIP_PERSON",
    operation_type: "TRIP_PERSON_CLOUD_CREATE",
    payload_json: JSON.stringify(request),
  };
  f.deps.database.getAllAsync
    .mockReset()
    .mockImplementation(async (query: string) =>
      query.includes("op.operation_type='UPDATE_TRIP_METADATA'") ? [row] : [],
    );
  await f.run();
  expect(f.deps.runPerson).toHaveBeenCalledExactlyOnceWith({
    accountId: f.accountId,
    tripId: f.tripId,
    operationId,
  });
  expect(f.deps.runCreate).not.toHaveBeenCalled();
  expect(row.payload_json).toBe(JSON.stringify(request));
  row.entity_id = randomUUID();
  f.deps.runPerson.mockClear();
  await f.run();
  expect(f.deps.runPerson).not.toHaveBeenCalled();
});

it.each([false, true])("keeps an older rejected Person first only when the newer write depends on it (%s)", async (hasDependency) => {
  const db = new DatabaseSync(":memory:");
  try {
    const f = fixture();
    const queuedPerson = (status: string, createdAt: string) => {
      const operationId = randomUUID();
      const personId = randomUUID();
      const payload = JSON.stringify({
        version: 2, tripId: f.tripId, operationId, personId, expectedEpoch: randomUUID(),
        expectedAccessRevision: 1, displayName: "QA Traveler", dataOwnership: "CLOUD_SHARED_AUTHORED",
      });
      return { operationId, personId, payload, status, createdAt };
    };
    const stale = queuedPerson("CONFLICT", "2026-12-02T00:00:00Z");
    const fresh = queuedPerson("PENDING", "2026-12-02T00:01:00Z");
    db.exec(`
      CREATE TABLE local_trip_containers(account_id, id);
      CREATE TABLE trip_core_scopes(account_id, trip_id, revoked);
      CREATE TABLE sync_operations(
        id, owner_user_id, trip_id, entity_id, idempotency_key, entity_type,
        operation_type, status, payload_json, created_at, last_error_code, last_attempt_at, dependency_operation_id
      );
    `);
    const insert = db.prepare("INSERT INTO sync_operations VALUES (?, ?, ?, ?, ?, 'TRIP_PERSON', 'TRIP_PERSON_CLOUD_CREATE', ?, ?, ?, ?, ?, ?)");
    for (const row of [stale, fresh]) {
      const rejected = row === stale;
      insert.run(
        row.operationId, f.accountId, f.tripId, row.personId, row.operationId, row.status,
        row.payload, row.createdAt, rejected ? "PERSON_CREATE_STALE" : null,
        rejected ? row.createdAt : null,
        !rejected && hasDependency ? stale.operationId : null,
      );
    }
    f.deps.database.getAllAsync.mockReset().mockImplementation(async (query: string, ...args: string[]) =>
      query === serverParentQueueSql ? db.prepare(query).all(...args) : [],
    );
    const target = { accountId: f.accountId, tripId: f.tripId };
    f.deps.runPerson.mockImplementation(async ({ reconcileRejected }) => {
      if (reconcileRejected) throw Error("PERSON_RECOVERY_UNAVAILABLE");
    });

    const shouldYieldIdleReads = vi.fn(() => false);
    await f.run(shouldYieldIdleReads);

    const freshTarget = { ...target, operationId: fresh.operationId };
    const staleTarget = { ...target, operationId: stale.operationId, reconcileRejected: true };
    if (hasDependency) {
      expect(f.deps.runPerson).toHaveBeenCalledExactlyOnceWith(staleTarget);
    } else {
      expect(f.deps.runPerson.mock.calls).toEqual([
        [freshTarget], [{ ...staleTarget, shouldYieldRecovery: shouldYieldIdleReads }],
      ]);
    }
    expect(db.prepare("SELECT id, payload_json, status FROM sync_operations ORDER BY created_at").all()).toEqual([
      { id: stale.operationId, payload_json: stale.payload, status: stale.status },
      { id: fresh.operationId, payload_json: fresh.payload, status: fresh.status },
    ]);
  } finally {
    db.close();
  }
});

it.each(["none", "Core", "Person v1", "Person v2", "Person v3", "malformed Person", "incomplete Person", "foreign Trip Person", "blob Person", "unaccepted Trip"] as const)(
  "prioritizes an independent write before an idle completed Trip readback with child %s",
  async (child) => {
    const db = new DatabaseSync(":memory:");
    try {
      const f = fixture();
      const existingPerson = child === "Person v2" || child === "Person v3";
      const tripId = existingPerson || child === "unaccepted Trip" ? f.tripId : randomUUID();
      const operationId = randomUUID(), personId = randomUUID();
      const write = {
        id: operationId, trip_id: tripId, entity_id: personId, idempotency_key: operationId,
        entity_type: "TRIP_PERSON", operation_type: "TRIP_PERSON_CLOUD_CREATE", status: "PENDING",
        payload_json: JSON.stringify({
          ...(child === "Person v3" ? { version: 3 } : { version: 2, expectedAccessRevision: 1 }),
          tripId, operationId, personId, expectedEpoch: randomUUID(),
          displayName: "QA Traveler", dataOwnership: "CLOUD_SHARED_AUTHORED",
        }),
      };
      db.exec(`
        CREATE TABLE local_trip_containers(account_id, id, create_operation_id, created_at);
        CREATE TABLE sync_operations(id, owner_user_id, trip_id, entity_id, idempotency_key, entity_type, operation_type, status, payload_json);
        CREATE TABLE trip_core_scopes(account_id, trip_id, revoked);
      `);
      db.prepare("INSERT INTO local_trip_containers VALUES (?, ?, ?, ?)").run(
        f.accountId, f.tripId, f.operationId, "2026-12-02T00:00:00.000Z",
      );
      const insert = db.prepare("INSERT INTO sync_operations VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
      insert.run(f.operationId, f.accountId, f.tripId, f.tripId, f.operationId, "TRIP", "CREATE_TRIP",
        child === "unaccepted Trip" ? "PENDING" : "COMPLETED", f.create.payload_json);
      if (existingPerson || child === "unaccepted Trip") {
        insert.run(write.id, f.accountId, f.tripId, personId, write.id,
          write.entity_type, write.operation_type, write.status, write.payload_json);
      } else if (child === "Core") {
        insert.run(personId, f.accountId, f.tripId, personId, personId,
          "TRIP_CORE_V2", "CORE_V2_COMMAND", "RETRYABLE", "{}");
      } else if (child !== "none") {
        insert.run(personId, f.accountId, f.tripId, personId, personId,
          "TRIP_PERSON", "TRIP_PERSON_CLOUD_CREATE", "PENDING",
          child === "Person v1" ? JSON.stringify({
            version: 1, tripCreateOperationId: f.operationId, tripId: f.tripId,
            operationId: personId, personId, displayName: "QA Traveler",
            dataOwnership: "CLOUD_SHARED_AUTHORED",
          })
            : child === "incomplete Person" ? '{"version":2}'
            : child === "foreign Trip Person" ? JSON.stringify({ ...JSON.parse(write.payload_json), operationId: personId })
            : child === "blob Person" ? Buffer.from(write.payload_json)
            : '{"version":');
      }
      f.deps.database.getAllAsync.mockReset().mockImplementation(async (query: string, ...args: string[]) => {
        if (query === serverParentQueueSql) return [write];
        if (query.includes("FROM local_trip_containers trip JOIN sync_operations"))
          return db.prepare(query).all(...args);
        return [];
      });

      await f.run();

      expect(f.deps.runPerson).toHaveBeenCalledExactlyOnceWith({ accountId: f.accountId, tripId, operationId });
      expect(f.deps.recoverTripReadback).toHaveBeenCalledWith(f.tripId, f.operationId);
      const writeAt = f.deps.runPerson.mock.invocationCallOrder[0]!;
      const readAt = f.deps.recoverTripReadback.mock.invocationCallOrder[0]!;
      expect(writeAt < readAt).toBe(child === "none" || existingPerson);
    } finally {
      db.close();
    }
  },
);

it("finishes the active cold read then yields the remaining idle Trips to a later wake", async () => {
  const f = fixture();
  const otherTripId = randomUUID();
  const otherOperationId = randomUUID();
  f.deps.database.getAllAsync.mockReset().mockImplementation(async (query: string) =>
    query.includes("FROM local_trip_containers trip JOIN sync_operations")
      ? [
          { ...f.create, status: "COMPLETED", pending_children_json: "[]" },
          {
            ...f.create,
            id: otherOperationId,
            trip_id: otherTripId,
            entity_id: otherTripId,
            idempotency_key: otherOperationId,
            status: "COMPLETED",
            pending_children_json: "[]",
            payload_json: JSON.stringify({ ...JSON.parse(f.create.payload_json), tripId: otherTripId }),
          },
        ]
      : [],
  );
  let workArrived = false;
  f.deps.recoverTripReadback.mockImplementationOnce(async () => {
    workArrived = true;
  });
  const wake = createNormalTripSyncWake(f.deps, {
    accountId: f.accountId,
    newTripsFrom: "2026-10-24T00:00:00.000Z",
  });

  await wake("AUTHENTICATED_ONLINE", () => workArrived);

  expect(f.deps.recoverP1Readback).toHaveBeenCalledExactlyOnceWith(f.tripId);
  expect(f.deps.recoverTripReadback).toHaveBeenCalledExactlyOnceWith(f.tripId, f.operationId);
  expect(f.deps.runCreate).toHaveBeenCalledOnce();

  workArrived = false;
  await wake("AUTHENTICATED_ONLINE", () => workArrived);
  expect(f.deps.recoverTripReadback).toHaveBeenLastCalledWith(otherTripId, otherOperationId);
});

it("uses completed server-parent Metadata only as a readback anchor without repeating a business submission", async () => {
  const f = fixture(),
    operationId = randomUUID();
  const before = {
    name: "Adopted",
    destination: null,
    startDate: null,
    endDate: null,
    destinations: [],
  };
  const row = {
    ...f.create,
    id: operationId,
    idempotency_key: operationId,
    operation_type: "UPDATE_TRIP_METADATA",
    status: "COMPLETED",
    payload_json: JSON.stringify({
      formatVersion: 3,
      operationId,
      tripId: f.tripId,
      expectedMetadataRevision: 0,
      before,
      after: { ...before, name: "Edited" },
    }),
  };
  f.deps.database.getAllAsync
    .mockReset()
    .mockImplementation(async (query: string) =>
      query.includes("op.operation_type='UPDATE_TRIP_METADATA'") ? [row] : [],
    );
  await f.run();
  expect(f.deps.runCreate).not.toHaveBeenCalled();
  expect(f.deps.runMetadata).not.toHaveBeenCalled();
  expect(f.deps.runPerson).not.toHaveBeenCalled();
  expect(f.deps.recoverTripReadback).toHaveBeenCalledExactlyOnceWith(
    f.tripId,
    operationId,
  );
});

it.each([false, true])(
  "dispatches a fresh cloud-only own P6 Edit through existing queue (manualOnly %s)",
  async (manualOnly) => {
    const f = fixture(),
      operationId = randomUUID(),
      itemId = randomUUID();
    const command = {
      contractVersion: 2,
      intentVersion: 2,
      operationId,
      tripId: f.tripId,
      command: "SET_ITEM_TEXT",
      target: { kind: "ITEM", id: itemId },
      baseVector: [{ kind: "ITEM", id: itemId, revision: 1 }],
      admission: { mode: "MANUAL", sourceIntentId: null, policyVersion: null },
      payload: { title: "Fresh P6", description: null },
    };
    f.deps.database.getAllAsync
      .mockReset()
      .mockResolvedValueOnce([])
      .mockResolvedValue([
        {
          ...f.create,
          id: operationId,
          entity_id: itemId,
          idempotency_key: operationId,
          entity_type: "TRIP_CORE_V2",
          operation_type: "CORE_V2_COMMAND",
          payload_json: JSON.stringify(command),
          attempt_count: 0,
          intent_state: "PENDING",
        },
      ]);
    f.deps.isManualItem.mockImplementation(
      async (_trip, _item, family) => family === "P6",
    );
    f.deps.participantsReady.mockResolvedValue(true);
    await createNormalTripSyncWake(f.deps, {
      accountId: f.accountId,
      newTripsFrom: "2026-10-24T00:00:00Z",
      manualOnly,
    })("AUTHENTICATED_ONLINE");
    expect(f.deps.runP1).toHaveBeenCalledExactlyOnceWith({
      accountId: f.accountId,
      tripId: f.tripId,
      operationId,
    });
    expect(f.deps.runCreate).not.toHaveBeenCalled();
  },
);

it.each([0, 1])(
  "cloud-only non-P6 MANUAL row is new-POST denied, retained attempts reach receipt recovery: attempts %s",
  async (attempts) => {
    const f = fixture(),
      operationId = randomUUID(),
      itemId = randomUUID();
    const command = {
      contractVersion: 2,
      intentVersion: 2,
      operationId,
      tripId: f.tripId,
      command: "SET_ITEM_TEXT",
      target: { kind: "ITEM", id: itemId },
      baseVector: [{ kind: "ITEM", id: itemId, revision: 1 }],
      admission: { mode: "MANUAL", sourceIntentId: null, policyVersion: null },
      payload: { title: "Retained", description: null },
    };
    f.deps.database.getAllAsync
      .mockReset()
      .mockResolvedValueOnce([])
      .mockResolvedValue([
        {
          ...f.create,
          id: operationId,
          entity_id: itemId,
          idempotency_key: operationId,
          entity_type: "TRIP_CORE_V2",
          operation_type: "CORE_V2_COMMAND",
          payload_json: JSON.stringify(command),
          attempt_count: attempts,
          intent_state: attempts ? "IN_FLIGHT" : "PENDING",
        },
      ]);
    f.deps.isManualItem.mockResolvedValue(false);
    f.deps.participantsReady.mockResolvedValue(false);
    await f.run();
    expect(f.deps.runP1).toHaveBeenCalledTimes(attempts);
    if (attempts) {
      expect(f.deps.isManualItem).not.toHaveBeenCalled();
      expect(f.deps.participantsReady).not.toHaveBeenCalled();
    }
  },
);

it("retained IN_FLIGHT intent reaches receipt recovery even if queue attempt count has not advanced", async () => {
  const f = fixture(),
    operationId = randomUUID(),
    itemId = randomUUID();
  const command = {
    contractVersion: 2,
    intentVersion: 2,
    operationId,
    tripId: f.tripId,
    command: "SET_ITEM_TEXT",
    target: { kind: "ITEM", id: itemId },
    baseVector: [{ kind: "ITEM", id: itemId, revision: 1 }],
    admission: { mode: "MANUAL", sourceIntentId: null, policyVersion: null },
    payload: { title: "Original", description: null },
  };
  f.deps.database.getAllAsync
    .mockReset()
    .mockResolvedValueOnce([])
    .mockResolvedValue([
      {
        ...f.create,
        id: operationId,
        entity_id: itemId,
        idempotency_key: operationId,
        entity_type: "TRIP_CORE_V2",
        operation_type: "CORE_V2_COMMAND",
        payload_json: JSON.stringify(command),
        attempt_count: 0,
        intent_state: "IN_FLIGHT",
      },
    ]);
  await f.run();
  expect(f.deps.runP1).toHaveBeenCalledExactlyOnceWith({
    accountId: f.accountId,
    tripId: f.tripId,
    operationId,
  });
  expect(f.deps.isManualItem).not.toHaveBeenCalled();
});

it.each(["P2", "P3", "P4"] as const)(
  "cloud-only own %s finite edit commands use the original normal queue",
  async (family) => {
    const detailCommand = {
      P2: "SET_AUTHORED_FLIGHT_DETAILS",
      P3: "SET_STAY_DETAILS",
      P4: "SET_RENTAL_DETAILS",
    } as const;
    for (const commandType of ["SET_ITEM_TEXT", detailCommand[family]]) {
      const f = fixture(),
        operationId = randomUUID(),
        itemId = randomUUID();
      const payload =
        commandType === "SET_ITEM_TEXT"
          ? family === "P2"
            ? { description: "Own accepted edit" }
            : { title: "Own accepted edit", description: null }
          : family === "P3"
            ? { details: { property_name: "Own lodge" }, rooms: [] }
            : family === "P4"
              ? { details: { supplier: "Own rental" }, places: {} }
              : { patch: { flightNumberLiteral: "NZ127" } };
      const command = {
        contractVersion: 2,
        intentVersion: 2,
        operationId,
        tripId: f.tripId,
        command: commandType,
        target: { kind: "ITEM", id: itemId },
        baseVector: [{ kind: "ITEM", id: itemId, revision: 1 }],
        admission: { mode: "MANUAL", sourceIntentId: null, policyVersion: null },
        payload,
      };
      f.deps.database.getAllAsync
        .mockReset()
        .mockResolvedValueOnce([])
        .mockResolvedValue([
          {
            ...f.create,
            id: operationId,
            entity_id: itemId,
            idempotency_key: operationId,
            entity_type: "TRIP_CORE_V2",
            operation_type: "CORE_V2_COMMAND",
            payload_json: JSON.stringify(command),
            attempt_count: 0,
            intent_state: "PENDING",
          },
        ]);
      f.deps.isManualItem.mockImplementation(
        async (_trip, _item, requested) => requested === family,
      );
      f.deps.participantsReady.mockResolvedValue(true);
      await createNormalTripSyncWake(f.deps, {
        accountId: f.accountId,
        newTripsFrom: "2026-10-24T00:00:00Z",
        manualOnly: true,
      })("AUTHENTICATED_ONLINE");
      expect(f.deps.runP1).toHaveBeenCalledExactlyOnceWith({
        accountId: f.accountId,
        tripId: f.tripId,
        operationId,
      });
      expect(f.deps.runCreate).not.toHaveBeenCalled();
    }
  },
);

it.each([
  { localTrip: true, attempted: false },
  { localTrip: false, attempted: false },
  { localTrip: true, attempted: true },
  { localTrip: false, attempted: true },
])("routes an ordinary P2 patch through the original worker (local Trip $localTrip, attempted $attempted)", async ({ localTrip, attempted }) => {
  const f = fixture();
  const operationId = randomUUID();
  const itemId = randomUUID();
  const command = {
    contractVersion: 2, intentVersion: 2, operationId, tripId: f.tripId,
    command: "SET_AUTHORED_FLIGHT_DETAILS", target: { kind: "ITEM", id: itemId },
    baseVector: [{ kind: "ITEM", id: itemId, revision: 5 }],
    admission: { mode: "MANUAL", sourceIntentId: null, policyVersion: null },
    payload: { patch: { flightNumberLiteral: "NZ127" } },
  };
  const queued = {
    ...f.create, id: operationId, entity_id: itemId, idempotency_key: operationId,
    entity_type: "TRIP_CORE_V2", operation_type: "CORE_V2_COMMAND",
    payload_json: JSON.stringify(command), status: "PENDING",
    attempt_count: attempted ? 1 : 0, intent_state: attempted ? "IN_FLIGHT" : "PENDING",
  };
  f.deps.database.getAllAsync.mockReset()
    .mockResolvedValueOnce(localTrip ? [f.create] : [])
    .mockResolvedValueOnce(localTrip ? [queued] : [])
    .mockResolvedValueOnce(localTrip ? [] : [queued]).mockResolvedValue([]);
  f.deps.isManualItem.mockImplementation(async (_trip, _id, family) => !attempted && family === "P2");
  f.deps.participantsReady.mockResolvedValue(!attempted);
  await f.run();
  if (attempted) {
    expect(f.deps.isManualItem).not.toHaveBeenCalled();
    expect(f.deps.participantsReady).not.toHaveBeenCalled();
  } else {
    expect(f.deps.isManualItem).toHaveBeenCalledWith(f.tripId, itemId, "P2", command);
  }
  expect(f.deps.runP1).toHaveBeenCalledExactlyOnceWith({
    accountId: f.accountId, tripId: f.tripId, operationId,
  });
});

it("keeps typed Instruction rows closed by default for both normal Trip and cloud-only selectors", async () => {
  for (const localTrip of [true, false]) {
    const f = fixture(),
      i = instructionQueueRow(f);
    f.deps.database.getAllAsync
      .mockReset()
      .mockResolvedValueOnce(localTrip ? [f.create] : [])
      .mockResolvedValueOnce(localTrip ? [i.row] : [])
      .mockResolvedValueOnce(localTrip ? [] : [i.row])
      .mockResolvedValue([]);
    f.deps.isManualItem.mockResolvedValue(true);
    f.deps.participantsReady.mockResolvedValue(true);
    await f.run();
    expect(f.deps.runP1).not.toHaveBeenCalled();
  }
});

it("uses the resolved parent for existing P3 checks and retains true entry/operation identity", async () => {
  for (const localTrip of [true, false]) {
    const f = fixture(),
      i = instructionQueueRow(f);
    const resolver = vi
      .fn()
      .mockResolvedValue({ parentItemId: i.itemId, family: "P3", section: "ARRIVAL" });
    f.deps.database.getAllAsync
      .mockReset()
      .mockResolvedValueOnce(localTrip ? [f.create] : [])
      .mockResolvedValueOnce(localTrip ? [i.row] : [])
      .mockResolvedValueOnce(localTrip ? [] : [i.row])
      .mockResolvedValue([]);
    f.deps.isManualItem.mockImplementation(
      async (_trip, itemId, family) => itemId === i.itemId && family === "P3",
    );
    f.deps.participantsReady.mockResolvedValue(true);
    await createNormalTripSyncWake(
      {
        ...f.deps,
        instructionSubmissionEnabled: () => true,
        resolveInstructionParent: resolver,
      },
      {
        accountId: f.accountId,
        newTripsFrom: "2026-10-24T00:00:00.000Z",
      },
    )("AUTHENTICATED_ONLINE");
    expect(resolver).toHaveBeenCalledWith(f.tripId, i.command);
    expect(f.deps.isManualItem).toHaveBeenCalledWith(f.tripId, i.itemId, "P3");
    expect(f.deps.isManualItem).not.toHaveBeenCalledWith(f.tripId, i.entryId, "P3");
    expect(f.deps.runP1).toHaveBeenCalledExactlyOnceWith({
      accountId: f.accountId,
      tripId: f.tripId,
      operationId: i.row.id,
    });
  }
});

it("refuses unresolved Instruction scope and invalid queue identity without an ITEM fallback", async () => {
  for (const wrongIdentity of [false, true]) {
    const f = fixture(),
      i = instructionQueueRow(f);
    const resolver = vi.fn().mockResolvedValue(null);
    f.deps.database.getAllAsync
      .mockReset()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { ...i.row, ...(wrongIdentity ? { entity_id: randomUUID() } : {}) },
      ])
      .mockResolvedValue([]);
    f.deps.isManualItem.mockResolvedValue(true);
    await createNormalTripSyncWake(
      {
        ...f.deps,
        instructionSubmissionEnabled: () => true,
        resolveInstructionParent: resolver,
      },
      { accountId: f.accountId, newTripsFrom: "2026-10-24T00:00:00.000Z" },
    )("AUTHENTICATED_ONLINE");
    expect(f.deps.runP1).not.toHaveBeenCalled();
    if (wrongIdentity) expect(resolver).not.toHaveBeenCalled();
  }
});

it("retained Instruction recovery reaches the exact worker without requiring a new parent scope", async () => {
  const f = fixture(),
    i = instructionQueueRow(f);
  const resolver = vi.fn().mockRejectedValue(new Error("parent unavailable"));
  f.deps.database.getAllAsync
    .mockReset()
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ ...i.row, attempt_count: 1, intent_state: "IN_FLIGHT" }])
    .mockResolvedValue([]);
  await createNormalTripSyncWake(
    {
      ...f.deps,
      instructionSubmissionEnabled: () => true,
      resolveInstructionParent: resolver,
    },
    { accountId: f.accountId, newTripsFrom: "2026-10-24T00:00:00.000Z" },
  )("AUTHENTICATED_ONLINE");
  expect(resolver).not.toHaveBeenCalled();
  expect(f.deps.participantsReady).not.toHaveBeenCalled();
  expect(f.deps.runP1).toHaveBeenCalledExactlyOnceWith({
    accountId: f.accountId,
    tripId: f.tripId,
    operationId: i.row.id,
  });
});

it("PROCESSING with attempt_count zero is original receipt recovery, never an unsent authorization proof", async () => {
  const f = fixture(),
    i = instructionQueueRow(f);
  const resolver = vi.fn().mockRejectedValue(new Error("no current parent"));
  f.deps.database.getAllAsync
    .mockReset()
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([
      {
        ...i.row,
        status: "PROCESSING",
        attempt_count: 0,
        intent_state: "PENDING",
        claim_owner: "existing-claim",
        last_attempt_at: "2026-11-05T00:00:00Z",
      },
    ])
    .mockResolvedValue([]);
  await createNormalTripSyncWake(
    {
      ...f.deps,
      instructionSubmissionEnabled: () => true,
      resolveInstructionParent: resolver,
    },
    { accountId: f.accountId, newTripsFrom: "2026-10-24T00:00:00.000Z" },
  )("AUTHENTICATED_ONLINE");
  expect(resolver).not.toHaveBeenCalled();
  expect(f.deps.runP1).toHaveBeenCalledExactlyOnceWith({
    accountId: f.accountId,
    tripId: f.tripId,
    operationId: i.row.id,
  });
});

it.each(["P3", "P6", "P1", "GROUP", "NOT_READY"])(
  "selects a retained cloud-only create with resolved participant dependencies (%s)",
  async (variant) => {
    const f = fixture();
    const operationId = randomUUID();
    const itemId = randomUUID();
    const defaults = coreDefaults("member");
    const command = {
      contractVersion: 2,
      intentVersion: 2,
      operationId,
      tripId: f.tripId,
      command: "CREATE_ITEM",
      target: { kind: "ITEM", id: itemId },
      baseVector: [{ kind: "ITEM", id: itemId, revision: null }],
      admission: { mode: "MANUAL", sourceIntentId: null, policyVersion: null },
      payload: {
        family: variant === "P6" || variant === "P1" ? variant : "P3",
        core: { title: "Retained review" },
        schedule: { start: coreDateBoundary("2026-11-02"), end: coreDateBoundary("2026-11-03") },
        participation: { ...defaults.participation, selfPersonId: randomUUID() },
        acl: { ...defaults.acl, visibility: variant === "GROUP" ? "GROUP" : "PRIVATE" },
      },
    };
    f.deps.database.getAllAsync.mockReset().mockResolvedValueOnce([]).mockResolvedValue([{
      ...f.create,
      id: operationId,
      idempotency_key: operationId,
      entity_id: itemId,
      entity_type: "TRIP_CORE_V2",
      operation_type: "CORE_V2_COMMAND",
      payload_json: JSON.stringify(command),
      attempt_count: 0,
      intent_state: "PENDING",
    }]);
    f.deps.participantsReady.mockResolvedValue(variant !== "NOT_READY");
    await f.run();
    if (variant !== "NOT_READY") {
      expect(f.deps.runP1).toHaveBeenCalledExactlyOnceWith({
        accountId: f.accountId, tripId: f.tripId, operationId,
      });
    } else {
      expect(f.deps.runP1).not.toHaveBeenCalled();
    }
    expect(f.deps.runCreate).not.toHaveBeenCalled();
    expect(f.deps.isManualItem).not.toHaveBeenCalled();
  },
);

const p6DispatchPayloads = {
  SET_ITEM_TEXT: { title: "Updated activity" },
  SET_ITEM_SCHEDULE: {
    schedule: {
      start: coreDateBoundary("2026-11-02"),
      end: coreDateBoundary("2026-11-03"),
    },
  },
  SET_ITEM_PLACE: {
    place: Object.fromEntries(
      Object.keys(corePlaceSchema.shape).map((key) => [key, null]),
    ),
  },
  SET_ITEM_PARTICIPATION: {
    participation: coreDefaults("organizer").participation,
  },
  SET_ACTIVITY_DETAILS: {
    details: { session_label: "Morning", admission_note: null },
    entryPlace: null,
  },
  SET_TRANSPORT_DETAILS: { annotations: {} },
  SET_RENTAL_DETAILS: { details: {}, places: {} },
};

const p6DispatchCommands = [
  "SET_ITEM_TEXT",
  "SET_ITEM_SCHEDULE",
  "SET_ITEM_PLACE",
  "SET_ITEM_PARTICIPATION",
  "SET_ACTIVITY_DETAILS",
];

function instructionQueueRow(f: ReturnType<typeof fixture>) {
  const itemId = randomUUID(),
    entryId = randomUUID(),
    operationId = randomUUID();
  const command = {
    contractVersion: 2,
    intentVersion: 2,
    operationId,
    tripId: f.tripId,
    command: "APPEND_INSTRUCTION",
    target: { kind: "INSTRUCTION", id: entryId },
    baseVector: [
      { kind: "INSTRUCTION", id: entryId, revision: null },
      { kind: "ITEM", id: itemId, revision: 1 },
    ],
    admission: { mode: "MANUAL", sourceIntentId: null, policyVersion: null },
    payload: {
      itemId,
      section: "ARRIVAL",
      body: "Reception bell",
      sensitivity: "NORMAL",
      sourceRepresentationId: null,
      acl: { visibility: "GROUP", people: [] },
    },
  };
  return {
    itemId,
    entryId,
    command,
    row: {
      id: operationId,
      trip_id: f.tripId,
      entity_id: entryId,
      idempotency_key: operationId,
      entity_type: "TRIP_CORE_V2",
      operation_type: "CORE_V2_COMMAND",
      payload_json: JSON.stringify(command),
    },
  };
}

it("selects the independent Flight Journey operation without original Trip CREATE lineage", async () => {
  const f = fixture();
  const operationId = randomUUID();
  const journeyId = randomUUID();
  const itemIds = [randomUUID(), randomUUID()];
  const command = {
    contractVersion: 2,
    intentVersion: 2,
    operationId,
    tripId: f.tripId,
    command: "SET_FLIGHT_JOURNEY",
    admission: { mode: "MANUAL", sourceIntentId: null, policyVersion: null },
    target: { kind: "FLIGHT_JOURNEY", id: journeyId },
    baseVector: [
      { kind: "FLIGHT_JOURNEY", id: journeyId, revision: null },
      ...[...itemIds].sort().map((id) => ({ kind: "ITEM", id, revision: 2 })),
    ],
    payload: { itemIds },
  };
  f.deps.database.getAllAsync.mockReset().mockResolvedValueOnce([]).mockResolvedValue([
    {
      id: operationId,
      trip_id: f.tripId,
      entity_id: journeyId,
      idempotency_key: operationId,
      entity_type: "TRIP_CORE_V2",
      operation_type: "CORE_V2_COMMAND",
      status: "DEPENDENCY_BLOCKED",
      payload_json: JSON.stringify(command),
    },
  ]);
  f.deps.participantsReady.mockResolvedValue(true);
  await f.run();
  expect(f.deps.runP1).toHaveBeenCalledExactlyOnceWith({
    accountId: f.accountId,
    tripId: f.tripId,
    operationId,
  });
  expect(f.deps.isManualItem).not.toHaveBeenCalled();
});

it.each(["LINK_EXPENSE", "UNLINK_EXPENSE", "RETAINED"] as const)(
  "wakes the original %s relation using the owning Item for new admission",
  async (variant) => {
    const f = fixture();
    const operationId = randomUUID(), itemId = randomUUID(), linkId = randomUUID();
    const recovering = variant === "RETAINED";
    const unlink = variant === "UNLINK_EXPENSE";
    const command = {
      contractVersion: 2, intentVersion: 2, operationId, tripId: f.tripId,
      command: unlink ? "UNLINK_EXPENSE" : "LINK_EXPENSE",
      target: { kind: "EXPENSE_LINK", id: linkId },
      baseVector: [{ kind: "EXPENSE_LINK", id: linkId, revision: unlink ? 1 : null },
        { kind: "ITEM", id: itemId, revision: unlink ? 2 : 1 }],
      admission: { mode: "MANUAL", sourceIntentId: null, policyVersion: null },
      payload: { expenseId: randomUUID(), targetKind: "ITEM", targetId: itemId, expectedExpenseRevision: 1 },
    };
    f.deps.database.getAllAsync.mockReset().mockResolvedValueOnce([]).mockResolvedValue([{
      ...f.create, id: operationId, entity_id: linkId, idempotency_key: operationId,
      entity_type: "TRIP_CORE_V2", operation_type: "CORE_V2_COMMAND",
      payload_json: JSON.stringify(command), attempt_count: recovering ? 1 : 0,
      intent_state: recovering ? "IN_FLIGHT" : "PENDING",
    }]);
    f.deps.isAcceptedExpenseItem.mockImplementation(async (_trip, id) => !recovering && id === itemId);
    f.deps.participantsReady.mockResolvedValue(!recovering);
    await f.run();
    expect(f.deps.runP1).toHaveBeenCalledExactlyOnceWith({
      accountId: f.accountId, tripId: f.tripId, operationId,
    });
    expect(f.deps.isManualItem).not.toHaveBeenCalled();
    if (recovering) expect(f.deps.isAcceptedExpenseItem).not.toHaveBeenCalled();
    else expect(f.deps.isAcceptedExpenseItem).toHaveBeenCalledWith(f.tripId, itemId);
  },
);

it("selects accepted relation work on an older Trip without admitting other old commands", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`
      CREATE TABLE trip_core_scopes(account_id,trip_id,revoked);
      CREATE TABLE local_trip_containers(account_id, id, create_operation_id, created_at);
      CREATE TABLE sync_operations(id, owner_user_id, trip_id, created_at, entity_type, operation_type, status);
      CREATE TABLE trip_core_pending_intents(queue_operation_id, account_id, trip_id, state, reconciled_revision, canonical_intent_text);
      INSERT INTO local_trip_containers VALUES('actor','old','old-create','2026-10-01');
    `);
    const row = db.prepare(
      "INSERT INTO sync_operations VALUES (?,?,'old','2026-10-01','TRIP_CORE_V2','CORE_V2_COMMAND','PENDING')",
    );
    const intent = db.prepare(
      "INSERT INTO trip_core_pending_intents VALUES (?,?,'old','BLOCKED',NULL,?)",
    );
    for (const [id, actor, command] of [
      ["link", "actor", "LINK_EXPENSE"], ["unlink", "actor", "UNLINK_EXPENSE"],
      ["other", "actor", "SET_ITEM_TEXT"], ["foreign", "foreign", "LINK_EXPENSE"],
    ]) {
      row.run(id, actor);
      intent.run(id, actor, JSON.stringify({ command }));
    }
    const selected = db.prepare(cloudSourceP1QueueSql).all("actor", "2026-11-01");
    expect(selected.map((r) => r.id)).toEqual(["link", "unlink"]);
  } finally {
    db.close();
  }
});

it("selects only exact document Rename operations on an older Trip and recovers the original queue ID", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const { cloudSourceP1QueueSql } = await import("./tripNormalSync");
  const f = fixture();
  const sql = new DatabaseSync(":memory:");
  try {
    sql.exec(`
      CREATE TABLE sync_operations(id,owner_user_id,trip_id,created_at,entity_id,entity_type,operation_type,idempotency_key,payload_json,status,attempt_count);
      CREATE TABLE trip_core_scopes(account_id,trip_id,revoked);
      CREATE TABLE local_trip_containers(account_id,id,create_operation_id,created_at);
      CREATE TABLE trip_core_pending_intents(queue_operation_id,account_id,trip_id,state,reconciled_revision,canonical_intent_text);
    `);
    const document = randomUUID();
    const rename = {
      contractVersion: 2,
      intentVersion: 2,
      operationId: f.operationId,
      tripId: f.tripId,
      command: "SET_ITEM_TEXT",
      target: { kind: "DOCUMENT", id: document },
      baseVector: [{ kind: "DOCUMENT", id: document, revision: 1 }],
      admission: { mode: "MANUAL", sourceIntentId: null, policyVersion: null },
      payload: { title: "Hotel" },
    };
    const insert = (owner: string, operation: string, intent: unknown) => {
      const payload = JSON.stringify(intent);
      sql
        .prepare(
          "INSERT INTO sync_operations VALUES(?,?,?,?,?,'TRIP_CORE_V2','CORE_V2_COMMAND',?,?,'PENDING',1)",
        )
        .run(operation, owner, f.tripId, "2026-10-01", document, operation, payload);
      sql
        .prepare("INSERT INTO trip_core_pending_intents VALUES(?,?,?,'IN_FLIGHT',null,?)")
        .run(operation, owner, f.tripId, payload);
    };
    sql
      .prepare("INSERT INTO local_trip_containers VALUES(?,?,?,?)")
      .run(f.accountId, f.tripId, randomUUID(), "2026-10-01");
    insert(f.accountId, f.operationId, rename);
    insert(randomUUID(), randomUUID(), rename);
    insert(f.accountId, randomUUID(), {
      command: "SET_ITEM_TEXT",
      target: { kind: "ITEM" },
    });
    const rows = sql.prepare(cloudSourceP1QueueSql).all(f.accountId, "2026-10-24");
    expect(rows.map((row) => row.id)).toEqual([f.operationId]);
    f.deps.database.getAllAsync
      .mockReset()
      .mockImplementation(async (query) => (query === cloudSourceP1QueueSql ? rows : []));
    await f.run();
    expect(f.deps.participantsReady).not.toHaveBeenCalled();
    expect(f.deps.runP1).toHaveBeenCalledExactlyOnceWith({
      accountId: f.accountId,
      tripId: f.tripId,
      operationId: f.operationId,
    });
  } finally {
    sql.close();
  }
});

it.each(["ordinary failure", "access revoked", "account changed"] as const)(
  "isolates the affected targets of a settled Trip operation failure: %s",
  async (failure) => {
    const f = fixture();
    const firstItem = randomUUID(), secondItem = randomUUID();
    const row = (itemId: string, dependency?: string) => {
      const operationId = randomUUID();
      return {
        ...f.create,
        id: operationId,
        entity_id: itemId,
        idempotency_key: operationId,
        entity_type: "TRIP_CORE_V2",
        operation_type: "CORE_V2_COMMAND",
        dependency_operation_id: dependency ?? null,
        payload_json: JSON.stringify({
          contractVersion: 2, intentVersion: 2, operationId, tripId: f.tripId,
          command: "CREATE_ITEM", target: { kind: "ITEM", id: itemId },
          baseVector: [{ kind: "ITEM", id: itemId, revision: null }],
          admission: { mode: "MANUAL", sourceIntentId: null, policyVersion: null },
          payload: {
            family: "P1", core: { title: "Fixture" },
            schedule: { start: coreDateBoundary("2026-11-02") },
            ...coreDefaults("organizer"),
          },
        }),
      };
    };
    const first = row(firstItem);
    const sameTarget = row(firstItem);
    const explicitlyDependent = row(randomUUID(), first.id);
    const downstream = row(randomUUID(), explicitlyDependent.id);
    const independent = row(secondItem);
    f.deps.database.getAllAsync.mockResolvedValueOnce([
      first, sameTarget, explicitlyDependent, downstream, independent,
    ]);
    f.deps.participantsReady.mockResolvedValue(true);
    f.deps.runP1.mockImplementationOnce(async () => {
      if (failure === "account changed") f.switchAccount();
      throw Error(failure === "access revoked" ? "CORE_ACCESS_REVOKED" : "READ_OR_DISPATCH_FAILED");
    });
    const wake = f.run();
    if (failure === "account changed") await expect(wake).rejects.toThrow("Account changed");
    else await expect(wake).resolves.toMatchObject({ blockedTripIds: [f.tripId] });
    expect(f.deps.runP1.mock.calls.map(([target]) => target.operationId))
      .toEqual(failure === "ordinary failure" ? [first.id, independent.id] : [first.id]);
  },
);

it("still reads back an earlier accepted Metadata operation after a later write for the same Trip throws", async () => {
  const f = fixture();
  const values = { name: "Original", destination: null, startDate: null, endDate: null, destinations: [] };
  const row = (status: "COMPLETED" | "PENDING", expectedMetadataRevision: number) => {
    const operationId = randomUUID();
    return {
      ...f.create, id: operationId, idempotency_key: operationId, status,
      operation_type: "UPDATE_TRIP_METADATA",
      payload_json: JSON.stringify({
        formatVersion: 3, operationId, tripId: f.tripId, expectedMetadataRevision,
        before: { ...values, name: expectedMetadataRevision ? "Accepted" : "Original" },
        after: { ...values, name: expectedMetadataRevision ? "Later edit" : "Accepted" },
      }),
    };
  };
  const prior = row("COMPLETED", 0), later = row("PENDING", 1);
  f.deps.database.getAllAsync.mockReset().mockImplementation(async (query: string) =>
    query.includes("op.operation_type='UPDATE_TRIP_METADATA'") ? [later, prior] : [],
  );
  f.deps.runMetadata.mockRejectedValueOnce(Error("TRIP_METADATA_CONFIRMED_BASE_CONFLICT"));
  await f.run();
  expect(f.deps.runMetadata).toHaveBeenCalledExactlyOnceWith({
    accountId: f.accountId, tripId: f.tripId, operationId: later.id,
  });
  expect(f.deps.recoverTripReadback).toHaveBeenCalledExactlyOnceWith(f.tripId, prior.id);
});

it("selects delete on old and cloud Trip scopes without a second local-root branch or revoked access", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`
      CREATE TABLE trip_core_scopes(account_id,trip_id,revoked);
      CREATE TABLE local_trip_containers(account_id,id,create_operation_id,created_at);
      CREATE TABLE sync_operations(id,owner_user_id,trip_id,created_at,entity_type,operation_type,status);
      CREATE TABLE trip_core_pending_intents(queue_operation_id,account_id,trip_id,state,reconciled_revision,canonical_intent_text);
      INSERT INTO local_trip_containers VALUES
        ('actor','older','old-create','2026-10-01'),
        ('actor','newer','new-create','2026-11-02');
      INSERT INTO trip_core_scopes VALUES ('actor','revoked',1);
    `);
    const row = db.prepare("INSERT INTO sync_operations VALUES (?,'actor',?,'2026-11-03','TRIP_CORE_V2','CORE_V2_COMMAND','PENDING')");
    const intent = db.prepare("INSERT INTO trip_core_pending_intents VALUES (?,'actor',?,'BLOCKED',NULL,?)");
    for (const [id, trip, command] of [
      ["old", "older", "DELETE_ITEM"], ["new", "newer", "DELETE_ITEM"],
      ["cloud", "cloud", "DELETE_ITEM"], ["revoked", "revoked", "DELETE_ITEM"],
      ["unrelated", "older", "SET_ITEM_TEXT"],
    ]) {
      row.run(id, trip);
      intent.run(id, trip, JSON.stringify({ command }));
    }
    expect(db.prepare(cloudSourceP1QueueSql).all("actor", "2026-11-01").map(row => row.id))
      .toEqual(["cloud", "old"]);
  } finally {
    db.close();
  }
});

it.each([false, true])("uses the same ordinary delete queue with original receipt recovery %s", async (recovering) => {
  const f = fixture();
  const operationId = randomUUID();
  const itemId = randomUUID();
  const command = {
    contractVersion: 2, intentVersion: 2, operationId, tripId: f.tripId,
    command: "DELETE_ITEM", target: { kind: "ITEM", id: itemId },
    baseVector: [{ kind: "ITEM", id: itemId, revision: 1 }],
    admission: { mode: "MANUAL", sourceIntentId: null, policyVersion: null },
    payload: { reason: "Synthetic test", graphHash: "a".repeat(64) },
  };
  const operation = {
    id: operationId, trip_id: f.tripId, entity_id: itemId, idempotency_key: operationId,
    entity_type: "TRIP_CORE_V2", operation_type: "CORE_V2_COMMAND",
    payload_json: JSON.stringify(command), status: recovering ? "RETRYABLE" : "PENDING",
    intent_state: recovering ? "IN_FLIGHT" : "BLOCKED", attempt_count: 0,
  };
  f.deps.database.getAllAsync.mockReset().mockImplementation(async (sql) =>
    sql === cloudSourceP1QueueSql ? [operation] : [],
  );
  f.deps.isManualItem.mockImplementation(async (_trip, _item, family) => !recovering && family === "P2");
  f.deps.participantsReady.mockResolvedValue(!recovering);
  await f.run();
  expect(f.deps.runP1).toHaveBeenCalledExactlyOnceWith({
    accountId: f.accountId, tripId: f.tripId, operationId,
  });
  if (recovering) {
    expect(f.deps.isManualItem).not.toHaveBeenCalled();
    expect(f.deps.participantsReady).not.toHaveBeenCalled();
  } else {
    expect(f.deps.isManualItem).toHaveBeenCalledWith(f.tripId, itemId, "P2", command);
  }
});

import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import {
  createTripPersonCloudCreatePgPort,
  withTripPersonCloudCreateOnTransaction,
} from "./tripPersonCloudCreatePg";
import type { CorePgLease } from "./tripCoreV2PgStorage";
function fixture() {
  const actor = randomUUID(),
    request = {
      version: 1 as const,
      operationId: randomUUID(),
      tripId: randomUUID(),
      personId: randomUUID(),
      tripCreateOperationId: randomUUID(),
      dataOwnership: "CLOUD_SHARED_AUTHORED" as const,
      displayName: "Authored",
    };
  let result: unknown = {
    receiptVersion: 1,
    actorAccountId: actor,
    request,
    person: {
      personId: request.personId,
      tripId: request.tripId,
      displayName: request.displayName,
      status: "unlinked",
      userId: null,
      participationActive: true,
      participationRevision: 0,
    },
    acceptedAt: "2026-10-24T00:00:00.000Z",
  };
  let failure: unknown;
  const query = vi.fn(async (sql: string) => {
    if (sql.includes("trip_person_cloud_")) {
      if (failure) throw failure;
      return { rows: [{ result }] };
    }
    return { rows: [] };
  });
  const lease: CorePgLease = { query, retire: vi.fn() };
  const port = createTripPersonCloudCreatePgPort({
    withLease: async (work) => work(lease),
  });
  return {
    actor,
    request,
    query,
    lease,
    port,
    result() {
      return structuredClone(result);
    },
    setResult(v: unknown) {
      result = v;
    },
    fail(code?: string, message = "private provider detail must not escape") {
      failure = code ? { code, message } : undefined;
    },
  };
}
it("uses only fixed owning SQL entrypoints and preserves exact request binding", async () => {
  const f = fixture();
  const r = await f.port.create(f.actor, f.request);
  expect(await f.port.receipt(f.actor, f.request.tripId, f.request.operationId)).toEqual(
    r,
  );
  expect(
    f.query.mock.calls
      .filter(([sql]) => sql.includes("trip_person_cloud_"))
      .every(([sql]) =>
        /^SELECT public.trip_person_cloud_create_(command|result)\(/.test(sql),
      ),
  ).toBe(true);
  expect(f.query).toHaveBeenCalledWith("COMMIT");
});
it("does not send v2 to SQL until the owning implementation is explicitly qualified", async () => {
  const f = fixture();
  const { tripCreateOperationId: _, ...common } = f.request;
  const request = {
    ...common,
    version: 2 as const,
    expectedEpoch: randomUUID(),
    expectedAccessRevision: 1,
  };
  await expect(f.port.create(f.actor, request)).rejects.toMatchObject({
    status: 503,
    code: "PERSON_CREATE_V2_CLOSED",
  });
  expect(f.query).not.toHaveBeenCalled();
});

it("uses the same SQL command and receipt for v2 and does not substitute operation IDs", async () => {
  const f = fixture();
  const { tripCreateOperationId: _, ...common } = f.request;
  const request = {
    ...common,
    version: 2 as const,
    expectedEpoch: randomUUID(),
    expectedAccessRevision: 4,
  };
  const old = f.result() as Record<string, unknown>;
  f.setResult({ ...old, receiptVersion: 2, request });
  const port = createTripPersonCloudCreatePgPort(
    { withLease: (work) => work(f.lease) },
    { existingOwnerV2: true },
  );
  const result = await port.create(f.actor, request);
  expect(f.query).toHaveBeenCalledWith(
    "SELECT public.trip_person_cloud_create_command($1::uuid,$2::uuid,$3::uuid,$4::jsonb) AS result",
    [f.actor, request.tripId, request.operationId, JSON.stringify(request)],
  );
  expect(await f.port.receipt(f.actor, request.tripId, request.operationId)).toEqual(
    result,
  );
  f.fail("40001", "PERSON_CREATE_STALE");
  await expect(port.create(f.actor, request)).rejects.toMatchObject({
    status: 409,
    code: "PERSON_CREATE_STALE",
  });
  expect(f.query).toHaveBeenLastCalledWith("ROLLBACK");
});
it.each([
  ["PT409", "PERSON_CREATE_STALE", 409, "PERSON_CREATE_STALE"],
  ["40001", "PERSON_CREATE_OPERATION_BUSY", 503, "PERSON_CREATE_OPERATION_BUSY"],
  ["PT503", "PERSON_CREATE_OPERATION_BUSY", 503, "PERSON_CREATE_OPERATION_BUSY"],
  ["40001", "could not serialize access due to concurrent update", 503, "PERSON_CREATE_UNAVAILABLE"],
  ["40P01", "deadlock detected", 503, "PERSON_CREATE_UNAVAILABLE"],
] as const)("v2 maps SQL %s and preserves the independent original receipt lookup", async (code, message, status, publicCode) => {
  const f = fixture();
  const { tripCreateOperationId: _, ...common } = f.request;
  const request = { ...common, version: 2 as const, expectedEpoch: randomUUID(), expectedAccessRevision: 4 };
  const original = { ...f.result() as Record<string, unknown>, receiptVersion: 2, request };
  f.setResult(original);
  f.fail(code, message);
  const port = createTripPersonCloudCreatePgPort(
    { withLease: (work) => work(f.lease) },
    { existingOwnerV2: true },
  );
  await expect(port.create(f.actor, request)).rejects.toMatchObject({ status, code: publicCode });
  expect(f.query).toHaveBeenLastCalledWith("ROLLBACK");
  f.fail();
  expect(await port.receipt(f.actor, request.tripId, request.operationId)).toEqual(original);
  expect(f.query.mock.calls.filter(([sql]) => sql.includes("create_command"))).toHaveLength(1);
});
it.each([
  ["42501", 403],
  ["23505", 409],
  ["22023", 400],
  ["XX000", 503],
  ["40001", 503],
])("maps %s to safe typed status %s and rolls back", async (code, status) => {
  const f = fixture();
  f.fail(code as string);
  await expect(f.port.create(f.actor, f.request)).rejects.toMatchObject({ status });
  expect(f.query).toHaveBeenCalledWith("ROLLBACK");
  expect(f.query).not.toHaveBeenCalledWith("COMMIT");
});
it("does not commit a forged Actor/Person receipt", async () => {
  const f = fixture();
  f.setResult({
    receiptVersion: 1,
    actorAccountId: randomUUID(),
    request: f.request,
    person: {
      personId: f.request.personId,
      tripId: f.request.tripId,
      displayName: f.request.displayName,
      status: "unlinked",
      userId: null,
      participationActive: true,
      participationRevision: 0,
    },
    acceptedAt: "2026-10-24T00:00:00.000Z",
  });
  await expect(f.port.create(f.actor, f.request)).rejects.toMatchObject({
    status: 503,
    code: "PERSON_RECEIPT_BINDING",
  });
  expect(f.query).toHaveBeenCalledWith("ROLLBACK");
});

it("held port reuses exact owning SQL/readbacks without inner transaction control", async () => {
  const f = fixture();
  await withTripPersonCloudCreateOnTransaction(f.lease, async (port) => {
    const created = await port.create(f.actor, f.request);
    expect(await port.receipt(f.actor, f.request.tripId, f.request.operationId)).toEqual(
      created,
    );
  });
  expect(f.query).toHaveBeenCalledTimes(2);
  expect(
    f.query.mock.calls.every(([sql]) =>
      sql.startsWith("SELECT public.trip_person_cloud_create_"),
    ),
  ).toBe(true);
  expect(f.lease.retire).not.toHaveBeenCalled();
});
it.each(["42501", "23505", "22023", "XX000"])(
  "held port poisons the outer transaction after swallowed %s",
  async (code) => {
    const f = fixture();
    f.fail(code);
    await expect(
      withTripPersonCloudCreateOnTransaction(f.lease, async (port) => {
        await port.create(f.actor, f.request).catch(() => {});
        return "must not commit";
      }),
    ).rejects.toMatchObject({
      code:
        code === "42501"
          ? "PERSON_CREATE_FORBIDDEN"
          : code === "23505"
            ? "PERSON_CREATE_COLLISION"
            : code === "22023"
              ? "PERSON_CREATE_INVALID"
              : "PERSON_CREATE_UNAVAILABLE",
    });
    expect(f.lease.retire).toHaveBeenCalledTimes(1);
    expect(f.query).not.toHaveBeenCalledWith("COMMIT");
  },
);
it("held port rejects escaped calls without SQL", async () => {
  const f = fixture();
  let escaped!: Parameters<
    Parameters<typeof withTripPersonCloudCreateOnTransaction>[1]
  >[0];
  await withTripPersonCloudCreateOnTransaction(f.lease, async (port) => {
    escaped = port;
  });
  await expect(escaped.create(f.actor, f.request)).rejects.toMatchObject({
    code: "PERSON_TRANSACTION_RELEASED",
  });
  expect(f.query).not.toHaveBeenCalled();
});
it("unawaited work cannot let the outer transaction succeed or finish late", async () => {
  const f = fixture();
  let finish!: () => void;
  const delayed = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const query = vi.fn(async () => {
    await delayed;
    return { rows: [{ result: f.result() }] };
  });
  let pending!: Promise<unknown>;
  const retire = vi.fn();
  await expect(
    withTripPersonCloudCreateOnTransaction({ query, retire }, async (port) => {
      pending = port.create(f.actor, f.request);
    }),
  ).rejects.toMatchObject({ code: "PERSON_TRANSACTION_WORK_PENDING" });
  finish();
  await expect(pending).rejects.toMatchObject({ code: "PERSON_TRANSACTION_RELEASED" });
  expect(retire).toHaveBeenCalledTimes(1);
});
it("parallel held operations poison even if the busy rejection was swallowed", async () => {
  const f = fixture();
  await expect(
    withTripPersonCloudCreateOnTransaction(f.lease, async (port) => {
      await Promise.allSettled([
        port.create(f.actor, f.request),
        port.create(f.actor, f.request),
      ]);
    }),
  ).rejects.toMatchObject({ code: "PERSON_TRANSACTION_BUSY" });
  expect(f.lease.retire).toHaveBeenCalledTimes(1);
});
it("held port retains the receipt binding guard", async () => {
  const f = fixture();
  f.setResult(null);
  await expect(
    withTripPersonCloudCreateOnTransaction(f.lease, async (port) => {
      await port.create(f.actor, f.request);
    }),
  ).rejects.toMatchObject({ code: "PERSON_RECEIPT_MISSING" });
  expect(f.lease.retire).toHaveBeenCalledTimes(1);
});

it.each([
  ["PCA01", 409, "PERSON_CREATE_EPOCH_CHANGED"],
  ["PCA02", 409, "PERSON_CREATE_OPERATION_REUSED"],
  ["PCA03", 409, "PERSON_CREATE_IDENTITY_EXISTS"],
  ["55P03", 503, "PERSON_CREATE_BUSY"],
  ["40001", 503, "PERSON_CREATE_UNAVAILABLE"],
  ["42883", 503, "PERSON_CREATE_V3_CLOSED"],
] as const)("classifies v3 SQLSTATE %s independently of v2 stale", async (code, status, publicCode) => {
  const f = fixture();
  const { tripCreateOperationId: _, ...common } = f.request;
  const request = { ...common, version: 3 as const, expectedEpoch: randomUUID() };
  const port = createTripPersonCloudCreatePgPort({
    withLease: async (work) => work(f.lease),
  }, { existingOwnerV2: true });
  f.fail(code);
  await expect(port.additive!.create(f.actor, request)).rejects.toMatchObject({ status, code: publicCode });
  expect(f.query).toHaveBeenCalledWith("ROLLBACK");
  expect(f.query).not.toHaveBeenCalledWith("COMMIT");
});

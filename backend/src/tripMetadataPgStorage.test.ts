import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import type { CorePgConnection } from "./tripCoreV2PgStorage";
import { createTripMetadataPgStorage } from "./tripMetadataPgStorage";

const input = () => ({
  operationId: randomUUID(),
  tripId: randomUUID(),
  before: { name: "Coast", destination: null, startDate: null, endDate: null },
  after: { name: "Harbour", destination: null, startDate: null, endDate: null },
});
it("uses one owning lease and explicit transaction for create and receipt lookup", async () => {
  const create = input(),
    actor = randomUUID();
  const result = {
    ...create,
    actorAccountId: actor,
  };
  const sql: string[] = [];
  const connection: CorePgConnection = {
    withLease: async (work) =>
      work({
        retire: vi.fn(),
        query: async (query) => {
          sql.push(query);
          return {
            rows: query.includes("trip_core_finite_scope_allowed")
              ? [{ allowed: true }]
              : query.startsWith("SELECT")
                ? [{ result }]
                : [],
          };
        },
      }),
  };
  const storage = createTripMetadataPgStorage(connection);
  expect(await storage.update(actor, create)).toEqual(result);
  expect(await storage.receipt(actor, create.operationId)).toEqual(result);
  expect(sql).toEqual([
    "BEGIN",
    expect.stringContaining("trip_core_finite_scope_allowed"),
    expect.stringContaining("trip_metadata_update_command"),
    expect.stringContaining("trip_core_finite_scope_allowed"),
    "COMMIT",
    "BEGIN",
    expect.stringContaining("trip_core_finite_scope_allowed"),
    expect.stringContaining("trip_metadata_update_result"),
    expect.stringContaining("trip_core_finite_scope_allowed"),
    "COMMIT",
  ]);
});
it.each([
  ["23505", "private provider detail", 409, "TRIP_METADATA_COLLISION"],
  ["40001", "METADATA_STALE_REVISION_OR_TUPLE", 409, "TRIP_METADATA_CONFLICT"],
  ["PT409", "METADATA_STALE_REVISION_OR_TUPLE", 409, "TRIP_METADATA_CONFLICT"],
  ["40001", "could not serialize access due to concurrent update", 503, "TRIP_METADATA_UNAVAILABLE"],
  ["40P01", "deadlock detected", 503, "TRIP_METADATA_UNAVAILABLE"],
] as const)("rolls back SQL %s with its owning Metadata status", async (code, message, status, publicCode) => {
  const sql: string[] = [];
  const connection: CorePgConnection = {
    withLease: async (work) =>
      work({
        retire: vi.fn(),
        query: async (query) => {
          sql.push(query);
          if (query.includes("trip_core_finite_scope_allowed"))
            return { rows: [{ allowed: true }] };
          if (query.startsWith("SELECT"))
            throw Object.assign(new Error(message), { code });
          return { rows: [] };
        },
      }),
  };
  await expect(
    createTripMetadataPgStorage(connection).update(randomUUID(), input()),
  ).rejects.toMatchObject({
    status,
    code: publicCode,
  });
  expect(sql).toEqual([
    "BEGIN",
    expect.stringContaining("trip_core_finite_scope_allowed"),
    expect.stringContaining("trip_metadata_update_command"),
    "ROLLBACK",
  ]);
});

it.each([false, undefined])(
  "closed or absent finite scope rejects bootstrap before mutation",
  async (allowed) => {
    const sql: string[] = [];
    const connection: CorePgConnection = {
      withLease: async (work) =>
        work({
          retire: vi.fn(),
          query: async (q) => {
            sql.push(q);
            return { rows: [{ allowed }] };
          },
        }),
    };
    await expect(
      createTripMetadataPgStorage(connection).update(randomUUID(), input()),
    ).rejects.toMatchObject({ status: 503, code: "TRIP_METADATA_CLOSED" });
    expect(sql.some((q) => q.includes("trip_metadata_update_command"))).toBe(false);
    expect(sql.at(-1)).toBe("ROLLBACK");
  },
);
it("expiry during bootstrap rolls back rather than returning an accepted result", async () => {
  let checks = 0;
  const sql: string[] = [],
    actor = randomUUID(),
    request = input();
  const result = {
    ...request,
    actorAccountId: actor,
  };
  const connection: CorePgConnection = {
    withLease: async (work) =>
      work({
        retire: vi.fn(),
        query: async (q) => {
          sql.push(q);
          return {
            rows: q.includes("trip_core_finite_scope_allowed")
              ? [{ allowed: ++checks === 1 }]
              : q.includes("trip_metadata_update_command")
                ? [{ result }]
                : [],
          };
        },
      }),
  };
  await expect(
    createTripMetadataPgStorage(connection).update(actor, request),
  ).rejects.toMatchObject({ status: 503, code: "TRIP_METADATA_CLOSED" });
  expect(sql.at(-1)).toBe("ROLLBACK");
  expect(sql).not.toContain("COMMIT");
});

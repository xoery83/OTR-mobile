import { randomUUID, createHash } from "node:crypto";
import { it, expect, vi } from "vitest";
import {
  CoreCommandLockRolledBackError,
  assertBoundCorePgActor,
  createCorePgStorage,
  withCorePgStorageTransaction,
  type CorePgConnection,
  type CorePgLease,
  type CorePgTransactionContext,
} from "./tripCoreV2PgStorage";
import { executeCoreCommandV2, type CoreCommandTransaction } from "./tripCoreV2Commands";
import {
  normalP1Commands,
  normalP3Commands,
  normalP4Commands,
  normalP2SparseCommands,
  normalBetaCommands,
  normalP3InstructionCommands,
} from "./tripNormalP1Policy";
import { applyCoreCommand, emptyCoreGraph } from "../../src/domain/trip/tripCoreV2Mutation";
import { validateCoreCommand } from "../../src/domain/trip/tripCoreV2Commands";
import { coreHashValue } from "../../src/domain/trip/tripCoreV2Read";
import { coreDateBoundary } from "../../src/domain/trip/tripCoreV2Temporal";
import { coreDefaults, corePlaceSchema } from "../../src/domain/trip/tripCoreV2";
import { coreReceiptSchema } from "../../src/domain/trip/tripCoreV2Receipt";
const actor = randomUUID(),
  trip = randomUUID(),
  id = randomUUID(),
  operation = randomUUID();
const hash = async (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const command = () => ({
  contractVersion: 2,
  intentVersion: 2,
  operationId: operation,
  tripId: trip,
  command: "CREATE_SPARSE_FLIGHT",
  target: { kind: "ITEM", id },
  baseVector: [{ kind: "ITEM", id, revision: null }],
  admission: { mode: "MANUAL", sourceIntentId: null, policyVersion: null },
  payload: {
    flightNumberLiteral: "NZ5069",
    departureDate: "2026-12-14",
    ...coreDefaults("member"),
  },
});
function fixture(
  principal = "otr_trip_core_v2_gateway",
  active = true,
  gateMode?: Parameters<typeof createCorePgStorage>[3],
) {
  const queries: { sql: string; params: readonly unknown[] }[] = [],
    retire = vi.fn();
  const lease: CorePgLease = {
    retire,
    async query(sql, parameters = []) {
      queries.push({ sql, params: parameters });
      if (sql.includes("trip_core_lock_actor_scope"))
        return {
          rows: [
            {
              principal,
              role: principal,
              allowed: true,
              actor: {
                accountId: actor,
                tripId: trip,
                active,
                canManageShared: false,
                personId: null,
                personIds: [],
              },
            },
          ],
        };
      if (sql.includes("session_user AS"))
        return { rows: [{ principal, role: principal }] };
      if (sql.includes("trip_core_finite_scope_allowed"))
        return { rows: [{ allowed: true }] };
      if (sql.includes("SELECT runtime_enabled"))
        return { rows: [{ runtime_enabled: false, enabled_commands: [] }] };
      return { rows: [] };
    },
  };
  return {
    queries,
    retire,
    lease,
    storage: createCorePgStorage({ withLease: async (work) => work(lease) }, hash, undefined, gateMode),
  };
}
const commandScope = () => ({
  actorAccountId: actor,
  tripId: trip,
  operationId: randomUUID(),
  baseVector: [],
});
it.each(["confirmed rollback", "failed rollback", "commit started"] as const)(
  "only certifies a command lock timeout when rollback succeeded before commit: %s",
  async (phase) => {
    const f = fixture();
    const timeout = Object.assign(new Error("lock timeout"), { code: "55P03" });
    const query = f.lease.query.bind(f.lease);
    vi.spyOn(f.lease, "query").mockImplementation(async (sql, args, step) => {
      if (phase === "failed rollback" && sql === "ROLLBACK") throw Error("connection lost");
      if (phase === "commit started" && sql === "COMMIT") throw timeout;
      return query(sql, args, step);
    });
    const result = f.storage.withLockedCommand(commandScope(), async () => {
      if (phase !== "commit started") throw timeout;
      return null;
    });
    if (phase === "confirmed rollback") {
      await expect(result).rejects.toBeInstanceOf(CoreCommandLockRolledBackError);
      expect(f.queries.at(-1)?.sql).toBe("ROLLBACK");
    } else {
      await expect(result).rejects.toBe(timeout);
    }
    expect(f.retire).toHaveBeenCalledTimes(phase === "failed rollback" ? 1 : 0);
  },
);

it("reads Managed Consent on the owning Core transaction without taking a second lease", async () => {
  const f = fixture();
  const withLease = vi.fn(async <T>(work: (lease: CorePgLease) => Promise<T>) =>
    work(f.lease));
  const storage = createCorePgStorage({ withLease: withLease as CorePgConnection["withLease"] }, hash);
  const scope = { ...commandScope(), operationId: operation, managedMcp: true as const };
  await storage.withLockedCommand(scope, async (tx) => {
    expect(await tx.admitManagedWrite!(async (account, request, _body, consent) => {
      expect(account).toBe(actor);
      expect(request.operationId).toBe(operation);
      await consent!.query("SELECT 1");
      return false;
    }, validateCoreCommand(command()))).toBe(false);
  });
  expect(withLease).toHaveBeenCalledOnce();
  expect(f.queries.filter(({ sql }) => sql.startsWith("BEGIN"))).toHaveLength(1);
  expect(f.queries.findIndex(({ sql }) => sql === "SELECT 1")).toBeLessThan(
    f.queries.findIndex(({ sql }) => sql === "COMMIT"),
  );
});
it("composes two sequential owning commands on exactly one lease and one outer transaction", async () => {
  const f = fixture();
  const connection = {
    async withLease<T>(work: (lease: CorePgLease) => Promise<T>) {
      return work(f.lease);
    },
  };
  const withLease = vi.spyOn(connection, "withLease");
  const result = await withCorePgStorageTransaction(
    connection,
    hash,
    async ({ storage }) => {
      expect(
        await storage.withLockedCommand(commandScope(), (tx) => tx.readReceipt()),
      ).toBeNull();
      expect(
        await storage.withLockedCommand(commandScope(), (tx) => tx.readReceipt()),
      ).toBeNull();
      expect(f.queries.some((q) => q.sql === "COMMIT")).toBe(false);
      return "whole callback completed";
    },
  );
  expect(result).toBe("whole callback completed");
  expect(withLease).toHaveBeenCalledOnce();
  expect(f.queries.filter((q) => q.sql.startsWith("BEGIN"))).toHaveLength(1);
  expect(f.queries.filter((q) => q.sql === "COMMIT")).toHaveLength(1);
  expect(
    f.queries.filter((q) => q.sql.includes("trip_core_lock_actor_scope")),
  ).toHaveLength(2);
});
it("rejects the wrong Gateway before exposing the transaction callback", async () => {
  const f = fixture("service_role"),
    work = vi.fn();
  await expect(
    withCorePgStorageTransaction({ withLease: (fn) => fn(f.lease) }, hash, work),
  ).rejects.toThrow("CORE_PRINCIPAL_UNAVAILABLE");
  expect(work).not.toHaveBeenCalled();
  expect(f.queries.some(({ sql }) => sql.includes("trip_import_scope_lock"))).toBe(false);
  expect(f.queries.at(-1)?.sql).toBe("ROLLBACK");
});
it("binds scope and takes both ordered locks in one round trip before checking the operation", async () => {
  const f = fixture();
  const scope = commandScope();
  await f.storage.withLockedCommand(scope, async (tx) => {
    expect(tx.actor).toMatchObject({ accountId: actor, tripId: trip });
  });
  const scopes = f.queries.filter(({ sql }) => sql.includes("trip_core_finite_scope_allowed"));
  expect(scopes).toHaveLength(2);
  const [initial, final] = scopes;
  expect(initial.sql).toMatch(/checked AS MATERIALIZED[\s\S]+source_scope AS MATERIALIZED[\s\S]+trip_import_scope_lock[\s\S]+FROM checked WHERE allowed IS TRUE[\s\S]+CASE WHEN source_scope.bound_actor IS NOT NULL[\s\S]+trip_core_lock_actor_scope/);
  expect(initial.params).toEqual([actor, trip, scope.operationId, null]);
  expect(final.sql).not.toContain("trip_core_lock_actor_scope");
  const operation = f.queries.find(({ params }) =>
    params?.[0] === `otr-core2-operation:${actor}:${scope.operationId}`,
  )!;
  expect(f.queries.indexOf(initial)).toBeLessThan(f.queries.indexOf(operation));
  expect(f.queries.indexOf(operation)).toBeLessThan(f.queries.indexOf(final));
  expect(f.queries.at(-1)?.sql).toBe("COMMIT");
});
it("rolls back when the owning Actor scope rejects after the Source lock", async () => {
  const f = fixture(), query = f.lease.query, work = vi.fn();
  f.lease.query = async (sql, params) => {
    const result = await query(sql, params);
    if (sql.includes("trip_core_lock_actor_scope"))
      throw new Error("CORE_SCOPE_MISMATCH");
    return result;
  };
  await expect(f.storage.withLockedCommand(commandScope(), work)).rejects.toThrow("CORE_SCOPE_MISMATCH");
  expect(work).not.toHaveBeenCalled();
  expect(f.queries.at(-1)?.sql).toBe("ROLLBACK");
});
it("rolls back when a SET fails after the combined BEGIN reaches PostgreSQL", async () => {
  const f = fixture(), work = vi.fn(), query = f.lease.query;
  f.lease.query = async (sql, parameters) => {
    const result = await query(sql, parameters);
    if (sql.startsWith("BEGIN") && sql.includes("SET LOCAL lock_timeout"))
      throw new Error("transaction setup failed");
    return result;
  };
  await expect(
    withCorePgStorageTransaction({ withLease: (fn) => fn(f.lease) }, hash, work),
  ).rejects.toThrow("transaction setup failed");
  expect(work).not.toHaveBeenCalled();
  expect(f.queries.at(-1)?.sql).toBe("ROLLBACK");
});

it("rolls back earlier work when a later command fails even if the callback catches it", async () => {
  const f = fixture();
  await expect(
    withCorePgStorageTransaction(
      { withLease: (fn) => fn(f.lease) },
      hash,
      async ({ storage }) => {
        await storage.withLockedCommand(commandScope(), (tx) => tx.readReceipt());
        await storage
          .withLockedCommand(commandScope(), async () => {
            throw Error("CAS_FAILURE");
          })
          .catch(() => {});
        return "must not be committed";
      },
    ),
  ).rejects.toThrow("CAS_FAILURE");
  expect(f.queries.some((q) => q.sql === "COMMIT")).toBe(false);
  expect(f.queries.at(-1)?.sql).toBe("ROLLBACK");
});
it("stops escaped storage, transaction and lease ports before any post-commit query", async () => {
  const f = fixture();
  let escaped!: CorePgTransactionContext;
  let transaction!: CoreCommandTransaction;
  await withCorePgStorageTransaction(
    { withLease: (fn) => fn(f.lease) },
    hash,
    async (context) => {
      escaped = context;
      await context.storage.withLockedCommand(commandScope(), async (tx) => {
        transaction = tx;
      });
    },
  );
  const queries = f.queries.length;
  await expect(
    escaped.storage.withLockedCommand(commandScope(), async () => null),
  ).rejects.toThrow("CORE_TRANSACTION_RELEASED");
  await expect(escaped.lease.query("SELECT 1")).rejects.toThrow(
    "CORE_TRANSACTION_RELEASED",
  );
  await expect(transaction.readReceipt()).rejects.toThrow("CORE_TRANSACTION_RELEASED");
  expect(() => escaped.lease.retire()).toThrow("CORE_TRANSACTION_RELEASED");
  expect(f.queries).toHaveLength(queries);
});
it.each(["BEGIN", "COMMIT", "ROLLBACK", "SAVEPOINT nested"])(
  "rejects inner transaction ownership %s without suppressing it",
  async (sql) => {
    const f = fixture();
    await expect(
      withCorePgStorageTransaction(
        { withLease: (fn) => fn(f.lease) },
        hash,
        async ({ lease }) => {
          await lease.query(sql);
        },
      ),
    ).rejects.toThrow("CORE_TRANSACTION_OWNER_REQUIRED");
    expect(f.queries.some((q) => q.sql === "COMMIT")).toBe(false);
    expect(f.queries.filter((q) => q.sql.startsWith("BEGIN"))).toHaveLength(1);
    expect(f.queries.at(-1)?.sql).toBe("ROLLBACK");
  },
);
it("refuses overlapping commands and cannot commit after the overlap was caught", async () => {
  const f = fixture();
  let release!: () => void, started!: () => void;
  const ready = new Promise<void>((resolve) => (started = resolve));
  await expect(
    withCorePgStorageTransaction(
      { withLease: (fn) => fn(f.lease) },
      hash,
      async ({ storage }) => {
        const first = storage.withLockedCommand(commandScope(), async () => {
          started();
          await new Promise<void>((resolve) => (release = resolve));
        });
        await ready;
        await expect(
          storage.withLockedCommand(commandScope(), async () => null),
        ).rejects.toThrow("CORE_TRANSACTION_COMMAND_BUSY");
        release();
        await first;
      },
    ),
  ).rejects.toThrow("CORE_TRANSACTION_COMMAND_BUSY");
  expect(f.queries.some((q) => q.sql === "COMMIT")).toBe(false);
});
it("does not commit callback work that returned without awaiting a Core command", async () => {
  const f = fixture();
  let pending!: Promise<unknown>;
  await expect(
    withCorePgStorageTransaction(
      { withLease: (fn) => fn(f.lease) },
      hash,
      async ({ storage }) => {
        pending = storage.withLockedCommand(commandScope(), (tx) => tx.readReceipt());
      },
    ),
  ).rejects.toThrow("CORE_TRANSACTION_WORK_PENDING");
  await expect(pending).rejects.toThrow("CORE_TRANSACTION_RELEASED");
  expect(f.queries.some((q) => q.sql === "COMMIT")).toBe(false);
  expect(f.queries.at(-1)?.sql).toBe("ROLLBACK");
});
it("rolls back a caught pre-SQL method validation failure", async () => {
  const f = fixture();
  await expect(
    withCorePgStorageTransaction(
      { withLease: (fn) => fn(f.lease) },
      hash,
      async ({ storage }) =>
        storage.withLockedCommand(commandScope(), async (tx) => {
          await tx.commit(null, {} as never, "invalid").catch(() => undefined);
        }),
    ),
  ).rejects.toThrow();
  expect(f.queries.some((q) => q.sql === "COMMIT")).toBe(false);
  expect(f.queries.at(-1)?.sql).toBe("ROLLBACK");
});
it("rejects a previous command's method while the outer transaction is still active", async () => {
  const f = fixture();
  let old!: CoreCommandTransaction;
  await expect(
    withCorePgStorageTransaction(
      { withLease: (fn) => fn(f.lease) },
      hash,
      async ({ storage }) => {
        await storage.withLockedCommand(commandScope(), async (tx) => {
          old = tx;
        });
        await storage.withLockedCommand(commandScope(), async () => {
          await old.readReceipt().catch(() => undefined);
        });
      },
    ),
  ).rejects.toThrow("CORE_COMMAND_RELEASED");
  expect(f.queries.some((q) => q.sql === "COMMIT")).toBe(false);
});
it("does not commit an unawaited transaction method", async () => {
  const f = fixture();
  let pending!: Promise<unknown>;
  await expect(
    withCorePgStorageTransaction(
      { withLease: (fn) => fn(f.lease) },
      hash,
      async ({ storage }) =>
        storage.withLockedCommand(commandScope(), async (tx) => {
          pending = tx.readReceipt();
        }),
    ),
  ).rejects.toThrow("CORE_TRANSACTION_WORK_PENDING");
  await pending.catch(() => undefined);
  expect(f.queries.some((q) => q.sql === "COMMIT")).toBe(false);
});
it.each([
  "/* note */ COMMIT",
  "-- note\nCOMMIT",
  "SELECT 1; COMMIT",
  "PREPARE TRANSACTION 'probe'",
])("rejects disguised transaction control %s", async (sql) => {
  const f = fixture();
  await expect(
    withCorePgStorageTransaction(
      { withLease: (fn) => fn(f.lease) },
      hash,
      async ({ lease }) => {
        await lease.query(sql).catch(() => undefined);
      },
    ),
  ).rejects.toThrow("CORE_TRANSACTION_OWNER_REQUIRED");
  expect(f.queries.some((q) => q.sql === sql || q.sql === "COMMIT")).toBe(false);
});
it("does not commit a method paused in receipt hashing before its first SQL", async () => {
  const f = await manualSparseFixture();
  let release!: () => void, started!: () => void, pending!: Promise<unknown>;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  const ready = new Promise<void>((resolve) => {
    started = resolve;
  });
  const delayedHash = async (bytes: Uint8Array) => {
    started();
    await waiting;
    return hash(bytes);
  };
  try {
    await expect(
      withCorePgStorageTransaction(
        { withLease: (fn) => fn(f.lease) },
        delayedHash,
        async ({ storage }) =>
          storage.withLockedCommand(commandScope(), async (tx) => {
            pending = tx.commit(null, f.receipt as never, "intent");
            await ready;
          }),
      ),
    ).rejects.toThrow("CORE_TRANSACTION_WORK_PENDING");
    expect(f.queries.some((q) => q.sql === "COMMIT" || q.sql.startsWith("INSERT"))).toBe(
      false,
    );
  } finally {
    release();
  }
  await expect(pending).rejects.toThrow("CORE_TRANSACTION_RELEASED");
});
it("checks dedicated principal and rolls back before any foreign actor/table access", async () => {
  const f = fixture("service_role");
  await expect(
    executeCoreCommandV2(f.storage, actor, trip, command(), hash),
  ).rejects.toThrow("CORE_PRINCIPAL_UNAVAILABLE");
  expect(f.queries.at(-1)?.sql).toBe("ROLLBACK");
  expect(f.queries.some((q) => q.sql.includes("pg_advisory_xact_lock") || q.sql.includes("SELECT id,body"))).toBe(false);
});
it("keeps fresh closed writes unavailable without an invented receipt or root mutation", async () => {
  const f = fixture();
  await expect(
    executeCoreCommandV2(f.storage, actor, trip, command(), hash),
  ).rejects.toThrow("CORE_CAPABILITY_CLOSED");
  expect(
    f.queries.some(
      (q) =>
        q.sql.startsWith("INSERT") ||
        q.sql.startsWith("UPDATE") ||
        q.sql.startsWith("DELETE"),
    ),
  ).toBe(false);
  const scope = f.queries.find((q) => q.sql.includes("set_config('otr.core.actor'"))!;
  expect(scope.params).toEqual([actor, trip, operation, null]);
  expect(f.queries.findIndex((q) => q.sql.includes("SELECT id,body"))).toBeLessThan(
    f.queries.findIndex((q) => q.sql.includes("SELECT runtime_enabled")),
  );
});
it("rejects revoked fresh commands before gate or graph access", async () => {
  const f = fixture(undefined, false);
  await expect(
    executeCoreCommandV2(f.storage, actor, trip, command(), hash),
  ).rejects.toThrow("NOT_VISIBLE");
  expect(
    f.queries.some(
      (q) =>
        q.sql.includes("SELECT runtime_enabled") || q.sql.includes("to_jsonb(facts)"),
    ),
  ).toBe(false);
});
it("retires a lease when rollback cannot be proved, retaining the original failure", async () => {
  const f = fixture("service_role"),
    query = f.lease.query;
  f.lease.query = async (sql, params) => {
    if (sql === "ROLLBACK") throw new Error("cleanup lost");
    return query(sql, params);
  };
  await expect(
    executeCoreCommandV2(f.storage, actor, trip, command(), hash),
  ).rejects.toThrow("CORE_PRINCIPAL_UNAVAILABLE");
  expect(f.retire).toHaveBeenCalledOnce();
});

it("expired scope denies receipt replay before any actor/receipt work", async () => {
  const f = fixture(),
    query = f.lease.query;
  f.lease.query = (sql, params) =>
    sql.includes("trip_core_finite_scope_allowed")
      ? Promise.resolve({ rows: [{ principal: "otr_trip_core_v2_gateway", role: "otr_trip_core_v2_gateway", allowed: false }] })
      : query(sql, params);
  await expect(
    executeCoreCommandV2(f.storage, actor, trip, command(), hash),
  ).rejects.toThrow("CORE_CAPABILITY_CLOSED");
  expect(
    f.queries.some(
      (q) =>
        q.sql.includes("trip_core_lock_actor_scope") || q.sql.includes("SELECT id,body"),
    ),
  ).toBe(false);
  expect(f.queries.at(-1)?.sql).toBe("ROLLBACK");
});
it("scope expiry after receipt lookup rolls back current replay without deleting retained facts", async () => {
  const f = fixture(),
    query = f.lease.query;
  let checks = 0;
  f.lease.query = (sql, params) =>
    sql.includes("trip_core_finite_scope_allowed") && ++checks === 2
      ? Promise.resolve({ rows: [{ allowed: false }] })
      : query(sql, params);
  await expect(
    f.storage.withLockedCommand(
      {
        actorAccountId: actor,
        tripId: trip,
        operationId: operation,
        baseVector: [],
      },
      async (tx) => tx.readReceipt(),
    ),
  ).rejects.toThrow("CORE_CAPABILITY_CLOSED");
  expect(f.queries.some((q) => q.sql.includes("SELECT id,body"))).toBe(true);
  expect(f.queries.at(-1)?.sql).toBe("ROLLBACK");
  expect(f.queries.some((q) => q.sql.startsWith("DELETE"))).toBe(false);
});

it.each(
  ["P1", "P3", "P4", "P5", "P6"].flatMap((family) =>
    ["PRIVATE", "SELECTED_PERSONS", "GROUP"].map((visibility) => ({
      family,
      visibility,
    })),
  ),
)(
  "normal $family scope never edits another Creator's $visibility Item, even for organizer",
  async ({ family, visibility }) => {
    const f = fixture(),
      query = f.lease.query;
    f.lease.query = async (sql, params) => {
      if (
        sql ===
        "SELECT enabled_commands,enabled_families,enabled_admission_modes FROM public.trip_core_activation_gate WHERE singleton"
      )
        return {
          rows: [
            {
              runtime_enabled: true,
              enabled_commands:
                family === "P6"
                  ? [...normalP4Commands, "SET_ACTIVITY_DETAILS"]
                  : family === "P5"
                    ? [...normalP4Commands, "SET_TRANSPORT_DETAILS"]
                    : family === "P4"
                      ? [...normalP4Commands]
                      : family === "P3"
                        ? [...normalP3Commands]
                        : [...normalP1Commands],
              enabled_families:
                family === "P6"
                  ? ["P1", "P3", "P4", "P6"]
                  : family === "P5"
                    ? ["P1", "P3", "P4", "P5"]
                    : family === "P4"
                      ? ["P1", "P3", "P4"]
                      : family === "P3"
                        ? ["P1", "P3"]
                        : ["P1"],
              enabled_admission_modes: ["MANUAL"],
            },
          ],
        };
      if (sql.includes("trip_core_lock_actor_scope"))
        return {
          rows: [
            {
              principal: "otr_trip_core_v2_gateway",
              role: "otr_trip_core_v2_gateway",
              allowed: true,
              actor: {
                accountId: actor,
                tripId: trip,
                active: true,
                canManageShared: true,
                personId: randomUUID(),
                personIds: [],
              },
            },
          ],
        };
      return query(sql, params);
    };
    const graph = emptyCoreGraph();
    graph.itinerary_events = [
      {
        id,
        trip_id: trip,
        experience_family: family,
        owner_account_id: randomUUID(),
        visibility,
      } as never,
    ];
    const c = validateCoreCommand({
      ...command(),
      command: "SET_ITEM_TEXT",
      payload: { title: "Forbidden change" },
      baseVector: [{ kind: "ITEM", id, revision: 1 }],
    });
    await expect(
      f.storage.withLockedCommand(
        {
          actorAccountId: actor,
          tripId: trip,
          operationId: operation,
          baseVector: c.baseVector,
        },
        (tx) => tx.verifyAdmission(c, "a".repeat(64), graph),
      ),
    ).rejects.toThrow("CORE_CREATOR_REQUIRED");
    expect(f.queries.some((q) => /^(INSERT|UPDATE|DELETE)/.test(q.sql))).toBe(false);
  },
);

it("admits an owned P1 named pending schedule through the existing MANUAL gate", async () => {
  const f = fixture();
  const query = f.lease.query;
  f.lease.query = async (sql, params) =>
    sql.includes("FROM public.trip_core_activation_gate WHERE singleton")
      ? {
          rows: [
            {
              runtime_enabled: true,
              enabled_commands: [...normalP1Commands],
              enabled_families: ["P1"],
              enabled_admission_modes: ["MANUAL"],
            },
          ],
        }
      : query(sql, params);
  const schedule = validateCoreCommand({
    ...command(),
    command: "SET_ITEM_SCHEDULE",
    baseVector: [{ kind: "ITEM", id, revision: 1 }],
    payload: {
      schedule: {
        start: {
          ...coreDateBoundary("2026-09-27"),
          local_time: "02:30",
          clock_precision: -1,
          quality: "ESTIMATED",
          zone_id: "Pacific/Auckland",
        },
      },
    },
  });
  const graph = emptyCoreGraph();
  const item = { id, trip_id: trip, experience_family: "P1", owner_account_id: actor };
  graph.itinerary_events = [item];
  const admit = () =>
    f.storage.withLockedCommand(
      {
        actorAccountId: actor,
        tripId: trip,
        operationId: operation,
        baseVector: schedule.baseVector,
      },
      (tx) => tx.verifyAdmission(schedule, "a".repeat(64), graph),
    );
  await expect(admit()).resolves.toBeUndefined();
  item.owner_account_id = randomUUID();
  await expect(admit()).rejects.toThrow("CORE_CREATOR_REQUIRED");
});

it("allows an explicit owner MANUAL unlink on the existing gate and keeps managed MCP closed", async () => {
  const f = fixture();
  const query = f.lease.query;
  f.lease.query = async (sql, params) =>
    sql.includes("FROM public.trip_core_activation_gate WHERE singleton")
      ? {
          rows: [
            {
              runtime_enabled: true,
              enabled_commands: [
                ...normalP1Commands,
                "CREATE_DOCUMENT_METADATA",
                "RECONCILE_ITEM_DOCUMENTS",
              ],
              enabled_families: ["P1"],
              enabled_admission_modes: ["MANUAL"],
            },
          ],
        }
      : query(sql, params);
  const document = randomUUID();
  const unlink = validateCoreCommand({
    ...command(),
    command: "RECONCILE_ITEM_DOCUMENTS",
    baseVector: [
      { kind: "DOCUMENT", id: document, revision: 1 },
      { kind: "ITEM", id, revision: 2 },
    ],
    payload: { add: [], remove: [document] },
  });
  const graph = emptyCoreGraph();
  graph.itinerary_events = [
    { id, trip_id: trip, experience_family: "P1", owner_account_id: actor },
  ];
  const admit = (managedMcp?: true) =>
    f.storage.withLockedCommand(
      {
        actorAccountId: actor,
        tripId: trip,
        operationId: operation,
        baseVector: unlink.baseVector,
        managedMcp,
      },
      (tx) => tx.verifyAdmission(unlink, "a".repeat(64), graph),
    );
  await expect(admit()).resolves.toBeUndefined();
  await expect(admit(true)).rejects.toThrow("MCP_WRITE_ADMISSION_CLOSED");
});

it("accepts a reviewed Sparse P2 only through its exact source capability and owning admission", async () => {
  const f = fixture(),
    query = f.lease.query;
  f.lease.query = async (sql, parameters) =>
    sql.includes("trip_sustained_import_p1_capabilities")
      ? {
          rows: [
            {
              runtime_enabled: true,
              enabled_commands: ["CREATE_SPARSE_FLIGHT"],
              enabled_families: ["P2"],
              enabled_admission_modes: ["REVIEWED_SOURCE"],
            },
          ],
        }
      : query(sql, parameters);
  const verify = vi.fn(async () => {});
  const storage = createCorePgStorage(
    { withLease: async (work) => work(f.lease) },
    hash,
    {
      verify,
      canReadOriginal: async () => false,
      canReadSourceReceipt: async () => false,
    },
    { sustainedDev: true, reviewedP1: true },
  );
  const c = validateCoreCommand({
    ...command(),
    admission: {
      mode: "REVIEWED_SOURCE",
      sourceIntentId: randomUUID(),
      policyVersion: null,
    },
  });
  await storage.withLockedCommand(
    {
      actorAccountId: actor,
      tripId: trip,
      operationId: operation,
      baseVector: c.baseVector,
    },
    async (tx) => {
      expect(await tx.enabledCommands()).toEqual(["CREATE_SPARSE_FLIGHT"]);
      return tx.verifyAdmission(c, "a".repeat(64), emptyCoreGraph());
    },
  );
  expect(verify).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      query: expect.any(Function),
      retire: expect.any(Function),
    }),
    expect.objectContaining({ accountId: actor, tripId: trip }),
    c,
    "a".repeat(64),
    expect.anything(),
  );
  expect(f.queries.some((q) => /^(INSERT|UPDATE|DELETE)/.test(q.sql))).toBe(false);
});

it.each(["P1", "P3", "P4", "P5"])(
  "normal transport-details command is fenced to P5, target %s",
  async (family) => {
    const f = fixture(),
      query = f.lease.query;
    f.lease.query = async (sql, params) =>
      sql.includes("FROM public.trip_core_activation_gate WHERE singleton")
        ? {
            rows: [
              {
                runtime_enabled: true,
                enabled_commands: [...normalP4Commands, "SET_TRANSPORT_DETAILS"],
                enabled_families: ["P1", "P3", "P4", "P5"],
                enabled_admission_modes: ["MANUAL"],
              },
            ],
          }
        : query(sql, params);
    const graph = emptyCoreGraph();
    graph.itinerary_events = [
      { id, trip_id: trip, experience_family: family, owner_account_id: actor } as never,
    ];
    const c = validateCoreCommand({
      ...command(),
      command: "SET_TRANSPORT_DETAILS",
      payload: { annotations: {} },
      baseVector: [{ kind: "ITEM", id, revision: 1 }],
    });
    const result = f.storage.withLockedCommand(
      {
        actorAccountId: actor,
        tripId: trip,
        operationId: operation,
        baseVector: c.baseVector,
      },
      (tx) => tx.verifyAdmission(c, "a".repeat(64), graph),
    );
    if (family === "P5") await expect(result).resolves.toBeUndefined();
    else await expect(result).rejects.toThrow("CORE_CAPABILITY_CLOSED");
    expect(f.queries.some((q) => /^(INSERT|UPDATE|DELETE)/.test(q.sql))).toBe(false);
  },
);

it.each(["P1", "P3", "P4", "P6"])(
  "normal activity-details command is fenced to P6, target %s",
  async (family) => {
    const f = fixture(),
      query = f.lease.query;
    f.lease.query = async (sql, params) =>
      sql.includes("FROM public.trip_core_activation_gate WHERE singleton")
        ? {
            rows: [
              {
                runtime_enabled: true,
                enabled_commands: [...normalP4Commands, "SET_ACTIVITY_DETAILS"],
                enabled_families: ["P1", "P3", "P4", "P6"],
                enabled_admission_modes: ["MANUAL"],
              },
            ],
          }
        : query(sql, params);
    const graph = emptyCoreGraph();
    graph.itinerary_events = [
      { id, trip_id: trip, experience_family: family, owner_account_id: actor } as never,
    ];
    const c = validateCoreCommand({
      ...command(),
      command: "SET_ACTIVITY_DETAILS",
      payload: {
        details: { session_label: null, admission_note: null },
        entryPlace: null,
      },
      baseVector: [{ kind: "ITEM", id, revision: 1 }],
    });
    const result = f.storage.withLockedCommand(
      {
        actorAccountId: actor,
        tripId: trip,
        operationId: operation,
        baseVector: c.baseVector,
      },
      (tx) => tx.verifyAdmission(c, "a".repeat(64), graph),
    );
    if (family === "P6") await expect(result).resolves.toBeUndefined();
    else await expect(result).rejects.toThrow("CORE_CAPABILITY_CLOSED");
    expect(f.queries.some((q) => /^(INSERT|UPDATE|DELETE)/.test(q.sql))).toBe(false);
  },
);

const authoredDetails = () => ({
  flightNumberLiteral: "NZ5069",
  origin: {
    airportCode: "AKL",
    name: "Auckland",
    terminal: null,
    time: coreDateBoundary("2026-12-14"),
  },
  destination: {
    airportCode: null,
    name: null,
    terminal: null,
    time: coreDateBoundary("2026-12-14"),
  },
});
async function manualSparseFixture(change?: string, betaLifecycle?: true, sustainedDev?: true) {
  const f = fixture(undefined, true, betaLifecycle ? { betaLifecycle, sustainedDev } : undefined),
    query = f.lease.query;
  const created = validateCoreCommand(command());
  const intent = await coreHashValue("otr-trip-core-intent-v2", created, hash);
  const body = {
    receiptVersion: 2,
    commandVersion: 2,
    intentVersion: 2,
    actorAccountId: actor,
    tripId: trip,
    operationId: created.operationId,
    command: created.command,
    intentSha256: intent,
    targetVector: [{ kind: "ITEM", id, baseRevision: null, committedRevision: 1 }],
    outcome: "APPLIED",
    result: {
      created: [{ kind: "ITEM", id }],
      changed: [],
      retiredEdges: [],
      replacement: null,
      custodyGrantId: null,
    },
    errorCode: null,
    committedAt: "2026-10-29T00:00:00Z",
    audit: { before: [], after: [], evidenceRefs: [], authorizationRefs: [] },
  };
  const receipt = {
    ...body,
    receiptSha256: await coreHashValue("otr-trip-core-receipt-v2", body, hash),
  };
  let canonical = JSON.stringify(created);
  if (change === "source")
    canonical = JSON.stringify({
      ...created,
      admission: {
        mode: "REVIEWED_SOURCE",
        sourceIntentId: randomUUID(),
        policyVersion: null,
      },
    });
  if (change === "otherTarget")
    canonical = JSON.stringify({
      ...created,
      target: { kind: "ITEM", id: randomUUID() },
    });
  const retained = {
    operation_id: created.operationId,
    canonical_intent_text: canonical,
    intent_sha256: change === "intentHash" ? "a".repeat(64) : intent,
    receipt_sha256: receipt.receiptSha256,
    body:
      change === "receiptHash"
        ? { ...receipt, receiptSha256: "b".repeat(64) }
        : change === "receiptActor"
          ? { ...receipt, actorAccountId: randomUUID() }
          : receipt,
    outcome: "APPLIED",
  };
  f.lease.query = async (sql, params) =>
    (sql.includes("FROM public.trip_core_activation_gate WHERE singleton") ||
      sql.includes("FROM public.trip_sustained_core_capabilities"))
      ? {
          rows: [
            {
              runtime_enabled: true,
              enabled_commands: [...normalP2SparseCommands],
              enabled_families: ["P1", "P2", "P3", "P4", "P5", "P6"],
              enabled_admission_modes: ["MANUAL"],
            },
          ],
        }
      : sql.includes("canonical_intent_text,intent_sha256,receipt_sha256,body,outcome")
        ? { rows: change === "missingReceipt" ? [] : [retained] }
        : query(sql, params);
  const graph = emptyCoreGraph();
  graph.itinerary_events = [
    {
      id,
      trip_id: trip,
      experience_family: change === "wrongFamily" ? "P3" : "P2",
      owner_account_id: change === "creator" ? randomUUID() : actor,
    } as never,
  ];
  graph.trip_flight_intents = [
    {
      event_id: id,
      qualification: change === "qualified" ? "QUALIFIED" : "SPARSE",
    } as never,
  ];
  if (change === "booking")
    graph.trip_booking_item_links = [{ item_id: id, active: true } as never];
  if (change === "service")
    graph.itinerary_transport_services = [{ event_id: id } as never];
  const verify = async (
    c = validateCoreCommand({
      ...command(),
      command: "SET_AUTHORED_FLIGHT_DETAILS",
      payload: authoredDetails(),
      baseVector: [{ kind: "ITEM", id, revision: 1 }],
    }),
    g = graph,
  ) =>
    f.storage.withLockedCommand(
      {
        actorAccountId: actor,
        tripId: trip,
        operationId: c.operationId,
        baseVector: c.baseVector,
        ...(sustainedDev ? { manualCompatibility: "MANUAL" as const } : {}),
      },
      (tx) => tx.verifyAdmission(c, "a".repeat(64), g),
    );
  return { ...f, verify, graph, receipt };
}
it("dormant exact Manual P2 profile admits Sparse Create without an existing root", async () => {
  const f = await manualSparseFixture();
  await f.verify(validateCoreCommand(command()), emptyCoreGraph());
  expect(
    f.queries
      .find((q) => q.sql.includes("set_config('otr.core.command'"))
      ?.params.slice(0, 3),
  ).toEqual(["CREATE_SPARSE_FLIGHT", "P2", "MANUAL"]);
});
it("Manual authored details requires retained receipted Sparse Create and same Creator", async () => {
  const f = await manualSparseFixture();
  await f.verify();
  expect(
    f.queries
      .find((q) => q.sql.includes("set_config('otr.core.command'"))
      ?.params.slice(0, 3),
  ).toEqual(["SET_AUTHORED_FLIGHT_DETAILS", "P2", "MANUAL"]);
  expect(f.queries.some((q) => /^(INSERT|UPDATE|DELETE)/.test(q.sql))).toBe(false);
});
it.each([
  "creator",
  "qualified",
  "booking",
  "service",
  "wrongFamily",
  "missingReceipt",
  "source",
  "otherTarget",
  "intentHash",
  "receiptHash",
  "receiptActor",
])("authored P2 admission rejects %s before writer context", async (change) => {
  const f = await manualSparseFixture(change);
  await expect(f.verify()).rejects.toThrow();
  expect(f.queries.some((q) => q.sql.includes("set_config('otr.core.command'"))).toBe(
    false,
  );
  expect(f.queries.some((q) => /^(INSERT|UPDATE|DELETE)/.test(q.sql))).toBe(false);
});
it.each([
  "SET_ITEM_TEXT",
  "SET_ITEM_SCHEDULE",
  "SET_ITEM_PLACE",
  "QUALIFY_FLIGHT",
  "UPDATE_FLIGHT_FACTS",
  "REPLACE_FLIGHT_SERVICE",
])("exact P2 profile denies payload-independent command %s", async (name) => {
  const f = await manualSparseFixture();
  const c = {
    ...validateCoreCommand({
      ...command(),
      command: "SET_AUTHORED_FLIGHT_DETAILS",
      payload: authoredDetails(),
      baseVector: [{ kind: "ITEM", id, revision: 1 }],
    }),
    command: name,
  } as never;
  await expect(f.verify(c)).rejects.toThrow("CORE_CAPABILITY_CLOSED");
});

it("Beta P2 permits description and lifecycle while retaining title and flight-qualification barriers", async () => {
  const f = await manualSparseFixture("qualified", true),
    query = f.lease.query;
  f.lease.query = async (sql, params) =>
    sql.includes("FROM public.trip_core_activation_gate WHERE singleton")
      ? {
          rows: [
            {
              runtime_enabled: true,
              enabled_commands: [...normalBetaCommands],
              enabled_families: ["P1", "P2", "P3", "P4", "P5", "P6"],
              enabled_admission_modes: ["MANUAL"],
            },
          ],
        }
      : query(sql, params);
  const make = (name: string, payload: unknown) =>
    validateCoreCommand({
      ...command(),
      command: name,
      payload,
      baseVector: [{ kind: "ITEM", id, revision: 1 }],
    });
  await expect(
    f.verify(make("SET_ITEM_TEXT", { description: "Updated description" })),
  ).resolves.toBeUndefined();
  await expect(
    f.verify(make("SET_ITEM_TEXT", { title: "Bypass flight literal" })),
  ).rejects.toThrow("CORE_CAPABILITY_CLOSED");
  await expect(
    f.verify(
      make("HIDE_OBJECT", {
        scope: "OBJECT_ONLY",
        affectedIds: [{ kind: "ITEM", id }],
        graphHash: "a".repeat(64),
      }),
    ),
  ).resolves.toBeUndefined();
  await expect(f.verify()).rejects.toThrow("MANUAL_FLIGHT_CREATE_RECEIPT_REQUIRED");
});

it("authored Manual flight receipt uses ordinary visibility without Source receipt authority", async () => {
  const f = await manualSparseFixture();
  const receipt = {
    command: "SET_AUTHORED_FLIGHT_DETAILS",
    targetVector: [],
    audit: { before: [], after: [], evidenceRefs: [], authorizationRefs: [] },
  } as never;
  await f.storage.withLockedCommand(
    { actorAccountId: actor, tripId: trip, operationId: operation, baseVector: [] },
    async (tx) => {
      expect(await tx.canReadReceipt(receipt)).toBe(true);
      expect(
        await tx.canReadReceipt({
          ...(receipt as object),
          command: "QUALIFY_FLIGHT",
        } as never),
      ).toBe(false);
      expect(
        await tx.canReadReceipt({
          ...(receipt as object),
          audit: {
            before: [],
            after: [],
            evidenceRefs: ["private-source"],
            authorizationRefs: [],
          },
        } as never),
      ).toBe(false);
    },
  );
});
it("reads a manual Apple place receipt without granting Source audit access", async () => {
  const f = await manualSparseFixture();
  const selection = {
    source: "MANUAL_USER_REVIEWED_APPLE_SELECTION_V1",
    provider: "apple",
    input_revision: "1",
    acceptance: "USER_CONFIRMED_SAVE",
    reviewed_at: "2026-12-09T00:01:00.000Z",
  };
  const withPlace = (provenance: Record<string, unknown>, evidenceRefs: string[] = []) => ({
    command: "CREATE_ITEM",
    targetVector: [],
    audit: {
      before: [],
      after: [{ facts: { spatial_provenance_refs: provenance } }],
      evidenceRefs,
      authorizationRefs: [],
    },
  }) as never;
  await f.storage.withLockedCommand(
    { actorAccountId: actor, tripId: trip, operationId: operation, baseVector: [] },
    async (tx) => {
      expect(await tx.canReadReceipt(withPlace(selection))).toBe(true);
      expect(await tx.canReadReceipt(withPlace({ ...selection, extra: "private-source" }))).toBe(false);
      expect(await tx.canReadReceipt(withPlace(selection, ["private-source"]))).toBe(false);
    },
  );
});

it("P2 never enters through generic CREATE_ITEM despite union family membership", async () => {
  const f = await manualSparseFixture();
  const c = {
    ...validateCoreCommand(command()),
    command: "CREATE_ITEM",
    payload: { family: "P2" },
  } as never;
  await expect(f.verify(c, emptyCoreGraph())).rejects.toThrow("CORE_CAPABILITY_CLOSED");
});

it("selects manual compatibility before scope only for a sustained manual transaction", async () => {
  const f = fixture();
  const storage = createCorePgStorage(
    { withLease: async (work) => work(f.lease) },
    hash,
    undefined,
    { sustainedDev: true, reviewedP1: true },
  );
  await storage.withLockedCommand(
    { ...commandScope(), manualCompatibility: "MANUAL" },
    (tx) => tx.enabledCommands(),
  );
  const marker = f.queries.findIndex((q) => q.sql.includes("otr.core.manual_compat"));
  const scope = f.queries.findIndex((q) =>
    q.sql.includes("trip_core_finite_scope_allowed"),
  );
  expect(marker).toBeGreaterThanOrEqual(0);
  expect(marker).toBe(scope);
  expect(f.queries[marker].sql).toMatch(/WITH scope_identity AS MATERIALIZED.*set_config\('otr\.core\.manual_compat'[,\s\S]+trip_core_finite_scope_allowed\(bound_actor::uuid,bound_trip::uuid\) AS allowed\s+FROM scope_identity/s);
  expect(f.queries[marker].params).toEqual([actor, trip, expect.any(String), "MANUAL"]);
  expect(
    f.queries.some((q) => q.sql.includes("trip_sustained_import_p1_capabilities")),
  ).toBe(false);
});

it("Slice 3 contract: ordinary Core PG rejects AUTO_SOURCE despite valid ordinary edit capability", async () => {
  const f = fixture(),
    query = f.lease.query;
  f.lease.query = async (sql, params = []) =>
    sql.includes("FROM public.trip_core_activation_gate WHERE singleton")
      ? {
          rows: [
            {
              runtime_enabled: true,
              enabled_commands: [...normalP1Commands],
              enabled_families: ["P1"],
              enabled_admission_modes: ["MANUAL"],
            },
          ],
        }
      : query(sql, params);
  const c = validateCoreCommand({
    ...command(),
    command: "CREATE_ITEM",
    admission: {
      mode: "AUTO_SOURCE",
      sourceIntentId: randomUUID(),
      policyVersion: "otr.trip.auto-admit/1",
    },
    payload: {
      family: "P1",
      core: { title: "Synthetic automatic suggestion" },
      schedule: { start: coreDateBoundary("2026-12-14") },
      ...coreDefaults("member"),
    },
  });
  await expect(
    f.storage.withLockedCommand(
      {
        actorAccountId: actor,
        tripId: trip,
        operationId: operation,
        baseVector: c.baseVector,
      },
      (tx) => tx.verifyAdmission(c, "a".repeat(64), emptyCoreGraph()),
    ),
  ).rejects.toThrow("CORE_CAPABILITY_CLOSED");
  expect(f.queries.some((q) => /^(INSERT|UPDATE|DELETE)/.test(q.sql))).toBe(false);
});
it("keeps the database author NULL when committing a permitted edit to a retained item", async () => {
  const f = fixture();
  const account = {
    accountId: actor,
    tripId: trip,
    active: true,
    canManageShared: true,
    personId: null,
    personIds: [],
  };
  const created = validateCoreCommand({
    ...command(),
    command: "CREATE_ITEM",
    payload: {
      family: "P1",
      core: { title: "Shared route" },
      schedule: { start: coreDateBoundary("2026-12-14") },
      ...coreDefaults("organizer"),
    },
  });
  const edit = validateCoreCommand({
    ...command(),
    command: "SET_ITEM_TEXT",
    payload: { title: "Edited shared route" },
    baseVector: [{ kind: "ITEM", id, revision: 1 }],
  });
  const prior = applyCoreCommand(emptyCoreGraph(), created, account, "2026-12-14T00:00:00Z").graph;
  const sqlItem = { ...prior.itinerary_events[0], owner_account_id: null };
  const query = f.lease.query;
  f.lease.query = async (sql, params) => {
    if (sql.includes("trip_core_lock_actor_scope")) {
      return { rows: [{
        principal: "otr_trip_core_v2_gateway",
        role: "otr_trip_core_v2_gateway",
        allowed: true,
        actor: account,
      }] };
    }
    if (sql.includes("to_jsonb(facts)")) {
      return { rows: [{ core_table: "itinerary_events", fact: sqlItem }] };
    }
    return query(sql, params);
  };
  const noOwner = "00000000-0000-0000-0000-000000000000";
  expect(() => assertBoundCorePgActor({ ...account, accountId: noOwner }, noOwner, trip))
    .toThrow("CORE_PERSON_BINDING_INVALID");
  await f.storage.withLockedCommand(
    { actorAccountId: actor, tripId: trip, operationId: edit.operationId, baseVector: edit.baseVector },
    async (tx) => {
      const graph = await tx.readLockedGraph(edit);
      expect(graph.itinerary_events[0]?.owner_account_id).toBe(noOwner);
      const committedAt = "2026-12-14T01:00:00Z";
      const mutation = applyCoreCommand(graph, edit, tx.actor, committedAt);
      const body = {
        receiptVersion: 2,
        commandVersion: 2,
        intentVersion: 2,
        actorAccountId: actor,
        tripId: trip,
        operationId: edit.operationId,
        command: edit.command,
        intentSha256: await coreHashValue("otr-trip-core-intent-v2", edit, hash),
        targetVector: mutation.changed,
        outcome: "APPLIED",
        result: {
          created: [],
          changed: [{ kind: "ITEM", id }],
          retiredEdges: [],
          replacement: null,
          custodyGrantId: null,
        },
        errorCode: null,
        committedAt,
        audit: { before: [], after: [], evidenceRefs: [], authorizationRefs: [] },
      };
      const receipt = coreReceiptSchema.parse({
        ...body,
        receiptSha256: await coreHashValue("otr-trip-core-receipt-v2", body, hash),
      });
      await tx.commit(mutation, receipt, JSON.stringify(edit));
    },
  );
  const update = f.queries.find((q) => q.sql.startsWith('UPDATE public."itinerary_events"'));
  expect(update).toBeDefined();
  const bind = (column: string) =>
    Number(update?.sql.match(new RegExp('"' + column + '"=\\$(\\d+)'))?.[1]) - 1;
  expect(update?.params[bind("title")]).toBe("Edited shared route");
  expect(update?.params[bind("owner_account_id")]).toBeNull();
  expect(update?.params).not.toContain(noOwner);
  expect(f.queries.at(-1)?.sql).toBe("COMMIT");
});

it("notifies a fresh APPLIED command only after COMMIT and lease release, with IDs only", async () => {
  const f = await manualSparseFixture();
  let held = false;
  const notify = vi.fn((change) => {
    expect(held).toBe(false);
    expect(f.queries.at(-1)?.sql).toBe("COMMIT");
    expect(Object.isFrozen(change)).toBe(true);
  });
  const storage = createCorePgStorage(
    {
      async withLease(work) {
        held = true;
        try {
          return await work(f.lease);
        } finally {
          held = false;
        }
      },
    },
    hash,
    undefined,
    undefined,
    notify,
  );
  const receipt = coreReceiptSchema.parse(f.receipt);
  const result = await storage.withLockedCommand(
    { actorAccountId: actor, tripId: trip, operationId: operation, baseVector: [] },
    (tx) => tx.commit(null, receipt, JSON.stringify(command())),
  );
  expect(result).toEqual(expect.any(String));
  expect(notify).toHaveBeenCalledExactlyOnceWith({
    actorAccountId: actor,
    tripId: trip,
    operationId: operation,
  });
});

it.each(["NO_CHANGE", "REJECTED", "CONFLICT"] as const)(
  "does not notify a newly persisted %s receipt",
  async (outcome) => {
    const f = await manualSparseFixture(),
      notify = vi.fn();
    const { receiptSha256: _hash, ...prior } = f.receipt;
    const body = {
      ...prior,
      outcome,
      targetVector: [],
      result: {
        created: [],
        changed: [],
        retiredEdges: [],
        replacement: null,
        custodyGrantId: null,
      },
    };
    const receipt = coreReceiptSchema.parse({
      ...body,
      receiptSha256: await coreHashValue("otr-trip-core-receipt-v2", body, hash),
    });
    const storage = createCorePgStorage(
      { withLease: (work) => work(f.lease) },
      hash,
      undefined,
      undefined,
      notify,
    );
    await storage.withLockedCommand(
      { actorAccountId: actor, tripId: trip, operationId: operation, baseVector: [] },
      (tx) => tx.commit(null, receipt, JSON.stringify(command())),
    );
    expect(f.queries.at(-1)?.sql).toBe("COMMIT");
    expect(notify).not.toHaveBeenCalled();
  },
);

it("does not notify a replay that returns an existing APPLIED receipt", async () => {
  const f = await manualSparseFixture(),
    notify = vi.fn(),
    query = f.lease.query;
  f.lease.query = (sql, params) =>
    sql.startsWith("SELECT id,body FROM public.trip_core_command_receipts")
      ? Promise.resolve({ rows: [{ id: randomUUID(), body: f.receipt }] })
      : query(sql, params);
  const storage = createCorePgStorage(
    { withLease: (work) => work(f.lease) },
    hash,
    undefined,
    undefined,
    notify,
  );
  const result = await executeCoreCommandV2(storage, actor, trip, command(), hash);
  expect(result.projection === "FULL" ? result.receipt.outcome : result.outcome).toBe(
    "APPLIED",
  );
  expect(notify).not.toHaveBeenCalled();
  expect(f.queries.some((q) => q.sql.startsWith("INSERT"))).toBe(false);
});

it.each(["ROLLBACK", "COMMIT_UNKNOWN", "LEASE_RELEASE_UNKNOWN"])(
  "does not notify before a confirmed transaction return: %s",
  async (failure) => {
    const f = await manualSparseFixture(),
      notify = vi.fn(),
      query = f.lease.query;
    f.lease.query = async (sql, params) => {
      if (failure === "COMMIT_UNKNOWN" && sql === "COMMIT") throw Error(failure);
      return query(sql, params);
    };
    const storage = createCorePgStorage(
      {
        async withLease(work) {
          const result = await work(f.lease);
          if (failure === "LEASE_RELEASE_UNKNOWN") throw Error(failure);
          return result;
        },
      },
      hash,
      undefined,
      undefined,
      notify,
    );
    await expect(
      storage.withLockedCommand(
        { actorAccountId: actor, tripId: trip, operationId: operation, baseVector: [] },
        async (tx) => {
          const result = await tx.commit(
            null,
            coreReceiptSchema.parse(f.receipt),
            JSON.stringify(command()),
          );
          if (failure === "ROLLBACK") throw Error(failure);
          return result;
        },
      ),
    ).rejects.toThrow(failure);
    expect(notify).not.toHaveBeenCalled();
  },
);

it.each(["throw", "reject", "pending"])(
  "observer %s cannot turn a committed mutation into failure or hold its response",
  async (failure) => {
    const f = await manualSparseFixture();
    const notify = vi.fn(() => {
      if (failure === "throw") throw Error("HINT_FAILED");
      return failure === "reject"
        ? Promise.reject(Error("HINT_FAILED"))
        : new Promise<void>(() => {});
    });
    const storage = createCorePgStorage(
      { withLease: (work) => work(f.lease) },
      hash,
      undefined,
      undefined,
      notify,
    );
    await expect(
      storage.withLockedCommand(
        { actorAccountId: actor, tripId: trip, operationId: operation, baseVector: [] },
        (tx) =>
          tx.commit(null, coreReceiptSchema.parse(f.receipt), JSON.stringify(command())),
      ),
    ).resolves.toEqual(expect.any(String));
    expect(notify).toHaveBeenCalledOnce();
    expect(f.queries.at(-1)?.sql).toBe("COMMIT");
  },
);
it("preserves the authored-flight Item-owner boundary before admission or receipt writes", async () => {
  const graph = emptyCoreGraph();
  graph.itinerary_events.push({
    id,
    trip_id: trip,
    owner_account_id: randomUUID(),
    experience_family: "P2",
    semantic_revision: 1,
  });
  const verifyAdmission = vi.fn(),
    commit = vi.fn();
  const tx: CoreCommandTransaction = {
    actor: {
      accountId: actor,
      tripId: trip,
      personId: null,
      personIds: [],
      active: true,
      canManageShared: true,
    },
    readReceipt: async () => null,
    hasLegacyOperation: async () => false,
    canReadReceipt: async () => true,
    enabledCommands: async () => ["SET_AUTHORED_FLIGHT_DETAILS"],
    readLockedGraph: async () => graph,
    verifyAdmission,
    lifecycleGraphHash: async () => undefined,
    commit,
  };
  await expect(
    executeCoreCommandV2(
      { withLockedCommand: async (_scope, work) => work(tx) },
      actor,
      trip,
      {
        ...command(),
        command: "SET_AUTHORED_FLIGHT_DETAILS",
        baseVector: [{ kind: "ITEM", id, revision: 1 }],
        payload: { patch: { flightNumberLiteral: "NZ123" } },
      },
      hash,
    ),
  ).rejects.toThrow("NOT_VISIBLE");
  expect(verifyAdmission).not.toHaveBeenCalled();
  expect(commit).not.toHaveBeenCalled();
});

it.each(["insert", "update", "rekey"])(
  "legacy transport SQL omits optional identity column, mode=%s",
  async (mode) => {
    const update = mode !== "insert";
    const f = await manualSparseFixture();
    const point = {
      time: coreDateBoundary("2026-12-14"),
      place: corePlaceSchema.parse(
        Object.fromEntries(Object.keys(corePlaceSchema.shape).map((k) => [k, null])),
      ),
    };
    const c = validateCoreCommand({
      ...command(),
      command: "CREATE_ITEM",
      payload: {
        family: "P5",
        core: { title: "Legacy Bus" },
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
        ...coreDefaults("member"),
      },
    });
    const a = {
      accountId: actor,
      tripId: trip,
      active: true,
      canManageShared: false,
      personId: null,
      personIds: [],
    };
    const created = applyCoreCommand(emptyCoreGraph(), c, a, "2026-11-21T00:00:00Z");
    const query = f.lease.query;
    f.lease.query = async (sql, params) =>
      sql.includes(") core_graph LIMIT") && update
        ? {
            rows: Object.entries(created.graph).flatMap(([core_table, rows]) =>
              rows.map((fact) => ({ core_table, fact })),
            ),
          }
        : query(sql, params);
    const mutation = structuredClone(created);
    if (update) mutation.graph.itinerary_transport_services[0].service_number = "12";
    if (mode === "rekey") mutation.graph.itinerary_transport_services[0].service_key = "renamed";
    await f.storage.withLockedCommand(
      {
        actorAccountId: actor,
        tripId: trip,
        operationId: operation,
        baseVector: c.baseVector,
      },
      async (tx) => {
        await tx.readLockedGraph(c);
        await tx.commit(mutation, coreReceiptSchema.parse(f.receipt), JSON.stringify(c));
      },
    );
    const writes = f.queries.filter((q) =>
      /^(INSERT INTO|UPDATE) public."itinerary_transport_services"/.test(q.sql),
    );
    expect(writes).toHaveLength(1);
    expect(writes[0].sql).not.toContain('"identity_state"');
    expect(writes[0].params).toContain(update ? "12" : "");
  },
);
it("inserts all new participant relations in one statement before committing", async () => {
  const f = await manualSparseFixture();
  const c = validateCoreCommand(command());
  const graph = emptyCoreGraph();
  const otherItem = randomUUID();
  const people = Array.from({ length: 14 }, () => randomUUID());
  graph.trip_item_participants.push(
    ...people.map((person_id, index) => ({
      trip_id: trip,
      item_id: index < 13 ? id : otherItem,
      person_id,
      active: index < 13,
    })),
  );
  await f.storage.withLockedCommand(
    { actorAccountId: actor, tripId: trip, operationId: operation, baseVector: [] },
    async (tx) => {
      await tx.readLockedGraph(c);
      await tx.commit({ graph, changed: [] }, coreReceiptSchema.parse(f.receipt), JSON.stringify(c));
    },
  );
  const writes = f.queries.filter((q) => q.sql.startsWith('INSERT INTO public."trip_item_participants"'));
  expect(writes).toHaveLength(1);
  expect(writes[0].params).toEqual([
    people.map(() => trip),
    [...people.slice(0, 13).map(() => id), otherItem],
    people,
    [...people.slice(0, 13).map(() => true), false],
  ]);
  expect(f.queries.indexOf(writes[0])).toBeLessThan(f.queries.findIndex((q) => q.sql === "COMMIT"));
});

it("explicit v1 transport SQL keeps identity_state instead of silently dropping it", async () => {
  const f = await manualSparseFixture();
  const graph = emptyCoreGraph();
  graph.itinerary_transport_services.push({
    trip_id: trip,
    event_id: id,
    service_key: "main",
    identity_state: { version: 1, fields: Object.fromEntries(["operator_namespace", "operator_issuer", "operator_value", "operator_literal", "service_number", "service_literal"].map(k => [k, "UNKNOWN"])) },
  });
  await f.storage.withLockedCommand(
    { actorAccountId: actor, tripId: trip, operationId: operation, baseVector: [] },
    async (tx) => {
      await tx.readLockedGraph(validateCoreCommand(command()));
      await tx.commit(
        { graph, changed: [] },
        coreReceiptSchema.parse(f.receipt),
        JSON.stringify(command()),
      );
    },
  );
  expect(
    f.queries.find((q) =>
      q.sql.startsWith('INSERT INTO public."itinerary_transport_services"'),
    )?.sql,
  ).toContain('"identity_state"');
});

it("persists a Journey NO_CHANGE receipt once and recovers it by the same Operation", async () => {
  const a = {
    accountId: actor,
    tripId: trip,
    active: true,
    canManageShared: false,
    personId: null,
    personIds: [],
  };
  const when = "2026-11-29T00:00:00Z";
  const items = [randomUUID(), randomUUID()];
  const graph = items.reduce(
    (before, item) =>
      applyCoreCommand(before, {
        ...command(),
        target: { kind: "ITEM", id: item },
        baseVector: [{ kind: "ITEM", id: item, revision: null }],
      }, a, when).graph,
    emptyCoreGraph(),
  );
  const journey = randomUUID();
  const create = {
    ...command(),
    command: "SET_FLIGHT_JOURNEY",
    target: { kind: "FLIGHT_JOURNEY", id: journey },
    baseVector: [
      { kind: "FLIGHT_JOURNEY", id: journey, revision: null },
      ...items.slice().sort().map((item) => ({ kind: "ITEM", id: item, revision: 1 })),
    ],
    payload: { itemIds: items },
  };
  const created = applyCoreCommand(graph, create, a, when).graph;
  const noChange = {
    ...create,
    operationId: randomUUID(),
    baseVector: create.baseVector.map((entry) => ({ ...entry, revision: 1 })),
  };
  const receiptId = randomUUID();
  let retained: Awaited<ReturnType<CoreCommandTransaction["readReceipt"]>> = null;
  const commit = vi.fn<CoreCommandTransaction["commit"]>(async (_mutation, receipt) => {
    retained = { domainReceiptId: receiptId, receiptText: JSON.stringify(receipt) };
    return receiptId;
  });
  const tx: CoreCommandTransaction = {
    actor: a,
    readReceipt: async () => retained,
    hasLegacyOperation: async () => false,
    canReadReceipt: async () => true,
    enabledCommands: async () => retained ? [] : ["SET_FLIGHT_JOURNEY"],
    readLockedGraph: async () => created,
    verifyAdmission: vi.fn(),
    lifecycleGraphHash: async () => undefined,
    commit,
  };
  const run = (next = noChange) =>
    executeCoreCommandV2({ withLockedCommand: async (_scope, work) => work(tx) },
      actor, trip, next, hash, () => when);
  const first = await run();
  expect(first).toMatchObject({ domainReceiptId: receiptId, receipt: { outcome: "NO_CHANGE" } });
  expect(commit.mock.calls[0][0]).toBeNull();
  expect(await run()).toEqual(first);
  await expect(run({ ...noChange, payload: { itemIds: [items[1], items[0]] } }))
    .rejects.toThrow("OPERATION_REUSE_MISMATCH");
  expect(commit).toHaveBeenCalledOnce();
});

it("rechecks Journey scope at actual admission after capability expiry", async () => {
  const now = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now);
  try {
    const f = await manualSparseFixture();
    const mode = { flightJourney: true as const, flightJourneyRead: true as const,
      flightJourneyWriteScope: { accountId: actor, tripId: trip, closesAt: now + 1 } };
    const storage = createCorePgStorage({ withLease: (work) => work(f.lease) }, hash, undefined, mode);
    await storage.withLockedCommand(commandScope(), async (tx) => {
      expect(await tx.enabledCommands()).toContain("SET_FLIGHT_JOURNEY");
      clock.mockReturnValue(now + 1);
      const command = {
        command: "SET_FLIGHT_JOURNEY",
        baseVector: [],
        admission: { mode: "MANUAL" },
      };
      await expect(tx.verifyAdmission(command as never,
        "a".repeat(64), emptyCoreGraph())).rejects.toThrow("CORE_CAPABILITY_CLOSED");
    });
    expect(f.queries.some((q) => q.sql.includes("set_config('otr.core.flight_journey_id'"))).toBe(false);
  } finally { clock.mockRestore(); }
});

it("sets a title-only document scope for ordinary Manual Core, subject to the current owner and gate", async () => {
  const f = fixture(undefined, true, { sustainedDev: true });
  const query = f.lease.query;
  let open = true;
  f.lease.query = async (sql, params) =>
    sql.includes("trip_sustained_core_capabilities")
      ? {
          rows: [
            {
              runtime_enabled: open,
              enabled_commands: [
                ...normalP1Commands,
                "CREATE_DOCUMENT_METADATA",
                "RECONCILE_ITEM_DOCUMENTS",
              ],
              enabled_families: ["P1"],
              enabled_admission_modes: ["MANUAL"],
            },
          ],
        }
      : query(sql, params);
  const document = {
    id: randomUUID(),
    trip_id: trip,
    owner_account_id: actor,
    hidden_at: null,
  };
  const rename = validateCoreCommand({
    ...command(),
    command: "SET_ITEM_TEXT",
    target: { kind: "DOCUMENT", id: document.id },
    baseVector: [{ kind: "DOCUMENT", id: document.id, revision: 1 }],
    payload: { title: "Reservation" },
  });
  const graph = emptyCoreGraph();
  graph.trip_operational_documents = [document];
  const admit = () =>
    f.storage.withLockedCommand(
      {
        actorAccountId: actor,
        tripId: trip,
        operationId: operation,
        baseVector: rename.baseVector,
      },
      (tx) => tx.verifyAdmission(rename, "a".repeat(64), graph),
    );
  await expect(admit()).resolves.toBeUndefined();
  expect(
    f.queries.filter(({ sql }) => sql.includes("otr.core.document_title_target")),
  ).toEqual([expect.objectContaining({ params: [document.id] })]);
  document.owner_account_id = randomUUID();
  await expect(admit()).rejects.toThrow("NOT_VISIBLE");
  document.owner_account_id = actor;
  open = false;
  await expect(admit()).rejects.toThrow("CORE_CAPABILITY_CLOSED");
});

it.each(["field patch", "full snapshot"])(
  "passes a server-derived selector to the existing P2 lock for %s",
  async (shape) => {
    const f = await manualSparseFixture("missingReceipt", true, true);
    const query = f.lease.query;
    const managerCalls: (readonly unknown[] | undefined)[] = [];
    f.lease.query = async (sql, params) => {
      if (sql.includes("public.trip_core_lock_item_manage")) {
        expect(sql).toContain("WITH command_context AS MATERIALIZED");
        expect(sql).toContain("set_config('otr.core.p2_field_patch',$7,true)");
        managerCalls.push(params);
        return { rows: [{ trip_core_lock_item_manage: params?.[6] === "1" }] };
      }
      return query(sql, params);
    };
    const edit = validateCoreCommand({
      ...command(),
      command: "SET_AUTHORED_FLIGHT_DETAILS",
      payload: shape === "field patch" ? { patch: { flightNumberLiteral: "NZ123" } } : authoredDetails(),
      baseVector: [{ kind: "ITEM", id, revision: 1 }],
    });
    if (shape === "field patch") await expect(f.verify(edit)).resolves.toBeUndefined();
    else await expect(f.verify(edit)).rejects.toThrow("MANUAL_FLIGHT_CREATE_RECEIPT_REQUIRED");
    expect(managerCalls).toEqual([[
      edit.command, "P2", "MANUAL", id, edit.operationId, "",
      shape === "field patch" ? "1" : "", actor, trip,
    ]]);
    expect(f.queries.some(q => q.sql.includes("canonical_intent_text,intent_sha256,receipt_sha256,body,outcome"))).toBe(false);
  },
);

it("binds the real P3 parent and immutable instruction identities for manual Beta admission", async () => {
  const f = fixture("otr_trip_core_v2_gateway", true, { sustainedDev: true, betaLifecycle: true });
  const query = f.lease.query.bind(f.lease);
  f.lease.query = async (sql, params) => {
    if (sql.includes("FROM public.trip_sustained_core_capabilities"))
      return {
        rows: [{
          runtime_enabled: true,
          enabled_commands: [...normalBetaCommands, ...normalP3InstructionCommands],
          enabled_families: ["P1", "P2", "P3", "P4", "P5", "P6"],
          enabled_admission_modes: ["MANUAL"],
        }],
      };
    const result = await query(sql, params);
    return sql.includes("otr.core.instruction_entry") ? { rows: [{ can_manage: true }] } : result;
  };

  const context = { accountId: actor, tripId: trip, active: true, canManageShared: false, personId: null, personIds: [] };
  const now = "2026-12-06T00:00:00Z";
  const create = validateCoreCommand({
    ...command(),
    command: "CREATE_ITEM",
    payload: {
      family: "P3",
      core: { title: "Synthetic stay" },
      schedule: { start: coreDateBoundary("2026-12-14"), end: coreDateBoundary("2026-12-17") },
      ...coreDefaults("member"),
      acl: { visibility: "GROUP", people: [] },
    },
  });
  const original = applyCoreCommand(emptyCoreGraph(), create, context, now).graph;
  const entry = randomUUID();
  const successor = randomUUID();
  const append = validateCoreCommand({
    ...command(),
    operationId: randomUUID(),
    command: "APPEND_INSTRUCTION",
    target: { kind: "INSTRUCTION", id: entry },
    baseVector: [{ kind: "INSTRUCTION", id: entry, revision: null }, { kind: "ITEM", id, revision: 1 }],
    payload: {
      itemId: id, section: "ARRIVAL", body: "Ring reception.", sensitivity: "NORMAL",
      sourceRepresentationId: null, acl: { visibility: "GROUP", people: [] },
    },
  });
  const accepted = applyCoreCommand(original, append, context, now).graph;
  const correction = validateCoreCommand({
    ...append,
    operationId: randomUUID(),
    command: "CORRECT_INSTRUCTION",
    baseVector: [
      ...[{ kind: "INSTRUCTION", id: entry, revision: 1 }, { kind: "INSTRUCTION", id: successor, revision: null }]
        .sort((a, b) => a.id.localeCompare(b.id)),
      { kind: "ITEM", id, revision: 2 },
    ],
    payload: { newEntryId: successor, body: "Ring the side bell.", sensitivity: "NORMAL", acl: { visibility: "GROUP", people: [] } },
  });
  const verify = (intent: typeof append, graph: typeof original, managedMcp = false) =>
    f.storage.withLockedCommand(
      { ...commandScope(), operationId: intent.operationId, baseVector: intent.baseVector, manualCompatibility: "MANUAL", ...(managedMcp ? { managedMcp: true } : {}) },
      (tx) => tx.verifyAdmission(intent, "a".repeat(64), graph),
    );

  await expect(verify(append, original)).resolves.toBeUndefined();
  await expect(verify(correction, accepted)).resolves.toBeUndefined();
  await expect(verify(append, original, true)).rejects.toThrow("CORE_CAPABILITY_CLOSED");
  const privateAppend = validateCoreCommand({
    ...append, payload: { ...(append.payload as object), acl: { visibility: "PRIVATE", people: [] } },
  });
  await expect(verify(privateAppend, original)).rejects.toThrow("CORE_INSTRUCTION_SCOPE_UNRESOLVED");
  expect(f.queries.filter(({ sql }) => sql.includes("otr.core.instruction_entry")).map(({ params }) => params))
    .toEqual([
      ["APPEND_INSTRUCTION", id, append.operationId, entry, "", actor, trip, "ARRIVAL"],
      ["CORRECT_INSTRUCTION", id, correction.operationId, successor, entry, actor, trip, "ARRIVAL"],
    ]);
});

it("checks all flight memberships inside the locked delete graph", async () => {
  const f = fixture();
  const deletion = validateCoreCommand({
    ...command(), command: "DELETE_ITEM",
    baseVector: [{ kind: "ITEM", id, revision: 1 }],
    payload: { reason: "Synthetic deletion", graphHash: "0".repeat(64) },
  });
  await f.storage.withLockedCommand(
    { ...commandScope(), operationId: deletion.operationId, baseVector: deletion.baseVector },
    async tx => { await tx.readLockedGraph(deletion); },
  );
  const lock = f.queries.findIndex(q => q.params.includes("otr-core2-trip:" + trip));
  expect(lock).toBeGreaterThan(-1);
  expect(f.queries.findIndex(q => q.sql.includes("trip_flight_journeys"))).toBeGreaterThan(lock);
});

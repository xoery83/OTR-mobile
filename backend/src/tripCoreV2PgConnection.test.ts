import { randomUUID } from "node:crypto";
import { createTripParentReceiptPgReader, createTripPgStorage } from "./tripCreatePgStorage";
import { tripMetadataV2Boundary } from "./tripMetadataV2";
import { createTripMetadataV2PgStorage } from "./tripMetadataV2PgStorage";
import { createTripPersonCloudCreatePgPort } from "./tripPersonCloudCreatePg";
import { runSourcePdfTimings, type CorePgStep } from "./sourcePdfTiming";
import { withCorePgStorageTransaction } from "./tripCoreV2PgStorage";
import { universalPgTransaction } from "./universalPg";
import { beforeEach, expect, it, vi } from "vitest";
import {
  createCorePgConnection,
  createSourcePgConnection,
  createSourcePdfPgConnection,
  createTripPgConnection,
  createTripMetadataPgConnection,
  createPersonPgConnection,
  createModelTaskPgConnection,
  createMcpCandidateConsentPgConnection,
} from "./tripCoreV2PgConnection";
const f = vi.hoisted(() => ({
  config: {} as Record<string, unknown>,
  principal: "otr_trip_core_v2_gateway",
  recovery: false,
  setupFault: null as null | "principal" | "role" | "result" | "missing" | "set",
  constructorFailure: false,
  discardFailure: false,
  personAdditiveAvailable: false,
  personCapabilityFailure: false,
  parentResult: null as unknown,
  metadataResult: null as unknown,
  metadataReceipt: null as unknown,
  parentSqlState: null as string | null,
  parentByActor: new Map<string, unknown>(),
  parentScopeAllowed: true,
  queryCalls: [] as { sql: string; parameters: readonly unknown[] }[],
  connect: vi.fn(),
  destroy: vi.fn(),
  end: vi.fn<() => void | Promise<void>>(),
  queries: [] as string[],
}));
vi.mock("pg", () => ({
  Client: class {
    connection = { stream: { destroy: f.destroy } };
    constructor(config: Record<string, unknown>) {
      if (f.constructorFailure) throw Error("client initialization failed");
      f.config = config;
    }
    on() {}
    async connect() {
      f.connect();
    }
    async end() {
      await f.end();
    }
    async query(sql: string, parameters: readonly unknown[] = []) {
      f.queries.push(sql);
      f.queryCalls.push({ sql, parameters });
      if (f.discardFailure && sql === "DISCARD ALL") throw Error("reset failed");
      if (sql.startsWith("BEGIN") && sql.endsWith("SELECT session_user AS principal,current_user AS role")) {
        if (f.setupFault === "set") throw Object.assign(Error("SET_FAILED_AFTER_BEGIN"), { code: "22023" });
        const identity = {
          principal: f.setupFault === "principal" ? "another_principal" : f.principal,
          role: f.setupFault === "role" ? "another_role" : f.principal,
        };
        return [
          { command: "BEGIN", rows: [{ principal: f.principal, role: f.principal }] },
          { command: "SET", rows: [] },
          { command: "SET", rows: [] },
          { command: "SET", rows: [] },
          { command: f.setupFault === "result" ? "SET" : "SELECT", rows: f.setupFault === "missing" ? [] : [identity] },
        ];
      }
      if (sql.includes("has_function_privilege(to_regprocedure")) {
        if (f.personCapabilityFailure) throw Error("capability query failed");
        return { rows: [{ available: f.personAdditiveAvailable }] };
      }
      if (sql.includes("trip_create_parent_result")) {
        if (f.parentSqlState) throw Object.assign(Error("PRIVATE_SQL_PARAMS"), { code: f.parentSqlState });
        return { rows: [{ result: f.parentByActor.get(String(parameters[0])) ?? f.parentResult }] };
      }
      if (sql.includes("trip_create_finite_scope_allowed")) return { rows: [{ allowed: f.parentScopeAllowed }] };
      if (sql.includes("trip_create_result(")) return { rows: [{ result: f.parentByActor.get(String(parameters[1])) ?? f.parentResult }] };
      if (sql.includes("trip_metadata_finite_scope_allowed")) return { rows: [{ allowed: true }] };
      if (sql.includes("trip_metadata_update_command")) return { rows: [{ result: f.metadataReceipt }] };
      if (sql.includes("trip_metadata_snapshot")) return { rows: [{ result: f.metadataResult }] };
      return {
        rows: sql.includes("pg_is_in_recovery")
          ? [{ principal: f.principal, role: f.principal, recovery: f.recovery }]
          : sql === "SELECT session_user AS principal,current_user AS role"
            ? [{ principal: f.principal, role: f.principal }]
            : [],
      };
    }
  },
}));
const config = {
  host: "db.synthetic.invalid",
  port: 5432,
  database: "postgres",
  password: "synthetic",
};
beforeEach(() => {
  f.principal = "otr_trip_core_v2_gateway";
  f.recovery = false;
  f.setupFault = null;
  f.constructorFailure = false;
  f.discardFailure = false;
  f.personAdditiveAvailable = false;
  f.personCapabilityFailure = false;
  f.parentResult = null;
  f.metadataResult = null;
  f.metadataReceipt = null;
  f.parentSqlState = null;
  f.parentByActor.clear();
  f.parentScopeAllowed = true;
  f.queryCalls = [];
  f.connect.mockClear();
  f.destroy.mockClear();
  f.end.mockClear();
  f.queries = [];
});
it("requires a dedicated TLS primary and destroys a finished fresh session", async () => {
  const c = createCorePgConnection(config);
  await c.withLease(async (lease) => {
    await lease.query("BEGIN");
    await lease.query("COMMIT");
  });
  expect(f.config.user).toBe("otr_trip_core_v2_gateway");
  expect(f.config.ssl).toMatchObject({ rejectUnauthorized: true });
  expect(f.destroy).toHaveBeenCalled();
});
it.each([false, true])("resets a queued Core session before dispatch and retires it on reset failure (reset failure: %s)", async (resetFailure) => {
  const connection = createCorePgConnection(config, true);
  let unblock!: () => void;
  const held = new Promise<void>((resolve) => { unblock = resolve; });
  const finish = async (lease: Parameters<Parameters<typeof connection.withLease>[0]>[0]) => {
    await lease.query("BEGIN");
    await lease.query("COMMIT");
  };
  const first = connection.withLease(async (lease) => {
    await lease.query("BEGIN");
    await lease.query("SET LOCAL ROLE otr_trip_core_v2_writer");
    await held;
    await lease.query("COMMIT");
  });
  f.discardFailure = resetFailure;
  const next = vi.fn(finish);
  const queued = connection.withLease(next);
  unblock();
  await first;
  if (resetFailure) {
    await expect(queued).rejects.toThrow("reset failed");
    expect(next).not.toHaveBeenCalled();
  } else {
    await queued;
    expect(next).toHaveBeenCalledOnce();
    expect(f.queries.slice(-4)).toEqual(["COMMIT", "DISCARD ALL", "BEGIN", "COMMIT"]);
  }
  expect(f.connect).toHaveBeenCalledOnce();
  expect(f.destroy).toHaveBeenCalledTimes(resetFailure ? 1 : 0);
  await connection.withLease(finish);
  expect(f.connect).toHaveBeenCalledTimes(resetFailure ? 2 : 1);
  await connection.close();
  expect(f.destroy).toHaveBeenCalledTimes(resetFailure ? 2 : 1);
});

it("reuses the clean sustained Core connection across an empty queue and retires it after 45 seconds idle", async () => {
  vi.useFakeTimers();
  const connection = createCorePgConnection(config, true);
  const run = (actor: string) => connection.withLease(async (lease) => {
    await lease.query("BEGIN");
    await lease.query("SELECT set_config('otr.core.actor',$1,true)", [actor]);
    await lease.query("COMMIT");
  });
  try {
    const firstActor = randomUUID();
    const nextActor = randomUUID();
    await run(firstActor);
    await vi.advanceTimersByTimeAsync(38_000);
    await run(nextActor);
    expect(f.connect).toHaveBeenCalledOnce();
    expect(f.queries.slice(-4)).toEqual(["DISCARD ALL", "BEGIN", "SELECT set_config('otr.core.actor',$1,true)", "COMMIT"]);
    expect(f.queryCalls.filter(({ sql }) => sql.includes("set_config"))).toEqual([
      expect.objectContaining({ parameters: [firstActor] }),
      expect.objectContaining({ parameters: [nextActor] }),
    ]);
    await vi.advanceTimersByTimeAsync(44_999);
    expect(f.destroy).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(f.destroy).toHaveBeenCalledOnce();
    await run(nextActor);
    expect(f.connect).toHaveBeenCalledTimes(2);
  } finally {
    await connection.close();
    vi.useRealTimers();
  }
});

it("rejects pooled addresses, foreign principals, replicas and unfinished transactions", async () => {
  expect(() => createCorePgConnection({ ...config, port: 6543 })).toThrow();
  expect(() =>
    createCorePgConnection({ ...config, host: "foo.pooler.supabase.com" }),
  ).toThrow();
  for (const identity of [
    { principal: "service_role", recovery: false },
    { principal: "otr_trip_core_v2_gateway", recovery: true },
  ]) {
    Object.assign(f, identity);
    await expect(
      createCorePgConnection(config).withLease(async () => undefined),
    ).rejects.toThrow("CORE_PRINCIPAL_UNAVAILABLE");
  }
  f.recovery = false;
  await expect(
    createCorePgConnection(config).withLease(async (lease) => {
      await lease.query("BEGIN");
    }),
  ).rejects.toThrow("CORE_TRANSACTION_UNFINISHED");
});

it("Source uses its own fixed principal through the same verified TLS driver", async () => {
  f.principal = "otr_trip_source_command_gateway";
  await createSourcePgConnection(config).withLease(async (lease) => {
    await lease.query("BEGIN");
    await lease.query("COMMIT");
  });
  expect(f.config.user).toBe("otr_trip_source_command_gateway");
  expect(f.config.ssl).toMatchObject({ rejectUnauthorized: true });
});

it("Trip create uses only its own fixed principal on a verified primary", async () => {
  f.principal = "otr_trip_create_gateway";
  await createTripPgConnection(config).withLease(async (lease) => {
    await lease.query("BEGIN");
    await lease.query("COMMIT");
  });
  expect(f.config.user).toBe("otr_trip_create_gateway");
  expect(f.config.ssl).toMatchObject({ rejectUnauthorized: true });
  f.principal = "otr_trip_core_v2_gateway";
  await expect(
    createTripPgConnection(config).withLease(async () => undefined),
  ).rejects.toThrow("CORE_PRINCIPAL_UNAVAILABLE");
});

it("Person uses only its reserved principal through the verified TLS primary driver", async () => {
  f.principal = "otr_trip_person_command_gateway";
  await createPersonPgConnection(config).withLease(async (lease) => {
    await lease.query("BEGIN");
    await lease.query("COMMIT");
  });
  expect(f.config.user).toBe("otr_trip_person_command_gateway");
  expect(f.config.ssl).toMatchObject({ rejectUnauthorized: true });
  f.principal = "service_role";
  await expect(
    createPersonPgConnection(config).withLease(async () => undefined),
  ).rejects.toThrow("CORE_PRINCIPAL_UNAVAILABLE");
});

it("advertises Person v3 only from a completed read-only capability transaction", async () => {
  f.principal = "otr_trip_person_command_gateway";
  f.personAdditiveAvailable = true;
  const { additive } = createTripPersonCloudCreatePgPort(
    createPersonPgConnection(config),
    { existingOwnerV2: true },
  );

  await expect(additive!.available()).resolves.toBe(true);
  expect(f.queries.slice(1)).toEqual([
    "BEGIN READ ONLY",
    expect.stringContaining("has_function_privilege"),
    "COMMIT",
  ]);

  f.personAdditiveAvailable = false;
  await expect(additive!.available()).resolves.toBe(false);
  expect(f.queries.at(-1)).toBe("COMMIT");

  f.personCapabilityFailure = true;
  await expect(additive!.available()).resolves.toBe(false);
  expect(f.queries.at(-1)).toBe("ROLLBACK");

  f.personCapabilityFailure = false;
  f.personAdditiveAvailable = true;
  await expect(additive!.available()).resolves.toBe(true);
});

it.each([
  ["Core", "otr_trip_core_v2_gateway", () => createCorePgConnection(config)],
  ["public Consent", "otr_public_beta_consent_gateway", () => createMcpCandidateConsentPgConnection(config, true)],
] as const)("serves concurrent %s requests FIFO through fresh isolated sessions", async (_name, principal, createConnection) => {
  f.principal = principal;
  const connection = createConnection();
  const order: string[] = [];
  let release!: () => void, started!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const ready = new Promise<void>((resolve) => {
    started = resolve;
  });
  const first = connection.withLease(async (lease) => {
    await lease.query("BEGIN");
    order.push("first");
    started();
    await held;
    await lease.query("COMMIT");
    order.push("first committed");
  });
  await ready;
  const next = (name: string) =>
    connection.withLease(async (lease) => {
      order.push(name);
      await lease.query("BEGIN");
      await lease.query("COMMIT");
    });
  const finished = expect(
    Promise.all([first, next("second"), next("third")]),
  ).resolves.toEqual([undefined, undefined, undefined]);
  await Promise.resolve();
  expect(order).toEqual(["first"]);
  release();
  await finished;
  expect(order).toEqual(["first", "first committed", "second", "third"]);
  expect(f.end).toHaveBeenCalledTimes(3);
  expect(f.queries.filter((query) => query.includes("pg_is_in_recovery"))).toHaveLength(
    3,
  );
});

it("returns the slot if fresh client construction fails", async () => {
  const connection = createCorePgConnection(config);
  f.constructorFailure = true;
  await expect(connection.withLease(vi.fn())).rejects.toMatchObject({
    message: "client initialization failed",
    coreLeaseDiagnostic: { holderPhase: "SETUP", waiterCount: 0, waitMs: expect.any(Number) },
  });
  f.constructorFailure = false;
  await connection.withLease(async (lease) => {
    await lease.query("BEGIN");
    await lease.query("COMMIT");
  });
});

it("releases a failed Core holder before running the next fresh transaction", async () => {
  const connection = createCorePgConnection(config);
  let release!: () => void, started!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const ready = new Promise<void>((resolve) => {
    started = resolve;
  });
  const first = connection.withLease(async (lease) => {
    await lease.query("BEGIN");
    started();
    await held;
    throw Error("holder failed");
  });
  const failed = expect(first).rejects.toThrow("holder failed");
  await ready;
  const second = expect(
    connection.withLease(async (lease) => {
      await lease.query("BEGIN");
      await lease.query("COMMIT");
    }),
  ).resolves.toBeUndefined();
  release();
  await failed;
  await second;
  expect(f.end).toHaveBeenCalledTimes(2);
});

it("bounds Core waiters and never runs an expired queued callback", async () => {
  vi.useFakeTimers();
  let release!: () => void;
  try {
    const connection = createCorePgConnection(config),
      work = vi.fn();
    let started!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const ready = new Promise<void>((resolve) => {
      started = resolve;
    });
    const first = connection.withLease(async (lease) => {
      await lease.query("BEGIN");
      started();
      await held;
      await lease.query("COMMIT");
    });
    await ready;
    const waiting = Promise.allSettled(
      Array.from({ length: 4 }, () => connection.withLease(work)),
    );
    let expired = false;
    void waiting.then(() => {
      expired = true;
    });
    await expect(connection.withLease(work)).rejects.toMatchObject({
      message: "CORE_CONNECTION_BUSY",
      coreLeaseDiagnostic: { waitMs: 0, holderAgeMs: 0, holderPhase: "APPLICATION", waiterCount: 4 },
    });
    await vi.advanceTimersByTimeAsync(14_999);
    expect(expired).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    const outcomes = await waiting;
    expect(outcomes[0]).toMatchObject({ status: "rejected", reason: {
      coreLeaseDiagnostic: { waitMs: 15_000, holderAgeMs: 15_000, holderPhase: "APPLICATION", waiterCount: 3 },
    } });
    expect(
      outcomes.every(
        (outcome) =>
          outcome.status === "rejected" &&
          outcome.reason.message === "CORE_CONNECTION_BUSY",
      ),
    ).toBe(true);
    expect(work).not.toHaveBeenCalled();
    release();
    await first;
    await connection.withLease(async (lease) => {
      await lease.query("BEGIN");
      await lease.query("COMMIT");
    });
  } finally {
    release?.();
    vi.useRealTimers();
  }
});

it("keeps other owning principals fail-fast while occupied", async () => {
  f.principal = "otr_trip_person_command_gateway";
  const connection = createPersonPgConnection(config);
  let release!: () => void, started!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const ready = new Promise<void>((resolve) => {
    started = resolve;
  });
  const first = connection.withLease(async (lease) => {
    await lease.query("BEGIN");
    started();
    await held;
    await lease.query("COMMIT");
  });
  await ready;
  await expect(connection.withLease(vi.fn())).rejects.toThrow("CORE_CONNECTION_BUSY");
  release();
  await first;
});

it("PDF decoding gets a bounded Source-only lease while normal Source timeouts remain unchanged", async () => {
  const pdf = createSourcePdfPgConnection;
  f.principal = "otr_trip_source_command_gateway";
  await pdf(config).withLease(async (lease) => {
    await lease.query("BEGIN");
    await lease.query("COMMIT");
  });
  expect(f.config.user).toBe("otr_trip_source_command_gateway");
  expect(f.config.connectionTimeoutMillis).toBe(5000);
  expect(f.config.query_timeout).toBe(5000);
  expect(f.config.options).toBe(
    "-c statement_timeout=5000 -c lock_timeout=1000 -c idle_in_transaction_session_timeout=65000",
  );
  await createSourcePgConnection(config).withLease(async (lease) => {
    await lease.query("BEGIN");
    await lease.query("COMMIT");
  });
  expect(f.config.connectionTimeoutMillis).toBe(3000);
  expect(f.config.options).toBe(
    "-c statement_timeout=5000 -c lock_timeout=1000 -c idle_in_transaction_session_timeout=5000",
  );
});

it("PDF total lease retires at 75s and cannot send late statements", async () => {
  vi.useFakeTimers();
  try {
    f.principal = "otr_trip_source_command_gateway";
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const outcome = createSourcePdfPgConnection(config)
      .withLease(async (lease) => {
        await lease.query("BEGIN");
        await blocked;
        await lease.query("COMMIT");
      })
      .then(
        () => "unexpected",
        (error: Error) => error.message,
      );
    await vi.advanceTimersByTimeAsync(31000);
    expect(f.destroy).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(44000);
    expect(await outcome).toBe("CORE_CONNECTION_TIMEOUT");
    expect(f.destroy).toHaveBeenCalled();
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(f.queries).not.toContain("COMMIT");
  } finally {
    vi.useRealTimers();
  }
});

it("lets a progressing owning Core transaction finish beyond 30s without relaxing query or idle limits", async () => {
  vi.useFakeTimers();
  try {
    const outcome = createCorePgConnection(config)
      .withLease(async (lease) => {
        await lease.query("BEGIN");
        for (let i = 0; i < 9; i++) {
          await new Promise((resolve) => setTimeout(resolve, 4000));
          await lease.query("SELECT 1");
        }
        await lease.query("COMMIT");
      })
      .then(
        () => "committed",
        (error: Error) => error.message,
      );
    await vi.advanceTimersByTimeAsync(36000);
    expect(await outcome).toBe("committed");
    expect(f.config.query_timeout).toBe(5000);
    expect(f.config.options).toBe(
      "-c statement_timeout=5000 -c lock_timeout=1000 -c idle_in_transaction_session_timeout=5000",
    );
  } finally {
    vi.useRealTimers();
  }
});

it("retires Core at its 60s hard deadline and rejects any late COMMIT", async () => {
  vi.useFakeTimers();
  let release!: () => void;
  try {
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const outcome = createCorePgConnection(config)
      .withLease(async (lease) => {
        await lease.query("BEGIN");
        await blocked;
        await lease.query("COMMIT");
      })
      .then(
        () => "unexpected",
        (error: Error) => error,
      );
    await vi.advanceTimersByTimeAsync(59999);
    expect(f.destroy).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(await outcome).toMatchObject({ message: "CORE_CONNECTION_TIMEOUT", coreLeaseDiagnostic: {
      waitMs: 0, holderAgeMs: 60_000, holderPhase: "APPLICATION", waiterCount: 0,
    } });
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(f.queries).not.toContain("COMMIT");
  } finally {
    release?.();
    vi.useRealTimers();
  }
});

it.each(["PDF", "ordinary Source", "ordinary Person"])("reuses one clean %s socket, then destroys it if session reset fails", async (kind) => {
  const isPerson = kind === "ordinary Person";
  f.principal = isPerson ? "otr_trip_person_command_gateway" : "otr_trip_source_command_gateway";
  const connection = isPerson ? createPersonPgConnection(config, true)
    : kind === "PDF" ? createSourcePdfPgConnection(config) : createSourcePgConnection(config, true);
  const work = async (
    lease: Parameters<Parameters<typeof connection.withLease>[0]>[0],
  ) => {
    expect(lease.verifiedSourceSession).toBe(isPerson ? undefined : true);
    await lease.query("BEGIN");
    if (!isPerson) await lease.query("SET LOCAL ROLE otr_trip_source_writer");
    await lease.query("COMMIT");
  };
  try {
    await connection.withLease(work);
    await connection.withLease(work);
    expect(f.connect).toHaveBeenCalledTimes(1);
    expect(f.queries.filter((sql) => sql === "DISCARD ALL")).toHaveLength(1);
    expect(f.queries.indexOf("DISCARD ALL")).toBeLessThan(f.queries.lastIndexOf("BEGIN"));
    expect(f.destroy).not.toHaveBeenCalled();
    f.discardFailure = true;
    const blocked = vi.fn(work);
    await expect(connection.withLease(blocked)).rejects.toThrow("reset failed");
    expect(blocked).not.toHaveBeenCalled();
    expect(f.destroy).toHaveBeenCalledOnce();
    await connection.withLease(work);
    expect(f.connect).toHaveBeenCalledTimes(2);
  } finally {
    await connection.close();
  }
  expect(f.destroy).toHaveBeenCalledTimes(2);
});

it.each([
  { firstPath: "PDF", nextPath: "PDF" },
  { firstPath: "PDF", nextPath: "ordinary Source" },
  { firstPath: "ordinary Source", nextPath: "PDF" },
])("waits for $firstPath retirement before opening $nextPath", async ({ firstPath, nextPath }) => {
  vi.useFakeTimers();
  f.principal = "otr_trip_source_command_gateway";
  const pdf = createSourcePdfPgConnection(config);
  const source = createSourcePgConnection(config, true);
  const first = firstPath === "PDF" ? pdf : source;
  const nextConnection = nextPath === "PDF" ? pdf : source;
  const work = async (
    lease: Parameters<Parameters<typeof pdf.withLease>[0]>[0],
  ) => {
    await lease.query("BEGIN");
    await lease.query("COMMIT");
  };
  let finishClose!: () => void;
  try {
    await first.withLease(work);
    f.end.mockImplementationOnce(() => new Promise<void>((resolve) => { finishClose = resolve; }));
    await vi.advanceTimersByTimeAsync(15000);
    expect(f.end).toHaveBeenCalledOnce();
    const next = (async () => {
      if (first !== nextConnection) await first.discardIdle();
      await nextConnection.withLease(work);
    })();
    await vi.advanceTimersByTimeAsync(0);
    expect(f.connect).toHaveBeenCalledOnce();
    finishClose();
    await next;
    expect(f.connect).toHaveBeenCalledTimes(2);
  } finally {
    finishClose?.();
    await source.close();
    await pdf.close();
    vi.useRealTimers();
  }
});


it("retains actual adapter connect failure stage without changing the original error", async () => {
  const log = vi.spyOn(console, "info").mockImplementation(() => {});
  const original = Object.assign(Error("PRIVATE_PASSWORD_CONNECTION"), { code: "53300" });
  f.connect.mockImplementationOnce(() => { throw original; });
  const connection = createCorePgConnection(config);
  try {
    await expect(runSourcePdfTimings("core-request", "core-read", () =>
      connection.withLease(async (lease) => { await lease.query("COMMIT"); }),
    )).rejects.toBe(original);
    expect(f.queries).toEqual([]);
    expect(f.end).toHaveBeenCalledOnce();
    const result = JSON.parse(String(log.mock.calls[0][0]));
    expect(result).toMatchObject({ requestId: "core-request", phases: {
      pg_connect: { count: 1, errorCodes: { "53300": 1 } },
    } });
    expect(JSON.stringify(log.mock.calls)).not.toContain("PRIVATE_");
    await connection.withLease(async (lease) => { await lease.query("COMMIT"); });
  } finally { log.mockRestore(); }
});


it("preserves fail-fast behavior for legacy unwrapped Parent leases", async () => {
  f.principal = "otr_trip_create_gateway";
  const log = vi.spyOn(console, "info").mockImplementation(() => {});
  const connection = createTripPgConnection(config);
  let release!: () => void, started!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  const ready = new Promise<void>((resolve) => { started = resolve; });
  const first = connection.withLease(async (lease) => {
    await lease.query("BEGIN"); started(); await held; await lease.query("COMMIT");
  });
  await ready;
  try {
    const read = createTripParentReceiptPgReader(connection);
    await expect(runSourcePdfTimings("parent-busy", "parent-receipt-read", () => read(randomUUID(), randomUUID())))
      .rejects.toMatchObject({ status: 503, code: "TRIP_CREATE_UNAVAILABLE" });
    expect(f.connect).toHaveBeenCalledOnce();
    const row = JSON.parse(String(log.mock.calls[0][0]));
    expect(row.phases).toEqual({ pg_lease_wait: expect.objectContaining({ errorCodes: { CORE_CONNECTION_BUSY: 1 } }) });
    expect(f.queries).toHaveLength(2);
  } finally { release(); await first; log.mockRestore(); }
});

it.each(["connect", "query", "schema"] as const)("retains the original Parent READ %s failure phase before classification", async (stage) => {
  f.principal = "otr_trip_create_gateway";
  const log = vi.spyOn(console, "info").mockImplementation(() => {});
  const actor = randomUUID(), trip = randomUUID();
  if (stage === "connect") f.connect.mockImplementationOnce(() => { throw Object.assign(Error("PRIVATE_PASSWORD"), { code: "53300" }); });
  if (stage === "query") f.parentSqlState = "57014";
  if (stage === "schema") f.parentResult = { PRIVATE_BODY: "PRIVATE_VALUES" };
  try {
    const read = createTripParentReceiptPgReader(createTripPgConnection(config));
    await expect(runSourcePdfTimings("parent-" + stage, "parent-receipt-read", () => read(actor, trip)))
      .rejects.toMatchObject({ status: 503, code: "TRIP_CREATE_UNAVAILABLE" });
    const row = JSON.parse(String(log.mock.calls[0][0]));
    if (stage === "connect") {
      expect(row.phases.pg_connect.errorCodes).toEqual({ "53300": 1 });
      expect(row.phases.pg_read_result).toBeUndefined();
      expect(f.queries).toEqual([]);
    } else if (stage === "query") {
      expect(row.phases.pg_source_command.errorCodes).toEqual({ "57014": 1 });
      expect(row.phases.pg_read_result.errorCodes).toEqual({ "57014": 1 });
      expect(f.queries.at(-1)).toBe("ROLLBACK");
    } else {
      expect(row.phases.pg_source_command.failures).toEqual({});
      expect(row.phases.pg_read_result.errorCodes).toEqual({ RESULT_SCHEMA_INVALID: 1 });
      expect(f.queries.at(-1)).toBe("ROLLBACK");
    }
    for (const secret of [actor, trip, "PRIVATE_"]) expect(JSON.stringify(log.mock.calls)).not.toContain(secret);
  } finally { log.mockRestore(); }
});

it("preserves the owning Parent READ result and fresh-session retirement", async () => {
  f.principal = "otr_trip_create_gateway";
  const actor = randomUUID(), trip = randomUUID();
  f.parentResult = { operationId: randomUUID(), tripId: trip, actorAccountId: actor,
    name: "PRIVATE_TRIP_NAME", destination: null, startDate: null, endDate: null,
    ownerPersonId: randomUUID(), coreEpoch: randomUUID(), coreRevision: 1, coreAccessRevision: 1,
    formatVersion: 2, destinations: [], metadataRevision: 0 };
  const log = vi.spyOn(console, "info").mockImplementation(() => {});
  try {
    const read = createTripParentReceiptPgReader(createTripPgConnection(config));
    const result = await runSourcePdfTimings("parent-ok", "parent-receipt-read", () => read(actor, trip));
    expect(result).toEqual(f.parentResult);
    expect(f.end).toHaveBeenCalledOnce();
    expect(f.queries.at(-1)).toBe("COMMIT");
    const row = JSON.parse(String(log.mock.calls[0][0]));
    expect(row.phases.pg_read_result.failures).toEqual({});
    expect(row.phases.pg_read_result.errorCodes).toBeUndefined();
    expect(JSON.stringify(log.mock.calls)).not.toContain("PRIVATE_");
  } finally { log.mockRestore(); }
});


function parentValue(actor: string, trip: string) {
  return { operationId: randomUUID(), tripId: trip, actorAccountId: actor,
    name: "PRIVATE_PARENT", destination: null, startDate: null, endDate: null,
    ownerPersonId: randomUUID(), coreEpoch: randomUUID(), coreRevision: 1, coreAccessRevision: 1,
    formatVersion: 2, destinations: [], metadataRevision: 0 };
}

it("serializes concurrent Parent and Receipt reads on the same single factory", async () => {
  f.principal = "otr_trip_create_gateway";
  const actor = randomUUID(), trip = randomUUID();
  f.parentResult = parentValue(actor, trip);
  const connection = createTripPgConnection(config);
  const reads = { withLease: connection.withReadLease.bind(connection) };
  const parent = createTripParentReceiptPgReader(reads), receipts = createTripPgStorage(reads);
  let live = 0, maximum = 0;
  f.connect.mockImplementation(() => { maximum = Math.max(maximum, ++live); });
  f.end.mockImplementation(() => { live--; });
  try {
    const result = await Promise.all([parent(actor, trip), parent(actor, trip), receipts.receipt(actor, (f.parentResult as { operationId: string }).operationId)]);
    expect(result).toEqual([f.parentResult, f.parentResult, f.parentResult]);
    expect(maximum).toBe(1);expect(live).toBe(0);
    expect(f.connect).toHaveBeenCalledTimes(3);expect(f.end).toHaveBeenCalledTimes(3);
  } finally { f.connect.mockReset(); f.end.mockReset(); }
});

it("returns two Metadata v3 HTTP reads queued behind the active owning lease", async () => {
  f.principal = "otr_trip_metadata_gateway";
  const connection = createTripMetadataPgConnection(config);
  const port = createTripMetadataV2PgStorage(connection);
  const actor = randomUUID(), tripId = randomUUID();
  f.metadataResult = {
    formatVersion: 3, actorAccountId: actor, tripId, metadataRevision: 1,
    metadata: { name: "Synthetic", destination: null, destinations: [], startDate: null, endDate: null },
  };
  let release!: () => void, started!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  const ready = new Promise<void>((resolve) => { started = resolve; });
  const active = connection.withLease(async (lease) => {
    await lease.query("BEGIN");
    started();
    await held;
    await lease.query("COMMIT");
  });
  await ready;
  const read = () => tripMetadataV2Boundary(new Request(`http://unit/v2/trips/${tripId}/metadata`, {
    headers: { "OTR-Trip-Metadata-Version": "3", "OTR-Metadata-Operation-Id": randomUUID() },
  }), actor, port);
  const waiting = Promise.all([read(), read()]);
  try {
    expect(f.connect).toHaveBeenCalledOnce();
  } finally {
    release();
    await active;
  }
  for (const response of await waiting) {
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(f.metadataResult);
  }
  expect(f.connect).toHaveBeenCalledTimes(3);
  expect(f.end).toHaveBeenCalledTimes(3);
});

it.each([true, false, "timeout"] as const)("rechecks Managed metadata write admission after a concurrent read (%s)", async (allowed) => {
  f.principal = "otr_trip_metadata_gateway";
  const connection = createTripMetadataPgConnection(config);
  const storage = createTripMetadataV2PgStorage(connection);
  const actor = randomUUID(), tripId = randomUUID(), operationId = randomUUID();
  const before = { name: "Synthetic", destination: null, startDate: null, endDate: null, destinations: [] };
  const input = { formatVersion: 3 as const, tripId, operationId, expectedMetadataRevision: 2,
    before, after: { ...before, endDate: "2026-12-17" } };
  f.metadataResult = { formatVersion: 3, actorAccountId: actor, tripId, metadataRevision: 2, metadata: before };
  f.metadataReceipt = { ...input, actorAccountId: actor, resultMetadataRevision: 3 };
  let release!: () => void, started!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  const ready = new Promise<void>((resolve) => { started = resolve; });
  const polling = connection.withReadLease(async (lease) => {
    await lease.query("BEGIN");
    started();
    await held;
    await lease.query("COMMIT");
  });
  await ready;
  if (allowed === "timeout") vi.useFakeTimers();
  const admit = vi.fn(async () => allowed === true);
  const update = storage.update(actor, input, admit);
  try {
    if (allowed === "timeout") {
      const rejected = expect(update).rejects.toMatchObject({ code: "TRIP_METADATA_LEASE_BUSY" });
      await vi.advanceTimersByTimeAsync(15_001);
      await rejected;
    }
    expect(f.connect).toHaveBeenCalledOnce();
    expect(admit).not.toHaveBeenCalled();
  } finally {
    release();
    await polling;
    if (allowed === "timeout") vi.useRealTimers();
  }
  if (allowed === "timeout") {
    expect(admit).not.toHaveBeenCalled();
    expect(f.queries.some((sql) => sql.includes("trip_metadata_update_command"))).toBe(false);
    return;
  }
  if (allowed) await expect(update).resolves.toEqual(f.metadataReceipt);
  else await expect(update).rejects.toMatchObject({ code: "MCP_WRITE_ADMISSION_DENIED" });
  expect(admit).toHaveBeenCalledExactlyOnceWith(actor, input);
  expect(f.queries.filter((sql) => sql.includes("trip_metadata_update_command"))).toHaveLength(allowed ? 1 : 0);
});

it("lets reads wait for an active write lease but never queues a new Create write", async () => {
  f.principal = "otr_trip_create_gateway";
  const actor = randomUUID(), trip = randomUUID();f.parentResult = parentValue(actor, trip);
  const connection = createTripPgConnection(config);
  let release!: () => void, started!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const ready = new Promise<void>(resolve => { started = resolve; });
  const activeWrite = connection.withLease(async lease => { await lease.query("BEGIN");started();await held;await lease.query("COMMIT"); });
  await ready;
  const parent = createTripParentReceiptPgReader({ withLease: connection.withReadLease.bind(connection) });
  const pendingRead = parent(actor, trip);
  const input = { operationId: randomUUID(), tripId: trip, name: "No late write", destination: null, startDate: null, endDate: null };
  try {
    await expect(createTripPgStorage(connection).create(actor, input)).rejects.toMatchObject({ code: "TRIP_CREATE_UNAVAILABLE" });
    expect(f.connect).toHaveBeenCalledOnce();
    expect(f.queries.some(sql => sql.includes("trip_create_command"))).toBe(false);
  } finally { release();await activeWrite; }
  expect(await pendingRead).toEqual(f.parentResult);
  expect(f.queries.some(sql => sql.includes("trip_create_command"))).toBe(false);
  expect(f.connect).toHaveBeenCalledTimes(2);
});

it.each([
  ["otr_trip_create_gateway", createTripPgConnection],
  ["otr_trip_metadata_gateway", createTripMetadataPgConnection],
] as const)("bounds %s read waiters and keeps busy writes out of the queue", async (principal, connect) => {
  vi.useFakeTimers();f.principal = principal;
  const connection = connect(config), work = vi.fn();
  let release!: () => void, started!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const ready = new Promise<void>(resolve => { started = resolve; });
  const active = connection.withLease(async lease => { await lease.query("BEGIN");started();await held;await lease.query("COMMIT"); });
  await ready;
  try {
    const pending = Promise.allSettled(Array.from({ length: 4 }, () => connection.withReadLease(work)));
    await expect(connection.withReadLease(work)).rejects.toThrow("CORE_CONNECTION_BUSY");
    await expect(connection.withLease(work)).rejects.toThrow("CORE_CONNECTION_BUSY");
    await vi.advanceTimersByTimeAsync(15001);
    expect((await pending).every(x => x.status === "rejected" && x.reason.message === "CORE_CONNECTION_BUSY")).toBe(true);
    expect(work).not.toHaveBeenCalled();
    release();await active;
    await connection.withReadLease(async lease => { await lease.query("BEGIN");await lease.query("COMMIT"); });
    expect(work).not.toHaveBeenCalled();
  } finally { release();await active;vi.useRealTimers(); }
});

it("releases failed Trip leases and rechecks queued Parent scope", async () => {
  f.principal = "otr_trip_create_gateway";
  const actor = randomUUID(), trip = randomUUID();f.parentResult = parentValue(actor, trip);
  const connection = createTripPgConnection(config);
  let release!: () => void, started!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const ready = new Promise<void>(resolve => { started = resolve; });
  const first = connection.withLease(async lease => { await lease.query("BEGIN");started();await held;throw Error("failed owner"); }).catch(e => e.message);
  await ready;
  const read = createTripParentReceiptPgReader({ withLease: connection.withReadLease.bind(connection) });
  const pending = read(actor, trip).catch(e => e.code);
  f.parentScopeAllowed = false;release();expect(await first).toBe("failed owner");
  expect(await pending).toBe("TRIP_CREATE_CLOSED");
  expect(f.queries.at(-1)).toBe("ROLLBACK");
  f.parentScopeAllowed = true;expect(await read(actor, trip)).toEqual(f.parentResult);
  expect(f.end).toHaveBeenCalledTimes(3);
});

it("keeps queued Parent actor and Trip results isolated across fresh identities", async () => {
  f.principal = "otr_trip_create_gateway";
  const actorA = randomUUID(), actorB = randomUUID(), tripA = randomUUID(), tripB = randomUUID();
  const valueA = parentValue(actorA, tripA), valueB = parentValue(actorB, tripB);
  f.parentByActor.set(actorA, valueA);f.parentByActor.set(actorB, valueB);
  const connection = createTripPgConnection(config), read = createTripParentReceiptPgReader({ withLease: connection.withReadLease.bind(connection) });
  expect(await Promise.all([read(actorA, tripA), read(actorB, tripB)])).toEqual([valueA, valueB]);
  expect(f.queryCalls.filter(x => x.sql.includes("trip_create_parent_result")).map(x => x.parameters)).toEqual([[actorA, tripA], [actorB, tripB]]);
  expect(f.queries.filter(sql => sql.includes("pg_is_in_recovery"))).toHaveLength(2);
  f.principal = "service_role";await expect(read(actorA, tripA)).rejects.toMatchObject({ code: "TRIP_CREATE_UNAVAILABLE" });
  f.principal = "otr_trip_create_gateway";expect(await read(actorB, tripB)).toEqual(valueB);
});


it("never connects or dispatches queued Trip reads after adapter close", async () => {
  f.principal = "otr_trip_create_gateway";
  const connection = createTripPgConnection(config), work = vi.fn();
  let release!: () => void, started!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const ready = new Promise<void>(resolve => { started = resolve; });
  const active = connection.withLease(async lease => {
    await lease.query("BEGIN");started();await held;await lease.query("COMMIT");
  });
  await ready;
  const pending = Promise.allSettled([connection.withReadLease(work), connection.withReadLease(work)]);
  await (connection as typeof connection & { close(): Promise<void> | undefined }).close();release();await active;
  expect((await pending).every(x => x.status === "rejected" && x.reason.message === "CORE_CONNECTION_RETIRED")).toBe(true);
  expect(work).not.toHaveBeenCalled();
  expect(f.connect).toHaveBeenCalledOnce();expect(f.end).toHaveBeenCalledOnce();
  await expect(connection.withReadLease(work)).rejects.toThrow("CORE_CONNECTION_RETIRED");
});

it("captures SQL failure phase without copying query text or parameters", async () => {
  f.parentSqlState = "42501";
  const error = await createCorePgConnection(config).withLease(async (lease) => {
    await lease.query("BEGIN");
    await lease.query("SELECT public.trip_create_parent_result($1)", ["PRIVATE_ACCOUNT"]);
  }).catch((error: unknown) => error);
  expect(error).toMatchObject({ code: "42501", coreLeaseDiagnostic: {
    holderPhase: "SQL", waiterCount: 0, waitMs: expect.any(Number), holderAgeMs: expect.any(Number),
  } });
  expect(Object.keys((error as { coreLeaseDiagnostic: object }).coreLeaseDiagnostic).sort())
    .toEqual(["holderAgeMs", "holderPhase", "waitMs", "waiterCount"]);
});

it("does not connect for a read abandoned before lease admission", async () => {
  const connection = createCorePgConnection(config);
  const signal = AbortSignal.abort();
  const read = vi.fn();
  await expect(connection.withLease(read, { signal })).rejects.toBe(signal.reason);
  expect(f.connect).not.toHaveBeenCalled();
  expect(read).not.toHaveBeenCalled();
  await connection.close();
});

it("does not start the read transaction when the client disconnects during connection setup", async () => {
  const connection = createCorePgConnection(config);
  const controller = new AbortController();
  const disconnect = new DOMException("Client disconnected", "AbortError");
  f.connect.mockImplementationOnce(() => controller.abort(disconnect));
  const read = vi.fn();
  await expect(connection.withLease(read, { signal: controller.signal })).rejects.toBe(disconnect);
  expect(read).not.toHaveBeenCalled();
  await connection.withLease(async lease => {
    await lease.query("BEGIN");
    await lease.query("COMMIT");
  });
  expect(f.connect).toHaveBeenCalledTimes(2);
  await connection.close();
});

it("removes an abandoned read from the saturated queue while preserving the other waiters' order", async () => {
  const connection = createCorePgConnection(config);
  const controller = new AbortController();
  let release!: () => void, started!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  const holding = new Promise<void>(resolve => { started = resolve; });
  const calls: string[] = [];
  const active = connection.withLease(async lease => {
    await lease.query("BEGIN");
    started();
    await hold;
    await lease.query("COMMIT");
  });
  await holding;
  const work = (label: string) => connection.withLease(async lease => {
    calls.push(label);
    await lease.query("BEGIN");
    await lease.query("COMMIT");
  });
  const read = vi.fn();
  const abandoned = connection.withLease(read, { signal: controller.signal });
  const ongoing = [work("original receipt"), work("original write"), work("another read")];
  try {
    await expect(work("excess")).rejects.toThrow("CORE_CONNECTION_BUSY");
    controller.abort();
    await expect(abandoned).rejects.toBe(controller.signal.reason);
    ongoing.push(work("replacement waiter"));
    expect(calls).toEqual([]);
  } finally {
    release();
    await active;
    await Promise.all(ongoing);
    await connection.close();
  }
  expect(read).not.toHaveBeenCalled();
  expect(calls).toEqual(["original receipt", "original write", "another read", "replacement waiter"]);
});

it.each([1, 5, 10, 20])("accepts a burst of %i Core requests with at most eight concurrent leases", async (count) => {
  const connection = createCorePgConnection(config, true, { connections: 8, waiters: 32 });
  let release!: () => void;
  let reachedPeak!: () => void;
  const hold = new Promise<void>((resolve) => { release = resolve; });
  const reached = new Promise<void>((resolve) => { reachedPeak = resolve; });
  let active = 0;
  let peak = 0;
  const requests = Array.from({ length: count }, (_, index) =>
    connection.withLease(async (lease) => {
      await lease.query("BEGIN");
      active++;
      peak = Math.max(peak, active);
      if (peak === Math.min(8, count)) reachedPeak();
      await hold;
      await lease.query("COMMIT");
      active--;
      return index;
    }),
  );
  await reached;
  release();
  try {
    expect(await Promise.all(requests)).toEqual(Array.from({ length: count }, (_, index) => index));
    expect(peak).toBe(Math.min(8, count));
    expect(f.connect).toHaveBeenCalledTimes(peak);
    expect(f.queries.filter((sql) => sql === "DISCARD ALL")).toHaveLength(count - peak);
  } finally {
    await connection.close();
  }
  expect(f.end).toHaveBeenCalledTimes(peak);
});

it("resets the reused session and logs pool depth and held time for a waiting request", async () => {
  const connection = createCorePgConnection(config, true, { connections: 1, waiters: 32 });
  const log = vi.spyOn(console, "info").mockImplementation(() => undefined);
  let release!: () => void;
  let entered!: () => void;
  const hold = new Promise<void>((resolve) => { release = resolve; });
  const ready = new Promise<void>((resolve) => { entered = resolve; });
  const first = connection.withLease(async (lease) => {
    await lease.query("BEGIN");
    entered();
    await hold;
    await lease.query("COMMIT");
  });
  await ready;
  const next = runSourcePdfTimings(randomUUID(), "core-command", () =>
    connection.withLease(async (lease) => {
      await lease.query("BEGIN");
      await lease.query("COMMIT");
    }),
  );
  release();
  try {
    await Promise.all([first, next]);
    expect(f.queries).toEqual([expect.stringContaining("pg_is_in_recovery"), "BEGIN", "COMMIT", "DISCARD ALL", "BEGIN", "COMMIT"]);
    expect(JSON.parse(String(log.mock.calls[0][0]))).toMatchObject({
      corePool: { limit: 1, active: 1, idle: 1, waiting: 1 },
      phases: { pg_lease_held: { count: 1 } },
    });
  } finally {
    log.mockRestore();
    await connection.close();
  }
});

it("bounds the configured queue and stops an abandoned or retired waiter without issuing SQL", async () => {
  const connection = createCorePgConnection(config, true, { connections: 2, waiters: 32 });
  const abandon = new AbortController();
  let release!: () => void;
  let bothActive!: () => void;
  const hold = new Promise<void>((resolve) => { release = resolve; });
  const started = new Promise<void>((resolve) => { bothActive = resolve; });
  let active = 0;
  const runners = Array.from({ length: 2 }, () => connection.withLease(async (lease) => {
    await lease.query("BEGIN");
    if (++active === 2) bothActive();
    await hold;
    await lease.query("ROLLBACK");
  }));
  await started;
  const work = vi.fn();
  const disconnect = new Error("client disconnected");
  const abandoned = expect(connection.withLease(work, { signal: abandon.signal })).rejects.toBe(disconnect);
  const queued = Array.from({ length: 31 }, () =>
    expect(connection.withLease(work)).rejects.toThrow("CORE_CONNECTION_RETIRED"),
  );
  try {
    await expect(connection.withLease(work)).rejects.toMatchObject({
      message: "CORE_CONNECTION_BUSY",
      coreLeaseDiagnostic: { waiterCount: 32 },
    });
    abandon.abort(disconnect);
    await abandoned;
    queued.push(expect(connection.withLease(work)).rejects.toThrow("CORE_CONNECTION_RETIRED"));
    await connection.close();
    await Promise.all(queued);
    expect(work).not.toHaveBeenCalled();
  } finally {
    release();
    await Promise.all(runners);
    await connection.close();
  }
});

it("reports the actual held request across another request's saturated lease queue", async () => {
  const log = vi.spyOn(console, "info").mockImplementation(() => {});
  const connection = createCorePgConnection(config), holderRequestId = randomUUID(), waiterId = randomUUID();
  let release!: () => void, started!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const ready = new Promise<void>(resolve => { started = resolve; });
  const first = runSourcePdfTimings(holderRequestId, "core-command", () => connection.withLease(async lease => { await lease.query("BEGIN"); started(); await held; await lease.query("COMMIT"); }));
  await ready;
  const queued = Promise.allSettled(Array.from({ length: 4 }, () => connection.withLease(async lease => { await lease.query("BEGIN"); await lease.query("COMMIT"); })));
  try {
    await expect(runSourcePdfTimings(waiterId, "core-capabilities", () => connection.withLease(async () => {}))).rejects.toMatchObject({ message: "CORE_CONNECTION_BUSY", coreLeaseDiagnostic: { holderRequestId, holderAction: "core-command", holderPhase: "APPLICATION", waiterCount: 4 } });
  } finally { release(); await first; await queued; await connection.close(); log.mockRestore(); }
});

it.each(["core-command", "core-receipt"] as const)("attributes a completed %s wait to the holder at enqueue", async (action) => {
  vi.useFakeTimers();
  const log = vi.spyOn(console, "info").mockImplementation(() => {});
  const connection = createCorePgConnection(config);
  const holderRequestId = randomUUID(), commandRequestId = randomUUID();
  let release!: () => void, started!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const ready = new Promise<void>(resolve => { started = resolve; });
  const work = async (lease: Parameters<Parameters<typeof connection.withLease>[0]>[0]) => {
    await lease.query("BEGIN");
    await lease.query("COMMIT");
  };
  const holder = runSourcePdfTimings(holderRequestId, "core-read", () => connection.withLease(async lease => {
    await lease.query("BEGIN");
    started();
    await held;
    await lease.query("COMMIT");
  }));
  await ready;
  const earlier = connection.withLease(work);
  const status = action === "core-receipt" ? 404 : 200;
  const command = runSourcePdfTimings(commandRequestId, action, async () => {
    await connection.withLease(work);
    return new Response(null, { status });
  });
  try {
    await vi.advanceTimersByTimeAsync(4000);
    release();
    expect((await command).status).toBe(status);
    const rows = log.mock.calls.map(([entry]) => JSON.parse(String(entry)));
    expect(rows.find(row => row.requestId === commandRequestId)?.coreLeaseWait).toEqual({
      waitMs: 4000, waitersAhead: 1, holderRequestId, holderAction: "core-read", holderPhase: "APPLICATION",
    });
    expect(rows.find(row => row.requestId === holderRequestId)?.coreLeaseWait).toBeUndefined();
  } finally {
    release();
    await Promise.allSettled([holder, earlier, command]);
    await connection.close();
    log.mockRestore();
    vi.useRealTimers();
  }
});

it("reports only fixed SQL step timings for existing Core command diagnostics", async () => {
  const log = vi.spyOn(console, "info").mockImplementation(() => {});
  const connection = createCorePgConnection(config);
  const requestId = randomUUID();
  const privateValue = randomUUID();
  const sql = "SELECT $1::text AS secret_sql_column";
  const run = () => withCorePgStorageTransaction(connection, async () => "", async ({ lease }) => {
    await lease.query(sql, [privateValue], "target_lookup");
    await lease.query(sql, [privateValue], "target_lookup");
    await lease.query(sql, [privateValue], privateValue as CorePgStep);
  });
  try {
    await run();
    expect(log).not.toHaveBeenCalled();
    await runSourcePdfTimings(requestId, "core-command", run);
    const row = JSON.parse(String(log.mock.calls[0][0]));
    const step = (count: number) =>
      ({ count, totalMs: expect.any(Number), maxMs: expect.any(Number) });
    expect(row.corePgSteps).toEqual({
      session_identity: step(1), transaction_begin: step(1),
      target_lookup: step(2), other: step(1), commit: step(1),
    });
    expect(row.phases.pg_sql_setup.count).toBe(5);
    expect(f.queryCalls).toContainEqual({ sql, parameters: [privateValue] });
    expect(JSON.stringify(row)).not.toMatch(new RegExp(privateValue + "|secret_sql_column"));

    await runSourcePdfTimings(requestId, "core-receipt", run);
    expect(JSON.parse(String(log.mock.calls[1][0])).corePgSteps).toBeUndefined();

    await expect(runSourcePdfTimings(requestId, "core-command", () =>
      withCorePgStorageTransaction(connection, async () => "", async () => {
        throw Error(privateValue);
      }),
    )).rejects.toThrow(privateValue);
    const rollback = JSON.parse(String(log.mock.calls[2][0]));
    expect(rollback.corePgSteps.rollback).toEqual(step(1));
    expect(rollback.corePgSteps.commit).toBeUndefined();
    expect(JSON.stringify(rollback)).not.toContain(privateValue);
  } finally {
    log.mockRestore();
    await connection.close();
  }
});

it("checks the last batch result before exposing a scoped Core lease", async () => {
  const connection = createCorePgConnection(config);
  const work = vi.fn(async ({ lease }: Parameters<Parameters<typeof withCorePgStorageTransaction>[2]>[0]) => {
    expect(lease.queryTransactionSetup).toBeUndefined();
    await lease.query("SELECT 1");
  });
  try {
    await withCorePgStorageTransaction(connection, async () => "", work);
    expect(work).toHaveBeenCalledOnce();
    expect(f.queryCalls.slice(1)).toEqual([
      {
        sql: "BEGIN ISOLATION LEVEL READ COMMITTED; SET LOCAL statement_timeout='5000ms'; SET LOCAL lock_timeout='1000ms'; SET LOCAL TIME ZONE 'UTC'; SELECT session_user AS principal,current_user AS role",
        parameters: [],
      },
      { sql: "SELECT 1", parameters: [] },
      { sql: "COMMIT", parameters: [] },
    ]);
  } finally {
    await connection.close();
  }
});

it.each(["principal", "role", "result", "missing", "set"] as const)(
  "blocks work and rolls back a Core setup batch failure (%s)",
  async (fault) => {
    f.setupFault = fault;
    const connection = createCorePgConnection(config);
    const work = vi.fn(async () => undefined);
    try {
      await expect(withCorePgStorageTransaction(connection, async () => "", work)).rejects.toThrow(
        fault === "set" ? "SET_FAILED_AFTER_BEGIN" : "CORE_PRINCIPAL_UNAVAILABLE",
      );
      expect(work).not.toHaveBeenCalled();
      expect(f.queries.at(-1)).toBe("ROLLBACK");
      expect(f.queries).toHaveLength(3);
    } finally {
      await connection.close();
    }
  },
);


it("serializes model-task adapters on the shared workload login", async () => {
  f.principal = "otr_external_integration_call_gateway";
  const flight = createModelTaskPgConnection(config);
  const imports = createModelTaskPgConnection({ ...config });
  expect(flight).toBe(imports);
  let unblock!: () => void;
  const blocked = new Promise<void>((resolve) => { unblock = resolve; });
  const first = universalPgTransaction(flight, async () => {
    await blocked;
    return "search";
  });
  const other = vi.fn(async () => "import");
  const second = universalPgTransaction(imports, other);
  expect(other).not.toHaveBeenCalled();
  unblock();
  await expect(Promise.all([first, second])).resolves.toEqual(["search", "import"]);
  expect(f.connect).toHaveBeenCalledTimes(2);
});

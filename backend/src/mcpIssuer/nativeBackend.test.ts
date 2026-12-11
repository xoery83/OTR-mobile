import { randomUUID } from "node:crypto";
import { SignJWT } from "jose";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { accountProfileBootstrapPath } from "@/data/api/accountProfileContracts";
import type { CorePgLease } from "../tripCoreV2PgStorage";
import { createMcpIssuerNativeBackend } from "./nativeBackend";

const pg = vi.hoisted(() => {
  const close = vi.fn(async () => {});
  const read = vi.fn(async () => ({ rows: [{ ready: true }] }));
  const rollback = vi.fn(async () => ({ rows: [] }));
  const retire = vi.fn();
  const query = vi.fn<CorePgLease["query"]>(async (sql) => {
    if (sql === "ROLLBACK") return rollback();
    return sql.includes("AS ready") ? read() : { rows: [] };
  });
  return {
    close,
    query,
    read,
    rollback,
    retire,
    open: vi.fn(() => ({
      close,
      withLease: async <T>(work: (lease: CorePgLease) => Promise<T>) => {
        const result = await work({ query, retire });
        const statements = query.mock.calls.map(([sql]) => sql);
        if (statements[0] !== "BEGIN READ ONLY" || statements.at(-1) !== "COMMIT")
          throw Error("CORE_TRANSACTION_UNFINISHED");
        return result;
      },
    })),
  };
});
vi.mock(import("../tripCoreV2PgConnection"), async (importOriginal) => ({
  ...(await importOriginal()),
  createCorePgConnection: pg.open,
}));

const origin = "https://isolated-auth.example.invalid";
const protectedOrigin = "https://protected.supabase.co";
const endpoint = { host: "isolated-core.example.invalid", port: 5432, database: "native_lab" };
const config = {
  supabase: {
    url: origin,
    publishableKey: "sb_publishable_isolated_fixture",
    secretKey: "isolated-private-fixture",
  },
  pin: {
    approvedIsolatedAuthIssuer: origin + "/auth/v1",
    protectedSupabaseOrigins: [protectedOrigin],
    approvedCoreDatabase: endpoint,
  },
  corePg: { ...endpoint, password: "fixture" },
};

beforeEach(() => {
  pg.open.mockClear();
  pg.close.mockClear();
  pg.query.mockClear();
  pg.retire.mockClear();
});
afterEach(() => vi.unstubAllGlobals());

it.each([
  "db.tuqigdxrvrerfewsxqgm.supabase.co",
  "DB.PROTECTED.SUPABASE.CO.",
  "api-dev.xoery.art",
])("rejects protected Core endpoint %s before opening the database", async (host) => {
  await expect(createMcpIssuerNativeBackend({
    ...config,
    pin: { ...config.pin, approvedCoreDatabase: { ...endpoint, host } },
    corePg: { ...config.corePg, host },
  })).rejects.toThrow("approved isolated Core database");
  expect(pg.open).not.toHaveBeenCalled();
});

it.each([
  "https://foreign.example.invalid",
  protectedOrigin + ":8443",
  "https://api-dev.xoery.art:8443",
  "https://tuqigdxrvrerfewsxqgm.supabase.co",
])("forbids an unapproved Auth origin %s before opening the database", async (url) => {
  await expect(createMcpIssuerNativeBackend({
    ...config,
    supabase: { ...config.supabase, url },
    pin: {
      ...config.pin,
      approvedIsolatedAuthIssuer:
        url.includes("foreign") ? config.pin.approvedIsolatedAuthIssuer : url + "/auth/v1",
    },
  })).rejects.toThrow("separately approved isolated Supabase origin");
  expect(pg.open).not.toHaveBeenCalled();
});

it("closes the Core connection and withholds the handler when Reader authority is unavailable", async () => {
  pg.read.mockResolvedValueOnce({ rows: [{ ready: false }] });
  await expect(createMcpIssuerNativeBackend(config)).rejects.toThrow("NATIVE_CANDIDATE_CORE_READER_UNAVAILABLE");
  expect(pg.query).toHaveBeenCalledWith(expect.stringContaining("trip_sustained_core_read_scope_allowed"), [config.corePg.database]);
  expect(pg.close).toHaveBeenCalledOnce();
});

it("checks the scoped member-access entry point used by original receipt reads", async () => {
  pg.read.mockResolvedValueOnce({ rows: [{ ready: false }] });
  await expect(createMcpIssuerNativeBackend(config)).rejects.toThrow("NATIVE_CANDIDATE_CORE_READER_UNAVAILABLE");
  expect(pg.query).toHaveBeenCalledWith(
    expect.stringContaining("to_regprocedure('public.trip_core_member_access(uuid,uuid,text,jsonb)'), 'EXECUTE'"),
    [config.corePg.database],
  );
  expect(pg.close).toHaveBeenCalledOnce();
});

it("withholds the handler if the deployed Core graph lacks a required column", async () => {
  const missingColumn = Object.assign(Error("missing Core column"), { code: "42703" });
  pg.query.mockImplementationOnce(async () => ({ rows: [] }))
    .mockImplementationOnce(async () => ({ rows: [{ ready: true }] }))
    .mockImplementationOnce(async () => ({ rows: [] }))
    .mockImplementationOnce(async () => ({ rows: [] }))
    .mockImplementationOnce(async () => { throw missingColumn; });
  await expect(createMcpIssuerNativeBackend(config)).rejects.toBe(missingColumn);
  expect(pg.query.mock.calls.map(([sql]) => sql)).toEqual([
    "BEGIN READ ONLY",
    expect.stringContaining("trip_core_read_person_bindings"),
    expect.stringMatching(/trip_core_read_state LIMIT 0$/),
    "SET LOCAL ROLE otr_trip_core_v2_writer",
    expect.stringMatching(/core_graph LIMIT 0$/),
    "ROLLBACK",
  ]);
  expect(pg.close).toHaveBeenCalledOnce();
});

it.each([false, true])("rolls back a failed startup lease, rollback failure %s", async (rollbackFailed) => {
  const original = Error("core schema probe failed");
  pg.read.mockRejectedValueOnce(original);
  if (rollbackFailed) pg.rollback.mockRejectedValueOnce(Error("connection unavailable"));
  await expect(createMcpIssuerNativeBackend(config)).rejects.toBe(original);
  expect(pg.query.mock.calls.map(([sql]) => sql)).toEqual([
    "BEGIN READ ONLY", expect.stringContaining("AS ready"), "ROLLBACK",
  ]);
  expect(pg.retire).toHaveBeenCalledTimes(rollbackFailed ? 1 : 0);
  expect(pg.close).toHaveBeenCalledOnce();
});

it("rejects a Core database outside the independently approved pin", async () => {
  await expect(createMcpIssuerNativeBackend({
    ...config,
    corePg: { ...config.corePg, database: "other_lab" },
  })).rejects.toThrow("approved isolated Core database");
  expect(pg.open).not.toHaveBeenCalled();
});

it("requires a publishable key for the isolated own-user profile", async () => {
  await expect(createMcpIssuerNativeBackend({
    ...config,
    supabase: { ...config.supabase, publishableKey: "sb_secret_fixture" },
  })).rejects.toThrow("ACCOUNT_PROFILE_ISOLATED_CONFIG_REQUIRED");
  expect(pg.open).not.toHaveBeenCalled();
});

it("rejects an opaque bearer before any outbound Auth or profile request", async () => {
  const wire = vi.fn();
  vi.stubGlobal("fetch", wire);
  const companion = await createMcpIssuerNativeBackend(config);
  try {
    const response = await companion.handle(new Request(
      "https://isolated-app.example.invalid" + accountProfileBootstrapPath,
      { method: "POST", headers: { Authorization: "Bearer opaque-mcp-access" }, body: "{}" },
    ));
    expect(response.status).toBe(401);
    expect(wire).not.toHaveBeenCalled();
  } finally {
    await companion.close();
  }
});

it("uses ordinary Auth and same-user RLS for profile initialization through the assembled HTTP handler", async () => {
  const id = randomUUID();
  const traces: string[] = [];
  const token = await new SignJWT({ role: "authenticated" })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer(config.pin.approvedIsolatedAuthIssuer)
    .setAudience("authenticated")
    .sign(new Uint8Array(32));
  let exists = false;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    expect(init?.redirect).toBe("error");
    const request = new Request(input, init);
    const url = new URL(request.url);
    traces.push(request.method + " " + url.pathname);
    expect(url.origin).toBe(origin);
    expect(request.headers.get("authorization")).toBe("Bearer " + token);
    expect(request.headers.get("apikey")).toBe(config.supabase.publishableKey);

    if (url.pathname === "/auth/v1/user")
      return Response.json({ id, is_anonymous: false });
    expect(url.pathname).toBe("/rest/v1/profiles");
    if (request.method === "GET") {
      expect(url.searchParams.get("id")).toBe("eq." + id);
      return Response.json(exists ? [{ id }] : []);
    }
    expect(request.method).toBe("POST");
    expect(await request.json()).toEqual({ id, display_name: "" });
    exists = true;
    return new Response(null, { status: 201 });
  });
  const companion = await createMcpIssuerNativeBackend(config);
  try {
    const request = new Request("https://isolated-app.example.invalid" + accountProfileBootstrapPath, {
      method: "POST",
      headers: { Authorization: "Bearer " + token },
      body: "{}",
    });
    const response = await companion.handle(request);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      schemaId: "otr.auth.account-profile-bootstrap/1",
      accountId: id,
      ready: true,
    });
    expect(traces).toEqual([
      "GET /auth/v1/user",
      "GET /auth/v1/user",
      "GET /rest/v1/profiles",
      "POST /rest/v1/profiles",
      "GET /rest/v1/profiles",
    ]);
  } finally {
    await companion.close();
  }
});

it("composes Native and candidate MCP Core ports over one scoped connection", async () => {
  const companion = await createMcpIssuerNativeBackend({ ...config, colocateMcpCore: true });
  try {
    expect(companion.mcpCoreConnection).toBeDefined();
    expect(pg.open).toHaveBeenCalledExactlyOnceWith(config.corePg, true);
  } finally {
    await companion.close();
  }
  expect(pg.close).toHaveBeenCalledOnce();
});

it("withholds a colocated candidate when the scoped Core writer lacks OAuth authority", async () => {
  pg.read.mockResolvedValueOnce({ rows: [{ ready: true }] }).mockResolvedValueOnce({ rows: [{ ready: false }] });
  await expect(createMcpIssuerNativeBackend({ ...config, colocateMcpCore: true }))
    .rejects.toThrow("MCP_CANDIDATE_CORE_AUTHORITY_UNAVAILABLE");
  expect(pg.query).toHaveBeenCalledWith(expect.stringContaining("mcp_issuer_lock_write_consent"));
  expect(pg.close).toHaveBeenCalledOnce();
});

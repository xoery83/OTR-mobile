import { createRemoteJWKSet, customFetch } from "jose";
import { Pool, type PoolConfig } from "pg";
import type { ExpenseWriterPlacement } from "./expenseWriter";
import { createMcpIssuerContinuityRead, createSupabaseMcpIdentity } from "./identity";

export type IssuerDatabaseConfig = Pick<PoolConfig,
  "host" | "port" | "database" | "user" | "password" | "max"> & {
  ssl?: true | { ca: string; cert?: string; key?: string };
};

function makePool(config: IssuerDatabaseConfig) {
  const loopback = config.host === "127.0.0.1" || config.host === "::1";
  const tls = config.ssl;
  const allowsTlsFields = tls && typeof tls === "object" &&
    typeof tls.ca === "string" && tls.ca.length > 0 &&
    Object.keys(tls).every((key) => ["ca", "cert", "key"].includes(key)) &&
    (tls.cert === undefined || typeof tls.cert === "string") &&
    (tls.key === undefined || typeof tls.key === "string");
  const verifiedTls = tls === true
    ? { rejectUnauthorized: true }
    : allowsTlsFields
      ? { ca: tls.ca, cert: tls.cert, key: tls.key, rejectUnauthorized: true }
      : undefined;
  if (!config.host || !config.database || !config.user || !config.password ||
      (!loopback && !verifiedTls) || (tls !== undefined && !verifiedTls))
    throw new TypeError("Candidate database requires dedicated credentials and verified TLS");
  const pool = new Pool({
    host: config.host,
    port: config.port ?? 5432,
    database: config.database,
    user: config.user,
    password: config.password,
    ssl: verifiedTls,
    max: config.max ?? 2,
    connectionTimeoutMillis: 3000,
    statement_timeout: 5000,
    idle_in_transaction_session_timeout: 10000,
  });
  pool.on("error", () => {
    console.warn(JSON.stringify({ event: "mcp_issuer_database_idle_error" }));
  });
  return pool;
}

export function createMcpIssuerDeploymentPorts(options: {
  authIssuer: string;
  publishableKey: string;
  maxIdentityLifetimeMs: number;
  state: IssuerDatabaseConfig;
  authority: IssuerDatabaseConfig;
}) {
  const authIssuer = new URL(options.authIssuer);
  const jwksUrl = new URL(authIssuer.href + "/.well-known/jwks.json");
  const key = createRemoteJWKSet(jwksUrl, {
    [customFetch]: (input, init) => fetch(input, { ...init, redirect: "error" }),
  });
  const statePool = makePool(options.state);
  const authorityPool = makePool(options.authority);
  const endpoint = (config: IssuerDatabaseConfig) => [
    config.host?.toLowerCase().replace(/\.$/, ""),
    config.port ?? 5432,
    config.database,
  ];
  if (JSON.stringify(endpoint(options.state)) !== JSON.stringify(endpoint(options.authority)))
    throw new TypeError("Candidate state and authority pools must share the same database");


  // Keep a separate small pool because state transactions can call Auth continuity.
  const query = async (sql: string, values: readonly string[], signal: AbortSignal) => {
    signal.throwIfAborted();
    const result = await authorityPool.query(sql, [...values]);
    signal.throwIfAborted();
    return result;
  };
  const identity = createSupabaseMcpIdentity({
    issuer: options.authIssuer,
    publishableKey: options.publishableKey,
    maxLifetimeMs: options.maxIdentityLifetimeMs,
    key,
    readContinuity: createMcpIssuerContinuityRead({ authIssuer: options.authIssuer, query }),
  });

  async function readyPool(pool: Pool) {
    const { rows } = await pool.query<{ ok: boolean }>(`
      SELECT pg_has_role(current_user, 'otr_mcp_oauth_state', 'USAGE')
          AND NOT (r.rolsuper OR r.rolbypassrls)
          AND to_regclass('mcp_oauth_state.grant_observations') IS NOT NULL
          AND identity.prosecdef AND snapshot.prosecdef
          AND has_schema_privilege(r.oid, snapshot.pronamespace, 'USAGE')
          AND has_schema_privilege(snapshot.proowner, identity.pronamespace, 'USAGE')
          AND has_function_privilege(r.oid, identity.oid, 'EXECUTE')
          AND has_function_privilege(r.oid, snapshot.oid, 'EXECUTE')
          AND has_function_privilege(snapshot.proowner, identity.oid, 'EXECUTE') AS ok
        FROM pg_roles r
        JOIN pg_proc identity ON identity.oid =
          to_regprocedure('mcp_oauth_state.mcp_issuer_identity_is_current(uuid,uuid)')
        JOIN pg_proc snapshot ON snapshot.oid =
          to_regprocedure('mcp_oauth_state.mcp_issuer_connection_snapshot(text,text,uuid,text,text,text,text,text)')
        WHERE r.rolname = current_user
    `);
    return rows.length === 1 && rows[0].ok === true;
  }

  async function seesWriter(pool: Pool, probe: ExpenseWriterPlacement) {
    const { rows } = await pool.query<{ seen: boolean }>(`
      SELECT NOT pg_catalog.pg_is_in_recovery()
          AND current_setting('default_transaction_read_only') = 'off'
          AND EXISTS (
            SELECT 1 FROM pg_catalog.pg_locks
             WHERE locktype = 'advisory' AND mode = 'ExclusiveLock' AND granted
               AND database = (SELECT oid FROM pg_catalog.pg_database WHERE datname = current_database())
               AND classid = $1::oid AND objid = $2::oid AND objsubid = 2 AND pid = $3::integer
          ) AS seen
    `, [...probe]);
    return rows.length === 1 && rows[0].seen === true;
  }

  return {
    identity,
    statePool,
    statusQuery: query,
    async observesExpenseWriterPlacement(probe: ExpenseWriterPlacement, signal: AbortSignal) {
      signal.throwIfAborted();
      const [state, authority] = await Promise.all([seesWriter(statePool, probe), seesWriter(authorityPool, probe)]);
      signal.throwIfAborted();
      return state && authority;
    },
    async readiness() {
      const [state, authority] = await Promise.all([readyPool(statePool), readyPool(authorityPool)]);
      return state && authority;
    },
    async close() {
      await Promise.all([statePool.end(), authorityPool.end()]);
    },
  };
}

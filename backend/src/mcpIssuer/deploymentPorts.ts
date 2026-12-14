import { createRemoteJWKSet, customFetch } from "jose";
import { Pool, type PoolConfig } from "pg";
import type { ExpenseWriterPlacement } from "./expenseWriter";
import { createMcpIssuerContinuityRead, createSupabaseMcpIdentity } from "./identity";
import { publicMcpIssuer, publicMcpResource } from "./publicBinding.mjs";

const publicStateRole = "otr_public_beta_oauth_runtime";
const publicStateReady = `
  session_user = $1 AND current_user = session_user AND r.rolcanlogin
  AND NOT (r.rolinherit OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication)
  AND NOT EXISTS (
    SELECT FROM pg_auth_members m WHERE m.member = r.oid
      OR (m.roleid = r.oid AND NOT (
        m.member = 'postgres'::regrole::oid AND m.admin_option AND NOT m.inherit_option AND NOT m.set_option))
  )
  AND (SELECT count(*) FROM pg_roles AS legacy
    WHERE legacy.rolname IN ('otr_mcp_oauth_state', 'otr_candidate_oauth_runtime')
      AND NOT (legacy.rolsuper OR legacy.rolbypassrls OR legacy.rolinherit OR legacy.rolcreaterole
        OR legacy.rolcreatedb OR legacy.rolreplication)
      AND legacy.rolcanlogin = (legacy.rolname = 'otr_candidate_oauth_runtime')) = 2
  AND NOT EXISTS (
    SELECT FROM (VALUES
      ('mcp_issuer_identity_is_current(uuid,uuid)',
        'edde4c706ad6913fa1bc943c67db3bf59d5e4d62fcb20b650bc21d12c3e485af', 's'),
      ('mcp_issuer_connection_snapshot(text,text,uuid,text,text,text,text,text)',
        'f9c8fa3fb85320bade5285c83965eae109fc5de4c3e4b2dc3357ae867a81023d', 's'),
      ('mcp_revoke_connection(text,uuid,text,text,text)',
        'c63fd79e0e1b47634a301d3d24b6ed2448b3f08eee3eccf72d606bcd640f4a2c', 'v')
    ) AS expected(signature, digest, volatility)
    LEFT JOIN pg_proc f ON f.oid = to_regprocedure('mcp_oauth_state.' || expected.signature)
    WHERE f.oid IS NULL OR NOT f.prosecdef OR f.proowner <> 'postgres'::regrole
      OR f.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog']::text[]
      OR f.provolatile::text <> expected.volatility
      OR encode(sha256(convert_to(f.prosrc, 'UTF8')), 'hex') <> expected.digest
      OR NOT has_function_privilege(r.oid, f.oid, 'EXECUTE')
      OR (SELECT count(*) FROM aclexplode(f.proacl) WHERE privilege_type = 'EXECUTE') <> 3
      OR EXISTS (
        SELECT FROM aclexplode(f.proacl) a WHERE a.privilege_type = 'EXECUTE'
          AND (a.grantee NOT IN (f.proowner, r.oid, to_regrole('otr_mcp_oauth_state')::oid)
            OR a.grantor <> f.proowner OR a.is_grantable)
      )
  )
  AND NOT EXISTS (
    SELECT FROM (VALUES
      ('artifacts', false, false, true,
        ARRAY['issuer','model','lookup_key','grant_key','uid_key','user_code_key','key_id','ciphertext','expires_at'],
        ARRAY['uid_key','user_code_key','key_id','ciphertext','expires_at','issued_at','revoked_at','consumed_at']),
      ('grant_bindings', true, true, false, ARRAY[]::text[], ARRAY[]::text[]),
      ('grant_observations', false, true, false, ARRAY[]::text[], ARRAY['access_key','usable_until']),
      ('connection_revocations', true, false, false, ARRAY[]::text[], ARRAY[]::text[])
    ) AS state(name, binds_resource, table_insert, table_delete, insert_columns, update_columns)
    LEFT JOIN pg_class c ON c.oid = to_regclass('mcp_oauth_state.' || state.name)
    WHERE c.oid IS NULL OR NOT c.relrowsecurity OR c.relowner <> 'postgres'::regrole
      OR NOT has_table_privilege(r.oid, c.oid, 'SELECT')
      OR has_table_privilege(r.oid, c.oid, 'INSERT') IS DISTINCT FROM state.table_insert
      OR has_table_privilege(r.oid, c.oid, 'DELETE') IS DISTINCT FROM state.table_delete
      OR has_table_privilege(r.oid, c.oid, 'UPDATE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
      OR has_table_privilege('otr_mcp_oauth_state', c.oid, 'TRUNCATE')
      OR has_table_privilege('otr_candidate_oauth_runtime', c.oid, 'TRUNCATE')
      OR EXISTS (
        SELECT FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
          AND (has_column_privilege(r.oid, c.oid, a.attnum, 'INSERT') IS DISTINCT FROM
              (state.table_insert OR a.attname::text = ANY(state.insert_columns))
            OR has_column_privilege(r.oid, c.oid, a.attnum, 'UPDATE') IS DISTINCT FROM
              (a.attname::text = ANY(state.update_columns))
            OR has_column_privilege(r.oid, c.oid, a.attnum, 'REFERENCES'))
      )
      OR NOT EXISTS (
        SELECT FROM pg_policy p
        WHERE p.polrelid = c.oid AND p.polname = 'sydney_public_beta_state'
          AND p.polpermissive AND p.polcmd = '*' AND p.polroles = ARRAY[r.oid]
          AND pg_get_expr(p.polqual, c.oid) = CASE WHEN state.binds_resource
            THEN format('((issuer = %L::text) AND (resource = %L::text))', $2::text, $3::text)
            ELSE format('(issuer = %L::text)', $2::text) END
          AND pg_get_expr(p.polwithcheck, c.oid) = pg_get_expr(p.polqual, c.oid)
      )
      OR NOT EXISTS (
        SELECT FROM pg_policy p
        WHERE p.polrelid = c.oid AND p.polname = 'sydney_dev_exclude_public_state'
          AND NOT p.polpermissive AND p.polcmd = '*'
          AND p.polroles = ARRAY[to_regrole('otr_mcp_oauth_state')::oid]
          AND pg_get_expr(p.polqual, c.oid) = format('(issuer <> %L::text)', $2::text)
          AND pg_get_expr(p.polwithcheck, c.oid) = pg_get_expr(p.polqual, c.oid)
      )
      OR EXISTS (
        SELECT FROM pg_policy p
        WHERE p.polrelid = c.oid AND p.polname <> 'sydney_public_beta_state'
          AND p.polroles && ARRAY[0::oid, r.oid]
      )
  )
`;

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
  publicBeta?: true;
}) {
  if (options.publicBeta &&
      [options.state, options.authority].some((config) =>
        config.user !== publicStateRole || typeof config.ssl !== "object" || !config.ssl.ca))
    throw new TypeError("Public Beta requires the dedicated OAuth state role and pinned database CA");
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
      SELECT ${options.publicBeta ? publicStateReady : "pg_has_role(current_user, 'otr_mcp_oauth_state', 'USAGE')"}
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
    `, options.publicBeta ? [publicStateRole, publicMcpIssuer, publicMcpResource] : []);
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

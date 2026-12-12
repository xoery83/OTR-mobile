// Offline. Apply only after the separately verified dormant installation.
// Undo only before any use. After activation keep this fence through rollback.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const digest = body => createHash("md5").update(body).digest("hex");
const hosted = "https://tuqigdxrvrerfewsxqgm.supabase.co/auth/v1";
const table = "public.otr_mcp_managed_consents";
const policy = "shared_dev_mcp_hosted_only";
const standing = read("../../supabase/dev-forward/mcp-managed/20261120000100_mcp_managed_standing.sql");
const status = read("../../supabase/dev-forward/mcp-connection-status/20261210000100_mcp_refreshed_status_bearer.sql");
function original(sql, signature, delimiter, hash, alter) {
  const name = signature.split("(")[0];
  const start = sql.indexOf("FUNCTION public." + name + "(");
  const header = sql.slice(start, sql.indexOf(delimiter, start));
  const body = sql.slice(start).split(delimiter)[1];
  if (start < 0 || digest(body) !== hash) throw Error("Re-review " + name);
  return { signature: "public." + signature, header, delimiter, before: body, after: alter(body) };
}
export const routines = [
  original(standing, "mcp_assert_managed_consent(uuid,uuid,jsonb)", "$consent$",
    "1fff3e2b591beba670329e32054d070a", () => "\n" + read("shared-dev-fence.sql")),
  original(status, "mcp_managed_observe_status_bearer(uuid,uuid,uuid,uuid,text,text,bigint)", "$function$",
    "79a57b0a5f3733bd212d3c2a2e7ab392", body => body
      .replace("OR p_expires_ms IS NULL", "OR p_issuer IS DISTINCT FROM '" + hosted + "'\n    OR p_expires_ms IS NULL")
      .replace("WHERE consent.id = p_evidence", "WHERE consent.id = p_evidence AND consent.oauth_session->>'issuer'=p_issuer")
      .replace("AND state = 'SESSION_OPEN'", "AND state = 'SESSION_OPEN' AND NOT (oauth_session ? 'issuer')")),
  original(status, "mcp_managed_connection_is_current(uuid,uuid,text,text,timestamptz)", "$function$",
    "63e4cb6daa0541a16362d855daa0e077", body => body
      .replace("AND EXISTS (", "AND p_issuer IS NOT DISTINCT FROM '" + hosted + "' AND EXISTS (")
      .replace("AND revoked.state = 'REVOKED'", "AND (revoked.state = 'REVOKED' OR revoked.oauth_session ? 'issuer')")),
];
const rule = `((session_key IS NULL AND oauth_session->>'issuer'='${hosted}') OR
    (session_key IS NOT NULL AND state IN ('SESSION_OPEN','REVOKED') AND NOT (oauth_session ? 'issuer')))`;
const check = version => `DO $check$
BEGIN
  IF (SELECT count(*) FROM pg_proc p JOIN (VALUES
      ${routines.map(r => "('" + r.signature + "','" + digest(r[version]) + "')").join(",\n      ")}
    ) f(signature, fingerprint) ON p.oid=to_regprocedure(f.signature)
    WHERE p.prosecdef AND p.proowner='postgres'::regrole AND p.proconfig=ARRAY['search_path=pg_catalog']
      AND md5(p.prosrc)=f.fingerprint) <> 3
    OR NOT EXISTS (SELECT FROM pg_class WHERE oid='${table}'::regclass AND relrowsecurity AND relowner='postgres'::regrole)
    OR NOT EXISTS (SELECT FROM pg_policy WHERE polrelid='${table}'::regclass
      AND polname='shared_dev_mcp_candidate_consent' AND polroles=ARRAY['otr_candidate_consent_gateway'::regrole::oid]
      AND pg_get_expr(polqual,polrelid)=format('((oauth_session ->> %L::text) = %L::text)','issuer','https://mcp-issuer-dev.xoery.art')
      AND pg_get_expr(polwithcheck,polrelid)=pg_get_expr(polqual,polrelid))
    OR (SELECT count(*) FROM pg_proc WHERE proowner='postgres'::regrole AND prosecdef AND proconfig=ARRAY['search_path=pg_catalog']
      AND pronamespace='mcp_oauth_state'::regnamespace AND
       ((oid=to_regprocedure('mcp_oauth_state.mcp_issuer_lock_write_binding(text,text,uuid,text,text,uuid,text,uuid,uuid,text,text,bigint,bigint,bigint,bigint)')
           AND md5(prosrc)='6e7a908deb249f1fd1a06a063bf10d96')
        OR (oid=to_regprocedure('mcp_oauth_state.mcp_issuer_lock_write_consent(text,uuid,text,uuid,uuid,text,text,text)')
           AND md5(prosrc)='d38797a82ce6c6e41fca04885c39d815'))) <> 2
    OR ${version === "before" ? "EXISTS" : "NOT EXISTS"} (SELECT FROM pg_policy WHERE polrelid='${table}'::regclass
      AND polname='${policy}'${version === "before" ? "" : `
      AND NOT polpermissive AND polcmd='*' AND polroles=ARRAY['otr_trip_core_v2_gateway'::regrole::oid]
      AND pg_get_expr(polqual,polrelid)=pg_get_expr(polwithcheck,polrelid)
      AND md5(pg_get_expr(polqual,polrelid))='967eed7cc2f413f2314d9ae01dc34c75'`})
  THEN RAISE EXCEPTION 'SHARED_DEV_FENCE_DRIFT'; END IF;
END $check$;`;

export function render(mode) {
  if (!["preflight", "forward", "verify", "undo"].includes(mode)) throw Error("Expected preflight, forward, verify or undo");
  const change = mode === "forward" || mode === "undo";
  const version = mode === "forward" || mode === "preflight" ? "before" : "after";
  const next = version === "before" ? "after" : "before";
  const sql = ["\\set ON_ERROR_STOP on", change ? "BEGIN;" : "BEGIN READ ONLY;",
    "SET LOCAL search_path=pg_catalog;", "SET LOCAL lock_timeout='1s';",
    "SET LOCAL statement_timeout='10s';", "SET LOCAL idle_in_transaction_session_timeout='15s';"];
  if (change) sql.push(`DO $scope$ BEGIN
  IF current_user <> 'postgres' OR session_user <> current_user OR current_database() <> 'postgres'
    OR current_setting('server_version_num')::int / 10000 <> 17 OR pg_is_in_recovery()
    OR current_setting('otr.mcp_candidate.install_scope',true) IS DISTINCT FROM 'SHARED_DEV_FENCE'
    OR NOT pg_try_advisory_xact_lock(hashtextextended('otr.mcp.shared-dev.install',0))
    OR EXISTS (SELECT FROM pg_stat_activity WHERE usename IN ('otr_candidate_oauth_runtime','otr_candidate_consent_gateway',
        'otr_mcp_expense_writer_gateway','otr_mcp_oauth_state'))
    OR (SELECT count(*) FROM pg_roles WHERE rolname IN ('otr_candidate_oauth_runtime','otr_candidate_consent_gateway',
        'otr_mcp_expense_writer_gateway','otr_mcp_oauth_state') AND NOT rolcanlogin) <> 4
  THEN RAISE EXCEPTION 'SHARED_DEV_FENCE_SCOPE'; END IF;
END $scope$;
LOCK TABLE mcp_oauth_state.artifacts, mcp_oauth_state.grant_bindings,
  mcp_oauth_state.grant_observations, mcp_oauth_state.connection_revocations,
  ${table} IN ACCESS EXCLUSIVE MODE NOWAIT;
DO $empty$ BEGIN
  IF EXISTS (SELECT FROM mcp_oauth_state.artifacts) OR EXISTS (SELECT FROM mcp_oauth_state.grant_bindings)
    OR EXISTS (SELECT FROM mcp_oauth_state.grant_observations) OR EXISTS (SELECT FROM mcp_oauth_state.connection_revocations)
    OR EXISTS (SELECT FROM ${table} WHERE oauth_session->>'issuer'='https://mcp-issuer-dev.xoery.art')
  THEN RAISE EXCEPTION 'SHARED_DEV_FENCE_NONEMPTY'; END IF;
END $empty$;`);
  sql.push(check(version));
  if (change) {
    sql.push(mode === "forward" ? `CREATE POLICY ${policy} ON ${table} AS RESTRICTIVE
  FOR ALL TO otr_trip_core_v2_gateway USING ${rule} WITH CHECK ${rule};`
      : `DROP POLICY ${policy} ON ${table} RESTRICT;`);
    for (const r of routines) sql.push("CREATE OR REPLACE " + r.header + r.delimiter + r[next] + r.delimiter + ";");
    sql.push(check(next));
  }
  return sql.concat(change ? "COMMIT;" : "ROLLBACK;").join("\n") + "\n";
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  process.stdout.write(render(process.argv[2]));

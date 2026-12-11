import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && args[0] !== "--install"))
  throw new Error("Usage: node render-isolated-fresh-trip-ledger.mjs [--install]");

const source = readFileSync(new URL(
  "../../supabase/dev-forward/r3-v1/202610080001_fresh_trip_ledger_initialization.sql", import.meta.url,
), "utf8");
if (createHash("sha256").update(source).digest("hex") !==
  "983674336ac12bffb7746a4d76fc0c79c53b7b3dfec307aaf1875d00aa55f4f2")
  throw new Error("The reviewed R3 initializer changed");
const definition = source.slice(
  source.indexOf("CREATE OR REPLACE FUNCTION public.add_trip_creator_as_journey_member()"),
  source.lastIndexOf("commit;"),
);
const original = "6aff434d161f063678984d1f7df712c9706e52bf81d79be1ac71b0baae8ba746";
const installed = "73de5cd814b1b1feafc4bf08418a3c402708c80fd87e38119b64f7d1104ada1c";

function verify(hash) {
  return `
DO $ledger_trigger$
DECLARE trigger_function oid := to_regprocedure('public.add_trip_creator_as_journey_member()');
BEGIN
  IF NOT EXISTS (
    SELECT FROM pg_proc p WHERE p.oid = trigger_function AND p.proowner = 'postgres'::regrole
      AND p.prosecdef AND p.proconfig = ARRAY['search_path=public']::text[]
      AND p.proacl = ARRAY['postgres=X/postgres'::aclitem]
      AND encode(extensions.digest(pg_get_functiondef(p.oid), 'sha256'), 'hex') = '${hash}'
  ) OR 1 <> (
    SELECT count(*) FROM pg_trigger t
      WHERE t.tgrelid = 'public.trips'::regclass AND t.tgfoid = trigger_function
  ) OR NOT EXISTS (
    SELECT FROM pg_trigger t WHERE t.tgrelid = 'public.trips'::regclass AND t.tgfoid = trigger_function
      AND t.tgname = 'on_trip_created_add_journey_creator' AND t.tgtype = 5 AND t.tgenabled = 'O'
      AND t.tgnargs = 0 AND t.tgqual IS NULL AND NOT t.tgisinternal
  ) OR NOT EXISTS (
    SELECT FROM pg_class c WHERE c.oid = 'public.ledger_settings'::regclass
      AND c.relowner = 'postgres'::regrole AND c.relrowsecurity AND c.relforcerowsecurity
  ) OR EXISTS (
    SELECT FROM unnest(ARRAY['anon','authenticated']) AS exposed(role)
    WHERE has_table_privilege(role, 'public.ledger_settings', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
       OR has_any_column_privilege(role, 'public.ledger_settings', 'SELECT,INSERT,UPDATE')
  ) THEN RAISE EXCEPTION 'MCP_ISOLATED_FRESH_LEDGER_CATALOG_MISMATCH'; END IF;
END
$ledger_trigger$;
`;
}

process.stdout.write(`\\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
DO $ledger_scope$
DECLARE issuer text := current_setting('otr.mcp_candidate.approved_issuer', true);
BEGIN
  IF current_user <> 'postgres'
     OR current_setting('otr.mcp_candidate.install_scope', true) IS DISTINCT FROM 'ISOLATED_CONSUMER_QA'
     OR current_setting('otr.mcp_candidate.approved_database', true) IS DISTINCT FROM current_database()
     OR issuer IS NULL OR to_regnamespace('mcp_oauth_state') IS NULL
     OR NOT EXISTS (
       SELECT FROM pg_class c JOIN pg_policy p ON p.polrelid = c.oid
       WHERE c.oid = to_regclass('public.otr_mcp_managed_consents') AND c.relrowsecurity
         AND p.polname = 'isolated_mcp_consent'
         AND p.polroles = ARRAY[to_regrole('otr_candidate_consent_gateway')::oid]
         AND pg_get_expr(p.polqual, c.oid) = format('((oauth_session ->> %L::text) = %L::text)', 'issuer', issuer)
         AND pg_get_expr(p.polqual, c.oid) = pg_get_expr(p.polwithcheck, c.oid)
         AND NOT EXISTS (SELECT FROM pg_policy other WHERE other.polrelid = c.oid AND other.oid <> p.oid)
     )
     OR EXISTS (SELECT FROM auth.users)
     OR EXISTS (SELECT FROM public.trips)
     OR EXISTS (SELECT FROM public.ledger_settings)
     OR EXISTS (SELECT FROM public.otr_mcp_managed_consents)
     OR EXISTS (SELECT FROM mcp_oauth_state.artifacts)
  THEN RAISE EXCEPTION 'MCP_ISOLATED_FRESH_LEDGER_SCOPE_REQUIRED'; END IF;
END
$ledger_scope$;
${verify(original)}
${definition}
${verify(installed)}
${args[0] === "--install" ? "COMMIT;" : "ROLLBACK;"}
`);

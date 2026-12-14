// Render only. The reviewed SQL must be run separately against the verified Sydney target.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const [mode, ...extra] = process.argv.slice(2);
if (extra.length || !["install", "uninstall"].includes(mode)) {
  throw new Error("Usage: render-sydney-public-beta-currency.mjs install|uninstall");
}
const install = mode === "install";
const quote = (value) => "'" + value.replaceAll("'", "''") + "'";
function pinned(path, sha) {
  const source = readFileSync(new URL("../../" + path, import.meta.url), "utf8");
  if (createHash("sha256").update(source).digest("hex") !== sha) {
    throw new Error("Review changed currency SQL: " + path);
  }
  return source;
}

function authority(name, sha) {
  const source = pinned("backend/src/mcpIssuer/currency" + name + "Authority.sql", sha);
  if ((source.match(/^(?:BEGIN|COMMIT|ROLLBACK);$/gim) ?? []).join() !== "BEGIN;,COMMIT;") {
    throw new Error("Unexpected transaction envelope: " + name);
  }
  return source.replace(/^BEGIN;\n/m, "").replace(/\nCOMMIT;\s*$/, "");
}

const replay = pinned("supabase/migrations/20261214000100_ledger_currency_replay_serialization.sql",
  "204a239659c308cb5c7abcdf07b754024ee94b6257fe31bd15e128eacb0b6f1a");
const reverseReplay = replay.slice(replay.indexOf("do $currency_replay$"), replay.indexOf("begin\n  definition"))
  + `begin
  definition := pg_get_functiondef('public.ledger_commit_journey_currency(uuid,uuid,text,bigint,text,text)'::regprocedure);
  definition := replace(definition, settings_lock || lookup_anchor, lookup_anchor);
  definition := replace(definition, new_guard, settings_lock || old_guard);
  execute definition;
end;
$currency_replay$;`;

const audit = "public.ledger_journey_currency_changes";
const index = "public.ledger_journey_currency_changes_mcp_followup";
const guard = "mcp_oauth_state.protect_currency_followup";
const guardBody = `
BEGIN
  IF current_user <> 'postgres' THEN
    IF TG_OP = 'TRUNCATE' THEN
      -- TRUNCATE can erase rows missing from an older MVCC snapshot.
      IF current_setting('transaction_isolation') <> 'read committed' THEN
        RAISE EXCEPTION 'MCP_CURRENCY_TRUNCATE_SNAPSHOT_UNSAFE' USING ERRCODE = '55000';
      END IF;
      IF EXISTS (SELECT FROM public.ledger_journey_currency_changes WHERE mcp_followup_pending)
      THEN RAISE EXCEPTION 'MCP_CURRENCY_FOLLOWUP_PENDING' USING ERRCODE = '55000'; END IF;
    ELSIF TG_OP = 'DELETE' OR NEW.id IS DISTINCT FROM OLD.id
        OR NEW.journey_id IS DISTINCT FROM OLD.journey_id THEN
      RAISE EXCEPTION 'MCP_CURRENCY_FOLLOWUP_PENDING' USING ERRCODE = '55000';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF TG_OP = 'UPDATE' THEN RETURN NEW; END IF;
  RETURN NULL;
END;
`;
const guardSha = createHash("sha256").update(guardBody).digest("hex");
const rowTrigger = "ledger_currency_followup_guard_row";
const truncateTrigger = "ledger_currency_followup_guard_truncate";
const installGuard = `CREATE FUNCTION ${guard}() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $guard$${guardBody}$guard$;
REVOKE ALL ON FUNCTION ${guard}() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER ${rowTrigger} BEFORE UPDATE OR DELETE ON ${audit}
  FOR EACH ROW WHEN (OLD.mcp_followup_pending) EXECUTE FUNCTION ${guard}();
CREATE TRIGGER ${truncateTrigger} BEFORE TRUNCATE ON ${audit}
  FOR EACH STATEMENT EXECUTE FUNCTION ${guard}();`;

const columns = [
  ["id", "uuid"], ["journey_id", "uuid"], ["actor_user_id", "uuid"], ["actor_member_id", "uuid"],
  ["old_currency", "text"], ["new_currency", "text"], ["old_scale", "smallint"], ["new_scale", "smallint"],
  ["settings_revision", "bigint"], ["preview_digest", "text"], ["affected_count", "integer"],
  ["unresolved_count", "integer"], ["created_at", "timestamp with time zone"],
];
const columnNames = columns.map(([name]) => name).join(",");
const routines = [
  ["public.mcp_managed_l3_trip_currency_approval(text,uuid,uuid,jsonb,boolean,uuid)",
    "3f11314a914be533ad7fed7b9db49963", "otr_mcp_operation_approval_gateway", true],
  ["mcp_oauth_state.mcp_issuer_commit_approved_journey_currency(uuid,uuid,uuid,uuid,uuid,jsonb)",
    "5ea07bfc1f91bf86afad88e706446052", "otr_mcp_expense_writer_gateway", true],
  ["public.ledger_acknowledge_mcp_currency_followup(uuid,uuid)", "ce345870446877f0f857d75cb559d5a3", "service_role", true],
  ["public.reconcile_ledger_deterministic_review(uuid,jsonb,jsonb,jsonb)", "74133d60e9cf5ab2a65c3276cc1d3187", "service_role", false],
];

const writer = JSON.parse(readFileSync(new URL("./sydney-public-beta-writer-preimage.json", import.meta.url), "utf8"));
const writerRows = writer.map(({ signature, after, acl }) =>
  `(${quote(signature)},${quote(after)},${quote(acl)}::aclitem[])`).join(",\n    ");

const scope = `DO $scope$ BEGIN
  IF session_user <> 'postgres' OR current_user <> session_user OR current_database() <> 'postgres'
     OR current_setting('server_version_num')::int / 10000 <> 17 OR pg_is_in_recovery()
     OR current_setting('otr.mcp_candidate.install_scope',true) IS DISTINCT FROM 'SYDNEY_PUBLIC_BETA_CURRENCY'
     OR NOT pg_try_advisory_xact_lock(hashtextextended('otr.mcp.shared-dev.install',0))
     OR NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'postgres' AND rolbypassrls)
     OR (SELECT count(*) FROM pg_roles WHERE rolname IN ('otr_public_beta_oauth_runtime','otr_public_beta_consent_gateway')
       AND NOT (rolcanlogin OR rolsuper OR rolbypassrls OR rolinherit OR rolcreaterole OR rolcreatedb OR rolreplication)) <> 2
     OR EXISTS (SELECT FROM pg_stat_activity WHERE usename IN ('otr_public_beta_oauth_runtime','otr_public_beta_consent_gateway'))
     OR EXISTS (SELECT FROM pg_roles candidate JOIN pg_auth_members m
       ON candidate.oid IN (m.member,m.roleid)
       WHERE candidate.rolname IN ('otr_public_beta_oauth_runtime','otr_public_beta_consent_gateway')
         AND NOT (m.roleid = candidate.oid AND m.member = 'postgres'::regrole
           AND m.admin_option AND NOT m.inherit_option AND NOT m.set_option))
     OR EXISTS (SELECT FROM (VALUES ${writerRows}) AS expected(signature, hash, acl)
       LEFT JOIN pg_proc p ON p.oid = to_regprocedure(expected.signature)
       WHERE p.oid IS NULL OR p.proowner <> 'postgres'::regrole OR NOT p.prosecdef
         OR p.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog']
         OR p.proacl IS DISTINCT FROM expected.acl
         OR encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') IS DISTINCT FROM expected.hash)
  THEN RAISE EXCEPTION 'MCP_SYDNEY_CURRENCY_TARGET_OR_WRITER_DRIFT'; END IF;
END $scope$;
LOCK TABLE public.mcp_operation_approval_contexts IN SHARE MODE NOWAIT;
LOCK TABLE ${audit} IN ACCESS EXCLUSIVE MODE NOWAIT;
DO $unused$ BEGIN
  IF EXISTS (SELECT FROM public.mcp_operation_approval_contexts
      WHERE resource = 'https://mcp.xoery.art/mcp' AND context#>>'{call,capabilityId}' = 'otr.trip.currency.update')
  THEN RAISE EXCEPTION 'MCP_SYDNEY_CURRENCY_PREUSE_ONLY'; END IF;
END $unused$;`;

function verify(installed) {
  const tableAcl = installed ? "{postgres=arwdDxtm/postgres,service_role=rdDxtm/postgres}"
    : "{postgres=arwdDxtm/postgres,service_role=arwdDxtm/postgres}";
  const rows = routines.map(([sig, hash, role, definer]) =>
    `(${quote(sig)},${quote(hash)},${quote(role)}::regrole::oid,${definer})`).join(",\n    ");
  const auditColumns = installed ? [...columns, ["mcp_followup_pending", "boolean"]] : columns;
  return `DO $verify$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_class c WHERE c.oid = '${audit}'::regclass
      AND c.relowner = 'postgres'::regrole AND c.relrowsecurity AND c.relforcerowsecurity
      AND c.relacl::text = ${quote(tableAcl)})
    OR EXISTS (SELECT FROM pg_policy WHERE polrelid = '${audit}'::regclass)
    OR ${installed ? `NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid = to_regprocedure('${guard}()')
      AND p.proowner = 'postgres'::regrole AND NOT p.prosecdef AND p.proconfig = ARRAY['search_path=pg_catalog']
      AND p.proacl::text = '{postgres=X/postgres}'
      AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') = '${guardSha}')
    OR (SELECT count(*) FROM pg_trigger WHERE tgrelid = '${audit}'::regclass AND NOT tgisinternal) <> 2
    OR (SELECT count(*) FROM pg_trigger WHERE tgrelid = '${audit}'::regclass AND tgenabled = 'O'
      AND tgfoid = to_regprocedure('${guard}()') AND tgnargs = 0 AND tgattr::text = ''
      AND ((tgname = '${rowTrigger}' AND tgtype = 27
            AND pg_get_triggerdef(oid) LIKE '% WHEN (old.mcp_followup_pending) EXECUTE FUNCTION %')
        OR (tgname = '${truncateTrigger}' AND tgtype = 34 AND tgqual IS NULL))) <> 2`
    : `to_regprocedure('${guard}()') IS NOT NULL
    OR EXISTS (SELECT FROM pg_trigger WHERE tgrelid = '${audit}'::regclass AND NOT tgisinternal)` }
    OR (SELECT jsonb_agg(jsonb_build_array(a.attname,format_type(a.atttypid,a.atttypmod)) ORDER BY a.attnum)
      FROM pg_attribute a WHERE a.attrelid = '${audit}'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
      IS DISTINCT FROM ${quote(JSON.stringify(auditColumns))}::jsonb
    OR EXISTS (SELECT FROM pg_attribute a
      WHERE a.attrelid = '${audit}'::regclass AND a.attnum > 0 AND NOT a.attisdropped
      AND (NOT a.attnotnull OR a.attgenerated <> '' OR a.attacl::text IS DISTINCT FROM
        ${installed ? "CASE WHEN a.attname <> 'mcp_followup_pending' THEN '{service_role=aw/postgres}' END" : "NULL"}))
    OR NOT EXISTS (SELECT FROM pg_proc p
      WHERE p.oid = 'public.ledger_commit_journey_currency(uuid,uuid,text,bigint,text,text)'::regprocedure
        AND p.proowner = 'postgres'::regrole AND p.prosecdef AND p.provolatile = 'v'
        AND p.proconfig = ARRAY['search_path=public'] AND p.proacl::text = '{postgres=X/postgres,service_role=X/postgres}'
        AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') =
          '${installed ? "fff9b3f8c2f8463efcdd805c82c9e5af2eab7c148ad7f19f297cc5a10b9dcd5b" : "15eaa9921370351d5785911eff8cb0c45d4f3048fbb940009926d9acc8fd2e4b"}'
        ${installed ? "" : "AND md5(pg_get_functiondef(p.oid)) = 'a823c8686927bed6295db703b14179fb'"})
    OR EXISTS (SELECT FROM (VALUES ${rows}) AS expected(signature, hash, grantee, definer)
      LEFT JOIN pg_proc p ON p.oid = to_regprocedure(expected.signature)
      WHERE ${installed ? `p.oid IS NULL OR p.proowner <> 'postgres'::regrole OR p.prosecdef <> expected.definer
        OR md5(pg_get_functiondef(p.oid)) <> expected.hash
        OR (SELECT count(*) FROM aclexplode(p.proacl) a WHERE a.grantor = p.proowner
          AND a.privilege_type = 'EXECUTE' AND NOT a.is_grantable
          AND a.grantee IN (p.proowner,expected.grantee)) <> 2
        OR EXISTS (SELECT FROM aclexplode(p.proacl) a WHERE a.grantor <> p.proowner
          OR a.is_grantable OR a.grantee NOT IN (p.proowner,expected.grantee))` : "p.oid IS NOT NULL"})
    OR ${installed ? `NOT EXISTS (SELECT FROM pg_index i WHERE i.indexrelid = to_regclass('${index}')
      AND i.indrelid = '${audit}'::regclass AND i.indisvalid AND i.indisready
      AND pg_get_indexdef(i.indexrelid,1,false) = 'id'
      AND pg_get_expr(i.indpred,i.indrelid) = 'mcp_followup_pending')
    OR NOT EXISTS (SELECT FROM pg_attrdef d JOIN pg_attribute a
      ON a.attrelid = d.adrelid AND a.attnum = d.adnum
      WHERE d.adrelid = '${audit}'::regclass AND a.attname = 'mcp_followup_pending'
        AND pg_get_expr(d.adbin,d.adrelid) = 'false')
    OR NOT has_column_privilege('service_role','${audit}','mcp_followup_pending','SELECT')
    OR has_column_privilege('service_role','${audit}','mcp_followup_pending','INSERT')
    OR has_column_privilege('service_role','${audit}','mcp_followup_pending','UPDATE')
    OR has_column_privilege('anon','${audit}','mcp_followup_pending','SELECT')
    OR has_column_privilege('authenticated','${audit}','mcp_followup_pending','SELECT')` : `to_regclass('${index}') IS NOT NULL`}
  THEN RAISE EXCEPTION 'MCP_SYDNEY_CURRENCY_SCHEMA_OR_ACL_DRIFT'; END IF;
END $verify$;`;
}

const changes = install ? [
  replay,
  authority("Approval", "7e611b5147c43b52dfec77c55f80b1eaebf69bd92e8b47bb5f85ef9dd09fff86"),
  authority("Review", "8e2d3c5e7a5971b0d36581b46394e35ed866e9081deaf47ca8e033ac8ab1278c"),
  authority("Write", "41e8db8579c07e89b2e22facb0a739e4cfbed6f02fdb706e63f5da9479585993"),
  installGuard,
  `REVOKE INSERT,UPDATE ON ${audit} FROM service_role;
GRANT INSERT (${columnNames}),UPDATE (${columnNames}) ON ${audit} TO service_role;`,
] : [
  `DO $pending$ BEGIN
  IF current_setting('otr.mcp_candidate.native_currency_recovery_stopped',true) IS DISTINCT FROM 'on'
    OR EXISTS (SELECT FROM ${audit} WHERE mcp_followup_pending)
  THEN RAISE EXCEPTION 'MCP_SYDNEY_CURRENCY_NATIVE_RECOVERY_OR_PENDING'; END IF;
END $pending$;`,
  ...routines.map(([signature]) => `DROP FUNCTION ${signature} RESTRICT;`),
  `DROP TRIGGER ${rowTrigger} ON ${audit} RESTRICT;
DROP TRIGGER ${truncateTrigger} ON ${audit} RESTRICT;
DROP FUNCTION ${guard}() RESTRICT;
DROP INDEX ${index} RESTRICT;
ALTER TABLE ${audit} DROP COLUMN mcp_followup_pending RESTRICT;
REVOKE INSERT (${columnNames}),UPDATE (${columnNames}) ON ${audit} FROM service_role;
GRANT INSERT,UPDATE ON ${audit} TO service_role;`,
  reverseReplay,
];

const transaction = ["BEGIN;", "SET LOCAL search_path = pg_catalog;", "SET LOCAL row_security = off;",
  "SET LOCAL lock_timeout = '2s';", "SET LOCAL statement_timeout = '8s';",
  scope, verify(!install), ...changes, verify(install), "COMMIT;", ""].join("\n");
if ((transaction.match(/^(?:BEGIN|COMMIT|ROLLBACK);$/gim) ?? []).join() !== "BEGIN;,COMMIT;") {
  throw new Error("Currency install must emit one transaction");
}
process.stdout.write("\\set ON_ERROR_STOP on\n" + transaction);

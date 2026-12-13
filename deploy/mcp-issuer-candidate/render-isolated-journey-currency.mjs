import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const [mode, ...extra] = process.argv.slice(2);
if (extra.length || (mode && !["--install", "--disable"].includes(mode))) {
  throw new Error("Usage: node render-isolated-journey-currency.mjs [--install|--disable]");
}

function pinned(path, digest) {
  const sql = readFileSync(new URL("../../" + path, import.meta.url), "utf8");
  if (createHash("sha256").update(sql).digest("hex") !== digest) {
    throw new Error("Review the changed currency authority: " + path);
  }
  return sql;
}

function transactionBody(name, digest) {
  const sql = pinned("backend/src/mcpIssuer/" + name + ".sql", digest);
  if ((sql.match(/^(?:BEGIN|COMMIT|ROLLBACK);$/gim) ?? []).join(",") !== "BEGIN;,COMMIT;") {
    throw new Error("Unexpected transaction envelope: " + name);
  }
  return sql.replace(/^BEGIN;\n/m, "").replace(/\nCOMMIT;\s*$/, "\n");
}

const deleteAuthority = [
  {
    signature: "public.mcp_managed_l3_trip_delete_approval(text,uuid,uuid,jsonb,boolean,uuid)",
    original: "9ca60e66ba55fe961c1580fb9f612a18",
    installed: "1e67710dec7f6a6f2076070a2670c0fa",
    role: "otr_mcp_operation_approval_gateway",
  },
  {
    signature: "public.mcp_managed_l3_assert_lifecycle(uuid,uuid,text,uuid,jsonb,jsonb)",
    original: "608b0522a0c9fba8cb91bf4da9b9af8d",
    installed: "053ad400e0195e0a40f7ec451d7334cb",
    role: "otr_trip_metadata_gateway",
  },
];

const approval = "public.mcp_managed_l3_trip_currency_approval(text,uuid,uuid,jsonb,boolean,uuid)";
const writer = "mcp_oauth_state.mcp_issuer_commit_approved_journey_currency(uuid,uuid,uuid,uuid,uuid,jsonb)";
const approvalRole = "otr_mcp_operation_approval_gateway";
const writerRole = "otr_mcp_expense_writer_gateway";
const newRoutines = [
  [approval, "3f11314a914be533ad7fed7b9db49963", approvalRole, true],
  [writer, "5ea07bfc1f91bf86afad88e706446052", writerRole, true],
  ["public.ledger_acknowledge_mcp_currency_followup(uuid,uuid)", "ce345870446877f0f857d75cb559d5a3", "service_role", true],
  ["public.reconcile_ledger_deterministic_review(uuid,jsonb,jsonb,jsonb)", "74133d60e9cf5ab2a65c3276cc1d3187", "service_role", false],
];

function verify(label, rows) {
  const expected = rows.map(([signature, digest, role, definer]) => {
    const roles = role ? `ARRAY['postgres'::regrole::oid, '${role}'::regrole::oid]` : "ARRAY['postgres'::regrole::oid]";
    return `('${signature}', '${digest}', ${roles}, ${definer})`;
  }).join(",\n    ");
  return `DO $${label}$
DECLARE expected record;
BEGIN
  FOR expected IN SELECT * FROM (VALUES
    ${expected}
  ) AS r(signature, digest, roles, definer) LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_proc p
      WHERE p.oid = to_regprocedure(expected.signature) AND p.proowner = 'postgres'::regrole
        AND p.prosecdef = expected.definer AND md5(pg_get_functiondef(p.oid)) = expected.digest
        AND ARRAY(
          SELECT a.grantee FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
          WHERE a.grantor = p.proowner AND a.privilege_type = 'EXECUTE' AND NOT a.is_grantable
          ORDER BY a.grantee
        ) = ARRAY(SELECT unnest(expected.roles) ORDER BY 1)
        AND NOT EXISTS (
          SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
          WHERE a.grantor <> p.proowner OR a.is_grantable
        )
    ) THEN RAISE EXCEPTION 'MCP_CURRENCY_AUTHORITY_DRIFT: %', expected.signature; END IF;
  END LOOP;
END $${label}$;`;
}

const gate = String.raw`BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '25s';
DO $currency_target$
DECLARE issuer constant text := 'https://mcp-auth.xoery.art';
BEGIN
  IF current_user <> 'postgres' OR session_user <> 'postgres'
     OR current_database() IS DISTINCT FROM current_setting('otr.mcp_candidate.approved_database', true)
     OR current_setting('otr.mcp_candidate.install_scope', true) IS DISTINCT FROM 'ISOLATED_CONSUMER_QA'
     OR current_setting('otr.mcp_candidate.approved_issuer', true) IS DISTINCT FROM issuer
     OR pg_is_in_recovery()
     OR NOT EXISTS (
       SELECT 1 FROM pg_class c JOIN pg_policy p ON p.polrelid = c.oid
       WHERE c.oid = to_regclass('public.otr_mcp_managed_consents')
         AND c.relowner = 'postgres'::regrole AND c.relrowsecurity
         AND p.polname = 'isolated_mcp_consent' AND p.polcmd = '*' AND p.polpermissive
         AND to_regrole('otr_candidate_consent_gateway') IS NOT NULL
         AND p.polroles = ARRAY[to_regrole('otr_candidate_consent_gateway')::oid]
         AND pg_get_expr(p.polqual, c.oid) = format('((oauth_session ->> %L::text) = %L::text)', 'issuer', issuer)
         AND pg_get_expr(p.polwithcheck, c.oid) = pg_get_expr(p.polqual, c.oid)
         AND NOT EXISTS (SELECT 1 FROM pg_policy other WHERE other.polrelid = c.oid AND other.oid <> p.oid)
     )
  THEN RAISE EXCEPTION 'MCP_CURRENCY_ISOLATED_TARGET_REQUIRED'; END IF;
END $currency_target$;`;

const installGate = `DO $currency_install$
BEGIN
  IF EXISTS (SELECT 1 FROM auth.users)
     OR EXISTS (SELECT 1 FROM public.trips)
     OR EXISTS (SELECT 1 FROM public.otr_mcp_managed_consents)
     OR (SELECT count(*) FROM pg_roles WHERE rolname IN ('${approvalRole}', '${writerRole}')
         AND NOT (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb)) <> 2
     OR md5(pg_get_functiondef(to_regprocedure(
        'public.ledger_commit_journey_currency(uuid,uuid,text,bigint,text,text)'
     ))) IS DISTINCT FROM '0fde767c027e81bcfece99b7d446ba59'
  THEN RAISE EXCEPTION 'MCP_CURRENCY_INSTALL_REQUIRES_DORMANT_BASELINE'; END IF;
END $currency_install$;`;

const disableGate = `DO $currency_disable$
BEGIN
  IF (SELECT count(*) FROM pg_roles WHERE rolname IN ('${approvalRole}', '${writerRole}') AND NOT rolcanlogin) <> 2
     OR EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database()
       AND usename IN ('${approvalRole}', '${writerRole}'))
  THEN RAISE EXCEPTION 'MCP_CURRENCY_DISABLE_REQUIRES_DRAINED_ROLES'; END IF;
END $currency_disable$;`;

const originals = deleteAuthority.map(({ signature, original, role }) => [signature, original, role, true]);
const installedDelete = deleteAuthority.map(({ signature, installed, role }) => [signature, installed, role, true]);
const installed = [...installedDelete, ...newRoutines];
const verifyAudit = `DO $currency_audit$
BEGIN
  IF NOT has_column_privilege('service_role','public.ledger_journey_currency_changes','mcp_followup_pending','SELECT')
     OR has_column_privilege('service_role','public.ledger_journey_currency_changes','mcp_followup_pending','UPDATE')
     OR has_column_privilege('anon','public.ledger_journey_currency_changes','mcp_followup_pending','SELECT')
     OR has_column_privilege('authenticated','public.ledger_journey_currency_changes','mcp_followup_pending','SELECT')
  THEN RAISE EXCEPTION 'MCP_CURRENCY_AUDIT_ACL_DRIFT'; END IF;
END $currency_audit$;`;

const disable = mode === "--disable";
const statements = disable ? [
  disableGate,
  verify("currency_installed", installed),
  `REVOKE EXECUTE ON FUNCTION ${writer} FROM ${writerRole};`,
  `REVOKE EXECUTE ON FUNCTION ${approval} FROM ${approvalRole};`,
  verify("currency_disabled", [...installedDelete, ...newRoutines.map(([signature, digest, role, definer]) =>
    [signature, digest, role === "service_role" ? role : null, definer])]),
] : [
  installGate,
  verify("currency_originals", originals),
  transactionBody("currencyApprovalAuthority", "7e611b5147c43b52dfec77c55f80b1eaebf69bd92e8b47bb5f85ef9dd09fff86"),
  transactionBody("currencyApprovalCoexistence", "f9a11147d2fc2e4e77eba19a86e0b4a99802ea605458d2b90d47757720727836"),
  transactionBody("currencyReviewAuthority", "8e2d3c5e7a5971b0d36581b46394e35ed866e9081deaf47ca8e033ac8ab1278c"),
  transactionBody("currencyWriteAuthority", "41e8db8579c07e89b2e22facb0a739e4cfbed6f02fdb706e63f5da9479585993"),
  verify("currency_installed", installed),
];
const sql = [gate, ...statements, verifyAudit, mode ? "COMMIT;" : "ROLLBACK;", ""].join("\n");
if ((sql.match(/^(?:BEGIN|COMMIT|ROLLBACK);$/gim) ?? []).length !== 2) {
  throw new Error("Currency preparation must emit exactly one transaction");
}
process.stdout.write("\\set ON_ERROR_STOP on\n" + sql);

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && args[0] !== "--install")) {
  throw new Error("Usage: node render-isolated-managed-authority.mjs [--install]");
}

const prefix = "docs/ops/auth-phase1-20261028/composite-publication-candidate/";
const inputs = {
  [`${prefix}staging.local.sql`]: "d9b039f599700f562eb0e9aea91c7ab415b3a4f93354573482871627f30258e3",
  [`${prefix}authority.local.sql`]: "b9f76b5316f05ae11d0141bc343dfdb7b1873a46440fe93f88278d2ab326e001",
  [`${prefix}receipt-journal.local.sql`]: "d6ed6c3aca560e2a7655fb377ac444cba8a497a1aa2d7e4b5a41e42e1d5f1858",
  "docs/ops/core-member-read-20261104/INSTALL_CANDIDATE.sql": "ff8143ba2c5a55a9009f3093e3c2a83c0c302c307b5fa029dbceb194e1dfe844",
  "supabase/migrations/20261014000200_trip_document_private_reference_custody.sql": "bebd38d58fbf270eef3cc046b19d37453dee2f5af2e5bc65c5218d37076b832f",
  "supabase/migrations/20261110000100_trip_document_local_only_metadata.sql": "fd3bbe183854e0571e36217466a83535a463b9b0f1b697bbbd5fe725643a4d8e",
  "backend/sql/core_v3_local_document_capabilities_candidate.sql": "8cb8f1df12783932b1ffac6480b32a0e25cd19e6c46df7d73677a6d2bf7d6708",
  "backend/sql/core-manual-compat/FORWARD.sql": "3996ea82a07df0a7b19399b7f30fd83af6b85944509d367616367b06c18cff33",
  "backend/sql/universal_p1_source_admission_candidate.sql": "a080677747e6d367ac1b8170b665a130a74e468afd109dfd1317404ca0032514",
  "docs/ops/import-b2-slice3-20261113/dev-functions-before.json": "e43025558b9b6ac3c01886f77528cbe18ab79aca96fbc402438acef140465105",
  "supabase/dev-forward/core-v2/20261113000200_import_normal_admission.sql": "253e53a8d0eeb483883758263f883cfed8bb65415cbfd3024baa083b7ecf7af9",
  "supabase/dev-forward/mcp-managed/20261120000100_mcp_managed_standing.sql": "a14c098eb8adf5c58bf0508d7b146c81aaf6db181a0665af6308430742196f09",
  "deploy/mcp-issuer-candidate/managed-predecessors.sql": "97031bb440e0cfbdc58a25f4a8c65e35c28e16e6821a3a5967edaa663a9d9e1f",
  "backend/src/mcpIssuer/writeAuthority.sql": "637018919ba19f3788159ecfb565ba7876200ef7ce4eb9033adcf94b27262297",
  "backend/src/mcpIssuer/expenseWriteAuthority.sql": "cb0d3f8d4a28be15822f1debb7d0b745ae84b6df55b4365523699902148fed05",
  "backend/src/mcpIssuer/expenseCommitEvidenceAuthority.sql": "a4ff38da381d08b8ac9af41d8d3f7c2d8d701f4314ccb405524ee7e59520c885",
  "backend/src/mcpIssuer/paymentRecordWriteAuthority.sql": "2fe2daa47efa2043b5836e098ec34bf50cb255b34bc7d31db9fe8b98d872defe",
  "backend/src/mcpIssuer/expenseResolutionWriteAuthority.sql": "afa6abb7b11a9587329cd9b137e9f494e9debe680017ed29a08a40c4f2acd3ee",
};

function source(path) {
  const sql = readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
  if (createHash("sha256").update(sql).digest("hex") !== inputs[path]) {
    throw new Error(`Isolated Managed source changed: ${path}`);
  }
  return sql;
}

function between(sql, first, last) {
  const start = sql.indexOf(first);
  const end = sql.indexOf(last, start + first.length);
  if (start < 0 || end < 0) throw new Error(`Missing Managed section: ${first}`);
  return sql.slice(start, end);
}

function change(sql, original, replacement) {
  if (sql.split(original).length !== 2) throw new Error(`Unexpected Managed source anchor: ${original}`);
  return sql.replace(original, replacement);
}

function body(sql) {
  return sql.replace(/^begin;[ \t]?/im, "").replace(/\ncommit;\s*$/i, "\n");
}

const gate = String.raw`BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '25s';
DO $isolated_managed$
DECLARE issuer text := current_setting('otr.mcp_candidate.approved_issuer', true);
BEGIN
  IF current_user <> 'postgres'
     OR current_setting('otr.mcp_candidate.install_scope', true) IS DISTINCT FROM 'ISOLATED_CONSUMER_QA'
     OR issuer IS NULL OR to_regnamespace('mcp_oauth_state') IS NULL
     OR to_regprocedure('public.trip_core_member_access(uuid,uuid,text,jsonb)') IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_policy p ON p.polrelid=c.oid
       WHERE c.oid=to_regclass('public.otr_mcp_managed_consents') AND c.relowner='postgres'::regrole AND c.relrowsecurity
       AND p.polname='isolated_mcp_consent' AND p.polroles=ARRAY[to_regrole('otr_candidate_consent_gateway')::oid]
       AND pg_get_expr(p.polqual,p.polrelid)=format('((oauth_session ->> %L::text) = %L::text)','issuer',issuer)
       AND pg_get_expr(p.polwithcheck,p.polrelid)=pg_get_expr(p.polqual,p.polrelid)
       AND NOT EXISTS(SELECT 1 FROM pg_policy other WHERE other.polrelid=c.oid AND other.oid<>p.oid))
     OR md5(pg_get_functiondef('public.trip_core_guard_write()'::regprocedure)) IS DISTINCT FROM '52e982a672eb52f6006c54d33967c0fc'
     OR md5(pg_get_functiondef('public.trip_core_finite_read_state_guard()'::regprocedure)) IS DISTINCT FROM 'fa773459d8159bb512f0177399373ba1'
     OR to_regprocedure('public.trip_core_source_review_row_allowed(text,text,jsonb)') IS NOT NULL
     OR to_regprocedure('public.trip_member_claim_read_state_allowed(uuid)') IS NOT NULL
     OR to_regnamespace('otr_auth_guest_composite') IS NOT NULL
     OR to_regrole('otr_mcp_operation_approval_gateway') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_roles WHERE rolcanlogin AND rolname IN (
         'otr_candidate_consent_gateway','otr_trip_core_v2_gateway','otr_trip_core_v2_writer',
         'otr_trip_create_gateway','otr_trip_metadata_gateway','otr_trip_person_command_gateway'))
     OR EXISTS (SELECT 1 FROM public.trip_core_activation_gate WHERE runtime_enabled)
     OR EXISTS (SELECT 1 FROM public.trip_create_activation_gate WHERE enabled)
     OR EXISTS (SELECT 1 FROM public.trip_metadata_activation_gate WHERE enabled)
     OR EXISTS (SELECT 1 FROM public.trip_sustained_dev_policy)
     OR EXISTS (SELECT 1 FROM public.otr_mcp_managed_consents)
     OR EXISTS (
       SELECT 1 FROM pg_default_acl d CROSS JOIN LATERAL aclexplode(d.defaclacl) a
       WHERE d.defaclrole='postgres'::regrole
         AND d.defaclnamespace IN (0,'public'::regnamespace::oid,'mcp_oauth_state'::regnamespace::oid)
         AND (d.defaclnamespace<>'public'::regnamespace::oid OR a.is_grantable OR a.grantor<>d.defaclrole
              OR a.grantee NOT IN ('postgres'::regrole,'anon'::regrole,'authenticated'::regrole,'service_role'::regrole))
     )
     OR EXISTS (SELECT 1 FROM auth.users)
     OR EXISTS (SELECT 1 FROM public.trips)
  THEN RAISE EXCEPTION 'MCP_ISOLATED_MANAGED_PRECONDITION'; END IF;
END $isolated_managed$;`;

const staging = source(`${prefix}staging.local.sql`);
const authority = source(`${prefix}authority.local.sql`);
const journal = source(`${prefix}receipt-journal.local.sql`);
const guest = [
  between(staging, "CREATE SCHEMA otr_auth_guest_composite", "-- Deliberately no RPC"),
  between(authority, "CREATE TABLE otr_auth_guest_composite.policy", "CREATE FUNCTION otr_auth_guest_composite.confirm_and_issue"),
  between(journal, "CREATE TABLE otr_auth_guest_composite.terminal_receipts", "CREATE FUNCTION otr_auth_guest_composite.receipt_request_grant"),
  between(authority, "CREATE FUNCTION otr_auth_guest_composite.scope_allowed", "CREATE FUNCTION otr_auth_guest_composite.enter_operation"),
  between(authority, "CREATE FUNCTION otr_auth_guest_composite.read_state_allowed", "CREATE FUNCTION otr_auth_guest_composite.scope_binding"),
  `REVOKE ALL ON ALL TABLES IN SCHEMA otr_auth_guest_composite FROM PUBLIC,anon,authenticated,service_role,otr_trip_core_v2_gateway,otr_trip_core_v2_writer;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA otr_auth_guest_composite FROM PUBLIC,anon,authenticated,service_role,otr_trip_core_v2_gateway,otr_trip_core_v2_writer;
GRANT USAGE ON SCHEMA otr_auth_guest_composite TO otr_trip_core_v2_writer;
GRANT EXECUTE ON FUNCTION otr_auth_guest_composite.mutation_allowed() TO otr_trip_core_v2_writer;`,
].join("\n");

const ordinary = [
  between(source("docs/ops/core-member-read-20261104/INSTALL_CANDIDATE.sql"),
    "CREATE FUNCTION public.trip_sustained_core_read_scope_allowed", "DO $post$"),
  body(source("supabase/migrations/20261014000200_trip_document_private_reference_custody.sql")),
  body(source("supabase/migrations/20261110000100_trip_document_local_only_metadata.sql")),
  body(source("backend/sql/core_v3_local_document_capabilities_candidate.sql")),
  ...source("backend/sql/core-manual-compat/FORWARD.sql").match(/CREATE OR REPLACE FUNCTION [\s\S]+?END \$function\$;/g),
  between(source("backend/sql/universal_p1_source_admission_candidate.sql"),
    "ALTER TABLE public.trip_sustained_dev_policy", "GRANT EXECUTE ON FUNCTION public.trip_import_observation"),
];

const sourceReview = " if tg_op='INSERT' and tg_table_name in ('trip_source_core_v2_publications','trip_source_core_v2_candidates','trip_source_core_v2_intents') and public.trip_core_source_review_row_allowed(tg_table_name,tg_op,new_json) then return new;end if;\n";
const claim = ` IF current_user='postgres' AND session_user='otr_trip_core_v2_gateway' THEN
 IF TG_OP='UPDATE'
 AND NEW.trip_id IS NOT DISTINCT FROM OLD.trip_id
 AND NEW.epoch IS NOT DISTINCT FROM OLD.epoch AND NEW.revision=OLD.revision+1
 AND NEW.access_revision=OLD.access_revision+1
 AND public.trip_member_claim_read_state_allowed(trip) THEN RETURN NEW;END IF;
 END IF;
`;
const originals = JSON.parse(source("docs/ops/import-b2-slice3-20261113/dev-functions-before.json"));
let importSql = body(source("supabase/dev-forward/core-v2/20261113000200_import_normal_admission.sql"));
for (const [name, branch] of [["trip_core_guard_write", sourceReview], ["trip_core_finite_read_state_guard", claim]]) {
  const row = originals.find((item) => item.proname === name);
  const before = createHash("md5").update(row.definition).digest("hex");
  row.definition = change(row.definition, branch, "");
  importSql = change(importSql, `'${before}'`, `'${createHash("md5").update(row.definition).digest("hex")}'`);
  importSql = change(importSql, branch, "");
}

const managed = body(source("supabase/dev-forward/mcp-managed/20261120000100_mcp_managed_standing.sql"));
let managedPreflight = `${between(managed, "DO $preimage$", "END $preimage$;")}END $preimage$;`;
// Exact isolated predecessor definitions measured before the canonical Managed layer.
for (const [hosted, isolated] of [
  ["4f7732a8797b52ac98068327c4dcf972", "8c415cddbd97b3f9b44c2faac5989d72"],
  ["6e1171d4ad2872c44a7e294ead7ab5d7", "0edc8f7b91263d6d21499b2eece454c3"],
  ["5ba5af84c52b81bea3d2dc78caadd634", "e830887147e4a60b8d923fcd02aa7c93"],
  ["8c7c155fed58eabe0f69700adbb0b756", "7588f600f62851a31fbc34aad99efda0"],
  ["10416fb3c367b19dd14153f86b924aab", "5a239880aae93679450e9eb8eaa0c5bd"],
  ["382a1ef1768e73fb95f0ecaaf50b4abf", "ae1ec9423fe5b26a85fbae62e141a044"],
]) managedPreflight = change(managedPreflight, `'${hosted}'`, `'${isolated}'`);
const writers = ["writeAuthority", "expenseWriteAuthority", "expenseCommitEvidenceAuthority",
  "paymentRecordWriteAuthority", "expenseResolutionWriteAuthority"].map(
  (filename) => body(source(`backend/src/mcpIssuer/${filename}.sql`)),
);
const verifiedRoutines = [
  ["public.assert_trip_core_v2_aggregate(uuid)", "25117f43b208d6fce1631d721dd38c1f", "otr_trip_core_v2_writer"],
  ["public.trip_core_guard_write()", "94bed5924b10f2e05571d6109f2cae7f", "otr_trip_core_v2_writer"],
  ["public.trip_core_finite_read_state_guard()", "41320461eb90cf6ab8afbb8504a3bb36", "otr_trip_core_v2_writer"],
  ["public.trip_core_service_statement_guard()", "c23a90ae81cafe730863a62d67c27201", "otr_trip_core_v2_writer", "otr_trip_event_semantic_writer"],
  ["public.trip_sustained_dev_scope_allowed(uuid,uuid,uuid,text)", "f593afc154e60ffbe885d887af48820a", "otr_trip_core_v2_writer"],
  ["public.trip_sustained_core_capabilities(uuid,uuid)", "706f5b1fe96e5a4d13da2a4a3ed3bcc3", "otr_trip_core_v2_gateway"],
  ["public.trip_create_parent_result(uuid,uuid)", "9065ee93c4628582ddf277a9072f0dd9", "otr_trip_create_gateway"],
  ["public.trip_metadata_finite_scope_allowed(uuid,uuid,uuid)", "5f702a7052e165f56885f7426ed3ee88", "otr_trip_metadata_gateway"],
  ["public.trip_metadata_revision_guard()", "e357e9e9fca9bc95948362a2bd31e5ea"],
  ["public.trip_metadata_snapshot(uuid,uuid,uuid)", "5a239880aae93679450e9eb8eaa0c5bd", "otr_trip_metadata_gateway"],
  ["public.trip_metadata_snapshot_with_lifecycle(uuid,uuid)", "0b14ecf68d55896e7d1718500dd71217", "otr_trip_metadata_gateway"],
  ["public.trip_metadata_update_result(uuid,uuid)", "ae1ec9423fe5b26a85fbae62e141a044", "otr_trip_metadata_gateway"],
  ["public.mcp_managed_l3_trip_delete_approval(text,uuid,uuid,jsonb,boolean,uuid)", "9ca60e66ba55fe961c1580fb9f612a18", "otr_mcp_operation_approval_gateway"],
  ["mcp_oauth_state.mcp_issuer_execute_typed_expense_with_evidence(uuid,uuid,uuid,jsonb,text,bigint,jsonb,text,jsonb,jsonb)",
    "eed3a9d15f4de49022eb93b58f5f883e", "otr_mcp_expense_writer_gateway"],
].map(([signature, fingerprint, ...roles]) => {
  const executors = ["postgres", ...roles].map((role) => `'${role}'::regrole::oid`);
  return `('${signature}','${fingerprint}',ARRAY[${executors.join(",")}])`;
}).join(",\n    ");
const verify = `DO $verified_managed$
DECLARE expected record;
BEGIN
  FOR expected IN SELECT * FROM (VALUES
    ${verifiedRoutines}
  ) AS target(signature,fingerprint,executors) LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_proc p WHERE p.oid=to_regprocedure(expected.signature) AND p.proowner='postgres'::regrole
        AND md5(pg_get_functiondef(p.oid))=expected.fingerprint
        AND (SELECT array_agg(a.grantee ORDER BY a.grantee) FROM aclexplode(p.proacl) a
          WHERE a.grantor=p.proowner AND a.privilege_type='EXECUTE' AND NOT a.is_grantable)
          = ARRAY(SELECT unnest(expected.executors) ORDER BY 1)
        AND NOT EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantor<>p.proowner OR a.is_grantable)
    ) THEN RAISE EXCEPTION 'MCP_ISOLATED_MANAGED_POSTIMAGE: %', expected.signature; END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM otr_auth_guest_composite.policy WHERE enabled)
     OR EXISTS (SELECT 1 FROM otr_auth_guest_composite.transaction_scopes)
     OR EXISTS (SELECT 1 FROM otr_auth_guest_composite.grants)
     OR EXISTS (SELECT 1 FROM public.trip_sustained_dev_policy)
     OR to_regprocedure('otr_auth_guest_composite.publish(uuid,jsonb,text)') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_roles WHERE rolcanlogin AND rolname IN
       ('otr_mcp_operation_approval_gateway','otr_mcp_expense_writer_gateway'))
     OR EXISTS (
       SELECT 1 FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
       WHERE c.relnamespace='otr_auth_guest_composite'::regnamespace AND a.grantee<>c.relowner
     )
     OR EXISTS (
       SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) a
       WHERE p.pronamespace='otr_auth_guest_composite'::regnamespace AND a.grantee<>p.proowner
       AND NOT (p.proname='mutation_allowed' AND a.grantee='otr_trip_core_v2_writer'::regrole AND NOT a.is_grantable)
     )
  THEN RAISE EXCEPTION 'MCP_ISOLATED_MANAGED_AUTHORITY_DRIFT'; END IF;
END $verified_managed$;`;
const sql = [gate, guest, ...ordinary, ...originals.map((row) => `${row.definition};`), importSql,
  source("deploy/mcp-issuer-candidate/managed-predecessors.sql"), managedPreflight,
  managed.slice(managed.indexOf("-- 20261116000300\n")), ...writers, verify, ""].join("\n");

if ((sql.match(/^begin;/gim) ?? []).length !== 1 || /^commit;/im.test(sql)) {
  throw new Error("Managed authority rehearsal must use one rollback transaction");
}
process.stdout.write(`\\set ON_ERROR_STOP on\n${sql}${args[0] === "--install" ? "COMMIT" : "ROLLBACK"};\n`);

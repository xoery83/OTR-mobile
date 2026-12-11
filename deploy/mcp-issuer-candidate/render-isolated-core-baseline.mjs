import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && !["--install", "--rollback"].includes(args[0]))) {
  throw new Error("Usage: node render-isolated-core-baseline.mjs [--install|--rollback]");
}

function source(suffix, sha256) {
  const sql = readFileSync(new URL(
    `../../supabase/dev-forward/trip-sustained-sync/20261024000200_trip_sustained_dev${suffix}.sql`, import.meta.url,
  ), "utf8");
  if (createHash("sha256").update(sql).digest("hex") !== sha256) {
    throw new Error("Sustained Core source changed. Review the source and isolated postimages before rendering.");
  }
  return sql;
}

const isolatedGate = `
DO $isolated_core$
DECLARE issuer text := current_setting('otr.mcp_candidate.approved_issuer', true);
BEGIN
  IF current_user <> 'postgres'
     OR current_setting('otr.mcp_candidate.install_scope', true) IS DISTINCT FROM 'ISOLATED_CONSUMER_QA'
     OR issuer IS NULL OR to_regnamespace('mcp_oauth_state') IS NULL
     OR to_regprocedure('public.trip_core_member_access(uuid,uuid,text,jsonb)') IS NULL
     OR to_regprocedure('public.trip_core_source_review_row_allowed(text,text,jsonb)') IS NOT NULL
     OR to_regnamespace('otr_auth_guest_composite') IS NOT NULL
     OR NOT EXISTS (
       SELECT 1 FROM pg_class c JOIN pg_policy p ON p.polrelid = c.oid
       WHERE c.oid = to_regclass('public.otr_mcp_managed_consents')
         AND c.relowner = 'postgres'::regrole AND c.relrowsecurity
         AND p.polname = 'isolated_mcp_consent'
         AND p.polroles = ARRAY[to_regrole('otr_candidate_consent_gateway')::oid]
         AND pg_get_expr(p.polqual,p.polrelid) = format('((oauth_session ->> %L::text) = %L::text)', 'issuer', issuer)
         AND pg_get_expr(p.polwithcheck,p.polrelid) = pg_get_expr(p.polqual,p.polrelid)
         AND NOT EXISTS (SELECT 1 FROM pg_policy other WHERE other.polrelid = c.oid AND other.oid <> p.oid)
     )
     OR EXISTS (SELECT 1 FROM auth.users)
     OR EXISTS (SELECT 1 FROM public.trips)
     OR EXISTS (SELECT 1 FROM pg_roles WHERE rolcanlogin AND rolname IN (
       'otr_candidate_consent_gateway', 'otr_trip_core_v2_gateway', 'otr_trip_core_v2_writer',
       'otr_trip_create_gateway', 'otr_trip_metadata_gateway', 'otr_trip_person_command_gateway'))
  THEN RAISE EXCEPTION 'MCP_ISOLATED_CORE_BASELINE_PRECONDITION'; END IF;
END $isolated_core$;
`;

const postimages = {
  "trip_core_guard_write()": "52e982a672eb52f6006c54d33967c0fc",
  "trip_core_finite_read_state_guard()": "fa773459d8159bb512f0177399373ba1",
  "trip_core_finite_scope_allowed(uuid,uuid)": "2944bd81f8bd72bbe7ecf2c94044cc34",
  "trip_sustained_dev_scope_allowed(uuid,uuid,uuid,text)": "54d94b8e00ee7228cfe2d38085475089",
  "trip_sustained_core_capabilities(uuid,uuid)": "20617557f3ebbe15529fec5d64f2ccd1",
  "trip_create_finite_scope_allowed(uuid,uuid,uuid)": "e1f0b43c3e064797cf30f6529c9dd259",
  "trip_create_command(uuid,uuid,uuid,jsonb)": "4322d84a62bbc6d05f0c15d17e37c29d",
  "trip_metadata_finite_scope_allowed(uuid,uuid,uuid)": "7588f600f62851a31fbc34aad99efda0",
  "trip_metadata_update_command(uuid,uuid,uuid,jsonb)": "8d9d9397b645847198be42cca5484f61",
  "trip_sustained_policy_identity_guard()": "3b621b002529cd91c34bb801a831d20b",
};
const coreGateway = "otr_trip_core_v2_gateway";
const coreWriter = "otr_trip_core_v2_writer";
const createGateway = "otr_trip_create_gateway";
const metadataGateway = "otr_trip_metadata_gateway";
const extraExecutors = {
  "trip_core_guard_write()": [coreWriter],
  "trip_core_finite_read_state_guard()": [coreWriter],
  "trip_core_finite_scope_allowed(uuid,uuid)": [coreGateway, coreWriter, createGateway],
  "trip_sustained_dev_scope_allowed(uuid,uuid,uuid,text)": [coreWriter],
  "trip_sustained_core_capabilities(uuid,uuid)": [coreGateway],
  "trip_create_finite_scope_allowed(uuid,uuid,uuid)": [createGateway],
  "trip_create_command(uuid,uuid,uuid,jsonb)": [createGateway],
  "trip_metadata_finite_scope_allowed(uuid,uuid,uuid)": [metadataGateway],
  "trip_metadata_update_command(uuid,uuid,uuid,jsonb)": [metadataGateway],
  "trip_sustained_policy_identity_guard()": [],
};
const isolatedGuard = "a34bb26853037273eb99e4756874a2a8";
const forward = source("", "c9215ce88face89967cb5d3e32b6609498168cfb45112e7d53697442304f3009")
  .replace("c493b32972679e7aba510132103b0dd9", isolatedGuard);
const originalCore = Array.from(forward.matchAll(
  /md5\(pg_get_functiondef\('(public\.[^']+)'::regprocedure\)\)<>('(?:[a-f0-9]{32})')/g,
), ([, signature, digest]) => `('${signature}', ${digest})`);
if (originalCore.length !== 7) throw new Error("Incomplete Sustained Core original definitions");
const rows = Object.entries(postimages).map(([name, digest]) => {
  const roles = ["postgres", ...extraExecutors[name]].map((role) => `'${role}'::regrole::oid`);
  return `('public.${name}', '${digest}', ARRAY[${roles.join(", ")}])`;
}).join(",\n    ");
const verify = `
DO $installed_core$
DECLARE expected record;
BEGIN
  FOR expected IN SELECT * FROM (VALUES
    ${rows}
  ) AS post(signature, digest, executors) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = to_regprocedure(expected.signature)
      AND p.proowner = 'postgres'::regrole AND md5(pg_get_functiondef(p.oid)) = expected.digest
      AND (SELECT array_agg(a.grantee ORDER BY a.grantee) FROM aclexplode(p.proacl) a
         WHERE a.grantor = p.proowner AND a.privilege_type = 'EXECUTE' AND NOT a.is_grantable)
        = ARRAY(SELECT unnest(expected.executors) ORDER BY 1)
      AND NOT EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantor <> p.proowner OR a.is_grantable))
    THEN RAISE EXCEPTION 'MCP_ISOLATED_CORE_BASELINE_POSTIMAGE: %', expected.signature; END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM public.trip_sustained_dev_policy)
     OR NOT EXISTS (SELECT 1 FROM pg_class WHERE oid = 'public.trip_sustained_dev_policy'::regclass
       AND relowner = 'postgres'::regrole AND relrowsecurity AND NOT relforcerowsecurity
       AND relacl = acldefault('r', relowner))
     OR EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = 'public.trip_sustained_dev_policy'::regclass)
     OR EXISTS (SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role','otr_trip_core_v2_gateway',
        'otr_trip_core_v2_writer','otr_trip_create_gateway','otr_trip_metadata_gateway','otr_trip_person_command_gateway']) AS role(name)
        WHERE has_table_privilege(name,'public.trip_sustained_dev_policy','SELECT,INSERT,UPDATE,DELETE,TRUNCATE'))
     OR NOT has_function_privilege('otr_trip_core_v2_writer','public.trip_sustained_dev_scope_allowed(uuid,uuid,uuid,text)','EXECUTE')
     OR NOT has_function_privilege('otr_trip_core_v2_gateway','public.trip_sustained_core_capabilities(uuid,uuid)','EXECUTE')
     OR EXISTS (SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) AS role(name)
          WHERE has_function_privilege(name,'public.trip_sustained_dev_scope_allowed(uuid,uuid,uuid,text)','EXECUTE')
             OR has_function_privilege(name,'public.trip_sustained_core_capabilities(uuid,uuid)','EXECUTE'))
  THEN RAISE EXCEPTION 'MCP_ISOLATED_CORE_BASELINE_POLICY_DRIFT'; END IF;
END $installed_core$;
`;

if (args[0] === "--rollback") {
  const rollback = source(".rollback", "9e07538a8daa4dc970557cf3f7079d3a671cd4aae2f4552c03fb19cffc9e825b")
    .replace("BEGIN;SET LOCAL search_path=pg_catalog;", `BEGIN;\nSET LOCAL search_path=pg_catalog;\nSET LOCAL lock_timeout='5s';\nSET LOCAL statement_timeout='20s';${isolatedGate}${verify}`)
    .replace("4d7a9385c55a9bad63f89281c1a5f860", postimages["trip_core_guard_write()"])
    // This forward never changes these historical rollback constraints.
    .replace(/^ALTER TABLE public\.trip_(?:core|create|metadata)_activation_gate DROP CONSTRAINT .*;\n/gm, "")
    .replace(/^ if tg_op='INSERT'.*trip_core_source_review_row_allowed.*\n/m, "")
    .replace(/COMMIT;\s*$/, `\nDO $restored_core$
    DECLARE original record;
    BEGIN
      IF to_regclass('public.trip_sustained_dev_policy') IS NOT NULL
      THEN RAISE EXCEPTION 'MCP_ISOLATED_CORE_BASELINE_ROLLBACK_DRIFT: sustained policy'; END IF;
      FOR original IN SELECT * FROM (VALUES ${originalCore.join(",\n          ")}) AS pre(signature,digest) LOOP
        IF md5(pg_get_functiondef(to_regprocedure(original.signature))) IS DISTINCT FROM original.digest
        THEN RAISE EXCEPTION 'MCP_ISOLATED_CORE_BASELINE_ROLLBACK_DRIFT: %', original.signature; END IF;
      END LOOP;
    END $restored_core$;\nCOMMIT;\n`);
  process.stdout.write(`\\set ON_ERROR_STOP on\n${rollback}`);
  process.exit(0);
}

const sql = forward
  .replace("SET LOCAL lock_timeout='5s';", `SET LOCAL lock_timeout='5s';\nSET LOCAL statement_timeout='20s';${isolatedGate}`)
  .replace(/\nCOMMIT;\n$/, `${verify}\n${args[0] === "--install" ? "COMMIT" : "ROLLBACK"};\n`);
process.stdout.write(`\\set ON_ERROR_STOP on\n${sql}`);

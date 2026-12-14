// Offline only. Render the exact shared Sydney Writer authority transition.
import { readFileSync } from "node:fs";

const routines = JSON.parse(readFileSync(new URL("./sydney-public-beta-writer-preimage.json", import.meta.url), "utf8"));
const sql = (value) => "'" + value.replaceAll("'", "''") + "'";
const issuer = "https://mcp-auth.xoery.art";
const resource = "https://mcp.xoery.art/mcp";
const roles = "'otr_public_beta_oauth_runtime','otr_public_beta_consent_gateway'";

function metadata(after) {
  const rows = routines.map(({ patches, digest, after: installed, ...metadata }) => ({
    ...metadata, digest: after ? installed : digest,
  }));
  return `jsonb_to_recordset(${sql(JSON.stringify(rows))}::jsonb) AS expected(
    signature text, owner text, definer boolean, config text[], acl aclitem[], volatility text,
    language text, strict boolean, leakproof boolean, parallel text, cost real, rows real,
    set boolean, kind text, support oid, "defaultCount" integer, "argumentNames" text[], result text, digest text)`;
}

function verify(after) {
  return `DO $routines$ BEGIN
  IF EXISTS (
    SELECT FROM ${metadata(after)}
    LEFT JOIN pg_proc p ON p.oid = to_regprocedure(expected.signature)
    LEFT JOIN pg_language lang ON lang.oid = p.prolang
    WHERE p.oid IS NULL OR p.proowner <> to_regrole(expected.owner)
      OR (p.prosecdef,p.proconfig,p.proacl,p.provolatile::text,lang.lanname::text,p.proisstrict,
        p.proleakproof,p.proparallel::text,p.procost,p.prorows,p.proretset,p.prokind::text,
        p.prosupport::oid,p.pronargdefaults,p.proargnames,pg_get_function_result(p.oid),
        encode(sha256(convert_to(p.prosrc,'UTF8')),'hex'))
      IS DISTINCT FROM (expected.definer,expected.config,expected.acl,expected.volatility,
        expected.language,expected.strict,expected.leakproof,expected.parallel,expected.cost,expected.rows,
        expected.set,expected.kind,expected.support,expected."defaultCount",expected."argumentNames",
        expected.result,expected.digest)
  ) THEN RAISE EXCEPTION 'MCP_SYDNEY_WRITER_AUTHORITY_DRIFT'; END IF;
END $routines$;`;
}

const checkTarget = `DO $scope$ BEGIN
  IF session_user <> 'postgres' OR current_user <> session_user OR current_database() <> 'postgres'
     OR current_setting('server_version_num')::int / 10000 <> 17 OR pg_is_in_recovery()
     OR current_setting('otr.mcp_candidate.install_scope',true) IS DISTINCT FROM 'SYDNEY_PUBLIC_BETA_WRITER'
     OR NOT pg_try_advisory_xact_lock(hashtextextended('otr.mcp.shared-dev.install',0))
     OR (SELECT count(*) FROM pg_roles WHERE rolname IN (${roles})
       AND NOT (rolcanlogin OR rolsuper OR rolbypassrls OR rolinherit OR rolcreaterole OR rolcreatedb OR rolreplication)) <> 2
     OR EXISTS (SELECT FROM pg_stat_activity WHERE usename IN (${roles}))
     OR EXISTS (SELECT FROM pg_roles candidate JOIN pg_auth_members m
       ON candidate.oid IN (m.member,m.roleid) WHERE candidate.rolname IN (${roles})
       AND NOT (m.roleid = candidate.oid AND m.member = 'postgres'::regrole
         AND m.admin_option AND NOT m.inherit_option AND NOT m.set_option))
     OR EXISTS (SELECT FROM pg_roles WHERE rolname IN ('otr_mcp_oauth_state','otr_candidate_oauth_runtime')
       AND (rolsuper OR rolbypassrls))
  THEN RAISE EXCEPTION 'MCP_SYDNEY_WRITER_TARGET_OR_ROLE_ACTIVE'; END IF;
END $scope$;`;

const lock = `LOCK TABLE public.otr_mcp_managed_consents,
  mcp_oauth_state.artifacts, mcp_oauth_state.connection_revocations,
  mcp_oauth_state.grant_bindings, mcp_oauth_state.grant_observations,
  public.mcp_operation_approval_contexts, public.mcp_risk_destructive_admissions, public.mcp_risk_plan_fences
  IN ACCESS EXCLUSIVE MODE NOWAIT;`;

const checkIsolation = `DO $isolation$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_class c WHERE c.oid = 'public.otr_mcp_managed_consents'::regclass
      AND c.relrowsecurity AND c.relowner = 'postgres'::regrole)
    OR EXISTS (SELECT FROM pg_policy p WHERE p.polrelid = 'public.otr_mcp_managed_consents'::regclass
      AND p.polname <> 'sydney_public_beta_mcp_consent'
      AND p.polroles && ARRAY[0::oid,'otr_public_beta_consent_gateway'::regrole::oid])
    OR NOT EXISTS (SELECT FROM pg_policy p WHERE p.polrelid = 'public.otr_mcp_managed_consents'::regclass
      AND p.polname = 'sydney_public_beta_mcp_consent' AND p.polpermissive AND p.polcmd = '*'
      AND p.polroles = ARRAY['otr_public_beta_consent_gateway'::regrole::oid]
      AND pg_get_expr(p.polqual,p.polrelid) = format('((oauth_session ->> %L::text) = %L::text)','issuer',${sql(issuer)})
      AND pg_get_expr(p.polwithcheck,p.polrelid) = pg_get_expr(p.polqual,p.polrelid))
    OR EXISTS (SELECT FROM (VALUES
      ('artifacts',false),('grant_bindings',true),('grant_observations',false),('connection_revocations',true)
    ) AS state(name, binds_resource)
    JOIN pg_class c ON c.oid = to_regclass('mcp_oauth_state.' || state.name)
    WHERE NOT c.relrowsecurity OR c.relowner <> 'postgres'::regrole
      OR EXISTS (SELECT FROM pg_policy p WHERE p.polrelid = c.oid AND p.polname <> 'sydney_public_beta_state'
        AND p.polroles && ARRAY[0::oid,'otr_public_beta_oauth_runtime'::regrole::oid])
      OR NOT EXISTS (SELECT FROM pg_policy p WHERE p.polrelid = c.oid AND p.polname = 'sydney_public_beta_state'
        AND p.polpermissive AND p.polcmd = '*' AND p.polroles = ARRAY['otr_public_beta_oauth_runtime'::regrole::oid]
        AND pg_get_expr(p.polqual,c.oid) = CASE WHEN state.binds_resource
          THEN format('((issuer = %L::text) AND (resource = %L::text))',${sql(issuer)},${sql(resource)})
          ELSE format('(issuer = %L::text)',${sql(issuer)}) END
        AND pg_get_expr(p.polwithcheck,c.oid) = pg_get_expr(p.polqual,c.oid))
      OR NOT EXISTS (SELECT FROM pg_policy p WHERE p.polrelid = c.oid AND p.polname = 'sydney_dev_exclude_public_state'
        AND NOT p.polpermissive AND p.polcmd = '*' AND p.polroles = ARRAY['otr_mcp_oauth_state'::regrole::oid]
        AND pg_get_expr(p.polqual,c.oid) = format('(issuer <> %L::text)',${sql(issuer)})
        AND pg_get_expr(p.polwithcheck,c.oid) = pg_get_expr(p.polqual,c.oid)))
  THEN RAISE EXCEPTION 'MCP_SYDNEY_WRITER_ISOLATION_REQUIRED'; END IF;
END $isolation$;`;

const checkUnused = `DO $empty$ BEGIN
  IF EXISTS (SELECT FROM public.otr_mcp_managed_consents WHERE oauth_session->>'issuer' = ${sql(issuer)})
     OR EXISTS (SELECT FROM mcp_oauth_state.artifacts WHERE issuer = ${sql(issuer)})
     OR EXISTS (SELECT FROM mcp_oauth_state.connection_revocations WHERE issuer = ${sql(issuer)})
     OR EXISTS (SELECT FROM mcp_oauth_state.grant_bindings WHERE issuer = ${sql(issuer)})
     OR EXISTS (SELECT FROM mcp_oauth_state.grant_observations WHERE issuer = ${sql(issuer)})
     OR EXISTS (SELECT FROM public.mcp_operation_approval_contexts WHERE resource = ${sql(resource)})
     OR EXISTS (SELECT FROM public.mcp_risk_destructive_admissions WHERE resource = ${sql(resource)})
     OR EXISTS (SELECT FROM public.mcp_risk_plan_fences WHERE resource = ${sql(resource)})
  THEN RAISE EXCEPTION 'MCP_SYDNEY_WRITER_PREUSE_ONLY'; END IF;
END $empty$;`;

function change(undo) {
  const rows = routines.filter((f) => f.patches.length).map(({ signature, patches }) => ({
    signature,
    patches: undo ? patches.toReversed().map(([before, after]) => [after, before]) : patches,
  }));
  return `DO $change$
DECLARE routine record; patch jsonb; definition text;
BEGIN
  FOR routine IN SELECT * FROM jsonb_to_recordset(${sql(JSON.stringify(rows))}::jsonb)
    AS expected(signature text, patches jsonb)
  LOOP
    SELECT pg_get_functiondef(to_regprocedure(routine.signature)) INTO STRICT definition;
    FOR patch IN SELECT value FROM jsonb_array_elements(routine.patches)
    LOOP
      IF cardinality(string_to_array(definition, patch->>0)) <> 2
      THEN RAISE EXCEPTION 'MCP_SYDNEY_WRITER_PATCH_DRIFT'; END IF;
      definition := replace(definition, patch->>0, patch->>1);
    END LOOP;
    EXECUTE definition;
  END LOOP;
END $change$;`;
}

const mode = process.argv[2];
if (mode !== "install" && mode !== "uninstall") throw Error("Choose install or uninstall.");
const undo = mode === "uninstall";
console.log([
  "BEGIN;",
  "SET LOCAL search_path = pg_catalog;",
  "SET LOCAL row_security = off;",
  "SET LOCAL lock_timeout = '1s';",
  "SET LOCAL statement_timeout = '10s';",
  checkTarget, lock, checkIsolation, checkUnused, verify(undo), change(undo), verify(!undo), "COMMIT;",
].join("\n"));

// Offline renderer only. No connection, secret handling, migration sweep or activation.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const issuer = "https://mcp-issuer-dev.xoery.art"; // Proposed database pin only. No DNS change.
const resource = "https://api-dev.xoery.art/mcp";
const read = name => readFileSync(new URL(name, import.meta.url), "utf8").trim();
const digest = text => createHash("sha256").update(text).digest("hex");
const inputs = [
  ["supabase/migrations/20261211000100_mcp_oauth_issuer_state.sql", "f6c8ffdc67158314561a9bd166d5f769bb51c845c0448b0e801a78386fd28f2d"],
  ["supabase/migrations/20261211000200_mcp_oauth_issuer_observations.sql", "f3b236855ac4c071e86b66e71c1c44e93ccab2a0e5d826dfa07ca3d98f6df6f1"],
  ["supabase/migrations/20261212000100_mcp_oauth_grant_issuance.sql", "bdfbd92cc437e3474bdd54167a7b3961e8a10c07eac2179516a7e5c752167a50"],
  ["supabase/migrations/20261212000200_mcp_connection_revocation.sql", "206af54ad1fd21866db4ad6ef8e70246d5baef9c832b45635972839115397831"],
  ["backend/src/mcpIssuer/identityAuthority.sql", "e51e09127441f3a564fe7430d01f826b9ed94bb8d4194ce5f04a50151a6fe702"],
  ["backend/src/mcpIssuer/connectionObservationAuthority.sql", "10f97786088ab7110bd2280163f3a466db49ab87f1de0d3ba3a349e0f8da893a"],
  ["backend/src/mcpIssuer/writeAuthority.sql", "637018919ba19f3788159ecfb565ba7876200ef7ce4eb9033adcf94b27262297"],
  ["backend/src/mcpIssuer/expenseWriteAuthority.sql", "cb0d3f8d4a28be15822f1debb7d0b745ae84b6df55b4365523699902148fed05"],
  ["backend/src/mcpIssuer/expenseCommitEvidenceAuthority.sql", "a4ff38da381d08b8ac9af41d8d3f7c2d8d701f4314ccb405524ee7e59520c885"],
  ["backend/src/mcpIssuer/paymentRecordWriteAuthority.sql", "2fe2daa47efa2043b5836e098ec34bf50cb255b34bc7d31db9fe8b98d872defe"],
  ["backend/src/mcpIssuer/expenseResolutionWriteAuthority.sql", "afa6abb7b11a9587329cd9b137e9f494e9debe680017ed29a08a40c4f2acd3ee"],
  ["deploy/mcp-issuer-candidate/shared-dev-consent.sql", "da4ef95d7ddbca2acbf49f474de3738baf3f94f155d61ff936fd6066ceb418ef"],
];
function once(text, part, replacement) {
  if (text.split(part).length !== 2) throw Error("Shared DEV SQL anchor drift");
  return text.replace(part, () => replacement);
}
const sources = inputs.map(([path, hash]) => {
  const sql = readFileSync(new URL("../../" + path, import.meta.url), "utf8");
  if (digest(sql) !== hash) throw Error("Re-review SQL input " + path);
  const body = sql.trim().replace(/^BEGIN;$/m, "").replace(/COMMIT;$/, "").trim();
  if (/^(BEGIN;|COMMIT;|ROLLBACK;|\\)/mi.test(body)) throw Error("Nested transaction");
  return body;
});
const [state, observation, issued, revoke, identity, reader, locks, expense, evidence, payment, resolution, consent] = sources;
const baseline = read("shared-dev-baseline.sql");
const assertSql = (condition, message) => `DO $gate$ BEGIN
  IF (${condition}) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION '${message}'; END IF;
END $gate$;`;
const vacant = assertSql(`SELECT NOT EXISTS (SELECT FROM jsonb_each(to_jsonb(checks)) j
  WHERE j.value IS DISTINCT FROM 'true'::jsonb) FROM (\n${baseline}\n) checks`, "SHARED_DEV_BASELINE_DRIFT");
const owner = assertSql(`current_user='postgres' AND session_user=current_user AND current_database()='postgres'
 AND current_setting('server_version_num')::int / 10000 = 17 AND NOT pg_is_in_recovery()`, "SHARED_DEV_OWNER_REQUIRED");
const begin = `BEGIN;
${assertSql("current_setting('otr.mcp_candidate.install_scope', true)='SHARED_DEV_607'","SHARED_DEV_EXPLICIT_SCOPE_REQUIRED")}
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '1s';
SET LOCAL statement_timeout = '10s';
SET LOCAL idle_in_transaction_session_timeout = '15s';
${owner}
${assertSql("pg_try_advisory_xact_lock(hashtextextended('otr.mcp.shared-dev.install',0))", "SHARED_DEV_INSTALL_BUSY")}`;
const consentTable = "public.otr_mcp_managed_consents";
const lock = `LOCK TABLE ${consentTable} IN ACCESS EXCLUSIVE MODE NOWAIT;`;
const runtime = "otr_candidate_oauth_runtime";
const group = "otr_mcp_oauth_state";
const gateway = "otr_candidate_consent_gateway";
const writer = "otr_mcp_expense_writer_gateway";
const role = name => `CREATE ROLE ${name} NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;`;

// The table owner bypasses RLS. Confine the definer to the approved pair
// even if called directly with a legacy Hosted issuer.
const boundRevoke = once(revoke, "  -- Same tuple", `  IF p_issuer IS DISTINCT FROM '${issuer}' OR p_resource IS DISTINCT FROM '${resource}' THEN
    RAISE EXCEPTION 'MCP_SHARED_DEV_TARGET_MISMATCH' USING ERRCODE='42501';
  END IF;
  -- Same tuple`);
const oldWriters = "otr_trip_core_v2_gateway, otr_trip_metadata_gateway, otr_trip_create_gateway, otr_mcp_operation_approval_gateway";
const dormantLocks = once(locks, "GRANT USAGE ON SCHEMA mcp_oauth_state TO " + oldWriters + ";", "")
  .replace(/GRANT EXECUTE ON FUNCTION [^;]+;/g, "");
const inner = "mcp_oauth_state.mcp_issuer_execute_typed_expense(uuid,uuid,uuid,jsonb,text,bigint,jsonb,text,jsonb,jsonb)";
const expenseOnly = once(expense, "  " + inner + ",", "");
const scopedConsent = once(once(consent, "SET LOCAL lock_timeout = '5s';", ""), "SET LOCAL statement_timeout = '15s';", "")
  .replace("GRANT USAGE ON SCHEMA public TO otr_candidate_consent_gateway;", "");
const install = [
  once(state, "GRANT SELECT, INSERT, UPDATE, DELETE ON", "GRANT SELECT, DELETE ON"),
  once(observation, "GRANT SELECT, INSERT, UPDATE ON", "GRANT SELECT, INSERT ON"),
  issued, boundRevoke,
  // Existing adapter upserts never rewrite issuer, lookup, grant or model.
  `GRANT INSERT (issuer,model,lookup_key,grant_key,uid_key,user_code_key,key_id,ciphertext,expires_at),
  UPDATE (uid_key,user_code_key,key_id,ciphertext,expires_at,issued_at,revoked_at,consumed_at)
  ON mcp_oauth_state.artifacts TO ${group};
GRANT UPDATE (access_key,usable_until) ON mcp_oauth_state.grant_observations TO ${group};`,
  role(runtime), role(gateway),
  `GRANT ${group} TO ${runtime} WITH INHERIT TRUE, SET FALSE;`,
  once(identity, "GRANT EXECUTE ON FUNCTION mcp_oauth_state.mcp_issuer_identity_is_current(uuid,uuid)\nTO postgres;", ""),
  reader, dormantLocks, expenseOnly, evidence, payment, resolution,
].join("\n");
const routines = [...install.matchAll(/CREATE FUNCTION (mcp_oauth_state\.\w+)\(([^)]+)\)[\s\S]*?AS \$function\$([\s\S]*?)\$function\$;/g)]
  .map(([, name, args, body]) => ({
    signature: name + "(" + args.split(",").map(arg => arg.trim().split(/\s+/)[1]).join(",") + ")",
    hash: digest(body),
    grantee: name.startsWith("mcp_oauth_state.mcp_issuer_lock") ? writer :
      /identity_is_current|connection_snapshot|revoke_connection/.test(name) ? group :
      inner.startsWith(name + "(") ? null : writer,
  }));
if (routines.length !== 9) throw Error("Authority inventory changed");
const inventory = routines.map(r => `('${r.signature}','${r.hash}',${r.grantee ? "'"+r.grantee+"'" : "NULL"})`).join(",\n");
const verified = read("shared-dev-readback.sql")
  .replaceAll("@ISSUER@", issuer)
  .replace("@FUNCTIONS@", inventory)
  .replace("@BASELINE@", once(baseline,
    "AND NOT EXISTS (\n      SELECT FROM pg_policy WHERE polrelid='public.otr_mcp_managed_consents'::regclass\n        AND polname='shared_dev_mcp_candidate_consent') AS hosted_policies",
    "AS hosted_policies"));
const checkEmpty = assertSql(`NOT EXISTS (SELECT FROM mcp_oauth_state.artifacts)
  AND NOT EXISTS (SELECT FROM mcp_oauth_state.grant_bindings)
  AND NOT EXISTS (SELECT FROM mcp_oauth_state.grant_observations)
  AND NOT EXISTS (SELECT FROM mcp_oauth_state.connection_revocations)
  AND NOT EXISTS (SELECT FROM ${consentTable} WHERE oauth_session->>'issuer'='${issuer}')`,
  "SHARED_DEV_NONEMPTY_HOLD");
const undo = `DROP POLICY shared_dev_mcp_candidate_consent ON ${consentTable};
REVOKE ALL PRIVILEGES ON TABLE ${consentTable} FROM ${gateway};
${routines.toReversed().map(r => "DROP FUNCTION " + r.signature + " RESTRICT;").join("\n")}
DROP TABLE mcp_oauth_state.grant_observations, mcp_oauth_state.grant_bindings,
  mcp_oauth_state.artifacts, mcp_oauth_state.connection_revocations RESTRICT;
DROP SCHEMA mcp_oauth_state RESTRICT;
REVOKE ${group} FROM ${runtime};
DROP ROLE ${runtime}, ${gateway}, ${writer}, ${group};
${vacant}`;
const scripts = {
  preflight: ["BEGIN READ ONLY;", "SET LOCAL search_path=pg_catalog;", vacant, "ROLLBACK;"],
  install: [begin, vacant, install,
    "SET LOCAL otr.mcp_candidate.install_scope = 'SHARED_DEV';",
    `SET LOCAL otr.mcp_candidate.approved_issuer = '${issuer}';`,
    lock, scopedConsent, verified, "COMMIT;"],
  verify: ["BEGIN READ ONLY;", "SET LOCAL search_path=pg_catalog;", owner, verified, checkEmpty, "ROLLBACK;"],
  uninstall: [begin, verified, checkEmpty,
    "LOCK TABLE mcp_oauth_state.artifacts, mcp_oauth_state.grant_bindings, mcp_oauth_state.grant_observations, mcp_oauth_state.connection_revocations IN ACCESS EXCLUSIVE MODE NOWAIT;",
    lock, checkEmpty, undo, "COMMIT;"],
};
const mode = process.argv[2];
if (process.argv.length !== 3 || !Object.hasOwn(scripts, mode)) throw Error("Choose preflight, install, verify or uninstall");
console.log("\\set ON_ERROR_STOP on");
console.log(scripts[mode].join("\n"));

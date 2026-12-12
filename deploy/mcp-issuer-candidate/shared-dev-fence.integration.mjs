// Render a disposable PG17 Unix-socket-only regression. Never use a shared cluster.
// node shared-dev-fence.integration.mjs | psql -X -h "$socket" -U postgres -d postgres
import { readFileSync } from "node:fs";
import { routines, render } from "./shared-dev-fence.mjs";
const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const lockFunctions = read("../../backend/src/mcpIssuer/writeAuthority.sql")
  .replace(/GRANT [^;]+;/g, "");
const original = routines.map(r => "CREATE " + r.header + r.delimiter + r.before + r.delimiter + ";").join("\n");
const hosted = "https://tuqigdxrvrerfewsxqgm.supabase.co/auth/v1";
const candidate = "https://mcp-issuer-dev.xoery.art";
const resource = "https://api-dev.xoery.art/mcp";
const actor = "10000000-0000-4000-8000-000000000001";
const client = "20000000-0000-4000-8000-000000000002";
const session = "30000000-0000-4000-8000-000000000003";
const evidence = "40000000-0000-4000-8000-000000000004";
const policyHash = "a".repeat(64);
const policy = { policyHash, policyId: "pin", policyVersion: "v1" };
const selector = { ...policy, issuer: candidate, clients: [client] };
const target = `'${actor}','${client}','${JSON.stringify({ evidenceId: evidence, sessionId: session, policyHash })}'`;
const check = (allow, dispatch = null, role = "otr_mcp_operation_approval_gateway") => `
SET SESSION AUTHORIZATION ${role};
SET LOCAL otr.mcp_candidate.selector='${dispatch ? JSON.stringify(dispatch) : ""}';
DO $probe$ BEGIN
  PERFORM public.mcp_assert_managed_consent(${target});
  ${allow ? "" : "RAISE EXCEPTION 'unexpected authorization';"}
EXCEPTION WHEN insufficient_privilege THEN
  ${allow ? "RAISE;" : "IF SQLERRM NOT LIKE 'MANAGED_CONSENT_%' THEN RAISE; END IF;"}
END $probe$;
RESET SESSION AUTHORIZATION;`;
const rows = issuer => {
  const oauth = { issuer, accountId: actor, clientId: client, sessionId: session };
  const sentinel = { accountId: actor, sessionId: session, ...(issuer === hosted ? {} : { issuer }) };
  return `
INSERT INTO public.otr_mcp_managed_consents(id,session_key,oauth_session,native_snapshot,policy,state,decided_at,consent_expires_at)
VALUES(gen_random_uuid(),'${actor}:${session}','${JSON.stringify(sentinel)}','{}','{}','SESSION_OPEN',NULL,now()),
      ('${evidence}',NULL,'${JSON.stringify({ ...oauth, expiresAt: 10 })}','${JSON.stringify(oauth)}',
       '${JSON.stringify(policy)}','APPROVED',now(),now()+interval '1 hour');`;
};
const status = (issuer, allowed) => `
SET SESSION AUTHORIZATION otr_trip_core_v2_gateway;
DO $probe$ BEGIN
  IF (SELECT count(id) FROM public.otr_mcp_managed_consents) <> ${allowed ? 2 : 0}
  THEN RAISE EXCEPTION 'unexpected Hosted visibility'; END IF;
  PERFORM public.mcp_managed_observe_status_bearer('${evidence}','${actor}','${client}','${session}',
    '${issuer}','${policyHash}',9007199254740991);
  IF public.mcp_managed_connection_is_current('${actor}','${client}','${issuer}','${policyHash}',now()-interval '1 day')
      IS DISTINCT FROM ${allowed} THEN RAISE EXCEPTION 'unexpected Hosted status'; END IF;
END $probe$;
RESET SESSION AUTHORIZATION;
DO $probe$ BEGIN
  IF (SELECT status_bearer_expires_ms IS NOT NULL FROM public.otr_mcp_managed_consents WHERE id='${evidence}')
      IS DISTINCT FROM ${allowed} THEN RAISE EXCEPTION 'unexpected bearer update'; END IF;
END $probe$;`;

console.log(`\\set ON_ERROR_STOP on
DO $$ BEGIN
  IF inet_server_addr() IS NOT NULL OR current_setting('listen_addresses') <> ''
    OR current_setting('server_version_num')::int / 10000 <> 17 OR current_database() <> 'postgres'
    OR to_regnamespace('auth') IS NOT NULL OR to_regnamespace('mcp_oauth_state') IS NOT NULL
  THEN RAISE EXCEPTION 'Disposable local PG17 only'; END IF;
END $$;
CREATE ROLE otr_trip_core_v2_gateway;
CREATE ROLE otr_trip_metadata_gateway;
CREATE ROLE otr_mcp_operation_approval_gateway;
CREATE ROLE otr_candidate_oauth_runtime;
CREATE ROLE otr_candidate_consent_gateway;
CREATE ROLE otr_mcp_expense_writer_gateway;
CREATE SCHEMA auth;
CREATE TABLE auth.sessions(id uuid,user_id uuid,oauth_client_id uuid,not_after timestamptz);
INSERT INTO auth.sessions VALUES ('${session}','${actor}','${client}',NULL);
CREATE TABLE public.otr_mcp_managed_consents(
  id uuid PRIMARY KEY, session_key text UNIQUE, oauth_session jsonb NOT NULL, native_snapshot jsonb,
  policy jsonb, state text, decided_at timestamptz, consent_expires_at timestamptz, status_bearer_expires_ms bigint);
ALTER TABLE public.otr_mcp_managed_consents ENABLE ROW LEVEL SECURITY;
CREATE POLICY hosted ON public.otr_mcp_managed_consents TO otr_trip_core_v2_gateway USING(true) WITH CHECK(true);
GRANT SELECT(id,session_key,oauth_session,native_snapshot,policy,state,decided_at,consent_expires_at),
  INSERT(id,session_key,oauth_session,state),UPDATE(state) ON public.otr_mcp_managed_consents TO otr_trip_core_v2_gateway;
CREATE POLICY shared_dev_mcp_candidate_consent ON public.otr_mcp_managed_consents TO otr_candidate_consent_gateway
  USING (oauth_session->>'issuer'='${candidate}') WITH CHECK (oauth_session->>'issuer'='${candidate}');
${read("../../supabase/migrations/20261211000100_mcp_oauth_issuer_state.sql")}
${read("../../supabase/migrations/20261211000200_mcp_oauth_issuer_observations.sql")}
CREATE TABLE mcp_oauth_state.connection_revocations(id uuid);
${lockFunctions}
-- Direct helper invocation is fixture-only. Deployed callers use outer definer functions.
${original}
SET otr.mcp_candidate.install_scope='SHARED_DEV_FENCE';
BEGIN;
${rows(candidate)}
${check(true)}
ROLLBACK;
${render("preflight")}
${render("forward")}
${render("verify")}
BEGIN;
${rows(hosted)}
${check(true)}
${check(false, selector)}
${status(hosted,true)}
UPDATE public.otr_mcp_managed_consents SET oauth_session=jsonb_set(oauth_session,'{issuer}','"${candidate}"') WHERE state='APPROVED';
${check(false)}
ROLLBACK;
BEGIN;
${rows(candidate)}
${check(false)}
${check(false,selector)}
${status(candidate,false)}
SET SESSION AUTHORIZATION otr_trip_core_v2_gateway;
DO $$ BEGIN
  UPDATE public.otr_mcp_managed_consents SET state='REVOKED' WHERE id='${evidence}';
  IF FOUND THEN RAISE EXCEPTION 'cross-issuer update'; END IF;
  BEGIN
    INSERT INTO public.otr_mcp_managed_consents(id,oauth_session,state)
      VALUES(gen_random_uuid(),'{"issuer":"${candidate}"}','PENDING');
    RAISE EXCEPTION 'cross-issuer insert';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET SESSION AUTHORIZATION;
INSERT INTO mcp_oauth_state.artifacts(issuer,model,lookup_key,key_id,ciphertext,expires_at)
  VALUES ('${candidate}','Grant',repeat('b',64),'test','test',now()+interval '1 hour');
INSERT INTO mcp_oauth_state.grant_bindings(issuer,grant_key,account_id,client_id,resource,session_id,auth_issuer,
  auth_session_id,consent_evidence_id,policy_hash,scope,authenticated_at_ms,login_expires_at_ms,identity_expires_at_ms,expires_at_ms)
  VALUES ('${candidate}',repeat('b',64),'${actor}','${client}','${resource}','${session}','${hosted}',
    gen_random_uuid(),'${evidence}','${policyHash}','openid',1,2,9007199254740991,9007199254740991);
${check(true,selector)}
${check(true,selector,"otr_trip_metadata_gateway")}
${check(false)}
${check(false,{ issuer: candidate })}
${check(false,{ ...selector, clients: [actor] })}
${check(false,{ ...selector, issuer: hosted })}
${check(false,{ ...selector, policyVersion: "old" })}
${check(false,{ ...selector, policyHash: "b".repeat(64) })}
UPDATE mcp_oauth_state.grant_bindings SET resource='https://other.invalid/mcp';
${check(false,selector)}
UPDATE mcp_oauth_state.grant_bindings SET resource='${resource}';
UPDATE mcp_oauth_state.artifacts SET revoked_at=now();
${check(false,selector)}
UPDATE mcp_oauth_state.artifacts SET revoked_at=NULL;
UPDATE public.otr_mcp_managed_consents SET state='REVOKED' WHERE id='${evidence}';
${check(false,selector)}
UPDATE public.otr_mcp_managed_consents SET state='APPROVED' WHERE id='${evidence}';
UPDATE public.otr_mcp_managed_consents SET oauth_session=oauth_session-'issuer' WHERE state='SESSION_OPEN';
${check(false,selector)}
${check(false)}
ROLLBACK;
${render("undo")}
${render("preflight")}
SELECT 'issuer separation and exact pre-use undo passed';`);

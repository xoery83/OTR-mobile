import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { createMcpIssuerConnectionObservations } from "./connectionObservation.ts";

const connectionString = process.env.OTR_MCP_STATUS_ISOLATED_TEST_DB;
assert(connectionString);
const url = new URL(connectionString);
assert.equal(url.hostname, "127.0.0.1");
assert.equal(url.pathname, "/mcp_issuer_status_test");
const pool = new Pool({ connectionString, max: 1 });
const pg = await pool.connect();
const issuer = "https://issuer.example.invalid";
const resource = "https://api.example.invalid/mcp";
const accountId = randomUUID();
const clientId = randomUUID();
const sessionId = randomUUID();
const evidenceId = randomUUID();
const authSessionId = randomUUID();
const policyHash = "a".repeat(64);
const grantKey = "b".repeat(64);
const accessKey = "c".repeat(64);
const scope = "openid offline_access";
const now = Date.now();
const expiresAt = now + 600_000;
const signal = new AbortController().signal;
try {
  const subject = { issuer, accountId, clientId, sessionId };
  await pg.query("INSERT INTO auth.users (id, is_anonymous) VALUES ($1,false)", [
    accountId,
  ]);
  await pg.query("INSERT INTO auth.sessions (id,user_id) VALUES ($1,$2)", [
    authSessionId,
    accountId,
  ]);
  await pg.query(
    `INSERT INTO public.otr_mcp_managed_consents
   (id,session_key,state,oauth_session,native_snapshot,policy,consent_expires_at,decided_at)
   VALUES ($1,$2,'SESSION_OPEN',$3,$3,'{}','infinity',NULL),
   ($4,NULL,'APPROVED',$3,$3,$5,to_timestamp($6::double precision/1000),statement_timestamp())`,
    [
      randomUUID(),
      accountId + ":" + sessionId,
      JSON.stringify(subject),
      evidenceId,
      JSON.stringify({ policyId: "mcp", policyVersion: "test", policyHash }),
      expiresAt,
    ],
  );
  await pg.query(
    `INSERT INTO mcp_oauth_state.artifacts
    (issuer,model,lookup_key,grant_key,key_id,ciphertext,expires_at) VALUES
     ($1,'Grant',$2,NULL,'fixture','fixture',to_timestamp($3::double precision/1000)),
     ($1,'AccessToken',$4,$2,'fixture','fixture',to_timestamp($3::double precision/1000))`,
    [issuer, grantKey, expiresAt, accessKey],
  );
  await pg.query(
    `INSERT INTO mcp_oauth_state.grant_bindings
    (issuer,grant_key,account_id,client_id,resource,session_id,auth_issuer,auth_session_id,consent_evidence_id,
    policy_hash,scope,authenticated_at_ms,login_expires_at_ms,identity_expires_at_ms,expires_at_ms)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$13,$13)`,
    [
      issuer,
      grantKey,
      accountId,
      clientId,
      resource,
      sessionId,
      "https://native.example.invalid/auth/v1",
      authSessionId,
      evidenceId,
      policyHash,
      scope,
      now,
      expiresAt,
    ],
  );

  await pg.query("SET ROLE otr_mcp_oauth_state");
  const status = createMcpIssuerConnectionObservations({
    authIssuer: "https://native.example.invalid/auth/v1",
    issuer,
    clients: { chatgpt: clientId },
    accessTokenKey: () => accessKey,
    pin: {
      contractVersion: 1,
      policyHash,
      identityScopes: scope.split(" ") as ["openid", "offline_access"],
      policy: {
        id: "mcp",
        version: "test",
        resource,
        permissions: ["otr.read"],
        business_scopes: ["otr.trips.read", "otr.trips.write"],
        allow_reuse: false,
        grant_ttl_seconds: 600,
      },
    },
    query: (sql, values) => pg.query(sql, values),
  });
  const current = async (account = accountId) =>
    (await status.readConnections(account, signal)).providers.chatgpt;
  const proof = {
    accountId,
    clientId,
    resource,
    sessionId,
    evidenceId,
    policyHash,
    tokenId: "fixture",
    expiresAt,
  };
  assert.equal(await current(), "UNKNOWN");
  assert.equal(await current(randomUUID()), "NOT_CONNECTED");
  await status.observe({ ...proof, evidenceId: randomUUID() }, signal);
  assert.equal(await current(), "UNKNOWN");
  await status.observe(proof, signal);
  assert.equal(await current(), "CONNECTED");
  await assert.rejects(pg.query("SELECT * FROM public.otr_mcp_managed_consents"));
  await pg.query("RESET ROLE");
  await pg.query(
    "UPDATE auth.users SET banned_until = now() + interval '1 minute' WHERE id=$1",
    [accountId],
  );
  await pg.query("SET ROLE otr_mcp_oauth_state");
  assert.equal(await current(), "REVOKED");
  await pg.query("RESET ROLE");
  await pg.query("UPDATE auth.users SET banned_until = NULL WHERE id=$1", [accountId]);
  await pg.query(
    "UPDATE public.otr_mcp_managed_consents SET state='REVOKED' WHERE id=$1",
    [evidenceId],
  );
  await pg.query("SET ROLE otr_mcp_oauth_state");
  assert.equal(await current(), "REVOKED");
  await pg.query("RESET ROLE");
  await pg.query(
    "UPDATE public.otr_mcp_managed_consents SET state='APPROVED' WHERE id=$1",
    [evidenceId],
  );
  await pg.query(
    "DELETE FROM mcp_oauth_state.artifacts WHERE issuer=$1 AND lookup_key=$2",
    [issuer, accessKey],
  );
  await pg.query("SET ROLE otr_mcp_oauth_state");
  assert.equal(await current(), "UNKNOWN");
  await pg.query(
    "UPDATE mcp_oauth_state.artifacts SET revoked_at=clock_timestamp() WHERE issuer=$1 AND lookup_key=$2",
    [issuer, grantKey],
  );
  assert.equal(await current(), "REVOKED");
  console.log(
    "PASS scoped positive observation, current Consent and identity, exact token removal and grant revocation",
  );
} finally {
  pg.release();
  await pool.end();
}

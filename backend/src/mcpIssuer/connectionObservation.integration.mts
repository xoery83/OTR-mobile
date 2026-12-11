import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { Pool } from "pg";
import { createMcpIssuerConnectionObservations } from "./connectionObservation.ts";
import { createMcpIssuerDeploymentPorts } from "./deploymentPorts.ts";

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
const replacementKey = "e".repeat(64);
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
  const makeStatus = (
    db = pg,
    authIssuer = "https://native.example.invalid/auth/v1",
    registeredClientId = clientId,
  ) =>
    createMcpIssuerConnectionObservations({
      authIssuer,
      issuer,
      clients: { chatgpt: registeredClientId },
      accessTokenKey: (tokenId) => tokenId === "replacement" ? replacementKey : accessKey,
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
      query: (sql, values) => db.query(sql, values),
    });
  const status = makeStatus();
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
  assert.equal(
    (await makeStatus(pg, undefined, randomUUID()).readConnections(accountId, signal)).providers.chatgpt,
    "NOT_CONNECTED",
    "the same account under a different registered client cannot inherit observed status",
  );
  await pg.query("RESET ROLE");
  const overlap = "d".repeat(64);
  await pg.query(
    `INSERT INTO mcp_oauth_state.artifacts
      (issuer,model,lookup_key,grant_key,key_id,ciphertext,expires_at)
      SELECT issuer, model, $3, grant_key, key_id, ciphertext, expires_at
        FROM mcp_oauth_state.artifacts WHERE issuer=$1 AND model='Grant' AND lookup_key=$2`,
    [issuer, grantKey, overlap],
  );
  await pg.query(
    `INSERT INTO mcp_oauth_state.grant_bindings
      (issuer,grant_key,account_id,client_id,resource,session_id,auth_issuer,auth_session_id,
        consent_evidence_id,policy_hash,scope,authenticated_at_ms,login_expires_at_ms,identity_expires_at_ms,expires_at_ms)
      SELECT issuer,$3,account_id,client_id,resource,$4,auth_issuer,auth_session_id,
        $5,policy_hash,scope,authenticated_at_ms,login_expires_at_ms,identity_expires_at_ms,expires_at_ms
        FROM mcp_oauth_state.grant_bindings WHERE issuer=$1 AND grant_key=$2`,
    [issuer, grantKey, overlap, randomUUID(), randomUUID()],
  );
  await pg.query("SET ROLE otr_mcp_oauth_state");
  assert.equal(
    await current(),
    "CONNECTED",
    "a separate unproven grant cannot hide exact usable evidence",
  );
  await pg.query("RESET ROLE");
  await pg.query(
    "DELETE FROM mcp_oauth_state.artifacts WHERE issuer=$1 AND lookup_key=$2",
    [issuer, overlap],
  );
  await pg.query("SET ROLE otr_mcp_oauth_state");
  const secondPool = new Pool({ connectionString, max: 1 });
  const restartedReader = await secondPool.connect();
  try {
    await restartedReader.query("SET ROLE otr_mcp_oauth_state");
    assert.equal(
      (await makeStatus(restartedReader).readConnections(accountId, signal)).providers
        .chatgpt,
      "CONNECTED",
    );
    assert.equal(
      (
        await makeStatus(
          restartedReader,
          "https://other.example.invalid/auth/v1",
        ).readConnections(accountId, signal)
      ).providers.chatgpt,
      "UNKNOWN",
    );
  } finally {
    restartedReader.release();
    await secondPool.end();
  }
  await assert.rejects(pg.query("SELECT * FROM public.otr_mcp_managed_consents"));
  if (process.env.OTR_MCP_ISSUER_TEST_WRITE_LOCK === "1") {
    await pg.query("RESET ROLE");
    const revokerPid = (await pg.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
    const writerPool = new Pool({ connectionString, max: 1 });
    const writer = await writerPool.connect();
    let pending: Promise<unknown> | undefined;
    try {
      await writer.query("SET SESSION AUTHORIZATION otr_trip_metadata_gateway");
      await assert.rejects(
        writer.query("SELECT id FROM public.otr_mcp_managed_consents"),
      );
      await writer.query("BEGIN");
      const lock = (id: string) =>
        writer.query(
          "SELECT mcp_oauth_state.mcp_issuer_lock_write_consent($1,$2::uuid,$3,$4::uuid,$5::uuid,$6,$7,$8) AS allowed",
          [issuer, accountId, clientId, sessionId, id, "mcp", "test", policyHash],
        );
      assert.equal((await lock(randomUUID())).rows[0].allowed, false);
      assert.equal((await lock(evidenceId)).rows[0].allowed, true);
      pending = pg.query(
        "UPDATE public.otr_mcp_managed_consents SET state='REVOKED' WHERE id=$1",
        [evidenceId],
      );
      let blocked = false;
      for (let attempts = 0; attempts < 30; attempts++) {
        const { rows } = await writer.query(
          "SELECT pg_backend_pid() = ANY(pg_blocking_pids($1)) AS blocked",
          [revokerPid],
        );
        if (rows[0].blocked) {
          blocked = true;
          break;
        }
        await delay(20);
      }
      assert(
        blocked,
        "revocation must wait for the exact Consent row locked by the writer",
      );
      await writer.query("COMMIT");
      await pending;
      assert.equal((await lock(evidenceId)).rows[0].allowed, false);
      await pg.query(
        "UPDATE public.otr_mcp_managed_consents SET state='APPROVED' WHERE id=$1",
        [evidenceId],
      );
      console.log(
        "PASS exact writer Consent permission, row lock, and concurrent revocation",
      );
    } finally {
      await writer.query("ROLLBACK").catch(() => undefined);
      await pending?.catch(() => undefined);
      writer.release();
      await writerPool.end();
    }
    const approvalPool = new Pool({ connectionString, max: 1 });
    const approval = await approvalPool.connect();
    let revokeGrant: Promise<unknown> | undefined;
    try {
      await approval.query("SET SESSION AUTHORIZATION otr_mcp_operation_approval_gateway");
      await assert.rejects(approval.query("SELECT * FROM mcp_oauth_state.artifacts"));
      await assert.rejects(approval.query("SELECT * FROM public.otr_mcp_managed_consents"));
      const lock = (key: string) => approval.query(
        `SELECT mcp_oauth_state.mcp_issuer_lock_write_binding(
          $1,$2,$3::uuid,$4,$5,$6::uuid,$7,$8::uuid,$9::uuid,$10,$11,
          $12::bigint,$13::bigint,$14::bigint,$15::bigint) AS current`,
        [
          issuer, key, accountId, clientId, resource, sessionId, "https://native.example.invalid/auth/v1",
          authSessionId, evidenceId, policyHash, scope, now, expiresAt, expiresAt, expiresAt,
        ],
      );
      await approval.query("BEGIN");
      assert.equal((await lock(accessKey)).rows[0].current, false);
      assert.equal((await lock(grantKey)).rows[0].current, true);
      assert.equal((await approval.query(
        "SELECT mcp_oauth_state.mcp_issuer_lock_write_consent($1,$2::uuid,$3,$4::uuid,$5::uuid,$6,$7,$8) AS allowed",
        [issuer, accountId, clientId, sessionId, evidenceId, "mcp", "test", policyHash],
      )).rows[0].allowed, true);
      revokeGrant = pg.query(
        "UPDATE mcp_oauth_state.artifacts SET revoked_at=clock_timestamp() WHERE issuer=$1 AND lookup_key=$2",
        [issuer, grantKey],
      );
      let blocked = false;
      for (let attempts = 0; attempts < 30; attempts++) {
        const { rows } = await approval.query(
          "SELECT pg_backend_pid() = ANY(pg_blocking_pids($1)) AS blocked",
          [revokerPid],
        );
        if (rows[0].blocked) {
          blocked = true;
          break;
        }
        await delay(20);
      }
      assert(blocked, "revocation must wait for the exact Grant held by the approval transaction");
      await approval.query("COMMIT");
      await revokeGrant;
      assert.equal((await lock(grantKey)).rows[0].current, false);
      await pg.query(
        "UPDATE mcp_oauth_state.artifacts SET revoked_at=NULL WHERE issuer=$1 AND lookup_key=$2",
        [issuer, grantKey],
      );
      console.log("PASS approval role exact Grant and Consent locks, concurrent revoke, and no direct data access");
    } finally {
      await approval.query("ROLLBACK").catch(() => undefined);
      await revokeGrant?.catch(() => undefined);
      approval.release();
      await approvalPool.end();
    }
    await pg.query("SET ROLE otr_mcp_oauth_state");
  }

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
    "UPDATE auth.sessions SET not_after=statement_timestamp()-interval '1 second' WHERE id=$1",
    [authSessionId],
  );
  await pg.query("SET ROLE otr_mcp_oauth_state");
  assert.equal(await current(), "EXPIRED", "a formerly observed bearer does not hide expiry of the owning session");
  await pg.query("RESET ROLE");
  await pg.query("UPDATE auth.sessions SET not_after=NULL WHERE id=$1", [authSessionId]);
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
  const replacementExpiresAt = expiresAt - 60_000;
  await pg.query(
    `INSERT INTO mcp_oauth_state.artifacts
      (issuer,model,lookup_key,grant_key,key_id,ciphertext,expires_at)
      VALUES ($1,'AccessToken',$2,$3,'fixture','fixture',to_timestamp($4::double precision/1000))`,
    [issuer, replacementKey, grantKey, replacementExpiresAt],
  );
  await pg.query("SET ROLE otr_mcp_oauth_state");
  assert.equal(await current(), "UNKNOWN", "issuing a replacement access token is not evidence of usability");
  await status.observe(proof, signal);
  assert.equal(await current(), "UNKNOWN", "late evidence for the removed access token is rejected");
  await status.observe({ ...proof, tokenId: "replacement", expiresAt: replacementExpiresAt }, signal);
  assert.equal(await current(), "CONNECTED", "a successful read with the replacement establishes new evidence");
  assert.equal(await current(randomUUID()), "NOT_CONNECTED");
  await pg.query(
    "UPDATE mcp_oauth_state.artifacts SET revoked_at=clock_timestamp() WHERE issuer=$1 AND lookup_key=$2",
    [issuer, grantKey],
  );
  await status.observe({ ...proof, tokenId: "replacement", expiresAt: replacementExpiresAt }, signal);
  assert.equal(await current(), "REVOKED", "late observation of a revoked Grant cannot restore connection status");
  console.log(
    "PASS scoped positive observation, current Consent and identity, session expiry, replacement access evidence and grant revocation",
  );
  await pg.query("RESET ROLE");
  const password = url.password;
  assert.match(password, /^[a-f0-9]{48}$/);
  const snapshotFunction = "mcp_oauth_state.mcp_issuer_connection_snapshot(text,text,uuid,text,text,text,text,text)";
  const identityFunction = "mcp_oauth_state.mcp_issuer_identity_is_current(uuid,uuid)";
  await pg.query(`
    CREATE ROLE status_snapshot_definer NOLOGIN;
    CREATE ROLE status_split_runtime LOGIN PASSWORD '${password}';
    GRANT otr_mcp_oauth_state TO status_split_runtime;
    GRANT USAGE ON SCHEMA mcp_oauth_state TO status_snapshot_definer;
    ALTER FUNCTION ${snapshotFunction} OWNER TO status_snapshot_definer;
  `);
  const database = {
    host: url.hostname,
    port: Number(url.port),
    database: url.pathname.slice(1),
    user: "status_split_runtime",
    password,
    max: 1,
  };
  const ports = createMcpIssuerDeploymentPorts({
    authIssuer: "https://native.example.invalid/auth/v1",
    publishableKey: "sb_publishable_isolated_fixture",
    maxIdentityLifetimeMs: 60_000,
    state: database,
    authority: database,
  });
  try {
    assert.equal(await ports.readiness(), false, "definer without nested EXECUTE must fail readiness");
    await pg.query(`GRANT EXECUTE ON FUNCTION ${identityFunction} TO status_snapshot_definer`);
    assert.equal(await ports.readiness(), true, "grant to the definer restores readiness");
    await pg.query(`ALTER FUNCTION ${snapshotFunction} SECURITY INVOKER`);
    assert.equal(await ports.readiness(), false, "invoker execution cannot run the privileged snapshot");
    await pg.query(`ALTER FUNCTION ${snapshotFunction} SECURITY DEFINER`);
    await pg.query("REVOKE USAGE ON SCHEMA mcp_oauth_state FROM status_snapshot_definer");
    assert.equal(await ports.readiness(), false, "the nested call needs schema usage");
  } finally {
    await ports.close();
  }
  console.log("PASS split-owner Reader readiness checks nested grants, definer execution and schema usage");
} finally {
  pg.release();
  await pool.end();
}

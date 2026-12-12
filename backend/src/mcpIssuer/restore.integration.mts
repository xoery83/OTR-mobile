import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { Pool } from "pg";
import type { McpConsentPolicyPin } from "../../../src/data/auth/mcpOAuthConsentContract";
import { createMcpIssuerConnectionObservations } from "./connectionObservation";
import { createMcpIssuerPgAdapter } from "./pgAdapter";

function testURL(name: string, database: string, user: string) {
  const raw = process.env[name];
  assert(raw);
  const url = new URL(raw);
  assert(
    url.hostname === "127.0.0.1" &&
      url.pathname === "/" + database &&
      url.username === user,
    "restore drill requires its disposable local database",
  );
  return url;
}

const liveURL = testURL(
  "OTR_MCP_ISSUER_ISOLATED_TEST_DB",
  "mcp_issuer_test",
  "local_issuer",
);
const backupURL = testURL("OTR_MCP_ISSUER_BACKUP_SOURCE", "mcp_issuer_test", "labowner");
const restoreURL = testURL(
  "OTR_MCP_ISSUER_BACKUP_TARGET",
  "mcp_issuer_restored",
  "labowner",
);
assert(liveURL.port === backupURL.port && liveURL.port === restoreURL.port);
const binaryDirectory = process.env.OTR_MCP_ISSUER_PG_UTILS;
const dockerContainer = process.env.OTR_MCP_ISSUER_TEST_PG_CONTAINER;
assert(
  dockerContainer
    ? !binaryDirectory && /^[a-f0-9]{64}$/.test(dockerContainer)
    : binaryDirectory?.startsWith("/"),
  "restore drill requires local PostgreSQL tools or its disposable container",
);
const target = new URL(restoreURL);
target.username = liveURL.username;
target.password = liveURL.password;
const primary = new Pool({
  connectionString: liveURL.href,
  max: 1,
  connectionTimeoutMillis: 3000,
});
const reconnectPeer = new Pool({
  connectionString: liveURL.href,
  application_name: "mcp_reconnect_peer_fixture",
  max: 1,
  connectionTimeoutMillis: 3000,
});
const restored = new Pool({
  connectionString: target.href,
  max: 1,
  connectionTimeoutMillis: 3000,
});
const fixtureOwner = new Pool({
  connectionString: backupURL.href,
  max: 1,
  connectionTimeoutMillis: 3000,
});
const restoredOwner = new Pool({
  connectionString: restoreURL.href,
  max: 1,
  connectionTimeoutMillis: 3000,
});
const accountId = randomUUID();
const authSessionId = randomUUID();
const authIssuer = "https://native.example.invalid/auth/v1";
const clientId = randomUUID();
const scope = "openid offline_access";
const resource = "https://resource.example.invalid/mcp";
const pin: McpConsentPolicyPin = {
  contractVersion: 1,
  policyHash: "a".repeat(64),
  identityScopes: ["openid", "offline_access"],
  policy: {
    id: "mcp",
    version: "test",
    resource,
    permissions: ["otr.read"],
    business_scopes: ["otr.trips.read", "otr.trips.write"],
    allow_reuse: false,
    grant_ttl_seconds: 600,
  },
};
const foreignIssuer = "https://separate-issuer.example.invalid";
const signal = new AbortController().signal;
const options = {
  issuer: "https://issuer.example.invalid",
  indexKey: randomBytes(32),
  activeDataKeyId: "initial",
  dataKeys: new Map([["initial", randomBytes(32)]]),
};

function run(tool: "pg_dump" | "pg_restore", url: URL, args: string[], input?: Buffer) {
  const connection = [
    "-h",
    url.hostname,
    "-p",
    dockerContainer ? "5432" : url.port,
    "-U",
    url.username,
    "-d",
    url.pathname.slice(1),
  ];
  const options = {
    env: { ...process.env, PGPASSWORD: decodeURIComponent(url.password) },
    input,
    timeout: 10000,
  };
  if (dockerContainer) {
    return execFileSync(
      "docker",
      [
        "exec",
        "-i",
        "--env",
        "PGPASSWORD",
        dockerContainer,
        tool,
        ...connection,
        ...args,
      ],
      options,
    );
  }
  return execFileSync(join(binaryDirectory!, tool), [...connection, ...args], options);
}

function connections(
  pool: Pool,
  issuer: string,
  adapter: ReturnType<typeof createMcpIssuerPgAdapter>,
) {
  return createMcpIssuerConnectionObservations({
    authIssuer,
    issuer,
    clients: { chatgpt: clientId },
    pin,
    accessTokenKey: adapter.accessTokenKey,
    query: (sql, values) => pool.query(sql, values),
  });
}

async function seedConnection(
  issuer: string,
  adapter: ReturnType<typeof createMcpIssuerPgAdapter>,
  pool = primary,
  owner = fixtureOwner,
) {
  const grantId = randomUUID();
  const access = randomUUID();
  const refresh = randomUUID();
  const sessionId = randomUUID();
  const evidenceId = randomUUID();
  const authenticatedAt = Date.now();
  const expiresAt = authenticatedAt + 600_000;
  const subject = { issuer, accountId, clientId, sessionId };
  await owner.query(
    `INSERT INTO public.otr_mcp_managed_consents
       (id, session_key, state, oauth_session, native_snapshot, policy, consent_expires_at, decided_at)
     VALUES ($1,$2,'SESSION_OPEN',$3,$3,'{}','infinity',NULL),
            ($4,NULL,'APPROVED',$3,$3,$5,to_timestamp($6::double precision/1000),statement_timestamp())`,
    [
      randomUUID(),
      accountId + ":" + sessionId,
      JSON.stringify(subject),
      evidenceId,
      JSON.stringify({
        policyId: pin.policy.id,
        policyVersion: pin.policy.version,
        policyHash: pin.policyHash,
      }),
      expiresAt,
    ],
  );
  await adapter.transaction(async () => {
    await new adapter.Adapter("Grant").upsert(
      grantId,
      { jti: grantId, accountId, clientId, resources: { [resource]: scope } },
      600,
    );
    await new adapter.Adapter("AccessToken").upsert(
      access,
      { jti: access, grantId },
      600,
    );
    await new adapter.Adapter("RefreshToken").upsert(
      refresh,
      { jti: refresh, grantId },
      600,
    );
    await adapter.grantBindings.bind({
      grantId,
      accountId,
      clientId,
      resource,
      sessionId,
      authIssuer,
      authSessionId,
      consentEvidenceId: evidenceId,
      policyHash: pin.policyHash,
      scope,
      authenticatedAt,
      loginExpiresAt: expiresAt,
      identityExpiresAt: expiresAt,
      expiresAt,
    });
  });
  await connections(pool, issuer, adapter).observe(
    {
      accountId,
      clientId,
      resource,
      sessionId,
      evidenceId,
      policyHash: pin.policyHash,
      tokenId: access,
      expiresAt,
    },
    signal,
  );
  return { grantId, access, refresh };
}

type IssuerAdapter = ReturnType<typeof createMcpIssuerPgAdapter>;

async function pendingExchange(
  adapter: IssuerAdapter,
  tuple = { accountId, clientId, resource },
) {
  const grantId = randomUUID();
  const code = randomUUID();
  const access = randomUUID();
  const refresh = randomUUID();
  const authenticatedAt = Date.now();
  const expiresAt = authenticatedAt + 600_000;
  const binding = { grantId, ...tuple };
  await adapter.transaction(async () => {
    await new adapter.Adapter("Grant").upsert(
      grantId,
      { jti: grantId, ...tuple, resources: { [tuple.resource]: "openid" } },
      600,
    );
    await adapter.grantBindings.bind({
      ...binding,
      sessionId: randomUUID(),
      authIssuer,
      authSessionId,
      consentEvidenceId: randomUUID(),
      policyHash: pin.policyHash,
      scope,
      authenticatedAt,
      loginExpiresAt: expiresAt,
      identityExpiresAt: expiresAt,
      expiresAt,
    });
    await new adapter.Adapter("AuthorizationCode").upsert(
      code,
      { jti: code, ...binding },
      600,
    );
  });
  return { binding, code, access, refresh };
}

async function issueExchange(
  adapter: IssuerAdapter,
  exchange: Awaited<ReturnType<typeof pendingExchange>>,
  { legacy = false, afterIssue }: { legacy?: boolean; afterIssue?: () => Promise<void> } = {},
) {
  await adapter.transaction(async () => {
    const codes = new adapter.Adapter("AuthorizationCode");
    const code = await codes.find(exchange.code);
    assert.equal(code?.grantId, exchange.binding.grantId);
    assert.equal(code?.consumed, undefined);
    await codes.consume(exchange.code);
    await new adapter.Adapter("AccessToken").upsert(
      exchange.access,
      { jti: exchange.access, ...exchange.binding },
      600,
    );
    await new adapter.Adapter("RefreshToken").upsert(
      exchange.refresh,
      { jti: exchange.refresh, ...exchange.binding },
      600,
    );
    if (!legacy) await adapter.completeCodeExchange(exchange.binding);
    await afterIssue?.();
  });
}

async function exerciseReconnect(source: IssuerAdapter) {
  const peer = createMcpIssuerPgAdapter({ ...options, pool: reconnectPeer });
  const old = await pendingExchange(source);
  const oldDuplicate = await pendingExchange(source);
  await issueExchange(source, old, { legacy: true });
  await issueExchange(source, oldDuplicate, { legacy: true });

  const otherClient = await pendingExchange(source, { accountId, clientId: randomUUID(), resource });
  const otherAccount = await pendingExchange(source, { accountId: randomUUID(), clientId, resource });
  const otherResource = await pendingExchange(source, { accountId, clientId, resource: resource + "/other" });
  for (const unrelated of [otherClient, otherAccount, otherResource]) {
    await issueExchange(source, unrelated);
  }

  const first = await pendingExchange(source);
  const second = await pendingExchange(peer);
  const abandoned = await pendingExchange(source);
  const refresh = new source.Adapter("RefreshToken");
  const access = new source.Adapter("AccessToken");
  const codes = new source.Adapter("AuthorizationCode");
  const grants = new source.Adapter("Grant");
  assert.equal((await refresh.find(old.refresh))?.jti, old.refresh);
  assert.equal((await refresh.find(oldDuplicate.refresh))?.jti, oldDuplicate.refresh);

  await assert.rejects(
    issueExchange(source, first, { afterIssue: async () => { throw Error("fixture rollback"); } }),
    /fixture rollback/,
  );
  assert.equal((await refresh.find(old.refresh))?.jti, old.refresh);
  assert.equal((await refresh.find(oldDuplicate.refresh))?.jti, oldDuplicate.refresh);
  assert.equal(await access.find(first.access), undefined);
  assert.equal(await refresh.find(first.refresh), undefined);
  assert.equal((await codes.find(first.code))?.jti, first.code);
  assert.equal((await codes.find(first.code))?.consumed, undefined);

  let notifyFirstReady!: () => void;
  const firstReady = new Promise<void>((resolve) => { notifyFirstReady = resolve; });
  let allowFirstCommit!: () => void;
  const firstCommit = new Promise<void>((resolve) => { allowFirstCommit = resolve; });
  const firstResult = issueExchange(source, first, {
    afterIssue: async () => { notifyFirstReady(); await firstCommit; },
  });
  await Promise.race([firstReady, firstResult]);
  const secondResult = issueExchange(peer, second);
  try {
    const deadline = Date.now() + 1_000;
    let waiting = false;
    do {
      const result = await fixtureOwner.query<{ waiting: boolean }>(
        `SELECT EXISTS (SELECT 1 FROM pg_stat_activity
           WHERE application_name = 'mcp_reconnect_peer_fixture' AND wait_event_type = 'Lock') AS waiting`,
      );
      waiting = result.rows[0]?.waiting === true;
      if (!waiting) await delay(10);
    } while (!waiting && Date.now() < deadline);
    assert(waiting, "second issuer must wait for the first exchange transaction");
  } finally {
    allowFirstCommit();
    await Promise.all([firstResult, secondResult]);
  }

  for (const retired of [old, oldDuplicate, first]) {
    assert.equal(await grants.find(retired.binding.grantId), undefined);
    assert.equal(await access.find(retired.access), undefined);
    assert.equal(await refresh.find(retired.refresh), undefined);
    assert.equal(await codes.find(retired.code), undefined);
  }
  const staleRefresh = randomUUID();
  await assert.rejects(
    refresh.upsert(staleRefresh, { jti: staleRefresh, ...first.binding }, 600),
    /GRANT_INACTIVE/,
  );
  for (const current of [second, otherClient, otherAccount, otherResource]) {
    assert.equal((await access.find(current.access))?.jti, current.access);
    assert.equal((await refresh.find(current.refresh))?.jti, current.refresh);
  }
  assert.equal((await grants.find(abandoned.binding.grantId))?.jti, abandoned.binding.grantId);
  assert.equal((await codes.find(abandoned.code))?.jti, abandoned.code);
  assert.equal(await access.find(abandoned.access), undefined);
  console.log("PASS PostgreSQL reconnect serializes two issuers, rolls back replacement, and preserves pending Consent and peer tuples");
}

async function exerciseFirstPartyRevocation(source: IssuerAdapter, foreignSource: IssuerAdapter) {
  const peer = createMcpIssuerPgAdapter({ ...options, pool: reconnectPeer });
  const tuple = { accountId, clientId, resource };
  const request = { ...tuple, policyHash: pin.policyHash };
  const issued = await seedConnection(options.issuer, source);
  const pending = await pendingExchange(source);
  const pendingOnly = await pendingExchange(source);
  const otherClient = await pendingExchange(source, { ...tuple, clientId: randomUUID() });
  const otherAccount = await pendingExchange(source, { ...tuple, accountId: randomUUID() });
  const otherResource = await pendingExchange(source, { ...tuple, resource: resource + "/peer" });
  const foreign = await seedConnection(foreignIssuer, foreignSource);
  for (const unrelated of [otherClient, otherAccount, otherResource]) await issueExchange(source, unrelated);

  const sessionId = randomUUID();
  const evidenceId = randomUUID();
  const snapshot = { issuer: options.issuer, accountId, clientId, sessionId };
  await fixtureOwner.query(
    `INSERT INTO public.otr_mcp_managed_consents
       (id, session_key, state, oauth_session, native_snapshot, policy, consent_expires_at)
     VALUES ($1,$2,'SESSION_OPEN',$3,'{}','{}','infinity'),
            ($4,NULL,'PENDING',$5,$5,$6,'infinity')`,
    [randomUUID(), `${accountId}:${sessionId}`, JSON.stringify({ issuer: options.issuer, accountId, sessionId }),
      evidenceId, JSON.stringify(snapshot), JSON.stringify({ policyHash: pin.policyHash })],
  );

  const refresh = new source.Adapter("RefreshToken");
  const access = new source.Adapter("AccessToken");
  const codes = new source.Adapter("AuthorizationCode");
  const generation = () => source.transaction(() => source.lockConnectionGeneration(tuple));
  await source.checkIssuanceSchema();
  const permissions = await primary.query<{ write_consent: boolean; write_fence: boolean }>(
    `SELECT has_table_privilege(current_user, 'public.otr_mcp_managed_consents', 'UPDATE') AS write_consent,
            has_table_privilege(current_user, 'mcp_oauth_state.connection_revocations', 'UPDATE') AS write_fence`,
  );
  assert.deepEqual(permissions.rows, [{ write_consent: false, write_fence: false }]);
  assert.equal(await generation(), "0");
  await assert.rejects(source.transaction(async () => {
    await source.revokeConnection(request, signal);
    throw Error("fixture revoke rollback");
  }), /fixture revoke rollback/);
  assert.equal(await generation(), "0");
  assert.equal((await refresh.find(issued.refresh))?.jti, issued.refresh);
  assert.equal((await codes.find(pending.code))?.jti, pending.code);
  assert.equal((await fixtureOwner.query("SELECT state FROM public.otr_mcp_managed_consents WHERE id=$1", [evidenceId])).rows[0]?.state, "PENDING");

  let notifyReady!: () => void;
  const ready = new Promise<void>((resolve) => { notifyReady = resolve; });
  let commitIssue!: () => void;
  const permitCommit = new Promise<void>((resolve) => { commitIssue = resolve; });
  const issueResult = issueExchange(source, pending, {
    afterIssue: async () => { notifyReady(); await permitCommit; },
  });
  await Promise.race([ready, issueResult]);
  const revokeResult = peer.revokeConnection(request, signal);
  try {
    const deadline = Date.now() + 1_000;
    let waiting = false;
    do {
      const result = await fixtureOwner.query<{ waiting: boolean }>(
        `SELECT EXISTS (SELECT 1 FROM pg_stat_activity
           WHERE application_name = 'mcp_reconnect_peer_fixture' AND wait_event_type = 'Lock') AS waiting`,
      );
      waiting = result.rows[0]?.waiting === true;
      if (!waiting) await delay(10);
    } while (!waiting && Date.now() < deadline);
    assert(waiting, "revocation must wait for in-flight code exchange on the same tuple");
  } finally {
    commitIssue();
    await Promise.all([issueResult, revokeResult]);
  }

  assert.equal(await generation(), "1");
  await source.revokeConnection(request, signal);
  assert.equal(await generation(), "2");
  for (const affected of [issued, pending]) {
    assert.equal(await access.find(affected.access), undefined);
    assert.equal(await refresh.find(affected.refresh), undefined);
  }
  assert.equal(await codes.find(pending.code), undefined);
  assert.equal(await codes.find(pendingOnly.code), undefined);
  await assert.rejects(issueExchange(peer, pendingOnly), assert.AssertionError);
  const consentStates = await fixtureOwner.query<{ state: string }>(
    `SELECT state FROM public.otr_mcp_managed_consents
     WHERE oauth_session->>'issuer'=$1 AND oauth_session->>'accountId'=$2
       AND oauth_session->>'clientId'=$3 AND state IN ('APPROVED','PENDING')`,
    [options.issuer, accountId, clientId],
  );
  assert.equal(consentStates.rowCount, 0);
  assert.equal((await fixtureOwner.query("SELECT state FROM public.otr_mcp_managed_consents WHERE id=$1", [evidenceId])).rows[0]?.state, "REVOKED");
  assert.equal((await fixtureOwner.query("SELECT 1 FROM auth.sessions WHERE id=$1 AND user_id=$2", [authSessionId, accountId])).rowCount, 1);
  for (const unrelated of [otherClient, otherAccount, otherResource]) {
    assert.equal((await refresh.find(unrelated.refresh))?.jti, unrelated.refresh);
  }
  assert.equal((await new foreignSource.Adapter("RefreshToken").find(foreign.refresh))?.jti, foreign.refresh);
  const fresh = await pendingExchange(peer);
  await issueExchange(peer, fresh);
  assert.equal((await refresh.find(fresh.refresh))?.jti, fresh.refresh);
  console.log("PASS PostgreSQL first-party revocation fences pending Consent and code exchange, rolls back atomically, and preserves normal App identity and peers");
}

try {
  await fixtureOwner.query(
    "INSERT INTO auth.users (id, is_anonymous) VALUES ($1,false)",
    [accountId],
  );
  await fixtureOwner.query("INSERT INTO auth.sessions (id,user_id) VALUES ($1,$2)", [
    authSessionId,
    accountId,
  ]);
  const source = createMcpIssuerPgAdapter({ ...options, pool: primary });
  const foreignSource = createMcpIssuerPgAdapter({
    ...options,
    issuer: foreignIssuer,
    pool: primary,
  });
  const old = await seedConnection(options.issuer, source);
  const foreign = await seedConnection(foreignIssuer, foreignSource);
  const liveStatus = connections(primary, options.issuer, source);
  assert.equal(
    (await liveStatus.readConnections(accountId, signal)).providers.chatgpt,
    "CONNECTED",
  );

  // Back up the entire disposable fixture, including its synthetic identity and Consent.
  const backup = run("pg_dump", backupURL, ["--format=custom"]);
  await new source.Adapter("Grant").destroy(old.grantId);
  assert.equal(await new source.Adapter("RefreshToken").find(old.refresh), undefined);
  assert.equal(
    (await liveStatus.readConnections(accountId, signal)).providers.chatgpt,
    "REVOKED",
  );
  run("pg_restore", restoreURL, ["--exit-on-error"], backup);
  const beforeFence = createMcpIssuerPgAdapter({ ...options, pool: restored });
  const restoredStatus = connections(restored, options.issuer, beforeFence);
  assert.equal(
    (await restoredStatus.readConnections(accountId, signal)).providers.chatgpt,
    "CONNECTED",
  );
  assert.equal(
    (await new beforeFence.Adapter("RefreshToken").find(old.refresh))?.jti,
    old.refresh,
  );

  // The restore operator only starts the candidate on the new index generation.
  const afterFence = createMcpIssuerPgAdapter({
    ...options,
    pool: restored,
    indexKey: randomBytes(32),
  });
  assert.equal(await new afterFence.Adapter("RefreshToken").find(old.refresh), undefined);
  assert.equal(await afterFence.revokeRestoredIssuerState(), 3);
  const fencedStatus = connections(restored, options.issuer, afterFence);
  assert.equal(await new beforeFence.Adapter("AccessToken").find(old.access), undefined);
  assert.equal(
    await new beforeFence.Adapter("RefreshToken").find(old.refresh),
    undefined,
  );
  assert.equal(await new beforeFence.Adapter("Grant").find(old.grantId), undefined);
  assert.equal(
    (await fencedStatus.readConnections(accountId, signal)).providers.chatgpt,
    "REVOKED",
  );

  const foreignRestored = createMcpIssuerPgAdapter({
    ...options,
    issuer: foreignIssuer,
    pool: restored,
  });
  const foreignStatus = connections(restored, foreignIssuer, foreignRestored);
  assert.equal(
    (await new foreignRestored.Adapter("RefreshToken").find(foreign.refresh))?.jti,
    foreign.refresh,
  );
  assert.equal(
    (await foreignStatus.readConnections(accountId, signal)).providers.chatgpt,
    "CONNECTED",
  );

  const fresh = await seedConnection(options.issuer, afterFence, restored, restoredOwner);
  assert.equal(
    (await new afterFence.Adapter("RefreshToken").find(fresh.refresh))?.jti,
    fresh.refresh,
  );
  assert.equal(
    await new beforeFence.Adapter("RefreshToken").find(fresh.refresh),
    undefined,
  );
  assert.equal(
    (await fencedStatus.readConnections(accountId, signal)).providers.chatgpt,
    "CONNECTED",
  );
  console.log(
    "PASS PostgreSQL restore fence revokes stale Native status and tokens, preserves peer issuer, and allows a fresh grant",
  );
  await exerciseReconnect(source);
  await exerciseFirstPartyRevocation(source, foreignSource);
} finally {
  await Promise.all([
    primary.end(),
    reconnectPeer.end(),
    restored.end(),
    fixtureOwner.end(),
    restoredOwner.end(),
  ]);
}

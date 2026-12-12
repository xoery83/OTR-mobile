import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";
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
} finally {
  await Promise.all([
    primary.end(),
    restored.end(),
    fixtureOwner.end(),
    restoredOwner.end(),
  ]);
}

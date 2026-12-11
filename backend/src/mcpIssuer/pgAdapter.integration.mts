import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { Pool } from "pg";
import { setTimeout as delay } from "node:timers/promises";
import { createMcpIssuerPgAdapter } from "./pgAdapter";

const connectionString = process.env.OTR_MCP_ISSUER_ISOLATED_TEST_DB;
assert(connectionString, "an isolated test database is required");
const address = new URL(connectionString);
assert(
  address.hostname === "127.0.0.1" && address.pathname === "/mcp_issuer_test",
  "local test database only",
);
const pool1 = new Pool({
  connectionString,
  max: 2,
  connectionTimeoutMillis: 3000,
});
const pool2 = new Pool({
  connectionString,
  max: 2,
  connectionTimeoutMillis: 3000,
});
const options = {
  issuer: "https://" + randomUUID() + ".example.invalid",
  indexKey: randomBytes(32),
  activeDataKeyId: "initial",
  dataKeys: new Map([["initial", randomBytes(32)]]),
};
const a = createMcpIssuerPgAdapter({ ...options, pool: pool1 });
const b = createMcpIssuerPgAdapter({ ...options, pool: pool2 });
const grant = randomUUID();
const code = randomUUID();
const next = randomUUID();
const reauthGrant = randomUUID();
const other = randomUUID();
try {
  await new a.Adapter("Grant").upsert(grant, { jti: grant }, 60);
  await new a.Adapter("RefreshToken").upsert(
    code,
    { grantId: grant, jti: code },
    60,
  );
  const winner = a.transaction(async () => {
    const source = new a.Adapter("RefreshToken");
    assert(!(await source.find(code))?.consumed);
    await source.consume(code);
    await source.upsert(next, { grantId: grant, jti: next }, 60);
  });
  await winner;
  // Competing process sees the persisted consumed marker after the transaction.
  assert((await new b.Adapter("RefreshToken").find(code))?.consumed);
  assert((await new b.Adapter("RefreshToken").find(next))?.jti === next);
  await new a.Adapter("Grant").upsert(reauthGrant, { jti: reauthGrant }, 60);
  await new a.Adapter("RefreshToken").upsert(
    other,
    { grantId: reauthGrant, jti: other },
    60,
  );
  let enter!: () => void;
  let release!: () => void;
  const entered = new Promise<void>((resolve) => {
    enter = resolve;
  });
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  const rotating = a.transaction(async () => {
    const source = new a.Adapter("RefreshToken");
    assert(!(await source.find(next))?.consumed);
    await source.consume(next);
    enter();
    await hold;
    throw Error("simulated rollback before response");
  });
  await entered;
  const concurrent = b.transaction(async () => {
    const source = new b.Adapter("RefreshToken");
    assert(!(await source.find(next))?.consumed);
    await source.consume(next);
  });
  release();
  await assert.rejects(rotating, /simulated rollback/);
  await concurrent;
  assert((await new b.Adapter("RefreshToken").find(next))?.consumed);
  const race = randomUUID();
  await new a.Adapter("AuthorizationCode").upsert(
    race,
    { grantId: reauthGrant, jti: race },
    60,
  );
  let commitCount = 0;
  await Promise.all(
    [a, b].map((db) =>
      db.transaction(async () => {
        const source = new db.Adapter("AuthorizationCode");
        const row = await source.find(race);
        assert(row);
        if (row.consumed) return;
        await source.consume(race);
        commitCount++;
      }),
    ),
  );
  assert.equal(commitCount, 1);

  const access = randomUUID();
  await new a.Adapter("AccessToken").upsert(
    access,
    { grantId: grant, jti: access },
    60,
  );
  await b.transaction(async () => {
    await Promise.all([
      new b.Adapter("AccessToken").revokeByGrantId(grant),
      new b.Adapter("RefreshToken").revokeByGrantId(grant),
      new b.Adapter("Grant").destroy(grant),
    ]);
  });
  assert.equal(await new a.Adapter("AccessToken").find(access), undefined);
  assert.equal(await new a.Adapter("RefreshToken").find(code), undefined);
  assert.equal(await new a.Adapter("Grant").find(grant), undefined);
  assert(await new a.Adapter("RefreshToken").find(other));
  await assert.rejects(
    new a.Adapter("Grant").upsert(grant, { jti: grant }, 60),
    /ARTIFACT_INACTIVE/,
  );
  await assert.rejects(
    new a.Adapter("AccessToken").upsert(
      access,
      { grantId: grant, jti: access },
      60,
    ),
    /GRANT_INACTIVE/,
  );

  const exact = {
    grantId: randomUUID(),
    resource: "https://test.example.invalid/mcp",
    accountId: randomUUID(),
    clientId: "test-client",
    sessionId: randomUUID(),
    authIssuer: "https://identity.example.invalid/auth/v1",
    authSessionId: randomUUID(),
    consentEvidenceId: randomUUID(),
    policyHash: "a".repeat(64),
    scope: "openid offline_access",
    authenticatedAt: Date.now() - 1000,
    loginExpiresAt: Date.now() + 30_000,
    identityExpiresAt: Date.now() + 60_000,
    expiresAt: Date.now() + 45_000,
  };
  const createGrantBinding = async () => {
    await new a.Adapter("Grant").upsert(
      exact.grantId,
      {
        jti: exact.grantId,
        accountId: exact.accountId,
        clientId: exact.clientId,
        resources: { [exact.resource]: { scope: "openid" } },
      },
      60,
    );
    await a.grantBindings.bind(exact);
  };
  await assert.rejects(a.grantBindings.bind(exact), /TRANSACTION_REQUIRED/);
  await assert.rejects(
    a.transaction(async () => {
      await createGrantBinding();
      throw Error("rollback binding");
    }),
    /rollback binding/,
  );
  assert.equal(await b.grantBindings.read(exact), null);
  await a.transaction(createGrantBinding);
  assert.deepEqual(await b.grantBindings.read(exact), {
    ...exact,
    issuer: options.issuer,
  });
  assert.equal(
    await a.grantBindings.read({
      ...exact,
      resource: "https://other.example.invalid/mcp",
    }),
    null,
  );
  assert.equal(
    await a.grantBindings.read({ ...exact, clientId: "another-client" }),
    null,
  );
  assert.equal(
    await a.grantBindings.read({ ...exact, accountId: randomUUID() }),
    null,
  );
  await assert.rejects(
    a.transaction(() =>
      a.grantBindings.bind({ ...exact, consentEvidenceId: randomUUID() }),
    ),
    /BINDING_IMMUTABLE/,
  );
  for (const name of [
    "OTR_MCP_ISSUER_ISOLATED_TEST_CORE",
    "OTR_MCP_ISSUER_ISOLATED_TEST_METADATA",
  ]) {
    const writerUrl = process.env[name];
    if (!writerUrl) continue;
    const writer = new URL(writerUrl);
    assert(
      writer.hostname === "127.0.0.1" && writer.pathname === "/mcp_issuer_test",
    );
    const writerPool = new Pool({ connectionString: writerUrl, max: 1 });
    const client = await writerPool.connect();
    try {
      await assert.rejects(
        client.query("SELECT account_id FROM mcp_oauth_state.grant_bindings"),
        { code: "42501" },
      );
      await assert.rejects(
        client.query("SELECT lookup_key FROM mcp_oauth_state.artifacts"),
        { code: "42501" },
      );
      await client.query("BEGIN");
      assert.deepEqual(
        await a.grantBindings.read(exact, (sql, args) =>
          client.query(sql, args),
        ),
        { ...exact, issuer: options.issuer },
      );
      assert.equal(
        await a.grantBindings.read(exact, (sql, args) => {
          args[8] = randomUUID();
          return client.query(sql, args);
        }),
        null,
      );
      if (name.endsWith("METADATA")) {
        const {
          rows: [session],
        } = await client.query("SELECT pg_backend_pid() AS pid");
        const revoking = new b.Adapter("Grant").destroy(exact.grantId).then(
          () => true,
          () => false,
        );
        let blocked = false;
        try {
          for (let i = 0; i < 30 && !blocked; i++) {
            const {
              rows: [check],
            } = await pool1.query(
              "SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))) AS blocked",
              [session.pid],
            );
            blocked = check.blocked === true;
            if (!blocked) await delay(20);
          }
        } finally {
          await client.query("COMMIT");
        }
        assert(blocked && (await revoking));
        assert.equal(await a.grantBindings.read(exact), null);
      } else {
        await client.query("ROLLBACK");
      }
    } finally {
      client.release();
      await writerPool.end();
    }
  }
  await new b.Adapter("Grant").destroy(exact.grantId);
  assert.equal(await a.grantBindings.read(exact), null);
  if (process.env.OTR_MCP_ISSUER_ISOLATED_TEST_METADATA) {
    console.log(
      "PASS exact Core/Metadata write recheck, table read denial, evidence mismatch, and revocation waits for owned write transaction",
    );
  }
  const interaction = randomUUID();
  await new a.Adapter("Interaction").upsert(
    interaction,
    { jti: interaction },
    60,
  );
  let approved = 0;
  await Promise.all(
    [a, b].map((store) =>
      store.transaction(async () => {
        if (!(await store.lockInteraction(interaction))) return;
        await new store.Adapter("Interaction").upsert(
          interaction,
          { jti: interaction, result: { consent: {} } },
          60,
        );
        approved++;
      }),
    ),
  );
  assert.equal(approved, 1);

  const sid = randomUUID();
  const uid = randomUUID();
  await new a.Adapter("Session").upsert(sid, { jti: sid, uid }, 60);
  const rotated = createMcpIssuerPgAdapter({
    ...options,
    pool: pool2,
    activeDataKeyId: "next",
    dataKeys: new Map([...options.dataKeys, ["next", randomBytes(32)]]),
  });
  assert((await new rotated.Adapter("Session").findByUid(uid))?.jti === sid);
  await new rotated.Adapter("Session").upsert(sid, { jti: sid, uid }, 60);
  await assert.rejects(new a.Adapter("Session").find(sid), /KEY_UNAVAILABLE/);
  assert((await new rotated.Adapter("Session").findByUid(uid))?.jti === sid);

  const foreign = createMcpIssuerPgAdapter({
    ...options,
    pool: pool2,
    issuer: "https://other.example.invalid",
  });
  assert.equal(await new foreign.Adapter("Session").findByUid(uid), undefined);
  await new a.Adapter("Interaction").upsert(sid, { jti: sid }, 0);
  assert.equal(await new a.Adapter("Interaction").find(sid), undefined);
  assert.equal(await a.pruneExpired(1), 1);
  assert.equal(await a.pruneExpired(1), 0);
  const reopened = new Pool({
    connectionString,
    max: 1,
    connectionTimeoutMillis: 3000,
  });
  try {
    const replacement = createMcpIssuerPgAdapter({
      ...options,
      pool: reopened,
    });
    assert(await new replacement.Adapter("RefreshToken").find(other));
    assert.equal(await new replacement.Adapter("Grant").find(grant), undefined);
  } finally {
    await reopened.end();
  }
  console.log(
    "PASS isolated PostgreSQL OAuth state across two pools, rollback, revoke, tombstone, encryption rotation and issuer fence",
  );
} finally {
  await pool1.end();
  await pool2.end();
}

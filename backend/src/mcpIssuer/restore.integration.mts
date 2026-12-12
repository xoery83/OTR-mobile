import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";
import { Pool } from "pg";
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
      ["exec", "-i", "--env", "PGPASSWORD", dockerContainer, tool, ...connection, ...args],
      options,
    );
  }
  return execFileSync(join(binaryDirectory!, tool), [...connection, ...args], options);
}

try {
  const source = createMcpIssuerPgAdapter({ ...options, pool: primary });
  const oldGrant = randomUUID();
  const oldToken = randomUUID();
  await source.transaction(async () => {
    await new source.Adapter("Grant").upsert(oldGrant, { jti: oldGrant }, 600);
    await new source.Adapter("RefreshToken").upsert(
      oldToken,
      { jti: oldToken, grantId: oldGrant },
      600,
    );
  });
  const backup = run("pg_dump", backupURL, [
    "--format=custom",
    "--schema=mcp_oauth_state",
  ]);
  await new source.Adapter("Grant").destroy(oldGrant);
  assert.equal(await new source.Adapter("RefreshToken").find(oldToken), undefined);
  run("pg_restore", restoreURL, ["--exit-on-error"], backup);
  const beforeFence = createMcpIssuerPgAdapter({ ...options, pool: restored });
  assert(
    (await new beforeFence.Adapter("RefreshToken").find(oldToken))?.jti === oldToken,
    "a pre-revocation snapshot requires a restore fence",
  );

  // The restore operator only starts the candidate on the new index generation.
  const afterFence = createMcpIssuerPgAdapter({
    ...options,
    pool: restored,
    indexKey: randomBytes(32),
  });
  assert.equal(await new afterFence.Adapter("RefreshToken").find(oldToken), undefined);
  assert((await afterFence.revokeRestoredIssuerState()) >= 2);
  assert.equal(await new beforeFence.Adapter("RefreshToken").find(oldToken), undefined);
  assert.equal(await new beforeFence.Adapter("Grant").find(oldGrant), undefined);

  const freshGrant = randomUUID();
  const freshToken = randomUUID();
  await afterFence.transaction(async () => {
    await new afterFence.Adapter("Grant").upsert(freshGrant, { jti: freshGrant }, 600);
    await new afterFence.Adapter("RefreshToken").upsert(
      freshToken,
      { jti: freshToken, grantId: freshGrant },
      600,
    );
  });
  assert(
    (await new afterFence.Adapter("RefreshToken").find(freshToken))?.jti === freshToken,
  );
  assert.equal(await new beforeFence.Adapter("RefreshToken").find(freshToken), undefined);
  console.log(
    "PASS PostgreSQL actual snapshot restore, fresh namespace fence and new grant isolation",
  );
} finally {
  await Promise.all([primary.end(), restored.end()]);
}

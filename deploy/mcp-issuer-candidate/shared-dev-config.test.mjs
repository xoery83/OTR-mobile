import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { assembleMountedCandidate } from "./config.mjs";
import { assembleSharedDevCandidate, checkSharedDevCurrencyRecovery, configurePublicChatGptPeer, validateSharedDevTarget } from "./shared-dev-config.mjs";
import { checkCandidateIngress, checkSharedDevIngress } from "./check-ingress.mjs";

const origin = "https://tuqigdxrvrerfewsxqgm.supabase.co";
const issuer = "https://issuer.example.invalid";
const resource = "https://tools.example.invalid/mcp";
const hosted = "11111111-1111-4111-8111-111111111111";
const candidate = "22222222-2222-4222-8222-222222222222";
const authIssuer = origin + "/auth/v1";
const publicIssuer = "https://mcp-auth.xoery.art";
const publicResource = "https://mcp.xoery.art/mcp";
const devClient = "33333333-3333-4333-8333-333333333333";

test("Native ChatGPT uses only the authenticated public loopback resource and rejects untrusted TLS", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "otr-native-public-connection-"));
  const certificate = async (name) => {
    const keyfile = join(directory, name + ".key");
    const certfile = join(directory, name + ".crt");
    execFileSync("openssl", [
      "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
      "-subj", "/CN=" + name, "-addext", "subjectAltName=DNS:" + name,
      "-keyout", keyfile, "-out", certfile,
    ], { stdio: "ignore" });
    return { key: await readFile(keyfile), cert: await readFile(certfile, "utf8") };
  };
  const observed = [];
  const tls = await certificate("mcp.xoery.art");
  const wrong = await certificate("other.example.invalid");
  const server = createServer(tls, async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    observed.push({
      method: request.method, url: request.url, host: request.headers.host,
      bearer: request.headers.authorization, body: Buffer.concat(chunks).toString("utf8"),
    });
    if (observed.length === 3) {
      response.writeHead(302, { Location: "https://other.example.invalid/" }).end();
    } else {
      response.writeHead(200, { "Content-Type": "application/json" }).end('{"fixture":true}');
    }
  });
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const input = {
    sharedDevTarget: { issuer: "https://mcp-issuer-dev.xoery.art", resource: "https://api-dev.xoery.art/mcp" },
    resourceEndpoint: { port: 28242 },
    issuerEndpoint: { port: 28241 },
    options: { nativeClients: { chatgpt: devClient } },
    nativePublicChatGptPeer: { port: server.address().port, ca: tls.cert },
  };
  assert.throws(() => configurePublicChatGptPeer(input, { publicBeta: true }), /separate pinned listener/);
  const peer = configurePublicChatGptPeer(input, { publicBeta: false });
  const call = (method) => ({ method, bearer: "synthetic-native-token", signal: new AbortController().signal });
  assert.deepEqual(await peer(call("GET")), { fixture: true });
  assert.deepEqual(await peer(call("POST")), { fixture: true });
  await assert.rejects(peer(call("GET")), /UNAVAILABLE/);
  assert.deepEqual(observed.slice(0, 2), ["GET", "POST"].map((method) => ({
    method, url: "/mcp/connections", host: "mcp.xoery.art", bearer: "Bearer synthetic-native-token",
    body: method === "POST" ? '{"provider":"chatgpt"}' : "",
  })));
  input.nativePublicChatGptPeer.ca = wrong.cert;
  await assert.rejects(configurePublicChatGptPeer(input, { publicBeta: false })(call("POST")));
  assert.equal(observed.length, 3);
});

function fixture(publicBeta = false) {
  const mountedIssuer = publicBeta ? publicIssuer : issuer;
  const mountedResource = publicBeta ? publicResource : resource;
  const db = { host: "db." + new URL(origin).hostname, port: 5432, database: "postgres" };
  const pool = {
    ...db,
    user: publicBeta ? "otr_public_beta_oauth_runtime" : "otr_candidate_oauth_runtime",
    password: "fixture",
    ssl: publicBeta ? { ca: "fixture-ca" } : true,
  };
  return {
    sharedDevTarget: {
      issuer: mountedIssuer, resource: mountedResource, hostedClientIds: [hosted], appApi: "https://api-dev.xoery.art",
      ...(publicBeta && { devClientIds: [devClient] }),
    },
    issuerEndpoint: { url: mountedIssuer },
    resourceEndpoint: { url: mountedResource },
    options: {
      issuer: mountedIssuer, authIssuer, clients: [{ client_id: candidate }],
      signing: { jwks: { keys: [{ alg: "ES256", kty: "EC", crv: "P-256" }] } },
      readiness: async () => true,
      pin: { policy: { resource: mountedResource, id: "test", version: "v1" }, policyHash: "fixture" },
      browserUi: { authOrigin: origin, publishableKey: "fixture" },
      resourcePorts: { dependencies: {}, expenseConnection: "owning-writer" },
    },
    databases: { state: { ...pool }, authority: { ...pool } },
    sharedDevBusinessDatabases: { core: db, trip: db, metadata: db, expense: db, approval: db },
    managedConsent: {
      database: publicBeta ? { ...db, password: "public-consent-fixture", ca: "fixture-ca" } : db,
      expiresAt: Date.now() + 60_000,
    },
    supabaseGateway: { config: { url: origin, publishableKey: "fixture" } },
  };
}

test("Shared DEV pins the canonical environment, exact URI and scoped runtime", () => {
  assert.deepEqual(validateSharedDevTarget(fixture(), origin), { authIssuer, publicBeta: false });
  for (const update of [
    (input) => { delete input.sharedDevTarget.hostedClientIds; },
    (input) => { input.options.clients[0].client_id = hosted; },
    (input) => { input.options.clients[0].client_id = "invalid"; },
    (input) => { input.options.pin.policy.resource += "/"; },
    (input) => { input.options.authIssuer = "https://foreign.example.invalid/auth/v1"; },
    (input) => { input.databases.authority.host = "other.example.invalid"; },
    (input) => { input.sharedDevBusinessDatabases.metadata = { ...input.sharedDevBusinessDatabases.metadata, host: "wrong.example.invalid" }; },
    (input) => { input.databases.state.user = "postgres"; },
    (input) => { input.databases.state.ssl = false; },
    (input) => { input.supabaseGateway.config.url = origin + "/"; },
    (input) => { input.sharedDevTarget.appApi = "https://other.example.invalid"; },
  ]) {
    const input = fixture();
    update(input);
    assert.throws(() => validateSharedDevTarget(input, origin), /Shared DEV/);
  }
});

test("public Beta pins both public URLs and excludes existing Client registrations", () => {
  assert.deepEqual(validateSharedDevTarget(fixture(true), origin), { authIssuer, publicBeta: true });
  for (const update of [
    (input) => { input.sharedDevTarget.resource = resource; },
    (input) => { input.sharedDevTarget.issuer = issuer; },
    (input) => { delete input.sharedDevTarget.devClientIds; },
    (input) => { input.options.clients[0].client_id = devClient; },
    (input) => { input.options.clients[0].client_id = hosted; },
    (input) => { delete input.managedConsent.database.ca; },
    (input) => { input.databases.state.user = "otr_candidate_oauth_runtime"; },
    (input) => { input.databases.authority.user = "otr_candidate_oauth_runtime"; },
    (input) => { input.databases.state.ssl = true; },
    (input) => { input.databases.authority.password = input.managedConsent.database.password; },
  ]) {
    const input = fixture(true);
    update(input);
    assert.throws(() => validateSharedDevTarget(input, origin), /Shared DEV/);
  }
});

test("invalid public Beta binding fails before acquiring any database connection", async () => {
  for (const [issuer, resource] of [
    ["https://mcp.xoery.art", "https://mcp-auth.xoery.art/mcp"],
    ["https://mcp-auth.xoery.art:8443", "https://mcp.xoery.art:8443/mcp"],
  ]) {
    const input = fixture(true);
    Object.assign(input.sharedDevTarget, { issuer, resource });
    input.issuerEndpoint.url = input.options.issuer = issuer;
    input.resourceEndpoint.url = input.options.pin.policy.resource = resource;
    await assert.rejects(assembleSharedDevCandidate({
      sharedDevMcpAuthOrigin: origin,
      createCorePgConnection() { assert.fail("database opened for invalid public binding"); },
    }, input), /requires the exact public issuer and resource pair/);
  }
});

async function assertScopedConsentAssembly(publicBeta, publicCurrency = false) {
  const input = fixture(publicBeta);
  const mountedIssuer = input.options.issuer;
  const expectedRole = publicBeta ? "otr_public_beta_consent_gateway" : "otr_candidate_consent_gateway";
  const expectedPolicy = publicBeta ? "sydney_public_beta_mcp_consent" : "shared_dev_mcp_candidate_consent";
  input.supabaseGateway.config.recoverMcpJourneyCurrencyFollowup = true;
  input.options.resourcePorts.journeyCurrency = publicCurrency;
  const events = [];
  let consentReady = true;
  let stateReady = true;
  let stateChecks = 0;
  const opened = [];
  const closed = [];
  function connection(role) {
    return (db) => {
      assert.equal(db, input.sharedDevBusinessDatabases[role]);
      opened.push(role);
      return { role, close: async () => { closed.push(role); } };
    };
  }
  input.closeBusiness = async () => { events.push("business-close"); };
  const api = {
    sharedDevMcpAuthOrigin: origin,
    createCorePgConnection: connection("core"),
    createTripPgConnection: connection("trip"),
    createTripMetadataPgConnection: connection("metadata"),
    createTripMetadataV2PgStorage(metadata, options) {
      assert.equal(metadata.role, "metadata");
      assert.equal(options.managedAdmissionUsesWriterTransaction, true);
      assert.equal(options.readWithTripMembership, true);
      return { snapshot: async () => {}, update: async () => {}, receipt: async () => {}, options };
    },
    createMcpExpenseWriterPgConnection: connection("expense"),
    createMcpOperationApprovalPgConnection: connection("approval"),
    createCorePgHttpConnection(core) {
      assert.equal(core.role, "core");
      return core;
    },
    createSupabaseMcpCandidateGateway() { assert.fail("isolated gateway used"); },
    createIsolatedAccountProfileBootstrapPort() { assert.fail("isolated Auth used"); },
    createSupabaseMcpSharedDevGateway(config) {
      assert.equal(config.url, origin);
      assert.equal(config.recoverMcpJourneyCurrencyFollowup, false);
      assert.equal(config.executeMcpJourneyCurrency, publicCurrency);
      assert.equal(typeof config.mcpCurrencyRecoveryReady, publicCurrency ? "function" : "undefined");
      assert.equal(config.onRateDemand, undefined);
      return { tripReadReady: async () => true };
    },
    createRateDemandScanner() { assert.fail("Shared DEV created a second recovery scanner"); },
    createSharedDevMcpAccountProfileBootstrapPort() { return { ensure() {} }; },
    createMcpCandidateConsentPgConnection(db, mode) {
      assert.equal(db, input.managedConsent.database);
      assert.equal(mode, publicBeta);
      return {
        close: async () => { events.push("consent-close"); },
        async withLease(work) {
          return work({
            async query(sql, values) {
              if (!sql.includes("FROM pg_class")) return { rows: [] };
              assert.deepEqual(values, [mountedIssuer, expectedRole, expectedPolicy]);
              assert.match(sql, /session_user = \$2/);
              assert.match(sql, /p.polname = \$3/);
              assert.match(sql, /pg_has_role/);
              for (const column of ["decided_at", "revoked_at", "consent_expires_at"])
                assert.equal(sql.includes(`has_column_privilege(c.oid, '${column}', 'UPDATE')`), publicBeta);
              return { rows: [{ ready: consentReady }] };
            },
          });
        },
      };
    },
    createManagedOAuthConsent(connection, policy, options) {
      assert.equal(options.issuer, mountedIssuer);
      assert.equal(options.abortQueuedReads, publicBeta ? true : undefined);
      return { connection, policy };
    },
    createMcpIssuerDeploymentPorts(options) {
      assert.equal(options.publicBeta, publicBeta ? true : undefined);
      assert.equal(options.state, input.databases.state);
      assert.equal(options.authority, input.databases.authority);
      return {
        readiness: async () => {
          stateChecks += 1;
          if (stateReady instanceof Error) throw stateReady;
          return stateReady;
        },
        close: async () => { events.push("ports-close"); },
      };
    },
    async assertMcpIssuerExpenseWriterReady(connection, database, _witness, currency, scope) {
      assert.equal(connection.role, "expense");
      assert.equal(database, "postgres");
      assert.equal(currency, publicCurrency);
      assert.equal(typeof scope, publicCurrency ? "function" : "undefined");
      events.push("writer-checked");
    },
  };
  const mounted = await assembleSharedDevCandidate(api, input);
  assert.equal(mounted.options.clients[0].id_token_signed_response_alg, publicBeta ? "ES256" : undefined);
  assert.equal(stateChecks, publicBeta ? 1 : 0);
  let selection;
  await mounted.options.selectIssuer({ query: async (sql, args) => {
    assert.equal(sql, "SELECT set_config('otr.mcp_candidate.selector', $1, true)");
    assert.equal(args.length, 1);
    selection = JSON.parse(args[0]);
  } });
  if (publicCurrency) {
    await mounted.options.selectJourneyCurrencyScope({ query: async (sql, args) => {
      assert.match(sql, /set_config\('otr.mcp_beta.resource', \$2, true\)/);
      assert.match(sql, /set_config\('otr.mcp_beta.risk_enabled', 'on', true\)/);
      assert.deepEqual(JSON.parse(args[0]), selection);
      assert.equal(args[1], publicResource);
    } });
  } else {
    assert.equal(mounted.options.selectJourneyCurrencyScope, undefined);
  }
  assert.deepEqual(selection, {
    issuer: mountedIssuer, clients: [candidate], policyId: "test", policyVersion: "v1", policyHash: "fixture",
  });
  assert.deepEqual(opened, ["core", "trip", "metadata", "expense", "approval"]);
  assert.equal(mounted.options.approval.connection.role, "approval");
  assert.equal(mounted.options.resourcePorts.tripCreateConnection.role, "trip");
  assert.equal(mounted.options.resourcePorts.metadataConnection.role, "metadata");
  const metadata = mounted.options.resourcePorts.dependencies.tripMetadataV2Port;
  assert.equal(metadata.options.selectIssuer, mounted.options.selectIssuer);
  for (const operation of ["snapshot", "update", "receipt"]) assert.equal(typeof metadata[operation], "function");
  assert.equal(mounted.nativeEndpoint, undefined);
  assert.equal(await mounted.options.readiness(), true);
  assert.deepEqual(events, ["writer-checked"]);
  await mounted.closeDependencies();
  assert.deepEqual(new Set(events), new Set(["writer-checked", "ports-close", "consent-close", "business-close"]));
  assert.deepEqual(closed, opened);
  consentReady = false;
  events.length = 0;
  await assert.rejects(() => assembleSharedDevCandidate(api, input), /MCP_CANDIDATE_CONSENT_STORE_NOT_READY/);
  assert.deepEqual(new Set(events), new Set(["consent-close", "business-close"]));
  if (publicBeta) {
    consentReady = true;
    for (const readiness of [false, new Error("synthetic state probe failure")]) {
      stateReady = readiness;
      events.length = 0;
      await assert.rejects(
        () => assembleSharedDevCandidate(api, input),
        readiness instanceof Error ? readiness : /MCP_PUBLIC_BETA_STATE_NOT_READY/,
      );
      assert.deepEqual(new Set(events), new Set(["ports-close", "consent-close", "business-close"]));
    }
  }
}

test("Shared DEV uses its scoped Consent, existing Writer and canonical Auth transport", () =>
  assertScopedConsentAssembly(false));
test("public Beta uses its scoped Consent, existing Writer and canonical Auth transport", () =>
  assertScopedConsentAssembly(true));

test("Sydney public Currency uses Native recovery and transaction-local Writer scope", async (t) => {
  const send = t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "https://api-dev.xoery.art/health");
    assert.equal(options.redirect, "error");
    assert.equal(options.credentials, "omit");
    return new Response(null, { headers: { "X-OTR-MCP-Currency-Recovery": "ready" } });
  });
  await assertScopedConsentAssembly(true, true);
  assert.equal(send.mock.calls.length, 4);
});

test("Native recovery health requires the exact active witness", async () => {
  for (const response of [
    () => new Response(null),
    () => new Response(null, { status: 503, headers: { "X-OTR-MCP-Currency-Recovery": "ready" } }),
  ]) {
    assert.equal(await checkSharedDevCurrencyRecovery(async () => response()), false);
  }
  assert.equal(await checkSharedDevCurrencyRecovery(async () => { throw Error("fetch failure"); }), false);
});

test("only the exact Shared DEV probe can use the staged ordinary App route", async () => {
  const config = {
    issuer, resource, appApi: "https://api-dev.xoery.art",
    protectedOrigins: ["https://other.example.invalid"],
  };
  const visited = [];
  const send = async (url) => {
    visited.push(url);
    return new Response(null, { status: 503, headers: { "Cache-Control": "no-store" } });
  };
  await assert.rejects(() => checkCandidateIngress(config, "disabled", send), /protected origin/);
  assert.equal(visited.length, 0);
  await assert.rejects(() => checkSharedDevIngress({ ...config, appApi: "https://other.example.invalid" }, "disabled", send), /exact approved/);
  assert.equal(visited.length, 0);
  await checkSharedDevIngress(config, "disabled", send);
  assert.ok(visited.includes(config.appApi + "/mcp/connections"));
});

test("Currency recovery runs once with the scoped Native and MCP Gateways and rejects Shared DEV", async () => {
  const input = fixture();
  const events = [];
  delete input.managedConsent;
  input.options.consentStore = { fixture: true };
  input.options.resourcePorts.journeyCurrency = true;
  input.supabaseGateway.pin = { approvedIsolatedAuthIssuer: authIssuer, protectedSupabaseOrigins: [] };
  input.nativeCompanion = {
    endpoint: { url: "https://native.example.invalid" },
    approvedAppApiOrigin: "https://native.example.invalid",
    corePg: input.databases.state,
    approvedCoreDatabase: input.databases.state,
  };
  const gateway = {
    tripReadReady: async () => true,
    acquirePendingRateQuotes: async () => { events.push("scan"); return {}; },
  };
  let sharedConfig;
  let startScan;
  const api = {
    protectedSupabaseHosts: () => [],
    createSupabaseMcpCandidateGateway(config) {
      assert.equal(config.recoverMcpJourneyCurrencyFollowup, true);
      sharedConfig = config;
      return gateway;
    },
    createRateDemandScanner(scan) {
      startScan = scan;
      return {
        start() { events.push("start"); },
        wake() { events.push("wake"); },
        stop() { events.push("stop"); },
      };
    },
    createIsolatedAccountProfileBootstrapPort: () => ({}),
    createMcpIssuerDeploymentPorts: () => ({ readiness: async () => true, close: async () => {} }),
    assertMcpIssuerExpenseWriterReady: async (_writer, _database, _witness, enabled) => {
      assert.equal(enabled, true);
    },
    createMcpIssuerNativeBackend: async ({ supabase }) => {
      assert.equal(supabase, sharedConfig);
      return { close: async () => {} };
    },
  };
  await assert.rejects(assembleMountedCandidate(api, input, { authIssuer }), /isolated Native and MCP/);
  const mounted = await assembleMountedCandidate(api, input);
  assert.deepEqual(events, []);
  mounted.startDependencies();
  sharedConfig.onRateDemand();
  await startScan();
  await mounted.closeDependencies();
  assert.deepEqual(events, ["start", "wake", "scan", "stop"]);
});

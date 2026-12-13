import assert from "node:assert/strict";
import test from "node:test";
import { assembleMountedCandidate } from "./config.mjs";
import { assembleSharedDevCandidate, validateSharedDevTarget } from "./shared-dev-config.mjs";
import { checkCandidateIngress, checkSharedDevIngress } from "./check-ingress.mjs";

const origin = "https://tuqigdxrvrerfewsxqgm.supabase.co";
const issuer = "https://issuer.example.invalid";
const resource = "https://tools.example.invalid/mcp";
const hosted = "11111111-1111-4111-8111-111111111111";
const candidate = "22222222-2222-4222-8222-222222222222";
const authIssuer = origin + "/auth/v1";

function fixture() {
  const db = { host: "db." + new URL(origin).hostname, port: 5432, database: "postgres" };
  const pool = { ...db, user: "otr_candidate_oauth_runtime", password: "fixture", ssl: true };
  return {
    sharedDevTarget: { issuer, resource, hostedClientIds: [hosted], appApi: "https://api-dev.xoery.art" },
    issuerEndpoint: { url: issuer },
    resourceEndpoint: { url: resource },
    options: {
      issuer, authIssuer, clients: [{ client_id: candidate }],
      readiness: async () => true,
      pin: { policy: { resource, id: "test", version: "v1" }, policyHash: "fixture" },
      browserUi: { authOrigin: origin, publishableKey: "fixture" },
      resourcePorts: { dependencies: {}, expenseConnection: "owning-writer" },
    },
    databases: { state: { ...pool }, authority: { ...pool } },
    sharedDevBusinessDatabases: { core: db, trip: db, metadata: db, expense: db, approval: db },
    managedConsent: { database: db, expiresAt: Date.now() + 60_000 },
    supabaseGateway: { config: { url: origin, publishableKey: "fixture" } },
  };
}

test("Shared DEV pins the canonical environment, exact URI and scoped runtime", () => {
  assert.deepEqual(validateSharedDevTarget(fixture(), origin), { authIssuer });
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

test("Shared DEV uses scoped Consent, existing Writer and its own Auth transport", async () => {
  const input = fixture();
  input.supabaseGateway.config.recoverMcpJourneyCurrencyFollowup = true;
  const events = [];
  let consentReady = true;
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
      return { tripReadReady: async () => true };
    },
    createSharedDevMcpAccountProfileBootstrapPort() { return { ensure() {} }; },
    createMcpCandidateConsentPgConnection() {
      return {
        close: async () => { events.push("consent-close"); },
        async withLease(work) {
          return work({
            async query(sql, values) {
              if (!sql.includes("FROM pg_class")) return { rows: [] };
              assert.deepEqual(values, [issuer]);
              assert.match(sql, /shared_dev_mcp_candidate_consent/);
              assert.match(sql, /pg_has_role/);
              return { rows: [{ ready: consentReady }] };
            },
          });
        },
      };
    },
    createManagedOAuthConsent(connection, policy, options) {
      assert.equal(options.issuer, issuer);
      return { connection, policy };
    },
    createMcpIssuerDeploymentPorts() {
      return {
        readiness: async () => true,
        close: async () => { events.push("ports-close"); },
      };
    },
    async assertMcpIssuerExpenseWriterReady(connection, database) {
      assert.equal(connection.role, "expense");
      assert.equal(database, "postgres");
      events.push("writer-checked");
    },
  };
  const mounted = await assembleSharedDevCandidate(api, input);
  let selection;
  await mounted.options.selectIssuer({ query: async (sql, args) => {
    assert.equal(sql, "SELECT set_config('otr.mcp_candidate.selector', $1, true)");
    selection = JSON.parse(args[0]);
  } });
  assert.deepEqual(selection, {
    issuer, clients: [candidate], policyId: "test", policyVersion: "v1", policyHash: "fixture",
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

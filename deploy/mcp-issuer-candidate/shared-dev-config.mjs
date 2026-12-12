import { createHash } from "node:crypto";
import { assembleMountedCandidate, readOwningConfig } from "./config.mjs";

export const sharedDevAppApi = "https://api-dev.xoery.art";
const businessRoles = ["core", "trip", "metadata", "expense", "approval"];

function exactHttps(value, path = "") {
  const url = new URL(value);
  if (url.protocol !== "https:" || value !== url.origin + path ||
      url.username || url.password || url.hostname.endsWith("."))
    throw new TypeError("Shared DEV requires exact HTTPS target pins");
  return url.origin;
}

export function validateSharedDevTarget(config, authOrigin) {
  const { sharedDevTarget, options, databases, issuerEndpoint, resourceEndpoint, supabaseGateway } = config;
  const issuer = exactHttps(sharedDevTarget?.issuer);
  const resourceOrigin = exactHttps(sharedDevTarget?.resource, "/mcp");
  const authIssuer = authOrigin + "/auth/v1";
  if (sharedDevTarget.appApi !== sharedDevAppApi ||
      issuer === sharedDevAppApi || issuer === authOrigin || issuer === resourceOrigin || resourceOrigin === authOrigin ||
      issuerEndpoint?.url !== issuer || resourceEndpoint?.url !== sharedDevTarget.resource ||
      options?.issuer !== issuer || options.authIssuer !== authIssuer ||
      options.pin?.policy?.resource !== sharedDevTarget.resource ||
      supabaseGateway?.config?.url !== authOrigin ||
      options.browserUi?.authOrigin !== authOrigin ||
      !supabaseGateway.config.publishableKey ||
      options.browserUi.publishableKey !== supabaseGateway.config.publishableKey)
    throw new TypeError("Shared DEV target must match the pinned issuer, resource, and canonical Auth");
  const hosted = sharedDevTarget.hostedClientIds;
  const clients = options.clients?.map((client) => client.client_id);
  const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
  if (!Array.isArray(hosted) || !hosted.length || !clients?.length ||
      [...hosted, ...clients].some((id) => typeof id !== "string" || !uuid.test(id)) ||
      new Set([...hosted, ...clients]).size !== hosted.length + clients.length)
    throw new TypeError("Shared DEV requires distinct Hosted and candidate client registrations");
  const host = "db." + new URL(authOrigin).hostname;
  const business = businessRoles.map((name) => config.sharedDevBusinessDatabases?.[name]);
  for (const db of [databases?.state, databases?.authority, config.managedConsent?.database, ...business]) {
    if (db?.host !== host || (db.port ?? 5432) !== 5432 || db.database !== "postgres")
      throw new TypeError("Shared DEV requires the canonical direct database endpoint");
  }
  for (const pool of [databases.state, databases.authority]) {
    if (pool.user !== "otr_candidate_oauth_runtime" || !pool.password || !pool.ssl)
      throw new TypeError("Shared DEV requires the scoped OAuth runtime and verified database TLS");
  }
  return { authIssuer };
}

export default async function createMountedSharedDevCandidate(api) {
  return assembleSharedDevCandidate(api, await readOwningConfig(api));
}

export async function assembleSharedDevCandidate(api, input) {
  const owningConnections = [];
  async function closeBusiness() {
    const settled = await Promise.allSettled([
      ...owningConnections.map((connection) => connection.close()),
      input?.closeBusiness?.(),
    ]);
    const error = settled.find((result) => result.status === "rejected");
    if (error) throw error.reason;
  }
  let target;
  let options;
  try {
    target = validateSharedDevTarget(input, api.sharedDevMcpAuthOrigin);
    const db = input.sharedDevBusinessDatabases;
    const core = api.createCorePgConnection(db.core);
    owningConnections.push(core);
    const tripCreateConnection = api.createTripPgConnection(db.trip);
    owningConnections.push(tripCreateConnection);
    const metadataConnection = api.createTripMetadataPgConnection(db.metadata);
    owningConnections.push(metadataConnection);
    const expenseConnection = api.createMcpExpenseWriterPgConnection(db.expense);
    owningConnections.push(expenseConnection);
    const approvalConnection = api.createMcpOperationApprovalPgConnection(db.approval);
    owningConnections.push(approvalConnection);
    const hash = async (bytes) => createHash("sha256").update(bytes).digest("hex");
    // The setting selects the verifier. The database independently locks the
    // matching live Grant and Consent. Never pass request data as the selector.
    const { issuer, clients, pin } = input.options;
    const selector = JSON.stringify({
      issuer, clients: clients.map((client) => client.client_id),
      policyId: pin.policy.id, policyVersion: pin.policy.version, policyHash: pin.policyHash,
    });
    async function selectIssuer(lease) {
      await lease.query("SELECT set_config('otr.mcp_candidate.selector', $1, true)", [selector]);
    }
    const tripMetadataV2Port = api.createTripMetadataV2PgStorage(metadataConnection, {
      managedAdmissionUsesWriterTransaction: true,
      selectIssuer,
    });
    options = {
      ...input.options,
      selectIssuer,
      approval: { ...input.options.approval, connection: approvalConnection },
      resourcePorts: {
        ...input.options.resourcePorts,
        tripCreateConnection,
        metadataConnection,
        expenseConnection,
        dependencies: {
          ...input.options.resourcePorts?.dependencies,
          tripMetadataV2Port,
          tripBetaRuntimeAvailability: { mcpMetadataOwnerRequired: true },
          coreConnection: api.createCorePgHttpConnection(core, hash, undefined, {
            sustainedDev: true, betaLifecycle: true,
          }),
        },
      },
    };
  } catch (error) {
    await closeBusiness().catch(() => {});
    throw error;
  }
  return assembleMountedCandidate(api, { ...input, options, closeBusiness }, target);
}

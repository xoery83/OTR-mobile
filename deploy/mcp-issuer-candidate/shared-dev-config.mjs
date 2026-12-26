import { createHash } from "node:crypto";
import { request as requestHttps } from "node:https";
import { assembleMountedCandidate, readOwningConfig } from "./config.mjs";

export const sharedDevAppApi = "https://api-dev.xoery.art";
const publicBetaIssuer = "https://mcp-auth.xoery.art";
const publicBetaResource = "https://mcp.xoery.art/mcp";
const publicBetaHosts = new Set([publicBetaIssuer, publicBetaResource].map((url) => new URL(url).hostname));
const publicBetaResourceHost = new URL(publicBetaResource).hostname;
const legacySydIssuer = "https://mcp-issuer-dev.xoery.art";
const businessRoles = ["core", "trip", "metadata", "expense", "approval"];

export async function checkSharedDevCurrencyRecovery(send = fetch) {
  try {
    const response = await send(sharedDevAppApi + "/health", {
      redirect: "error", credentials: "omit", cache: "no-store", signal: AbortSignal.timeout(2500),
    });
    await response.body?.cancel();
    return response.status === 200 && response.headers.get("X-OTR-MCP-Currency-Recovery") === "ready";
  } catch {
    return false;
  }
}

export function configurePublicChatGptPeer(config, target) {
  const peer = config.nativePublicChatGptPeer;
  if (peer === undefined) return undefined;
  if (target.publicBeta || config.sharedDevTarget.issuer !== legacySydIssuer ||
      config.sharedDevTarget.resource !== sharedDevAppApi + "/mcp" ||
      !config.options.nativeClients?.chatgpt || !peer || !Number.isInteger(peer.port) ||
      peer.port < 1024 || peer.port > 65535 || peer.port === config.resourceEndpoint.port ||
      peer.port === config.issuerEndpoint.port || typeof peer.ca !== "string" ||
      !peer.ca.includes("-----BEGIN CERTIFICATE-----"))
    throw new TypeError("Native public ChatGPT peer requires the Sydney DEV resource and a separate pinned listener");
  const { port, ca } = peer;
  return ({ bearer, method, signal }) => new Promise((resolve, reject) => {
    const body = method === "POST" ? '{"provider":"chatgpt"}' : undefined;
    const request = requestHttps({
      hostname: "127.0.0.1",
      port,
      servername: publicBetaResourceHost,
      path: "/mcp/connections",
      method,
      ca,
      rejectUnauthorized: true,
      agent: false,
      signal: AbortSignal.any([signal, AbortSignal.timeout(5_000)]),
      headers: {
        Host: publicBetaResourceHost,
        Authorization: "Bearer " + bearer,
        Accept: "application/json",
        ...(body && { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) }),
      },
    }, async (response) => {
      try {
        if (response.statusCode !== 200) {
          response.destroy();
          throw new Error("MCP_PUBLIC_CONNECTION_UNAVAILABLE");
        }
        let size = 0;
        const chunks = [];
        for await (const chunk of response) {
          size += chunk.length;
          if (size > 2048) throw new Error("MCP_PUBLIC_CONNECTION_RESPONSE_TOO_LARGE");
          chunks.push(chunk);
        }
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch (error) {
        reject(error);
      }
    });
    request.once("error", reject);
    request.end(body);
  });
}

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
  const publicIssuer = issuer === publicBetaIssuer;
  const usesPublicHost = [issuer, resourceOrigin].some((url) => publicBetaHosts.has(new URL(url).hostname));
  if (usesPublicHost && (!publicIssuer || sharedDevTarget.resource !== publicBetaResource))
    throw new TypeError("Shared DEV public Beta requires the exact public issuer and resource pair");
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
  const dev = publicIssuer ? sharedDevTarget.devClientIds : [];
  const clients = options.clients?.map((client) => client.client_id);
  const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
  if (!Array.isArray(hosted) || !hosted.length || !Array.isArray(dev) || (publicIssuer && !dev.length) ||
      !clients?.length || [...hosted, ...dev, ...clients].some((id) => typeof id !== "string" || !uuid.test(id)) ||
      new Set([...hosted, ...dev, ...clients]).size !== hosted.length + dev.length + clients.length)
    throw new TypeError("Shared DEV requires distinct Hosted and candidate client registrations");
  const host = "db." + new URL(authOrigin).hostname;
  const business = businessRoles.map((name) => config.sharedDevBusinessDatabases?.[name]);
  for (const db of [databases?.state, databases?.authority, config.managedConsent?.database, ...business]) {
    if (db?.host !== host || (db.port ?? 5432) !== 5432 || db.database !== "postgres")
      throw new TypeError("Shared DEV requires the canonical direct database endpoint");
  }
  const runtime = publicIssuer ? "otr_public_beta_oauth_runtime" : "otr_candidate_oauth_runtime";
  const consent = config.managedConsent?.database;
  for (const pool of [databases.state, databases.authority]) {
    if (pool.user !== runtime || !pool.password || !pool.ssl)
      throw new TypeError("Shared DEV requires the scoped OAuth runtime and verified database TLS");
    if (publicIssuer && (!pool.ssl.ca || pool.password === consent?.password))
      throw new TypeError("Shared DEV public Beta requires a dedicated OAuth credential and pinned database CA");
  }
  if (publicIssuer && (!consent?.password || !consent.ca))
    throw new TypeError("Shared DEV public Beta requires a Consent credential and pinned database CA");
  return { authIssuer, publicBeta: publicIssuer };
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
    const publicChatGptConnection = configurePublicChatGptPeer(input, target);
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
    const publicCurrency = target.publicBeta && input.options.resourcePorts?.journeyCurrency === true;
    async function selectIssuer(lease) {
      await lease.query("SELECT set_config('otr.mcp_candidate.selector', $1, true)", [selector]);
    }
    async function selectJourneyCurrencyScope(lease) {
      await lease.query(
        `SELECT set_config('otr.mcp_candidate.selector', $1, true),
          set_config('otr.mcp_beta.resource', $2, true), set_config('otr.mcp_beta.risk_enabled', 'on', true)`,
        [selector, publicBetaResource],
      );
    }
    if (publicCurrency) target.checkCurrencyRecovery = checkSharedDevCurrencyRecovery;
    const tripMetadataV2Port = api.createTripMetadataV2PgStorage(metadataConnection, {
      managedAdmissionUsesWriterTransaction: true,
      readWithTripMembership: true,
      selectIssuer,
    });
    const signingKeys = input.options.signing?.jwks?.keys;
    const signingKey = signingKeys?.[0];
    const publicEs256 = target.publicBeta && signingKeys?.length === 1 &&
      signingKey.alg === "ES256" && signingKey.kty === "EC" && signingKey.crv === "P-256";
    options = {
      ...input.options,
      ...(publicEs256 && {
        // oidc-provider otherwise defaults a client to RS256, which this issuer cannot sign.
        clients: input.options.clients.map((client) =>
          client.id_token_signed_response_alg === undefined
            ? { ...client, id_token_signed_response_alg: "ES256" }
            : client),
      }),
      publicChatGptConnection,
      selectIssuer,
      ...(publicCurrency && { selectJourneyCurrencyScope }),
      approval: { ...input.options.approval, connection: approvalConnection },
      resourcePorts: {
        ...input.options.resourcePorts,
        ...(input.options.resourcePorts?.attachmentConfig !== undefined && { attachmentCore: core }),
        tripCreateConnection,
        metadataConnection,
        expenseConnection,
        dependencies: {
          ...input.options.resourcePorts?.dependencies,
          tripMetadataV2Port,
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

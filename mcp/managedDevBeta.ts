import { mcpConnectionsPath } from "../src/data/auth/mcpConnectionStatus";
import { createRemoteJWKSet } from "jose";
import { z } from "zod";
import { betaCapabilities, createBetaMcpHandler } from "./beta";
import { protectedResourceMetadata } from "./oauth";
import { createManagedRenameGate } from "./managedRename";
import {
  managedNativeAuthorization,
  type ManagedNativeConsent,
} from "./managedNativeConsent";
import type { createDevBackendHandler, BackendDependencies } from "../backend/src/app";
import { createMcpConsentPage } from "../backend/src/mcpConsentPage";
import { mcpIngressBodyLimit, type McpIngressHandler } from "../backend/src/mcpIngress";
import { mcpBetaConsentConfigSchema, mcpConsentPlatform } from "../src/data/auth/mcpOAuthConsentRepository";
import { isSupabaseDevPublicKey } from "../src/data/auth/devSupabasePublicKey";
import { mcpConsentPolicyPinSchema } from "../src/data/auth/mcpOAuthConsentContract";
import { createMcpRiskAdmission } from "../backend/src/mcpRiskAdmission";
import {
  createMcpOperationApprovalHandler,
  createMcpOperationApprovalService,
  createMcpOperationApprovalStore,
} from "../backend/src/mcpOperationApproval";
import type { CorePgConnection } from "../backend/src/tripCoreV2PgStorage";
import {
  createBetaOAuthHandler,
  managedDevBetaIssuer,
  managedDevBetaResource,
} from "./betaOAuth";

type ManagedDependencies = Parameters<typeof managedNativeAuthorization>[0]["dependencies"] & {
  managedMcpApprovalConnection?: CorePgConnection;
  privateAttachmentCandidate?: import("./managedAttachmentConsent").ManagedFiles;
  managedTripLifecycleForGrant?: Parameters<typeof managedNativeAuthorization>[0]["lifecyclePort"];
};

// The formal Auth grant carries both scopes; the Gateway's capture gate bars writes.
export function createManagedDevBetaHandler(
  rawPolicy: unknown,
  publishableKey: string,
  dependencies: BackendDependencies,
  buildBackend?: typeof createDevBackendHandler,
  expectedPrincipal?: Readonly<{ accountId: string; clientId: string }>,
) {
  const consentPolicy = mcpConsentPolicyPinSchema.parse(rawPolicy);
  if (
    consentPolicy.policy.resource !== managedDevBetaResource ||
    !isSupabaseDevPublicKey(publishableKey)
  )
    throw Error("MANAGED_DEV_BETA_CONFIG_NOT_APPROVED");

  return createBetaOAuthHandler({
    issuer: managedDevBetaIssuer,
    resource: managedDevBetaResource,
    key: createRemoteJWKSet(new URL(managedDevBetaIssuer + "/.well-known/jwks.json")),
    publishableKey,
    consentPolicy,
    dependencies,
    buildBackend,
    expectedPrincipal,
    riskBasedWrites: true,
    acceptanceCaptureReady: () => false,
  });
}

// The existing Backend owns the mounted handler factory, Core, and network lifecycle.
export function createManagedDevConfiguredHost(
  rawConfig: string,
  publishableKey: string,
  dependencies: ManagedDependencies,
  buildBackend: typeof createDevBackendHandler,
  consentJavascript: Uint8Array,
  nativeConsent?: ManagedNativeConsent,
): McpIngressHandler {
  const { oneRename, standingWrites: rawStandingWrites, connectionClients, ...browserConfig } = JSON.parse(rawConfig);
  const statusClients = z.strictObject({
    chatgpt: z.uuid().optional(),
    claude: z.uuid().optional(),
  }).refine((v) => !v.chatgpt || v.chatgpt !== v.claude).optional().parse(connectionClients);
  const standing = z.strictObject({ confirmationSecret: z.string().min(32) })
    .optional().parse(rawStandingWrites);
  const persistent = browserConfig.expiresAt === null;
  const config = mcpBetaConsentConfigSchema.parse({
    ...browserConfig,
    expiresAt: persistent ? Number.MAX_SAFE_INTEGER : browserConfig.expiresAt,
    authOrigin: new URL(managedDevBetaIssuer).origin + "/",
    businessAccess: "BETA_READ_WRITE",
    managedNativeOAuth: true,
    publishableKey,
  });
  if (
    nativeConsent &&
    (nativeConsent.version !== "managed-api-v1" ||
      [
        nativeConsent.getOrCreateChallenge,
        nativeConsent.readBinding,
        nativeConsent.decideById,
        nativeConsent.inspectById,
      ].some((member) => typeof member !== "function"))
  )
    throw Error("MANAGED_NATIVE_CONSENT_ADAPTER_INVALID");
  if (
    !config.managedDev ||
    (!config.managedDev.clientId && !config.managedDev.clients) ||
    (!persistent && !config.managedDev.clientId) ||
    !config.consentPolicy ||
    !isSupabaseDevPublicKey(publishableKey) ||
    config.consentPolicy.policy.permissions.length !== betaCapabilities.length ||
    betaCapabilities.some(
      (entry) => !config.consentPolicy!.policy.permissions.includes(entry.capabilityId),
    ) ||
    config.expiresAt <= Date.now() ||
    (config.managedDev.accountId === null && (!persistent || !nativeConsent)) ||
    (persistent ? oneRename !== undefined : config.expiresAt > Date.now() + 1800000) ||
    Boolean(standing) !== config.consentPolicy.policy.version.endsWith(":standing-writes") ||
    (standing && (!persistent || !nativeConsent ||
      dependencies.managedWriteAdmissionVersion !== 2 ||
      !dependencies.managedMcpApprovalConnection ||
      !dependencies.managedTripLifecycleForGrant))
  )
    throw Error("MANAGED_DEV_BETA_CONFIG_NOT_APPROVED");
  const principal = config.managedDev;
  if (principal.clients && statusClients) {
    const registeredPlatform = (clientId: string) => {
      const client = principal.clients?.find((entry) => entry.clientId === clientId);
      return mcpConsentPlatform(client?.redirectUri);
    };
    if ((statusClients.chatgpt && registeredPlatform(statusClients.chatgpt) !== "ChatGPT") ||
        (statusClients.claude && registeredPlatform(statusClients.claude) !== "Claude"))
      throw Error("MANAGED_DEV_MCP_CONNECTION_CLIENT_MISMATCH");
  }
  const rename = createManagedRenameGate(
    oneRename,
    principal,
    config.expiresAt,
    config.consentPolicy,
  );
  const native =
    nativeConsent &&
    managedNativeAuthorization({
      key: createRemoteJWKSet(new URL(managedDevBetaIssuer + "/.well-known/jwks.json")),
      publishableKey,
      dependencies,
      buildBackend,
      principal,
      consent: nativeConsent,
      pin: config.consentPolicy,
      statusClients,
      closesAt: config.expiresAt,
      rename,
      standingWrites: !!standing,
      lifecyclePort: standing ? dependencies.managedTripLifecycleForGrant : undefined,
    });
  const approvalConnection = standing ? dependencies.managedMcpApprovalConnection : undefined;
  const approval = standing && approvalConnection && createMcpOperationApprovalService(
    {
      accountId: config.managedDev.accountId, clientId: config.managedDev.clientId,
      kind: "TRIP_DELETE_STANDING", resource: managedDevBetaResource,
      policyHash: config.consentPolicy.policyHash,
    },
    createMcpOperationApprovalStore(approvalConnection, "MANAGED_L3_TRIP_DELETE"),
    standing.confirmationSecret,
  );
  const operationHandler = approval && native && createMcpOperationApprovalHandler({
    origin: new URL(managedDevBetaResource).origin,
    service: approval,
    authenticate: native.operationApprover,
  });
  const candidate = dependencies.privateAttachmentCandidate;
  const redirect = candidate && (principal.clients
    ? principal.clients.find((c) => c.clientId === candidate.audience.clientId)?.redirectUri
    : principal.clientId === candidate.audience.clientId ? principal.redirectUri : undefined);
  const privateFiles = candidate && mcpConsentPlatform(redirect) === "ChatGPT" &&
    (principal.accountId === null || principal.accountId === candidate.audience.accountId) &&
    (!statusClients?.chatgpt || statusClients.chatgpt === candidate.audience.clientId)
    ? candidate : undefined;
  const handler =
    native &&
    createBetaMcpHandler({
      resource: managedDevBetaResource,
      authorize: native.authorize,
      ...(standing && approvalConnection && privateFiles && {
        fileAudience: privateFiles.audience,
        attachmentTools: privateFiles.tools,
        fileDecision: privateFiles.readDecision,
      }),
      unapproved: native.unapproved,
      discoveryIdentity: native.discoveryIdentity,
      legacyTripRead: true,
      riskBasedWrites: true,
      requireFirstPartyL3: !!standing,
      preserveCompletedWriteReceipt: true,
      evidence: rename?.evidence,
      observeRpc: (observation) => console.info(JSON.stringify({
        event: "mcp_managed_rpc",
        ...observation,
      })),
      acceptanceCaptureReady: standing ? undefined : (event) => rename?.captureReady(event) === true,
      riskAdmission: approvalConnection ? createMcpRiskAdmission(approvalConnection, true) : undefined,
      operationApprovalCapability: "otr.trip.delete",
      operationApproval: approval ? approval.port : undefined,
      oauth: protectedResourceMetadata(managedDevBetaResource, managedDevBetaIssuer, {
        read: ["openid"],
        write: ["openid"],
      }),
    });
  const consent = createMcpConsentPage(config, consentJavascript);
  const origin = new URL(managedDevBetaResource);
  return async (request, onUnavailable) => {
    const url = new URL(request.url);
    if (mcpIngressBodyLimit(url.pathname, request.method, true) === null) return null;
    if (url.host !== origin.host) return new Response(null, { status: 404 });
    if (!handler || !native || Date.now() >= config.expiresAt)
      return new Response(null, {
        status: 503,
        headers: { "Cache-Control": "no-store" },
      });
    const external = new Request(new URL(url.pathname + url.search, origin), request);
    if (url.pathname === "/mcp/file-consent") {
      const port = standing && approvalConnection && privateFiles?.firstParty;
      const bearer = /^Bearer ([^\s,]+)$/i.exec(request.headers.get("authorization") ?? "");
      if (!port || !privateFiles || !bearer || url.search || request.headers.has("origin"))
        return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
      const actor = await native.operationApprover(bearer[1], request.signal, privateFiles.audience.clientId);
      return port(external, actor);
    }
    if (url.pathname === mcpConnectionsPath) return native.connections(external);
    if (operationHandler) {
      const response = await operationHandler(external);
      if (response) return response;
      if (url.pathname === "/mcp/approve" && request.method === "GET")
        return consent(new Request(new URL("/oauth/consent", origin), request));
    }
    if (url.pathname === "/oauth/consent" && request.method === "POST")
      return native.confirmation(external);
    return consent(external) ?? handler(external, onUnavailable);
  };
}

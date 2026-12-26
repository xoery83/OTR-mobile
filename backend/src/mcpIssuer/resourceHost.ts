import { createBetaMcpHandler } from "../../../mcp/beta";
import { protectedResourceMetadata } from "../../../mcp/oauth";
import { createRequestBoundary, readBoundedBytes } from "../../../src/data/api/requestBoundary";
import {
  mcpConnectionProvider,
  mcpConnectionsPath,
  mcpConnectionsSchema,
  type McpConnectionSnapshot,
} from "../../../src/data/auth/mcpConnectionStatus";
import { getBearerToken } from "../app";
import type { createSupabaseMcpIdentity } from "./identity";
import { createMcpIssuerAuthorization } from "./authorization";
import { z } from "zod";

type BetaOptions = Parameters<typeof createBetaMcpHandler>[0];
const revokeRequest = z.strictObject({ provider: mcpConnectionProvider });
type Provider = z.infer<typeof revokeRequest>["provider"];
type PublicChatGptConnection = (input: {
  bearer: string;
  method: "GET" | "POST";
  signal: AbortSignal;
}) => Promise<unknown>;

function combineChatGptStatus(
  local: McpConnectionSnapshot["providers"]["chatgpt"],
  peer: McpConnectionSnapshot["providers"]["chatgpt"],
) {
  if (local === "CONNECTED" || peer === "CONNECTED") return "CONNECTED";
  if (local === "UNKNOWN" || peer === "UNKNOWN" || peer === "UNAVAILABLE") return "UNKNOWN";
  if (local === "REVOKED" || peer === "REVOKED") return "REVOKED";
  if (local === "EXPIRED" || peer === "EXPIRED") return "EXPIRED";
  return peer;
}

export function createMcpIssuerResourceHost(options: {
  issuer: string;
  resource: string;
  authorizer: ReturnType<typeof createMcpIssuerAuthorization>;
  identity: Pick<ReturnType<typeof createSupabaseMcpIdentity>, "bindLogin">;
  readConnections: (
    accountId: string,
    signal: AbortSignal,
  ) => Promise<z.infer<typeof mcpConnectionsSchema>>;
  connectionRevocation?: {
    clients: Readonly<Partial<Record<Provider, string>>>;
    revoke(accountId: string, clientId: string, signal: AbortSignal): Promise<void>;
  };
  publicChatGptConnection?: PublicChatGptConnection;
  privateFiles?: import("../../../mcp/managedAttachmentConsent").ManagedFiles;
  publicCoreAccountReference?: BetaOptions["publicCoreAccountReference"];
  operationApproval: NonNullable<BetaOptions["operationApproval"]>;
  currencyOperationApproval?: BetaOptions["currencyOperationApproval"];
  riskAdmission: NonNullable<BetaOptions["riskAdmission"]>;
  approvalHttp?: (request: Request) => Promise<Response | null>;
  approvalPage?: (request: Request) => Response | null;
  enabled: () => boolean;
}) {
  const { issuer, resource } = options;
  const revocation = options.connectionRevocation;
  const peer = options.publicChatGptConnection;
  const files = options.privateFiles;
  if (files && (issuer !== "https://mcp-issuer-dev.xoery.art" ||
      resource !== "https://api-dev.xoery.art/mcp" ||
      files.audience.clientId !== revocation?.clients.chatgpt || !files.firstParty))
    throw Error("PRIVATE_FILES_CLOSED");
  if (peer && !revocation?.clients.chatgpt)
    throw new Error("Legacy ChatGPT connection is required for public coexistence");
  const revocableProviders = revocation && mcpConnectionProvider.options.filter(
    (provider) => Boolean(revocation.clients[provider]),
  );
  const origin = new URL(resource).origin;
  const connectionsURL = new URL(mcpConnectionsPath, origin).href;
  const oauth = protectedResourceMetadata(resource, issuer, {
    read: ["openid"],
    write: ["openid"],
  });
  const mcp = createBetaMcpHandler({
    resource,
    oauth,
    ...(files && {
      attachmentTools: files.tools,
      fileAudience: files.audience,
      fileDecision: files.readDecision,
    }),
    authorize: options.authorizer,
    observeSuccessfulRead: options.authorizer.observeSuccessfulRead,
    riskBasedWrites: true,
    requireFirstPartyL3: true,
    operationApprovalCapability: "otr.trip.delete",
    operationApproval: options.operationApproval,
    currencyOperationApproval: options.currencyOperationApproval,
    riskAdmission: options.riskAdmission,
    preserveCompletedWriteReceipt: true,
    publicCoreAccountReference: options.publicCoreAccountReference,
  });
  const headers = { "Cache-Control": "private, no-store" };

  return async (request: Request): Promise<Response | null> => {
    const { url } = request;
    const target = new URL(url);
    if (target.origin !== origin) return null;
    const fileConsent = files && url === resource + "/file-consent";
    const approvalApi = target.pathname.startsWith("/mcp/operation-approvals/");
    const approvalUi = target.pathname === "/mcp/approve" || target.pathname === "/oauth/browser/app.js";
    if (!fileConsent && !approvalApi && !approvalUi && url !== oauth.metadataUrl &&
        url !== connectionsURL && url !== resource)
      return null;
    if (!options.enabled()) return new Response(null, { status: 503, headers });

    if (fileConsent && files?.firstParty) {
      if (request.headers.has("origin") || !["GET","POST"].includes(request.method))
        return new Response(null, {status:403,headers});
      // Only a missing or malformed credential is known to precede any
      // decision. A late error must never prompt a credential-based replay.
      let bearer: string;
      try {
        bearer = getBearerToken(request);
      } catch {
        return new Response(null, { status: 401, headers });
      }
      try {
        const account = await options.identity.bindLogin(bearer, request.signal);
        if (!account || account.accountId !== files.audience.accountId)
          return new Response(null,{status:401,headers});
        return await files.firstParty(request, {accountId:account.accountId,clientIds:[files.audience.clientId],loginExpiresAt:account.loginExpiresAt});
      } catch {
        return new Response(null,{status:503,headers});
      }
    }
    if (approvalApi) return options.approvalHttp?.(request) ?? null;
    if (approvalUi) return options.approvalPage?.(request) ?? null;

    const metadata = oauth.handle(request);
    if (metadata) return metadata;
    if (url === resource) return mcp(request, (stage) => {
      console.warn(JSON.stringify({ event: "mcp_issuer_request_unavailable", stage }));
    });

    if (request.method !== "GET" && (request.method !== "POST" || !revocation)) {
      return new Response(null, { status: 405, headers: { ...headers, Allow: revocation ? "GET, POST" : "GET" } });
    }
    let startedRevocation = false;
    try {
      const bearer = getBearerToken(request);
      const account = await options.identity.bindLogin(bearer, request.signal);
      if (!account) return new Response(null, { status: 401, headers });
      const readPublicChatGpt = async (method: "GET" | "POST") => {
        if (!peer || !bearer) throw new Error("MCP_PUBLIC_CONNECTION_UNAVAILABLE");
        const snapshot = mcpConnectionsSchema.parse(await peer({ bearer, method, signal: request.signal }));
        if (snapshot.accountId !== account.accountId) throw new Error("MCP_CONNECTION_ACCOUNT_MISMATCH");
        return snapshot.providers.chatgpt;
      };
      let peerStatus: McpConnectionSnapshot["providers"]["chatgpt"] | undefined;
      if (request.method === "POST" && revocation) {
        if (request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() !== "application/json")
          return new Response(null, { status: 415, headers });
        const boundary = createRequestBoundary(5000, request.signal);
        let input: z.infer<typeof revokeRequest>;
        try {
          const bytes = await readBoundedBytes(request, 1024, boundary);
          input = revokeRequest.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
        } catch {
          return new Response(null, { status: 400, headers });
        } finally {
          boundary.close();
        }
        const clientId = revocation.clients[input.provider];
        if (!clientId) return new Response(null, { status: 400, headers });
        startedRevocation = true;
        if (peer && input.provider === "chatgpt") {
          const [local, formal] = await Promise.allSettled([
            revocation.revoke(account.accountId, clientId, request.signal),
            readPublicChatGpt("POST"),
          ]);
          if (local.status === "rejected" || formal.status === "rejected")
            throw new Error("MCP_CONNECTION_REVOKE_OUTCOME_UNKNOWN");
          peerStatus = formal.value;
        } else {
          await revocation.revoke(account.accountId, clientId, request.signal);
        }
      }
      const [connections, publicStatus] = await Promise.all([
        options.readConnections(account.accountId, request.signal),
        peer ? peerStatus ?? readPublicChatGpt("GET").catch(() => "UNKNOWN" as const) : undefined,
      ]);
      if (connections.accountId !== account.accountId) throw Error("MCP_CONNECTION_ACCOUNT_MISMATCH");
      request.signal.throwIfAborted();
      const reportCapabilities = request.method === "POST" ||
        request.headers.get("x-trip-xo-mcp-connection-capabilities") === "1";
      return Response.json(mcpConnectionsSchema.parse({
        accountId: account.accountId,
        providers: publicStatus ? {
          ...connections.providers,
          chatgpt: combineChatGptStatus(connections.providers.chatgpt, publicStatus),
        } : connections.providers,
        ...(reportCapabilities && revocableProviders && { revocableProviders }),
      }), {
        headers,
      });
    } catch (cause) {
      // A late readback failure may follow a commit and must not trigger an
      // automatic auth retry of the mutation.
      const status =
        !startedRevocation &&
        typeof cause === "object" &&
        cause &&
        "status" in cause &&
        (cause.status === 401 || cause.status === 403)
          ? cause.status
          : 503;
      return new Response(null, { status, headers });
    }
  };
}

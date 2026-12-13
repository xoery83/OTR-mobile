import { createBetaMcpHandler } from "../../../mcp/beta";
import { protectedResourceMetadata } from "../../../mcp/oauth";
import { createRequestBoundary, readBoundedBytes } from "../../../src/data/api/requestBoundary";
import {
  mcpConnectionProvider,
  mcpConnectionsPath,
  mcpConnectionsSchema,
} from "../../../src/data/auth/mcpConnectionStatus";
import { getBearerToken } from "../app";
import type { createSupabaseMcpIdentity } from "./identity";
import { createMcpIssuerAuthorization } from "./authorization";
import { z } from "zod";

type BetaOptions = Parameters<typeof createBetaMcpHandler>[0];
const revokeRequest = z.strictObject({ provider: mcpConnectionProvider });
type Provider = z.infer<typeof revokeRequest>["provider"];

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
    const approvalApi = target.pathname.startsWith("/mcp/operation-approvals/");
    const approvalUi = target.pathname === "/mcp/approve" || target.pathname === "/oauth/browser/app.js";
    if (!approvalApi && !approvalUi && url !== oauth.metadataUrl &&
        url !== connectionsURL && url !== resource)
      return null;
    if (!options.enabled()) return new Response(null, { status: 503, headers });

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
      const account = await options.identity.bindLogin(getBearerToken(request), request.signal);
      if (!account) return new Response(null, { status: 401, headers });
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
        await revocation.revoke(account.accountId, clientId, request.signal);
      }
      const connections = await options.readConnections(account.accountId, request.signal);
      if (connections.accountId !== account.accountId) throw Error("MCP_CONNECTION_ACCOUNT_MISMATCH");
      const reportCapabilities = request.method === "POST" ||
        request.headers.get("x-trip-xo-mcp-connection-capabilities") === "1";
      return Response.json(mcpConnectionsSchema.parse({
        accountId: account.accountId,
        providers: connections.providers,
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

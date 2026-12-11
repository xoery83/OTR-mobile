import { createBetaMcpHandler } from "../../../mcp/beta";
import { protectedResourceMetadata } from "../../../mcp/oauth";
import {
  mcpConnectionsPath,
  type mcpConnectionsSchema,
} from "../../../src/data/auth/mcpConnectionStatus";
import { getBearerToken } from "../app";
import type { createSupabaseMcpIdentity } from "./identity";
import { createMcpIssuerAuthorization } from "./authorization";
import type { z } from "zod";

type BetaOptions = Parameters<typeof createBetaMcpHandler>[0];

export function createMcpIssuerResourceHost(options: {
  issuer: string;
  resource: string;
  authorizer: ReturnType<typeof createMcpIssuerAuthorization>;
  identity: Pick<ReturnType<typeof createSupabaseMcpIdentity>, "bindLogin">;
  readConnections: (
    accountId: string,
    signal: AbortSignal,
  ) => Promise<z.infer<typeof mcpConnectionsSchema>>;
  operationApproval: NonNullable<BetaOptions["operationApproval"]>;
  riskAdmission: NonNullable<BetaOptions["riskAdmission"]>;
  approvalHttp?: (request: Request) => Promise<Response | null>;
  approvalPage?: (request: Request) => Response | null;
  enabled: () => boolean;
}) {
  const { issuer, resource } = options;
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
    riskAdmission: options.riskAdmission,
    preserveCompletedWriteReceipt: true,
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
    if (url === resource) return mcp(request);

    if (request.method !== "GET") {
      return new Response(null, { status: 405, headers: { ...headers, Allow: "GET" } });
    }
    try {
      const account = await options.identity.bindLogin(getBearerToken(request), request.signal);
      if (!account) return new Response(null, { status: 401, headers });
      return Response.json(await options.readConnections(account.accountId, request.signal), {
        headers,
      });
    } catch (cause) {
      const status =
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

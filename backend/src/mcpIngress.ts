import { mcpConnectionsPath } from "../../src/data/auth/mcpConnectionStatus";
import { mcpProviderCallbackPath } from "../../src/data/auth/mcpBrowserProvider";

export type McpAuthorizationStage = "jwt" | "issuer" | "consent" | "binding";
export type McpFailureStage =
  | McpAuthorizationStage
  | "authorize"
  | "challenge"
  | "request_body"
  | "transport";
export type McpIngressHandler = (
  request: Request,
  onUnavailable?: (stage: McpFailureStage) => void,
) => Promise<Response | null>;

const paths = [
  "/mcp",
  "/mcp/approve",
  "/.well-known/oauth-protected-resource/mcp",
  "/oauth/consent",
  "/oauth/consent/config",
  "/oauth/consent/app.js",
];

// Matches the owning MCP parser's 16KiB cap BEFORE Node buffers the body.
export function mcpIngressBodyLimit(path: string, method: string, managedNative = false): number | null {
  if (managedNative && path === "/mcp/file-consent")
    return method === "POST" ? 2048 : method === "GET" ? 0 : null;
  if (managedNative && /^\/mcp\/operation-approvals\/[0-9a-f-]{36}$/.test(path))
    return method === "POST" ? 4096 : 0;
  if (managedNative && (path === mcpProviderCallbackPath || path === mcpConnectionsPath)) return 0;
  if (!paths.includes(path)) return null;
  if (managedNative && path === "/oauth/consent" && method === "POST") return 4096;
  return path === "/mcp" && method === "POST" ? 16384 : 0;
}

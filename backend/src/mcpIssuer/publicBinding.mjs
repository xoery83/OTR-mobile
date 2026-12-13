export const publicMcpIssuer = "https://mcp-auth.xoery.art";
export const publicMcpResource = "https://mcp.xoery.art/mcp";

const publicHosts = new Set([new URL(publicMcpIssuer).hostname, new URL(publicMcpResource).hostname]);
const usesPublicHost = (url) => typeof url === "string" &&
  publicHosts.has(new URL(url).hostname.replace(/\.$/, ""));

export function assertPublicMcpBinding(issuer, resource) {
  if ([issuer, resource].some(usesPublicHost) &&
      (issuer !== publicMcpIssuer || resource !== publicMcpResource))
    throw new TypeError("The public MCP resource and issuer must be configured together");
}

export function assertPublicMcpListenerBinding(candidate, issuerEndpoint, resourceEndpoint) {
  if (![candidate.issuer, candidate.resource, issuerEndpoint?.url, resourceEndpoint?.url].some(usesPublicHost))
    return;
  if (candidate.issuer !== publicMcpIssuer || candidate.resource !== publicMcpResource ||
      issuerEndpoint?.url !== candidate.issuer || resourceEndpoint?.url !== candidate.resource)
    throw new TypeError("The public MCP listeners must match the configured issuer and resource");
}

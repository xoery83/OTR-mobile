export const publicMcpIssuer = "https://mcp-auth.xoery.art";
export const publicMcpResource = "https://mcp.xoery.art/mcp";

const publicHosts = new Set([new URL(publicMcpIssuer).hostname, new URL(publicMcpResource).hostname]);
const usesPublicHost = (url) => typeof url === "string" &&
  publicHosts.has(new URL(url).hostname.replace(/\.$/, ""));

export function isPublicChatGptRegistration(registration, chatGptClientId, scopes) {
  return Boolean(
    chatGptClientId &&
    registration?.client_id === chatGptClientId &&
    registration.token_endpoint_auth_method === "client_secret_basic" &&
    registration.redirect_uris.length === 1 &&
    /^https:\/\/chatgpt\.com\/(?:connector_platform_oauth_redirect|connector\/oauth\/[A-Za-z0-9_-]+)$/.test(registration.redirect_uris[0]) &&
    scopes.length === 2 && scopes.includes("openid") && scopes.includes("offline_access")
  );
}

// Never repair a supplied target, a partial scope request or a silent request.
export function applyChatGptPortalDefaults(params, registration, chatGptClientId, scopes) {
  if (
    !isPublicChatGptRegistration(registration, chatGptClientId, scopes) ||
    params.get("redirect_uri") !== registration.redirect_uris[0] ||
    params.get("response_type") !== "code" ||
    params.get("client_id") !== chatGptClientId ||
    !params.get("state")?.trim() ||
    params.get("code_challenge_method") !== "S256" ||
    !/^[A-Za-z0-9_-]{43}$/.test(params.get("code_challenge") ?? "")
  ) return;

  const allowed = new Set([
    "response_type", "client_id", "redirect_uri", "state",
    "code_challenge_method", "code_challenge", "ui_locales",
  ]);
  for (const key of params.keys()) if (!allowed.delete(key)) return;
  params.set("resource", publicMcpResource);
  params.set("scope", scopes.join(" "));
}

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

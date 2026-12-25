import { Provider, errors } from "oidc-provider";
import { isMcpOidcScopeSet } from "../../../src/data/auth/mcpOAuthConsentContract.ts";
import { isExactMcpResource, permitsMcpTokenResource } from "./resourcePolicy.ts";
import { applyChatGptPortalDefaults, isPublicChatGptRegistration, publicMcpIssuer, publicMcpResource } from "./publicBinding.mjs";

const devAccessTokenMaxSeconds = 300;
const secondsPerDay = 24 * 60 * 60;
export const productionMcpLifetimes = Object.freeze({
  accessTokenSeconds: 15 * 60,
  refreshInactivitySeconds: 30 * secondsPerDay,
  absoluteSeconds: 90 * secondsPerDay,
});

function completePortalForm(ctx) {
  // oidc-provider checks the declared byte count but node:querystring stops
  // at 1,000 pairs. Only infer absence when the entire form fits below that
  // limit, even if every byte were a separator. Other requests need a target.
  const length = ctx.request.length;
  return Number.isInteger(length) && length > 0 && length < 1_000;
}

function boundedTokenExpiry(ctx, token, lifetimeSeconds) {
  const nowSeconds = Math.floor(Date.now() / 1_000);
  const expiresAt = Math.min(
    nowSeconds + lifetimeSeconds,
    Math.floor((ctx?.state.mcpAccessAuthorityExpiresAt ?? 0) / 1_000),
  );
  if (expiresAt <= nowSeconds) throw Error("MCP_ACCESS_AUTHORITY_EXPIRED");
  // The provider samples its clock again when encoding an opaque token.
  token.exp = expiresAt;
  return { expiresAt, lifetime: expiresAt - nowSeconds };
}

function exactHttps(value) {
  const url = new URL(value);
  if (
    url.protocol !== "https:" ||
    url.href !== value ||
    url.username ||
    url.password ||
    url.hash
  ) {
    throw new TypeError("Expected exact HTTPS URI");
  }
  return url;
}

/**
 * The caller owns browser interaction handlers, durable storage, signing keys,
 * and the Auth-owned live identity and business consent lookup. Return null
 * only for authoritative rejection. Propagate outages.
 */
export function createMcpIssuer({
  issuer,
  resource,
  identityScopes,
  publicChatGptClientId,
  adapter,
  clients,
  jwks,
  cookieKeys,
  verifyActiveGrant,
  verifyBrowserAccount,
  connectionLifetimeProfile = "development",
}) {
  if (
    !adapter?.Adapter ||
    typeof adapter.transaction !== "function" ||
    typeof adapter.completeCodeExchange !== "function"
  ) {
    throw new TypeError("Durable OAuth adapter required");
  }
  if (!["development", "production"].includes(connectionLifetimeProfile))
    throw new TypeError("Invalid MCP connection lifetime profile");
  const production = connectionLifetimeProfile === "production";
  const issuerUrl = exactHttps(
    issuer.endsWith("/")
      ? issuer
      : new URL(issuer).origin === issuer
        ? issuer + "/"
        : issuer,
  );
  const resourceUrl = exactHttps(resource);
  if (!Array.isArray(identityScopes) || !isMcpOidcScopeSet(identityScopes.join(" "))) {
    throw new TypeError("Approved identity scopes are required");
  }
  if (issuerUrl.href === resourceUrl.href || issuerUrl.search || resourceUrl.search) {
    throw new TypeError("Issuer and resource require separate canonical URIs");
  }
  const registrations = new Map();
  for (const client of clients) {
    if (
      !client.client_id ||
      registrations.has(client.client_id) ||
      !client.redirect_uris?.length
    ) {
      throw new TypeError("Missing or duplicate OAuth client configuration");
    }
    for (const redirect of client.redirect_uris) exactHttps(redirect);
    const registration = {
      ...client,
      redirect_uris: [...client.redirect_uris],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    };
    registrations.set(client.client_id, registration);
  }
  if (
    !registrations.size ||
    !jwks?.keys?.length ||
    !cookieKeys?.length ||
    typeof verifyActiveGrant !== "function" ||
    typeof verifyBrowserAccount !== "function"
  ) {
    throw new TypeError("OAuth registrations, signing and cookie keys required");
  }

  const publicPortal = production && issuer === publicMcpIssuer && resource === publicMcpResource &&
    isPublicChatGptRegistration(registrations.get(publicChatGptClientId), publicChatGptClientId, identityScopes);

  const provider = new Provider(issuer, {
    adapter: adapter.Adapter,
    jwks,
    cookies: { keys: cookieKeys },
    clients: [...registrations.values()],
    pkce: { required: () => true },
    allowOmittingSingleRegisteredRedirectUri: false,
    ttl: {
      AccessToken(ctx, token) {
        const { expiresAt, lifetime } = boundedTokenExpiry(
          ctx, token, production ? productionMcpLifetimes.accessTokenSeconds : devAccessTokenMaxSeconds,
        );
        ctx.state.mcpAccessTokenExpiresAt = expiresAt * 1_000;
        return lifetime;
      },
      ...(production ? {
        Grant: productionMcpLifetimes.absoluteSeconds,
        RefreshToken(ctx, token) {
          return boundedTokenExpiry(ctx, token, productionMcpLifetimes.refreshInactivitySeconds).lifetime;
        },
      } : {}),
    },
    rotateRefreshToken: true,
    revokeGrantPolicy: () => true,
    features: {
      devInteractions: { enabled: false },
      dPoP: { enabled: false },
      mTLS: { enabled: false },
      userinfo: { enabled: false },
      rpInitiatedLogout: { enabled: false },
      registration: { enabled: false },
      requestObjects: { enabled: false },
      pushedAuthorizationRequests: { enabled: false },
      revocation: {
        enabled: true,
        allowedPolicy: (_ctx, client, token) => client.clientId === token.clientId,
      },
      resourceIndicators: {
        enabled: true,
        defaultResource: () => {
          throw new errors.InvalidTarget();
        },
        useGrantedResource(ctx, source) {
          if (
            ctx.oidc.params.grant_type !== "refresh_token" ||
            !isExactMcpResource(source.resource, resource)
          ) {
            throw new errors.InvalidTarget();
          }
          return true;
        },
        getResourceServerInfo(ctx, indicator, client) {
          const params = ctx.oidc.params;
          const inherits =
            params.grant_type === "refresh_token" && params.resource === undefined;
          if (
            indicator !== resource ||
            !registrations.has(client.clientId) ||
            (!inherits && params.resource !== resource)
          ) {
            throw new errors.InvalidTarget();
          }
          return { scope: "openid", audience: resource, accessTokenFormat: "opaque" };
        },
      },
    },
    scopes: [...identityScopes],
    interactions: { url: (_ctx, interaction) => "/oauth/interaction/" + interaction.uid },
    async loadExistingGrant(ctx) {
      const { client, session, result } = ctx.oidc;
      const clientId = client?.clientId;
      const accountId = session?.accountId;
      const grantId = result?.consent?.grantId ?? session?.grantIdFor(clientId);
      if (!accountId || !registrations.has(clientId) || !grantId) return;
      const grant = await provider.Grant.find(grantId);
      if (
        !grant?.isValid ||
        grant.accountId !== accountId ||
        grant.clientId !== clientId ||
        grant.getResourceScope(resource) !== "openid" ||
        Object.keys(grant.resources ?? {}).length !== 1
      )
        return;
      const live = await verifyActiveGrant(
        { issuer, accountId, clientId, resource, grantId },
        ctx.state.mcpSignal,
      );
      return live?.accountId === accountId && live.expiresAt > Date.now()
        ? grant
        : undefined;
    },
    async findAccount(ctx, accountId, source) {
      if (ctx.oidc.route !== "token") {
        const account = await verifyBrowserAccount(ctx, accountId, ctx.state.mcpSignal);
        return account?.accountId === accountId
          ? { accountId, claims: async () => ({ sub: accountId }) }
          : undefined;
      }
      const clientId = ctx.oidc.client?.clientId;
      const registration = registrations.get(clientId);
      if (!registration || !source?.grantId || source.accountId !== accountId)
        return undefined;

      const grant = await provider.Grant.find(source.grantId);
      if (!grant?.isValid || grant.accountId !== accountId || grant.clientId !== clientId)
        return undefined;

      const params = ctx.oidc.params;
      // oidc-provider has authenticated the client and verified the code and PKCE.
      // Its Params collapses an empty value to undefined, so check the parsed form too.
      if (
        publicPortal && clientId === publicChatGptClientId &&
        params.grant_type === "authorization_code" && params.resource === undefined &&
        /^Basic /i.test(ctx.get("authorization")) && completePortalForm(ctx) &&
        ctx.oidc.body && !Object.hasOwn(ctx.oidc.body, "resource") &&
        source.codeChallengeMethod === "S256" && source.clientId === clientId &&
        params.redirect_uri === registration.redirect_uris[0] &&
        source.redirectUri === params.redirect_uri &&
        isExactMcpResource(source.resource, resource) &&
        grant.getResourceScope(resource) === "openid" && Object.keys(grant.resources ?? {}).length === 1
      ) {
        params.resource = resource;
      }
      if (
        !permitsMcpTokenResource(
          params,
          { resource: source.resource, resources: grant.resources },
          resource,
        )
      ) {
        throw new errors.InvalidTarget();
      }
      if (
        params.grant_type === "authorization_code" &&
        (source.codeChallengeMethod !== "S256" ||
          !registration.redirect_uris.includes(params.redirect_uri) ||
          source.redirectUri !== params.redirect_uri)
      )
        return undefined;

      const live = await verifyActiveGrant(
        {
          issuer,
          accountId,
          clientId,
          resource,
          grantId: source.grantId,
        },
        ctx.state.mcpSignal,
      );
      if (!live || live.accountId !== accountId || live.expiresAt - Date.now() < 1_000)
        return undefined;
      ctx.state.mcpAccessAuthorityExpiresAt = live.expiresAt;
      if (params.grant_type === "authorization_code") {
        ctx.state.mcpCodeExchange = { grantId: source.grantId, accountId, clientId, resource };
      }
      return { accountId, claims: async () => ({ sub: accountId }) };
    },
  });

  provider.use(async (ctx, next) => {
    await next();
    if (ctx.status !== 200 || ctx.oidc?.route !== "discovery") return;
    const metadata = ctx.body;
    if (!metadata?.revocation_endpoint) return;
    // Both endpoints use the provider's client authentication middleware.
    // RFC 8414 otherwise defaults revocation authentication to Basic only.
    metadata.revocation_endpoint_auth_methods_supported =
      metadata.token_endpoint_auth_methods_supported;
    const signingAlgorithms = metadata.token_endpoint_auth_signing_alg_values_supported;
    if (signingAlgorithms) {
      metadata.revocation_endpoint_auth_signing_alg_values_supported = signingAlgorithms;
    }
  });

  provider.use(async (ctx, next) => {
    if (ctx.method !== "GET" || ctx.path !== "/auth") return next();

    const incoming = new URLSearchParams(ctx.querystring);
    const registration = registrations.get(incoming.get("client_id"));
    if (publicPortal) {
      applyChatGptPortalDefaults(incoming, registration, publicChatGptClientId, identityScopes);
    }
    const requested = incoming.get("scope")?.split(" ") ?? [];
    // The provider drops offline_access without a consent prompt. An
    // admitted client that omits prompt still has to obtain formal Consent.
    if (
      !incoming.has("prompt") &&
      incoming.get("response_type") === "code" &&
      incoming.get("resource") === resource &&
      registration?.redirect_uris.includes(incoming.get("redirect_uri")) &&
      requested.includes("offline_access") &&
      requested.length === identityScopes.length &&
      identityScopes.every((scope) => requested.includes(scope))
    ) {
      incoming.set("prompt", "consent");
      ctx.querystring = incoming.toString();
    }

    // A fresh authorization needs its own verified browser identity. The
    // previous protocol Session must not decide consent or trigger provider
    // logout that would revoke another Client's already-issued Grant.
    if (!ctx.req.headers.cookie) return next();

    const sessionName = provider.cookieName("session");
    const cookies = ctx.req.headers.cookie.split(";").map((cookie) => cookie.trim());
    const retained = cookies.filter((cookie) => {
      const name = cookie.split("=", 1)[0];
      return name !== sessionName && name !== sessionName + ".sig";
    });
    if (retained.length === cookies.length) return next();
    ctx.req.headers.cookie = retained.join("; ");
    await next();

    const location = ctx.response.get("Location");
    if (ctx.status === 303 && /^\/oauth\/interaction\/[A-Za-z0-9_-]+$/.test(location)) {
      ctx.cookies.set(sessionName, null, {
        signed: true,
        secure: ctx.secure,
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        overwrite: true,
      });
    }
  });

  provider.use(async (ctx, next) => {
    const controller = new AbortController();
    const disconnected = () => controller.abort();
    ctx.res.once("close", disconnected);
    ctx.state.mcpSignal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]);
    try {
      if (ctx.method !== "POST") return await next();
      await adapter.transaction(async () => {
        await next();
        if (ctx.status >= 500) throw new Error("OAuth request failed");
        if (ctx.status === 200 && ctx.state.mcpCodeExchange)
          await adapter.completeCodeExchange(ctx.state.mcpCodeExchange);
        const accessExpiresAt = ctx.state.mcpAccessTokenExpiresAt;
        if (ctx.status === 200 && accessExpiresAt !== undefined && accessExpiresAt <= Date.now())
          throw Error("MCP_ACCESS_AUTHORITY_EXPIRED");
        ctx.state.mcpSignal.throwIfAborted();
      });
    } catch {
      ctx.status = 503;
      ctx.set("Cache-Control", "no-store");
      ctx.body = { error: "temporarily_unavailable" };
    } finally {
      ctx.res.off("close", disconnected);
      if (
        publicPortal && ctx.path === "/token" && ctx.oidc?.client?.clientId === publicChatGptClientId &&
        ctx.oidc.params?.grant_type === "authorization_code"
      ) {
        const error = ctx.body?.error;
        console.info(JSON.stringify({
          event: "mcp_portal_code_exchange",
          status: ctx.status,
          error: ["invalid_target", "invalid_grant", "invalid_request", "temporarily_unavailable"].includes(error)
            ? error : undefined,
          basic: /^Basic /i.test(ctx.get("authorization")),
          boundedForm: completePortalForm(ctx),
          resourceParsed: Object.hasOwn(ctx.oidc.body ?? {}, "resource"),
          callbackProvided: Object.hasOwn(ctx.oidc.body ?? {}, "redirect_uri"),
        }));
      }
    }
  });
  return provider;
}

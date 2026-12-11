import { createMcpIssuerBrandedBrowser } from "./brandedBrowser.mjs";
import { createMcpIssuerBrowserSession } from "./browserSession.ts";
import { createMcpIssuer } from "./provider.mjs";
import { createMcpIssuerPgAdapter } from "./pgAdapter.ts";
import { createMcpIssuerConsent } from "./consent.ts";
import { createMcpIssuerAuthority } from "./authority.ts";
import { createMcpIssuerBearerVerifier } from "./bearer.mjs";
import { createMcpIssuerAuthorization } from "./authorization.ts";
import { createMcpIssuerResourceHost } from "./resourceHost.ts";
import { createMcpIssuerHttp } from "./issuerHttp.mjs";
import { createMcpIssuerInteraction } from "./interaction.mjs";
import { createMcpIssuerConnectionObservations } from "./connectionObservation.ts";

export function createMcpIssuerCandidate({
  issuer,
  authIssuer,
  pin,
  persistence,
  clients,
  nativeClients,
  signing,
  identity,
  consentStore,
  browserFactory,
  browserUi,
  resourcePorts,
  enabled,
  readiness,
  statusQuery,
}) {
  const resource = pin.policy.resource;
  if (typeof enabled !== "function" || typeof readiness !== "function") {
    throw new TypeError("Candidate enable and readiness controls are required");
  }
  const store = createMcpIssuerPgAdapter({ ...persistence, issuer });
  const browserAssets = browserUi && createMcpIssuerBrandedBrowser(browserUi);
  if (Boolean(browserFactory) === Boolean(browserAssets))
    throw new TypeError("Exactly one OAuth browser configuration is required");
  if (browserUi && authIssuer !== browserUi.authOrigin + "/auth/v1")
    throw new TypeError("Browser Auth origin must match the verified identity issuer");
  const browserOwners = Object.fromEntries(
    clients.map((client) => [
      client.client_id,
      { name: client.client_name ?? "Trip.XO", redirects: client.redirect_uris },
    ]),
  );
  const browser = (
    browserFactory ??
    createMcpIssuerBrowserSession({
      issuer,
      pin,
      identity,
      consent: consentStore,
      clients: browserOwners,
      ...browserAssets,
    })
  ).bindStore(store);
  for (const id of Object.values(nativeClients)) {
    if (!clients.some((client) => client.client_id === id))
      throw new TypeError("Native provider must match an admitted OAuth client");
  }
  async function readGrant(binding, signal, transaction) {
    if (binding.issuer !== issuer || binding.resource !== resource) return null;
    signal.throwIfAborted();
    const row = await store.grantBindings.read(
      binding,
      transaction && ((sql, args) => transaction.query(sql, args)),
    );
    signal.throwIfAborted();
    return row;
  }
  const consent = createMcpIssuerConsent({ issuer, pin, store: consentStore, readGrant });
  const checkAuthority = createMcpIssuerAuthority({
    read: readGrant,
    verifyConsent: consent.verify,
    checkIdentity: identity.check,
  });
  const admittedClientIds = new Set(clients.map((client) => client.client_id));
  const verifyActiveGrant = (binding, signal, transaction) =>
    admittedClientIds.has(binding.clientId)
      ? checkAuthority(binding, signal, transaction)
      : null;
  const provider = createMcpIssuer({
    issuer,
    resource,
    adapter: store,
    clients,
    jwks: signing.jwks,
    cookieKeys: signing.cookieKeys,
    verifyActiveGrant,
    verifyBrowserAccount: browser.verifySession,
  });
  const readback = createMcpIssuerConnectionObservations({
    issuer,
    authIssuer,
    pin,
    clients: nativeClients,
    query: statusQuery,
    accessTokenKey: store.accessTokenKey,
  });
  const authorize = createMcpIssuerAuthorization({
    verify: createMcpIssuerBearerVerifier({
      issuer,
      resource,
      provider,
      verifyActiveGrant,
    }),
    binding: resourcePorts.binding,
    observe: readback.observe,
  });
  const approve = createMcpIssuerInteraction({
    issuer,
    resource,
    provider,
    store,
    readApproval: browser.readApproval,
    verifyBrowserIdentity: browser.verifyIdentity,
    lockInteraction: store.lockInteraction,
  });
  return {
    issuerHttp: createMcpIssuerHttp({
      provider,
      enabled,
      readiness,
      browserAssets,
      browser: browser.attach({ provider, approve }),
    }),
    resourceHttp: createMcpIssuerResourceHost({
      ...resourcePorts,
      issuer,
      resource,
      authorizer: authorize,
      enabled,
      readConnections: readback.readConnections,
    }),
    pruneExpired: store.pruneExpired,
  };
}

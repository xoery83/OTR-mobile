import { createIssuerFileCandidate } from "./fileCandidate.ts";
import { assertPublicMcpBinding, publicMcpResource } from "./publicBinding.mjs";
import {
  createMcpOperationApprovalHandler,
  createMcpOperationApprovalService,
  createMcpOperationApprovalStore,
} from "../mcpOperationApproval.ts";
import { createMcpBetaAccountBinding } from "../mcpBetaAccountBinding.ts";
import {
  bindMcpIssuerExpenseWriter, bindMcpIssuerJourneyCurrencyWriter, bindMcpIssuerPaymentRecordWriter,
} from "./expenseWriter.ts";
import { createTripPgStorage } from "../tripCreatePgStorage.ts";
import { createMcpL3LifecyclePort } from "../mcpL3LifecycleAdmission.ts";
import { createMcpRiskAdmission } from "../mcpRiskAdmission.ts";
import { createMcpIssuerL3Authority } from "./l3Authority.ts";
import { betaCapabilities } from "../../../mcp/beta.ts";
import { mcpConsentPolicyPinSchema } from "../../../src/data/auth/mcpOAuthConsentContract.ts";
import { createMcpIssuerBrandedBrowser } from "./brandedBrowser.mjs";
import { createMcpIssuerBrowserSession } from "./browserSession.ts";
import { createMcpIssuer, productionMcpLifetimes } from "./provider.mjs";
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
  pin: rawPin,
  persistence,
  clients,
  nativeClients,
  publicChatGptConnection,
  signing,
  identity,
  consentStore,
  profileBootstrap,
  browserUi,
  resourcePorts,
  approval,
  selectIssuer,
  selectJourneyCurrencyScope,
  enabled,
  readiness,
  statusQuery,
  connectionLifetimeProfile,
  maxIdentityLifetimeMs,
}) {
  if (typeof enabled !== "function" || typeof readiness !== "function") {
    throw new TypeError("Candidate enable and readiness controls are required");
  }
  if (!browserUi || authIssuer !== browserUi.authOrigin + "/auth/v1")
    throw new TypeError("Candidate browser Auth origin must match the verified identity issuer");
  if (typeof profileBootstrap?.ensure !== "function")
    throw new TypeError("Candidate first-party Account profile bootstrap is required");
  const pin = mcpConsentPolicyPinSchema.parse(rawPin);
  if (connectionLifetimeProfile === "production" && (
    pin.policy.grant_ttl_seconds !== productionMcpLifetimes.absoluteSeconds ||
    maxIdentityLifetimeMs !== productionMcpLifetimes.absoluteSeconds * 1_000
  )) throw new TypeError("Production MCP lifetime requires matching identity and Consent limits");
  const permissions = new Set(pin.policy.permissions);
  if (permissions.size !== betaCapabilities.length ||
      betaCapabilities.some(({ capabilityId }) => !permissions.has(capabilityId)))
    throw new TypeError("Candidate Consent must match the frozen MCP capability registry");
  const resource = pin.policy.resource;
  const isPublicResource = resource === publicMcpResource;
  assertPublicMcpBinding(issuer, resource);
  const journeyCurrency = resourcePorts?.journeyCurrency === true;
  if (journeyCurrency && (
    !isPublicResource ||
    typeof resourcePorts.dependencies?.gateway?.executeCandidateJourneyCurrency !== "function"
  )) throw new TypeError("Journey Currency requires its public issuer and owning recovery Gateway");

  const core = resourcePorts?.dependencies?.coreConnection;
  const publicRead = isPublicResource ? core?.publicMcpRead : undefined;
  if (isPublicResource &&
      (typeof publicRead?.collection !== "function" || typeof publicRead?.itemSnapshot !== "function"))
    throw new TypeError("The public MCP resource requires its scoped Core Reader");
  const browserAssets = createMcpIssuerBrandedBrowser(browserUi);
  const store = createMcpIssuerPgAdapter({ ...persistence, issuer });
  const browserOwners = Object.fromEntries(
    clients.map((client) => [
      client.client_id,
      { name: client.client_name ?? "Trip.XO", redirects: client.redirect_uris },
    ]),
  );
  const browser = createMcpIssuerBrowserSession({
    issuer,
    pin,
    identity,
    consent: consentStore,
    profileBootstrap,
    clients: browserOwners,
    ...browserAssets,
  }).bindStore(store);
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
  if (typeof approval?.connection?.withLease !== "function" || typeof approval.csrfSecret !== "string")
    throw new TypeError("Candidate operation approval connection and secret are required");
  const grantAuthority = {
    issuer,
    authIssuer,
    pin,
    clientIds: [...admittedClientIds],
    readGrant: store.grantBindings.readByConsent,
    readConsent: consentStore.readBinding,
    checkIdentity: identity.check,
  };
  const verifyApproval = createMcpIssuerL3Authority(grantAuthority);
  const privateFiles = resourcePorts?.attachmentConfig === undefined ? undefined :
    createIssuerFileCandidate({
      authority: grantAuthority,
      clientId: nativeClients.chatgpt,
      core: resourcePorts.attachmentCore,
      config: resourcePorts.attachmentConfig,
      state: persistence.pool,
    });
  const approvalService = createMcpOperationApprovalService(
    {
      kind: "TRIP_DELETE_STANDING",
      accountId: null,
      resource,
      policyHash: pin.policyHash,
    },
    createMcpOperationApprovalStore(approval.connection, "MANAGED_L3_TRIP_DELETE", verifyApproval, selectIssuer),
    approval.csrfSecret,
  );
  const currencyApprovalService = journeyCurrency
    ? createMcpOperationApprovalService(
      { kind: "TRIP_CURRENCY_STANDING", accountId: null, resource, policyHash: pin.policyHash },
      createMcpOperationApprovalStore(approval.connection, "MANAGED_L3_TRIP_CURRENCY", verifyApproval, selectJourneyCurrencyScope ?? selectIssuer),
      approval.csrfSecret,
    ) : undefined;
  const resourceOrigin = new URL(resource).origin;
  const approvalHttp = createMcpOperationApprovalHandler({
    origin: resourceOrigin,
    clientName: (clientId) => browserOwners[clientId]?.name ?? "Trip.XO",
    service: approvalService,
    currencyService: currencyApprovalService,
    async authenticate(token, signal) {
      const user = await identity.bindLogin(token, signal);
      return user && {
        accountId: user.accountId,
        sessionId: user.authSessionId,
        clientIds: [...admittedClientIds],
      };
    },
  });
  const verifyActiveGrant = (binding, signal, transaction) =>
    admittedClientIds.has(binding.clientId)
      ? checkAuthority(binding, signal, transaction)
      : null;
  const provider = createMcpIssuer({
    issuer,
    resource,
    identityScopes: pin.identityScopes,
    publicChatGptClientId: isPublicResource ? nativeClients.chatgpt : undefined,
    adapter: store,
    clients,
    jwks: signing.jwks,
    cookieKeys: signing.cookieKeys,
    verifyActiveGrant,
    verifyBrowserAccount: browser.verifySession,
    connectionLifetimeProfile,
  });
  const readback = createMcpIssuerConnectionObservations({
    issuer,
    authIssuer,
    pin,
    clients: nativeClients,
    query: statusQuery,
    accessTokenKey: store.accessTokenKey,
  });
  if (!resourcePorts?.dependencies?.gateway ||
      typeof resourcePorts.metadataConnection?.withLease !== "function" ||
      typeof resourcePorts.tripCreateConnection?.withLease !== "function" ||
      typeof resourcePorts.expenseConnection?.withLease !== "function" ||
      typeof resourcePorts.dependencies.gateway.executeCandidateExpenseCommand !== "function" ||
      typeof resourcePorts.dependencies.gateway.executeCandidatePaymentRecord !== "function" ||
      typeof resourcePorts.dependencies.gateway.executeCandidateExpenseResolution !== "function")
    throw new TypeError("Candidate owning Backend services, Metadata, Trip Create and prepared Expense connections are required");
  const tripCreatePort = {
    ...resourcePorts.dependencies.tripCreatePort,
    ...createTripPgStorage(resourcePorts.tripCreateConnection, {
      managedAdmissionUsesWriterTransaction: true,
    }),
  };
  const authorize = createMcpIssuerAuthorization({
    verify: createMcpIssuerBearerVerifier({
      issuer,
      resource,
      provider,
      verifyActiveGrant,
    }),
    binding: (verify) => createMcpBetaAccountBinding(
      {
        ...resourcePorts.dependencies,
        publicMcpLedgerProjection: isPublicResource,
        ...(publicRead && { coreConnection: { ...core, read: publicRead, publicMcpProjection: true } }),
        tripCreatePort,
        managedWriteAdmissionVersion: 2,
      },
      verify,
      undefined,
      (grant) => createMcpL3LifecyclePort(resourcePorts.metadataConnection, grant, {
        managedAdmissionUsesWriterTransaction: true,
        selectIssuer,
      }),
      undefined,
      undefined,
      true,
      undefined,
      (context) => bindMcpIssuerExpenseWriter(resourcePorts.expenseConnection, context),
      (context) => bindMcpIssuerPaymentRecordWriter(resourcePorts.expenseConnection, context),
      journeyCurrency
        ? (context) => bindMcpIssuerJourneyCurrencyWriter(resourcePorts.expenseConnection, context.consent, context, selectJourneyCurrencyScope)
        : undefined,
    ),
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
  async function journeyCurrencyReady() {
    if (!journeyCurrency) return true;
    const probe = async (lease) => {
      const { rows } = await lease.query(
        `SELECT session_user = 'otr_mcp_operation_approval_gateway'
          AND current_user = session_user
          AND current_setting('otr.mcp_beta.risk_enabled', true) = 'on'
          AND current_setting('otr.mcp_beta.resource', true) = $1
          AND COALESCE(has_function_privilege(p.oid, 'EXECUTE'), false)
          AND p.prosecdef AND pg_get_userbyid(p.proowner) = 'postgres' AS ready
          FROM pg_proc p WHERE p.oid = to_regprocedure(
            'public.mcp_managed_l3_trip_currency_approval(text,uuid,uuid,jsonb,boolean,uuid)'
          )`,
        [resource],
      );
      return rows[0]?.ready === true;
    };
    return approval.connection.withLease(async (lease) => {
      if (!selectJourneyCurrencyScope) return probe(lease);
      await lease.query("BEGIN READ ONLY");
      try {
        await selectJourneyCurrencyScope(lease);
        const ready = await probe(lease);
        await lease.query("COMMIT");
        return ready;
      } catch (error) {
        await lease.query("ROLLBACK").catch(() => lease.retire());
        throw error;
      }
    }, { signal: AbortSignal.timeout(2500) });
  }
  return {
    issuer,
    resource,
    journeyCurrencyReady,
    issuerHttp: createMcpIssuerHttp({
      provider,
      enabled,
      async readiness() {
        await store.checkIssuanceSchema();
        if (!await journeyCurrencyReady()) return false;
        return readiness();
      },
      browserAssets,
      browser: browser.attach({ provider, approve }),
    }),
    resourceHttp: createMcpIssuerResourceHost({
      identity,
      issuer,
      resource,
      authorizer: authorize,
      privateFiles,
      ...(isPublicResource && {
        publicCoreAccountReference: (tripId, readerAccountId, accountId) =>
          store.publicCoreAccountReference(resource, tripId, readerAccountId, accountId),
      }),
      operationApproval: approvalService.port,
      currencyOperationApproval: currencyApprovalService?.port,
      riskAdmission: createMcpRiskAdmission(approval.connection, true, selectIssuer),
      approvalHttp,
      approvalPage: browserAssets.approvalPage(resourceOrigin),
      enabled,
      readConnections: readback.readConnections,
      publicChatGptConnection,
      connectionRevocation: {
        clients: nativeClients,
        revoke: (accountId, clientId, signal) => store.revokeConnection({
          accountId, clientId, resource, policyHash: pin.policyHash,
        }, signal),
      },
    }),
    pruneExpired: store.pruneExpired,
  };
}

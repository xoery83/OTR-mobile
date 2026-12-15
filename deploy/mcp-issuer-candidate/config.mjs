import { isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";

export async function readOwningConfig(api) {
  const filename = process.env.OTR_MCP_ISSUER_OWNING_CONFIG_MODULE;
  if (!filename || !isAbsolute(filename))
    throw new TypeError("Candidate requires the separately mounted owning configuration");

  const module = await import(pathToFileURL(filename).href);
  if (typeof module.default !== "function")
    throw new TypeError("Invalid candidate owning configuration");

  return module.default(api);
}

export default async function createMountedCandidate(api) {
  return assembleMountedCandidate(api, await readOwningConfig(api));
}

export async function assembleMountedCandidate(api, input, sharedDev) {
  const { options, databases, issuerEndpoint, resourceEndpoint, closeBusiness, supabaseGateway, nativeCompanion, managedConsent } =
    input;
  const journeyCurrency = options.resourcePorts?.journeyCurrency === true;
  let scanner;
  let ports;
  let gateway;
  let native;
  let consent;
  let consentStore = options.consentStore;
  let profileBootstrap;
  try {
    const sharedCurrency = journeyCurrency && sharedDev?.publicBeta;
    if (journeyCurrency && !sharedCurrency && (sharedDev || !nativeCompanion))
      throw new TypeError("Journey Currency requires the isolated Native and MCP assembly or the Sydney public Beta");
    if (sharedCurrency && (typeof sharedDev.checkCurrencyRecovery !== "function" ||
        typeof options.selectJourneyCurrencyScope !== "function"))
      throw new TypeError("Sydney public Journey Currency requires the owning Native recovery check and Writer scope");
    if (typeof options.readiness !== "function")
      throw new TypeError("Candidate owning readiness check is required");
    if (!supabaseGateway || (sharedDev
      ? sharedDev.authIssuer !== options.authIssuer
      : supabaseGateway.pin?.approvedIsolatedAuthIssuer !== options.authIssuer))
      throw new TypeError("Candidate identity and data Gateway must share the approved Supabase origin");
    if (nativeCompanion) {
      const origin = new URL(nativeCompanion.endpoint?.url);
      if (origin.protocol !== "https:" || nativeCompanion.endpoint.url !== origin.origin ||
          nativeCompanion.approvedAppApiOrigin !== origin.origin || origin.hostname.endsWith(".") ||
          api.protectedSupabaseHosts(supabaseGateway.pin.protectedSupabaseOrigins).includes(origin.hostname) ||
          [options.issuer, options.authIssuer, resourceEndpoint.url].some((url) => new URL(url).origin === origin.origin))
        throw new TypeError("The Native companion requires its separately approved isolated App API origin");
      if (options.resourcePorts?.dependencies?.coreConnection)
        throw new TypeError("A colocated Native companion owns the candidate Core connection");
      const core = nativeCompanion.corePg;
      const state = databases.state;
      if (core?.host !== state.host || core.port !== (state.port ?? 5432) || core.database !== state.database)
        throw new TypeError("The colocated Core and OAuth roles require the same isolated database endpoint");
    }
    if (sharedDev && (!managedConsent || nativeCompanion))
      throw new TypeError("Shared DEV requires scoped managed Consent and the existing ordinary App backend");
    if (managedConsent) {
      const { database: db, expiresAt } = managedConsent;
      const state = databases.state;
      const { policy, policyHash } = options.pin ?? {};
      if (consentStore || !db || db.host !== state.host || db.port !== (state.port ?? 5432) ||
          db.database !== state.database || !policy || !policyHash ||
          !Number.isSafeInteger(expiresAt) || expiresAt <= Date.now())
        throw new TypeError("Candidate Consent requires the pinned policy and isolated database endpoint");
      const publicBeta = sharedDev?.publicBeta === true;
      const consentRole = publicBeta ? "otr_public_beta_consent_gateway" : "otr_candidate_consent_gateway";
      const consentPolicy = sharedDev
        ? (publicBeta ? "sydney_public_beta_mcp_consent" : "shared_dev_mcp_candidate_consent")
        : "isolated_mcp_consent";
      consent = api.createMcpCandidateConsentPgConnection(db, publicBeta);
      await consent.withLease(async (lease) => {
        await lease.query("BEGIN READ ONLY");
        try {
          const { rows } = await lease.query(
            `SELECT session_user = $2 AND current_user = session_user
                AND c.relowner = 'postgres'::regrole AND c.relrowsecurity
                AND NOT role.rolsuper AND NOT role.rolbypassrls
                AND has_table_privilege(c.oid, 'SELECT')
                AND has_column_privilege(c.oid, 'oauth_session', 'INSERT')
                AND has_column_privilege(c.oid, 'state', 'UPDATE')
                ${publicBeta ? `AND has_column_privilege(c.oid, 'decided_at', 'UPDATE')
                AND has_column_privilege(c.oid, 'revoked_at', 'UPDATE')
                AND has_column_privilege(c.oid, 'consent_expires_at', 'UPDATE')` : ""}
                AND NOT has_table_privilege(c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES')
                AND NOT EXISTS (
                  SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid
                    AND a.attnum > 0 AND NOT a.attisdropped
                    AND a.attname NOT IN ('state','decided_at','revoked_at','consent_expires_at')
                    AND has_column_privilege(c.oid, a.attnum, 'UPDATE')
                )
                ${sharedDev ? `AND NOT EXISTS (
                  SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid
                    AND a.attnum > 0 AND NOT a.attisdropped
                    AND has_column_privilege(c.oid, a.attnum, 'INSERT') IS DISTINCT FROM
                      (a.attname IN ('id','session_key','secret_hash','oauth_session','native_snapshot',
                                     'policy','state','challenge_expires_at','consent_expires_at'))
                )` : ""}
                AS ready
              FROM pg_class c
              JOIN pg_policy p ON p.polrelid = c.oid
              JOIN pg_roles role ON role.oid = current_user::regrole
              WHERE c.oid = to_regclass('public.otr_mcp_managed_consents')
                AND p.polname = $3
                AND p.polcmd = '*' AND p.polpermissive
                AND NOT EXISTS (
                  SELECT 1 FROM pg_policy other
                   WHERE other.polrelid = c.oid AND other.oid <> p.oid
                     ${sharedDev ? `AND EXISTS (
                       SELECT 1 FROM unnest(other.polroles) AS applicable(role_oid)
                        WHERE CASE WHEN role_oid = 0 THEN true
                                   ELSE pg_has_role(role.oid, role_oid, 'MEMBER') END)` : ""}
                )
                AND p.polroles = ARRAY[current_user::regrole::oid]
                AND pg_get_expr(p.polqual, c.oid) = format('((oauth_session ->> %L::text) = %L::text)', 'issuer', $1::text)
                AND pg_get_expr(p.polwithcheck, c.oid) = pg_get_expr(p.polqual, c.oid)`,
            [options.issuer, consentRole, consentPolicy],
          );
          if (rows.length !== 1 || rows[0].ready !== true)
            throw Error("MCP_CANDIDATE_CONSENT_STORE_NOT_READY");
          await lease.query("COMMIT");
        } catch (error) {
          try { await lease.query("ROLLBACK"); } catch { lease.retire(); }
          throw error;
        }
      });

      consentStore = api.createManagedOAuthConsent(consent, () => ({
        policyId: policy.id,
        policyVersion: policy.version,
        policyHash,
        expiresAt,
        grantTtlSeconds: policy.grant_ttl_seconds,
      }), { issuer: options.issuer, ...(publicBeta && { abortQueuedReads: true }) });
    }
    const gatewayConfig = {
      ...supabaseGateway.config,
      executeMcpJourneyCurrency: journeyCurrency,
      recoverMcpJourneyCurrencyFollowup: journeyCurrency && !sharedDev,
      atomicLedgerReview: journeyCurrency && !sharedDev,
      ...(sharedCurrency && { mcpCurrencyRecoveryReady: sharedDev.checkCurrencyRecovery }),
      ...(journeyCurrency && !sharedDev && { onRateDemand: () => scanner?.wake() }),
    };
    gateway = sharedDev
      ? api.createSupabaseMcpSharedDevGateway(gatewayConfig)
      : api.createSupabaseMcpCandidateGateway(gatewayConfig, supabaseGateway.pin);
    if (journeyCurrency) {
      if (!await gateway.tripReadReady()) throw new Error("MCP_CURRENCY_FOLLOWUP_NOT_READY");
      if (sharedCurrency) {
        if (!await sharedDev.checkCurrencyRecovery()) throw new Error("MCP_NATIVE_CURRENCY_RECOVERY_NOT_READY");
      } else {
        scanner = api.createRateDemandScanner(
          () => gateway.acquirePendingRateQuotes(),
          (event) => console.info(JSON.stringify({ level: event.failureClass ? "error" : "info", ...event })),
        );
      }
    }
    const { url, publishableKey } = supabaseGateway.config;
    profileBootstrap = sharedDev
      ? api.createSharedDevMcpAccountProfileBootstrapPort({ url, publishableKey })
      : api.createIsolatedAccountProfileBootstrapPort({ url, publishableKey }, supabaseGateway.pin);
    ports = api.createMcpIssuerDeploymentPorts({
      authIssuer: options.authIssuer,
      publishableKey: options.browserUi?.publishableKey,
      maxIdentityLifetimeMs: databases.maxIdentityLifetimeMs,
      state: databases.state,
      authority: databases.authority,
      ...(sharedDev?.publicBeta && { publicBeta: true }),
    });
    if (sharedDev?.publicBeta && !await ports.readiness())
      throw new Error("MCP_PUBLIC_BETA_STATE_NOT_READY");
    await api.assertMcpIssuerExpenseWriterReady(
      options.resourcePorts?.expenseConnection,
      databases.state.database,
      ports.observesExpenseWriterPlacement,
      journeyCurrency,
      sharedCurrency ? options.selectJourneyCurrencyScope : undefined,
    );
    if (nativeCompanion) {
      native = await api.createMcpIssuerNativeBackend({
        supabase: gatewayConfig,
        pin: { ...supabaseGateway.pin, approvedCoreDatabase: nativeCompanion.approvedCoreDatabase },
        corePg: nativeCompanion.corePg,
        owningPorts: nativeCompanion.owningPorts,
        colocateMcpCore: true,
      });
    }
  } catch (error) {
    await Promise.allSettled([
      Promise.resolve().then(() => ports?.close()),
      Promise.resolve().then(() => closeBusiness?.()),
      Promise.resolve().then(() => native?.close()),
      Promise.resolve().then(() => consent?.close()),
    ]);
    throw error;
  }

  return {
    issuerEndpoint,
    resourceEndpoint,
    nativeEndpoint: native && { ...nativeCompanion.endpoint, handle: native.handle },
    options: {
      ...options,
      maxIdentityLifetimeMs: databases.maxIdentityLifetimeMs,
      consentStore,
      profileBootstrap,
      resourcePorts: {
        ...options.resourcePorts,
        dependencies: {
          ...options.resourcePorts?.dependencies,
          gateway,
          ...(native && { coreConnection: native.mcpCoreConnection }),
        },
      },
      persistence: { ...options.persistence, pool: ports.statePool },
      identity: ports.identity,
      statusQuery: ports.statusQuery,
      async readiness() {
        return (await ports.readiness()) && (await gateway.tripReadReady()) &&
          (!journeyCurrency || !sharedDev?.publicBeta || await sharedDev.checkCurrencyRecovery()) &&
          (await options.readiness());
      },
    },
    startDependencies: () => scanner?.start(),
    async closeDependencies() {
      scanner?.stop();
      await Promise.all([ports.close(), native?.close(), consent?.close(), closeBusiness?.()]);
    },
  };
}

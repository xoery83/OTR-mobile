import { isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";

export default async function createMountedCandidate(api) {
  const filename = process.env.OTR_MCP_ISSUER_OWNING_CONFIG_MODULE;
  if (!filename || !isAbsolute(filename))
    throw new TypeError("Candidate requires the separately mounted owning configuration");

  const module = await import(pathToFileURL(filename).href);
  if (typeof module.default !== "function")
    throw new TypeError("Invalid candidate owning configuration");

  const { options, databases, issuerEndpoint, resourceEndpoint, closeBusiness, supabaseGateway, nativeCompanion } =
    await module.default(api);
  let ports;
  let gateway;
  let native;
  try {
    if (typeof options.readiness !== "function")
      throw new TypeError("Candidate owning readiness check is required");
    if (!supabaseGateway || supabaseGateway.pin?.approvedIsolatedAuthIssuer !== options.authIssuer)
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
    gateway = api.createSupabaseMcpCandidateGateway(supabaseGateway.config, supabaseGateway.pin);
    ports = api.createMcpIssuerDeploymentPorts({
      authIssuer: options.authIssuer,
      publishableKey: options.browserUi?.publishableKey,
      maxIdentityLifetimeMs: databases.maxIdentityLifetimeMs,
      state: databases.state,
      authority: databases.authority,
    });
    await api.assertMcpIssuerExpenseWriterReady(
      options.resourcePorts?.expenseConnection,
      databases.state.database,
      ports.observesExpenseWriterPlacement,
    );
    if (nativeCompanion) {
      native = await api.createMcpIssuerNativeBackend({
        supabase: supabaseGateway.config,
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
    ]);
    throw error;
  }

  return {
    issuerEndpoint,
    resourceEndpoint,
    nativeEndpoint: native && { ...nativeCompanion.endpoint, handle: native.handle },
    options: {
      ...options,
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
        return (await ports.readiness()) && (await gateway.tripReadReady()) && (await options.readiness());
      },
    },
    async closeDependencies() {
      await Promise.all([ports.close(), native?.close(), closeBusiness?.()]);
    },
  };
}

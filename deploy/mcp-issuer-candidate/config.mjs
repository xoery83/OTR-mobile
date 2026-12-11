import { isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";

export default async function createMountedCandidate(api) {
  const filename = process.env.OTR_MCP_ISSUER_OWNING_CONFIG_MODULE;
  if (!filename || !isAbsolute(filename))
    throw new TypeError("Candidate requires the separately mounted owning configuration");

  const module = await import(pathToFileURL(filename).href);
  if (typeof module.default !== "function")
    throw new TypeError("Invalid candidate owning configuration");

  const { options, databases, issuerEndpoint, resourceEndpoint, closeBusiness, supabaseGateway } =
    await module.default(api);
  let ports;
  let gateway;
  try {
    if (typeof options.readiness !== "function")
      throw new TypeError("Candidate owning readiness check is required");
    if (!supabaseGateway || supabaseGateway.pin?.approvedIsolatedAuthIssuer !== options.authIssuer)
      throw new TypeError("Candidate identity and data Gateway must share the approved Supabase origin");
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
  } catch (error) {
    await Promise.allSettled([
      Promise.resolve().then(() => ports?.close()),
      Promise.resolve().then(() => closeBusiness?.()),
    ]);
    throw error;
  }

  return {
    issuerEndpoint,
    resourceEndpoint,
    options: {
      ...options,
      resourcePorts: {
        ...options.resourcePorts,
        dependencies: { ...options.resourcePorts?.dependencies, gateway },
      },
      persistence: { ...options.persistence, pool: ports.statePool },
      identity: ports.identity,
      statusQuery: ports.statusQuery,
      async readiness() {
        return (await ports.readiness()) && (await gateway.tripReadReady()) && (await options.readiness());
      },
    },
    async closeDependencies() {
      await Promise.all([ports.close(), closeBusiness?.()]);
    },
  };
}

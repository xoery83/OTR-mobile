import { isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";

export default async function createMountedCandidate(api) {
  const filename = process.env.OTR_MCP_ISSUER_OWNING_CONFIG_MODULE;
  if (!filename || !isAbsolute(filename))
    throw new TypeError("Candidate requires the separately mounted owning configuration");

  const module = await import(pathToFileURL(filename).href);
  if (typeof module.default !== "function")
    throw new TypeError("Invalid candidate owning configuration");

  const { options, databases, issuerEndpoint, resourceEndpoint, closeBusiness } =
    await module.default(api);
  if (typeof options.readiness !== "function")
    throw new TypeError("Candidate owning readiness check is required");
  const ports = api.createMcpIssuerDeploymentPorts({
    authIssuer: options.authIssuer,
    publishableKey: options.browserUi?.publishableKey,
    maxIdentityLifetimeMs: databases.maxIdentityLifetimeMs,
    state: databases.state,
    authority: databases.authority,
  });

  return {
    issuerEndpoint,
    resourceEndpoint,
    options: {
      ...options,
      persistence: { ...options.persistence, pool: ports.statePool },
      identity: ports.identity,
      statusQuery: ports.statusQuery,
      async readiness() {
        return (await ports.readiness()) && (await options.readiness());
      },
    },
    async closeDependencies() {
      await Promise.all([ports.close(), closeBusiness?.()]);
    },
  };
}

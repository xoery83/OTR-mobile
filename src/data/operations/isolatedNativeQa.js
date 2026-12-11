const isolatedNativeQaVariant = "mcp-isolated-qa";
const isolatedNativeQaBundle = "art.xoery.otr.mcpqa";
const isolatedNativeQaScheme = "tripxo-mcpqa";
const sharedDevHosts = ["tuqigdxrvrerfewsxqgm.supabase.co", "api-dev.xoery.art"];

/** @param {string | undefined} value */
function exactHttpsOrigin(value) {
  const url = new URL(value ?? "");
  if (url.protocol !== "https:" || value !== url.origin)
    throw Error("MCP_ISOLATED_QA_HTTPS_ORIGIN_REQUIRED");
  return url.origin;
}

/**
 * @param {{ authOrigin?: string, apiOrigin?: string, sourceSha?: string, protectedOrigins?: string[] }} approved
 * @param {{ authOrigin?: string, apiOrigin?: string, sourceSha?: string, transport?: string }} runtime
 */
function validateIsolatedNativeQa(approved, runtime) {
  const authOrigin = exactHttpsOrigin(approved.authOrigin);
  const apiOrigin = exactHttpsOrigin(approved.apiOrigin);
  const sourceSha = approved.sourceSha;
  if (!Array.isArray(approved.protectedOrigins) || approved.protectedOrigins.length === 0)
    throw Error("MCP_ISOLATED_QA_PROTECTED_ORIGINS_REQUIRED");
  const protectedOrigins = approved.protectedOrigins.map(exactHttpsOrigin);
  const hostname = (/** @type {string} */ origin) => new URL(origin).hostname.replace(/\.$/, "");
  const deniedHosts = new Set([...sharedDevHosts, ...protectedOrigins.map(hostname)]);
  if (
    deniedHosts.has(hostname(authOrigin)) ||
    deniedHosts.has(hostname(apiOrigin)) ||
    hostname(authOrigin) === hostname(apiOrigin) ||
    authOrigin !== runtime.authOrigin ||
    apiOrigin !== runtime.apiOrigin ||
    !sourceSha ||
    !/^[0-9a-f]{40}$/.test(sourceSha) ||
    sourceSha !== runtime.sourceSha ||
    runtime.transport !== "dev"
  )
    throw Error("MCP_ISOLATED_QA_CONFIGURATION_MISMATCH");
  return { authOrigin, apiOrigin, sourceSha, protectedOrigins };
}

/** @param {string | undefined} value */
function requireIsolatedNativeQaPublicKey(value) {
  if (!value || !/^sb_publishable_[A-Za-z0-9_-]{16,}$/.test(value))
    throw Error("MCP_ISOLATED_QA_PUBLIC_KEY_REQUIRED");
  return value;
}

function readIsolatedNativeQa() {
  const marker = process.env.EXPO_PUBLIC_OTR_MCP_ISOLATED_QA;
  if (marker === undefined) return undefined;
  // Read the embedded profile only in the isolated binary. Headless callers use the ordinary path.
  const { default: Constants } = require("expo-constants");
  const { Platform } = require("react-native");
  const app = Constants.expoConfig;
  if (
    marker !== "1" ||
    Platform.OS !== "ios" ||
    app?.ios?.bundleIdentifier !== isolatedNativeQaBundle ||
    app.scheme !== isolatedNativeQaScheme ||
    app.updates?.enabled !== false ||
    !app.extra?.isolatedNativeQa
  )
    throw Error("MCP_ISOLATED_QA_BUILD_REQUIRED");

  return validateIsolatedNativeQa(app.extra.isolatedNativeQa, {
    authOrigin: process.env.EXPO_PUBLIC_OTR_DEV_SUPABASE_URL,
    apiOrigin: process.env.EXPO_PUBLIC_OTR_API_BASE_URL,
    sourceSha: app.ios.infoPlist?.OTRBuildCommit,
    transport: process.env.EXPO_PUBLIC_OTR_SYNC_TRANSPORT,
  });
}

module.exports = {
  isolatedNativeQaVariant,
  isolatedNativeQaBundle,
  isolatedNativeQaScheme,
  validateIsolatedNativeQa,
  requireIsolatedNativeQaPublicKey,
  readIsolatedNativeQa,
};

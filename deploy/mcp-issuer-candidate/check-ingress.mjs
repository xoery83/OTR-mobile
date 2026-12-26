import { Buffer } from "node:buffer";
import { createPublicKey } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const sharedDevHosts = ["api-dev.xoery.art", "tuqigdxrvrerfewsxqgm.supabase.co"];
const privateJwkMembers = ["d", "k", "p", "q", "dp", "dq", "qi", "oth"];

function exactHttps(value, path = "") {
  const url = new URL(value);
  if (url.protocol !== "https:" || value !== url.origin + path || url.username || url.password)
    throw Error("Use exact HTTPS origins and the exact /mcp Resource URI.");
  return url;
}

function preflightTargets(config) {
  const issuer = exactHttps(config.issuer);
  const resource = exactHttps(config.resource, "/mcp");
  const appApi = exactHttps(config.appApi);
  const hostname = (url) => url.hostname.replace(/\.$/, "");
  if (!Array.isArray(config.protectedOrigins) || config.protectedOrigins.length === 0)
    throw Error("Set the reviewed protected origin list before probing ingress.");
  const protectedHosts = new Set([...sharedDevHosts, ...config.protectedOrigins.map((origin) => hostname(exactHttps(origin)))]);
  if ([issuer, resource, appApi].some((url) => protectedHosts.has(hostname(url))))
    throw Error("A target is on the protected origin list.");
  if (issuer.origin === resource.origin || issuer.origin === appApi.origin)
    throw Error("The candidate Issuer requires a separate HTTPS origin.");
  return {
    issuer: issuer.origin,
    resource: resource.href,
    appReader: appApi.origin + "/mcp/connections",
    resourceReader: resource.origin + "/mcp/connections",
    protectedMetadata: resource.origin + "/.well-known/oauth-protected-resource/mcp",
  };
}

async function boundedJson(response) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response.body ?? []) {
    bytes += chunk.byteLength;
    if (bytes > 65536) throw Error("Metadata response exceeded 64 KiB.");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

export async function checkCandidateIngress(config, mode, send = fetch) {
  if (config.privateFileConsent !== undefined)
    throw Error("Private attachment probes require Shared DEV.");
  return checkBoundIngress(preflightTargets(config), mode, send);
}

export async function checkSharedDevIngress(config, mode, send = fetch) {
  const issuer = exactHttps(config.issuer);
  const resource = exactHttps(config.resource, "/mcp");
  const appApi = exactHttps(config.appApi);
  if (appApi.origin !== "https://api-dev.xoery.art" ||
      issuer.hostname === appApi.hostname || issuer.origin === resource.origin ||
      [issuer.hostname, resource.hostname].includes("tuqigdxrvrerfewsxqgm.supabase.co") ||
      [issuer, resource].some((url) => url.hostname.endsWith(".")) ||
      !Array.isArray(config.protectedOrigins) || config.protectedOrigins.length === 0)
    throw Error("Shared DEV ingress requires the exact approved issuer, resource and App API.");
  const protectedHosts = new Set(config.protectedOrigins.map((origin) => exactHttps(origin).hostname.replace(/\.$/, "")));
  if ([issuer, resource].some((url) => protectedHosts.has(url.hostname)))
    throw Error("A Shared DEV ingress target is on the protected origin list.");
  if (config.privateFileConsent !== undefined &&
      (config.privateFileConsent !== true || issuer.origin !== "https://mcp-issuer-dev.xoery.art" ||
       resource.href !== "https://api-dev.xoery.art/mcp"))
    throw Error("Private attachment probes require the exact Sydney Shared DEV target.");
  return checkBoundIngress({
    privateFileConsent: config.privateFileConsent,
    issuer: issuer.origin,
    resource: resource.href,
    appReader: appApi.origin + "/mcp/connections",
    resourceReader: resource.origin + "/mcp/connections",
    protectedMetadata: resource.origin + "/.well-known/oauth-protected-resource/mcp",
  }, mode, send);
}

async function checkBoundIngress({ issuer, resource, appReader, resourceReader, protectedMetadata, privateFileConsent }, mode, send) {
  if (mode !== "disabled" && mode !== "enabled")
    throw Error("Choose either the disabled or enabled check.");
  const checks = [];
  async function check(label, url, expected, inspect, method = "GET", post = { provider: "claude" }) {
    let response;
    try {
      response = await send(url, {
        method,
        ...(method === "POST" ? {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(post),
        } : {}),
        redirect: "error",
        credentials: "omit",
        signal: AbortSignal.timeout(10000),
      });
      if (response.status !== expected)
        throw Error("Unexpected HTTP status " + response.status + ".");
      try {
        if (inspect && !(await inspect(response))) throw Error("Invalid contract response.");
      } catch {
        throw Error("Invalid contract response.");
      }
    } catch (error) {
      const detail = response ? error.message : "HTTPS request failed.";
      throw Error(label + ": " + detail);
    } finally {
      if (response?.body && !response.body.locked) {
        void response.body.cancel().catch(() => {});
      }
    }
    checks.push(label);
  }

  const noStore = (response) => /(?:^|,)\s*no-store\s*(?:,|$)/i.test(response.headers.get("Cache-Control") ?? "");
  const closedResponse = async (response) => {
    if (!noStore(response)) return false;
    if (!response.body) return true;
    const reader = response.body.getReader();
    try {
      return (await reader.read()).done;
    } finally {
      reader.releaseLock();
    }
  };
  const discovery = issuer + "/.well-known/oauth-authorization-server";
  const jwks = issuer + "/jwks";
  async function checkReaders(status) {
    if (privateFileConsent) {
      const endpoint = resource + "/file-consent";
      await check("private_file_read_authentication", endpoint, status, closedResponse);
      await check("private_file_decision_authentication", endpoint, status, closedResponse, "POST", {});
    }
    await check("resource_native_reader", resourceReader, status, closedResponse);
    await check("resource_native_revoke_authentication", resourceReader, status, closedResponse, "POST");
    if (appReader !== resourceReader) {
      await check("app_native_reader", appReader, status, closedResponse);
      await check("app_native_revoke_authentication", appReader, status, closedResponse, "POST");
    }
  }
  if (mode === "disabled") {
    await check("issuer_health", issuer + "/healthz", 503, closedResponse);
    await check("issuer_discovery", discovery, 503, closedResponse);
    await check("protected_resource_metadata", protectedMetadata, 503, closedResponse);
    await check("resource", resource, 503, closedResponse);
    await checkReaders(503);
    return { mode, checks };
  }

  await check("issuer_health", issuer + "/healthz", 204, noStore);
  await check("issuer_discovery", discovery, 200, async (response) => {
    const meta = await boundedJson(response);
    return meta.issuer === issuer &&
      meta.authorization_endpoint === issuer + "/auth" &&
      meta.token_endpoint === issuer + "/token" &&
      meta.revocation_endpoint === issuer + "/token/revocation" &&
      meta.jwks_uri === jwks &&
      meta.authorization_response_iss_parameter_supported === true &&
      !Object.hasOwn(meta, "registration_endpoint") &&
      Array.isArray(meta.grant_types_supported) &&
      ["authorization_code", "refresh_token"].every((grant) => meta.grant_types_supported.includes(grant)) &&
      Array.isArray(meta.code_challenge_methods_supported) && meta.code_challenge_methods_supported.includes("S256") &&
      Array.isArray(meta.scopes_supported) && meta.scopes_supported.includes("offline_access");
  });
  await check("public_jwks", jwks, 200, async (response) => {
    const { keys } = await boundedJson(response);
    return Array.isArray(keys) && keys.length > 0 && keys.every((key) =>
      key && typeof key.kty === "string" && key.kty !== "oct" &&
      typeof key.kid === "string" && key.kid.length > 0 &&
      privateJwkMembers.every((field) => !Object.hasOwn(key, field)) &&
      createPublicKey({ key, format: "jwk" }).type === "public");
  });
  await check("protected_resource_metadata", protectedMetadata, 200, async (response) => {
    const meta = await boundedJson(response);
    return noStore(response) && meta.resource === resource &&
      Array.isArray(meta.authorization_servers) && meta.authorization_servers.length === 1 &&
      meta.authorization_servers[0] === issuer &&
      Array.isArray(meta.scopes_supported) && meta.scopes_supported.length === 1 && meta.scopes_supported[0] === "openid" &&
      Array.isArray(meta.bearer_methods_supported) && meta.bearer_methods_supported.includes("header");
  });
  await check("resource_authentication", resource, 401, (response) => {
    const header = response.headers.get("WWW-Authenticate") ?? "";
    const advertised = /(?:^Bearer\s+|,\s*)resource_metadata="([^"]+)"/i.exec(header);
    return /^Bearer\s+/i.test(header) && advertised?.[1] === protectedMetadata &&
      /,\s*scope="openid"(?:,|$)/i.test(header) && noStore(response);
  });
  await checkReaders(401);
  return { mode, checks };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0") throw Error("TLS verification must be enabled.");
    const [, , ...args] = process.argv;
    const sharedDev = args[0] === "--shared-dev";
    const [mode, path] = sharedDev ? args.slice(1) : args;
    if (args.length !== (sharedDev ? 3 : 2))
      throw Error("Usage: node check-ingress.mjs [--shared-dev] disabled|enabled approved-endpoints.json");
    const config = await readFile(path, "utf8").then(JSON.parse).catch(() => {
      throw Error("Could not read the approved endpoint configuration.");
    });
    const check = sharedDev ? checkSharedDevIngress : checkCandidateIngress;
    console.log(JSON.stringify(await check(config, mode)));
  } catch (error) {
    console.error(error.code === "ERR_INVALID_URL" ? "An approved endpoint URL is invalid." : error.message);
    process.exitCode = 1;
  }
}

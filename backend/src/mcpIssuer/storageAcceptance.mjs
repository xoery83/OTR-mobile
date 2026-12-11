import { randomBytes, randomUUID } from "node:crypto";

const bucket = "otr-mcp-storage-acceptance";
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const bearer = /^\S{1,8192}$/;

function requireCondition(condition, label) {
  if (!condition) throw new Error("STORAGE_ACCEPTANCE_" + label);
}

function checkLocalOrigin(value) {
  const origin = new URL(value);
  requireCondition(
    origin.hostname === "127.0.0.1" &&
      ["http:", "https:"].includes(origin.protocol) &&
      origin.port &&
      origin.href === origin.origin + "/" &&
      !origin.username &&
      !origin.password,
    "LOOPBACK_REQUIRED",
  );
  return origin.origin;
}

/**
 * Run after local Auth and the candidate issue real credentials against the same
 * disposable database. Storage uploads only under a randomized synthetic path.
 * Return status-only evidence. Never write or print the credentials.
 */
export async function assertStorageCredentialIsolation({
  origin,
  owner,
  other,
  mcp,
  fetchResponse = fetch,
}) {
  const base = checkLocalOrigin(origin);
  requireCondition(
    uuid.test(owner.accountId) &&
      uuid.test(other.accountId) &&
      owner.accountId !== other.accountId,
    "DISTINCT_ACCOUNTS_REQUIRED",
  );
  const credentialEntries = [
    ["owner", owner.accessToken],
    ["nonowner", other.accessToken],
    ["mcp_access", mcp.accessToken],
    ["mcp_refresh", mcp.refreshToken],
    ["mcp_id", mcp.idToken],
  ];
  const secrets = credentialEntries.map(([, value]) => value);
  requireCondition(
    secrets.every((value) => typeof value === "string" && bearer.test(value)) &&
      new Set(secrets).size === secrets.length,
    "DISTINCT_CREDENTIALS_REQUIRED",
  );

  const request = (path, { token, method = "GET", body }) => {
    const headers = new Headers();
    if (token) headers.set("Authorization", "Bearer " + token);
    if (body !== undefined) headers.set("Content-Type", "text/plain");
    return fetchResponse(base + path, {
      headers,
      method,
      body,
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
  };
  const parentPath = "/" + bucket + "/" + owner.accountId + "/" + randomUUID();
  const upload = (part, token, body) =>
    request("/object" + parentPath + "/" + part, { token, body, method: "POST" });
  const download = (part, token) =>
    request("/object/authenticated" + parentPath + "/" + part, { token });
  const labels = new Set(["AccessDenied", "InvalidJWT", "InvalidSignature", "NoSuchKey"]);
  const result = [];

  async function denied(label, response, reasons) {
    const payload = await response.json().catch(() => null);
    const code = payload?.code;
    // The pinned Storage version can expose some Storage errors as HTTP 400
    // while preserving its documented application code and internal status.
    requireCondition(
      [400, 401, 403, 404].includes(response.status) &&
        labels.has(code) &&
        reasons.includes(code) &&
        ["401", "403", "404"].includes(String(payload?.statusCode)),
      label,
    );
    result.push({ label, http: response.status, storageCode: code });
  }

  const original = randomBytes(24).toString("hex");
  const created = await upload("owned", owner.accessToken, original);
  requireCondition(created.ok, "OWNER_CREATE");
  await created.body?.cancel();
  result.push({ label: "owner_create", http: created.status });
  const readOriginal = async () => {
    const read = await download("owned", owner.accessToken);
    requireCondition(read.ok && (await read.text()) === original, "OWNER_READBACK");
    return read.status;
  };
  result.push({ label: "owner_readback", http: await readOriginal() });

  // The real Auth session for a second Account must hit RLS and see no object.
  await denied(
    "nonowner_rls_read",
    await download("owned", other.accessToken),
    ["NoSuchKey", "AccessDenied"],
  );
  await denied(
    "nonowner_rls_create",
    await upload("nonowner_attempt", other.accessToken, original),
    ["AccessDenied"],
  );
  const absent = ["nonowner_attempt"];
  const mcpDenials = ["AccessDenied", "InvalidJWT", "InvalidSignature"];
  for (const [label, token] of credentialEntries.slice(2)) {
    await denied(label + "_read", await download("owned", token), mcpDenials);
    await denied(label + "_create", await upload(label, token, original), mcpDenials);
    absent.push(label);
  }

  // Recheck with valid owner authorization so 400 alone cannot be mistaken
  // for an effective denial after an object write already happened.
  for (const part of absent) {
    await denied(
      part + "_no_object",
      await download(part, owner.accessToken),
      ["NoSuchKey"],
    );
  }
  result.push({ label: "owner_unchanged", http: await readOriginal() });
  return result;
}

import { decodeJwt, errors, jwtVerify, type JWTVerifyGetKey } from "jose";
import { z } from "zod";
import {
  classifySupabaseAuthAccount,
  isNormalAccount,
} from "../authAccountQualification";
import {
  createRequestBoundary,
  readBoundedJson,
} from "../../../src/data/api/requestBoundary";

const millis = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const continuityStatus = z.enum(["ACTIVE", "DISABLED", "REVOKED", "EXPIRED", "UNKNOWN"]);
const bindingSchema = z.strictObject({
  authIssuer: z.url(),
  accountId: z.uuid(),
  accountLabel: z.email().max(254).optional(),
  authSessionId: z.uuid(),
  authenticatedAt: millis,
  loginExpiresAt: millis,
  expiresAt: millis,
});
const firstParty = z.object({
  sub: z.uuid(),
  session_id: z.uuid(),
  role: z.literal("authenticated"),
  aud: z.union([z.literal("authenticated"), z.tuple([z.literal("authenticated")])]),
  is_anonymous: z.literal(false),
  iat: millis,
  exp: millis,
  client_id: z.undefined().optional(),
  scope: z.undefined().optional(),
  otr_scopes: z.undefined().optional(),
});
const userSchema = z.object({
  id: z.uuid(),
  is_anonymous: z.boolean(),
  email: z.unknown().optional(),
  deleted_at: z.iso.datetime({ offset: true }).nullish(),
  banned_until: z.iso.datetime({ offset: true }).nullish(),
});

export type McpIssuerIdentityBinding = Readonly<z.infer<typeof bindingSchema>>;
export type McpIssuerIdentityStatus = z.infer<typeof continuityStatus>;
export type McpIssuerContinuityRead = (
  binding: Pick<McpIssuerIdentityBinding, "authIssuer" | "accountId" | "authSessionId">,
  signal: AbortSignal,
) => Promise<McpIssuerIdentityStatus>;

export class McpIssuerIdentityUnavailable extends Error {
  constructor() {
    super("MCP_ISSUER_IDENTITY_UNAVAILABLE");
    this.name = "McpIssuerIdentityUnavailable";
  }
}

function rejectedJwt(error: unknown) {
  return (
    error instanceof errors.JWTExpired ||
    error instanceof errors.JWTClaimValidationFailed ||
    error instanceof errors.JOSEAlgNotAllowed ||
    error instanceof errors.JWTInvalid ||
    error instanceof errors.JWSInvalid ||
    error instanceof errors.JWSSignatureVerificationFailed
  );
}

export function createSupabaseMcpIdentity(options: {
  issuer: string;
  key: JWTVerifyGetKey;
  publishableKey: string;
  maxLifetimeMs: number;
  readContinuity: McpIssuerContinuityRead;
  request?: typeof fetch;
  now?: () => number;
}) {
  const issuer = new URL(options.issuer);
  const maxLifetimeMs = millis.parse(options.maxLifetimeMs);
  if (
    issuer.protocol !== "https:" ||
    issuer.href !== options.issuer ||
    issuer.username ||
    issuer.password ||
    issuer.search ||
    issuer.hash ||
    issuer.pathname !== "/auth/v1" ||
    !options.publishableKey.startsWith("sb_publishable_")
  )
    throw new TypeError("Exact HTTPS Supabase Auth issuer and publishable key required");

  const now = options.now ?? Date.now;
  const request = options.request ?? fetch;
  const userEndpoint = new URL(issuer.href + "/user");

  async function check(
    value: McpIssuerIdentityBinding,
    signal: AbortSignal,
  ): Promise<McpIssuerIdentityStatus> {
    signal.throwIfAborted();
    const parsed = bindingSchema.safeParse(value);
    if (!parsed.success) return "UNKNOWN";
    const binding = parsed.data;
    const current = now();
    if (
      binding.authIssuer !== issuer.href ||
      binding.authenticatedAt > current ||
      binding.loginExpiresAt <= binding.authenticatedAt ||
      binding.expiresAt <= binding.authenticatedAt ||
      binding.expiresAt - binding.authenticatedAt > maxLifetimeMs
    )
      return "UNKNOWN";
    if (binding.expiresAt <= current) return "EXPIRED";

    const boundary = createRequestBoundary(5000, signal);
    try {
      const status = await boundary.run(() =>
        options.readContinuity(
          {
            authIssuer: binding.authIssuer,
            accountId: binding.accountId,
            authSessionId: binding.authSessionId,
          },
          boundary.signal,
        ),
      );
      if (binding.expiresAt <= now()) return "EXPIRED";
      return continuityStatus.safeParse(status).data ?? "UNKNOWN";
    } catch {
      signal.throwIfAborted();
      return "UNKNOWN";
    } finally {
      boundary.close();
    }
  }

  async function bindLogin(
    token: string,
    signal: AbortSignal,
  ): Promise<McpIssuerIdentityBinding | null> {
    signal.throwIfAborted();
    if (
      token.length > 8192 ||
      !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)
    )
      return null;

    // Reject foreign issuers before key selection. Only verified claims can bind a login.
    try {
      if (decodeJwt(token).iss !== issuer.href) return null;
    } catch {
      return null;
    }

    const boundary = createRequestBoundary(5000, signal);
    try {
      const signed = await boundary.run(() =>
        jwtVerify(token, options.key, {
          issuer: issuer.href,
          audience: "authenticated",
          algorithms: ["ES256", "RS256"],
          requiredClaims: ["iat", "exp", "sub", "session_id"],
          currentDate: new Date(now()),
        }),
      );
      const parsed = firstParty.safeParse(signed.payload);
      if (
        signed.protectedHeader.typ !== "JWT" ||
        !parsed.success ||
        parsed.data.iat > now() / 1000
      )
        return null;
      const loginExpiresAt = parsed.data.exp * 1000;
      if (!millis.safeParse(loginExpiresAt).success || loginExpiresAt <= now())
        return null;

      const response = await boundary.run(() =>
        request(userEndpoint, {
          method: "GET",
          headers: { apikey: options.publishableKey, authorization: "Bearer " + token },
          redirect: "error",
          signal: boundary.signal,
        }),
      );
      if ([401, 403].includes(response.status)) {
        void response.body?.cancel().catch(() => undefined);
        return null;
      }
      if (!response.ok) {
        void response.body?.cancel().catch(() => undefined);
        throw new McpIssuerIdentityUnavailable();
      }

      const user = userSchema.parse(await readBoundedJson(response, 65536, boundary));
      const account = classifySupabaseAuthAccount(user);
      if (
        !account ||
        !isNormalAccount(account) ||
        account.id !== parsed.data.sub ||
        user.deleted_at ||
        (user.banned_until && Date.parse(user.banned_until) > now())
      )
        return null;

      const authenticatedAt = now();
      if (loginExpiresAt <= authenticatedAt) return null;
      const binding = Object.freeze(
        bindingSchema.parse({
          authIssuer: issuer.href,
          accountId: account.id,
          accountLabel: z.email().max(254).safeParse(user.email).data,
          authSessionId: parsed.data.session_id,
          authenticatedAt,
          loginExpiresAt,
          expiresAt: authenticatedAt + maxLifetimeMs,
        }),
      );
      const status = await check(binding, boundary.signal);
      if (status === "UNKNOWN") throw new McpIssuerIdentityUnavailable();
      return status === "ACTIVE" && loginExpiresAt > now() ? binding : null;
    } catch (error) {
      signal.throwIfAborted();
      if (rejectedJwt(error)) return null;
      throw new McpIssuerIdentityUnavailable();
    } finally {
      boundary.close();
    }
  }

  return Object.freeze({ bindLogin, check });
}

export function createMcpIssuerContinuityRead(options: {
  authIssuer: string;
  query(
    sql: string,
    parameters: readonly string[],
    signal: AbortSignal,
  ): Promise<{ rows: unknown[] }>;
}): McpIssuerContinuityRead {
  const rowSchema = z.strictObject({ status: continuityStatus });
  return async ({ authIssuer, accountId, authSessionId }, signal) => {
    signal.throwIfAborted();
    if (
      authIssuer !== options.authIssuer ||
      !bindingSchema.shape.accountId.safeParse(accountId).success ||
      !bindingSchema.shape.authSessionId.safeParse(authSessionId).success
    )
      return "UNKNOWN";
    const result = await options.query(
      "SELECT mcp_oauth_state.mcp_issuer_identity_is_current($1::uuid, $2::uuid) AS status",
      [accountId, authSessionId],
      signal,
    );
    signal.throwIfAborted();
    return result.rows.length === 1
      ? (rowSchema.safeParse(result.rows[0]).data?.status ?? "UNKNOWN")
      : "UNKNOWN";
  };
}

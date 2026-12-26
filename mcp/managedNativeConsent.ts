import { mcpConnectionsPath, mcpConnectionsSchema } from "../src/data/auth/mcpConnectionStatus";
import { jwtVerify } from "jose";
import { z } from "zod";
import { authenticateNormalAccount } from "../backend/src/app";
import {
  classifySupabaseAuthAccount,
  isNormalAccount,
} from "../backend/src/authAccountQualification";
import { createMcpBetaAccountBinding } from "../backend/src/mcpBetaAccountBinding";
import type { ManagedConsentQuery } from "../backend/src/managedWriteAdmission";
import type { McpAuthorizationStage } from "../backend/src/mcpIngress";
import { createRequestBoundary, readBoundedJson } from "../src/data/api/requestBoundary";
import { isMcpOidcScopeSet, type McpConsentPolicyPin } from "../src/data/auth/mcpOAuthConsentContract";
import {
  managedDevBetaIssuer as issuer,
  managedDevBetaResource as resource,
} from "./betaOAuth";
import { isOAuthCredentialRejection, OAuthDependencyUnavailable, type OAuthGrant, type OAuthOptions } from "./oauth";
import type { ManagedRenameGate } from "./managedRename";

type Session = {
  issuer: typeof issuer;
  accountId: string;
  clientId: string;
  sessionId: string;
  expiresAt: number;
};
type FirstParty = Readonly<{ accountId: string; kind: "FIRST_PARTY" }>;
export type ManagedNativeConsent = {
  version: "managed-api-v1";
  isConnectionCurrent?(
    accountId: string, clientId: string, grantedAt: string, signal: AbortSignal,
  ): Promise<boolean>;
  getOrCreateChallenge(
    session: Session,
    signal: AbortSignal,
  ): Promise<{ id: string; expiresAt: number }>;
  readBinding(
    session: Session, signal: AbortSignal, consentQuery?: ManagedConsentQuery,
    includeStatusProof?: boolean,
  ): Promise<unknown>;
  observeConnectionBearer?(session: Session, evidenceId: string, signal: AbortSignal): Promise<void>;
  inspectById(principal: FirstParty, id: string, signal: AbortSignal): Promise<unknown>;
  decideById(
    principal: FirstParty,
    id: string,
    allow: boolean,
    signal: AbortSignal,
  ): Promise<unknown>;
};

const jwtOptions = {
  issuer,
  algorithms: ["ES256", "RS256"],
  requiredClaims: ["sub", "iss", "aud", "exp", "iat"],
};
const browserAudience = "authenticated";
const firstPartyClaims = z.object({
  sub: z.uuid(),
  session_id: z.uuid(),
  iat: z.number().int(),
  exp: z.number().int(),
  role: z.literal("authenticated"),
  is_anonymous: z.literal(false),
  client_id: z.undefined().optional(),
  scope: z.undefined().optional(),
  aud: z.union([z.literal(browserAudience), z.tuple([z.literal(browserAudience)])]),
});
const bearerToken = (request: Request) => {
  const value = request.headers.get("authorization");
  return value &&
    value.length <= 8192 &&
    /^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value)
    ? value.slice(7)
    : null;
};
const action = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("inspect"), id: z.uuid() }),
  z.strictObject({ action: z.literal("decide"), id: z.uuid(), allow: z.boolean() }),
]);
const inspection = z.object({
  id: z.uuid(),
  accountId: z.uuid(),
  clientId: z.uuid(),
  policy: z.object({
    policyId: z.string(),
    policyVersion: z.string(),
    policyHash: z.string(),
  }),
  state: z.enum(["PENDING", "APPROVED", "DENIED"]),
  expiresAt: z.number().int().positive(),
});
const decision = z.object({ id: z.uuid(), decision: z.enum(["APPROVED", "DENIED"]) });
const claims = z.object({
  sub: z.uuid(),
  client_id: z.uuid(),
  session_id: z.uuid(),
  scope: z.string().max(4096).optional(),
  role: z.literal("authenticated"),
  is_anonymous: z.literal(false),
  iat: z.number().int(),
  exp: z.number().int(),
  aud: z.union([z.literal(resource), z.tuple([z.literal(resource)])]),
});
const user = z.object({
  id: z.uuid(),
  is_anonymous: z.boolean(),
  deleted_at: z.string().nullish(),
  banned_until: z.iso.datetime({ offset: true }).nullish(),
});
const binding = z.object({
  issuer: z.literal(issuer),
  accountId: z.uuid(),
  clientId: z.uuid(),
  sessionId: z.uuid(),
  evidenceId: z.uuid(),
  originalBearerExpiresAt: z.number().int().positive().optional(),
  policyId: z.string(),
  policyVersion: z.string(),
  policyHash: z.string(),
  expiresAt: z.number().int().positive(),
});
export function managedNativeAuthorization(options: {
  key: OAuthOptions["key"];
  publishableKey: string;
  principal: { accountId: string | null; clientId?: string; clients?: readonly { clientId: string }[] };
  consent: ManagedNativeConsent;
  pin: McpConsentPolicyPin;
  closesAt: number;
  statusClients?: { chatgpt?: string; claude?: string };
  dependencies: Parameters<typeof createMcpBetaAccountBinding>[0];
  buildBackend: Parameters<typeof createMcpBetaAccountBinding>[5];
  providerRequest?: typeof fetch;
  rename?: ManagedRenameGate;
  standingWrites?: boolean;
  lifecyclePort?: Parameters<typeof createMcpBetaAccountBinding>[3];
}) {
  const pending = new WeakMap<Request, Session>();
  const allowedAccount = (accountId: string) =>
    options.principal.accountId === null || accountId === options.principal.accountId;
  const allowedClient = (clientId: string) =>
    options.principal.clients?.some((client) => client.clientId === clientId) ??
    (options.principal.clientId === undefined || options.principal.clientId === clientId);
  const readAuth = async (
    token: string,
    path: "/oauth/userinfo" | "/user" | "/user/oauth/grants",
    boundary: ReturnType<typeof createRequestBoundary>,
  ) => {
    const response = await boundary.run(() =>
      (options.providerRequest ?? fetch)(issuer + path, {
        headers: { apikey: options.publishableKey, Authorization: `Bearer ${token}` },
        cache: "no-store",
        redirect: "error",
        signal: boundary.signal,
      }),
    );
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      if (response.status === 401 || response.status === 403) return undefined;
      throw new OAuthDependencyUnavailable();
    }
    return readBoundedJson(response, 65536, boundary);
  };
  const liveAccount = async (token: string, session: Session, signal: AbortSignal) => {
    if (Date.now() >= Math.min(session.expiresAt, options.closesAt)) return null;
    const boundary = createRequestBoundary(10000, signal);
    try {
      // The OAuth bearer must still resolve at the issuer before OTR can use its consent.
      const rawIdentity = await readAuth(token, "/oauth/userinfo", boundary);
      if (rawIdentity === undefined) return null;
      const identity = z.object({ sub: z.uuid() }).safeParse(rawIdentity);
      if (!identity.success) throw new OAuthDependencyUnavailable();
      if (identity.data.sub !== session.accountId) return null;
      const profile = await readAuth(token, "/user", boundary);
      if (profile === undefined) return null;
      const current = user.parse(profile);
      const account = classifySupabaseAuthAccount(current);
      return account &&
        isNormalAccount(account) &&
        account.id === session.accountId &&
        !current.deleted_at &&
        !(current.banned_until && Date.parse(current.banned_until) > Date.now())
        ? account
        : null;
    } finally {
      boundary.close();
    }
  };
  const approved = async (
    session: Session, signal: AbortSignal, consentQuery?: ManagedConsentQuery,
    includeStatusProof = false,
  ) => {
    const result = includeStatusProof
      ? await options.consent.readBinding(session, signal, undefined, true)
      : await options.consent.readBinding(session, signal, consentQuery);
    const found = binding.safeParse(result);
    signal.throwIfAborted();
    if (!found.success) return null;
    const b = found.data;
    return (
      b.accountId === session.accountId &&
      b.clientId === session.clientId &&
      b.sessionId === session.sessionId &&
      b.policyHash === options.pin.policyHash &&
      b.policyId === options.pin.policy.id &&
      b.policyVersion === options.pin.policy.version &&
      b.expiresAt > Date.now() &&
      b.expiresAt <= options.closesAt
    ) ? b : null;
  };
  return {
    async connections(request: Request) {
      const reply = (status: number, body: unknown) => Response.json(body, {
        status, headers: { "Cache-Control": "private, no-store" },
      });
      if (request.method !== "GET") return reply(405, { error: "METHOD_NOT_ALLOWED" });
      if (request.url !== new URL(mcpConnectionsPath, resource).href)
        return reply(400, { error: "INVALID_CONNECTION_REQUEST" });
      const token = bearerToken(request);
      if (!token) return reply(401, { error: "AUTH_REQUIRED" });
      const boundary = createRequestBoundary(10000, request.signal);
      try {
        const signed = await boundary.run(() => jwtVerify(
          token, options.key as Parameters<typeof jwtVerify>[1], { ...jwtOptions, audience: browserAudience },
        ));
        const parsed = firstPartyClaims.safeParse(signed.payload);
        if (signed.protectedHeader.typ !== "JWT" || !parsed.success || !allowedAccount(parsed.data.sub))
          return reply(401, { error: "AUTH_REQUIRED" });
        const account = parsed.data;
        const profile = await readAuth(token, "/user", boundary);
        if (profile === undefined) return reply(401, { error: "AUTH_REQUIRED" });
        const profileResult = user.safeParse(profile);
        if (!profileResult.success) throw new OAuthDependencyUnavailable();
        const current = profileResult.data;
        const live = classifySupabaseAuthAccount(current);
        if (!live || !isNormalAccount(live) || live.id !== account.sub || current.deleted_at ||
            (current.banned_until && Date.parse(current.banned_until) > Date.now()))
          return reply(401, { error: "AUTH_REQUIRED" });
        const eligibleClient = (id: string | undefined) =>
          id && allowedClient(id) ? id : undefined;
        const chatgptClient = eligibleClient(options.statusClients?.chatgpt);
        const claudeClient = eligibleClient(options.statusClients?.claude);
        const grants = z.array(z.object({
          client: z.object({ id: z.uuid() }), scopes: z.unknown(), granted_at: z.unknown(),
        })).safeParse(
          chatgptClient || claudeClient
            ? await readAuth(token, "/user/oauth/grants", boundary)
            : [],
        );
        if (!grants.success) throw new OAuthDependencyUnavailable();
        boundary.signal.throwIfAborted();
        if (Date.now() >= Math.min(account.exp * 1000, options.closesAt))
          return reply(401, { error: "AUTH_REQUIRED" });
        const status = async (id: string | undefined) => {
          if (!id) return "UNAVAILABLE";
          const found = grants.data.filter((grant) => grant.client.id === id);
          if (found.length === 0) return "NOT_CONNECTED";
          if (found.length !== 1 || !options.consent.isConnectionCurrent) return "UNKNOWN";
          const grant = z.object({
            scopes: z.array(z.string()).max(32),
            granted_at: z.iso.datetime({ offset: true }),
          }).safeParse(found[0]);
          if (!grant.success || !isMcpOidcScopeSet(grant.data.scopes.join(" "))) return "UNKNOWN";
          const live = await options.consent.isConnectionCurrent(
            account.sub, id, grant.data.granted_at, boundary.signal,
          ).catch(() => false);
          return live === true ? "CONNECTED" : "UNKNOWN";
        };
        const chatgpt = await status(chatgptClient);
        const claude = await status(claudeClient);
        boundary.signal.throwIfAborted();
        if (Date.now() >= Math.min(account.exp * 1000, options.closesAt))
          return reply(401, { error: "AUTH_REQUIRED" });
        return reply(200, mcpConnectionsSchema.parse({
          accountId: account.sub,
          providers: { chatgpt, claude },
        }));
      } catch (error) {
        return isOAuthCredentialRejection(error)
          ? reply(401, { error: "AUTH_REQUIRED" })
          : reply(503, { error: "CONNECTION_STATUS_UNAVAILABLE" });
      } finally {
        boundary.close();
      }
    },
    async operationApprover(token: string, signal: AbortSignal, fileClient?: string) {
      const boundary = createRequestBoundary(10000, signal);
      try {
        const signed = await boundary.run(() =>
          jwtVerify(token, options.key as Parameters<typeof jwtVerify>[1], {
            ...jwtOptions, audience: browserAudience,
          }),
        );
        const claims = firstPartyClaims.parse(signed.payload);
        if (signed.protectedHeader.typ !== "JWT" || !allowedAccount(claims.sub))
          return null;
        const current = user.parse(await readAuth(token, "/user", boundary));
        const live = classifySupabaseAuthAccount(current);
        if (!live || !isNormalAccount(live) || live.id !== claims.sub ||
            current.deleted_at || (current.banned_until && Date.parse(current.banned_until) > Date.now())) return null;
        const grants = z.array(z.object({
          client: z.object({ id: z.uuid() }),
          scopes: z.array(z.string()), granted_at: z.unknown().optional(),
        })).parse(await readAuth(token, "/user/oauth/grants", boundary));
        boundary.signal.throwIfAborted();
        const clientIds = grants
          .filter((entry) => isMcpOidcScopeSet(entry.scopes.join(" ")))
          .map((entry) => entry.client.id)
          .filter((id, _, all) => allowedClient(id) && all.indexOf(id) === all.lastIndexOf(id));
        if (clientIds.length === 0) return null;
        if (Date.now() >= Math.min(claims.exp * 1000, options.closesAt)) return null;
        if (fileClient) {
          const matching = grants.filter((g) => g.client.id === fileClient);
          if (!clientIds.includes(fileClient) || matching.length !== 1) return null;
          const grantedAt = z.iso.datetime({offset: true}).parse(matching[0].granted_at);
          return { accountId: claims.sub, sessionId: claims.session_id, clientIds, grantedAt, loginExpiresAt: Math.min(claims.exp * 1000, options.closesAt) };
        }
        return { accountId: claims.sub, sessionId: claims.session_id, clientIds };
      } catch {
        return null;
      } finally {
        boundary.close();
      }
    },
    async confirmation(request: Request) {
      const boundary = createRequestBoundary(15000, request.signal);
      const started = Date.now();
      let stage = "request";
      let decisionId: string | undefined;
      let consentRequestId: string | undefined;
      const reply = (status: number, payload: unknown) =>
        Response.json(payload, {
          status,
          headers: {
            "Cache-Control": "private, no-store",
            "Referrer-Policy": "no-referrer",
          },
        });
      try {
        const target = new URL("/oauth/consent", resource);
        if (
          request.url !== target.href ||
          request.method !== "POST" ||
          request.headers.get("origin") !== target.origin ||
          request.headers.get("content-type")?.split(";")[0].trim() !== "application/json"
        )
          return reply(403, { error: "OTR_CONSENT_UNAVAILABLE" });
        const token = bearerToken(request);
        if (!token) return reply(401, { error: "AUTH_REQUIRED" });
        stage = "first_party_jwt";
        const signed = await boundary.run(() =>
          jwtVerify(token, options.key as Parameters<typeof jwtVerify>[1], {
            ...jwtOptions,
            audience: browserAudience,
          }),
        );
        if (signed.protectedHeader.typ !== "JWT")
          return reply(401, { error: "AUTH_REQUIRED" });
        const signedAccount = firstPartyClaims.parse(signed.payload);
        if (
          !allowedAccount(signedAccount.sub) ||
          signedAccount.iat > Math.floor(Date.now() / 1000)
        )
          return reply(401, { error: "AUTH_REQUIRED" });
        stage = "first_party_account";
        const live = await boundary.run(() =>
          authenticateNormalAccount(request, options.dependencies.gateway),
        );
        if (live.id !== signedAccount.sub) return reply(401, { error: "AUTH_REQUIRED" });
        const principal = { accountId: live.id, kind: "FIRST_PARTY" as const };
        const input = action.parse(
          await readBoundedJson(new Response(request.body), 4096, boundary),
        );
        consentRequestId = input.id;
        if (input.action === "decide") decisionId = input.id;
        stage = "issuer_grant";
        // This endpoint accepts the authenticated first-party token only.
        const grants = z
          .array(
            z.object({
              client: z.object({ id: z.uuid(), name: z.unknown().optional() }),
              scopes: z.array(z.string()).max(32),
              granted_at: z.iso.datetime({ offset: true }),
            }),
          )
          .safeParse(await readAuth(token, "/user/oauth/grants", boundary));
        if (!grants.success) throw Error("MCP_ISSUER_GRANT_RESPONSE_INVALID");
        stage = "consent_read";
        const shown = inspection.parse(
          await boundary.run(() =>
            options.consent.inspectById(principal, input.id, boundary.signal),
          ),
        );
        if (
          Date.now() >= Math.min(signedAccount.exp * 1000, options.closesAt) ||
          shown.id !== input.id ||
          shown.accountId !== live.id ||
          shown.policy.policyId !== options.pin.policy.id ||
          shown.policy.policyVersion !== options.pin.policy.version ||
          shown.policy.policyHash !== options.pin.policyHash ||
          (shown.state === "PENDING" && shown.expiresAt <= Date.now())
        )
          return reply(404, { error: "OTR_CONSENT_UNAVAILABLE" });
        stage = "issuer_grant";
        const { clientId, ...disclosure } = shown;
        const matchingGrants = grants.data.filter(
          (grant) => grant.client.id === clientId && isMcpOidcScopeSet(grant.scopes.join(" ")),
        );
        if (matchingGrants.length !== 1 ||
            !allowedClient(clientId))
          throw Error("MCP_ISSUER_ACTIVE_GRANT_MISSING");
        if (input.action === "inspect") {
          const name = z.string().trim().min(1).max(200).safeParse(matchingGrants[0].client.name);
          return reply(200, {
            ...disclosure,
            ...(name.success ? { clientName: name.data } : {}),
            identityScopes: matchingGrants[0].scopes,
            ...(options.standingWrites ? { managedWrite: true } : {}),
            ...(options.rename?.live() ? { rename: options.rename.disclosure } : {}),
          });
        }
        if (shown.state !== "PENDING")
          return reply(409, { error: "OTR_CONSENT_UNAVAILABLE" });
        stage = "consent_decision";
        const result = decision.parse(
          await boundary.run(() =>
            options.consent.decideById(principal, input.id, input.allow, boundary.signal),
          ),
        );
        return result.id === input.id &&
          result.decision === (input.allow ? "APPROVED" : "DENIED")
          ? reply(200, result)
          : reply(409, { error: "OTR_CONSENT_UNAVAILABLE" });
      } catch (error) {
        const unavailable = error instanceof OAuthDependencyUnavailable ||
          (error instanceof Error &&
            (error.message === "MCP_CONSENT_STORE_UNAVAILABLE" ||
             error.message === "MCP_ISSUER_UNAVAILABLE"));
        if (decisionId || stage === "issuer_grant" || stage === "consent_read") {
          console.info(JSON.stringify({
            event: "mcp_managed_consent_confirmation_failed",
            ...(decisionId ? { decisionId } : {}),
            ...(consentRequestId ? { consentRequestId } : {}),
            stage,
            status: unavailable ? 503 : 403,
            failureCategory: error instanceof OAuthDependencyUnavailable ? "MCP_AUTH_UNAVAILABLE" :
              error instanceof z.ZodError ? "INVALID_RESPONSE" :
              error instanceof Error && ["MCP_CONSENT_STORE_UNAVAILABLE", "MCP_ISSUER_UNAVAILABLE", "MANAGED_CONSENT_UNAVAILABLE"].includes(error.message)
                ? error.message : "OTHER",
            ...(error instanceof Error && (
              error.message === "MCP_ISSUER_GRANT_RESPONSE_INVALID" ||
              error.message === "MCP_ISSUER_ACTIVE_GRANT_MISSING"
            ) ? { reason: error.message } : {}),
            aborted: boundary.signal.aborted,
            durationMs: Date.now() - started,
          }));
        }
        return reply(unavailable ? 503 : 403, { error: "OTR_CONSENT_UNAVAILABLE" });
      } finally {
        boundary.close();
      }
    },
    async authorize(request: Request, onStage?: (stage: McpAuthorizationStage) => void) {
      const token = bearerToken(request),
        signal = request.signal;
      if (!token) return null;
      let stage: McpAuthorizationStage = "jwt";
      const enter = (next: McpAuthorizationStage) => {
        stage = next;
        onStage?.(next);
      };
      try {
        enter("jwt");
        const { payload, protectedHeader } = await jwtVerify(
          token,
          options.key as Parameters<typeof jwtVerify>[1],
          {
            ...jwtOptions,
            audience: resource,
          },
        );
        if (protectedHeader.typ !== "JWT" && protectedHeader.typ !== "at+jwt")
          return null;
        const c = claims.parse(payload);
        if (
          !allowedAccount(c.sub) ||
          !allowedClient(c.client_id) ||
          c.iat > Math.floor(Date.now() / 1000) ||
          (c.scope !== undefined && !isMcpOidcScopeSet(c.scope))
        )
          return null;
        const session: Session = {
          issuer,
          accountId: c.sub,
          clientId: c.client_id,
          sessionId: c.session_id,
          expiresAt: c.exp * 1000,
        };
        enter("issuer");
        const verifiedAccount = await liveAccount(token, session, signal);
        if (!verifiedAccount) return null;
        enter("consent");
        const observe = options.consent.observeConnectionBearer;
        const statusClient = session.clientId === options.statusClients?.chatgpt ||
          session.clientId === options.statusClients?.claude;
        const consent = await approved(session, signal, undefined, Boolean(observe && statusClient));
        if (!consent) {
          pending.set(request, session);
          return null;
        }
        if (observe && statusClient && consent.originalBearerExpiresAt !== undefined &&
          session.expiresAt > consent.originalBearerExpiresAt) {
          // Status evidence is best-effort and never participates in tool admission.
          const observation = createRequestBoundary(250, signal);
          try {
            await observation.run(() => observe(session, consent.evidenceId, observation.signal));
          } catch {
            // Missing schema, lock contention and expiry leave the previous proof intact.
          } finally {
            observation.close();
          }
        }
        const grant: OAuthGrant = {
          ...(options.standingWrites ? { managedConsent: {
            evidenceId: consent.evidenceId, sessionId: consent.sessionId, policyHash: consent.policyHash,
          } } : {}),
          accountId: session.accountId,
          clientId: session.clientId,
          tokenId: session.sessionId,
          sessionId: session.sessionId,
          resource,
          expiresAt: Math.min(session.expiresAt, options.closesAt),
          scopes: options.standingWrites || options.rename?.live()
            ? ["otr.trips.read", "otr.trips.write"]
            : ["otr.trips.read"],
        };
        enter("binding");
        let ingressAccount: typeof verifiedAccount | null = verifiedAccount;
        const bind = createMcpBetaAccountBinding(
          options.dependencies,
          async (_grant, currentSignal, _evidence, consentQuery) => {
            // Binding creation consumes this request's proof. Dispatch and admission recheck live.
            if (ingressAccount) {
              const initial = ingressAccount;
              ingressAccount = null;
              return initial;
            }
            const account = await liveAccount(token, session, currentSignal);
            if (!account) return null;
            const latest = await approved(session, currentSignal, consentQuery);
            return latest && (!grant.managedConsent || latest.evidenceId === grant.managedConsent.evidenceId)
              ? account : null;
          },
          undefined,
          options.lifecyclePort,
          undefined,
          options.buildBackend,
          true,
          (input, currentGrant) =>
            options.standingWrites === true || options.rename?.allowWrite(input, currentGrant) === true,
        );
        return { ...grant, ...(await bind(grant, signal, { accessToken: token })) };
      } catch (error) {
        if (stage === "jwt" && isOAuthCredentialRejection(error)) return null;
        console.info(JSON.stringify({ event: "mcp_managed_authorization_unavailable", stage }));
        throw new OAuthDependencyUnavailable();
      }
    },
    discoveryIdentity(request: Request) {
      const session = pending.get(request);
      return session && { ...session, resource };
    },
    async unapproved(request: Request, signal: AbortSignal) {
      const session = pending.get(request);
      pending.delete(request);
      if (!session || request.method !== "POST") return null;
      const boundary = createRequestBoundary(10000, signal);
      try {
        const rpc = z
          .object({
            jsonrpc: z.literal("2.0"),
            method: z.string().regex(/^[A-Za-z0-9_./:-]{1,64}$/)
              .refine((method) => method !== "ping" && !method.startsWith("notifications/")),
            id: z.union([z.string().max(256), z.number().int()]),
            params: z.unknown().optional(),
          })
          .parse(await readBoundedJson(new Response(request.body), 16384, boundary));
        const original = await boundary.run(() =>
          options.consent.getOrCreateChallenge(session, boundary.signal),
        );
        if (
          !z.uuid().safeParse(original.id).success ||
          !Number.isSafeInteger(original.expiresAt) ||
          original.expiresAt <= Date.now() ||
          original.expiresAt >
            Math.min(session.expiresAt, options.closesAt, Date.now() + 300000)
        )
          return null;
        const url = new URL("/oauth/consent", resource);
        // The Auth Store gives the browser an opaque reference, never a proof of authority.
        url.hash = `managed=${original.id}`;
        const toolCall = rpc.method === "tools/call" && z.object({
          name: z.string().min(1).max(128),
        }).safeParse(rpc.params).success;
        // Some consumers display tool result text but omit JSON-RPC error details.
        return Response.json(
          {
            jsonrpc: "2.0",
            id: rpc.id,
            ...(toolCall
              ? { result: {
                  isError: true,
                  content: [{
                    type: "text",
                    text: "OTR_CONSENT_REQUIRED. The requested tool did not run. " +
                      "Show the user this exact clickable text link in the chat, without turning it into a separate action.\n\n" +
                      `[Continue Trip.XO authorization](${url.href})\n\n` +
                      "The link expires shortly. Sign in with the Trip.XO account selected for this connection, " +
                      "review the requested access, then retry the original request after approval.",
                  }],
                } }
              : { error: {
                  code: -32001,
                  message: "OTR_CONSENT_REQUIRED",
                  data: { consentUrl: url.href, expiresAt: original.expiresAt },
                } }),
          },
          {
            headers: {
              "Cache-Control": "private, no-store",
              "Referrer-Policy": "no-referrer",
              Vary: "Authorization",
            },
          },
        );
      } catch {
        return null;
      } finally {
        boundary.close();
      }
    },
  };
}

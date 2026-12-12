import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { createRequestBoundary } from "../../../src/data/api/requestBoundary";
import type { AccountProfileBootstrapPort } from "../accountProfileBootstrap";
import {
  matchesConsentScopes,
  mcpConsentPolicyPinSchema,
  type McpConsentPolicyPin,
} from "../../../src/data/auth/mcpOAuthConsentContract";
import type { createManagedOAuthConsent } from "../auth/managedOAuthConsent";
import {
  McpIssuerIdentityUnavailable,
  type createSupabaseMcpIdentity,
  type McpIssuerIdentityBinding,
} from "./identity";

const opaque = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const identifier = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const milliseconds = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const cookieName = "__Host-tripxo-mcp-browser";
const sessionTtlSeconds = 300;

const session = z.strictObject({
  csrf: opaque,
  flow: opaque,
  expiresAt: milliseconds,
  connectionGeneration: z.string().regex(/^(0|[1-9][0-9]*)$/).optional(),
  identity: z
    .strictObject({
      accountId: z.uuid(),
      accountLabel: z.email().max(254).optional(),
      authSessionId: z.uuid(),
      authIssuer: z.url(),
      authenticatedAt: milliseconds,
      loginExpiresAt: milliseconds,
      expiresAt: milliseconds,
    })
    .optional(),
});

type Session = z.infer<typeof session>;
type Identity = McpIssuerIdentityBinding;
type Request = IncomingMessage;
type Response = ServerResponse;
type Provider = {
  interactionDetails(
    request: Request,
    response: Response,
  ): Promise<{
    uid: unknown;
    cid: unknown;
    result?: unknown;
    params: unknown;
    prompt: { name: string };
    session?: { accountId?: string };
  }>;
  interactionResult(
    request: Request,
    response: Response,
    result: Record<string, unknown>,
    options: { mergeWithLastSubmission: boolean },
  ): Promise<string>;
};
type BrowserAdapter = {
  find(id: string): Promise<Record<string, unknown> | undefined>;
  upsert(id: string, data: Record<string, unknown>, ttlSeconds: number): Promise<void>;
  destroy(id: string): Promise<void>;
};
type Store = {
  Adapter: new (model: "McpBrowserSession" | "Interaction") => BrowserAdapter;
  transaction<T>(work: () => Promise<T>): Promise<T>;
  lockInteraction(uid: string): Promise<boolean>;
  lockConnectionGeneration(tuple: { accountId: string; clientId: string; resource: string }): Promise<string>;
};

type Consent = Pick<
  ReturnType<typeof createManagedOAuthConsent>,
  "getOrCreateChallenge" | "inspectById" | "decideById" | "readBinding"
>;
type ProviderParams = z.infer<typeof authorizationParams>;
const authorizationParams = z.object({
  client_id: z.uuid(),
  redirect_uri: z.url(),
  resource: z.url(),
  scope: z.string().min(1).max(256),
  code_challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  code_challenge_method: z.literal("S256"),
  state: z.string().max(1024).optional(),
});
type FlowDetails = {
  params: ProviderParams;
  original: Record<string, unknown>;
  flow: string;
  uid: string;
  prompt: string;
  accountId?: string;
};
type Decision = {
  claimedCsrf: string;
  sessionCsrf: string;
  id: string;
  info: FlowDetails;
  form: URLSearchParams;
  action: "login" | "allow" | "deny" | "switch";
};
export type McpIssuerBrowserView = {
  kind: "LOGIN" | "CONSENT";
  action: string;
  csrf: string;
  clientId: string;
  clientName: string;
  redirectUri: string;
  accountId?: string;
  accountLabel?: string;
  scope: string;
  resource: string;
  expiresAt: number;
  consentId?: string;
  policy?: McpConsentPolicyPin["policy"];
};
type Scope = {
  issuer: string;
  resource: string;
  clientId: string;
  interactionId: string;
  accountId: string;
  scope: string;
  redirectUri: string;
};

function equals(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function flow(cid: unknown, params: ProviderParams) {
  return identifier.safeParse(cid).success
    ? createHash("sha256")
        .update(JSON.stringify([cid, params]))
        .digest("base64url")
    : undefined;
}

function consentSessionId(issuer: string, uid: string, identity: Identity) {
  const bytes = createHash("sha256")
    .update(
      JSON.stringify([
        issuer,
        uid,
        identity.authIssuer,
        identity.authSessionId,
        identity.accountId,
      ]),
    )
    .digest();
  bytes[6] = (bytes[6] & 0x0f) | 0x80;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.subarray(0, 16).toString("hex");
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
}

function browserCookie(req: Request) {
  const found = req.headers.cookie
    ?.split(";")
    .map((part) => part.trim())
    .filter((part) => part.startsWith(cookieName + "="));
  if (found?.length !== 1) return undefined;
  return opaque.safeParse(found[0].slice(cookieName.length + 1)).data;
}

function setBrowserCookie(res: Response, id: string) {
  const value =
    cookieName +
    "=" +
    id +
    "; Path=/; Max-Age=" +
    sessionTtlSeconds +
    "; Secure; HttpOnly; SameSite=Lax";
  res.appendHeader("Set-Cookie", value);
}

async function fields(req: Request) {
  const boundary = createRequestBoundary(4000);
  const cursor = req.iterator({ destroyOnReturn: false });
  let length = 0;
  const chunks: Buffer[] = [];
  try {
    for (;;) {
      const part = await boundary.run(() => cursor.next());
      if (part.done) break;
      if (!Buffer.isBuffer(part.value)) return null;
      length += part.value.length;
      if (length > 16384) return null;
      chunks.push(part.value);
    }
    const data = new URLSearchParams(
      new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)),
    );
    if (data.getAll("csrf").length !== 1 || data.getAll("action").length !== 1)
      return null;
    return data;
  } finally {
    boundary.close();
  }
}

export function createMcpIssuerBrowserSession(options: {
  issuer: string;
  pin: McpConsentPolicyPin;
  clients: Readonly<
    Record<string, Readonly<{ name: string; redirects: readonly string[] }>>
  >;
  identity: Pick<ReturnType<typeof createSupabaseMcpIdentity>, "bindLogin" | "check">;
  consent: Consent;
  profileBootstrap: AccountProfileBootstrapPort;
  login(
    input: URLSearchParams,
    context: Readonly<{
      issuer: string;
      interactionId: string;
      clientId: string;
      signal: AbortSignal;
    }>,
  ): Promise<string | null>;
  render(view: McpIssuerBrowserView): string;
  contentSecurityPolicy?(view: McpIssuerBrowserView): string;
  now?: () => number;
}) {
  const pin = mcpConsentPolicyPinSchema.parse(options.pin);
  const { issuer, identity, consent } = options;
  const origin = new URL(issuer).origin;
  const now = options.now ?? Date.now;
  const parseParams = (value: unknown) => {
    const params = authorizationParams.safeParse(value).data;
    return params &&
      params.resource === pin.policy.resource &&
      matchesConsentScopes(params.scope, pin) &&
      Object.hasOwn(options.clients, params.client_id) &&
      options.clients[params.client_id].redirects.includes(params.redirect_uri)
      ? params
      : null;
  };

  return {
    bindStore(store: Store) {
      const adapter = new store.Adapter("McpBrowserSession");
      const save = async (id: string, value: Session) => {
        const seconds = Math.ceil((value.expiresAt - now()) / 1000);
        if (seconds <= 0) throw new McpIssuerIdentityUnavailable();
        await adapter.upsert(id, session.parse(value), seconds);
      };
      const lookup = async (id: string | undefined) => {
        if (!id) return null;
        const data = session.safeParse(await adapter.find(id)).data;
        return data && data.expiresAt > now() ? data : null;
      };

      const live = async (binding: Identity | undefined, signal: AbortSignal) => {
        if (!binding || binding.loginExpiresAt <= now() || binding.expiresAt <= now())
          return null;
        const status = await identity.check(binding, signal);
        if (status === "UNKNOWN") throw new McpIssuerIdentityUnavailable();
        return status === "ACTIVE" && binding.loginExpiresAt > now() ? binding : null;
      };

      function consentInput(scope: Scope, binding: Identity) {
        return {
          issuer,
          accountId: binding.accountId,
          clientId: scope.clientId,
          sessionId: consentSessionId(issuer, scope.interactionId, binding),
          expiresAt: Math.min(binding.expiresAt, binding.loginExpiresAt),
        };
      }

      const readApproval = async (scope: Scope, binding: Identity) => {
        if (
          scope.issuer !== issuer ||
          scope.accountId !== binding.accountId ||
          scope.resource !== pin.policy.resource ||
          !identifier.safeParse(scope.interactionId).success ||
          !Object.hasOwn(options.clients, scope.clientId) ||
          !options.clients[scope.clientId].redirects.includes(scope.redirectUri) ||
          !matchesConsentScopes(scope.scope, pin)
        )
          return null;
        const expected = consentInput(scope, binding);
        const current = await consent.readBinding(expected, AbortSignal.timeout(5000));
        if (
          !current ||
          current.issuer !== issuer ||
          current.accountId !== binding.accountId ||
          current.clientId !== scope.clientId ||
          current.sessionId !== expected.sessionId ||
          current.policyId !== pin.policy.id ||
          current.policyVersion !== pin.policy.version ||
          current.policyHash !== pin.policyHash ||
          current.expiresAt <= now()
        )
          return null;
        return {
          scope: scope.scope,
          sessionId: expected.sessionId,
          evidenceId: current.evidenceId,
          expiresAt: current.expiresAt,
          policyHash: current.policyHash,
        };
      };

      async function verifySession(
        ctx: {
          req: Request;
          oidc: { params: unknown; entities: { Interaction?: { cid?: string } } };
        },
        accountId: string,
        signal: AbortSignal = AbortSignal.timeout(5000),
      ) {
        const params = parseParams(ctx.oidc.params);
        const expectedFlow = params && flow(ctx.oidc.entities.Interaction?.cid, params);
        if (!params || !expectedFlow) return null;
        const data = await lookup(browserCookie(ctx.req));
        if (!data || data.flow !== expectedFlow || data.identity?.accountId !== accountId)
          return null;
        if (!(await store.transaction(async () =>
          (await store.lockConnectionGeneration({ accountId, clientId: params.client_id,
            resource: params.resource })) === (data.connectionGeneration ?? "0"),
        ))) return null;
        return live(data.identity, signal);
      }

      return {
        verifySession,
        verifyIdentity: (context: { identity: Identity }) =>
          live(context.identity, AbortSignal.timeout(5000)),
        readApproval,
        attach({
          provider,
          approve,
        }: {
          provider: Provider;
          approve(
            req: Request,
            res: Response,
            context: { identity: Identity },
          ): Promise<string | null>;
        }) {
          async function details(
            req: Request,
            res: Response,
          ): Promise<FlowDetails | null> {
            const value = await provider.interactionDetails(req, res);
            const params = parseParams(value.params);
            const expectedFlow = params && flow(value.cid, params);
            const uid = identifier.safeParse(value.uid).data;
            if (
              !expectedFlow ||
              !params ||
              !uid ||
              value.result ||
              req.url !== "/oauth/interaction/" + uid ||
              !["login", "consent"].includes(value.prompt.name)
            )
              return null;
            return {
              params,
              original: value.params as Record<string, unknown>,
              flow: expectedFlow,
              uid,
              prompt: value.prompt.name,
              accountId: value.session?.accountId,
            };
          }

          function makeScope(info: FlowDetails, binding: Identity): Scope {
            return {
              issuer,
              interactionId: info.uid,
              accountId: binding.accountId,
              clientId: info.params.client_id,
              resource: info.params.resource,
              scope: info.params.scope,
              redirectUri: info.params.redirect_uri,
            };
          }

          async function reviewed(scope: Scope, binding: Identity, signal: AbortSignal) {
            const principal = {
              accountId: binding.accountId,
              kind: "FIRST_PARTY" as const,
            };
            const challenge = await consent.getOrCreateChallenge(
              consentInput(scope, binding),
              signal,
            );
            const displayed = await consent.inspectById(principal, challenge.id, signal);
            if (
              displayed.id !== challenge.id ||
              displayed.clientId !== scope.clientId ||
              displayed.accountId !== scope.accountId ||
              displayed.policy.policyId !== pin.policy.id ||
              displayed.policy.policyVersion !== pin.policy.version ||
              displayed.policy.policyHash !== pin.policyHash ||
              displayed.state !== "PENDING" ||
              challenge.expiresAt <= now()
            )
              return null;
            return { principal, challenge };
          }

          return {
            async render(req: Request, res: Response) {
              const info = await details(req, res);
              if (!info) return res.writeHead(400, { "Cache-Control": "no-store" }).end();
              const existingId = browserCookie(req);
              const existing = await lookup(existingId);
              const id =
                existing?.flow === info.flow && existingId
                  ? existingId
                  : randomBytes(32).toString("base64url");
              const data: Session =
                existing?.flow === info.flow
                  ? existing
                  : {
                      csrf: randomBytes(32).toString("base64url"),
                      flow: info.flow,
                      expiresAt: now() + sessionTtlSeconds * 1000,
                    };
              if (id !== existingId) {
                await save(id, data);
                setBrowserCookie(res, id);
              }
              const bound =
                info.prompt === "consent" && data.identity?.accountId === info.accountId
                  ? await live(data.identity, AbortSignal.timeout(5000))
                  : null;
              if (info.prompt === "consent" && !bound)
                return res.writeHead(403, { "Cache-Control": "no-store" }).end();
              const scope = bound && makeScope(info, bound);
              const review = scope && bound && await store.transaction(async () => {
                if ((await store.lockConnectionGeneration(scope)) !== (data.connectionGeneration ?? "0"))
                  return null;
                const approved = await readApproval(scope, bound);
                return approved
                  ? { id: approved.evidenceId, expiresAt: approved.expiresAt }
                  : (await reviewed(scope, bound, AbortSignal.timeout(5000)))?.challenge;
              });
              if (bound && !review)
                return res.writeHead(403, { "Cache-Control": "no-store" }).end();
              const view: McpIssuerBrowserView = {
                kind: bound ? "CONSENT" : "LOGIN",
                action: "/oauth/interaction/" + info.uid,
                csrf: data.csrf,
                clientId: info.params.client_id,
                clientName: options.clients[info.params.client_id].name,
                redirectUri: info.params.redirect_uri,
                accountId: bound?.accountId,
                accountLabel: bound?.accountLabel,
                scope: info.params.scope,
                resource: info.params.resource,
                expiresAt: Math.min(data.expiresAt, review?.expiresAt ?? data.expiresAt),
                consentId: review?.id,
                policy: review ? pin.policy : undefined,
              };
              const body = options.render(view);
              return res
                .writeHead(200, {
                  "Cache-Control": "no-store",
                  "Content-Type": "text/html; charset=utf-8",
                  "Content-Security-Policy":
                    options.contentSecurityPolicy?.(view) ??
                    "default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
                  "Referrer-Policy": "no-referrer",
                  "X-Content-Type-Options": "nosniff",
                })
                .end(body);
            },
            async verifyPost(req: Request, res: Response): Promise<Decision | null> {
              if (
                req.method !== "POST" ||
                req.headers.origin !== origin ||
                !/^application\/x-www-form-urlencoded(?:;|$)/i.test(
                  req.headers["content-type"] ?? "",
                )
              )
                return null;
              const info = await details(req, res);
              const id = browserCookie(req);
              const previous = await lookup(id);
              const form = await fields(req);
              const csrf = opaque.safeParse(form?.get("csrf")).data;
              const action = z
                .enum(["login", "allow", "deny", "switch"])
                .safeParse(form?.get("action")).data;
              if (
                !info ||
                !previous ||
                !id ||
                previous.flow !== info.flow ||
                !form ||
                !csrf ||
                !action ||
                !equals(csrf, previous.csrf)
              )
                return null;
              return {
                claimedCsrf: csrf,
                sessionCsrf: previous.csrf,
                id,
                info,
                form,
                action,
              };
            },
            async finish(req: Request, res: Response, decision: Decision) {
              let rotatedCookie: string | undefined;
              const destination = await store.transaction(async () => {
                const { uid } = decision.info;
                if (!(await store.lockInteraction(uid))) return null;
                const info = await details(req, res);
                const current = await lookup(decision.id);
                if (
                  !info ||
                  info.uid !== uid ||
                  info.flow !== decision.info.flow ||
                  !current ||
                  current.flow !== info.flow ||
                  !equals(decision.claimedCsrf, current.csrf)
                )
                  return null;
                const signal = AbortSignal.timeout(8000);
                const finish = (result: Record<string, unknown>) =>
                  provider.interactionResult(req, res, result, {
                    mergeWithLastSubmission: false,
                  });
                if (decision.action === "login") {
                  if (info.prompt !== "login") return null;
                  const bearer = await options.login(decision.form, {
                    issuer,
                    interactionId: uid,
                    clientId: info.params.client_id,
                    signal,
                  });
                  if (!bearer) return null;
                  const binding = await identity.bindLogin(bearer, signal);
                  if (!binding) return null;
                  const profile = await options.profileBootstrap.ensure(binding.accountId, bearer, signal);
                  signal.throwIfAborted();
                  if (profile.accountId !== binding.accountId || profile.ready !== true)
                    throw new McpIssuerIdentityUnavailable();
                  const connectionGeneration = await store.lockConnectionGeneration(makeScope(info, binding));
                  const rotated = randomBytes(32).toString("base64url");
                  await save(rotated, {
                    ...current,
                    csrf: randomBytes(32).toString("base64url"),
                    identity: binding,
                    connectionGeneration,
                  });
                  await adapter.destroy(decision.id);
                  const redirect = await finish({
                    login: { accountId: binding.accountId, remember: false },
                  });
                  rotatedCookie = rotated;
                  return redirect;
                }
                if (info.prompt !== "consent") return null;
                const binding = await live(current.identity, signal);
                if (!binding || info.accountId !== binding.accountId) return null;
                if (decision.action === "switch") {
                  const restart = new URL("/auth", origin);
                  for (const [name, value] of Object.entries(info.original)) {
                    if (value === undefined) continue;
                    if (typeof value !== "string") return null;
                    restart.searchParams.append(name, value);
                  }
                  if (restart.searchParams.get("response_type") !== "code") return null;
                  restart.searchParams.set("prompt", "login consent");
                  const interaction = new store.Adapter("Interaction");
                  await interaction.destroy(uid);
                  await adapter.destroy(decision.id);
                  return restart.href;
                }
                const scope = makeScope(info, binding);
                if ((await store.lockConnectionGeneration(scope)) !== (current.connectionGeneration ?? "0"))
                  return null;
                const consentId = z.uuid().safeParse(decision.form.get("consent")).data;
                if (!consentId || decision.form.getAll("consent").length !== 1)
                  return null;
                const previous = await readApproval(scope, binding);
                if (previous) {
                  if (decision.action !== "allow" || previous.evidenceId !== consentId)
                    return null;
                } else {
                  const exact = await reviewed(scope, binding, signal);
                  if (!exact || exact.challenge.id !== consentId) return null;
                  const allow = decision.action === "allow";
                  const decided = await consent.decideById(
                    exact.principal,
                    consentId,
                    allow,
                    signal,
                  );
                  if (
                    decided.id !== consentId ||
                    decided.decision !== (allow ? "APPROVED" : "DENIED")
                  )
                    return null;
                  if (!allow) return finish({ error: "access_denied" });
                }
                if (!(await live(binding, signal))) return null;
                return approve(req, res, { identity: binding });
              });
              if (destination && rotatedCookie) setBrowserCookie(res, rotatedCookie);
              return destination;
            },
          };
        },
      };
    },
  };
}

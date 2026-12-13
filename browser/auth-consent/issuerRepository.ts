import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import {
  isMcpProviderAuthorizeUrl,
  mcpProviderCallbackPath,
  type McpBrowserProvider,
  type McpProviderInteraction,
} from "../../src/data/auth/mcpBrowserProvider";
import {
  McpConsentError,
  mcpConsentPlatform,
  type McpConsentPlatform,
  type McpConsentView,
} from "../../src/data/auth/mcpOAuthConsentRepository";
import { createRequestBoundary, readBoundedJson } from "../../src/data/api/requestBoundary";

export const issuerBootstrap = z.strictObject({
  authOrigin: z.url(),
  publishableKey: z.string().startsWith("sb_publishable_"),
  providers: z.array(z.enum(["google", "apple"])),
  reviewerPasswordEnabled: z.literal(true).optional(),
  view: z.object({
    kind: z.enum(["LOGIN", "CONSENT"]),
    csrf: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    action: z.string().regex(/^\/oauth\/interaction\/[A-Za-z0-9_-]{1,128}$/),
    clientName: z.string().min(1),
    redirectUri: z.url(),
    accountId: z.uuid().optional(),
    accountLabel: z.email().max(254).optional(),
    consentId: z.uuid().optional(),
    scope: z.string().max(256),
    expiresAt: z.number().int(),
  }),
});

export function createIssuerBrowserRepository(
  cfg: z.infer<typeof issuerBootstrap>,
  origin: string,
) {
  const upstream = new URL(cfg.authOrigin);
  const view = cfg.view;
  if (upstream.protocol !== "https:" || upstream.origin !== cfg.authOrigin)
    throw new McpConsentError("REQUEST_CHANGED");
  const platform: ReturnType<typeof mcpConsentPlatform> = mcpConsentPlatform(
    view.redirectUri,
  );
  const lifetime = new AbortController();
  const auth = createClient(cfg.authOrigin, cfg.publishableKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      flowType: "pkce",
    },
    global: {
      fetch: (url, options) => {
        const safe = new URL(
          typeof url === "string" ? url : url instanceof URL ? url : url.url,
        );
        if (safe.origin !== cfg.authOrigin || !safe.pathname.startsWith("/auth/v1/"))
          throw new McpConsentError("REQUEST_CHANGED");
        return fetch(url, {
          ...options,
          redirect: "error",
          credentials: "omit",
          signal: lifetime.signal,
        });
      },
    },
  }).auth;

  let submitted = false;
  function current(kind: typeof view.kind) {
    if (view.expiresAt <= Date.now() || lifetime.signal.aborted)
      throw new McpConsentError("CLOSED");
    if (submitted || view.kind !== kind) throw new McpConsentError("REQUEST_CHANGED");
  }
  function resumeUrl(value: string) {
    const target = new URL(value);
    if (
      target.origin !== origin ||
      target.username ||
      target.password ||
      target.hash ||
      (target.pathname !== "/auth" && !/^\/auth\/[A-Za-z0-9_-]{1,128}$/.test(target.pathname))
    )
      throw new McpConsentError("CALLBACK_FAILED");
    return target.href;
  }
  async function post(
    action: "login" | "allow" | "deny" | "switch",
    fields: Record<string, string>,
  ): Promise<string> {
    const boundary = createRequestBoundary(10000, lifetime.signal);
    submitted = true;
    try {
      const response = await boundary.run(() =>
        fetch(view.action, {
          method: "POST",
          mode: "cors",
          credentials: "same-origin",
          redirect: "error",
          headers: { Accept: "application/json" },
          body: new URLSearchParams({ ...fields, csrf: view.csrf, action }),
          signal: boundary.signal,
        }),
      );
      if (response.status === 403) throw new McpConsentError("CLOSED");
      if (!response.ok) throw new McpConsentError("DECISION_UNKNOWN");
      const result = z.strictObject({ resume: z.url() }).parse(
        await readBoundedJson(response, 4096, boundary),
      );
      return resumeUrl(result.resume);
    } catch (error) {
      if (error instanceof McpConsentError) throw error;
      throw new McpConsentError("DECISION_UNKNOWN");
    } finally {
      boundary.close();
    }
  }
  async function finishLogin(token: string): Promise<McpConsentView> {
    current("LOGIN");
    return { kind: "REDIRECT", url: await post("login", { auth_proof: token }) };
  }
  function otpError(status?: number) {
    return new McpConsentError(status === 429 ? "RATE_LIMIT" : "OTP_FAILED");
  }
  const initialView: McpConsentView | undefined =
    view.kind === "CONSENT" && view.accountId && view.consentId
      ? {
          kind: "CONSENT",
          accountId: view.accountId,
          accountLabel: view.accountLabel,
          clientName: view.clientName,
          platform,
          identityScopes: view.scope.split(" "),
          businessAccess: "BETA_READ_WRITE",
        }
      : undefined;
  if (view.kind === "CONSENT" && !initialView)
    throw new McpConsentError("REQUEST_CHANGED");
  async function signInWithPassword(email: string, password: string) {
    current("LOGIN");
    const result = await auth.signInWithPassword({
      email: z.email().parse(email),
      password,
    });
    if (result.error) {
      if (result.error.status === 429) throw new McpConsentError("RATE_LIMIT");
      if (result.error.status === 400 || result.error.status === 401 || result.error.status === 403)
        throw new McpConsentError("PASSWORD_FAILED");
      throw new McpConsentError("UNAVAILABLE");
    }
    if (!result.data.session) throw new McpConsentError("PASSWORD_FAILED");
    return finishLogin(result.data.session.access_token);
  }
  return {
    signInWithPassword: cfg.reviewerPasswordEnabled && view.kind === "LOGIN"
      ? signInWithPassword
      : undefined,
    initialView,
    browserProviders: cfg.providers,
    get platform(): McpConsentPlatform | undefined {
      return platform;
    },
    supportsDecisionRecovery: false,
    async close() {
      lifetime.abort();
    },
    async requestCode(email: string) {
      current("LOGIN");
      const { error } = await auth.signInWithOtp({
        email: z.email().parse(email),
        options: { shouldCreateUser: false },
      });
      if (error) throw otpError(error.status);
    },
    async verifyCode(email: string, token: string) {
      current("LOGIN");
      const result = await auth.verifyOtp({
        email: z.email().parse(email),
        token: z
          .string()
          .regex(/^\d{8}$/)
          .parse(token),
        type: "email",
      });
      if (result.error || !result.data.session) throw otpError(result.error?.status);
      return finishLogin(result.data.session.access_token);
    },
    async signInProvider(
      provider: McpBrowserProvider,
      interaction: McpProviderInteraction,
    ) {
      try {
        current("LOGIN");
        if (!cfg.providers.includes(provider))
          throw new McpConsentError("REQUEST_CHANGED");
        const result = await auth.signInWithOAuth({
          provider,
          options: {
            redirectTo: origin + mcpProviderCallbackPath,
            skipBrowserRedirect: true,
          },
        });
        const { url, flowId } = result.data;
        if (
          result.error ||
          !url ||
          !flowId ||
          !isMcpProviderAuthorizeUrl(new URL(url), cfg.authOrigin, [provider], origin)
        )
          throw new McpConsentError("UNAVAILABLE");
        const code = await interaction
          .receive(url, lifetime.signal)
          .catch((reason: unknown) => {
            throw new McpConsentError(
              reason instanceof Error && reason.message === "PROVIDER_LOGIN_CANCELLED"
                ? "LOGIN_CANCELLED"
                : "UNAVAILABLE",
            );
          });
        current("LOGIN");
        const exchange = await auth.exchangeCodeForSession(code, { flowId });
        if (exchange.error || !exchange.data.session)
          throw new McpConsentError("UNAVAILABLE");
        return finishLogin(exchange.data.session.access_token);
      } finally {
        interaction.close();
      }
    },
    async decide(allow: boolean): Promise<McpConsentView> {
      current("CONSENT");
      if (!view.consentId) throw new McpConsentError("REQUEST_CHANGED");
      const url = await post(allow ? "allow" : "deny", { consent: view.consentId });
      return { kind: "REDIRECT", url };
    },
    async switchAccount() {
      current("CONSENT");
      window.location.replace(await post("switch", {}));
    },
    async load(): Promise<McpConsentView> {
      current("CONSENT");
      if (!initialView) throw new McpConsentError("REQUEST_CHANGED");
      return initialView;
    },
    async linkProvider() {
      throw new McpConsentError("REQUEST_CHANGED");
    },
    navigate(target: string) {
      const external = target === "https://chatgpt.com/" || target === "https://claude.ai/";
      window.location.replace(external ? target : resumeUrl(target));
    },
  };
}

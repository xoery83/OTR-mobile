import { z } from "zod";

import { clearLocalSession, readLocalSession, writeLocalSession } from "./authRepository";
import { readIsolatedNativeQa, requireIsolatedNativeQaPublicKey } from "../operations/isolatedNativeQa";
import { isolatedNativeQaFetch } from "../operations/isolatedNativeQaFetch";
import {
  identityFromAccessToken,
  type AccountIdentity,
  type AccountSignInMethod,
  type LocalSession,
} from "@/domain/auth/localSession";

const approvedDevProjectRef = "tuqigdxrvrerfewsxqgm";
const tokenResponseSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
  expires_in: z.number().int().positive(),
  user: z
    .object({
      id: z.string().min(1),
      email: z.string().nullable().optional(),
      user_metadata: z.record(z.string(), z.unknown()).optional(),
    })
    .optional(),
});

export type DevAuthOptions = {
  allowRegistration?: boolean;
  url?: string;
  publishableKey?: string;
  fetchImplementation?: typeof fetch;
  persistSession?: typeof writeLocalSession;
  readSession?: typeof readLocalSession;
  signal?: AbortSignal;
};

export class SupabaseDevAuthError extends Error {
  constructor(
    message: string,
    public readonly kind:
      "network" | "temporary" | "invalid_session" | "invalid_code" | "rate_limited",
    public readonly status?: number,
    public readonly invalidSessionReason?: "provider_refresh_rejected",
    public readonly identityConflict = false,
    public readonly retryAt?: number,
  ) {
    super(message);
  }
}

function configuration(options: DevAuthOptions) {
  const url = z.url().parse(options.url ?? process.env.EXPO_PUBLIC_OTR_DEV_SUPABASE_URL);
  const target = new URL(url);
  const isolatedQa = readIsolatedNativeQa();
  const expectedOrigin = isolatedQa?.authOrigin ?? `https://${approvedDevProjectRef}.supabase.co`;
  if (
    target.origin !== expectedOrigin ||
    target.pathname !== "/" ||
    target.search ||
    target.hash ||
    target.username ||
    target.password
  ) {
    throw new Error("Dev Auth may connect only to the approved Supabase Dev project.");
  }

  const key = options.publishableKey ?? process.env.EXPO_PUBLIC_OTR_DEV_SUPABASE_PUBLISHABLE_KEY;
  return {
    url: url.replace(/\/$/, ""),
    publishableKey: isolatedQa ? requireIsolatedNativeQaPublicKey(key) : z.string().min(1).parse(key),
    fetchImplementation: isolatedQa
      ? (url: string, init: RequestInit) => isolatedNativeQaFetch(isolatedQa.authOrigin, url, init)
      : options.fetchImplementation ?? fetch,
  };
}

async function tokenRequest(
  grantType: "password" | "refresh_token",
  body: Record<string, string>,
  options: DevAuthOptions,
  fallbackIdentity?: AccountIdentity,
): Promise<LocalSession> {
  const token = await authRequest(
    `/token?grant_type=${grantType}`,
    body,
    options,
    grantType === "refresh_token",
  );
  const session = sessionFromToken(token, fallbackIdentity);
  await (options.persistSession ?? writeLocalSession)(session);
  return session;
}

async function authRequest(
  path: string,
  body: Record<string, unknown> | null,
  options: DevAuthOptions,
  refreshing = false,
  accessToken?: string,
  method: "POST" | "PUT" | "GET" = "POST",
) {
  const config = configuration(options);
  const controller = new AbortController();
  const canceled = new Promise<never>((_resolve, reject) => {
    controller.signal.addEventListener(
      "abort",
      () => reject(new Error("AUTH_REQUEST_ABORTED")),
      { once: true },
    );
  });
  const cancel = () => controller.abort();
  options.signal?.addEventListener("abort", cancel, { once: true });
  if (options.signal?.aborted) controller.abort();
  const timer = setTimeout(cancel, 15_000);
  let response: Response;
  try {
    response = await Promise.race([
      config.fetchImplementation(`${config.url}/auth/v1${path}`, {
        method,
        redirect: "error",
        headers: {
          apikey: config.publishableKey,
          "Content-Type": "application/json",
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        },
        body: body === null ? undefined : JSON.stringify(body),
        signal: controller.signal,
      }),
      canceled,
    ]);
    if (controller.signal.aborted) throw new Error("AUTH_REQUEST_ABORTED");
    if (!response.ok) {
      const failure: unknown = await Promise.race([
        response.json().catch(() => null),
        canceled,
      ]);
      const parsed = z
        .object({
          code: z.union([z.string(), z.number()]).optional(),
          error_code: z.string().optional(),
        })
        .safeParse(failure);
      const codes = parsed.success
        ? [
            typeof parsed.data.code === "string" ? parsed.data.code : undefined,
            parsed.data.error_code,
          ].filter((value): value is string => value !== undefined)
        : [];
      const rejectedRefresh =
        codes.length > 0 &&
        codes.every((code) =>
          [
            "refresh_token_not_found",
            "refresh_token_already_used",
            "session_not_found",
            "session_expired",
            "user_banned",
            "user_not_found",
          ].includes(code),
        );
      const rateLimited = response.status === 429 || codes.some((code) =>
        code === "over_email_send_rate_limit" || code === "over_request_rate_limit");
      const otpRejected = path === "/verify" && [400, 401, 403, 422].includes(response.status)
        && codes.includes("otp_expired");
      const retryAfter = rateLimited ? response.headers.get("Retry-After") : null;
      const now = Date.now();
      const retry = retryAfter === null ? NaN : /^[0-9]+$/.test(retryAfter)
        ? now + Number(retryAfter) * 1000
        : Date.parse(retryAfter);
      throw new SupabaseDevAuthError(
        "Supabase Dev authentication failed.",
        rateLimited
          ? "rate_limited"
          : refreshing && [400, 401, 403].includes(response.status) && rejectedRefresh
            ? "invalid_session"
            : otpRejected
              ? "invalid_code"
              : "temporary",
        response.status,
        refreshing &&
          path === "/token?grant_type=refresh_token" &&
          [400, 401, 403].includes(response.status) &&
          rejectedRefresh
          ? "provider_refresh_rejected"
          : undefined,
        (body?.link_identity === true || (path === "/user" && method === "PUT" && typeof body?.email === "string")) &&
          codes.some((code) => code === "identity_already_exists" || code === "email_exists"),
        Number.isFinite(retry) && retry > now ? retry : undefined,
      );
    }
    if (response.status === 204 || path === "/logout?scope=local") return null;
    const value: unknown = await Promise.race([response.json(), canceled]);
    if (controller.signal.aborted) throw new Error("AUTH_REQUEST_ABORTED");
    return value;
  } catch (error) {
    if (error instanceof SupabaseDevAuthError) throw error;
    throw new SupabaseDevAuthError(
      "Supabase Dev authentication is unavailable.",
      "network",
    );
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", cancel);
  }
}

function sessionFromToken(
  value: unknown,
  fallbackIdentity?: AccountIdentity,
  signInMethod?: AccountSignInMethod,
): LocalSession {
  const token = tokenResponseSchema.parse(value);
  const expiresAt = new Date(Date.now() + token.expires_in * 1000).toISOString();
  const identity = identityFromToken(token, fallbackIdentity);
  const claims = identityFromAccessToken(token.access_token);
  if (
    !identity ||
    (fallbackIdentity && identity.userId !== fallbackIdentity.userId) ||
    (claims && claims.userId !== identity.userId)
  )
    throw new SupabaseDevAuthError(
      "Supabase Dev authentication returned an inconsistent identity.",
      "invalid_session",
    );
  return {
    accessToken: token.access_token,
    refreshToken: token.refresh_token,
    expiresAt,
    identity,
    ...(signInMethod ? { signInMethod } : {}),
  };
}

// Verification is provisional: only the account/adoption boundary installs a session.
export async function requestSupabaseDevEmailOtp(
  email: string,
  options: DevAuthOptions = {},
) {
  await authRequest(
    "/otp",
    {
      email: z.email().parse(email.trim()),
      create_user: options.allowRegistration !== false,
    },
    options,
  );
}

export async function verifySupabaseDevEmailOtp(
  email: string,
  code: string,
  options: DevAuthOptions = {},
): Promise<LocalSession> {
  const verifiedEmailOtpAddress = z.email().parse(email.trim());
  const value = await authRequest(
    "/verify",
    {
      email: verifiedEmailOtpAddress,
      token: z
        .string()
        .regex(/^\d{6,8}$/)
        .parse(code.trim()),
      type: "email",
    },
    options,
  );
  return { ...sessionFromToken(value, undefined, "email"), verifiedEmailOtpAddress };
}

export async function authenticateSupabaseDevProvider(
  input:
    | { provider: "apple"; idToken: string; nonce: string }
    | { provider: "google"; idToken: string; nonce: string },
  options: DevAuthOptions = {},
) {
  const credential = z
    .discriminatedUnion("provider", [
      z.strictObject({
        provider: z.literal("apple"),
        idToken: z.string().min(1),
        nonce: z.string().min(1),
      }),
      z.strictObject({
        provider: z.literal("google"),
        idToken: z.string().min(1),
        nonce: z.string().min(1),
      }),
    ])
    .parse(input);
  return sessionFromToken(
    await authRequest(
      "/token?grant_type=id_token",
      {
        provider: credential.provider,
        id_token: credential.idToken,
        nonce: credential.nonce,
      },
      options,
    ),
    undefined,
    credential.provider,
  );
}

// Apple returns this optional name only on the first authorization. Preserve it
// separately from user-confirmed Display Name and Travel Document Name.
export async function saveSupabaseDevAppleName(
  session: LocalSession,
  name: {
    givenName?: string | null;
    familyName?: string | null;
    middleName?: string | null;
  },
  options: DevAuthOptions = {},
) {
  if (!session.accessToken || !session.identity?.userId)
    throw new Error("APPLE_SESSION_REQUIRED");
  const fields = z
    .object({
      givenName: z.string().max(2000).nullable().optional(),
      familyName: z.string().max(2000).nullable().optional(),
      middleName: z.string().max(2000).nullable().optional(),
    })
    .parse(name);
  const result = z
    .object({ id: z.string() })
    .parse(
      await authRequest(
        "/user",
        { data: { apple_first_sign_in_name: fields } },
        options,
        false,
        session.accessToken,
        "PUT",
      ),
    );
  if (result.id !== session.identity.userId) throw new Error("APPLE_ACCOUNT_MISMATCH");
}

const linkedMethod = z.enum(["apple", "google", "email"]);
const identityUserSchema = z.object({
  id: z.string(),
  email: z.unknown().optional(),
  identities: z.array(z.object({
    provider: z.string(),
    identity_data: z.unknown().optional(),
    id: z.unknown().optional(),
    user_id: z.unknown().optional(),
  })),
});
const emailConnectionUserSchema = identityUserSchema.extend({
  email: z.email().nullable().optional(),
  new_email: z.email().nullable().optional(),
});

const identityEmail = z.object({ email: z.email() });
const verifiedIdentityEmail = identityEmail.extend({ email_verified: z.literal(true) });

function verifiedProviderEmail(identities: z.infer<typeof identityUserSchema>["identities"], provider: AccountSignInMethod) {
  const matches = identities.filter((identity) => identity.provider === provider);
  if (matches.length !== 1) return undefined;
  const verified = verifiedIdentityEmail.safeParse(matches[0]?.identity_data);
  return verified.success ? verified.data.email.toLowerCase() : undefined;
}

function emailIdentityStatus(identities: z.infer<typeof identityUserSchema>["identities"], currentEmail: string | null) {
  const hasEmailIdentity = identities.some((identity) => identity.provider === "email");
  const verified = verifiedProviderEmail(identities, "email");
  return {
    hasEmailIdentity,
    verifiedEmail: verified === currentEmail ? currentEmail : null,
  };
}

export async function readSupabaseDevEmailConnection(
  accessToken: string,
  accountId: string,
  options: DevAuthOptions = {},
) {
  const user = emailConnectionUserSchema.parse(
    await authRequest("/user", null, options, false, accessToken, "GET"),
  );
  if (user.id !== accountId) throw new Error("ACCOUNT_EMAIL_CONNECTION_MISMATCH");
  const currentEmail = user.email?.toLowerCase() ?? null;
  const pendingEmail = user.new_email?.toLowerCase() ?? null;
  return { currentEmail, pendingEmail, ...emailIdentityStatus(user.identities, currentEmail) };
}

const deletionEmailUserSchema = emailConnectionUserSchema.extend({
  email_confirmed_at: z.string().nullish(),
  phone: z.string().nullish(),
  phone_confirmed_at: z.string().nullish(),
});

export async function readSupabaseDevDeletionEmail(
  accessToken: string,
  accountId: string,
  options: DevAuthOptions = {},
) {
  const user = deletionEmailUserSchema.parse(
    await authRequest("/user", null, options, false, accessToken, "GET"),
  );
  if (user.id !== accountId) throw new Error("ACCOUNT_DELETION_IDENTITY_MISMATCH");
  if (!user.email_confirmed_at || user.phone?.trim() || user.phone_confirmed_at ||
      user.identities.some((identity) => identity.provider === "phone"))
    return null;
  const currentEmail = user.email?.toLowerCase() ?? null;
  const [identity] = user.identities;
  if (identity?.provider === "email" && user.identities.length === 1) {
    // Some confirmed Email-only accounts predate the identity-level verification flag.
    // The original address still requires a fresh OTP before the server accepts a request.
    const address = identityEmail.safeParse(identity.identity_data);
    return address.success && address.data.email.toLowerCase() === currentEmail ? currentEmail : null;
  }
  const email = emailIdentityStatus(user.identities, currentEmail);
  if (email.hasEmailIdentity || !currentEmail) return email.verifiedEmail;
  // This address only receives a fresh OTP for the existing Account.
  return verifiedProviderEmail(user.identities, "apple") === currentEmail ||
    verifiedProviderEmail(user.identities, "google") === currentEmail
    ? currentEmail
    : null;
}

export async function requestSupabaseDevEmailConnection(
  email: string,
  accessToken: string,
  accountId: string,
  options: DevAuthOptions & { resend?: boolean } = {},
) {
  const address = z.email().parse(email.trim().toLowerCase());
  const current = await readSupabaseDevEmailConnection(accessToken, accountId, options);
  if (current.verifiedEmail === address) return { status: "CONNECTED" } as const;
  if (options.resend) {
    if (current.pendingEmail !== address) return { status: "CHANGED" } as const;
    if (!current.currentEmail) return { status: "RESEND_UNAVAILABLE" } as const;
    // Resend the server's existing email-change challenge. Only an explicit
    // address change sends a destination to the user update endpoint.
    await authRequest("/resend", { email: current.currentEmail, type: "email_change" },
      options, false, accessToken);
    return { status: "RESENT" } as const;
  }
  if (current.hasEmailIdentity) throw new Error("ACCOUNT_EMAIL_IDENTITY_ALREADY_CONNECTED");
  if (current.currentEmail === address) return { status: "UNCHANGED" } as const;
  if (current.pendingEmail === address) return { status: "PENDING" } as const;
  const accepted = z.object({ id: z.string(), new_email: z.email() }).parse(
    await authRequest("/user", { email: address }, options, false, accessToken, "PUT"),
  );
  if (accepted.id !== accountId || accepted.new_email.toLowerCase() !== address)
    throw new Error("ACCOUNT_EMAIL_CONNECTION_MISMATCH");
  return { status: "PENDING" } as const;
}

export async function verifySupabaseDevEmailConnection(
  pendingEmail: string,
  recipientEmail: string,
  code: string,
  accessToken: string,
  accountId: string,
  options: DevAuthOptions = {},
) {
  const address = z.email().parse(pendingEmail.trim().toLowerCase());
  const recipient = z.email().parse(recipientEmail.trim().toLowerCase());
  const token = z.string().regex(/^\d{6,8}$/).parse(code.trim());
  const current = await readSupabaseDevEmailConnection(accessToken, accountId, options);
  if (current.verifiedEmail === address) return { status: "CONNECTED" } as const;
  if (current.pendingEmail !== address || (recipient !== address && recipient !== current.currentEmail))
    throw new Error("ACCOUNT_EMAIL_CHALLENGE_CHANGED");
  const result = await authRequest("/verify", { email: recipient, token, type: "email_change" }, options);
  const intermediate = z.object({
    code: z.literal("200"),
    msg: z.literal("Confirmation link accepted. Please proceed to confirm link sent to the other email"),
  }).safeParse(result);
  if (!intermediate.success) {
    const proof = tokenResponseSchema.parse(result);
    if (proof.user?.id !== accountId || proof.access_token === accessToken ||
        identityFromAccessToken(proof.access_token)?.userId !== accountId)
      throw new Error("ACCOUNT_EMAIL_CONNECTION_MISMATCH");
    // The email-change response issues a separate session. The existing session remains active.
    await revokeSupabaseDevSession(proof.access_token, options).catch(() => undefined);
  }
  const confirmed = await readSupabaseDevEmailConnection(accessToken, accountId, options);
  if (confirmed.verifiedEmail === address && !confirmed.pendingEmail)
    return { status: "CONNECTED" } as const;
  if (intermediate.success && confirmed.pendingEmail === address)
    return { status: "AWAITING_OTHER", recipient: recipient === address ? current.currentEmail : address } as const;
  throw new Error("ACCOUNT_EMAIL_CONNECTION_UNCONFIRMED");
}

async function readSupabaseDevIdentityUser(
  accessToken: string,
  accountId: string,
  options: DevAuthOptions,
) {
  const user = identityUserSchema.parse(
    await authRequest("/user", null, options, false, accessToken, "GET"),
  );
  if (user.id !== accountId) throw new Error("ACCOUNT_IDENTITY_READ_MISMATCH");
  return user;
}

export async function readSupabaseDevAppleSubject(
  accessToken: string,
  accountId: string,
  options: DevAuthOptions = {},
) {
  const user = await readSupabaseDevIdentityUser(accessToken, accountId, options);
  const matches = user.identities.filter(({ provider }) => provider === "apple");
  if (matches.length !== 1) return null;
  const identity = matches[0]!;
  const claims = z.object({ sub: z.string().min(1).max(255) }).safeParse(identity.identity_data);
  // GoTrue exposes the provider subject as id and the identity row UUID as identity_id.
  if (!claims.success || identity.id !== claims.data.sub || identity.user_id !== accountId) return null;
  return claims.data.sub;
}

function methodsFromIdentities(identities: z.infer<typeof identityUserSchema>["identities"]) {
  const methods = new Set<AccountSignInMethod>();
  for (const identity of identities) {
    const parsed = linkedMethod.safeParse(identity.provider);
    if (parsed.success) methods.add(parsed.data);
  }
  return [...methods];
}

export async function readSupabaseDevLoginMethods(
  accessToken: string,
  accountId: string,
  options: DevAuthOptions = {},
): Promise<AccountSignInMethod[]> {
  const user = await readSupabaseDevIdentityUser(accessToken, accountId, options);
  return methodsFromIdentities(user.identities);
}

export async function readSupabaseDevLoginMethodDetails(
  accessToken: string,
  accountId: string,
  options: DevAuthOptions = {},
) {
  const user = await readSupabaseDevIdentityUser(accessToken, accountId, options);
  const email = z.email().safeParse(user.email);
  const { verifiedEmail } = emailIdentityStatus(user.identities, email.success ? email.data.toLowerCase() : null);
  return {
    methods: methodsFromIdentities(user.identities),
    ...(verifiedEmail ? { emailAddress: verifiedEmail } : {}),
    oauthEmails: {
      apple: verifiedProviderEmail(user.identities, "apple"),
      google: verifiedProviderEmail(user.identities, "google"),
    },
  };
}

// Caller must explicitly authorize linking while signed into this exact Account.
export async function linkSupabaseDevProviderIdentity(
  credential: { provider: "apple" | "google"; idToken: string; nonce: string },
  current: LocalSession,
  options: DevAuthOptions = {},
) {
  const accessToken = z.string().min(1).parse(current.accessToken);
  const identity = current.identity;
  if (!identity?.userId) throw new Error("APPLE_SESSION_REQUIRED");
  const before = await readSupabaseDevLoginMethods(accessToken, identity.userId, options);
  if (before.includes(credential.provider)) return current;
  const fields = z
    .object({
      provider: z.enum(["apple", "google"]),
      idToken: z.string().min(1),
      nonce: z.string().min(1),
    })
    .parse(credential);
  sessionFromToken(
    await authRequest(
      "/token?grant_type=id_token",
      {
        provider: fields.provider,
        id_token: fields.idToken,
        nonce: fields.nonce,
        link_identity: true,
      },
      options,
      false,
      accessToken,
    ),
    identity,
  );
  const after = await readSupabaseDevLoginMethods(accessToken, identity.userId, options);
  if (!after.includes(fields.provider) || before.some((method) => !after.includes(method)))
    throw new Error("ACCOUNT_LINK_READBACK_FAILED");
  return current;
}

export function linkSupabaseDevAppleIdentity(
  credential: { provider: "apple"; idToken: string; nonce: string },
  current: LocalSession,
  options: DevAuthOptions = {},
) {
  return linkSupabaseDevProviderIdentity(credential, current, options);
}

export function signInToSupabaseDev(
  email: string,
  password: string,
  options: DevAuthOptions = {},
) {
  return tokenRequest("password", { email, password }, options);
}

export async function verifySupabaseDevEmailPassword(
  email: string,
  password: string,
  options: DevAuthOptions = {},
): Promise<LocalSession> {
  const token = await authRequest("/token?grant_type=password", { email, password }, options);
  return sessionFromToken(token, undefined, "email");
}

export function authenticateToSupabaseDev(
  email: string,
  password: string,
  options: DevAuthOptions = {},
) {
  return tokenRequest(
    "password",
    { email, password },
    {
      ...options,
      persistSession: async () => undefined,
    },
  );
}

export function refreshSupabaseDevSession(
  refreshToken: string,
  options: DevAuthOptions = {},
  fallbackIdentity?: AccountIdentity,
) {
  return tokenRequest(
    "refresh_token",
    { refresh_token: refreshToken },
    options,
    fallbackIdentity,
  );
}

export async function revalidateStoredSupabaseDevSession(options: DevAuthOptions = {}) {
  const session = await (options.readSession ?? readLocalSession)();
  if (!session?.refreshToken) return false;

  await refreshSupabaseDevSession(session.refreshToken, {
    ...options,
    persistSession: (refreshed) => (options.persistSession ?? writeLocalSession)({
      ...refreshed,
      ...(session.signInMethod ? { signInMethod: session.signInMethod } : {}),
    }),
  }, session.identity);
  return true;
}

export const signOutOfSupabaseDev = clearLocalSession;

// Revoke only this login's refresh session; local data removal stays with the coordinator.
export async function revokeSupabaseDevSession(
  accessToken: string,
  options: DevAuthOptions = {},
) {
  await authRequest(
    "/logout?scope=local",
    null,
    options,
    true,
    z.string().min(1).parse(accessToken),
  );
}

function identityFromToken(
  token: z.infer<typeof tokenResponseSchema>,
  fallback?: AccountIdentity,
) {
  const metadata = token.user?.user_metadata;
  const appleName = z
    .object({
      givenName: z.string().max(2000).nullable().optional(),
      familyName: z.string().max(2000).nullable().optional(),
      middleName: z.string().max(2000).nullable().optional(),
    })
    .safeParse(metadata?.apple_first_sign_in_name);
  const appleFirstSignInName = appleName.success
    ? appleName.data
    : fallback?.appleFirstSignInName;
  const displayName = [metadata?.display_name, metadata?.full_name, metadata?.name].find(
    (value): value is string => typeof value === "string" && Boolean(value.trim()),
  );
  if (token.user)
    return {
      userId: token.user.id,
      email: token.user.email ?? null,
      ...(appleFirstSignInName ? { appleFirstSignInName } : {}),
      displayName:
        displayName?.trim() ||
        token.user.email?.split("@")[0] ||
        fallback?.displayName ||
        "Account",
    };
  return identityFromAccessToken(token.access_token) ?? fallback ?? null;
}

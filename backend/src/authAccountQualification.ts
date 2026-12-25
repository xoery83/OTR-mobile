import { z } from "zod";
import { coreUuid } from "@/domain/trip/tripCoreV2";

export type AuthAccountClass = "NORMAL_ACCOUNT" | "ANONYMOUS" | "UNKNOWN";
// Optional only for compatibility with existing non-normal/Guest authentication ports.
export type AuthenticatedAccount = Readonly<{
  id: string;
  accountClass?: AuthAccountClass;
  googleContact?: Readonly<{ email: string; verifiedAt: string }>;
}>;

const verifiedGoogleClaims = z.object({
  email: z.email().max(254),
  email_verified: z.literal(true),
});
const authTimestamp = z.iso.datetime({ offset: true });

// Input must be the trusted Auth getUser response, never a request or decoded JWT.
export function classifySupabaseAuthAccount(user: {
  id: unknown;
  is_anonymous?: unknown;
  identities?: readonly {
    user_id?: unknown;
    provider?: unknown;
    identity_data?: unknown;
    last_sign_in_at?: unknown;
    created_at?: unknown;
  }[];
}, includeGoogleContact = false): AuthenticatedAccount | null {
  const id = coreUuid.safeParse(user.id);
  if (!id.success) return null;
  const accountClass: AuthAccountClass =
    user.is_anonymous === false
      ? "NORMAL_ACCOUNT"
      : user.is_anonymous === true
        ? "ANONYMOUS"
        : "UNKNOWN";
  const account = Object.freeze({ id: id.data, accountClass });
  if (!includeGoogleContact || accountClass !== "NORMAL_ACCOUNT" || !Array.isArray(user.identities))
    return account;
  const google = user.identities.filter((identity) => identity?.provider === "google");
  const identity = google.length === 1 ? google[0] : undefined;
  if (identity?.user_id !== id.data) return account;
  const claims = verifiedGoogleClaims.safeParse(identity.identity_data);
  const timestamp = authTimestamp.safeParse(identity.last_sign_in_at ?? identity.created_at);
  if (!claims.success || !timestamp.success) return account;
  const googleContact = Object.freeze({
    email: claims.data.email,
    verifiedAt: new Date(timestamp.data).toISOString(),
  });
  return Object.freeze({ ...account, googleContact });
}

// Classification grants no Trip/Person role, entitlement, adoption or cached Session authority.
export function isNormalAccount(user: AuthenticatedAccount) {
  return coreUuid.safeParse(user.id).success && user.accountClass === "NORMAL_ACCOUNT";
}

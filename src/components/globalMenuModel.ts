import type { AccountSignInMethod } from "@/domain/auth/localSession";
import { isTripWorkspacePath } from "./tripShellNavigation";
export type GlobalMenuModule = "TODAY" | "LEDGER" | "TRIP" | "CAPTURE" | "UPDATES";

export type GlobalMenuDestination = {
  label: "My Ledger" | "Currency";
  path: "/expenses/all-journeys" | "/expenses/currency";
};

export function contextualMenuDestinations(
  module: GlobalMenuModule,
): GlobalMenuDestination[] {
  return module === "LEDGER"
    ? [
        { label: "My Ledger", path: "/expenses/all-journeys" },
        { label: "Currency", path: "/expenses/currency" },
      ]
    : [];
}

export function moduleReturnPath(module: GlobalMenuModule) {
  if (module === "LEDGER") return "/expenses";
  if (module === "TRIP") return "/trip";
  if (module === "CAPTURE") return "/capture";
  if (module === "UPDATES") return "/updates";
  return "/";
}

export function journeyRoleLabel(role: string | null) {
  if (!role) return null;
  return role === "owner" ? "Organizer" : "Member";
}

export function accountPresentationName(account: { displayName: string; email: string | null }) {
  const name = account.displayName.trim();
  const email = account.email?.trim().toLowerCase();
  const label = name.toLowerCase();
  return name && label !== email && label !== email?.split("@")[0] ? name : null;
}

export const accountSignInLabels = {
  apple: "account.methodApple",
  google: "account.methodGoogle",
  email: "account.methodEmail",
} as const satisfies Record<AccountSignInMethod, string>;

export function maskEmail(email: string | null) {
  if (!email) return null;
  const [local, domain] = email.split("@");
  if (!local || !domain) return null;
  return `${local[0]}•••@${domain}`;
}

export function distinguishRememberedEmail(email: string | null, otherEmails: readonly (string | null)[]) {
  const masked = maskEmail(email);
  if (!email || !masked) return masked;
  const collisions = otherEmails.filter((other) => other !== email && maskEmail(other) === masked);
  if (!collisions.length) return masked;

  const [local, domain] = email.split("@");
  const localChars = Array.from(local);
  for (let length = 1; length < localChars.length - 1; length++) {
    const suffix = localChars.slice(-length).join("");
    if (collisions.every((other) => !other?.split("@")[0].endsWith(suffix))) {
      return `${localChars[0]}•••${suffix}@${domain}`;
    }
  }

  return `•••${localChars.slice(localChars.length > 1 ? 1 : 0).join("")}@${domain}`;
}

const APPROVED_DEV_ACCOUNT_IDS = new Set([
  "00000000-0000-4000-8000-000000000001",
  "00000000-0000-4000-8000-000000000002",
]);

export function isApprovedDevIdentity(identity: { userId: string }) {
  return APPROVED_DEV_ACCOUNT_IDS.has(identity.userId);
}

// Only explicit selected-Trip routes qualify a Workspace return guard.
// My Trips/Create must never borrow a historical selected Trip.
export function selectedTripMenuId(
  pathname: string,
  params: { tripId?: string; view?: string },
): string | null {
  return isTripWorkspacePath(pathname) &&
    typeof params.tripId === "string" &&
    params.tripId.length > 0 &&
    !["trips", "create"].includes(params.view ?? "")
    ? params.tripId
    : null;
}

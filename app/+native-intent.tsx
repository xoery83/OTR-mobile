import { compactTripInvitationPath, isDevTripInvitationEnvironment, readDevTripInvitationUrl, readTripInvitationParameters, tripInvitationPath } from "@/domain/trip/tripInvitationLink";

export async function redirectSystemPath({ path }: { path: string; initial: boolean }) {
  try {
    const [pathname, query] = path.split(/[?#]/, 2);
    const segments = decodeURIComponent(pathname
      .replace(/^https?:\/\/[^/]+/i, "")
      .replace(/^[a-z][a-z0-9+.-]*:\/\//i, "")).split("/");
    const route: string[] = [];
    for (const segment of segments) {
      if (segment === "..") route.pop();
      else if (segment && segment !== ".") route.push(segment);
    }
    // Other launch URLs keep Expo Router's existing handling.
    const pathRoute = route.join("/");
    const compact = pathRoute === compactTripInvitationPath.slice(1) && /^https?:\/\//i.test(path);
    if (pathRoute !== tripInvitationPath.slice(1) && !compact) return path;
    if (!query) return compact ? `${tripInvitationPath}?invalid=1` : tripInvitationPath;
    const nativeLink = path.startsWith("otrmobile://") && !path.includes("#");
    const source = nativeLink ? readTripInvitationParameters(query)
      : isDevTripInvitationEnvironment(process.env.EXPO_PUBLIC_OTR_API_BASE_URL, process.env.EXPO_PUBLIC_OTR_SYNC_TRANSPORT)
        ? readDevTripInvitationUrl(path) : null;
    if (!source) return `${tripInvitationPath}?invalid=1`;
    const { readNativeDirectedInvitePorts } = await import("@/data/auth/authRepository");
    const { generalClaimIntake } = await readNativeDirectedInvitePorts();
    const reference = await generalClaimIntake.capture(source);
    return `/trip-invitations/link?requestId=${encodeURIComponent(reference.requestId)}`;
  } catch (error) {
    if (error instanceof Error && error.message === "GENERAL_INTAKE_OWNING_ACCOUNT_REQUIRED")
      return "/trip-invitations/link?pending=account";
    if (error instanceof Error && error.message === "GENERAL_INTAKE_PENDING")
      return "/trip-invitations/link?pending=1";
    // Keep the bearer out of Route params, including on invalid or conflicting links.
    return "/trip-invitations/link?invalid=1";
  }
}

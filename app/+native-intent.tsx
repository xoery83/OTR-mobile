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
    if (route.join("/") !== "trip-invitations/link") return path;
    if (!query) return "/trip-invitations/link";
    const params = new URLSearchParams(query);
    const tripId = params.get("tripId");
    const inviteId = params.get("inviteId");
    const token = params.get("token");
    if (!path.startsWith("otrmobile://") || path.includes("#") || !tripId || !inviteId || !token ||
        ["tripId", "inviteId", "token"].some(key => params.getAll(key).length !== 1))
      return "/trip-invitations/link?invalid=1";
    const { readNativeDirectedInvitePorts } = await import("@/data/auth/authRepository");
    const { generalClaimIntake } = await readNativeDirectedInvitePorts();
    const reference = await generalClaimIntake.capture({ tripId, inviteId, token, purpose: "PERSON_CLAIM" });
    return `/trip-invitations/link?requestId=${encodeURIComponent(reference.requestId)}`;
  } catch (error) {
    if (error instanceof Error && error.message === "GENERAL_INTAKE_PENDING")
      return "/trip-invitations/link?pending=1";
    // Keep the bearer out of Route params, including on invalid or conflicting links.
    return "/trip-invitations/link?invalid=1";
  }
}

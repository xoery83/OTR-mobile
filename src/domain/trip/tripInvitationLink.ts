import devTripInvitation from "./devTripInvitation.json";

export const tripInvitationPath = "/trip-invitations/link";
export const devTripInvitationHost = devTripInvitation.host;
export const devTripInvitationOrigin = `https://${devTripInvitationHost}`;
export const tripInvitationAssociationPath = "/.well-known/apple-app-site-association";

export function isDevTripInvitationEnvironment(baseUrl: string | undefined, transport: string | undefined) {
  return transport === "dev" &&
    (baseUrl === devTripInvitationOrigin || baseUrl === `${devTripInvitationOrigin}/`);
}

export function shareTripInvitationUrl(
  input: { tripId: string; inviteId: string; token: string },
  baseUrl: string | undefined,
  transport: string | undefined,
) {
  const values = new URLSearchParams(input).toString();
  return isDevTripInvitationEnvironment(baseUrl, transport)
    ? `${devTripInvitationOrigin}${tripInvitationPath}#${values}`
    : `otrmobile://${tripInvitationPath}?${values}`;
}

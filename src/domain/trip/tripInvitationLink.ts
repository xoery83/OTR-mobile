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

export function readTripInvitationParameters(value: string) {
  const params = new URLSearchParams(value);
  const tripId = params.get("tripId");
  const inviteId = params.get("inviteId");
  const token = params.get("token");
  if (!tripId || !inviteId || !token || [...params.keys()].length !== 3 ||
      ["tripId", "inviteId", "token"].some(key => params.getAll(key).length !== 1))
    return null;
  return { tripId, inviteId, token, purpose: "PERSON_CLAIM" as const };
}

export function readDevTripInvitationUrl(value: string) {
  const prefix = `${devTripInvitationOrigin}${tripInvitationPath}#`;
  return value.startsWith(prefix) ? readTripInvitationParameters(value.slice(prefix.length)) : null;
}

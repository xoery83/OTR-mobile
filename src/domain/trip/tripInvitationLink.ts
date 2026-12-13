import devTripInvitation from "./devTripInvitation.json";

export const brandedTripInvitationPath = "/join";
export const brandedTripInvitationHost = "trip.xoery.com";
export const compactTripInvitationPath = "/j";
export const tripInvitationPath = "/trip-invitations/link";
export const devTripInvitationHost = devTripInvitation.host;
export const devTripInvitationOrigin = `https://${devTripInvitationHost}`;
export const tripInvitationAssociationPath = "/.well-known/apple-app-site-association";

// Routing hint only. The owning Backend validates the bearer and exact invitation type.
const targetedToken = /^tml1_([a-f0-9]{64})$/;
export function targetedMemberLinkToken(token: string) {
  return targetedToken.exec(token)?.[1];
}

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


// Compact links encode the two UUIDs losslessly and leave the opaque bearer intact.
const packedInvite = /^1\.([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{1,512})$/;
const inviteUuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

function encodeInviteIds(bytes: string) {
  return btoa(bytes).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function decodeInviteIds(value: string) {
  try {
    const bytes = atob(value.replaceAll("-", "+").replaceAll("_", "/") + "=");
    if (bytes.length !== 32 || encodeInviteIds(bytes) !== value) return null;
    const hex = Array.from(bytes, byte => byte.charCodeAt(0).toString(16).padStart(2, "0")).join("");
    const uuid = (id: string) => id.replace(/^(........)(....)(....)(....)(............)$/, "$1-$2-$3-$4-$5");
    return { tripId: uuid(hex.slice(0, 32)), inviteId: uuid(hex.slice(32)) };
  } catch {
    return null;
  }
}

export function compactDevTripInvitationUrl(url: string) {
  const input = readDevTripInvitationUrl(url);
  if (!input || !inviteUuid.test(input.tripId) || !inviteUuid.test(input.inviteId) ||
      !/^[A-Za-z0-9_-]{1,512}$/.test(input.token)) return url;
  const hex = (input.tripId + input.inviteId).replaceAll("-", "");
  const bytes = (hex.match(/../g) ?? []).map(pair => Number.parseInt(pair, 16));
  return `${devTripInvitationOrigin}${compactTripInvitationPath}#1.${encodeInviteIds(String.fromCharCode(...bytes))}.${input.token}`;
}
export function readDevTripInvitationUrl(value: string) {
  const prefix = `${devTripInvitationOrigin}${tripInvitationPath}#`;
  if (value.startsWith(prefix)) return readTripInvitationParameters(value.slice(prefix.length));
  const compactPrefix = `${devTripInvitationOrigin}${compactTripInvitationPath}#`;
  if (!value.startsWith(compactPrefix)) return null;
  const packed = packedInvite.exec(value.slice(compactPrefix.length));
  if (!packed || packed[0] !== value.slice(compactPrefix.length)) return null;
  const ids = decodeInviteIds(packed[1]);
  return ids ? { ...ids, token: packed[2], purpose: "PERSON_CLAIM" as const } : null;
}

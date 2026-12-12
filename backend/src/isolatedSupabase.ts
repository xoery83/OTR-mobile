import { decodeJwt } from "jose";
import { isOAuthResourceToken } from "./authResourceTokenBoundary";

export const approvedDevProjectRef = "tuqigdxrvrerfewsxqgm";

export type IsolatedSupabasePin = Readonly<{
  approvedIsolatedAuthIssuer: string;
  protectedSupabaseOrigins: readonly string[];
}>;

export function protectedSupabaseHosts(origins: readonly string[]) {
  return [
    `${approvedDevProjectRef}.supabase.co`,
    "api-dev.xoery.art",
    ...origins.map((origin) => new URL(origin).hostname.replace(/\.$/, "")),
  ];
}

export function createIsolatedSupabaseTransport(url: string, pin: IsolatedSupabasePin) {
  const target = new URL(url);
  const origin = target.origin;
  if (
    target.protocol !== "https:" || target.hostname.endsWith(".") ||
    (url !== origin && url !== origin + "/") ||
    pin.approvedIsolatedAuthIssuer !== origin + "/auth/v1" ||
    protectedSupabaseHosts(pin.protectedSupabaseOrigins).includes(target.hostname)
  )
    throw new TypeError("The MCP candidate requires its separately approved isolated Supabase origin.");

  return { origin, fetch: createOriginPinnedSupabaseFetch(origin) };
}

export function createOriginPinnedSupabaseFetch(origin: string): typeof fetch {
  return (input, init) => {
    const destination = new URL(input instanceof Request ? input.url : input);
    if (destination.protocol !== "https:" || destination.origin !== origin || destination.username || destination.password)
      return Promise.reject(new TypeError("The MCP candidate Supabase origin does not match."));
    return fetch(input, { ...init, redirect: "error" });
  };
}


export function isIsolatedSupabaseUserBearer(token: string, issuer: string) {
  if (!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token))
    return false;
  try {
    const claims = decodeJwt(token);
    // This filter only decides which credentials can reach verified GoTrue authentication.
    return claims.iss === issuer && claims.aud === "authenticated" &&
      claims.role === "authenticated" && !isOAuthResourceToken(token);
  } catch {
    return false;
  }
}

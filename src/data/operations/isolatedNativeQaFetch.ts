export async function isolatedNativeQaFetch(
  origin: string,
  url: string,
  init: RequestInit,
  assertCurrent?: () => void,
): Promise<Response> {
  const target = new URL(url);
  if (target.origin !== origin || target.username || target.password)
    throw Error("MCP_ISOLATED_QA_REQUEST_ORIGIN_MISMATCH");

  // The native Expo transport rejects redirects before forwarding the request.
  const { fetch } = await import("expo/fetch");
  assertCurrent?.();
  return fetch(target, { ...init, redirect: "error", credentials: "omit" });
}

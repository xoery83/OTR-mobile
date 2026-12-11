import { timingSafeEqual } from "node:crypto";

function equalSecret(actual, expected) {
  if (typeof actual !== "string" || typeof expected !== "string") return false;
  const a = Buffer.from(actual);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Mount only on the separately addressed, trusted HTTPS listener. */
export function createMcpIssuerHttp({
  provider,
  enabled,
  readiness,
  browser,
  browserAssets,
}) {
  const base = new URL(provider.issuer);
  if (base.pathname !== "/" || base.search || base.hash) {
    throw new TypeError("The separate issuer listener requires an origin issuer");
  }
  const callback = provider.callback();
  const interactionPrefix = "/oauth/interaction/";
  const providerRoutes = new Map([
    ["/auth", "GET"],
    ["/token", "POST"],
    ["/token/revocation", "POST"],
    ["/jwks", "GET"],
    ["/.well-known/oauth-authorization-server", "GET"],
    ["/.well-known/openid-configuration", "GET"],
    ["/session/end/confirm", "POST"],
  ]);

  return async (req, res) => {
    const fail = (status) => res.writeHead(status, { "Cache-Control": "no-store" }).end();
    if (
      !req.socket.encrypted ||
      req.headers.host !== base.host ||
      typeof req.url !== "string" ||
      !req.url.startsWith("/") ||
      req.url.startsWith("//") ||
      req.url.includes("\\")
    )
      return fail(400);

    const target = new URL(req.url, base.origin);
    if (target.origin !== base.origin || req.url !== target.pathname + target.search)
      return fail(400);
    if (!enabled()) return fail(503);

    try {
      if (target.pathname === "/healthz") {
        if (req.method !== "GET") return fail(405);
        return fail((await readiness()) ? 204 : 503);
      }
      if (browserAssets?.serve(target.pathname, req, res)) return;
      if (target.pathname.startsWith(interactionPrefix)) {
        if (req.method === "GET") return await browser.render(req, res);
        if (req.method !== "POST") return fail(405);

        if (
          req.headers.origin !== base.origin ||
          !/^application\/x-www-form-urlencoded(?:;|$)/i.test(
            req.headers["content-type"] ?? "",
          )
        ) {
          return fail(403);
        }
        const decided = await browser.verifyPost(req, res);
        if (!decided || !equalSecret(decided.claimedCsrf, decided.sessionCsrf))
          return fail(403);
        const redirect = await browser.finish(req, res, decided);
        if (!redirect) return fail(403);
        const resume = new URL(redirect);
        if (
          resume.origin !== base.origin ||
          (resume.pathname !== "/auth" &&
            !/^\/auth\/[A-Za-z0-9_-]{1,128}$/.test(resume.pathname))
        )
          return fail(503);
        if (req.headers.accept === "application/json")
          return res
            .writeHead(200, {
              "Content-Type": "application/json; charset=utf-8",
              "Cache-Control": "no-store",
              "X-Content-Type-Options": "nosniff",
            })
            .end(JSON.stringify({ resume: redirect }));
        return res
          .writeHead(303, { Location: redirect, "Cache-Control": "no-store" })
          .end();
      }

      const method = /^\/auth\/[A-Za-z0-9_-]{1,128}$/.test(target.pathname)
        ? "GET"
        : providerRoutes.get(target.pathname);
      if (
        target.pathname === "/session/end/confirm" &&
        req.headers.origin !== base.origin
      )
        return fail(403);
      if (!method) return fail(404);
      if (req.method !== method) return fail(405);
      return await callback(req, res);
    } catch {
      if (!res.headersSent) return fail(503);
      res.destroy();
    }
  };
}

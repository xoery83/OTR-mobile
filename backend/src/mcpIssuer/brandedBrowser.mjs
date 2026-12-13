import { operationApprovalIdFromUrl } from "../../../src/data/auth/mcpOperationApprovalLocation.ts";

import { mcpBrowserAppearance } from "../mcpBrowserAppearance.mjs";

const script = "/oauth/browser/app.js";
const callback = "/oauth/consent/provider-callback";

export function createMcpIssuerBrandedBrowser({
  authOrigin,
  publishableKey,
  providers,
  reviewerPasswordEnabled = false,
  javascript,
}) {
  const upstream = new URL(authOrigin);
  if (
    upstream.protocol !== "https:" ||
    upstream.origin !== authOrigin ||
    !publishableKey.startsWith("sb_publishable_") ||
    !Array.isArray(providers) ||
    providers.some((p) => p !== "google" && p !== "apple") ||
    typeof reviewerPasswordEnabled !== "boolean" ||
    !(javascript instanceof Uint8Array) ||
    !javascript.byteLength
  ) {
    throw new TypeError("Invalid branded OAuth browser configuration");
  }
  const publicConfig = Object.freeze({
    authOrigin,
    publishableKey,
    providers: [...new Set(providers)],
  });
  const body = Buffer.from(javascript);
  const headers = {
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy":
      "default-src 'none'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'",
  };
  function page(bootstrapId, data) {
    const bootstrap = JSON.stringify(data).replaceAll("<", "\\u003c");
    return (
      '<!doctype html><html><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Trip.XO</title>' +
      mcpBrowserAppearance + '</head><body><div id=root></div><script type=application/json id="' +
      bootstrapId + '">' + bootstrap + '</script><script type=module src="' + script +
      '"></script></body></html>'
    );
  }
  function contentSecurityPolicy() {
    return (
      "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src data:; connect-src 'self' " +
      authOrigin +
      "; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"
    );
  }
  return {
    // The existing Supabase SDK supplies this proof. BrowserSession validates it
    // against the verified issuer and Account before recording a binding.
    login: async (fields) => {
      const token = fields.get("auth_proof");
      return fields.getAll("auth_proof").length === 1 &&
        token?.length <= 8192 &&
        /^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)
        ? token
        : null;
    },
    render(view) {
      return page("tripxo-issuer-bootstrap", {
        ...publicConfig,
        ...(reviewerPasswordEnabled && view.kind === "LOGIN" ? { reviewerPasswordEnabled } : {}),
        view,
      });
    },
    contentSecurityPolicy,
    approvalPage(resourceOrigin) {
      return (request) => {
        const url = new URL(request.url);
        if (url.origin !== resourceOrigin) return null;
        if (url.pathname !== "/mcp/approve" && url.pathname !== script) return null;
        const responseHeaders = { ...headers, "Content-Security-Policy": contentSecurityPolicy() };
        if (request.method !== "GET")
          return new Response(null, { status: 405, headers: { ...responseHeaders, Allow: "GET" } });
        if (url.pathname === script && !url.search)
          return new Response(new Uint8Array(body), {
            headers: { ...responseHeaders, "Content-Type": "text/javascript; charset=utf-8" },
          });
        try {
          operationApprovalIdFromUrl(url);
        } catch {
          return new Response(null, { status: 400, headers: responseHeaders });
        }
        return new Response(page("tripxo-approval-bootstrap", {
          authOrigin, resourceOrigin, publishableKey,
        }), {
          headers: { ...responseHeaders, "Content-Type": "text/html; charset=utf-8" },
        });
      };
    },
    serve(path, req, res) {
      if (path !== script && path !== callback) return false;
      if (req.method !== "GET") {
        res.writeHead(405, { ...headers, Allow: "GET" }).end();
        return true;
      }
      if (path === script)
        res
          .writeHead(200, {
            ...headers,
            "Content-Type": "text/javascript; charset=utf-8",
          })
          .end(body);
      else
        res
          .writeHead(200, { ...headers, "Content-Type": "text/html; charset=utf-8" })
          .end(
            '<!doctype html><meta charset=utf-8><title>Trip.XO</title><div id=root></div><script type=module src="' +
              script +
              '"></script>',
          );
      return true;
    },
  };
}

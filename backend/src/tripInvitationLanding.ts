import devTripInvitation from "../../src/domain/trip/devTripInvitation.json";
import { createHash } from "node:crypto";
import {
  compactTripInvitationPath,
  devTripInvitationHost,
  tripInvitationAssociationPath,
  tripInvitationPath,
} from "../../src/domain/trip/tripInvitationLink";

const copyScriptFor = (compact: boolean) => `const button = document.querySelector("button");
button.addEventListener("click", async () => {
  try {
    if (!location.hash) return;
    let href = location.href;
    ${compact ? `
    const packed = /^#1\\.([A-Za-z0-9_-]{43})\\.([A-Za-z0-9_-]{1,512})$/.exec(location.hash);
    if (!packed || packed[0] !== location.hash) return;
    const ids = atob(packed[1].replace(/-/g, "+").replace(/_/g, "/") + "=");
    if (ids.length !== 32 || btoa(ids).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=$/, "") !== packed[1]) return;
    const hex = Array.from(ids, byte => byte.charCodeAt(0).toString(16).padStart(2, "0")).join("");
    const uuid = id => id.replace(/^(........)(....)(....)(....)(............)$/, "$1-$2-$3-$4-$5");
    href = location.origin + ${JSON.stringify(tripInvitationPath)} + "#tripId=" + uuid(hex.slice(0, 32)) +
      "&inviteId=" + uuid(hex.slice(32)) + "&token=" + packed[2];` : ""}
    await navigator.clipboard.writeText(href);
    document.querySelector("output").textContent = button.dataset.success;
  } catch {
    document.querySelector("output").textContent = button.dataset.unavailable;
  }
});`;
const landingScripts = [false, true].map(compact => {
  const script = copyScriptFor(compact);
  return { script, hash: createHash("sha256").update(script).digest("base64") };
});
const headers = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow",
};

export function tripInvitationLanding(request: Request, url: URL): Response | null {
  const { pathname } = url;
  const compact = pathname === compactTripInvitationPath;
  if (!compact && pathname !== tripInvitationPath && pathname !== tripInvitationAssociationPath) return null;
  if (url.host !== devTripInvitationHost || url.search)
    return new Response(null, { status: 404, headers });
  if (request.method !== "GET" && request.method !== "HEAD")
    return new Response(null, { status: 405, headers: { ...headers, Allow: "GET, HEAD" } });

  if (pathname === tripInvitationAssociationPath) {
    const association = { applinks: { details: [{
      appIDs: [`${devTripInvitation.teamId}.${devTripInvitation.bundleId}`],
      components: [{ "/": tripInvitationPath }, { "/": compactTripInvitationPath }],
    }] } };
    return new Response(request.method === "HEAD" ? null : JSON.stringify(association), {
      headers: { ...headers, "Content-Type": "application/json" },
    });
  }
  const { script, hash } = landingScripts[compact ? 1 : 0];
  const zh = /^zh\b/i.test(request.headers.get("Accept-Language") ?? "");
  const copy = zh ? {
    lang: "zh-Hans", title: "行程邀请", button: "复制邀请链接",
    hint: "如果链接未打开 OTR Mobile，请复制链接，然后在应用中打开「设置」→「打开邀请链接」，粘贴后继续。",
    copied: "已复制链接。", fallback: "请通过浏览器的分享菜单复制链接。",
  } : {
    lang: "en", title: "Trip invitation", button: "Copy invitation link",
    hint: "If the link does not open OTR Mobile, copy it. In the app, go to Settings → Open invitation link and paste it to continue.",
    copied: "Link copied.", fallback: "Use your browser’s share menu to copy the link.",
  };
  return new Response(request.method === "HEAD" ? null : `<!doctype html>
<html lang="${copy.lang}"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${copy.title}</title><main><h1>${copy.title}</h1><p>${copy.hint}</p>
<button type="button" data-success="${copy.copied}" data-unavailable="${copy.fallback}">${copy.button}</button>
<output aria-live="polite"></output></main><script>${script}</script></html>`, {
    headers: {
      ...headers,
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": `default-src 'none'; script-src 'sha256-${hash}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    },
  });
}

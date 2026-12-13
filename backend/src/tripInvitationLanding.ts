import { createHash } from "node:crypto";
import brandIcon from "../../assets/TripXO-AppIcon.png";
import devTripInvitation from "../../src/domain/trip/devTripInvitation.json";
import {
  brandedTripInvitationHost, brandedTripInvitationPath, compactTripInvitationPath,
  devTripInvitationHost, devTripInvitationOrigin, tripInvitationAssociationPath, tripInvitationPath,
} from "../../src/domain/trip/tripInvitationLink";
import { darkPalette, lightPalette } from "../../src/ui/palette";
import { tripInvitationPreviewPath } from "./tripInvitationPreview";
import { invitationPageScript } from "./tripInvitationLandingScript";

export const tripInvitationBrandPath = "/trip-invitations/brand.png";
const protection = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow",
};
const copy = {
  en: {
    title: "You’re invited to a trip",
    valid: "Trip invitation", generic: "Open Trip.XO to review and accept this invitation.",
    accept: "Accept invitation", openApp: "Open Trip.XO", copied: "Invitation link copied.",
    copy: "Copy invitation link", paste: "If the app does not open, copy the invitation link and paste it in Trip.XO under Settings → Open invitation link.",
    continueInApp: "Copy this invitation link so you can paste it in Trip.XO. If an earlier invitation is already open in the app, finish it first.",
    install: "After installing Trip.XO on iPhone or iPad, return to the original message and tap the invitation again.",
    beta: "Install Trip.XO Beta with TestFlight",
    wechatTitle: "Open in your browser",
    wechat: "Tap ••• in the upper-right corner and choose Open in browser if WeChat doesn’t open Trip.XO.",
    inApp: "If this app cannot open Trip.XO, use its menu to open the invitation in your browser.",
    targeted: "Sign in to Trip.XO to review this invitation.",
    loading: "Checking this invitation…", expired: "This invitation has expired.",
    unavailable: "This invitation is no longer available.",
    temporary: "The invitation summary is temporarily unavailable. You can still try opening Trip.XO.",
    description: "Review a travel invitation and continue in Trip.XO.",
    help: "Ask your trip organizer for a new invitation.",
    copyFailed: "Use your browser’s share menu to copy the link.",
    issuer: "{name} invited you to a trip", people: "Travelers", joined: "Joined", days: "Days",
    toggle: "中文",
  },
  "zh-Hans": {
    title: "你收到了一份旅行邀请",
    valid: "旅行邀请", generic: "打开 Trip.XO 查看并接受邀请。",
    accept: "接受邀请", openApp: "打开 Trip.XO", copied: "已复制邀请链接。",
    copy: "复制邀请链接", paste: "如果应用没有打开，请复制邀请链接，然后在 Trip.XO 的「设置」→「打开邀请链接」粘贴。",
    continueInApp: "请先复制此邀请链接，再到 Trip.XO 中粘贴。如果应用里还有一条待处理的邀请，请先处理那条邀请。",
    install: "在 iPhone 或 iPad 安装 Trip.XO 后，请返回原来的消息并重新点击邀请链接。",
    beta: "通过 TestFlight 安装 Trip.XO Beta",
    wechatTitle: "在浏览器中打开",
    wechat: "如果微信没有打开 Trip.XO，请点击右上角「⋯」，选择「在浏览器打开」。",
    inApp: "如果当前应用无法打开 Trip.XO，请通过应用菜单在浏览器中打开邀请。",
    targeted: "请在 Trip.XO 中登录并查看这份邀请。",
    loading: "正在检查邀请…", expired: "这份邀请已过期。",
    unavailable: "这份邀请已不可用。",
    temporary: "暂时无法加载邀请摘要。你仍可尝试打开 Trip.XO。",
    description: "查看旅行邀请，并在 Trip.XO 中继续。",
    help: "请向旅行组织者索取新的邀请。",
    copyFailed: "请通过浏览器的分享菜单复制链接。",
    issuer: "{name} 邀请你一起旅行", people: "同行人数", joined: "已加入", days: "天数",
    toggle: "EN",
  },
};
const theme = (palette: typeof darkPalette) => `--background:${palette.background};--surface:${palette.surface};--text:${palette.textPrimary};--muted:${palette.textSecondary};--line:${palette.separator};--accent:${palette.accent};--on-accent:${palette.onAccent};--tint:${palette.accentSurface};`;
const pageStyle = `
:root{${theme(lightPalette)} color-scheme:light dark}
@media(prefers-color-scheme:dark){:root{${theme(darkPalette)}}}
*{box-sizing:border-box}
[hidden]{display:none!important}
body{margin:0;background:var(--background);color:var(--text);font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
header{background:var(--surface);border-bottom:1px solid var(--line)}
.bar{margin:auto;max-width:640px;padding:14px 20px;display:flex;gap:12px;align-items:center}
.logo{width:46px;height:46px;border-radius:12px}
.brand{flex:1;min-width:0}
.brand strong{font-size:20px}
.brand small,.muted{display:block;color:var(--muted);font-size:14px}
main{max-width:640px;margin:auto;padding:26px max(16px,env(safe-area-inset-right)) max(30px,env(safe-area-inset-bottom)) max(16px,env(safe-area-inset-left))}
h1{font-size:clamp(24px,6vw,34px);line-height:1.2;margin:0 0 10px;overflow-wrap:anywhere}
h2{line-height:1.25;margin:0 0 10px;overflow-wrap:anywhere}
p{margin:0 0 12px;overflow-wrap:anywhere}
.intro{text-align:center;margin:0 0 22px}
.card,.browser{border-radius:20px;padding:20px;margin-bottom:16px}
.card{background:var(--surface);border:1px solid var(--line)}
.browser{background:var(--tint);margin-bottom:22px}
.browser strong{display:block;color:var(--accent);margin-bottom:5px}
.browser p{margin:0;color:var(--muted)}
.stats{display:flex;gap:8px;flex-wrap:wrap;margin:14px 0 0}
.stat{background:var(--background);border-radius:12px;padding:10px 12px;flex:1;min-width:84px;text-align:center}
.stat dd{margin:0;font-size:20px;font-weight:600}
.stat dt{font-size:13px;color:var(--muted)}
.primary{display:flex;min-height:48px;align-items:center;justify-content:center;text-decoration:none;border-radius:14px;background:var(--accent);color:var(--on-accent);font-weight:650;padding:10px 18px;text-align:center}
.install{text-align:center;margin:16px 0}
.secondary{display:flex;min-height:44px;align-items:center;justify-content:center;text-align:center;color:var(--accent)}
button{min-height:44px;color:var(--accent);border:0;background:transparent;font:inherit;cursor:pointer;padding:6px 10px}
footer{text-align:center;border-top:1px solid var(--line);padding-top:8px;margin-top:16px}
output{display:block;color:var(--muted);min-height:1.4em;font-size:14px}
a:focus-visible,button:focus-visible{outline:2px solid var(--accent);outline-offset:3px}
`;

const sha = (value: string) => createHash("sha256").update(value).digest("base64");
const styleHash = sha(pageStyle);
const escape = (value: string) => value.replace(/[&<>"']/g, ch =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch] ?? ch,
);
type Language = keyof typeof copy;
const pages = new Map<string, { html: string; scriptHash: string }>();

function installUrl(): string | null {
  const url = process.env.OTR_TRIP_XO_TESTFLIGHT_LINK;
  return url && /^https:\/\/testflight\.apple\.com\/join\/[A-Za-z0-9]{6,12}$/.test(url) ? url : null;
}

function page(language: Language, install: string | null) {
  const cacheKey = JSON.stringify([language, install]);
  const cached = pages.get(cacheKey);
  if (cached) return cached;
  const message = copy[language];
  const script = invitationPageScript(copy, devTripInvitationOrigin, tripInvitationPreviewPath, tripInvitationPath, compactTripInvitationPath);
  const html = `<!doctype html>
<html lang="${language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>Trip.XO · ${message.valid}</title><meta name="description" content="${message.description}">
<meta property="og:type" content="website"><meta property="og:site_name" content="Trip.XO">
<meta property="og:title" content="Trip.XO · ${message.valid}"><meta property="og:description" content="${message.description}">
<meta property="og:image" content="${devTripInvitationOrigin}${tripInvitationBrandPath}">
<style>${pageStyle}</style></head><body>
<header><div class="bar"><img class="logo" src="${tripInvitationBrandPath}" alt="" width="46" height="46"><div class="brand"><strong>Trip.XO</strong><small>Trip eXplore &amp; Organize</small></div>
<button type="button" id="language">${message.toggle}</button></div></header>
<main>
<aside class="browser" id="wechat" hidden><strong data-copy="wechatTitle">${message.wechatTitle}</strong><p id="browser-hint" data-copy="wechat">${message.wechat}</p></aside>
<div class="intro"><h1 id="intro">${message.title}</h1><p class="muted" data-copy="generic">${message.generic}</p></div>
<section class="card" id="preview" hidden><h2 id="trip"></h2><p class="muted" id="destination" hidden></p><p class="muted" id="dates" hidden></p><dl class="stats" id="stats" hidden></dl></section>
<p id="status" aria-live="polite" data-status="loading">${message.loading}</p>
<a class="primary" id="accept" data-copy="accept" hidden>${message.accept}</a>
<p class="muted" id="handoff" data-copy="continueInApp" hidden></p>
<section class="install" id="install" hidden>${install ? `<a class="secondary" data-copy="beta" href="${escape(install)}" rel="noreferrer">${message.beta}</a>` : ""}
<p class="muted" data-copy="install">${message.install}</p></section>
<footer id="fallback" hidden><button type="button" id="copy" data-copy="copy">${message.copy}</button><output aria-live="polite"></output>
<p class="muted" data-copy="paste">${message.paste}</p></footer>
<noscript><p class="muted">${message.paste}</p></noscript>
</main><script>${script}</script></body></html>`;
  const result = { html, scriptHash: sha(script) };
  // Install configuration is immutable for a running process.
  if (pages.size < 4) pages.set(cacheKey, result);
  return result;
}

export function isTripInvitationLandingHost(url: URL) {
  return url.host === devTripInvitationHost ||
    (process.env.OTR_TRIP_XO_BRAND_LANDING === "true" && url.host === brandedTripInvitationHost);
}

export function tripInvitationLanding(request: Request, url: URL): Response | null {
  const { pathname } = url;
  const invitation = [tripInvitationPath, compactTripInvitationPath, brandedTripInvitationPath].includes(pathname);
  if (!invitation && pathname !== tripInvitationAssociationPath && pathname !== tripInvitationBrandPath) return null;
  if (!isTripInvitationLandingHost(url) || url.search)
    return new Response(null, { status: 404, headers: protection });
  if (request.method !== "GET" && request.method !== "HEAD")
    return new Response(null, { status: 405, headers: { ...protection, Allow: "GET, HEAD" } });

  if (pathname === tripInvitationAssociationPath) {
    const paths = url.host === devTripInvitationHost ? [tripInvitationPath, compactTripInvitationPath] : [];
    const association = { applinks: { details: paths.length ? [{
      appIDs: [`${devTripInvitation.teamId}.${devTripInvitation.bundleId}`],
      components: paths.map(path => ({ "/": path })),
    }] : [] } };
    return new Response(request.method === "HEAD" ? null : JSON.stringify(association), {
      headers: { ...protection, "Content-Type": "application/json" },
    });
  }
  if (pathname === tripInvitationBrandPath) {
    const embedded: unknown = brandIcon;
    const bytes = Buffer.from(typeof embedded === "string" ? embedded.split(",", 2)[1] ?? "" : "", "base64");
    return new Response(request.method === "HEAD" ? null : new Uint8Array(bytes), {
      headers: { ...protection, "Content-Type": "image/png" },
    });
  }

  const language = /^zh\b/i.test(request.headers.get("Accept-Language") ?? "") ? "zh-Hans" : "en";
  const { html, scriptHash } = page(language, installUrl());
  return new Response(request.method === "HEAD" ? null : html, {
    headers: {
      ...protection,
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": `default-src 'none'; script-src 'sha256-${scriptHash}'; style-src 'sha256-${styleHash}'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    },
  });
}

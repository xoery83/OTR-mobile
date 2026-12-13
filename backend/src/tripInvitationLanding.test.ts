import { createHash } from "node:crypto";
import { runInNewContext } from "node:vm";
import { compactDevTripInvitationUrl, shareTripInvitationUrl } from "../../src/domain/trip/tripInvitationLink";
import { afterEach, expect, it, vi } from "vitest";
import { tripInvitationLanding } from "./tripInvitationLanding";

function get(path: string, init?: RequestInit) {
  const url = new URL(path, "http://api-dev.xoery.art");
  return tripInvitationLanding(new Request(url, init), url);
}

it("serves a private-cache web fallback with no remote script and no browser-to-scheme bearer forwarding", async () => {
  const response = get("/trip-invitations/link", { headers: { "Accept-Language": "zh-CN" } })!;
  const text = await response.text();
  expect(response.status).toBe(200);
  expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
  expect(response.headers.get("Cache-Control")).toContain("no-store");
  expect(response.headers.get("Location")).toBeNull();
  expect(text).toContain("复制邀请链接");
  expect(text).not.toMatch(/otrmobile:[^"\s]*[?#]/);
  const inline = text.match(/<script>([\s\S]+)<\/script>/)?.[1] ?? "";
  const hash = createHash("sha256").update(inline).digest("base64");
  expect(response.headers.get("Content-Security-Policy")).toContain(`script-src 'sha256-${hash}'`);
  const rejected = get("/trip-invitations/link?token=never-in-a-query");
  expect(rejected?.status).toBe(404);
  expect(await rejected?.text()).toBe("");
});

it("limits app association to the existing OTR bundle and only the two exact landing paths", async () => {
  const path = "/.well-known/apple-app-site-association";
  const response = get(path)!;
  expect(response.headers.get("Content-Type")).toBe("application/json");
  expect(await response.json()).toEqual({
    applinks: { details: [{ appIDs: ["3K49Z2Q5X7.art.xoery.otr"], components: [{ "/": "/trip-invitations/link" }, { "/": "/j" }] }] },
  });
  expect(get("http://foreign.example" + path)?.status).toBe(404);
  expect(get("/trip-invitations/link", { method: "POST" })?.status).toBe(405);
  expect(await get(path, { method: "HEAD" })?.text()).toBe("");
  expect(get("/health")).toBeNull();
});

it.each([
  { browser: "MicroMessenger", brand: false },
  { browser: "CriOS", brand: false },
  { browser: "Safari", brand: true },
])("preserves the same invitation when opening or copying from $browser", async ({ browser, brand }) => {
  const input = {
    tripId: "11111111-1111-4111-8111-111111111111",
    inviteId: "22222222-2222-4222-8222-222222222222",
    token: "synthetic-token",
  };
  const original = shareTripInvitationUrl(input, "https://api-dev.xoery.art", "dev");
  const compact = new URL(compactDevTripInvitationUrl(original));
  const landing = brand ? new URL(`https://trip.xoery.com/join${compact.hash}`) : compact;
  if (brand) vi.stubEnv("OTR_TRIP_XO_BRAND_LANDING", "true");
  const response = tripInvitationLanding(new Request(landing), landing)!;
  const html = await response.text();
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toContain("no-store");
  expect(html).not.toContain(input.token);
  expect(html).not.toMatch(/otrmobile:[^"\s]*[?#]/);
  const script = html.match(/<script>([\s\S]+)<\/script>/)?.[1] ?? "";
  expect(response.headers.get("Content-Security-Policy")).toContain(
    createHash("sha256").update(script).digest("base64"),
  );
  const node = () => ({
    addEventListener: vi.fn(), dataset: { copy: undefined as string | undefined }, hidden: false, textContent: "", href: "",
    replaceChildren: vi.fn(), append: vi.fn(), removeAttribute: vi.fn(), childElementCount: 0,
  });
  const nodes = new Map<string, ReturnType<typeof node>>();
  const getNode = (key: string) => {
    if (!nodes.has(key)) nodes.set(key, node());
    return nodes.get(key)!;
  };
  const writeText = vi.fn();
  const fetcher = vi.fn(async () => Response.json({ status: "VALID", tripName: "Sample trip" }));
  const listeners = new Map<string, () => void>();
  runInNewContext(script, {
    document: { documentElement: { lang: "en" }, getElementById: getNode, createElement: node,
      querySelector: getNode, querySelectorAll: () => [] },
    location: landing,
    navigator: { clipboard: { writeText }, userAgent: browser },
    atob, btoa, URLSearchParams, AbortController, setTimeout, clearTimeout, fetch: fetcher,
    addEventListener: (event: string, handler: () => void) => listeners.set(event, handler),
  });
  await vi.waitFor(() => expect(getNode("trip").textContent).toBe("Sample trip"));
  const onClick = getNode("copy").addEventListener.mock.calls[0][1];
  await onClick();
  expect(writeText).toHaveBeenCalledExactlyOnceWith(original);
  const accept = getNode("accept");
  if (brand) {
    expect(accept.href).toBe(original);
    expect(new URL(accept.href).origin).not.toBe(landing.origin);
  } else {
    expect(accept.href).toBe("otrmobile:///trip-invitations/link");
    expect(accept.dataset.copy).toBe("openApp");
    expect(getNode("handoff").hidden).toBe(false);
    writeText.mockRejectedValueOnce(new Error("Clipboard access denied"));
    await onClick();
    expect(getNode("output").textContent).toMatch(/copy/i);
    expect(accept.addEventListener).not.toHaveBeenCalled();
    expect(accept.href).toBe("otrmobile:///trip-invitations/link");
  }
  expect(getNode("wechat").hidden).toBe(browser !== "MicroMessenger");
  expect(fetcher).toHaveBeenCalledWith("/trip-invitations/preview", expect.objectContaining({
    method: "POST", credentials: "omit", referrerPolicy: "no-referrer", body: JSON.stringify({ link: compact.href }),
  }));
  landing.hash = "#invalid";
  listeners.get("hashchange")?.();
  expect(getNode("preview").hidden).toBe(true);
  expect(getNode("accept").hidden).toBe(true);
  expect(fetcher).toHaveBeenCalledOnce();
  expect(get("/j?token=never-in-a-query")?.status).toBe(404);
});

afterEach(() => vi.unstubAllEnvs());

it("renders brand metadata without trip data and only shows qualified installation links", async () => {
  const html = async () => get("/join")!.text();
  const source = await html();
  expect(source).toContain("Trip.XO");
  expect(source).toContain("Accept invitation");
  expect(source).toContain('property="og:image"');
  expect(source).not.toContain("OTR Mobile");
  expect(source).not.toContain("testflight.apple.com");
  vi.stubEnv("OTR_TRIP_XO_TESTFLIGHT_LINK", "https://lookalike.example/join/fake123");
  expect(await html()).not.toContain("lookalike.example");
  vi.stubEnv("OTR_TRIP_XO_TESTFLIGHT_LINK", "https://testflight.apple.com/join/SYNTH123");
  expect(await html()).toContain('href="https://testflight.apple.com/join/SYNTH123"');
});

it("keeps the unqualified brand host closed and uses a web-only bridge when enabled", async () => {
  const url = new URL("https://trip.xoery.com/join");
  expect(tripInvitationLanding(new Request(url), url)?.status).toBe(404);
  vi.stubEnv("OTR_TRIP_XO_BRAND_LANDING", "true");
  expect(tripInvitationLanding(new Request(url), url)?.status).toBe(200);
  const association = new URL("/.well-known/apple-app-site-association", url);
  expect(await tripInvitationLanding(new Request(association), association)?.json()).toEqual({ applinks: { details: [] } });
});


it("opens a targeted link in Trip.XO without sending its token to the general preview", async () => {
  const input = {
    tripId: "11111111-1111-4111-8111-111111111111",
    inviteId: "22222222-2222-4222-8222-222222222222",
    token: "tml1_" + "b".repeat(64),
  };
  const original = shareTripInvitationUrl(input, "https://api-dev.xoery.art", "dev");
  const landing = new URL(compactDevTripInvitationUrl(original));
  const response = tripInvitationLanding(new Request(landing), landing)!;
  const html = await response.text();
  expect(html).not.toContain(input.token);
  const script = html.match(/<script>([\s\S]+)<\/script>/)?.[1] ?? "";
  const node = () => ({
    addEventListener: vi.fn(), dataset: { copy: undefined as string | undefined }, hidden: false, textContent: "", href: "",
    replaceChildren: vi.fn(), append: vi.fn(), removeAttribute: vi.fn(), childElementCount: 0,
  });
  const nodes = new Map<string, ReturnType<typeof node>>();
  function getNode(key: string) {
    if (!nodes.has(key)) nodes.set(key, node());
    return nodes.get(key)!;
  }
  const writeText = vi.fn();
  const fetcher = vi.fn();
  runInNewContext(script, {
    document: { documentElement: { lang: "en" }, getElementById: getNode, createElement: node,
      querySelector: getNode, querySelectorAll: () => [] },
    location: landing,
    navigator: { clipboard: { writeText }, userAgent: "MicroMessenger" },
    atob, btoa, URLSearchParams, AbortController, setTimeout, clearTimeout, fetch: fetcher,
    addEventListener: vi.fn(),
  });
  expect(getNode("accept").hidden).toBe(false);
  expect(getNode("accept").href).toBe("otrmobile:///trip-invitations/link");
  expect(getNode("status").textContent).toMatch(/sign in/i);
  expect(getNode("preview").hidden).toBe(true);
  expect(fetcher).not.toHaveBeenCalled();
  await getNode("copy").addEventListener.mock.calls[0][1]();
  expect(writeText).toHaveBeenCalledExactlyOnceWith(original);
});

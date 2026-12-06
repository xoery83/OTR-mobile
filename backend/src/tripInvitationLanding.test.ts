import { createHash } from "node:crypto";
import { runInNewContext } from "node:vm";
import { compactDevTripInvitationUrl, shareTripInvitationUrl } from "../../src/domain/trip/tripInvitationLink";
import { expect, it, vi } from "vitest";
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
  expect(text).not.toContain("otrmobile:");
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

it("copies the compatible full link entirely inside the browser for compact URLs", async () => {
  const input = {
    tripId: "11111111-1111-4111-8111-111111111111",
    inviteId: "22222222-2222-4222-8222-222222222222",
    token: "synthetic-token",
  };
  const original = shareTripInvitationUrl(input, "https://api-dev.xoery.art", "dev");
  const compact = new URL(compactDevTripInvitationUrl(original));
  const response = get(compact.pathname)!;
  const html = await response.text();
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toContain("no-store");
  expect(html).not.toContain(input.token);
  expect(html).not.toContain("otrmobile:");
  const script = html.match(/<script>([\s\S]+)<\/script>/)?.[1] ?? "";
  expect(response.headers.get("Content-Security-Policy")).toContain(
    createHash("sha256").update(script).digest("base64"),
  );
  const button = { addEventListener: vi.fn(), dataset: {} };
  const writeText = vi.fn();
  const output = {};
  runInNewContext(script, {
    document: { querySelector: (selector: string) => selector === "button" ? button : output },
    location: compact,
    navigator: { clipboard: { writeText } },
    atob, btoa,
  });
  const onClick = button.addEventListener.mock.calls[0][1];
  await onClick();
  expect(writeText).toHaveBeenCalledExactlyOnceWith(original);
  compact.hash = "#1.invalid.synthetic-token";
  await onClick();
  expect(writeText).toHaveBeenCalledOnce();
  expect(get("/j?token=never-in-a-query")?.status).toBe(404);
});

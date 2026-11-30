import { createHash } from "node:crypto";
import { expect, it } from "vitest";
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

it("limits app association to the existing OTR bundle and one exact landing path", async () => {
  const path = "/.well-known/apple-app-site-association";
  const response = get(path)!;
  expect(response.headers.get("Content-Type")).toBe("application/json");
  expect(await response.json()).toEqual({
    applinks: { details: [{ appIDs: ["3K49Z2Q5X7.art.xoery.otr"], components: [{ "/": "/trip-invitations/link" }] }] },
  });
  expect(get("http://foreign.example" + path)?.status).toBe(404);
  expect(get("/trip-invitations/link", { method: "POST" })?.status).toBe(405);
  expect(await get(path, { method: "HEAD" })?.text()).toBe("");
  expect(get("/health")).toBeNull();
});

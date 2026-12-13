import assert from "node:assert/strict";
import test from "node:test";
import { darkPalette, lightPalette } from "../../../src/ui/palette.ts";
import { createMcpIssuerBrandedBrowser } from "./brandedBrowser.mjs";

const authOrigin = "https://auth.example.invalid";
const resourceOrigin = "https://resource.example.invalid";
const id = "16816f4b-1f55-4fa5-bb78-d2f5fb970fc3";
const expected = resourceOrigin + "/mcp/approve?approval_id=" + id;

test("approval page separates Auth and Resource, with the existing ChatGPT attribution support", async () => {
  const javascript = Buffer.from("/* isolated browser fixture */");
  const browser = createMcpIssuerBrandedBrowser({
    authOrigin,
    publishableKey: "sb_publishable_candidate_fixture",
    providers: [],
    javascript,
  });
  assert.match(browser.contentSecurityPolicy(), /style-src 'unsafe-inline'/);
  const signIn = browser.render({ state: "LOGIN" });
  assert.ok(signIn.includes("html{color-scheme:light dark}"));
  assert.ok(signIn.includes(
    `body{background:linear-gradient(160deg,${lightPalette.tripIntroduction},${lightPalette.background} 72%)}`,
  ));
  assert.ok(signIn.includes(
    `@media(prefers-color-scheme:dark){body{background:linear-gradient(160deg,${darkPalette.tripIntroduction},${darkPalette.background} 72%)}}`,
  ));
  const handle = browser.approvalPage(resourceOrigin);
  const result = handle(new Request(expected + "&utm_source=chatgpt.com"));
  assert.equal(result.status, 200);
  assert.equal(result.headers.get("referrer-policy"), "no-referrer");
  assert.match(result.headers.get("content-security-policy"), /connect-src 'self' https:\/\/auth.example.invalid/);
  const html = await result.text();
  assert.equal(/<style>[^<]+<\/style>/.exec(html)?.[0], /<style>[^<]+<\/style>/.exec(signIn)?.[0]);
  const match = /id="tripxo-approval-bootstrap">([^<]+)<\/script>/.exec(html);
  assert.deepEqual(JSON.parse(match[1]), {
    authOrigin,
    resourceOrigin,
    publishableKey: "sb_publishable_candidate_fixture",
  });
  const asset = handle(new Request(resourceOrigin + "/oauth/browser/app.js"));
  assert.equal(await asset.text(), javascript.toString());
  assert.equal(handle(new Request(expected + "&approval_id=" + id)).status, 400);
  assert.equal(handle(new Request(expected + "&unrecognized=1")).status, 400);
  assert.equal(handle(new Request(expected, { method: "POST" })).status, 405);
  assert.equal(handle(new Request(expected.replace(resourceOrigin, authOrigin))), null);
});


test("exposes the optional reviewer password entry only on enabled Issuer login views", () => {
  const browserUi = {
    authOrigin,
    publishableKey: "sb_publishable_candidate_fixture",
    providers: ["google", "apple"],
    javascript: Buffer.from("/* isolated browser fixture */"),
  };
  const normal = createMcpIssuerBrandedBrowser(browserUi);
  const reviewer = createMcpIssuerBrandedBrowser({ ...browserUi, reviewerPasswordEnabled: true });
  assert.doesNotMatch(normal.render({ kind: "LOGIN" }), /reviewerPasswordEnabled/);
  assert.match(reviewer.render({ kind: "LOGIN" }), /"reviewerPasswordEnabled":true/);
  assert.doesNotMatch(reviewer.render({ kind: "CONSENT" }), /reviewerPasswordEnabled/);
  assert.throws(() => createMcpIssuerBrandedBrowser({
    ...browserUi, reviewerPasswordEnabled: "true",
  }), TypeError);
});

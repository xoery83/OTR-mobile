import { afterEach, expect, it, vi } from "vitest";
import { createIssuerBrowserRepository, issuerBootstrap } from "../../../browser/auth-consent/issuerRepository";

const authOrigin = "https://hosted-auth.example.invalid";
const issuer = "https://issuer.example.invalid";
const path = "/oauth/interaction/synthetic";
const password = "synthetic-test-password";
const email = "reviewer@example.invalid";

function bootstrap(reviewerPasswordEnabled?: true) {
  return issuerBootstrap.parse({
    authOrigin,
    publishableKey: "sb_publishable_fixture",
    providers: [],
    ...(reviewerPasswordEnabled ? { reviewerPasswordEnabled } : {}),
    view: {
      kind: "LOGIN",
      action: path,
      csrf: "a".repeat(43),
      clientName: "Demo",
      redirectUri: "https://client.example.invalid/callback",
      scope: "openid",
      expiresAt: Date.now() + 60000,
    },
  });
}

afterEach(() => vi.unstubAllGlobals());

it("only sends a password to the configured Auth origin and posts only the Auth proof to the issuer", async () => {
  const accessToken = "synthetic.access.token";
  const refreshToken = "synthetic-refresh-token";
  const send = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({
      access_token: accessToken,
      refresh_token: refreshToken,
      token_type: "bearer",
      expires_in: 900,
      user: { id: "3b372037-536b-49af-a00e-c02fea103d1b", email, aud: "authenticated" },
    }))
    .mockResolvedValueOnce(Response.json({ resume: issuer + "/auth" }));
  vi.stubGlobal("fetch", send);
  const repository = createIssuerBrowserRepository(bootstrap(true), issuer);
  await expect(repository.signInWithPassword!(email, password)).resolves.toEqual({
    kind: "REDIRECT", url: issuer + "/auth",
  });
  expect(send).toHaveBeenCalledTimes(2);
  const [target, exchange] = send.mock.calls[0];
  expect(target).toBe(authOrigin + "/auth/v1/token?grant_type=password");
  expect(exchange).toMatchObject({ method: "POST", credentials: "omit", redirect: "error" });
  expect(JSON.parse(String(exchange?.body))).toMatchObject({ email, password });
  const [interaction, submit] = send.mock.calls[1];
  expect(interaction).toBe(path);
  expect(Object.fromEntries(submit?.body as URLSearchParams)).toEqual({
    action: "login", auth_proof: accessToken, csrf: "a".repeat(43),
  });
  await repository.close();
});

it("keeps a rejected password at sign-in and never attempts to continue the issuer interaction", async () => {
  const send = vi.fn<typeof fetch>().mockResolvedValueOnce(
    Response.json({ error_code: "invalid_credentials", msg: "Invalid login credentials" }, { status: 400 }),
  );
  vi.stubGlobal("fetch", send);
  const disabled = createIssuerBrowserRepository(bootstrap(), issuer);
  expect(disabled.signInWithPassword).toBeUndefined();
  const enabled = createIssuerBrowserRepository(bootstrap(true), issuer);
  await expect(enabled.signInWithPassword!(email, password)).rejects.toMatchObject({ code: "PASSWORD_FAILED" });
  expect(send).toHaveBeenCalledTimes(1);
  await enabled.close();
  await disabled.close();
});

import { Readable } from "node:stream";
import type { IncomingMessage, ServerResponse } from "node:http";
import { expect, it, vi } from "vitest";
import { createMcpIssuerBrowserSession } from "./browserSession";

const issuer = "https://issuer.example.invalid";
const resource = "https://mcp.example.invalid/mcp";
const redirectUri = "https://client.example.invalid/callback";
const clientId = "ce9254ee-424a-4437-a843-af0d45bd2729";
const accountId = "23986ce0-c823-4d78-a57e-093c3a295d18";
const consentId = "68b69d77-9550-4483-85cb-93c34ab8e6a4";
const scope = "openid offline_access";
const policyHash = "a".repeat(64);
const start = Date.now();
const binding = {
  accountId,
  accountLabel: "test-account@example.invalid",
  authSessionId: "0a7aff97-12a4-476f-bc0a-7c010a9ae0c1",
  authIssuer: "https://supabase.example.invalid/auth/v1",
  authenticatedAt: start,
  loginExpiresAt: start + 60_000,
  expiresAt: start + 120_000,
};

function fixture() {
  type Factory = Parameters<typeof createMcpIssuerBrowserSession>[0];
  const sessions = new Map<string, Record<string, unknown>>();
  const headers: Record<string, string> = {};
  const res = {
    writeHead: vi.fn().mockReturnThis(),
    end: vi.fn().mockReturnThis(),
    appendHeader: vi.fn((name, value) => {
      headers[name] = value;
    }),
  } as unknown as ServerResponse;
  let uid = "login-id";
  let cid = "authorization-id";
  let providerAccount: string | undefined;
  let result = false;
  let connectionGeneration = "0";
  const params = {
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    resource,
    scope,
    code_challenge: "A".repeat(43),
    code_challenge_method: "S256",
    state: "server-copy",
  };
  function request(
    values?: Record<string, string>,
    opts: { cookie?: string; origin?: string } = {},
  ) {
    const req = Readable.from(
      values ? [Buffer.from(new URLSearchParams(values).toString())] : [],
    );
    return Object.assign(req, {
      method: values ? "POST" : "GET",
      url: "/oauth/interaction/" + uid,
      headers: {
        cookie: opts.cookie ?? headers["Set-Cookie"]?.split(";")[0],
        origin: opts.origin ?? issuer,
        "content-type": "application/x-www-form-urlencoded",
      },
    }) as unknown as IncomingMessage;
  }
  let approvedSession: string | undefined;
  let decision: "APPROVED" | "DENIED" | undefined;
  let pendingSession: string | undefined;
  const policy = {
    id: "otr.beta",
    version: "isolated-1",
    resource,
    permissions: ["otr.trip.list"],
    business_scopes: ["otr.trips.read", "otr.trips.write"] as [
      "otr.trips.read",
      "otr.trips.write",
    ],
    allow_reuse: false,
    grant_ttl_seconds: 60,
  };
  const policyRow = {
    policyId: policy.id,
    policyVersion: policy.version,
    policyHash,
    expiresAt: start + 50_000,
  };
  const consent: Factory["consent"] = {
    getOrCreateChallenge: vi.fn(async (input) => {
      pendingSession = input.sessionId;
      return { id: consentId, expiresAt: start + 45_000 };
    }),
    inspectById: vi.fn(async () => ({
      id: consentId,
      accountId,
      clientId,
      policy: policyRow,
      expiresAt: start + 45_000,
      state: "PENDING" as const,
    })),
    decideById: vi.fn(async (_principal, id, allow) => {
      approvedSession = pendingSession;
      decision = allow ? "APPROVED" : "DENIED";
      return { id, decision };
    }),
    readBinding: vi.fn(async (input) =>
      decision === "APPROVED" && input.sessionId === approvedSession
        ? { ...input, ...policyRow, evidenceId: consentId }
        : null,
    ),
  };
  const identity = {
    bindLogin: vi.fn<Factory["identity"]["bindLogin"]>(async () => binding),
    check: vi.fn<Factory["identity"]["check"]>(async () => "ACTIVE"),
  } satisfies Factory["identity"];
  const login = vi.fn(async () => "transient-auth-token");
  const profileBootstrap = {
    ensure: vi.fn<Factory["profileBootstrap"]["ensure"]>(async () => ({
      schemaId: "otr.auth.account-profile-bootstrap/1",
      accountId,
      ready: true,
    })),
  };
  const render = vi.fn<Factory["render"]>(() => "<form></form>");
  const browser = createMcpIssuerBrowserSession({
    issuer,
    pin: {
      contractVersion: 1,
      policy,
      policyHash,
      identityScopes: ["openid", "offline_access"],
    },
    clients: { [clientId]: { name: "Claude", redirects: [redirectUri] } },
    identity,
    consent,
    profileBootstrap,
    login,
    render,
  }).bindStore({
    Adapter: class {
      async find(id: string) {
        return sessions.get(id);
      }
      async upsert(id: string, data: Record<string, unknown>) {
        sessions.set(id, structuredClone(data));
      }
      async destroy(id: string) {
        sessions.delete(id);
      }
    },
    transaction: async (work) => work(),
    lockInteraction: async () => !result,
    lockConnectionGeneration: async () => connectionGeneration,
  });
  const interactionResult = vi.fn(
    async (
      _req: IncomingMessage,
      _res: ServerResponse,
      _value: Record<string, unknown>,
    ) => {
      result = true;
      return issuer + "/auth/" + uid;
    },
  );
  const approve = vi.fn(
    async (
      req: IncomingMessage,
      response: ServerResponse,
      context: { identity: typeof binding },
    ) => {
      const verified = await browser.verifyIdentity(context);
      const authority =
        verified &&
        (await browser.readApproval(
          {
            accountId,
            clientId,
            issuer,
            resource,
            scope,
            redirectUri,
            interactionId: uid,
          },
          verified,
        ));
      return authority
        ? interactionResult(req, response, { consent: { grantId: "test-grant" } })
        : null;
    },
  );
  const routes = browser.attach({
    provider: {
      interactionDetails: async () => ({
        uid,
        cid,
        params,
        prompt: { name: uid.startsWith("login") ? "login" : "consent" },
        session: providerAccount ? { accountId: providerAccount } : undefined,
        ...(result && { result: {} }),
      }),
      interactionResult,
    },
    approve,
  });
  const show = async () => {
    await routes.render(request(), res);
    return render.mock.lastCall?.[0];
  };
  const send = async (
    data: Record<string, string>,
    opts?: Parameters<typeof request>[1],
  ) => {
    const req = request(data, opts);
    const posted = await routes.verifyPost(req, res);
    return posted ? routes.finish(req, res, posted) : null;
  };
  return {
    show,
    send,
    login,
    profileBootstrap,
    approve,
    interactionResult,
    consent,
    identity,
    routes,
    browser,
    sessions,
    res,
    request,
    params,
    headers,
    revokeConnection: () => { connectionGeneration = "1"; },
    restartLogin: () => {
      result = false;
      uid = "login-next-id";
      cid = "authorization-next-id";
      providerAccount = undefined;
    },
    nextPrompt: (account = accountId) => {
      result = false;
      uid = "consent-id";
      providerAccount = account;
    },
    changeFlow: () => {
      cid = "different-authorization-id";
    },
    verifyProvider: () =>
      browser.verifySession(
        { req: request(), oidc: { params, entities: { Interaction: { cid } } } },
        accountId,
      ),
  };
}

it("requires server-owned CSRF, rotates the browser handle and binds approval to the same authorization", async () => {
  const f = fixture();
  const view = await f.show();
  expect(view?.kind).toBe("LOGIN");
  const oldCookie = f.headers["Set-Cookie"];
  expect(oldCookie).toMatch(/Secure; HttpOnly; SameSite=Lax$/);
  expect(
    await f.send(
      { action: "login", csrf: view!.csrf },
      { origin: "https://foreign.example.invalid" },
    ),
  ).toBeNull();
  expect(await f.send({ action: "login", csrf: "A".repeat(43) })).toBeNull();
  expect(f.login).not.toHaveBeenCalled();
  expect(await f.send({ action: "login", csrf: view!.csrf })).toBe(
    issuer + "/auth/login-id",
  );
  expect(f.profileBootstrap.ensure).toHaveBeenCalledExactlyOnceWith(
    accountId, "transient-auth-token", expect.any(AbortSignal),
  );
  expect(f.profileBootstrap.ensure.mock.invocationCallOrder[0])
    .toBeLessThan(f.interactionResult.mock.invocationCallOrder[0]);
  expect(f.headers["Set-Cookie"]).not.toBe(oldCookie);
  expect(f.sessions.size).toBe(1);
  expect(JSON.stringify([...f.sessions.values()])).not.toContain("transient-auth-token");
  expect(await f.verifyProvider()).toEqual(binding);
  f.nextPrompt();
  const review = await f.show();
  expect(review).toMatchObject({
    kind: "CONSENT",
    consentId,
    accountId,
    accountLabel: binding.accountLabel,
    clientId,
    scope,
    resource,
  });
  expect(
    await f.send({ action: "allow", csrf: review!.csrf, consent: binding.authSessionId }),
  ).toBeNull();
  expect(f.consent.decideById).not.toHaveBeenCalled();
  expect(await f.send({ action: "allow", csrf: review!.csrf, consent: consentId })).toBe(
    issuer + "/auth/consent-id",
  );
  expect(f.approve).toHaveBeenCalledOnce();
  expect(
    await f.send({ action: "allow", csrf: review!.csrf, consent: consentId }),
  ).toBeNull();
});

it("keeps Consent closed if first-party proof or the own-profile bootstrap cannot be verified", async () => {
  const f = fixture();
  const view = await f.show();
  const fields = { action: "login", csrf: view!.csrf };
  f.identity.bindLogin.mockResolvedValueOnce(null);
  expect(await f.send(fields)).toBeNull();
  expect(f.profileBootstrap.ensure).not.toHaveBeenCalled();

  f.profileBootstrap.ensure.mockRejectedValueOnce(Error("ACCOUNT_PROFILE_UNAVAILABLE"));
  await expect(f.send(fields)).rejects.toThrow("ACCOUNT_PROFILE_UNAVAILABLE");
  f.profileBootstrap.ensure.mockResolvedValueOnce({
    schemaId: "otr.auth.account-profile-bootstrap/1",
    accountId: consentId,
    ready: true,
  });
  await expect(f.send(fields)).rejects.toThrow();
  expect(f.interactionResult).not.toHaveBeenCalled();
  expect(f.consent.getOrCreateChallenge).not.toHaveBeenCalled();
  expect(f.approve).not.toHaveBeenCalled();
  expect(await f.send(fields)).toBe(issuer + "/auth/login-id");
});

it("rejects an earlier signed-in Consent tab after revoke and permits fresh browser authorization", async () => {
  const f = fixture();
  const login = await f.show();
  await f.send({ action: "login", csrf: login!.csrf });
  f.nextPrompt();
  const review = await f.show();
  expect(review?.kind).toBe("CONSENT");
  f.revokeConnection();
  expect(await f.verifyProvider()).toBeNull();
  expect(await f.send({ action: "allow", csrf: review!.csrf, consent: consentId })).toBeNull();
  expect(f.consent.decideById).not.toHaveBeenCalled();
  expect(f.approve).not.toHaveBeenCalled();
  await f.show();
  expect(f.res.writeHead).toHaveBeenLastCalledWith(403, { "Cache-Control": "no-store" });

  f.restartLogin();
  const restarted = await f.show();
  expect(restarted?.kind).toBe("LOGIN");
  await f.send({ action: "login", csrf: restarted!.csrf });
  expect(await f.verifyProvider()).toEqual(binding);
  f.nextPrompt();
  const fresh = await f.show();
  expect(await f.send({ action: "allow", csrf: fresh!.csrf, consent: consentId })).toBe(
    issuer + "/auth/consent-id",
  );
  expect(f.approve).toHaveBeenCalledOnce();
});

it("returns denied Consent without issuing a provider grant", async () => {
  const f = fixture();
  const login = await f.show();
  await f.send({ action: "login", csrf: login!.csrf });
  f.nextPrompt();
  const review = await f.show();
  expect(await f.send({ action: "deny", csrf: review!.csrf, consent: consentId })).toBe(
    issuer + "/auth/consent-id",
  );
  expect(f.interactionResult.mock.lastCall?.[2]).toEqual({ error: "access_denied" });
  expect(f.approve).not.toHaveBeenCalled();
});

it("rejects changed issuer interaction, account mismatch and revoked Auth continuity", async () => {
  const f = fixture();
  const login = await f.show();
  await f.send({ action: "login", csrf: login!.csrf });
  f.nextPrompt(binding.authSessionId);
  expect(await f.show()).toEqual(login);
  expect(f.consent.getOrCreateChallenge).not.toHaveBeenCalled();
  f.nextPrompt();
  vi.mocked(f.identity.check).mockResolvedValueOnce("REVOKED");
  expect(await f.verifyProvider()).toBeNull();
  f.changeFlow();
  expect(await f.verifyProvider()).toBeNull();
  expect(
    await f.send({ action: "allow", csrf: login!.csrf, consent: consentId }),
  ).toBeNull();
  expect(f.approve).not.toHaveBeenCalled();
});

it("restarts account selection with the original authorization request and consumes the old interaction", async () => {
  const f = fixture();
  const login = await f.show();
  await f.send({ action: "login", csrf: login!.csrf });
  f.nextPrompt();
  const review = await f.show();
  const restart = await f.send({
    action: "switch",
    csrf: review!.csrf,
    resource: "https://other.example.invalid/mcp",
  });
  const target = new URL(restart!);
  expect(target.origin + target.pathname).toBe(issuer + "/auth");
  expect(Object.fromEntries(target.searchParams)).toEqual({
    ...f.params,
    prompt: "login consent",
  });
  expect(f.sessions.size).toBe(0);
  expect(f.consent.decideById).not.toHaveBeenCalled();
  expect(await f.send({ action: "allow", csrf: review!.csrf, consent: consentId })).toBeNull();
});

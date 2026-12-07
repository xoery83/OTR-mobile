import { describe, expect, it, vi } from "vitest";
import {
  disconnectSupabaseDevProviderIdentity,
  readSupabaseDevDisconnectableMethods,
  linkSupabaseDevAppleIdentity,
  linkSupabaseDevProviderIdentity,
  readSupabaseDevLoginMethods,
  saveSupabaseDevAppleName,
} from "./devSupabaseAuth";

const session = {
  accessToken: "synthetic-access-a",
  refreshToken: "synthetic-refresh-a",
  expiresAt: null,
  identity: {
    userId: "account-a",
    email: "qa@privaterelay.appleid.com",
    displayName: "Confirmed name",
  },
};
function options(body: unknown) {
  return {
    url: "https://tuqigdxrvrerfewsxqgm.supabase.co",
    publishableKey: "synthetic-public-key",
    fetchImplementation: vi.fn<typeof fetch>(
      async () => new Response(JSON.stringify(body), { status: 200 }),
    ),
  };
}
const credential = {
  provider: "apple" as const,
  idToken: "synthetic-apple-token",
  nonce: "raw-nonce",
};
describe("explicit Apple identity linking", () => {
  it("binds the existing bearer and link_identity instruction without installing a Session", async () => {
    const o = options({
      access_token: "new-access",
      refresh_token: "new-refresh",
      expires_in: 3600,
      user: { id: "account-a" },
    });
    o.fetchImplementation
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: "account-a", identities: [] })))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            access_token: "new-access",
            refresh_token: "new-refresh",
            expires_in: 3600,
            user: { id: "account-a" },
          }),
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ id: "account-a", identities: [{ provider: "apple" }] }),
        ),
      );
    const linked = await linkSupabaseDevAppleIdentity(credential, session, o);
    expect(linked).toBe(session);
    expect(o.fetchImplementation.mock.calls[2]?.[1]).toMatchObject({
      method: "GET",
      headers: { Authorization: "Bearer synthetic-access-a" },
    });
    expect(o.fetchImplementation).toHaveBeenCalledWith(
      expect.stringContaining("/token?grant_type=id_token"),
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: "Bearer synthetic-access-a" }),
        body: JSON.stringify({
          provider: "apple",
          id_token: "synthetic-apple-token",
          nonce: "raw-nonce",
          link_identity: true,
        }),
      }),
    );
  });
  it("rejects a returned different Account", async () => {
    const o = options({
      access_token: "new-access",
      refresh_token: "new-refresh",
      expires_in: 3600,
      user: { id: "account-b" },
    });
    o.fetchImplementation.mockResolvedValueOnce(
      new Response(JSON.stringify({ id: "account-a", identities: [] })),
    );
    await expect(linkSupabaseDevAppleIdentity(credential, session, o)).rejects.toThrow(
      "inconsistent identity",
    );
  });
  it("rejects a missing current Session before dispatch", async () => {
    const o = options({});
    await expect(
      linkSupabaseDevAppleIdentity(credential, { ...session, accessToken: null }, o),
    ).rejects.toThrow();
    expect(o.fetchImplementation).not.toHaveBeenCalled();
  });
});
describe("optional Apple first-name metadata", () => {
  it("uses an authenticated PUT and never overwrites Display Name or document fields", async () => {
    const o = options({ id: "account-a" });
    await saveSupabaseDevAppleName(session, { givenName: "小明", familyName: "王" }, o);
    expect(o.fetchImplementation).toHaveBeenCalledWith(
      expect.stringContaining("/auth/v1/user"),
      expect.objectContaining({
        method: "PUT",
        body: JSON.stringify({
          data: { apple_first_sign_in_name: { givenName: "小明", familyName: "王" } },
        }),
        headers: expect.objectContaining({ Authorization: "Bearer synthetic-access-a" }),
      }),
    );
  });
  it("rejects a mismatched user readback", async () => {
    await expect(
      saveSupabaseDevAppleName(
        session,
        { givenName: "小明" },
        options({ id: "account-b" }),
      ),
    ).rejects.toThrow("APPLE_ACCOUNT_MISMATCH");
  });
});


describe("authoritative login methods", () => {
  it("reads recognized providers for the exact Account only", async () => {
    const o = options({ id: "account-a", identities: [
      { provider: "apple" }, { provider: "email" }, { provider: "sso:internal" }, { provider: "apple" },
    ] });
    await expect(readSupabaseDevLoginMethods("access", "account-a", o)).resolves.toEqual(["apple", "email"]);
    await expect(readSupabaseDevLoginMethods("access", "account-b", o)).rejects.toThrow("ACCOUNT_IDENTITY_READ_MISMATCH");
    await expect(readSupabaseDevLoginMethods("access", "account-a", options({ id: "account-a" }))).rejects.toThrow();
  });

  it("links Google without replacing Apple or treating linking as sign-in", async () => {
    const o = options({ id: "account-a", identities: [{ provider: "apple" }, { provider: "google" }] });
    o.fetchImplementation.mockResolvedValueOnce(new Response(JSON.stringify({
      id: "account-a", identities: [{ provider: "apple" }],
    }))).mockResolvedValueOnce(new Response(JSON.stringify({
      access_token: "new-access", refresh_token: "new-refresh", expires_in: 3600, user: { id: "account-a" },
    })));
    const connected = await linkSupabaseDevProviderIdentity(
      { ...credential, provider: "google" }, { ...session, signInMethod: "apple" }, o,
    );
    expect(connected.signInMethod).toBe("apple");
    expect(o.fetchImplementation.mock.calls[1]?.[1]).toMatchObject({
      headers: { Authorization: "Bearer synthetic-access-a" },
      body: JSON.stringify({ provider: "google", id_token: credential.idToken, nonce: credential.nonce, link_identity: true }),
    });
  });

  it("uses only readback when the method is already linked", async () => {
    const o = options({ id: "account-a", identities: [{ provider: "apple" }] });
    await expect(linkSupabaseDevAppleIdentity(credential, session, o)).resolves.toBe(session);
    expect(o.fetchImplementation).toHaveBeenCalledTimes(1);
  });

  it("recognizes the server's exact provider collision", async () => {
    const o = options({ id: "account-a", identities: [{ provider: "email" }] });
    o.fetchImplementation.mockResolvedValueOnce(new Response(JSON.stringify({
      id: "account-a", identities: [{ provider: "email" }],
    }))).mockResolvedValueOnce(new Response(JSON.stringify({ code: "identity_already_exists" }), { status: 422 }));
    await expect(linkSupabaseDevAppleIdentity(credential, session, o)).rejects.toMatchObject({ identityConflict: true });
    expect(o.fetchImplementation).toHaveBeenCalledTimes(2);
  });
});

describe("explicit identity disconnection", () => {
  const apple = { provider: "apple", identity_id: "1a716eb1-463f-4e09-b842-8399d4431da2" };
  const google = { provider: "google", identity_id: "de9c9dda-4b75-43cf-a2cb-bd58ff2fe996" };
  const email = { provider: "email", identity_id: "fc45f673-569a-4480-9db7-3b9ee7abb759" };
  const user = (identities: unknown[], id = "account-a") => ({ id, identities });
  const response = (body: unknown) => Response.json(body);
  const current = { ...session, signInMethod: "email" as const };

  it("deletes only the selected Identity and verifies it without retrying a lost response", async () => {
    const o = options(user([email, apple]));
    o.fetchImplementation
      .mockResolvedValueOnce(response(user([email, apple, google])))
      .mockRejectedValueOnce(new TypeError("network failed"));
    await expect(disconnectSupabaseDevProviderIdentity("google", current, o)).resolves.toBeUndefined();
    expect(o.fetchImplementation.mock.calls.map(([, init]) => init?.method)).toEqual(["GET", "DELETE", "GET"]);
    expect(o.fetchImplementation).toHaveBeenNthCalledWith(2,
      expect.stringContaining(`/auth/v1/user/identities/${google.identity_id}`),
      expect.objectContaining({
        method: "DELETE",
        headers: expect.objectContaining({ Authorization: "Bearer synthetic-access-a" }),
      }));
  });

  it("blocks the current, last or ambiguous login method before sending a delete", async () => {
    const knownCurrent = options(user([google, email]));
    await expect(disconnectSupabaseDevProviderIdentity("google", { ...current, signInMethod: "google" }, knownCurrent)).rejects.toThrow("REQUIRES_OTHER_SIGN_IN");
    expect(knownCurrent.fetchImplementation).not.toHaveBeenCalled();

    for (const identities of [[google], [email, google, { ...google, identity_id: apple.identity_id }]]) {
      const o = options(user(identities));
      await expect(disconnectSupabaseDevProviderIdentity("google", current, o)).rejects.toThrow("REQUIRES_OTHER_SIGN_IN");
      expect(o.fetchImplementation).toHaveBeenCalledTimes(1);
      await expect(readSupabaseDevDisconnectableMethods("access", "account-a", o))
        .resolves.toMatchObject({ disconnectable: [] });
    }
  });

  it("surfaces a closed manual-linking gate only after confirming the selected identity remains", async () => {
    const o = options(user([email, google]));
    o.fetchImplementation
      .mockResolvedValueOnce(response(user([email, google])))
      .mockResolvedValueOnce(Response.json({ error_code: "manual_linking_disabled" }, { status: 404 }));
    await expect(disconnectSupabaseDevProviderIdentity("google", current, o))
      .rejects.toMatchObject({ kind: "manual_linking_disabled", status: 404 });
    expect(o.fetchImplementation.mock.calls.map(([, init]) => init?.method)).toEqual(["GET", "DELETE", "GET"]);
  });

  it("reports a last-method refusal after the alternate identity was removed in another session", async () => {
    const o = options(user([google]));
    o.fetchImplementation.mockResolvedValueOnce(response(user([google, email])))
      .mockResolvedValueOnce(Response.json({ error_code: "single_identity_not_deletable" }, { status: 422 }));
    await expect(disconnectSupabaseDevProviderIdentity("google", current, o))
      .rejects.toMatchObject({ kind: "last_identity_required", status: 422 });
    expect(o.fetchImplementation.mock.calls.map(([, init]) => init?.method)).toEqual(["GET", "DELETE", "GET"]);
  });

  it("requires an independent same-Account read proving the alternative Identity stayed", async () => {
    const foreign = options(user([email], "account-b"));
    foreign.fetchImplementation.mockResolvedValueOnce(response(user([google, email])))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    await expect(disconnectSupabaseDevProviderIdentity("google", current, foreign)).rejects.toThrow("ACCOUNT_IDENTITY_READ_MISMATCH");
    const missingAlternative = options(user([apple]));
    missingAlternative.fetchImplementation.mockResolvedValueOnce(response(user([google, email, apple])))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    await expect(disconnectSupabaseDevProviderIdentity("google", current, missingAlternative)).rejects.toThrow("ACCOUNT_DISCONNECT_READBACK_REQUIRED");
  });
});

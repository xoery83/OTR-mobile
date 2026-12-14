import { describe, expect, it, vi } from "vitest";

import {
  authenticateToSupabaseDev,
  readSupabaseDevAppleSubject,
  readSupabaseDevDeletionEmail,
  revalidateStoredSupabaseDevSession,
  requestSupabaseDevEmailConnection,
  signInToSupabaseDev,
  verifySupabaseDevEmailConnection,
} from "./devSupabaseAuth";

vi.mock("@/data/auth/authRepository", () => ({
  clearLocalSession: vi.fn(),
  readLocalSession: vi.fn(),
  writeLocalSession: vi.fn(),
}));

describe("Explicit Email login connection", () => {
  const accountId = "00000000-0000-4000-8000-000000000001";
  const oldEmail = "old@example.test";
  const newEmail = "new@example.test";
  const originalToken = "original-session";
  const user = { id: accountId, email: oldEmail, identities: [{ provider: "google" }] };
  const pending = { ...user, new_email: newEmail };
  const bound = { id: accountId, email: newEmail, identities: [...user.identities, {
    provider: "email", identity_data: { email: newEmail, email_verified: true },
  }] };
  const verificationToken = "x." + btoa(JSON.stringify({ sub: accountId })) + ".x";

  function fixture(...bodies: Response[]) {
    const calls: Request[] = [];
    const persistSession = vi.fn();
    const options = {
      url: "https://tuqigdxrvrerfewsxqgm.supabase.co",
      publishableKey: "fixture-public-key",
      persistSession,
      async fetchImplementation(input: RequestInfo | URL, init?: RequestInit) {
        calls.push(new Request(input, init));
        const response = bodies.shift();
        if (!response) throw new Error("Unexpected request");
        return response;
      },
    };
    return { options, calls, persistSession };
  }

  it("reads the Apple subject only from one verified account identity response", async () => {
    const apple = {
      provider: "apple", id: "apple-subject", user_id: accountId, identity_id: "identity-row",
      identity_data: { sub: "apple-subject" },
    };
    const f = fixture(Response.json({ ...user, identities: [user.identities[0], apple] }));
    await expect(readSupabaseDevAppleSubject(originalToken, accountId, f.options)).resolves.toBe("apple-subject");
    expect(f.calls.map((request) => [request.method, new URL(request.url).pathname])).toEqual([
      ["GET", "/auth/v1/user"],
    ]);
    expect(f.calls[0]?.headers.get("authorization")).toBe("Bearer original-session");
    for (const identities of [
      [{ ...apple, id: "other-subject" }],
      [{ ...apple, user_id: "different-account" }],
      [{ ...apple, id: undefined, identity_id: "apple-subject" }],
      [{ ...apple, identity_data: {} }],
      [apple, apple],
      [user.identities[0]],
    ]) {
      await expect(readSupabaseDevAppleSubject(originalToken, accountId,
        fixture(Response.json({ ...user, identities })).options)).resolves.toBeNull();
    }
    await expect(readSupabaseDevAppleSubject(originalToken, "another-account",
      fixture(Response.json({ ...user, identities: [apple] })).options)).rejects.toThrow("ACCOUNT_IDENTITY_READ_MISMATCH");
  });

  it("qualifies deletion OTP only for the same Account and its confirmed Email identity", async () => {
    const eligible = { ...bound, email_confirmed_at: "2026-12-13T10:00:00Z", phone: "" };
    for (const user of [
      { ...eligible, email_confirmed_at: null },
      { ...eligible, phone: "+10000000000" },
      { ...eligible, phone_confirmed_at: "2026-12-13T10:00:00Z" },
      { ...eligible, identities: [...eligible.identities, { provider: "phone" }] },
      { ...eligible, email: oldEmail },
    ]) {
      const f = fixture(Response.json(user));
      await expect(readSupabaseDevDeletionEmail(originalToken, accountId, f.options)).resolves.toBeNull();
      expect(f.calls.map((request) => request.method)).toEqual(["GET"]);
    }
    await expect(readSupabaseDevDeletionEmail(originalToken, accountId,
      fixture(Response.json(eligible)).options)).resolves.toBe(newEmail);
    await expect(readSupabaseDevDeletionEmail(originalToken, accountId,
      fixture(Response.json({ ...eligible, id: "different-account" })).options)).rejects.toThrow("ACCOUNT_DELETION_IDENTITY_MISMATCH");
  });

  it("uses the matching confirmed address for a fresh OTP on a legacy Email-only account", async () => {
    const email = { provider: "email", identity_data: { email: oldEmail, email_verified: false } };
    const active = { ...user, email_confirmed_at: "2026-12-13T10:00:00Z", identities: [email] };
    const f = fixture(Response.json(active));
    await expect(readSupabaseDevDeletionEmail(originalToken, accountId, f.options)).resolves.toBe(oldEmail);
    expect(f.calls.map((request) => request.method)).toEqual(["GET"]);
    expect(f.persistSession).not.toHaveBeenCalled();
    for (const denied of [
      { ...active, email_confirmed_at: null },
      { ...active, email: newEmail },
      { ...active, identities: [email, email] },
      { ...active, identities: [email, { provider: "apple", identity_data: { email: oldEmail, email_verified: true } }] },
    ]) {
      await expect(readSupabaseDevDeletionEmail(originalToken, accountId,
        fixture(Response.json(denied)).options)).resolves.toBeNull();
    }
  });

  it.each(["apple", "google"])("uses the confirmed primary address of a %s-only account for deletion OTP", async (provider) => {
    const link = { provider, identity_data: { email: oldEmail.toUpperCase(), email_verified: true } };
    const active = { ...user, email_confirmed_at: "2026-12-13T10:00:00Z", identities: [link] };
    const f = fixture(Response.json(active));
    await expect(readSupabaseDevDeletionEmail(originalToken, accountId, f.options)).resolves.toBe(oldEmail);
    expect(f.calls.map((request) => request.method)).toEqual(["GET"]);
    expect(f.persistSession).not.toHaveBeenCalled();

    for (const identities of [
      [{ ...link, identity_data: { email: oldEmail, email_verified: false } }],
      [{ ...link, identity_data: { email: newEmail, email_verified: true } }],
      [link, link],
      [link, { provider: "email", identity_data: { email: newEmail, email_verified: true } }],
    ]) {
      await expect(readSupabaseDevDeletionEmail(originalToken, accountId,
        fixture(Response.json({ ...active, identities })).options)).resolves.toBeNull();
    }
  });

  it("does not send for the unchanged address or implicitly send again while pending", async () => {
    const same = fixture(Response.json(user));
    await expect(requestSupabaseDevEmailConnection(oldEmail, originalToken, accountId, same.options))
      .resolves.toEqual({ status: "UNCHANGED" });
    expect(same.calls.map((request) => request.method)).toEqual(["GET"]);
    const existing = fixture(Response.json(pending));
    await expect(requestSupabaseDevEmailConnection(newEmail, originalToken, accountId, existing.options))
      .resolves.toEqual({ status: "PENDING" });
    expect(existing.calls.map((request) => request.method)).toEqual(["GET"]);
  });

  it("refreshes a stale challenge without sending or replacing another device's email", async () => {
    const f = fixture(Response.json({ ...pending, new_email: "latest@example.test" }));
    await expect(requestSupabaseDevEmailConnection(newEmail, originalToken, accountId, { ...f.options, resend: true }))
      .resolves.toEqual({ status: "CHANGED" });
    expect(f.calls.map((request) => request.method)).toEqual(["GET"]);
  });

  it("resends the Auth challenge without supplying a replacement address", async () => {
    const f = fixture(Response.json(pending), Response.json({}));
    await expect(requestSupabaseDevEmailConnection(newEmail, originalToken, accountId, { ...f.options, resend: true }))
      .resolves.toEqual({ status: "RESENT" });
    expect(f.calls.map((request) => request.method)).toEqual(["GET", "POST"]);
    expect(new URL(f.calls[1].url).pathname).toBe("/auth/v1/resend");
    expect(f.calls[1].headers.get("authorization")).toBe("Bearer " + originalToken);
    expect(await f.calls[1].json()).toEqual({ email: oldEmail, type: "email_change" });
  });

  it("requests the changed email on the current Account and classifies an owned address conflict", async () => {
    const f = fixture(Response.json(user), Response.json(pending));
    await expect(requestSupabaseDevEmailConnection(newEmail, originalToken, accountId, f.options))
      .resolves.toEqual({ status: "PENDING" });
    expect(f.calls[1].method).toEqual("PUT");
    expect(f.calls[1].headers.get("authorization")).toBe("Bearer " + originalToken);
    expect(await f.calls[1].json()).toEqual({ email: newEmail });
    const conflict = fixture(Response.json(user), Response.json({ error_code: "email_exists" }, { status: 422 }));
    await expect(requestSupabaseDevEmailConnection(newEmail, originalToken, accountId, conflict.options))
      .rejects.toMatchObject({ identityConflict: true });
  });

  it("keeps the first proof pending and asks for the other address", async () => {
    const f = fixture(Response.json(pending), Response.json({
      code: "200", msg: "Confirmation link accepted. Please proceed to confirm link sent to the other email",
    }), Response.json(pending));
    await expect(verifySupabaseDevEmailConnection(newEmail, oldEmail, "12345678", originalToken, accountId, f.options))
      .resolves.toEqual({ status: "AWAITING_OTHER", recipient: newEmail });
    expect(await f.calls[1].json()).toEqual({ type: "email_change", email: oldEmail, token: "12345678" });
    expect(f.persistSession).not.toHaveBeenCalled();
  });

  it("confirms the exact identity after verification without applying the returned session", async () => {
    const f = fixture(Response.json(pending), Response.json({
      access_token: verificationToken, refresh_token: "fixture-refresh", expires_in: 3600, user: { id: accountId },
    }), new Response(null, { status: 204 }), Response.json(bound));
    await expect(verifySupabaseDevEmailConnection(newEmail, newEmail, "12345678", originalToken, accountId, f.options))
      .resolves.toEqual({ status: "CONNECTED" });
    expect(new URL(f.calls[2].url).search).toBe("?scope=local");
    expect(f.calls[2].headers.get("authorization")).toBe("Bearer " + verificationToken);
    expect(f.calls[3].headers.get("authorization")).toBe("Bearer " + originalToken);
    expect(f.persistSession).not.toHaveBeenCalled();
  });

  it("does not send a code to the Auth verifier after the pending address changes", async () => {
    const f = fixture(Response.json({ ...pending, new_email: "different@example.test" }));
    await expect(verifySupabaseDevEmailConnection(newEmail, oldEmail, "12345678", originalToken, accountId, f.options))
      .rejects.toThrow("ACCOUNT_EMAIL_CHALLENGE_CHANGED");
    expect(f.calls.map((request) => request.method)).toEqual(["GET"]);
  });
});

describe("Supabase Dev Auth adapter", () => {
  it("exchanges credentials through the approved Dev Auth endpoint and persists tokens", async () => {
    const persistSession = vi.fn();
    const fetchImplementation = vi.fn(async () =>
      Response.json({
        access_token: "access-token",
        refresh_token: "refresh-token",
        expires_in: 3600,
        user: {
          id: "00000000-0000-4000-8000-000000000001",
          email: "dev@example.test",
          user_metadata: { display_name: "Dev User" },
        },
      }),
    );

    await signInToSupabaseDev("dev@example.test", "password", {
      url: "https://tuqigdxrvrerfewsxqgm.supabase.co",
      publishableKey: "publishable-key",
      fetchImplementation,
      persistSession,
    });

    expect(fetchImplementation).toHaveBeenCalledWith(
      expect.stringContaining("/auth/v1/token?grant_type=password"),
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ apikey: "publishable-key" }),
      }),
    );
    expect(persistSession).toHaveBeenCalledWith(
      expect.objectContaining({
        accessToken: "access-token",
        refreshToken: "refresh-token",
        identity: {
          userId: "00000000-0000-4000-8000-000000000001",
          displayName: "Dev User",
          email: "dev@example.test",
        },
      }),
    );
  });

  it("rejects every Supabase project except the approved Dev project", async () => {
    await expect(
      signInToSupabaseDev("dev@example.test", "password", {
        url: "https://bobwhxjxqpehzecwmwqe.supabase.co",
        publishableKey: "publishable-key",
        fetchImplementation: vi.fn(),
        persistSession: vi.fn(),
      }),
    ).rejects.toThrow("approved Supabase Dev project");
  });

  it("can authenticate without replacing the active session before the switch boundary", async () => {
    const persistSession = vi.fn();
    const result = await authenticateToSupabaseDev("dev@example.test", "password", {
      url: "https://tuqigdxrvrerfewsxqgm.supabase.co",
      publishableKey: "publishable-key",
      fetchImplementation: vi.fn(async () =>
        Response.json({
          access_token: "access-token",
          refresh_token: "refresh-token",
          expires_in: 3600,
          user: {
            id: "00000000-0000-4000-8000-000000000001",
            email: "dev@example.test",
          },
        }),
      ),
      persistSession,
    });

    expect(result.identity?.userId).toBe("00000000-0000-4000-8000-000000000001");
    expect(persistSession).not.toHaveBeenCalled();
  });

  it("silently refreshes a stored Dev session when network is available", async () => {
    const persistSession = vi.fn();
    const fetchImplementation = vi.fn(async () =>
      Response.json({
        access_token: "renewed-access-token",
        refresh_token: "renewed-refresh-token",
        expires_in: 3600,
      }),
    );

    await expect(
      revalidateStoredSupabaseDevSession({
        url: "https://tuqigdxrvrerfewsxqgm.supabase.co",
        publishableKey: "publishable-key",
        readSession: vi.fn().mockResolvedValue({
          accessToken: "expired",
          refreshToken: "stored-refresh-token",
          expiresAt: "2026-09-10T00:00:00.000Z",
          identity: {
            userId: "00000000-0000-4000-8000-000000000001",
            displayName: "Dev User",
            email: "dev@example.test",
          },
        }),
        fetchImplementation,
        persistSession,
      }),
    ).resolves.toBe(true);

    expect(fetchImplementation).toHaveBeenCalledWith(
      expect.stringContaining("grant_type=refresh_token"),
      expect.objectContaining({
        body: JSON.stringify({ refresh_token: "stored-refresh-token" }),
      }),
    );
    expect(persistSession).toHaveBeenCalledWith(
      expect.objectContaining({
        accessToken: "renewed-access-token",
        identity: expect.objectContaining({ displayName: "Dev User" }),
      }),
    );
  });
});

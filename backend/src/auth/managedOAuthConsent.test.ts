import type { ManagedConsentConnection } from "./managedOAuthConsent";
import { expect, it, vi } from "vitest";
import { createManagedConsentRequest, createManagedOAuthConsent } from "./managedOAuthConsent";

it.each([undefined, 600, 60])("bounds stored consent independently of the runtime (%s seconds)", async (grantTtlSeconds) => {
  const session = {
    issuer: "https://tuqigdxrvrerfewsxqgm.supabase.co/auth/v1" as const,
    accountId: "11111111-1111-4111-8111-111111111111",
    clientId: "22222222-2222-4222-8222-222222222222",
    sessionId: "33333333-3333-4333-8333-333333333333",
    expiresAt: Date.now() + 180_000,
  };
  const policy = {
    policyId: "unit",
    policyVersion: "1",
    policyHash: "a".repeat(64),
    expiresAt: grantTtlSeconds === undefined ? Date.now() + 900_000 : Number.MAX_SAFE_INTEGER,
    ...(grantTtlSeconds === undefined ? {} : { grantTtlSeconds }),
  };
  let inserted: readonly string[] = [];
  const adapter = createManagedOAuthConsent({
    withLease: async (work) => work({
      retire() {},
      async query(sql, args) {
        if (sql.includes("AS session_state")) return { rows: [{ session_state: "SESSION_OPEN" }] };
        if (sql.includes("'PENDING',to_timestamp")) inserted = args;
        if (sql.includes("WHERE id=$1::uuid")) {
          const [id, secret_hash, oauthSession, nativeSnapshot, storedPolicy, challenge, consent] = inserted;
          return { rows: [{ id, secret_hash, oauth_session: JSON.parse(oauthSession),
            native_snapshot: JSON.parse(nativeSnapshot), policy: JSON.parse(storedPolicy),
            state: "PENDING", challenge_expires_ms: challenge, consent_expires_ms: consent }] };
        }
        return { rows: [] };
      },
    }),
  }, () => policy);
  const start = Date.now();
  await adapter.begin(session, createManagedConsentRequest(), new AbortController().signal);
  const deadline = Number(inserted[6]);
  if (grantTtlSeconds === 60) {
    expect(deadline).toBeGreaterThanOrEqual(start + 60_000);
    expect(deadline).toBeLessThanOrEqual(Date.now() + 60_000);
    expect(Number(inserted[5])).toBe(deadline);
  } else {
    expect(deadline).toBe(grantTtlSeconds === undefined ? policy.expiresAt : session.expiresAt);
    expect(Number(inserted[5])).toBe(session.expiresAt);
  }
});

it.each(["expired", "active", "revoked", "busy", "busy-at-commit"] as const)(
  "renews only an expired approval in the same session and policy (%s)",
  async (previous) => {
    const now = Date.now();
    const session = {
      issuer: "https://tuqigdxrvrerfewsxqgm.supabase.co/auth/v1",
      accountId: "11111111-1111-4111-8111-111111111111",
      clientId: "22222222-2222-4222-8222-222222222222",
      sessionId: "33333333-3333-4333-8333-333333333333",
      expiresAt: now + 120_000,
    };
    const policy = {
      policyId: "unit",
      policyVersion: "1",
      policyHash: "a".repeat(64),
      expiresAt: now + 120_000,
    };
    const { id } = createManagedConsentRequest();
    const pending = {
      id,
      secret_hash: "b".repeat(64),
      oauth_session: session,
      native_snapshot: {
        issuer: session.issuer,
        accountId: session.accountId,
        clientId: session.clientId,
        sessionId: session.sessionId,
      },
      policy,
      state: "PENDING",
      challenge_expires_ms: now + 60_000,
      consent_expires_ms: now + 120_000,
    };
    const writes: string[] = [];
    let leases = 0;
    const consent = createManagedOAuthConsent(
      {
        withLease: async (work) => {
          leases++;
          if (previous === "busy" && leases === 1)
            throw Object.assign(new Error("capacity"), { code: "53300" });
          return work({
            retire() {},
            async query(sql, args) {
              if (sql.includes("AS session_state")) {
                return {
                  rows: [
                    {
                      session_state: previous === "revoked" ? "REVOKED" : "SESSION_OPEN",
                    },
                  ],
                };
              }
              if (sql.startsWith("SELECT") && sql.includes("WHERE id=$1::uuid")) {
                return { rows: [pending] };
              }
              if (sql.includes("SET state='EXPIRED'")) {
                expect(args).toEqual([
                  session.issuer,
                  session.accountId,
                  session.clientId,
                  session.sessionId,
                  policy.policyHash,
                ]);
                expect(sql).toContain(
                  "state='APPROVED' AND consent_expires_at<=clock_timestamp()",
                );
                writes.push("archive expired");
              }
              if (sql.includes("SET state=$2")) {
                expect(args).toEqual([id, "APPROVED", String(pending.consent_expires_ms)]);
                writes.push("approve");
                if (previous === "active") throw new Error("23505");
                return { rows: [{ id }] };
              }
              if (sql === "COMMIT" || sql === "ROLLBACK") writes.push(sql);
              if (sql === "COMMIT" && previous === "busy-at-commit")
                throw Object.assign(new Error("capacity"), { code: "53300" });
              return { rows: [] };
            },
          });
        },
      },
      () => policy,
    );
    const result = consent.decideById(
      { accountId: session.accountId, kind: "FIRST_PARTY" },
      id,
      true,
      new AbortController().signal,
    );
    if (previous === "expired" || previous === "busy") {
      await expect(result).resolves.toEqual({ id, decision: "APPROVED" });
      expect(writes).toEqual(["archive expired", "approve", "COMMIT"]);
    } else {
      await expect(result).rejects.toThrow("MANAGED_CONSENT_UNAVAILABLE");
      expect(writes).toEqual(
        previous === "active" ? ["archive expired", "approve", "ROLLBACK"]
          : previous === "busy-at-commit" ? ["archive expired", "approve", "COMMIT", "ROLLBACK"]
          : ["ROLLBACK"],
      );
    }
    expect(leases).toBe(previous === "busy" ? 2 : 1);
  },
);

it.each([
  { errors: ["53300"], leases: 2, active: true, inspect: false },
  { errors: ["53300"], leases: 2, active: true, inspect: true },
  { errors: ["42501"], leases: 1, active: false, inspect: false },
  { errors: ["53300", "53300"], leases: 2, active: false, inspect: false },
])("bounds the consent read retry after an acquisition error ($errors, inspect=$inspect)", async ({ errors, leases, active, inspect }) => {
  const now = Date.now();
  const native = {
    issuer: "https://tuqigdxrvrerfewsxqgm.supabase.co/auth/v1" as const,
    accountId: "11111111-1111-4111-8111-111111111111",
    clientId: "22222222-2222-4222-8222-222222222222",
    sessionId: "33333333-3333-4333-8333-333333333333",
  };
  const session = { ...native, expiresAt: now + 120_000 };
  const policy = { policyId: "unit", policyVersion: "1", policyHash: "a".repeat(64), expiresAt: now + 120_000 };
  const { id, secret } = createManagedConsentRequest();
  let attempts = 0;
  const adapter = createManagedOAuthConsent({
    async withLease(work) {
      const code = errors[attempts++];
      if (code) throw Object.assign(new Error(), { code });
      const statements: string[] = [];
      const result = await work({
        retire() {},
        async query(sql) {
          statements.push(sql);
          const row = {
            id, secret_hash: secret, oauth_session: session, native_snapshot: native, policy,
            state: "APPROVED", challenge_expires_ms: now + 60_000, consent_expires_ms: now + 120_000,
          };
          return { rows: sql.includes("state='APPROVED'") || sql.includes("WHERE id=$1::uuid") ? [row] : [] };
        },
      });
      expect(statements[0]).toBe("BEGIN READ ONLY");
      expect(statements).toHaveLength(3);
      expect(statements[2]).toBe("COMMIT");
      return result;
    },
  }, () => policy);
  const signal = new AbortController().signal;
  const binding = inspect
    ? adapter.inspectById({ accountId: native.accountId, kind: "FIRST_PARTY" }, id, signal)
    : adapter.readBinding(session, signal);
  if (active)
    await expect(binding).resolves.toMatchObject({ accountId: native.accountId, ...(inspect ? { id } : { evidenceId: id }) });
  else
    await expect(binding).rejects.toThrow("MCP_CONSENT_STORE_UNAVAILABLE");
  expect(attempts).toBe(leases);
});
it("starts the finite standing Consent at approval and preserves it across same-session token refresh", async () => {
  const now = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now);
  try {
    const native = { issuer: "https://tuqigdxrvrerfewsxqgm.supabase.co/auth/v1" as const,
      accountId: "11111111-1111-4111-8111-111111111111",
      clientId: "22222222-2222-4222-8222-222222222222",
      sessionId: "33333333-3333-4333-8333-333333333333" };
    const session = { ...native, expiresAt: now + 30_000 };
    const policy = {
      policyId: "unit", policyVersion: "standing", policyHash: "a".repeat(64),
      expiresAt: Number.MAX_SAFE_INTEGER, grantTtlSeconds: 3600,
    };
    const { id, secret } = createManagedConsentRequest();
    const row = {
      id, secret_hash: secret, oauth_session: session, native_snapshot: native, policy,
      state: "PENDING", challenge_expires_ms: session.expiresAt, consent_expires_ms: session.expiresAt,
    };
    let observed: readonly string[] = [];
    const lease = {
        retire() {},
        async query(sql: string, args: readonly string[] = []) {
          if (sql.includes("mcp_managed_observe_status_bearer")) {
            observed = args;
            return { rows: [] };
          }
          if (sql.includes("AS session_state")) return { rows: [{ session_state: "SESSION_OPEN" }] };
          if (sql.includes("WHERE id=$1::uuid") && sql.startsWith("SELECT")) return { rows: [row] };
          if (sql.includes("SET state=$2")) {
            row.state = args[1];
            row.consent_expires_ms = Number(args[2]);
            return { rows: [{ id }] };
          }
          if (sql.includes("state='APPROVED' AND consent_expires_at>clock_timestamp()")) {
            return { rows: row.state === "APPROVED" && args[3] === native.sessionId &&
              row.consent_expires_ms > Date.now() ? [row] : [] };
          }
          return { rows: [] };
        },
    };
    const withLease = vi.fn(async <T>(work: (port: typeof lease) => Promise<T>) => work(lease));
    const adapter = createManagedOAuthConsent({ withLease: withLease as ManagedConsentConnection["withLease"] }, () => policy);
    const signal = new AbortController().signal;
    clock.mockReturnValue(now + 5000);
    await adapter.decideById({ kind: "FIRST_PARTY", accountId: native.accountId }, id, true, signal);
    expect(row.consent_expires_ms).toBe(now + 5000 + 3_600_000);
    clock.mockReturnValue(now + 45_000);
    await expect(adapter.readBinding(session, signal)).resolves.toBeNull();
    const refreshed = { ...session, expiresAt: now + 7_200_000 };
    await expect(adapter.readBinding(refreshed, signal)).resolves.toMatchObject({ evidenceId: id });
    await expect(adapter.readBinding(refreshed, signal, undefined, true)).resolves.toMatchObject({
      evidenceId: id, expiresAt: row.consent_expires_ms, originalBearerExpiresAt: session.expiresAt,
    });
    await adapter.observeConnectionBearer(refreshed, id, signal);
    expect(observed).toEqual([
      id, native.accountId, native.clientId, native.sessionId, native.issuer,
      policy.policyHash, String(refreshed.expiresAt),
    ]);
    const previousLeases = withLease.mock.calls.length;
    const recheck = await adapter.readBinding(refreshed, signal, lease, true);
    expect(recheck).toMatchObject({ evidenceId: id });
    expect(recheck).not.toHaveProperty("originalBearerExpiresAt");
    expect(withLease).toHaveBeenCalledTimes(previousLeases);
    await expect(adapter.readBinding({ ...refreshed,
      sessionId: "44444444-4444-4444-8444-444444444444" }, signal)).resolves.toBeNull();
    clock.mockReturnValue(row.consent_expires_ms);
    await expect(adapter.readBinding(refreshed, signal)).resolves.toBeNull();
  } finally {
    clock.mockRestore();
  }
});

it.each([
  { aborted: false, invalid: false, waitMs: 15_000, waiters: 64, category: "OTHER" },
  { aborted: true, invalid: false, waitMs: 15_000, waiters: 32, category: "OTHER" },
  { aborted: false, invalid: true, waitMs: 120_001, waiters: 32, category: "CORE_CONNECTION_BUSY" },
  { aborted: false, invalid: true, waitMs: 15_000, waiters: 65, category: "CORE_CONNECTION_BUSY" },
])("logs only bounded lease metadata on consent read failure ($category, aborted=$aborted)", async ({ aborted, invalid, waitMs, waiters, category }) => {
  const signal = new AbortController();
  const error = Object.assign(new Error(invalid ? "CORE_CONNECTION_BUSY" : "PRIVATE_SQL_TOKEN_ACCOUNT"), {
    coreLeaseDiagnostic: { waitMs, holderAgeMs: 20_000, holderPhase: "SQL", waiterCount: waiters, sql: "PRIVATE_SQL" },
  });
  const log = vi.spyOn(console, "info").mockImplementation(() => {});
  try {
    const adapter = createManagedOAuthConsent({ async withLease() {
      if (aborted) signal.abort();
      throw error;
    } }, () => ({ policyId: "unit", policyVersion: "1", policyHash: "a".repeat(64), expiresAt: Date.now() + 120_000 }));
    await expect(adapter.readBinding({
      issuer: "https://tuqigdxrvrerfewsxqgm.supabase.co/auth/v1",
      accountId: "11111111-1111-4111-8111-111111111111",
      clientId: "22222222-2222-4222-8222-222222222222",
      sessionId: "33333333-3333-4333-8333-333333333333", expiresAt: Date.now() + 120_000,
    }, signal.signal)).rejects.toThrow("MCP_CONSENT_STORE_UNAVAILABLE");
    expect(log).toHaveBeenCalledTimes(1);
    const entry = JSON.parse(log.mock.calls[0][0]);
    expect(entry).toEqual({ event: "mcp_managed_consent_read_unavailable", stage: "lease", category, aborted,
      ...(invalid ? {} : { waitMs, holderAgeMs: 20_000, holderPhase: "SQL", waiterCount: waiters }), durationMs: expect.any(Number) });
    expect(JSON.stringify(entry)).not.toContain("PRIVATE");
  } finally { log.mockRestore(); }
});

it("reads only the exact Account, OAuth client, issuer grant and current policy for connection status", async () => {
  const account = "11111111-1111-4111-8111-111111111111";
  const client = "22222222-2222-4222-8222-222222222222";
  const grant = new Date().toISOString();
  const policy = {
    policyId: "unit",
    policyVersion: "1",
    policyHash: "a".repeat(64),
    expiresAt: Date.now() + 60_000,
  };
  const query = vi.fn(async (sql: string, _params: readonly string[]) => ({
    rows: sql.includes("mcp_managed_connection_is_current") ? [{ connected: true }] : [],
  }));
  const adapter = createManagedOAuthConsent({
    withLease: async (work) => work({ query, retire() {} }),
  }, () => policy);
  await expect(adapter.isConnectionCurrent(account, client, grant, new AbortController().signal))
    .resolves.toBe(true);
  expect(query.mock.calls).toEqual([
    ["BEGIN READ ONLY", []],
    [
      expect.stringContaining("mcp_managed_connection_is_current"),
      [account, client, "https://tuqigdxrvrerfewsxqgm.supabase.co/auth/v1", policy.policyHash, grant],
    ],
    ["COMMIT", []],
  ]);
});

it.each([false, true])("cancels a queued Consent lease (public read: %s)", async (publicRead) => {
  const signal = new AbortController();
  const waiting = vi.fn();
  const adapter = createManagedOAuthConsent({
    async withLease(_work, options) {
      expect(options?.signal).toBe(signal.signal);
      return new Promise((_, reject) => {
        options?.signal.addEventListener("abort", () => {
          waiting();
          reject(options.signal.reason);
        }, { once: true });
      });
    },
  }, () => ({ policyId: "unit", policyVersion: "1", policyHash: "a".repeat(64), expiresAt: Date.now() + 120_000 }),
  publicRead ? { issuer: "https://mcp-auth.xoery.art", abortQueuedReads: true } : undefined);
  const session = {
    issuer: publicRead ? "https://mcp-auth.xoery.art" : "https://tuqigdxrvrerfewsxqgm.supabase.co/auth/v1",
    accountId: "11111111-1111-4111-8111-111111111111",
    clientId: "22222222-2222-4222-8222-222222222222",
    sessionId: "33333333-3333-4333-8333-333333333333",
    expiresAt: Date.now() + 120_000,
  };
  const observing = publicRead
    ? adapter.readBinding(session, signal.signal)
    : adapter.observeConnectionBearer(session, createManagedConsentRequest().id, signal.signal);
  signal.abort();
  await expect(observing).rejects.toThrow(publicRead
    ? "MCP_CONSENT_STORE_UNAVAILABLE" : "MANAGED_CONSENT_UNAVAILABLE");
  expect(waiting).toHaveBeenCalledTimes(1);
});

it("runs only an issuer-scoped Session lock when the new issuer reuses the Consent store", async () => {
  const issuer = "https://new-mcp-issuer.example.invalid";
  const accountId = "11111111-1111-4111-8111-111111111111";
  const clientId = "22222222-2222-4222-8222-222222222222";
  const sessionId = "33333333-3333-4333-8333-333333333333";
  const session = { issuer, accountId, clientId, sessionId, expiresAt: Date.now() + 60_000 };
  const policy = {
    policyId: "unit", policyVersion: "1", policyHash: "a".repeat(64),
    expiresAt: Date.now() + 900_000,
  };
  const query = vi.fn(async (sql: string, args: readonly string[]) => {
    if (sql.includes("'SESSION_OPEN'")) {
      expect(JSON.parse(args[3])).toEqual({ issuer, accountId, sessionId });
      expect(args[2]).toBe(accountId + ":" + sessionId);
    }
    if (sql.includes("AS session_state")) {
      expect(sql).toContain("oauth_session->>'issuer'=$2");
      expect(args).toEqual([accountId + ":" + sessionId, issuer]);
    }
    // Existing conflicting hosted sentinel is excluded by the issuer predicate.
    return { rows: [] };
  });
  const factory = createManagedOAuthConsent({
    withLease: async (work) => work({ query, retire() {} }),
  }, () => policy, { issuer });
  const signal = new AbortController().signal;
  const request = createManagedConsentRequest();
  await expect(factory.begin({
    ...session, issuer: "https://tuqigdxrvrerfewsxqgm.supabase.co/auth/v1",
  }, request, signal)).rejects.toThrow();
  expect(query).not.toHaveBeenCalled();
  await expect(factory.begin(session, request, signal)).rejects.toThrow("MANAGED_CONSENT_UNAVAILABLE");
  expect(query.mock.calls.some(([sql]) => sql.includes("AS session_state"))).toBe(true);
  expect(query.mock.calls.some(([sql]) => sql.includes("'PENDING'"))).toBe(false);
});

it("the new issuer cannot use Hosted Auth proof observation paths", async () => {
  const issuer = "https://new-mcp-issuer.example.invalid";
  const accountId = "11111111-1111-4111-8111-111111111111";
  const clientId = "22222222-2222-4222-8222-222222222222";
  const sessionId = "33333333-3333-4333-8333-333333333333";
  const lease = vi.fn();
  const factory = createManagedOAuthConsent({ withLease: lease }, () => ({
    policyId: "unit", policyVersion: "1", policyHash: "a".repeat(64), expiresAt: Date.now()+60_000,
  }), { issuer });
  const signal = new AbortController().signal;
  expect(await factory.isConnectionCurrent(accountId, clientId, new Date().toISOString(), signal)).toBe(false);
  await expect(factory.observeConnectionBearer({ issuer, accountId, clientId, sessionId, expiresAt: Date.now()+60_000 }, sessionId, signal))
    .rejects.toThrow("MANAGED_CONSENT_UNAVAILABLE");
  expect(lease).not.toHaveBeenCalled();
});

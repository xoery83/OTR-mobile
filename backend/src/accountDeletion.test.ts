import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";
import { accountDeletionBodyRejection, accountDeletionBoundary, createAccountDeletionPort } from "./accountDeletion";

const first = "10000000-0000-4000-8000-000000000001";
const second = "10000000-0000-4000-8000-000000000002";
const path = "https://api.example.invalid/v1/account/deletion-request";

const receipt = {
  accountId: first,
  requestId: "30000000-0000-4000-8000-000000000001",
  status: "RECEIVED",
  receivedAt: "2026-12-13T10:00:00Z",
  dueAt: "2026-12-20T10:00:00Z",
};

it("requires an explicit confirmation and returns only a same-Account receipt", async () => {
  const port = vi.fn(async () => receipt);
  const get = await accountDeletionBoundary(new Request(path), first, "app-token", port);
  expect(get.headers.get("cache-control")).toBe("private, no-store");
  await expect(get.json()).resolves.toEqual(receipt);
  expect(port).toHaveBeenLastCalledWith("app-token", false, expect.any(AbortSignal));

  const post = (value: unknown, accountId = first) => accountDeletionBoundary(
    new Request(path, { method: "POST", body: JSON.stringify(value) }), accountId, "app-token", port,
  );
  expect((await post({ confirmed: false })).status).toBe(400);
  expect((await post({ confirmed: true, accountId: second })).status).toBe(400);
  expect(port).toHaveBeenCalledTimes(1);
  expect((await post({ confirmed: true }, second)).status).toBe(503);
  expect((await post({ confirmed: true })).status).toBe(200);
  expect(port).toHaveBeenLastCalledWith("app-token", true, expect.any(AbortSignal));
});

it("bounds Node ingress before buffering and rejects GET bodies at either entry point", async () => {
  expect(accountDeletionBodyRejection("POST", "129", undefined)).toBe(413);
  expect(accountDeletionBodyRejection("POST", undefined, "chunked", 129)).toBe(413);
  expect(accountDeletionBodyRejection("POST", "128", undefined, 128)).toBeNull();
  expect(accountDeletionBodyRejection("GET", "0", undefined)).toBeNull();
  expect(accountDeletionBodyRejection("GET", undefined, "chunked")).toBe(400);
  expect(accountDeletionBodyRejection("GET", undefined, undefined, 1)).toBe(400);
  const port = vi.fn();
  const get = new Request(path, { headers: { "Content-Length": "1" } });
  expect((await accountDeletionBoundary(get, first, "app-token", port)).status).toBe(400);
  expect(port).not.toHaveBeenCalled();
});

it("rejects OAuth tokens and reports disabled and upstream authorization failures safely", async () => {
  const port = vi.fn();
  const oauth = "." + Buffer.from(JSON.stringify({ client_id: "synthetic" })).toString("base64url") + ".";
  expect((await accountDeletionBoundary(new Request(path), first, oauth, port)).status).toBe(403);
  expect(port).not.toHaveBeenCalled();
  expect((await accountDeletionBoundary(new Request(path), first, "app-token")).status).toBe(503);
  const wire = vi.fn(async () => Response.json({ message: "private provider diagnostics" }, { status: 403 }));
  const upstream = createAccountDeletionPort({
    url: "https://tuqigdxrvrerfewsxqgm.supabase.co",
    publishableKey: "sb_publishable_synthetic_account_deletion_test",
    fetchImplementation: wire,
  });
  const denied = await accountDeletionBoundary(new Request(path), first, "app-token", upstream);
  expect(denied.status).toBe(403);
  await expect(denied.json()).resolves.toMatchObject({ error: { code: "ACCOUNT_DELETION_SESSION_REQUIRED" } });
  expect(wire).toHaveBeenCalledWith(expect.any(URL), expect.objectContaining({
    method: "POST", body: '{"p_submit":false}', redirect: "error", cache: "no-store",
  }));
});

const engine = process.env.OTR_ACCOUNT_DELETION_PGLITE;

describe.runIf(Boolean(engine))("account deletion isolated PostgreSQL", () => {
  it("accepts the erasure marker in the existing Ledger feed without granting access", async () => {
    const { PGlite } = createRequire(import.meta.url)(engine!);
    const db = new PGlite();
    const ownerSchema = await readFile(
      "supabase/migrations/20260911000100_ledger_2_domain.sql", "utf8",
    );
    const precedingSchema = await readFile(
      "supabase/migrations/20260924000200_personal_payment_fx_projections.sql", "utf8",
    );
    const table = ownerSchema.match(/create table public\.ledger_changes \([\s\S]*?\n\);/)?.[0];
    const priorCheck = precedingSchema.match(
      /alter table public\.ledger_changes drop constraint ledger_changes_entity_type_check;[\s\S]*?\n\);/,
    )?.[0];
    if (!table || !priorCheck) throw new Error("Ledger feed fixture changed");
    const candidate = await readFile("backend/sql/accountDeletionLedgerBarrier.sql", "utf8");
    const markerInsert = `INSERT INTO public.ledger_changes
      (journey_id, entity_type, entity_id, revision, is_tombstone)
      VALUES ($1, $2, gen_random_uuid(), $3, $4)`;
    try {
      await db.exec("CREATE TABLE public.trips(id uuid PRIMARY KEY); CREATE ROLE authenticated;");
      await db.exec(table);
      await db.exec(priorCheck);
      await db.query("INSERT INTO public.trips VALUES ($1)", [first]);
      await db.query(markerInsert, [first, "JOURNEY_CURRENCY", 2, false]);
      await expect(db.query(markerInsert, [first, "ACCOUNT_ERASURE", 1, false]))
        .rejects.toMatchObject({ code: "23514" });
      await db.exec(candidate);
      await expect(db.query(markerInsert, [first, "ACCOUNT_ERASURE", 2, false]))
        .rejects.toMatchObject({ code: "23514" });
      await expect(db.query(markerInsert, [first, "ACCOUNT_ERASURE", 1, true]))
        .rejects.toMatchObject({ code: "23514" });
      await db.exec("SET ROLE authenticated");
      await expect(db.query(markerInsert, [first, "ACCOUNT_ERASURE", 1, false]))
        .rejects.toMatchObject({ code: "42501" });
      await db.exec("RESET ROLE");
      await db.exec("BEGIN");
      await db.query(markerInsert, [first, "ACCOUNT_ERASURE", 1, false]);
      await db.exec("ROLLBACK");
      const feed = () => db.query("SELECT entity_type FROM public.ledger_changes ORDER BY sequence");
      expect((await feed()).rows).toEqual([{ entity_type: "JOURNEY_CURRENCY" }]);
      await db.query(markerInsert, [first, "ACCOUNT_ERASURE", 1, false]);
      expect((await feed()).rows).toEqual([
        { entity_type: "JOURNEY_CURRENCY" },
        { entity_type: "ACCOUNT_ERASURE" },
      ]);
    } finally {
      await db.close();
    }
  });

  it("keeps an immutable receipt and applies the first-party and freshness boundaries", async () => {
    type Db = {
      exec(sql: string): Promise<unknown>;
      query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
      close(): Promise<void>;
    };
    const { PGlite } = createRequire(import.meta.url)(engine!) as { PGlite: new () => Db };
    const db = new PGlite();
    const fresh = "20000000-0000-4000-8000-000000000001";
    const stale = "20000000-0000-4000-8000-000000000002";
    const oauth = "20000000-0000-4000-8000-000000000003";
    const other = "20000000-0000-4000-8000-000000000004";
    const expired = "20000000-0000-4000-8000-000000000005";
    const provider = "20000000-0000-4000-8000-000000000006";
    const rpc = async (sub: string, session_id: string, submit: boolean, client_id?: string, email?: string) => {
      await db.query("SELECT set_config('request.jwt.claims', $1, false)", [
        JSON.stringify({ role: "authenticated", sub, session_id, email, ...(client_id && { client_id }) }),
      ]);
      const { rows } = await db.query("SELECT public.otr_account_deletion_request($1) AS receipt", [submit]);
      return rows[0].receipt;
    };
    try {
      await db.exec(`
        CREATE SCHEMA auth;
        CREATE TABLE auth.users (
          id uuid PRIMARY KEY, is_anonymous boolean NOT NULL DEFAULT false,
          email text, email_confirmed_at timestamptz, phone text, phone_confirmed_at timestamptz,
          deleted_at timestamptz, banned_until timestamptz
        );
        CREATE TABLE auth.sessions (
          id uuid PRIMARY KEY, user_id uuid NOT NULL, created_at timestamptz NOT NULL,
          not_after timestamptz, oauth_client_id uuid
        );
        CREATE TABLE auth.identities (user_id uuid NOT NULL, provider text, identity_data jsonb);
        CREATE TABLE auth.mfa_amr_claims (session_id uuid NOT NULL, created_at timestamptz, authentication_method text);
        CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE
          AS $$ SELECT current_setting('request.jwt.claims', true)::jsonb $$;
        CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
          AS $$ SELECT (auth.jwt()->>'sub')::uuid $$;
        CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
        ALTER DEFAULT PRIVILEGES GRANT SELECT, INSERT, DELETE ON TABLES TO authenticated, service_role;
      `);
      await db.query(`INSERT INTO auth.users (id, email, email_confirmed_at)
        VALUES ($1, 'first@example.invalid', now()), ($2, 'second@example.invalid', now())`, [first, second]);
      await db.query(`INSERT INTO auth.identities
        VALUES ($1, 'email', '{"email":"first@example.invalid","email_verified":true}'),
        ($2, 'email', '{"email":"second@example.invalid","email_verified":false}')`, [first, second]);
      await db.query(`INSERT INTO auth.sessions VALUES
        ($1, $7, now(), NULL, NULL), ($2, $7, now() - interval '20 minutes', NULL, NULL),
        ($3, $7, now(), NULL, $3), ($4, $8, now(), NULL, NULL),
        ($5, $7, now(), now() - interval '1 minute', NULL), ($6, $7, now(), NULL, NULL)`,
        [fresh, stale, oauth, other, expired, provider, first, second]);
      await db.query(`INSERT INTO auth.mfa_amr_claims VALUES
        ($1, now(), 'otp'), ($2, now() - interval '20 minutes', 'otp'),
        ($3, now(), 'otp'), ($4, now(), 'otp'), ($5, now(), 'otp'), ($6, now(), 'oauth')`,
        [fresh, stale, oauth, other, expired, provider]);
      await db.exec(await readFile(new URL("../sql/accountDeletionRequestIntake.sql", import.meta.url), "utf8"));
      await db.exec("SET ROLE authenticated");
      await expect(rpc(first, fresh, false)).rejects.toMatchObject({ code: "42501" });
      await db.exec("RESET ROLE");
      await db.exec("GRANT EXECUTE ON FUNCTION public.otr_account_deletion_request(boolean) TO authenticated");
      await db.exec("SET ROLE authenticated");
      await expect(rpc(first, fresh, true)).rejects.toMatchObject({ code: "PT403", message: "ACCOUNT_DELETION_REHEARSAL_CLOSED" });
      await expect(db.query("SELECT * FROM public.otr_account_deletion_rehearsal")).rejects.toMatchObject({ code: "42501" });
      await db.exec("RESET ROLE");
      await db.query("INSERT INTO public.otr_account_deletion_rehearsal (account_id) VALUES ($1)", [first]);
      await expect(db.query("INSERT INTO public.otr_account_deletion_rehearsal (account_id) VALUES ($1)", [second]))
        .rejects.toMatchObject({ code: "23505" });
      await db.exec("SET ROLE authenticated");
      await expect(rpc(first, stale, true)).rejects.toMatchObject({ code: "PT403" });
      await expect(rpc(first, oauth, true)).rejects.toMatchObject({ code: "PT403" });
      await expect(rpc(first, expired, true)).rejects.toMatchObject({ code: "PT403" });
      await expect(rpc(first, fresh, true, oauth)).rejects.toMatchObject({ code: "PT403" });
      await expect(rpc(second, fresh, false)).rejects.toMatchObject({ code: "PT403" });
      await expect(rpc(second, other, true)).rejects.toMatchObject({ code: "PT403", message: "ACCOUNT_DELETION_REHEARSAL_CLOSED" });
      await expect(rpc(first, provider, true)).rejects.toMatchObject({ code: "PT403", message: "ACCOUNT_DELETION_FRESH_SIGN_IN_REQUIRED" });
      await db.exec("RESET ROLE");
      await db.query("UPDATE auth.users SET phone = '+0000000', phone_confirmed_at = now() WHERE id = $1", [first]);
      await db.exec("SET ROLE authenticated");
      await expect(rpc(first, fresh, true)).rejects.toMatchObject({ code: "PT403" });
      await db.exec("RESET ROLE");
      await db.query("UPDATE auth.users SET phone = NULL, phone_confirmed_at = NULL WHERE id = $1", [first]);
      await db.query("UPDATE auth.identities SET identity_data = jsonb_set(identity_data, '{email_verified}', 'false'::jsonb) WHERE user_id = $1", [first]);
      await db.exec("SET ROLE authenticated");
      await expect(rpc(first, fresh, true)).rejects.toMatchObject({ code: "PT403", message: "ACCOUNT_DELETION_VERIFIED_EMAIL_REQUIRED" });
      await db.exec("RESET ROLE");
      await db.query("INSERT INTO auth.identities VALUES ($1, 'apple', '{\"email\":\"FIRST@example.invalid\",\"email_verified\":true}')", [first]);
      await db.exec("SET ROLE authenticated");
      // Never fall back to the provider when the separate Email identity is unverified.
      await expect(rpc(first, fresh, true)).rejects.toMatchObject({ code: "PT403", message: "ACCOUNT_DELETION_VERIFIED_EMAIL_REQUIRED" });
      await db.exec("RESET ROLE");
      await db.query("DELETE FROM auth.identities WHERE user_id = $1 AND provider = 'email'", [first]);
      await db.exec("SET ROLE authenticated");
      await expect(rpc(first, provider, true)).rejects.toMatchObject({ code: "PT403", message: "ACCOUNT_DELETION_FRESH_SIGN_IN_REQUIRED" });
      // Ignore the successful submit reply. The same provider-only Account independently reads its receipt.
      await rpc(first, fresh, true);
      const original = await rpc(first, stale, false);
      expect(original).toMatchObject({ accountId: first, status: "RECEIVED" });
      await expect(rpc(first, stale, true)).resolves.toEqual(original);
      await expect(rpc(second, other, false)).rejects.toMatchObject({ code: "PT403" });
      await expect(db.query("SELECT * FROM public.otr_account_deletion_requests"))
        .rejects.toMatchObject({ code: "42501" });
      await db.exec("RESET ROLE");
      await db.query("DELETE FROM auth.sessions WHERE id = $1", [fresh]);
      await db.query("UPDATE public.otr_account_deletion_requests SET processing_at = now() WHERE account_id = $1", [first]);
      await db.exec("SET ROLE authenticated");
      await expect(rpc(first, fresh, false)).rejects.toMatchObject({ code: "PT403" });
      await expect(rpc(first, stale, false)).resolves.toMatchObject({ ...original as object, status: "PROCESSING" });
      await db.exec("RESET ROLE");
      // Simulate the operator's exact Auth removal in this isolated database only.
      await db.query("DELETE FROM auth.sessions WHERE user_id = $1", [first]);
      await db.query("DELETE FROM auth.users WHERE id = $1", [first]);
      const finish = () => db.query(`UPDATE public.otr_account_deletion_requests
        SET account_id = NULL, completed_at = statement_timestamp()
        WHERE account_id = $1 AND processing_at IS NOT NULL
          AND NOT EXISTS (SELECT FROM auth.users WHERE id = $1)
        RETURNING request_id, account_id, completed_at`, [first]);
      // Neither deleting Auth nor sending a notice alone can close the case.
      await expect(finish()).rejects.toMatchObject({ code: "23514" });
      await expect(db.query("UPDATE public.otr_account_deletion_requests SET notice_sent_at = now() WHERE account_id = $1", [first]))
        .rejects.toMatchObject({ code: "23514" });
      await db.query("UPDATE public.otr_account_deletion_requests SET erasure_verified_at = statement_timestamp() WHERE account_id = $1", [first]);
      await expect(finish()).rejects.toMatchObject({ code: "23514" });
      await db.query("UPDATE public.otr_account_deletion_requests SET notice_sent_at = statement_timestamp() WHERE account_id = $1", [first]);
      const completed = await finish();
      expect(completed.rows).toEqual([
        { request_id: (original as typeof receipt).requestId, account_id: null, completed_at: expect.anything() },
      ]);
      await db.exec("SET ROLE authenticated");
      await expect(rpc(first, stale, false)).rejects.toMatchObject({ code: "PT403" });
      await expect(rpc(second, other, false)).rejects.toMatchObject({ code: "PT403" });
      await db.exec("RESET ROLE");
      await db.query("DELETE FROM public.otr_account_deletion_rehearsal WHERE account_id = $1", [first]);
      await db.exec("REVOKE EXECUTE ON FUNCTION public.otr_account_deletion_request(boolean) FROM PUBLIC, authenticated, anon, service_role");
      await db.exec("SET ROLE authenticated");
      await expect(rpc(second, other, false)).rejects.toMatchObject({ code: "42501" });
      await db.exec("RESET ROLE");
      const { rows } = await db.query("SELECT request_id FROM public.otr_account_deletion_requests");
      expect(rows).toEqual([{ request_id: (original as typeof receipt).requestId }]);

      const release = await readFile(new URL("../sql/accountDeletionBetaIntake.sql", import.meta.url), "utf8");
      const rollback = await readFile(new URL("../sql/accountDeletionBetaIntakeRollback.sql", import.meta.url), "utf8");
      await db.exec(release);
      await db.exec("SET ROLE authenticated");
      await expect(rpc(second, other, false)).resolves.toBeNull();
      await expect(rpc(second, other, true, oauth)).rejects.toMatchObject({ code: "PT403" });
      await expect(rpc(first, other, false)).rejects.toMatchObject({ code: "PT403" });
      await expect(db.query("SELECT * FROM public.otr_account_deletion_requests"))
        .rejects.toMatchObject({ code: "42501" });
      await db.exec("RESET ROLE");

      const submitWithRole = async (email = "second@example.invalid") => {
        await db.exec("SET ROLE authenticated");
        try {
          return await rpc(second, other, true, undefined, email);
        } finally {
          await db.exec("RESET ROLE");
        }
      };
      const wrongEmail = 'ACCOUNT_DELETION_VERIFIED_EMAIL_REQUIRED';
      await expect(submitWithRole("prior@example.invalid")).rejects.toMatchObject({ code: "PT403", message: wrongEmail });
      await db.query("UPDATE auth.users SET email_confirmed_at=NULL WHERE id=$1", [second]);
      await expect(submitWithRole()).rejects.toMatchObject({ code: "PT403", message: wrongEmail });
      await db.query("UPDATE auth.users SET email_confirmed_at=now(), email='other@example.invalid' WHERE id=$1", [second]);
      await expect(submitWithRole()).rejects.toMatchObject({ code: "PT403", message: wrongEmail });
      await db.query("UPDATE auth.users SET email='second@example.invalid' WHERE id=$1", [second]);
      await db.query(`INSERT INTO auth.identities VALUES ($1, 'google',
        '{"email":"second@example.invalid","email_verified":true}')`, [second]);
      await expect(submitWithRole()).rejects.toMatchObject({ code: "PT403", message: wrongEmail });
      await db.query("DELETE FROM auth.identities WHERE user_id=$1 AND provider='google'", [second]);
      await db.query("UPDATE auth.mfa_amr_claims SET authentication_method='password' WHERE session_id=$1", [other]);
      await expect(submitWithRole()).rejects.toMatchObject({
        code: "PT403", message: "ACCOUNT_DELETION_FRESH_SIGN_IN_REQUIRED",
      });
      await db.query("UPDATE auth.mfa_amr_claims SET authentication_method='otp' WHERE session_id=$1", [other]);
      await db.query("UPDATE auth.sessions SET created_at=now()-interval '20 minutes' WHERE id=$1", [other]);
      await expect(submitWithRole()).rejects.toMatchObject({
        code: "PT403", message: "ACCOUNT_DELETION_FRESH_SIGN_IN_REQUIRED",
      });
      await db.query("UPDATE auth.sessions SET created_at=now() WHERE id=$1", [other]);
      await db.exec("SET ROLE authenticated");
      const betaReceipt = await rpc(second, other, true, undefined, "SECOND@example.invalid");
      expect(betaReceipt).toMatchObject({ accountId: second, status: "RECEIVED" });
      await expect(rpc(second, other, true)).resolves.toEqual(betaReceipt);
      await db.exec("RESET ROLE");
      const beforePause = await db.query("SELECT * FROM public.otr_account_deletion_requests ORDER BY request_id");
      expect(beforePause.rows.length).toBe(2);
      expect(await db.query("SELECT * FROM public.otr_account_deletion_rehearsal"))
        .toMatchObject({ rows: [] });
      await db.exec(rollback);
      await db.exec("SET ROLE authenticated");
      await expect(rpc(second, other, false)).rejects.toMatchObject({ code: "42501" });
      await db.exec("RESET ROLE");
      expect(await db.query("SELECT * FROM public.otr_account_deletion_requests ORDER BY request_id"))
        .toMatchObject({ rows: beforePause.rows });
      await db.exec(release);
      await db.exec("SET ROLE authenticated");
      await expect(rpc(second, other, false)).resolves.toEqual(betaReceipt);
      await expect(rpc(second, other, true)).resolves.toEqual(betaReceipt);
      await db.exec("RESET ROLE");
      await db.exec(rollback);
    } finally {
      await db.close();
    }
  });
});

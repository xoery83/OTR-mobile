import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";
import { accountDeletionBoundary, createAccountDeletionPort } from "./accountDeletion";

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
    const rpc = async (sub: string, session_id: string, submit: boolean, client_id?: string) => {
      await db.query("SELECT set_config('request.jwt.claims', $1, false)", [
        JSON.stringify({ role: "authenticated", sub, session_id, ...(client_id && { client_id }) }),
      ]);
      const { rows } = await db.query("SELECT public.otr_account_deletion_request($1) AS receipt", [submit]);
      return rows[0].receipt;
    };
    try {
      await db.exec(`
        CREATE SCHEMA auth;
        CREATE TABLE auth.users (
          id uuid PRIMARY KEY, is_anonymous boolean NOT NULL DEFAULT false,
          email text, email_confirmed_at timestamptz, deleted_at timestamptz, banned_until timestamptz
        );
        CREATE TABLE auth.sessions (
          id uuid PRIMARY KEY, user_id uuid NOT NULL, created_at timestamptz NOT NULL,
          not_after timestamptz, oauth_client_id uuid
        );
        CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE
          AS $$ SELECT current_setting('request.jwt.claims', true)::jsonb $$;
        CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
          AS $$ SELECT (auth.jwt()->>'sub')::uuid $$;
        CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
        ALTER DEFAULT PRIVILEGES GRANT SELECT, INSERT, DELETE ON TABLES TO authenticated, service_role;
      `);
      await db.query(`INSERT INTO auth.users (id, email, email_confirmed_at)
        VALUES ($1, 'first@example.invalid', now()), ($2, 'second@example.invalid', now())`, [first, second]);
      await db.query(`INSERT INTO auth.sessions VALUES
        ($1, $6, now(), NULL, NULL), ($2, $6, now() - interval '20 minutes', NULL, NULL),
        ($3, $6, now(), NULL, $3), ($4, $7, now(), NULL, NULL),
        ($5, $6, now(), now() - interval '1 minute', NULL)`, [fresh, stale, oauth, other, expired, first, second]);
      await db.exec(await readFile(new URL("../sql/accountDeletionRequestIntake.sql", import.meta.url), "utf8"));
      await db.exec("SET ROLE authenticated");
      await expect(rpc(first, fresh, false)).rejects.toMatchObject({ code: "42501" });
      await db.exec("RESET ROLE");
      await db.exec("GRANT EXECUTE ON FUNCTION public.otr_account_deletion_request(boolean) TO authenticated");
      await db.exec("SET ROLE authenticated");
      await expect(rpc(first, stale, true)).rejects.toMatchObject({ code: "PT403" });
      await expect(rpc(first, oauth, true)).rejects.toMatchObject({ code: "PT403" });
      await expect(rpc(first, expired, true)).rejects.toMatchObject({ code: "PT403" });
      await expect(rpc(first, fresh, true, oauth)).rejects.toMatchObject({ code: "PT403" });
      await expect(rpc(second, fresh, false)).rejects.toMatchObject({ code: "PT403" });
      const original = await rpc(first, fresh, true);
      expect(original).toMatchObject({ accountId: first, status: "RECEIVED" });
      await expect(rpc(first, stale, true)).resolves.toEqual(original);
      await expect(rpc(first, stale, false)).resolves.toEqual(original);
      await expect(rpc(second, other, false)).resolves.toBeNull();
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
      const completed = await db.query(`UPDATE public.otr_account_deletion_requests
        SET account_id = NULL, completed_at = statement_timestamp()
        WHERE account_id = $1 AND processing_at IS NOT NULL
          AND NOT EXISTS (SELECT FROM auth.users WHERE id = $1)
        RETURNING request_id, account_id, completed_at`, [first]);
      expect(completed.rows).toEqual([
        { request_id: (original as typeof receipt).requestId, account_id: null, completed_at: expect.anything() },
      ]);
      await db.exec("SET ROLE authenticated");
      await expect(rpc(first, stale, false)).rejects.toMatchObject({ code: "PT403" });
      await expect(rpc(second, other, false)).resolves.toBeNull();
    } finally {
      await db.close();
    }
  });
});

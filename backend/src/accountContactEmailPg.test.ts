import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createAccountContactEmailAuthority } from "./accountContactEmailAuthority";
import { createAccountContactEmailPgStore } from "./accountContactEmailPg";
import type { CorePgConnection, CorePgLease } from "./tripCoreV2PgStorage";

type Fixture = {
  query: CorePgLease["query"];
  exec: (sql: string) => Promise<unknown>;
  close: () => Promise<void>;
};

// Explicit opt-in to an installed PGlite module on disk. Each test constructs its own in-memory
// database and has no network/database URL, credentials, or Shared DEV dependency.
const engine = process.env.OTR_CONTACT_EMAIL_PGLITE;

describe.runIf(Boolean(engine))("Account Contact Email isolated PostgreSQL", () => {
  const first = { id: randomUUID(), accountClass: "NORMAL_ACCOUNT" } as const;
  const second = { id: randomUUID(), accountClass: "NORMAL_ACCOUNT" } as const;
  const email = "isolated-check@example.test";
  let db: Fixture;

  beforeEach(async () => {
    const { PGlite } = createRequire(import.meta.url)(engine!) as { PGlite: new () => Fixture };
    db = new PGlite();
    await db.exec("CREATE SCHEMA auth; CREATE TABLE auth.users (id uuid PRIMARY KEY); CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;");
    // Model permissive default ACLs so the private migration must remove inherited grants.
    await db.exec("ALTER DEFAULT PRIVILEGES GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO authenticated, service_role;");
    await db.exec(await readFile(new URL("./accountContactEmailPg.install.sql", import.meta.url), "utf8"));
    await db.query("INSERT INTO auth.users (id) VALUES ($1), ($2)", [first.id, second.id]);
  });
  afterEach(async () => db?.close());

  function connection(role: "otr_account_contact_email_gateway" | "authenticated"): CorePgConnection {
    return {
      async withLease(work) {
        await db.exec(`SET ROLE ${role}`);
        try {
          return await work({ query: (sql, params) => db.query(sql, params), retire: () => {} });
        } finally {
          await db.exec("RESET ROLE");
        }
      },
    };
  }

  it("persists verification and original delivery receipt across independent authorities", async () => {
    const store = createAccountContactEmailPgStore(connection("otr_account_contact_email_gateway"));
    let code = "";
    let sends = 0;
    const dependencies = {
      store,
      verifierKey: Buffer.alloc(32, 81),
      sender: {
        async send(input: { code: string }) {
          sends++;
          code = input.code;
          return "ACCEPTED" as const;
        },
      },
    };
    const authority = createAccountContactEmailAuthority(dependencies);
    const request = { kind: "REQUEST_VERIFICATION", operationId: randomUUID(), email } as const;
    const original = await authority.execute(first, request, new AbortController().signal);
    expect(original.status).toBe("SENT");
    const restarted = createAccountContactEmailAuthority(dependencies);
    expect(await restarted.recover(first, request.operationId)).toEqual(original);
    expect(await restarted.recover(second, request.operationId)).toBeNull();
    expect(await restarted.execute(first, request, new AbortController().signal)).toEqual(original);
    expect(await restarted.execute(second, request, new AbortController().signal)).toMatchObject({
      status: "RATE_LIMITED",
    });
    expect(sends).toBe(1);
    if (original.status !== "SENT") throw new Error("Missing fixture challenge");
    await expect(restarted.execute(first, {
      kind: "VERIFY", operationId: randomUUID(), challengeId: original.challengeId, code,
    }, new AbortController().signal)).resolves.toMatchObject({ status: "VERIFIED" });
    expect(await restarted.read(first)).toMatchObject({ verified: { email }, pending: null });
    expect(await restarted.read(second)).toMatchObject({ verified: null, pending: null });
    const { rows } = await db.query("SELECT receipt FROM otr_contact_email.operations");
    expect(rows).toHaveLength(3);
    expect(rows.every(({ receipt }) => !("email" in (receipt as object)) && !("code" in (receipt as object))))
      .toBe(true);
  });

  it("recovers the original when a database commit acknowledgement is lost", async () => {
    const gateway = connection("otr_account_contact_email_gateway");
    let failCommit = true;
    let retired = false;
    const intermittentConnection: CorePgConnection = {
      withLease: (work) => gateway.withLease((lease) => work({
        ...lease,
        async query(sql, params) {
          const result = await lease.query(sql, params);
          if (sql === "COMMIT" && failCommit) {
            failCommit = false;
            throw new Error("synthetic acknowledgement loss");
          }
          return result;
        },
        retire() {
          retired = true;
          lease.retire();
        },
      })),
    };
    let sends = 0;
    const authority = createAccountContactEmailAuthority({
      store: createAccountContactEmailPgStore(intermittentConnection),
      verifierKey: Buffer.alloc(32, 81),
      sender: {
        async send() {
          sends++;
          return "ACCEPTED";
        },
      },
    });
    const request = { kind: "REQUEST_VERIFICATION", operationId: randomUUID(), email } as const;
    await expect(authority.execute(first, request, new AbortController().signal))
      .rejects.toThrow("synthetic acknowledgement loss");
    expect(retired).toBe(true);
    const original = await authority.recover(first, request.operationId);
    expect(original?.status).toBe("SEND_UNKNOWN");
    expect(await authority.execute(first, request, new AbortController().signal)).toEqual(original);
    expect(sends).toBe(0);
  });

  it("rolls back partial state and denies cross-account writes and ordinary-role access", async () => {
    const gateway = connection("otr_account_contact_email_gateway");
    const store = createAccountContactEmailPgStore(gateway);
    const state = {
      verified: { email, verifiedAt: "2026-12-07T00:00:00.000Z" },
      pending: null,
      lastRequestedAt: null,
    };
    await expect(store.atomic(first.id, async (tx) => {
      await tx.save(state);
      throw new Error("synthetic rollback");
    })).rejects.toThrow("synthetic rollback");
    expect(await store.atomic(first.id, (tx) => tx.read())).toMatchObject({ verified: null });

    await gateway.withLease(async (lease) => {
      await lease.query("SELECT set_config('otr.contact_email_account_id', $1, false)", [first.id]);
      await expect(lease.query(
        "INSERT INTO otr_contact_email.account_state (account_id, state) VALUES ($1, $2)",
        [second.id, state],
      )).rejects.toThrow(/row-level security/);
      await expect(lease.query("DELETE FROM otr_contact_email.operations")).rejects.toThrow(/permission denied/);
      await lease.query("RESET otr.contact_email_account_id");
    });
    const ordinary = connection("authenticated");
    await expect(ordinary.withLease((lease) => lease.query(
      "SELECT state FROM otr_contact_email.account_state",
    ))).rejects.toThrow(/permission denied/);
    await expect(createAccountContactEmailPgStore(ordinary).atomic(first.id, (tx) => tx.read()))
      .rejects.toThrow("CONTACT_EMAIL_GATEWAY_REQUIRED");
  });
});

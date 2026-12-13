import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { it } from "vitest";

const engine = process.env.OTR_ACCOUNT_DELETION_PGLITE;

it.skipIf(!engine)(
  "guards exact typed Ledger replays in both SQL entry points while preserving idempotency",
  async () => {
    const { PGlite } = await import(engine!);
    const pgcryptoPath = new URL("./contrib/pgcrypto.js", pathToFileURL(engine!)).href;
    const { pgcrypto } = await import(pgcryptoPath);
    const db = new PGlite({ extensions: { pgcrypto } });
    const read = (name: string) =>
      readFileSync("supabase/migrations/" + name + ".sql", "utf8");
    const base = read("20260929000100_expense_consistency_v2");
    const extract = (name: string) => {
      const start = base.indexOf("create function public." + name + "(");
      assert.ok(start >= 0);
      return base.slice(start, base.indexOf("\n$$;", start) + 4);
    };
    const patch = readFileSync(
      "backend/sql/accountDeletionLedgerTypedReplay.sql",
      "utf8",
    );
    const signatures = [
      "public.ledger_replay_expense_v2(uuid,uuid,uuid,jsonb,text,jsonb)",
      "public.ledger_execute_expense_v2(uuid,uuid,uuid,jsonb,text,bigint,jsonb,text,jsonb,jsonb,jsonb)",
    ];
    try {
      await db.exec(`
    CREATE SCHEMA extensions;
    CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
    CREATE TABLE public.expenses(id uuid);
    CREATE TABLE public.ledger_idempotency_keys(id uuid,actor_user_id uuid,journey_id uuid,command_type text,idempotency_key text,payload_hash text,response_body jsonb);
    CREATE TABLE public.otr_account_deletion_ledger_receipt_holds(receipt_id uuid,trip_id uuid);
    CREATE ROLE service_role; CREATE ROLE anon; CREATE ROLE authenticated;
  `);
      for (const name of ["ledger_replay_expense_v2", "ledger_execute_expense_v2"])
        await db.exec(extract(name));
      for (const migration of [
        "20260929000200_latest_state_rate_acceptance",
        "20260929000300_legacy_expense_equivalent_resolution",
        "20260930000100_expense_participation_preserve_valuation",
      ])
        await db.exec(read(migration));
      const before = String(
        (
          await db.query("SELECT pg_get_functiondef($1::regprocedure) AS definition", [
            signatures[1],
          ])
        ).rows[0].definition,
      );
      assert.match(before, /^CREATE OR REPLACE FUNCTION/);
      for (const signature of signatures)
        await db.exec(`
    REVOKE ALL ON FUNCTION ${signature} FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION ${signature} TO service_role;
  `);
      const catalog = () =>
        db.query(`SELECT proname,proacl,proconfig,prosecdef
    FROM pg_proc WHERE proname IN ('ledger_execute_expense_v2','ledger_replay_expense_v2')
    ORDER BY proname`);
      const aclBefore = await catalog();
      await db.exec(`GRANT EXECUTE ON FUNCTION ${signatures[1]} TO authenticated`);
      await assert.rejects(db.exec(patch), {
        code: "55000",
        message: "ACCOUNT_DELETION_LEDGER_REPLAY_PREIMAGE",
      });
      await db.exec("ROLLBACK");
      await db.exec(`REVOKE EXECUTE ON FUNCTION ${signatures[1]} FROM authenticated`);
      assert.deepEqual(await catalog(), aclBefore);

      const arg = (n: number) => "10000000-0000-4000-8000-" + String(n).padStart(12, "0");
      const actor = arg(1),
        trip = arg(2),
        expense = arg(3),
        row = arg(4);
      const envelope = JSON.stringify({
        idempotencyKey: "original",
        commandId: arg(5),
        patchOrIntent: { type: "UPDATE" },
        intentSequence: 1,
        observedServerRevision: 1,
      });
      const args = [actor, trip, expense, envelope];
      const query = [
        "SELECT public.ledger_replay_expense_v2($1,$2,$3,$4::jsonb,NULL,NULL) AS body",
        "SELECT public.ledger_execute_expense_v2($1,$2,$3,$4::jsonb,NULL,1,NULL,NULL,NULL,NULL,NULL) AS body",
      ];
      await db.query(
        `INSERT INTO public.ledger_idempotency_keys
    SELECT $5,$1,$2,'EXPENSE_COMMAND_V2','original',
      encode(extensions.digest(jsonb_build_object('expenseId',$3::uuid,'envelope',$4::jsonb,'reason',NULL::text,'resolution',NULL::jsonb)::text,'sha256'),'hex'),
      '{"name":"Synthetic historical alias"}'::jsonb`,
        [...args, row],
      );
      await db.exec("SET ROLE service_role");
      for (const sql of query)
        assert.deepEqual((await db.query(sql, args)).rows, [
          { body: { name: "Synthetic historical alias" } },
        ]);
      await db.exec("RESET ROLE");
      await db.exec(patch);
      assert.deepEqual(await catalog(), aclBefore);
      await db.query(
        "INSERT INTO public.otr_account_deletion_ledger_receipt_holds VALUES ($1,$2)",
        [row, arg(6)],
      );
      await db.exec("SET ROLE service_role");
      for (const sql of query)
        assert.deepEqual((await db.query(sql, args)).rows, [
          { body: { name: "Synthetic historical alias" } },
        ]);
      await db.exec("RESET ROLE");
      await db.query(
        "INSERT INTO public.otr_account_deletion_ledger_receipt_holds VALUES ($1,$2)",
        [row, trip],
      );
      await db.exec("SET ROLE service_role");
      for (const sql of query) {
        await assert.rejects(db.query(sql, args), {
          code: "PT409",
          message: "LEDGER_RECEIPT_RESTRICTED",
        });
        await assert.rejects(
          db.query(sql, [
            ...args.slice(0, 3),
            JSON.stringify({ ...JSON.parse(envelope), intentSequence: 2 }),
          ]),
          { message: "IDEMPOTENCY_CONFLICT" },
        );
      }
      await db.exec("RESET ROLE");
      await assert.rejects(db.exec(patch), {
        code: "55000",
        message: "ACCOUNT_DELETION_LEDGER_REPLAY_PREIMAGE",
      });
      await db.exec("ROLLBACK");
      await db.exec(before);
      await assert.rejects(db.exec(patch), {
        code: "55000",
        message: "ACCOUNT_DELETION_LEDGER_REPLAY_PREIMAGE",
      });
      await db.exec("ROLLBACK");
      assert.deepEqual((await db.query(query[1], args)).rows, [
        { body: { name: "Synthetic historical alias" } },
      ]);
      assert.deepEqual(await catalog(), aclBefore);
    } finally {
      await db.close();
    }
  },
);

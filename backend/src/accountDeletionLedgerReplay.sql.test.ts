import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { it } from "vitest";

const engine = process.env.OTR_ACCOUNT_DELETION_PGLITE;

it.skipIf(!engine)(
  "protects exact typed and legacy Ledger replays while preserving idempotency",
  async () => {
    const { PGlite } = await import(engine!);
    const pgcryptoPath = new URL("./contrib/pgcrypto.js", pathToFileURL(engine!)).href;
    const { pgcrypto } = await import(pgcryptoPath);
    const db = new PGlite({ extensions: { pgcrypto } });
    const read = (name: string) =>
      readFileSync("supabase/migrations/" + name + ".sql", "utf8");
    const typed = read("20260929000100_expense_consistency_v2");
    const conflicts = read("20260912000300_ledger_2_stage_4c_conflicts");
    const extract = (source: string, name: string) => {
      const start = source.search(
        new RegExp("^create(?: or replace)? function public\\." + name + "\\(", "m"),
      );
      const end = source.indexOf("\n$$;", start);
      assert.ok(start >= 0 && end > start);
      return source.slice(start, end + 4);
    };
    // Hosted moved the finalized checks to enclosing guards. Reconstruct the
    // exact leaf preimages here, and reject any drift in the installer itself.
    const hostedFinalizedGuard =
      /\n  if exists \(\n[\s\S]*?raise exception 'FINALIZED_SETTLEMENT_PROTECTED';\n  end if;\n/;
    const createLeaf = extract(
      read("20260912000100_ledger_2_stage_4a_create"),
      "ledger_create_expense_4a",
    )
      .replace(
        "ledger_create_expense_4a(",
        "ledger_create_expense_4a_pre_settlement_participation(",
      )
      .replace(hostedFinalizedGuard, "");
    const mutateLeaf = extract(
      read("20260912000200_ledger_2_stage_4b_mutations"),
      "ledger_mutate_expense_4b",
    )
      .replace(
        "ledger_mutate_expense_4b(",
        "ledger_mutate_expense_4b_pre_settlement_participation(",
      )
      .replace(hostedFinalizedGuard, "")
      .replace(
        "  if command_type_value = 'UPDATE_EXPENSE' then",
        "  if command_type_value = 'UPDATE_EXPENSE' then\n    if current_expense.business_status = 'DELETED' then raise exception 'EXPENSE_DELETED'; end if;",
      );
    const legacy = [
      {
        body: extract(
          read("20260913000100_ledger_2_stage_7_2b_adjustments"),
          "ledger_apply_valuation_5_1",
        ).replace(
          "ledger_apply_valuation_5_1(",
          "ledger_apply_valuation_5_1_unprotected(",
        ),
        signature:
          "ledger_apply_valuation_5_1_unprotected(uuid,uuid,uuid,text,text,jsonb,jsonb,jsonb)",
        command: "APPLY_VALUATION",
        query: "ledger_apply_valuation_c($1,$2,$3,'original',$4,'{}','{}','{}',false)",
        serviceRole: false,
        idempotentReplay: true,
      },
      {
        body: createLeaf,
        signature:
          "ledger_create_expense_4a_pre_settlement_participation(uuid,uuid,text,text,jsonb)",
        command: "CREATE_EXPENSE",
        query:
          "ledger_create_expense_4a_pre_settlement_participation($1,$2,'original',$3,'{}')",
        serviceRole: true,
        idempotentReplay: true,
      },
      {
        body: mutateLeaf,
        signature:
          "ledger_mutate_expense_4b_pre_settlement_participation(uuid,uuid,uuid,text,bigint,text,text,text,jsonb)",
        command: "UPDATE_EXPENSE",
        query:
          "ledger_mutate_expense_4b_pre_settlement_participation($1,$2,$3,'UPDATE_EXPENSE',1,NULL,$4,'original','{}')",
        serviceRole: true,
        idempotentReplay: true,
      },
      {
        body: extract(conflicts, "ledger_resolve_expense_conflict_4c").replace(
          "ledger_resolve_expense_conflict_4c(",
          "ledger_resolve_expense_conflict_4c_pre_v2(",
        ),
        signature:
          "ledger_resolve_expense_conflict_4c_pre_v2(uuid,uuid,uuid,uuid,bigint,text,jsonb,text,text,text,jsonb)",
        command: "RESOLVE_EXPENSE_CONFLICT",
        query:
          "ledger_resolve_expense_conflict_4c($1,$2,$3,$3,1,'KEEP_JOURNEY','{}','reason','original',$4,'{}')",
        serviceRole: false,
        idempotentReplay: true,
      },
      {
        body: extract(conflicts, "ledger_record_conflict_4c").replace(
          "ledger_record_conflict_4c(",
          "ledger_record_conflict_4c_pre_v2(",
        ),
        signature:
          "ledger_record_conflict_4c_pre_v2(uuid,uuid,uuid,text,text,text,jsonb)",
        command: "DELETE_EXPENSE",
        query: "ledger_record_conflict_4c($1,$2,$3,'DELETE_EXPENSE','original',$4,'{}')",
        serviceRole: false,
        idempotentReplay: false,
      },
      {
        body: extract(
          read("20260925000100_ledger_economic_date_completion"),
          "ledger_complete_expense_economic_date_v1",
        ),
        signature:
          "ledger_complete_expense_economic_date_v1(uuid,uuid,uuid,bigint,date,text,text,text,jsonb)",
        command: "COMPLETE_ECONOMIC_DATE_V1",
        query:
          "ledger_complete_expense_economic_date_v1($1,$2,$3,1,'2026-09-01','USER_CONFIRMED_V1','original',$4,'{}')",
        serviceRole: true,
        idempotentReplay: true,
      },
    ];
    const patch = readFileSync("backend/sql/accountDeletionLedgerReplay.sql", "utf8");
    const signatures = [
      "public.ledger_replay_expense_v2(uuid,uuid,uuid,jsonb,text,jsonb)",
      "public.ledger_execute_expense_v2(uuid,uuid,uuid,jsonb,text,bigint,jsonb,text,jsonb,jsonb,jsonb)",
    ];
    try {
      await db.exec(`
    CREATE SCHEMA extensions;
    CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
    CREATE TABLE public.expenses(id uuid, journey_id uuid);
    CREATE TABLE public.ledger_settings(journey_id uuid);
    CREATE TABLE public.ledger_rate_quotes(id uuid);
    CREATE TABLE public.payment_records(id uuid);
    CREATE TABLE public.ledger_idempotency_keys(id uuid,actor_user_id uuid,journey_id uuid,command_type text,idempotency_key text,payload_hash text,response_body jsonb);
    CREATE TABLE public.otr_account_deletion_ledger_receipt_holds(receipt_id uuid,trip_id uuid);
    CREATE ROLE service_role; CREATE ROLE anon; CREATE ROLE authenticated;
  `);
      for (const name of ["ledger_replay_expense_v2", "ledger_execute_expense_v2"])
        await db.exec(extract(typed, name));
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
      for (const { body, signature, serviceRole } of legacy) {
        await db.exec(body);
        await db.exec(`REVOKE ALL ON FUNCTION public.${signature} FROM PUBLIC`);
        if (serviceRole)
          await db.exec(`GRANT EXECUTE ON FUNCTION public.${signature} TO service_role`);
      }
      for (const entry of [
        ["ledger_record_conflict_4c", "uuid,uuid,uuid,text,text,text,jsonb"],
        [
          "ledger_resolve_expense_conflict_4c",
          "uuid,uuid,uuid,uuid,bigint,text,jsonb,text,text,text,jsonb",
        ],
      ]) {
        const [name, signature] = entry;
        await db.exec(extract(typed, name));
        await db.exec(`REVOKE ALL ON FUNCTION public.${name}(${signature}) FROM PUBLIC;
          GRANT EXECUTE ON FUNCTION public.${name}(${signature}) TO service_role`);
      }
      await db.exec(
        extract(
          read("20260918000200_ledger_phase_e_finalized_replay_guard"),
          "ledger_apply_valuation_5_1",
        ),
      );
      await db.exec(
        extract(
          read("20260917000500_ledger_reference_valuation_guard"),
          "ledger_apply_valuation_c",
        ),
      );
      await db.exec(`
        REVOKE ALL ON FUNCTION public.ledger_apply_valuation_5_1(uuid,uuid,uuid,text,text,jsonb,jsonb,jsonb) FROM PUBLIC;
        REVOKE ALL ON FUNCTION public.ledger_apply_valuation_c(uuid,uuid,uuid,text,text,jsonb,jsonb,jsonb,boolean) FROM PUBLIC;
        GRANT EXECUTE ON FUNCTION public.ledger_apply_valuation_c(uuid,uuid,uuid,text,text,jsonb,jsonb,jsonb,boolean) TO service_role;
      `);
      const catalog = () =>
        db.query(`SELECT proname,proacl,proconfig,prosecdef
    FROM pg_proc WHERE proname ~ '^ledger_(expense|execute|replay|record|resolve|create|mutate|complete)'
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
      for (const [index, { command }] of legacy.entries())
        await db.query(
          `INSERT INTO public.ledger_idempotency_keys
          VALUES ($1,$2,$3,$4,'original','legacy-hash','{"name":"Synthetic historical alias"}')`,
          [arg(20 + index), actor, trip, command],
        );
      const checkLegacyReplay = async (held: boolean) => {
        for (const { query, idempotentReplay } of legacy) {
          const sql = "SELECT public." + query + " AS body";
          const args = query.includes("$4")
            ? [actor, trip, expense, "legacy-hash"]
            : [actor, trip, "legacy-hash"];
          if (held)
            await assert.rejects(db.query(sql, args), {
              code: "PT409",
              message: "LEDGER_RECEIPT_RESTRICTED",
            });
          else
            assert.deepEqual((await db.query(sql, args)).rows, [
              {
                body: idempotentReplay
                  ? { name: "Synthetic historical alias", idempotentReplay: true }
                  : { name: "Synthetic historical alias" },
              },
            ]);
          await assert.rejects(db.query(sql, [...args.slice(0, -1), "wrong-hash"]), {
            message: "IDEMPOTENCY_CONFLICT",
          });
        }
      };
      await db.exec("SET ROLE service_role");
      for (const sql of query)
        assert.deepEqual((await db.query(sql, args)).rows, [
          { body: { name: "Synthetic historical alias" } },
        ]);
      await db.exec("RESET ROLE");
      await db.exec(patch);
      await db.exec("SET ROLE service_role");
      await checkLegacyReplay(false);
      await db.exec("RESET ROLE");
      await db.query(
        "INSERT INTO public.otr_account_deletion_ledger_receipt_holds SELECT id, journey_id FROM public.ledger_idempotency_keys WHERE payload_hash='legacy-hash'",
      );
      await db.exec("SET ROLE service_role");
      await checkLegacyReplay(true);
      await db.exec("RESET ROLE");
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

it.skipIf(!engine)("checks the locked inventory and rejects new copies of a retired participant label", async () => {
  const { PGlite } = await import(engine!);
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
      CREATE TABLE public.otr_account_deletion_person_retirements (trip_id uuid, person_id uuid);
      CREATE TABLE public.ledger_idempotency_keys (id uuid, journey_id uuid, response_body jsonb);
      CREATE TABLE public.expense_revision_evidence (receipt_id uuid, canonical jsonb, observed_base jsonb);
      CREATE TABLE public.expense_audit_events (journey_id uuid, metadata jsonb);
      CREATE TABLE public.settlement_audit_events (journey_id uuid, metadata jsonb);
      CREATE TABLE public.expense_correction_requests (journey_id uuid, proposed_aggregate jsonb);
      CREATE TABLE public.expense_participants (journey_id uuid, member_id uuid, display_name_snapshot text);
      CREATE TABLE public.settlement_adjustment_deltas (LIKE public.expense_participants);
      CREATE TABLE public.settlement_member_balances (LIKE public.expense_participants);
    `);
    const install = readFileSync("backend/sql/accountDeletionLedgerHistoryGuard.sql", "utf8");
    const definitionEnd = install.indexOf("DO $install$");
    assert.ok(definitionEnd > 0);
    // The target-preimage substitutions are exercised separately against the
    // exact Hosted functions. This fixture tests the durable write boundary.
    await db.exec(install.slice(0, definitionEnd) + "COMMIT;");

    const trip = "00000000-0000-4000-8000-000000000111";
    const person = "00000000-0000-4000-8000-000000000222";
    const receipt = "00000000-0000-4000-8000-000000000333";
    const original = { entity: { participants: [{ memberId: person, displayNameSnapshot: "Former name" }] } };
    await db.query("INSERT INTO public.ledger_idempotency_keys VALUES ($1,$2,$3)", [receipt, trip, original]);
    const check = "SELECT public.otr_account_deletion_assert_ledger_history_inventory($1,$2,$3::uuid[])";
    await assert.rejects(db.query(check, [trip, person, []]), {
      code: "55000", message: "ACCOUNT_DELETION_HISTORY_INVENTORY_STALE",
    });
    await db.query(check, [trip, person, [receipt]]);
    await db.query("INSERT INTO public.otr_account_deletion_person_retirements VALUES ($1,$2)", [trip, person]);
    await assert.rejects(
      db.query("INSERT INTO public.expense_revision_evidence VALUES ($1,NULL,$2)", [receipt, original]),
      { code: "22023", message: "STALE_PARTICIPANT_SNAPSHOT" },
    );
    const legacy = { participants: [{ personId: person, name: "Former name" }] };
    await assert.rejects(
      db.query("INSERT INTO public.expense_correction_requests VALUES ($1,$2)", [trip, legacy]),
      { code: "22023", message: "STALE_PARTICIPANT_SNAPSHOT" },
    );
    const { rows: projected } = await db.query(
      "SELECT public.otr_account_deletion_project_ledger_names($1::jsonb,$2::text[]) AS value",
      [original, [person]],
    );
    const anonymous = { entity: { participants: [{ memberId: person, displayNameSnapshot: "Deleted member" }] } };
    assert.deepEqual(projected, [{ value: anonymous }]);
    await db.query("INSERT INTO public.expense_revision_evidence VALUES ($1,NULL,$2)", [receipt, anonymous]);
    const { rows } = await db.query("SELECT response_body FROM public.ledger_idempotency_keys WHERE id=$1", [receipt]);
    assert.deepEqual(rows, [{ response_body: original }]);
  } finally {
    await db.close();
  }
});

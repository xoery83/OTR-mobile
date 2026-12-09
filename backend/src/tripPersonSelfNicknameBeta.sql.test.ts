import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { it } from "vitest";

const modulePath = process.env.OTR_R03_PGLITE_MODULE;

it.skipIf(!modulePath)(
  "keeps Beta writes bound to current scope and preserves finite admission",
  async () => {
    const { PGlite } = await import(modulePath!);
    const db = new PGlite();
    const actor = randomUUID(),
      trip = randomUUID(),
      other = randomUUID();
    try {
      await db.exec(`
      CREATE ROLE otr_trip_core_v2_gateway;
      CREATE TABLE public.trip_core_activation_gate(singleton boolean, self_nickname_enabled boolean, scope_actor_account_id uuid, scope_trip_id uuid, scope_started_at timestamptz,scope_expires_at timestamptz);
      INSERT INTO public.trip_core_activation_gate VALUES (true,false,'${actor}','${trip}', now()-interval '1 minute',now()+interval '5 minutes');
      CREATE FUNCTION public.trip_sustained_core_read_scope_allowed(uuid,uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT $1='${actor}'::uuid AND $2='${trip}'::uuid $$;
      CREATE FUNCTION public.trip_person_nickname_write_scope(uuid,uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
      CREATE FUNCTION public.trip_person_self_nickname(uuid,uuid,uuid,text,jsonb) RETURNS boolean LANGUAGE sql SECURITY DEFINER AS $$ SELECT public.trip_person_nickname_write_scope($1,$2) $$;
      REVOKE ALL ON FUNCTION public.trip_person_self_nickname(uuid,uuid,uuid,text,jsonb) FROM PUBLIC;
    `);
      await db.exec(
        await readFile(
          new URL("../sql/tripPersonSelfNicknameBeta.sql", import.meta.url),
          "utf8",
        ),
      );
      async function allowed(
        account: string,
        target: string,
        mode: string,
        boundActor = account,
        boundTrip = target,
      ) {
        await db.exec("SET SESSION AUTHORIZATION otr_trip_core_v2_gateway; BEGIN");
        try {
          await db.query(
            "SELECT set_config('otr.core.actor',$1,true), set_config('otr.core.trip',$2,true), set_config('otr.core.self_nickname_mode',$3,true)",
            [boundActor, boundTrip, mode],
          );
          const { rows } = await db.query(
            "SELECT public.trip_person_self_nickname($1,$2,$1,'EXECUTE','{}') AS allowed",
            [account, target],
          );
          return rows[0].allowed;
        } finally {
          await db.exec("ROLLBACK");
          await db.exec("SET SESSION AUTHORIZATION postgres");
        }
      }
      assert.equal(await allowed(actor, trip, ""), false);
      assert.equal(await allowed(actor, trip, "BETA"), true);
      assert.equal(await allowed(actor, trip, "BETA", other), false);
      assert.equal(await allowed(actor, trip, "BETA", actor, other), false);
      assert.equal(await allowed(other, trip, "BETA"), false);
      await db.exec(
        "UPDATE public.trip_core_activation_gate SET self_nickname_enabled=true",
      );
      assert.equal(await allowed(actor, trip, ""), true);
      assert.equal(await allowed(other, trip, ""), false);
      await db.exec("CREATE ROLE authenticated");
      await db.exec("SET SESSION AUTHORIZATION authenticated");
      await assert.rejects(
        db.query("SELECT public.trip_person_self_nickname($1,$2,$1,'EXECUTE','{}')", [
          actor,
          trip,
        ]),
        { code: "42501" },
      );
    } finally {
      await db.close();
    }
  },
);

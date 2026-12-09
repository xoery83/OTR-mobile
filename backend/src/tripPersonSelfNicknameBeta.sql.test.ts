import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { it } from "vitest";

const modulePath = process.env.OTR_R03_PGLITE_MODULE;

it.skipIf(!modulePath)(
  "uses ordinary joined-member admission for self naming",
  async () => {
    const { PGlite } = await import(modulePath!);
    const db = new PGlite();
    const actor = randomUUID(),
      trip = randomUUID(),
      other = randomUUID();
    try {
      await db.exec(`
      CREATE ROLE otr_trip_core_v2_gateway;
      CREATE FUNCTION public.trip_sustained_core_read_scope_allowed(uuid,uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT $1='${actor}'::uuid AND $2='${trip}'::uuid
        AND current_setting('otr.core.actor',true)=$1::text
        AND current_setting('otr.core.trip',true)=$2::text $$;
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
        boundActor = account,
        boundTrip = target,
      ) {
        await db.exec("SET SESSION AUTHORIZATION otr_trip_core_v2_gateway; BEGIN");
        try {
          await db.query(
            "SELECT set_config('otr.core.actor',$1,true), set_config('otr.core.trip',$2,true)",
            [boundActor, boundTrip],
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
      assert.equal(await allowed(actor, trip), true);
      assert.equal(await allowed(actor, trip, other), false);
      assert.equal(await allowed(actor, trip, actor, other), false);
      assert.equal(await allowed(other, trip), false);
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

import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { expect, it } from "vitest";
import { selfNicknameIntentDigest, type SelfNicknameIntent } from "../../src/domain/trip/tripPersonSelfNickname";
import { definition } from "./__fixtures__/tripOrganizerPg";
import { createTripPersonSelfNicknamePgPort } from "./tripPersonSelfNicknamePg";

const modulePath = process.env.OTR_R03_PGLITE_MODULE;

it.skipIf(!modulePath)(
  "updates the existing roster only for the transaction that owns the saved self-name receipt",
  async () => {
    const { PGlite } = await import(modulePath!);
    const db = new PGlite();
    const [actor, other, trip, person, otherPerson] = [
      randomUUID(),
      randomUUID(),
      randomUUID(),
      randomUUID(),
      randomUUID(),
    ];
    try {
      await db.exec(`
      CREATE ROLE otr_trip_core_v2_gateway LOGIN NOINHERIT CONNECTION LIMIT 1;
      CREATE ROLE otr_trip_core_v2_writer NOLOGIN NOINHERIT;
      CREATE ROLE anon;
      CREATE ROLE authenticated;
      CREATE ROLE service_role;
      CREATE SCHEMA auth;
      CREATE TABLE auth.users(id uuid PRIMARY KEY, is_anonymous boolean DEFAULT false, deleted_at timestamptz, banned_until timestamptz);
      INSERT INTO auth.users(id) VALUES('${actor}'),('${other}');
      CREATE SCHEMA otr_auth_guest_composite;
      CREATE FUNCTION otr_auth_guest_composite.has_scope() RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
      CREATE TABLE public.trips(id uuid PRIMARY KEY, created_by uuid);
      CREATE TABLE public.trip_create_receipts(actor_account_id uuid, trip_id uuid, request_payload jsonb);
      CREATE TABLE public.trip_sustained_dev_policy(actor_account_id uuid, enabled boolean, revoked_at timestamptz);
      CREATE TABLE public.journey_removed_users(trip_id uuid, user_id uuid);
      CREATE TABLE public.journey_members(id uuid PRIMARY KEY, trip_id uuid, user_id uuid, status text, display_name text, updated_at timestamptz);
      CREATE TABLE public.trip_core_activation_gate(singleton boolean, scope_actor_account_id uuid, scope_trip_id uuid, scope_started_at timestamptz, scope_expires_at timestamptz);
      INSERT INTO public.trip_core_activation_gate VALUES(true,null,null,null,null);
      INSERT INTO public.trips VALUES('${trip}','${other}');
      INSERT INTO public.trip_create_receipts VALUES('${other}','${trip}','{"formatVersion":2}');
      INSERT INTO public.journey_members VALUES('${person}','${trip}','${actor}','linked','iPad Guest',now()),('${otherPerson}','${trip}','${other}','linked','Organizer',now());
      CREATE FUNCTION public.trip_person_hash(text,jsonb) RETURNS text LANGUAGE sql AS $$
        SELECT encode(sha256(convert_to($1||chr(10)||(SELECT '['||string_agg(value::text,',' ORDER BY ordinal)||']' FROM jsonb_array_elements($2) WITH ORDINALITY AS entry(value,ordinal)), 'UTF8')),'hex')
      $$;
      CREATE FUNCTION public.trip_event_keys(jsonb,text[]) RETURNS boolean LANGUAGE sql AS $$ SELECT (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys($1) k) = (SELECT array_agg(k ORDER BY k) FROM unnest($2) k) $$;
      CREATE FUNCTION public.trip_event_utc_timestamp(timestamptz) RETURNS text LANGUAGE sql AS $$
        SELECT to_char($1 at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
      $$;
      SET otr.auth.approved_project_ref='tuqigdxrvrerfewsxqgm';
      SET otr.core.self_nickname_install_gate='OTR_SELF_NICKNAME_V1_DEFAULT_CLOSED';
    `);
      const coreCompatibility = await readFile(
        new URL("../sql/core-manual-compat/FORWARD.sql", import.meta.url),
        "utf8",
      );
      await db.exec(definition(coreCompatibility, "trip_sustained_core_read_scope_allowed"));
      await db.exec(
        await readFile(
          new URL("../sql/tripPersonSelfNickname.sql", import.meta.url),
          "utf8",
        ),
      );
      await db.exec(
        await readFile(
          new URL("../sql/tripPersonSelfNicknameBeta.sql", import.meta.url),
          "utf8",
        ),
      );
      await db.exec(`
      CREATE FUNCTION otr_auth_guest_composite.read_state_allowed(uuid,text) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
      CREATE TABLE public.trip_core_read_state(trip_id uuid PRIMARY KEY, epoch uuid, revision bigint, access_revision bigint);
      INSERT INTO public.trip_core_read_state VALUES('${trip}',gen_random_uuid(),1,1);
    `);
      await db.exec(`
      CREATE FUNCTION public.trip_core_finite_read_state_guard() RETURNS trigger
      LANGUAGE plpgsql SET search_path=pg_catalog AS $fixture$
      DECLARE trip uuid := NEW.trip_id;
      BEGIN
 IF current_user='postgres' AND session_user='otr_trip_core_v2_gateway' THEN
  IF TG_OP='INSERT' AND otr_auth_guest_composite.read_state_allowed(trip,'CREATE') THEN RETURN NEW; END IF;
   END IF;
   IF session_user='otr_trip_core_v2_gateway' THEN
     RAISE EXCEPTION 'CORE_V2_CAPABILITY_CLOSED' USING ERRCODE='42501';
   END IF;
   RETURN NEW;
      END $fixture$;
    `);
      await db.exec(`
      CREATE TRIGGER finite_core_read_state_scope BEFORE INSERT OR DELETE OR UPDATE ON public.trip_core_read_state FOR EACH ROW EXECUTE FUNCTION public.trip_core_finite_read_state_guard();
      CREATE FUNCTION public.trip_core_invalidate_actor_read() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$ BEGIN
        UPDATE public.trip_core_read_state SET revision=revision+1,access_revision=access_revision+1 WHERE trip_id=OLD.trip_id;
        RETURN NEW;
      END $$;
      CREATE TRIGGER core_v2_person_read_invalidation AFTER UPDATE ON public.journey_members FOR EACH ROW EXECUTE FUNCTION public.trip_core_invalidate_actor_read();
    `);
      await db.exec("SET SESSION AUTHORIZATION otr_trip_core_v2_gateway");
      async function rpc(method: string, payload: unknown, target = person) {
        await db.exec("BEGIN");
        try {
          await db.query(
            "SELECT set_config('otr.core.actor',$1,true), set_config('otr.core.trip',$2,true)",
            [actor, trip],
          );
          const { rows } = await db.query(
            "SELECT public.trip_person_self_nickname($1,$2,$3,$4,$5::jsonb) AS result",
            [actor, trip, target, method, JSON.stringify(payload)],
          );
          await db.exec("COMMIT");
          return rows[0].result;
        } catch (error) {
          await db.exec("ROLLBACK");
          throw error;
        }
      }
      assert.equal((await rpc("READ", {})).nickname, "iPad Guest");
      const intent: SelfNicknameIntent = {
        contractVersion: 1,
        command: "SET_SELF_TRIP_NICKNAME",
        operationId: randomUUID(),
        tripId: trip,
        personId: person,
        expectedNicknameRevision: 0,
        nickname: "Jo",
      };
      const makeCommand = (value: SelfNicknameIntent) => ({
        ...value, intentDigest: selfNicknameIntentDigest(value, actor),
      });
      const original = makeCommand(intent);
      await assert.rejects(rpc("EXECUTE", original), {
        code: "42501",
        message: "CORE_V2_CAPABILITY_CLOSED",
      });
      assert.equal((await rpc("READ", {})).nickname, "iPad Guest");
      await db.exec("SET SESSION AUTHORIZATION postgres");
      await db.exec(
        "SELECT set_config('otr.core.self_nickname_read_state_preimage',md5(pg_get_functiondef('public.trip_core_finite_read_state_guard()'::regprocedure)),false)",
      );
      const fix = await readFile(
        new URL("../sql/tripPersonSelfNicknameReadState.sql", import.meta.url),
        "utf8",
      );
      await db.exec(fix);
      await db.exec("SET SESSION AUTHORIZATION otr_trip_core_v2_gateway");
      const result = await rpc("EXECUTE", original);
      assert.equal(result.receipt.outcome, "APPLIED");
      assert.deepEqual(result.receipt.resulting, { nickname: "Jo", nicknameRevision: 1 });
      assert.equal((await rpc("READ", {})).nickname, "Jo");
      assert.equal((await rpc("EXECUTE", original)).idempotentReplay, true);
      assert.equal(
        (
          await rpc("EXECUTE", makeCommand({
            ...intent,
            operationId: randomUUID(),
            nickname: "Stale",
          }))
        ).receipt.outcome,
        "REVISION_CONFLICT",
      );
      await assert.rejects(rpc("READ", {}, otherPerson), { code: "42501" });
      await assert.rejects(
        rpc("EXECUTE", makeCommand({ ...intent, personId: otherPerson }), otherPerson),
        { code: "42501" },
      );
      await db.exec("SET SESSION AUTHORIZATION postgres");
      const state = await db.query(
        "SELECT revision::int,access_revision::int FROM public.trip_core_read_state WHERE trip_id=$1",
        [trip],
      );
      assert.deepEqual(state.rows, [{ revision: 2, access_revision: 2 }]);
      await assert.rejects(db.exec(fix), { code: "42501" });
      await db.exec("ROLLBACK");
      const store = await db.query(
        "SELECT display_name, nickname_revision::int FROM public.journey_members WHERE id=$1",
        [otherPerson],
      );
      assert.deepEqual(store.rows, [{ display_name: "Organizer", nickname_revision: 0 }]);

      // Account deletion can clear the creator from both rows while the linked
      // Traveler and the historical Create Receipt are retained.
      await db.query("UPDATE public.trips SET created_by=NULL WHERE id=$1", [trip]);
      await db.query("UPDATE public.trip_create_receipts SET actor_account_id=NULL WHERE trip_id=$1", [trip]);
      await db.exec("SET SESSION AUTHORIZATION otr_trip_core_v2_gateway");
      await assert.rejects(rpc("READ", {}), { code: "42501" });

      const port = createTripPersonSelfNicknamePgPort({
        withLease: async (work) => work({
          query: (sql, params) => db.query(sql, params ? [...params] : undefined),
          retire() {},
        }),
      });
      const self = { accountId: actor, tripId: trip, personId: person };
      await expect(port.read(self)).resolves.toMatchObject({ nickname: "Jo", nicknameRevision: 1 });
      await expect(port.read({ ...self, personId: otherPerson })).rejects.toMatchObject({ status: 403 });
      const edit = makeCommand({
        ...intent, operationId: randomUUID(), expectedNicknameRevision: 1, nickname: "Continuing Traveler",
      });
      const accepted = await port.execute(self, edit);
      expect(accepted.receipt.outcome).toBe("APPLIED");
      await expect(port.read(self)).resolves.toMatchObject({ nickname: "Continuing Traveler", nicknameRevision: 2 });
      await expect(port.recover(self, edit.operationId, { intentDigest: edit.intentDigest }))
        .resolves.toEqual({ kind: "EXACT_RECEIPT", receipt: accepted.receipt });

      await db.exec("SET SESSION AUTHORIZATION postgres");
      await db.query("INSERT INTO public.journey_removed_users VALUES($1,$2)", [trip, actor]);
      await db.exec("SET SESSION AUTHORIZATION otr_trip_core_v2_gateway");
      await expect(port.read(self)).rejects.toMatchObject({ status: 403 });
      await expect(port.recover(self, edit.operationId, { intentDigest: edit.intentDigest }))
        .rejects.toMatchObject({ status: 403 });
    } finally {
      await db.close();
    }
  },
);

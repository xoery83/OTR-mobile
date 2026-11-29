import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, it } from "vitest";
import { definition } from "./__fixtures__/tripOrganizerPg";

const pg = process.env.OTR_R03_PGLITE_MODULE;
it.skipIf(!pg)("adopts the existing P2 field-patch eligibility without loosening full writes or scope", async () => {
  const { PGlite } = await import(/* @vite-ignore */ pg!);
  const db = new PGlite();
  const [actor, another, trip, item, foreign] = Array.from({ length: 5 }, () => randomUUID());
  let stage = "fixture setup";
  try {
    await db.exec(`
      CREATE ROLE supabase_admin NOLOGIN;
      CREATE ROLE otr_trip_core_v2_writer NOLOGIN NOINHERIT;
      CREATE ROLE otr_trip_core_v2_gateway LOGIN NOINHERIT CONNECTION LIMIT 1;
      GRANT USAGE ON SCHEMA public TO otr_trip_core_v2_gateway;
      CREATE SCHEMA auth;
      CREATE SCHEMA otr_auth_guest_composite;
      CREATE FUNCTION otr_auth_guest_composite.has_scope() RETURNS boolean LANGUAGE sql AS
        $$ SELECT current_setting('test.guest',true) IS NOT DISTINCT FROM '1' $$;
      CREATE FUNCTION otr_auth_guest_composite.scope_allowed(uuid,uuid,uuid,text) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
      CREATE TABLE auth.users(id uuid,is_anonymous boolean,deleted_at timestamptz,banned_until timestamptz);
      CREATE TABLE public.trip_sustained_dev_policy(actor_account_id uuid,enabled boolean,revoked_at timestamptz);
      CREATE TABLE public.trips(id uuid,created_by uuid);
      CREATE TABLE public.trip_create_receipts(operation_id uuid,actor_account_id uuid,trip_id uuid,request_payload jsonb);
      CREATE TABLE public.trip_metadata_update_receipts(operation_id uuid,actor_account_id uuid,trip_id uuid);
      CREATE TABLE public.trip_members(trip_id uuid,user_id uuid);
      CREATE TABLE public.journey_members(trip_id uuid,user_id uuid,status text,role text);
      CREATE TABLE public.journey_removed_users(trip_id uuid,user_id uuid);
      CREATE TABLE public.itinerary_events(id uuid,trip_id uuid,owner_account_id uuid,experience_family text);
      CREATE TABLE public.trip_flight_intents(event_id uuid,trip_id uuid,qualification text);
      CREATE TABLE public.trip_booking_item_links(trip_id uuid,item_id uuid,active boolean);
      CREATE TABLE public.itinerary_transport_services(trip_id uuid,event_id uuid);
      CREATE TABLE public.trip_core_command_receipts(actor_account_id uuid,trip_id uuid,outcome text,
        command_version int,intent_version int,receipt_version int,canonical_intent_text text,operation_id uuid,
        intent_sha256 text,receipt_sha256 text,body jsonb);
      INSERT INTO auth.users VALUES ('${actor}',false,NULL,NULL), ('${another}',false,NULL,NULL);
      INSERT INTO public.trips VALUES ('${trip}','${another}');
      INSERT INTO public.journey_members VALUES ('${trip}','${actor}','linked','group_member');
      INSERT INTO public.itinerary_events VALUES ('${item}','${trip}','${actor}','P2');
      INSERT INTO public.trip_flight_intents VALUES ('${item}','${trip}','SPARSE');
    `);
    stage = "install original";
    const canonical = await readFile(new URL("../../backend/sql/core-manual-compat/FORWARD.sql", import.meta.url), "utf8");
    const original = definition(canonical, "trip_sustained_dev_scope_allowed");
    await db.exec(original);
    const lookup = async (account = actor, targetTrip = trip) => (await db.query(
      "SELECT public.trip_sustained_dev_scope_allowed($1,$2,NULL,'CORE_P2_DETAILS') AS allowed",
      [account, targetTrip],
    )).rows[0].allowed;
    await db.exec(`SET SESSION AUTHORIZATION otr_trip_core_v2_gateway;
      SET otr.core.actor='${actor}'; SET otr.core.trip='${trip}'; SET otr.core.manual_compat='MANUAL';
      SET otr.core.target_item='${item}'; SET otr.core.command='SET_AUTHORED_FLIGHT_DETAILS';
      SET otr.core.family='P2'; SET otr.core.admission='MANUAL'; SET otr.core.p2_field_patch='1';`);
    stage = "original denial";
    expect(await lookup()).toBe(false);
    await db.exec("SET SESSION AUTHORIZATION postgres; SET otr.core.p2_field_patch_fixture='DISPOSABLE'");
    stage = "apply splice";
    await db.exec(await readFile(new URL("../../docs/ops/p2-ordinary-flight-edit/p2-ordinary-field-patch.local.sql", import.meta.url), "utf8"));
    await db.exec("SET SESSION AUTHORIZATION otr_trip_core_v2_gateway");
    stage = "patched allow";
    expect((await db.query(`SELECT session_user AS actor_role, current_setting('otr.core.actor',true) AS actor,
      current_setting('otr.core.p2_field_patch',true) AS patch,
      public.trip_sustained_dev_scope_allowed($1,$2,NULL,'CORE') AS base`, [actor, trip])).rows[0]).toMatchObject({
      actor_role: "otr_trip_core_v2_gateway", actor, patch: "1", base: true,
    });
    expect(await lookup()).toBe(true);
    expect(await lookup(another)).toBe(false);
    expect(await lookup(actor, foreign)).toBe(false);
    await db.exec("SET otr.core.p2_field_patch='';");
    expect(await lookup()).toBe(false);
    await db.exec("SET otr.core.p2_field_patch='1'; SET otr.core.admission='IMPORT';");
    expect(await lookup()).toBe(false);
    await db.exec("SET otr.core.admission='MANUAL'; SET test.guest='1';");
    expect(await lookup()).toBe(false);
    await db.exec(`SET test.guest='0'; SET SESSION AUTHORIZATION postgres;
      INSERT INTO public.trip_booking_item_links VALUES ('${trip}','${item}',true);
      SET SESSION AUTHORIZATION otr_trip_core_v2_gateway;`);
    expect(await lookup()).toBe(false);
    await db.exec(`SET SESSION AUTHORIZATION postgres; DELETE FROM public.trip_booking_item_links;
      INSERT INTO public.journey_removed_users VALUES ('${trip}','${actor}');
      SET SESSION AUTHORIZATION otr_trip_core_v2_gateway;`);
    expect(await lookup()).toBe(false);
  } catch (error) {
    throw new Error(`P2 fixture ${stage}: ${(error as Error).message}`, { cause: error });
  } finally {
    await db.close();
  }
});

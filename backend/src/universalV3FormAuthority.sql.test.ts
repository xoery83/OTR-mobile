import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { expect, it } from "vitest";

const fixtureEntry = process.env.OTR_R22_PGLITE_ENTRY;

it.skipIf(!fixtureEntry)("R22 form-only Trip authority uses actual PostgreSQL roles and reverses exactly", async () => {
  const { PGlite } = await import(pathToFileURL(fixtureEntry!).href);
  const db = new PGlite();
  const tracking = await readFile(new URL("../sql/universal_sustained_source_candidate.sql", import.meta.url), "utf8");
  const install = await readFile(new URL("../sql/r22-metered-form/trip_authority_candidate.sql", import.meta.url), "utf8");
  const old = tracking.slice(tracking.indexOf("CREATE FUNCTION public.trip_sustained_universal_allowed"),
    tracking.indexOf("CREATE TEMP TABLE universal_source_owner_edge"));
  const owner = randomUUID(), traveler = randomUUID(), other = randomUUID(), legacy = randomUUID();
  const trip = randomUUID(), fresh = randomUUID(), legacyTrip = randomUUID();
  const def = "public.trip_sustained_universal_allowed(uuid,uuid)";
  const fingerprint = async () => (await db.query(
    `SELECT p.oid::text,pg_get_functiondef(p.oid) AS body,p.proacl::text
       FROM pg_proc p WHERE p.oid='${def}'::regprocedure`,
  )).rows[0] as { oid: string; body: string; proacl: string };
  const hash = (body: string) => createHash("sha256").update(body).digest("hex");
  const apply = async (direction: string, state: Awaited<ReturnType<typeof fingerprint>>) => {
    await db.exec("SET SESSION AUTHORIZATION postgres");
    return db.transaction(async (tx: typeof db) => {
      await tx.query(
        "SELECT set_config('otr.maintenance.r22_expected_sha256',$1,true),set_config('otr.maintenance.r22_direction',$2,true)," +
        "set_config('otr.maintenance.r22_expected_oid',$3,true),set_config('otr.maintenance.r22_expected_acl_sha256',$4,true)",
        [hash(state.body), direction, state.oid, hash(state.proacl ?? "<NULL>")],
      );
      await tx.exec(install);
    });
  };
  const gateway = "otr_external_integration_call_gateway";
  const source = "otr_trip_source_command_gateway";
  const check = async (role: string, actor: string, target: string, pin = "", cost = "on") =>
    db.transaction(async (tx: typeof db) => {
      await tx.exec(`SET LOCAL SESSION AUTHORIZATION ${role}`);
      await tx.query("SELECT set_config('otr.universal_v3_form_scope',$1,true),set_config('otr.ai_cost_guard',$2,true)", [pin, cost]);
      return (await tx.query("SELECT public.r22_fixture_allow($1::uuid,$2::uuid) allowed", [actor, target])).rows[0].allowed;
    });

  try {
    await db.exec(`
      CREATE ROLE anon; CREATE ROLE supabase_admin; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE ROLE authenticator;
      CREATE ROLE otr_external_integration_call_gateway LOGIN NOINHERIT CONNECTION LIMIT 1;
      CREATE ROLE otr_trip_source_command_gateway LOGIN NOINHERIT CONNECTION LIMIT 1;
      CREATE ROLE otr_external_integration_meter_writer NOLOGIN NOINHERIT;
      CREATE ROLE otr_trip_source_writer NOLOGIN NOINHERIT;
      GRANT USAGE ON SCHEMA public TO anon,otr_external_integration_call_gateway,
        otr_trip_source_command_gateway,otr_external_integration_meter_writer,otr_trip_source_writer;
      GRANT CREATE ON SCHEMA public TO otr_external_integration_meter_writer;
      CREATE TABLE public.trip_sustained_dev_policy(actor_account_id uuid, enabled boolean, revoked_at timestamptz,
        universal_import_enabled boolean, adoption_cutoff timestamptz);
      CREATE TABLE public.trips(id uuid PRIMARY KEY, created_by uuid);
      CREATE TABLE public.trip_create_receipts(actor_account_id uuid,trip_id uuid,request_payload jsonb,created_at timestamptz);
      CREATE TABLE public.journey_members(trip_id uuid,user_id uuid,status text,role text);
      CREATE TABLE public.journey_removed_users(trip_id uuid,user_id uuid);
      INSERT INTO public.trips VALUES ('${trip}','${other}'),('${fresh}','${owner}'),('${legacyTrip}','${legacy}');
      INSERT INTO public.trip_sustained_dev_policy SELECT actor, true, NULL, true, '2026-01-01'
        FROM unnest(ARRAY['${legacy}'::uuid,'${traveler}'::uuid,'${other}'::uuid]) actor;
      INSERT INTO public.journey_members VALUES ('${trip}','${owner}','linked','owner'),
        ('${trip}','${traveler}','linked','traveler'),('${fresh}','${owner}','linked','owner'),
        ('${legacyTrip}','${legacy}','linked','owner');
      INSERT INTO public.trip_create_receipts VALUES ('${owner}','${fresh}','{"formatVersion":2}','2026-07-01'),
        ('${legacy}','${legacyTrip}','{"formatVersion":2}','2026-07-01');
      ${old}
      CREATE FUNCTION public.r22_fixture_allow(actor uuid,trip uuid) RETURNS boolean LANGUAGE sql
        SECURITY DEFINER SET search_path=pg_catalog
        AS $$ SELECT public.trip_sustained_universal_allowed(actor,trip) $$;
      ALTER FUNCTION public.r22_fixture_allow(uuid,uuid) OWNER TO otr_external_integration_meter_writer;
      REVOKE CREATE ON SCHEMA public FROM otr_external_integration_meter_writer;
      REVOKE ALL ON FUNCTION public.r22_fixture_allow(uuid,uuid) FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION public.r22_fixture_allow(uuid,uuid)
        TO otr_external_integration_call_gateway,otr_trip_source_command_gateway,anon;
    `);
    const policies = () => db.query("SELECT * FROM public.trip_sustained_dev_policy ORDER BY actor_account_id")
      .then((result: { rows: unknown[] }) => result.rows);
    const originalPolicies = await policies();
    const before = await fingerprint();
    expect(await check(gateway, owner, trip, `${owner}/${trip}`)).toBe(false);
    expect(await check(gateway, owner, fresh)).toBe(false);
    expect(await check(gateway, legacy, legacyTrip)).toBe(true);
    expect(await check(source, legacy, legacyTrip)).toBe(true);
    await expect(apply("forward", { ...before, body: "stale" })).rejects.toThrow("PREIMAGE");
    await expect(apply("forward", { ...before, proacl: "stale" })).rejects.toThrow("PREIMAGE");
    await expect(apply("forward", { ...before, oid: "0" })).rejects.toThrow("PREIMAGE");
    expect(await fingerprint()).toEqual(before);
    await apply("forward", before);
    const after = await fingerprint();
    expect(after).toMatchObject({ oid: before.oid, proacl: before.proacl });
    expect(after.body).not.toBe(before.body);
    expect(await check(gateway, owner, trip, `${owner}/${trip}`)).toBe(true);
    expect((await db.query("SELECT nullif(current_setting('otr.universal_v3_form_scope',true),'') pin")).rows)
      .toEqual([{ pin: null }]);
    expect(await check(gateway, owner, trip)).toBe(false);
    expect(await check(gateway, owner, fresh)).toBe(false);
    expect(await check(gateway, legacy, legacyTrip)).toBe(true);
    expect(await check(source, legacy, legacyTrip)).toBe(true);
    expect(await check(gateway, owner, fresh, `${owner}/${trip}`)).toBe(false);
    expect(await check(gateway, owner, trip, `${owner}/${trip}`, "off")).toBe(false);
    expect(await check(gateway, traveler, trip, `${traveler}/${trip}`)).toBe(false);
    expect(await check(gateway, other, trip, `${other}/${trip}`)).toBe(false);
    expect(await check(source, owner, trip, `${owner}/${trip}`)).toBe(false);
    expect(await check("anon", owner, trip, `${owner}/${trip}`)).toBe(false);
    await db.query("INSERT INTO public.journey_removed_users VALUES ($1,$2)", [trip, owner]);
    expect(await check(gateway, owner, trip, `${owner}/${trip}`)).toBe(false);
    expect(await policies()).toEqual(originalPolicies);
    expect(await check(gateway, owner, fresh, `${owner}/${fresh}`)).toBe(true);
    await apply("reverse", after);
    expect(await fingerprint()).toEqual(before);
    expect(await policies()).toEqual(originalPolicies);
    expect(await check(gateway, owner, fresh, `${owner}/${fresh}`)).toBe(false);
    expect(await check(gateway, legacy, legacyTrip)).toBe(true);
  } finally {
    await db.close();
  }
}, 20000);

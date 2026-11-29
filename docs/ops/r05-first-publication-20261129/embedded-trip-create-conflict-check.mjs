import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
const modulePath = process.env.OTR_R05_EMBEDDED_POSTGRES_MODULE;
if (!modulePath) throw Error("OWNED_IN_PROCESS_POSTGRES_MODULE_REQUIRED");
const { PGlite } = await import(modulePath);

const file = "docs/ops/auth-phase1-20261028/composite-publication-candidate/PRINCIPAL_LOCAL_PATCH.sql";
const script = readFileSync(file, "utf8");
const functionBody = script.match(/^CREATE OR REPLACE FUNCTION public\.trip_create_command\(p_operation uuid, p_actor uuid, p_trip uuid, p_request jsonb\)[\s\S]*?^END \$function\$\n;/m)?.[0];
assert(functionBody);
const duplicateFence = "  -- A concurrent ordinary CREATE may have won after the composite's new-Trip check.\n  IF session_user='otr_trip_core_v2_gateway' THEN\n   RAISE EXCEPTION 'AUTH_ADOPTION_TRIP_COLLISION' USING ERRCODE='23505';\n  END IF;\n";
assert(functionBody.includes(duplicateFence));
// Stub the already-checked scope so the exact owning function sees the
// competing CREATE receipt at the post-check INSERT.
const db = new PGlite();
try {
  await db.exec(`
    CREATE ROLE otr_trip_create_gateway;
    CREATE ROLE otr_trip_core_v2_gateway;
    CREATE SCHEMA otr_auth_guest_composite;
    CREATE TABLE public.trip_create_receipts(operation_id uuid PRIMARY KEY,trip_id uuid,actor_account_id uuid,request_payload jsonb);
    CREATE TABLE public.trips(id uuid PRIMARY KEY,name text,destination text,destinations jsonb,start_date date,end_date date,created_by uuid);
    CREATE TABLE public.trip_core_read_state(trip_id uuid PRIMARY KEY);
    CREATE TABLE public.trip_create_activation_gate(singleton boolean,request_payload jsonb);
    CREATE FUNCTION otr_auth_guest_composite.enter_operation(uuid,uuid,uuid,text,jsonb) RETURNS void LANGUAGE sql AS 'SELECT';
    CREATE FUNCTION otr_auth_guest_composite.scope_allowed(uuid,uuid,uuid,text) RETURNS boolean LANGUAGE sql AS 'SELECT true';
    CREATE FUNCTION public.trip_create_finite_scope_allowed(uuid,uuid,uuid) RETURNS boolean LANGUAGE sql AS 'SELECT true';
    CREATE FUNCTION public.trip_sustained_dev_scope_allowed(uuid,uuid,uuid,text) RETURNS boolean LANGUAGE sql AS 'SELECT true';
    CREATE FUNCTION public.trip_destinations_valid(jsonb) RETURNS boolean LANGUAGE sql AS 'SELECT true';
    CREATE FUNCTION public.trip_create_result(uuid,uuid) RETURNS jsonb LANGUAGE sql AS 'SELECT jsonb_build_object(''operationId'',$1)';
  `);
  const actor = randomUUID();
  const make = () => ({ formatVersion: 2, operationId: randomUUID(), tripId: randomUUID(), name: "Synthetic", destination: null, destinations: [], startDate: null, endDate: null });
  const original = make();
  const call = async (role, request) => {
    await db.exec("SET SESSION AUTHORIZATION " + role);
    try {
      return (await db.query("SELECT public.trip_create_command($1::uuid,$2::uuid,$3::uuid,$4::jsonb) AS result",
        [request.operationId, actor, request.tripId, request])).rows[0].result;
    } finally {
      await db.exec("RESET ROLE; RESET SESSION AUTHORIZATION");
    }
  };
  await db.exec(functionBody.replace(duplicateFence, ""));
  const first = await call("otr_trip_create_gateway", original);
  assert.deepEqual(await call("otr_trip_core_v2_gateway", original), first);
  await db.exec("SET SESSION AUTHORIZATION postgres");
  await db.exec(functionBody);
  await assert.rejects(call("otr_trip_core_v2_gateway", original), /AUTH_ADOPTION_TRIP_COLLISION/);
  assert.deepEqual(await call("otr_trip_create_gateway", original), first);
  assert.deepEqual(await call("otr_trip_core_v2_gateway", make()).then(Object.keys), ["operationId"]);
  await db.exec("SET SESSION AUTHORIZATION postgres");
  assert.equal((await db.query("SELECT count(*)::int AS n FROM public.trips")).rows[0].n, 2);
  console.log("PASS exact Trip Create body: baseline composite replay was accepted; candidate rejects it; ordinary replay and new composite Trip still pass.");
} finally {
  await db.close();
}

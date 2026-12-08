import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const modulePath = process.argv[2];
assert.ok(modulePath, "Pass the PGlite module path");
const { PGlite } = await import(pathToFileURL(modulePath).href);
const sql = (name) => readFileSync(new URL(name, import.meta.url), "utf8");
const apply = sql("forward.sql");
const rollback = sql("rollback.sql");
const capabilitiesForward = sql("capabilities-forward.sql");
const capabilitiesRollback = sql("capabilities-rollback.sql");
const capabilityDefinition = capabilitiesRollback.match(/\$definition\$(CREATE OR REPLACE FUNCTION[\s\S]+?)\$definition\$;/);
assert.ok(capabilityDefinition);
const definitions = [...rollback.matchAll(/\$definition\$(CREATE OR REPLACE FUNCTION[\s\S]+?)\$definition\$;/g)];
assert.equal(definitions.length, 2);
const db = new PGlite();
try {
  await db.exec("CREATE SCHEMA otr_auth_guest_composite; SET check_function_bodies = off;");
  for (const [, definition] of definitions) await db.exec(definition);
  await db.exec(apply);
  await assert.rejects(db.exec(apply), /GUEST_ADOPTION_MANUAL_ITEMS_PREIMAGE_MISMATCH/);
  await db.exec("ROLLBACK");
  await db.exec(rollback);
  await db.exec(apply);
  await db.exec(capabilityDefinition[1]);
  await db.exec(capabilitiesForward);
  await db.exec(capabilitiesRollback);
  await db.exec(capabilitiesForward);
  const mockSchema = `
    CREATE FUNCTION otr_auth_guest_composite.principal_allowed() RETURNS boolean LANGUAGE sql AS 'SELECT true';
    CREATE FUNCTION otr_auth_guest_composite.account_allowed(uuid) RETURNS boolean LANGUAGE sql AS 'SELECT true';
    CREATE TABLE otr_auth_guest_composite.policy(singleton bool, enabled bool, policy_version text);
    CREATE TABLE otr_auth_guest_composite.transaction_scopes(adoption_id uuid, backend_pid int, transaction_id xid8);
    CREATE TABLE otr_auth_guest_composite.sealed_stages(adoption_id uuid, plan_text text, actor_account_id uuid);
    CREATE TABLE otr_auth_guest_composite.grants(adoption_id uuid, expires_at timestamptz, grant_payload jsonb);
    CREATE TABLE public.trip_core_command_receipts(operation_id uuid, trip_id uuid, actor_account_id uuid, outcome text, body jsonb, canonical_intent_text text);
    CREATE FUNCTION otr_auth_guest_composite.has_scope() RETURNS boolean LANGUAGE sql AS
       'SELECT EXISTS (SELECT FROM otr_auth_guest_composite.transaction_scopes s WHERE s.backend_pid=pg_backend_pid() AND s.transaction_id=pg_current_xact_id_if_assigned())';
    CREATE FUNCTION public.trip_sustained_dev_scope_allowed(uuid,uuid,uuid,text) RETURNS boolean LANGUAGE sql AS
       'SELECT otr_auth_guest_composite.scope_allowed($1,$2,$3,$4)';
    INSERT INTO otr_auth_guest_composite.policy VALUES(true,true,'fixture');
  `;
  await db.exec(mockSchema);
  const actor = "a0111111-1111-4111-8111-111111111111";
  const trip = "a0222222-2222-4222-8222-222222222222";
  const item = "a0333333-3333-4333-8333-333333333333";
  const op = "a0444444-4444-4444-8444-444444444444";
  const adoption = "a0555555-5555-4555-8555-555555555555";
  async function inScope(coverage, family, command, kind, expected, target=item) {
    await db.exec("BEGIN");
    try {
      await db.query("INSERT INTO otr_auth_guest_composite.transaction_scopes VALUES ($1,pg_backend_pid(),pg_current_xact_id())", [adoption]);
      await db.query("INSERT INTO otr_auth_guest_composite.grants VALUES ($1,now()+interval '1 minute','{\"policyVersion\":\"fixture\"}')", [adoption]);
      const coreIntents = [{ command: {
        command, operationId: op, tripId: trip, target: {kind:"ITEM",id:item}, payload: {family}, admission: {mode:"MANUAL"},
      }}];
      const canonicalText = JSON.stringify({coverage, trips:[{create:{tripId:trip},coreIntents}]});
      const plan = {preparation:{ canonicalText: JSON.stringify({source:{canonicalText}}) }};
      await db.query("INSERT INTO otr_auth_guest_composite.sealed_stages VALUES($1,$2,$3)", [adoption,JSON.stringify(plan),actor]);
      await db.query("SELECT set_config('otr.core.operation',$1,true)",[op]);
      const {rows:[capabilities]}=await db.query(
        "SELECT * FROM public.trip_sustained_core_capabilities($1,$2)",[actor,trip]);
      assert.deepEqual(capabilities.enabled_families,coverage==="SERVER_TRIP_PERSON_MANUAL_P1_P6"
        ? ["P1","P2","P3","P4","P5","P6"] : ["P1"]);
      if (coverage==="SERVER_TRIP_PERSON_MANUAL_P1_P6")
        assert.deepEqual(capabilities.enabled_admission_modes,["MANUAL"]);
      await db.query(`SELECT set_config('otr.core.operation',$1,true),set_config('otr.core.target_item',$2,true),
       set_config('otr.core.admission','MANUAL',true),set_config('otr.core.family',$3,true),set_config('otr.core.command',$4,true)`, [op,target,family,command]);
      const {rows:[row]} = await db.query("SELECT otr_auth_guest_composite.scope_allowed($1,$2,NULL,$3) AS allowed", [actor,trip,kind]);
      assert.equal(row.allowed,expected,`${coverage}: ${family}, ${kind}, ${target}`);
    } finally { await db.exec("ROLLBACK"); }
  }
  const expanded="SERVER_TRIP_PERSON_MANUAL_P1_P6";
  await inScope(expanded,"P2","CREATE_SPARSE_FLIGHT","CORE_P2",true);
  for (const family of ["P3","P4","P5","P6"]) await inScope(expanded,family,"CREATE_ITEM","CORE_"+family,true);
  await inScope(expanded,"P3","CREATE_ITEM","CORE_P4",false);
  await inScope(expanded,"P3","CREATE_ITEM","CORE_P3",false,op);
  await inScope("SERVER_TRIP_PERSON_P1_ONLY","P3","CREATE_ITEM","CORE_P3",false);
  await inScope("SERVER_TRIP_PERSON_P1_ONLY","P1","CREATE_ITEM","CORE",true);
  console.log("Guest Adoption SQL exact forward/rollback, old P1 and bounded P2–P6 scopes passed.");
} finally { await db.close(); }

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
const [catalogPath, pgliteEntry] = process.argv.slice(2);
assert(catalogPath && pgliteEntry, 'Pass the read-only catalog preimage JSON and PostgreSQL 17 PGlite entry');
const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
const catalog=JSON.parse(readFileSync(catalogPath,'utf8'));
const forward=readFileSync(new URL('./20261207000100_od01_first_party_delete.sql',import.meta.url),'utf8');
const rollback=readFileSync(new URL('./rollback-before-first-party-receipt.sql',import.meta.url),'utf8');
const verify=readFileSync(new URL('./verify.sql',import.meta.url),'utf8');
const db=new PGlite();
assert.match((await db.query('SELECT version() AS server')).rows[0].server,/PostgreSQL 17\./);
const tables={
  trips:['id','created_by','metadata_revision','name','destination','start_date','end_date','destinations','lifecycle_state'],
  journey_members:['id','trip_id','user_id','status','role','organizer_account_id'],
  trip_members:['id','trip_id','user_id','role'],
  journey_removed_users:['id','trip_id','user_id','removed_by_user_id','reason','removed_at'],
  journey_invites:catalog.columns.journey_invites.map(([name])=>name),
  trip_metadata_update_receipts:catalog.columns.trip_metadata_update_receipts.map(([name])=>name),
  trip_claim_stable_invites:catalog.columns.trip_claim_stable_invites.map(([name])=>name),
  trip_directed_invite_targets:['invite_id'],
  trip_claim_general_invite_purposes:['invite_id'],
  trip_member_claim_receipts:['invite_id','trip_id','receipt_version','outcome'],
  trip_core_read_state:catalog.columns.trip_core_read_state.map(([name])=>name),
  trip_create_receipts:['trip_id','actor_account_id','operation_id','request_payload'],
  trip_sustained_dev_policy:['actor_account_id','enabled','revoked_at'],
  expenses:['id','journey_id','created_by_user_id'],
};
tables.trip_core_command_receipts = [];

const types={'ARRAY':'text[]','USER-DEFINED':'text'};
await db.exec(`
  CREATE ROLE supabase_admin; CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
  CREATE ROLE otr_trip_core_v2_writer NOINHERIT;
  CREATE ROLE otr_trip_metadata_gateway LOGIN NOINHERIT CONNECTION LIMIT 1;
  CREATE ROLE otr_trip_core_v2_gateway LOGIN NOINHERIT CONNECTION LIMIT 1;
  CREATE TABLE public.itinerary_events(id uuid,trip_id uuid,owner_account_id uuid,experience_family text);
  CREATE TABLE public.trip_flight_intents(event_id uuid,trip_id uuid,qualification text);
  CREATE TABLE public.trip_booking_item_links(trip_id uuid,item_id uuid,active boolean);
  CREATE TABLE public.itinerary_transport_services(trip_id uuid,event_id uuid);
  CREATE SCHEMA auth; CREATE SCHEMA otr_auth_guest_composite;
  CREATE TABLE auth.users(id uuid PRIMARY KEY,is_anonymous boolean,deleted_at timestamptz,banned_until timestamptz);
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
    AS 'SELECT nullif(current_setting(''request.jwt.claim.sub'', true), '''')::uuid';
  CREATE FUNCTION otr_auth_guest_composite.has_scope() RETURNS boolean LANGUAGE sql AS 'SELECT false';
  CREATE FUNCTION otr_auth_guest_composite.scope_allowed(uuid,uuid,uuid,text) RETURNS boolean LANGUAGE sql AS 'SELECT false';
`);
for (const [name, columnNames] of Object.entries(tables)) {
  const columns=columnNames.map((column) => {
    const data=catalog.columns[name].find(([key])=>key===column);
    assert(data, name+'.'+column);
    return '"' + column + '" ' + (types[data[1]]??data[1]) + (data[3]?' DEFAULT '+data[3]:'');
  });
  if (name==='trips') columns.push('PRIMARY KEY(id)');
  if (name==='journey_removed_users') columns.push('UNIQUE(trip_id,user_id)');
  if (name==='trip_metadata_update_receipts') columns.push('PRIMARY KEY(operation_id)');
  await db.exec(`CREATE TABLE public.${name}(${columns.join(',')});`);
}
await db.exec('ALTER TABLE public.trip_core_command_receipts ADD COLUMN actor_account_id uuid, ADD COLUMN trip_id uuid, ADD COLUMN outcome text, ADD COLUMN command_version int, ADD COLUMN intent_version int, ADD COLUMN receipt_version int, ADD COLUMN canonical_intent_text text, ADD COLUMN intent_sha256 text, ADD COLUMN receipt_sha256 text, ADD COLUMN body jsonb, ADD COLUMN operation_id uuid;');

for (const [name,info] of Object.entries(catalog.routineInfo)) {
  await db.exec(catalog.definitions[name]+';');
  if (info.acl!==null) {
    await db.exec(`REVOKE ALL ON FUNCTION public.${name} FROM PUBLIC;`);
    for (const grant of info.acl.slice(1,-1).split(',')) {
      const receiver=grant.split('=')[0];
      if (receiver!=='postgres') await db.exec(`GRANT EXECUTE ON FUNCTION public.${name} TO ${receiver};`);
    }
  }
  const staged=(await db.query('SELECT md5(pg_get_functiondef($1::regprocedure)) AS hash',['public.'+name])).rows[0].hash;
  assert.equal(staged,info.md5,name);
}
await db.exec(`
  CREATE TRIGGER directed_invite_legacy_guard BEFORE DELETE OR UPDATE ON journey_invites FOR EACH ROW
    EXECUTE FUNCTION public.trip_directed_invite_legacy_guard();
  CREATE TRIGGER trip_claim_stable_invite_deactivated AFTER UPDATE OF is_active ON journey_invites FOR EACH ROW
    WHEN (OLD.is_active IS TRUE AND NEW.is_active IS NOT TRUE) EXECUTE FUNCTION public.trip_claim_stable_invite_deactivated();
  CREATE TRIGGER trip_metadata_revision_guard BEFORE INSERT OR UPDATE OF name,destination,start_date,end_date,created_by,metadata_revision,destinations,lifecycle_state ON trips
    FOR EACH ROW EXECUTE FUNCTION public.trip_metadata_revision_guard();
  ALTER TABLE trips ENABLE ROW LEVEL SECURITY;
  GRANT SELECT ON trips TO authenticated;
  CREATE POLICY trips_baseline ON trips FOR SELECT TO authenticated USING (is_trip_member(id) OR created_by=auth.uid());
`);
await db.exec(forward);
const evidence = (await db.exec(verify)).flatMap((result) => result.rows);
assert.deepEqual(evidence,[{owning_acl:true,terminal_triggers:true,restrictive_trip_policy:true,first_party_receipt_count:0}]);
await db.exec(rollback);
assert.equal((await db.query("SELECT to_regprocedure('public.trip_first_party_delete_account(uuid)') AS name")).rows[0].name,null);
await db.exec(forward);

const [owner,traveler,organizer,outsider,guest,trip,standalone,control,gen,direct,oldReceipt,deleteId,soloDeleteId,staleId,modern,legacy] =
  Array.from({length:16},(_,i)=>`00000000-0000-4000-8000-${String(i+1).padStart(12,'0')}`);
const q=(sql,params=[])=>db.query(sql,params);
const admin=()=>db.exec('SET SESSION AUTHORIZATION postgres');
const as=(role)=>db.exec('SET SESSION AUTHORIZATION '+role);
for (const actor of [owner,traveler,organizer,outsider,guest]) await q('INSERT INTO auth.users(id,is_anonymous) VALUES($1,$2)',[actor,actor===guest]);
for (const id of [trip,standalone,control]) {
  await q("INSERT INTO trips(id,created_by,name,lifecycle_state,metadata_revision) VALUES($1,$2,'Synthetic','ACTIVE',0)",[id,owner]);
  await q("INSERT INTO journey_members(id,trip_id,user_id,status,role) VALUES(gen_random_uuid(),$1,$2,'linked','owner')",[id,owner]);
  await q("INSERT INTO trip_create_receipts(trip_id,actor_account_id,request_payload) VALUES($1,$2,'{\"formatVersion\":2}')",[id,owner]);
}
await q("INSERT INTO journey_members(id,trip_id,user_id,status,role) VALUES($1,$2,$3,'linked','group_member')",[modern,trip,traveler]);
await q("INSERT INTO journey_members(id,trip_id,user_id,status,role,organizer_account_id) VALUES(gen_random_uuid(),$1,$2,'linked','group_member',$2)",[trip,organizer]);
await q("INSERT INTO trip_members(id,trip_id,user_id,role) VALUES($1,$2,$3,'member')",[legacy,trip,outsider]);
await q("INSERT INTO trip_core_read_state(trip_id,epoch,revision,access_revision) VALUES($1,gen_random_uuid(),5,2)",[trip]);
await q("INSERT INTO expenses(id,journey_id,created_by_user_id) VALUES(gen_random_uuid(),$1,$2)",[trip,traveler]);
for (const invite of [gen,direct])
  await q("INSERT INTO journey_invites(id,trip_id,token,created_by,role,is_active,used_count,max_uses) VALUES($1,$2,$1::uuid::text,$3,'member',true,0,1)",[invite,trip,owner]);
await q("INSERT INTO trip_claim_general_invite_purposes(invite_id) VALUES($1)",[gen]);
await q("INSERT INTO trip_directed_invite_targets(invite_id) VALUES($1)",[direct]);
await q("INSERT INTO trip_claim_stable_invites(invite_id,trip_id,issue_operation_id,opening_operation_id,status,revision) VALUES($1,$2,gen_random_uuid(),gen_random_uuid(),'OPEN',1)",[gen,trip]);
await q("INSERT INTO trip_metadata_update_receipts(operation_id,actor_account_id,trip_id,request_payload,result_payload,before_revision,after_revision) VALUES($1,$2,$3,'{}','{\"previous\":true}',0,0)",[oldReceipt,owner,trip]);
await assert.rejects(q("UPDATE journey_invites SET is_active=false WHERE id=$1",[direct]),{code:'42501'});

const baseFor=async(actor,tripId)=>(await q('SELECT public.trip_first_party_delete_base($1,$2) AS value',[actor,tripId])).rows[0].value;
const request=(base,operationId)=>({operationId, tripId:base.tripId, expectedMetadataRevision:base.metadataRevision,graphHash:base.graphHash,reason:'Owner confirmed synthetic delete',action:'DELETE'});
const command=async(actor,input)=>(await q('SELECT public.trip_first_party_delete_command($1,$2,$3,$4) AS value',[actor,input.tripId,input.operationId,JSON.stringify(input)])).rows[0].value;
const result=async(actor,tripId,operationId)=>(await q('SELECT public.trip_first_party_delete_result($1,$2,$3) AS value',[actor,tripId,operationId])).rows[0].value;
await as('authenticated');
await assert.rejects(baseFor(owner,trip),{code:'42501'});
await admin();
await as('otr_trip_metadata_gateway');
for (const actor of [traveler,organizer,outsider,guest]) await assert.rejects(baseFor(actor,trip),{code:'42501'});
const stale=await baseFor(owner,trip);
assert.equal(stale.impact.hasFinancialReferences,false);
assert.deepEqual(stale.impact.affectedItems,[]);
await assert.rejects(command(traveler,request(stale,deleteId)),{code:'42501'});
await assert.rejects(command(owner,{...request(stale,deleteId),action:'ARCHIVE'}),{code:'22023'});
await admin();
await q('UPDATE trip_core_read_state SET revision=6 WHERE trip_id=$1',[trip]);
await as('otr_trip_metadata_gateway');
assert.equal((await command(owner,request(stale,staleId))).outcome,'CONFLICT');
const current=await baseFor(owner,trip);
const intent=request(current,deleteId);
await admin();
await db.exec(`CREATE FUNCTION fail_close() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RAISE EXCEPTION ''injected closure failure''; END';
 CREATE TRIGGER zz_test_fail AFTER UPDATE ON journey_invites FOR EACH ROW EXECUTE FUNCTION fail_close();`);
await as('otr_trip_metadata_gateway');
await assert.rejects(command(owner,intent),/injected closure failure/);
assert.equal(await result(owner,trip,deleteId),null);
assert.equal((await baseFor(owner,trip)).state,'ACTIVE');
await admin();
assert.equal((await q('SELECT count(*)::int AS n FROM journey_removed_users')).rows[0].n,0);
await db.exec('DROP TRIGGER zz_test_fail ON journey_invites; DROP FUNCTION fail_close();');
await as('otr_trip_metadata_gateway');
const applied=await command(owner,intent);
assert.equal(applied.outcome,'APPLIED');
assert.equal(applied.resultMetadataRevision,1);
assert.equal(applied.state,'DELETED');
assert.deepEqual(await result(owner,trip,deleteId),applied);
assert.deepEqual(await command(owner,intent),applied);
await assert.rejects(command(owner,{...intent,reason:'Other reason'}),{code:'23505'});
assert.equal(await result(traveler,trip,deleteId),null);
assert.equal(await result(owner,control,deleteId),null);
assert.equal(await result(owner,trip,oldReceipt),null);
await assert.rejects(baseFor(owner,trip),{code:'42501'});
const solo=request(await baseFor(owner,standalone),soloDeleteId);
assert.equal((await command(owner,solo)).outcome,'APPLIED');
assert.equal((await baseFor(owner,control)).state,'ACTIVE');
await admin();

assert.equal((await q("SELECT count(*)::int AS n FROM journey_removed_users WHERE trip_id=$1 AND reason='TRIP_DELETE_OD01'",[trip])).rows[0].n,4);
assert.equal((await q("SELECT count(*)::int AS n FROM journey_invites WHERE trip_id=$1 AND is_active=false AND used_count=0",[trip])).rows[0].n,2);
assert.deepEqual((await q("SELECT status,revision::int FROM trip_claim_stable_invites WHERE invite_id=$1",[gen])).rows,[{status:'CLOSED',revision:3}]);
assert.deepEqual((await q("SELECT result_payload FROM trip_metadata_update_receipts WHERE operation_id=$1",[oldReceipt])).rows,[{result_payload:{previous:true}}]);
assert.equal((await q('SELECT count(*)::int AS n FROM expenses WHERE journey_id=$1',[trip])).rows[0].n,1);
assert.equal((await q('SELECT count(*)::int AS n FROM journey_members WHERE trip_id=$1',[trip])).rows[0].n,3);
assert.equal((await q('SELECT count(*)::int AS n FROM trip_members WHERE trip_id=$1',[trip])).rows[0].n,1);
await assert.rejects(q("UPDATE trips SET lifecycle_state='ACTIVE' WHERE id=$1",[trip]),{code:'42501'});
await assert.rejects(q("DELETE FROM trips WHERE id=$1",[trip]),{code:'42501'});
await assert.rejects(q("DELETE FROM journey_removed_users WHERE trip_id=$1",[trip]),{code:'42501'});
await assert.rejects(q("INSERT INTO trip_members(id,trip_id,user_id,role) VALUES(gen_random_uuid(),$1,$2,'member')",[trip,guest]),{code:'42501'});
await assert.rejects(q("INSERT INTO journey_members(id,trip_id,user_id,status,role) VALUES(gen_random_uuid(),$1,$2,'linked','group_member')",[trip,guest]),{code:'42501'});
await assert.rejects(q("UPDATE journey_invites SET is_active=true WHERE id=$1",[gen]),{code:'42501'});
await assert.rejects(q("INSERT INTO journey_invites(id,trip_id,is_active) VALUES(gen_random_uuid(),$1,true)",[trip]),{code:'42501'});
await as('authenticated');
for (const actor of [owner,traveler,outsider]) {
  await q("SELECT set_config('request.jwt.claim.sub',$1,false)",[actor]);
  assert.equal((await q('SELECT count(*)::int AS n FROM trips WHERE id=$1',[trip])).rows[0].n,0);
  const scopes=(await q('SELECT is_trip_member($1) AS member,is_trip_member_or_creator($1) AS participant,is_trip_creator($1) AS creator,is_trip_owner_or_admin($1) AS admin',[trip])).rows[0];
  assert.deepEqual(scopes,{member:false,participant:false,creator:false,admin:false});
}
await admin();
await assert.rejects(db.exec(rollback),/OD01_RECEIPT_EXISTS_RUNTIME_ROLLBACK_ONLY/);
await db.exec('ROLLBACK');
await as('otr_trip_metadata_gateway');
assert.deepEqual(await result(owner,trip,deleteId),applied);
await admin();
console.log('PASS PostgreSQL 17 isolated forward, pre-use inverse/reapply, standalone and shared deletes, denied roles, private graph, stale CAS, protected invite atomic rollback, 4 revocations, retained history, exactly one original receipt, anti-resurrection and post-use inverse refusal');
await db.close();

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const modulePath = process.env.OTR_R15_EMBEDDED_POSTGRES_MODULE;
if (!modulePath) throw Error("OWNED_IN_PROCESS_POSTGRES_MODULE_REQUIRED");
const { PGlite } = await import(modulePath);
const db = new PGlite();
const id = (n) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const [actor, trip, owner, member, e1, e2, i1, i2, l1, l2, l3, foreign] =
  Array.from({ length: 12 }, (_, n) => id(n + 1));

try {
  await db.exec(`
    CREATE ROLE otr_trip_core_v2_gateway LOGIN NOINHERIT CONNECTION LIMIT 1;
    CREATE ROLE otr_trip_core_v2_writer NOLOGIN NOINHERIT;
    GRANT otr_trip_core_v2_writer TO otr_trip_core_v2_gateway WITH INHERIT FALSE, SET TRUE;
    CREATE SCHEMA auth;
    CREATE SCHEMA otr_auth_guest_composite;
    CREATE FUNCTION otr_auth_guest_composite.has_scope() RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
    CREATE TABLE auth.users(id uuid, is_anonymous bool, deleted_at timestamptz, banned_until timestamptz);
    CREATE TABLE trips(id uuid PRIMARY KEY,created_by uuid,lifecycle_state text);
    CREATE TABLE trip_create_receipts(trip_id uuid, actor_account_id uuid,request_payload jsonb);
    CREATE TABLE journey_members(id uuid,trip_id uuid,user_id uuid,status text,role text);
    CREATE TABLE journey_removed_users(trip_id uuid,user_id uuid);
    CREATE TABLE trip_sustained_dev_policy(actor_account_id uuid,enabled bool,revoked_at timestamptz);
    CREATE TABLE itinerary_events(id uuid,trip_id uuid,business_contract_version int, owner_account_id uuid);
    CREATE TABLE expenses(id uuid, journey_id uuid,creator_member_id uuid,business_status text,revision int,
      original_amount_minor int,currency text,payer uuid,splits jsonb,payment_status text);
    CREATE TABLE expense_links(id uuid primary key,expense_id uuid,journey_id uuid,link_type text,target_id uuid,
      metadata jsonb,created_by uuid,created_at timestamptz DEFAULT now(), UNIQUE(expense_id,link_type,target_id));
    ALTER TABLE expense_links ENABLE ROW LEVEL SECURITY;
    INSERT INTO auth.users VALUES ('${actor}',false,NULL,NULL),('${member}',false,NULL,NULL);
    INSERT INTO trips VALUES ('${trip}','${actor}','ACTIVE');
    INSERT INTO trip_create_receipts VALUES ('${trip}','${actor}','{"formatVersion":2}');
    INSERT INTO journey_members VALUES ('${owner}','${trip}','${actor}','linked','owner'),
      ('${foreign}','${trip}','${member}','linked','group_member');
    INSERT INTO itinerary_events VALUES ('${i1}','${trip}',2,'${actor}'),('${i2}','${trip}',2,'${actor}');
    INSERT INTO expenses VALUES ('${e1}','${trip}','${owner}','ACCEPTED',1,1200,'NZD','${owner}','[1200]','UNPAID'),
      ('${e2}','${trip}','${owner}','ACCEPTED',1,25000,'JPY','${owner}','[12500,12500]','PAID');
  `);
  const compatibility = readFileSync("backend/sql/core-manual-compat/FORWARD.sql","utf8");
  const readScope = /CREATE OR REPLACE FUNCTION public\.trip_sustained_core_read_scope_allowed\([\s\S]*?END \$function\$;/.exec(compatibility);
  assert(readScope);
  await db.exec(readScope[0]);
  const layer = readFileSync("supabase/dev-forward/mcp-managed/20261120000100_mcp_managed_standing.sql","utf8");
  for (const name of ["trip_core_lock_expense_link","trip_core_guard_expense_link","trip_core_read_expense_relations"]) {
    const definition = new RegExp(`CREATE FUNCTION public\\.${name}\\([\\s\\S]*?END \\\$\\\$;`).exec(layer);
    assert(definition, name);
    await db.exec(definition[0]);
  }
  await db.exec(`
    CREATE FUNCTION public.trip_event_utc_timestamp(timestamptz) RETURNS text LANGUAGE sql AS $$ SELECT $1::text $$;
    CREATE TRIGGER core_v2_expense_link_guard BEFORE INSERT OR UPDATE OR DELETE ON public.expense_links
      FOR EACH ROW EXECUTE FUNCTION public.trip_core_guard_expense_link();
    GRANT SELECT,INSERT,DELETE ON public.expense_links TO otr_trip_core_v2_writer;
    CREATE POLICY core_v2_writer_expense_links ON public.expense_links TO otr_trip_core_v2_writer
      USING (journey_id=nullif(current_setting('otr.core.trip',true),'')::uuid)
      WITH CHECK (journey_id=nullif(current_setting('otr.core.trip',true),'')::uuid);
  `);
  const original = (await db.query("SELECT * FROM expenses ORDER BY id")).rows;
  async function gateway(account, selectedTrip, mode, work) {
    await db.exec("SET SESSION AUTHORIZATION otr_trip_core_v2_gateway; BEGIN");
    try {
      await db.query("SELECT set_config('otr.core.actor',$1,true),set_config('otr.core.trip',$2,true),set_config('otr.core.manual_compat',$3,true)",[account,selectedTrip,mode]);
      const value = await work();
      await db.exec("COMMIT");
      return value;
    } catch (error) {
      await db.exec("ROLLBACK");
      throw error;
    } finally {
      await db.exec("RESET ROLE; RESET SESSION AUTHORIZATION");
    }
  }
  const proof = async (who, targetTrip, link, expense, item, revision = 1) =>
    (await db.query("SELECT public.trip_core_lock_expense_link($1,$2,$3,$4,$5,$6) AS proof", [who,targetTrip,link,expense,item,revision])).rows[0].proof;
  async function change(link, expense, item, remove = false) {
    return gateway(actor,trip,"MANUAL",async () => {
      assert.equal((await proof(actor,trip,link,expense,item)).linkId,link);
      await db.query("SELECT set_config('otr.core.target_item',$1,true),set_config('otr.core.admission','MANUAL',true),set_config('otr.core.command',$2,true)",[item,remove ? "UNLINK_EXPENSE" : "LINK_EXPENSE"]);
      await db.exec("SET LOCAL ROLE otr_trip_core_v2_writer");
      if (remove) await db.query("DELETE FROM expense_links WHERE id=$1",[link]);
      else await db.query("INSERT INTO expense_links VALUES($1,$2,$3,'ITINERARY_EVENT',$4,'{}',$5,now())",[link,expense,trip,item,actor]);
    });
  }
  const links = () => gateway(actor,trip,"READ",async () =>
    (await db.query("SELECT public.trip_core_read_expense_relations($1,$2) AS result",[actor,trip])).rows[0].result.links);
  await change(l1,e1,i1);
  await change(l2,e1,i2);
  await change(l3,e2,i1);
  assert.equal((await links()).length,3);
  await assert.rejects(change(id(20),e1,i1),{code:"23505"});
  await gateway(actor,trip,"MANUAL",async () => {
    assert.equal((await proof(actor,trip,l1,e1,i1,2)).errorCode,"REVISION_CONFLICT");
    assert.equal((await proof(actor,foreign,l1,e1,i1)).errorCode,"NOT_VISIBLE");
  });
  await gateway(member,trip,"MANUAL",async () => {
    assert.equal((await proof(member,trip,l1,e1,i1)).errorCode,"NOT_VISIBLE");
  });
  await change(l1,e1,i1,true);
  assert.deepEqual((await links()).map((r) => r.id).sort(),[l2,l3].sort());
  await db.exec("SET SESSION AUTHORIZATION postgres");
  assert.deepEqual((await db.query("SELECT * FROM expenses ORDER BY id")).rows,original);
  await db.query("INSERT INTO journey_removed_users VALUES($1,$2)",[trip,actor]);
  await gateway(actor,trip,"MANUAL",async () => {
    assert.equal((await proof(actor,trip,l2,e1,i2)).errorCode,"NOT_VISIBLE");
  });
  console.log("PASS existing PostgreSQL expense proof, row trigger, independent relation reader, many-to-many, single unlink, finance unchanged and authorization/CAS negatives");
} finally {
  await db.close();
}

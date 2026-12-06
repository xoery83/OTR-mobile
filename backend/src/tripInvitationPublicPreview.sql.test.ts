import { expect, it } from "vitest";
import { readFile } from "node:fs/promises";

const modulePath = process.env.OTR_R03_PGLITE_MODULE;
const trip = "11111111-1111-4111-8111-111111111111";
const otherTrip = "77777777-7777-4777-8777-777777777777";
const invite = "22222222-2222-4222-8222-222222222222";
const organizer = "33333333-3333-4333-8333-333333333333";
const owner = "44444444-4444-4444-8444-444444444444";
const issue = "55555555-5555-4555-8555-555555555555";
const token = "synthetic-body-only";

it.skipIf(!modulePath)("uses the registered issuer and actual receipt, with zero writes or anonymous grants", async () => {
  const { PGlite } = await import(modulePath!);
  const pgcrypto = { setup: async () => ({ bundlePath: new URL("./pgcrypto.tar.gz", `file://${modulePath}`) }) };
  const db = new PGlite({ extensions: { pgcrypto } });
  try {
    await db.exec(`
      CREATE ROLE anon;
      CREATE ROLE authenticated;
      CREATE ROLE service_role;
      CREATE ROLE otr_trip_core_v2_gateway;
      CREATE SCHEMA auth;
      CREATE SCHEMA extensions;
      CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
      CREATE TABLE auth.users(id uuid PRIMARY KEY,is_anonymous boolean,deleted_at timestamptz,banned_until timestamptz);
      CREATE TABLE public.trips(id uuid PRIMARY KEY,name text,destination text,start_date date,end_date date,created_by uuid);
      CREATE TABLE public.profiles(id uuid PRIMARY KEY,display_name text,email text);
      CREATE TABLE public.journey_members(trip_id uuid,user_id uuid,status text);
      CREATE TABLE public.journey_invites(id uuid PRIMARY KEY,trip_id uuid,created_by uuid,token text,role text,
        invited_email text,is_active boolean,used_count int,max_uses int,expires_at timestamptz);
      CREATE TABLE public.trip_claim_general_invite_purposes(invite_id uuid,trip_id uuid,issuer_account_id uuid,purpose text,issue_operation_id uuid);
      CREATE TABLE public.trip_member_claim_receipts(operation_id uuid,invite_id uuid,trip_id uuid,actor_account_id uuid,
        receipt_version int,outcome text,receipt_body jsonb);
      CREATE TABLE public.trip_claim_stable_invites(invite_id uuid,trip_id uuid,issue_operation_id uuid,status text,effective_deadline timestamptz);
      CREATE TABLE public.trip_directed_invite_targets(invite_id uuid);
      CREATE TABLE public.trip_claim_resolution_policy(singleton boolean,enabled boolean,trip_id uuid,actors uuid[],
        opens_at timestamptz,closes_at timestamptz,provisional_read_enabled boolean);
      CREATE TABLE public.fixture_manager(actor_id uuid,trip_id uuid);
      CREATE FUNCTION public.trip_claim_resolution_resolver(actor uuid,trip uuid) RETURNS boolean LANGUAGE sql AS $$
        SELECT EXISTS (SELECT 1 FROM public.fixture_manager f WHERE f.actor_id=actor AND f.trip_id=trip)
      $$;
      INSERT INTO public.fixture_manager VALUES ('${organizer}','${trip}');
      INSERT INTO auth.users(id,is_anonymous) VALUES ('${organizer}',false);
      INSERT INTO public.trip_claim_resolution_policy VALUES (true,true,null,'{}',null,null,false);
      INSERT INTO public.trips VALUES ('${trip}','Synthetic Lake trip','Test destination','2026-12-14','2026-12-22','${owner}'),
       ('${otherTrip}','Other private trip',null,null,null,'${owner}');
      INSERT INTO public.profiles VALUES ('${organizer}','Trip organizer','private@example.invalid'),
       ('${owner}','Different owner','owner@example.invalid');
      INSERT INTO public.journey_members VALUES ('${trip}','${organizer}','linked'),('${trip}','${owner}','linked'),
       ('${trip}',null,'unlinked'),('${trip}',null,'removed');
      INSERT INTO public.journey_invites VALUES ('${invite}','${trip}','${organizer}','${token}','member',null,true,0,2,now()+interval '2 days');
      INSERT INTO public.trip_claim_general_invite_purposes VALUES ('${invite}','${trip}','${organizer}','PERSON_CLAIM','${issue}');
      INSERT INTO public.trip_claim_stable_invites VALUES ('${invite}','${trip}','${issue}','OPEN',now()+interval '1 day');
      INSERT INTO public.trip_member_claim_receipts
      SELECT '${issue}',i.id,i.trip_id,i.created_by,3,'GENERAL_INVITE_ISSUED',
        jsonb_build_object('sourceFingerprint',encode(extensions.digest(convert_to('otr-issued-general-source-v1'||chr(10)||
        jsonb_build_object('tripId',i.trip_id,'inviteId',i.id,'issuer',i.created_by,'purpose','PERSON_CLAIM','role',i.role,
          'maxUses',i.max_uses,'expiresAt',to_char(i.expires_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
          'tokenDigest',encode(extensions.digest(convert_to(i.token,'UTF8'),'sha256'),'hex'))::text,'UTF8'),'sha256'),'hex'))
      FROM public.journey_invites i;
    `);
    await db.exec(await readFile(new URL("../sql/tripInvitationPublicPreview.sql", import.meta.url), "utf8"));
    const privileges = await db.query(`SELECT has_function_privilege('anon','public.trip_invitation_public_preview(uuid,uuid,text)','EXECUTE') privilege`);
    expect(privileges.rows).toEqual([{ privilege: false }]);
    const asGateway = async (tokenValue = token, tripValue = trip) => {
      await db.exec("SET SESSION AUTHORIZATION otr_trip_core_v2_gateway");
      try {
        const { rows } = await db.query("SELECT public.trip_invitation_public_preview($1::uuid,$2::uuid,$3::text) summary", [tripValue, invite, tokenValue]);
        return rows[0].summary;
      } finally { await db.exec("SET SESSION AUTHORIZATION postgres"); }
    };
    const valid = { status: "VALID", issuerName: "Trip organizer", tripName: "Synthetic Lake trip",
      destination: "Test destination", startDate: "2026-12-14", endDate: "2026-12-22", people: 3, joined: 2 };
    expect(await asGateway()).toEqual(valid);
    expect(await asGateway()).toEqual(valid);
    expect(await asGateway("wrong")).toBeNull();
    expect(await asGateway(token, otherTrip)).toBeNull();
    expect((await db.query("SELECT used_count FROM public.journey_invites")).rows).toEqual([{ used_count: 0 }]);
    expect((await db.query("SELECT count(*)::int count FROM public.trip_member_claim_receipts")).rows).toEqual([{ count: 1 }]);
    await db.exec("UPDATE public.trip_claim_stable_invites SET effective_deadline=now()-interval '1 second'");
    expect(await asGateway()).toEqual({ status: "EXPIRED" });
    await db.exec("UPDATE public.trip_claim_stable_invites SET status='CLOSED'");
    expect(await asGateway()).toBeNull();
    await db.exec("UPDATE public.trip_claim_stable_invites SET status='OPEN',effective_deadline=now()+interval '1 day'; DELETE FROM public.fixture_manager");
    expect(await asGateway()).toBeNull();
  } finally { await db.close(); }
});

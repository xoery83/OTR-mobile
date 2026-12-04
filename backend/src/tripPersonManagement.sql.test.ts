import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { expect, it } from "vitest";
import { createTripPersonManagementPgPort, tripPersonManagementBoundary } from "./tripPersonManagement";

const modulePath = process.env.OTR_PERSON_V3_PGLITE;
const file = (path: string) => readFile(new URL(`../../${path}`, import.meta.url), "utf8");

it.skipIf(!modulePath)("manages only current unlinked Persons and retains financial identity and exact receipts", async () => {
  const { PGlite } = await import(pathToFileURL(modulePath!).href);
  const db = new PGlite();
  const ids = Array.from({ length: 11 }, randomUUID);
  const [owner, organizer, member, trip, otherTrip, epoch, traveler, linked, pending, invite, expense] = ids;
  const role = (await file("docs/ops/r03-trip-authority-20261129/organizer.local.sql"))
    .match(/CREATE FUNCTION public\.trip_core_membership_management_role[\s\S]*?\$\$;/)?.[0];
  const timestamp = (await file("supabase/migrations/20261004000400_trip_event_command_foundation.sql"))
    .match(/create function public\.trip_event_utc_timestamp[\s\S]*?\$\$;/)?.[0];
  const coreScope = (await file("supabase/migrations/20261011000300_trip_core_v2_owning_session.sql"))
    .match(/create function public\.trip_core_lock_actor_scope[\s\S]*?\$\$;/)?.[0];
  const roster = (await file("supabase/dev-forward/mcp-managed/20261120000100_mcp_managed_standing.sql"))
    .match(/CREATE FUNCTION public\.trip_core_read_roster[\s\S]*?\$\$;/)?.[0];
  if (!role || !timestamp || !coreScope || !roster) throw new Error("Missing owning fixture functions");

  try {
    await db.exec(`
      CREATE ROLE anon;
      CREATE ROLE authenticated;
      CREATE ROLE service_role;
      CREATE ROLE otr_trip_person_command_gateway LOGIN NOINHERIT;
      CREATE ROLE otr_trip_core_v2_gateway;
      CREATE SCHEMA auth;
      CREATE TABLE auth.users(id uuid PRIMARY KEY,is_anonymous boolean DEFAULT false,deleted_at timestamptz,banned_until timestamptz);
      CREATE TABLE public.trips(id uuid PRIMARY KEY,created_by uuid);
      CREATE TABLE public.profiles(id uuid PRIMARY KEY);
      CREATE TABLE public.trip_members(trip_id uuid,user_id uuid);
      CREATE TABLE public.journey_removed_users(trip_id uuid,user_id uuid);
      CREATE TABLE public.journey_members(
        id uuid PRIMARY KEY,trip_id uuid REFERENCES public.trips(id) ON DELETE CASCADE,
        display_name text NOT NULL,user_id uuid,role text,
        status text NOT NULL CHECK(status IN ('linked','unlinked','invite_pending')),
        organizer_account_id uuid,linked_at timestamptz,invite_email text,invite_code text,
        invited_by_user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
        participation_active boolean DEFAULT true,participation_revision bigint DEFAULT 0,
        updated_at timestamptz NOT NULL DEFAULT now());
      CREATE TABLE public.trip_core_read_state(trip_id uuid PRIMARY KEY,epoch uuid NOT NULL,revision bigint NOT NULL,access_revision bigint NOT NULL);
      CREATE TABLE public.trip_claim_requests(trip_id uuid,original_person_id uuid,body jsonb,request_id uuid DEFAULT gen_random_uuid());
      CREATE TABLE public.trip_claim_provisional_grants(request_id uuid,trip_id uuid,state text,expires_at timestamptz);
      CREATE TABLE public.trip_directed_invite_targets(invite_id uuid,trip_id uuid,person_id uuid,status text,approved_by uuid);
      CREATE TABLE public.journey_invites(id uuid,trip_id uuid,created_by uuid,expires_at timestamptz);
      CREATE TABLE public.itinerary_events(trip_id uuid,self_person_id uuid);
      CREATE TABLE public.itinerary_event_participants(journey_member_id uuid);
      CREATE TABLE public.itinerary_reservation_participants(journey_member_id uuid);
      CREATE TABLE public.expenses(id uuid, payer uuid REFERENCES public.journey_members(id), cents int);
      CREATE FUNCTION touch_person() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN NEW.updated_at=now(); RETURN NEW; END $$;
      CREATE TRIGGER journey_members_touch_updated_at BEFORE UPDATE ON journey_members
        FOR EACH ROW EXECUTE FUNCTION touch_person();
      INSERT INTO auth.users(id) VALUES ('${owner}'),('${organizer}'),('${member}');
      INSERT INTO trips VALUES ('${trip}','${owner}'),('${otherTrip}','${member}');
      INSERT INTO profiles VALUES ('${organizer}');
      INSERT INTO trip_core_read_state VALUES ('${trip}','${epoch}',1,1),('${otherTrip}','${epoch}',1,1);
      INSERT INTO journey_members (id,trip_id,display_name,user_id,role,status,organizer_account_id,linked_at)
        VALUES (gen_random_uuid(),'${trip}','Owner','${owner}','owner','linked',NULL,now()),
        (gen_random_uuid(),'${trip}','Organizer','${organizer}','group_member','linked','${organizer}',now()),
        ('${linked}','${trip}','Member','${member}','group_member','linked',NULL,now()),
        ('${traveler}','${trip}','Traveler',NULL,'group_member','unlinked',NULL,NULL),
        ('${pending}','${trip}','Pending',NULL,'group_member','invite_pending',NULL,NULL);
      UPDATE journey_members SET invited_by_user_id='${organizer}' WHERE id='${traveler}';
      INSERT INTO trip_directed_invite_targets VALUES ('${invite}','${trip}','${traveler}','PENDING','${owner}');
      INSERT INTO journey_invites VALUES ('${invite}','${trip}','${owner}','2099-01-01T00:00:00Z');
      INSERT INTO expenses VALUES ('${expense}','${traveler}',12345);
      ${role}
      CREATE FUNCTION public.trip_sustained_dev_scope_allowed(actor uuid,trip uuid,operation uuid,requested text)
      RETURNS boolean LANGUAGE sql AS $$ SELECT requested='PERSON_OWNER_V2'
        AND public.trip_core_membership_management_role(actor,trip) IN ('owner','organizer') $$;
      `);
    await db.exec(timestamp);
    await db.exec(coreScope);
    await db.exec(`
      CREATE FUNCTION public.trip_sustained_core_read_scope_allowed(uuid,uuid)
        RETURNS boolean LANGUAGE sql AS $$ SELECT (public.trip_core_lock_actor_scope($1,$2)->>'active')::boolean $$;
      ${roster}
    `);
    for (const table of ["trip_item_participants", "trip_entitlement_holders", "trip_item_visibility_people",
      "trip_booking_visibility_people", "trip_entitlement_visibility_people", "trip_document_visibility_people",
      "trip_instruction_visibility_people"])
      await db.exec(`CREATE TABLE public.${table}(trip_id uuid,person_id uuid,active boolean DEFAULT true)`);
    await db.exec(await file("supabase/migrations/20261011000400_trip_core_v2_read_scope.sql"));
    await db.exec(await file("backend/sql/person-management/candidate.sql"));

    const lease = { query: (sql: string, parameters: readonly unknown[] = []) => db.query(sql, [...parameters]), retire() {} };
    const act = () => db.exec("SET SESSION AUTHORIZATION otr_trip_person_command_gateway");
    const admin = () => db.exec("SET SESSION AUTHORIZATION postgres");
    const port = createTripPersonManagementPgPort({ withLease: (work) => work(lease) });
    const path = (person: string) => `http://backend/v2/trips/${trip}/people/${person}/management`;
    const send = (actor: string, person: string, request?: Record<string, unknown> & { operationId: string }) =>
      tripPersonManagementBoundary(new Request(path(person), !request ? undefined : {
        method: "POST", headers: { "Idempotency-Key": request.operationId },
        body: JSON.stringify(request),
      }), actor, port);

    await act();
    expect((await send(member, traveler)).status).toBe(403);
    expect((await send(owner, linked)).status).toBe(404);
    expect(await port.context(organizer, trip, traveler)).toMatchObject({ canRemove: false, displayName: "Traveler" });
    await admin();
    await db.query("UPDATE journey_invites SET expires_at='2000-01-01T00:00:00Z' WHERE id=$1", [invite]);
    await act();
    expect(await port.context(organizer, trip, traveler)).toMatchObject({ canRemove: true });
    await admin();
    await db.query("UPDATE journey_invites SET expires_at='2099-01-01T00:00:00Z' WHERE id=$1", [invite]);
    await act();
    const original = await port.context(owner, trip, traveler);
    expect(original).toMatchObject({ canRemove: true, accessRevision: 1, displayName: "Traveler" });

    const rename = {
      version: 1 as const, operationId: randomUUID(), tripId: trip, personId: traveler,
      expectedEpoch: epoch, expectedAccessRevision: original.accessRevision,
      expectedPersonUpdatedAt: original.personUpdatedAt, command: "RENAME" as const, displayName: "New name",
    };
    const changed = await send(owner, traveler, rename);
    expect(changed.status).toBe(200);
    const receipt = await changed.json();
    expect(receipt).toMatchObject({ displayName: "New name", removed: false, committedAccessRevision: 2 });
    expect(receipt.personUpdatedAt).not.toBe(original.personUpdatedAt);
    expect(await port.receipt(owner, trip, traveler, rename.operationId)).toEqual(receipt);
    expect(await port.receipt(organizer, trip, traveler, rename.operationId)).toBeNull();
    expect((await send(owner, traveler, { ...rename, displayName: "Changed intent" })).status).toBe(409);
    expect((await send(owner, traveler, { ...rename, expectedAccessRevision: 2, operationId: randomUUID() })).status).toBe(409);
    expect((await send(owner, pending, rename)).status).toBe(400);

    await admin();
    await db.query("INSERT INTO trip_item_participants(trip_id,person_id) VALUES ($1,$2)", [trip, traveler]);
    await db.query("INSERT INTO trip_claim_requests VALUES ($1,$2,$3)", [trip, pending,
      JSON.stringify({ snapshot: { state: "PENDING_REVIEW", expiresAt: "2099-01-01T00:00:00Z" } })]);
    await act();
    expect(await port.context(owner, trip, traveler)).toMatchObject({ canRemove: false });
    expect((await send(owner, pending)).status).toBe(409);
    const { displayName: _ignore, ...identity } = rename;
    const remove = { ...identity, operationId: randomUUID(), command: "REMOVE" as const,
      expectedAccessRevision: receipt.committedAccessRevision, expectedPersonUpdatedAt: receipt.personUpdatedAt };
    const reject = await send(owner, traveler, remove);
    expect(await reject.json()).toMatchObject({ error: { code: "PERSON_MANAGEMENT_REFERENCED" } });
    expect(await port.receipt(owner, trip, traveler, remove.operationId)).toBeNull();

    await admin();
    await db.query("UPDATE trip_item_participants SET active=false WHERE person_id=$1", [traveler]);
    await act();
    const removed = await send(owner, traveler, remove);
    expect(removed.status).toBe(200);
    const removal = await removed.json();
    expect(removal).toMatchObject({ displayName: "New name", removed: true, committedAccessRevision: 3 });
    expect(await port.receipt(owner, trip, traveler, remove.operationId)).toEqual(removal);
    expect(await (await send(owner, traveler, remove)).json()).toEqual(removal);
    expect((await send(owner, traveler)).status).toBe(404);
    await db.exec("SET SESSION AUTHORIZATION otr_trip_core_v2_gateway");
    await db.query("SELECT set_config('otr.core.actor',$1,false),set_config('otr.core.trip',$2,false)", [owner, trip]);
    const readback = (await db.query(
      "SELECT public.trip_core_read_person_bindings($1,$2) AS bindings, public.trip_core_read_roster($1,$2) AS roster",
      [owner, trip],
    )).rows[0];
    expect(readback.bindings).toContainEqual({
      person_id: traveler, account_id: null, active: false, participating: false, revision: 0,
    });
    expect(readback.roster).toContainEqual(expect.objectContaining({
      personId: traveler, ledgerMemberId: traveler, displayName: "New name",
    }));
    await admin();
    expect((await db.query("SELECT status FROM trip_directed_invite_targets")).rows).toEqual([{ status: "REVOKED" }]);
    expect((await db.query("SELECT person_id,active FROM trip_item_participants")).rows)
      .toEqual([{ person_id: traveler, active: false }]);
    expect((await db.query("SELECT payer,cents FROM expenses")).rows).toEqual([{ payer: traveler, cents: 12345 }]);
    await expect(db.query("UPDATE journey_members SET status='linked' WHERE id=$1", [traveler])).rejects.toThrow("PERSON_MANAGEMENT_REMOVED_IMMUTABLE");
    await expect(db.query("DELETE FROM journey_members WHERE id=$1", [traveler])).rejects.toThrow("PERSON_MANAGEMENT_REMOVED_IMMUTABLE");
    await expect(db.query("DELETE FROM trip_person_management_receipts")).rejects.toThrow("PERSON_MANAGEMENT_RECEIPT_IMMUTABLE");
    await db.query("DELETE FROM profiles WHERE id=$1", [organizer]);
    expect((await db.query("SELECT status,invited_by_user_id FROM journey_members WHERE id=$1", [traveler])).rows)
      .toEqual([{ status: "removed", invited_by_user_id: null }]);
    // The enclosing Trip deletion only runs after the owning fixture's financial child is absent.
    await db.query("DELETE FROM expenses WHERE id=$1", [expense]);
    await db.query("DELETE FROM trips WHERE id=$1", [trip]);
    expect((await db.query("SELECT operation_id FROM trip_person_management_receipts ORDER BY operation_id")).rows)
      .toHaveLength(2);
  } finally {
    await db.close();
  }
});

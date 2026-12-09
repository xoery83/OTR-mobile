import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, it } from "vitest";

const modulePath = process.env.OTR_R03_PGLITE_MODULE;

it.skipIf(!modulePath)("projects only unnamed joined companions and never returns private Profile fields", async () => {
  const { PGlite } = await import(modulePath!);
  const db = new PGlite();
  const [trip, otherTrip, actor, owner, named, removed, pending, outside, guest] = Array.from({ length: 9 }, randomUUID);
  const ownerPerson = randomUUID();

  try {
    await db.exec(`
      CREATE ROLE otr_trip_core_v2_gateway;
      CREATE ROLE otr_trip_core_v2_writer;
      CREATE ROLE anon;
      CREATE ROLE authenticated;
      CREATE ROLE service_role;
      CREATE SCHEMA auth;
      CREATE TABLE auth.users(id uuid PRIMARY KEY, is_anonymous boolean, deleted_at timestamptz, banned_until timestamptz);
      CREATE TABLE public.trips(id uuid PRIMARY KEY);
      CREATE TABLE public.journey_members(id uuid PRIMARY KEY, trip_id uuid, user_id uuid, status text, display_name text);
      CREATE TABLE public.journey_removed_users(trip_id uuid, user_id uuid);
      CREATE TABLE public.account_private_profiles(account_id uuid PRIMARY KEY, fields_json jsonb);
      CREATE FUNCTION public.trip_sustained_core_read_scope_allowed(uuid, uuid) RETURNS boolean
        LANGUAGE sql AS 'SELECT true';
    `);
    await db.exec(await readFile(new URL("../sql/tripMemberProfileDisplayNames.sql", import.meta.url), "utf8"));
    for (const id of [actor, owner, named, removed, pending, outside, guest]) {
      await db.query("INSERT INTO auth.users VALUES ($1, $2, null, null)", [id, id === guest]);
      await db.query("INSERT INTO public.account_private_profiles VALUES ($1,$2::jsonb)", [id, JSON.stringify({
        displayName: id === owner ? "  Organizer display  " : "Other Profile",
        travelDocumentName: "Private document name", globalAka: ["Private alias"],
      })]);
    }
    await db.query("INSERT INTO public.trips VALUES ($1), ($2)", [trip, otherTrip]);
    for (const [id, tripId, accountId, status, name] of [
      [randomUUID(), trip, actor, "linked", "My Trip name"],
      [ownerPerson, trip, owner, "linked", ""],
      [randomUUID(), trip, named, "linked", "Existing Trip name"],
      [randomUUID(), trip, removed, "linked", ""],
      [randomUUID(), trip, guest, "linked", ""],
      [randomUUID(), trip, pending, "invite_pending", ""],
      [randomUUID(), otherTrip, outside, "linked", ""],
    ]) await db.query("INSERT INTO public.journey_members VALUES ($1,$2,$3,$4,$5)", [id, tripId, accountId, status, name]);
    await db.query("INSERT INTO public.journey_removed_users VALUES ($1,$2)", [trip, removed]);

    await db.exec("SET SESSION AUTHORIZATION otr_trip_core_v2_gateway");
    const read = async (viewer: string, tripId: string) => {
      await db.query("SELECT set_config('otr.core.actor',$1,false),set_config('otr.core.trip',$2,false)", [viewer, tripId]);
      return (await db.query("SELECT public.trip_member_profile_display_names($1,$2) AS result", [viewer, tripId])).rows[0];
    };
    expect(await read(actor, trip)).toEqual({ result: [{ personId: ownerPerson, displayName: "Organizer display" }] });
    await expect(read(pending, trip)).rejects.toMatchObject({ code: "42501" });
    await expect(read(removed, trip)).rejects.toMatchObject({ code: "42501" });
    await expect(read(guest, trip)).rejects.toMatchObject({ code: "42501" });
    await expect(read(actor, otherTrip)).rejects.toMatchObject({ code: "42501" });
    await expect(db.query("SELECT * FROM public.account_private_profiles")).rejects.toMatchObject({ code: "42501" });

    await db.exec("RESET SESSION AUTHORIZATION; SET SESSION AUTHORIZATION authenticated");
    await expect(read(actor, trip)).rejects.toMatchObject({ code: "42501" });
  } finally { await db.close(); }
});

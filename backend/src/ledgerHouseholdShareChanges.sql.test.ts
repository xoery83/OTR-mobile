import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const engine = process.env.OTR_ACCOUNT_DELETION_PGLITE;

it.skipIf(!engine)("publishes canonical household mutations through the existing Ledger feed", async () => {
  const { PGlite } = await import(engine!);
  const db = new PGlite();
  const trip = "10000000-0000-4000-8000-000000000001";
  const first = "20000000-0000-4000-8000-000000000001";
  const second = "20000000-0000-4000-8000-000000000002";
  const member = "30000000-0000-4000-8000-000000000001";
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role bypassrls;
      create table public.trips (id uuid primary key);
      create table public.profiles (id uuid primary key);
      create table public.journey_members (id uuid primary key, trip_id uuid references public.trips(id));
      grant select, insert, delete on public.trips, public.journey_members to service_role;
    `);
    for (const file of [
      "20260911000100_ledger_2_domain.sql",
      "20260911000200_ledger_2_security.sql",
      "20261220000100_ledger_household_share_changes.sql",
    ]) await db.exec(readFileSync(`supabase/migrations/${file}`, "utf8"));

    await db.exec("set role service_role");
    await db.query("insert into public.trips values ($1)", [trip]);
    await db.query("insert into public.journey_members values ($1, $2)", [member, trip]);
    await db.query(
      "insert into public.households(id, journey_id, name) values ($1, $3, 'First'), ($2, $3, 'Second')",
      [first, second, trip],
    );
    await db.query(
      "insert into public.household_members (household_id, journey_id, member_id) values ($1, $2, $3)",
      [first, trip, member],
    );
    await db.query("update public.household_members set share_units = 500 where member_id = $1", [member]);
    await db.query("update public.household_members set share_units = 500 where member_id = $1", [member]);
    await db.query("update public.household_members set household_id = $1 where member_id = $2", [second, member]);
    await db.query("delete from public.households where id = $1", [second]);
    const changes = await db.query(
      `select entity_id, revision::int, is_tombstone from public.ledger_changes
       where journey_id = $1 and entity_type = 'HOUSEHOLD' order by sequence`,
      [trip],
    );
    expect(changes.rows).toEqual([
      { entity_id: first, revision: 1, is_tombstone: false },
      { entity_id: second, revision: 1, is_tombstone: false },
      { entity_id: first, revision: 2, is_tombstone: false },
      { entity_id: first, revision: 3, is_tombstone: false },
      { entity_id: first, revision: 4, is_tombstone: false },
      { entity_id: second, revision: 2, is_tombstone: false },
      { entity_id: second, revision: 3, is_tombstone: true },
    ]);
    await db.query("delete from public.journey_members where id = $1", [member]);
    await db.query("delete from public.trips where id = $1", [trip]);
    expect((await db.query("select 1 from public.ledger_changes")).rows).toEqual([]);
    await db.exec("set role authenticated");
    await expect(db.query("select * from public.household_members")).rejects.toThrow(/permission denied/);
  } finally {
    await db.close();
  }
}, 20_000);

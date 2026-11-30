import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, it } from "vitest";
import { createOrganizerPgFixture, definition } from "./__fixtures__/tripOrganizerPg";

const modulePath = process.env.OTR_R03_PGLITE_MODULE;
const parentPath = process.env.OTR_R03_MEMBER_SQL;
const sqlFile =
  "../../supabase/dev-forward/core-v2/20261130000100_legacy_trip_initial_read_state.sql";

it.skipIf(!modulePath || !parentPath)(
  "initializes exact legacy Trips without changing existing Core history or access",
  async () => {
    const f = await createOrganizerPgFixture(modulePath!, parentPath!);
    const { db, trip, elsewhere, owner, other, founder, traveler, admin, gateway } = f;
    const sql = await readFile(new URL(sqlFile, import.meta.url), "utf8");
    const qualified = { tripId: elsewhere, ownerAccountId: other };
    const existing = { tripId: trip, ownerAccountId: owner };
    const state = async () => {
      await admin();
      return (
        await db.query<{
          trip_id: string;
          epoch: string;
          revision: number;
          access_revision: number;
        }>("SELECT * FROM public.trip_core_read_state ORDER BY trip_id")
      ).rows;
    };
    const setTargets = async (...targets: (typeof qualified)[]) => {
      await db.query("SELECT set_config('otr.core.legacy_read_state_targets',$1,true)", [
        JSON.stringify(targets),
      ]);
    };
    const run = async (
      mode: "READ ONLY" | "READ WRITE",
      ...targets: (typeof qualified)[]
    ) => {
      await db.exec(`BEGIN ${mode}`);
      try {
        await setTargets(...targets);
        await db.exec(sql);
        await db.exec("COMMIT");
      } catch (error) {
        await db.exec("ROLLBACK");
        throw error;
      }
    };
    try {
      await admin();
      await db.exec(`
      ALTER TABLE public.trip_core_read_state ALTER COLUMN epoch SET DEFAULT gen_random_uuid(),
       ALTER COLUMN revision SET DEFAULT 1, ALTER COLUMN access_revision SET DEFAULT 1;
      CREATE TABLE public.trip_create_receipts(trip_id uuid);
      CREATE TABLE public.trip_person_create_receipts(trip_id uuid);
      CREATE TABLE public.trip_member_claim_receipts(trip_id uuid);
      CREATE TABLE public.trip_metadata_update_receipts(trip_id uuid);
    `);
      const finite = await readFile(
        new URL(
          "../../supabase/dev-forward/core-v2/20261014000300_trip_core_v2_finite_activation_contract.sql",
          import.meta.url,
        ),
        "utf8",
      );
      await db.exec(definition(finite, "trip_core_finite_read_state_guard"));
      await db.exec(`CREATE TRIGGER finite_core_read_state_scope BEFORE INSERT OR UPDATE OR DELETE
      ON public.trip_core_read_state FOR EACH ROW EXECUTE FUNCTION public.trip_core_finite_read_state_guard()`);
      const before = await state();
      expect(before).toHaveLength(1);
      await gateway();
      const beforeRoster = await f.roles();
      await admin();
      await run("READ ONLY", qualified, existing);
      expect(await state()).toEqual(before);
      await expect(run("READ WRITE", qualified, qualified)).rejects.toThrow(
        "TARGETS_INVALID",
      );
      await expect(
        run("READ WRITE", { tripId: randomUUID(), ownerAccountId: other }),
      ).rejects.toThrow("TRIP_MISSING");
      await expect(
        run("READ WRITE", qualified, {
          tripId: "ffffffff-ffff-ffff-ffff-ffffffffffff",
          ownerAccountId: other,
        }),
      ).rejects.toThrow("TRIP_MISSING");
      expect(await state()).toEqual(before);
      await expect(
        run("READ WRITE", { tripId: trip, ownerAccountId: founder }),
      ).rejects.toThrow("OWNER_NOT_QUALIFIED");
      await expect(
        run("READ WRITE", { tripId: elsewhere, ownerAccountId: traveler }),
      ).rejects.toThrow("OWNER_NOT_QUALIFIED");
      await db.query(
        "INSERT INTO public.journey_removed_users(trip_id,user_id) VALUES ($1,$2)",
        [elsewhere, other],
      );
      await expect(run("READ WRITE", qualified)).rejects.toThrow("OWNER_NOT_QUALIFIED");
      await db.query(
        "DELETE FROM public.journey_removed_users WHERE trip_id=$1 AND user_id=$2",
        [elsewhere, other],
      );
      for (const table of [
        "trip_create_receipts",
        "trip_person_create_receipts",
        "trip_member_claim_receipts",
        "trip_metadata_update_receipts",
      ]) {
        await db.query(`INSERT INTO public.${table} VALUES($1)`, [elsewhere]);
        await expect(run("READ WRITE", qualified)).rejects.toThrow(
          "FORMAL_HISTORY_PRESENT",
        );
        await db.query(`DELETE FROM public.${table} WHERE trip_id=$1`, [elsewhere]);
      }
      // Fixture-only contradictory history: retained receipt without its state row.
      await db.exec(
        "ALTER TABLE public.trip_core_command_receipts DISABLE TRIGGER receipt_guard",
      );
      await db.query(
        "INSERT INTO public.trip_core_command_receipts(id,trip_id,actor_account_id,operation_id) VALUES($1,$2,$3,$4)",
        [randomUUID(), elsewhere, other, randomUUID()],
      );
      await db.exec(
        "ALTER TABLE public.trip_core_command_receipts ENABLE TRIGGER receipt_guard",
      );
      await expect(run("READ WRITE", qualified, existing)).rejects.toThrow(
        "FORMAL_HISTORY_PRESENT",
      );
      await db.exec(
        "ALTER TABLE public.trip_core_command_receipts DISABLE TRIGGER receipt_guard",
      );
      await db.query("DELETE FROM public.trip_core_command_receipts WHERE trip_id=$1", [
        elsewhere,
      ]);
      await db.exec(
        "ALTER TABLE public.trip_core_command_receipts ENABLE TRIGGER receipt_guard",
      );
      expect(await state()).toEqual(before);

      await gateway();
      await expect(run("READ WRITE", qualified)).rejects.toThrow("MAINTENANCE_REQUIRED");
      await admin();
      // An unrelated revoked member stays denied even after the Trip gets a read state.
      await db.query(
        "INSERT INTO public.journey_removed_users(trip_id,user_id) VALUES ($1,$2)",
        [elsewhere, traveler],
      );
      await run("READ WRITE", qualified, existing);
      const after = await state();
      expect(after.find((row) => row.trip_id === trip)).toEqual(before[0]);
      expect(after.find((row) => row.trip_id === elsewhere)).toMatchObject({
        epoch: expect.stringMatching(/^[0-9a-f-]{36}$/),
        revision: 1,
        access_revision: 1,
      });
      expect((await db.query("SELECT * FROM public.trip_create_receipts")).rows).toEqual(
        [],
      );
      expect(
        (await db.query("SELECT * FROM public.trip_core_command_receipts")).rows,
      ).toEqual([]);
      await run("READ WRITE", qualified, existing);
      expect(await state()).toEqual(after);
      await gateway();
      expect(await f.roles()).toEqual(beforeRoster);
      const read = async (actor: string) =>
        (
          await db.query<{ scope: { active: boolean } }>(
            "SELECT set_config('otr.core.actor',$1,true),set_config('otr.core.trip',$2,true),public.trip_core_lock_actor_scope($1::uuid,$2::uuid) AS scope",
            [actor, elsewhere],
          )
        ).rows[0].scope.active;
      expect(await read(other)).toBe(true);
      expect(await read(traveler)).toBe(false);
    } finally {
      await db.close();
    }
  },
);

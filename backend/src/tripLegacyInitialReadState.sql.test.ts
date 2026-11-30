import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, it } from "vitest";
import { createOrganizerPgFixture, definition } from "./__fixtures__/tripOrganizerPg";

const modulePath = process.env.OTR_R03_PGLITE_MODULE;
const parentPath = process.env.OTR_R03_MEMBER_SQL;
const sqlFile =
  "../../supabase/dev-forward/core-v2/20261130000100_legacy_trip_initial_read_state.sql";

it.skipIf(!modulePath || !parentPath)(
  "initializes all eligible legacy Trips without changing existing Core history or access",
  async () => {
    const f = await createOrganizerPgFixture(modulePath!, parentPath!);
    const { db, trip, elsewhere, other, founder, traveler, admin, gateway } = f;
    const sql = await readFile(new URL(sqlFile, import.meta.url), "utf8");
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
    const run = async (mode: "READ ONLY" | "READ WRITE", hash?: string) => {
      await db.exec(`BEGIN ${mode}`);
      try {
        if (hash)
          await db.query(
            "SELECT set_config('otr.core.legacy_read_state_plan_sha256',$1,true)",
            [hash],
          );
        let plan = "";
        const pg = db as typeof db & {
          exec(
            text: string,
            options: { onNotice(notice: { message: string }): void },
          ): Promise<unknown>;
        };
        await pg.exec(sql, {
          onNotice: ({ message }) => {
            plan = message;
          },
        });
        await db.exec("COMMIT");
        return plan;
      } catch (error) {
        await db.exec("ROLLBACK");
        throw error;
      }
    };
    const preview = async (counts: string) => {
      const notice = await run("READ ONLY");
      expect(notice).toMatch(
        new RegExp(`^LEGACY_TRIP_STATE_PLAN [0-9a-f]{64} ${counts}$`),
      );
      return notice.split(" ")[1];
    };
    try {
      await admin();
      await db.exec(`
      ALTER TABLE public.trip_core_read_state ALTER COLUMN epoch SET DEFAULT gen_random_uuid(),
       ALTER COLUMN revision SET DEFAULT 1, ALTER COLUMN access_revision SET DEFAULT 1;
      ALTER TABLE public.trips ADD COLUMN lifecycle_state text NOT NULL DEFAULT 'ACTIVE';
      CREATE TABLE public.trip_create_receipts(trip_id uuid);
      CREATE TABLE public.trip_person_create_receipts(trip_id uuid);
      CREATE TABLE public.trip_member_claim_receipts(trip_id uuid,outcome text);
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
      const anotherLegacy = randomUUID(),
        historical = randomUUID(),
        noOwner = randomUUID(),
        deleted = randomUUID();
      for (const legacy of [anotherLegacy, historical, noOwner, deleted]) {
        await db.query("INSERT INTO public.trips(id,created_by) VALUES($1,$2)", [
          legacy,
          founder,
        ]);
        await db.query(
          "INSERT INTO public.journey_members(id,trip_id,user_id,role,status) VALUES($1,$2,$3,$4,'linked')",
          [randomUUID(), legacy, other, legacy === noOwner ? "group_member" : "owner"],
        );
      }
      await db.query("UPDATE public.trips SET lifecycle_state='DELETED' WHERE id=$1", [
        deleted,
      ]);
      await db.query("UPDATE public.trips SET lifecycle_state='ARCHIVED' WHERE id=$1", [
        anotherLegacy,
      ]);
      await db.query("INSERT INTO public.trip_create_receipts VALUES($1)", [historical]);
      // A legacy directed ISSUE and metadata update do not establish an earlier Core epoch.
      await db.query(
        "INSERT INTO public.trip_member_claim_receipts VALUES($1,'ISSUED')",
        [anotherLegacy],
      );
      await db.query("INSERT INTO public.trip_metadata_update_receipts VALUES($1)", [
        anotherLegacy,
      ]);
      const counts = "eligible=2 owner_unqualified=1 formal_history=1 deleted=1";
      const hash = await preview(counts);
      expect(await state()).toEqual(before);
      await expect(run("READ WRITE")).rejects.toThrow("PREFLIGHT_REQUIRED");
      await expect(run("READ WRITE", "0".repeat(64))).rejects.toThrow("PLAN_CHANGED");

      await db.query(
        "INSERT INTO public.journey_removed_users(trip_id,user_id) VALUES ($1,$2)",
        [elsewhere, other],
      );
      await preview("eligible=1 owner_unqualified=2 formal_history=1 deleted=1");
      await expect(run("READ WRITE", hash)).rejects.toThrow("PLAN_CHANGED");
      await db.query(
        "DELETE FROM public.journey_removed_users WHERE trip_id=$1 AND user_id=$2",
        [elsewhere, other],
      );
      expect(await preview(counts)).toBe(hash);

      await db.query("INSERT INTO public.trip_person_create_receipts VALUES($1)", [
        elsewhere,
      ]);
      await preview("eligible=1 owner_unqualified=1 formal_history=2 deleted=1");
      await expect(run("READ WRITE", hash)).rejects.toThrow("PLAN_CHANGED");
      await db.query("DELETE FROM public.trip_person_create_receipts WHERE trip_id=$1", [
        elsewhere,
      ]);
      await db.query(
        "INSERT INTO public.trip_member_claim_receipts VALUES($1,'LINKED')",
        [elsewhere],
      );
      await preview("eligible=1 owner_unqualified=1 formal_history=2 deleted=1");
      await db.query("DELETE FROM public.trip_member_claim_receipts WHERE trip_id=$1", [
        elsewhere,
      ]);

      // Fixture-only contradictory history: an immutable receipt whose state row is missing.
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
      await expect(run("READ WRITE", hash)).rejects.toThrow("PLAN_CHANGED");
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
      await expect(run("READ WRITE", hash)).rejects.toThrow("MAINTENANCE_REQUIRED");
      await admin();
      await db.query(
        "INSERT INTO public.journey_removed_users(trip_id,user_id) VALUES ($1,$2)",
        [elsewhere, traveler],
      );
      await run("READ WRITE", hash);
      const after = await state();
      expect(after).toHaveLength(3);
      expect(after.find((row) => row.trip_id === trip)).toEqual(before[0]);
      for (const id of [elsewhere, anotherLegacy]) {
        expect(after.find((row) => row.trip_id === id)).toMatchObject({
          epoch: expect.stringMatching(/^[0-9a-f-]{36}$/),
          revision: 1,
          access_revision: 1,
        });
      }
      expect((await db.query("SELECT * FROM public.trip_create_receipts")).rows).toEqual([
        { trip_id: historical },
      ]);
      expect(
        (await db.query("SELECT * FROM public.trip_member_claim_receipts")).rows,
      ).toEqual([{ trip_id: anotherLegacy, outcome: "ISSUED" }]);
      expect(
        (await db.query("SELECT * FROM public.trip_core_command_receipts")).rows,
      ).toEqual([]);
      await expect(run("READ WRITE", hash)).rejects.toThrow("PLAN_CHANGED");
      await run(
        "READ WRITE",
        await preview("eligible=0 owner_unqualified=1 formal_history=1 deleted=1"),
      );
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

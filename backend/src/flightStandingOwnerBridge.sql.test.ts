import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { expect, it } from "vitest";

const fixture = process.env.OTR_R22_PGLITE_ENTRY;

it.skipIf(!fixture)("restores the existing Flight meter-owner edge on commit and failed DDL", async () => {
  const { PGlite } = await import(pathToFileURL(fixture!).href);
  const db = new PGlite();
  const [open, close] = await Promise.all([
    readFile(new URL("../sql/flight-enrichment-standing/meter-owner-edge-open.sql", import.meta.url), "utf8"),
    readFile(new URL("../sql/flight-enrichment-standing/meter-owner-edge-close.sql", import.meta.url), "utf8"),
  ]);
  try {
    await db.exec(`
      CREATE ROLE fixture_bootstrap LOGIN SUPERUSER;
      SET SESSION AUTHORIZATION fixture_bootstrap;
      ALTER ROLE postgres RENAME TO supabase_admin;
      CREATE ROLE postgres LOGIN CREATEROLE NOSUPERUSER;
      CREATE ROLE otr_external_integration_meter_writer NOLOGIN NOINHERIT;
      GRANT otr_external_integration_meter_writer TO postgres
        WITH ADMIN TRUE, INHERIT FALSE, SET FALSE GRANTED BY supabase_admin;
      GRANT CREATE ON SCHEMA public TO postgres, otr_external_integration_meter_writer;
      CREATE FUNCTION public.flight_owner_fixture() RETURNS integer LANGUAGE sql
        SECURITY DEFINER SET search_path=pg_catalog AS 'SELECT 1';
      ALTER FUNCTION public.flight_owner_fixture() OWNER TO otr_external_integration_meter_writer;
      REVOKE ALL ON FUNCTION public.flight_owner_fixture() FROM PUBLIC;
      REVOKE CREATE ON SCHEMA public FROM otr_external_integration_meter_writer;
      SET SESSION AUTHORIZATION postgres;
      GRANT otr_external_integration_meter_writer TO postgres
        WITH ADMIN FALSE, INHERIT FALSE, SET FALSE GRANTED BY postgres;
    `);
    type Edge = {
      oid: string;
      owner: string;
      grantor: string;
      admin_option: boolean;
      inherit_option: boolean;
      set_option: boolean;
    };
    const edges = async (): Promise<Edge[]> => (await db.query(`
      SELECT oid, roleid AS owner, grantor::regrole::text AS grantor,
        admin_option, inherit_option, set_option
      FROM pg_auth_members
      WHERE roleid='otr_external_integration_meter_writer'::regrole
      ORDER BY grantor
    `)).rows;
    const baseline = await edges();
    const self = baseline.find((edge) => edge.grantor === "postgres")!;
    const parent = baseline.find((edge) => edge.grantor === "supabase_admin")!;
    const fixtureOids: Record<string, string> = {
      "57862": self.owner, "57863": parent.oid, "64289": self.oid,
    };
    const render = (sql: string) => sql.replace(/\b(?:57862|57863|64289)\b/g, (oid) => fixtureOids[oid]);
    const metadata = async () => (await db.query(`
      SELECT oid, proowner, proacl, prosecdef, proconfig
      FROM pg_proc WHERE oid='public.flight_owner_fixture()'::regprocedure
    `)).rows;
    const original = await metadata();
    const change = (value: number) => `CREATE OR REPLACE FUNCTION public.flight_owner_fixture()
      RETURNS integer LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS 'SELECT ${value}';`;
    const version = async () => {
      await db.exec("SET SESSION AUTHORIZATION fixture_bootstrap");
      const rows = (await db.query("SELECT public.flight_owner_fixture() AS value")).rows;
      await db.exec("SET SESSION AUTHORIZATION postgres");
      return rows;
    };
    await expect(db.exec(change(99))).rejects.toMatchObject({ code: "42501" });
    await db.exec(`BEGIN; ${render(open)} ${change(2)} ${render(close)} COMMIT;`);
    expect(await metadata()).toEqual(original);
    expect(await edges()).toEqual(baseline);
    expect(await version()).toEqual([{ value: 2 }]);

    await expect(db.exec(`BEGIN; ${render(open)} ${change(3)} SELECT 1/0; ${render(close)} COMMIT;`))
      .rejects.toMatchObject({ code: "22012" });
    await db.exec("ROLLBACK");
    expect(await edges()).toEqual(baseline);
    expect(await metadata()).toEqual(original);
    expect(await version()).toEqual([{ value: 2 }]);

    // Exercise the same protected path for the retained inverse.
    await db.exec(`BEGIN; ${render(open)} ${change(1)} ${render(close)} COMMIT;`);
    expect(await edges()).toEqual(baseline);
    expect(await metadata()).toEqual(original);
    expect(await version()).toEqual([{ value: 1 }]);
  } finally {
    await db.close();
  }
});

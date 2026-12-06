import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { expect, it } from "vitest";

const fixture = process.env.OTR_R22_PGLITE_ENTRY;
const gateway = "otr_external_integration_call_gateway";
const meter = "otr_external_integration_meter_writer";

it.skipIf(!fixture)("only owning priced standing admission bypasses the generic CP14 quota", async () => {
  const { PGlite } = await import(pathToFileURL(fixture!).href);
  const db = new PGlite();
  const [originalMigration, beta, inverse] = await Promise.all([
    readFile(new URL("../../supabase/migrations/20261006000100_external_integration_persistence.sql", import.meta.url), "utf8"),
    readFile(new URL("../sql/dev-ai-beta-usage/common.sql", import.meta.url), "utf8"),
    readFile(new URL("../sql/dev-ai-beta-usage/common-inverse.sql", import.meta.url), "utf8"),
  ]);
  const old = originalMigration.match(/create function public\.cp14_call_admission[\s\S]+?end \$\$;/)?.[0];
  expect(old).toBeDefined();
  try {
    await db.exec(`
      CREATE ROLE ${meter}; CREATE ROLE ${gateway}; CREATE ROLE legacy_gateway;
      CREATE TABLE external_integrations (
        integration_id text, environment text, config_version integer, config_sha256 text,
        enabled boolean, kill_switch boolean, quota_limit integer, quota_window_seconds integer, rate_per_minute integer
      );
      CREATE TABLE external_integration_environment_state (environment text, kill_switch boolean);
      CREATE TABLE intelligence_provider_configs (
        provider_config_id text, config_version integer, integration_id text, provider_id text, model_id text,
        routing_eligibility text, model_version text, adapter_version text, capabilities text[]
      );
      CREATE TABLE external_integration_price_schedules (
        price_schedule_id uuid, integration_id text, provider_id text, model_id text,
        effective_from timestamptz, effective_until timestamptz, supersedes_schedule_id uuid
      );
      CREATE TABLE external_integration_calls (
        integration_id text, environment text, config_version integer, configuration_sha256 text,
        task_class text, account_id text, trip_id text, price_schedule_id uuid, provider_config_id text,
        admitted_at timestamptz, provider_id text, model_id text, model_version text, adapter_version text,
        shadow boolean, capability text
      );
      CREATE TABLE flight_activation_scopes (
        integration_id text, environment text, workload text, active boolean, expires_at timestamptz,
        integration_version integer, configuration_sha256 text, revision integer, price_schedule_id uuid, pins jsonb
      );
      CREATE FUNCTION cp14_trip_access(actor text, trip text) RETURNS boolean LANGUAGE sql
        AS 'SELECT actor = ''account'' AND trip = ''trip''';
      GRANT SELECT ON ALL TABLES IN SCHEMA public TO ${meter};
      ${old}
      ALTER FUNCTION cp14_call_admission(public.external_integration_calls,boolean) OWNER TO ${meter};
      ${beta}
      CREATE FUNCTION quota_probe(id text, env text, family text, actor text, priced boolean, owning boolean, grant_revision bigint, search boolean, wrong_price boolean)
      RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $probe$
      DECLARE r public.external_integration_calls; s public.flight_activation_scopes;
      BEGIN
        SELECT * INTO s FROM public.flight_activation_scopes WHERE integration_id=id ORDER BY revision DESC LIMIT 1;
        r := jsonb_populate_record(null::public.external_integration_calls,
          jsonb_build_object('integration_id',id,'environment',env,'task_class',family,
            'config_version',1,'configuration_sha256','config','account_id',actor,'trip_id','trip',
            'capability',CASE WHEN search THEN 'SEARCH' ELSE 'EXTRACT' END,
            'price_schedule_id',CASE WHEN NOT priced THEN NULL
              WHEN search AND NOT wrong_price THEN (s.pins->>'search_price_schedule_id')::uuid
              ELSE s.price_schedule_id END));
        IF owning THEN
          PERFORM public.cp14_beta_owned_call_admission(r,s,grant_revision);
        ELSE
          PERFORM public.cp14_call_admission(r,true);
        END IF;
      END $probe$;
      ALTER FUNCTION quota_probe(text,text,text,text,boolean,boolean,bigint,boolean,boolean) OWNER TO ${meter};
      GRANT EXECUTE ON FUNCTION quota_probe(text,text,text,text,boolean,boolean,bigint,boolean,boolean) TO ${gateway}, legacy_gateway;
    `);
    const flight = "otr-flight-enrichment-v1", form = "otr-universal-qa-1624499c-18d7-4026-b3fe-7346ab1f825d";
    const flightClass = "FLIGHT_ENRICHMENT_V1", formClass = "UNIVERSAL_IMPORT_V1";
    await db.exec(`
      INSERT INTO external_integrations VALUES
        ('${flight}','DEV',1,'config',true,false,1,3600,1),
        ('${form}','DEV',1,'config',true,false,null,null,1),
        ('other','PROD',1,'config',true,false,1,3600,1);
      INSERT INTO external_integration_environment_state VALUES ('DEV',false),('PROD',false);
      INSERT INTO external_integration_calls (integration_id,admitted_at) VALUES
        ('${flight}',clock_timestamp()),('${form}',clock_timestamp()),('other',clock_timestamp());
      INSERT INTO external_integration_price_schedules VALUES
        ('00000000-0000-0000-0000-000000000001','${flight}',null,null,clock_timestamp()-interval '1d',null,null),
        ('00000000-0000-0000-0000-000000000002','${form}',null,null,clock_timestamp()-interval '1d',null,null),
        ('00000000-0000-0000-0000-000000000003','other',null,null,clock_timestamp()-interval '1d',null,null),
        ('00000000-0000-0000-0000-000000000004','${flight}',null,null,clock_timestamp()-interval '1d',null,null);
      INSERT INTO flight_activation_scopes VALUES
        ('${flight}','DEV','${flightClass}',true,'infinity',1,'config',1,'00000000-0000-0000-0000-000000000001','{"search_price_schedule_id":"00000000-0000-0000-0000-000000000004"}'),
        ('${form}','DEV','${formClass}',true,'infinity',1,'config',1,'00000000-0000-0000-0000-000000000002','{}'),
        ('other','PROD','${flightClass}',true,'infinity',1,'config',1,'00000000-0000-0000-0000-000000000003','{}');
      SET SESSION AUTHORIZATION ${gateway};
      SET otr.ai_cost_guard = 'on';
    `);
    const admit = (id: string, env: string, family: string, { actor = "account", priced = true, owning = true, grant = 0, search = false, wrongPrice = false } = {}) =>
      db.query("SELECT quota_probe($1,$2,$3,$4,$5,$6,$7,$8,$9)", [id, env, family, actor, priced, owning, grant, search, wrongPrice]);
    await expect(admit(flight, "DEV", flightClass)).resolves.toBeDefined();
    await expect(admit(flight, "DEV", flightClass, { search: true })).resolves.toBeDefined();
    await expect(admit(flight, "DEV", flightClass, { search: true, wrongPrice: true })).rejects.toThrow("CP14_QUOTA");
    await expect(admit(form, "DEV", formClass)).resolves.toBeDefined();
    await expect(admit(flight, "DEV", flightClass, { actor: "different" })).rejects.toThrow("CP14_TRIP_FORBIDDEN");
    await expect(admit(flight, "DEV", flightClass, { owning: false })).rejects.toThrow("CP14_QUOTA");
    await expect(admit(flight, "DEV", flightClass, { priced: false })).rejects.toThrow("CP14_QUOTA");
    await expect(admit(flight, "DEV", flightClass, { grant: 1 })).rejects.toThrow("CP14_QUOTA");
    await expect(admit(flight, "DEV", "FLIGHT_IMPORT_V1")).rejects.toThrow("CP14_QUOTA");
    await expect(admit("other", "PROD", flightClass)).rejects.toThrow("CP14_QUOTA");
    await db.exec("SET otr.ai_cost_guard = 'off'");
    await expect(admit(form, "DEV", formClass)).rejects.toThrow("CP14_RATE");
    await db.exec(`SET SESSION AUTHORIZATION legacy_gateway; SET otr.ai_cost_guard = 'on'`);
    await expect(admit(flight, "DEV", flightClass)).rejects.toThrow("CP14_QUOTA");
    await db.exec("SET SESSION AUTHORIZATION postgres");
    await db.exec(`UPDATE flight_activation_scopes SET active=false WHERE integration_id='${flight}'`);
    await db.exec(`SET SESSION AUTHORIZATION ${gateway}`);
    await expect(admit(flight, "DEV", flightClass)).rejects.toThrow("CP14_QUOTA");
    await db.exec("SET SESSION AUTHORIZATION postgres");
    await db.exec(inverse);
    await db.exec(`SET SESSION AUTHORIZATION ${gateway}`);
    await expect(admit(form, "DEV", formClass, { owning: false })).rejects.toThrow("CP14_RATE");
  } finally {
    await db.close();
  }
});

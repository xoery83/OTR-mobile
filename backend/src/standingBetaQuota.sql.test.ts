import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { expect, it } from "vitest";

const fixture = process.env.OTR_R22_PGLITE_ENTRY;
const gateway = "otr_external_integration_call_gateway";
const meter = "otr_external_integration_meter_writer";

it.skipIf(!fixture)("only priced ordinary standing Beta calls bypass the shared integration quota", async () => {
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
        price_schedule_id text, integration_id text, provider_id text, model_id text,
        effective_from timestamptz, effective_until timestamptz, supersedes_schedule_id text
      );
      CREATE TABLE external_integration_calls (
        integration_id text, environment text, config_version integer, configuration_sha256 text,
        task_class text, account_id text, trip_id text, price_schedule_id text, provider_config_id text,
        admitted_at timestamptz, provider_id text, model_id text, model_version text, adapter_version text,
        shadow boolean, capability text
      );
      CREATE TABLE flight_activation_scopes (
        integration_id text, environment text, workload text, active boolean, expires_at timestamptz,
        integration_version integer, configuration_sha256 text, revision integer
      );
      CREATE FUNCTION cp14_trip_access(actor text, trip text) RETURNS boolean LANGUAGE sql
        AS 'SELECT actor = ''account'' AND trip = ''trip''';
      GRANT SELECT ON ALL TABLES IN SCHEMA public TO ${meter};
      ${old}
      ALTER FUNCTION cp14_call_admission(public.external_integration_calls,boolean) OWNER TO ${meter};
      ${beta}
      CREATE FUNCTION quota_probe(id text, env text, family text, actor text DEFAULT 'account') RETURNS void
      LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS
      'SELECT public.cp14_call_admission(jsonb_populate_record(null::public.external_integration_calls,
        jsonb_build_object(''integration_id'',id,''environment'',env,''task_class'',family,
          ''config_version'',1,''configuration_sha256'',''config'',''account_id'',actor,''trip_id'',''trip'')),true)';
      ALTER FUNCTION quota_probe(text,text,text,text) OWNER TO ${meter};
      GRANT EXECUTE ON FUNCTION quota_probe(text,text,text,text) TO ${gateway}, legacy_gateway;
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
      INSERT INTO flight_activation_scopes VALUES
        ('${flight}','DEV','${flightClass}',true,'infinity',1,'config',1),
        ('${form}','DEV','${formClass}',true,'infinity',1,'config',1),
        ('other','PROD','${flightClass}',true,'infinity',1,'config',1);
      SET SESSION AUTHORIZATION ${gateway};
      SET otr.ai_cost_guard = 'on';
    `);
    const admit = (id: string, env: string, family: string, actor = "account") =>
      db.query("SELECT quota_probe($1,$2,$3,$4)", [id,env,family,actor]);
    await expect(admit(flight, "DEV", flightClass)).resolves.toBeDefined();
    await expect(admit(form, "DEV", formClass)).resolves.toBeDefined();
    await expect(admit(flight, "DEV", flightClass, "different")).rejects.toThrow("CP14_TRIP_FORBIDDEN");
    await expect(admit(flight, "DEV", "FLIGHT_IMPORT_V1")).rejects.toThrow("CP14_QUOTA");
    await expect(admit("other", "PROD", flightClass)).rejects.toThrow("CP14_QUOTA");
    await db.exec("SET otr.ai_cost_guard = 'off'");
    await expect(admit(form, "DEV", formClass)).rejects.toThrow("CP14_RATE");
    await db.exec(`SET SESSION AUTHORIZATION legacy_gateway; SET otr.ai_cost_guard = 'on'`);
    await expect(admit(flight, "DEV", flightClass)).rejects.toThrow("CP14_QUOTA");
    await db.exec("SET SESSION AUTHORIZATION postgres");
    await db.exec(`INSERT INTO flight_activation_scopes VALUES ('${flight}','DEV','${flightClass}',false,'infinity',1,'config',2)`);
    await db.exec(`SET SESSION AUTHORIZATION ${gateway}`);
    await expect(admit(flight, "DEV", flightClass)).rejects.toThrow("CP14_QUOTA");
    await db.exec("SET SESSION AUTHORIZATION postgres");
    await db.exec(inverse);
    await db.exec(`SET SESSION AUTHORIZATION ${gateway}`);
    await expect(admit(form, "DEV", formClass)).rejects.toThrow("CP14_RATE");
  } finally {
    await db.close();
  }
});

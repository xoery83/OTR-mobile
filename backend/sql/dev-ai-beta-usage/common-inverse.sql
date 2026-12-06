-- Restore this routine after restoring both owning workloads, then remove the helper.
DO $quota$
DECLARE
  target regprocedure := 'public.cp14_call_admission(public.external_integration_calls,boolean)'::regprocedure;
  installed record;
  restored text;
  quota_block constant text := $body$if reserve and r.environment='DEV' and session_user='otr_external_integration_call_gateway'
   and r.task_class in ('FLIGHT_ENRICHMENT_V1','UNIVERSAL_IMPORT_V1') then
  select public.cp14_standing_beta_unlimited(s)
    and s.integration_version=r.config_version
    and s.configuration_sha256=r.configuration_sha256
  into no_beta_quota
  from public.flight_activation_scopes s
  where s.integration_id=r.integration_id and s.workload=r.task_class
  order by s.revision desc limit 1;
end if;
if reserve and not coalesce(no_beta_quota,false) and i.quota_limit is not null then$body$;
BEGIN
  SELECT prosrc,proowner,proacl,prosecdef,proconfig,pg_get_functiondef(oid) AS definition
    INTO STRICT installed FROM pg_proc WHERE oid=target;
  IF encode(sha256(convert_to(installed.prosrc,'UTF8')),'hex')
    IS DISTINCT FROM 'bf4fcc558d4a5cfa2621f667e7524b88e38c53d59648211894960b88fe0a4a59' THEN
    RAISE EXCEPTION 'STANDING_BETA_QUOTA_INVERSE_POSTIMAGE_DRIFT';
  END IF;
  restored := replace(installed.prosrc,E'
no_beta_quota boolean := false;','');
  restored := replace(restored,quota_block,'if reserve and i.quota_limit is not null then');
  restored := replace(restored,'if reserve and not coalesce(no_beta_quota,false) and i.rate_per_minute is not null then','if reserve and i.rate_per_minute is not null then');
  IF encode(sha256(convert_to(restored,'UTF8')),'hex')
    IS DISTINCT FROM '4902e8fb90e162bd371c022b52a700011e07b9e7a689d3185afb60aaf35d4431' THEN
    RAISE EXCEPTION 'STANDING_BETA_QUOTA_INVERSE_PREIMAGE_DRIFT';
  END IF;
  EXECUTE replace(installed.definition,installed.prosrc,restored);
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc WHERE oid=target AND prosrc=restored AND proowner=installed.proowner
      AND proacl IS NOT DISTINCT FROM installed.proacl
      AND prosecdef=installed.prosecdef AND proconfig IS NOT DISTINCT FROM installed.proconfig
  ) THEN
    RAISE EXCEPTION 'STANDING_BETA_QUOTA_INVERSE_METADATA_DRIFT';
  END IF;
END
$quota$;
DROP FUNCTION public.cp14_standing_beta_unlimited(public.flight_activation_scopes);

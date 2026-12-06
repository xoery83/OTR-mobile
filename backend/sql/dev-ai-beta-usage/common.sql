-- Install with the owning Flight and Universal changes in one protected DEV transaction.
CREATE FUNCTION public.cp14_standing_beta_unlimited(s public.flight_activation_scopes)
RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog
AS $scope$
  SELECT coalesce(
    session_user = 'otr_external_integration_call_gateway'
    AND current_setting('otr.ai_cost_guard', true) = 'on'
    AND s.environment = 'DEV'
    AND s.active
    AND s.expires_at = 'infinity'::timestamptz
    AND (
      (s.workload = 'FLIGHT_ENRICHMENT_V1' AND s.integration_id = 'otr-flight-enrichment-v1')
      OR (s.workload = 'UNIVERSAL_IMPORT_V1' AND s.integration_id = 'otr-universal-qa-1624499c-18d7-4026-b3fe-7346ab1f825d')
    ),
    false
  );
$scope$;
REVOKE ALL ON FUNCTION public.cp14_standing_beta_unlimited(public.flight_activation_scopes) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.cp14_standing_beta_unlimited(public.flight_activation_scopes) TO otr_external_integration_meter_writer;

DO $quota$
DECLARE
  target regprocedure := 'public.cp14_call_admission(public.external_integration_calls,boolean)'::regprocedure;
  installed record;
  patched text;
  declaration constant text := 'n bigint;';
  check_quota constant text := 'if reserve and i.quota_limit is not null then';
  check_rate constant text := 'if reserve and i.rate_per_minute is not null then';
  beta_check constant text := $new$
if reserve and r.environment='DEV' and session_user='otr_external_integration_call_gateway'
   and r.task_class in ('FLIGHT_ENRICHMENT_V1','UNIVERSAL_IMPORT_V1') then
  select public.cp14_standing_beta_unlimited(s)
    and s.integration_version=r.config_version
    and s.configuration_sha256=r.configuration_sha256
  into no_beta_quota
  from public.flight_activation_scopes s
  where s.integration_id=r.integration_id and s.workload=r.task_class
  order by s.revision desc limit 1;
end if;
if reserve and not coalesce(no_beta_quota,false) and i.quota_limit is not null then$new$;
BEGIN
  SELECT prosrc,proowner,proacl,prosecdef,proconfig,pg_get_functiondef(oid) AS definition
    INTO STRICT installed FROM pg_proc WHERE oid=target;
  IF encode(sha256(convert_to(installed.prosrc,'UTF8')),'hex')
    IS DISTINCT FROM '4902e8fb90e162bd371c022b52a700011e07b9e7a689d3185afb60aaf35d4431'
    OR installed.prosecdef OR installed.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog'] THEN
    RAISE EXCEPTION 'STANDING_BETA_QUOTA_PREIMAGE_DRIFT';
  END IF;
  IF length(installed.prosrc)-length(replace(installed.prosrc,declaration,'')) <> length(declaration)
    OR length(installed.prosrc)-length(replace(installed.prosrc,check_quota,'')) <> length(check_quota)
    OR length(installed.prosrc)-length(replace(installed.prosrc,check_rate,'')) <> length(check_rate) THEN
    RAISE EXCEPTION 'STANDING_BETA_QUOTA_ANCHOR_DRIFT';
  END IF;
  patched := replace(installed.prosrc,declaration,declaration || E'\nno_beta_quota boolean := false;');
  patched := replace(patched,check_quota,ltrim(beta_check,E'\n'));
  patched := replace(patched,check_rate,'if reserve and not coalesce(no_beta_quota,false) and i.rate_per_minute is not null then');
  EXECUTE replace(installed.definition,installed.prosrc,patched);
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc WHERE oid=target AND prosrc=patched AND proowner=installed.proowner
      AND proacl IS NOT DISTINCT FROM installed.proacl
      AND prosecdef=installed.prosecdef AND proconfig IS NOT DISTINCT FROM installed.proconfig
  ) THEN
    RAISE EXCEPTION 'STANDING_BETA_QUOTA_METADATA_DRIFT';
  END IF;
END
$quota$;

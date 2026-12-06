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

-- Only owning SECURITY DEFINER reserve routines have an authorized scope and grant.
-- The generic gateway still calls the unchanged CP14 admission function.
CREATE FUNCTION public.cp14_beta_owned_call_admission(
  r public.external_integration_calls,
  s public.flight_activation_scopes,
  grant_revision bigint
)
RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog
AS $admission$
BEGIN
  IF grant_revision = 0 AND public.cp14_standing_beta_unlimited(s)
    AND r.environment = s.environment
    AND r.integration_id = s.integration_id
    AND r.task_class = s.workload
    AND r.config_version = s.integration_version
    AND r.configuration_sha256 = s.configuration_sha256
    AND r.price_schedule_id IS NOT NULL
    AND r.price_schedule_id = (CASE
      WHEN s.workload = 'FLIGHT_ENRICHMENT_V1' AND r.capability = 'SEARCH'
        THEN (s.pins->>'search_price_schedule_id')::uuid
      ELSE s.price_schedule_id
    END)
  THEN
    -- Keep all CP14 admission checks with a current price timestamp.
    -- The false flag skips only the two counters in the unchanged routine.
    r.admitted_at := clock_timestamp();
    PERFORM public.cp14_call_admission(r,false);
  ELSE
    PERFORM public.cp14_call_admission(r,true);
  END IF;
END
$admission$;
REVOKE ALL ON FUNCTION public.cp14_beta_owned_call_admission(
  public.external_integration_calls,public.flight_activation_scopes,bigint
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.cp14_beta_owned_call_admission(
  public.external_integration_calls,public.flight_activation_scopes,bigint
) TO otr_external_integration_meter_writer;

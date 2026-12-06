-- Apply after the sealed Flight admin context patch. Existing scope alternatives stay intact.
SET LOCAL search_path=pg_catalog;

DO $flight_shape$
DECLARE
  current_definition text;
  flight_scope constant text := $scope$
(
  environment = 'DEV'
  AND actor_id = 'f4b059c5-8241-4ffb-aa15-37fa25474543'::uuid
  AND jsonb_typeof(dev_scope) = 'object'
  AND octet_length(dev_scope::text) <= 8192
  AND dev_scope = jsonb_build_object(
    'purpose','FLIGHT_DEV_STANDING_RELEASE','integration_id','otr-flight-enrichment-v1',
    'scope_id','ce76c38a-3705-4c3f-84d0-f4ff462192b6','commands',(dev_scope->'commands')
  )
  AND jsonb_typeof((dev_scope->'commands')) = 'object'
  AND CASE permission WHEN 'CONFIG_ADMIN' THEN
     (dev_scope->'commands') - 'external_integration_price_append' = '{}'::jsonb
     AND (CASE WHEN jsonb_typeof((dev_scope->'commands')->'external_integration_price_append') = 'array' THEN
      jsonb_array_length((dev_scope->'commands')->'external_integration_price_append') BETWEEN 1 AND 2
      AND jsonb_typeof((dev_scope->'commands')->'external_integration_price_append'->0) = 'string'
      AND ((dev_scope->'commands')->'external_integration_price_append'->>0) ~ '^[0-9a-f]{64}$'
      AND CASE WHEN jsonb_array_length((dev_scope->'commands')->'external_integration_price_append') = 2 THEN
        jsonb_typeof((dev_scope->'commands')->'external_integration_price_append'->1) = 'string'
        AND ((dev_scope->'commands')->'external_integration_price_append'->>1) ~ '^[0-9a-f]{64}$'
        AND ((dev_scope->'commands')->'external_integration_price_append'->>0) <> ((dev_scope->'commands')->'external_integration_price_append'->>1)
      ELSE true END
    ELSE false END)
    WHEN 'SECURITY_ADMIN' THEN
      (dev_scope->'commands') <> '{}'::jsonb AND (dev_scope->'commands') - ARRAY['external_integration_set_kill', 'flight_activation_runtime', 'flight_enrichment_scope_select'] = '{}'::jsonb
      AND (NOT (dev_scope->'commands') ? 'external_integration_set_kill' OR (CASE WHEN jsonb_typeof((dev_scope->'commands')->'external_integration_set_kill') = 'array' THEN
      jsonb_array_length((dev_scope->'commands')->'external_integration_set_kill') BETWEEN 1 AND 2
      AND jsonb_typeof((dev_scope->'commands')->'external_integration_set_kill'->0) = 'string'
      AND ((dev_scope->'commands')->'external_integration_set_kill'->>0) ~ '^[0-9a-f]{64}$'
      AND CASE WHEN jsonb_array_length((dev_scope->'commands')->'external_integration_set_kill') = 2 THEN
        jsonb_typeof((dev_scope->'commands')->'external_integration_set_kill'->1) = 'string'
        AND ((dev_scope->'commands')->'external_integration_set_kill'->>1) ~ '^[0-9a-f]{64}$'
        AND ((dev_scope->'commands')->'external_integration_set_kill'->>0) <> ((dev_scope->'commands')->'external_integration_set_kill'->>1)
      ELSE true END
    ELSE false END))
      AND (NOT (dev_scope->'commands') ? 'flight_activation_runtime' OR (CASE WHEN jsonb_typeof((dev_scope->'commands')->'flight_activation_runtime') = 'array' THEN
      jsonb_array_length((dev_scope->'commands')->'flight_activation_runtime') BETWEEN 1 AND 2
      AND jsonb_typeof((dev_scope->'commands')->'flight_activation_runtime'->0) = 'string'
      AND ((dev_scope->'commands')->'flight_activation_runtime'->>0) ~ '^[0-9a-f]{64}$'
      AND CASE WHEN jsonb_array_length((dev_scope->'commands')->'flight_activation_runtime') = 2 THEN
        jsonb_typeof((dev_scope->'commands')->'flight_activation_runtime'->1) = 'string'
        AND ((dev_scope->'commands')->'flight_activation_runtime'->>1) ~ '^[0-9a-f]{64}$'
        AND ((dev_scope->'commands')->'flight_activation_runtime'->>0) <> ((dev_scope->'commands')->'flight_activation_runtime'->>1)
      ELSE true END
    ELSE false END))
      AND (NOT (dev_scope->'commands') ? 'flight_enrichment_scope_select' OR (CASE WHEN jsonb_typeof((dev_scope->'commands')->'flight_enrichment_scope_select') = 'array' THEN
      jsonb_array_length((dev_scope->'commands')->'flight_enrichment_scope_select') BETWEEN 1 AND 2
      AND jsonb_typeof((dev_scope->'commands')->'flight_enrichment_scope_select'->0) = 'string'
      AND ((dev_scope->'commands')->'flight_enrichment_scope_select'->>0) ~ '^[0-9a-f]{64}$'
      AND CASE WHEN jsonb_array_length((dev_scope->'commands')->'flight_enrichment_scope_select') = 2 THEN
        jsonb_typeof((dev_scope->'commands')->'flight_enrichment_scope_select'->1) = 'string'
        AND ((dev_scope->'commands')->'flight_enrichment_scope_select'->>1) ~ '^[0-9a-f]{64}$'
        AND ((dev_scope->'commands')->'flight_enrichment_scope_select'->>0) <> ((dev_scope->'commands')->'flight_enrichment_scope_select'->>1)
      ELSE true END
    ELSE false END))
    ELSE false END
) IS TRUE
$scope$;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO STRICT current_definition
    FROM pg_constraint
   WHERE conrelid='public.external_integration_admin_grants'::regclass
     AND conname='cp14_dev_admin_scope_shape' AND convalidated;
  IF encode(sha256(convert_to(current_definition,'UTF8')),'hex')
     IS DISTINCT FROM 'cbbc8c0f059b2b950a49ac3cee23ed0b4047b67bff194ff526ca24af878e2063' THEN
    RAISE EXCEPTION 'FLIGHT_STANDING_ADMIN_SCOPE_SHAPE_PREIMAGE';
  END IF;

  EXECUTE 'ALTER TABLE public.external_integration_admin_grants '
       || 'DROP CONSTRAINT cp14_dev_admin_scope_shape, '
       || 'ADD CONSTRAINT cp14_dev_admin_scope_shape CHECK ('
       || substring(current_definition FROM 7) || ' OR (' || flight_scope || '))';

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid='public.external_integration_admin_grants'::regclass
       AND conname='cp14_dev_admin_scope_shape' AND convalidated
       AND encode(sha256(convert_to(pg_get_constraintdef(oid),'UTF8')),'hex')
           = 'e90bbc7e49c300e90a183a8f29325031ed3a7c844021688ce3bda12509ee7688'
  ) THEN
    RAISE EXCEPTION 'FLIGHT_STANDING_ADMIN_SCOPE_SHAPE_POSTIMAGE';
  END IF;
END
$flight_shape$;

-- Install through the protected Trip read release. Do not grant Profile table access.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='3s';

CREATE FUNCTION public.trip_member_profile_display_names(actor uuid, trip uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  result jsonb;
BEGIN
  IF session_user <> 'otr_trip_core_v2_gateway'
    OR current_setting('otr.core.actor', true) IS DISTINCT FROM actor::text
    OR current_setting('otr.core.trip', true) IS DISTINCT FROM trip::text
    OR actor IS NULL OR trip IS NULL
  THEN RAISE EXCEPTION 'NOT_VISIBLE' USING ERRCODE='42501'; END IF;

  PERFORM 1 FROM public.trips WHERE id=trip FOR SHARE;
  IF NOT FOUND OR public.trip_sustained_core_read_scope_allowed(actor, trip) IS NOT TRUE
    OR NOT EXISTS (
      SELECT 1 FROM public.journey_members m JOIN auth.users u ON u.id=m.user_id
      WHERE m.trip_id=trip AND m.user_id=actor AND m.status='linked'
        AND u.is_anonymous IS FALSE AND u.deleted_at IS NULL
        AND (u.banned_until IS NULL OR u.banned_until<=statement_timestamp())
        AND NOT EXISTS (SELECT 1 FROM public.journey_removed_users r WHERE r.trip_id=trip AND r.user_id=actor)
    )
  THEN RAISE EXCEPTION 'NOT_VISIBLE' USING ERRCODE='42501'; END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'personId', candidate.person_id,
    'displayName', candidate.display_name
  ) ORDER BY candidate.person_id), '[]'::jsonb) INTO result
  FROM (
    SELECT m.id AS person_id, btrim(p.fields_json->>'displayName') AS display_name
    FROM public.journey_members m
    JOIN auth.users u ON u.id=m.user_id
    JOIN public.account_private_profiles p ON p.account_id=m.user_id
    WHERE m.trip_id=trip AND m.status='linked'
      AND nullif(btrim(m.display_name),'') IS NULL
      AND u.is_anonymous IS FALSE AND u.deleted_at IS NULL
      AND (u.banned_until IS NULL OR u.banned_until<=statement_timestamp())
      AND NOT EXISTS (SELECT 1 FROM public.journey_removed_users r WHERE r.trip_id=trip AND r.user_id=m.user_id)
      AND jsonb_typeof(p.fields_json->'displayName')='string'
      AND char_length(btrim(p.fields_json->>'displayName')) BETWEEN 1 AND 256
    ORDER BY m.id
    LIMIT 20001
  ) candidate;
  IF jsonb_array_length(result)>20000
  THEN RAISE EXCEPTION 'TRIP_DISPLAY_NAME_READ_LIMIT' USING ERRCODE='54000'; END IF;
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.trip_member_profile_display_names(uuid,uuid)
  FROM PUBLIC,anon,authenticated,service_role,otr_trip_core_v2_writer;
GRANT EXECUTE ON FUNCTION public.trip_member_profile_display_names(uuid,uuid)
  TO otr_trip_core_v2_gateway;
COMMIT;

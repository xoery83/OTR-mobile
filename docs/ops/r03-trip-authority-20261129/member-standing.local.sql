-- Disposable extension of the reviewed Organizer and Member Access definitions.
-- Preserve the existing routine Owner, ACL and security mode.
BEGIN;
DO $standing$ BEGIN
  IF current_setting('otr.r03.local_fixture',true) IS DISTINCT FROM 'DISPOSABLE'
    THEN RAISE EXCEPTION 'R03_DISPOSABLE_FIXTURE_REQUIRED'; END IF;
END $standing$;

CREATE OR REPLACE FUNCTION public.trip_core_member_scope_allowed(actor uuid, trip uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE enabled boolean;
BEGIN
 IF current_user<>'postgres' OR session_user<>'otr_trip_core_v2_gateway' OR actor IS NULL OR trip IS NULL THEN RETURN false; END IF;
 SELECT member_revoke_enabled INTO enabled FROM public.trip_core_activation_gate WHERE singleton FOR SHARE;
 RETURN coalesce(enabled,false);
END $$;

CREATE OR REPLACE FUNCTION public.trip_core_organizer_scope_allowed(actor uuid, trip uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE enabled boolean;
BEGIN
 IF current_user<>'postgres' OR session_user<>'otr_trip_core_v2_gateway' OR actor IS NULL OR trip IS NULL THEN RETURN false; END IF;
 SELECT organizer_enabled INTO enabled FROM public.trip_core_activation_gate WHERE singleton FOR SHARE;
 RETURN coalesce(enabled,false);
END $$;
COMMIT;

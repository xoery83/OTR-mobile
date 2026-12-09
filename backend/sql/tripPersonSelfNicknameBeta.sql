-- Protected follow-up to tripPersonSelfNickname.sql for ordinary joined members.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='3s';

CREATE OR REPLACE FUNCTION public.trip_person_nickname_write_scope(actor uuid, trip uuid)
RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog AS $$
  SELECT current_user='postgres' AND session_user='otr_trip_core_v2_gateway'
    AND public.trip_sustained_core_read_scope_allowed(actor,trip) IS TRUE
$$;

-- The owning operation locks the Trip and verifies the exact current self Person.
GRANT EXECUTE ON FUNCTION public.trip_person_self_nickname(uuid,uuid,uuid,text,jsonb)
  TO otr_trip_core_v2_gateway;
COMMIT;

BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout='8s';
WITH entry_points(signature, app) AS (VALUES
 ('public.trip_first_party_delete_base(uuid,uuid)',true),
 ('public.trip_first_party_delete_command(uuid,uuid,uuid,jsonb)',true),
 ('public.trip_first_party_delete_result(uuid,uuid,uuid)',true),
 ('public.trip_first_party_delete_account(uuid)',false),
 ('public.trip_first_party_delete_graph(uuid,uuid)',false),
 ('public.trip_first_party_delete_fence()',false)
)
SELECT
  (SELECT count(*)=6 AND bool_and(
    pg_get_userbyid(p.proowner)='postgres' AND p.prosecdef
    AND p.proconfig=ARRAY['search_path=pg_catalog']
    AND NOT has_function_privilege('anon',p.oid,'EXECUTE')
    AND NOT has_function_privilege('authenticated',p.oid,'EXECUTE')
    AND NOT has_function_privilege('service_role',p.oid,'EXECUTE')
    AND has_function_privilege('otr_trip_metadata_gateway',p.oid,'EXECUTE')=e.app
  ) FROM entry_points e JOIN pg_proc p ON p.oid=to_regprocedure(e.signature)) AS owning_acl,
  (SELECT count(*)=5 AND bool_and(tgenabled='O')
    FROM pg_trigger WHERE tgfoid='public.trip_first_party_delete_fence()'::regprocedure) AS terminal_triggers,
  (SELECT NOT polpermissive FROM pg_policy
    WHERE polrelid='public.trips'::regclass AND polname='od01_trips_deleted_hidden') AS restrictive_trip_policy,
  (SELECT count(*) FROM public.trip_metadata_update_receipts WHERE first_party_delete) AS first_party_receipt_count;
ROLLBACK;

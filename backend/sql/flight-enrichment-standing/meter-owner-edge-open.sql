-- Flight DEV routine replacement only. Close the existing owner edge in this same transaction.
DO $bridge_check$
BEGIN
  IF session_user <> 'postgres' OR current_user <> 'postgres'
     OR EXISTS (SELECT FROM pg_roles WHERE rolname = current_user AND rolsuper)
     OR NOT EXISTS (SELECT FROM pg_roles WHERE oid = 57862
        AND rolname = 'otr_external_integration_meter_writer'
        AND NOT rolcanlogin AND NOT rolinherit AND NOT rolsuper)
     OR (SELECT count(*) FROM pg_auth_members WHERE roleid = 57862) <> 2
     OR NOT EXISTS (SELECT FROM pg_auth_members WHERE oid = 57863 AND roleid = 57862
        AND member = 'postgres'::regrole AND grantor = 'supabase_admin'::regrole
        AND admin_option AND NOT inherit_option AND NOT set_option)
     OR NOT EXISTS (SELECT FROM pg_auth_members WHERE oid = 64289 AND roleid = 57862
        AND member = 'postgres'::regrole AND grantor = 'postgres'::regrole
        AND NOT admin_option AND NOT inherit_option AND NOT set_option)
     OR pg_has_role(current_user, 'otr_external_integration_meter_writer', 'USAGE')
     OR pg_has_role(current_user, 'otr_external_integration_meter_writer', 'SET')
     OR NOT has_schema_privilege(current_user, 'public', 'CREATE')
     OR has_schema_privilege('otr_external_integration_meter_writer', 'public', 'CREATE')
  THEN
    RAISE EXCEPTION 'AI_DDL_OWNER_EDGE_DRIFT';
  END IF;
END
$bridge_check$;
GRANT otr_external_integration_meter_writer TO postgres
  WITH INHERIT TRUE GRANTED BY postgres;

DO $bridge_open$
BEGIN
  IF (SELECT count(*) FROM pg_auth_members WHERE roleid = 57862) <> 2
     OR NOT EXISTS (SELECT FROM pg_auth_members WHERE oid = 57863 AND roleid = 57862
        AND member = 'postgres'::regrole AND grantor = 'supabase_admin'::regrole
        AND admin_option AND NOT inherit_option AND NOT set_option)
     OR NOT EXISTS (SELECT FROM pg_auth_members WHERE oid = 64289 AND roleid = 57862
        AND member = 'postgres'::regrole AND grantor = 'postgres'::regrole
        AND NOT admin_option AND inherit_option AND NOT set_option)
     OR NOT pg_has_role(current_user, 'otr_external_integration_meter_writer', 'USAGE')
     OR pg_has_role(current_user, 'otr_external_integration_meter_writer', 'SET')
  THEN
    RAISE EXCEPTION 'AI_DDL_OWNER_EDGE_OPEN_DRIFT';
  END IF;
END
$bridge_open$;

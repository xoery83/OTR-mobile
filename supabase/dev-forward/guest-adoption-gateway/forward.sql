-- Protected Guest Adoption capacity compatibility candidate.
BEGIN;
DO $guard$
DECLARE
  target constant regprocedure := 'otr_auth_guest_composite.principal_allowed()'::regprocedure;
  original_owner oid;
  original_acl aclitem[];
BEGIN
  IF md5(pg_get_functiondef(target)) IS DISTINCT FROM '9a3372ef3fffd04f749c43372576cae0' THEN
    RAISE EXCEPTION 'GUEST_ADOPTION_PRINCIPAL_PREIMAGE_MISMATCH';
  END IF;
  SELECT proowner, proacl INTO STRICT original_owner, original_acl FROM pg_proc WHERE oid = target;
  IF original_owner <> 'postgres'::regrole THEN
    RAISE EXCEPTION 'GUEST_ADOPTION_PRINCIPAL_OWNER_MISMATCH';
  END IF;

  EXECUTE $definition$CREATE OR REPLACE FUNCTION otr_auth_guest_composite.principal_allowed()
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
 SELECT session_user='otr_trip_core_v2_gateway' AND EXISTS(
 SELECT 1 FROM pg_roles WHERE rolname=session_user AND rolcanlogin
 AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolbypassrls OR rolreplication)
 AND rolconnlimit IN (1,8) AND (rolvaliduntil IS NULL OR rolvaliduntil>clock_timestamp()))
 AND EXISTS(SELECT 1 FROM pg_roles WHERE rolname='otr_trip_core_v2_writer'
 AND NOT(rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolbypassrls OR rolreplication))
 AND NOT EXISTS(SELECT 1 FROM pg_auth_members m WHERE
 (m.roleid IN ('otr_trip_core_v2_gateway'::regrole,'otr_trip_core_v2_writer'::regrole)
 OR m.member IN ('otr_trip_core_v2_gateway'::regrole,'otr_trip_core_v2_writer'::regrole)) AND NOT (
 (m.member='postgres'::regrole AND m.roleid IN ('otr_trip_core_v2_gateway'::regrole,'otr_trip_core_v2_writer'::regrole)
 AND m.admin_option AND NOT m.inherit_option AND NOT m.set_option)
 OR(m.member='otr_trip_core_v2_gateway'::regrole AND m.roleid='otr_trip_core_v2_writer'::regrole
 AND NOT m.admin_option AND NOT m.inherit_option AND m.set_option)))
$function$
$definition$;

  IF md5(pg_get_functiondef(target)) IS DISTINCT FROM 'b7185048ca759be366c26c02cfa3f04a'
    OR NOT EXISTS (SELECT FROM pg_proc WHERE oid = target AND proowner = original_owner
      AND proacl IS NOT DISTINCT FROM original_acl)
  THEN
    RAISE EXCEPTION 'GUEST_ADOPTION_PRINCIPAL_POSTIMAGE_MISMATCH';
  END IF;
END
$guard$;
COMMIT;

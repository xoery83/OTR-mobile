BEGIN READ ONLY;
SET LOCAL statement_timeout = '5s';
WITH target AS (
  SELECT p.*, md5(pg_get_functiondef(p.oid)) AS definition_md5
  FROM pg_proc p
  WHERE p.oid = to_regprocedure('otr_auth_guest_composite.principal_allowed()')
)
SELECT CASE definition_md5
         WHEN '9a3372ef3fffd04f749c43372576cae0' THEN 'EXACT_PREIMAGE'
         WHEN 'b7185048ca759be366c26c02cfa3f04a' THEN 'EXACT_POSTIMAGE'
         ELSE 'DRIFT'
       END AS definition_state,
       pg_get_userbyid(proowner) AS function_owner,
       proacl::text AS execute_acl,
       prosecdef AS security_definer,
       proconfig AS function_configuration,
       (SELECT rolconnlimit FROM pg_roles WHERE rolname='otr_trip_core_v2_gateway') AS gateway_connection_limit
FROM target;
ROLLBACK;

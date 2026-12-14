-- TestFlight intake can take normal first-party requests. The existing operator
-- admission remains required for erasure operations and is not changed here.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '8s';

LOCK TABLE public.otr_account_deletion_requests IN SHARE ROW EXCLUSIVE MODE;

DO $release$
DECLARE
  definition text;
  intake regprocedure := 'public.otr_account_deletion_request(boolean)'::regprocedure;
  rehearsal constant text := $gate$  -- Lock admission so a rollback that clears the row waits for active receipts.
  PERFORM 1 FROM public.otr_account_deletion_rehearsal WHERE account_id = actor FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'PT403', MESSAGE = 'ACCOUNT_DELETION_REHEARSAL_CLOSED';
  END IF;

$gate$;
  old_email_proof constant text := $proof$AND i.identity_data->'email_verified' = 'true'::jsonb$proof$;
  beta_email_proof constant text := $proof$AND (i.identity_data->'email_verified' = 'true'::jsonb OR (
              i.provider = 'email' AND lower(auth.jwt()->>'email') = lower(u.email)
              AND NOT EXISTS (
                SELECT 1 FROM auth.identities other
                WHERE other.user_id = actor AND other.provider IS DISTINCT FROM 'email'
              )
            ))$proof$;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO STRICT definition FROM pg_proc p
  WHERE p.oid = intake AND p.proowner = 'postgres'::regrole AND p.prosecdef
    AND p.provolatile = 'v' AND p.proconfig = ARRAY['search_path=pg_catalog']::text[]
    AND p.proacl = ARRAY['postgres=X/postgres']::aclitem[]
    AND encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') =
      'f796717f85da34b536083ebbdfc23d3d50bdab82bd97938e0e89620b694a0b58';
  IF cardinality(string_to_array(definition, rehearsal)) <> 2
    OR cardinality(string_to_array(definition, old_email_proof)) <> 2
    OR EXISTS (SELECT 1 FROM pg_roles r WHERE r.rolname IN ('anon','authenticated','service_role')
      AND (has_function_privilege(r.rolname, intake, 'EXECUTE')
        OR has_table_privilege(r.rolname, 'public.otr_account_deletion_requests', 'SELECT,INSERT,UPDATE,DELETE')
        OR has_table_privilege(r.rolname, 'public.otr_account_deletion_rehearsal', 'SELECT,INSERT,UPDATE,DELETE')))
  THEN RAISE EXCEPTION 'ACCOUNT_DELETION_BETA_INTAKE_PREIMAGE' USING ERRCODE = '55000'; END IF;

  EXECUTE replace(replace(definition, rehearsal, ''), old_email_proof, beta_email_proof);
  IF NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = intake
    AND encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') =
      '1a9310d5842d1361ece3ddc1140a274ef47132ff9353acb7c9863b4a3a156f13')
  THEN RAISE EXCEPTION 'ACCOUNT_DELETION_BETA_INTAKE_POSTIMAGE' USING ERRCODE = '55000'; END IF;
END
$release$;
GRANT EXECUTE ON FUNCTION public.otr_account_deletion_request(boolean) TO authenticated;
COMMIT;

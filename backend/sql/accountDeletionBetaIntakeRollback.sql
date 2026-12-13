-- Withdraw client intake without changing any accepted receipt or operator admission.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '8s';

LOCK TABLE public.otr_account_deletion_requests IN SHARE ROW EXCLUSIVE MODE;

DO $withdraw$
DECLARE
  definition text;
  intake regprocedure := 'public.otr_account_deletion_request(boolean)'::regprocedure;
  anchor constant text := '  SELECT s.created_at,';
  rehearsal constant text := $gate$  -- Lock admission so a rollback that clears the row waits for active receipts.
  PERFORM 1 FROM public.otr_account_deletion_rehearsal WHERE account_id = actor FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'PT403', MESSAGE = 'ACCOUNT_DELETION_REHEARSAL_CLOSED';
  END IF;

$gate$;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO STRICT definition FROM pg_proc p
  WHERE p.oid = intake AND p.proowner = 'postgres'::regrole AND p.prosecdef
    AND p.provolatile = 'v' AND p.proconfig = ARRAY['search_path=pg_catalog']::text[]
    AND p.proacl @> ARRAY['postgres=X/postgres','authenticated=X/postgres']::aclitem[]
    AND cardinality(p.proacl) = 2
    AND encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') =
      'e78b441daed27bc1ea1cce1f2a61f07855335cea826ba1125d872a976fe1eab6';
  IF cardinality(string_to_array(definition, anchor)) <> 2
  THEN RAISE EXCEPTION 'ACCOUNT_DELETION_BETA_INTAKE_INVERSE_PREIMAGE' USING ERRCODE = '55000'; END IF;

  EXECUTE replace(definition, anchor, rehearsal || anchor);
  IF NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = intake
    AND encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') =
      'f796717f85da34b536083ebbdfc23d3d50bdab82bd97938e0e89620b694a0b58')
  THEN RAISE EXCEPTION 'ACCOUNT_DELETION_BETA_INTAKE_INVERSE_POSTIMAGE' USING ERRCODE = '55000'; END IF;
END
$withdraw$;
REVOKE EXECUTE ON FUNCTION public.otr_account_deletion_request(boolean) FROM authenticated;
COMMIT;

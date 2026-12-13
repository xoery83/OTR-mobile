BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '8s';

DO $install$
DECLARE
  transition regprocedure := 'public.trip_person_nickname_transition_guard()'::regprocedure;
  retirement regprocedure := 'public.otr_account_deletion_retirement_valid(public.journey_members,public.journey_members)'::regprocedure;
  nickname_definition text;
  anchor constant text := ' IF OLD.nickname_revision>=9007199254740991 THEN';
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO STRICT nickname_definition FROM pg_proc p
  WHERE p.oid=transition AND p.proowner='postgres'::regrole AND p.prosecdef
    AND p.proconfig=ARRAY['search_path=pg_catalog']::text[]
    AND p.proacl=ARRAY['postgres=X/postgres'::aclitem]
    AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=
        '9e26726d89c26a4563b1d513be4e99227b5c9f4515662bfb8e34e4ba75447415';

  IF cardinality(string_to_array(nickname_definition,anchor))<>2
    OR NOT EXISTS (
      SELECT 1 FROM pg_proc p WHERE p.oid=retirement AND p.proowner='postgres'::regrole AND NOT p.prosecdef
        AND p.proconfig=ARRAY['search_path=pg_catalog']::text[]
        AND p.proacl=ARRAY['postgres=X/postgres'::aclitem]
        AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=
            '8702f4d50c70c5b31b912a3362553878b53903d8dfdc9d29e28d11e8e3a2aab0'
    )
    OR NOT EXISTS (
      SELECT 1 FROM pg_trigger t
      WHERE t.tgrelid='public.journey_members'::regclass AND t.tgname='person_nickname_revision'
        AND t.tgfoid=transition AND t.tgenabled='O'
        AND pg_get_triggerdef(t.oid)=
            'CREATE TRIGGER person_nickname_revision BEFORE INSERT OR UPDATE ON public.journey_members FOR EACH ROW EXECUTE FUNCTION public.trip_person_nickname_transition_guard()'
    )
  THEN RAISE EXCEPTION 'ACCOUNT_DELETION_NICKNAME_PREIMAGE' USING ERRCODE='55000';
  END IF;

  -- Retirement is authorized by the existing same-transaction Account case
  -- and Person marker. It does not create a self-nickname command or revision.
  EXECUTE replace(nickname_definition, anchor, $case$
 IF session_user='postgres' AND OLD.status='linked' AND NEW.status='removed'
    AND public.otr_account_deletion_retirement_valid(OLD,NEW) IS TRUE
 THEN RETURN NEW;END IF;
$case$ || anchor);
END
$install$;

COMMIT;

-- Qualify the existing roster invalidation triggered by an accepted self-name write.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='3s';

DO $install$
DECLARE
  signature regprocedure := 'public.trip_core_finite_read_state_guard()'::regprocedure;
  original text := pg_get_functiondef(signature);
  expected text := current_setting('otr.core.self_nickname_read_state_preimage',true);
  anchor text := $anchor$ IF current_user='postgres' AND session_user='otr_trip_core_v2_gateway' THEN
  IF TG_OP='INSERT' AND otr_auth_guest_composite.read_state_allowed(trip,'CREATE')$anchor$;
  admission text := $admission$
 -- A self-name receipt and its resulting Person are written in this same transaction.
 IF current_user='postgres' AND session_user='otr_trip_core_v2_gateway' AND TG_OP='UPDATE' THEN
  IF NEW.trip_id IS NOT DISTINCT FROM OLD.trip_id
   AND to_jsonb(NEW)-'revision'-'access_revision' IS NOT DISTINCT FROM to_jsonb(OLD)-'revision'-'access_revision'
   AND NEW.revision=OLD.revision+1 AND NEW.access_revision=OLD.access_revision+1
   AND EXISTS (
    SELECT 1 FROM public.trip_person_nickname_receipts receipt
    JOIN public.journey_members person ON person.trip_id=receipt.trip_id AND person.id=receipt.person_id
      AND person.user_id=receipt.actor_account_id AND person.status='linked'
    WHERE receipt.trip_id=NEW.trip_id AND receipt.transaction_id=txid_current()
      AND receipt.actor_account_id::text=current_setting('otr.core.actor',true)
      AND receipt.trip_id::text=current_setting('otr.core.trip',true)
      AND receipt.result_payload->>'outcome'='APPLIED'
      AND receipt.result_payload#>'{resulting,nickname}'
        IS NOT DISTINCT FROM coalesce(to_jsonb(nullif(person.display_name,'')),'null'::jsonb)
      AND receipt.result_payload#>'{resulting,nicknameRevision}'=to_jsonb(person.nickname_revision)
      AND public.trip_sustained_core_read_scope_allowed(receipt.actor_account_id,receipt.trip_id) IS TRUE
   ) THEN RETURN NEW; END IF;
 END IF;
$admission$;
BEGIN
  IF current_user<>'postgres' OR session_user<>'postgres'
   OR current_setting('otr.auth.approved_project_ref',true) IS DISTINCT FROM 'tuqigdxrvrerfewsxqgm'
   OR expected !~ '^[a-f0-9]{32}$' OR md5(original) IS DISTINCT FROM expected
   OR to_regclass('public.trip_person_nickname_receipts') IS NULL
   OR position(anchor IN original)=0
   OR length(original)-length(replace(original,anchor,''))<>length(anchor)
   OR position('A self-name receipt and its resulting Person' IN original)>0
  THEN RAISE EXCEPTION 'SELF_NICKNAME_READ_STATE_PREIMAGE_DRIFT' USING ERRCODE='42501'; END IF;
  EXECUTE replace(original,anchor,admission||anchor);
END $install$;
COMMIT;

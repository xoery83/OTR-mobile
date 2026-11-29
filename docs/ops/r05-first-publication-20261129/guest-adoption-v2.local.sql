-- Disposable fixture only. Apply after the existing composite-publication candidate.
BEGIN;
DO $patch$
DECLARE
 r record;
 definition text;
 constraint_name name;
BEGIN
 IF current_database() !~ '^otr_auth_composite_[a-f0-9]{12}$'
 OR current_setting('otr.auth.composite_fixture',true) IS DISTINCT FROM 'LOCAL_DISPOSABLE'
 THEN RAISE EXCEPTION 'AUTH_COMPOSITE_DISPOSABLE_FIXTURE_REQUIRED'; END IF;

 -- Preserve all existing owning checks. The ordinary Gateway relies on the
 -- Backend's trusted prepublish partition and registry ports before seal_stage.
 FOR r IN SELECT * FROM (VALUES
  ('confirm_and_issue(uuid,jsonb,boolean)',
   $a$OR request->'contractVersion' IS DISTINCT FROM '1'::jsonb$a$,
   $b$OR request->'contractVersion' NOT IN ('1'::jsonb,'2'::jsonb)$b$),
  ('confirm_and_issue(uuid,jsonb,boolean)',
   $a$counts->'files'<>'0'::jsonb OR counts->'fileBytes'<>'0'::jsonb OR counts->'liveDrafts'<>'0'::jsonb$a$,
   $b$(request->'contractVersion'='1'::jsonb AND (counts->'files'<>'0'::jsonb OR counts->'fileBytes'<>'0'::jsonb OR counts->'liveDrafts'<>'0'::jsonb))
       OR (counts->>'files')::bigint>1000 OR (counts->>'fileBytes')::bigint>104857600$b$),
  ('confirm_and_issue(uuid,jsonb,boolean)',
   $a$(counts->>'trips')::bigint<1$a$,
   $b$((counts->>'trips')::bigint<1 AND
       (request->'contractVersion' IS DISTINCT FROM '2'::jsonb OR (counts->>'liveDrafts')::bigint<1))$b$),
  ('seal_stage(uuid,text,text)',
   $a$preparation->>'schemaId' IS DISTINCT FROM 'otr.auth.guest-adoption-recovery/3'
 OR preparation->'drafts' IS DISTINCT FROM '[]'::jsonb$a$,
   $b$preparation->>'schemaId' IS DISTINCT FROM
       (CASE g.grant_payload->>'contractVersion' WHEN '2' THEN 'otr.auth.guest-adoption-recovery/4' ELSE 'otr.auth.guest-adoption-recovery/3' END)
 OR (g.grant_payload->>'contractVersion'='1' AND
     (preparation->'drafts' IS DISTINCT FROM '[]'::jsonb OR p->>'schemaId'='otr.auth.guest-composite-plan/3'))
 OR (g.grant_payload->>'contractVersion'='2' AND (
    p->>'schemaId' IS DISTINCT FROM 'otr.auth.guest-composite-plan/3'
    OR preparation#>>'{partition,sha256}' IS DISTINCT FROM
      encode(sha256(convert_to(preparation#>>'{partition,canonicalText}','UTF8')),'hex')
    OR ((preparation#>>'{partition,canonicalText}')::jsonb->'serverProjection') IS DISTINCT FROM preparation->'source'
    OR ((preparation#>>'{partition,canonicalText}')::jsonb->>'adoptionId') IS DISTINCT FROM g.adoption_id::text
    OR ((preparation#>>'{partition,canonicalText}')::jsonb->>'targetAccountId') IS DISTINCT FROM actor::text
    OR ((preparation#>>'{partition,canonicalText}')::jsonb->>'sourceGuestLocalId') IS DISTINCT FROM g.source_guest_local_id::text
    OR ((preparation#>>'{partition,canonicalText}')::jsonb->>'inventorySha256') IS DISTINCT FROM g.inventory_sha256
    OR jsonb_array_length(preparation->'drafts')::bigint IS DISTINCT FROM (g.request_payload#>>'{resources,liveDrafts}')::bigint))$b$),
  ('seal_stage(uuid,text,text)',
   $a$source->>'schemaId' IS DISTINCT FROM 'otr.auth.guest-trip-p1-source/1'$a$,
   $b$source->>'schemaId' IS DISTINCT FROM
       (CASE g.grant_payload->>'contractVersion' WHEN '2' THEN 'otr.auth.guest-trip-p1-source/2' ELSE 'otr.auth.guest-trip-p1-source/1' END)
 OR (g.grant_payload->>'contractVersion'='2' AND (
       source->>'adoptionId' IS DISTINCT FROM g.adoption_id::text
       OR source->>'targetAccountId' IS DISTINCT FROM actor::text
       OR source->>'inventorySha256' IS DISTINCT FROM g.inventory_sha256))$b$),
  ('seal_stage(uuid,text,text)',
   $a$(SELECT sum(1+jsonb_array_length(t->'people')) FROM jsonb_array_elements(source->'trips') t)$a$,
   $b$(SELECT coalesce(sum(1+jsonb_array_length(t->'people')),0) FROM jsonb_array_elements(source->'trips') t)$b$),
  ('receipt_request_grant(uuid,jsonb)',
   $a$OR request->'contractVersion' IS DISTINCT FROM '1'::jsonb$a$,
   $b$OR request->'contractVersion' NOT IN ('1'::jsonb,'2'::jsonb)$b$),
  ('receipt_request_grant(uuid,jsonb)',
   $a$g.inventory_sha256 IS DISTINCT FROM request->>'inventorySha256')$a$,
   $b$g.inventory_sha256 IS DISTINCT FROM request->>'inventorySha256'
 OR g.request_payload->'contractVersion' IS DISTINCT FROM request->'contractVersion')$b$),
  ('cancel(uuid,jsonb)',
   $a$'schemaId','otr.auth.guest-adoption-receipt/1'$a$,
   $b$'schemaId',CASE request->>'contractVersion'
      WHEN '2' THEN 'otr.auth.guest-adoption-receipt/2' ELSE 'otr.auth.guest-adoption-receipt/1' END$b$),
  ('cancel(uuid,jsonb)',
   $a$'otr-auth-guest-adoption-receipt-v1'||chr(10)$a$,
   $b$(CASE request->>'contractVersion' WHEN '2' THEN 'otr-auth-guest-adoption-receipt-v2'
       ELSE 'otr-auth-guest-adoption-receipt-v1' END)||chr(10)$b$),
  ('publish(uuid,jsonb,text)',
   $a$IF jsonb_array_length(summaries)<1$a$,
   $b$IF (jsonb_array_length(summaries)<1 AND (
     request->'contractVersion' IS DISTINCT FROM '2'::jsonb
     OR jsonb_array_length(((s.plan_text::jsonb#>>'{preparation,canonicalText}')::jsonb)->'drafts') IS DISTINCT FROM
       (s.plan_text::jsonb#>>'{grant,resources,liveDrafts}')::int
     OR (s.plan_text::jsonb#>>'{grant,resources,liveDrafts}')::int<1))$b$),
  ('publish(uuid,jsonb,text)',
   $a$'schemaId','otr.auth.guest-adoption-receipt/1'$a$,
   $b$'schemaId',CASE request->>'contractVersion'
      WHEN '2' THEN 'otr.auth.guest-adoption-receipt/2' ELSE 'otr.auth.guest-adoption-receipt/1' END$b$),
  ('publish(uuid,jsonb,text)',
   $a$'otr-auth-guest-adoption-receipt-v1'||chr(10)$a$,
   $b$(CASE request->>'contractVersion' WHEN '2' THEN 'otr-auth-guest-adoption-receipt-v2'
       ELSE 'otr-auth-guest-adoption-receipt-v1' END)||chr(10)$b$)
 ) AS edits(signature,before_text,after_text) LOOP
  definition := pg_get_functiondef(to_regprocedure('otr_auth_guest_composite.'||r.signature));
  IF definition IS NULL OR (length(definition)-length(replace(definition,r.before_text,''))) <> length(r.before_text)
  THEN RAISE EXCEPTION 'AUTH_ADOPTION_V2_PREIMAGE_DRIFT %',r.signature; END IF;
  EXECUTE replace(definition,r.before_text,r.after_text);
 END LOOP;

 SELECT conname INTO STRICT constraint_name FROM pg_constraint
  WHERE conrelid='otr_auth_guest_composite.sealed_stages'::regclass
    AND contype='c' AND position('otr.auth.guest-composite-plan/2' in pg_get_constraintdef(oid))>0;
 EXECUTE format('ALTER TABLE otr_auth_guest_composite.sealed_stages DROP CONSTRAINT %I',constraint_name);
 ALTER TABLE otr_auth_guest_composite.sealed_stages ADD CONSTRAINT guest_composite_plan_version_check
 CHECK (coalesce(plan_text::jsonb->>'schemaId' IN
   ('otr.auth.guest-composite-plan/1','otr.auth.guest-composite-plan/2','otr.auth.guest-composite-plan/3'),false));

 SELECT conname INTO STRICT constraint_name FROM pg_constraint
  WHERE conrelid='otr_auth_guest_composite.terminal_receipts'::regclass
    AND contype='c' AND position('otr-auth-guest-adoption-receipt-v1' in pg_get_constraintdef(oid))>0;
 EXECUTE format('ALTER TABLE otr_auth_guest_composite.terminal_receipts DROP CONSTRAINT %I',constraint_name);
 ALTER TABLE otr_auth_guest_composite.terminal_receipts ADD CONSTRAINT guest_terminal_receipt_version_digest_check
 CHECK (CASE receipt_text::jsonb->>'contractVersion'
   WHEN '1' THEN receipt_text::jsonb->>'schemaId'='otr.auth.guest-adoption-receipt/1'
   WHEN '2' THEN receipt_text::jsonb->>'schemaId'='otr.auth.guest-adoption-receipt/2'
   ELSE false END IS TRUE
   AND receipt_sha256=encode(sha256(convert_to(
      'otr-auth-guest-adoption-receipt-v'||(receipt_text::jsonb->>'contractVersion')||chr(10)||
      public.trip_event_canonical_json((receipt_text::jsonb-'receiptSha256')::json,0),'UTF8')),'hex'));
END
$patch$;
COMMIT;

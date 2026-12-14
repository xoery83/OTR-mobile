-- Guarded detachment of a retired organizer's attribution on a consumed targeted invitation.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='10s';
DO $preimage$
BEGIN
  IF session_user<>'postgres' OR current_user<>'postgres'
    OR current_setting('otr.auth.approved_project_ref',true) IS DISTINCT FROM 'tuqigdxrvrerfewsxqgm'
    OR current_setting('otr.account_deletion.owner_invite_install',true) IS DISTINCT FROM 'OTR_OWNER_INVITE_ATTRIBUTION_DORMANT_INSTALL'
    OR NOT EXISTS (
      SELECT FROM pg_proc p WHERE p.oid=to_regprocedure('public.otr_account_deletion_owner_retirement_matches(uuid,uuid,uuid,uuid)')
        AND p.proowner='postgres'::regrole AND NOT p.prosecdef AND p.proacl=ARRAY['postgres=X/postgres'::aclitem]
        AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='a8a237116b3a6cbc3b47f0a2496e54eb9cb5ecb97761a6a3c2b3bcc6a0b421f7'
    )
    THEN RAISE EXCEPTION 'ACCOUNT_DELETION_OWNER_INVITE_SCOPE' USING ERRCODE='42501'; END IF;
  LOCK TABLE public.trips,public.journey_invites,public.trip_targeted_member_links,
    public.trip_directed_invite_targets,public.trip_member_claim_receipts IN SHARE ROW EXCLUSIVE MODE;
END;
$preimage$;
DO $triggers$
DECLARE pin record;
BEGIN
  FOR pin IN SELECT * FROM (VALUES
    ('public.journey_invites','directed_invite_legacy_guard','3a61ee840586297a62ad121a0596c830b538c907497afc8a1ed3dd54c0c04c4f'),
    ('public.journey_invites','targeted_member_link_invite_guard','e4c207fbc6e6447954d11da119d7ff063063e632faa639ba4d1dab071e547efe'),
    ('public.trip_member_claim_receipts','immutable','84b4af28c9eef0f36a7e9f80b4a8768a9622fc8c9cd6f28beb8688ab876f2fae')
  ) AS pins(relation_name,trigger_name,definition_sha)
  LOOP
    IF NOT EXISTS (
      SELECT FROM pg_trigger t WHERE t.tgrelid=to_regclass(pin.relation_name)
        AND t.tgname=pin.trigger_name AND t.tgenabled='O' AND NOT t.tgisinternal
        AND encode(sha256(convert_to(pg_get_triggerdef(t.oid),'UTF8')),'hex')=pin.definition_sha
    ) THEN RAISE EXCEPTION 'ACCOUNT_DELETION_OWNER_INVITE_TRIGGER: %',pin.trigger_name USING ERRCODE='55000'; END IF;
  END LOOP;
END;
$triggers$;
DO $identity_fk$
DECLARE pin record;
BEGIN
  FOR pin IN SELECT * FROM (VALUES
    ('public.trip_targeted_member_links','issuer_account_id','FOREIGN KEY (issuer_account_id) REFERENCES auth.users(id)','true'),
    ('public.trip_directed_invite_targets','approved_by','FOREIGN KEY (approved_by) REFERENCES auth.users(id)','true'),
    ('public.trip_member_claim_receipts','actor_account_id','FOREIGN KEY (actor_account_id) REFERENCES auth.users(id)','true'),
    ('public.journey_invites','created_by','FOREIGN KEY (created_by) REFERENCES public.profiles(id) ON DELETE SET NULL','false')
  ) AS pins(relation_name,field_name,definition,mandatory)
  LOOP
    IF NOT EXISTS (
      SELECT FROM pg_constraint c JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=ANY(c.conkey)
      WHERE c.conrelid=to_regclass(pin.relation_name) AND a.attname=pin.field_name
        AND a.attnotnull=pin.mandatory::boolean AND NOT a.attisdropped
        AND c.contype='f' AND c.convalidated AND pg_get_constraintdef(c.oid)=pin.definition
    ) THEN RAISE EXCEPTION 'ACCOUNT_DELETION_OWNER_INVITE_FOREIGN_KEY: %',pin.field_name USING ERRCODE='55000'; END IF;
  END LOOP;
END;
$identity_fk$;
CREATE TABLE public.otr_account_deletion_owner_invite_detachments (
  invite_id uuid PRIMARY KEY REFERENCES public.journey_invites(id),
  request_id uuid NOT NULL REFERENCES public.otr_account_deletion_requests(request_id),
  trip_id uuid NOT NULL REFERENCES public.trips(id),
  issuer_person_id uuid NOT NULL REFERENCES public.journey_members(id),
  issue_operation_id uuid UNIQUE NOT NULL REFERENCES public.trip_member_claim_receipts(operation_id),
  transaction_id bigint NOT NULL
);
ALTER TABLE public.otr_account_deletion_owner_invite_detachments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.otr_account_deletion_owner_invite_detachments
  FROM PUBLIC,anon,authenticated,service_role,otr_trip_core_v2_gateway;

CREATE FUNCTION public.otr_account_deletion_owner_invite_patch_allowed(relation_name text, old_row jsonb, new_row jsonb)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $guard$
DECLARE
  attribute_name text;
  invitation uuid;
BEGIN
  IF session_user<>'postgres' OR current_user<>'postgres' THEN RETURN false; END IF;
  attribute_name := CASE relation_name
    WHEN 'journey_invites' THEN 'created_by'
    WHEN 'trip_targeted_member_links' THEN 'issuer_account_id'
    WHEN 'trip_directed_invite_targets' THEN 'approved_by'
    WHEN 'trip_member_claim_receipts' THEN 'actor_account_id'
  END;
  IF attribute_name IS NULL OR old_row->>attribute_name IS NULL OR new_row->>attribute_name IS NOT NULL
    OR old_row-attribute_name IS DISTINCT FROM new_row-attribute_name
  THEN RETURN false; END IF;
  invitation := (old_row->>CASE WHEN relation_name='journey_invites' THEN 'id' ELSE 'invite_id' END)::uuid;
  RETURN EXISTS (
    SELECT FROM public.otr_account_deletion_owner_invite_detachments w
    JOIN public.otr_account_deletion_requests r USING (request_id)
    WHERE w.invite_id=invitation AND w.trip_id=(old_row->>'trip_id')::uuid
      AND w.transaction_id=txid_current() AND r.account_id=(old_row->>attribute_name)::uuid
      AND (relation_name<>'trip_member_claim_receipts' OR
        (w.issue_operation_id=(old_row->>'operation_id')::uuid AND old_row->>'receipt_version'='1'
          AND old_row->>'request_id' IS NULL AND old_row->>'outcome'='ISSUED'
          AND old_row->>'receipt_body' IS NULL))
      AND public.otr_account_deletion_owner_retirement_matches(w.request_id,w.trip_id,w.issuer_person_id,r.account_id)
  );
END;
$guard$;
REVOKE ALL ON FUNCTION public.otr_account_deletion_owner_invite_patch_allowed(text,jsonb,jsonb)
  FROM PUBLIC,anon,authenticated,service_role,otr_trip_core_v2_gateway;

CREATE FUNCTION public.otr_account_deletion_detach_owner_invite(
  target_request uuid,target_trip uuid,issuer_person uuid,target_invite uuid,target_issue_operation uuid
) RETURNS boolean LANGUAGE plpgsql SET search_path=pg_catalog SET lock_timeout='2s' AS $operation$
DECLARE
  subject uuid;
BEGIN
  IF session_user<>'postgres' OR current_user<>'postgres'
    OR current_setting('transaction_isolation')<>'read committed'
    OR target_request IS NULL OR target_trip IS NULL OR issuer_person IS NULL
    OR target_invite IS NULL OR target_issue_operation IS NULL
  THEN RAISE EXCEPTION 'ACCOUNT_DELETION_OWNER_INVITE_FORBIDDEN' USING ERRCODE='42501'; END IF;

  SELECT r.account_id INTO subject
  FROM public.otr_account_deletion_requests r
  JOIN public.otr_account_deletion_rehearsal a ON a.account_id=r.account_id
  WHERE r.request_id=target_request AND r.processing_at IS NOT NULL AND r.erasure_verified_at IS NULL
  FOR UPDATE OF r FOR SHARE OF a;
  PERFORM FROM auth.users WHERE id=subject AND is_anonymous IS FALSE FOR UPDATE;
  IF NOT FOUND OR EXISTS (SELECT FROM auth.sessions WHERE user_id=subject)
  THEN RAISE EXCEPTION 'ACCOUNT_DELETION_OWNER_INVITE_FORBIDDEN' USING ERRCODE='42501'; END IF;
  PERFORM FROM public.trips WHERE id=target_trip AND lifecycle_state='ACTIVE' AND created_by IS NULL FOR UPDATE;
  IF NOT FOUND OR NOT public.otr_account_deletion_owner_retirement_matches(target_request,target_trip,issuer_person,subject)
  THEN RAISE EXCEPTION 'ACCOUNT_DELETION_OWNER_INVITE_FORBIDDEN' USING ERRCODE='42501'; END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('otr.claim.invite:'||target_invite::text,0));
  PERFORM pg_advisory_xact_lock(hashtextextended('otr.claim.operation:'||target_issue_operation::text,0));
  IF EXISTS (
    SELECT FROM public.otr_account_deletion_owner_invite_detachments w
    JOIN public.trip_targeted_member_links l ON (l.invite_id,l.trip_id,l.issue_operation_id)
      =(w.invite_id,w.trip_id,w.issue_operation_id)
    JOIN public.trip_directed_invite_targets d ON (d.invite_id,d.trip_id)=(w.invite_id,w.trip_id)
    JOIN public.journey_invites i ON (i.id,i.trip_id)=(w.invite_id,w.trip_id)
    JOIN public.trip_member_claim_receipts c ON c.operation_id=w.issue_operation_id
    WHERE (w.invite_id,w.request_id,w.trip_id,w.issuer_person_id,w.issue_operation_id)
      =(target_invite,target_request,target_trip,issuer_person,target_issue_operation)
      AND l.issuer_account_id IS NULL AND d.approved_by IS NULL AND i.created_by IS NULL AND c.actor_account_id IS NULL
  ) THEN RETURN false; END IF;

  PERFORM FROM public.trip_targeted_member_links l
  JOIN public.journey_invites i ON (i.id,i.trip_id)=(l.invite_id,l.trip_id)
  JOIN public.trip_directed_invite_targets d ON (d.invite_id,d.trip_id,d.person_id)=(l.invite_id,l.trip_id,l.person_id)
  JOIN public.trip_member_claim_receipts issued ON (issued.operation_id,issued.invite_id,issued.person_id,issued.trip_id)
    =(l.issue_operation_id,l.invite_id,l.person_id,l.trip_id)
  JOIN public.trip_claim_requests q ON (q.invite_id,q.trip_id,q.original_person_id)=(l.invite_id,l.trip_id,l.person_id)
  JOIN public.trip_member_claim_receipts accepted ON (accepted.operation_id,accepted.request_id,accepted.invite_id)
    =(q.last_operation_id,q.request_id,l.invite_id)
  JOIN public.journey_members m ON (m.id,m.trip_id)=(l.person_id,l.trip_id)
  WHERE (l.invite_id,l.trip_id,l.issue_operation_id)=(target_invite,target_trip,target_issue_operation)
    AND l.issuer_account_id=subject AND i.created_by=subject AND d.approved_by=subject
    AND l.status='CLAIMED' AND l.delivery_token IS NULL AND NOT i.is_active AND i.max_uses=1 AND i.used_count=1
    AND d.status='CLAIMED' AND d.claimed_by=q.claimant_account_id AND d.target_account_id=q.claimant_account_id
    AND q.claimant_account_id<>subject AND q.body#>>'{snapshot,state}'='LINKED'
    AND issued.actor_account_id=subject AND issued.receipt_version=1
    AND issued.request_id IS NULL AND issued.outcome='ISSUED' AND issued.receipt_body IS NULL
    AND accepted.actor_account_id=q.claimant_account_id AND accepted.receipt_version=2 AND accepted.outcome='LINKED'
    AND (accepted.trip_id,accepted.person_id)=(l.trip_id,l.person_id)
    AND accepted.receipt_body#>>'{effects,linkedPersonId}'=l.person_id::text
    AND accepted.intent_digest=q.link_proof->>'intentDigest'
    AND q.link_proof->>'operationId'=accepted.operation_id::text
    AND m.user_id=q.claimant_account_id AND m.role='group_member' AND m.status='linked'
    AND NOT EXISTS (
      SELECT FROM public.journey_removed_users u WHERE u.trip_id=l.trip_id AND u.user_id=m.user_id
    )
    AND NOT EXISTS (
      SELECT FROM public.trip_claim_general_invite_purposes g WHERE g.invite_id=l.invite_id
    )
    AND NOT EXISTS (
      SELECT FROM public.trip_claim_stable_invites g WHERE g.invite_id=l.invite_id
    )
  FOR UPDATE OF l,i,d,issued FOR SHARE OF q,accepted,m;
  IF NOT FOUND THEN RAISE EXCEPTION 'ACCOUNT_DELETION_OWNER_INVITE_PREIMAGE' USING ERRCODE='55000'; END IF;

  INSERT INTO public.otr_account_deletion_owner_invite_detachments
    VALUES(target_invite,target_request,target_trip,issuer_person,target_issue_operation,txid_current());
  UPDATE public.journey_invites SET created_by=NULL WHERE id=target_invite AND trip_id=target_trip AND created_by=subject;
  UPDATE public.trip_directed_invite_targets SET approved_by=NULL
    WHERE invite_id=target_invite AND trip_id=target_trip AND approved_by=subject;
  UPDATE public.trip_targeted_member_links SET issuer_account_id=NULL
    WHERE invite_id=target_invite AND trip_id=target_trip AND issuer_account_id=subject;
  UPDATE public.trip_member_claim_receipts SET actor_account_id=NULL
    WHERE operation_id=target_issue_operation AND trip_id=target_trip AND actor_account_id=subject;
  RETURN true;
END;
$operation$;
REVOKE ALL ON FUNCTION public.otr_account_deletion_detach_owner_invite(uuid,uuid,uuid,uuid,uuid)
  FROM PUBLIC,anon,authenticated,service_role,otr_trip_core_v2_gateway;

ALTER TABLE public.trip_targeted_member_links
  ALTER COLUMN issuer_account_id DROP NOT NULL,
  ADD CONSTRAINT account_deletion_targeted_issuer_terminal
  CHECK(issuer_account_id IS NOT NULL OR (status='CLAIMED' AND delivery_token IS NULL));
ALTER TABLE public.trip_directed_invite_targets
  ALTER COLUMN approved_by DROP NOT NULL,
  ADD CONSTRAINT account_deletion_directed_approver_terminal
  CHECK(approved_by IS NOT NULL OR (status='CLAIMED' AND claimed_by IS NOT NULL));
ALTER TABLE public.trip_member_claim_receipts
  ALTER COLUMN actor_account_id DROP NOT NULL,
  ADD CONSTRAINT account_deletion_issued_actor_terminal
  CHECK(actor_account_id IS NOT NULL OR
    (receipt_version=1 AND request_id IS NULL AND outcome='ISSUED' AND receipt_body IS NULL));

CREATE FUNCTION public.otr_account_deletion_guard_invite_actor_update() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $actor$
DECLARE
  field text := TG_ARGV[0];
  candidate jsonb := to_jsonb(NEW);
BEGIN
  IF TG_OP='INSERT' AND candidate->>field IS NOT NULL THEN RETURN NEW; END IF;
  IF TG_OP='UPDATE' THEN
    IF to_jsonb(OLD)->>field IS NOT NULL AND candidate->>field IS NOT NULL THEN RETURN NEW; END IF;
    IF public.otr_account_deletion_owner_invite_patch_allowed(TG_TABLE_NAME,to_jsonb(OLD),candidate)
    THEN RETURN NEW; END IF;
  END IF;
  RAISE EXCEPTION 'ACCOUNT_DELETION_OWNER_INVITE_ACTOR_IMMUTABLE' USING ERRCODE='42501';
END;
$actor$;
REVOKE ALL ON FUNCTION public.otr_account_deletion_guard_invite_actor_update()
  FROM PUBLIC,anon,authenticated,service_role,otr_trip_core_v2_gateway;

CREATE TRIGGER account_deletion_owner_link_actor_guard
BEFORE INSERT OR UPDATE ON public.trip_targeted_member_links
FOR EACH ROW EXECUTE FUNCTION public.otr_account_deletion_guard_invite_actor_update('issuer_account_id');
CREATE TRIGGER account_deletion_owner_directed_actor_guard
BEFORE INSERT OR UPDATE ON public.trip_directed_invite_targets
FOR EACH ROW EXECUTE FUNCTION public.otr_account_deletion_guard_invite_actor_update('approved_by');
CREATE TRIGGER account_deletion_owner_issued_actor_guard
BEFORE INSERT ON public.trip_member_claim_receipts
FOR EACH ROW EXECUTE FUNCTION public.otr_account_deletion_guard_invite_actor_update('actor_account_id');

CREATE FUNCTION public.otr_account_deletion_owner_invite_commit_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $post$
BEGIN
  IF NEW.transaction_id IS DISTINCT FROM txid_current() OR NOT EXISTS (
    SELECT FROM public.otr_account_deletion_requests r
    JOIN public.trip_targeted_member_links l ON (l.invite_id,l.trip_id,l.issue_operation_id)
      =(NEW.invite_id,NEW.trip_id,NEW.issue_operation_id)
    JOIN public.journey_invites i ON (i.id,i.trip_id)=(l.invite_id,l.trip_id)
    JOIN public.trip_directed_invite_targets d ON (d.invite_id,d.trip_id,d.person_id)=(l.invite_id,l.trip_id,l.person_id)
    JOIN public.trip_member_claim_receipts c ON (c.operation_id,c.invite_id,c.trip_id,c.person_id)
      =(l.issue_operation_id,l.invite_id,l.trip_id,l.person_id)
    JOIN public.journey_members m ON (m.id,m.trip_id)=(d.person_id,d.trip_id)
    JOIN public.trip_claim_requests q ON (q.invite_id,q.trip_id,q.original_person_id)=(l.invite_id,l.trip_id,l.person_id)
    JOIN public.trip_member_claim_receipts accepted ON (accepted.operation_id,accepted.request_id,accepted.invite_id)
      =(q.last_operation_id,q.request_id,l.invite_id)
    WHERE r.request_id=NEW.request_id
      AND public.otr_account_deletion_owner_retirement_matches(NEW.request_id,NEW.trip_id,NEW.issuer_person_id,r.account_id)
      AND l.issuer_account_id IS NULL AND l.status='CLAIMED' AND l.delivery_token IS NULL
      AND i.created_by IS NULL AND NOT i.is_active AND i.used_count=1
      AND d.approved_by IS NULL AND d.status='CLAIMED'
      AND d.target_account_id=q.claimant_account_id AND d.claimed_by=q.claimant_account_id
      AND q.body#>>'{snapshot,state}'='LINKED' AND m.user_id=q.claimant_account_id AND m.status='linked'
      AND (accepted.trip_id,accepted.person_id,accepted.actor_account_id)=(q.trip_id,q.original_person_id,q.claimant_account_id)
      AND accepted.receipt_version=2 AND accepted.outcome='LINKED'
      AND accepted.receipt_body#>>'{effects,linkedPersonId}'=q.original_person_id::text
      AND accepted.intent_digest=q.link_proof->>'intentDigest'
      AND q.link_proof->>'operationId'=accepted.operation_id::text
      AND c.actor_account_id IS NULL AND c.receipt_version=1 AND c.request_id IS NULL
      AND c.outcome='ISSUED' AND c.receipt_body IS NULL
  ) THEN RAISE EXCEPTION 'ACCOUNT_DELETION_OWNER_INVITE_POSTIMAGE' USING ERRCODE='55000'; END IF;
  RETURN NULL;
END;
$post$;
REVOKE ALL ON FUNCTION public.otr_account_deletion_owner_invite_commit_guard()
  FROM PUBLIC,anon,authenticated,service_role,otr_trip_core_v2_gateway;
CREATE CONSTRAINT TRIGGER account_deletion_verify_owner_invite_postimage
AFTER INSERT ON public.otr_account_deletion_owner_invite_detachments DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.otr_account_deletion_owner_invite_commit_guard();
DO $definitions$
DECLARE target record;
DECLARE definition text;
DECLARE i integer;
BEGIN
  FOR target IN SELECT * FROM (VALUES
('public.trip_directed_invite_legacy_guard()','6e219f23bd839c47e1f835f8ea9b065645a82a64db35097da7749aaa31c5a1fc','367ced3b9e1bf05300c98874eaf4919487925aae20a71edae9fe3aeff993856f',true,ARRAY['postgres=X/postgres'::aclitem],ARRAY['search_path=pg_catalog'],ARRAY[$patch$BEGIN
  IF EXISTS (
    SELECT 1 FROM public.otr_account_deletion_person_retirements p
    WHERE p.retired_invite_id = OLD.id
$patch$],ARRAY[$patch$BEGIN
  IF TG_OP='UPDATE' AND session_user='postgres' AND current_user='postgres'
    AND public.otr_account_deletion_owner_invite_patch_allowed('journey_invites',to_jsonb(OLD),to_jsonb(NEW))
  THEN RETURN NEW; END IF;
  IF EXISTS (
    SELECT 1 FROM public.otr_account_deletion_person_retirements p
    WHERE p.retired_invite_id = OLD.id
$patch$]),
('public.trip_targeted_member_link_invite_guard()','3e11fcbd5d8b4f05fd85b42f621eebab44893e19e1ba7e5c5a2b505af267b6c8','222f4b58d332bafc32b37d961e1ad7f2d3f7ac9cac145d9d5510c707a02b3be2',true,ARRAY['postgres=X/postgres'::aclitem],ARRAY['search_path=pg_catalog'],ARRAY[$patch$
BEGIN
  IF EXISTS (SELECT FROM public.trip_targeted_member_links l WHERE l.invite_id=OLD.id)
    AND (NEW.is_active IS DISTINCT FROM false OR NEW.id IS DISTINCT FROM OLD.id
      OR NEW.trip_id IS DISTINCT FROM OLD.trip_id OR NEW.created_by IS DISTINCT FROM OLD.created_by
$patch$],ARRAY[$patch$
BEGIN
  IF TG_OP='UPDATE' AND session_user='postgres' AND current_user='postgres'
    AND public.otr_account_deletion_owner_invite_patch_allowed('journey_invites',to_jsonb(OLD),to_jsonb(NEW))
  THEN RETURN NEW; END IF;
  IF EXISTS (SELECT FROM public.trip_targeted_member_links l WHERE l.invite_id=OLD.id)
    AND (NEW.is_active IS DISTINCT FROM false OR NEW.id IS DISTINCT FROM OLD.id
      OR NEW.trip_id IS DISTINCT FROM OLD.trip_id OR NEW.created_by IS DISTINCT FROM OLD.created_by
$patch$]),
('public.trip_member_claim_receipt_immutable()','aba2f86f3fb42bf1d3173603940564d4c4000d84c80b0d5b0e436084da07bb6c','ec886c4d9c054aa293c9e998c4d3610f3f48ce1d82d7a57b2a5cced921fbdcc7',false,ARRAY['postgres=X/postgres'::aclitem],ARRAY['search_path=pg_catalog'],ARRAY[$patch$
BEGIN
  IF session_user = 'postgres' AND current_user = 'postgres' AND TG_OP = 'DELETE'
    AND EXISTS (
      SELECT 1 FROM public.otr_account_deletion_person_retirements p
$patch$],ARRAY[$patch$
BEGIN
  IF TG_OP='UPDATE' AND session_user='postgres' AND current_user='postgres'
    AND public.otr_account_deletion_owner_invite_patch_allowed('trip_member_claim_receipts',to_jsonb(OLD),to_jsonb(NEW))
  THEN RETURN NEW; END IF;
  IF session_user = 'postgres' AND current_user = 'postgres' AND TG_OP = 'DELETE'
    AND EXISTS (
      SELECT 1 FROM public.otr_account_deletion_person_retirements p
$patch$]),
('public.trip_targeted_member_link(text,uuid,uuid,jsonb)','409c14faa9dc6f6b50d990969b303a4fc21fd55a0afe9f742c2cd557d18e4d3b','1e36eb6381eeee5dbf9a85c4fc96167bd48c41d08eec3c0b1744a8fd53a28a08',true,ARRAY['postgres=X/postgres'::aclitem,'otr_trip_core_v2_gateway=X/postgres'::aclitem],ARRAY['search_path=pg_catalog'],ARRAY[$patch$      IF operation IS NULL THEN RETURN NULL; END IF;
      digest := encode(sha256(convert_to('otr-targeted-member-link-v1:'||actor||':'||trip||':'||member||coalesce(':'||predecessor::text,''),'UTF8')),'hex');
      SELECT * INTO prior FROM public.trip_member_claim_receipts r WHERE r.operation_id=operation;
      IF FOUND AND (prior.actor_account_id<>actor OR prior.trip_id<>trip OR prior.person_id IS DISTINCT FROM member
          OR prior.intent_digest<>digest OR prior.outcome<>'ISSUED' OR NOT EXISTS (
            SELECT FROM public.trip_targeted_member_links l WHERE l.invite_id=prior.invite_id AND l.trip_id=trip AND l.person_id=member
          )) THEN RAISE EXCEPTION 'MEMBER_LINK_OPERATION_CONFLICT' USING ERRCODE='23505'; END IF;
$patch$],ARRAY[$patch$      IF operation IS NULL THEN RETURN NULL; END IF;
      digest := encode(sha256(convert_to('otr-targeted-member-link-v1:'||actor||':'||trip||':'||member||coalesce(':'||predecessor::text,''),'UTF8')),'hex');
      SELECT * INTO prior FROM public.trip_member_claim_receipts r WHERE r.operation_id=operation;
      IF FOUND AND (prior.actor_account_id IS DISTINCT FROM actor OR prior.trip_id<>trip OR prior.person_id IS DISTINCT FROM member
          OR prior.intent_digest<>digest OR prior.outcome<>'ISSUED' OR NOT EXISTS (
            SELECT FROM public.trip_targeted_member_links l WHERE l.invite_id=prior.invite_id AND l.trip_id=trip AND l.person_id=member
          )) THEN RAISE EXCEPTION 'MEMBER_LINK_OPERATION_CONFLICT' USING ERRCODE='23505'; END IF;
$patch$]),
('public.trip_member_claim_transaction(text,jsonb)','0d447a7e491d958f99f651a58c680fe002b42cf531324523ee9568b2e949cfad','dc9a591c72f3f9ab1dc20ca9571cabf6eb22a855767b3ba840301d6636937ac5',true,ARRAY['postgres=X/postgres'::aclitem,'otr_trip_core_v2_gateway=X/postgres'::aclitem],ARRAY['search_path=pg_catalog'],ARRAY[$patch$   UPDATE public.journey_invites SET is_active=false WHERE id=invite_id;
   RETURN 'true'::jsonb;
  END IF;
  IF actor<>directed.target_account_id OR directed.approved_by IS DISTINCT FROM invite_row.created_by
   OR directed.person_id IS DISTINCT FROM (payload->>'personId')::uuid
   OR EXISTS(SELECT 1 FROM public.journey_removed_users WHERE trip_id=trip AND user_id=actor)
   OR EXISTS(SELECT 1 FROM public.journey_members WHERE trip_id=trip AND user_id=actor AND status='linked')
$patch$],ARRAY[$patch$   UPDATE public.journey_invites SET is_active=false WHERE id=invite_id;
   RETURN 'true'::jsonb;
  END IF;
  IF actor<>directed.target_account_id OR directed.approved_by IS NULL OR directed.approved_by IS DISTINCT FROM invite_row.created_by
   OR directed.person_id IS DISTINCT FROM (payload->>'personId')::uuid
   OR EXISTS(SELECT 1 FROM public.journey_removed_users WHERE trip_id=trip AND user_id=actor)
   OR EXISTS(SELECT 1 FROM public.journey_members WHERE trip_id=trip AND user_id=actor AND status='linked')
$patch$]),
('public.otr_account_deletion_forget_terminal_claim(uuid,uuid,uuid,uuid,uuid)','02db7457b1de1af933d3b9543ad562032443b98f44649a0884965aca9a3edc5b','197b207b391c055a853925fbe7ea545abf0315afbf3029f9e1948267851ccf3c',false,ARRAY['postgres=X/postgres'::aclitem],ARRAY['search_path=pg_catalog','lock_timeout=3s'],ARRAY[$patch$    OR EXISTS (
      SELECT 1 FROM public.trip_targeted_member_links l WHERE l.invite_id = invitation
        AND NOT (l.trip_id = target_trip AND l.person_id = target_person AND l.status = 'CLAIMED'
          AND l.delivery_token IS NULL AND l.issuer_account_id <> subject
          AND EXISTS (
            SELECT 1 FROM public.trip_member_claim_receipts r
            WHERE r.operation_id = l.issue_operation_id AND r.invite_id = invitation
              AND r.trip_id = target_trip AND r.person_id = target_person
              AND r.actor_account_id = l.issuer_account_id AND r.request_id IS NULL
              AND r.receipt_version = 1 AND r.outcome = 'ISSUED' AND r.receipt_body IS NULL
          ))
    )
$patch$,$patch$      SELECT 1 FROM public.trip_member_claim_receipts c
      WHERE (c.request_id = target_claim OR c.invite_id = invitation) AND c.operation_id <> target_operation
        AND NOT (c.request_id IS NULL AND c.invite_id = invitation AND c.receipt_version = 1
          AND c.outcome = 'ISSUED' AND c.actor_account_id <> subject AND c.receipt_body IS NULL)
    )
  THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_CLAIM_NOT_TERMINAL' USING ERRCODE = '42501';
$patch$],ARRAY[$patch$    OR EXISTS (
      SELECT 1 FROM public.trip_targeted_member_links l WHERE l.invite_id = invitation
        AND NOT (l.trip_id = target_trip AND l.person_id = target_person AND l.status = 'CLAIMED'
          AND l.delivery_token IS NULL AND (
            (l.issuer_account_id IS NOT NULL AND l.issuer_account_id <> subject) OR (l.issuer_account_id IS NULL AND EXISTS (
              SELECT FROM public.otr_account_deletion_owner_invite_detachments w
              WHERE (w.invite_id,w.trip_id,w.issue_operation_id)=(l.invite_id,l.trip_id,l.issue_operation_id)
            ))
          )
          AND EXISTS (
            SELECT 1 FROM public.trip_member_claim_receipts r
            WHERE r.operation_id = l.issue_operation_id AND r.invite_id = invitation
              AND r.trip_id = target_trip AND r.person_id = target_person
              AND r.actor_account_id IS NOT DISTINCT FROM l.issuer_account_id AND r.request_id IS NULL
              AND r.receipt_version = 1 AND r.outcome = 'ISSUED' AND r.receipt_body IS NULL
          ))
    )
$patch$,$patch$      SELECT 1 FROM public.trip_member_claim_receipts c
      WHERE (c.request_id = target_claim OR c.invite_id = invitation) AND c.operation_id <> target_operation
        AND NOT (c.request_id IS NULL AND c.invite_id = invitation AND c.receipt_version = 1
          AND c.outcome = 'ISSUED' AND c.receipt_body IS NULL
          AND (
            (c.actor_account_id IS NOT NULL AND c.actor_account_id <> subject) OR (c.actor_account_id IS NULL AND EXISTS (
              SELECT FROM public.otr_account_deletion_owner_invite_detachments w
              WHERE (w.invite_id,w.trip_id,w.issue_operation_id)=(c.invite_id,c.trip_id,c.operation_id)
            ))
          ))
    )
  THEN
    RAISE EXCEPTION 'ACCOUNT_DELETION_CLAIM_NOT_TERMINAL' USING ERRCODE = '42501';
$patch$])
  ) AS pins(signature,source_before,source_after,definer,acl,config,anchors,replacements)
  LOOP
    SELECT pg_get_functiondef(p.oid) INTO definition FROM pg_proc p
    WHERE p.oid=to_regprocedure(target.signature) AND p.proowner='postgres'::regrole
      AND p.prosecdef=target.definer AND p.proacl @> target.acl AND p.proacl <@ target.acl
      AND p.proconfig=target.config
      AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=target.source_before;
    IF definition IS NULL THEN RAISE EXCEPTION 'ACCOUNT_DELETION_OWNER_INVITE_PREIMAGE: %',target.signature USING ERRCODE='55000'; END IF;
    FOR i IN 1..cardinality(target.anchors)
    LOOP
      IF cardinality(string_to_array(definition,target.anchors[i]))<>2 THEN
        RAISE EXCEPTION 'ACCOUNT_DELETION_OWNER_INVITE_PREIMAGE: %',target.signature USING ERRCODE='55000';
      END IF;
      definition := replace(definition,target.anchors[i],target.replacements[i]);
    END LOOP;
    EXECUTE definition;
    IF NOT EXISTS (
      SELECT FROM pg_proc p WHERE p.oid=to_regprocedure(target.signature) AND p.proowner='postgres'::regrole
        AND p.prosecdef=target.definer AND p.proacl @> target.acl AND p.proacl <@ target.acl
        AND p.proconfig=target.config
        AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=target.source_after
    ) THEN RAISE EXCEPTION 'ACCOUNT_DELETION_OWNER_INVITE_POSTIMAGE: %',target.signature USING ERRCODE='55000'; END IF;
  END LOOP;
END;
$definitions$;

DO $triggers$
DECLARE pin record;
BEGIN
  FOR pin IN SELECT * FROM (VALUES
    ('public.trip_directed_invite_targets','account_deletion_owner_directed_actor_guard','9df7bb94c5178af6faf6f09a5b2ce48461f3c1b9c7d95158872ee65b92ea2c35'),
    ('public.trip_member_claim_receipts','account_deletion_owner_issued_actor_guard','0fdb998f4bc2bccdb7e056bbbf6c29e2d7b5e28ac375bc1a0e6f0bbbc2927cf1'),
    ('public.trip_targeted_member_links','account_deletion_owner_link_actor_guard','8bb395b8168afc2102fe9813621a41a8533482f900fd9e323a5ba7573af743d3'),
    ('public.otr_account_deletion_owner_invite_detachments','account_deletion_verify_owner_invite_postimage','f62be831052759d16939e2abee4df7bc2682c746adc608fc53f5281b851b2fe9')
  ) AS pins(relation_name,trigger_name,definition_sha)
  LOOP
    IF NOT EXISTS (
      SELECT FROM pg_trigger t WHERE t.tgrelid=to_regclass(pin.relation_name)
        AND t.tgname=pin.trigger_name AND t.tgenabled='O' AND NOT t.tgisinternal
        AND encode(sha256(convert_to(pg_get_triggerdef(t.oid),'UTF8')),'hex')=pin.definition_sha
    ) THEN RAISE EXCEPTION 'ACCOUNT_DELETION_OWNER_INVITE_TRIGGER: %',pin.trigger_name USING ERRCODE='55000'; END IF;
  END LOOP;
END;
$triggers$;
DO $operator$
DECLARE pin record;
BEGIN
  FOR pin IN SELECT * FROM (VALUES
    ('public.otr_account_deletion_detach_owner_invite(uuid,uuid,uuid,uuid,uuid)','39dbc8a6a0c7b3db56c46888cff4cacdd3a6903736019a5797107fbdd1f5fcbc'),
    ('public.otr_account_deletion_guard_invite_actor_update()','5dcdbacd2b19904014511178bc64842bdcb3b7dabca2509b2ca3885f095abc03'),
    ('public.otr_account_deletion_owner_invite_commit_guard()','3c96c6b91259ce9183834ee8363e9edce9bd2782fd44b9a93c3f14c77cd44f94'),
    ('public.otr_account_deletion_owner_invite_patch_allowed(text,jsonb,jsonb)','4a37d1dc652c0ed8b91bba762931b7593be1bfb6d144a69ee6f9853d9f615b1b')
  ) AS pins(function_name,definition_sha)
  LOOP
    IF NOT EXISTS (
      SELECT FROM pg_proc p WHERE p.oid=to_regprocedure(pin.function_name)
        AND p.proowner='postgres'::regrole AND p.proacl=ARRAY['postgres=X/postgres'::aclitem]
        AND encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex')=pin.definition_sha
    ) THEN RAISE EXCEPTION 'ACCOUNT_DELETION_OWNER_INVITE_OPERATOR: %',pin.function_name USING ERRCODE='55000'; END IF;
  END LOOP;
  IF NOT EXISTS (
    SELECT FROM pg_class c WHERE c.oid='public.otr_account_deletion_owner_invite_detachments'::regclass
      AND c.relowner='postgres'::regrole AND c.relrowsecurity
      AND NOT EXISTS (
        SELECT FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a WHERE a.grantee<>c.relowner
      )
  ) THEN RAISE EXCEPTION 'ACCOUNT_DELETION_OWNER_INVITE_ACL' USING ERRCODE='55000'; END IF;
END;
$operator$;
DO $identity_fk$
DECLARE pin record;
BEGIN
  FOR pin IN SELECT * FROM (VALUES
    ('public.trip_targeted_member_links','issuer_account_id','FOREIGN KEY (issuer_account_id) REFERENCES auth.users(id)','false'),
    ('public.trip_directed_invite_targets','approved_by','FOREIGN KEY (approved_by) REFERENCES auth.users(id)','false'),
    ('public.trip_member_claim_receipts','actor_account_id','FOREIGN KEY (actor_account_id) REFERENCES auth.users(id)','false'),
    ('public.journey_invites','created_by','FOREIGN KEY (created_by) REFERENCES public.profiles(id) ON DELETE SET NULL','false')
  ) AS pins(relation_name,field_name,definition,mandatory)
  LOOP
    IF NOT EXISTS (
      SELECT FROM pg_constraint c JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=ANY(c.conkey)
      WHERE c.conrelid=to_regclass(pin.relation_name) AND a.attname=pin.field_name
        AND a.attnotnull=pin.mandatory::boolean AND NOT a.attisdropped
        AND c.contype='f' AND c.convalidated AND pg_get_constraintdef(c.oid)=pin.definition
    ) THEN RAISE EXCEPTION 'ACCOUNT_DELETION_OWNER_INVITE_FOREIGN_KEY: %',pin.field_name USING ERRCODE='55000'; END IF;
  END LOOP;
END;
$identity_fk$;
COMMIT;

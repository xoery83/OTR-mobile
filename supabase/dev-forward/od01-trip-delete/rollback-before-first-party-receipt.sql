BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';

-- After any OD01 receipt exists, roll back the service/runtime gate only.
-- The terminal state, access fences, and original evidence are durable.
LOCK TABLE public.trip_metadata_update_receipts IN ACCESS EXCLUSIVE MODE;
DO $rollback$
BEGIN
  IF EXISTS(SELECT 1 FROM public.trip_metadata_update_receipts WHERE first_party_delete) THEN
    RAISE EXCEPTION 'OD01_RECEIPT_EXISTS_RUNTIME_ROLLBACK_ONLY';
  END IF;
END
$rollback$;

CREATE OR REPLACE FUNCTION public.trip_directed_invite_legacy_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$BEGIN
 IF EXISTS(SELECT 1 FROM public.trip_directed_invite_targets WHERE invite_id=old.id) THEN
  IF tg_op='DELETE' THEN RAISE EXCEPTION 'DIRECTED_INVITE_HISTORY_PROTECTED' USING ERRCODE='42501';END IF;
  IF session_user<>'otr_trip_core_v2_gateway' OR new.is_active IS DISTINCT FROM false
   OR (to_jsonb(new)-ARRAY['used_count','is_active']) IS DISTINCT FROM (to_jsonb(old)-ARRAY['used_count','is_active'])
   OR new.used_count IS NULL OR new.used_count<old.used_count OR new.used_count>old.used_count+1 OR new.used_count>1
   THEN RAISE EXCEPTION 'DIRECTED_INVITE_LEGACY_MUTATION_DENIED' USING ERRCODE='42501';END IF;
 END IF;
 IF EXISTS(SELECT 1 FROM public.trip_claim_general_invite_purposes WHERE invite_id=old.id) THEN
  IF tg_op='DELETE' THEN RAISE EXCEPTION 'GENERAL_INVITE_HISTORY_PROTECTED' USING ERRCODE='42501'; END IF;
  IF session_user='otr_trip_core_v2_gateway' AND old.is_active IS TRUE AND new.is_active IS FALSE
   AND (to_jsonb(new)-'is_active') IS NOT DISTINCT FROM (to_jsonb(old)-'is_active')
   AND EXISTS(SELECT 1 FROM public.trip_member_claim_receipts c
    WHERE c.invite_id=old.id AND c.trip_id=old.trip_id AND c.receipt_version=3
     AND c.outcome IN ('GENERAL_INVITE_CLOSED','GENERAL_INVITE_ROTATED') AND c.xmin=pg_current_xact_id()::xid)
  THEN RETURN new; END IF;
  IF session_user<>'otr_trip_core_v2_gateway' OR old.is_active IS DISTINCT FROM true
   OR (to_jsonb(new)-ARRAY['used_count','is_active']) IS DISTINCT FROM (to_jsonb(old)-ARRAY['used_count','is_active'])
   OR new.used_count IS DISTINCT FROM old.used_count+1
   OR (old.max_uses IS NOT NULL AND old.used_count>=old.max_uses)
   OR new.is_active IS DISTINCT FROM (old.max_uses IS NULL OR new.used_count<old.max_uses)
  THEN RAISE EXCEPTION 'GENERAL_INVITE_LEGACY_MUTATION_DENIED' USING ERRCODE='42501'; END IF;
 END IF;
 RETURN CASE WHEN tg_op='DELETE' THEN old ELSE new END;
END$function$;

CREATE OR REPLACE FUNCTION public.is_trip_creator(target_trip_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1
    from public.trips t
    where t.id = target_trip_id
      and t.created_by = auth.uid()
  );
$function$;

CREATE OR REPLACE FUNCTION public.is_trip_member(target_trip_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1
    from public.trip_members tm
    where tm.trip_id = target_trip_id
      and tm.user_id = auth.uid()
  );
$function$;

CREATE OR REPLACE FUNCTION public.is_trip_member_or_creator(target_trip_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1
    from public.trip_members tm
    where tm.trip_id = target_trip_id
      and tm.user_id = auth.uid()
  )
  or exists (
    select 1
    from public.trips t
    where t.id = target_trip_id
      and t.created_by = auth.uid()
  );
$function$;

CREATE OR REPLACE FUNCTION public.is_trip_owner_or_admin(target_trip_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1
    from public.trip_members tm
    where tm.trip_id = target_trip_id
      and tm.user_id = auth.uid()
      and tm.role in ('owner', 'admin')
  )
  or exists (
    select 1
    from public.trips t
    where t.id = target_trip_id
      and t.created_by = auth.uid()
  );
$function$;

DROP POLICY od01_trips_deleted_hidden ON public.trips;
DROP TRIGGER od01_trip_denial_retained ON public.journey_removed_users;
DROP TRIGGER od01_trip_invite_open ON public.journey_invites;
DROP TRIGGER od01_trip_person_membership ON public.journey_members;
DROP TRIGGER od01_trip_legacy_membership ON public.trip_members;
DROP TRIGGER od01_trip_terminal ON public.trips;
DROP FUNCTION public.trip_first_party_delete_fence(),
  public.trip_first_party_delete_command(uuid,uuid,uuid,jsonb),
  public.trip_first_party_delete_result(uuid,uuid,uuid),public.trip_first_party_delete_base(uuid,uuid),
  public.trip_first_party_delete_graph(uuid,uuid),public.trip_first_party_delete_account(uuid);
ALTER TABLE public.trip_metadata_update_receipts DROP COLUMN first_party_delete;
COMMIT;

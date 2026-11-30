-- Forward source candidate for the installed Claim and general-origin schema.
-- Transactional, exact-anchor changes to existing SECURITY DEFINER functions. No policy row changes.
-- Included by tripClaimGeneralInstall.psql in one transaction.
DO $patch$
DECLARE delta record; routine_id regprocedure; definition text;
BEGIN
  IF to_regclass('public.trip_claim_origin_bindings') IS NULL
     OR to_regclass('public.trip_claim_general_invite_purposes') IS NULL
     OR to_regprocedure('public.trip_claim_origin_verify(uuid,uuid,uuid,uuid,text)') IS NULL
     OR to_regprocedure('public.trip_claim_general_bound_origin(uuid,uuid,uuid,uuid,uuid)') IS NULL
     OR to_regprocedure('public.trip_claim_general_invite_recover(uuid,uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION 'CLAIM_GENERAL_SCHEMA_REQUIRED';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger t WHERE t.tgrelid='public.journey_invites'::regclass
      AND t.tgfoid=to_regprocedure('public.trip_directed_invite_legacy_guard()')
      AND t.tgname='directed_invite_legacy_guard' AND t.tgenabled IN ('O','A')
  ) THEN RAISE EXCEPTION 'CLAIM_INVITE_LEGACY_GUARD_REQUIRED'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid='public.journey_invites'::regclass AND relrowsecurity)
     OR to_regprocedure('public.is_trip_owner_or_admin(uuid)') IS NULL
  THEN RAISE EXCEPTION 'CLAIM_INVITE_LEGACY_READ_POLICY_REQUIRED'; END IF;
  FOR delta IN
    SELECT * FROM (VALUES
      ('public.trip_claim_resolution_state(text,uuid,uuid,jsonb)',
       $before$     JOIN public.trip_directed_invite_targets d ON d.invite_id=q.invite_id AND d.trip_id=q.trip_id
      AND d.target_account_id=q.claimant_account_id AND d.person_id=q.original_person_id
     WHERE q.request_id=request_key AND q.trip_id=trip
      AND (q.claimant_account_id=actor OR public.trip_claim_resolution_resolver(actor,trip))$before$,
       $after$     WHERE q.request_id=request_key AND q.trip_id=trip
      AND (q.claimant_account_id=actor OR public.trip_claim_resolution_resolver(actor,trip))
      AND (EXISTS(SELECT 1 FROM public.trip_directed_invite_targets d
        WHERE d.invite_id=q.invite_id AND d.trip_id=q.trip_id
         AND d.target_account_id=q.claimant_account_id AND d.person_id=q.original_person_id)
       OR EXISTS(SELECT 1 FROM public.trip_claim_origin_bindings b
        WHERE b.request_id=q.request_id AND b.invite_id=q.invite_id AND b.trip_id=q.trip_id
         AND b.claimant_account_id=q.claimant_account_id
         AND b.source_fingerprint=q.body->>'sourceFingerprint'
         AND b.expires_at=(q.body->'snapshot'->>'expiresAt')::timestamptz))$after$, 1),
      ('public.trip_claim_resolution_state(text,uuid,uuid,jsonb)',
       $before$CASE WHEN standing_policy THEN 'directedOrigin' ELSE 'origin' END$before$,
       $after$'origin'$after$, 1),
      ('public.trip_claim_resolution_state(text,uuid,uuid,jsonb)',
       $before$origin_fact:=public.trip_claim_resolution_state('directedOrigin',r.claimant_account_id,trip,
      jsonb_build_object('inviteId',r.invite_id,'requestedPersonId',r.original_person_id));$before$,
       $after$origin_fact:=public.trip_claim_resolution_state('origin',r.claimant_account_id,trip,
      jsonb_build_object('requestId',r.request_id,'inviteId',r.invite_id,'requestedPersonId',r.original_person_id));$after$, 1),
      ('public.trip_claim_resolution_state(text,uuid,uuid,jsonb)',
       $before$'standingDirected'$before$,
       $after$'standingClaim'$after$, 3),
      ('public.trip_claim_resolution_finalize(uuid,uuid,text)',
       $before$CASE WHEN standing_directed THEN 'directedOrigin' ELSE 'origin' END$before$,
       $after$'origin'$after$, 1),
      ('public.trip_claim_resolution_finalize(uuid,uuid,text)',
       $before$standing_directed$before$,
       $after$standing_claim$after$, 4),
      ('public.trip_claim_resolution_finalize(uuid,uuid,text)',
       $before$"standingDirected"$before$,
       $after$"standingClaim"$after$, 1),
      ('public.trip_claim_resolution_person_allowed(uuid,uuid,uuid,jsonb)',
       $before$'standingDirected'$before$,
       $after$'standingClaim'$after$, 1),
      ('public.trip_claim_resolution_read_state_allowed(uuid)',
       $before$'standingDirected'$before$,
       $after$'standingClaim'$after$, 1),
      ('public.trip_claim_general_invite_issue(uuid,uuid,uuid,timestamptz,integer)',
       $before$p.singleton AND p.enabled AND p.general_origin_enabled AND p.trip_id=trip AND actor=ANY(p.actors)
 AND clock_timestamp()>=p.opens_at AND clock_timestamp()<p.closes_at$before$,
       $after$p.singleton AND p.enabled
 AND p.trip_id IS NULL AND cardinality(p.actors)=0 AND p.opens_at IS NULL AND p.closes_at IS NULL
 AND NOT p.provisional_read_enabled FOR SHARE$after$, 1),
      ('public.trip_claim_general_invite_delivery(uuid,uuid,uuid)',
       $before$p.singleton AND p.enabled AND p.general_origin_enabled AND p.trip_id=trip AND actor=ANY(p.actors)
 AND clock_timestamp()>=p.opens_at AND clock_timestamp()<p.closes_at$before$,
       $after$p.singleton AND p.enabled
 AND p.trip_id IS NULL AND cardinality(p.actors)=0 AND p.opens_at IS NULL AND p.closes_at IS NULL
 AND NOT p.provisional_read_enabled FOR SHARE$after$, 1),
      ('public.trip_claim_general_origin_fact(uuid,uuid,uuid)',
       $before$p.singleton AND p.enabled AND p.general_origin_enabled AND p.trip_id=trip AND actor=ANY(p.actors)
 AND clock_timestamp()>=p.opens_at AND clock_timestamp()<p.closes_at$before$,
       $after$p.singleton AND p.enabled
 AND p.trip_id IS NULL AND cardinality(p.actors)=0 AND p.opens_at IS NULL AND p.closes_at IS NULL
 AND NOT p.provisional_read_enabled FOR SHARE$after$, 1),
      ('public.trip_claim_general_invite_issue(uuid,uuid,uuid,timestamptz,integer)',
       $before$ OR NOT EXISTS(SELECT 1 FROM public.trip_create_receipts t WHERE t.trip_id=trip AND t.request_payload->'formatVersion'='2'::jsonb)$before$,
       $after$$after$, 1),
      ('public.accept_journey_invite(text)',
       $before$where ji.token = invite_token
    and ji.is_active = true
  limit 1;$before$,
       $after$where ji.token = invite_token
    and ji.is_active = true
    and not exists (select 1 from public.trip_claim_general_invite_purposes p where p.invite_id = ji.id)
  limit 1;$after$, 1),
      ('public.trip_directed_invite_legacy_guard()',
       $before$ RETURN CASE WHEN tg_op='DELETE' THEN old ELSE new END;$before$,
       $after$ IF EXISTS(SELECT 1 FROM public.trip_claim_general_invite_purposes WHERE invite_id=old.id) THEN
  IF tg_op='DELETE' THEN RAISE EXCEPTION 'GENERAL_INVITE_HISTORY_PROTECTED' USING ERRCODE='42501'; END IF;
  IF session_user<>'otr_trip_core_v2_gateway' OR old.is_active IS DISTINCT FROM true
   OR (to_jsonb(new)-ARRAY['used_count','is_active']) IS DISTINCT FROM (to_jsonb(old)-ARRAY['used_count','is_active'])
   OR new.used_count IS DISTINCT FROM old.used_count+1
   OR (old.max_uses IS NOT NULL AND old.used_count>=old.max_uses)
   OR new.is_active IS DISTINCT FROM (old.max_uses IS NULL OR new.used_count<old.max_uses)
  THEN RAISE EXCEPTION 'GENERAL_INVITE_LEGACY_MUTATION_DENIED' USING ERRCODE='42501'; END IF;
 END IF;
 RETURN CASE WHEN tg_op='DELETE' THEN old ELSE new END;$after$, 1)
    ) AS changes(signature, previous, next, occurrences)
  LOOP
    routine_id:=to_regprocedure(delta.signature);
    IF routine_id IS NULL OR NOT EXISTS (
      SELECT 1 FROM pg_proc p WHERE p.oid=routine_id AND p.prosecdef
        AND p.proowner='postgres'::regrole
        AND p.proconfig @> ARRAY[CASE WHEN delta.signature='public.accept_journey_invite(text)'
          THEN 'search_path=public' ELSE 'search_path=pg_catalog' END]
    ) THEN RAISE EXCEPTION 'CLAIM_GENERAL_ROUTINE_PREIMAGE: %', delta.signature; END IF;
    definition:=pg_get_functiondef(routine_id);
    IF length(definition)-length(replace(definition,delta.previous,'')) <>
       delta.occurrences*length(delta.previous) THEN
      RAISE EXCEPTION 'CLAIM_GENERAL_ROUTINE_PREIMAGE: %', delta.signature;
    END IF;
    EXECUTE replace(definition,delta.previous,delta.next);
  END LOOP;
END $patch$;

-- Legacy managers retain their ordinary SELECT policy, with purpose-bound bearers excluded.
CREATE FUNCTION public.trip_legacy_invite_visible(invite_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS (
  SELECT 1 FROM public.journey_invites i WHERE i.id=$1
    AND public.is_trip_owner_or_admin(i.trip_id)
    AND NOT EXISTS (SELECT 1 FROM public.trip_claim_general_invite_purposes p WHERE p.invite_id=i.id)
 );
$$;
REVOKE ALL ON FUNCTION public.trip_legacy_invite_visible(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.trip_legacy_invite_visible(uuid) TO authenticated;
CREATE POLICY claim_purpose_invite_legacy_read ON public.journey_invites
 AS RESTRICTIVE FOR SELECT TO authenticated
 USING (public.trip_legacy_invite_visible(id));

-- The existing gateway receives only the normal already-authenticated route entry points.
GRANT EXECUTE ON FUNCTION
  public.trip_claim_general_invite_issue(uuid,uuid,uuid,timestamptz,integer),
  public.trip_claim_general_invite_recover(uuid,uuid,uuid),
  public.trip_claim_general_invite_delivery(uuid,uuid,uuid),
  public.trip_claim_origin_verify(uuid,uuid,uuid,uuid,text)
TO otr_trip_core_v2_gateway;

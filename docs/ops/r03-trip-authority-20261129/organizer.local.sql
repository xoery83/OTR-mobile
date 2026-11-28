-- Disposable fixture only. The protected release must pin current function preimages.
BEGIN;
DO $$ BEGIN
 IF current_setting('otr.r03.local_fixture', true) IS DISTINCT FROM 'DISPOSABLE'
 THEN RAISE EXCEPTION 'R03_DISPOSABLE_FIXTURE_REQUIRED'; END IF;
END $$;

ALTER TABLE public.journey_members ADD COLUMN organizer_account_id uuid
 CHECK (organizer_account_id IS NULL OR
   (role='group_member' AND status='linked' AND user_id IS NOT NULL AND organizer_account_id=user_id));
ALTER TABLE public.trip_core_activation_gate ADD COLUMN organizer_enabled boolean NOT NULL DEFAULT false;

-- Shared by existing owning readers and writers; no external EXEC.
CREATE FUNCTION public.trip_core_membership_management_role(actor uuid, trip uuid)
RETURNS text LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT CASE
  WHEN count(*)=1 AND bool_and(m.role='owner')
   AND (SELECT count(*) FROM public.journey_members o
        WHERE o.trip_id=trip AND o.status='linked' AND o.role='owner')=1 THEN 'owner'
  WHEN count(*)=1 AND bool_and(m.role='group_member' AND m.organizer_account_id=actor)
   THEN 'organizer'
 END
 FROM public.journey_members m JOIN auth.users u ON u.id=m.user_id
 WHERE m.trip_id=trip AND m.user_id=actor AND m.status='linked'
  AND u.is_anonymous IS FALSE AND u.deleted_at IS NULL
  AND (u.banned_until IS NULL OR u.banned_until<=statement_timestamp())
  AND NOT EXISTS(SELECT 1 FROM public.journey_removed_users d WHERE d.trip_id=trip AND d.user_id=actor);
$$;
REVOKE ALL ON FUNCTION public.trip_core_membership_management_role(uuid,uuid) FROM PUBLIC;

CREATE FUNCTION public.trip_core_organizer_scope_allowed(actor uuid, trip uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE g public.trip_core_activation_gate;
BEGIN
 IF current_user<>'postgres' OR session_user<>'otr_trip_core_v2_gateway' THEN RETURN false; END IF;
 SELECT * INTO g FROM public.trip_core_activation_gate WHERE singleton FOR SHARE;
 RETURN coalesce(g.organizer_enabled AND g.scope_actor_account_id=actor AND g.scope_trip_id=trip
   AND clock_timestamp()>=g.scope_started_at AND clock_timestamp()<g.scope_expires_at,false);
END $$;
REVOKE ALL ON FUNCTION public.trip_core_organizer_scope_allowed(uuid,uuid) FROM PUBLIC;

CREATE FUNCTION public.trip_core_organizer_binding_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE p jsonb;
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.organizer_account_id IS NULL THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'ORGANIZER_BINDING_FORBIDDEN' USING ERRCODE='42501';
 END IF;
 IF ROW(OLD.id,OLD.trip_id,OLD.user_id,OLD.status,OLD.role,OLD.linked_at)
      IS DISTINCT FROM ROW(NEW.id,NEW.trip_id,NEW.user_id,NEW.status,NEW.role,NEW.linked_at) THEN
  NEW.organizer_account_id:=NULL;
  RETURN NEW;
 END IF;
 IF NEW.organizer_account_id IS NOT DISTINCT FROM OLD.organizer_account_id THEN RETURN NEW; END IF;
 IF current_user<>'postgres' OR session_user<>'otr_trip_core_v2_gateway' THEN
  RAISE EXCEPTION 'ORGANIZER_BINDING_FORBIDDEN' USING ERRCODE='42501';
 END IF;
 p:=nullif(current_setting('otr.core.member_revoke_proof',true),'')::jsonb;
 IF p->>'stage' IS DISTINCT FROM 'ORGANIZER'
    OR p->>'person' IS DISTINCT FROM OLD.id::text OR p->>'trip' IS DISTINCT FROM OLD.trip_id::text
    OR p->>'target' IS DISTINCT FROM OLD.user_id::text
    OR p->>'organizer' IS DISTINCT FROM (NEW.organizer_account_id IS NOT NULL)::text
    OR public.trip_core_organizer_scope_allowed((p->>'actor')::uuid,OLD.trip_id) IS NOT TRUE
    OR public.trip_core_membership_management_role((p->>'actor')::uuid,OLD.trip_id) IS DISTINCT FROM 'owner'
 THEN RAISE EXCEPTION 'ORGANIZER_BINDING_FORBIDDEN' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.trip_core_organizer_binding_guard() FROM PUBLIC;
CREATE TRIGGER core_organizer_binding BEFORE INSERT OR UPDATE ON public.journey_members
 FOR EACH ROW EXECUTE FUNCTION public.trip_core_organizer_binding_guard();

-- Keep the existing transaction, role, guards, access revisions and receipt namespace.
DO $r03$
DECLARE
 signature text; anchor text; delta text; body text;
BEGIN
 FOR signature,anchor,delta IN SELECT * FROM (VALUES
 ('trip_core_lock_actor_scope(uuid,uuid)',
  $a$self_id uuid;known$a$,
  $b$self_id uuid;management_role text;known$b$),
 ('trip_core_lock_actor_scope(uuid,uuid)',
  $a$ select user_id into member from public.trip_members where trip_id=trip and user_id=actor for share;$a$,
  $b$ if exists(select 1 from public.journey_removed_users where trip_id=trip and user_id=actor) then
  return jsonb_build_object('accountId',actor,'tripId',trip,'active',false,'canManageShared',false,'personId',null,'personIds','[]'::jsonb);
 end if;
 select user_id into member from public.trip_members where trip_id=trip and user_id=actor for share;$b$),
 ('trip_core_lock_actor_scope(uuid,uuid)',
  $a$return jsonb_build_object('accountId',actor,'tripId',trip,'active',coalesce(is_active,false),'canManageShared',coalesce(owner=actor,false),$a$,
  $b$management_role:=public.trip_core_membership_management_role(actor,trip);
 return jsonb_build_object('accountId',actor,'tripId',trip,'active',coalesce(is_active,false),
  'canManageShared',coalesce(management_role='owner',false),
  'delegatedOrganizer',coalesce(management_role='organizer',false),$b$),
 ('trip_core_read_roster(uuid,uuid)',
  $a$display_name AS "displayName",role,$a$,
  $b$display_name AS "displayName",
    CASE
     WHEN role='owner' THEN public.trip_core_membership_management_role(user_id,trip)
     WHEN organizer_account_id IS NOT NULL THEN coalesce(public.trip_core_membership_management_role(user_id,trip),role)
     ELSE role
    END AS role,$b$),
 ('trip_core_member_write_allowed(text,text,jsonb,jsonb)',
  $a$IF public.trip_core_member_scope_allowed(a,t) IS NOT TRUE$a$,
  $b$IF (CASE WHEN p ? 'organizer' THEN public.trip_core_organizer_scope_allowed(a,t)
       ELSE public.trip_core_member_scope_allowed(a,t) END) IS NOT TRUE$b$),
 ('trip_core_member_write_allowed(text,text,jsonb,jsonb)',
  $a$RETURN EXISTS(SELECT 1 FROM public.journey_removed_users WHERE trip_id=t AND user_id=(p->>'target')::uuid)$a$,
  $b$RETURN (CASE WHEN p ? 'organizer' THEN EXISTS(
    SELECT 1 FROM public.journey_members m WHERE m.id=(p->>'person')::uuid AND m.trip_id=t
     AND m.user_id=(p->>'target')::uuid AND m.status='linked' AND m.role='group_member'
     AND (m.organizer_account_id IS NOT NULL)::text=p->>'organizer')
    ELSE EXISTS(SELECT 1 FROM public.journey_removed_users WHERE trip_id=t AND user_id=(p->>'target')::uuid) END)$b$),
 ('trip_core_member_write_allowed(text,text,jsonb,jsonb)',
  $a$p->>'stage'='STATE'$a$,
  $b$p->>'stage'=(CASE WHEN p ? 'organizer' THEN 'ORGANIZER' ELSE 'STATE' END)$b$),
 ('trip_core_member_write_allowed(text,text,jsonb,jsonb)',
  $a$AND n#>>'{body,command}'='REVOKE_LINKED_MEMBER_ACCESS'$a$,
  $b$AND n#>>'{body,command}'=(CASE WHEN p ? 'organizer' THEN 'SET_TRIP_ORGANIZER' ELSE 'REVOKE_LINKED_MEMBER_ACCESS' END)$b$),
 ('trip_core_member_access(uuid,uuid,text,jsonb)',
  $a$DECLARE q jsonb; raw text; digest text;$a$,
  $b$DECLARE q jsonb; raw text; digest text; organizer_command boolean; organizer_enabled boolean;$b$),
 ('trip_core_member_access(uuid,uuid,text,jsonb)',
  $a$AND body->>'command'='REVOKE_LINKED_MEMBER_ACCESS';$a$,
  $b$AND body->>'command' IN ('REVOKE_LINKED_MEMBER_ACCESS','SET_TRIP_ORGANIZER');$b$),
 ('trip_core_member_access(uuid,uuid,text,jsonb)',
  $a$q:=payload->'command';raw:=payload->>'canonicalIntent';digest:=payload->>'intentSha256';$a$,
  $b$q:=payload->'command';raw:=payload->>'canonicalIntent';digest:=payload->>'intentSha256';
 organizer_command:=q->>'command' IS NOT DISTINCT FROM 'SET_TRIP_ORGANIZER';$b$),
 ('trip_core_member_access(uuid,uuid,text,jsonb)',
  $a$q->>'command' IS DISTINCT FROM 'REVOKE_LINKED_MEMBER_ACCESS'$a$,
  $b$(NOT organizer_command AND q->>'command' IS DISTINCT FROM 'REVOKE_LINKED_MEMBER_ACCESS')$b$),
 ('trip_core_member_access(uuid,uuid,text,jsonb)',
  $a$OR public.trip_event_keys(q->'payload',ARRAY['personId','targetAccountId','coreEpoch']) IS NOT TRUE$a$,
  $b$OR public.trip_event_keys(q->'payload',CASE WHEN organizer_command
    THEN ARRAY['personId','targetAccountId','coreEpoch','enabled']
    ELSE ARRAY['personId','targetAccountId','coreEpoch'] END) IS NOT TRUE
 OR (organizer_command AND jsonb_typeof(q#>'{payload,enabled}') IS DISTINCT FROM 'boolean')$b$),
 ('trip_core_member_access(uuid,uuid,text,jsonb)',
  $a$prior.body->>'command'<>'REVOKE_LINKED_MEMBER_ACCESS'$a$,
  $b$prior.body->>'command' IS DISTINCT FROM q->>'command'$b$),
 ('trip_core_member_access(uuid,uuid,text,jsonb)',
  $a$IF public.trip_core_member_scope_allowed(actor,trip) IS NOT TRUE$a$,
  $b$IF (CASE WHEN organizer_command THEN public.trip_core_organizer_scope_allowed(actor,trip)
          ELSE public.trip_core_member_scope_allowed(actor,trip) END) IS NOT TRUE$b$),
 ('trip_core_member_access(uuid,uuid,text,jsonb)',
  $a$OR target_person.role='owner' OR target_account=actor OR person=owner_person$a$,
  $b$OR target_person.role='owner' OR target_account=actor OR person=owner_person
 OR (organizer_command AND (target_person.role<>'group_member'
     OR EXISTS(SELECT 1 FROM public.journey_removed_users WHERE trip_id=trip AND user_id=target_account)
     OR NOT EXISTS(SELECT 1 FROM auth.users WHERE id=target_account AND is_anonymous IS FALSE
         AND deleted_at IS NULL AND (banned_until IS NULL OR banned_until<=clock_timestamp()) FOR SHARE)))$b$),
 ('trip_core_member_access(uuid,uuid,text,jsonb)',
  $a$ELSIF NOT EXISTS(SELECT 1 FROM public.journey_removed_users WHERE trip_id=trip AND user_id=target_account) THEN$a$,
  $b$ELSIF organizer_command THEN
  organizer_enabled:=(q#>>'{payload,enabled}')::boolean;
  IF organizer_enabled IS DISTINCT FROM (target_person.organizer_account_id IS NOT NULL) THEN
   IF current_state.revision>=9007199254740991 OR current_state.access_revision>=9007199254740991
   THEN RAISE EXCEPTION 'REVISION_OVERFLOW'; END IF;
   proof:=jsonb_build_object('actor',actor,'trip',trip,'target',target_account,'person',person,
    'organizer',organizer_enabled,'stage','ORGANIZER','before',
     jsonb_build_object('epoch',current_state.epoch,'revision',current_state.revision,'accessRevision',current_state.access_revision));
   PERFORM set_config('otr.core.member_revoke_proof',proof::text,true);
   UPDATE public.journey_members SET organizer_account_id=CASE WHEN organizer_enabled THEN target_account END
    WHERE id=person AND trip_id=trip;
   -- The existing Person read-invalidation trigger owns this one revision advance.
   SELECT * INTO STRICT after_state FROM public.trip_core_read_state WHERE trip_id=trip;
   IF after_state.epoch IS DISTINCT FROM current_state.epoch
      OR after_state.revision IS DISTINCT FROM current_state.revision+1
      OR after_state.access_revision IS DISTINCT FROM current_state.access_revision+1
   THEN RAISE EXCEPTION 'ORGANIZER_READ_INVALIDATION_MISMATCH'; END IF;
   outcome:='APPLIED';
  END IF;
 ELSIF NOT EXISTS(SELECT 1 FROM public.journey_removed_users WHERE trip_id=trip AND user_id=target_account) THEN$b$),
 ('trip_core_member_access(uuid,uuid,text,jsonb)',
  $a$'command','REVOKE_LINKED_MEMBER_ACCESS','intentSha256',digest$a$,
  $b$'command',q->>'command','intentSha256',digest$b$),
 ('trip_core_member_access(uuid,uuid,text,jsonb)',
  $a$proof:=jsonb_build_object('actor',actor,'trip',trip,'target',target_account,'stage','RECEIPT','receipt',row_json);$a$,
  $b$proof:=jsonb_build_object('actor',actor,'trip',trip,'target',target_account,'stage','RECEIPT','receipt',row_json);
 IF organizer_command THEN proof:=proof||jsonb_build_object('organizer',true); END IF;$b$)
 ) v(signature,anchor,delta) LOOP
  body:=pg_get_functiondef(('public.'||signature)::regprocedure);
  IF length(body)-length(replace(body,anchor,''))<>length(anchor)
  THEN RAISE EXCEPTION 'R03_PREIMAGE_CHANGED: %',signature; END IF;
  EXECUTE replace(body,anchor,delta);
 END LOOP;
END
$r03$;
COMMIT;

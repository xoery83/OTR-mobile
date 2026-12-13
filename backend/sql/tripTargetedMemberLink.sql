-- Protected candidate. Install only with the qualified standing directed Claim functions.
BEGIN;
SET LOCAL search_path=pg_catalog;
DO $install$
BEGIN
  IF current_user<>'postgres' OR current_setting('otr.auth.targeted_member_link_install',true)
       IS DISTINCT FROM 'REVIEWED_TARGETED_MEMBER_LINK_V1'
    OR NOT EXISTS (
      SELECT FROM pg_proc p WHERE p.oid=to_regprocedure('public.trip_claim_resolution_finalize(uuid,uuid,text)')
        AND p.prosecdef AND p.proowner='postgres'::regrole
        AND strpos(p.prosrc,'CLAIM_DIRECTED_ACCOUNT_ORIGIN_REQUIRED')>0
    ) OR NOT EXISTS (
      SELECT FROM pg_attribute a WHERE a.attrelid=to_regclass('public.trip_directed_invite_targets')
        AND a.attname='accept_directed_account' AND NOT a.attisdropped AND a.attnotnull
    )
  THEN RAISE EXCEPTION 'MEMBER_LINK_INSTALL_PRECONDITION'; END IF;
END
$install$;

CREATE TABLE public.trip_targeted_member_links (
  invite_id uuid PRIMARY KEY REFERENCES public.journey_invites(id),
  trip_id uuid NOT NULL REFERENCES public.trips(id),
  person_id uuid NOT NULL REFERENCES public.journey_members(id),
  issuer_account_id uuid NOT NULL REFERENCES auth.users(id),
  issue_operation_id uuid NOT NULL UNIQUE REFERENCES public.trip_member_claim_receipts(operation_id),
  token_digest bytea NOT NULL CHECK (octet_length(token_digest)=32),
  delivery_token text CHECK (delivery_token ~ '^[a-f0-9]{64}$'),
  expires_at timestamptz NOT NULL CHECK (isfinite(expires_at)),
  status text NOT NULL CHECK (status IN ('OPEN','CLOSED','CLAIMED')),
  CHECK ((status='OPEN')=(delivery_token IS NOT NULL))
);
CREATE UNIQUE INDEX trip_targeted_member_link_open
  ON public.trip_targeted_member_links(trip_id,person_id) WHERE status='OPEN';
ALTER TABLE public.trip_targeted_member_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.trip_targeted_member_links FROM PUBLIC,anon,authenticated,service_role,otr_trip_core_v2_gateway;

CREATE FUNCTION public.trip_targeted_member_link_account_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF EXISTS (
    SELECT FROM public.trip_targeted_member_links l
    WHERE l.trip_id=NEW.trip_id AND l.person_id=NEW.person_id AND l.invite_id<>NEW.invite_id
      AND l.status='OPEN' AND l.expires_at>clock_timestamp()
  ) THEN RAISE EXCEPTION 'MEMBER_LINK_ALREADY_OPEN' USING ERRCODE='23505'; END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION public.trip_targeted_member_link_account_guard()
  FROM PUBLIC,anon,authenticated,service_role,otr_trip_core_v2_gateway;
CREATE TRIGGER targeted_member_link_account_guard BEFORE INSERT ON public.trip_directed_invite_targets
FOR EACH ROW EXECUTE FUNCTION public.trip_targeted_member_link_account_guard();

-- A prepared target must never be visible outside the transaction that consumed it.
CREATE FUNCTION public.trip_targeted_member_link_commit_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF EXISTS (SELECT FROM public.trip_targeted_member_links l WHERE l.invite_id=NEW.invite_id AND l.status<>'CLAIMED')
  THEN RAISE EXCEPTION 'MEMBER_LINK_NOT_CONSUMED' USING ERRCODE='23514'; END IF;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION public.trip_targeted_member_link_commit_guard()
  FROM PUBLIC,anon,authenticated,service_role,otr_trip_core_v2_gateway;
CREATE CONSTRAINT TRIGGER targeted_member_link_commit_guard AFTER INSERT ON public.trip_directed_invite_targets
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.trip_targeted_member_link_commit_guard();

CREATE FUNCTION public.trip_targeted_member_link_invite_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF EXISTS (SELECT FROM public.trip_targeted_member_links l WHERE l.invite_id=OLD.id)
    AND (NEW.is_active IS DISTINCT FROM false OR NEW.id IS DISTINCT FROM OLD.id
      OR NEW.trip_id IS DISTINCT FROM OLD.trip_id OR NEW.created_by IS DISTINCT FROM OLD.created_by
      OR NEW.expires_at IS DISTINCT FROM OLD.expires_at OR NEW.max_uses IS DISTINCT FROM 1
      OR NEW.token IS DISTINCT FROM OLD.token OR NEW.role IS DISTINCT FROM OLD.role)
  THEN RAISE EXCEPTION 'MEMBER_LINK_LEGACY_INVITE_IMMUTABLE' USING ERRCODE='42501'; END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION public.trip_targeted_member_link_invite_guard()
  FROM PUBLIC,anon,authenticated,service_role,otr_trip_core_v2_gateway;
CREATE TRIGGER targeted_member_link_invite_guard BEFORE UPDATE ON public.journey_invites
FOR EACH ROW EXECUTE FUNCTION public.trip_targeted_member_link_invite_guard();

CREATE FUNCTION public.trip_targeted_member_link(method text, actor uuid, trip uuid, payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
#variable_conflict use_variable
DECLARE
  link public.trip_targeted_member_links;
  person public.journey_members;
  invitation public.journey_invites;
  operation uuid := (payload->>'operationId')::uuid;
  member uuid := (payload->>'personId')::uuid;
  identifier uuid := (payload->>'inviteId')::uuid;
  predecessor uuid := (payload->>'replaceInviteId')::uuid;
  token text := payload->>'token';
  requested_at timestamptz;
  prior public.trip_member_claim_receipts;
  digest text;
  search_term text;
BEGIN
  IF session_user<>'otr_trip_core_v2_gateway' OR actor IS NULL OR trip IS NULL
     OR jsonb_typeof(payload) IS DISTINCT FROM 'object' OR octet_length(payload::text)>1024
  THEN RAISE EXCEPTION 'MEMBER_LINK_SCOPE_REQUIRED' USING ERRCODE='42501'; END IF;
  IF method='search' THEN
    IF NOT EXISTS (SELECT FROM auth.users WHERE id=actor AND NOT is_anonymous AND deleted_at IS NULL
          AND (banned_until IS NULL OR banned_until<=clock_timestamp()))
      OR NOT public.trip_claim_resolution_resolver(actor,trip)
      OR EXISTS (SELECT FROM public.journey_removed_users x WHERE x.trip_id=trip AND x.user_id=actor)
    THEN RETURN NULL; END IF;
    search_term := lower(regexp_replace(btrim(normalize(payload->>'query',NFKC)), '[[:space:]]+', ' ', 'g'));
    IF search_term IS NULL OR search_term='' OR char_length(search_term)>120 THEN RETURN '[]'::jsonb; END IF;
    RETURN (WITH visible_labels AS (
      SELECT other.user_id,lower(regexp_replace(btrim(normalize(other.display_name,NFKC)), '[[:space:]]+', ' ', 'g')) AS label
      FROM public.journey_members mine
      JOIN public.journey_members other ON other.trip_id=mine.trip_id
      JOIN auth.users u ON u.id=other.user_id
      WHERE mine.user_id=actor AND mine.status='linked' AND other.status='linked' AND other.user_id<>actor
        AND u.is_anonymous IS FALSE AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until<=clock_timestamp())
        AND NOT EXISTS (SELECT FROM public.journey_removed_users r WHERE r.trip_id=mine.trip_id AND r.user_id IN (actor,other.user_id))
        AND NOT EXISTS (SELECT FROM public.journey_removed_users r WHERE r.trip_id=trip AND r.user_id=other.user_id)
        AND NOT EXISTS (SELECT FROM public.journey_members m WHERE m.trip_id=trip AND m.user_id=other.user_id AND m.status='linked')
    ), matches AS (
      SELECT user_id,min(CASE WHEN label=search_term THEN 0 WHEN strpos(label,search_term)=1 THEN 1 ELSE 2 END) AS rank
      FROM visible_labels WHERE strpos(label,search_term)>0 GROUP BY user_id ORDER BY rank,user_id LIMIT 100
    )
    SELECT coalesce(jsonb_agg(jsonb_build_object('accountId',user_id,'rank',rank) ORDER BY rank,user_id),'[]'::jsonb) FROM matches);
  END IF;

  PERFORM public.trip_claim_resolution_state('clock',actor,trip,'{}'::jsonb);
  requested_at := clock_timestamp();
  IF NOT EXISTS (
    SELECT FROM public.trip_claim_resolution_policy p WHERE p.singleton AND p.enabled AND p.trip_id IS NULL
      AND cardinality(p.actors)=0 AND p.opens_at IS NULL AND p.closes_at IS NULL AND NOT p.provisional_read_enabled
    FOR SHARE
  ) THEN RAISE EXCEPTION 'MEMBER_LINK_CLAIM_CLOSED' USING ERRCODE='42501'; END IF;

  IF method IN ('current','issue','revoke') THEN
    IF member IS NULL OR NOT public.trip_claim_resolution_resolver(actor,trip)
      OR EXISTS (SELECT FROM public.journey_removed_users x WHERE x.trip_id=trip AND x.user_id=actor)
    THEN RETURN NULL; END IF;
    SELECT * INTO link FROM public.trip_targeted_member_links l
      WHERE l.trip_id=trip AND l.person_id=member AND l.status='OPEN' FOR UPDATE;
    IF method='revoke' THEN
      IF identifier IS NULL THEN RETURN NULL; END IF;
      -- Repeating an original revoke cannot close a replacement link.
      UPDATE public.trip_targeted_member_links l SET status='CLOSED', delivery_token=NULL
        WHERE l.trip_id=trip AND l.person_id=member AND l.invite_id=identifier AND l.status IN ('OPEN','CLOSED');
      RETURN CASE WHEN FOUND THEN jsonb_build_object('inviteId',identifier) END;
    END IF;
    SELECT * INTO person FROM public.journey_members m WHERE m.trip_id=trip AND m.id=member FOR UPDATE;
    IF NOT FOUND OR person.status IS DISTINCT FROM 'unlinked' OR person.user_id IS NOT NULL
      OR person.linked_at IS NOT NULL OR person.role NOT IN ('group_member','guest')
    THEN RETURN NULL; END IF;
    IF method='issue' THEN
      IF operation IS NULL THEN RETURN NULL; END IF;
      digest := encode(sha256(convert_to('otr-targeted-member-link-v1:'||actor||':'||trip||':'||member||coalesce(':'||predecessor::text,''),'UTF8')),'hex');
      SELECT * INTO prior FROM public.trip_member_claim_receipts r WHERE r.operation_id=operation;
      IF FOUND AND (prior.actor_account_id<>actor OR prior.trip_id<>trip OR prior.person_id IS DISTINCT FROM member
          OR prior.intent_digest<>digest OR prior.outcome<>'ISSUED' OR NOT EXISTS (
            SELECT FROM public.trip_targeted_member_links l WHERE l.invite_id=prior.invite_id AND l.trip_id=trip AND l.person_id=member
          )) THEN RAISE EXCEPTION 'MEMBER_LINK_OPERATION_CONFLICT' USING ERRCODE='23505'; END IF;
      IF prior.operation_id IS NOT NULL AND (link.invite_id IS DISTINCT FROM prior.invite_id OR link.expires_at<=requested_at
          OR NOT public.trip_claim_resolution_resolver(link.issuer_account_id,trip))
      THEN RETURN NULL; END IF;
      IF predecessor IS NOT NULL AND prior.operation_id IS NULL AND link.invite_id IS DISTINCT FROM predecessor
      THEN RETURN NULL; END IF;
      IF link.invite_id IS NULL OR link.expires_at<=requested_at
          OR NOT public.trip_claim_resolution_resolver(link.issuer_account_id,trip)
          OR (predecessor IS NOT NULL AND prior.operation_id IS NULL) THEN
        IF EXISTS (SELECT FROM public.trip_directed_invite_targets d JOIN public.journey_invites i ON i.id=d.invite_id
          WHERE d.trip_id=trip AND d.person_id=member AND d.status='PENDING' AND i.expires_at>requested_at)
        THEN RAISE EXCEPTION 'MEMBER_LINK_ACCOUNT_INVITATION_EXISTS' USING ERRCODE='23505'; END IF;
        UPDATE public.trip_targeted_member_links l SET status='CLOSED', delivery_token=NULL
          WHERE l.invite_id=link.invite_id;
        token := encode(extensions.gen_random_bytes(32),'hex');
        identifier := gen_random_uuid();
        -- The legacy token is separate and the legacy trip invitation is never active.
        INSERT INTO public.journey_invites(id,trip_id,token,created_by,role,expires_at,max_uses,used_count,is_active)
          VALUES(identifier,trip,encode(extensions.gen_random_bytes(32),'hex'),actor,'member',requested_at+interval '7 days',1,0,false);
        INSERT INTO public.trip_member_claim_receipts(operation_id,actor_account_id,trip_id,person_id,invite_id,intent_digest,outcome)
          VALUES(operation,actor,trip,member,identifier,digest,'ISSUED');
        INSERT INTO public.trip_targeted_member_links
          VALUES(identifier,trip,member,actor,operation,sha256(convert_to(token,'UTF8')),token,requested_at+interval '7 days','OPEN')
          RETURNING * INTO link;
      ELSIF prior.operation_id IS NULL THEN
        INSERT INTO public.trip_member_claim_receipts(operation_id,actor_account_id,trip_id,person_id,invite_id,intent_digest,outcome)
          VALUES(operation,actor,trip,member,link.invite_id,digest,'ISSUED');
      END IF;
    END IF;
    IF link.expires_at>requested_at AND public.trip_claim_resolution_resolver(link.issuer_account_id,trip) THEN
      RETURN jsonb_build_object('tripId',trip,'personId',member,'inviteId',link.invite_id,
        'expiresAt',link.expires_at,'token',link.delivery_token);
    END IF;
    RETURN NULL;
  END IF;

  IF method NOT IN ('inspect','prepare','consume') OR identifier IS NULL OR token IS NULL OR token !~ '^[a-f0-9]{64}$'
  THEN RETURN NULL; END IF;
  SELECT * INTO link FROM public.trip_targeted_member_links l WHERE l.invite_id=identifier AND l.trip_id=trip FOR UPDATE;
  IF NOT FOUND OR link.token_digest<>sha256(convert_to(token,'UTF8')) THEN RETURN NULL; END IF;
  IF method='consume' THEN
    IF link.status<>'OPEN' OR operation IS NULL OR NOT EXISTS (
      SELECT FROM public.trip_member_claim_receipts r JOIN public.trip_directed_invite_targets d ON d.invite_id=r.invite_id
        JOIN public.journey_members m ON m.id=link.person_id AND m.trip_id=trip
      WHERE r.operation_id=operation AND r.actor_account_id=actor AND r.trip_id=trip AND r.person_id=link.person_id
        AND r.invite_id=identifier AND r.receipt_version=2 AND r.outcome='LINKED'
        AND d.status='CLAIMED' AND d.claimed_by=actor AND m.user_id=actor AND m.status='linked'
    ) THEN RETURN NULL; END IF;
    UPDATE public.trip_targeted_member_links l SET status='CLAIMED', delivery_token=NULL WHERE l.invite_id=identifier;
    RETURN 'true'::jsonb;
  END IF;
  IF link.status='CLAIMED' AND method='prepare' AND member=link.person_id AND EXISTS (
    SELECT FROM public.trip_member_claim_receipts r WHERE r.operation_id=operation AND r.actor_account_id=actor
      AND r.trip_id=trip AND r.invite_id=identifier AND r.person_id=link.person_id AND r.receipt_version=2 AND r.outcome='LINKED'
  ) THEN RETURN jsonb_build_object('personId',link.person_id,'replay',true); END IF;
  SELECT * INTO invitation FROM public.journey_invites i WHERE i.id=identifier AND i.trip_id=trip FOR UPDATE;
  IF NOT FOUND OR invitation.is_active IS DISTINCT FROM false OR invitation.max_uses IS DISTINCT FROM 1
    OR invitation.used_count IS DISTINCT FROM 0 OR invitation.created_by IS DISTINCT FROM link.issuer_account_id
    OR invitation.expires_at IS DISTINCT FROM link.expires_at OR link.status<>'OPEN' OR link.expires_at<=requested_at
    OR NOT public.trip_claim_resolution_resolver(link.issuer_account_id,trip)
    OR NOT EXISTS (SELECT FROM auth.users u WHERE u.id=link.issuer_account_id AND NOT u.is_anonymous
      AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until<=requested_at) FOR SHARE)
    OR EXISTS (SELECT FROM public.journey_removed_users x WHERE x.trip_id=trip AND x.user_id=actor)
    OR EXISTS (SELECT FROM public.journey_members m WHERE m.trip_id=trip AND m.user_id=actor AND m.status='linked')
  THEN RETURN NULL; END IF;
  SELECT * INTO person FROM public.journey_members m WHERE m.id=link.person_id AND m.trip_id=trip FOR UPDATE;
  IF NOT FOUND OR person.user_id IS NOT NULL OR person.linked_at IS NOT NULL OR person.status IS DISTINCT FROM 'unlinked'
    OR person.role NOT IN ('group_member','guest') THEN RETURN NULL; END IF;
  IF method='inspect' THEN
    RETURN jsonb_build_object('tripId',trip,'inviteId',identifier,'personId',person.id,'personName',left(btrim(person.display_name),256),
      'tripName',(SELECT left(btrim(t.name),256) FROM public.trips t WHERE t.id=trip),'expiresAt',link.expires_at);
  END IF;
  IF operation IS NULL OR member IS DISTINCT FROM person.id
    OR EXISTS (SELECT FROM public.trip_member_claim_receipts r WHERE r.operation_id=operation)
  THEN RETURN NULL; END IF;
  INSERT INTO public.trip_directed_invite_targets(invite_id,trip_id,person_id,target_account_id,approved_by,status,accept_directed_account)
    VALUES(identifier,trip,person.id,actor,link.issuer_account_id,'PENDING',true);
  RETURN jsonb_build_object('personId',person.id,'replay',false);
END
$$;
REVOKE ALL ON FUNCTION public.trip_targeted_member_link(text,uuid,uuid,jsonb)
  FROM PUBLIC,anon,authenticated,service_role,otr_trip_core_v2_gateway;
GRANT EXECUTE ON FUNCTION public.trip_targeted_member_link(text,uuid,uuid,jsonb) TO otr_trip_core_v2_gateway;
COMMIT;

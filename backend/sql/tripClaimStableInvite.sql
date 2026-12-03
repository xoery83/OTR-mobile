-- Forward install after tripClaimGeneralInstall.psql. No existing receipts or links are rewritten.
BEGIN;
DO $install$
BEGIN
  IF current_user<>'postgres' THEN
    RAISE EXCEPTION 'GENERAL_STABLE_INVITE_INSTALL_OWNER_REQUIRED';
  END IF;
END
$install$;

CREATE TABLE public.trip_claim_stable_invites (
  invite_id uuid PRIMARY KEY REFERENCES public.trip_claim_general_invite_purposes(invite_id),
  trip_id uuid NOT NULL REFERENCES public.trips(id),
  issue_operation_id uuid NOT NULL UNIQUE REFERENCES public.trip_member_claim_receipts(operation_id),
  opening_operation_id uuid NOT NULL UNIQUE REFERENCES public.trip_member_claim_receipts(operation_id),
  previous_invite_id uuid REFERENCES public.trip_claim_stable_invites(invite_id),
  status text NOT NULL CHECK (status IN ('OPEN', 'CLOSED', 'EXPIRED')),
  revision bigint NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740990),
  effective_deadline timestamptz CHECK (isfinite(effective_deadline)),
  UNIQUE (trip_id, revision)
);
ALTER TABLE public.trip_claim_stable_invites ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.trip_claim_stable_invites
  FROM PUBLIC, anon, authenticated, service_role, otr_trip_core_v2_gateway;

-- Trip metadata owns a civil end date without a timezone. The link remains valid
-- through all seven succeeding UTC dates (the cutoff is exclusive).
CREATE FUNCTION public.trip_claim_stable_invite_deadline(end_date date)
RETURNS timestamptz LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog AS $function$
  SELECT ((end_date + 8)::timestamp AT TIME ZONE 'UTC')
$function$;

-- All public entry points already take the Trip row lock before using this check.
-- An invitation outside this table retains its legacy, signed lifetime.
CREATE FUNCTION public.trip_claim_stable_invite_live(target_trip uuid, target_invite uuid)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $function$
  SELECT NOT EXISTS (
    SELECT 1 FROM public.trip_claim_stable_invites s
    WHERE s.trip_id=target_trip AND s.invite_id=target_invite
      AND (s.status<>'OPEN' OR s.effective_deadline<=clock_timestamp())
  )
$function$;

CREATE FUNCTION public.trip_claim_stable_invite_trip_dates()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE prior public.trip_claim_stable_invites; deadline timestamptz; observed_at timestamptz;
BEGIN
  SELECT * INTO prior FROM public.trip_claim_stable_invites s
    WHERE s.trip_id=NEW.id ORDER BY s.revision DESC LIMIT 1 FOR UPDATE;
  IF NOT FOUND OR prior.status<>'OPEN' THEN RETURN NEW; END IF;
  observed_at:=clock_timestamp();
  IF prior.effective_deadline<=observed_at THEN
    -- Make the already observable expired revision durable. Later Trip edits
    -- cannot resurrect this invitation or change its expired descriptor.
    UPDATE public.trip_claim_stable_invites s SET status='EXPIRED', revision=prior.revision+1
      WHERE s.invite_id=prior.invite_id;
    RETURN NEW;
  END IF;
  deadline:=public.trip_claim_stable_invite_deadline(NEW.end_date);
  IF prior.effective_deadline IS DISTINCT FROM deadline THEN
    UPDATE public.trip_claim_stable_invites s
      SET status=CASE WHEN deadline<=observed_at THEN 'EXPIRED' ELSE 'OPEN' END,
          revision=prior.revision+2, effective_deadline=deadline
      WHERE s.invite_id=prior.invite_id;
  END IF;
  RETURN NEW;
END
$function$;

CREATE FUNCTION public.trip_claim_stable_invite_deactivated()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
BEGIN
  -- Reuse the owning legacy guard for CLOSE, ROTATE and approved use exhaustion.
  UPDATE public.trip_claim_stable_invites s SET status='CLOSED', revision=s.revision+2
    WHERE s.invite_id=NEW.id AND s.trip_id=NEW.trip_id AND s.status='OPEN';
  RETURN NEW;
END
$function$;

CREATE TRIGGER trip_claim_stable_invite_trip_dates
  AFTER UPDATE OF end_date ON public.trips FOR EACH ROW
  WHEN (OLD.end_date IS DISTINCT FROM NEW.end_date)
  EXECUTE FUNCTION public.trip_claim_stable_invite_trip_dates();
CREATE TRIGGER trip_claim_stable_invite_deactivated
  AFTER UPDATE OF is_active ON public.journey_invites FOR EACH ROW
  WHEN (OLD.is_active IS TRUE AND NEW.is_active IS NOT TRUE)
  EXECUTE FUNCTION public.trip_claim_stable_invite_deactivated();

-- Keep the v3 receipt and Claim Origin timestamp/fingerprints immutable.
-- These two guards change only authorization of newly opted-in links, before
-- the old functions form the original receipt/binding payload.
DO $patch$
DECLARE delta record; routine oid; source text;
BEGIN
  FOR delta IN SELECT * FROM (VALUES
    ('public.trip_claim_general_invite_delivery(uuid,uuid,uuid)',
     'WHERE i.id=prior.invite_id AND i.trip_id=trip AND i.created_by=actor'),
    ('public.trip_claim_general_origin_fact(uuid,uuid,uuid)',
     'WHERE i.id=invite AND i.trip_id=trip AND i.is_active IS TRUE')
  ) AS targets(signature, anchor)
  LOOP
    routine:=to_regprocedure(delta.signature);
    IF routine IS NULL OR NOT EXISTS (
      SELECT 1 FROM pg_proc p WHERE p.oid=routine AND p.prosecdef
        AND p.proowner='postgres'::regrole AND p.proconfig @> ARRAY['search_path=pg_catalog']
    ) THEN RAISE EXCEPTION 'GENERAL_STABLE_INVITE_PREIMAGE: %',delta.signature; END IF;
    source:=pg_get_functiondef(routine);
    IF length(source)-length(replace(source,delta.anchor,''))<>length(delta.anchor)
       OR strpos(source,'otr-issued-general-source-v1')=0
       OR strpos(source,'p.opens_at IS NULL AND p.closes_at IS NULL')=0
    THEN RAISE EXCEPTION 'GENERAL_STABLE_INVITE_PREIMAGE: %',delta.signature; END IF;
    EXECUTE replace(source,delta.anchor,
      delta.anchor||' AND public.trip_claim_stable_invite_live(trip,i.id)');
  END LOOP;
END
$patch$;

CREATE FUNCTION public.trip_claim_stable_invite_snapshot(actor uuid,trip uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
#variable_conflict use_variable
DECLARE current_link public.trip_claim_stable_invites; response jsonb; delivery jsonb;
        status text; revision bigint; configured_max integer;
BEGIN
  PERFORM public.trip_claim_resolution_state('clock',actor,trip,'{}'::jsonb);
  IF NOT public.trip_claim_resolution_resolver(actor,trip) OR NOT EXISTS (
    SELECT 1 FROM public.trip_claim_resolution_policy p WHERE p.singleton AND p.enabled
      AND p.trip_id IS NULL AND cardinality(p.actors)=0 AND p.opens_at IS NULL AND p.closes_at IS NULL
      AND NOT p.provisional_read_enabled FOR SHARE
  ) THEN RAISE EXCEPTION 'GENERAL_INVITE_NOT_DELIVERABLE' USING ERRCODE='42501'; END IF;

  SELECT * INTO current_link FROM public.trip_claim_stable_invites s
    WHERE s.trip_id=trip ORDER BY s.revision DESC LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT i.max_uses INTO STRICT configured_max FROM public.journey_invites i
    WHERE i.id=current_link.invite_id AND i.trip_id=trip;
  status:=current_link.status; revision:=current_link.revision;
  IF status='OPEN' AND current_link.effective_deadline<=clock_timestamp() THEN
    status:='EXPIRED'; revision:=revision+1;
  END IF;
  response:=jsonb_build_object('accountId',actor,'tripId',trip,
    'inviteId',current_link.invite_id,'issueOperationId',current_link.issue_operation_id,
    'status',status,'revision',revision,'expiresAt',current_link.effective_deadline,'maxUses',configured_max);
  IF status='OPEN' THEN
    -- Never announce OPEN to another issuer or render a bearer from a receipt.
    delivery:=public.trip_claim_general_invite_delivery(actor,trip,current_link.issue_operation_id);
    IF delivery IS NULL THEN
      IF current_link.effective_deadline<=clock_timestamp() THEN
        RETURN response||jsonb_build_object('status','EXPIRED','revision',revision+1);
      END IF;
      RAISE EXCEPTION 'GENERAL_INVITE_NOT_DELIVERABLE' USING ERRCODE='42501';
    END IF;
    response:=response||jsonb_build_object('token',delivery->'token');
  END IF;
  RETURN response;
END
$function$;

CREATE FUNCTION public.trip_claim_stable_invite_mutate(
  actor uuid,trip uuid,operation uuid,action text,expected_invite uuid,max_uses integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
#variable_conflict use_variable
DECLARE current_link public.trip_claim_stable_invites; original public.trip_claim_stable_invites;
  prior jsonb; receipt jsonb; issue jsonb; deadline timestamptz; observed_at timestamptz;
  next_revision bigint; live boolean; configured_max integer;
  -- An internal finite v3 origin anchor, never an effective sharing deadline.
  binding_horizon constant timestamptz:='9999-12-31T23:59:59Z';
BEGIN
  IF operation IS NULL OR action IS NULL OR action NOT IN ('OPEN','CLOSE','RESET')
    OR (action<>'OPEN' AND expected_invite IS NULL)
    OR (action='CLOSE' AND max_uses IS NOT NULL)
    OR (max_uses IS NOT NULL AND max_uses<=0)
  THEN RAISE EXCEPTION 'GENERAL_INVITE_INVALID' USING ERRCODE='22023'; END IF;
  PERFORM public.trip_claim_resolution_state('clock',actor,trip,'{}'::jsonb);

  -- Replays resolve the exact original before current ownership, Trip dates or
  -- the currently displayed invitation change. Existing v3 functions verify intent.
  prior:=public.trip_claim_general_invite_recover(actor,trip,operation);
  IF prior->>'status'='CONFLICT'
    THEN RAISE EXCEPTION 'GENERAL_INVITE_OPERATION_CONFLICT' USING ERRCODE='23505'; END IF;
  IF prior->>'status'='FOUND' THEN
    IF action='CLOSE' AND EXISTS (
      SELECT 1 FROM public.trip_claim_stable_invites s
        WHERE s.trip_id=trip AND s.invite_id=expected_invite
    ) THEN
      RETURN public.trip_claim_general_invite_lifecycle(actor,trip,operation,expected_invite,'CLOSE',NULL,NULL);
    END IF;
    SELECT * INTO original FROM public.trip_claim_stable_invites s
      WHERE s.trip_id=trip AND s.opening_operation_id=operation;
    IF NOT FOUND OR original.previous_invite_id IS DISTINCT FROM expected_invite
      OR (action='OPEN') IS DISTINCT FROM (original.issue_operation_id=operation)
    THEN RAISE EXCEPTION 'GENERAL_INVITE_OPERATION_CONFLICT' USING ERRCODE='23505'; END IF;
    IF action='OPEN' THEN
      RETURN public.trip_claim_general_invite_issue(actor,trip,operation,binding_horizon,max_uses);
    END IF;
    RETURN public.trip_claim_general_invite_lifecycle(
      actor,trip,operation,expected_invite,'ROTATE',binding_horizon,max_uses);
  END IF;

  IF NOT public.trip_claim_resolution_resolver(actor,trip)
    THEN RAISE EXCEPTION 'GENERAL_INVITE_LIFECYCLE_DENIED' USING ERRCODE='42501'; END IF;
  SELECT * INTO current_link FROM public.trip_claim_stable_invites s
    WHERE s.trip_id=trip ORDER BY s.revision DESC LIMIT 1 FOR UPDATE;
  IF current_link.invite_id IS DISTINCT FROM expected_invite
    THEN RAISE EXCEPTION 'GENERAL_INVITE_OPERATION_CONFLICT' USING ERRCODE='23505'; END IF;
  observed_at:=clock_timestamp();
  live:=current_link.status='OPEN' AND
    (current_link.effective_deadline IS NULL OR current_link.effective_deadline>observed_at);
  IF action='CLOSE' THEN
    RETURN public.trip_claim_general_invite_lifecycle(actor,trip,operation,expected_invite,'CLOSE',NULL,NULL);
  END IF;
  IF (action='OPEN' AND live IS TRUE) OR (action='RESET' AND live IS NOT TRUE)
    THEN RAISE EXCEPTION 'GENERAL_INVITE_OPERATION_CONFLICT' USING ERRCODE='23505'; END IF;
  SELECT public.trip_claim_stable_invite_deadline(t.end_date) INTO deadline FROM public.trips t WHERE t.id=trip;
  IF deadline<=observed_at THEN RAISE EXCEPTION 'GENERAL_INVITE_EXPIRED' USING ERRCODE='42501'; END IF;

  IF action='RESET' THEN
    SELECT i.max_uses INTO STRICT configured_max FROM public.journey_invites i
      WHERE i.id=expected_invite AND i.trip_id=trip;
    IF configured_max IS DISTINCT FROM max_uses
      THEN RAISE EXCEPTION 'GENERAL_INVITE_OPERATION_CONFLICT' USING ERRCODE='23505'; END IF;
    receipt:=public.trip_claim_general_invite_lifecycle(
      actor,trip,operation,expected_invite,'ROTATE',binding_horizon,max_uses);
    issue:=receipt->'replacement';
  ELSE
    IF current_link.status='OPEN' THEN
      UPDATE public.trip_claim_stable_invites s SET status='EXPIRED',revision=s.revision+1
        WHERE s.invite_id=current_link.invite_id;
    END IF;
    receipt:=public.trip_claim_general_invite_issue(actor,trip,operation,binding_horizon,max_uses);
    issue:=receipt;
  END IF;
  SELECT coalesce(max(s.revision),0)+2 INTO next_revision FROM public.trip_claim_stable_invites s WHERE s.trip_id=trip;
  INSERT INTO public.trip_claim_stable_invites(
    invite_id,trip_id,issue_operation_id,opening_operation_id,previous_invite_id,status,revision,effective_deadline
  ) VALUES ((issue->>'inviteId')::uuid,trip,(issue->>'operationId')::uuid,operation,
     expected_invite,'OPEN',next_revision,deadline);
  RETURN receipt;
END
$function$;

REVOKE ALL ON FUNCTION
  public.trip_claim_stable_invite_deadline(date),
  public.trip_claim_stable_invite_live(uuid,uuid),
  public.trip_claim_stable_invite_trip_dates(),
  public.trip_claim_stable_invite_deactivated(),
  public.trip_claim_stable_invite_snapshot(uuid,uuid),
  public.trip_claim_stable_invite_mutate(uuid,uuid,uuid,text,uuid,integer)
  FROM PUBLIC,anon,authenticated,service_role,otr_trip_core_v2_gateway;
GRANT EXECUTE ON FUNCTION public.trip_claim_stable_invite_snapshot(uuid,uuid),
  public.trip_claim_stable_invite_mutate(uuid,uuid,uuid,text,uuid,integer)
  TO otr_trip_core_v2_gateway;
COMMIT;

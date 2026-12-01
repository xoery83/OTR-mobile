-- Source candidate. Run only in the protected installer, inside one transaction.
-- Provide independently checked definition hashes in otr.maintenance.v3_account_preimages.
-- Existing platform configuration, grants, prices and ledger rows are never seeded or changed here.
DO $patch$
DECLARE
  target regprocedure;
  expected jsonb := current_setting('otr.maintenance.v3_account_preimages',true)::jsonb;
  definition text;
  body text;
  changed text;
  needle text;
  replacement text;
  marked constant text := $pin$
    coalesce(session_user='otr_external_integration_call_gateway'
    AND current_setting('otr.ai_cost_guard',true)='on'
    AND current_setting('otr.universal_v3_account_scope',true)
        = ($actor::text||'/'||$trip::text),false)
  $pin$;
  member_branch constant text := $member$
 IF session_user='otr_external_integration_call_gateway'
    AND nullif(current_setting('otr.universal_v3_account_scope',true),'') IS NOT NULL THEN
   IF current_setting('otr.ai_cost_guard',true) IS DISTINCT FROM 'on'
      OR current_setting('otr.universal_v3_account_scope',true)
         IS DISTINCT FROM (actor::text||'/'||trip::text) THEN RETURN false; END IF;
   PERFORM 1 FROM auth.users u WHERE u.id=actor AND u.is_anonymous IS FALSE
     AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until<=clock_timestamp()) FOR SHARE;
   IF NOT FOUND THEN RETURN false; END IF;
   PERFORM 1 FROM public.trips t WHERE t.id=trip FOR SHARE;
   IF NOT FOUND THEN RETURN false; END IF;
   RETURN NOT EXISTS(SELECT 1 FROM public.journey_removed_users d WHERE d.trip_id=trip AND d.user_id=actor)
     AND EXISTS(SELECT 1 FROM public.journey_members m WHERE m.trip_id=trip AND m.user_id=actor
       AND m.status='linked' AND m.role IN ('owner','group_member'));
 END IF;
$member$;
  entries constant text[][] := ARRAY[
    ARRAY['trip_sustained_universal_allowed(uuid,uuid)',
      ' SELECT * INTO p FROM public.trip_sustained_dev_policy WHERE actor_account_id=actor FOR SHARE;', '', '', '', ''],
    ARRAY['universal_import_select_continuous(uuid,uuid,text)',
      ' SELECT * INTO g FROM public.flight_activation_account_grants WHERE scope_id=s.scope_id AND account_id=actor;',
      's','actor','trip','true'],
    ARRAY['universal_import_continuous_scope(public.external_integration_calls,jsonb,text,boolean)',
      ' SELECT * INTO g FROM public.flight_activation_account_grants WHERE scope_id=s.scope_id AND account_id=r.account_id;',
      's','r.account_id','r.trip_id','local_first'],
    ARRAY['flight_activation_reserve_call(jsonb,jsonb)',
      'select * into g from public.flight_activation_account_grants where scope_id=sc.scope_id and account_id=r.account_id;',
      'sc','r.account_id','r.trip_id','b->''profile''=public.universal_import_v3_profile()'],
    ARRAY['universal_import_mark_continuous_dispatch(jsonb,jsonb)',
      'select * into g from public.flight_activation_account_grants where scope_id=h.scope_id and account_id=r.account_id;',
      's','r.account_id','r.trip_id','h.grant_revision=0']
  ];
  entry text[];
  prior_oid oid;
  prior_acl aclitem[];
  prior_owner oid;
  prior_config text[];
  replay constant text := ' if not exists(select 1 from public.flight_call_resource_holds h join public.flight_activation_account_grants replay_grant on replay_grant.scope_id=h.scope_id and replay_grant.account_id=r.account_id where h.call_id=mt.call_id and not replay_grant.revoked and replay_grant.expires_at>clock_timestamp()) then raise exception ''CP15_ACCOUNT_CLOSED'';end if;';
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    WHERE c.conrelid='public.flight_call_resource_holds'::regclass
      AND c.conname='flight_call_resource_holds_scope_id_account_id_fkey'
      AND c.contype='f'
      AND c.confrelid='public.flight_activation_account_grants'::regclass
      AND c.conkey=ARRAY[
        (SELECT attnum FROM pg_attribute WHERE attrelid=c.conrelid AND attname='scope_id'),
        (SELECT attnum FROM pg_attribute WHERE attrelid=c.conrelid AND attname='account_id')]
      AND c.confkey=ARRAY[
        (SELECT attnum FROM pg_attribute WHERE attrelid=c.confrelid AND attname='scope_id'),
        (SELECT attnum FROM pg_attribute WHERE attrelid=c.confrelid AND attname='account_id')]
  ) THEN RAISE EXCEPTION 'V3_ACCOUNT_HOLD_FK_PREIMAGE'; END IF;
  IF jsonb_typeof(expected) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'V3_ACCOUNT_PREIMAGES_REQUIRED';
  END IF;
  FOREACH entry SLICE 1 IN ARRAY entries LOOP
    target:=('public.'||entry[1])::regprocedure;
    SELECT p.oid,p.proacl,p.proowner,p.proconfig,p.prosrc,pg_get_functiondef(p.oid)
      INTO STRICT prior_oid,prior_acl,prior_owner,prior_config,body,definition
      FROM pg_proc p WHERE p.oid=target;
    IF encode(sha256(convert_to(definition,'UTF8')),'hex')
       IS DISTINCT FROM expected->>entry[1] THEN
      RAISE EXCEPTION 'V3_ACCOUNT_PREIMAGE: %',target;
    END IF;
    needle:=entry[2];
    IF length(body)-length(replace(body,needle,''))<>length(needle) THEN
      RAISE EXCEPTION 'V3_ACCOUNT_ANCHOR: %',target;
    END IF;
    IF entry[3]='' THEN
      replacement:=member_branch||needle;
    ELSE
      replacement:=needle||format(
        E'\n IF (%s) AND (%s) AND %s.scope_id IS NOT NULL AND (g.scope_id IS NULL OR g.revoked IS FALSE) THEN\n'
        ' g.scope_id:=%s.scope_id; g.account_id:=%s; g.revision:=0; g.expires_at:=%s.expires_at; g.revoked:=false;\n END IF;',
        entry[6],replace(replace(marked,'$actor',entry[4]),'$trip',entry[5]),
        entry[3],entry[3],entry[4],entry[3]);
    END IF;
    changed:=replace(body,needle,replacement);
    IF entry[1]='flight_activation_reserve_call(jsonb,jsonb)' THEN
      IF length(changed)-length(replace(changed,replay,''))<>length(replay) THEN
        RAISE EXCEPTION 'V3_ACCOUNT_REPLAY_ANCHOR';
      END IF;
      -- A matching persisted default hold is eligible for the original immutable
      -- replay below. This never creates a second hold or dispenses with request CAS.
      changed:=replace(changed,replay,replace(replay,' if not exists',format(
        ' if not ((%s) AND EXISTS (SELECT 1 FROM public.flight_call_resource_holds h '
        'WHERE h.call_id=mt.call_id AND h.account_id=r.account_id AND h.grant_revision=0)) AND not exists',
        replace(replace(marked,'$actor','r.account_id'),'$trip','r.trip_id'))));
    END IF;
    EXECUTE replace(definition,body,changed);
    IF NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid=prior_oid AND p.prosrc=changed
      AND p.proowner=prior_owner AND p.proacl IS NOT DISTINCT FROM prior_acl
      AND p.proconfig IS NOT DISTINCT FROM prior_config)
    THEN RAISE EXCEPTION 'V3_ACCOUNT_POSTIMAGE: %',target; END IF;
  END LOOP;
END $patch$;

-- Revision 0 uses the same hold and budget tables without creating synthetic
-- authorization rows. Positive revisions retain the original composite FK.
ALTER TABLE public.flight_call_resource_holds
  ADD COLUMN explicit_grant_account_id uuid GENERATED ALWAYS AS
    (CASE WHEN grant_revision>0 THEN account_id END) STORED,
  ADD CONSTRAINT cp15_hold_grant_revision CHECK(grant_revision>=0);
ALTER TABLE public.flight_call_resource_holds
  DROP CONSTRAINT flight_call_resource_holds_scope_id_account_id_fkey,
  ADD CONSTRAINT flight_call_resource_holds_scope_id_account_id_fkey
    FOREIGN KEY(scope_id,explicit_grant_account_id)
    REFERENCES public.flight_activation_account_grants(scope_id,account_id);

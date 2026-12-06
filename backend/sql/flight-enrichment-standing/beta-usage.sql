-- Install after cp14_standing_beta_unlimited, inside the existing meter-owner bridge transaction.
SET LOCAL search_path = public;

DO $flight_beta$
DECLARE
  reserve_step constant regprocedure := 'public.flight_enrichment_reserve_step(jsonb,jsonb)'::regprocedure;
  mark_dispatch constant regprocedure := 'public.flight_enrichment_mark_dispatch(jsonb,jsonb)'::regprocedure;
  validate_binding constant regprocedure := 'public.cp_enrichment_validate_model_binding(jsonb,public.external_integration_calls,jsonb,boolean)'::regprocedure;
  account_daily constant text := $old$(select count(*) from public.flight_call_resource_holds where account_id=j.account_id and admission_day=day)>=s.account_daily$old$;
  capacity_close constant text := $old$ or (select count(*) from public.flight_call_resource_holds where provider_id='DeepSeek' and admission_day=day)>=s.provider_daily$old$;
  target record;
  change record;
  installed record;
  patched text;
BEGIN
  FOR target IN SELECT * FROM (VALUES
    (reserve_step, '57ff71753b1d66a6263ea2b58422198e1a994609ecce17cb4ae821dbe88186a4'),
    (mark_dispatch, '398cc6a139b0aeef033ba3a8114a3b641ba8a17705bf01d7cff28a015233c00f'),
    (validate_binding, '685f9c8f3b32484b0ce4817de909b5e244b7cf119cd3751df5f5bced339a253c')
  ) AS routines(signature, expected_sha256)
  LOOP
    SELECT prosrc, proowner, proacl, prosecdef, proconfig, pg_get_functiondef(oid) AS definition
      INTO STRICT installed FROM pg_proc WHERE oid=target.signature;
    IF encode(sha256(convert_to(installed.definition,'UTF8')),'hex')
       IS DISTINCT FROM target.expected_sha256 THEN
      RAISE EXCEPTION 'FLIGHT_BETA_USAGE_PREIMAGE_DRIFT: %', target.signature;
    END IF;

    patched := installed.prosrc;
    FOR change IN SELECT * FROM (VALUES
      (reserve_step, 'remaining numeric;', 'remaining numeric; standing_beta boolean;'),
      (reserve_step,
       $old$s:=public.cp_enrichment_live_scope((command->>'actor_id')::uuid,(command->>'account_id')::uuid,(command->>'trip_id')::uuid);$old$,
       $new$s:=public.cp_enrichment_live_scope((command->>'actor_id')::uuid,(command->>'account_id')::uuid,(command->>'trip_id')::uuid);
 standing_beta:=public.cp14_standing_beta_unlimited(s);$new$),
      -- Reserve the full priced liability for this step in the existing model-task admission.
      (reserve_step, 'IF unpriced THEN remaining:=10000000;',
       E'IF standing_beta THEN remaining:=worst;\n ELSIF unpriced THEN remaining:=10000000;'),
      (reserve_step, 'if NOT unpriced AND (worst>remaining',
       'if NOT standing_beta AND NOT unpriced AND (worst>remaining'),
      (reserve_step, ' or ' || account_daily, ' or (NOT standing_beta AND (' || account_daily),
      (reserve_step, capacity_close, capacity_close || '))'),
      (reserve_step, 'perform public.cp14_call_admission(r,true);',
       'perform public.cp14_beta_owned_call_admission(r,s,g.revision);'),
      (mark_dispatch, 'ELSE h.worst_cost_nanos>s.call_cost_nanos OR',
       'ELSE (NOT public.cp14_standing_beta_unlimited(s) AND h.worst_cost_nanos>s.call_cost_nanos) OR'),
      -- The held liability can still be verified after the standing scope is superseded.
      (validate_binding, $old$(p->>'budget_nanos')::numeric between 1 and 10000000$old$,
       $new$(p->>'budget_nanos')::numeric >= 1
 and ((p->>'budget_nanos')::numeric <= 10000000 or exists (
  select 1 from public.flight_call_resource_holds h
  join public.flight_activation_scopes s on s.scope_id=h.scope_id and s.revision=h.scope_revision
   and s.scope_sha256=h.scope_sha256
  where h.call_id=r.call_id and h.account_id=r.account_id and h.grant_revision=0
   and h.price_schedule_id=r.price_schedule_id and h.worst_cost_nanos=(p->>'budget_nanos')::numeric
   and s.environment='DEV' and s.integration_id=r.integration_id and s.workload='FLIGHT_ENRICHMENT_V1'
   and s.expires_at='infinity'::timestamptz
 ))$new$)
    ) AS replacements(signature, anchor, replacement)
    WHERE signature=target.signature
    LOOP
      IF length(patched)-length(replace(patched,change.anchor,'')) <> length(change.anchor) THEN
        RAISE EXCEPTION 'FLIGHT_BETA_USAGE_ANCHOR_DRIFT: %', target.signature;
      END IF;
      patched := replace(patched,change.anchor,change.replacement);
    END LOOP;
    EXECUTE replace(installed.definition,installed.prosrc,patched);
    IF NOT EXISTS (
      SELECT 1 FROM pg_proc
      WHERE oid=target.signature AND prosrc=patched AND proowner=installed.proowner
        AND proacl IS NOT DISTINCT FROM installed.proacl AND prosecdef=installed.prosecdef
        AND proconfig IS NOT DISTINCT FROM installed.proconfig
    ) THEN
      RAISE EXCEPTION 'FLIGHT_BETA_USAGE_METADATA_DRIFT: %', target.signature;
    END IF;
  END LOOP;
END
$flight_beta$;

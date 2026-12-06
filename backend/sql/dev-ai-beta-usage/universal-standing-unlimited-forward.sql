-- Shared DEV Universal standing admission. Run within the reviewed meter-owner transaction.
-- Restore the other Flight/CP14 changes separately. These are exact installed routine anchors.
DO $universal_budget$
DECLARE
  patch record;
  anchor jsonb;
  target regprocedure;
  original pg_proc%ROWTYPE;
  definition text;
  revised text;
  old_fragment text;
  new_fragment text;
  prior_search_path text := pg_catalog.current_setting('search_path');
BEGIN
  PERFORM pg_catalog.set_config('search_path', 'pg_catalog', true);
  IF session_user <> 'postgres' OR current_user <> 'postgres'
     OR NOT pg_catalog.pg_has_role(current_user, 'otr_external_integration_meter_writer', 'USAGE')
     OR pg_catalog.pg_has_role(current_user, 'otr_external_integration_meter_writer', 'SET')
  THEN
    RAISE EXCEPTION 'UNIVERSAL_STANDING_BUDGET_ISSUER';
  END IF;

  FOR patch IN SELECT * FROM (VALUES
    ('public.flight_activation_reserve_call(jsonb,jsonb)',
     '23a802a5ca06d427006dd981465d91f29e771fe5b96739663a5a538e22c86cbf',
     '14e791f64dbe53cbb2bba7249fa8bda8cc73d66e192d67adf1eb1797b7a0ace8',
     $anchors$[
      [
            "day date;admission_time timestamptz;worst numeric;input_rate numeric;output_rate numeric;",
            "day date;admission_time timestamptz;worst numeric;input_rate numeric;output_rate numeric;\nenforce_standing_limits boolean;"
      ],
      [
            "public.cp15_flight_admission(r,sc,g,command->'execution_pins');",
            "public.cp15_flight_admission(r,sc,g,command->'execution_pins');\nenforce_standing_limits:=NOT coalesce(r.task_class='UNIVERSAL_IMPORT_V1' AND g.revision=0\n  AND public.cp14_standing_beta_unlimited(sc),false);"
      ],
      [
            "if sc.currency is distinct from b->'request'->'policy_snapshot'->>'budget_currency' or worst>(b->'request'->'policy_snapshot'->>'budget_nanos')::numeric then raise exception 'MODEL_TASK_BUDGET';end if;",
            "if sc.currency is distinct from b->'request'->'policy_snapshot'->>'budget_currency' or (enforce_standing_limits AND worst>(b->'request'->'policy_snapshot'->>'budget_nanos')::numeric) then raise exception 'MODEL_TASK_BUDGET';end if;"
      ],
      [
            "if worst>sc.call_cost_nanos or worst+coalesce((select sum(worst_cost_nanos) from public.flight_call_resource_holds where account_id=r.account_id and admission_day=day),0)>sc.account_day_cost_nanos or worst+coalesce((select sum(worst_cost_nanos) from public.flight_call_resource_holds where admission_day=day),0)>sc.dev_day_cost_nanos then raise exception 'CP15_BUDGET';end if;",
            "if enforce_standing_limits AND (worst>sc.call_cost_nanos or worst+coalesce((select sum(worst_cost_nanos) from public.flight_call_resource_holds where account_id=r.account_id and admission_day=day),0)>sc.account_day_cost_nanos or worst+coalesce((select sum(worst_cost_nanos) from public.flight_call_resource_holds where admission_day=day),0)>sc.dev_day_cost_nanos) then raise exception 'CP15_BUDGET';end if;"
      ],
      [
            "or (select count(*) from public.flight_call_resource_holds where account_id=r.account_id and admission_day=day)>=sc.account_daily or (select count(*) from public.flight_call_resource_holds where admission_day=day)>=sc.dev_daily or (select count(*) from public.flight_call_resource_holds where provider_id='DeepSeek' and admission_day=day)>=sc.provider_daily then raise exception 'CP15_RESOURCE_LIMIT';end if;",
            "or (enforce_standing_limits AND ((select count(*) from public.flight_call_resource_holds where account_id=r.account_id and admission_day=day)>=sc.account_daily or (select count(*) from public.flight_call_resource_holds where admission_day=day)>=sc.dev_daily or (select count(*) from public.flight_call_resource_holds where provider_id='DeepSeek' and admission_day=day)>=sc.provider_daily)) then raise exception 'CP15_RESOURCE_LIMIT';end if;"
      ],
      [
            "perform public.cp14_call_admission(r);",
            "if NOT enforce_standing_limits then\n  perform public.cp14_beta_owned_call_admission(r,sc,g.revision);\nelse\n  perform public.cp14_call_admission(r);\nend if;"
      ]
]$anchors$::jsonb),
    ('public.universal_import_continuous_scope(public.external_integration_calls,jsonb,text,boolean)',
     'b25dff44b89c8a0617aec4677ddbb0b0c9be131fe0dbeeacebff9c5306be6133',
     '7311068c6ac92b029abf3222a17c67280a787e226a2d7383975250455756f3a5',
     $anchors$[
      [
            "'execution_pins',s.pins||jsonb_build_object('provider_request_sha256',provider_request_sha));",
            "'execution_pins',s.pins||jsonb_build_object('provider_request_sha256',provider_request_sha))\n || CASE WHEN g.revision=0 AND r.price_schedule_id IS NOT NULL AND public.cp14_standing_beta_unlimited(s)\n    THEN '{\"standing_beta_unlimited\":true}'::jsonb ELSE '{}'::jsonb END;"
      ]
]$anchors$::jsonb),
    ('public.universal_import_validate_binding(jsonb,public.external_integration_calls,boolean)',
     'ca2b729e684a1b3481bafd311c0334a7034b1104a724515ee3a94f492884c429',
     '451291afcdd5c389644fefea89ef3c5dc67c84434c151d971715044565774600',
     $anchors$[
      [
            "if worst>s.max_cost_nanos or worst>(p->>'budget_nanos')::numeric or (p->>'deadline')::timestamptz>s.expires_at then raise exception 'UNIVERSAL_MODEL_TASK_BUDGET';end if;",
            "if ((worst>s.max_cost_nanos or worst>(p->>'budget_nanos')::numeric)\n     AND NOT EXISTS (SELECT 1 FROM public.flight_activation_scopes sc\n       WHERE sc.scope_id=s.scope_id AND sc.revision=s.scope_revision AND s.grant_revision=0\n         AND public.cp14_standing_beta_unlimited(sc)))\n   or (p->>'deadline')::timestamptz>s.expires_at then raise exception 'UNIVERSAL_MODEL_TASK_BUDGET';end if;"
      ]
]$anchors$::jsonb),
    ('public.universal_import_mark_continuous_dispatch(jsonb,jsonb)',
     '43aea719c467f267caaae9aef0929d562f2cdd450d818526c4930b7ece198d9e',
     '0e8cc0c5b97a6e214a8bc80d38a919dc790d6ebe51272346901b8b88dc67082a',
     $anchors$[
      [
            ";g public.flight_activation_account_grants;",
            ";g public.flight_activation_account_grants; enforce_standing_limits boolean;"
      ],
      [
            "if h.currency is distinct from mt.currency or h.worst_cost_nanos>mt.max_cost_nanos then raise exception 'MODEL_TASK_BUDGET';end if;\nselect * into s from public.flight_activation_scopes where scope_id=h.scope_id and revision=h.scope_revision;",
            "select * into s from public.flight_activation_scopes where scope_id=h.scope_id and revision=h.scope_revision;\nenforce_standing_limits:=NOT coalesce(h.grant_revision=0 AND public.cp14_standing_beta_unlimited(s),false);\nif h.currency is distinct from mt.currency or (enforce_standing_limits AND h.worst_cost_nanos>mt.max_cost_nanos)\n then raise exception 'MODEL_TASK_BUDGET';end if;"
      ],
      [
            "or h.worst_cost_nanos>s.call_cost_nanos then raise exception",
            "or (enforce_standing_limits AND h.worst_cost_nanos>s.call_cost_nanos) then raise exception"
      ]
]$anchors$::jsonb)
  ) AS edits(signature, before_sha256, after_sha256, anchors)
  LOOP
    target := to_regprocedure(patch.signature);
    SELECT * INTO STRICT original FROM pg_proc WHERE oid=target;
    definition := pg_get_functiondef(target);
    IF pg_get_userbyid(original.proowner) <> 'otr_external_integration_meter_writer'
       OR encode(sha256(convert_to(definition, 'UTF8')), 'hex') <> patch.before_sha256
    THEN
      RAISE EXCEPTION 'UNIVERSAL_STANDING_BUDGET_PREIMAGE: %', patch.signature;
    END IF;

    revised := original.prosrc;
    FOR anchor IN SELECT value FROM jsonb_array_elements(patch.anchors)
    LOOP
      old_fragment := anchor->>0;
      new_fragment := anchor->>1;
      IF length(revised) - length(replace(revised, old_fragment, '')) <> length(old_fragment)
      THEN
        RAISE EXCEPTION 'UNIVERSAL_STANDING_BUDGET_ANCHOR: %', patch.signature;
      END IF;
      revised := replace(revised, old_fragment, new_fragment);
    END LOOP;

    EXECUTE replace(definition, original.prosrc, revised);
    IF NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid=target AND p.prosrc=revised
       AND to_jsonb(p)-'prosrc'=to_jsonb(original)-'prosrc'
       AND encode(sha256(convert_to(pg_get_functiondef(p.oid), 'UTF8')), 'hex')=patch.after_sha256)
    THEN
      RAISE EXCEPTION 'UNIVERSAL_STANDING_BUDGET_POSTIMAGE: %', patch.signature;
    END IF;
  END LOOP;
  PERFORM pg_catalog.set_config('search_path', prior_search_path, true);
END
$universal_budget$;

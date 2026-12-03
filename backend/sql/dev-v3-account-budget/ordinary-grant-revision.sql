-- Source candidate for the existing protected installer. Run in one transaction.
-- Set otr.maintenance.v3_grant_context_preimage to the verified definition hash.
DO $patch$
DECLARE
  target regprocedure := 'public.cp14_context(jsonb,jsonb,text,text[],text)'::regprocedure;
  expected text := current_setting('otr.maintenance.v3_grant_context_preimage', true);
  definition text := pg_get_functiondef(target);
  anchor constant text := $old$or e.value::text !~ '^[1-9][0-9]{0,15}$' or (e.value::text)::numeric>9007199254740991$old$;
  replacement constant text := $new$or (
    e.value::text !~ '^[1-9][0-9]{0,15}$'
    and not coalesce(
      e.key='grant_revision' and e.value::text='0'
      and kind='flight_activation_reserve_call'
      and session_user='otr_external_integration_call_gateway'
      and context->>'principal_kind'='TRUSTED_WORKLOAD'
      and command->>'environment'='DEV'
      and command#>>'{row,task_class}'='UNIVERSAL_IMPORT_V1'
      and current_setting('otr.ai_cost_guard',true)='on'
      and current_setting('otr.universal_v3_account_scope',true)
          = ((command->>'account_id')||'/'||(command#>>'{row,trip_id}')),
      false)
  ) or (e.value::text)::numeric>9007199254740991$new$;
BEGIN
  IF expected IS NULL OR expected IS DISTINCT FROM
    encode(sha256(convert_to(definition, 'UTF8')), 'hex') THEN
    RAISE EXCEPTION 'V3_GRANT_CONTEXT_PREIMAGE_DRIFT';
  END IF;
  IF length(definition) - length(replace(definition, anchor, '')) <> length(anchor) THEN
    RAISE EXCEPTION 'V3_GRANT_CONTEXT_ANCHOR_DRIFT';
  END IF;
  EXECUTE replace(definition, anchor, replacement);
END
$patch$;

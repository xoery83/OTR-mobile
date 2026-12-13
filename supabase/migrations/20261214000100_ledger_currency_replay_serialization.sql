-- Use the owning Settings lock for the Receipt lookup as well as for the
-- revaluation. A concurrent duplicate must see the first commit before CAS.
-- The installed function, token formats and ACL retain their existing contracts.
do $currency_replay$
declare
  definition text;
  lookup_anchor constant text := $lookup$
  select * into existing from public.ledger_idempotency_keys
  where actor_user_id = actor_user and journey_id = target_journey
    and command_type = 'CHANGE_JOURNEY_CURRENCY' and idempotency_key = operation_id
  for update;$lookup$;
  settings_lock constant text := $settings$
  select * into s from public.ledger_settings
  where journey_id = target_journey for update;$settings$;
  old_guard constant text := $old$
  if not found then raise exception 'JOURNEY_NOT_FOUND'; end if;$old$;
  new_guard constant text := $new$
  if s.journey_id is null then raise exception 'JOURNEY_NOT_FOUND'; end if;$new$;
begin
  definition := pg_get_functiondef(
    'public.ledger_commit_journey_currency(uuid,uuid,text,bigint,text,text)'::regprocedure
  );
  if (length(definition) - length(replace(definition, lookup_anchor, ''))) <> length(lookup_anchor)
     or (length(definition) - length(replace(definition, settings_lock || old_guard, '')))
        <> length(settings_lock || old_guard) then
    raise exception 'LEDGER_CURRENCY_REPLAY_PREIMAGE_MISMATCH';
  end if;
  definition := replace(definition, settings_lock || old_guard, new_guard);
  definition := replace(definition, lookup_anchor, settings_lock || lookup_anchor);
  execute definition;
end;
$currency_replay$;

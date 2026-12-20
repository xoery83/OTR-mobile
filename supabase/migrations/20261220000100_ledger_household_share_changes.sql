-- Keep the existing Household revision and Ledger change feed authoritative
-- when canonical membership or its share weight changes.
create function public.ledger_publish_household_member_change()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  previous_household uuid;
  current_household uuid;
  target uuid;
begin
  if tg_op <> 'INSERT' then previous_household := old.household_id; end if;
  if tg_op <> 'DELETE' then current_household := new.household_id; end if;
  if tg_op = 'UPDATE' and
     (new.household_id, new.journey_id, new.member_id, new.share_units)
     is not distinct from
     (old.household_id, old.journey_id, old.member_id, old.share_units) then
    return null;
  end if;

  for target in
    select h.id from public.households h
    where h.id in (previous_household, current_household)
    order by h.id
    for no key update
  loop
    -- The existing before and after UPDATE triggers advance the revision and publish it.
    update public.households set updated_at = now() where id = target;
  end loop;
  return null;
end;
$$;

create trigger ledger_household_member_change
after insert or update or delete on public.household_members
for each row execute function public.ledger_publish_household_member_change();

create function public.ledger_publish_household_delete()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- A deleted Journey has no remaining Ledger reader or change feed.
  insert into public.ledger_changes(journey_id, entity_type, entity_id, revision, is_tombstone)
  select old.journey_id, 'HOUSEHOLD', old.id, old.revision + 1, true
  where exists (select 1 from public.trips where id = old.journey_id);
  return null;
end;
$$;

create trigger ledger_household_delete
after delete on public.households
for each row execute function public.ledger_publish_household_delete();

revoke execute on function public.ledger_publish_household_member_change() from public, anon, authenticated;
revoke execute on function public.ledger_publish_household_delete() from public, anon, authenticated;
grant execute on function public.ledger_publish_household_member_change() to service_role;
grant execute on function public.ledger_publish_household_delete() to service_role;

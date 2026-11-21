-- Manual Flight Journey capability is dormant until explicitly enabled by the Core Backend.
begin;

create table public.trip_flight_journeys (
  id uuid primary key,
  trip_id uuid not null references public.trips(id),
  revision bigint not null check (revision between 1 and 9007199254740991),
  owner_account_id uuid not null,
  visibility text not null check (visibility = 'PRIVATE'),
  hidden_at timestamptz check (hidden_at is null),
  created_at timestamptz not null,
  updated_at timestamptz not null,
  field_state jsonb not null,
  member_item_ids jsonb not null check (
    jsonb_typeof(member_item_ids) = 'array' and
    (jsonb_array_length(member_item_ids) = 0 or jsonb_array_length(member_item_ids) between 2 and 31)
  )
);
create index trip_flight_journeys_trip on public.trip_flight_journeys (trip_id);

alter table public.trip_flight_journeys enable row level security;
revoke all on public.trip_flight_journeys from public, anon, authenticated, service_role;
grant select, insert, update on public.trip_flight_journeys to otr_trip_core_v2_writer;
create policy flight_journey_writer on public.trip_flight_journeys to otr_trip_core_v2_writer
  using (trip_id = nullif(current_setting('otr.core.trip', true), '')::uuid)
  with check (trip_id = nullif(current_setting('otr.core.trip', true), '')::uuid);
create trigger flight_journey_write_guard before insert or update on public.trip_flight_journeys
  for each row execute function public.trip_core_guard_write();

create function public.trip_core_guard_flight_journey()
returns trigger language plpgsql security invoker set search_path = pg_catalog
as $$
begin
  if session_user <> 'otr_trip_core_v2_gateway' or
      current_setting('otr.core.command', true) is distinct from 'SET_FLIGHT_JOURNEY' or
      new.id is distinct from nullif(current_setting('otr.core.flight_journey_id', true), '')::uuid or
      new.owner_account_id is distinct from nullif(current_setting('otr.core.actor', true), '')::uuid
  then raise exception 'CORE_JOURNEY_SCOPE_MISMATCH' using errcode = '42501'; end if;
  if (tg_op = 'INSERT' and (new.revision <> 1 or jsonb_array_length(new.member_item_ids) = 0)) or
     (tg_op = 'UPDATE' and new.revision <> old.revision + 1)
  then raise exception 'REVISION_CONFLICT' using errcode = '23514'; end if;
  if exists (
    select member
    from jsonb_array_elements_text(new.member_item_ids) as members(member)
    left join public.itinerary_events e
      on e.id = member::uuid and e.trip_id = new.trip_id
      and e.business_contract_version = 2 and e.experience_family = 'P2'
    where e.id is null
  ) or (select count(distinct member) from jsonb_array_elements_text(new.member_item_ids) as members(member))
       <> jsonb_array_length(new.member_item_ids)
  then raise exception 'INVALID_FLIGHT_JOURNEY' using errcode = '23514'; end if;

  -- Core locks the Trip before loading the graph and retains that lock through commit.
  if exists (
    select 1 from public.trip_flight_journeys j
    where j.trip_id = new.trip_id and j.id <> new.id
      and j.member_item_ids ?| array(select jsonb_array_elements_text(new.member_item_ids))
  ) then raise exception 'FLIGHT_JOURNEY_CONFLICT' using errcode = '23514'; end if;
  return new;
end $$;
revoke all on function public.trip_core_guard_flight_journey() from public, anon, authenticated, service_role;
grant execute on function public.trip_core_guard_flight_journey() to otr_trip_core_v2_writer;
create trigger flight_journey_scope_guard before insert or update on public.trip_flight_journeys
  for each row execute function public.trip_core_guard_flight_journey();

commit;

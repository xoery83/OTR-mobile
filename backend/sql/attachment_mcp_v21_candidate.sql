-- Optional managed-host increment after the private storage catalog.
begin;
set local lock_timeout='5s';
create table otr_attachment.file_decisions (
  operation_id uuid primary key,
  account_id uuid not null references public.profiles(id),
  client_id uuid not null,
  trip_id uuid not null references public.trips(id),
  evidence_id uuid not null,
  policy_hash text not null check(policy_hash ~ '^[a-f0-9]{64}$'),
  generation bigint generated always as identity unique,
  previous_generation bigint not null check(previous_generation>=0),
  scopes text[] not null check(scopes <@ array['otr.files.read','otr.files.write']::text[] and cardinality(scopes)<=2),
  decided_at timestamptz not null default clock_timestamp(),
  valid_until timestamptz not null check(valid_until>decided_at)
);
create index file_decisions_subject on otr_attachment.file_decisions(account_id,client_id,trip_id,generation desc);
create table otr_attachment.file_admissions (
  actor uuid not null references public.profiles(id),
  operation_id uuid not null,
  units integer not null check(units between 0 and 7),
  phase text not null check(phase in ('STAGE','PREVIEW','APPLY')),
  generation bigint not null references otr_attachment.file_decisions(generation),
  digest text not null check(digest ~ '^[a-f0-9]{64}$'),
  created_at timestamptz not null default clock_timestamp(),
  primary key(actor,operation_id,phase)
);
create index file_admissions_window on otr_attachment.file_admissions(actor,created_at);
do $$ declare t text;
begin
 foreach t in array array['file_decisions','file_admissions'] loop
  execute format('alter table otr_attachment.%I enable row level security',t);
  execute format('revoke all on otr_attachment.%I from public, anon, authenticated, service_role, otr_trip_core_v2_writer',t);
  execute format('grant select,insert on otr_attachment.%I to otr_trip_core_v2_writer',t);
  execute format('create policy backend on otr_attachment.%I to otr_trip_core_v2_writer using(true) with check(true)',t);
 end loop;
end $$;
commit;

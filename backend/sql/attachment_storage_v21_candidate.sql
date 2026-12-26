-- Additive, closed by default. No historical asset rewrite or public RPC.
begin;
set local lock_timeout='5s';
create schema otr_attachment;
revoke all on schema otr_attachment from public;
grant usage on schema otr_attachment to otr_trip_core_v2_writer;

create table otr_attachment.stores (
 id text primary key check(id ~ '^[a-zA-Z0-9-]{1,64}$'),
 budget bigint not null check(budget between 1 and 10737418240),
 writable boolean not null default false
);
create table otr_attachment.placements (
 scope text not null check(scope ~ '^[a-f0-9]{64}$'),
 domain text not null check(domain in ('DOCUMENT','RECEIPT')),
 file_role text not null check(file_role='ORIGINAL'),
 store text not null references otr_attachment.stores,
 revision bigint not null default 1 check(revision>0),
 primary key(scope,domain,file_role)
);
-- A reservation owns an immutable object ID before any bytes arrive.
create table otr_attachment.objects (
 id uuid primary key default gen_random_uuid(),
 actor uuid not null references public.profiles(id),
 client_id text not null check(length(client_id) between 1 and 256),
 consent_generation bigint not null check(consent_generation>=0),
 operation_id uuid not null,
 intent text not null check(intent ~ '^[a-f0-9]{64}$'),
 scope text not null,
 domain text not null,
 file_role text not null,
 spec text not null check(spec='original'),
 trip_id uuid references public.trips(id),
 owner_id uuid not null references public.profiles(id),
 capacity_subject uuid,
 resource_id uuid not null,
 source_version integer not null check(source_version>0),
 store text not null references otr_attachment.stores,
 location_revision bigint not null default 1 check(location_revision>0),
 reserved integer not null check(reserved between 1 and 15728640),
 expires_at timestamptz not null,
 state text not null check(state in ('RESERVED','RECEIVING','VERIFIED','BOUND','REVOKED')),
 lease uuid,
 lease_until timestamptz,
 size_bytes integer check(size_bytes between 1 and reserved),
 sha256 text check(sha256 ~ '^[a-f0-9]{64}$'),
 media_type text,
 verified_at timestamptz,
 bound_at timestamptz,
 commit_intent text check(commit_intent ~ '^[a-f0-9]{64}$'),
 receipt_id uuid unique,
 created_at timestamptz not null default clock_timestamp(),
 unique(actor,operation_id),
 foreign key(scope,domain,file_role) references otr_attachment.placements,
 check(trip_id is not null or domain='DOCUMENT' and owner_id=actor),
 check((state='RECEIVING')=(lease is not null) and (lease is null)=(lease_until is null)),
 check((state in ('VERIFIED','BOUND','REVOKED'))=(verified_at is not null)
   and (verified_at is null)=(size_bytes is null) and (size_bytes is null)=(sha256 is null)
   and (sha256 is null)=(media_type is null)),
 check((state in ('BOUND','REVOKED'))=(bound_at is not null)
   and (bound_at is null)=(receipt_id is null) and (receipt_id is null)=(commit_intent is null))
);
create unique index unique_attachment_role on otr_attachment.objects
 (scope,domain,resource_id,source_version,file_role,spec) where state in ('BOUND','REVOKED');
create index attachment_store_bytes on otr_attachment.objects(store);
-- Pending copies and retained previous locations count against the target.
-- Only a verified CAS changes the active pointer. No online deletion privilege.
create table otr_attachment.copies (
 object_id uuid not null references otr_attachment.objects,
 store text not null references otr_attachment.stores,
 created_at timestamptz not null default clock_timestamp(),
 primary key(store,object_id)
);
create table otr_attachment.inbox (
 id uuid primary key,
 account_id uuid not null references public.profiles(id),
 object_id uuid not null unique references otr_attachment.objects(id),
 title text not null check(length(btrim(title)) between 1 and 200),
 revision bigint not null default 1 check(revision>0),
 hidden_at timestamptz,
 created_at timestamptz not null default clock_timestamp()
);
create index attachment_inbox_account on otr_attachment.inbox(account_id,created_at,id);
create function otr_attachment.guard_object() returns trigger language plpgsql set search_path=pg_catalog as $$
begin
 if tg_op='INSERT' then
  if new.state<>'RESERVED' or new.actor<>new.owner_id then raise exception 'RESERVATION_REQUIRED'; end if;
  return new;
 end if;
 if old.state in ('RESERVED','RECEIVING','VERIFIED') and old.expires_at<=clock_timestamp() and
    new.expires_at>clock_timestamp() and (old.lease_until is null or old.lease_until<=clock_timestamp()) and
    to_jsonb(old)-'expires_at'=to_jsonb(new)-'expires_at' then return new;end if;
 if (to_jsonb(old)-array['state','lease','lease_until','size_bytes','sha256','media_type','verified_at','bound_at','receipt_id','commit_intent','store','location_revision'])
   is distinct from (to_jsonb(new)-array['state','lease','lease_until','size_bytes','sha256','media_type','verified_at','bound_at','receipt_id','commit_intent','store','location_revision'])
 then raise exception 'ATTACHMENT_IDENTITY';end if;
 if old.state in ('RESERVED','RECEIVING') and new.state='RECEIVING' and
    (old.state='RESERVED' or old.lease_until<=clock_timestamp()) and old.expires_at>clock_timestamp()
    and (old.store,old.location_revision)=(new.store,new.location_revision) then return new;end if;
 if old.state='RECEIVING' and new.state='RESERVED' and
    to_jsonb(old)-array['lease','lease_until','state']=to_jsonb(new)-array['lease','lease_until','state'] then return new;end if;
 if old.state='RECEIVING' and new.state='VERIFIED' and old.expires_at>clock_timestamp()
    and (old.store,old.location_revision)=(new.store,new.location_revision) then return new;end if;
 if old.state='VERIFIED' and new.state='BOUND' and old.expires_at>clock_timestamp()
    and (old.store,old.location_revision,old.size_bytes,old.sha256,old.media_type,old.verified_at)=
        (new.store,new.location_revision,new.size_bytes,new.sha256,new.media_type,new.verified_at) then return new;end if;
 if old.state='BOUND' and new.state='REVOKED' and to_jsonb(old)-'state'=to_jsonb(new)-'state' then return new;end if;
 if old.state='BOUND' and new.store<>old.store and new.location_revision=old.location_revision+1 and
    to_jsonb(old)-array['store','location_revision']=to_jsonb(new)-array['store','location_revision'] then return new;end if;
 raise exception 'ATTACHMENT_TRANSITION';
end $$;
create trigger attachment_state before insert or update on otr_attachment.objects
 for each row execute function otr_attachment.guard_object();
create function otr_attachment.guard_inbox() returns trigger language plpgsql set search_path=pg_catalog as $$
begin
 if tg_op='UPDATE' and (new.id,new.account_id,new.object_id) is distinct from (old.id,old.account_id,old.object_id)
 then raise exception 'INBOX_IDENTITY';end if;
 if not exists(select 1 from otr_attachment.objects o where o.id=new.object_id and o.state='BOUND'
   and o.domain='DOCUMENT' and o.trip_id is null and o.resource_id=new.id
   and o.actor=new.account_id and o.owner_id=new.account_id)
 then raise exception 'INBOX_CUSTODY';end if;
 return new;
end $$;
revoke all on function otr_attachment.guard_inbox() from public;
create trigger inbox_scope before insert or update on otr_attachment.inbox
 for each row execute function otr_attachment.guard_inbox();
revoke all on all tables in schema otr_attachment from public,anon,authenticated,service_role,otr_trip_core_v2_gateway;
revoke all on function otr_attachment.guard_object() from public;
grant select on all tables in schema otr_attachment to otr_trip_core_v2_writer;
grant insert on otr_attachment.copies,otr_attachment.placements to otr_trip_core_v2_writer;
grant insert,update on otr_attachment.objects,otr_attachment.inbox to otr_trip_core_v2_writer;
do $$
declare t text;
begin
 foreach t in array array['stores','placements','objects','copies','inbox'] loop
 execute format('alter table otr_attachment.%I enable row level security',t);
 execute format('create policy backend on otr_attachment.%I to otr_trip_core_v2_writer using(true) with check(true)',t);
 end loop;
end $$;
commit;

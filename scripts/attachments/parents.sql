-- Disposable Unix socket fixture only. Never run in a linked database.
do $$begin
 if current_database() <> 'otr_attachment_fixture_v21' or inet_server_addr() is not null
 then raise exception 'ISOLATED_FIXTURE_REQUIRED'; end if;
end$$;
create table public.trips(id uuid primary key);
create table public.profiles(id uuid primary key);

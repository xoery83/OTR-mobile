"""Emit a private PG17 Core role fixture. No network, credentials or live schema writes."""
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys

here = Path(__file__).resolve().parent
root = here.parents[1]
pins = json.loads((here / "schema-fixture-pins.json").read_text())
gateway = "otr_trip_core_v2_gateway"
writer = "otr_trip_core_v2_writer"


def routine(signature):
    return signature.split("(")[0].split(".")[-1]


def catalog_query():
    # Run with the existing read-only catalog transport in small groups.
    for start in range(0, len(pins), 5):
        signatures = list(pins)[start:start + 5]
        names = ",".join("to_regprocedure('" + sig + "')" for sig in signatures)
        print("select proname,pg_get_functiondef(oid) as body from pg_proc "
              f"where oid in ({names});")


def definitions(directory):
    result = {}
    for sig, (expected, _, _) in pins.items():
        raw = (directory / (routine(sig) + ".sql")).read_bytes()
        if hashlib.sha256(raw).hexdigest() != expected:
            raise ValueError("SCHEMA_PREIMAGE_DRIFT " + sig)
        result[sig] = raw.decode() + ";"
    return result


def migrations():
    files = sorted((root / "supabase/migrations").glob("*.sql"))
    # The platform-wide activation inventory requires hosted extension roles.
    # Do not claim to exercise it in this local subset.
    files = [p for p in files if not p.name.startswith("20261005000200_")
             and p.name[:14] <= "20261220000100"]
    if len(files) != 109:
        raise ValueError("BASELINE_CHANGED")
    for path in files:
        print(path.read_text())
    dev = root / "supabase/dev-forward"
    folders = ["core-v2", "trip-create", "trip-metadata", "trip-destinations",
               "trip-normal-sync", "trip-sustained-sync", "manual-cloud"]
    files = sorted((p for folder in folders for p in (dev / folder).glob("20*.sql")
                    if "rollback" not in p.name and p.name[:14] <= "20261029000300"
                    and not p.name.startswith("20261029000200_")), key=lambda p: p.name)
    if len(files) != 12:
        raise ValueError("CORE_DELTA_CHANGED")
    for path in files:
        if path.name.startswith("20261024000200_"):
            pre = json.loads((root / "docs/ops/trip-p1-sustained-sync-20261024/SQL_PREIMAGE.json").read_text())
            for value in pre["functions"].values():
                print(value["definition"] + ";")
            for entry in pre["constraints"]:
                print("alter table public.{table} drop constraint {name}, add constraint {name} {definition};".format(**entry))
        if path.name[:14] in ("20261028000100", "20261028000200", "20261029000100"):
            # Recreate the historical function preimage for this delta only.
            previous = path.with_suffix(".rollback.sql").read_text()
            for body in re.findall(r"CREATE OR REPLACE FUNCTION .*?[$]function[$].*?[$]function[$]", previous, re.S):
                print(body + ";")
        print(path.read_text())


def emit(directory):
    verified = definitions(directory)
    print(r"""\set ON_ERROR_STOP 1
do $$begin
 if current_database() !~ '^isolated_[0-9]+$' or current_user <> 'postgres'
 or current_setting('server_version_num')::int/10000 <> 17
 or inet_server_addr() is not null or current_setting('listen_addresses') <> ''
 or current_setting('data_directory') !~ '^/private/tmp/tripxo-attachments[.][a-zA-Z0-9]+/fullpg/data$'
 or exists(select 1 from pg_roles where rolname in ('authenticated','otr_trip_core_v2_gateway'))
 or exists(select 1 from pg_class where relnamespace='public'::regnamespace)
 then raise exception 'FRESH_PRIVATE_FIXTURE_REQUIRED';end if;
end$$;
create role authenticator;
create role anon;
create role authenticated;
create role service_role bypassrls;
create role supabase_admin;
create role supabase_auth_admin;
create role supabase_storage_admin;
create schema extensions;
create schema auth;
create schema storage;
create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb,raw_app_meta_data jsonb);
create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
create table storage.objects(id uuid primary key,bucket_id text,name text,owner uuid,metadata jsonb);
grant usage on schema extensions,auth,storage to anon,authenticated,service_role;
create extension pgcrypto with schema extensions;
""")
    for sig, body in verified.items():
        if sig.startswith("auth."):
            print(body)
    migrations()
    print("""begin;
alter table auth.users add column is_anonymous boolean default false,
  add column deleted_at timestamptz, add column banned_until timestamptz;
alter table public.journey_members add column if not exists organizer_account_id uuid;
alter table public.trips add column if not exists lifecycle_state text not null default 'ACTIVE';
create schema otr_auth_guest_composite;
grant usage on schema otr_auth_guest_composite to otr_trip_core_v2_writer;
create table otr_auth_guest_composite.transaction_scopes(backend_pid int,transaction_id xid8,adoption_id uuid);
create table otr_auth_guest_composite.terminal_receipts(adoption_id uuid);
create table otr_auth_guest_composite.sealed_stages(adoption_id uuid,actor_account_id uuid,plan_text text);
alter role otr_trip_core_v2_gateway login connection limit 8;
""")
    for sig, body in verified.items():
        if sig.startswith("auth."):
            continue
        print(body)
        print(f"revoke execute on function {sig} from public,{writer},{gateway};")
        for role, allowed in zip([writer, gateway], pins[sig][1:]):
            if allowed:
                print(f"grant execute on function {sig} to {role};")
        if routine(sig) == "trip_core_authenticated_root_access":
            print(f"grant execute on function {sig} to authenticated;")
    for table in ("itinerary_events", "trip_document_visibility_people",
                  "trip_item_document_links", "trip_operational_documents"):
        print(f"create trigger trip_lifecycle_business_guard before insert or delete or update on public.{table}"
              " for each row execute function public.trip_lifecycle_business_guard();")
    print("""create trigger core_v2_deleted_item_guard before update on public.itinerary_events
 for each row execute function public.trip_core_guard_deleted_item();
commit;""")
    print(subprocess.check_output([sys.executable, str(here / "package-sql.py"), "forward-managed"], text=True))


if __name__ == "__main__":
    if sys.argv[1:] == ["--catalog"]:
        catalog_query()
    elif len(sys.argv) == 2:
        emit(Path(sys.argv[1]))
    else:
        sys.exit("usage: schema-fixture.py --catalog | PRIVATE_FUNCTION_DIRECTORY")

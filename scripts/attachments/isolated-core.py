"""Emit SQL only for a fresh socket-only PostgreSQL 17 synthetic fixture.

Use minimal parent tables, ACL functions and itinerary shape with the real
Document, receipt, read-state, custody schemas and writer guard preimage.
This does not qualify a full Supabase installation.
"""
from pathlib import Path
import re

root = Path(__file__).resolve().parents[2]
def read(file):
    return (root / file).read_text()

print("""
grant otr_trip_core_v2_writer to otr_trip_core_v2_gateway;
create table public.trip_event_operation_receipts(actor_account_id uuid,operation_key uuid);
grant select on public.trip_event_operation_receipts to otr_trip_core_v2_gateway;
create function public.trip_core_item_lifecycle_states(uuid,uuid) returns jsonb language sql as
$$select '{"tripState":"ACTIVE","deletedItemIds":[]}'::jsonb$$;
create table public.trip_core_activation_gate(singleton boolean,runtime_enabled boolean);
insert into public.trip_core_activation_gate values(true,true);
create function public.trip_core_event_row_valid(payload jsonb) returns boolean language sql as
$$select payload->>'experience_family' in ('P1','P2','P3','P4','P5','P6')$$;
create function public.trip_core_source_review_row_allowed(name,text,jsonb) returns boolean language sql as 'select false';
create schema auth;
create table auth.users(id uuid primary key);
create table public.trip_source_representations(id uuid primary key);
create table public.itinerary_events(id uuid primary key,trip_id uuid,owner_account_id uuid,
 experience_family text,semantic_revision integer,business_contract_version integer,
 hidden_at timestamptz,updated_at timestamptz);
insert into public.itinerary_events
select gen_random_uuid(),t,a,'P'||i,1,2,null,clock_timestamp()
from (select gen_random_uuid() t,gen_random_uuid() a from generate_series(1,128)) q
cross join generate_series(1,6) i;
create function public.trip_sustained_dev_scope_allowed(uuid,uuid,uuid,text) returns boolean
language sql as 'select exists(select 1 from public.trips where id=$2)';
create function public.trip_core_actor_has_trip(uuid,uuid) returns boolean
language sql as 'select exists(select 1 from public.profiles where id=$1)';
grant select on public.trips,public.profiles to otr_trip_core_v2_writer;
""")
foundation = read("supabase/migrations/20261011000100_trip_core_v2_foundation.sql")
print(read("docs/ops/trip-p1-sustained-sync-20261024/DEV_CORE_GUARD_PREIMAGE.sql") + ";")
for table in ("trip_operational_documents", "trip_item_document_links",
              "trip_booking_document_links", "trip_entitlement_document_links",
              "trip_document_visibility_people", "trip_core_read_state", "trip_core_command_receipts", "itinerary_events"):
    if table != "itinerary_events":
        print(re.search(r"create table public\." + table + r" \(.*?\n\);", foundation, re.S)[0])
    print(f"grant select,insert,update on public.{table} to otr_trip_core_v2_writer;")
    if table != "trip_core_read_state":
        print(f"create trigger core_v2_write_guard before insert or update or delete on public.{table} for each row execute function public.trip_core_guard_write();")
finite = read("supabase/dev-forward/core-v2/20261014000300_trip_core_v2_finite_activation_contract.sql")
i=finite.index("create function public.trip_core_finite_read_state_guard()")
print(finite[i:finite.index("execute function public.trip_core_finite_read_state_guard();",i)]+"execute function public.trip_core_finite_read_state_guard();")
for file in ["supabase/migrations/20261014000200_trip_document_private_reference_custody.sql",
             "supabase/migrations/20261110000100_trip_document_local_only_metadata.sql",
             "backend/sql/attachment_core_v21_candidate.sql"]:
    print(read(file))

# Only the isolated parent schema. The deployment uses existing AUTH V2 rows.
print("""
create table public.otr_mcp_managed_consents(
 id uuid primary key,session_key text unique,oauth_session jsonb,policy jsonb,
 state text,consent_expires_at timestamptz);
alter table public.otr_mcp_managed_consents add column status_bearer_expires_ms bigint,
 add column decided_at timestamptz default clock_timestamp();
create table auth.sessions(id uuid primary key,user_id uuid,oauth_client_id uuid,not_after timestamptz);
grant select(id,session_key,oauth_session,policy,state,consent_expires_at),
 update(state) on public.otr_mcp_managed_consents to otr_trip_core_v2_gateway;
alter table public.otr_mcp_managed_consents enable row level security;
create policy gateway_session on public.otr_mcp_managed_consents to otr_trip_core_v2_gateway
 using(session_user='otr_trip_core_v2_gateway' and current_user='otr_trip_core_v2_gateway'
 and ((session_key is null and oauth_session->>'issuer'='https://tuqigdxrvrerfewsxqgm.supabase.co/auth/v1')
 or (session_key is not null and state in ('SESSION_OPEN','REVOKED') and not oauth_session?'issuer')));
""")
status=read("supabase/dev-forward/mcp-connection-status/20261210000100_mcp_refreshed_status_bearer.sql")
print(status[status.index("CREATE OR REPLACE FUNCTION public.mcp_managed_connection_is_current("):status.rindex("COMMIT;")])
print(read("backend/sql/attachment_mcp_v21_candidate.sql"))

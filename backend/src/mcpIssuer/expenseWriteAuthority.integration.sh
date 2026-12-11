#!/usr/bin/env bash
set -euo pipefail

# Private disposable container. It publishes no database ports.
container=$(docker run --detach --network none --env POSTGRES_HOST_AUTH_METHOD=trust postgres:17.12-bookworm)
cleanup() { docker rm -f "$container" >/dev/null; }
trap cleanup EXIT
for ((attempt=0; attempt<30; attempt++)); do
  if docker exec "$container" pg_isready -h 127.0.0.1 -U postgres >/dev/null; then
    break
  fi
  sleep 1
done
run() { docker exec -i "$container" psql -Xq -U postgres -v ON_ERROR_STOP=1 "$@"; }
run <<'SQL'
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE SCHEMA auth;
CREATE TABLE auth.users (id uuid PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS 'SELECT NULL::uuid';
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS 'SELECT NULL::jsonb';
CREATE SCHEMA storage;
CREATE TABLE storage.buckets (
  id text PRIMARY KEY, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]
);
CREATE TABLE storage.objects (id uuid, bucket_id text, name text);
CREATE FUNCTION storage.foldername(text) RETURNS text[] LANGUAGE sql IMMUTABLE AS
  'SELECT string_to_array($1, ''/'')';
CREATE SCHEMA extensions;
CREATE ROLE otr_trip_core_v2_gateway NOLOGIN;
CREATE ROLE otr_trip_metadata_gateway NOLOGIN;
CREATE ROLE otr_trip_create_gateway NOLOGIN;
CREATE ROLE otr_mcp_operation_approval_gateway NOLOGIN;
CREATE TABLE public.otr_mcp_managed_consents (
  id uuid PRIMARY KEY, session_key text UNIQUE, state text, oauth_session jsonb,
  native_snapshot jsonb, policy jsonb, consent_expires_at timestamptz, decided_at timestamptz
);
SQL

for migration in supabase/migrations/202609*.sql; do
  run < "$migration"
done
for fixture in \
  supabase/migrations/20261211000100_mcp_oauth_issuer_state.sql \
  backend/src/mcpIssuer/writeAuthority.sql \
  backend/src/mcpIssuer/expenseWriteAuthority.sql \
  backend/src/mcpIssuer/expenseCommitEvidenceAuthority.sql \
  backend/src/mcpIssuer/paymentRecordWriteAuthority.sql \
  backend/src/mcpIssuer/expenseResolutionWriteAuthority.sql \
  backend/src/mcpIssuer/expenseWriteAuthority.integration.sql \
  backend/src/mcpIssuer/expenseResolutionWriteAuthority.integration.sql \
  backend/src/mcpIssuer/paymentRecordWriteAuthority.integration.sql
do
  run < "$fixture"
done

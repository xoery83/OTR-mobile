#!/usr/bin/env bash
set -euo pipefail

# Dedicated fixture database. Docker allocates a host port on loopback only.
qualification_password=$(openssl rand -hex 24)
container=$(docker run --detach --publish 127.0.0.1::5432 \
  --env POSTGRES_DB=mcp_issuer_status_test \
  --env POSTGRES_PASSWORD="$qualification_password" postgres:17.12-bookworm)
cleanup() { docker rm -f "$container" >/dev/null; }
trap cleanup EXIT

ready=false
for ((attempt=0; attempt<30; attempt++)); do
  if docker exec "$container" pg_isready -h 127.0.0.1 -U postgres -d mcp_issuer_status_test >/dev/null; then
    ready=true
    break
  fi
  sleep 1
done
if ! "$ready"; then
  echo "Disposable MCP connection Reader database did not start" >&2
  exit 1
fi

for fixture in \
  backend/src/mcpIssuer/connectionObservation.fixture.sql \
  supabase/migrations/20261211000100_mcp_oauth_issuer_state.sql \
  supabase/migrations/20261211000200_mcp_oauth_issuer_observations.sql \
  backend/src/mcpIssuer/identityAuthority.sql \
  backend/src/mcpIssuer/connectionObservationAuthority.sql \
  backend/src/mcpIssuer/writeAuthority.sql
do
  docker exec -i "$container" psql -Xq -U postgres -d mcp_issuer_status_test -v ON_ERROR_STOP=1 < "$fixture"
done
address=$(docker port "$container" 5432/tcp)
if [[ ! "$address" =~ ^127\.0\.0\.1:[0-9]+$ ]]; then
  echo "Disposable MCP connection Reader database must be loopback-only" >&2
  exit 1
fi
OTR_MCP_ISSUER_TEST_WRITE_LOCK=1 \
OTR_MCP_STATUS_ISOLATED_TEST_DB="postgres://postgres:$qualification_password@${address}/mcp_issuer_status_test?sslmode=disable" \
  node --import tsx backend/src/mcpIssuer/connectionObservation.integration.mts

# Exercise the fresh deployment DDL in a separate blank database.
docker exec "$container" createdb -U postgres mcp_consent_bootstrap_test
consent_sql() {
  docker exec -i "$container" psql -Xq -U postgres -d mcp_consent_bootstrap_test -v ON_ERROR_STOP=1
}
consent_sql <<'SQL'
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
CREATE TABLE public.trips(id uuid PRIMARY KEY);
CREATE SCHEMA mcp_oauth_state;
SQL
if consent_sql < deploy/mcp-issuer-candidate/isolated-consent.sql >/dev/null 2>&1; then
  echo "Fresh Consent must refuse an unqualified installation" >&2
  exit 1
fi
{
  printf "%s\n" "SET otr.mcp_candidate.install_scope='ISOLATED_CONSUMER_QA';" \
    "SET otr.mcp_candidate.approved_issuer='https://candidate.example.invalid';"
  cat deploy/mcp-issuer-candidate/isolated-consent.sql
} | consent_sql

consent_sql <<'SQL'
ALTER TABLE auth.users ADD COLUMN is_anonymous boolean NOT NULL DEFAULT false,
  ADD COLUMN deleted_at timestamptz, ADD COLUMN banned_until timestamptz;
CREATE TABLE public.trip_core_activation_gate(runtime_enabled boolean NOT NULL);
INSERT INTO public.trip_core_activation_gate VALUES (false);
CREATE TABLE public.journey_members(id uuid PRIMARY KEY, trip_id uuid, user_id uuid, status text);
CREATE TABLE public.journey_removed_users(trip_id uuid, user_id uuid);
CREATE TABLE public.trip_core_read_state(trip_id uuid PRIMARY KEY, epoch uuid, revision bigint, access_revision bigint);
CREATE TABLE public.trip_core_command_receipts(id uuid PRIMARY KEY, trip_id uuid, actor_account_id uuid, operation_id uuid, body jsonb);
CREATE ROLE otr_trip_core_v2_writer NOLOGIN;
ALTER ROLE otr_trip_core_v2_gateway NOINHERIT;
SQL
sed -n '/^create function public.trip_event_keys(/,/\$\$;$/p' \
  supabase/migrations/20261004000400_trip_event_command_foundation.sql | consent_sql
if consent_sql < deploy/mcp-issuer-candidate/isolated-member-reader.sql >/dev/null 2>&1; then
  echo "Fresh MemberAccess Reader must refuse an unqualified installation" >&2
  exit 1
fi
for issuer in 'https://foreign.example.invalid' 'https://candidate.example.invalid'; do
  if {
    printf "%s\n" "SET otr.mcp_candidate.install_scope='ISOLATED_CONSUMER_QA';" \
      "SET otr.mcp_candidate.approved_issuer='$issuer';"
    cat deploy/mcp-issuer-candidate/isolated-member-reader.sql
  } | consent_sql; then
    [[ "$issuer" == 'https://candidate.example.invalid' ]]
  else
    [[ "$issuer" == 'https://foreign.example.invalid' ]]
  fi
done
consent_sql < backend/src/mcpIssuer/isolatedMemberReader.integration.sql
consent_sql <<'SQL'
INSERT INTO public.otr_mcp_managed_consents
  (id, secret_hash, oauth_session, native_snapshot, policy, state, challenge_expires_at, consent_expires_at)
VALUES (gen_random_uuid(), repeat('a',64), '{"issuer":"https://foreign.example.invalid"}', '{}', '{}',
        'SESSION_OPEN', now(), now());
SET ROLE otr_candidate_consent_gateway;
DO $scope$
BEGIN
  IF EXISTS (SELECT 1 FROM public.otr_mcp_managed_consents) THEN
    RAISE EXCEPTION 'Cross-issuer Consent is visible';
  END IF;
  BEGIN
    INSERT INTO public.otr_mcp_managed_consents
      (id, secret_hash, oauth_session, native_snapshot, policy, state, challenge_expires_at, consent_expires_at)
    VALUES (gen_random_uuid(), repeat('a',64), '{"issuer":"https://foreign.example.invalid"}', '{}', '{}',
            'SESSION_OPEN', now(), now());
    RAISE EXCEPTION 'Cross-issuer Consent was accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  INSERT INTO public.otr_mcp_managed_consents
    (id, secret_hash, oauth_session, native_snapshot, policy, state, challenge_expires_at, consent_expires_at)
  VALUES (gen_random_uuid(), repeat('a',64), '{"issuer":"https://candidate.example.invalid"}', '{}', '{}',
          'SESSION_OPEN', now(), now());
  UPDATE public.otr_mcp_managed_consents SET state='REVOKED', revoked_at=now();
  IF (SELECT count(*) FROM public.otr_mcp_managed_consents WHERE state='REVOKED') <> 1 THEN
    RAISE EXCEPTION 'Exact Issuer Consent could not be revoked';
  END IF;
  BEGIN
    UPDATE public.otr_mcp_managed_consents SET policy='{}' WHERE false;
    RAISE EXCEPTION 'Consent role can overwrite approved policy';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM id FROM public.trips LIMIT 0;
    RAISE EXCEPTION 'Consent role can read Trips';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END
$scope$;
SQL

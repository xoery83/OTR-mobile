#!/usr/bin/env bash
set -euo pipefail

# The source and restore target are empty databases in a disposable container.
owner_password=$(openssl rand -hex 24)
issuer_password=$(openssl rand -hex 24)
container=$(docker run --detach --publish 127.0.0.1::5432 \
  --env POSTGRES_USER=labowner --env POSTGRES_DB=mcp_issuer_test \
  --env POSTGRES_PASSWORD="$owner_password" postgres:17.12-bookworm)
cleanup() { docker rm -fv "$container" >/dev/null; }
trap cleanup EXIT

ready=false
for ((attempt=0; attempt<30; attempt++)); do
  if docker exec "$container" pg_isready -h 127.0.0.1 -U labowner -d mcp_issuer_test >/dev/null; then
    ready=true
    break
  fi
  sleep 1
done
if ! "$ready"; then
  echo "Disposable MCP OAuth restore database did not start" >&2
  exit 1
fi

address=$(docker port "$container" 5432/tcp)
if [[ ! "$address" =~ ^127\.0\.0\.1:[0-9]+$ ]]; then
  echo "Disposable MCP OAuth restore database must be loopback-only" >&2
  exit 1
fi

source_sql() {
  docker exec -i "$container" psql -Xq -U labowner -d mcp_issuer_test -v ON_ERROR_STOP=1
}
source_sql <<'SQL'
CREATE ROLE postgres NOLOGIN;
SQL
for fixture in \
  backend/src/mcpIssuer/connectionObservation.fixture.sql \
  supabase/migrations/20261211000100_mcp_oauth_issuer_state.sql \
  supabase/migrations/20261211000200_mcp_oauth_issuer_observations.sql \
  supabase/migrations/20261212000100_mcp_oauth_grant_issuance.sql \
  supabase/migrations/20261212000200_mcp_connection_revocation.sql \
  backend/src/mcpIssuer/identityAuthority.sql \
  backend/src/mcpIssuer/connectionObservationAuthority.sql
do
  source_sql < "$fixture"
done
source_sql <<SQL
CREATE ROLE local_issuer LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD '${issuer_password}';
GRANT otr_mcp_oauth_state TO local_issuer;
CREATE DATABASE mcp_issuer_restored;
SQL

OTR_MCP_ISSUER_TEST_PG_CONTAINER="$container" \
OTR_MCP_ISSUER_ISOLATED_TEST_DB="postgres://local_issuer:${issuer_password}@${address}/mcp_issuer_test?sslmode=disable" \
OTR_MCP_ISSUER_BACKUP_SOURCE="postgres://labowner:${owner_password}@${address}/mcp_issuer_test?sslmode=disable" \
OTR_MCP_ISSUER_BACKUP_TARGET="postgres://labowner:${owner_password}@${address}/mcp_issuer_restored?sslmode=disable" \
  node --import tsx backend/src/mcpIssuer/restore.integration.mts

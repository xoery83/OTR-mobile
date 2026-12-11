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

#!/bin/sh
# Refuse drift in the lockfile verified against the Sydney Auth dependency image.
set -eu
umask 077
out=${1:?provide a new private output directory}
case "$out" in /*) ;; *) exit 2 ;; esac
echo '44e3915c0bc6e0242a1b586005140a0532ea58ebc19f664882bce882e840a980  backend/src/mcpIssuer/package-lock.json' | shasum -a 256 -c -
mkdir "$out"
node backend/src/mcpIssuer/build.mjs "$out/index.mjs" --shared-dev
node scripts/auth/build-oauth-consent.mjs "$out/browser.mjs"
cp backend/src/mcpIssuer/start.mjs backend/src/mcpIssuer/package*.json "$out/"
cp deploy/mcp-issuer-candidate/config.mjs deploy/mcp-issuer-candidate/shared-dev-config.mjs deploy/mcp-issuer-candidate/check-ingress.mjs "$out/"
cp scripts/attachments/Dockerfile.issuer-candidate "$out/Dockerfile"
(cd "$out" && node --check index.mjs && shasum -a 256 ./*.mjs ./package*.json)

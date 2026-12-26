#!/bin/sh
# Produce a standalone candidate with the same paths as loadMcpQaRuntime.
# Run from repository root with lockfile dependencies installed for root,
# mcp and browser/auth-consent. Do not put service configuration in this tree.
set -eu
umask 077
package_dir=${1:?provide a new private output directory}
case "$package_dir" in /*) ;; *) echo "absolute path required" >&2; exit 2 ;; esac
mkdir "$package_dir"
npm run backend:build
npm run backend:build:capture
mkdir -p "$package_dir/mcp/managed-dev/runtime" "$package_dir/mcp/managed-dev/docs/mcp/beta-layer2" "$package_dir/mcp/managed-dev/docs/mcp/beta-contract-v1.1"
cp dist/server.mjs dist/server-capture.mjs "$package_dir/"
for layer in beta-layer2 beta-contract-v1.1; do cp "docs/mcp/$layer/GUIDE.md" "$package_dir/mcp/managed-dev/docs/mcp/$layer/"; done
node_modules/.bin/esbuild mcp/managedDevBeta.ts --bundle --loader:.png=dataurl --platform=node --target=node24 --format=esm --alias:@=./src --alias:expo-crypto=./backend/src/headlessExpoCrypto.ts --external:react-native '--external:expo-*' --external:expo/fetch --outfile="$package_dir/mcp/managed-dev/runtime/managed-dev-beta.mjs" --banner:js='import { createRequire as __tripxoCreateRequire } from "node:module"; const require = __tripxoCreateRequire(import.meta.url);'
mkdir -p "$package_dir/mcp/beta-contract-v1"
cp docs/mcp/beta-contract-v1/CAPABILITY_REGISTRY_V1.json "$package_dir/mcp/beta-contract-v1/"
cp docs/mcp/beta-layer2/tool-planning.schema.json "$package_dir/mcp/managed-dev/"
node_modules/.bin/esbuild "$(node -p "require.resolve('ajv')")" --bundle --platform=node --format=cjs --target=node24 --outfile="$package_dir/mcp/managed-dev/runtime/node_modules/ajv/index.js"
node --input-type=module -e 'const m=await import(process.argv[2]); if (typeof m.createManagedDevConfiguredHost!=="function") process.exit(1); console.log("managed host export OK")' smoke "$package_dir/mcp/managed-dev/runtime/managed-dev-beta.mjs"
node scripts/auth/build-oauth-consent.mjs "$package_dir/mcp/managed-dev/runtime/consent-app.js"
node --check "$package_dir/server.mjs"
node --check "$package_dir/server-capture.mjs"
(cd "$package_dir" && find . -type f | LC_ALL=C sort | xargs shasum -a 256)

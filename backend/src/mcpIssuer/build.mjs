import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const directory = fileURLToPath(new URL(".", import.meta.url));
const repository = resolve(directory, "../../..");
const target = resolve(
  process.argv[2] ?? resolve(repository, "dist/mcp-issuer/index.mjs"),
);
const require = createRequire(resolve(repository, "package.json"));
const { build } = require("esbuild");
const sharedDev = process.argv[3] === "--shared-dev";
if (process.argv[3] && !sharedDev) throw Error("Unknown MCP issuer build target.");

await build({
  absWorkingDir: repository,
  stdin: {
    contents: [
      "provider.mjs",
      "candidate.mjs",
      "listener.mjs",
      "issuerHttp.mjs",
      "bearer.mjs",
      "browserSession.ts",
      "brandedBrowser.mjs",
      "interaction.mjs",
      "resourceHost.ts",
      "authority.ts",
      "authorization.ts",
      "pgAdapter.ts",
      "connectionReader.ts",
      "consent.ts",
      "identity.ts",
      "l3Authority.ts",
      "deploymentPorts.ts",
      "nativeBackend.ts",
    ]
      .map((file) => "export * from " + JSON.stringify("./" + file))
      .concat(
        'export { createManagedOAuthConsent } from "../auth/managedOAuthConsent.ts"',
        'export { createTripPgConnection, createTripMetadataPgConnection, createCorePgConnection, createMcpOperationApprovalPgConnection, createMcpExpenseWriterPgConnection, createMcpCandidateConsentPgConnection } from "../tripCoreV2PgConnection.ts"',
        'export { createTripPgStorage, createTripParentReceiptPgReader } from "../tripCreatePgStorage.ts"',
        'export { createTripMetadataV2PgStorage } from "../tripMetadataV2PgStorage.ts"',
        'export { createCorePgHttpConnection } from "../tripCoreV2PgHttpConnection.ts"',
        'export { createSupabaseMcpCandidateGateway } from "../supabaseGateway.ts"',
        'export { createIsolatedAccountProfileBootstrapPort } from "../accountProfileBootstrap.ts"',
        'export { protectedSupabaseHosts } from "../isolatedSupabase.ts"',
        'export { assertMcpIssuerExpenseWriterReady } from "./expenseWriter.ts"',
        'export { createRateDemandScanner } from "../rateDemandScanner.ts"',
        'export { betaCapabilities } from "../../../mcp/beta.ts"',
      )
      .concat(sharedDev ? [
        'export { createSupabaseMcpSharedDevGateway } from "../supabaseGateway.ts"',
        'export { createSharedDevMcpAccountProfileBootstrapPort } from "../accountProfileBootstrap.ts"',
        'export { sharedDevMcpAuthOrigin } from "../sharedDevMcpTransport.ts"',
      ] : [])
      .join("\n"),
    resolveDir: directory,
  },
  outfile: target,
  bundle: true,
  platform: "node",
  target: "node24",
  format: "esm",
  alias: { "@": "./src", "expo-crypto": "./backend/src/headlessExpoCrypto.ts" },
  external: ["react-native", "expo-*", "expo/fetch", "oidc-provider"],
  loader: { ".png": "dataurl" },
  banner: {
    js: 'import { createRequire as makeRequire } from "node:module";const require=makeRequire(import.meta.url);',
  },
  plugins: [
    {
      name: "embed-mcp-resource-text",
      setup(builder) {
        builder.onLoad({ filter: /\/(mcp|docs\/mcp)\/.*\.ts$/ }, ({ path }) => {
          if (path.includes("/node_modules/")) return;
          const input = readFileSync(path, "utf8");
          let contents = input.replace(
            /readFileSync\(\s*new URL\("([^"]+)", import\.meta\.url\),\s*"utf8",?\s*\)/g,
            (_call, relative) =>
              JSON.stringify(
                readFileSync(new URL(relative, pathToFileURL(path)), "utf8"),
              ),
          );
          // The existing validator loads AJV v6 through createRequire. Bundle that exact dependency.
          if (path.endsWith("/docs/mcp/beta-layer2/schema/validate.ts")) {
            contents = contents
              .replace(
                /const require = createRequire\(import\.meta\.url\),\s*Ajv = require\("ajv"\);/,
                'import Ajv from "ajv";',
              )
              .replace(
                "if (process.argv[1] === fileURLToPath(import.meta.url)) {",
                "if (false) {",
              );
          }
          if (contents !== input) return { contents, loader: "ts" };
        });
      },
    },
  ],
});

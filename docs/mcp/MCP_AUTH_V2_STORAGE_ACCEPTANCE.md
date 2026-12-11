# MCP-AUTH-V2 full Storage credential acceptance

Status **15 full Storage/RLS checks passed in a disposable local environment**. See [runtime evidence](MCP_AUTH_V2_LOCAL_STORAGE.json). The earlier PoC loaded the Storage JWT plugin only. This harness targets the full Storage server with official PostgreSQL migrations, a private RLS bucket, and the file object backend. Three harness tests pass with in-memory responses. They establish assertion behavior only.

## Pinned runtime

Use official [Supabase Storage v1.109.0](https://github.com/supabase/storage/releases/tag/v1.109.0), the version previously used for the separate JWT plugin test. The checked source archive has SHA-256 `b11cfcc198988df2a5d560876ee0466c750685e40c1ad7cc5b9ba0c49ee4138f`. Build with its shipped lockfile, the Node ≥26/npm ≥12.2.1 runtime requirements, and the native `fs-xattr` dependency required by the file backend. Use an xattr-capable temporary directory. The optional native launcher starts the actual `dist/start/server.js` on loopback and accepts only a temporary plain PostgreSQL database named `mcp_issuer_test`. No Storage VM or service needs to be installed permanently.

Source build in a fresh, unpacked official release directory, using the release's native build prerequisites. Check the archive checksum before unpacking. If the packaged dependencies or native addon cannot be built on the host, build with the release Dockerfile on an authorized isolated runtime and record the image digest for repeatability. The HTTP checks use the same API either way.

```sh
node -v
npm -v
npm ci --ignore-scripts
npm rebuild fs-xattr
npm run build
```

## Disposable validation

1. Create a fresh loopback PostgreSQL cluster and database `mcp_issuer_test`, using a generated password and role `postgres`. Start the local Supabase Auth version used in the candidate, with an ephemeral 32-byte HS256 secret encoded as 64 hex characters. Configure ordinary GoTrue login against this database. Ensure the fixture has `auth.uid()` from the local Auth schema, matching the official request claim behavior. Never use the production JWT secret or actual Account IDs. Start the isolated issuer with its own signing and database material.
2. Start the full Storage API against that same cluster with only its Auth signing secret. Use the `withIsolatedStorageApi` helper or the equivalent upstream single-tenant file configuration. Supply an unused loopback port and the built upstream release. Its startup applies official Storage migrations. Run `storageAcceptance.sql` from the caller's in-process setup or local `psql` once after readiness. The fixture requires default Auth roles, verifies Storage RLS is enabled and adds an owner-only private bucket. Reusing an existing bucket or database fails. Keep auth and issuer tokens only in memory.
3. Register two disposable Accounts using the real local Auth login flow. Acquire real opaque MCP access and refresh credentials, plus its separate OIDC ID token. Confirm the issuer credentials work in their own expected roles before Storage testing and record that evidence separately. Pass the two first-party account/token pairs and the three issuer credentials directly into the exported assertion function. The interface accepts the fields below.

```js
await withIsolatedStorageApi(
  { node26, sourceRoot, databaseUrl, authJwtSecret, port },
  async (origin) => {
    await applyStorageFixtureToDisposableDatabase();
    const checks = await assertStorageCredentialIsolation({
      origin,
      owner: { accountId: ownerAccountId, accessToken: ownerAuthToken },
      other: { accountId: otherAccountId, accessToken: otherAuthToken },
      mcp: { accessToken, refreshToken, idToken },
    });
    return checks;
  },
);
```

## Pass conditions

- Authorized Storage POST succeeds and an authenticated read returns the exact bytes.
- The other real first-party Account can neither read the existing private object nor create an object in the owner's folder. This exercises Storage RLS under the ordinary authenticated role.
- MCP access, refresh and ID credentials each fail both read and write with expected Storage error codes. Generic server failures, timeouts, redirects and wrong-route 404s do not count.
- The owner confirms each denied write left no object and the original contents are unchanged. Keep only the 15 case labels, HTTP status codes, official Storage error codes, server/image version and run time. Dispose of the local cluster and files after the run.

The full runtime was built from the checksum-verified archive and upstream lockfile using temporary Node 26.15.0 and npm 12.2.1, with the native file backend. The official Storage server applied its migrations on loopback. Real GoTrue sessions passed the owner controls, a separate account was denied by RLS, and all MCP credential variants were refused. Independent reads confirmed continued access and no denied-write side effects. The test did not access Sydney or qualify its configured bucket policies.

# Platform-neutral MCP resource audience — 30 November 2026 NZDT

Status: **LOCAL_BOUNDARY_VERIFIED / ISSUER_RESOURCE_BINDING_REQUIRED**.
Source baseline: GitHub Main `4839743d2a2716def9b4aebde65430b28929b97f`.
Business DRI: MCP; issuer contract: Auth / Supabase; Hosted changes: Root2;
Main integration: Native V2. This packet does not request a deployment or window.

## Finding and minimum repair

Reuse the current Supabase issuer, registered OAuth clients, canonical resource
`https://api-dev.xoery.art/mcp`, normal OTR Consent and owning Account/Trip ACL.
The existing platform-neutral managed runtime already accepts an issuer-verified
client without a vendor-specific configured ID on its persistent path. Registration
alone does not supply business authorization. Runtime configuration and issuer
registration readiness must be qualified separately; neither is inferred from source.

Auth supplied the archived owning Hook at
`/Users/xoery/Project/otr-mobile-import/mcp-beta-hosted-preflight-20261118/managed-dev-oauth-aud/HOOK_FORWARD.sql`:
SHA-256 `47e04be9ae501e610b8104fe701893fe78d94f59fc0f9c7a4c610616528d756a`.
Its `public.otr_mcp_managed_resource_aud(jsonb)` rewrites audience only for the
original registered client. Other clients pass through. This is an archived source
fact, not a fresh assertion about the installed function or current client grants.
The SQL was read as text, never executed or copied into an installation candidate.

The smallest general repair belongs in the **existing issuer**:

1. Bind the validated authorization `resource` to the issued OAuth session.
2. Derive the access-token audience from that binding during code exchange and
   refresh. A refresh cannot add/change resource authority; omit-resource behavior
   must retain the original binding. Validate both form and JSON token requests.
3. Leave first-party sessions, original client registration and ordinary OTR
   permissions intact. Preserve original receipts; do not replay any operation.
4. Agree the signed audience representation with the managed reader before release.
   The current reader accepts the exact resource string or singleton array. The
   upstream proposal's `[authenticated, resource]` form is currently rejected.
   This packet records that incompatibility, without silently widening validation.
5. Only after issuer support is proven, replace the historical client-specific
   Hook behavior with the agreed resource-based policy. Keep the old ChatGPT flow
   usable throughout the qualified transition. Do not silently retarget existing
   sessions lacking a resource binding; use normal reauthorization if necessary.

No safe production OTR-only Hook change has been established: the documented Hook
input lacks a verified requested resource. Two authorizations for the same client,
account and scopes but different resources can expose the same relevant Hook input.
Neither `client_id`, OIDC scope, redirect hostname, user metadata nor a model's
claim distinguishes their authority. Inferring MCP audience from those values
would replace issuer resource binding with an assumption. Adding a Claude client
ID to the old Hook would perpetuate the same limit, not solve general interoperability.

## Official evidence and limits

- [MCP authorization specification](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization):
  resource indicators belong in authorization/token requests; the resource server
  must validate its audience. Ordinary identity tokens cannot substitute for that.
- [Supabase token security](https://supabase.com/docs/guides/auth/oauth-server/token-security)
  documents default `authenticated` audience and custom-token Hooks. OIDC identity
  scopes do not confer database/business permissions.
- [Custom Access Token Hook](https://supabase.com/docs/guides/auth/auth-hooks/custom-access-token-hook)
  documents claims and authentication method, but no issuer-validated resource input.
- Public [GoTrue exchange handler](https://github.com/supabase/auth/blob/master/internal/api/oauthserver/handlers.go#L229-L460)
  inspected on 30 November: the form parser omits resource assignment; exchange
  checks the parsed resource but passes client and scopes into issuance, then
  consumes the authorization record. Refresh passes the client, not the resource.
  The [session model](https://github.com/supabase/auth/blob/master/internal/models/sessions.go#L74-L95)
  has client/scopes but no resource field. These moving upstream sources do not
  identify the deployed Shared DEV version.
- [Upstream PR #2894](https://github.com/supabase/auth/pull/2894), observed **Open**,
  proposes session resource persistence, code/refresh audience binding and token
  request checks. Its proposed audience includes both the default and resource
  audiences. It also has a reported migration-version collision. It is a useful
  owning design reference, **not** a merged, deployed or qualified OTR fix.

## Claude issuer qualification · 11 December 2026 NZDT

An isolated PostgreSQL 16.16 run used the exact [upstream candidate](https://github.com/supabase/auth/pull/2894)
`e26fc1e25cb4411a23a8b0832ecfe1a6b2067e39` and the public
[Auth v2.199.0 release](https://github.com/supabase/auth/releases/tag/v2.199.0).
The release is a compatibility baseline for this test. The Sydney issuer version
and rollout path require separate owning readback.

| Check | Result |
| --- | --- |
| Fresh database, exact upstream candidate | All 8 token resource cases and the OAuth Server package passed. The package reported 168 passing named tests and subtests. Code exchange and refresh retained the issued resource in a two-entry audience. |
| Upgrade from v2.199.0, upstream migration ID unchanged | The migration command exited successfully. Catalog readback still showed no `auth.sessions.resource`. Version `20261030120000` was already recorded by the release's SAML migration. |
| v2.199.0 plus upstream diff with a provisional unique migration ID | Readback showed both original release migration versions, the new migration and nullable `auth.sessions.resource`. The OAuth Server package passed all 168 named tests and subtests. |
| Resource-only signing experiment on the upgraded database | The managed MCP verifier contract requires the exact signed resource. This probe tested issuer signing only. Issuing the session's resource as the sole audience passed the OAuth Server package again. The ordinary unbound audience regression also passed. |
| Issuer routes with resource-only tokens | A manually registered public fixture client with dynamic registration disabled used the actual `POST /oauth/token` route for an S256 code exchange and refresh. Both tokens had the singleton signed resource. Real `GET /oauth/userinfo` and `GET /user` handlers accepted each token and returned the same synthetic Account. The authorization approval row was a local fixture. The test used the issuer's asymmetric test configuration for OpenID signing. |

The reproducible upstream checks use the package
`go test -count=1 ./internal/api/oauthserver` against an isolated database
initialized with `hack/init_postgres.sql` and migrated with
`go run main.go migrate -c hack/test.env`. The temporary release-based
variant applies the recorded upstream diff, then renumbers only the new
resource migration and its SQL markers. The signing experiment replaces the
addition of the persisted resource to the audience with a singleton resource
audience. Only its four resource-bearing audience assertions change. The
unbound assertion retains the normal audience.

Independent Auth review confirmed that the upstream dual audience deliberately
retains ordinary Data API compatibility and is incompatible with the current
managed MCP exact-audience profile. The issuer identity reads identify the
Account. They do not prove eligibility for a first-party business route.
The publication catalog's separate token validation uses issuer `getUser`
and needs qualification alongside Core, Consent, Reader and direct Data API
policies with actual issuer-signed tokens.

**Shared DEV gate remains open.** The resource-only experiment did not exercise
the real Claude client, Sydney deployment, Cloud Consent, revoke, or Trip access.
An owning candidate must scope the audience policy to the canonical resource
bound by the issuer, qualify first-party and Data API isolation, and prove
existing ChatGPT compatibility before activation. The provisional migration
identifier is for the isolated experiment only.

## Actual isolated reproduction

`mcp/managedNativeAvailability.test.ts` uses the real
`createManagedDevConfiguredHost → managedNativeAuthorization` path, local ES256
signatures and stubbed issuer/JWKS/Consent dependencies. Every provider fetch is
stubbed; unknown targets throw. No real token, login, client registration, Guide,
SQL, business dispatch or network dependency is used.

| Synthetic signed input | Fixed-client config | Registered-client config | Result |
| --- | --- | --- | --- |
| `aud=canonical MCP resource` | Tested | Tested | Normal missing-Consent continuation; no tool execution |
| `aud=authenticated` | Tested | Tested | 401 before Consent or Backend binding |
| Foreign resource | — | Tested | 401 before Consent or Backend binding |
| `[authenticated, canonical resource]` | — | Tested | 401; current exact-audience compatibility limit |

The registered client IDs are random, with no vendor allowlist. Normal first-party
Consent and outage/denial tests in the same suite remain green. Public tool
discovery alone is not proof of a resource-bound token; the positive cases use
`tools/call` to exercise the actual authorization and missing-Consent boundary.

Reproduce from this checkout:

```sh
node_modules/.bin/vitest run --config mcp/vitest.config.mts --configLoader runner mcp/managedNativeAvailability.test.ts --no-cache --reporter=dot --silent
node_modules/.bin/tsc --noEmit -p mcp/tsconfig.json
```

Result: 31 tests PASS (six added boundary cases); MCP TypeScript PASS.
These tests prove resource-server behavior; they do not execute
GoTrue, the SQL Hook, refresh issuance or an actual ChatGPT/Claude client.

## One precise owning handoff

Independent Auth review: **NO_BLOCKER** for test/evidence candidate
`666a19793c5ce7ad70c73e528a0c9337624ccc6c`, chat
`01a1803b-c5a7-7ab0-a90f-fb4f87609201`, completed 30 November 2026.
The reviewer read the fixed diff and adjacent owning chain, confirmed the issuer
binding gap and exact multi-audience rejection, and found no existing safe Hook
input, grant-list projection or OTR Consent record that restores the missing
issuer binding. The review did not rerun tests or validate Hosted issuance.
The later test-comment clarification changes no behavior.

Request `MCP-RESOURCE-AUDIENCE-20261130`, same work item; no second auth system:

- **Auth / issuer:** establish the deployed issuer's existing supported mechanism
  for session-bound resource issuance, or confirm the upstream capability is absent.
  Supply its fixed version/source, approved audience shape and code/refresh negative
  tests. A public upstream proposal alone is insufficient. No credential inspection
  or protected execution is requested by this packet.
- **MCP:** adapt only the actual agreed audience reader if necessary, with missing
  resource, foreign audience, wrong client/account/session, revoked Consent and
  refresh regression cases. Until then, retain current fail-closed behavior.
- **Root2:** after the owning fix and independent review, separately qualify the
  minimal issuer/runtime change and recovery. PR11's current Writer is untouched.
- **Consumer acceptance later:** preserve existing ChatGPT; qualify one new normal
  registered client through code+PKCE and resource-bound refresh, normal Consent,
  one authorized read and revocation. No write is needed to qualify this boundary.

| Delivery level | Current evidence |
| --- | --- |
| Implementation | Platform-neutral managed source already on baseline Main; no production logic change in this packet |
| Functional acceptance | Six new real-handler isolated cases, suite PASS; issuer/live consumer NOT_TESTED |
| Independent visual acceptance | NOT_RUN; no UI change or browser action |
| Main integration | Baseline is Main; this test/evidence candidate awaits Native review/integration |
| Remaining external dependency | Issuer resource/session/refresh binding, then separately qualified Hosted/consumer acceptance |

## Simplification

Reuse one issuer, existing registration and OTR Consent/ACL. No new gateway,
client-vendor allowlist, grant database, tool pipeline or broad retest. Keep strict
audience verification, account isolation, original operations and deployment authority.

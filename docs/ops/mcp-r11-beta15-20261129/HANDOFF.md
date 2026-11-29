# R11 / BETA15 — distinguish unavailable authorization from rejection

Baseline: GitHub Main `ab79c15c148d0bd63bfa40b844a961eada3e2961`.
Candidate branch: `codex/mcp-r11-transport-20261129`.
Native V2 remains the only Main integrator. No Hosted changes are included.

## Native review correction / actual runtime mount

Native rejected the first `f1efbc2d` candidate as incomplete for R11: the actual
`backend/src/mcpQaRuntime.ts` → `createManagedDevConfiguredHost` →
`managedNativeAuthorization.authorize` chain bypassed the lower-level OAuth fix.
That finding is addressed in this replacement combined candidate, based on the
same Main. Do not integrate the superseded candidate alone.

The managed JWT catch now uses the same explicit credential-error classifier as
the lower-level authorizer. JWKS network/timeout/non200/malformed responses
propagate sanitized unavailability instead of becoming401. In `liveAccount`,
malformed successful userinfo JSON (including null) is no longer indistinguishable
from an explicit issuer denial.401/403 retain a separate absent result; malformed
profile JSON also fails unavailable. Foreign identities, revoked/invalid Consent,
invalid signatures and real issuer denial still fail closed.

Twenty-four new tests instantiate **createManagedDevConfiguredHost itself**, stub
fetch only locally, verify the genuine remote-JWKS path and userinfo/profile reads,
and observe HTTP results. They include valid tools/list through current private
Consent, foreign-account denial and no backend dispatch on all failure cases.

## Shared-helper Consent POST regression correction

Native's second review found `readAuth` also serves browser POST `/oauth/consent`:
the new typed unavailable error was not recognized by its old message-only catch.
On `1119a1af` plus new tests, configured-Host issuer429/500/503 each reproduced403
instead of503. An explicitly anonymous valid issuer profile reproduced503 instead
of401. The raw focused pre-fix run is in CONSENT_POST_REGRESSION_BEFORE.log.

The existing catch now recognizes `OAuthDependencyUnavailable` and retains503 plus
sanitized failure classification. It never proceeds to inspect/decide on failure.
The user projection accepts an explicit boolean anonymity field, then reuses the
existing `classifySupabaseAuthAccount`/`isNormalAccount` rejection; anonymous stays
unauthorized401, while malformed profiles remain unavailable503. No role, scope,
write or permission is added. Seven additional configured-Host tests cover those
three outages, explicit issuer401/403 denial, valid inspect-only and anonymous profile.

## Proven defect and minimal repair

`createBetaPrincipalVerifier` flattened issuer network failure, bounded timeout,
rate limiting and 5xx into `null`. `createOAuthAuthorizer` also flattened unavailable
key lookup/port binding into `null`. The existing MCP handler consequently returned
401/AUTH_REQUIRED and could report AUTH_GRANT_REJECTED for an unavailable dependency.
The synthetic HTTP-level reproducer observed 401 for issuer429/500/503 and network failure
before the repair. This is a code-level reproduction, not exact attribution of a
historical consumer incident.

The shared authorization path now propagates a sanitized unavailable error to the
existing handler's 503/MCP_REQUEST_UNAVAILABLE response. Signature/claim/schema
validation failures, unknown signing key, missing/expired scope and explicit
issuer401/403 still fail closed; denied/foreign/revoked grants still bind no ports.
No new route, permission, retry, session or confirmation mechanism is introduced.
Response cancellation on issuer rejection is best effort and cannot hold the check open.

## Acceptance levels

- **Implementation:** local combined candidate, three runtime files and two synthetic test files.
- **Functional acceptance:** 129 tests / eight suites PASS; 35 new HTTP authorization
  cases cover configured managed Host and lower-level authorization, explicit
  denial,429/5xx, network failure, abort-ignoring ten-second
  verifier deadline, JWKS timeout/network, failed grant read after successful user
  read, and a later same-identity tools/list after recovery. No automatic retry or
  business binding occurs on unavailability. Existing Consent, ACL, principal,
  completed Receipt and response-loss recovery cases are retained.
- **Typecheck:** changed-source/test dependency closure PASS. Full MCP typecheck is
  not clean: unchanged `mcp/domainAdapter.test.ts:98` fixture returns a V1/V2 union
  incompatible with its receipt union. Its SHA equals the starting Main file;
  this unrelated fixture is not changed here. See FULL_MCP_TYPECHECK.log.
- **Build:** index/internal Node24 bundles PASS, output only in /private/tmp.
- **Independent visual acceptance:** NOT_RUN; no UI changes.
- **Independent code review:** PENDING; no separate reviewer run in this task.
  Native found the initial runtime-mount omission; the corrected combined
  candidate now requires their focused re-review before Main integration. The
  shared-helper POST catch finding is also corrected in this final candidate.
- **Main integration:** NOT_INTEGRATED by this Lane.
- **Hosted/consumer acceptance:** NOT_RUN; no new connector, OAuth, OTP, SQL,
  deployment, Provider or live business call was made.

## Historical boundaries preserved

1. Original Google operation `298bc98b-e844-4269-ad78-1e244b708cc9` already has the
   unique FULL/APPLIED Receipt `0f5eb507-d39f-4700-aca7-da2a5c22d31c` and revision1→2.
   Original response was Transport closed. No replay or new ID was made.
2. Archived Core503 request `c12e3655…` records one PG CONNECT_TIMEOUT,3001ms against
   3000ms, no recorded SQL phase. Native-operation association remains NOT_PROVEN.
   Existing connection timeout classification is reused, not extended/rebuilt.
3. Nov25 approx21:05 consumer timeout and Backend aggregate `/mcp/auth-resource`
   request `1fae6afd…`401/20003ms lack exact trace/RPC binding. That log label covers
   several MCP/OAuth paths and is not proof of an authentication endpoint or method.
   EXACT_CORRELATION_NOT_PROVEN remains the conclusion. No retrospective root-cause
   claim, live replay or assumption that the new fix resolves that original sample.
4. Nov25 uncertain Consent decision repair is already on Main (`658db56d7`);
   it is not duplicated. Original Receipt/evidence files remain unchanged.

## Remaining external dependency / return trigger

This candidate needs Native's source review and controlled Main integration only;
no Root2 resource is needed for local qualification. A future authorized Hosted
acceptance needs the integrated artifact and a normal read request with a shared
opaque ingress correlation ID, RPC method, sanitized outcome, and complete/abort
phase. Root2 should supply only already-existing same-request logs if available;
missing archived correlation cannot be repaired by replaying the original Apply.
Any future Hosted operation/permission/paid call needs its separate qualification.

## Simplification

Removed the false equivalence between dependency unavailability and credential
rejection. Reused existing request deadline and handler503 rather than adding a
new authentication endpoint, retry engine, longer timeout or proof gate. Preserved
signature/audience/scopes, current live grant verification, account isolation and
original-operation receipt recovery. This does not claim all R11 incidents closed.

## Native integration verification

Independent review passed for the configured MCP and Consent POST paths.
The legacy Person receipt test fixture checks its request version explicitly,
so full MCP TypeScript passes. The earlier typecheck log remains historical.
The configured-host and domain-adapter regressions passed locally. Hosted
rollout and formal consumer recovery remain separate.

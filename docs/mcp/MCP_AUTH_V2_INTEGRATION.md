# MCP-AUTH-V2 integration

The Owner approved formal integration of oidc-provider 9.16.1. The issuer and trusted approval integration reached Main in #516 and #517 at `a6457244d81bb305c66e0e5a4fba2bcbe6c16a2b`. The existing Sydney deployment continues with its current configuration pending a separate decision.

## Boundaries

- Supabase Auth issues and verifies the login proof. The authorization service links the verified Account through an Auth-owned port. Temporary browser-session cleanup and explicit Account or AI authorization revocation have distinct lifecycles. An unavailable identity authority blocks issuance and access.
- A fresh explicit authorization starts a separate browser protocol session. An older issuer browser cookie cannot supply identity to another flow. After the new interaction is accepted, clear that protocol cookie while retaining previous Client Grants and first-party Auth sessions. Serial login and Consent resumes use the established interaction and session cookies. Overlapping authorization attempts in one browser can interrupt an earlier resume because the provider uses shared cookies. Qualify this case before a broader rollout.
- The OAuth protocol store is namespaced by exact issuer. It persists registered-client grant state and encrypted protocol artifacts. OAuth token mutations commit as one database transaction, with authorization family operations serialized across instances. Response handling must withhold credentials until commitment is certain. Revival of old state after restore requires a tested revocation fence.
- Both issuer discovery documents advertise the exact approved identity scope pin. Provider discovery and the browser Consent check use the same approved scope list. A fresh registered authorization with the exact approved scopes and no prompt uses explicit Consent when it requests offline access. An explicit silent prompt stays silent and fails when a fresh interaction is required.
- The original approved OAuth grant supplies one exact MCP Resource. Initial authorization and code exchange require that URI. Refresh may omit it only if both its original source and current Grant establish the same single target. Issuance and live lookup verify the resource and client separately from business Consent.
- The existing policy-specific Consent service remains the business decision authority. Bind the verified issuer, Account, Client, canonical Resource, and authorization identity to the current decision and its evidence. Keep Trip ACL, Preview, CAS, Idempotency, Receipt and L3 approval in their existing owners.
- Reader reuses the current Native wire format and first-party Account guard. The Reader consumes current exact grant, Consent, issuer and MCP usability evidence. Missing evidence remains UNKNOWN.
- Separate public issuer routing, store and signing material from the existing managed issuer. Register exact client callbacks through protected configuration. Keep the existing issuer route and verify unchanged default startup before any merge. Keep MCP reference tokens out of Supabase, ordinary App APIs and Storage.

The candidate Resource host serves the existing first-party Operation Approval interface under its own HTTPS origin. The browser uses the pinned Supabase Auth origin for sign-in and the exact Resource origin for approval requests. The owning approval service checks the candidate Grant as well as the existing Consent and lifecycle SQL. Isolated qualification uses its own protected role/profile with the candidate Resource pinned. The candidate lifecycle writer checks live issuer authority on the original Metadata transaction and holds the exact Grant and Consent through the lifecycle command and Receipt commit.

## Evidence required before a switch

1. Pin source SHA and build the isolated candidate. Verify startup, migration, diagnostics and shutdown.
2. Verify identity continuity across expiry, denial for disabled or revoked Accounts, durable Consent, and client/account isolation.
3. Execute concurrent issue, refresh and revocation across nodes. Retry after restart and interrupted responses. Validate backup restoration against revocation history.
4. Prove positive and negative credential behavior for MCP, ordinary App APIs, PostgREST and complete Storage/RLS.
5. Verify both platforms with independent synthetic Accounts. Record refresh Resource behavior, actual tool reads and representative writes with operation and Receipt readback.
6. Verify Reader cold recovery, account switching and existing ChatGPT reauthorization. Rehearse disabling the new issuer and rollback without permitting a weaker Resource check.

## Owner Action Queue

- Real ChatGPT and Claude connector authorization needs registered clients and authorized test accounts once the isolated endpoint and consent flow are ready. Preserve the ability to work on all local integration in parallel.
- Sydney cutover, protected Supabase configuration changes and migration of existing ChatGPT users each require separate authorization.

Current recommendation is DEPLOY_NO_GO until the evidence above is recorded.

## Local qualification

- The assembled HTTPS candidate exposed the frozen 59 tools after real GoTrue Email OTP, one explicit Consent and PKCE callback in Chrome. It rendered the trusted approval page and rejected an MCP credential on its first-party API. The Native wire Reader showed NOT_CONNECTED, UNKNOWN before use, CONNECTED after Account read, and REVOKED after Consent withdrawal. An independent Account stayed NOT_CONNECTED. The installed Native UI and actual consumer platforms remain separate. Auth qualification also runs the PostgreSQL Reader fixture for exact Account and Client evidence, revoked and expired sessions, replacement access evidence, and the existing write and revocation lock ordering.
- The isolated approval role held exact Grant and Consent locks without direct table privileges. Concurrent revocation waited for commit, then refused a new authorization check. The real platform L3 Apply and its owning Receipt still require verification.

- Real GoTrue v2.199.0 created an ES256 Email OTP session. The formal identity port verified the signed subject and live GET /user against the disposable instance. The Auth-owned query accepted the existing session after the access-JWT clock advanced past expiry, then returned REVOKED after deleting that exact Auth session. Hosted session settings and real browser logout remain separate acceptance.
- The isolated PostgreSQL test verified concurrent Consent revocation waits on the exact decision row held by the writer transaction, and that the writer role has no direct Consent table access.
- Native status integration accepted exact proven connection evidence despite another unproven grant for the same Account/client. Two distinct pools read the same qualifying status. No App or actual marketplace connector result is implied.

- The built candidate completed one full HTTPS authorizing interaction with the real GoTrue ES256 identity proof, a persistent browser session, the existing managed Consent service on an isolated schema, a durable Grant, code exchange and the MCP bearer verified against its exact Account. The tester submitted the page fields and pre-obtained local OTP proof. This measured the server-side interaction before the subsequent packaged Chrome run.
- The full upstream Storage API v1.109.0 compiled under temporary Node 26 and passed all 15 real owner, RLS and credential denial cases. See [Storage evidence](MCP_AUTH_V2_LOCAL_STORAGE.json).

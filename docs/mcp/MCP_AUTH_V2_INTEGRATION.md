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

## Independent acceptance gates

The Owner's final integration Goal closes the unified OAuth candidate.
The same evidence is tracked in three dimensions. Programme and backlog
items keep their own verdicts and acceptance requirements.

| Dimension | Current verdict | What closes the gate |
| --- | --- | --- |
| MCP-AUTH-V2 infrastructure | `AUTH_V2_NO_GO` | Sydney routed shutdown, restart and pinned rollback passed. Routed Writer recovery, credential separation and representative Consumer cases are closed. The remaining work is listed in the frozen Closure Checklist. [Security record](SEC01_MCP_AUTH_V2.md) · [Candidate runbook](MCP_AUTH_V2_CANDIDATE_RUNBOOK.md) |
| Consumer platform and experience | `CONSUMER_UX_NO_GO` | Two calibrated Claude Disconnect checks are complete. The Owner accepted the platform limitation with first-party revoke guidance. App-first setup and independent ChatGPT private distribution stay in this Programme gate. [Consumer E2E](MCP_CONSUMER_TASK_E2E.md) |
| Common business capabilities | `BUSINESS_ACCEPTANCE_NO_GO` | Use the frozen 103-row matrix. Where the owning execution path and permissions match, reuse historical, automated, real Handler, independent database and Native evidence. Batch remaining coverage by execution path, with ChatGPT primary and Claude covering platform differences. An evidence gap alone leaves implementation status undetermined. Settlement remains read-only and the approved Beta scope applies. [Existing acceptance matrix](beta-contract-v1/MCP_BETA_API_GAP_AND_ACCEPTANCE_MATRIX.md) |
| Sydney Shared DEV cutover | `DEPLOY_NO_GO` | Require the OAuth candidate evidence and explicit handling of any platform safety limitation. The separate Programme verdicts do not automatically gate OAuth architecture closure. The Owner separately authorizes the actual cutover, protected Supabase changes and any migration of existing grants or users. |

### Claude Disconnect decision

The bounded diagnostic covered an existing Claude Connector and one freshly
installed Connector after the discovery correction. Both Claude interfaces
showed Not connected. During the fresh test, the candidate emitted zero
exact-route revoke response events in 42 seconds, between successful controls
on that route. Independent database reads kept the Claude Grant and refresh
authority live. The edge observation could not establish what Anthropic sent.
The first-party revoke invalidated the Claude credentials while the ChatGPT peer
retained authority. [Live evidence](MCP_CONSUMER_TASK_E2E.md#claude-disconnect-after-revocation-discovery-correction)

On 12 December 2026 the Owner accepted the residual platform behavior for
the OAuth architecture goal. The shared AI Connections panel has an info
button at the bottom. It explains that third-party disconnect may leave
account access active and shows the existing **Revoke access** instruction
when that action is available. Trip.XO first-party revoke and
cross-client isolation retain their existing acceptance requirements.
Claude platform revocation remains unverified. Further Disconnect testing
requires a relevant platform change or new server evidence. Claude
zero-configuration setup and independent ChatGPT private distribution remain
Beta Programme acceptance items.

[PR #599](https://github.com/xoery83/OTR-mobile/pull/599) places the localized
guidance behind a bottom-right information button. Signed QA1070 verified
the actual hosted iPad Import entry, the native explanation dialog and
return to the original text draft. UI guard,
typecheck, focused navigation tests and Auth CI passed.

## Frozen Closure Checklist

Owner direction on 12 December 2026 NZDT limits this closure to the rows below.
Reuse evidence on unchanged paths. New findings enter the Beta backlog unless
they materially affect security, data correctness or ordinary use. The Owner
separately authorizes the actual Shared DEV switch, protected Supabase changes
and any migration of existing users.

| Status and area | Existing evidence | Minimum remaining action | Closure condition |
| --- | --- | --- | --- |
| Closed · Evidenced OAuth flows, credential separation and representative Consumer business | Real ChatGPT and Claude completed OAuth issuance, refresh and reauthorization. Trip.XO first-party revoke invalidated the selected client in both directions and the peer remained usable. Synthetic actual ingress verified both credential directions, ordinary App receipts, PostgREST and private Storage object/RLS checks. Real P3 and Expense returned original receipts. Claude Disconnect limitation is accepted and documented. [Security evidence](SEC01_MCP_AUTH_V2.md) · [Consumer evidence](MCP_CONSUMER_TASK_E2E.md) | Reuse the evidence. Check only an affected path if a later fix changes it. | No additional combination coverage. Original Lunch UNKNOWN remains receipt-only. |
| Closed · Writer recovery | Actual Sydney routing proved the pre-commit lock timeout, original operation UNKNOWN, Native exact-key no committed result, and original receipt recovery after the client discarded a committed reply. Database count was one Expense and two immutable typed receipts. [Writer evidence](SEC01_MCP_AUTH_V2.md) | None. | Both original operation paths and unchanged Create receipt are documented. |
| Open · One routed restore | Sydney closure, restart and pinned rollback passed. Backup and revoke fencing passed on PostgreSQL 17.6. The new, empty temporary database has the current schema with zero Accounts, Trips, grants and Consent. [Restore runbook](MCP_AUTH_V2_CANDIDATE_RUNBOOK.md#rollback-and-restore) | Complete one synthetic backup, fenced restore and route reopening with the current candidate in the temporary isolated topology. Remove its disposable services after collecting evidence. | After the restore, old access and refresh fail, normal identity still works, and fresh authorization can read through the restored route. No long-running restore environment. |
| Open · Existing host monitor and security evidence | Nine candidate ingress checks passed. Existing Sydney five-minute monitor has a local journal sink and lacks candidate targets. Local key overlap and log checks are recorded. [Security evidence](SEC01_MCP_AUTH_V2.md) | Add only candidate Issuer, Resource and App health checks to the existing monitor. Verify one failure and recovery through the existing path. Verify release key custody, the restore generation change and that the selected ingress logging configuration omits credential material. Reuse the prior rotation regressions. | The existing monitor detects the candidate failure and return to health. Deployment evidence contains the applicable key and redaction controls. |
| Open · Standard Native compatibility | Physical iPad OTP, account switching, offline cache, Reader/Revoke, text and prior PDF draft, and P3/Expense bidirectional sync within 15 seconds. Local Apple and Google modules and app configuration passed their focused suites. | On the ordinary release profile, verify Apple and Google once on a real target. Reuse signed OTP, App API and off-network evidence where their integration path is unchanged. | Normal sign-in and business access work on the release profile. Existing offline and first-party evidence remains applicable. |
| Open · Cutover packet | Source, image and scoped staging evidence are pinned. The previous isolated image and disabled-issuer rollback remain recoverable. [Candidate runbook](MCP_AUTH_V2_CANDIDATE_RUNBOOK.md) | Publish the exact Main revision and image, deployment and rollback steps, existing ChatGPT reauthorization plan and remaining risks. Complete the final independent gate review. | Issue `AUTH_V2_GO` or `AUTH_V2_NO_GO` with the evidence packet. Owner approves any real switch separately. |

The ordinary synthetic nonmember Trip-creation receipt returned
`503 TRIP_CREATE_CLOSED` with no data. The authorized receipt controls
passed. Track the closed-response classification in the backlog. Full
business-matrix coverage and provider onboarding and distribution items
retain their separate Programme gates.

## Owner Action Queue

- Ordinary Apple or Google sign-in may need the Owner to complete the existing provider prompt or device authentication. Consolidate only real identity or protected rollout actions.
- The actual Shared DEV switch, protected Supabase configuration and real-user authorization migration require separate approval.

## Sydney credential qualification target

Readback of the running isolation containers found GoTrue v2.199.0,
PostgREST v14.18, Storage v1.98.7, and PostgreSQL 17.6. Use these routed
versions and the installed Storage policies for final credential
qualification. The prior local PostgREST v16.8 and Storage v1.109.0
evidence remains reusable for the contract and test coverage.

## Local qualification

- The assembled HTTPS candidate exposed the frozen 59 tools after real GoTrue Email OTP, one explicit Consent and PKCE callback in Chrome. It rendered the trusted approval page and rejected an MCP credential on its first-party API. The Native wire Reader showed NOT_CONNECTED, UNKNOWN before use, CONNECTED after Account read, and REVOKED after Consent withdrawal. An independent Account stayed NOT_CONNECTED. The installed Native UI and actual consumer platforms remain separate. Auth qualification also runs the PostgreSQL Reader fixture for exact Account and Client evidence, revoked and expired sessions, replacement access evidence, and the existing write and revocation lock ordering.
- The isolated approval role held exact Grant and Consent locks without direct table privileges. Concurrent revocation waited for commit, then refused a new authorization check. The real platform L3 Apply and its owning Receipt still require verification.

- Real GoTrue v2.199.0 created an ES256 Email OTP session. The formal identity port verified the signed subject and live GET /user against the disposable instance. The Auth-owned query accepted the existing session after the access-JWT clock advanced past expiry, then returned REVOKED after deleting that exact Auth session. Hosted session settings and real browser logout remain separate acceptance.
- The isolated PostgreSQL test verified concurrent Consent revocation waits on the exact decision row held by the writer transaction, and that the writer role has no direct Consent table access.
- Native status integration accepted exact proven connection evidence despite another unproven grant for the same Account/client. Two distinct pools read the same qualifying status. No App or actual marketplace connector result is implied.

- The built candidate completed one full HTTPS authorizing interaction with the real GoTrue ES256 identity proof, a persistent browser session, the existing managed Consent service on an isolated schema, a durable Grant, code exchange and the MCP bearer verified against its exact Account. The tester submitted the page fields and pre-obtained local OTP proof. This measured the server-side interaction before the subsequent packaged Chrome run.
- The full upstream Storage API v1.109.0 compiled under temporary Node 26 and passed all 15 real owner, RLS and credential denial cases. See [Storage evidence](MCP_AUTH_V2_LOCAL_STORAGE.json).

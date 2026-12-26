## Native Ledger Settlement PDF v1

Export sheet is available from the current Settlement and explicit history
versions when a valid local Ledger grant and snapshot exist. Three scopes and
independent Chinese/English output reuse the original minor-unit inputs and
transfer state. The iOS renderer paginates measured text, writes an account
partitioned timestamped copy to private Documents, and uses the system share
sheet. No new database table, sync mutation, or remote file path. See the
[module verification instructions](../modules/settlement-pdf/tests/README.md)
and PR evidence for build and device scope.

## Documents & Storage 2.1 · private candidate only

[Status, 60 cases and next work](qa/attachments-v21/README.md) ·
[shared storage decision](adr/2026-12-26-attachment-storage.md).
Main b41a6a133dfa629f0b12eafe658eea4962629495 includes PRs 772–780.
Continue in codex/documents-storage-pilot-v21. Three dedicated synthetic
identities and a new shared DEV Trip were verified by owning receipts
and independent readback. Both ordinary member bindings are verified. See
[live fixture](qa/attachments-v21/README.md#27-december-live-synthetic-fixture).
The retained preactivation package passed an isolated empty rollback.
The Shared DEV attachment schema is installed with seven empty RLS tables.
PR 780 passed its exact-head CI and merged. Sydney validated the immutable
image offline and its draft route in memory. The follow-up loopback run
reached post-stop after its scoped route checks. A subsequent authenticated
Core collection returned the ordinary synthetic uploader's private P3 on
the Sydney candidate. Cleanup and session revocation passed. The distinct
personal private ChatGPT QA plugin exists and its configuration readback
passed. Next complete the synthetic Grant and iPad delivery. No active file
route. A02 and B08 remain blocked.

## Day Feed and consecutive Trip date edits · PR 771

Local-only days account for the bottom shell. Mixed feeds remember expanded
local rows on quick return. Deferred Trip date edits check their exact
predecessor and revision through dispatch, even after a change and revert.
757 focused tests, types, UI/SQL guards and lint on the review fixes pass.
These follow-up fixes have synthetic coverage and postdate iPhone 1218.

## Day Feed · Active dates

Floating navigation uses the calendar’s device date without assigning a time
zone to items. Expanded, toolbar and reading controls keep dates on one line
with a separate Today action. Full dates remain available to accessibility.
1217 on iPhone showed the separate button and returned to Dec 26, but counted
days obscured by the bars. Active dates now update during scroll using measured
cell bounds, without a settle timer. 272 checks, types, UI guard and scoped
lint pass. Installed iPhone 1218 (6d01706e4). A 44-day Trip opened on day 37.
Dec 30 to Jan 2 displayed on one line and Today returned to Dec 26. The
within-scroll transition is covered synthetically. The device recording did
not isolate that transition. Local UI only.

## Consecutive Trip date edits · local QA

An editor opened on pending Trip details now retains the predecessor operation ID
in memory. If that operation confirms mid-edit, the existing deferred queue can
continue from its verified receipt and unchanged preimage. Other revisions still
require reconciliation. A successful save refreshes Day Feed dates. No schema,
permission or wire change. 347 focused tests, types and UI/SQL guards pass.
Scoped lint reproduces two existing deletion ref errors and 13 import warnings.
iPhone 1216 (8a3ed5aed) installed in place and launched. Another 79 date and
navigation checks pass. The race was reproduced on synthetic SQLite only.
No live Trip edit or cloud write was performed for verification.

## Day Feed V1.3 · iPhone candidate

All Day entries share the current reading. Immediate tab returns restore the row,
new visits restore a header or the full introduction, and Active defaults to today.
Active uses a compact range and a separate Today action when today is offscreen.
The existing account-scoped local hint now also remembers the phase. No API change.
iPhone 1215 verified the Past introduction, day-one header, quick Ledger return,
and cold restoration to day 7. Active and Upcoming have synthetic coverage only.
475 focused checks pass. Three existing hosted-sheet/currency test suites fail
on the base as well. No release authorized.

## Documents image originals

JPEG, PNG, HEIC, HEIF, WebP and GIF use the same Documents Sheet detail
route and authorized native original viewer as PDF. File Info and explicit
sharing retain their existing actions. The viewer reads verified local
originals. Missing originals retain their existing availability or recovery UI.

## Native Item deletion

P1–P6 Edit and detail More share one confirmation and the existing MANUAL
DELETE_ITEM operation. Local projection follows verified pending operations,
with receipt-first recovery and a scoped readback. Detach grouped flights before
deletion. The server rechecks membership in the locked graph, requiring
a backend rollout for concurrent grouping protection. Legacy local-only
flights retain their existing local journal. No schema or supplier change. Synthetic SQLite, Guest cold reopen and
mocked transport tests cover the local and contract paths. Physical-device and
real DEV receipt evidence are tracked separately in the delivery PR.

## Stay rows

Day Feed retains each applicable middle-day stay during overlaps. Tonight
still requires a unique stay. The saved item title is used in Day, Today
and stay detail independently of the property name. No change to stored data.

## Trip search

Itinerary result icons use the same P1–P6 symbols as Create and Today.
P5 uses its projected service subtype when available. This is presentation
metadata only. Search scope, ranking, result identity and routing are unchanged.

## Returning to Trip sections

Day and scoped Ledger can display their last verified in-memory presentation
on a native section switch. A scoped sync update, Account transition or
retired Trip disqualifies reuse. The normal background reads still confirm the
current Account and Trip. Spending appears before the optional settlement
comparison and FX maintenance. Journey Recap leaves only the destination
qualification before navigation and gives immediate feedback on its button.

## Day Feed calendar

The visible itinerary date or range has a thin outline across each affected
week row. Today has its own localized line below the markers. The reserved
line keeps date numbers and markers aligned, including on days without markers.

## Trip Home local loading

Trip Home reserves the cover, tabs and main-card positions while local
readers prepare a coherent widget batch. A confirmed Trip's identity can
appear in the reserved hero before the batch. A missing or still-loading cover
does not block the workspace. Returning from a child route preserves selection.
The initial Home shell uses a quiet placeholder in the same positions, with
status bar contrast appropriate to the base theme until the real hero mounts.
Day and Home share an in-flight read for the current account and Trip metadata.
When opening from a visible list row, the same title and visible cover can
bridge the transition. This single-use, generation-scoped preview stays in
memory and has no role in authorizing the workspace or its actions.

Trip Home derives Past navigation candidates and Today from the existing
authorized Day projection. Past Journey Recap opens without sorting or sampling
legacy item titles. The existing Day Feed resolves access and dates for the
full-itinerary action.

## Ledger read compatibility for public MCP

The public candidate's expense list previously failed on trips with no settlements
because the initial PostgREST query embedded a relationship absent in Sydney.
The reader scopes historical name evidence to the finalized settlement IDs and
keeps snapshot labels when the evidence query returns no row. For trips with
settlements the evidence relation must be available. Read errors fail closed. Public endpoint retest remains pending.
No schema, admission or client update is part of this change.

## Journey Recap V1

Past only. An explicit generate action processes the authorized local itinerary
and stores one versioned derived recap in the current account or Guest SQLite
workspace. The saved snapshot survives itinerary changes and sync revisions.
A user can regenerate it manually. The existing date, access, roster, Core and
local manual source checks qualify the replacement before the atomic save.
An unsuccessful regeneration leaves the saved version available. Revocation
and Trip deletion still clear it. Guest adoption inventories
exclude this derived cache. No network, AI, maps or cloud business fields are
involved. The Past card now shows every nonzero family separately when there
are multiple families, plus distinct resolved areas when known. Stage snapshots
can store a distinct destination count. Older snapshots remain readable without
guessing this count from compressed stages. Dates stay in the shared Home hero.
DayHeader and Today's Journey share Recap rules 2 for whole-group P1/P3
places. A complete authored country and city or region can fill a missing
accepted area. Existing rules 1 snapshots remain readable.
Gaps still yield a place summary without implied travel or continuous dates.

## My Trips and Trip Home cover presentation

My Trips displays each embedded or personal cover as soon as its own image is
ready. A neutral placeholder uses the same size while the image decodes. Trip
Home gets the selected cover and its verified local photo from one scoped
repository read. Compact My Trips rows reuse a scoped on-disk thumbnail
across app restarts. New cover picks prepare the preview when the original is
saved. A legacy or evicted preview verifies the original in short slices,
shows it when ready and independently prepares a disposable preview. Cached
previews carry no authority to read a Trip or to change cover selection.

## Immersive attachment feedback

P1–P6 share the attachment sheet. It shows an indeterminate saving indicator
while preparing and queuing the selected attachment. The Immersive Documents
card and Trip Documents directory show the locally retained original before
sync. Accepted metadata replaces its pending projection under the same Document
ID. Attachment and Documents rows
use the same localized byte, kB and MB formatter as Document details.

## Manage Account and Profile

The current Manage Account row opens Profile. Profile uses the large avatar
variant, and Settings presents the public privacy policy in the system's in-app
browser. Contact Email reads the Account's verified Google identity when no
explicitly verified Contact Email exists. After a successful online read,
Profile can show the last verified address offline from Account-scoped secure
storage. Editing still requires the online verification flow. Device and
Shared DEV qualification are tracked separately.

## Personal Inbox PDF details — Nelson N26-D025

Opening a retained Personal Inbox PDF stays inside Documents. The detail checks
account generation and reads the same scoped original. File Information keeps
the originating detail visible and inert after it independently verifies the
same original. Existing export and other document routes keep their actions.

## Import confirmation after reopening — Nelson N26-D027

An original import awaiting explicit DEV confirmation stays ready to add in
Import Activity, the Trip Home widget, and Import Details. Details opens the
existing scoped review sheet for the original job, where adding requires the
existing explicit confirmation. Exception review and unknown outcomes retain
their own states. No Backend or schema change.

## Import Details original rejection — Nelson N26-D026

Import Details reads the recorded reason for a rejected original and displays
the same localized explanation as Import Progress. The failed input retains
its original recovery action.

## Import local intake status — Nelson N26-D024

Import progress marks a settled intake with rejected originals as Needs
attention. The existing per-file message identifies the rejection. An intake
with pending inputs continues to show active progress, and accepted originals
retain their owning custody.

## Ledger Add Expense journey — Nelson N26-D023

The Ledger bottom Add Expense uses the focused screen's committed Journey.
It releases the target when the screen or account changes, and verifies the
same target after the existing authorization read. Expense storage, commands
and Shared DEV contracts are unchanged.

## Ledger household share readback — Nelson N26-D022

Ledger bootstrap and household changes page canonical member shares alongside
member IDs. Membership and weight changes publish the existing Household
revision, and Household deletion publishes its tombstone. SQLite migration 92
requests a fresh bootstrap only for journeys with a household cache. A legacy
response keeps those weights unverified until a compatible shared pull
requests a fresh bootstrap. Unchanged historical expenses retain their splits.

Deploy the compatible Ledger read backend and change publication SQL before
qualifying the Native candidate. Shared DEV needs a household fixture with shares
1 and 0.5 and a normal expense save with an original receipt and cold readback.

## Ledger expense sharing — Nelson N26-D021

New expense Sharing can select percentage allocation and preview minor-unit
shares using the existing Ledger allocator. Each selected participant must have
a positive percentage and the total must be exactly 100%.

Expense repositories, sync commands and backend contracts are reused. Device
qualification covers both the ordinary save and original receipt readback.

## Imports Widget and history — Nelson N26-D020

A recognized import with an unconfirmed original save uses the existing
original-operation status in Home and Import Details. Analysis pending is
reserved for an unconfirmed analysis. The Home read uses the existing scoped
activity observations and locally retained confirmation, and does not dispatch
analysis or change business operations. Nelson F25 remains a separate original
save recovery on operation 50a8951e-e798-8959-91ef-ddf387ab1407.

## Universal Import lodging clocks — Nelson N26-D019

Import preview and new admission use the same P3 clock projection. A public
candidate clock requires an explicit planned or actual label in verified text
that also identifies the same lodging and boundary date. Bare clocks in retained results and supplier availability
hours stay outside the itinerary schedule. PDF text uses the existing verified
extraction. Images without verified text remain available as original material.

Existing Task publications, queued operations, original receipts and accepted
itinerary rows keep their current recovery paths. Worker publication of new
clock evidence requires the corresponding Shared DEV release. The original
Nelson synthetic stay has been corrected separately and independently read back.
New signed Native and released Worker acceptance track the two affected boundaries.

## TestFlight reviewer login · 2026-12-13 NZDT

- Shared DEV accepts Supabase native email/password for the dedicated synthetic reviewer. The existing verified Account and sample Trip remain in the same ACL. Remote checks covered the standard authenticated role, same Account, same Trip list and an invalid password rejection. Both verification sessions were closed.
- The Shared DEV TestFlight sign-in sheet has a separate password option using the existing provisional sign-in and account activation. The usual Apple, Google and email verification options use their existing paths. TestFlight install and private App Store Connect credential readback require release evidence.
- Keep credentials out of source, logs and build variables. Rotate only this Account through the official Supabase Auth password update, update the private App Review credentials and close old sessions. To retire it, disable that Account with hosted Auth administration and revoke its sessions. Treat any already minted access JWT as live until expiry unless the existing enforcement path rejects it. Leave ordinary login configuration and QA1082 in place.

## TestFlight external beta preparation — 13 December 2026 NZDT

The separate TestFlight checkout stays on the production iOS app identity and
targets only Sydney Shared DEV. Its public configuration check, TypeScript,
UI Guard, Native generation and Pods installation passed. Settings includes
the bilingual privacy-policy entry. The Owner-confirmed bilingual privacy policy is live at
https://www.xoery.art/privacy/ and its public PDF was independently read back.
A working review-only sign-in remains open. Account settings
has local removal and sign-out. [Manual beta account deletion](ops/testflight-shared-dev/account-deletion-beta.md) is an
external-review follow-up. Signing, upload and internal testing proceed
independently. Device Hub verified that 1083 shows the old Person invitation
picker. The follow-up build sources now include the latest Native QA invitation,
TripHome, DayFeed, Expense FX and Immersive work and the email alignment fix.
TypeScript, UI Guard and 110 targeted tests passed. Local 1084 archive,
IPA export and signing readback passed. Upload and physical readback remain open.

App Store Connect created Trip.XO App ID 6846635054. Verified Apple
Distribution IPA and Xcode upload of 0.1.0 (1083) passed. Processing completed
and Trip.XO Internal shows one assigned build. The Owner completed iPad
TestFlight installation. CoreDevice verified the 1083 process and the Owner
confirmed restoration of the original account and Nelson Tour. The travel
iPhone remains QA1082. Clean installation and synthetic on-device invitation,
cross-account sync and expense acceptance remain separate. No external
review, public release or Shared DEV deployment was executed.
See the [TestFlight packet](ops/testflight-shared-dev/README.md).


## Public MCP draft connection

OpenAI draft 0.1.4 omits both resource and scope on Connect. The
[public ChatGPT request qualification](mcp/MCP_AUTH_V2_CANDIDATE_RUNBOOK.md#public-chatgpt-authorization-request)
covers the registered client. Sydney #756 completed the
draft connection and discovered 59 tools. The trial was revoked and closed.
The [public scan review](mcp/MCP_PUBLIC_TOOL_REVIEW.md) covers all 12
findings on 11 tools. Candidate public descriptions and destructive hints
await hosted rescan. No public activation or submission.

## Production MCP authorization lifetime

The opt-in production candidate uses 15-minute access tokens, 30-day rotating
refresh inactivity and a 90-day absolute Consent and identity limit. The
mounted policy checks both authority lifetimes. Upstream identity invalidation,
scope and Resource Binding continue to apply. The existing Shared DEV profile
remains in use. See the [candidate rollout requirements](mcp/MCP_AUTH_V2_CANDIDATE_RUNBOOK.md#production-connector-lifetime-profile).

## MCP Shared DEV business runtime repair — 13 December 2026 NZDT

The target Assembly now mounts the existing revisioned Trip Metadata Reader,
Writer and original-operation Reader. The Writer uses the same PostgreSQL
transaction for current OAuth Grant, Consent and the owning update. Shared DEV
database readback confirmed the existing scoped role, Metadata functions and both
authorization locks. The code does not require a database migration.

The Beta handler preserves owning 403/503 codes and distinguishes unavailable
reads from UNKNOWN writes. UNKNOWN retains the original operation identity for
receipt recovery. Synthetic tests cover seven concurrent nonempty P1–P6 and
Expense reads, and SDK discovery asserts the frozen 59 tools and 103 capabilities.
The current deployment was unchanged during qualification. Exact candidate
rollout and target acceptance remain pending. See the [runtime repair evidence](mcp/MCP_OWNING_INTERFACE_GAP_REGISTER.md#shared-dev-runtime-completeness--13-december-2026).

Target preflight found that public Caddy returns its 503 fallback for
`/healthz`. The existing trusted private probe returned 204. The live
Metadata SQL accepts only owners, so #615 remains staged. The narrowly scoped
member-reader correction and a reversible protected SQL patch were
qualified on synthetic data. See the [target rollout record](mcp/MCP_OWNING_INTERFACE_GAP_REGISTER.md#shared-dev-target-rollout-preflight--13-december-2026).

## MCP-AUTH-V2 Sydney Shared DEV — 13 December 2026 NZDT

**AUTH_V2_GO · DEPLOY_GO · DEPLOYED · VERIFIED.** The Owner
approved the controlled switch and scoped target activation. Sydney serves
the [Shared DEV deployment](mcp/MCP_AUTH_V2_CANDIDATE_RUNBOOK.md#shared-dev-deployment)
from Main `408071f76696c2272d7cfca42349ccd6dc56e8b9` (#610). Keep the
current route and single Writer. Do not repeat installation or cutover.

- After fresh Consent, Claude updated one synthetic P6 note. SQL and
  the ordinary App API verified the original APPLIED Receipt and revision 3.
  The standard iPad displayed the edit within 4.39 seconds in the foreground.
  ChatGPT read the same revision before and after first-party Claude revocation.
- After its active access token count reached zero, ChatGPT refreshed and
  read again. Cleanup revoked the test authorizations. The one-time client's
  credentials were revoked and its registration was removed. Keep the
  private platform registrations. Future access requires fresh authorization.
- The five-minute monitor recorded 89 healthy cycles through 17:35 UTC
  on 12 December. See [target verification and recovery](mcp/MCP_AUTH_V2_CANDIDATE_RUNBOOK.md#shared-dev-verification)
  for operating limits. Distribution, onboarding and the wider capability
  matrix stay separate. No user migration or public release took place.

## MCP-AUTH-V2 isolated integration — 12 December 2026 NZDT

The routed restore and independent review passed in isolation. QA1071
retained ordinary Apple and Google login. The isolated artifact correctly
rejected the Shared DEV Auth origin. The [target preflight](mcp/MCP_AUTH_V2_CANDIDATE_RUNBOOK.md#target-preflight-readback--12-december-2026-nzdt)
and [frozen checklist](mcp/MCP_AUTH_V2_INTEGRATION.md#frozen-closure-checklist)
record the original stop. The following isolation results predate the
Shared DEV deployment.

The earlier approved Sydney isolation build `acf02d233a041430a4ae938fbf06831a382c002f` ran with distinct ChatGPT and Claude registrations. Image digest is `sha256:227785c84cc9c4098ac3865b75f5a6520ded802eb2a9a07d07eb7ac5ba4b3c0e`. All nine public ingress checks passed after startup. The pinned rollback image `a48c3e787` preserves first-party revoke generation enforcement. The older `9a205b38d` image cannot enforce that state. Shared DEV health returned 200. [Candidate runbook](mcp/MCP_AUTH_V2_CANDIDATE_RUNBOOK.md)

- The Owner's existing desktop ChatGPT account connected the private Trip.XO Beta Test plugin through formal OTP and Consent, returned automatically, and read the expected synthetic Trip in a fresh conversation. An L1 title-only P3 edit used the original operation and one platform confirmation. Independent PostgreSQL readback found exactly one APPLIED receipt and revision 4 of the same Item, with property and checkout retained. Signed isolated QA1066 displayed the new title without device interaction, within a conservative measured 8.31 seconds of the receipt timestamp before commit.
- Signed QA1066 matches the Main source tree of [PR #573](https://github.com/xoery83/OTR-mobile/pull/573), merge `537644569e019c2276cc828ba249fd734fd3bcbc`. The physical iPad kept standard App QA1055 alongside the test build. On return from Safari both Import and Settings displayed ChatGPT Connected for the signed-in synthetic Trip.XO Account, and the original Import note, PDF and Trip target survived. The separate ChatGPT Free account in iPad Safari still received Plugin not found from the private link. Reader status for the Trip.XO Account and private availability to the current platform account are separate evidence. [ChatGPT and QA1066 evidence](mcp/MCP_CONSUMER_TASK_E2E.md#chatgpt-isolated-consumer-and-qa1066-ipad)

- The Owner's existing Claude Free account first connected its new isolated Custom Connector using a synthetic Trip.XO Account and real Resend-delivered Email OTP. Formal Consent returned to Claude. The real List trips tool saw the expected empty list. A separate Claude Free account with zero custom connectors then passed manual setup, real Email OTP, Consent, automatic return, 59-tool discovery and a natural-language Trip list call (HTTP 200, empty). A new synthetic Trip.XO Account had one confirmed Claude Grant and zero Trip memberships. The private share link only opened the directory, and the authorization page required first-party Account registration before OAuth. [Independent Claude evidence](mcp/MCP_CONSUMER_TASK_E2E.md#claude-free-independent-first-connection--12-december-2026-nzdt).
- The Owner's existing Claude Free connection created one synthetic Trip and one P3 stay, each with its original receipt and independent PostgreSQL readback. The Trip preview required guidance to reuse one operation UUID. [PR #554](https://github.com/xoery83/OTR-mobile/pull/554) shipped actionable feedback while preserving strict binding. On the P3 update, Claude reused the original preview through candidate replacement and changed checkout from 10:00 to 10:30. One APPLIED receipt matched the original operation and the same Item advanced from revision 1 to 2.
- First-party Email OTP confirmed Claude CONNECTED through the App API while the observation was fresh. Signed isolation QA1063 then completed Email OTP on a physical iPad and displayed the updated P3 checkout and stay details. Both AI Connections entries opened. Import preserved its text draft across Safari return. At the device check, no fresh observation was present and Native showed no Connected badge. After the [dispatch fix](https://github.com/xoery83/OTR-mobile/pull/560), signed QA1064 resumed the original locally queued edit. Isolated PostgreSQL matched its operation and intent digest to one APPLIED receipt and revision 3 of the same P3 Item. Signed isolated QA1065 restored a focused Import draft after Safari return, displaying its original PDF, note and Trip target and allowing the PDF preview to open. A fresh synthetic Account on QA1065 showed empty My Trips and a clean Import draft. Signing back in restored the original Trip and PDF draft. The independent database read confirmed one existing OAuth binding for the first Account and none for the second. Cross-client revocation isolation remains open. [Device evidence and ChatGPT control](mcp/MCP_CONSUMER_TASK_E2E.md#physical-ipad-and-existing-chatgpt-control)
- The same physical QA1065 iPad cold-launched the isolated app in Airplane Mode with Wi-Fi disconnected. Its existing session opened My Trips, the cached P3 stay and the same unsent Import note, Trip and PDF card. Normal Wi-Fi was restored. [Offline cold launch](mcp/MCP_CONSUMER_TASK_E2E.md#qa1065-physical-ipad-offline-cold-launch)
- Claude Free recovered at 15:10 NZDT. The existing Claude account used formal isolated OTP and Consent to reconnect, displayed 59 tools, and read the new ChatGPT P3 title and retained checkout. QA1066 displayed both platforms Connected for the same synthetic Trip.XO Account. The fresh Claude read displayed four platform-level read-only confirmations.
- The actual isolated ChatGPT Access Token expired after its one-hour authoritative Grant. A real read requested reconnection and the Refresh Token remained unconsumed. On Main `8a74fd23d`, ChatGPT passed a real read after all five-minute Access Tokens expired naturally: HTTP 200 without renewed login or Consent, with PostgreSQL-confirmed rotation on the same Grant. The Expense Preview retest still rejected a blank participant snapshot and produced zero Expenses and receipts. [Consumer evidence](mcp/MCP_CONSUMER_TASK_E2E.md#real-platform-reauthorization-and-refresh-window)
- The real Claude platform Disconnect changed Claude to Not connected, but PostgreSQL still found both current Grants and QA1066 continued to show both Connected after refresh. The independent Claude Free account reproduced it: after Claude showed Not connected, its exact Grant and Refresh Token remained active, and the formal App API still returned CONNECTED for the same account. The provider's revocation request was unobserved. [Disconnect evidence](mcp/MCP_CONSUMER_TASK_E2E.md#claude-platform-disconnect)
- The independent Claude account reconnected through OTP and Consent, with automatic return and 59 tools, but the previous Grant and Refresh Token survived. On the new isolated diagnostic runtime, the active grant count stayed at two through a real Claude Disconnect. No exact-route revocation event was recorded in immediate and delayed readbacks. The nonexistent-token controls before and after the observation produced the expected event. [Reconnect and trace evidence](mcp/MCP_CONSUMER_TASK_E2E.md#claude-reconnect-and-observed-revocation-transport).
- [PR #586](https://github.com/xoery83/OTR-mobile/pull/586) passed independent review and Auth CI. A new real Claude reconnect on the isolated runtime retired both previous Grants and their credentials, left one active replacement family and returned HTTP 200 for the empty Trip list. [Atomic reconnect](mcp/MCP_CONSUMER_TASK_E2E.md#atomic-claude-reconnect-on-the-isolated-candidate).
- [PR #588](https://github.com/xoery83/OTR-mobile/pull/588) passed independent Auth and Native review plus Auth CI. On physical iPad QA1067, independent Claude Account Cancel preserved its Grant. Confirm revoked the effective Grant and Consent and removed the active Refresh Token. Both Settings and Import showed revoked, and the Import draft survived. Claude's old connector required authorization. One new Consent from the chat restored HTTP 200 and iPad displayed Connected on return while all retired Grants stayed revoked. [First-party Revoke Access](mcp/MCP_CONSUMER_TASK_E2E.md#first-party-revoke-access-on-physical-ipad).
- The same QA1067 Account then held live ChatGPT and Claude Grants together. Confirming Claude Revoke Access left ChatGPT Connected and Claude Revoked. ChatGPT reported HTTP 200 and the expected empty list on a new query. Independent PostgreSQL recorded one additional ChatGPT refresh rotation, retained its active family, and found zero live Claude Grants or Refresh Tokens. [Live dual-client revoke](mcp/MCP_CONSUMER_TASK_E2E.md#same-account-live-dual-client-revoke).
- Reverse direction passed on the same physical QA1067 Account. ChatGPT Revoke Access cleared its effective Grant, Refresh Token and Consent while Claude remained Connected and returned a raw HTTP 200 empty Trip list. The old ChatGPT connector asked to reconnect. Email OTP and Consent returned to the same chat, and PostgreSQL proved a new ChatGPT family while the old Grant stayed retired. [Reverse-direction revoke](mcp/MCP_CONSUMER_TASK_E2E.md#same-account-reverse-direction-live-revoke).
- [PR #592](https://github.com/xoery83/OTR-mobile/pull/592) corrected the discovery metadata and passed Auth CI and independent review. Both public isolation documents advertise the actual revocation authentication methods. Existing and freshly re-added Claude Connectors still showed Not connected after Disconnect while the Claude Grant and Refresh Token stayed valid. The exact route recorded zero events in the observed window with positive controls before and after. QA1067 Revoke Access cleaned up the Claude test Grant and preserved ChatGPT. [Live platform retest](mcp/MCP_CONSUMER_TASK_E2E.md#claude-disconnect-after-revocation-discovery-correction).
- [PR #594](https://github.com/xoery83/OTR-mobile/pull/594) passed Auth CI and independent review. Sydney isolation rejected an uppercase Expense category before issuing a Preview digest. The independent account with an unnamed Trip owner passed a separate NZD 4.50 Expense Create and title-only Update with the original APPLIED receipts and one database object. The existing foreground iPad detail showed the edit within 4.920 seconds of the platform confirmation. A Native title edit advanced the same Expense to revision 3, which ChatGPT then reported on a new read. The original NZD 18.40 operation remains UNKNOWN with zero receipts and was not replayed. [Expense evidence](mcp/MCP_CONSUMER_TASK_E2E.md#expense-category-guard-and-bidirectional-expense-round-trip).
- At this isolation checkpoint, Shared DEV was `DEPLOY_NO_GO`. Independent first-time installation uses a Claude Free account with zero custom connectors and a separate synthetic Trip.XO Account. ChatGPT remains the main business acceptance platform. Independent ChatGPT private distribution is tracked separately. The independent Claude account passed automatic refresh after natural Access Token expiry with one rotation on the same Grant and HTTP 200 without renewed Consent. The Owner later accepted the Claude Disconnect limitation. The remaining business cases stay in the Beta Programme.

The active isolation image subsequently moved to `2e98219b92c43c7ac912dd74dbe89952f131fd18`
(`sha256:91a1f08d128caf97641c1f72775d999e56dced3b71717db000991fb10e992182`), merged through
[PR #598](https://github.com/xoery83/OTR-mobile/pull/598). The deployed registration and mounts stayed the same. All nine enabled ingress checks passed. The routed credential test confirmed ordinary Auth on the App and primary resource denial, and MCP access on the resource with denial at the Native Reader, PostgREST and Storage listing. The original synthetic Trip receipt returned to its ordinary App owner. An authenticated nonmember received HTTP 503 and no receipt. Before the Storage test, independent database evidence recorded one Trip, one receipt and zero Storage objects. A follow-up reused that exact Trip and passed ordinary owner create/read, ordinary nonmember read/write refusal and all three MCP credential denials through the private Trip Media route. Independent PostgreSQL counted exactly one authorized object. The ordinary nonmember receipt returned `TRIP_CREATE_CLOSED` without data. [Credential matrix](mcp/SEC01_MCP_AUTH_V2.md)

The routed Writer test on the active Sydney isolated image validated two independent Expense recovery cases. A bounded lock on the synthetic operation produced MCP `UNKNOWN` and Native exact-key `NO_COMMITTED_RESULT`. A later independent edit committed once, and both routes returned the original `CONFIRMED` receipt after the client discarded the response body. PostgreSQL verified one Expense and two unchanged typed receipts across Create and Edit. The existing five-minute host monitor does not cover the candidate or prove notification delivery. [Writer and monitoring evidence](mcp/SEC01_MCP_AUTH_V2.md)

### Independent release verdicts

Historical checkpoint before target qualification. Use the deployment record at the top for live status.

- **AUTH_V2_NO_GO.** Sydney isolation passed routed closure, restart and the pinned code rollback. All eight checked gated endpoints failed closed and the ordinary App health endpoint stayed available. Both enabled builds returned nine passing checks and the authority counts were unchanged. A synthetic backup restore on the same Sydney PostgreSQL 17.6 image passed after revocation fencing. The Owner froze the remaining work to one routed restore, existing monitor and release security checks, ordinary Apple and Google compatibility, and the cutover packet. Writer recovery is closed. [Frozen Closure Checklist](mcp/MCP_AUTH_V2_INTEGRATION.md#frozen-closure-checklist)
- **CONSUMER_UX_NO_GO.** Claude platform Disconnect leaves the Trip.XO Grant valid. App-first setup and independent private distribution stay in the Beta Programme. The first-party Revoke Access flow passed both directions. The Owner accepted the Claude Disconnect limitation for OAuth closure and approved first-party revoke guidance in the existing AI Connections panel. The two bounded tests did not verify platform revocation.
- **BUSINESS_ACCEPTANCE_NO_GO.** The frozen matrix records verified shared paths and remaining evidence by capability outside the final OAuth closure. The supported cases include genuine Trip, P3 and Expense writes and Native readback.
- **DEPLOY_NO_GO.** Approval for Sydney Shared DEV cutover is separate. [Independent gates and Owner boundaries](mcp/MCP_AUTH_V2_INTEGRATION.md#independent-acceptance-gates)

### Prior isolated qualifications


Sydney isolated GoTrue v2.199.0 delivered real Email OTPs through private Mailpit for two new synthetic Accounts. Both passed first-time verification and same-Account readback. Incorrect and reused codes were rejected. Refresh succeeded, logout revoked refresh, and the two Accounts remained distinct. The test removed both Accounts and the temporary mail services, restored the isolation Auth configuration, and independently read zero users, Trips and Consent. External mailbox delivery and real Consumer OAuth are still pending.

Two synthetic Clients and Accounts completed OTP, formal browser Consent, PKCE code exchange and all 59-tool discovery against the Sydney isolated candidate. The Native wire Reader returned NOT_CONNECTED, UNKNOWN, CONNECTED, and REVOKED with per-Account and per-Client isolation. A different Resource was rejected and a refresh without a Resource inherited the original target. The initial Reader run exposed a missing nested function grant in Sydney's split SQL ownership. The isolated owner granted only the existing connection snapshot definer permission to invoke the identity helper. The repeat passed and removed the synthetic data. The candidate returned to closed mode after the run. Real ChatGPT, Claude and physical Native acceptance remain pending.

A disposable Sydney snapshot backed the exact Main `2fc04694aa72d618e58d9111841253d1c11898fd` candidate with its own signing and persistence keys. A fresh user who completed the ordinary App profile bootstrap could create one synthetic Trip with dates and a structured destination via formal OAuth, PREVIEW and APPLY. Exact replay and the ordinary first-party App Reader returned the same original receipt. The App rejected the MCP bearer, and revoking the MCP Grant left the original receipt available to the App. Starting with a fresh OAuth-only user and no Account profile had returned TRIP_CREATE_UNAVAILABLE with zero receipts. The ordinary App entry path is qualified at the HTTP layer. Subsequent Sydney isolation verified chat-first bootstrap and a representative P3 write and reverse readback. Hosted P1/P2/P4–P6 coverage, external clients and physical rendering remain open.

In a disposable Sydney snapshot, fresh Trip Create initially produced a linked Owner but no Ledger settings. The isolated fresh-Trip renderer reuses the reviewed R3 initializer without changing the frozen lineage. The wrong issuer was rejected, the default rehearsal rolled back, and the verified install preserved forced RLS and existing grants. On Main `8e3e2006bec0f913e51746c95fca16786f0a5229`, a new Trip then initialized Ledger and supported typed Expense Create and Edit on one Expense. Exact replay preserved one entity and the ordinary first-party and MCP Ledger Readers read the original receipts. Settlement list returned 200. Revocation blocked the old MCP bearer while the ordinary App still returned both original receipts. This qualifies the isolated HTTP and database path. Real external clients and physical Native rendering remain pending.

The candidate includes a read-only ingress preflight for approved Issuer, MCP Resource and ordinary App API endpoints. Mounted loopback TLS qualification verified both disabled and enabled behavior and rejected a missing ordinary API /mcp/connections route while the two candidate listeners remained healthy. The public closed-state probe is verified. Enabled ingress and authenticated provider and device acceptance remain pending.

The packaged candidate can mount an isolated ordinary App API HTTPS listener beside the Issuer and Resource listeners. Native and MCP Core requests share one scoped PostgreSQL connection with separate App and MCP authentication. The loopback P3 run verified both write directions, original receipt readback, concurrent Collection and MCP Item reads, rejection of an MCP bearer on the App API and one live Core session at the original role limit. The broader audited Beta Item SQL fixture now also passed both P3 write directions and ordinary capabilities. An unknown command in the SQL profile closed Native write capabilities and blocked a fresh write without a new receipt. The original receipt remained readable. The externally routed environment, signed devices and real Consumer clients remain pending.

The fresh isolated candidate uses the existing Managed Consent logic, pinned policy lifetime, exact Issuer RLS, and column-specific mutation authority. A mounted disposable GoTrue and PostgreSQL run proved browser Consent, denial of a cross-Issuer insert, fail-closed startup when an extra RLS policy appeared, original P3 bidirectional readback, OAuth revocation and the Native REVOKED status. The approved Sydney isolated database now has this Consent profile and the scoped OAuth connection-status Reader, with the dedicated Consent login closed. The isolated MemberAccess SQL adds the existing receipt and self access-loss reads for the Native companion. A disposable PostgreSQL fixture verified both member receipt types, ordinary Item receipt fallback, Account isolation and denial of member writes. The full Sydney Core composition and routed acceptance remain pending.

With the canonical Core writer mounted, the isolated OAuth candidate now proves a P3 v1.1 Create with real GoTrue Email OTP, no preseeded account policy, an APPLIED Core receipt independently read from PostgreSQL, and an exact replay with the same receipt and one committed operation. Ordinary App HTTPS returned the original receipt and the committed Item via Core Collection. A linked member could not read the Owner's receipt and an unrelated Account received no receipt or Collection. The isolated Native companion now checks the existing scoped member-access Reader entry point before startup. It withheld startup without EXECUTE and served the receipt after the fixture restored the existing scoped grant. Physical devices, the other itinerary families and external platform workflows remain pending.

The same OAuth candidate also committed representative P1, P2 and P4–P6 Creates and Notes edits through the existing Core writer. The five stale updates produced CONFLICT receipts and retained current Item fields. Ordinary App HTTPS returned each original edit receipt and the edited Core Collection record. A separate P2 route edit kept the same sparse flight and Notes. See the [field coverage matrix](mcp/MCP_FIELD_COVERAGE_MATRIX.md#unified-oauth-candidate-evidence--12-december-2026-nzdt) for exact coverage and remaining gates.

The same mounted candidate qualified GROUP, PRIVATE and SELECTED_PERSONS across Owner, selected and unselected linked members and an unrelated Account in both direct Items and Core Collection. With a fixture-created Trip access-loss record, the same still-valid OAuth grant lost that Trip in discovery, its saved discovery cursor and both Readers while retaining another authorized Trip. Separate OAuth revocation rejected old access and refresh credentials and moved the scoped Native Reader to REVOKED. The owning access removal mutation and real platform behavior remain separate checks. See [SEC01](mcp/SEC01_MCP_AUTH_V2.md).

Mounted candidate readiness now requires a bounded zero-row PostgREST Trips read as well as PostgreSQL readiness. An isolated PostgreSQL restart and PostgREST 503 confirmed that the candidate remained unready until the read recovered, then resumed on the same process with retained grants, revocations, refresh and Native Reader.

Auth qualification runs the Native Reader's disposable PostgreSQL fixture. It covers Account and Client isolation, independently expired and revoked identity, an unproven replacement access token, renewed observation after a successful read, and late observations after revocation. Native sheet tests cover exactly one Reader request after Claude Connector setup and zero after ordinary chat handoff.

The packaged candidate drains both HTTPS listeners on planned shutdown. It stops accepting connections, lets accepted requests finish within five seconds, and then closes remaining sockets. Partial bind failure closes the other listener and initialized dependencies. Verify supervisor grace and traffic detachment in the approved deployment.

The packaged candidate checks the actual scoped Expense writer before binding either listener. Isolated PostgreSQL runs blocked startup for a missing typed Expense recovery entry point, missing execution permission and a read-only role. Both candidate processes started over loopback TLS after the authority was restored. Both OAuth pools also confirm the same transient lock held by the scoped writer before listeners open. A separate PostgreSQL instance with matching database name, OAuth schemas and runtime roles was refused. The approved endpoint and failover remain deployment evidence.

The isolated two-process typed Expense drill stopped the writer before PostgreSQL COMMIT and just after COMMIT before the HTTP response. The surviving MCP Reader returned UNKNOWN while the ordinary App exact-key reader reported no committed result for the interrupted transaction. After commit, both returned the exact original receipt. The App bootstrap and original-cursor delta exposed one Expense at the same revision. Read recovery sent no repeat write. A separate explicit replay was immutable, and the existing App refresh repaired derived Review. The existing scanner found the committed demand at startup without a wake and applied a separate valuation using a synthetic quote. Signed Native rendering and hosted worker recovery remain pending.

Two independent candidate processes behind loopback TLS passthrough shared PostgreSQL and accepted both public and confidential synthetic Client registrations. Browser Consent crossed nodes. A concurrent refresh reuse had one winner and one 400, then revoked the shared Grant on both. Draining a node preserved the independent Client's Trip read, refresh and Native Reader. Separate state-encryption and cookie-key overlap drills passed over the same topology. External ingress, writer failover and signed Native device acceptance remain pending.

Candidate typed Expense recovery keeps the original receipt and skips derived Review and rate wake unless the database proves that this request committed a new business revision. The additive entry point shares the canonical idempotency lock. The mounted HTTPS fixture proved one Review and one wake across two simultaneous requests and a later read-only replay, with identical receipts. The SQL fixture verified equivalent intent and previous-entry-point replay without changing the response format. The isolated worker and hosted workflow remain deployment checks.

The isolated Native companion returned its actor-bound Core Collection over local HTTPS to an Owner and a linked member signed in with real GoTrue Email OTP. An unrelated Account received 404. A linked Account with disabled Core policy received CORE_CAPABILITY_CLOSED and the Owner retained access. The candidate now checks the base graph schema before startup, closing the gap where a missing P5 identity-state column let startup succeed and Collection fail. The disposable fixture used committed Reader SQL and synthetic Trip/Create provenance. Hosted install, physical Native UI and the external commit-to-render target remain pending.

The Owner approved formal integration of oidc-provider 9.16.1. [PR #516](https://github.com/xoery83/OTR-mobile/pull/516) and [PR #517](https://github.com/xoery83/OTR-mobile/pull/517) are merged at `a6457244d81bb305c66e0e5a4fba2bcbe6c16a2b`. PostgreSQL qualification covers concurrent consumption, refresh, revocation, trusted-approval locks and restore fencing. Isolated App API, PostgREST and official Storage/RLS controls passed. Branded Chrome completed real GoTrue Email OTP, exact HTTPS callback, 59-tool discovery, same-Account MCP use and revocation. The Native wire Reader showed NOT_CONNECTED, UNKNOWN, CONNECTED and REVOKED with Account isolation. Real ChatGPT and Claude connector journeys, physical Apple devices, Apple and Google callback qualification, and Sydney migration rehearsal remain pending. Sydney continues using its existing deployment. See the [integration record](mcp/MCP_AUTH_V2_INTEGRATION.md), [candidate runbook](mcp/MCP_AUTH_V2_CANDIDATE_RUNBOOK.md) and [SEC01 work items](mcp/SEC01_MCP_AUTH_V2.md).

[PR #519](https://github.com/xoery83/OTR-mobile/pull/519) merged at Main `98a4dbbde895f84b0283dc0c5aee75e45450ce69` after independent review and [Auth CI](https://github.com/xoery83/OTR-mobile/actions/runs/48775960234). The isolated mounted MCP run completed L3 Trip Delete Preview, trusted approval, Apply and original Receipt. An identical replay recovered the same receipt. PostgreSQL showed revocation waiting on the original Metadata transaction. ChatGPT and Claude platform journeys and Sydney qualification remain pending. [PR #520](https://github.com/xoery83/OTR-mobile/pull/520) merged at Main `9f2df2c613affd5e084a373ca2e577d70c3f5e03` after [Auth CI](https://github.com/xoery83/OTR-mobile/actions/runs/48777533920) and independent review. Its isolated mounted Trip Create preserved the dates and structured destinations, returned the original Receipt on replay and rejected the write with no committed Trip when revocation won the transaction lock.

[PR #521](https://github.com/xoery83/OTR-mobile/pull/521) merged at `787a1ef30211c9855d52139a2aac8102921a5e66` after independent review and [Auth CI](https://github.com/xoery83/OTR-mobile/actions/runs/48780938280). The isolated mounted candidate exercised typed Expense CREATE and UPDATE through the original Ledger writer and Receipt, exact replay, and both orders of concurrent Grant revocation. The dedicated role retains existing ACL, CAS and all canonical deferred integrity checks. Currency commits, conflict resolution and legacy writes stay closed on this candidate pending owning writer integration. [PR #523](https://github.com/xoery83/OTR-mobile/pull/523) merged at `ee5fdbbb6c4faebfc3ddd27733bee4235b2c2069`. The Payment Record slice retains the original writer and key on the authorized transaction. Its isolated PostgreSQL fixture verifies a real commit, canonical payer/version in the original receipt, exact-target replay and rejection for a different target.

[PR #522](https://github.com/xoery83/OTR-mobile/pull/522) merged at `a33c4166a174f74dbf6080a4fbc56349cb43daaa` after [Auth CI](https://github.com/xoery83/OTR-mobile/actions/runs/48783169408) and independent review. The candidate launch assembly now requires Auth and its data Gateway to share the independently approved Supabase origin. The Native wire Reader validates first-party identity before any Supabase user lookup. A mounted loopback candidate verified the pinned Gateway against real GoTrue and PostgREST without a Gateway fetch replacement. Real externally reachable HTTPS ingress, platform registrations and physical Native QA remain pending.

[PR #524](https://github.com/xoery83/OTR-mobile/pull/524) merged at `41c2faba74ee349f87ca3705dc1d934e5ce9b39c`. The isolated iOS QA source uses a distinct bundle and independently pinned Auth/API pair. Offline Expo introspection and Auth CI passed. The signed physical build remains pending.

[PR #525](https://github.com/xoery83/OTR-mobile/pull/525) merged at `22f2ac5459fbc90786656d497197616bf42e335e` after isolated mounted validation and [Auth CI](https://github.com/xoery83/OTR-mobile/actions/runs/48788356675). The isolated Native companion assembles the existing App Gateway, same-Account profile RLS round trip and sustained Core Reader against separately approved endpoints. A loopback HTTPS candidate verified ordinary GoTrue OTP, own-profile RLS write and replay, and empty Trip discovery over real PostgREST. Its dedicated Core TLS startup probe committed cleanly and withheld startup when Reader SELECT was revoked. The Core probe used a deny-all fixture. The subsequent isolated Core snapshot checkpoint above covers the HTTPS read. The approved external database, physical Native build and external-commit-to-render timing remain pending. See the [isolated Native companion setup](mcp/MCP_AUTH_V2_CANDIDATE_RUNBOOK.md#isolated-ordinary-native-backend).

The typed Expense Conflict Resolution candidate reuses the original v2 decision and key on the Grant and Consent transaction. Isolated PostgreSQL verified a genuine conflict closure and replay with the original non-default intent sequence. Candidate replay reads the original receipt without detached Review writes. Currency commits and legacy Expense writes remain outside this candidate writer qualification.

## MCP client admission and resource binding — 11 December 2026 NZDT

- The multi-client code candidate admits registered Client ID and exact HTTPS callback pairs for persistent managed OAuth. Existing single-client configuration remains supported. The same admission applies to signed MCP access, business Consent, the connection Reader and trusted approval. Local regression and independent review passed. Sydney configuration is unchanged. Fresh managed consent re-entry that returns a callback without an issuer-verified Client ID fails closed with the multi-client list. Validate existing ChatGPT re-entry before migration.
- Sydney Hosted Auth does not currently provide the MCP resource proof across exchange and refresh for the independent Claude path. The [architecture review](mcp/MCP_CLIENT_AND_RESOURCE_ARCHITECTURE_REVIEW.md) proposes allowing equivalent authoritative resource proof and evaluating an MCP-specific issuer role in the existing Backend, using unchanged Supabase identities. The Owner approved source integration of a separate MCP issuer and retained a separate Sydney cutover decision. The [Sydney evidence report](https://github.com/xoery83/OTR-mobile/pull/514) keeps the separate Hosted Auth blocker open.

## Native V4 new Account landing — 11 December 2026 NZDT

- On QA1042 a different Google sign-in left the physical iPad on the previous Trip route with the current Account’s unavailable state. Tapping My Trips showed the expected empty workspace with Import and Create. [PR #475](https://github.com/xoery83/OTR-mobile/pull/475) clears the prior signed-in Account’s navigation on a successful switch or sign-out. It passed independent review, 85 focused tests, typecheck, UI guard and [Auth CI](https://github.com/xoery83/OTR-mobile/actions/runs/48625006201). Signed QA1043 matches Main `a93f0a480883`, installed in place, and opened the current Account’s My Trips with both actions. The Owner confirmed that a different Google Account on QA1043 returned directly to My Trips and showed Import and Create without tapping the bottom destination. The independent ChatGPT first-install path remains pending. QA1042 remains available for rollback.
- [PR #477](https://github.com/xoery83/OTR-mobile/pull/477) keeps a confirmed empty My Trips visible during background discovery when the current Account and generation still have a readable SQLite snapshot. QA1043 idle baseline captured skeleton frames across two normal Sydney list refreshes. Signed QA1044 matched Main `925dfa42f5b` and installed in place on the same iPad. A 100.96-second sample with 355 frames showed the empty card and both actions throughout, including two Sydney HTTP 200 refreshes 45.3 seconds apart (146 ms and 450 ms). The longest sampling gap was 0.328 seconds. Independent review, 210 focused tests, typecheck, UI guard and [Auth CI](https://github.com/xoery83/OTR-mobile/actions/runs/48628641404) passed. QA1043 remains available for rollback.
- The shared My Trips welcome carousel and Account/Guest actions shipped in [PR #479](https://github.com/xoery83/OTR-mobile/pull/479). A fresh isolated English iPhone simulator Guest showed Import, manual Create, and sign-in in all observed welcome frames, with all three bundled photos. [PR #480](https://github.com/xoery83/OTR-mobile/pull/480) added the sign-in card for signed-out visitors, concise action copy, smaller compact Hero text, and bounded autoplay. Signed QA1046 matched Main `93e53235c22` and installed in place on iPhone 16 Pro and iPad. The physical English iPhone showed the sign-in card and single-line action hints. At 2/8/14/20/26/32/39/47 seconds its sequence was brand, offline, together, brand, offline, together, brand, brand. A separate early left swipe selected offline and stayed there after nine seconds. The Chinese iPad showed the signed-in AI action and the brand headline at the clause break. [Exact Auth CI](https://github.com/xoery83/OTR-mobile/actions/runs/48640594801), independent review, 145 focused tests and UI guard passed. QA1045 remains available for rollback. [PR #482](https://github.com/xoery83/OTR-mobile/pull/482) shipped QA1047 at Main `74a251d4a3e` and installed in place on both physical devices. On the same Simplified Chinese iPhone, the brand and offline headlines each fit one line and the shorter visitor description fit on one line. The release passed independent review, 146 focused tests, UI guard, typecheck and [Auth CI](https://github.com/xoery83/OTR-mobile/actions/runs/48642755177). QA1046 is retained.
- [PR #484](https://github.com/xoery83/OTR-mobile/pull/484) presents the native sign-in sheet over My Trips. Confirmed signed-out Import and manual Create show the returning-device prompt and resume through the committed Account generation after sign-in. Both prompts use the same compact sheet and inset action column. Signed QA1048 matches Main `5e16e6c85711` and installed in place on iPhone 16 Pro. Independent review, 396 focused tests, typecheck, UI guard and [Auth CI](https://github.com/xoery83/OTR-mobile/actions/runs/48649360835) passed. The physical iPhone portrait Import and Create screenshots matched at 1097 px sheet height and 1110 px action width. Both Cancel paths and the visitor sign-in card returned to My Trips. The device showed no Last used badge in either prompt or in ordinary sign-in. QA1047 is retained.
- [PR #485](https://github.com/xoery83/OTR-mobile/pull/485) retains a verified provider if normal logout finds no saved login history. Signed QA1049 matches Main `e17619377fd8` and was installed in place on iPhone 16 Pro. Both Chinese entry sheets matched in size and rendered a Chinese Apple title. On the 1206 × 2622 captures the Apple and Google buttons matched at 1110 × 177 px, but bright title ink measured 83 px for Apple and 70 px for Google. The Owner confirmed Last used appeared on the same iPhone after one ordinary sign-in and logout. Independent review, 285 focused tests, Metro iOS export and [Auth CI](https://github.com/xoery83/OTR-mobile/actions/runs/48652780417) passed.
- [PR #486](https://github.com/xoery83/OTR-mobile/pull/486) uses one native 17pt text renderer for the Apple and Google buttons. Signed QA1050 from Main `0348159c0d4a` installed in place on the iPhone 16 Pro. Both Chinese returning sheets rendered Google’s 上次使用 from the Owner’s verified QA1049 sign-in and logout. Each returned to My Trips on Cancel. On this device both provider controls measured 1110 × 156 px and their rendered title ink measured 57 px for Google and 56 px for Apple. Import and Create prompt copy wrapped to two and one lines, respectively. Independent review, 285 focused tests and [Auth CI](https://github.com/xoery83/OTR-mobile/actions/runs/48655830334) passed.
- [PR #488](https://github.com/xoery83/OTR-mobile/pull/488) adds AI Connections shortcuts to Start a Trip, Add to This Trip and Import, and uses the same standard bottom sheet from Settings. Import shows three equal-width source buttons and retains its draft across the AI page. Signed QA1052 from Main `5f1c9b745690` installed in place on the iPhone 16 Pro. Its initial readback showed the four providers in order and the pending state for Gemini and Muse. Typecheck, UI guard, independent review, 132 focused tests and [Auth CI](https://github.com/xoery83/OTR-mobile/actions/runs/48663028534) passed. ChatGPT uses the exact private plugin entry. External pre-selection of a true plugin mention and uninstalled-account qualification remain open.
- [PR #490](https://github.com/xoery83/OTR-mobile/pull/490) removes the account caption and manual refresh link from the shared AI Connections sheet. Returning from ChatGPT plugin management verifies the current Account once, including a previously connected Account. Signed QA1053 matches Main `8474719e9a5c` and was installed in place and read back on the physical iPhone and iPad. On the iPhone, the My Trips and Trip Home add sheets and the Import shortcut opened the same footer-free list. Import Back restored the selected Trip and empty composer with three source buttons. The non-empty draft with attachment passed the focused test and was not exercised on the phone. Independent review, 70 focused tests, typecheck, UI guard and [Auth CI](https://github.com/xoery83/OTR-mobile/actions/runs/48665623206) passed. QA1052 is retained. On the iPad, a separate ChatGPT Account reached the plugin details route and received `Plugin not found`, before install or OAuth. The signed QA1053 URL matches the existing personal, private plugin. The independent-account flow is pending a ChatGPT distribution path that grants the tester access to the plugin and its MCP app.

## Native V4 MCP Private Consumer — 10 December 2026 NZDT

- **P3 room display.** [PR #506](https://github.com/xoery83/OTR-mobile/pull/506) passed independent review and Auth CI, and QA1055 with the identical Main tree was installed in place on physical iPad. ChatGPT PATCH changed the existing room capacity from two to three, with one original APPLIED receipt and all other fields preserved. The same foreground detail rendered it within 9.4 seconds of save dispatch, a conservative bound for the 15-second contract. Explicit capacity clearing and REMOVE also preserved the same stay and rendered within 7.2 and 11.2 seconds respectively. [QA1055 evidence](mcp/MCP_CONSUMER_TASK_E2E.md#qa1055-p3-room-capacity-change-and-foreground-ipad-display).

- **P3 stay creation, 11 December NZDT.** The existing private ChatGPT plugin created one synthetic stay with distinct expected arrival and property check-in policy, address and both dates. The independent owning read and original receipt agreed. QA1054 displayed it on the same foreground iPad timeline within the 15-second limit. The platform still requested separate Preview and Apply approvals. A Native check-in amendment reached revision 2 and was read back through the same private ChatGPT plugin after manual consent recovery. ChatGPT later added two Twin rooms in one sparse operation with one platform approval. The original receipt and independent read confirmed the unchanged surrounding fields. QA1054 does not display rooms. The QA1055 result above covers Native room visibility and one capacity PATCH. Clearing and room REMOVE have independent receipts. The MCP schedule amendment remains open. [P3 evidence](mcp/MCP_CONSUMER_TASK_E2E.md#owner-chatgpt-p3-creation-and-foreground-ipad-timeline).

- **Physical iPad QA1054, 11 December NZDT.** [PR #497](https://github.com/xoery83/OTR-mobile/pull/497) fixed a React Native cancellation API mismatch that discarded successful Reader responses. Signed QA1054 matches Main `6c4ad2b4e06f` and is installed in place. With a real refreshed bearer for the existing C04 ChatGPT Client, the Auth Reader and both Native entries showed Connected. Import restored the same text draft after external return. A separate Codex-to-Native P6 note edit reached the iPad foreground in at most 3.42 seconds and matched all 19 business field groups and the original receipt. [Connection evidence](mcp/MCP_CONSUMER_TASK_E2E.md#qa1054-refreshed-chatgpt-client-and-physical-ipad-status--11-december-2026-nzdt) · [P6 evidence](mcp/MCP_CONSUMER_TASK_E2E.md#c04-foreground-p6-note-update--11-december-2026-nzdt). The same P6 Item also passed Native-to-Codex reverse readback after a session-label edit. The existing Owner private ChatGPT web installation independently read the revised field in a fresh chat and appended a synthetic Trip note in a second fresh chat. The commit appeared on physical iPad within 7.8 seconds. ChatGPT showed separate Preview and Apply confirmations under the legacy OTR DEV QA name. [ChatGPT web acceptance](mcp/MCP_CONSUMER_TASK_E2E.md#owner-private-chatgpt-web-p6-read-write-and-ipad-visibility--11-december-2026-nzdt). Distinct ChatGPT install, Claude, and remaining Consumer cases are open.

- **Claude First, 11 December NZDT.** Claude Free officially permits one custom remote MCP connector. Sydney issuer recognized the existing Claude client and exact callback and redirected to formal Consent in a fresh unauthenticated S256 preflight. Current persistent MCP ingress and Auth Reader support only the configured ChatGPT client. No Account, Trip or historical session pin is active. General issuer-attested resource binding on code exchange and refresh remains the Auth prerequisite before removing the platform-specific pin. 70 local Auth/MCP regression tests passed; real Claude first connection and R1–R5 were not run. [Preflight and acceptance entry](mcp/MCP_CONSUMER_TASK_E2E.md#claude-first-independent-account--11-december-2026-nzdt).
- **Claude issuer candidate.** Local verification reproduced the upstream migration collision on Auth v2.199.0. A uniquely numbered isolated migration and resource-only signing experiment passed the OAuth Server package and actual PKCE exchange, refresh and both issuer identity reads. Sydney rollout still requires the owning Auth candidate, first-party isolation and existing ChatGPT compatibility. [Issuer evidence](ops/mcp-resource-audience-20261130/HANDOFF.md#claude-issuer-qualification--11-december-2026-nzdt).

- **Claude token isolation candidate.** [PR #510](https://github.com/xoery83/OTR-mobile/pull/510) closes the Publication Catalog exception on Main. The [Data API and Storage candidate](../supabase/dev-forward/mcp-resource-token-isolation/README.md) extends the two existing Sydney guards to the signed MCP resource. The forward and exact rollback passed on a matching local baseline. Hosted issuer rollout and live end-to-end verification remain open.

- **Claude rollout gate.** The [issuer Hook candidate](../supabase/dev-forward/mcp-resource-token-isolation/README.md#existing-issuer-hook) preserves historical ChatGPT and ordinary App claims in the real local issuer paths. The protected forward requires both isolation guards and the provider resource field. Upstream is still open and Sydney has no resource column, so live activation remains pending.

- A live Sydney catalog readback found no resource field on the Auth Session relation. The installed historical audience hook function identifies the original ChatGPT client and does not identify Claude. The Reader proof candidate uses the actual 12-column Consent ACL baseline and exercises restriction and rollback in isolated PostgreSQL. This does not change the existing issuer, live Reader or Shared DEV grants.

- [PR #469](https://github.com/xoery83/OTR-mobile/pull/469) is deployed on Sydney Writer `9964f4b5579a`, retaining `bc7f254a3cc7`. A rich P6 preview first failed because ChatGPT generated EXACT for the two unresolved clocks. With the field-specific error and one ordinary correction prompt, the same Operation produced a valid Preview and one APPLIED receipt. Independent owning readback confirmed both local clocks/timezone, venue/address, entry, session, category, two notes, visibility and participation. Native QA1042 confirmed the separate trip note after the [P6 projection fix](https://github.com/xoery83/OTR-mobile/pull/473) as well as the earlier schedule, address, entry and admission note. P6 edit, first-pass and one-confirmation UX remain open. [Rich P6 evidence](mcp/MCP_CONSUMER_TASK_E2E.md#real-p6-authored-clock-recovery-and-rich-field-save).
- Signed QA1042 matches Main `d956707c34f9` and installed in place on the physical iPad. With [PR #472](https://github.com/xoery83/OTR-mobile/pull/472), two Settings opens and one Import AI Connections open triggered zero Reader requests. One manual refresh triggered one HTTP 200 and showed status could not be confirmed. The original Import text and PDF survived the in-App round trip. Auth refreshed-bearer proof [draft #471](https://github.com/xoery83/OTR-mobile/pull/471) remains undeployed because Sydney has table-wide SELECT/UPDATE on the Consent store. [QA1042 evidence](mcp/MCP_CONSUMER_TASK_E2E.md#qa1042-physical-ipad-follow-up).
- Next independent acceptance is Claude under its own Client and grant. The separate ChatGPT Account still needs access to the private plugin before its zero-install run. Existing-account partial evidence remains scoped to the observed cases.

- [PR #466](https://github.com/xoery83/OTR-mobile/pull/466) anchors the Beta field checks to the existing P1–P6 and Expense contract. The first rich P6 preview failed on its authored start and end time tuple with zero saves. [PR #467](https://github.com/xoery83/OTR-mobile/pull/467) supplies the existing civil time example and is deployed on Sydney Writer `bc7f254a3cc7`, retaining `5fed50bc993d` stopped. Public health, metadata, unchanged Consent asset and protected Reader checks passed. A local full P6 Preview returned an L1 digest without dispatching to the owning API. A fresh iPad chat called the deployed schema but again produced invalid start/end tuples. No Apply occurred. The full-field write remains open. See [field coverage and real failure evidence](mcp/MCP_CONSUMER_TASK_E2E.md#native-v4-beta-field-acceptance).

- [PR #464](https://github.com/xoery83/OTR-mobile/pull/464) is deployed on Sydney Writer `5fed50bc993d`. QA1040 private ChatGPT used the ordinary P6 create tool to obtain the exact Preview, apply once and read the new activity. The owning read confirmed one APPLIED receipt and one P6 item. The original Native member saw it on the correct day. ChatGPT still prompted separately for Preview and Apply and displayed the legacy app label. The existing consumer automatically refreshed the same issuer session and made real tool calls after the original token expired. The first-party Reader showed UNKNOWN after the original bearer expired while the refreshed consumer still worked. See [iPad P6 and refresh evidence](mcp/MCP_CONSUMER_TASK_E2E.md#physical-ipad-p6-create-and-automatic-oauth-refresh).

- [PR #460](https://github.com/xoery83/OTR-mobile/pull/460) shipped the standard OAuth invalid-token challenge, verified over live HTTPS. [PR #461](https://github.com/xoery83/OTR-mobile/pull/461) is deployed on Writer `20a9630a3470` with `f684b6bc77c2` retained stopped. The package advertises factual descriptions and the standalone read-only Preview. QA1040's fresh private ChatGPT chat still reported that helper unavailable and showed the warning on the fallback confirmation. No Preview or Apply reached the Writer after cutover in that sample. [Live Preview evidence](mcp/MCP_CONSUMER_TASK_E2E.md#oauth-401-recovery-signal-and-live-ipad-preview-approval).

- Live Sydney self-service revoke of the second synthetic C04 Owner's exact ChatGPT grant returned 204. Auth Reader moved from CONNECTED to NOT_CONNECTED. In the old iPad chat, a new read yielded no itinerary and the Writer saw three 401s without tool dispatch. The same private connection recovered after separate issuer and business consent reviews. P1–P6 returned exactly the two authorized items and the Reader returned CONNECTED again. An actionable in-chat 401 recovery remains open. See the [live revoke and recovery evidence](mcp/MCP_CONSUMER_TASK_E2E.md#live-issuer-revoke-and-recover-on-the-existing-ipad-chatgpt-installation).

- [PR #455](https://github.com/xoery83/OTR-mobile/pull/455) is on Main `11e176de9` and Sydney Writer `9d67accd6223` with `ef39a648b792` retained stopped. The live Item list and search publish existing owning input schemas. On QA1040 iPad, a new ChatGPT conversation on the existing private plugin returned both authorized P1 items and results for all six families from one ordinary request. The prior second-account run required separate OAuth and business reviews. On return the original Native Account still showed Unknown. The second Account independently returned CONNECTED from the live Auth Reader, and QA1040 showed Connected from Settings and Import. It preserved the test draft across the Safari round trip and restored Unknown after switching back to the original Account. The independent zero-install identity and one-review flow remain open. See the [physical itinerary evidence](mcp/MCP_CONSUMER_TASK_E2E.md#sydney-live-item-discovery-alignment-and-ordinary-ipad-read).

- [PR #446](https://github.com/xoery83/OTR-mobile/pull/446) on Main `809f70355` was deployed on Sydney Writer `ef39a648b792` with `7a6e978cbf7e` retained stopped. The authorized Codex App returned the same active Trip row before and after cutover. The new log recorded `list_trips`, HTTP 200 and 310 ms without account IDs or request payloads. Health, anonymous Reader protection and the unchanged browser and Capture assets passed. See the [timing and rollout evidence](mcp/MCP_CONSUMER_TASK_E2E.md#consumer-timing-evidence-and-limits). ChatGPT zero-install and positive Native rendering were still open at that rollout.
- [PR #442](https://github.com/xoery83/OTR-mobile/pull/442) was deployed from Main `01b3c0d40` on Sydney Writer `7a6e978cbf7e`, retaining `e0e947117fe9` stopped. QA1040 iPad asked to list Trips in a fresh chat and received a working Trip.XO text authorization link in its first response. One tap opened the official permission flow. On the synthetic Account, one Email OTP led to the permission panel, and Cancel showed Connection canceled. Return to Native remained Unknown and preserved the Import draft and PDF. This is a returning authorization case. See [live evidence](mcp/MCP_CONSUMER_TASK_E2E.md#physical-ipad-chat-authorization-link-and-formal-cancellation).
- Signed QA1040 from Main `3a7da6e19` is installed on the wired iPad. The same Account, Import text and PDF survived the in-place update. QA1040 showed Unavailable offline and read the Reader again after Wi-Fi returned. The old QA1037 package is retained. In a separate QA1037 sign-in cancellation run, the generated ChatGPT authorization button failed to navigate on iPad Safari, while the plain link opened the official page. Closing the page before sign-in returned through Safari to the original draft, with no decision submitted. See [QA1040 and cancellation evidence](mcp/MCP_CONSUMER_TASK_E2E.md#qa1040-ipad-build-and-authorization-cancellation).
- [PR #436](https://github.com/xoery83/OTR-mobile/pull/436) is on Main `ec8a4939f` and Sydney Writer `e0e947117fe9`, with `5538dd0d02fa` retained stopped. Consent and its automatic readback share a 20-second browser deadline. The exact deployed asset in isolated macOS WebKit displayed the recovery action in 20.004 seconds and then recovered the original decision. Auth CI, live HTTPS asset readback and existing connected Account context passed. Physical iPad decision-timeout recovery and zero-install acceptance remain open. See [Consent timeout evidence](mcp/MCP_CONSUMER_TASK_E2E.md#managed-consent-timeout-recovery).
- QA1037 renewed expired Consent with one Email OTP and one Allow Connection, then read the Trip after manually reopening the chat. Import restored the draft and PDF. ChatGPT remained Unknown with four eligible issuer sessions despite fresh approval. The personal Trip.XO plugin and legacy listing reference the same underlying App. The connected Codex App still exposes the original 58 tool names. The exact Sydney bundle returned 59 in isolated discovery, including the read-only preview. First-install ChatGPT access and discovery remain open. See the [Consumer evidence](mcp/MCP_CONSUMER_TASK_E2E.md#private-app-tool-discovery-reconciliation).
- [PR #431](https://github.com/xoery83/OTR-mobile/pull/431) closes the expired Managed Consent form and offers return to the verified provider after browser-session cleanup. Cleanup failure has a localized alert. Auth CI, 102 targeted tests, independent review, and isolated Chrome mobile Chinese dark and desktop English light passed. Main `2504f7f34` was deployed on Sydney Writer `5538dd0d02fa` with `a5b4c08826aa` retained stopped. Independent HTTPS matched the browser asset `164d00f76fd6af59cfcd0cf839ec80c61aa697fcf07456e0608db419af450055`, health 200 and Reader 401 AUTH_REQUIRED. The Writer verified the existing Managed MCP, Capture and runtime configuration. Physical iPad Import still displayed the returned Unknown ChatGPT state and restored its existing draft and PDF. First-install iPad flow and positive Connected remain open.

- Sydney deployed the Owner-approved Auth connection Reader on Writer `a5b4c08826aa` with `f099a928c51f` retained stopped. SQL owner and restricted ACL independently verified. Existing registered ChatGPT client is the sole status binding. Independent HTTPS returns `401 AUTH_REQUIRED` where the route returned 404. Health, browser and MCP hashes passed. QA1037 showed Unknown for ChatGPT and Unavailable for Claude in both Native entries, restoring the existing Import draft and attachment on return. Positive Connected evidence and distinct-user installation remain open. See the [Consumer acceptance evidence](mcp/MCP_CONSUMER_TASK_E2E.md#native-v4-private-consumer-checkpoint--9-december-2026-nzdt).

- [PR #396](https://github.com/xoery83/OTR-mobile/pull/396) is on Main `7378e7d04` and was deployed on Sydney Writer `9626d7e4a407` with previous Writer `bae6892d4febe` retained. Independent HTTPS readback matched the exact browser asset SHA-256 `02b6b392731bea04e58e232c5d92e63781ad599ece3911624bf5725f4c36e340`. Capture retained SHA-256 `07672900d6ca127c168be715d232913375dc60c59825c7155d6556e912f21583`. Auth CI and isolated Chrome and macOS WebKit checks passed. [PR #394](https://github.com/xoery83/OTR-mobile/pull/394) was the narrow earlier ChatGPT attribution fix. [PR #395](https://github.com/xoery83/OTR-mobile/pull/395) records durable coordination and independent review.
- [PR #397](https://github.com/xoery83/OTR-mobile/pull/397) is on Main `de9a6244f` and deployed on Sydney Writer `b564546158b0`. It replaces only the browser asset with SHA-256 `a018f94033bf276b6a1b2b1d7f9af963f7fb7005f6ed164d53da81012107920e`. The Web login uses 52px pill controls matching the Native 52-point geometry, with an inline email action. Auth CI and independent browser keyboard checks passed.
- The Owner's ChatGPT cold-install control used QA1033 on the physical iPad. Settings → AI Connections opened the existing private Trip.XO page directly. Install Plugin showed the branded Sydney login. A registered synthetic Email OTP login closed the authority tab. The originating ChatGPT plugin page then reported installed and connected. This control reused a previously known test identity. The number of permission reviews for a never-authorized Account remains open.
- An ordinary Trip-list request in a new ChatGPT chat produced `OTR_CONSENT_REQUIRED` and displayed a continuation link without prompting for tool names. The link opened the branded Trip.XO page but stopped before sign-in with the expired or unavailable message. No Trip names were returned. The actual link shape was not confirmed. The current test therefore leaves standard installation observed, first business access and single-review acceptance open.
- [PR #393](https://github.com/xoery83/OTR-mobile/pull/393) merged after 124 independent targeted checks and isolated SQL verification. It keeps Unknown when more than one eligible issuer session prevents exact binding, and Unavailable on a mismatched pinned client. The approved Reader deployment above supersedes the earlier 404. Settings and Import retain the existing shared surface and refresh design.
- See the [private Consumer checkpoint](mcp/MCP_CONSUMER_TASK_E2E.md#native-v4-private-consumer-checkpoint--9-december-2026-nzdt) for the deployed browser and iPad control. The physical iPhone signed QA1033 opened the existing plugin and the business authorization sign-in, cancelled back to the same chat, and returned to AI Connections showing Connection status unavailable. On iPhone QA1033, Import → AI Connections → ChatGPT → App returned to the same composer with its synthetic text draft intact. That iPhone control did not cover attachment retention on iPad. The then-active Sydney Writer returned 404 before Reader activation. Distinct-user first installation, authoritative positive App status, full R1–R5, Claude and 15-second sync acceptance remain open.

- A returning synthetic iPad Account completed managed Consent and read Trips and P1–P6 through the real private ChatGPT plugin. The consent fallback opened ChatGPT Home, so the tester resumed the original tab. Actual OAuth context matched the pinned Sydney Client. [PR #400](https://github.com/xoery83/OTR-mobile/pull/400) was deployed on Sydney Writer `1d20d73571ec`. The iPad then read expenses, ledger history and the settlement list in a fresh ChatGPT conversation. [PR #401](https://github.com/xoery83/OTR-mobile/pull/401) was deployed on Sydney Writer `af0e08752185`. Actual iPad and independent OAuth returned a server-calculated Settlement preview. R1 passed for this returning synthetic Account. The first iPad R2 Preview did not validate after duplicate ChatGPT platform approval prompts. A second iPad run failed on a date-only temporal tuple. The risk runtime candidate advertises the canonical date-only example. Independent OAuth applied a separate L1 synthetic item once and verified its original APPLIED receipt and unique object. [PR #403](https://github.com/xoery83/OTR-mobile/pull/403) was deployed on Sydney Writer `e96108a7dc92`. The iPad completed a real natural-language L1 P1 Create with exact Preview/Apply and two platform prompts. Independent readback matched the original APPLIED receipt and found one object. A new private iPad chat applied a title-only edit of the same object at revision 1. Independent P1 readback showed revision 2, one matching object and the original date. After fresh managed consent on iPad, the original P1 update receipt independently returned APPLIED and the original ChatGPT conversation read Trips again after manual tab return. A fresh natural-language Expense case completed L1 creation and title update with exact Preview/Apply. Separate owning Ledger reads confirmed both original APPLIED receipts, and independent list reads found one matching DRAFT expense at revision 2 with only its title and server metadata changed. On iPad, the same synthetic Account displayed the ChatGPT P1 and Expense edits in Native. A Native-only title edit returned the same P1 object at revision 3 through the owning read and a fresh private ChatGPT conversation. The Import Composer retained temporary text and context across the real plugin round trip. The Settings stack opened the exact plugin and stayed unavailable for the same synthetic Account. Foreground timing, attachment retention and positive Reader state were still open in this initial control. [PR #405](https://github.com/xoery83/OTR-mobile/pull/405) fixes the browser's expired/unavailable request message on Main and on Sydney Writer `3b2e1f999d8d`. The Browser bundle and health were read back independently. At that rollout the protected connection Reader returned 404. See the private Consumer checkpoint above.


- Desktop private ChatGPT applied a fresh title-only P1 operation while iPad Native stayed on the same item. The owning receipt verified revision 4. The old title remained 18.9 seconds after a confirmed independent receipt read and changed after the tester reopened the detail. The P1–P6 focus fix reuses the existing foreground reader, whose 45-second interval still leaves the 15-second acceptance open. See the private Consumer checkpoint for the failed sample and measurement limits.

- R5 CAS passed for one real desktop ChatGPT operation. A physical iPad update advanced the same P1 item from revision 4 to 5 before the original desktop Preview was applied. The matching original receipt returned `REVISION_CONFLICT` and independent readback confirmed the newer title and no replacement object. The HTTP 409, transport recovery, permissions and token cases remain distinct.

- Signed QA1034 was installed in place on iPad and verified at Main `e39014012`. A fresh desktop ChatGPT write returned the original APPLIED receipt at revision 6, and the open iPad P1 detail automatically showed the title within 5.82 seconds of the approval-click lower bound. This validates the focused-detail fix. QA1034 used the 45-second cadence. The separately signed [draft PR #410](https://github.com/xoery83/OTR-mobile/pull/410) QA1035 candidate installed on the iPad with a 7-second focused-read interval. ChatGPT produced the candidate test Preview but did not expose an Apply approval, and the original receipt lookup returned 404. QA1035 recorded no timing. QA1039 below qualified the same candidate near the start of a polling interval.

- [PR #412](https://github.com/xoery83/OTR-mobile/pull/412) keeps the existing Import AI Connections link visible with staged attachments. Signed Main QA1036 verified on the physical iPad: a synthetic note, PDF and unassigned context survived Import → AI Connections → private Trip.XO in Safari → App → original composer, and the same PDF still previewed. This used a returning account and displayed Connection status unavailable.

- On Main QA1036, the original private ChatGPT Expense title Preview remained UNKNOWN after its generated Save button submitted a follow-up without the app tag. Reselecting Trip.XO restored read access. A separate natural-language note-only request completed Preview and Apply in one ChatGPT turn with two platform approvals. The owning receipt and object confirmed the same Expense at revision 3. The iPad Expense detail still showed the old note 35.62 seconds after the successful receipt read. Reopening the expense displayed the new note. QA1037 and QA1038 below verify the subsequent Expense focus fix.

- The signed [PR #415](https://github.com/xoery83/OTR-mobile/pull/415) QA1037 Expense focus candidate passed one real private ChatGPT → iPad foreground sample. The original owning Ledger receipt confirmed the same Expense at revision 4, and the open detail rendered the new title automatically within 7.75 seconds of the approval click's pre-dispatch timestamp. QA1037 was a private single-iPad run. The Expense fix subsequently merged to Main `589a927be`.

- Instrumented QA1038, with the same Expense behavior as QA1037, passed a second private ChatGPT → iPad run near the start of the polling interval. Approval began within 1.01 seconds of an empty Ledger cache installation. The exact Expense note reached revision 5 and was visible on the same screen by 7.81 seconds. On the iPad, the next authenticated read took 438 ms, SQLite apply 21.55 ms and apply-to-detail state commit 23.23 ms. QA1037 was restored. Concurrent load and exact durable server commit attribution remain open.

- Signed instrumented QA1039 verified the [PR #410](https://github.com/xoery83/OTR-mobile/pull/410) cadence candidate on the physical iPad. The original private ChatGPT L1 receipt confirmed the same P1 item at revision 7, with only its title changed. Approval began within 0.98 seconds of an empty Core cache settle. The same detail showed the new title by 7.80 seconds. The next authenticated collection read took 347 ms, owning SQLite apply and accepted-certificate readback 138 ms, and the following React detail commit 321 ms. This covers one focused P1 detail. Concurrent load and other routes remain open.

- Main includes the verified P1 focused cadence from [PR #410](https://github.com/xoery83/OTR-mobile/pull/410). A fresh physical-iPad ChatGPT chat independently displayed the same authorized P1 revision 7. Reopening the original save chat on iPad surfaced the matching APPLIED receipt without a write prompt. Owning reads before and after showed the same receipt and unchanged item. The platform did not expose a fresh receipt transport trace. This adds the R4 positive control and R5 user-visible prior receipt evidence. Other roles, revoke/cache and transport recovery remain open.

- The Owner confirmed the Beta experience requires ordinary eligible Accounts and Trips, visible Trip.XO branding for the underlying App, one initial account consent, one first ordinary write confirmation and no repeated routine prompts. The existing connector inherits Allow low-risk actions and still shows OTR DEV QA in ChatGPT approval cards. On iPad, the private create did not save, and the pure independent L1 Preview succeeded. An independent foreign synthetic P1 list returned 403. The host still asks about Preview on a tool that also supports Apply. The target remains open under the [AI Connections UX contract](mcp/MCP_AI_CONNECT_UX_CONTRACT.md#native-v4-beta-brand-and-routine-write-confirmations).

- The standalone read-only ordinary Preview candidate reuses the exact original L1 digest. The local MCP SDK verification confirms scope enforcement, rejection of destructive requests and invalid digests, and one owning dispatch only after the original Apply. [PR #421](https://github.com/xoery83/OTR-mobile/pull/421) deployed the verified Managed MCP bundle to Sydney Writer `736a592ccf7c`, retaining `3b2e1f999d8d` stopped. The iPad read and preview checks remain pending authenticated discovery. The actual iPad managed Consent attempt at 14:45 NZDT returned 403 at consent read in 109 ms and its read-only recovery returned 403 in 108 ms. The original decision was not resent. The Web error and recovery action were below the fold. [PR #422](https://github.com/xoery83/OTR-mobile/pull/422) moved recovery to the main consent panel and bounded browser session lookup. Auth CI passed. Sydney Writer `f099a928c51f` now serves the exact browser asset `01445110ccd0e8a154ade59ba9e394ffe13dc9a55b54de4f3f26dba21456d643`. Independent HTTPS byte readback and health passed. Prior Writer `736a592ccf7c` is retained stopped. iPad verification of the new recovery panel and a successful fresh managed consent remain open.

## Shared DEV SQLSTATE follow-up · 8 December 2026 NZDT

- Main `2bea78736` includes the P0 request budget fixes, Profile conflict
  compatibility and protected Ledger Review candidate. The separate [business
  SQLSTATE candidate](../supabase/dev-forward/business-conflict-codes/README.md)
  covers the verified Metadata, MCP approval, Person create, Standing
  configuration and Auth QA closure signals. Its existing owning roles and
  receipts apply. Person lock contention resumes the original Operation.
- The isolated Backend and catalog checks support review. Shared DEV
  installation, independent readback and business acceptance remain on the
  protected release flow.

## Account and Profile consolidation · 7 December 2026 NZDT

- Settings now leads with the active Account summary. Manage Account reads
  authoritative Apple, Google and Email identities. Current sign-in and the
  device's Last used overlay come from successfully activated typed logins.
  Device and per-Account history use the existing secure Account index.
  The ordinary and invitation sheets only prefill a verified Email OTP
  address. Add-account shows the method and opens with a blank email.
  Logout keeps history, explicit local Account removal clears its record,
  and token refresh, restore and linking do not record a new login.
- Explicit Apple and Google connection keeps the same Account and checks the
  provider set independently. Shared DEV read-only Auth audit found 39 normal
  accounts, no observed cross-account email collision and no recorded audit
  history. Keep the existing OAuth automatic-link policy and use signed-device
  same-Account and conflict regressions before qualifying the new candidate.
- Account-private AUTH-C03 Profile sync and separate contact verification have
  source candidates. Shared DEV enablement requires the existing protected
  Profile storage/runtime path and the Contact Email migration, runtime role
  and sender configuration. A default-closed Host composition candidate now
  loads both ports from one protected Sydney mount, optionally scopes them to
  explicit test Accounts, and expires the runtime and retires its dedicated
  Contact Email connection. The contact adapter passed isolated SQL tests.
  Email OTP connection still needs Auth qualification of the exact
  same-Account flow. See [API contract](API_CONTRACT.md).
- PR #359 merged as Main `8fb528155`. Shared DEV installed the Profile and
  Contact Email schema candidates. Active Writer `70c24dacf972` exposes
  Profile to the one qualified synthetic Account. Original Writer
  `c6a0b0e54897` is retained. Contact Email has no LOGIN credential or sender
  mount. A real registered Email OTP session wrote Profile revision 1.
  Recovery returned original receipt `e3ef97ed-9408-4a8f-97e3-300af665d18e`
  and independent readback matched the three private fields. The same
  operation replay returned the same receipt. Native client qualification
  requires the exact build-scoped Account and a cold-device readback.
- Native QA976 completed ordinary Email OTP on the synthetic Account and
  reproduced a Guest preflight failure before any recovery checkpoint. The
  current SQLite 91 private Profile migration now has a scoped Guest layout
  check. Guest Profile reads reject any staged Account operation. The original
  Guest publish and receipt contract remains required.
- Data path. C03 fields are owner-private, drafts and original pending
  operations are account-scoped in SQLite, and only an explicit edit queues a
  historical draft. C03 verifies the original receipt, server revision and
  private readback. Contact challenges and receipts are server-owned and UI
  must represent authoritative outcomes. Device L1 and deterministic L2 cover
  local state; qualified backend and real provider readback are required for L3.

### Active Account delivery scope added by Owner

- Last used includes the device-local provider badge, exact verified Email OTP
  prefill, Add-account suppression, per-Account history, invitation reuse, removal
  cleanup and actual Google, Apple and Email visual and signed-device acceptance.
- The shared Verify email page covers normal sign-in and sign-up, invitation login,
  Contact Email add/change and the explicit Email connection once that Auth
  contract qualifies. It uses native editing and AutoFill with the owning
  challenge length and real resend timing. Capture four actual App states and
  update the existing Nelson Auth cases.
- QA976 confirmed Email Last used after sign-out and cold start, exact Email OTP
  relogin and blank Add-account Email. The Email hint anchors inside the text
  field before the clear/send controls. Manage Account uses compact Connect tags
  and distinguishes linked Identities from the method used for the current session.
- Beta ships hosted native Connect independently of Disconnect. Leave the hosted
  project's shared browser-linking and unlinking setting off. The isolated GoTrue
  concurrency patch is a diagnostic candidate for Supabase, with no App or hosted
  deployment path. Defer Disconnect pending provider support for the public route
  and an explicit Email OTP stop contract. Retain those Nelson cases as deferred.
- QA978 now includes Connect Email behind its DEV build flag. The paired
  Auth v2.199.0 local SMTP test verified same-email re-login, occupied address
  rejection and two-address confirmation with the original Account. The
  release candidate installed on the iPad and phone simulator and read the
  already connected QA Account. Live verification needs a test OAuth-only
  Account and both inboxes. Sydney Contact Email remains pending the protected
  Resend credential.
- Shared person avatars display two initials where the name provides them.
  Simplified Chinese uses 通知 for the Updates tab, menu, and inbox.
  Include both presentation checks in the iPad and Simulator pass.
- Keep the original Profile/Contact Email/Identity goals in scope. Required
  closure includes iPad and Simulator, ordinary Provider login and re-login,
  successful real Contact Email and Apple Private Relay delivery, Nelson
  acceptance, Main integration and the exact Shared DEV evidence.

## Invitation browser handoff · 7 December 2026 NZDT

- The same-origin DEV landing offers separate Copy invitation link and Open
  Trip.XO actions. Its native URL carries no invitation material. The paste
  route preserves any existing pending invitation, and the separate brand
  landing retains its cross-origin Universal Link.
- Regression coverage includes iOS Chrome and WeChat browser branches,
  denied clipboard access, and navigation without invitation capture.

## OD01 Delete Trip · 7 December 2026 NZDT

- QA962 from candidate 43f5918b is installed on the Guest simulator and the
  existing physical iPad. The simulator exercised Cancel, Delete, automatic
  return to My Trips, exact-name Search with zero results, and cold My Trips.
  SQLite verified the disposable Trip's durable tombstone and the unaffected
  control Trip. Guest tombstones retain original rows and exclude supported
  deleted Trip records from Account adoption. Wireless loss was not injected.
- Physical iPad preserved its existing Account. The Owner Edit Trip sheet
  displayed the Chinese Delete Trip action, and the linked Traveler could not
  open editing on the paired shared Trip. Physical verification was read-only.
- TypeScript, UI Guard, and 303 targeted tests passed on the candidate.
- The App Owner path is scoped to a normal registered Account, keeps the exact
  revision/hash and original deletion operation, and reads back a lost outcome
  without a second submission. MCP continues using its existing approval path.
- Follow-up candidate coverage confirms an uncertain response, a gateway
  conflict without an owning receipt, and a temporarily forbidden receipt read
  all retain the original operation. Reopened Edit Trip uses the pending
  status action to check the same receipt. An offline-injected Guest test also
  verified the active Trip's real adoption projection and zero fetch calls.
- A verified Owner deletion receipt now closes current-account Core and
  Ledger cache access in the same SQLite transaction as the tombstone. The
  linked account's own cache and retained histories remain scoped. Tests
  verified an old graph cannot refresh after local denial and that an injected
  SQLite write failure rolls back both changes before the same receipt recovers.
- The [OD01 migration candidate](../supabase/dev-forward/od01-trip-delete/README.md)
  checked the recorded Sydney function definitions and grants. Isolated
  PostgreSQL 17 passed forward and pre-use rollback, Owner-only standalone
  and shared deletion, four account revocations, stable and directed invite
  closure, failure rollback, immutable receipt recovery, and retained rows.
- **Shared DEV CLOUD_E2E_PASS for OD01 fixtures.** PR #350 merged as Main
  `01c4f626`. Sydney Writer `43f910c9918e` passed the protected preimage,
  migration and independent postimage. The original Writer `bd89a3c41b2a`
  remains available for service rollback. Its inverse is pre-receipt only.
  The enabled first-party port is limited to the two exact synthetic Trip IDs.
- The registered Owner deleted a standalone and a shared Trip through Delete
  Trip in the simulator. Sydney independently read the unique APPLIED
  originals `2e93e4e5-1aaf-4e46-b979-aff63b51ac21` and
  `59f2e3f2-50b3-4aca-838d-14cb8484a79c`. The shared Trip's two linked
  accounts were denied and the stable link changed from VALID to UNAVAILABLE.
  Create, three Claim receipts, roster and invitation history matched their
  pre-delete hashes. Financial retention was exercised in isolation.
- Physical iPad QA963 opened the shared Trip as the approved test Traveler.
  After deletion the open page lost its data, and cold My Trips had no row.
  This pass used an independent registered synthetic account and left the
  pre-existing pending link outside the test. No physical iPhone used.
- Simplification. Reuse Edit Trip's native confirmation, the existing lifecycle
  contract, Sync Engine, and normal account authentication. No new dependency or
  separate approval UI. Retain account/Trip authorization and original records.

## Day Feed expanded header · 7 December 2026 NZDT

- **Simplification.** The existing native toolbar keeps Menu and Search around a wrapping Trip title. Day uses a compact destination and date capsule above the supplied mountains asset and a themed gradient. A default first-day hint with no measured scroll anchor enters at the Trip header. Saved anchors, explicit dates and collapsed navigation keep their existing paths.

- **Day rows.** P1–P6 compact rows share the same leading clock rail and title column. A single same-day Flight or Train row uses its departure clock for floating-time ordering. Qualified instant order, Base and NOW retain their existing projections.

- **Day Focus maps.** Floating Day cards use the same Today and Future presentation as the day heading. Focus offers directions for a precise target or opens Maps for an address or place search. The display context does not qualify an itinerary clock.

## Trip Home widgets · 7 December 2026 NZDT

- Members uses overlapping avatars. Today and Journey Snapshot use the same primary and secondary actions as Members. Past Trip review opens the first valid Day in Floating mode when the Trip has no named zone.

- **People.** Ledger opens the current trip roster. Member actions use a compact native child sheet in the People stack. A verified rename receipt updates the local member label alongside the queued operation. Older Ledger snapshots retain the newer label.

## Booking import presentation · 7 December 2026 NZDT

- **Simplification.** P3–P5 use the Flight import action row and open as a child of the existing itinerary Sheet. Native scroll owns the keyboard insets. The original editor remains responsible for intake, advice, undo and Save. Independently presented forms use the shared Sheet host with editor controls.

- **P2 Edit.** An existing flight opens directly with all editable fields and the shared import action row. The import child Sheet brings results back to the same draft. Flight lookup remains an option in the separate New flight chooser.

## BETA-04 physical QA926 · 7 December 2026 NZDT

- Both physical devices restored their existing accounts after upgrading to the same signed Main `351853ad`. iPad live P2 Find and iPhone live P2 Import saved, reopened from cold Day into Immersive, and matched their original APPLIED receipts. iPhone also saved one linked participant on the PRIVATE NZ412. Exact Traveler search returned zero. The linked iPad reopened Selected P1 and shared P3–P6 from Day. The physical iPhone held-drag confirmation and cancel preserved the original time. Historical P3 still has zero original receipts and remains on receipt-only recovery. [QA926 evidence and scope](beta/BETA_STATUS.md#beta-04-qa926-unified-physical-acceptance). TestFlight remains NO GO.

## Day Feed time move · 7 December 2026 NZDT

- **QA925 P1 time move.** The Day viewport retains the native held pan when a row is recycled. A normal simulator long press and drag changed a synthetic P1 from 20:00 to 20:30 on December 6 through the existing confirmation. A separate canceled move left the original time in place. Cold Day showed 20:30. Sydney independently matched original APPLIED receipt `00e89c31-a21d-4c3d-ac60-fe989d4fca07` and stored 20:30 at revision 2. Focused suite 197 passed. Physical drag and the wider BETA-04 device matrix remain open.

## Form Assist materials · 7 December 2026 NZDT

- **Shared DEV photo and PDF.** Main `f7bf9c6e` Capture is live on Sydney Writer `bd89a3c41b2a`. Ordinary QA919 saved a Stay from a real photo extraction and a Rental from selectable PDF. Both have independently verified original APPLIED receipts and cold Day readback. The PDF pickup location required manual input. [Evidence and remaining checks](beta/SHARED_DEV_AI_ENABLEMENT.md#booking-image-and-pdf-acceptance--7-december-2026-nzdt).

## Native Beta checkpoint · 6 December 2026 NZDT

- **Form Assist booking sheets and intake time.** Ordinary Shared DEV simulator confirmed P3 Stay and P4 Rental pasted-text autofill and independently verified one APPLIED Create receipt each. PR #330 removes the redundant preflight and puts the shared Camera, Photos, Files and text sheet above the open P3–P5 draft. Add another follows the draft fields. QA919 verified all three new panels, synthetic Photos/PDF selection, and a real P5 text result in 7.3 seconds through the first ready read. It reopened the same editable draft, added a separate empty draft from the footer and independently verified the original Transport Save receipt. The Stay image Provider returned TEXT citations for an IMAGE source, so the existing validator published no suggestions. The scoped 215 tests, typecheck, lint and UI guard pass. See [Shared DEV model checks](beta/SHARED_DEV_AI_ENABLEMENT.md#shared-dev-model-settings-and-live-checks--6-december-2026) for timings and remaining device acceptance.

- **QA912 paired physical follow-up.** Signed Main `406acc14` cold-opened the existing Google synthetic Trip on the iPhone Owner and iPad Traveler. Both showed the same shared Train without the gray row fill and the adjacent Activity. Independent DEV matched both original APPLIED Create receipts and access fields. See [QA912 evidence](beta/BETA_STATUS.md#beta-04-qa912-physical-transport-follow-up).

- **QA911 P5 Day Feed visual regression.** Compact scheduled transport now inherits the surrounding Day background. A signed iPhone simulator cold-opened the same existing synthetic Train used in the before capture. QA911 showed an uninterrupted day surface. Independent review, 64 focused tests, typecheck and UI guard passed. See [BETA-04 visual evidence](beta/BETA_STATUS.md#beta-04-compact-transport-surface).

- **QA909 BETA-04 unified physical Main.** Both authorized devices cold-opened their synthetic Day on identical signed Main `9e183e62`. The iPhone verified the revised flight Import, the real disabled Find state, and opening and leaving the dated manual editor. QA909 iPad discarded an added participant on QA8931, reopened the original companion after a cold launch and independently matched both original receipt hashes. The same physical iPad completed the Find-unavailable manual fallback for QA9226. It saved the carried number and date, saved authored airports and one terminal edit, discarded a different terminal draft and reopened the exact flight in Immersive after cold launch. Shared DEV verified the same three original APPLIED receipts. iPad cold-opened the original QA8931 with one participant, with independent readback of both original APPLIED receipts, and opened the renamed P3 stay. QA909 also reopened all six saved families on iPad and verified Owner versus linked Traveler visibility for the shared controls and private QA8882. QA908 qualified the keyboard open/close behavior on simulator. The physical QA909 iPhone also verified Import with the reported Sogou software keyboard and no Day content showing below the sheet. See [QA909 evidence](beta/BETA_STATUS.md#beta-04-shared-main-candidate-qa909). The same signed iPhone Owner created a shared Train and Activity, and the linked iPad Traveler cold-opened both in Immersive. Each has exactly one APPLIED Create receipt. See [shared P5 and P6](beta/BETA_STATUS.md#beta-04-physical-shared-p5-and-p6). Original P3 receipt and metered P2 remain open. TestFlight remains NO GO.

- **QA901 BETA-04 physical Selected visibility.** Both signed devices used the same source tree as Main `ed790eea`. On the existing synthetic Google Trip, the cold iPhone Owner Day showed both Selected P1 controls. The linked Apple iPad Traveler saw only the row granted to its Person and opened its Immersive Details. Independent DEV readback matched both original APPLIED receipts, revision 1 and each exact Person grant. The [Beta register](beta/BETA_STATUS.md#beta-04-selected-visibility-physical-pair) records the test IDs. Retained P3 receipt recovery and metered P2 remain open. QA901 also verified in-place invitation Copy feedback on iPhone. TestFlight remains NO GO.

- **Trip invitation sheet and compact URL.** Main #308 restores a link-first sheet, full-height QR expansion and a normal invitation-link fallback when the directed reader has no eligible registered recipient. QA899 verified iPhone bottom coverage and QR equivalence. Nelson F09 and F13–F15 carry the expected behavior. Shared DEV compact links remain opt-in until the public landing and Apple association are qualified.
- **Trip.XO invitation landing on Shared DEV.** Main #309 and the read-only Core transaction fix #312 are live on the Sydney Writer. The deployed Capture asset SHA-256 is `2d76e040769c5ce0204bd006b293d56503c95914356263a1a46480e533825652`. Both predecessor containers remain available for rollback. The existing signed-app QR yielded the original HTTPS link for the open synthetic invitation. A live browser showed its actual trip name, dates and aggregate counts. The issuer has no public display name, so the page rendered a neutral title. Accept and the clipboard matched the original link, and an invalid credential hid the preview. The origin and Apple CDN both served AASA for the original path and short alias. The Core gateway alone has the preview function grant. The browser made no invite or Claim writes. Brand DNS, WeChat device behavior and distribution remain separate. TestFlight remains NO GO.

- **QA895 Members review card.** Physical iPhone cold Trip Home displayed the real pending count without first entering Updates. The card opened the existing review route and was gone after the QA rejection and second cold launch. Both physical devices installed the same signed build. The QA895 observation is Native evidence. Beta04 retains its existing open items.

- **BETA-04 physical linked Traveler and visibility.** On QA894 the Google iPhone reused the existing general invite in synthetic Qa1206googleonly and created only the distinct QA894IPAD Person for the Apple iPad. The iPad submitted its original Claim and the iPhone Owner approved the same Person in Updates. Independent Shared DEV confirmed one original `PENDING_REVIEW` and one original `LINKED` receipt, request revision 2 and the expected Apple account linked as `group_member`. The cold iPad Day opened the GROUP stay SKYCITY Casino in Immersive and exact Trip Search returned zero for the iPhone Owner’s independently verified PRIVATE QA8882. During this pass Updates offered review while the Members widget did not surface the pending request. Local evidence is `QA894_PHYSICAL_LINKED_CLAIM_AND_VISIBILITY.json`. SELECTED_PERSONS, original historical P3 recovery and live metered P2 Provider acceptance remain open. TestFlight remains NO GO.

- **BETA-04 unified physical QA894 and nonmember control.** The iPhone returned to Device Hub and upgraded in place from QA892 to the same signed QA894 product as the iPad. The existing Google session cold-opened synthetic Qa1206googleonly and QA8882 from Day into Immersive. A separate cold route to the Apple synthetic Trip showed that Trip data was unavailable to the iPhone account. Independent Shared DEV readback confirmed distinct owners, no linked iPhone Account in the Apple Trip and one known GROUP and one known PRIVATE control item. No business mutation was submitted. The linked counterpart read on both physical devices and SELECTED_PERSONS remain open. Local evidence is `QA894_UNIFIED_PHYSICAL_PAIR_PREFLIGHT.json`. TestFlight remains NO GO.

- **BETA-04 P3 ordinary Edit on physical iPad.** QA894 renamed synthetic Qa853 stay to Qa853 stay QA894 in one normal Save. Shared DEV independently found exactly one new original APPLIED `SET_ITEM_TEXT` receipt `fe7db1d5-e717-4b18-9a49-44dc49224762`, revision 7 → 8 and the same dates and participation mode. After process replacement, Day opened the same renamed Immersive Details with its original dates, two participants and three attachments. The separate historical P3 instruction parent was left untouched and its original operation still has no server receipt. Local evidence `QA894_P3_ORDINARY_EDIT.json` pins the before/after readbacks and Device Hub captures. See the manual physical matrix in [Beta Status](beta/BETA_STATUS.md#beta-04-manual-physical-coverage). TestFlight remains NO GO.

- **BETA-04 P5 Create on physical iPad.** QA894 from Main product `b3510dfe` created QA894 P5 Transport Create once through Day Quick Add in the synthetic Apple Trip. Independent Shared DEV readback found item `d3936e4d-ebb8-4551-89bb-aeac64fddb54` at revision 1 and its only receipt, original `7a2b235e-c4ec-421a-9b51-7b412ea17f82` APPLIED. Train, both authored endpoint labels, 21 November departure and unset clock values matched. The replacement App process reopened the same route from Day in Immersive with Everyone. Local evidence `QA894_P5_CREATE.json` pins the receipt and Device Hub captures. TestFlight remains NO GO.

- **BETA-04 P2 Cancel on physical iPad.** QA894 from Main product `b3510dfe` opened synthetic QA8931 from Day and edited the departure date from 6 to 7 December in the unsaved editor. Stay kept 7 December in the draft. Discard restored 6 December and one participant in Immersive, and a replacement App process reopened the same original from Day. Independent Shared DEV reads confirmed 6 December, revision 2, one selected companion, zero Journey links and only the two original APPLIED receipts. Local evidence `QA894_P2_CANCEL.json` pins the original readback and seven Device Hub screenshots. TestFlight remains NO GO.

- **BETA-04 paired-account visibility.** Standard Xcode simulator signing restored both existing ordinary QA sessions after the unsigned simulator build returned Keychain -34018. Both QA894 simulator installs cold-opened My Trips and QASync793N1. In Day, both showed shared P1 qadul831a1. The linked counterpart opened it in Immersive Details and also opened the Owner-created GROUP P1 QA Sydney Core Dec5A from Home. The Owner opened private P2 ZZ8192 from the 7 December Day Feed. The other account skipped 7 December in Day, its calendar showed no marker there, and its complete revision 84 and access 19 snapshot excluded the flight. The same scoped read on the Owner showed it. The simulator pair made zero business writes. The linked counterpart test applies to GROUP and PRIVATE on the simulators. The physical paired-account and SELECTED_PERSONS checks remain open. Shared DEV scope revisions 6 and 34 are still inactive. TestFlight remains NO GO.

- **BETA-04 unified iPad Day and Immersive read.** QA894 product code matches Main `b3510dfe`. Device Hub opened six existing synthetic Apple Trip items from Day on 14 November, 21 November and 6 December. P1 Qa1206 plan verified reached revision 2, P2 QA8931 revision 2, P3 Qa853 stay revision 7, P4 Qa1206 rental revision 3, P5 Qa1206 rail revision 2, and P6 Qa888 p6 create revision 1. Each matching item has independent APPLIED receipt evidence. This pass covers Day → Immersive; compiled Create/Edit/Cancel and cold evidence stays on its recorded device and build. The two physical synthetic Trips each have one linked Owner and zero linked counterparts. QA8931 is PRIVATE with one selected companion. The independent read still found zero receipts for the retained P3 operation.

- **BETA-04 P2 Participants on physical iPad.** QA893 from Main `3e3de360` created QA8931 in the existing synthetic Apple Trip. The first direct Participants save failed during Create acknowledgement. The regression shows the accepted row replaces two bookkeeping timestamps while preserving the semantic revision, authorized roster and authored values. QA894 from candidate `4df09e75` opened the same flight from Day in Device Hub, kept only the test companion and saved once. An independent Shared DEV read found flight `4a4e8783-e548-41ac-bfa8-a0d535685424` at revision 2, exactly one non-owner participant and zero Journey links. Original Create `6881e7c9-8965-4635-95f0-68ab75124441` and Participants edit `24887b35-5cc5-4fc0-9c85-d1867afa88b3` are both APPLIED. After process replacement (5055 → 5058), Day → Immersive showed one participant and reopening the picker confirmed the same companion. This verifies participation on the iPad. Cross-account visibility and live P2 Provider flows remain open.

- **Shared DEV standing AI.** PR #297 removed standing Beta product quotas and budget caps. PRs #326 and #328 enabled direct JSON flight extraction and repaired its protected request gate. PR #327 restored the existing Form Assist standing scope binding. The current [model and acceptance record](beta/SHARED_DEV_AI_ENABLEMENT.md#shared-dev-model-settings-and-live-checks--6-december-2026) includes independent metering, actual Token counts and both P2 normal-app save and cold-read results. Fresh live P3–P5, receipt/ticket inputs and complex documents are open. TestFlight remains NO GO.

- **Trip Home Today Widget V2.** Active Home uses the owning scoped Day occurrence projection for the Hero, later and earlier plans, Tonight and tomorrow. A scheduled flight keeps both endpoint-local clocks through its planned interval; sparse items remain untimed. The same details, dated Add and existing Import entries open from the card. Nelson covers P1–P6, authority, offline and Day consistency. On physical iPhone QA891, Today and View day showed QA1206 AKL to CHC at 12:00–13:00, and NZ685 stayed untimed. On QA892 the owner confirmed the previously clipped Tonight stay name and rental row are fully visible. The wider role and lifecycle matrix remains open.

- **Trip Home Members Widget V2.** The home card uses the existing scoped People roster, real connection state, eligible requests and already observed directed invitations. The self-only card exposes Add and Invite independently, with Guest sign-in reached from Invite. Travelers see permitted leadership and companions; Past has a quiet roster summary. The same People sheets and owning actions handle edits. Nelson coverage now includes lifecycle, account and role transitions. QA889 iPhone confirmed the compact two-person summary and horizontal actions. Other role and cross-device samples remain open.

- **BETA-04 P3 Shared DEV recovery.** Main #292 is deployed on the Sydney Writer. The first ordinary submission of retained operation `48809933-de87-49a7-bfec-839f27638eed` encountered the prior read-revision guard and the transaction rolled back. Independent readback still found zero original receipts. The narrow receipt-gated guard follow-up is live with the pinned SQL postimage. A separate normal iPad edit on Qa853 stay produced exactly one APPLIED `APPEND_INSTRUCTION` receipt for `e95b23ad-ea47-46fa-a3a0-36d03d3597d4`. The accepted stay reached revision 7 and the Trip read revision reached 34 with access revision 6. The same note reopened in the cold-start form. Original-operation recovery and qualified metered P2 Provider evidence remain open.

- **QA888 iPad P4 supplier edit.** The Owner edited the supplier of the existing synthetic rental and returned to Details. After process replacement the same rental displayed Qa888 rental co and one Participant. Shared DEV independently read revision 3 and the unique original APPLIED SET_RENTAL_DETAILS operation `9bda344d-dc20-48bb-84a0-09d50a3292b3`. The earlier Create and the original one-person Participants receipt retained their original digests.

- **QA888 iPhone offline P2 Create.** In the existing synthetic Google Trip, the Owner saved QA8882 for 7 December with Airplane Mode on and Wi-Fi off and opened it from Day. After CoreDevice replaced the process, the Owner reopened the same item from Day while still offline. Shared DEV had zero matching rows before reconnect and then one revision-1 sparse flight with one original APPLIED CREATE_SPARSE_FLIGHT receipt, operation `6a07a2e6-2861-4765-a5fc-64f544ed109c`, after the Owner restored connectivity. No retry action was used.

- **QA888 iPad P6 Create.** On the existing synthetic Apple Trip the Owner created one activity from Day and opened Immersive Details. Independent Shared DEV readback found exactly one activity at revision 1 and its original APPLIED CREATE_ITEM operation `db586e0e-7e2b-4511-a476-d91bd4dc5528`. After process replacement the iPad reopened the same item and displayed its title, date and Everyone Participants. Existing QA883 P6 Edit and Discard evidence covers a separate sample. The exact retained P3 instruction operation still had no receipt in Shared DEV.

- **QA888 iPhone P2 form and independent multi-flight Save.** The standard Flight details sheet covers the bottom navigation and keeps the single-flight Save checkmark at top right. Find and Import are available from the chooser. The Owner saved two drafts, `Nz5606` on 14 December and `Nz685` on 6 December, using Save 2 flights. Day opened the ordinary Nz685 Details, and a cold launch using that same route restored its date and Everyone Participants. Both exact server rows are revision 1, with one CREATE_SPARSE_FLIGHT APPLIED receipt each and zero Journey links. Original operations `34003ad2-cd72-4761-a78a-eacfaeb95ecc` and `ebd82d8a-e85b-4228-beb1-56ce3399694c` were read back independently. 190 targeted tests, typecheck, UI guard and scoped lint passed.

- **QA887 shared editor dismissal.** The Owner confirmed physical iPad New stay after an edit with the keyboard open. Light pulls from the title and the form did not prompt. After the keyboard closed, a deliberate title pull showed Stay / Discard. Form scrolling is separate from dismissal in hosted P1–P6 editors. The iPhone already confirmed the compact P2 chooser and direct close in QA886. The same compatibility suite passed 189 tests.

- **QA886 P2 sheet on physical iPhone.** Both devices installed and launched the signed candidate from `fe2ddf01`. The Owner confirmed the iPhone chooser is compact, closes without confirmation when untouched, and settles after a short drag. A deliberate pull with an edited draft shows Stay / Discard. Tests cover the shared P1–P6 dismiss behavior. The iPad install and launch are confirmed; the Owner reported that a dirty stay can still prompt on a lighter pull from either the title or body. The follow-up separates form scrolling and keyboard dismissal from the intentional header dismissal and disables the duplicate native back gesture in the same hosted editors.

- **BETA-04 P2 creation candidate.** New Flight now offers separate Find, Import and Manual pages in the existing sheet. All open the same full editor and Participants picker. The chooser fits its three compact rows and can close directly before user input. The shared P1–P6 editors only begin downward dismissal after a completed deliberate pull; shorter pulls settle in place. A single segment saves directly. Your flights stages and orders multiple drafts. It saves each through the original writer and invokes Journey only after explicit selection. Nelson Programme cases were updated in the existing local case register. Sydney's ordinary metered V3 scope and the separate metered V1 lookup runtime remain unavailable for live Provider acceptance. Unsaved P2 values still have editor-session lifetime. Cold restoration of saved data and original pending operations continues through the existing repository and queue.

- **BETA-04 P3 service candidate.** The existing Core gateway and writer have a candidate for manual arrival/departure instructions on self-owned P3 stays. Existing Trip controls, the parent base, an immutable correction chain and inherited visibility are enforced. The pinned Shared DEV routine definitions and inverse passed isolated PostgreSQL 17 validation plus 384 focused tests. Live installation and recovery of original operation `48809933-de87-49a7-bfec-839f27638eed` remain pending.

- **BETA-04 P3 Native preparation.** The ordinary signed-in wake can select retained P3 instructions without an account opt-in. A never-submitted instruction must pass the existing Core capability and parent checks before queue claim. A closed capability leaves the original operation pending. The worker retains its final guard and receipt-first recovery. No wire or schema changes. Shared DEV still needs the owning command support before the retained QA883 operation can complete.

- **BETA-04 live availability.** The live Core capability and write-guard definitions handle ordinary stay details and do not list either P3 instruction command. The original P3 operation remains unsent. On QA883, a synthetic text submission reached the standard metered V3 Form Assist capability check and returned no suggestions. The Sydney V3 accounting mount is loaded, but its priced execution scope is inactive at revision 34. QA883 Flight Search used the legacy v2 endpoint and returned `503 AI_PROVIDER_UNAVAILABLE`. Find a flight in the new creation flow uses metered V1, whose live scope and mount are inactive and whose configuration still binds a QA Account/Trip. The owner directed that Beta use normal signed-in accounts and existing Trip authorization without individual QA approval. Day, draft Save and original receipt handling remain the same.

- **BETA-04 physical QA883 follow-up.** On the Apple iPad, P1, P4 and P5 discarded modified titles. Original P4/P5 receipt digests and latest revisions were retained. New P1 Create and rename, P3 Create, and P6 title Edit passed independent readback and cold reopen. Five local digests matched Shared DEV across those items. P1 and P6 recovered the edited titles and Day showed the new P1, P3 and P6. One P3 arrival-instruction save retained original operation `48809933-de87-49a7-bfec-839f27638eed` with zero attempts and `DEPENDENCY_BLOCKED`. The accepted stay remained visible, but its edit entry was still disabled after restart. Scoped Shared DEV readback found no instruction row. The ordinary Native runner does not enable instruction submission. Keep this original for owning recovery, including a qualified P3 parent and unchanged intent/CAS. Live flight lookup and AI Form result mapping remain separate open cells.

- **BETA-04 physical QA883.** The Google iPhone created a synthetic P2 from normal Quick Add and opened it from Day. Manual edit saved AKL → CHC, 12:00 → 13:00, both terminals and both local time zones. The same item restored after process replacement. Independent Shared DEV readback found both original APPLIED receipts and matching airport, terminal, local date, local time and zone values at revision 2. An unsaved flight number edit was discarded and the original flight reopened intact. The ordinary Flight search button and AI Form opened or were visible in the editor. Actual lookup and AI-generated field population remain open. The Apple iPad reopened existing P1 Details and discarded P3 title and Participants drafts. It created a P4 rental, changed its Participants directly to one person, added a P5 destination and discarded a P6 title edit. All three reopened cold via Trip Search. Five original APPLIED receipt digests, item IDs and revisions matched independent Shared DEV. Day Feed showed P1, P3 and P4 on 14 November, P5 on 21 November, and P6 on both 6 and 7 December. Additional permission and visibility cases remain separately scoped.

- **BETA-01 and BETA-02.** Both physical devices read back QA883 from the product tree in Main `cef5a8f`. The Owner completed Google sign-in on iPhone and Apple sign-in on iPad. Both retained the selected account after a verified process replacement. One unshared QA marker remained on the Google iPhone after a further cold launch and returned no exact-name search result on the Apple iPad. A freshly provisioned iOS 27.2 simulator with the same product tree manually created its first Guest Trip and recovered it on cold launch. Read-only SQLite found one Guest Trip, one original Create operation with zero attempts and no cloud acceptance. The ordinary Sign In entry opened from the Guest menu. Build705 remains the formal mixed Guest publication evidence with independent Shared DEV readback. The single physical isolation sample does not certify BETA-08 revocation or server permissions. The separate Build691 original remains eligible only for receipt recovery. Six focused suites passed 205 tests.

## Native Beta checkpoint · 5 December 2026 NZDT

- **QA883 iPad linked expenses.** On QA882, an outside tap on the native action-sheet popover dismissed the hosted Manage panel. QA883 on physical iPad showed the same confirmed NZ$3.00 expense under the native Close header. The ellipsis opened the existing destructive confirmation, the same outside tap left both layers in place, and Cancel returned to Manage with the original link intact. The existing iPad Ledger Search and Filter paths returned to the originating P1. No expense was changed. Focused tests, typecheck, scoped lint, UI guard and independent review passed.

- **QA882 offline iPad read.** While wired for mirroring, the iPad had Airplane Mode enabled with Wi-Fi and cellular data off. CoreDevice stopped and relaunched the app. The existing synthetic Trip opened from My Trips, its Imports Widget restored the original three documents, and Quick Look rendered the original activity PDF. Airplane Mode was then disabled and the previous Wi-Fi and Bluetooth states returned. This covers the documents-only Widget and locally retained original. Offline Batch and Review states still need the appropriate fixture.

- **Shared DEV original operations.** At 08:36 UTC, independent readback found that R05 Build691 still has the exact sealed stage and grant, with no target profile or terminal receipt. The older R07 Organizer request remains `PENDING_REVIEW` at revision 1 with the original claimant submission as its last operation. The separate `f9018770…` Submit still has the original invitation issue receipt and no Submit receipt or Claim request. The pinned Sydney R22 inspection found no verified same-operator channel or original hosted Task. All original identities were preserved and no operation was replayed.

- **QA882 physical Main candidate.** Both devices were upgraded in place from QA875 to the signed build from Main `60d49f63`. CoreDevice read back build 882 and launched Trip.XO on each device. The same synthetic Trip opened on the iPad, its Imports Widget showed the original three documents, and the activity PDF reopened in Quick Look. The iPhone returned to My Trips. The linked-expense interaction remains verified on the Recipient iPhone simulator.

- **QA882 R23 voice input.** The physical iPad's Import composer reported that on-device recognition was unavailable in its current language/device configuration. A second run accepted synthetic text and preserved it through the same failure. The test text was cleared and the composer closed without submitting. Both permission usage descriptions are present in the signed bundle. The two focused JS suites passed 38 tests and Swift session ownership and transcript checks passed. The physical test did not reach listening. Cancellation after listening with controlled audio remains open.

- **QA881 itinerary expense management.** PR #276 uses the hosted sheet with native Close and confirmed links only, including original amounts and an ellipsis for permitted actions. The Recipient iPhone simulator verified the same ZZ8192 links, the actual menu, Close, and return from Ledger Search. QA876 tested keyword plus date filtering and one new synthetic link followed by one exact unlink. Both original server receipts were APPLIED at revisions 83 and 84, and the source P6 link remained. No new business contract.

- **QA875 physical Main candidate.** Signed Main `9bd25c7` installed in place on both physical devices and read back as QA875. The iPad cold-opened its existing test trip and showed the three-file, documents-only Imports Widget. One tap opened the existing PDF in Quick Look, and View all opened Trip Documents. The linked-expense changes in QA881 have simulator coverage.

- **QA874 Import Details background.** PR #275 extends the theme background across the sheet body and bottom safe area. The signed Recipient iPhone simulator reopened the same pending batch and screenshot samples matched from the content gutter through the Home indicator area in Light and Dark appearance. Physical-device coverage for the Import redesign remains open.

- **QA872 Import Details and Trip Home Imports Widget.** PR #274 shares the status presentation and compact file row. The signed simulator build from product commit `9ad23c9` reopened the Recipient test Trip in place. The original pending batch stayed pending through Check status and its original text and history opened. The existing completed batch showed one recognized and one added result, and Walk opened in formal P1 Details. The Widget displayed three existing linked files, launched Quick Look directly and opened Trip Documents, Import Activity and the Composer through existing routes. Light and Dark appearance passed on the Recipient iPhone simulator. Focused tests covered other projections and original read recovery. Physical, offline cold-start and separate role acceptance remain unverified for this UI slice.

- **QA870 original Import on Recipient simulator.** Replacing an unsigned simulator build with a manually ad-hoc-signed bundle reproduced the earlier account read failure. The shared build wrapper with Xcode-local simulator signing (`CODE_SIGNING_ALLOWED=YES CODE_SIGN_IDENTITY=-`) recovered the same Account and Trip without changing authentication. Native history opened the original R22 text batch and rendered all 626 original bytes. The exact SHA-256 matched SQLite. The original intent is still LOCAL_FIRST, unconfirmed and without a Task. The older same-Trip batch resolved to its previously saved Walk and the list updated to Completed. Neither Recipient batch establishes the I3 pending Review or I4 failed-batch fallback. Root2 confirmed inactive rev34, no rev35 audit row, no original Task or Provider usage, and no current first-party session for the approved operator. The approved standing activation remains pending that session.

- **QA870 iOS sign-in entry.** On the physical iPhone, QA869 Apple and Google both reached their native authorization surfaces and canceled to the existing account. The Google system prompt displayed the old generated bundle name. Main #271 sets the iOS short bundle name to Trip.XO alongside its existing display name. QA870 from `da33b16` installed in place on both devices and the same iPhone prompt now displays Trip.XO. The embedded JS equals QA869 and the signed routes and container identities are retained. Successful provider sign-in and distinct-account physical collaboration remain open.

- **QA869 physical candidate.** Main `31edbdb` includes #268 and #269 after independent review. The same signed package installed in place on the iPhone and iPad. The physical iPad added the original private 1,676-byte PDF from the ordinary P1 attachment picker, retained both prior links and restored the original preview after cold launch. Both original native operations completed with APPLIED receipts. This individual Sydney sample took 2.33 seconds from local enqueue to linked completion. Independent Sydney readback matched both original receipt and intent digests, one active new edge, and both prior edges. The original remained private and local-only without a cloud object or custody receipt. In the protected Person sheet on the same iPad, the deletion explanation rendered with the secondary theme color in Dark Mode. Light appearance was restored. iPhone business acceptance and distinct-account physical collaboration are still open.

- **QA867 original Import history entry.** An in-place update of the Recipient simulator preserved the originally submitted batch, job, manifest and all 626 original bytes. My Trips → QASync793N1 → Imports → Import history cold-opened the original text at 23:44. Its redesigned history screen did not mount the owning analysis flow for an unresolved text batch. Main #266 restores the existing analysis component for unresolved text. QA868 cold-opened the same text batch and showed Check processing status. Analyze was not offered while the approved standing configuration remained inactive. Eligibility, explicit Analyze and recovery still use the original-pinned checks. Independent readback on Sydney #264 found the standing rev34 inactive, no original hosted Intake, Task, attempted execution or metering, and no restored operator session for the approved activation. The real Provider flow remains pending.

- **QA866 live Ledger PDF revocation.** Two registered QA accounts created and joined a disposable Trip through the original directed Claim. The Traveler saved a NZD 2.00 Expense, synced the PDF and opened it from the editor in QA866. Because a generic deep link opened a separate QA691 app on the Owner simulator, that older sender performed the one formal revoke. Sydney independently verified the original APPLIED receipt, retained Person, Expense, PDF and Claim. The active QA866 Viewer still showed the PDF after two Discovery refreshes. Main #264 fixed the shared read and write checks that admitted a retained linkage despite a revoke. Sydney installed the compatible Capture at 05:01:58Z. Within 22 seconds of startup, the same QA866 Viewer cleared PDF and editor in the same process, with persisted access revision 5 and preserved original operations. Cold startup withheld the revoked Expense and the separate active Trip stayed available. No second revoke was sent. This proves the live recipient path on iPhone simulator. Physical live revoke remains open.

- **Ledger editor after confirmed Trip revocation.** The existing access-loss reader now identifies proven revoke events separately from normal discovery. A mounted expense editor hides the form and closes its saved PDF after the current Trip's revocation arrives, including when the original expense lookup is in flight. SQLite rejects new expense creation, edits, tombstones and expense receipt links once the same account and Trip have a confirmed revoked scope. Prior local records and Operation payloads remain available for recovery. The migrated SQLite regression verifies exact scope and unchanged queued intents. Physical live revoke with an open PDF remains pending.

- **QA865 Ledger PDF and Documents.** Main #259 and #260 scope saved receipt Quick Look to the current account and Trip and close it when the expense screen loses focus. QA864 on the iPad showed the PDF closing on a Documents route change, but the editor remained over the destination and its Cancel button did not respond. Main #261 (`c143ab74`) isolates saved Quick Look from the route modal stack. The physical iPad installed QA865 from the exact merged source tree. With the original NZD 1.00 expense, Documents opened and closed, the original editor returned without the stale PDF, and manual PDF reopen, Close and Cancel worked in the same process. There was no new write. QA863 independent Shared DEV readback had already confirmed the original expense receipt and exact PDF bytes. Live membership revocation during an open preview remains unverified. The physical iPhone was unavailable.

- **QA861/862 Ledger and Documents.** QA857 Documents showed the two cached Trips within a single 662 ms simulator screenshot sample, including input and capture overhead, and switched scope successfully. Main #256 restores eligible undated Journeys in Ledger and excludes locally confirmed Core revocations from reporting and selection. QA861 on the Recipient simulator showed exactly the two eligible undated Journeys, selected the other Journey and excluded the previously revoked R08 Journey. The iPad's dated Chinese picker also passed. Main #257 extends that scope to visible cached Expense loads, leaving retained reads available for original receipt recovery. SQLite verified denial when revoked before or during hydration and retained accounting records. The QA862 simulator cold-opened an authorized Expense. The upgraded physical iPad opened its original QA852 Expense through Ledger search. The iPad reads back 862 from Main `36cb0c8`; the iPhone was unavailable. The R08 fixture has no cached Expense. Live revocation while Expense Details or native Quick Look was already open remains unverified.

- **QA857 People reference protection.** On the Recipient simulator in QASync793N1, existing unconnected R07 retained one active itinerary participation edge. People explained the deletion restriction and offered Invite and Edit. Independent Sydney readback confirmed zero formal removal receipts. A separate synthetic Person with only an existing Ledger split could be removed through one normal confirmation. Sydney verified the sole original REMOVE `86338261-383e-45cb-8da5-369902e4c525`, the same retained Person identity and exact preservation of the expense, participant records, splits and original Ledger receipt. Cold launch reopened the original NZD 1.00 expense and both NZD 0.50 shares, with the retired Person's historical name. The expense was excluded from group settlement.

- **QA857 two live invitation managers.** On the existing synthetic QASync793N1, Owner B appointed linked Traveler A once, and A saw Organizer actions on the separate Primary simulator. A opened one new stable invitation. Both devices cached the same OPEN invite. The issuer had its URL, while Owner B saw only the management view and had no URL in SQLite. B closed that exact invitation once, and A reopened the ordinary screen and saw no active stable invite. B restored A to the same linked Traveler, and A’s reopened People sheet removed the manager actions. Sydney verified the four unique original receipts, both original Claim receipts and the unchanged older legacy invitation. The new stable invite is CLOSED, with zero use or Claim. The historical receipt-only UNKNOWN retained its original local status, attempt count and deadline. This was a two-account simulator test.

- **QA857 directed invitation.** Main `59d1d61` restored the iPad People invitation picker and Back behavior. Both physical devices installed and launched QA857. On the existing Recipient iPhone simulator, normal Xcode local signing restored access to the existing account and safely migrated SQLite 86 to 88, retaining 99 completed operations. On QAStable800N1 the Owner created one synthetic unlinked Person, issued an invite to an established co-traveler, opened the native share sheet, and cancelled the same pending invite. Independent Sydney readback found the original Person create receipt and unique ISSUED and INVITE_REVOKED receipts for the same invite. It remained unused and unclaimed. After cold launch the Person still appeared as Not connected. The share sheet was dismissed without sending to an external app.

- **QA855 installed on both physical devices.** The signed Main `60b579f0` app upgraded the iPad from QA854 and the iPhone from QA847 in place. CoreDevice confirmed build 855 and launch on both. Device Hub showed the existing iPhone My Trips and Trip.XO wordmark. The current iPhone account had no synthetic People fixture visible, so the action sheet was not exercised on that iPhone.

- **QA855 physical iPad reconnect.** Main `60b579f0` (#248) holds remote queue wakes while known offline and resamples stale reachability on foreground. A new synthetic PDF on the same P3 displayed offline and survived a cold launch. Both original operations had zero failed attempts and no retry deadline while offline. After airplane mode was disabled and Wi-Fi returned, the original metadata and link completed locally about 2.6 and 3.9 seconds after the toggle without a manual retry. Independent Sydney readback matched both unique APPLIED receipts and all three active attachment edges. The original bytes remained device-local. QA854 took about 71 seconds on a different sample that also edited Participants. These are device samples rather than a controlled benchmark or an iPhone result.

- **QA854 physical iPad offline P3 edit and new PDF.** Signed product Main `4a6eaf1e` includes #246 and SQLite 88. An offline Participants save and new Files attachment were both visible immediately and after offline cold launch. The native preview opened the new PDF. On reconnect, the original participation applied first while the attachment link stayed at zero attempts. The original link completed after the original metadata receipt arrived. Independent Shared DEV matched all three unique original APPLIED receipts, two selected People, and the new and retained attachment edges. This covers one existing P3 and the normal pending-edit path. The sample retains the ordinary metadata retry delay and makes no latency claim.

- **QA853 physical iPad P3 direct Participants and existing PDF.** One ordinary Save created a synthetic November 14–15 stay. The Participants card opened its selector directly, and saving only the current synthetic Person immediately showed a count of one. Airplane mode linking of the existing QA853 PDF immediately showed a row and opened the original offline. Restoring Wi-Fi continued the same link. Independent Shared DEV readback matched all three original APPLIED receipts, the selected Person and both document edges. Cold launch reopened the same linked stay from Trip Home. The empty Attachments card disappeared while the earlier participation operation was pending and returned once it completed. QA854 subsequently verified attachment entry behind this pending edit.

- **QA853 physical iPad offline P1 attachment.** Signed product Main `230e6466` includes the shared focus-read fix (#243). On the existing synthetic P1, Files selection returned to the activity with both the new and prior PDFs visible in airplane mode. The new PDF opened after an offline cold launch. Restoring Wi-Fi resumed the original metadata and link without a manual retry. Independent Shared DEV readback matched two unique APPLIED receipts and the new edge and verified the previous attachment edge remained. Original bytes stayed local. Manage listed both files, and Trip Home Recent Imports & Documents opened the same document details, which displayed the linked activity. This is a physical iPad P1 sample.

- **QA852 physical iPad.** Signed product Main `ea0e442b` includes the shared People action sheet, its fixed drag handle and buttons (#239–#241). On the existing synthetic Trip, tapping the row or ellipsis opened the same sheet. The drag handle and close button dismissed only that sheet. The parent roster stayed open. The iPhone was offline during this run.

- **QA852 offline P1 Expense and original link.** The physical iPad saved a synthetic NZ$3.00 Expense from one P1 in airplane mode. Its item showed the row immediately and after offline cold launch. The original Ledger operation reached server acceptance about 13 seconds after Wi-Fi was restored. The preallocated Core link completed automatically. Independent Shared DEV readback matched one APPLIED receipt per original operation, the Expense total and split, and one active edge. Online cold launch retained the row and the same Expense Details. The P1 Participants direct selector and attachment source picker opened. A new attachment was outside this sample. The historical Skycity operation is separate.

- **Sydney Ledger Settlement Review.** The reviewed #233 diagnostics were deployed and remain present in the active #234 Capture. One GET 503 in the retained #233 window reached the settlement preview projection after its source RPC returned data. The existing logs do not identify the exact projection invariant or safely link that request to a synthetic Trip. The bounded #234 window had ten successful responses and no 503. On QA852 the physical iPad opened the zero-balance synthetic Trip settlement overview. The device and server times overlap, with no client request ID to establish an exact match.

- **R22 original structured Import.** Independent Sydney readback confirmed the #141 SQL is deployed and DeepSeek configuration and price match. The standing execution scope remains inactive at rev34. Owner approved rev35 activation and conditional rev36 rollback. The existing authorized operator's authentication channel remains the blocker. Main #238 can resume the original retained, never-started Batch from Activity after the two original-scope reads. The original manifest remains on the device. Sydney readback for the same original Batch and deterministic Task found zero hosted Intake, Task, Provider attempt or charge. The distinct older Task and attempt below remain receipt-only.

- **QA849 People.** Product Main `4aca65c` includes the compact roster actions (#234), historic Ledger picker protection (#235), and the new Person/Core roster timing fix (#236). Sydney Shared DEV runs the reviewed #234 SQL and Capture on its sole Writer. On the physical iPad, original create, rename and remove converged on one test Person. A separate Shared DEV reader verified one original receipt per operation and the same retained removed Person. The cold-opened iPad roster still shows the original two people. Directed invitation send/share/cancel and linked-member role-device coverage are separate from this unlinked Person pass. Physical iPhone coverage remains open.

- **Unified QA844.** Main `797e0ad8`, including #228, was signed and installed in place on the existing QA iPad. Independent CoreDevice inventory confirmed version 844 and the launched process. The current-account preview retries once after the precise unavailable response. The targeted transport and controller checks passed. Device verification of the qualifying error and visible retry is still open.

- **Claim Capture release candidate.** #226 and #227 were applied as a seven-hunk delta to the freshly verified active Capture SHA-256 `832b48cd925413f55085c620bd2238c77cae7b4202c6c0dc7ef46b44c625516d`. The candidate SHA-256 is `7f8b48c999be7c09e55b0e6e3a103ec04af6a93da170ae1e3af3eec17667679b`. No-fuzz apply and exact reverse passed. The pinned image booted in Sydney in a loopback-only fixture. Compiled synthetic probes covered the one-clock submit, original receipt recovery, expiry without writes, and the request-correlated preview 503. The compatible Claim overlay was subsequently deployed on the Sydney Writer. The real preview failure and retry acceptance remain open.

- **Claim submit database round trip.** The initial pending-claim transaction reuses the database timestamp taken after source verification for expiry and the new original receipt, removing one serial clock query. Same-operation recovery reads the stored receipt first. The database guards remain in force. Targeted adapter, HTTP and isolated stable-invitation tests pass. The QA843 historical 503 cause and deployed timing remain unverified.

- **QA843 physical delivery.** Signed Main `19e372d6` upgraded the iPhone and iPad in place. Both devices read back version 843 and CoreDevice acknowledged launch. Device Hub verified the iPad opened the existing synthetic QA803AirGap1203.

- **QA843 physical claim decision and close.** PR #223 keeps a decision in progress until the original verified receipt is archived and the active local slot is released. A synthetic applicant's first submit on the dedicated simulator returned HTTP 503. Independent Shared DEV readback found the verified intake but no business request or receipt. The same invitation and request then produced one original pending receipt. On the physical iPad, the manager rejected it once, left the terminal review on its first display and closed the same link without reopening the review. Independent readback confirmed one rejection, one close, zero uses, no Person link and all three prior invitations unchanged. Confirmation remains covered by the archive-before-completion regression and the existing certified People check. The QA857 checkpoint records the later two-manager acceptance.

- **Same invitation, two registered applicants.** QA841 A and B opened the same real synthetic stable link, submitted once each for different test People, and both appeared in the QA842 iPad manager's Updates. Shared DEV found exactly two original pending receipts and no membership or temporary grant for either. Cleanup rejected each request once. Opening the original terminal decision released the local attempt and let the manager close the same test link. Independent readback found one original issue and one close, inactive and unused, with both prior closed invitations unchanged. See the later QA857 two-manager checkpoint.

- **QA842 physical offline invitation PNG.** The iPad cold-opened the cached QR in airplane mode with Wi-Fi off. The live QR, offline QR and actual image opened in system Photos had the same decoded hash. One direct save gave app confirmation, and Photos identified the new asset as PNG. Reconnection restored the earlier network settings. Independent Shared DEV readback found one v3 issuance and one v3 close receipt for the new temporary test invitation, CLOSED and unused. The original closed test invitation and its receipts remained unchanged.

- **QA842 physical iPad.** The signed build contains product Main `e328f57f`, including #218. The later #219 checkpoint only changed this document. The physical iPad installed in place, read back bundle version 842 and cold-opened its existing My Trips. The returning iPhone upgraded in place from QA839 to QA842 and CoreDevice acknowledged launch. Device Hub verified My Trips with its existing entries and opened the original synthetic QA803AirGap1203 through normal touch input. The earlier wired screenshot returned black.

- **Original structured Import on QA841.** The original Batch, Job, manifest and actual 626-byte source matched after the App update. Independent Shared DEV reads matched the existing DeepSeek configuration and price, found standing scope rev34 inactive, and confirmed zero call admissions, holds, provider calls or usage for the original Task. The existing rev35 enable and rev36 rollback inputs still match the preimage. No new Account or Trip qualification is needed. The standing scope was not changed. Native recovery, DeepSeek and AI Form passed 111 targeted tests. Actual Universal P1–P6 and AI Form output remain open in Shared DEV.

- **Guest recognition after permission.** The existing iPadOS 27.2 Guest simulator accepted both native permissions via Device Hub after the earlier XCTest wait. The app retained the test draft and reported on-device recognition unavailable. The simulator's own speech service logged a local recognizer initialization failure. App permissions and Mac input were restored, and the scoped SQLite digest was unchanged. Listening and cancellation on a supported device remain open.

- **QA840 Main delivery.** Main `c736aa25` includes the restored Edit Trip (#216) and source-controlled Trip.XO branding (#217). The signed physical and simulator builds from that commit were verified on the iPad and three existing simulators. The populated Edit Trip form and nested dates picker were checked on iPad. The branded splash was observed on iOS 27.0 and 27.2. The physical iPhone was last read back at QA839.

- **QA841 invitation PNG.** [#218](https://github.com/xoery83/OTR-mobile/pull/218) merged at `e328f57f`. The dedicated Recipient simulator used an existing invitation, showed the iOS Add Only permission dialog and confirmed the save in the app. Independent Photos readback found one new 552 × 552 PNG, byte-identical to the earlier decoded save of the same link. Twenty-three targeted tests, typecheck, scoped lint, UI Guard and independent review passed. This change needs no Shared DEV deployment.

- **Core first confirmed rollback retry.** In the QA833 Shared DEV overlap sample, the retry waited 32.7 seconds from the local rollback classification to the next claim, within a 64.2-second enqueue-to-completion interval. Native now schedules a 5–10 second first retry only when the original attempt has a validated rollback response and the dispatch mark has already cleared. The next attempt remains receipt-first. Generic 503s, unconfirmed dispatches and later retries use the existing schedule. On QA836 on the same Shared DEV release and two original Items, a new confirmed rollback scheduled 6.58 seconds of delay. Its next claim was observed after 15.54 seconds and local completion at 51.55 seconds. Both original APPLIED receipts matched independent Shared DEV and both cold caches at Core 75/access 15. This is one sample per build with variable load.

- **Trip Home Members with two real QA accounts.** After cold launch on QA831, both clients held accepted Core revision 71, access 15 and both active linked People on QASync793N1. The Owner's Ledger projection still treated the Member as unlinked and offered an invitation. The Member view omitted the unnamed linked Owner. The local Members setup now uses an accepted scoped Core link to correct stale display state while keeping management permission on its existing path. Unnamed linked peers display as Traveller. No network call, schema change or server write. Both QA833 iPhone simulators cold-opened the original Trip and showed 14 People, 2 Joined and 12 Not joined. Only the Owner saw individual Invite actions. The Member saw the unnamed Owner as Traveller in the existing sheet. Registered iPad and physical-device role checks remain open.

- **Distinct-account Ledger conflict.** On QA831 both registered accounts read one synthetic NZD 32.02 Expense on QASync793N1, with NZD 16.01 split to each Person. Shared DEV verified the exact create receipt. Both clients edited the same revision 1 within one second. The Owner's original operation was APPLIED at revision 2, keeping the amount and split. The Member's original operation reached a generic conflict without a server idempotency row and remains preserved locally. The typed Gateway now checks the original receipt and prepares once more when its own SQL transaction aborts because the prepared head changed. It keeps the original intent, observed base and idempotency key. A second race uses the current receipt-first retry, and an explicit conflict choice still requires its exact revision and chain digest. The fix is live in the Shared DEV Capture. QA833 on a separate synthetic Expense proved exact APPLIED and REVISION_CONFLICT receipts from two registered accounts, then a single KEPT_SERVER decision tied to the losing original operation. Both cold clients read Shopping revision 2, NZD 32.02 and the two original NZD 16.01 shares. The deciding Member had no open conflict. The Owner had already received metadata with no open conflicts but retained an OPEN display placeholder. Native now clears only such remote placeholders when the response explicitly identifies the conflict as closed. The existing formal outcomes and local commands are retained. On QA834 from Main #211, both normal accounts cold-opened this same Expense with no open conflict, the same revision/category and the two unchanged shares. The Member retained its completed original decision. No replacement operation or further business write was performed. This closes same-Expense two-account simulator acceptance. Physical and offline-network-loss coverage remain open.

- **Distinct-account acceptance and fresh sign-in.** QA828 ordinary OTP reached the empty Guest handoff because local login did not recognize schema 86. PR #204 fixed the exact schema 85/86 invitation-cache qualification. QA831 from Main `d691b25b` verified ordinary Account installation and cold reopen on the isolated Primary simulator. On QASync793N1, B's original new Person receipt was verified and A reused an existing invitation. The original Claim has one PENDING_REVIEW and one LINKED receipt. A is the bound regular Member and B remains Owner. A's first ordinary P1 has one exact APPLIED receipt and one canonical Item. B's QA831 cold-opened Trip read the same Item at Core 62 and access 15. The original Import Batch, Job and manifest survived the Recipient update. On the same fixture, each account then saved three P1 plans and began a second local save while its own first write was pending. All six exact APPLIED receipts and their digests matched Native, Shared DEV found one item per label, and both clients retained all six after cold start. Two subsequent single-item edits also have exact SET_ITEM_TEXT/APPLIED receipts and both clients read the final notes. The two Account write waves and edits did not overlap with each other. A later simultaneous edit pair reproduced a PostgreSQL 55P03 Trip-lock timeout. B has the original APPLIED receipt. A retains the original receipt-only UNKNOWN after a generic 503. The fix adds a request-bound retry response only after a confirmed pre-commit rollback. After the Shared DEV switch, two new original QA833 P1 edits were simultaneously IN_FLIGHT. The Owner hit a real lock timeout and recovered automatically under the same operation. Independent Shared DEV readback matched both exact APPLIED receipts and digests. Both cold clients had Core 73/access 15 and the same two Items at revision 3. Offline replay, Ledger resolution and distinct-account physical tests remain open.

- **Shared DEV #141 and real MCP consent.** The Owner-approved function cutover committed once. Independent readback matched the sealed postimage and original OID, owner and ACL. The #201 Capture used the sealed metered mount, with its prior container retained and other pinned assets unchanged. The historical schema-2 Task and sole Attempt remain NOT_STARTED / START_PENDING. The ordinary Primary consent was independently verified. The same connected consumer returned the full Guide and HTTP 200 for the original synthetic Trip. The temporary first-party session was revoked.
- **Structured Import product acceptance.** QA828 submitted one six-family synthetic text and verified the local source digest. Recognition stopped before Hosted intake. The original Batch remains on the device and exact readbacks found zero new Intake, Task, Attempt, call, hold, admission or usage. The live selector returned UNIVERSAL_PROVIDER_CLOSED. Standing workload revision 34 is inactive. The enabled integration, Provider, current price, runtime pins and ordinary account/Trip relationship passed separate checks. The offline scope candidate keeps the existing limits and expiry and uses the guarded scope command. QA837 independently matched the original Batch, Job, manifest and the SHA-256 recomputed from all 626 local bytes after cold launch. Fresh Shared DEV readback still found scope revision 34 inactive and zero admissions, calls, holds and usage for the exact derived Task. Keep the original QA828 batch for continuation after protected activation. Universal and Form Assist structured result acceptance remain open.

- **Beta and Production phases.** Continue remaining product closure and Main integration on Sydney Shared DEV with Core at eight connections and 32 waiters. Sydney is the only active writer. Falkenstein is fenced and held for rollback. Region selection, paid infrastructure, PROD deployment and release form a separate Owner-approved phase after a Beta release candidate. Oregon is a candidate. The [environment handoff](ENVIRONMENT_AUDIT.md#owner-direction-for-beta-and-production--2026-12-05) records the isolation and final acceptance requirements.

- **Falkenstein-era Shared DEV Core capacity and latency.** #197 raised capacity to eight Core connections and 32 waiters. Independent readback matched both changed read-only mounts, the PostgreSQL role and scope definitions, and the original synthetic Account/Trip collection at Core 57 and access 13. Existing container retained for rollback. All 36 authenticated simulator GETs across 1/5/10/20 request waves passed, using Core collection, capabilities, People and Ledger. Core lease waiting was zero through 10 in this sample and P95 6.36 s at 20. QA828 same-shape P3 expense completed in 20.984 s after the change versus 23.284 s before, with two unique APPLIED receipts and cold reopen. The QA828 expense sample used a simulator. At the time the Backend was in Falkenstein and the Supabase project was in Sydney. Reused direct PG SELECT 1 median was 292.792 ms and server execution 0.018–0.024 ms. PR #198 merged at `505208a4` and removes one SQL round trip from initial Core command setup by combining the scope check with the existing ordered locks. The earlier Capture-only #198 release retained the eight-connection/32-waiter configuration. Same-scope collection readbacks preserved Core 58, access 13, roster and 83 completed operations. After the switch a new same-shape QA828 P3 expense completed in 20.420 s with two exact APPLIED receipts and cold reopen. The matching-window Core command used 25 setup calls in 8.788 s versus 26 in 9.025 s in the previous #197 sample. The subsequent Falkenstein Capture from Main `8b27852` included #207 and #208 and ran in container `eb0bb65d`, with the #201 container available for rollback at that time. The authenticated pre/post collection kept revision 71/access 15, the roster and 93 completed operations. Only Capture changed. Seven sibling digests and the 8/32 limit matched, including the #141 metered mount. The retained #198 container is the #201 rollback. #201 preserves queue diagnostics above the former four-waiter bound. Synthetic tests exercised 32 and 64 waiters with the same error response and redaction. Ordinary same-scope readback preserved Core 59, access 13 and 86 completed operations.

- **First standalone Expense link dispatch.** The shared Core worker can skip the first receipt GET for a newly claimed, versioned manual Item `LINK_EXPENSE` with a new link, no predecessor, clean queue history and an unreconciled intent. Deferred links still require original Ledger and applicable Item receipts before entering the Core queue. Exact intent/claim fencing, server scope and revision checks, and original receipt recovery remain in use. The previous QA827 P3 sample took 37.106 s, with 12.274 s in the single matching-window receipt GET. That is a pre-change simulator observation. QA828 validated the revised path with a unique original Ledger and Core receipt; the matched service window showed no preflight receipt GET.

- **Unified simulator QA827.** Main `f006bb2a` includes PR #194, which places Expense form errors below the native save toolbar. The signed Release app replaced QA826 in place on the dedicated Recipient iPhone simulator. Normal Add expense from the original synthetic P3 stay prefills the exact source. The system Files picker then supplied a synthetic over-limit PDF. The actual size error stayed visible at the same position after a swipe, and Cancel returned to the stay. The stay revision, 71 scoped queue records and eight expenses matched before and after. The tests did not press Save. A real save failure, VoiceOver announcement and physical-device behavior still need evidence. Physical QA817 remains untouched and its original save outcome is unverified.

- **Sustained Core idle reuse.** PR #192 merged at `22f26a01` and is live in Shared DEV. One clean idle connection can be reused for up to 45 seconds, with a session reset and new scope check per request. The previous 15-second timer remains for other owning adapters that use idle reuse. Independent readback verified the Capture-only update and retained #190 rollback. Four formal collection GETs returned 200 for the same account and Trip, Core 55/access 13 and roster. On #192 the first request opened a PostgreSQL connection in 2.313 s. The second request ran without a new connection or a lease wait. Other Core requests ran between the pair, so the live sample verifies compatibility and observed reuse. Dedicated contention and broad latency measurements remain open. Signed QA826 and its original 74 completed queue entries and certificate were restored.

- **Disconnected Core collection reads.** An HTTP disconnect removes the pending collection from the single-connection queue. If it has acquired a slot but has yet to begin its transaction, it releases the slot without running the collection. Started reads finish through the existing transaction and final scope check. Original write and receipt requests keep FIFO order. A loopback HTTP test and a saturated queue test cover the signal and slot handoff. PR #190 merged at `61a0f2f5`. Its verified Capture is retained for #192 rollback. Independent readback verified the Capture-only switch, healthy service, seven unchanged assets and the retained #188 rollback. The same scoped collection GET returned 200 before and after with individually matched request IDs, unchanged Core 55/access 13 and roster. Response headers took 6.173 s and 13.769 s. The second request spent 8.169 s waiting for the lease. Both ran ten scoped setup and command queries. This pair validates compatibility. Latency under representative client disconnects remains unmeasured. The original signed QA826 and its 74 completed queue entries and certificate were restored.

- **First standalone participation dispatch.** The existing Core worker can skip the receipt lookup only for a newly claimed manual participation change with no predecessor, a single matching item revision, clean queue history and an unreconciled intent. Capabilities, dispatch fencing, server permission and revision checks, and receipt reconciliation still apply. A possibly sent or dependent operation queries its original receipt first. QA826 on the same synthetic P2 segment restored Everyone through one new operation and matched SQLite, its unique Shared DEV APPLIED receipt and a cold reopen. Single-sample enqueue to cloud commit was 13.238 s, versus 23.162 s on QA825. Local completion was 25.835 s, versus 32.817 s. The selection changes were in opposite directions. The QA826 save test missed the immediate Participants button, and a later screenshot verified the original detail and Everyone card.

- **Immersive participant shortcut.** Editable P1–P6 item details open the existing participant picker from the card. Done saves through the original item operation. Cancel and unchanged selections leave the item alone. P2 applies to the individual leg. P4 uses the existing participation command and keeps booking drivers separate. Read-only views keep the participant summary. QA825 opened and canceled each of the six picker entry points. P2 and P4 each saved one original operation with a unique Shared DEV APPLIED receipt, matching twelve-person lists and cold reopen. QA826 on the dedicated iPad simulator cold-opened an existing Guest P1 in Light appearance, opened Participants directly and canceled back to the same Activity. The original four queue rows and their payloads matched. Physical-device acceptance remains open.

- **Trip Home Widgets V1.3.** The App ranks the six widgets from scoped local data and retains the user's selection while Home is open. Recent Imports & Documents and Members & Invitations use existing local records, permission gates and routes. Organizer actions require current local authority. Pending review counts require a verified observation from the owning flow. The widget does not send requests for extra status or recover individual invitation links. See [the approved Widget plan](trip/OTR_TRIP_HOME_WIDGETS_V1_3_2026-12-04.md). Native simulator acceptance is tracked separately.

- **P1–P6 Immersive sections.** Official detail routes share a themed Details card, linked Expenses and Attachments. Existing Item fields and navigation remain. Add and Manage use the existing Expense and Document actions. The Expense total is shown only for matching original currencies and scales. Accepted Document metadata can stay visible without local bytes, and the details route keeps the existing original recovery. An accepted unlink hides a matching historical local-only form association while retaining its bytes. The multi-flight overview continues to use its constituent segment details. Add photo remains a separate future design item. The change uses existing local readers and requires scoped visual acceptance. QA836 verified the existing-original P1 path as a registered Owner. One APPLIED receipt matched the Native operation and independent Shared DEV readback. The original P5 relation and Document revision and digest were unchanged. After cold launch, the new P1 relation remained and the original PNG opened in native preview. QA837 also linked an existing NZD 2.00 Expense to P1 with one matching APPLIED receipt. The original P4 link and Expense revision remained unchanged. A separate cold launch opened the same Expense Details from the P1 card and displayed both linked Items. These samples cover the Owner iPhone simulator in Light appearance. The Trip.XO iOS resources now come from the Expo source configuration. The earlier QA837 overlay verified the icon, name, My Trips wordmark, iPhone 27.2 cold launch and both iPad orientations. The Recipient 27.0 simulator showed a white launch. QA839 restored the Edit Trip layout from the previously verified branch. A build version alone cannot establish that an accepted branch or the brand assets were included.

- **Documents Trip switch.** The hosted and in-place Documents pickers use the existing scoped SQLite Trip catalog immediately when populated. An empty catalog uses the existing discovery request. Discovery keeps the original Account and generation through dispatch and apply. A selected Trip still goes through the existing scoped resolver. Targeted tests and independent SQLite review passed. The same-device QA822 to QA823 comparison measured 3.064 s and 0.534 s from opening the picker to detecting the same Trip. This is one sample for each candidate.
- **Physical QR PNG readback.** The original QA807 physical iPad evidence covers offline cached display, copy feedback and selection of the native Save Image action. Earlier simulator tests verified a saved PNG in Photos. The latest wired iPad probe found the original QA817 app intact and no Photos device exposed to the Mac acquisition service. The original QA807 image could not be identified. That original invitation is closed. The QA842 checkpoint above independently verifies the new direct-save path.

- **QA822 P2, P4 and P5 new photos.** Each original Photos selection stored the exact synthetic PNG locally. Independent Shared DEV readback matched both original APPLIED operations, the active item relation and the earlier PDF relation. The three attachments were present after cold launch. Together with the earlier scoped P1, P3 and P6 evidence, this covers new attachment entry across all six item families in the simulator. Physical-device and unified-candidate acceptance remain open.

- **Sustained Beta snapshot metadata.** The read path fetches Expense relations, lifecycle state and Person bindings in one gateway SQL round trip, in the existing order and transaction. It retains each owning function, parser and final scope recheck. The three reads share the existing five-second statement limit. Isolated PostgreSQL 17 verified equivalent results, foreign and wrong-role denial, and timeout rollback. The compatible #188 Capture was verified in Shared DEV and is now retained for rollback after #190. The same Account and Trip returned 200 on both artifacts at revision 55 and access revision 13 with an identical roster. Correlated SQL setup and scoped command queries fell from 12 to 10 and took 4.520 s and 3.879 s. The one sample per build had no lease wait. Response headers took 9.132 s and 8.267 s. The signed QA826 was restored with the original certificate and 74 completed queue entries. Large-Trip and concurrent-load timing remain open.

- **Sustained Core read binding.** Sustained scoped readers now bind the connection identity and READ marker in the initial scope and Actor statement. The actor lock still follows initial scope approval and the final scope query still runs before commit. At the write wait seen in the original QA825 P4 sample, the logged holder was a Core collection read in SQL and two requests were already queued. The #184 rollout used the compatible Capture and retained #182 for rollback. Ordinary scoped reads returned 200 with matched request IDs, revision 53, access revision 13 and roster. In one pair the setup fell from nine calls and 3.566 s to eight calls and 2.961 s. Lease wait rose from zero to 7.996 s, and response headers took 6.670 s and 14.218 s. The samples show the removed SQL call and variable queue cost. The signed QA825 product was restored with its original certificate and 72 completed operations.
- **Core command initial scope.** The native-compatible Capture command path binds the existing transaction-local Account, Trip, Operation and compatibility settings before its first scope check in the same PostgreSQL statement. The actor and operation locks stay in order. The final scope recheck remains a separate statement before commit. Scoped regressions and an isolated PostgreSQL engine verified ordering, denial and rollback. The #182 rollout used the compatible Capture. Scoped collection reads returned HTTP 200 before and after with the same revision 52, access revision 13 and roster. The prior #174 Capture remains available for rollback. QA825 changed the original synthetic P4 rental to twelve participants through the shortcut. Independent Shared DEV and local SQLite matched the original APPLIED receipt and revision 6. The rental details hash was unchanged and a cold reopen showed the same selection. The initial test missed the immediate detail title after its single tap. Time-correlated server metrics recorded 25 setup calls, no separate scope bind and 9.779 s of lease wait. This single write sample does not establish a latency improvement.
- **Core command timing is live in Shared DEV.** #162 added fixed, redacted SQL step timings. Ordinary Core readback before and after the Capture-only switch returned the same account, trip, revision and roster. Both responses matched their exact server request IDs. QA819 then saved and automatically linked a new 2 NZD expense from the original sparse P2 segment. Each original operation matched its unique APPLIED receipt in an independent read, and the app cold launch retained the link. This one sample took 37.013 s from local expense enqueue to applied item link. The time-correlated Core command took 12.469 s, including 9.442 s of SQL setup and no lease wait. The preceding receipt lookup took 12.339 s, including 7.900 s of lease wait. These timings are a diagnosis, and the write log is correlated by time rather than client request ID.
- **Shared DEV member access receipt setup.** #166 batches the existing transaction setup into one round trip and extends the redacted lease-holder timing to Core receipts. The compatible Capture-only rollout verified the same ordinary QA821 account and trip before and after. Both reads returned HTTP 200 and matched their exact server request IDs. The original signed app was restored after the probe, with the same 51 completed queue rows and local certificate. The old Capture is available for rollback. These ordinary reads verify compatibility and do not time the changed receipt path. A subsequent QA821 simulator sample saved and linked a 2 NZD expense to the existing P3 stay. Independent Shared DEV readback matched both original APPLIED operations, and the same link survived a cold launch. Local enqueue to link completion took 45.959 s. The time-correlated Core receipt lookup took 18.613 s, including 14.460 s of lease wait, and the command took 11.530 s, including 9.020 s of SQL setup. Background load and item type differ from the earlier P2 sample. When the Core collection endpoint explicitly reports a busy connection queue, Native now uses its existing backoff without an extra access-loss read against the same queue. A timeout, a refusal or an ambiguous response retains the existing access-loss check. The #170 Capture is active in Shared DEV and the prior #166 Capture remains available for rollback. One scoped HTTP 200 before and after matched the exact service request IDs, revision 41/access revision 13 and roster. The signed QA822 product was restored with the same scoped certificate and 54 completed queue rows. QA822 then saved a 2 NZD expense on the existing P4 rental. Both original APPLIED receipts and the exact association passed independent readback, and the link was visible after cold launch. This ordinary sample took 29.287 s from enqueue to link completion. The time-correlated command took 11.807 s with 9.309 s of SQL setup and no lease wait. The preceding receipt lookup took 5.750 s with 1.604 s of lease wait. The window had no busy response, and the earlier P3 sample used a different item and different background load.
- **Core command transaction setup.** The Core PostgreSQL adapter now checks the same session principal and current role in its existing setup batch, before any scoped work. Alternative lease adapters retain the separate check. Isolated PostgreSQL 17 verified successful setup, wrong-role rejection, statement failure and rollback. The same transaction still verifies permissions, locks and receipts. #174 is active in Shared DEV. The prior #170 Capture remains available for rollback. The same scoped collection request returned HTTP 200 before and after, each with an exact server request ID, revision 42/access revision 13 and roster. The signed QA822 app was restored with the same local certificate and 57 completed queue rows. QA822 then saved a 2 NZD expense on the existing P5 train. Both original APPLIED receipts matched independent readback, the earlier expense link remained, and the new link was visible after cold launch. Local enqueue to link completion took 31.383 s. The time-correlated Core command recorded 26 setup calls and 11.830 s total, compared with 27 calls in the earlier P4 sample. The separate principal query was absent. The preceding P5 receipt lookup took 8.601 s, including 4.717 s waiting for a connection. Item and concurrent load differ, so these samples do not establish a latency improvement.
- **P6 expense and database RTT.** On QA822 and the #174 Capture, an ordinary 2 NZD expense on the original P6 venue had both original APPLIED receipts and a cold-visible link. The prior 1 NZD edge remained. Enqueue to link completion took 25.789 s. The time-correlated Core command took 11.452 s with 26 setup calls and no lease wait. In the same window, 63 smoothed TCP RTT samples across four established Capture sockets observed over the interval ranged from 292.998 to 304.049 ms, median 301.845 ms. All four sockets had PostgreSQL as their destination port. The observer sent no database queries. This supports investigating transport latency alongside the SQL timings. Socket samples cannot identify the executing role or statement or separate database execution. Repository records place the database project in Sydney, ap-southeast-2. The two non-secret Hetzner metadata scalars on the exact live Capture host reported eu-central and fsn1-dc14, Falkenstein, Germany. This confirms the cross-region deployment. The region evidence and socket samples cannot establish a change in application latency from co-location.
- **Trip Search.** A periodic refresh can invalidate an in-flight result tap. Native now allows one fresh authorization of the exact same row after that existing refresh. A change of account, query or focus cancels the original tap. Both discovery/resolve completion orders passed isolated tests. On the signed QA822 simulator, a verified short Search query opened the original P3 stay after cold launch. The existing 2 NZD expense and its relationship were present. This run verifies the ordinary route. Physical-device acceptance remains pending.
- **Day calendar.** #164 makes the existing open calendar follow newer accepted dates in the same account and Trip invocation. #167 uses the current qualified Day projection when older Home candidates are present or the optional Home read is canceled. QA820 retained the disabled date in both native controls. QA821 cold started into the same synthetic trip, opened the calendar, selected December 5, and returned to that date in Day. The simulator install preserved the existing queue and certificate. Physical-device acceptance remains pending.
- **QA819 item attachments.** Main `a1619473` includes #159. A first manual document metadata submission skips the receipt precheck only when the durable queue proves it has never dispatched and there is no predecessor. The write still checks live authority and records the original attempt before dispatch. The dependent association retains its original receipt path. On the same QA Simulator, Trip, P1 item and Shared DEV Capture, one Photos sample per build took 21.983 s and 14.271 s from enqueue to durable local metadata completion. The same measurement for the item link was 58.783 s and 52.645 s. Each new file used a distinct synthetic PNG. QA819 logs show the skipped metadata precheck and retained link precheck by time correlation. Independent Shared DEV readback matched the original operation IDs, receipt hashes, metadata and active relationship. A separate P6 Files PDF matched the original bytes, had both exact APPLIED receipts and rendered its body after an app cold launch. QA819 simulator testing also saved a sparse P2 flight segment, P3 stay, P4 rental and P5 transport. Each reused the same existing P6 PDF through the normal attachment picker. All four original saves and links matched unique APPLIED receipts on independent Shared DEV reads. The original Document has five active P2–P6 relationships. After an app cold launch, each P2–P5 detail showed the attachment and passed the original item to Add Expense. Those expense forms were canceled after checking the prefill. QA819 also verified manual linking of existing expenses and a cold launch for each P1–P6 family. Independent Shared DEV reads matched six original APPLIED link receipts and retained the previous P1 automatic link. Both existing Ledger expenses kept their original amounts and revisions. Separate QA818 through QA822 simulator readbacks now cover ordinary new-expense save and automatic linking for each P1–P6 family, with original receipts, independent readback and cold reopen. QA822 also selected a new Photos PNG on the original P3 stay. The private device original matched the fixture byte for byte. Both original APPLIED receipts matched independent Shared DEV readback, and the new photo and earlier PDF were visible on cold launch. The broader new-file, physical and system cold-boot preview cases remain pending. The last physical-device readback was QA817.
- Person v3 readiness requires its ordinary capability probe to finish the dedicated Gateway read-only transaction. The real lease adapter now reports availability only after COMMIT and keeps SQL errors fail-closed. The additive SQL install and fresh physical dual-device acceptance remain open. Historical Hh/Kk stay outside the write scope.
- QA807 and QA808 used the same physical iPad, Wi-Fi and synthetic Trip. Original cloud acceptance took 19.125 s and 9.546 s respectively, with one sample each. QA808's last local attempt was 53.180 s after Save. After a matching Person POST acknowledgement, the worker now performs one extra original receipt GET if the independent read returns the owning service's temporary-unavailable error. The existing retry and recovery rules still apply if confirmation cannot be obtained. Physical confirmation timing and dual-device STALE convergence remain open.
- QA809 measured 1.973 s to first dispatch, 10.947 s to its original Cloud receipt and 17.860 s to durable local completion on the physical iPad. The sustained Person runtime can reuse the same dedicated verified PostgreSQL session for sequential requests after a successful transaction and session reset. Each request retains its Trip checks, transaction and original-receipt binding. Person write and receipt timings record auth, Trip access and PostgreSQL phases using the existing redacted request timing. Shared DEV runs the compatible Capture. Three ordinary QA809 iPad saves reached their distinct original Cloud receipts in approximately 7.4–29.4 s from tap. The six successful write and post-write receipt requests in the scoped windows reused their database connection. The ordinary roster later confirmed all three. Durable local completion times and attribution of the slower pre-dispatch interval remain open.
- The shared operational timer retains pending write deadlines when discovery reads retry. If a retained write deadline and a read retry are both due, the write cycle starts first. Account generation, pause, retry eligibility and original receipt handling use the existing scheduler and workers.
- PR #131 merged at `7ddb0bf9`. QA813 cold launch automatically synced the existing QA811 Everyone stay, with no new Save or substitute. Independent Shared DEV readback verified operation `df1f4e0c-4012-4d4a-8ac6-9c9f91764443`, one APPLIED revision 1 receipt, WHOLE_GROUP and zero explicit participant relations. The previously conflicted Person remains locally unresolved and has no Shared DEV Person or positive receipt. A live successor, named participants and selected visibility continue to use their existing dependency checks.
- Core sync latency: ordinary P3 creates on the same iPad, Trip, dates, and 14 selected participants returned server success in 58.3 s before PR #127, 36.1 s after its backend deployment, 24.1 s on QA812 with PR #128, and 23.2 s after PR #129. PR #130 merged at `643cea63` and is deployed in Shared DEV. Its capability read fell from 5.73 s to 5.03 s, with total latency still about 23 s. This is one sample per stage with differing background load. Exact original receipts and selected rosters were independently verified. Current permission, lock, write ordering and UNKNOWN receipt recovery remain intact.
- Explicit rejected Person recovery with no unfinished dependent can yield between remote reads when a fresh write arrives. The next normal wake can resume the original operation. Recovery with a dependent keeps its original order, and an admitted successor still requires fresh authority and the original receipt check. On QA810 the previous build returned from local Save within 0.9 s, with one exact Cloud acceptance at 38 s. The new yield behavior has deterministic coverage. Physical latency attribution remains open.
- A never-dispatched v2 Person whose exact predecessor was replaced may now receive its own deterministic v3 operation after a verified predecessor receipt and current manager authorization. The original child bytes and dependency remain durable. Scoped SQLite and worker tests cover the queue wake, cold reopen, two successive replacements, and rejection of previously attempted children. The live Person v3 rollout remains separately gated.
- The QA807 physical iPad opened the same cached stable invitation QR after an offline cold start and confirmed the Copy Link action. The ordinary issue and close have original v3 Shared DEV receipts. The native offline PNG save action was exercised. The original QA807 image was not identified in Photos.

- **Delivery.** Main `f32c1e85` includes #155 for deferred Expense link status and #157 for the sustained Core read path. QA818 is built and signed with the current QA entitlements and Trip.XO icon. Both physical devices still run QA817. The iPad retained its original P3 expense draft. A scoped server read found no matching expense, Create receipt, item link or Link receipt. The local submission outcome remains unverified. Shared DEV now runs the reviewed #157 Capture artifact `832c4edb…` on the retained image with the prior Managed MCP module and other runtime assets. The previous container remains available for rollback. An exact-scope authenticated Core collection GET passed before and after with matching client and server request IDs for each response, revision 18, access revision 13 and the same roster hash. The protected #141 SQL deployment, real structured Import and different-account device acceptance remain open.
- **Performance.** An exact compatible Capture overlay through #148 passed isolated database checks and closed-reader regression. The sustained Core runtime now uses the existing 15-second idle reuse policy for its single dedicated connection. Reuse still resets the session before the next request, with fresh transaction scope and authority. The FIFO, transaction deadlines and receipt checks remain in place. In the earlier Capture comparison recorded in #156, client time from fetch to response headers for the same registered synthetic Core collection GET was 9.483 s before the deployment and 8.879 s after. Server processing was 8.142 s and 7.709 s. These are single samples. Compare queue wait and transaction phases on real writes separately. Core commands now take the existing Source/C advisory locks and then read and lock Actor scope in one SQL round trip. Local PostgreSQL 17.12 two-session tests checked actual contention, authority after concurrent revoke commit and rollback, and lock cleanup. Shared DEV write timing for the Source/C lock change is still unmeasured. The sustained Core read path now obtains initial scope and the bound Actor lock in one query, followed by the existing final scope check. PostgreSQL 17.12 with the current Shared DEV function definitions verified denial, revocation and rollback behavior in concurrent sessions. The #157 Shared DEV pre/post GET used the exact same Account, Trip and roster, with independent request-ID confirmation. Total SQL calls in the transaction path were 15 and 14. The client reached response headers at 12.530 s and 9.373 s, and server processing was 10.788 s and 8.213 s. Each is a single sample. Real P3 write performance and distinct-account synchronization remain open.
- **Attachments and expenses.** PR #145 keeps an authorized attachment available after transient preview failure. Each retry reads the original again, and unavailable originals still disappear. The six-family audit identified gaps in ordinary attachment and Expense entry points. Add Expense from a supported P1–P6 item prefills the item association and saves it alongside the ordinary Expense in the same local transaction. The existing sync worker admits the link after checking the original Ledger receipt and current Core permissions. An offline item also requires its original Core creation receipt. Legacy Guest expense entry and explicit Link Existing paths keep their existing contracts. Local and sync contract tests cover late collection installs, pruned queues and terminal failures. The new association still needs physical Shared DEV readback. Its Core authority is supplied by the Native repository entry so the headless Capture bundle starts without Native imports. Existing R15 evidence remains valid. The shared picker now offers existing verified local originals on owned P1–P6 items. Flight Journey opens the chosen segment before any item link can be saved. Isolated SQLite covers all six families, same-operation reuse and cold reopen. The picker retains newly selected originals in the account’s private store. iOS Photos supplies its current image file representation through the existing file lease, and Files supplies its document picker copy. Native format checks admit PDF from Files and JPEG, PNG, HEIC or HEIF from either source before queuing metadata and the item link. The link waits for the original metadata receipt and accepted graph. Isolated tests cover the lost response, cold recovery, and invalid or oversized selections. Physical Shared DEV readback remains open.
- **R05.** Build 705 ordinary mixed Guest adoption has the original PUBLISHED receipt, authorized target readback and Native cold reopen. The December 4 Shared DEV read of separate synthetic Build 691 found its exact sealed stage and matching grant, with neither terminal receipt nor evidence. The prior read found no target Profile, Trip or Core state. Preserve the original UNKNOWN, staged bytes and identity for receipt-only recovery.
- **R03/R07/R08.** In the original authorized fixture, the recipient Claim and Owner Confirm, positive recipient cold read, delegated Organizer Person addition and Owner demotion and revocation each have scoped evidence. After demotion the recipient still read the Trip and the delegated write was rejected with zero created Person. The revoked account cold start hid cached Trip content and Quick Add in Build 790. The December 4 lookup of the three original server request IDs retrieved no matching archived client event. The earlier Organizer decision and the separate recipient Submit `f9018770…` remain UNKNOWN. The latter had one original invitation issue receipt and zero matching Claim Requests or Submit receipts in the December 4 exact read-only recheck. Preserve both original IDs for receipt-only recovery.
- **R13–R15 and R10/N25.** The approved R13 Rename and R14 Waterfront single-edge Unlink each have one original APPLIED receipt, matched by digest between independent Shared DEV readback and Build 691 after cold launch. The same private local-only original retained its 162 bytes and hash, the new title remained at Document revision 2, and the Harbour edge stayed active. The Waterfront item still exists. Existing OS copy export uses the verified readable original. In-app original access grant/revoke and directory Add/Move still lack the owning contracts. Advanced Safe Remove and cloud original sync remain deferred. R15 and R10/N25 remain closed.
- **R22/R23.** The physical iPad submitted the retained draft once. The server kept schema-v2 Task `f403558b-21af-868a-8759-bdc9e0d0e0cc` and one original Attempt at `NOT_STARTED / START_PENDING`. Independent readback found zero Provider calls, holds, admissions, usage or saved items, and verified closure of the temporary scope and administrative grant. Isolated PostgreSQL reproduced the installed CP14 zero-revision rejection. PR #141 permits zero only on the bound metered reserve route. The isolated fixed transaction reserved each expected record once, recovered the same row on the same request and rolled back. PR #143 verifies the original Task and Attempt survive a cold reread of the failure without a second reserve or Provider call. The #141 Shared DEV repair has since been verified. Real end-to-end Universal and Form Assist acceptance remains open. Preserve this original Attempt for receipt-only recovery. The R23 cancel-after-listening XCTest compiled and awaits a controlled audio source. Beta and TestFlight remain NO GO.

## Managed MCP failure correlation · 3 December 2026 NZDT

The Backend request log records the stage of managed `MCP_REQUEST_UNAVAILABLE`
failures with the request ID already returned by HTTP. Configured-host tests
cover issuer, Consent, request-body failure and client abort. A loopback
startup test verifies the field reaches the HTTP request's log. Credential
refusals still return 401. Early configuration closure and the standalone
Consent route keep their existing logs. PR #138 merged at `87818b86`. The
compatible Capture and managed MCP bundles passed the same-image smoke with
synthetic dependencies and their rollback inputs are preserved. On December 4 the paired rollout reached the real Primary Guide. The existing
connection returned `OTR_CONSENT_REQUIRED` before the Guide ran. Automatic
rollback restored both original mounts, with health 200, anonymous MCP 401,
and the Writer released. A scoped read-only check showed zero unexpired
approvals for the synthetic Primary account. Existing Primary consent and a
successful Guide read remain open.

## Core command transaction time · 3 December 2026 NZDT

PR #139 reads the original PostgreSQL transaction time in the existing role
and scope binding query. This removes one SQL round trip per new Core
command while preserving permission checks, lock order and receipt timing.
Typecheck, lint, 83 focused tests, and a disposable PGlite storage-path probe
passed. An independent review passed 100 tests and verified the exact
SQL, UTC handling and wrong-role denial. The Docker fixture was unavailable.
The new Capture can be reconstructed from the sealed #138 Capture and passed
a local synthetic smoke. The #138 pair stays pinned for its own rollout.
Shared DEV latency for #139 remains unmeasured.

## Shared sync field validation · 3 December 2026 NZDT

- The registered Shared DEV test Trip resumed its original Create. Twelve People completed with twelve original v2 receipts and an independent Core collection read. The original P1 text Import and local-only linked document were accepted and cold reopened. A new P6 manual address label has its original APPLIED receipt and cold reopen. The original reported P6 on the older QA Trip is also independently bound to two APPLIED place edits. The last receipt `e679717c…` and the current Core item at semantic revision 5 match the authored label previously read on both physical devices. The separate `authored_address` and `accepted_address` values are null. No further write or R15 action was needed.
- Both Ledger Expense creates have original APPLIED receipts. The original Expense edit recovered via the older compatible scoped reader during its scheduled wake, with the same operation, key and canonical revision 2. Attempt count stayed at 6. The additive exact-key reader is now live in Shared DEV Capture `42f54ddf…` with the prior container retained. On physical iPad Build 803, a manual P1 and NZD 12.34 personal Expense were saved in one offline window and restored after a cold launch. Both original operations completed after reconnect. The Expense recovered on its scheduled wake with the original idempotency key, one matching APPLIED revision 1 receipt, one canonical object and one split totaling 1234 minor units. On the physical QA804 iPad, one multi-person Expense create and two offline edits cold-recovered without a new save. The original create and the compacted dependent update reached two exact APPLIED receipts for the same Expense. Revision 2 had the chosen payer and two equal splits totaling NZD 32.02. Independent cross-device concurrent writes remain open.
- Shared Trip wake preserves correctly scoped pending work after a temporary Auth refresh failure. An online dispatch still requires the current Account session. A new synthetic Trip was created offline and verified after reconnect. In a second offline window, two consecutive People additions survived an offline cold launch. Both original People operations completed after reconnect with one matching Shared DEV v2 receipt each. Two-device concurrent create and edit still require physical acceptance.

- Existing server-created Trip metadata can keep editing its retained local
  draft while the previous edit is awaiting confirmation. A later edit uses
  the existing deferred action and forms its original reserved wire request
  only after the predecessor's verified metadata matches the draft base.
  The earlier request bytes and current authorization remain required.

- The system-wide Local-first investigation supersedes the People-only recovery
  branch. Shared Trip and Ledger scheduling now isolates ordinary failures
  from unrelated eligible work while retaining dependency, revocation and
  Account fences. Shared queue claim verifies the selected SQLite request
  bytes and version before dispatch, preserving concurrent offline edits.
  PR #89 adds an opt-in Person create contract that keeps
  the epoch and current manager check, supports receipt-first recovery of
  explicitly rejected old writes, and retains ordinary offline authoring.
  Same-store Legacy and V3 Import ownership is fenced. Personal Payment
  retains the original first-dispatch bytes and uses the existing Ledger
  receipt endpoint. PR #89 is integrated in Main.
  Shared DEV device acceptance on a new synthetic Trip and the standalone
  Legacy Import reader remain open. Historical Hh/Kk repair is outside the
  acceptance scope. See
  [contract and acceptance](ops/local-first-sync-20261203/CONTRACT_AND_ACCEPTANCE.md).
- Main PR #91 keeps consecutive P1/P6 saves local and records each exact
  predicted predecessor in the existing queue. A positive Core receipt for the
  matching item revision releases the child. A matching revision from another
  writer cannot authorize it. On a second device, a current accepted P1/P6
  item can reopen for editing when its pending commands replay locally.
  This retains the original request through an unknown outcome. Two separate
  local SQLite stores and the Core executor now verify one accepted P1 edit,
  one original conflict receipt, and an unchanged dependent intent that
  stays blocked when a different client supplies the predicted revision.
  The accepted edit survives a lost response and cold recovery with no extra
  submission. Physical double-device Shared DEV acceptance remains open.
- The same exact Core predecessor applies to standard P3 stay, P4 rental
  and P5 transport item edits. On a device with an accepted item but no local
  Create history, the editor can retain another edit after replaying the
  preceding local command. Room, rental and transport fields keep their
  existing contracts. A P3 instruction uses the separately authorized
  accepted item base. An ordinary edit cannot use a revision that only a
  pending instruction would produce. Formal DEV verification remains open.
- Formal P2 sparse-flight edits retain exact predecessor operation IDs in
  the same Core queue, including sparse Create followed by details and
  repeated edits after cold restart on another device. An unresolved older
  request remains intact and only its verified receipt unlocks its successor.
  Flight Journey and the separate local journal keep their owning contracts.
- The normal Core worker binds its active queue claim and exact intent before
  POST. Cold restart resumes an interrupted dispatch through the original
  receipt. Interruption during the preflight can continue with the original
  request. Device and Shared DEV acceptance remain open.
- Import Activity reads the original V3 Task state for each visible batch
  before checking individual Core save receipts. A slow receipt no longer
  delays visibility of another batch’s recognized plans. A local V3 owner
  pin also protects Progress and Activity when an older runtime does not
  expose the V3 capability. A missing or mismatched observation cannot
  replace a known V3 operation. A known processing Task can continue only
  after a current pre-attempt read binds that exact Task. Older clients
  retain their existing execution response shape. The existing local
  submission record retains an observed Task ID and whether its outcome
  was unknown or published. Progress, Activity and Results enforce that
  binding after restart. Historical batches without a submission record keep
  their read path without acquiring a new submission.
- The R23 Backend checks each advisory booking amount against one explicit
  currency and a supported numeric literal. It accepts unambiguous decimal
  and grouped values, and omits ambiguous or contradictory amounts without
  dropping the booking reference or the associated itinerary item. Text
  citations cannot omit an adjacent sign or part of a grouped amount. The
  Provider request profile, current approved Capture and stored publications
  keep their original identities. The candidate needs routine deployment
  and real Shared DEV verification.
- R23 ticket quantities require one matching unsigned whole-number token
  in the cited source. English and French labels and full-width digits
  remain supported. Conflicting, signed, split or unverifiable quantities
  are omitted while the ticket label and linked item are retained.
- R23 requires a normalized date to match the exact year, month and day
  when its citation is an explicit year-first numeric date. Matching
  hyphen, slash, dot and full-width spellings retain the ISO value.
  A contradictory date is omitted without dropping independently cited
  fields. Natural-language evidence and contextual year handling still
  use the existing structured contract.
  Explicit numeric clocks must match the normalized 24-hour value, including
  an unpadded hour and an explicit AM or PM marker. A text quote cannot
  leave out the adjacent marker. An unsupported or conflicting clock
  leaves only that field unset.
  Numeric evidence cannot omit an adjacent decimal digit, including full-width digits.
- R22 Stay and Rental use the existing replacement confirmation for suggested
  date and time fields when a reliable start or end date conflicts with the
  current draft. Additional AI suggestions start with their own dates, even
  when the form was opened from a selected Day. Manually added drafts still
  inherit that Day. Local regression passed. Shared DEV and device acceptance
  remain pending.
- R22 P5 Form Assist keeps suggested route fields together when the
  proposed transport type or departure date conflicts with the current
  draft. Existing replace/undo controls handle the whole suggestion. A
  compatible suggestion still fills blanks, including an untouched
  Create transport-type default.

- R08: the original Shared DEV revocation is independently verified at
  access revision 7. The same Native recipient retained that marker through
  simulator cold restart. My Trips hid the affected Trip, and the existing
  Home and Day routes withheld its cached content. An HTTP 503 on a cached
  collection now also checks the existing authenticated access-loss endpoint.
  Only a confirmed scoped observation changes access.
  A direct, revoked Home link formerly left Add to this trip visible.
  Quick Add now requires the matching scoped navigation context, and
  confirmed local denial retires that Trip's active navigation actions.
  A retained Day bookmark cannot reopen a retired Trip. A different explicit
  Trip route invalidates any Quick Add callback for the previous Trip.
- The People candidate keeps Add Traveler available on locally created Trips
  before and after acceptance. The signed-in offline Save and reconnect
  regression passed with one original Person operation and one matching
  receipt. Physical iPad Save and Shared DEV readback are still open.
- The managed existing-Trip Person v2 path can produce two original commands
  with the same access revision when saving travelers before the first
  sync. The server increments access exactly once per accepted Person
  v2 command. The candidate orders newly authored commands on the same
  Trip using the existing queue dependency and immutable Person receipt.
  Each successor keeps its own scope, original command and CAS. Operations
  already stored retain their original payloads, meaning and recovery path.
  People distinguishes a confirmed terminal queue conflict and its blocked
  local dependents from retryable work. This read-only projection does not
  confer eligibility for invitations, claims or shared plan participants.
  When reconnecting, a matching original receipt from the owning read
  completes the Person operation even if a redundant read would fail.
  A fresh submission still needs an independent matching receipt.
- On ordinary Shared DEV builds, an unavailable Ledger queue read no longer
  drops the existing timer for a valid Trip retry. A failed Trip queue read
  likewise leaves the Ledger deadline available to the same scheduler.
  During a partial read, each queue keeps its own prior deadline in the same
  Account generation. An earlier wake for another queue does not consume it.
- Ordinary Trip Create now reads its original receipt before performing the
  account-profile preflight. An accepted Create can recover during a profile
  outage. A submission after authoritative receipt absence still requires
  the same profile and account-generation checks and uses the original request.
  A cold SQLite regression covers both Create wire versions using the normal
  HTTP client. After a lost response it reads the original receipt once,
  releases the original Expense operation and keeps the P1 intent at zero
  dispatch attempts until its own Core path qualifies.
- A manual P1 create with a recorded attempt and an unknown result can
  read its original Core receipt even when the participant roster is
  unavailable. A transient receipt read failure preserves the unknown result,
  and an authentication pause retains it for the next authenticated run.
  SQLite tests cover both Trip origins, exact original receipt keys and zero
  new submits. The reported iPhone operations still need exact binding.
  This P1 recovery selects its own commands before validating their queue
  bindings. Attempted document and instruction commands in the same Trip
  stay in their owning queues while the original P1 receipt is verified.
- An already-attempted UNKNOWN manual Item edit can reach its original
  receipt when the accepted Item is temporarily unavailable to the local
  Trip wake. A failed fresh Trip readback after its original Create completed
  also permits this receipt read. A P6 location edit exercised the existing
  Core receipt and queue completion under both Trip origins. Fresh edits still require
  the normal accepted Item and command checks.
- Guest People and locally saved text reopen in their regular screen paths
  after a simulator cold launch. The v2 adoption preflight regression retains
  the added Person, original Capture IDs and text digest in their respective
  partitions. The earlier mixed-adoption receipt and the separate original
  UNKNOWN adoption retain their existing outcomes.
  Both Guest publication transports now leave a rejected credential on the
  original publication attempt. Only the subsequent status or receipt read
  may refresh it. Tests exercise one wire publication and same-ID status
  recovery after HTTP 401 on v1 and v2. The open legacy adoption panel also
  reads only the original status and receipt after its first publish attempt.
  The transport checks for cancellation again after its final asynchronous
  Guest scope read, before handing a request to the network.
- The dedicated iOS simulator saved a second Guest text through the normal
  Import entry and reopened it after a cold start. Both accepted originals and
  their byte hashes were verified independently. The full app built with
  Xcode's normal simulator signing also reopened the same second original.
  The Guest four-step progress presentation uses local submission state in
  every transport configuration. Progress uses native scrolling.
- Import progress keeps the last known waiting or unavailable state during
  a status read. It animates recognition only when an owning result confirms
  processing. Regression coverage keeps repeat reads on the original Batch
  and confirms they never stage or start analysis.
  Status polling pauses in the background. On foreground return, a
  still-open waiting or processing view checks the same Batch once.
  The V3 path continues timed polling only for confirmed processing.
- Shared DEV Import targets refresh through the ordinary Trip catalog.
  That catalog filters known revocations before choices are shown. The
  structured P4 Form Assist adapter keeps validated supplier and reserved
  category in Edit suggestions and preserves existing user-input conflicts.
- Import commits the first local Submit intent only after its record has
  been written. A foreground retry after accepted intake rereads the original
  Job and Batch before retaining intent. Historical reads still cannot arm
  a new Analyze, and older corrupt records stay on their original identity.
- Universal Import Review preserves the validated P1 activity category and
  P4 reserved category in existing Core create commands. P4 retains a known
  category with an unknown supplier. P2 shows and saves the same recognized
  number, falling back to the operating number when the primary and
  marketing numbers are absent. A matching operating-only flight tuple sends
  the candidate to Review. Existing match keys and queued commands retain
  their original recovery path.
- A new Form Assist execution read preserves the backend's empty-intake
  response so the app can run the existing capability check before staging.
  Form Assist reads its original bound analysis after an ambiguous intake or
  upload response. Explicit recovery uploads only the files the original
  intake still needs. The editor reports processing only when the execution
  read confirms it and keeps the existing read-only recovery for UNKNOWN.
  Changing the Form Assist target closes the outgoing editor request and
  resets its transient inputs and suggestions before the new target opens.
  In the open editor, a confirmed processing or unknown analysis offers a
  status-only check of the retained request and draft. An unavailable
  status check cannot stage or upload, and a response cannot fill edited fields.
- An installed V3 capability that reports closed admission keeps registered
  imports on their original Batch. The legacy reader can reopen an
  already-bound Task or use its owning resume endpoint. It cannot prepare
  a replacement or run the synchronous legacy execute. Competing retained
  state keeps the previously bound Task read-only. Only an explicit
  older-router response retains the full legacy start path.
- Continuing a partially uploaded Universal Import reads the original intake
  and sends only the files it still lacks. Already-uploaded materials do not
  block continuation if their local handles are temporarily unavailable.
  The original manifest, timezone, and acceptance time stay pinned.
  The active Import progress toolbar can check an unconfirmed status, then
  continue a verified partial upload after rereading the original Submit.
  The root sheet stops continuation when closing begins. The history view
  keeps read-only status recovery.
- Import history actions qualify the current visit after a view change.
  Returning to the same Batch and Trip does not reactivate a callback from
  the earlier visit. A pending dictation language chooser also closes with
  its listening session.
- The structured Import contract, original Task recovery and progress UI
  have isolated coverage. The ordinary HTTP path validates a synthetic
  DeepSeek response for a Chinese date without a year and an English
  relative date with 12-hour time. The Task SQLite cold read produces the
  same Review candidate and Save plan, and the Core mutation keeps the
  date, clock and original Document relationship. A French cross-year P3
  fixture also passes the structured validation, Review, Native SQLite
  queue restart, Core receipt application and cold accepted collection
  readback. The structured mixed-media Task test retains separate text, PDF
  text and image-region evidence for one P5 suggestion and rejects a wrong
  source, wrong image digest and out-of-bounds region. A second Wake of the
  same Task reuses its result with one Provider dispatch in the fixture.
  A Japanese cross-year P5 fixture also exercises the real Review and
  SQLite queue with the Core receipt contract. The cold collection retains
  both stations, exact civil clocks, operator, the leading-zero service
  number, the original Document and its one active relationship.
  The approved Shared DEV rollout and a normal signed-in
  pure-text Analyze, Review, Save and cold read remain pending.

## AI Owner decision · 2 December 2026 NZDT

Normal registered Shared DEV accounts use the existing approved AI features by
default. Necessary bounded real Provider validation is authorized as routine
DEV work. The historical CP15 individual grant, Trip funding and test window
are superseded. Platform cost protection and actual usage/settlement remain
required, as do current Account/Trip authorization and original Task/Operation
recovery. Future commercial terms remain open. Native V3 coordinates Root1
backend, Root2 deployment, Import device validation and Auth review. Latest
direction and historical override are in the [Owner Decision Register](beta/BETA_DECISIONS.md).
Shared DEV conversion and R22/R23 end-to-end acceptance are in progress.
Beta/TestFlight remains NO GO.

## Shared DEV account synchronization · 2 December 2026 NZDT

Ordinary registered accounts use normal sync when the app is configured for
the Shared DEV transport and host. It no longer depends on a build-time
rollout flag. Explicit historical QA scopes keep their narrow replay rules.
The normal worker still requires the current authenticated Account, owning
permissions and original receipts.
The ordinary Shared DEV build also uses capability-selected local-first
Import, Form Assist and confirmation before save without separate build
flags. Historical recovery retains its original identifiers and contracts.

- R03 Organizer Add Traveler receipt-first lookup was fixed in PR #85 and
  installed in Shared DEV. The existing Person v2 authority now covers an
  empty original lookup. The v1 receipt path is unchanged. Build758 recovered
  the original queued operation and cold-read its single accepted v2 receipt.
  Independent Shared DEV readback matched the same request, receipt and Person,
  with the roster increasing from two to three. Organizer Add Traveler is
  CLOUD_E2E_PASS for this fixture. Demotion, the denied Traveler write and
  revocation remain a separate acceptance sequence.
  See [R03 receipt-first handoff](ops/r03-person-first-receipt-20261202/HANDOFF.md).

## People on a pending local Trip · 2 December 2026 NZDT

The local creator of a structured Trip can add travelers while the original
Trip creation is still pending. The existing Person command retains its
Account, Trip and parent create operation identifiers. Sync dispatch waits
for the original parent confirmation. The People menu and roster use the
same authoring route. Revoked access and terminal parent failures close Add.

## Universal and Form Assist structured suggestions · 2 December 2026 NZDT

PR #79 is integrated at Main `48afcdca`. It shares the DeepSeek prompt and typed field rules,
keeps localized evidence, and freezes version, Trip dates and eligible
inline-note context at intake. Existing material uploads, in-flight Tasks and
original receipt identities remain recoverable through the versioned read and
resume paths. Real DEV provider validation is pending.
The paired SQL/runtime release still needs its installed definition and
deployment authority checks. See the
[handoff](ops/deepseek-structured-v3-20261202/HANDOFF.md).

## Pure-text Import follow-up · 2 December 2026 NZDT

QA iPhone remains on Build 736. Shared DEV still serves the prior Capture
runtime. The follow-up client preserves the old intake JSON shape and moves
optional interpretation context to headers. Activity retains the last scoped
observation during a refresh. The compact progress sheet uses the same four
steps for Guests and Accounts, with distinct theme colors for completed,
running and waiting steps and a spinner while work is active. Guest intake
continues locally and shows the actual availability of online recognition.
The sheet header owns dismissal.

Dedicated simulator Build 744 verified Guest Chinese and English intake and local
recovery. The current runtime has no Guest recognition transport or entitled
provider dispatch, although the product flow allows permitted Guest recognition.
Signed-in recognition, Review, Add and verified Cloud readback
remain pending after the paired Shared DEV runtime release. The 18:40 iPhone
batch has one published analysis; the 18:41 batch has no recorded server task.

P6 location edit reopen has a local follow-up. A valid projected manual location
edit can reopen while its original operation is pending. Conflict, review and
unknown remain guarded. Isolated tests verified venue and entrance operations
through the original queue, Core receipt, collection and cold reopen. The QA
iPhone's reported location operation has not been reconciled against its receipt.

## Import single-plan review · 2 December 2026 NZDT

- PR #78 merged at Main `88d829c`. QA iPhone is on Build 734.
  The separate Build 735 natural-language interpretation candidate was
  superseded before installation.
- The Owner approved a shared, versioned AI output contract across
  Universal Import and type-scoped Form Assist. Root1 owns the backend
  contract and old-task compatibility. Import and Root2 are tracing the
  original text batch and provider custody without a new provider call.
  Native V3 owns the client, acceptance, and integration.
- For the original 16:14:22 text batch, the provider returned one P1
  activity with both date aliases as `12月3日` and both clock aliases
  as `下午4点`. The published fields matched those raw values. Native ISO
  date admission rejected the first value and Core clock validation
  rejected the latter. Existing raw and publication hashes were verified
  without dispatch. The original itinerary save has no verified result.
- The local UX candidate retains the compact four-stage progress,
  explicit Add and popup calendar independently of interpretation.
  Device and saved itinerary readback are still pending.

## R23 Guest voice permission fallback · 3 December 2026 NZDT

Separate QA793 iOS simulator runs declined the actual Speech Recognition and
Microphone prompts in the normal Guest Import composer. Both kept the original
draft, returned the voice control to idle and allowed further typing. Each
read-only SQLite check found zero new batches, accepted inputs, Tasks and sync
Operations during the test. No audio was recorded and no Provider was used.
The simulator's app-specific permissions were restored after microphone
testing. Physical-device permission acceptance, cancellation after listening,
and the metered Import flows remain open.

## Import live speech language and text selection · 2 December 2026 NZDT

The Import editor retains the native caret and text-selection fix. The
speech language control appears only in the active recording status area. A
switch keeps the same microphone capture and session, drains the old task,
buffers brief transition audio in capped memory, and appends the new segment.
The last explicit language is device-local. First use follows the keyboard and
iOS language preferences, independent of the app interface language.
The older task must return its final result before switch-through. A failed
or timed-out handoff keeps the latest draft text and displays an explicit
error. Build728 was installed on the QA iPhone and the Owner reported that
the test passed. The next candidate keeps only US English in the speech
language list, places Clear text at the trailing edge with a caret inset,
and submits one current text field together with attachments. Older saved text cards remain supported.

## iPhone Import focused editor · 2 December 2026 NZDT

Build725 is installed in place and read back on the physical QA iPhone. The
composer prioritizes the growing editor during typing and dictation, shares its
surface with the text-only clear button, and replaces the listening sentence
with a reduced-motion-aware activity indicator. Stop, cancel and errors remain
available. This is local UI work with no storage or wire contract changes.
Focused tests, typecheck and UI Guard pass on the source candidate. Device
layout and long-pause speech retention remain pending Owner validation. The
device contrast build still pins zh-CN for both UI languages.

## Beta Native V3 handoff · 1 December 2026 NZDT

Native V3 owns the Beta delivery queue. The queue's `CURRENT STATUS` remains
the execution record. On 2 December the GitHub Main ref was independently
verified at `0fb69654220f` ([PR #76](https://github.com/xoery83/OTR-mobile/pull/76)).
Trip navigation and Documents PR #72 remains at head `4bbe34e089df`. The Owner
closed the Build716 iPhone swipe check. GitHub denied the draft-to-ready
transition through the current integration. Beta and TestFlight remain **NO GO**.

- **R05 supported mixed Guest adoption passed.** Build705 used ordinary
  Resend verification and published once. The original v2 PUBLISHED receipt
  and CAPTURE_RESTORED were verified on device. After cold launch, My Trips
  reopened the same Trip and the original photo, text, and unsent private
  draft. Original bytes and the seven recovery checkpoints matched. An
  independent Shared DEV read-only transaction confirmed the exact receipt
  hash, Trip and one linked Owner. The older isolated UNKNOWN publication
  remains on its original operation. See the Beta queue's Build705 Native
  and independent readbacks for scope.
- **R21 Guest Profile on Main.** PR #67 is an ancestor of the verified Main.
  Build706 saved and cold-read the same Guest profile through ordinary Settings
  on the iPad simulator. The readback showed one private Guest row, with
  original Trips and sync operations unchanged. Target-draft precedence and
  Guest preservation after sign-in have scoped contract tests. The device
  fixture did not sign in.
- **R03/R07/R08.** The isolated Traveler create and recipient Claim submission
  have their original receipts. The original Organizer decision remains
  UNKNOWN, with no decision receipt or linked membership in its last independent
  read. Recover by original operation ID. The separate Build721 fixture has
  independent Claim and Owner Confirm receipts, a positive B member read and
  cold start, and the Owner's Organizer appointment for B. The existing
  People screen hid Add Traveler when Ledger still labeled B a member.
  The isolated Auth fix uses current People v2 roster authority and the
  accepted Core scope for the affordance and enqueue. It is pending Native
  review and runtime verification. Delegated Add Traveler, demotion and
  Owner-only revocation remain unverified in this fixture.
  An open Trip document and File Information now retire when the existing
  Account-scoped local reader confirms revocation, including the blurred detail
  backdrop. Trip-linked Import Activity now checks the same persisted denial
  on cold entry and when the owning sync reports that Trip. A confirmed loss
  hides the historical batch contents and retires its old actions. Private
  originals, operation IDs, and cached rows are retained. Native two-account
  Shared DEV revocation still needs verification.
- **R13/R14.** One approved Rename and one Waterfront test edge Unlink
  each have their original APPLIED receipt and an independent Shared DEV
  readback. Build691 reopened the same 162-byte original after cold launch,
  retained the Harbour attachment, and reopened Waterfront without that
  attachment. R15 and R10/N25 remain closed.
- **R18/R22/R23.** Build692 passed local Capture notification, marking and cold
  recovery. Build695 passed the ordinary date-and-number flight create, receipt,
  independent readback and cold reopen. The existing imported P2 still needs a
  current ordinary session and one accepted edit. BETA09's original single-text
  Task passed the authenticated read and Build696 cold Results and original-file
  reopen. The current mixed-material and TYPE_SCOPED acceptance remains open
  pending its approved Provider scope.

- **R22/R23 default DEV Account metering (Main PR #71).** Ordinary V3
  Form and Universal use the same existing CP15 Account allowance across
  authorized Trips. The independent candidate removes manual default grants,
  standing CREATE policy and the fixed Account/Trip mount. Active or expired
  non-revoked legacy grants do not override the default. Explicit meter denial
  and platform limits remain. Retained Universal results recheck Core Trip
  access after loading. The production
  catalog, priced configuration and complete ledger/Provider acceptance
  still need verification. Native Form UI uses the existing scoped advisory
  operations. Direct Flight Search rechecks the current editor through session
  lookup before issuing the original request. Ordinary metered Form preserves
  the original analysis identity and keeps unconfirmed outcomes read-only.
  See [handoff](ops/dev-v3-account-budget-20261202/HANDOFF.md).

- **R22 metered form assistance (PR64/66 baseline).** Ordinary P2–P5 forms
  use the existing metered V3 intake after a read-only capability check.
  Existing Task results bind the live form and draft digest. EDIT also
  checks the current Core Item revision, and retries read the original Task.
  Ordinary V3 now composes the existing priced Task gateway from its optional
  pinned Form config. A scoped SQL candidate removes the historical CREATE
  and actor-wide standing policy dependencies for Form only. The pinned
  billing mount restricts CP15 funding to its exact Account/Trip. First DEV
  use still needs active CP15 issuance and compatible release/rollback. See [R22 API contract](API_CONTRACT.md#r22-metered-form-interpretation-candidate--1-december-2026).

## Beta Native handoff · 29 November 2026 NZDT

- **MCP issuer resource binding · 30 November.** Real configured-host isolation confirms registered-client and fixed-client resource-bound tokens enter normal Consent, while ordinary `authenticated` and foreign audiences remain rejected. The archived issuer Hook is client-specific; general code/refresh resource binding is an issuer dependency, not a missing Claude tool pipeline. The current managed reader also rejects the upstream proposal's multi-audience shape. No validation was weakened or Hosted action taken. [Evidence and minimum owning repair](ops/mcp-resource-audience-20261130/HANDOFF.md).
- **Updates inbox.** The Updates tab reserves the right bottom action for marking the displayed unread notices, opens local search from the top toolbar, and keeps Unread only beside the category chips. Import batches open from their own notices, while the full Activity workspace stays in Documents. The Capture modal retains its own controls. If the user switches search, batch or job while marking displayed notices, the action stops before starting another write in the former scope. SQLite regressions cover the previously failing search and same-batch job changes.

- **Guest adoption recovery.** The Account panel uses the retained attempt’s cancellation eligibility from its first render. A stale Cancel action cannot cancel an ineligible attempt. Check status continues the existing attempt without creating a new one. An isolated Resend target on Build691 reached v2 staging with one locally authored Trip. Independent Shared DEV readback found one sealed stage, no terminal receipt and no Trip for the target. The verified target had no profile row, which Trip creation requires. Fresh v2 publication now initializes the exact target profile through the existing provisional session before preflight. An already-requested publication keeps using its original status and receipt. Build692 verified fresh Shared DEV publication, the matching original receipt, one linked Owner, and opening the same Trip after cold launch for a synthetic Trip without attachments or drafts. On the prior unsettled Guest, the cold My Trips view offers the original Account recovery when the same local publication hold blocks reads.

- **Invitation transaction setup.** Claim and invitation transactions set both existing timeouts with `BEGIN` in one database round trip. Trip locking, permissions, operation receipts, rollback and unknown-commit recovery stay on the same lease. Isolated PostgreSQL verified fresh and prior-Origin General Invite paths. Shared DEV latency remains to be measured.

- **Invitation link share recovery.** An accepted issue or replacement stays available after temporary delivery or native Share/QR presentation failure. Retrying uses the same issued receipt and requests only delivery. Definitive denial still shows unavailable. Original Close/Replace commands and server acknowledgments are unchanged. The original unresolved DEV Close still requires its own receipt.

- **People roster and Add Traveler.** Trip Home and the menu People entry use the scoped SQLite role and linked traveler to offer Add and Invite from the first roster render. Known access loss suppresses both actions. The recipient chooser reads candidates when opened. An accepted v2 Person receipt in the same Account, Trip and Core epoch lets Save use the current local manager role, active participation and Core certificate, and queue without waiting for People. First use without that evidence still negotiates with the server. Background sync retains the original command and server authorization. The original QA traveler has one verified v2 receipt. Build682 on iPhone showed both actions on the first roster render and opened both forms. The faster Save has not been verified on an installed build.

- **Account Display Name.** The menu, active Account and current traveler use the saved local Profile name and its initial. The Account screen opens the existing Profile. The name is scoped to the active Account and stays out of the shared roster. Guest and missing-name fallbacks remain available. Simulator Build683 verified Account → Profile → Save → Account and the same name and initial in People. Manage Member uses the cached Owner and connected-target projection before offering the action. iPad Build684 opened the recipient picker for the original QA Traveler, confirmed the compact empty state and returned no eligible known accounts. No invitation was issued or accepted in that device check.

- **Auth C04 invitation entry.** My Trips and Updates share the current account's incoming invitation read. My Trips shows a count only while invitations need handling. Updates opens decisions, consent and original-attempt recovery in the standard sheet stack. Known history uses authorized request views and existing retained receipts. Once a recipient’s submission receipt is verified, a local Account-scoped reference keeps that Trip discoverable in Updates even after the next invitation is selected. The reference provides no access and does not reconstruct older detached records. The hamburger shortcut and claimant-to-organizer jump were removed. The existing Claim operations, permissions, and SQL remain in use. A Resend-created test recipient reached Organizer review on the installed client. The organizer decision had no server receipt. The recipient had a valid account but no profile row, which the membership foreign key requires. Submit and consent now initialize the claimant’s own profile through the existing bootstrap. Shared DEV approval, visibility and revocation still need end-to-end verification.

- **Auth C04 Trip link candidate.** People opens from cached organizer scope and loads only its local checkpoint. One action issues and shares the bound link. The recipient picks a Person locally and verifies and submits on confirmation. The [transactional database candidate](../backend/sql/tripClaimGeneralInstall.psql) uses the existing standing Claim policy, verified origin and current membership. It removes the historical Trip Create prerequisite, keeps ordinary organizers under the same transaction/receipt rules, and fences legacy token reads, direct acceptance and edits on general links. Runtime source mounts both link ports without the old selector. Real isolated PostgreSQL verified an unrelated account's first link through organizer confirmation and original receipt recovery, with a single link use and no provisional grant. The psql entry installs the origin schema if absent, then applies the standing and lifecycle changes in one transaction. Isolated PostgreSQL passed with and without the origin schema, including rollback on final-stage drift. Shared DEV applied the reviewed migration on 1 December 2026 NZDT and switched one Capture asset after verifying the database fence and six original issue receipts. The same authorized QA session returned matching Trip lists before and after the switch. The public invitation page and AASA passed GET and HEAD. Preserve the database fence and all receipts through software recovery. The [close/replace candidate](../backend/sql/tripClaimGeneralLifecycle.sql) uses the same endpoint and receipt ledger. It closes the old link and records a replacement in one transaction, prevents pending confirmation on the old link, and allows a manager to close during an issuance pause. Local original recovery uses the new receipt to share only the replacement. DEV HTTPS delivery source uses the existing API host and Apple QA app identity. The token is carried in the fragment, and the native router keeps only a local request reference. The browser can copy the original link without forwarding its token to a custom scheme. Create or show QR uses the same authorized link delivery and the existing locked Expo toqr encoder on device. The QR is retired on blur, background, close, expiry or Account switch. Independent decoding recovered the complete synthetic URL at three pixel pitches. Real Expo configuration and iOS JS export passed. DEV Settings can accept a pasted copy of the same HTTPS invitation when the platform opens it in a browser. It retains the original private intake and Account confirmation, resumes any accessible pending original on conflict, and fences stale paste before writing. Simulator Build685 verified secure paste and retained-attempt recovery. The DEV Expo configuration emits the expected Associated Domains entitlement. The existing on-device build and three local Apple profiles do not authorize it. iPad Build687 opened the hosted page in Safari and the paste entry in OTR Mobile. An existing synthetic Organizer issued and closed one link through the simulator. Independent Shared DEV readback verified both receipts and the same link inactive, with no other link or member change. The client keeps management controls busy while a newly created or replaced link is being presented. A development profile for the same App ID with Associated Domains, verified Android App Link, physical QR scanning and two-account installed acceptance remain open. See [PR #42](https://github.com/xoery83/OTR-mobile/pull/42).

- **Legacy Trip Core reads.** An authorized Trip can appear in discovery while People and Capabilities both lack Core read state. The one-time candidate scans all eligible legacy Trips and rechecks a read-only plan under Trip locks. It preserves existing epochs, receipts, lifecycle and access. Isolated PostgreSQL and independent review passed. Source review and environment execution are separate. Root2 owns live catalog qualification, exact plan approval and independent endpoint readback. [Maintenance runbook](ops/legacy-trip-core-read-state-20261130/RUNBOOK.md).

- **R08 confirmed access loss.** Normal local and discovery Trip views use the existing account-scoped Core denial. A confirmed loss refreshes My Trips and the affected Trip while keeping raw retained rows. A missing discovery entry alone provides no denial. My Trips also checks the same persisted, account-scoped denial before showing retained list rows after a failed local read. Confirmed revoked rows disappear without dropping other eligible cached trips. A confirmed local denial also retires the open Trip detail, header and cached editors for that Trip and Account generation. The existing P1–P6 detail editor handoff stays subscribed while its source is blurred and is invalidated using the same persisted denial. SQLite reopen, same-Trip other-account coverage, local list failure and scoped sync notification passed. The original dual-account receipt and Native revoked cold readback are recorded in the 3 December validation above.
- **Remote MCP interoperability.** Local source accepts issuer-registered clients on the persistent DEV path when the prior per-client configuration pair is omitted. The browser uses the issuer-validated callback. Consent and operation approvals use the actual client, account and session, with the existing policy and Trip permissions. Browser bundle, MCP module, consent adapter, and config must be updated together. The issuer must advertise registration before testing a new client. Main integration, Shared DEV configuration and deployment, and both live client flows remain open.
- **MCP R11/BETA15.** Main `1b5a8aa2` distinguishes issuer and JWKS outages (503) from credential or grant rejection on the configured MCP and Consent routes. Configured Host, Consent POST, independent review, Node 24 builds and full MCP typing (`e8ff7d1d`) passed. The authorized 30 November Shared DEV R1 software switch was rolled back independently after the single Guide returned `McpServerError`. The original module, health and Writer release were confirmed. Consumer recovery and exact request correlation remain unverified. The existing HTTP event now distinguishes fixed MCP/OAuth routes and bounded methods, with dynamic approval IDs redacted and the original request ID unchanged. The authorized dual-bind retry passed the same-image smoke and briefly ran with both assets. The single existing Primary Guide returned `OTR_CONSENT_REQUIRED`. No fresh OAuth or approval occurred. Independent readback at 10:25:58 NZDT confirmed the original CID and both original assets, inactive rollback timer, released Writer and no success seal. The connector returned no shared request ID, so exact Guide correlation and functional acceptance remain open. See [handoff](ops/mcp-r11-beta15-20261129/HANDOFF.md).
- **R10/N25 CLOSED / FORMAL PASS 4/4 (BETA05).** The accepted Build634 iPad run completed reorder and single-leg removal. Independent readback confirmed the original four flights and nine receipts, plus two APPLIED receipts. The same private Journey contains QA9623 → QA9622, with QA9624 readable as a standalone flight. Journey writes were closed and authorized reads and iPad process cold recovery passed. The existing Beta Continuous Delivery Queue holds the independent readback and prior window evidence. Only the unified Beta smoke check remains.
- **R13–R15.** Normal document and expense relationship entry points are on Main. R15 is **FORMAL PASS**. Build634 accepted the original LINK, Build640 confirmed both detail routes after cold launch, and Build641 reconciled the original LINK and accepted the single authorized UNLINK `c572daf9-8f1d-428c-8efe-baf003b93b3b`. Independent Shared DEV readback confirmed the same Expense and Item business data, the original LINK receipt, and absence of the target edge. After the original service was restored, separate iPad cold starts verified both details stayed readable without the relationship. SQLite 83 retained both APPLIED receipts with no outstanding queue. The Beta Continuous Delivery Queue references both readbacks. R13 Rename and R14 single unlink still require a qualified document session and readable original.
- **Native priorities.** R05 includes the v2 publisher and local recovery in Main. Normal login now uses the existing Guest freeze, original v2 publication receipt, and Capture/Core recovery before the Account transition. Attempted Source/Task entries require owning receipt and coverage before that partition can publish. R03/R07/R08 already include ordinary Add Traveler v2, directed Claim and recipient access-loss read consumption. The normal People sheet now consumes the current Owner and target binding through the existing authenticated People read. Appoint, demote and remove use the original attempt store. Removal has its own authority and confirmation. A stale Person-to-Account binding is rejected before POST. The initial directed Claim now checks the original invitation, recipient, Person, source fingerprint and expiry under the existing Trip lock. Normal directed invitation issuance uses the same transaction and database expiry, with the existing manager and recipient eligibility. The standing policy now covers that directed submission and its existing Owner decisions and recipient consent without the finite QA Account, Trip or time scope. Member binding retains its resolver, CAS, active invitation and receipt checks. Provisional access retains its separate policy. Formal A/B verification and a qualified DEV installation remain open. R22/R23 AI Form P2–P5 and mixed Import are on Main; use the existing Task, Review and Save surfaces and verify the current runtime and device build before treating their formal acceptance as complete.
- **Ordinary P2 edit.** An accepted, editable sparse flight can send the existing field patch from its normal Details editor regardless of historical creation source. The owning worker keeps the current Item CAS and original Operation. Unedited endpoint facts retain their stored precision and evidence. Ordinary participant changes also reuse the accepted Item and its existing CAS without a historical CREATE receipt. Legacy full creates, revoked access and service/Booking protections retain their original rules. Source integration and isolated PostgreSQL passed. Formal DEV function rollout and a normal installed-client edit remain open.
- **R22/R23 delayed mixed-material submission.** The first Import Task now starts its execution budget when ready to run, even if the retained intake is older. Existing Task deadlines and original material retention are preserved. See the [isolated Import handoff](ops/lane-c-s14-r22-r23-20261125/DELIVERY_TASK_04.md).
- **R22 manual itinerary.** Hosted Day insertion and Trip Quick Add pass the original multi-draft option for ordinary Account Stay, Rental and Transport even when AI Form is off. Guest keeps its local-only editor. Removed the retired hosted-itinerary flag and its unreachable modal. The shared host and original authorization and save paths remain. Source and local regression passed. Physical save, retry and return remain pending. P1–P6 Details also use the same hosted editor exclusively, with the original access checks, save callbacks, and Flight Journey retarget. The obsolete inline fallback and constant have been removed.
- **R05 Native login.** Empty Guest Session installation checks the complete scoped Import intent directory before and within the existing Account transition. The frozen preparer builds the supported inert Capture and Trip/Person/P1 partition from the actual SQLite migration registry and original bytes. The same startup/login scan recognizes legacy and v2 checkpoints. The normal Account screen can continue an exact original v2 publication through Session preparation. It reads the original status and receipt, verifies the Guest source through a private query-only SQLite copy, restores the original Capture data, reads accepted Trip/Person/P1 through Core, and locally requalifies before installing the Session. An unresolved or mismatched original request preserves the Guest hold and does not replay publication. The v2 backend uses the existing cancellation endpoint, adoption transaction lock, and original CANCELLED receipt. A saved v2 cancel request now reconciles in the normal Account screen, reads original status/receipt once per attempt, and releases the Guest hold only after the original provisional credential is revoked and cancellation finalized. Current-schema Guest first publish uses the existing Account panel and normal v2 grant, stage and original publication receipt. Already-open or uncertain attempts reuse the original binding. A provably never-dispatched preparation can close locally, while a missing receipt after dispatch holds the original. Saved Trip and P1 CREATE drafts retain their original bytes and IDs and can be resumed in the target account’s normal editors. An account with only an unsaved Trip draft can use the same v2 publication without creating a Trip. Normal login also restores Capture composer drafts and original attachment bytes after the original publication receipt and the target Core readback. The frozen source digest covers the full Capture draft and originals directories. An unassigned composer-only workspace with no shared data or previous dispatch restores through the same normal local sign-in and Session install, without a cloud grant. An interrupted file copy resumes the same target and keeps the original draft readable. Trip and P1 EDIT drafts open from normal settings and Details against the current editable baseline. P1 consumes the original authenticated receipt’s Person mappings offline. The R05 runtime candidate mounts ordinary v2 and original v1/v2 receipt recovery by default on sustained v3. Old mount flags are parsed for compatibility. A retained finite QA configuration keeps its original scope and expiry behavior. PostgreSQL policy controls ordinary publication. Hosted acceptance remains pending. The server validates the submitted partition and supported SQLite format, while the device checks its own complete inventory. The existing Trip Create function rejects a concurrent adoption ID collision. Source/Task attempts still require original-Actor receipt coverage, and formal DEV acceptance remains open. If the original recovery check is unavailable on Account open, the existing status action retries that check in place. An old Account generation cannot publish failures into the current view, and retry does not start a new sign-in.
- **BETA06 physical iPhone.** Existing signed Build642 was installed alongside the original app. A USB-controlled cold restart in airplane mode with Wi-Fi disabled showed the same two retained QA summaries in My Trips. This confirms offline startup and cache display. iPhone edit, reconnection receipt and membership change remain unverified.
- **Documents filters.** `27aa9343` keeps the format chips in one horizontally scrolling row. On iPhone Build644, the Owner confirmed the rail reaches Private without changing sections and a gesture outside the rail still pages. The existing document actions and selection remain available.
- **Documents Trip selector.** iPhone Build647 screenshots confirmed the same hosted sheet position as Ledger. The follow-up shares Ledger's search, group headings and status treatment. Documents groups its own authorized Trips using existing dates, keeps undated Trips selectable, and retains its existing selection and close behavior.
- **Documents originals.** File Information shares one compact summary with document details. Available standalone attachments without an in-app preview, including GPX, open directly through the operating-system chooser. Open Original in Documents uses the verified original filename and bytes. Core relationship details, existing rename and original permissions, and Import batch preview retain their owning paths. iPhone Build650 verified the simplified sheet and direct GPX handoff to iOS.
- **Day Feed return.** The in-place Day view uses its own right swipe to show the same Trip Home. The iOS stack gesture resumes on Home, where My Trips is the real previous screen.
- **Trip Home People.** The row and roster count their scoped visible travelers, including the current traveler when unnamed. Trip Home shows up to five overlapping avatars with the current traveler first. The total appears after People only when an overflow badge is shown. Provider profile photos are not part of the Trip roster.
- **Trip Edit destinations.** Trip Home and My Trips read the authorized local pending edit and its retained receipt through the existing SQLite projection. Background sync keeps the original operation. Local tests cover a cold reopen, stale discovery refresh, conflict and access loss.
- **Spending and Quick Add layout.** Ledger Spending reserves the shared floating navigation inset at the end of its scroll view. Recent Expenses stays capped at 12 and only shows View more when another row exists. Quick Add uses the same page inset and card spacing in its hosted and fallback presentations. A larger gap separates Import from the four actions; their short hints stay on one line in the two-column grid.
- **AI Connections and Start a Trip.** The Capture shortcut and Settings offer an Open ChatGPT action with a selectable read-only prompt, plus ChatGPT Plugins and Claude Connectors links for managing existing connections. The Capture shortcut preserves the draft and returns to the composer. The placeholder connection status and disabled button were removed. The ChatGPT button shows that adding an account uses the web plugin’s Connected accounts page. For a valid managed OAuth session awaiting current OTR consent, a failed tool call now returns an actionable link to the existing first-party review instead of hiding it in protocol error details. Deployment and the real mobile consumer flow remain open. OTR retains OAuth authorization and session-bound consent evidence. A first-party Native Reader for the current platform connection remains open. Start a Trip opens directly on Import Travel Plans and Create Trip Manually.
- **R22 form cleanup.** Removed nonfunctional Scan actions from the Flight, Rental and Transport forms. The existing Stay source picker, manual inputs, Flight lookup and authorized AI Form paths remain available through their owning routes. 36 targeted form tests and independent review passed.
- **Import acceptance.** HTTP/SQLite checks cover delayed upload, original Task recovery and expired Task retention with no new Attempt or Provider call. The hosted and legacy Review routes both use the existing exception review screen. The unused first-generation Review component has been removed. The older mixed PostgreSQL suite was skipped and remains optional. Since the increment reuses the existing SQL and receipt contracts, verify the remaining mixed and TYPE_SCOPED business assertions through [normal unified Shared DEV](ops/lane-c-s14-r22-r23-20261125/R22_R23_NORMAL_SHARED_DEV_CLOSURE_20261130.md).
- The Beta Continuous Delivery Queue `CURRENT STATUS` controls scheduling. Historical results below describe their own checkpoint. Beta/TestFlight **NO GO**.

## R23 Import receipt recovery · 30 November 2026 NZDT

- Trip Documents resolve an inbox Batch assigned after intake through the existing read-only Capture assignment check. The Batch and Results views both verify the original Account, Trip, and material binding. The original BETA09 execution returned `REVIEW_READY` for its original Task through the formal GET on Shared DEV. Opening its App Results view after cold launch is still pending.
- After an ambiguous V3 Analyze submission response, the client checks the original Import Batch once through the existing execution read. A confirmed task resumes in place. If the read cannot confirm a task, the original error is preserved. The client sends no additional Analyze. Independent review and 124 targeted tests passed. Normal iPad and Shared DEV acceptance remains open.
- The owning Import capability transport recognizes an older router's explicit missing-endpoint response. A private or unclassified capability denial remains an error and cannot start or recover through the legacy path. No runtime policy or server route changes are required.

## Search final entry and Journey entry · iPad Build629 · 29 November 2026 NZDT

- Search commit `812df1c4e1bc83fbde26ef468786d92993e8dbbb` is on Main. P1–P6 Search results open the owning Details routes by Trip and Item identity. Search no longer requires a day projection, clock or time zone to navigate. The existing scope, authorization, access-loss, query, category and return offset remain.
- iPad verified no-zone P3 stay 17:00, no-zone timed P6 activity 08:30, named-zone P2 and Trip search date-only P6. The query and category returned correctly. The device list was too short for a nonzero offset; regression tests cover exact offset. 158 targeted tests, whole-app TypeScript, lint, UI Guard and independent source review passed. An additional P1 component suite could not load Expo ImportMetaRegistry in Node; its owning reader suite passed.
- Build627 had the DEV cloud sync compile setting disabled. Build628 restored normal DEV and reconfirmed the affected Search results. Build629 additionally restores the ordinary hosted P2 entry to the existing Journey capability, independent of the AI switch or legacy multiple-editor hint, at verified GitHub Main `72fa839b62588afec4f912806f6aadbfacd00944`. 83 targeted tests, types, lint, UI Guard and independent review passed. On the existing iPad target, the normal Trip Quick Add form showed the Journey-specific action, added a second transient row, opened its date control and discarded the test draft with zero Saves. Build629 uses the same QA Bundle and SQLite83, with the original Session, two Trips, seven Items, original operation digest, four COMPLETED and one APPLIED Core intent. No Pending/UNKNOWN, asset jobs or Import Batches. The target certificate remains rev2/access1/Journey1 with zero target P2/Journey.
- R10 restart package `R10-N25-IPAD-20261129-02` is sealed (manifest SHA256 `bbf81d2ce047e1cef0b0a42c67945487953161abddf93a38c3fd6fcf80fd4cc4`). Owner approval and partial formal results are recorded above. Build629 ZIP SHA256 `2710b32212e84fadc5c17235ea193c33bd52c04e84c910266d4d5c7872b48b5a`. Beta/TestFlight NO GO.

## Phase 02 Follow-up · iPad Build626 · 29 November 2026 NZDT

- After Root2 confirmed the R10 timer closed and released Build624, installed signed Build625 in place. P6 Search `cbfffb1f` passed on iPad in global and Trip scopes. The accepted date-only Fern activity opens its existing Details without adding a time zone and returns to the original query/category. Named-zone P2 NZ1030 also opened and returned. The untouched Search path for no-zone P3 and timed P6 still reports unavailable. The device result set was too short to verify nonzero offset.
- People `2d9dacb4` keeps the existing local roster attached to its owning Trip screen when the hosted Sheet changes the global route. Build624 reproduced unavailable while the exact device SQLite query returned the current actor. Build626 showed the cached current actor from Home and Day and closed back to the original Day. No new Reader or Person write prerequisite. The separate authorized Hosted roster response for this account/Trip was not independently verified.
- Final signed Build626 `com.xoery.otrmobile.ipadqa.account64`, GitHub Main `2d9dacb44551c9d40e0e21e4cfcd687f53cabfc0`. Original Session, SQLite83, operation identity and attempt digest, four COMPLETED plus one APPLIED Core intent, seven accepted items and two Trip certificates preserved. Zero Pending/UNKNOWN and zero original Import Batches before and after. 65 People-related tests, whole-app TypeScript, scoped lint, UI Guard and independent source review passed. Beta/TestFlight NO GO.

## Physical Acceptance Phase 02 · 29 November 2026 NZDT

- iPad Account QA stays on Build624 for R10. Verified My Trips, Trip Home, More and Day navigation, global and Trip-scoped search results, and all six existing Item edit forms through cancel. The People route opens, but its roster returns unavailable. The device sample was too short to verify nonzero Search scroll restoration.
- Read the existing NZD 1.00 expense and settlement overview. The NZD → EUR preview returned one affected expense and available historical rates. Returned to the same NZD Ledger. Document directory and PDF filter return passed. No eligible originals or linked expenses were available for bidirectional acceptance on this device.
- With Wi-Fi disconnected, cold start kept the original Session and accepted Trips. P6 edit accepted temporary input, child date/time back retained the parent fields, and discarding the temporary edit restored the original details. Wi-Fi was restored. Final SQLite 83 readback showed four COMPLETED operations, one APPLIED Core intent, no other Core intents, no ledger asset work, zero Import Batches and seven accepted Items.
- Search regression reproduced for an accepted date-only activity without a clock or zone. Local candidate `cbfffb1f` routes that activity to the existing owning P6 Details without assigning a clock or zone. Scoped 38 tests, whole-app TypeScript, UI Guard, lint and independent source review passed. Signed candidate Build625 is pending device retest. It is held outside Main and the fixed R10 iPad build.

## Physical Acceptance Phase 01 and R10 qualification · 29 November 2026 NZDT

- Source integration composes Journey, Guest Adoption local recovery, Expense relations, Document Rename, Organizer, and Auth Membership. Runtime gates, prior Operations and authorized readback remain. This is source integration. Each protected DEV path still requires its owning acceptance.
- Ordinary Add Traveler reuses the two existing entry points, repository, SELECT and Worker. An authorized People response can advertise Person v2 without changing existing clients. Current Account/Trip/Person and accepted epoch/access revision are bound to the original request. Old v1 queue entries and provisional parent dependencies retain their formats. The formal existing-Trip Person port remains default closed.
- An accepted Journey-capable Trip no longer needs a local Trip CREATE or a local leg receipt for a cold read. New edits still pass normal Core role/Item checks, current service capability, full CAS and original receipt recovery. Offline provisional Trip ordering, sparse-flight eligibility and Hosted guard/scope remain.
- iPad baseline identified as isolated Account QA Build546, SQLite83, four completed Operation rows and no Pending/UNKNOWN in the pre-upgrade snapshot. See the [Journey handoff](ops/r10-journey-20261129/HANDOFF.md) for the formal acceptance boundary. Beta/TestFlight **NO GO**.

## Ordinary edit authority and offline cloud Trip editing · 29 November 2026 NZDT

- P1/P3–P6 normal edit recognizes valid accepted creation history of any supported source. Clean devices use their authorized accepted state. Existing Operation integrity checks, current Actor/Trip/Item, CAS and original recovery remain. P2 authored details still have a server-side same-device-independent but Manual-origin receipt restriction requiring Root1 contract work.
- Cloud-only metadata Edit and Save reuse the existing retained authorized server parent and confirmed v3 baseline offline. Sync keeps the original CAS/Operation and fresh readback. Older caches without a retained parent need one normal read. See the [Decision Register](trip/audits/G1_OWNER_DECISION_REGISTER.md). No C0, Hosted, Provider or release execution. Beta/TestFlight **NO GO**.

## R03 Trip Owner and Organizer — 29 November 2026 NZDT

- Isolated Owner-only grant/revoke Organizer reuses existing Membership, Member Core transaction, access generation, roster and receipt. Legacy creator and admin labels confer no management. Delegated Organizer is scoped to approved Everyone Item authority in Core; Member Revoke remains Owner-only.
- Person v2 source is current and default closed. Native and formal DEV verification plus delegated Person/Invite/Metadata and qualified ordinary Item writes remain open. [R03 handoff](ops/r03-trip-authority-20261129/HANDOFF.md). Beta/TestFlight **NO GO**.

## Legacy product restrictions · 29 November 2026 NZDT

- P5 manually created transport items can open for Edit from an accepted snapshot on another device even if that device never held the original Create journal. The existing Core field metadata must still show surviving Manual authorship from creation revision 1. Later Source/Provider renames do not qualify. Local receipt checks, access and CAS are unchanged.
- The eight-module source review and owning follow-ups are recorded in the [Decision Register](trip/audits/G1_OWNER_DECISION_REGISTER.md#legacy-product-restrictions--29-november-2026-nzdt). No C0, Hosted, Provider or release execution. Beta/TestFlight **NO GO**.

## P2 normal save on an existing Trip · 29 November 2026 NZDT

- A fresh manual flight with just a number and departure date uses one existing Sparse Create command. Entered endpoint facts continue to use the authored-details command. Recovery keeps the original operation IDs and still reads older two-command saves. Build694 measured the old two-command path at 46 and 99 seconds from local queue creation on one QA flight. The new path needs paired Shared DEV validation.
- Standalone P2 reuses normal Account Cloud Sync and the accepted Core Actor/Trip on an existing synchronized Trip. An offline provisional Trip still requires its original local CREATE. A synchronized sparse Item can open on a clean device from its accepted authored state. The Core submit path still owns Item permissions, source rules, CAS and immutable receipts.
- No new environment switch, endpoint, schema, queue, or proof. At that checkpoint Journey retained its historical client restrictions. Physical Acceptance Phase 01 supersedes that client requirement; R10/N25 DEV still needs a qualified exact Trip and server window. No C0 activation or protected writes. Beta/TestFlight **NO GO**.

## R13 Document management — 29 November 2026 NZDT

- Isolated Trip Document display-name candidate reuses normal Manual Core, queue, Receipt and Reader. Original bytes and relationships are retained. Native and formal DEV acceptance pending.
- Existing copy export remains available. Directory membership and in-app original grant/revoke are separate owning gaps. Advanced Safe Remove UI and cloud original sync remain deferred. [R13 handoff](ops/r13-document-management-20261129/HANDOFF.md). Beta/TestFlight **NO GO**.

## R05 Guest Adoption Capture Delivery Task 01 — 29 November 2026 NZDT

- Import scoped submission read/full namespace inventory now supports Auth-held Guest freeze or provisional target without changing installed Session. Original schema/fallback reused; orphan/pending variants remain visible. 12 focused tests/types/lint PASS. Auth/Native composition and attempted evidence receipts remain pending. [Port and evidence](ops/lane-c-s14-r22-r23-20261125/DELIVERY_TASK_05.md).
- Frozen Capture source verified against actual SQLite. Mixed or Pending-only intake recovers on fixed Job/Batch/Input IDs using the existing Auth v2 checkpoints. Existing drafts and originals stay in their normal stores.
- Attempted/UNKNOWN work and formal Source/Document/Item links require owning receipt and authorized readback before full R05 closure. [Capture validation and Auth, Root1 and Native V2 handoff](ops/lane-c-s14-r22-r23-20261125/DELIVERY_TASK_03.md). Beta/TestFlight **NO GO**.

## Import Delivery Task 02 — 29 November 2026 NZDT

- P2–P5 frozen AI Form composed into current Import/Native hosted source; TYPE_SCOPED P1/P6 attachments **NOT REQUIRED — Owner Product Decision**. UNIVERSAL and ordinary attachment scope retained.
- Mixed projection keeps valid fields and originals. v2 new submissions keep independent same-Booking Items; v1 preserves original grouping and operation recovery. [Handoff, test scope and remaining gates](ops/lane-c-s14-r22-r23-20261125/DELIVERY_TASK_02.md). Beta/TestFlight **NO GO**.

## R23 readback with the Provider closed · 30 November 2026 NZDT

- A pinned ordinary V3 store can serve existing authorized Batch and execution reads after restart without a Provider key or ready decoders. New or repeated intake and upload requests fail before any application write or dispatch. The SQLite/HTTP cold-read fixture reopens the exact prior result and rejects a second account, new intake and material upload. Formal Shared DEV closure remains open.

## R22/R23 Import Delivery Task 01 — 29 November 2026 NZDT

- Existing Import candidate reconciled with verified Main `1909b5448`. Isolated receipt-read failures per item, fenced grouped UNKNOWN across Results and Exception Review, and kept evidenced P3 dates through clock conflicts. Original Save and recovery paths retained.
- 278 focused tests, historical B1 receipt replay, UI guard, scoped lint and independent re-review passed. Full types are dependency-limited. [Remaining scope and Native handoff](ops/lane-c-s14-r22-r23-20261125/DELIVERY_TASK_01.md). No fresh Hosted/Provider/device execution. Beta/TestFlight **NO GO**.

## Lane C S14 / R22 / R23 — 25 November 2026 NZDT

- Short branch from46869603 repairs a reproduced stale Account-generation snapshot in mounted Flight Enrichment.49 focused tests, scoped types/lint/UI guard pass. Local mocked-provider proof only; independent source/visual review and Native integration pending.
- Single-TEXT BETA09 evidence is reused. Existing V3 mixed Intake/Materials/Review contracts checked. R22 AI Form V2 source remains frozenfbbc0157 and is absent from this Main tree; Native integration is separate.
- Proposed next workload and budget gaps are explicit in docs/ops/lane-c-s14-r22-r23-20261125/STATUS.json. No Provider/Hosted/device/Main action. Weekly subscription exhaustion stops without credits fallback.


## Auth Task04 — Organizer and Membership, 29 November 2026

Continues `833eb435f`; consumes Root1 a20 (`f1b5bdb7c`) and exact a6 invalidation
fix. Locked Auth management now uses current Membership role for invitation and
resolution eligibility. Signed issuer provenance is consistent across Claim and
read-state proof; demotion stops new management, preserves Traveler and existing
lawful invitations/receipts. Normal Member transport and the same checkpoint4 now
recover both Owner Organizer commands and member removal. Legacy Removal APIs stay
strict REVOKE. No new Reader/service/version/queue or user confirmation.

Real canonical Person trigger integration exposed a Core grant failure; a6 fixes
single state invalidation and rolls back when trigger is absent. Independent
33/33 (2 real PGlite +31 Adapter) and 36/36 client recovery PASS; final affected
87 tests PASS; full TypeScript/scoped lint PASS. See
`docs/ops/auth-task04-organizer-20261129/HANDOFF.md` for pins and overlapping runs.
Whole R03/R07/R08 PARTIAL: delegated Person v2 write/CREATE_NEW is not delivered by
Core; existing state/effect storage composition and normal Native source integration
remain open. Formal DEV needs protected/runtime/A-B qualification, not historical
window reuse. No Hosted/SQL install/formal operation/device/Main action. Stop after
handoff; Beta/TestFlight NO GO.

## Accepted Auth local baselines

Task03 `833eb435f` keeps original LINKED until own-Person readback, restores removal
originals and makes repeated self-denial idempotent. Its 183 focused tests/review
are recorded in `docs/ops/auth-task03-invite-membership-20261129/HANDOFF.md`.

Guest Task01 `fce5f1f79` and Task02 `b760596b9` remain accepted/PARTIAL, untouched
by Task04. Nonempty Capture originals/fixed IDs and raw Trip/P1/Capture drafts
recover through existing stores/checkpoints; repeated receipt reads were reduced.
No Guest source is released, no Session installed merely from local custody.
Remaining full census/freeze/pending codecs, actual Core/Capture publication and
normal Native login/target composition stay in the Task02 handoff. Do not repeat
passed recovery investigations. Capture candidate643c9c4a is an incoming unintegrated
handoff, not an Auth integration PASS. See
`docs/ops/auth-task02-guest-adoption-20261129/HANDOFF.md`.

## Bottom Sheet presentation defaults · 25 November 2026 NZDT

The owner approved removing the environment switches for all 16 ordinary Sheet
presentations already merged to Main. Full builds select the unified host by
default. Existing ownership, navigation safeguards, and internal fallbacks
remain in place. Formal P2, provider analysis, access and financial execution
retain their separate operating boundaries. The accepted P2 editor and the
nonempty Review and failed Results routes remain on the pre-Beta QA list if no
eligible environment or fixtures are available. Beta/TestFlight remains NO GO.

Build544, with zero Sheet environment switches, was tested in the original
iPhone simulator and physical iPad QA apps. Create and Close retained the same
trip list, and iPad landscape Import kept the composer controls above the real
keyboard and returned to the original list. Independent source and visual
reviews passed. TypeScript, UI Guard, scoped lint and diff check passed.
Six-module regression: 2,525 tests passed, with the same 48 failing assertions
and seven failing suites as unmodified Main. No new failures.

A follow-up repaired the existing Import layout, named-member roster and
Ledger journey-context test harnesses without changing the app. The seven
focused suites passed all 19 tests. The six-module rerun passed 2,533 tests
with 42 baseline failing assertions in three Day Feed suites and one
remaining Capture lifecycle suite startup failure. All four failures
were reproduced on the pre-activation Main baseline.

## Latest ordinary MCP closure — 21 November 2026 NZDT

Same Google normal Consent → MCP title-only Edit → original APPLIED Receipt recovery → independent PG/fresh MCP read → iPhone process-cold Details PASS. Source fixes only: consent fragment change unmounts stale UI/reloads with late-response guards; Core execution logs recognize fixed PG connect timeout strings without raw error text. Existing Source/Auth/Import/AI candidates are not merged by this change. Actual Shared DEV ec9 remains compatible/default-closed AI, unchanged by this Main source integration. Connection timeout and Transportclosed causes remain OPEN; AI/C04/Beta whole-package not declared complete. Evidence: ops/native-mcp-closure-20261121/ACCEPTANCE.json.

# Unified Beta latest — 21 November 2026 NZDT

Owner latest: do not request/reset postgres password or wait for its custodian; no long-lived high-privilege QA identity. Track environment automatic cleanup separately; inspect only existing trusted operations/expiry mechanisms, do not create an uncollectable privileged identity. Continue product revoke through formal member authority and authoritative API/Sync/MCP evidence, never ordinary404 or cleanup substitutes. Root2 close-job contract3dfed96d is prepare-only, not approved secret transfer. Native continues other acceptance. Software499404ae failed actual Hosted startup missingexpo-sqlite and was rolled back to original3e847/healthy. Minimal build-only repair04499ef8 is safely on Main: two exact Native lazy externals,33focused tests/types/lint/capturebuild/Node24 standalone loading and independent Review PASS; newbundlefde26965 awaits Root2 actual configured verification. No Queue or UI source change. Build35/sourceb4925d45 remains valid. Second Google challengeaea19ab1 failed normal Consent while still valid06:22:45–06:23:05UTC (expiry06:25:35), so expiry is NOT a proved cause of this sample; same-window confirmation stageconsent_read4100ms has no uniqueRequestID. No RW grant/Trip read/write; preserve original requests, no blind retry. Root2 is extracting bounded predicate evidence, not raw session data.

Latest continuation: Main8d0ee701 safely pushed. Claimant plain-confirm readback gap repaired atb4925d45: LINKED request now requires certified actual Pull and unique matching current Person; read-only retry without own receipt, old UNKNOWN preserved. 3s41/types/scoped lint and independent Native/Auth Review PASS. C0 Build35/sourceb4925d45/HBCeb42ea47 in-place/cold/history/People/closed Invite/Back PASS, SQLite schema_migrations81 retained; actual Hosted Join/Revoke NOT_RUN. Google OpenID read-only grant completed and independent consumer matched Google38e, but managed READ_WRITE challengecbf3 expired05:59:34Z before verification; no RW grant or business call. Do not revive it. Root2 software-only switch explicitly Owner-approved, initially stopped before cutover solely OomKillDisable null/false default normalization; original3e847 remained healthy. Root2 verifying exact semantic equivalence before reuse of stopped candidate. Root1 frozen Member-only CHECK412a91f1, install8c159240/closed inverse6d3bd917,22isolatedPG+reviewPASS; NOT_INSTALLED, needs precise Schema/EXEC/finite Gate. Combined Gate draft887e2168 still requires independent disconnect-safe close/in-flight serialization and ready runtime before requesting execution. No Provider/Production/data reset or copied Session. AI Form frozenfbbc remains next afterP0.

Current P0 continuation: normal Invite/Join UI routes, same-runtime injected storage, certified post-Claim Pull and old UNKNOWN recovery adapters locally integrated/reviewed; Build34 in-place/cold/closed-reader/Back device smoke PASS. New ordinary synthetic fixture Trip a1a6f569 / Person f7711ff6 created through Build33 normal UI; original Create/Readback/Person queue COMPLETED, Root2 independent PG readback PASS (two original Create receipts, one linked Owner and unlinked target, epoch87b0db90/rev3/access3). No Invite/Claim/Revoke executed. MCP correct installed OpenID plugin now has separately added Google QA read-only connection after explicit Owner confirmation; old Email QA connection retained. Current Codex Guide request still binds a non-Google account and requires READ_WRITE managed policy; no such additional approval or write claimed. Earlier parent error/popup NOT_CAPTURED remains an unattributed sample, not PG503. Details: ops/beta11-native-ui-20261121.

BETA11 Backend76ea5694 and reviewed Native consumer649f060c now locally integrated/default closed. Parent113 tests and types PASS. Normal UI/Hosted Join/Revoke NOT_RUN; Device Hub menu coordinate action noWindowsAvailable, no new fixture created. Reuse frozen9c5 normal UI narrowly, not old Sync/Root/raw storage. See ops/beta11-native-consumer-20261121.

AI Form V2 frozen handoff queued: `fbbc01573e91ad30eed22fc43cba5e0ccb0f6d8d` / baseline `f5ca1edb`. Git object and frozen Phase C instructions located; validation remains owning-lane reported, not Native Hosted/device PASS. Integrate at next safe pause after current P0 security/MCP, with fresh Main/Guard/SQLite81→82→83 checks. No immediate deployment, migration or Provider activation. Cursor: `docs/ops/ai-form-v2-frozen-candidate-20261121.json`.

Native is sole Beta Delivery Lead. Current reviewed source9e935108, Main fetchedf5ca1edb before this serial integration. C0 Forms QA Build34/source9e935108, art.xoery.otr, build Team3K49Z2Q5X7, SQLite81 unchanged, original Session/history retained. HBCb3cecf1ebd174236f4aeb2f1bc3a2edd25755f5fc8004a37129501ab8cdae7ea. Normal Invite/Claim UI and certified readback are integrated; actual Hosted Join/Revoke NOT_RUN and protected selectors remain closed. Phone remains Build27, currently unavailable. No independent Beta/AppAttest ZIP may overwrite unified SharedDEV App without a new coordinated build.

BETA09 minimal TEXT real journey PASS: original Batch ef88ec6e-81f9-4c85-a126-0059f3abc388 on synthetic B/Trip a0bcf637 auto-analyzed once (DeepSeek Flash508in/71out/579total; cost not independently available). Taskc5353917 PUBLISHED, no rerun. Result preview shows recognized title/date, no developer wording/manual Analyze; one Add plans to trip confirmation. CREATE85e5bda0 APPLIED receipt06491756 at16:23:07NZDT; LINKf1afcc7e APPLIED affc1fb1 at16:24:10. One Item8266b878, Nov23/no time or place/PRIVATE SELF, original162B text document preserved. Native Completed/Day/Details/process-cold PASS.

Follow-up consumer repair244d78f1 now DEVICE/CLOUD PASS: accepted Imported-own P1 may use existing MANUAL Edit after exact original APPLIED proof; Core independent Review confirms no new authority. Same Item SET_ITEM_TEXT87faedd3 APPLIED497a6cd7 at16:49:35NZDT, r2→r3, title Edit1, original Source/Create/Document/Link unchanged. Cancel→Discard retains saved value and adds no operation. Process-cold Day3/latest Result/Details/Edit enabled/no dot PASS. Retained local formal result fast path avoids re-opening Core Review solely to display completed results; it does not grant Save rights. 7suites181PASS/types/UIguard/lint/independentCoreNO_BLOCKER. Two unrelated P5 fixture canonical-undefined failures reproduce on original HEAD helper; recorded, not represented as passing.

Core reliability remains OPEN: old Review/Create hit15s lease503. Native now reuses scoped Review owner and completed Activity reads local formal evidence. Root1/Core90591079 combines static SET setup12→10; actual gain alone did not eliminate contention. Root2 deployed diagnostic5370d1c1 capturef6f5c302 as3e84722a/same imageb4d460f, same config/12mounts/connlimit1; rollback79ea retained. Existing timing context now correlates static action/request/holder sanitized fields, no SQL/auth/queue/timeout change;65tests/reviewPASS. Recent bounded sample11Core200/no503 is not proof of permanent resolution or precise per-batch cost/latency.

BETA08 INSTALLED_DEFAULT_CLOSED_VERIFIED at16:10:06NZDT: corrected65a8cde3 install once; original19b5 rejection/no change retained. Four owner-only functions/noGateway EXEC, two triggers/defaultfalse column, old guard metadata/Claim preserved; enabled/history/denials0. No GRANT/runtime/actual revoke; authoritative A/B acceptance still requires fixed linked fixture + precise execution scope. BETA11 exact runtime prep022d8149 exists; Native isolated composition STARTED. Auth supplied three same-a3a36651 omitted dependencies in MISSING_OWNING_SUPPLEMENT.json; default-off compilation/Review continues, no finite policy or runtime active. Auth also has separate AppAttest work. BETA14 normal Google connector callback failed without captured status; Google phone native Cloud/cold PASS retained, MCP same-account chain not yet PASS. P2 default ACL/role projection and broader Import PDF/Photo remain accurate deltas. Unique backlog docs/BETA_PRODUCT_ACCEPTANCE.md.

Resume: finish safe Main push of reviewed/device-verified repair/evidence; continue exact BETA11 runtime candidate and P0 revoke fixture/qualification while preserving UNKNOWN IDs, then same-Google MCP chain. No Provider rerun, Production, data resets/copies, new Schema/GRANT or private Realtime activation without precise approval. Latest actual receipts: ops/prebeta-user-journey-20261121/BETA09_AUTOMATIC_ANALYZE_AND_RESULTS.json and Root2 native-prebeta-receipt-20261121 artifacts. Historical baseline below is retained for reference, not current deployment authority.

# Root1 BETA08 fresh Member Access install candidate — 21 November 2026

Existing Core Member Access v2 port remains unchanged. Root2 confirmed NOT_INSTALLED / NO_EXECUTION_AUTH at02:33:58Z. Offline renderer now pins current actor e25bc2c9/write a9deadb2/read-state1f1a14bd as one full profile, preserves original bytes and e2b8 Claim helper, retains no-history-only inverse protections. Three offline checks +30 isolated PG checks with exact existing Auth fence844f7438 PASS; independent Review NO_BLOCKER. No Main/Hosted/install/activation/Provider actions. Reviewable package: `docs/ops/core-member-access-refresh-20261121/EXECUTION_BOUNDARY.md` and MANIFEST.json. Native must supply exact Synthetic A/B target/operation/reference/time tuple for Owner authorization; Root2 owns any later protected installation and independent readback. Compatible denial/receipt readers remain after write closure; accepted denial protection never reverses.

# Unified Beta delivery — 21 November 2026 NZDT

Native is the sole Beta Delivery Lead. Ordinary approved fixes may merge/push Main after checks and actual journey verification. Protected authority/financial contracts and publication retain existing gates. Unique backlog: `docs/BETA_PRODUCT_ACCEPTANCE.md`.

## Current source and runtime

- Branch `codex/native-unified-prebeta-20261121`, Current Main `31e20eefa701f33c43498e03ebaa35f7caa94df8` (includes Owner-final Main2f4c123e) contains Native2c32f931 plus MCP ordinary-account/revocation candidate. It is merged here with later Native device/handoff evidence; only documents conflict and are reconciled, no product code rollback. Preserve other Agent work and re-fetch before serial integration.
- Forms QA C0 `C0C23E00-5016-4289-B806-92C5484BD5BA`, Bundle `art.xoery.otr`, Team `3K49Z2Q5X7`: Build27/source31e20eef installed in place. Existing approved formal P2 consumer opt-in enabled in this build; no Backend authority changed. SQLite81, original Session/history retained. Phone also updated in place to Build27 with the exact same JS bundle; normal Google login returned to My Trips. Original data retained, final Google synthetic workflow/cold recovery pending. Coordinate input is blocked by the CUA noWindowsAvailable defect; no UIKit AX controls exposed for physical Device Hub view.
- Shared DEV `https://api-dev.xoery.art`, Managed Supabase `tuqigdxrvrerfewsxqgm`. Latest Root2 handoff: same API service `otr-dev-backend`, container43715f/imageb4d460f, source4388a2d6, mounted assetab7adb30; verified by Root2 at00:46:56Z. It inherits standing MCP Layer1 ON/approval/ConsentTTL3600 and Core connlimit1 from its direct predecessor. These are Root2-reported current facts, not Native independently re-sampled configuration. Olderc89a/2f25/93fd2892 with OFF/TTL600 is a retained preactivation baseline, not current. Do not restore it. Existing handoff: `mcp-final-stabilization-20261121/shared-dev-account-activation/native-main-825907f3/SHARED_DEV_RELEASE_EVIDENCE.md` under Root2 artifacts. Native made no SQL/role/authority changes.
- The preactivation rollback normal Backend restoration mapped only the exact known22-command profile to the existing13-command Manual/Docs capabilities; nine lifecycle/link commands were off in that preactivation configuration; do not confuse it with current standingLayer1 ON. Root1 confirmed existing approved capability restoration. Independent review and tests passed.

## Actual current journey results

Synthetic B Account1f3d7935…68c1; Tripa0bcf637-4d71-4d8b-ba17-a998d8917fe0 Native Beta Journey20261121. Preserve original operations.

- Original P3 Edit5f7d0785 is COMPLETED/APPLIED, independently server verified under original Itembe50008a…; orange pending dot disappeared.
- P1 Edit75cf5737, P4 Editsbdc04905/8b54e13c, P5 Edit07ab3109, P6 Edit9c85937c, outage P3 Edit4aa434fa all COMPLETED and independently APPLIED/read back. One receipt and original Item per operation, no duplicate creates. P4 latest revision3/plateQA1121. Outage target is d1e9d2f9-3f3d-4b17-8814-7e2743dfbf20, confirmed against Native original target; Root2 provisional comparison used Harbour Hotel and is explained, not overwritten.
- Build24 process-cold start → same Trip/Day shows latest P1/P3/P5/P6 Edit1 titles, P4QA1121 and outageP3Edit1. Controlled transport-outage Create/Edit recovery is complete; this is not physical-airplane evidence.
- P2 old NZ9001 remains its original LOCAL_CORE_COMMIT. Build25 normal UI created new Sparse Itemef0bd2a9 on synthetic Tripdafcd1de, NZ9002/Nov21; Create2afa01f8 and authored8ea4049c APPLIED. Same-item Editaa280289/e6f6186d APPLIED toNZ9003/revision4; all independently read back, one Item/one Create/no duplicate. Cold Details retainsNZ9003/Nov21/Everyone/no dot. PRIVATE is explicit current member-default ACL, separate from WHOLE_GROUP participants; shared visibility not PASS. No airports/clocks/proof invented.
- P6 gutter, Local-First draft preservation, representative forms/Cancel and existing Google/Apple evidence retained. Do not repeat unrelated historical tests. Previously signed-in users cannot return to Guest.

## Ledger focus and first actual failure

Owner explicitly narrowed Ledger acceptance to Trip/Account/Member/Currency wiring. Reuse historical expense/split/settlement functional evidence; do not change financial calculations or finalize a settlement to manufacture test coverage.

- QA Harbour lunch NZD24/two12 shares is COMPLETED/SYNCEDrev1 and independently server verified, same expense, one object, correct payer and split identity. Cold UI retained.
- Legitimate empty canonical display names were rejected by response schemas; six response-only labels now allow empty and UI uses existing Traveller fallback. Build23 actual Preview/coverage UI succeeds. Raw DTO/digests/financial validation unchanged.
- Currency AccountScope repair9363055a fences old Account/Trip loads, previews, retained confirmations, requests and cache refresh.45 focused tests/full types/UI guard/scoped lint PASS; independent NO_BLOCKER. Build24 contains it.
- Actual normal UI created one empty owned QA Trip14f64824-794a-44c4-a4d8-6e6796c7bb20 (QA Currency Wiring1121). Create0462c1e3 and readback8c2ad911 COMPLETED. EditTrip→JourneyCurrency shows correct Trip/NZD; selecting USD returns permission failure. First preview00:31:59 preceded Create completion00:32:11. Explicit preview after acceptance succeeds, normal CommitUSDrevision2 independently verified (one receipt/audit, no expense/settlement); cold TripUSD and new expense draftUSD/You PASS. Original Trip remainsNZD. Pre-acceptance repair9e3f66d2 is now integrated/Main and Build25:28tests/types/UIguard/lint/independentNO_BLOCKER, actual pending hint and subsequent normal preview/cancel PASS. Pending-selection no-POST exact race is deterministic evidence; device selection occurred after acceptance. No authorization weakening.

## Remaining Beta work and safety

1. Ledger normal settings server/cold/draft wiring and original Trip isolation PASS; native Expense Cancel is not AX-accessible, no UI Cancel PASS claimed. Preserve repaired timing behavior.
2. New formal P2 minimal Create/Edit/cold PASS. Trip Home quick-setup extra canPlan gate fixed2c32f931:44tests/types/UIguard/lint/independentReview, Build26 dates/destination both open original Editor and Cancel without changes. Record PRIVATE-vs-Participants UX default gap without silently sharing existing Items. No Qualified/Booking/Ticket or Provider expansion.
3. Import local TEXT custody/reopen/cold PASS. Root2 current qualification says ordinary V3 TEXT Intake/processing can qualify via no-Task capability GET; no old exact Gate required for that existing path. Legacy P1 publication lacks its old reader undermodeV3, but further Native/Core review found existing independent V3 IMPORT owning chain; do not build a cross-generation bridge or mislabel allV3Save blocked. Root1 confirmed existingV3 admission/queue/guard. Native local-first public flag is unset inBuild26, so next unified profile must selectV3 and qualify actualB/Trip normalIMPORT+Docs before paid execution. Exact requestNATIVE-BETA-IMPORT-P1-READER-20261121 retained as investigation history, not a new Port request. No Analyze/Task/Provider initiated this round; do not spend before save path is ready.
4. Hosted authoritative access-loss qualification remains BLOCKED; ordinary404 is not revocation proof. Client consumer exists; Member Removal UI deferred. No complete collaborative-security PASS until formal boundary validated.
5. Verified ordinary fixes → safe serial Main integration/Push → final unified physical update and affected smoke. Formal TestFlight/App Store remains Owner-approved.

Do not copy/reset SQLite, Session or Keychain; no Production or real Nelson changes. No expired Source/Provider windows. Private Realtime and paid Enrichment remain closed. Own DerivedData only; no concurrent heavy builds.

Evidence: `docs/ops/prebeta-user-journey-20261121/BUILD24_RECOVERY_AND_CURRENCY_WIRING.json`, `CURRENCY_ACCOUNT_SCOPE_REVIEW.json`, `CORE_AND_LABEL_COMPATIBILITY.json`, `CAPABILITY_PROFILE_RESTORE.json`; Root2 original independent readbacks under its native-prebeta-receipt-20261121 directory. Keep code, deployment, server verification and device acceptance distinct.

MCP final handoff received: Owner-final MCP candidatea397a88b was merged withNative2c32f931 and safely pushed asMain2f4c123e by MC; this supersedes the earlier candidate hold. Unique backlog now includes BETA14 ordinary-account/physical acceptance, BETA15 Consent lease15001ms/7071ms occasional503, BETA16 Apple Web OAuth secret TODO (NativeApplePASS separate). Preserve Primary Email QA and original unknown operations. Do not revert current4388a Hosted configuration.

Latest BETA15: Root2 deployed diagnostic-only bundle14d2c21b/container5b23daf8 on unchanged imageb4d460f; previous43715f retained. First read-only MCP sample returned CONSENT_REQUIRED; independent readback found approval expired before request. Its41.455s total is NOT attributed to PG/queue. No further sample or business call before normal authorization. Provider cost guard remains unverified/off for ordinaryV3; unified Build27 keeps local-first Import flag false, no paid processing performed. See BUILD27_UNIFIED_DEVICE_HANDOFF.json and BETA15_DIAGNOSTIC_ARTIFACT.json.

Build27 Google actual normal UI: Owner restored Device Hub coordinate control; created dedicated synthetic Tripfb3e6c7f and P1efded495 onNov21/no clocks/location. Root2 independent read-only verification confirms unique objects and Create3ea33876 APPLIED/receiptc748f55d/revision1, correctGooglecreator/owner/GROUP/WHOLE_GROUP; Native Day Feed pending dot disappeared. No existing personal Trip touched. Cold process recovery still pending: App Switcher drag did not terminate, CoreDevice initialization timed out. MCP connector remains separate expired EmailQA consent; native Google login is not MCP authorization.

Build27 Google cold recovery CLOSED at15:24NZDT: Owner terminated/reopened app through App Switcher; Native Device Hub read MyTrips→same dedicated Trip→one P1→Details Nov21/Everyone/no pending dot/Edit available, no login prompt. Combines previous formal APPLIED and independent readback; no new create/replay or data copy. This closes native Google normal Create/server/cold slice, not MCP connector consent or paidProvider/Trip revoke qualification.

Owner Beta priority update recorded in BETA_PRODUCT_ACCEPTANCE.md (9d711ea6). P0BETA08 actualHosted NOT_INSTALLED/NO_EXECUTION_AUTH: dedicated4functions/2triggers/defaultfalsecolumn absent; oldguardhashes drifted. Core prepares fresh existingPort package+review, no install. BETA11 existingfunctions installed but policyoff/noHTTPcomposition; Auth preparing minimal defaultclosed handoff. BETA14 Owner allowed normal Google credential-slot switch, first normal connection returned cannot-confirm + consumer callback-finish error; no Google/Consent UI, no confirmed switch, no blindretry. No uniquely attributable Hosted event in02:34:30–02:37:30Z.
FormsQA only Build28 V3-enable candidate source9d711ea6/product31e20eef started in place,93 scoped checks/Xcode/signature PASS, originalSession/history retained. Phone remains27. Opened new emptyImport draft only; MagicInput notAXeditable and coordinate tool noWindowsAvailable despite Raise. ZeroBatchSubmit/Analyze/Provider. See BETA28_IMPORT_V3_READINESS.json; notHostedImportPASS.

BETA09 realSubmit15:46:36 created originalbatch ef88ec6e-81f9-4c85-a126-0059f3abc388 underB1f3/Tripa0bc; retainedIntent verified(confirmBeforeSavetrue/confirmedfalse). Root2 originalIDreadback zeroIntake/Task/Wake/Provider. Rootcause: ordinary emptyexecution GET returnsNEEDS_ACTION but retainedSubmit autoeffect only admittedWAITING_INPUT. Minimal client patch addsNEEDS_ACTION and removesV3manualAnalyze perOwner; preservesReview/Confirm/Save and onlyGETrecovery forunknown/unavailable.78focusedtests/UIguard/lint PASS, independentNO_BLOCKER; device originalbatch retry still pending, no replacementIDs.


## TestFlight Beta account deletion candidate

Manage Account opens the request and status screen. Email OTP verifies the
same Account at its existing verified login address without changing the
active session or allowing a new registration. Accounts without that login
method or with phone login are not covered by this candidate. Backend and the
dormant actor-scoped SQL expose one durable receipt. Isolated HTTP/SQL tests
cover the private scope, freshness, recovery and synthetic manual completion.
The live port, shared-data rehearsal, Apple token revoke path and verified
completion delivery remain open. See the
[operator packet](ops/testflight-account-deletion-operations.md).

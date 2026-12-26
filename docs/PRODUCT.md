# OTR Mobile 2.0 Product Scope

## Shared DEV AI availability

Approved AI features are continuously available by default to ordinary
registered Shared DEV users through the existing feature, Trip, role and
object permissions. This includes Universal Import, P2–P5 Form Assist, Find
a flight and their approved text, photo and PDF inputs. Existing Guest
permissions apply. An administrative session is needed for protected
configuration changes. A configured service continues independently of
that session. QA identities, test windows and per-call approval are not
ordinary eligibility. Preserve metering, budget and rate limits, original
operation recovery, and emergency shutdown. Production is outside this
decision.

## AI Connections access management

The Account holder can revoke Trip.XO access for one connected AI provider
from the shared AI Connections panel in Settings or Import. Selecting the
provider row still opens its existing connection or chat destination. The
revoke action asks for confirmation and affects only the current Trip.XO
Account and selected provider. The user can connect again through the normal
authorization flow.

## Beta account deletion

The initial Beta account deletion candidate uses a fresh Email OTP to verify
the same Account in Manage Account. It is limited to Accounts with an existing
verified, deliverable primary address and no phone login. For Accounts without
a separate Email login, an existing verified Apple or Google identity must
match that address. A private
server receipt gives the existing request reference, status and expected
completion date. The operator fulfils the request and sends confirmation.
Shared Trip content and financial records use the applicable ownership and
retention rules. External TestFlight review requires an independently verified
deletion, including Sign in with Apple.

## Phase A Manual Create

P2 Flight, P3 Stay, P4 Rental and P5 Transport support multiple same-type items in
one manual form session. Each item retains its own identity and ordinary save result.
A user can explicitly group P2 flights in a persistent ordered Flight Journey. The
group is separate from each flight and from a commercial Booking.

A signed-in user with permission can create a flight or edit a permitted flight
in an existing synchronized Trip on any device. An offline Trip still submits
its original Trip creation before submitting its dependent flight items.

## Delete Trip · OD01 Beta

A Guest can delete their own local Trip while offline. An Account Owner can
delete their own Trip, including a shared Trip, after confirming the effect
on all members. Deletion removes the Trip from ordinary views. It preserves
the original operation, required financial history and original files.
Deleted Guest content stays outside Account adoption. Other Trip roles
cannot delete the Trip.

## Directed Account invitations

An authorized issuer who selects a registered Account and its exact Trip Person
approves that pairing when issuing a new eligible directed invitation. Only the
specified Account can consent to the pairing and join through that invitation.
People and Members show the accepted membership. Updates shows a joined result.
Historic directed invitations, unbound Person-directed invitations and ordinary
Trip links and QR continue through the existing Claim review contract.

A linked member can view and edit their own name for that Trip. The
organizer-assigned Trip name remains visible until the member changes it.
For active members already joined to the same Trip, use the Account Profile
display name by default when the Trip name is blank. Use the Trip role or
generic traveller label when both are absent. This display-name fallback is
limited to the joined roster. Pending invitations, public previews, applicant
views and directory discovery retain their existing visibility. Contact
details, legal names and other private Profile fields remain Account-private.

## Stable Trip invitation links

The Trip invitation link is a stable way to request organizer approval. An
authorized manager can open, close, or reset it. An open invitation remains
available until seven days after the Trip ends. A Trip without an end date
stays open until a manager closes it. Resetting or reopening creates a new link
and invalidates its predecessor.

A device that already has an authorized, still-valid invitation can show the
QR code, copy its link, share the rendered PNG, or save it to iOS Photos
while offline. Save requests add-only Photos access and confirms only a
successful Photos write. The device uses
the last known sharing state and stops sharing a link known to have expired
or been revoked. The server verifies each membership request and the existing
reviewer still decides who joins.

## Day Feed entry and reading position V1.3

Full itinerary starts at the Trip introduction. Explicit dates including day one
open their Day Header. All entries share one reading position per account and Trip.
Within a visit keep the current row and Focus. On a new visit, Active starts at
today, while planning and past trips resume at a date header or the introduction.
The Active date control can omit the year and has a separate Today button only
when today is offscreen. Other phases keep years and have no Today action.
Day Feed Quick Add suggests the date of the first visible Day Header at the
moment it opens. When no Day Header is visible, use the existing reading date.

## Overlapping stays in the Day Feed

A person can have several stays on one night. Show each visible applicable
stay once on its intermediate days, after the scheduled activities, even
when another stay checks in. Keep each item's own check-in and checkout.
The single Tonight shortcut still requires a unique applicable stay.
Display the saved itinerary title, preserving the separate property name
for place lookup. Title text never changes status, attendance or payment.

## Authorized DayHeader presentation (2026-10-27)

Owner approved four tap-to-cycle DayHeader styles with one device-local preference
per Trip, including Guest/offline use. This changes presentation only. A retains
the existing format; B/C/D use exact date/day fallbacks when the authorized Reader
cannot prove a shared city/region destination. DayHeader, Today's Journey and
Journey Recap prefer an accepted country and locality or region on each
whole-group stay or activity. If incomplete, use the same item's structured
authored country and locality or region together. Exclude unconfirmed provider
drafts even in authored fields. Never mix sources, infer
places from free text or use private or subgroup places. No inferred travel or
new Reader authority is introduced. See `ops/native-day-fidelity-20261025/DAY_HEADER_STYLES_20261027.md`.

## Positioning

OTR Mobile 2.0 is a Group Travel Operations App. It helps a travel group answer practical, repeated questions during a real trip:

- Where are we going today?
- What is the next stop?
- How do we open navigation quickly?
- Where are the tickets, PDFs, QR codes, and confirmations?
- Who paid, who participated, and how do we settle fairly?
- How does the group keep working when the network is weak or unavailable?

It is not a travel social network, content creation platform, chat-first app, or Web product port.

## Target Users

Primary users are small travel groups, often families or friend groups, travelling across multiple cities with bookings, tickets, shared expenses, and unreliable connectivity.

The app must work for tired travellers in sunlight, in queues, at train stations, and with older travellers who need clear labels, large touch targets, high contrast, and minimal modal chains.

## Roles

Organizer:

- Plans and edits itinerary details.
- Adds members.
- Records and corrects expenses.
- Manages tickets and documents.
- Handles settlement and export.

Traveller:

- Checks Today.
- Opens navigation.
- Opens tickets and QR codes fast.
- Checks personal balance.
- Captures simple updates.

Organizer Mode and Traveller Mode are product directions, not Phase 1 implementation requirements.

## Core Modules

Today / Itinerary:

- Today-first view of the trip.
- Ordered events, next stop, location, navigation, attachments, tickets, QR codes, and offline access.
- On an editable itinerary detail, Participants opens the existing picker directly. Done saves the item’s participation through its existing local edit path. For a Flight Journey, edit participants on the individual segment. Rental participants and named booking drivers are distinct.

Ledger / Expenses:

- Payer, participants, equal split, custom split, group/household split,
  explicit settlement participation, multi-currency, base settlement currency,
  exchange rate snapshot, edit history, permissions, settlement, and export.
- An accepted Expense may be excluded from group settlement while remaining in
  Spending, search, receipts, history, and consumption analysis.
- New Expense opens directly in manual entry. Its title offers an offline,
  multilingual-ready category suggestion; unmatched titles use Other, and a
  manual category choice takes precedence. Receipt scanning remains available
  inside the form, with its original shown under optional attachments.
- Receipt OCR 1.0 is a quick **Title, Amount, Currency** review and confirmation
  flow, not automatic Expense entry. One to three scanned images may be
  combined as evidence; each confirmed image uses one of the existing three
  attachment slots. The person can edit every reviewed field, and a later
  scan must not overwrite a field they edited. Confirm copies the three
  values into New Expense; only the form's later Save creates the Expense.
  OCR does not change the Expense date in v1. Vision plus deterministic
  candidates is the offline baseline. Ambiguous currency symbols and
  Japanese/Chinese text may offer currencies for manual selection; text alone
  never changes Currency. On-device semantic ranking is optional
  and remote AI is outside OCR 1.0. The C0 behavior is specified in
  docs/ledger/RECEIPT_OCR_1_0_PHASE_C0_REVIEW_DESIGN.md. Receipt Review UX 1.0
  keeps the three editable fields, two-row candidate tags, a right-edge receipt
  stack and same-surface portrait/landscape comparison workspace; its approved
  behavior is in `docs/ledger/RECEIPT_REVIEW_UX_1_0_DESIGN.md`.
- Expense Attachments & Receipt Scan 1.0 is defined in
  `EXPENSE_ATTACHMENTS_RECEIPT_SCAN_1_0_DESIGN.md`. A New Expense may use
  on-device receipt OCR offline to suggest editable draft fields; scanning
  creates no durable upload before Save. An existing Expense may add, view,
  and delete attachments but never run OCR. Each Expense supports at most three
  attachments, including a scanned receipt. Upload failure never blocks the
  locally saved Expense. Attachment bytes and storage usage belong to the
  uploading user, while read access follows Expense/Journey authorization.
- During travel, unresolved FX may have clearly approximate, offline-capable
  display amounts, spending totals and informational settlement positions from
  trusted cached reference rates. These remain display-only until the Organizer explicitly accepts the shown
  non-transaction-date rates on the confirmation page. Accepted rates become
  immutable MANUAL_AGREED valuations with reference date/source in the reason;
  normal financial sync and fresh server confirmation still apply. Opening Settlement proactively attempts eligible
  canonical FX resolution; finalization still requires accepted valuations and
  current authoritative digest, with actionable explanations for true blockers.
- Review is a financial attention inbox: shared versioned observations preserve
  evidence, while a future per-user decision records acknowledgement or dismissal
  without changing Expense or settlement truth. Review Engine v2 foundation is
  separate from the later personal-state, eligibility, and inbox UI phases.
- Settlement member review is optional and has three visible states: `Not reviewed`,
  `Still checking`, and `Looks good`. Every current Journey member may expand the
  group member names/statuses; it never gates Organizer confirmation. Looks good
  acknowledges the current account of expenses even while FX is unresolved; it
  does not accept rates or finalize obligations. A material
  personal-statement change turns an earlier `Looks good` into `Still checking`.
- Approximate Settlement amounts are not marked with `≈`. A compact accessible
  indicator opens the affected Expense list and explains whether a reference rate is
  awaiting publication or needs user action.
- My Ledger is a secondary, local-first portfolio view. Its Spending section shows
  the user's allocated shares by total, category, and month in a selectable
  analytical display currency; estimates are marked `≈` and missing local FX
  excludes only affected expenses. Its Settlements section shows each Journey's
  existing balance in that Journey's settlement currency.
- Spending Analysis 2.0 is the approved single-Journey, accepted-value dashboard:
  Mine uses allocated shares; Group uses full Expense values, traveller shares and
  payer totals. Category expansion, stacked calendar timelines, biggest Expenses,
  deterministic insights and completeness share one local projection. Its
  secondary chrome trials a material header/sticky scope. Navigation chrome
  keeps tabs on the primary Journey workspace and hides them on deep, detail,
  task, and Ledger utility pages without moving routes.
  Long Journeys offer date ranges. Currency grouping stays available underneath.
  Category previews sort by latest modification. Display groups below 3% fold into
  Other categories. Timeline fits the viewport, supports pinch zoom / subsequent
  horizontal scroll and floating briefs with fixed date/close and expense-list footer.
  Dominant outliers automatically use logarithmic display without a scale control or
  label. Zoom appears only when useful and expands column hit areas to 44pt. Traveller
  ranks have separate badges; filtered travellers and payers open exact lists directly.
  Mine/Group retain separate scroll positions; return refresh preserves visible content.
  Exact money and category drilldown identities are retained.
  See `docs/ledger/SPENDING_ANALYSIS_2_0_IMPLEMENTATION.md` for date and performance rules.

Travel Documents / Tickets:

- Tickets, QR codes, boarding passes, train tickets, museum tickets, hotel confirmations, PDFs, and images.
- Can be linked to itinerary events.
- Must be available offline once cached.
- Must support quick fullscreen access.

Capture:

- A unified quick input entry point, not a separate heavy module.
- Inputs include text, camera, photo, and document. One text field supplies the written or dictated note alongside attachments when the user submits the batch; Owner approved short on-device voice-to-text on 21 October 2026. Voice edits the existing draft only: explicit start/stop/cancel, no audio file retention or upload, no automatic itinerary submission. Unsupported local recognition retains manual input. During recording, the status area shows the active on-device speech language and lets the user switch without ending audio capture. The app drains the old recognition task, holds transition audio briefly in memory, and appends subsequent transcription. The last explicit language is remembered on this device. English uses the US recognizer. First use chooses from the current keyboard, iOS preferred languages and enabled keyboards independently of the interface language.
- Parser routes captured content to Itinerary, Expense, or Travel Document.

Data & Sync:

- App-level Settings provides one user-safe Data Health check for the active account.
- Phase B detects protected saved intent, waiting work, stale rebuildable mirrors, and
  conditions needing attention without repairing, retrying, deleting, or contacting the
  Backend for recovery.
- Normal UI shows only aggregate outcomes. Technical rule identifiers remain Debug-only.

## Approved Long-Term Navigation Direction

The approved primary navigation target is:

- Today.
- Ledger.
- Trip.
- Album.

Today is the daily cross-product dashboard. Ledger, Trip, and Album are the
three long-term product pillars. Capture remains a global creation/input action
rather than a permanent primary destination. Migrating the current bottom tabs
to this structure is a future task and is not part of the Global Menu and
Account Switching work.

The later direct Owner authorization for WP-EXP-SHELL-01 permits a bounded
R0/R1 bottom Shell: a left NavigationIsland with at most three actual
routable destinations and a right ActionIsland with at most one supported
contextual action. Its locally integrated S2 exposes My Trips and shows Day only
after an account-matched accepted Trip/date context exists; no right action or
placeholder destination is exposed yet. This does not change the long-term
pillar direction above. See BD49 and the Shell S0 contract for this bounded
implementation and its remaining accepted-Day Native limit.

Trip Home uses the [V1.3 Widget contract](trip/OTR_TRIP_HOME_WIDGETS_V1_3_2026-12-04.md)
for local ordering and native role-scoped entry points. Past replaces Journey
Snapshot with Journey Recap under the same widget identity. It displays
authorized itinerary counts and available group destination evidence. A user
chooses when to generate or replace the local recap. Once generated, the saved
version remains available on that device across subsequent itinerary and sync
changes while the account retains access to the Trip. Destination evidence
follows the shared DayHeader rules above. Review Full Itinerary
uses current access and does not depend on creating a recap.

Within a Trip, the native return hierarchy is My Trips → Trip Home → one
primary section. Day Feed, Ledger, and Updates use the same interactive
horizontal swipe back to Trip Home. Trip Home uses that swipe to return to My
Trips. Switching sections through Bottom Shell uses a centered expansion so
the motion carries no left/right ordering. Documents opens in the same
Bottom Sheet as Members and closes to its opener. Details and sheets retain
their own owning return routes.

BD50 approves My Trips as the unified Trip selection root. Accessible Active
Trips use separate large photographic cards; Upcoming, undated and Past use
compact image-bearing rows. Eligible Active cards have a separate Open Today
that reaches the existing Day Feed only with accepted current-day context.
A card body opens the matching selected Trip Home; detailed Home content remains
a separate design. Past preview shows up to three rows with See all. Embedded
offline cover choice prefers explicit user selection, then curated bundled
photos, then a designed fallback. Missing dates, access rights or owning
statistics never become invented facts. The Search icon decision does not
provide a functional global Search yet. Preserve existing Ledger routes and
deep links. See the byte-exact Trips Delta and BD50; the first three cover
images are an initial asset batch, not a mandatory library count.

A confirmed empty My Trips uses the same three bundled photographic banners for
Guests and signed-in Accounts. The banner starts on the brand slide and supports
six-second rotation for up to two rounds, ending on the brand slide. The first
manual swipe or accessibility page action stops automatic rotation for the rest
of the visit. Import and manual creation use the existing
actions. Signed-in Accounts can also open the existing AI Connections screen.
Guests have one sign-in call to action for AI connections, collaboration and sync.
It opens the existing sign-in sheet over the current My Trips view. A visitor
who has signed out sees a device-specific sign-in prompt when choosing Import
or manual Create. After activation, My Trips continues the selected action.
The two sign-in prompts use the same compact sheet and action column.

The top-left menu is a contextual utility menu, not a second app launcher. It
combines the current account, Settings, Language, Log out, and low-frequency
actions for the current primary module. While Ledger is active, those actions
are My Ledger and Currency. Review remains Journey-scoped but presents as a
deep page with Back, a Journey subtitle, and no bottom tabs or Journey chooser.
Developer diagnostics and test-account tools do not appear in the
normal menu. The menu must not repeat Today, Ledger, Trip, Album, or Capture as
navigation destinations.

Navigation and Sheet/Modal titles use the shared primary text color, including
ordinary Stack titles and the main line of a two-line Journey header. Subtitles
use secondary text. Accent green identifies interactive controls, selected
states, links/CTAs, and deliberate semantic emphasis; it is not a title color.

## Account settings and login methods

Settings identifies the active Account before opening Profile, Manage account,
or preferences. Manage account reads linked providers from the authenticated
Account's Auth identity list. It identifies the current method where the
existing session carries the successful exchange's method. OAuth linking uses
the existing authenticated explicit link operation and verifies the original
Account, new identity, and retained methods before installing the returned
session. Beta prioritizes connecting and re-entering the same Account through
Apple, Google and Email OTP. The current session's proven sign-in method is
displayed separately when Auth has no corresponding Identity. Disconnect is a
separate release, subject to hosted Auth enforcing the last usable method.
Sign-in and Guest Adoption continue through their existing entry points.
Profile sync, Contact Email and connecting a login email are available to
normal authenticated Beta Accounts. Guest Profile edits stay in the existing
local workspace.

Contact Email has its own verification purpose and private Account ownership.
Existing device Profile drafts keep their local contents and original sync
operations when a newer App enables Profile sync.

## Account Switching

Account switching is a future Production capability, not a Dev-only role
simulation. The same device may remember more than one real authenticated
account, but each account keeps its own session identity, personal cache,
permission context, selected Journey, and durable mutation ownership.

Switching accounts must never submit one user's queued mutation with another
user's token or briefly expose the previous user's personal projection. Shared
server-confirmed Journey data remains shared for users whom the Backend
authorizes. Development builds may add a quick selector for remembered Dev
sessions, but it uses the same account-switching foundation and never changes a
local role or Journey member mapping.

## MVP Scope

Phase 1 should validate:

- Offline-readable Today.
- Offline-readable tickets and cached assets.
- Local-first expense create/edit.
- Multi-currency expense model.
- Backend API boundary.
- Persistent sync and upload queues.
- Basic capture routing.

## Phase 2A Expense Vertical Slice

Phase 2A validates one deliberately narrow business flow before full Ledger work:

- Create one expense locally with a title, integer minor-unit amount, and currency.
- Show it immediately from SQLite with an explicit sync state.
- Persist a `CREATE_EXPENSE` mutation in the existing durable sync queue.
- Preserve both the expense and mutation across an app restart.
- Reconcile a successful transport response to a local `server_id` and `SYNCED` state.

Phase 2A excludes splits, settlement, exchange rates, receipt capture, categories beyond a placeholder, deletion, and conflict UI.

## Ledger 2.0 Interaction Prototype

The review-only Ledger 2.0 prototype is an approved, isolated product-design surface. It uses in-memory fixture data to validate native navigation, explicit Journey context, personal cross-Journey reporting, separate spending analysis and settlement modes, fast entry, split selection, currency valuation, receipt capture, explainable balances, conflicts, audit history, partial repayment, and bilateral Paid/Received confirmation. It does not replace the Phase 2A repository flow, write SQLite, call the backend, or authorize production Ledger schema work. Its state may be discarded at any time.

## Phase 2B Itinerary Create Vertical Slice

Phase 2B validates the same local-first lifecycle for a Journey-scoped itinerary item:

- Create a title and date, with optional start time, location, and notes, inside one Journey.
- Persist the item and one `CREATE_ITINERARY` operation atomically.
- Keep Journey queries scoped in the repository rather than filtering global data in UI.
- Preserve offline-created items and their operations across restart, then reconcile a fake server response.

Phase 2B excludes full planner behavior, edits, deletes, ordering, maps, structured reservations, capture, AI, notifications, collaboration conflict UI, media, and Memory. Memory remains Product Redesign Pending.

## Non-Goals

Frozen in Phase 1:

- Chat.
- Story.
- Poster.
- Highlights.
- Independent Map home.
- Social features.
- Complex Album.
- Travel content creation.
- P2P transfer.
- Face recognition.
- Full Photo Drop.

Maps exist only as itinerary location, navigation launch, and route context.

## Future Photo Drop

Future photo architecture should support:

- Local photo references before upload.
- User marks "Share to Trip".
- SQLite records local asset metadata.
- Thumbnail or preview upload before original upload.
- Server indexing.
- Optional face recognition and clustering.
- Delayed original upload with Wi-Fi-only, charging-only, retry, resume, deduplication, and possible nearby transfer.

Initialization must not block this path, but should not implement it.

## Approved Expense consistency closure

Owner approved the implementation checkpoint under `docs/ledger/`. Ordinary
Expense Detail, Review/Sync Issues and Settlement blockers will open one conflict
resolution flow, including locally deleted Expenses. This is a safety net only when
a human business choice is required. Routine reconciliation, automatic FX refresh,
compatible merge, retries and ordinary confirmation stay silent; provenance remains
under Rate details. Explicit choices show their actual waiting, confirmed or failed
result in business language. No generic Retry/Force Sync for 409. Delivery is gated
by ADR 0056; later FX/recovery phases remain separately gated.

## Authorized DL1 Day Feed Lab

Owner authorized a temporary Debug-only native Day Feed Lab on 2026-10-12. Five
synthetic Trip scenarios and date controls feed the production P1/P2 Day Read
boundary, Composer, Focus, NOW and Immersive components. Fixture mode has no
canonical writes, session creation or provider access. Release rejects the route.
P3–P6, Flexible, TTR and Core DEV Data activation remain outside DL1. Integration
seams and usage are in `architecture/OTR_DAY_FEED_LAB_DL1.md`.

## Authorized DL2 Lab read integration

Owner authorized DL2 on 2026-10-12 after local DL1 integration. The same Debug Lab
can select complete, current actor-scoped local Core v2 Trip reads when an adopted
session and permitted Trip are present. It reuses the owning P2 Flight bridge and
G2 Composer; sparse Flight retains existing P1 presentation. Other Core families
are explicitly unsupported. Accepted Trip discovery is local and partial. No
read installation, remote refresh, canonical write, Seed or provider activation
is included. See `architecture/OTR_DAY_FEED_LAB_DL2_READ_PORT.md`.

## Authorized DL4 shared Lab port

Owner authorized DL4 on 2026-10-12 after DL2 integration. Independent Experience
workstreams can contribute versioned synthetic Fixtures, typed supplemental facts,
explicit renderer adapters and dormant Flexible/TTR presentation ports to the same
Debug-only production Feed. A minimal three-night P3 Stay demonstrates the shared
read/renderer/Focus/Immersive path using generic geometry. This is fixture proof;
final P3–P6 designs and accepted generic Core runtime reads remain separately
scoped. Integration guide: `architecture/OTR_DAY_FEED_LAB_INTEGRATION_GUIDE.md`.

### UPD-UX-01 first personal Capture failure slice (Owner-approved2026-10-14; local proposal2026-10-15)

The approved thirteen-case Updates Delta defines a relevant authorized inbox. The first ordinary implementation slice is an Account-personal aggregate for newly committed Capture intake failures requiring a genuine current user reacquisition action. One Batch is one card; no historical backfill, routine processing/pending/retry/completion broadcast or inferred Trip from `tripPrior`. Other domain sources, canonical outcomes, Announcement inclusion and Push remain unavailable/separate. Current category/query/unread-filter Mark All Read spans only Current Trip + Personal Inbox, never other Trips or owning Review/ACK. Product approval does not imply installed notification or read-state capability.

## CP-UX-01 Camera source — bounded local implementation (2026-10-15)

The approved Camera entry uses the existing native picker, retained pre-submit tray and C3 submission lifecycle. Camera is an explicit acquisition source; it is never relabelled Files or Photos. Permission denial and cancellation retain the current draft. This addition does not add a provider, uploader, review engine or new submission outcome. Actual Camera availability and device behaviour remain separately unverified.

## Normal Account DEV Cloud Sync — Owner authorization 29 October 2026

Owner authorized normal registered DEV Accounts with the existing Trip/Item permissions to use Trip and P1–P6 Manual Cloud Create/Edit, automatic Queue dispatch and cold recovery without a per-account QA allowlist. Existing Auth, ACL, receipt/idempotency and environment gates remain mandatory. This does not authorize Guest Adoption, Import Source/Admission, paid AI, Qualified Flight/Booking/Ticket, or unsupported optional owning fields. Legacy private local travelers require explicit sharing confirmation; attempted/UNKNOWN intent identity is immutable. See `ops/general-account-cloud-sync-20261029` for finite evidence and rollout readiness; this scope statement is not an E2E PASS.

## P2 New Flight creation · 6 December 2026

The normal New Flight sheet starts with Find a flight, Import flight details,
and Enter manually. Lookup uses flight number and departure date. P2 material
extraction uses the existing type-scoped field review. Both paths use the
ordinary Flight Editor and preserve manual entry when an auxiliary capability
is unavailable. The editor retains each segment's own fields and Participants
while moving between pages in the sheet.

A single segment can be saved directly. Add another flight opens Your flights.
Done confirms edits in the draft, while Save submits each segment through
the existing writer. The draft list never creates a Journey implicitly. When
available, users can explicitly group their segments. Reattempts keep the same
per-segment identities and previously committed results. The existing cold
recovery scope covers saved data and submitted operations. Unsubmitted P2 form
values and pending advice are scoped to the open editor session.

## Normal Account AI access and usage — Owner decision 2 December 2026

In Shared DEV, a normally registered test Account can use approved AI Form,
Universal Import and other approved AI features through the normal product
flows. Necessary, bounded real Provider calls are authorized for routine
development and acceptance. Per-test approvals or windows, per-account QA
allowlists and separately provisioned account or Trip budgets are retired.

For the standing Shared DEV Beta workloads, the Owner's 6 December decision
removes product usage quotas and spend caps for approved AI features. Actual
usage and cost records remain attributed to the Account across Trips.
Administrators retain Provider, model, pricing and emergency controls.
Account/Trip access, privacy, revocation and duplicate-charge protection still
apply. Production allowance policy, plans, prices and reset periods remain
separate product decisions. Beta and TestFlight publication require Owner
approval.

## Universal Import AI output — Owner decision 2 December 2026

Universal and type-scoped Form Assist share one structured AI output
contract for text, transcripts, images, PDFs, and mixed material. The
provider uses trusted date and timezone context and the applicable trip
window to interpret language. Its draft values use the existing OTR
business definitions, with civil dates as YYYY-MM-DD, civil times as HH:mm,
numeric amounts, standard currency codes, and existing type enums.
Uncertain values remain absent or null. Source evidence and proposed values
remain distinct. The backend owns contract and business validation. Review
requests input only for unresolved required facts or conflicts and the
existing admission path owns durable Save and readback.

## Universal Import V3 images — Owner decision 10 November 2026

An explicit Analyze starts AI interpretation of the supported images in the selected Import batch. V3 skips per-image on-device OCR, relevance screening, and individual continuation prompts. File integrity, supported formats, limits, Trip access, and single-dispatch protections still apply. The separate photo upload entry and legacy Import behavior keep their existing rules.

## Legacy Photo Import preprocessing — Owner decision 30 October 2026

Photo Import uses local OCR only for conservative RELEVANT / IRRELEVANT / UNCERTAIN relevance screening, followed by original-image vision interpretation and existing Results/Review/Admission/Core Save. OCR is not the formal P1–P6 parser or sole model input. Poor/empty OCR is UNCERTAIN; an uncertain image requires explicit AI continuation or Skip, and explicit analysis intent may bypass relevance screening without bypassing Source permissions or cost controls. Retain originals and per-input decisions; one image must not block other sources or replay completed paid work. This decision does not activate a Provider, expand budgets or grant image Source/Save authority. PDF closure remains first. See `docs/ops/universal-product-20261028/photo/PHOTO_PIPELINE_DELTA.md` for inspected code and actual qualification gaps.

## MCP-01 read-only integration — Owner authorized 29 October 2026

A modular standard MCP adapter exposes authorized server-confirmed Trip basics
and typed P1–P6 Item reads through existing Backend ports. No write tools, local
pending-data access or additional business scope. Public Remote OAuth activation
requires the Auth-owned resource/grant contract and actual client/permission E2E.
See `mcp/MCP_01_ARCHITECTURE_INVENTORY.md` and `mcp/MCP_01_AUTH_DESIGN.md`.

## MCP / AI Integration — Owner authorized 31 October 2026

Extend the independent standard MCP adapter with controlled Trip/Manual Item
create/edit and receipt lookup, then synthetic Nelson three-day Preview→trusted
user confirmation→per-item Apply/recovery. Reuse formal Backend/Core and Native
Downstream; no MCP database, parser, sync engine or domain authority. Owner's real
Nelson plan remains preview-only until explicit target/operation confirmation.
Public DEV OAuth and physical/client acceptance require their owning contracts
and exact protected windows; Production and other domain mutations are excluded.


## Remote MCP interoperability — Owner authorized 30 November 2026

OTR uses one Remote MCP resource for standards-compatible OAuth clients.
The existing issuer registers clients and validates exact redirect URIs and PKCE.
Registration confers no Trip access. Use the authenticated account, the actual
OAuth client and session, OTR consent, revocation, and normal Account and Trip
permissions for tool access. Prove the same read-only flows in ChatGPT and Claude
before accepting Shared DEV interoperability.

### Guest local Cover — Owner supplement, 3 November 2026

Owner explicitly approved the existing local Cover picker in Guest Trip Home/Edit:
curated bundled images, a retained device photo, and automatic fallback after removing
a personal choice. Reuse the Guest-scoped SQLite, existing Photo/File Store and Cover
preference; no Cover upload or new cloud contract. NULL remains Auto, not None. Cancel
must not commit a staged choice; process restart must retain a saved choice. Guest
publication/adoption qualification for retained photos is unchanged and may remain
blocked until its separate owning contract is qualified; never drop those files to
force adoption. Final Owner acceptance uses a fixed integrated-main Native build.

## Guest adoption of manually saved itinerary items — 9 December 2026

The Beta Guest-to-Account flow covers manually saved P1–P6 items. It retains each
item, owning Trip, original command and operation identity, and only maps Person
references through the existing verified ownership mapping. Preflight counts all
saved items and publishes the whole eligible Guest workspace atomically. A missing
authority, unsupported retained material or failed transfer preserves the Guest
workspace. Pending adopted operations recover via the original receipt. Unsubmitted
drafts and private originals continue to use their existing local custody rules.
The earlier V-N05 P3 blocker describes the prior build.

## Guest local Stay — bounded V-N05 source slice, 4 November 2026

The Owner V-N05 Guest entry slice exposes only the existing local P1/P3 factories. Guest Stay Create/Edit uses the isolated Guest database, existing Core/Repository/Reader and original identities. Guest P2/P4/P5/P6, real Source Scan, Cloud publication and P3 Adoption remain closed. A saved P3 must continue to make the authoritative Guest census reject Adoption as UNSUPPORTED_CORE_FAMILY; no P1 snapshot disguise or inventory omission is allowed. An unsaved P3 registers a pure failing beforeAuth blocker and may retain its original draft/attempt only in-process across exceptional modal remount. This does not promise unsaved process-cold restore. Explicit discard or verified durable Save plus blocking census can release the in-memory lease; saved data must cold reopen under the same identity. No schema, Session, Canonical authority or sync entitlement is added. Device and Owner UX acceptance remain separate.


### Guest entry after sign-in — Owner clarification, 21 November 2026

A user who has already signed in cannot return to Guest access. Do not add a Guest entry after logout/account switching, or clear retained account data to manufacture a fresh Guest state for QA. Fresh Guest coverage applies only to the legitimate never-signed-in initial state; return-to-Guest is not an applicable acceptance scenario for an existing signed-in QA user. Existing account data and Auth ownership remain unchanged.

### Guest local Capture

First-use Guest users can open Import Travel Plans from My Trips or a local
Trip, retain a draft and its originals, and save a Capture batch on the device.
Import Activity reopens the same locally saved material after restart. The
selected Trip is a prior for interpreting the material. Local intake by itself
does not create shared Trip items or document links.

Guest intake uses the isolated Guest store and participates in the existing
whole-workspace adoption. Remote processing and persistent connections use
their owning credential and entitlement contracts. See
[Capture product flow](architecture/OTR_CAPTURE_END_TO_END_PRODUCT_FLOW.md#approved--flow-1-first-time-guest--first-value--soft-conversion)
and [Auth product design](auth/design-v1-20261018/01_AUTH.md).


## People list and person actions

People shows the names, known connection and invitation state, and actual Trip
roles from the owning records. A person row opens one compact action sheet.
Actions follow current Trip capabilities. A manager can edit an eligible
unconnected Person. Deleting an unconnected Person retains their Ledger identity
and historical references. Active itinerary or Claim relationships can require
resolution before deletion. Removing a connected member uses the existing Owner
access revocation. The Trip invitation link and the Members widget's direct Invite
shortcut remain available to authorized users.

### Targeted member invitation

A targeted invitation starts from an existing unlinked Trip Person. The page
shows the locally qualified Person and Trip, existing targeted link actions,
and matching known co-travel Accounts. Global discovery requires an explicit
Account discovery policy and an authorized directory reader. The known
co-travel reader exposes labels from eligible shared rosters.

Existing registered-account invitations and their links remain bound to their
intended Account. Issuing a shareable claim capability for an unspecified
recipient requires a server-side origin for the exact Trip and Person,
expiration, revocation and atomic single-use binding. The current general
Trip link continues to use its existing approval flow.

### Native P1–P6 Item deletion

Existing Items expose one shared destructive confirmation from Edit and the
detail More menu. Apply the existing DELETE_ITEM permission, revision and
logical deletion contract to the Item across all days. A grouped flight must
first leave its journey so the other flights remain accessible. Removing a
flight from a journey keeps the flight. No supplier cancellation, status change,
financial mutation, original-file deletion or deletion of independent records
is implied. Guest writes remain local. Account writes follow the existing
offline queue and receipt recovery contract.

## Documents & Storage Beta V2.1 · 26 December 2026

Owner scope covers explicit attachment archiving through Native and MCP,
private Account Inbox, Trip Documents with optional P1–P6 links, opt-in
Import recovery and Ledger receipts. Default private, with explicit selected
members or Group sharing for bound Trip originals. Keep existing receipts
readable. [Shared storage decision](adr/2026-12-26-attachment-storage.md).
Photos, billing, general drive storage and expiry of originals remain outside scope.

## Native Settlement PDF export

Settlement can create a full group statement, group summary, or individual
statement in Chinese or English. Full team detail requires the existing full
Ledger read permission. Export grants no authority to manage Settlement or
record payments. Preview and finalized documents identify their source version
and time. The PDF uses a phone-width layout, local generation, a timestamped
copy in private app Documents, and the iOS share sheet.

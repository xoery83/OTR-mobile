# OTR Mobile 2.0 Offline Sync Design

## Shared Ledger account erasure

When an approved account erasure removes a person's display name from shared
expense history, publish an account-erasure barrier in the affected Trip's
existing Ledger change feed in the same transaction. The barrier contains no
Account ID or original name. The reader uses the existing INVALID_CURSOR
recovery so QA1082 can bootstrap and replace stored participant names. Person
and expense IDs, shares, business revisions, receipts and participation
fingerprints retain their existing contracts. Update the Backend reader before
enabling the erasure writer. Target verification covers a cached expense and
a request that races the committed barrier.

## Directed Account acceptance

Invitation continuity and submitted operation identity are private local data.
The authorized Account, Trip, Person, consent, membership and receipt are
cloud-shared facts. An unavailable acceptance is recovered through the original
Claim checkpoint. Trip access follows independent Core readback. Native cold
launch and cross-device discovery use the existing membership projection.

## Compact invitation presentation

The stable invitation cache keeps the existing issuer-scoped URL representation.
When enabled, Native converts that exact URL into its shorter presentation at the
sharing boundary. Display, clipboard, native share and QR use the converted URL.
Conversion requires no network, write, reissue or cache migration. A rejected,
revoked or expired cache entry stays ineligible under the existing rules.

## Trip invitation review summary

The existing Updates refresh owns the bounded read of pending Claim requests.
The Trip shell uses its existing navigation and foreground refresh for the
current Trip. Home Members consumes the same account-scoped SQLite summary.
The summary contains request IDs and expiry times from complete, authorized
decision views. It omits credentials, participant labels, and Claim payloads.
An incomplete or denied response clears that scope's summary. Adoption, Trip
access and the existing organizer decision endpoint remain the authority.

## Trip metadata local-first updates

An original account-local Trip creator can atomically update the existing local
metadata row and append UPDATE_TRIP_METADATA to `sync_operations`, retaining exact
before/after values. CREATE_TRIP payload stays immutable. Pending-create edits
wait for that CREATE receipt; later metadata updates depend on the previous
unfinished metadata operation. Existing dependency wake/claim/retry mechanisms
are reused. An older update receipt completes only its operation and cannot
replace a later local value. Account scope/generation fences apply throughout.

The normal operational lifecycle reaches a default-CLOSED metadata runner; only
explicit DEV port configuration can dispatch. No new timer or iOS background
execution guarantee is added. Dirty local values survive restart and stale
Discovery. Hosted errors preserve them rather than reporting sync success.
Bundled cover selection remains an independent unsynced device preference.

Offline-first is a product requirement, not an implementation detail. The local database is the mobile source of truth. Cloud is a sync target. Opening the app must also be offline-tolerant: a valid local session and cached SQLite data are enough to enter the app.

Native-06's unmounted change-trigger candidate accepts only an injected, formally
qualified private subscription. It passes invalidation to the existing coordinator,
coalesces bursts with one trailing read, and closes on Account generation changes.
No default subscription, timer, wire protocol or SQLite writer is installed.
Current private subscribe/revocation and cheap revision ports are absent; the
candidate cannot be enabled or replace polling until those owning gaps close.

## Native-04 automatic certified Trip reads (candidate)

Normal committed Accounts reuse existing Backend discovery/complete Core collections,
Repository accepted-mirror transactions and operational notifications. Cold activation,
foreground/network restoration and Trip entry schedule nonblocking, serialized reads;
activation/restoration still discovers and reads existing Trips. The existing active
timer checks summaries and only the current focused Trip every45 seconds. The
Trip overview and focused P1–P6 Details can own that same refresh target. Leaving
the active route releases its target, and Account generation changes fence
late route or read completions. The focused Core cadence candidate also
checks the current Trip every 7 seconds using the same Reader, serial lane
and failure backoff. Account-wide Discovery keeps its 45-second schedule.
Only an online, active, focused Trip can dispatch the faster read.
This candidate still requires multi-device load and commit-to-render
qualification. It does not enable a private subscription or version probe.
Duplicate triggers coalesce,
unchanged versions avoid SQLite writes and read failures retain local data. Local
Pending/UNKNOWN/receipts/drafts/outbox remain separate; Pull never authors a mutation.
Discovery summaries alone never grant Core/creator authority. A paged omission or a
generic HTTP failure cannot revoke or delete a Trip. No new durable change cursor or
permission expansion is claimed. Actual DEV/iPad closure is tracked in
`ops/native-04-downstream-20261030/IMPLEMENTATION_STAGE1.md`.

## Core Flow

```text
User action
  -> repository validates command
  -> repository writes local data
  -> repository enqueues SyncOperation
  -> UI updates immediately from local database
  -> sync engine pushes when possible
  -> backend response reconciles local/server ids and versions
```

### Core command lock contention

An authenticated command response with HTTP 503 and
`CORE_COMMAND_LOCK_ROLLED_BACK` proves the database rejected the transaction on
a PostgreSQL lock timeout and acknowledged its rollback before commit started.
The client matches the response request ID, clears only the original in-flight
claim and schedules the same immutable operation, intent and CAS base. If the
first attempt ends in a confirmed rollback, the existing queue waits 5–10
seconds with jitter. Any later failure uses the ordinary backoff. Each later
attempt still checks the original receipt first.
A generic 503, a missing proof or an unconfirmed commit remains receipt-only.

### Ledger command head preparation

A typed Expense update reads its authoritative revision before preparing the
transaction. If PostgreSQL aborts the mutation because the prepared head changed,
the server first checks the same original receipt and prepares once more using
the same command, idempotency key and observed base. The original three-way
comparison then produces the normal mutation or a durable conflict. If the
second preparation races again, an explicitly retryable response leaves recovery
on the existing receipt-first queue. Conflict resolutions keep their explicit
head revision and chain digest.

## Local Source Of Truth

The UI reads from local repositories backed by SQLite. Network state affects sync status, not whether the user can view cached trip data.

Offline users must be able to:

- View Today.
- View cached tickets, PDFs, QR codes, and confirmations.
- Add and edit expenses.
- Modify itinerary.
- Capture text/voice/document intent.
- Mark photos for future sharing.

## Offline-Tolerant Auth

App launch must not be gated on an online auth check. The app reads local session state from SecureStore/Keychain and enters the local app immediately when a local session exists. Background refresh/revalidation then decides whether sync can resume.

```text
App Launch
  -> read SecureStore session
  -> no local session: Login
  -> local session exists: open local app
  -> render SQLite data
  -> silently refresh token
  -> success: resume sync
  -> offline/failure: Offline Mode, sync paused
```

`AUTHENTICATED_OFFLINE` allows:

- Read local data.
- Write local data.
- Create expenses.
- Edit itinerary.
- Open cached tickets and documents.
- Capture input.
- Enqueue data/file/photo operations.

`AUTHENTICATED_OFFLINE` does not allow:

- Server mutation.
- Cloud upload.
- Fetching new team data.
- Pulling remote changes.

Network/auth refresh failures should not show blocking launch errors and should not send the user back to Login.

## Initial Sync

After login and trip selection, bootstrap sync should download:

- Trip.
- Members and permissions.
- Today and nearby itinerary window.
- Ledger summary and recent/all expenses depending on trip size.
- Travel documents metadata.
- Required document cache manifest.
- Sync cursors.
- Server clock.

Tickets needed for today and next travel day should be prioritized for local file caching.

## Incremental Pull

Use a backend cursor or server revision per trip. Pull changes by entity type with tombstones for deletes.

The pull response should include:

- Changed records.
- Deleted records.
- Current server cursor.
- Server time.
- Capability changes.

## Mutation Queue

Mutations are durable SQLite records. Each operation has:

- Local operation id.
- Entity type and local id.
- Operation type.
- Idempotency key.
- Base version.
- Payload.
- Attempt count.
- Next attempt time.
- Status and last error.

Operations should be ordered per entity but may be batched per trip when safe.
A failure to dispatch or inspect an operation suspends later work that targets
the same entity or explicitly depends on that operation for the current wake.
Independent targets remain eligible. Confirmed Trip access loss stops new work
for that Trip, and an Account transition stops the entire old wake. The owning
runner still verifies durable eligibility, permission and the original receipt.
Before dispatch, the shared queue claims the same row binding, payload, base
version and retry state it selected. If an offline edit changed a never-claimed
CREATE in SQLite, the old snapshot cannot be sent. The current durable row
stays eligible for a new wake.

## Retry

Retry with exponential backoff and jitter. Auth, validation, permission, conflict, and network errors should be classified differently.

Network/server, response-validation, missing-code, plain, and unknown failures remain
retryable. After normal exponential backoff, unresolved work moves to sparse long-lived
retry and may be reactivated by recovery/upgrade/manual health events. Only allow-listed,
structured validation and permission codes become terminal/actionable `FAILED`.
A confirmed mutation HTTP 409 becomes `CONFLICT` in the shared queue, even
when the optional error body cannot be decoded. The original payload and
idempotency key are retained. Scope-specific owning protocols still decide how
to resolve the conflict or an unconfirmed operation.

The private Profile keeps the locally saved draft and its original CAS operation
when a newer revision is observed before dispatch or the authenticated write
returns a typed Profile conflict. Opening the editor, reconnecting and
refreshing do not replay that operation. An unverified HTTP 409 on a dispatched
Profile write continues through original receipt recovery. Receipt absence
alone leaves its outcome unknown.
Account activation, foreground and connectivity recovery refresh Profile through the
existing operational sync wake. They share an in-flight refresh with the editor
for that Account generation. Cached launch and periodic Trip reads stay independent.

First-party Trip deletion also checks the owning original receipt after a
gateway rejection without authoritative confirmation. In the absence of a
receipt, a dispatched operation is never posted again. Person management can
retry once after a typed stale rejection proves no write and a new authority
read confirms an updated aggregate revision and the same Person and epoch.

Dependent operations persist `dependency_operation_id` and remain
`DEPENDENCY_BLOCKED` until the causal parent completes. They make no network request and
consume no error attempt. Completion wakes them durably, including after process death.

A manual item attachment uses the existing pending Item projection to bind its
expected semantic revision to the exact predecessor. When the file also needs a
metadata create, SQLite retains that metadata dependency and the Item operation
on the same link intent. The shared queue requires both scoped original receipts
and keeps both predecessors during cleanup. The existing accepted graph and
server CAS still authorize the link. Previously attempted links continue through
their original receipt recovery.

After retention and queuing succeed, the owning device can show the original
in both the Item attachment card and the Trip Documents directory from the
same scoped pending link. An accepted document with the same identity
replaces its pending row. Other devices only read metadata their access permits
after sync. A pending row requires locally retained bytes; conflict and review
states do not supply a pending projection.

## Read-only Data Health Scan

Phase B adds one account-scoped `DataHealthCoordinator`. A manual Settings check builds a
transactionally consistent in-memory manifest of protected local intent and runs a small
static set of indexed SQLite detectors. It may update only `data_health_state`; it does
not change domain rows, operation status/metadata, cursors, caches, files, or canonical
Settlement, and it never invokes sync, bootstrap, pull, repair, or Backend recovery.

The scanner captures both active account identity and in-process account generation.
Results are discarded if either changes. Future automatic scheduling may reuse the
stored throttle state and scope plan, prioritizing the active/recent Journeys and those
with suspicious protected work; Phase B adds no lifecycle timer or periodic scan.

## Data Health Phase C1 queue repair

The manual health workflow may make only three existing-operation metadata transitions:
recover an expired processing lease, wake a dependency whose completed parent and server
identity are proven, or clear a future sparse due time from an already retryable
operation. Each transition revalidates the deterministic plan inside its SQLite
transaction and records `APPLIED`; a rescan records `VERIFIED`. It does not run the
operation, call the Backend, change domain facts, or bypass normal auth/backoff handling.

## Data Health Phase C2 convergence

The manual health workflow now continues from C1 repair through the existing operational
sync and scoped Ledger refresh. It rebuilds the protected-intent manifest and revalidates
account generation before every network phase. Known auth pause or isolation stops the
affected network work; queue due time, sparse retry, conflicts, idempotency, and mutation
execution remain owned by the normal sync engine.

Incremental pull runs for affected Journeys and at most the highest-priority active/recent
Journey. Missing or explicitly invalid scoped cursors may use the existing scoped
bootstrap; a health run never resets all cursors or wipes SQLite. Ledger and Personal
Payment bootstrap/pull application retain pending, failed, dependency-blocked, conflict,
Review, and attachment intent through their existing repository protections. Recovery is
reported only after a final rescan verifies convergence.

## Data Health Phase D lifecycle scheduling

App lifecycle, connectivity, auth recovery, and normal sync completion feed one
process-local Data Health coalescer. Cold start schedules an indexed local check after
database bootstrap without blocking launch. Foreground/active-use checks respect the
persisted 15-minute cheap-scan and 24-hour deep-scan windows, except that indexed work
already due for convergence may trigger a scoped cheap run. Protected and future-sparse
work does not bypass the window. Reconnect-driven network convergence also has an
in-memory cooldown so flapping cannot reset sparse retry policy.

Automatic scans select only hinted or suspicious Journeys, plus at most the active/recent
fallback scopes for a deep or auth-recovery check. A healthy account stops after the
indexed detector and empty scoped scan. Normal-sync completion supplies its eligible
Journey scopes and health-origin sync suppresses another completion signal, preventing a
health/sync recursion. Every scheduled plan is invalidated by an account or generation
change. Manual Settings health uses the same coordinator and policy but may bypass the
ordinary scan cadence.

## Idempotency

Every create/update/delete sent to the backend must include an idempotency key. Offline creates must include local ids so backend responses can map local records to server ids.

## Conflict Resolution

Default strategy:

- Non-overlapping field updates can merge if backend supports per-field patches.
- Same-field conflicts become `CONFLICT`.
- Deletes win over stale updates unless the delete is local and the server has newer critical changes.
- Expense amount, payer, participants, and split changes are high-risk and should ask the organizer to resolve.
- Itinerary notes/status may use last-writer-wins only after product confirmation.

Conflict UI is not Phase 0, but sync metadata must preserve enough information to build it.

## Delete

Use soft deletes locally and backend tombstones. Do not hard-delete syncable records until the backend confirms deletion and retention rules allow cleanup.

## Offline Create

Create local record immediately with a local UUID and `PENDING_CREATE`. Linked child records reference local ids. Backend push returns `server_id` mappings for parent and child objects.

### Phase 2A Expense Create

`createExpense` runs as one local SQLite transaction: insert the expense with `PENDING_CREATE`, then enqueue one global `CREATE_EXPENSE` operation with the local expense id and an idempotency key. The UI receives the local entity only after that transaction commits.

The Phase 2A worker marks the expense `SYNCING`, calls its isolated create transport, then records the returned `server_id` and `SYNCED`. On transport failure it leaves the record in SQLite as `FAILED`; the global operation becomes `RETRYABLE` with incremented retry metadata. A later retry updates the same local row rather than creating another one.

### Phase 2B Itinerary Create

Itinerary creation follows the same transaction pattern, with `CREATE_ITINERARY` stored in the global queue. Demo workers filter the shared queue by entity and operation type before processing, so an Expense harness cannot consume an Itinerary operation and vice versa. The Itinerary repository always accepts a `tripId`/Journey id and only returns records for that scope.

### Ledger 2.0 Stage 2 Local Foundation

Ledger 2.0 writes use the separate `ledger_*` SQLite family described in ADR 0009. A repository transaction writes the parent Expense, participants, exact
splits, valuation snapshot, optional payer PaymentRecord evidence, immutable
local audit event, and one typed generic operation:

- `LEDGER_CREATE_EXPENSE`;
- `LEDGER_UPDATE_EXPENSE`;
- `LEDGER_DELETE_EXPENSE`;
- `LEDGER_RESTORE_EXPENSE`.

The operation payload contains the stable local Expense id and aggregate
revision. It is intentionally durable but inactive in Stage 2. Stage 3 will
add an authenticated Ledger worker and incremental pull path. This preserves
the local-first guarantee without pretending that the Phase 2A compatibility
worker can synchronize a Ledger 2.0 aggregate.

Phase A coalesces Expense edits into an unattempted CREATE. Once CREATE was attempted,
its payload and idempotency key are immutable: the original CREATE replays first, then
one compacted current UPDATE runs after the remote identity is known. UPDATE, DELETE,
RESTORE, and evidence that require that identity remain dependency-blocked meanwhile.

## Versioning

Use server versions or revisions for syncable objects. Each mutation includes the base version known at edit time. Backend returns accepted version or conflict payload.

A Personal Payment write retains its observed base revision. A queued follow-up
to an unsynced edit of the same payment can take its base from that predecessor's
exact accepted receipt. The worker binds the first outbound payload in the
existing queue row before sending it. On restart or loss of acknowledgment, it
queries that operation's original key and checks the returned request digest.
The exact-key lookup of a bound Personal Payment or typed Expense distinguishes
an empty journal from an incomplete one. An empty result allows one attempt with
the same frozen request and key. The owning transaction serializes duplicate
requests and checks the payload hash. Legacy attempted rows without a durable
binding remain receipt-only. Incomplete or unavailable original results leave
that operation unresolved while independent writes continue.

## App Restart

On app launch:

- Open local database.
- Resume queued operations.
- Recompute derived sync status.
- Refresh auth if possible.
- Pull latest changes if online.
- Continue file downloads/uploads from durable queue state.

No successful user write should be lost due to app restart.

## Account-scoped FX reference cache

Personal Payment FX projections are read-only Mobile mirrors. Offline writes
persist only original Money and `economicDate`; local estimates remain derived
from the account-scoped ECB snapshot cache and never enter mutation payloads.
New local Personal Payments also persist `economicDateSource = EXPLICIT`.
Unreviewed historical rows keep a null source rather than locally inferring one.
After reconnect, a matching confirmed projection replaces the estimate without
changing the original payment or its revision.

Mobile may cache the authenticated ECB reference snapshot bundle in
`ledger_fx_reference_snapshots`. The cache keeps at most 32 working-day rows per
account/provider/policy, survives restart, and is never shared across signed-in
accounts. Mobile does not contact the public provider directly.

Refreshing this cache is a read-through convenience operation, not a queued
business mutation. A network/provider failure preserves the previous validated
bundle and never blocks an offline Personal Payment. Snapshot expiry determines
when to refresh; it does not rewrite historical rates or canonical Settlement
facts. Slice B owns selection and provisional display semantics.

## Resuming legacy Guest migration after an upgrade

Keep the original preparation and its Trip and operation IDs on the device.
A legacy preparation with closed verification can be retired only before any
durable publication request and when it contains no retained editor drafts.
If a verified legacy preparation has a server grant, use the original
Account-bound cancellation receipt before closing its temporary session.
If the server finds no grant, persist the local cancellation intent before
closing the session. Recover that intent after a restart.

After retirement, normal sign-in prepares the current migration from the same
Guest store. An original publication request stays bound to its legacy status
and receipt until the server resolves it. The current service exposes legacy
status, receipt and bound cancellation for recovery. Preflight, staging and
publication use the current migration contract.

## Auth Expiration

Expired auth must not block local reads. New local writes can continue if the user had prior access to the trip locally. Push sync pauses until auth is repaired. If backend later denies access, local data should be locked or removed according to product/security policy.

Token expiry is not logout. Only explicit server rejection, revoked or invalid refresh session, disabled account, user logout, maximum trust expiry confirmed by the server, or a clear security event may transition the app to `REAUTH_REQUIRED`.

## Large File Handling

Separate queues:

- Data sync queue.
- File upload queue.
- Photo upload queue.

Files should support staged upload, retry, checksum/content hash, progress state, and cancellation semantics. Screens may display progress but must not own the lifecycle.

Documents and tickets needed for travel should have download priority over future photo originals.

## Sync Status UX

Every critical item should be able to expose:

- Saved locally.
- Waiting to sync.
- Syncing.
- Synced.
- Needs attention.
- Conflict.
- File not cached.
- Available offline.

Use plain language in UI. Older travellers should not need to understand sync internals.

## Expense consistency closure — approved contract

ADR 0056 supersedes local-only server-conflict closure in ADR 0040. New UPDATEs
express user patches; no-op and attachment-only Save create no Expense command.
Only a matching receipt plus atomic reconciliation confirms a command. Both pull
and mutation responses preserve newer unresolved intent/tombstones and monotonic
canonical baselines. Dependencies use terminal disposition, not COMPLETED alone.
Deterministic Health evidence may propose equivalent closure through the ordinary
server-backed resolution path; it cannot declare a server OPEN conflict terminal.
These changes follow checkpoint Phase gates; Phase 1 does not enable recovery.

Formal v2 resolution reuses the existing worker/queue. The explicit decision has an
independent immutable request/key, so blocked original commands cannot prevent it.
Response loss keeps that request for idempotent replay; original-command receipt,
covered closure, canonical reconciliation and queue completion commit atomically.
The decision's queue record drives its own UI feedback; ordinary Expense sync status
is not repurposed for resolution progress. Drift remains CONFLICT and requires a
fresh read plus a new choice. UI keeps routine reconciliation/FX refresh/retry and
normal server confirmation silent.

Phase 5 acceptance persists the original displayed-rate binding in the existing typed
valuation command. Offline explicit choices remain durable; reconnect and response
loss use the same operation/body/key. Server-verified compatible reference advancement
does not require a new choice. Financial/rate/Journey drift requires reconfirmation,
never a replaced revision plus blind retry. Explicit pending/retryable/failure feedback
is rehydrated from account-scoped commands; routine reference refresh stays silent.

Phase 6 closure reads and receipts use the same repository reconciliation boundary.
At equal Expense revision, local canonical evidence accumulates audit IDs and retains
later server aggregate/audit timestamps; an older feed snapshot cannot remove closure
proof or regress those times. Business fields and pending intent overlays remain
protected. Closed chains, including legacy equivalent UPDATE, converge through the
formal API without local-only repair or a second mutation.

For a retired Person, the local Expense mirror uses a participant label that
the server roster and a matching canonical Expense snapshot both confirm in
the same Journey. This can refresh the visible participant label and local
canonical baseline at the same financial revision. When pending edits are
projected, the confirmed label still applies. Original queued request bytes,
receipt evidence, amounts and splits keep their existing contracts.

## Trip Person completeness certificate — A1-I2B2

SQLite migration 43 extends the existing Account/Trip Ledger cursor row with the
seven I2B1 certificate fields. All-null metadata means unverified; non-null metadata
requires repository validation of versions, canonical exact ID set, timestamps,
token bindings and recomputed cached participation hash. Historical cached Persons
outside that set remain available. Cursor upsert preserves metadata; validity also
requires active cursor to equal bound cursor. Legacy responses cannot renew it.
Certified bootstrap/page application is one SQLite transaction, including cursor
and verification time. Immutable Account/Trip/generation context is captured before
credentials and checked through response/application; Account switching shares a
narrow apply gate through commit/rollback. Shared refresh cycles are serialized per
scope, with one recovery bootstrap and no recursive retry or new timer. Offline
known observation remains separate from current verification; observation time is
not revision ordering or a guarantee against a later server commit. Device restart,
empty-queue reconnect and two-device acceptance remain I2B3. See the
[I2B2 report](architecture/TRIP_CANONICAL_A1_I2B2_IMPLEMENTATION_REPORT.md).

## Canonical Event individual read mirroring — B-T3F

Individual B-T3E reads capture Account/Trip/generation before credentials/network.
The canonical Event repository rechecks that context under the existing apply gate
through root+endpoint transaction commit/rollback; the gate is never held across I/O.
Newer semantic revisions replace the mirror; identical equal revisions are neutral;
equal-revision B-T3A optional accepted Place UUID→null loss updates only pointers
when every other root/endpoint fact is identical. Other equal-revision differences
fail closed; older/withheld observations preserve cache. Neutral loss does not
advance semantic revision or observation metadata.
Offline reads use the same Account/Trip scope and return full READ_ONLY representations.
There is no canonical Event collection/snapshot seam in the central refresh owner:
no polling, completeness certification, cursor advancement or absence-as-deletion
is introduced. Existing legacy itinerary and financial/private sync paths are unchanged.

## A1-I2C3 participation exact recovery preflight (CLOSED)

A normalized participation intent can be explicitly retained in existing
`sync_operations` with stable Account/Trip/Person/key/body/digest. It is held as
DEPENDENCY_BLOCKED with null dependency/due time and a closed-capability reason;
existing pending/claim/dependency wake logic cannot dispatch this held intent.
No queue announcement, timer, worker, optimistic participation update or certificate
is created. The helper is not wired to UI or normal authoring/dispatch.

Exact authenticated GET recovery loads the stored body under a fresh Account/Trip/
generation context, releases the Account gate before network, validates exact
receipt identity and independently recomputes its result digest, then invokes the
existing I2C2 result/reporting barrier. Response loss, restart and unavailable GET
leave the operation unresolved; they never create a new key, POST fallback or
assumption of failure. Exact own-scoped `OPERATION_NOT_FOUND` / 404 is not proof
that a concurrent/uncommitted request failed. `REPLAY_UNAVAILABLE` / 503 likewise
preserves the same key/intent. Current Organizer loss returns
`PARTICIPATION_FORBIDDEN` / 403 with no disclosure and leaves pending intent intact. A→B→A is fenced. Atomic receipt/queue/row/all-seven certificate
application and bounded refresh remain owned by I2C2; financial/private cursors
and offline cached launch are unchanged. No SQLite or server migration is added.

## CP13A.2 import drafts and exact recovery (runtime CLOSED)

The explicit import repositories save reviewed pins, immutable command identity,
lineage decisions and queue records atomically before handoff. They use the existing
Account request generation/apply gate and current local Trip read observation;
retained reads/drafts need no token refresh or network bootstrap. Fresh dispatch
revalidates material/claim/dependency observations and persists UNKNOWN first.
Process loss and lease expiry cannot imply no-commit or allocate another Source/Event.
Exact receipt caching queues support finalization and never adds certified membership
or writes Day projections. Service mirrors require the current Event baseline.

Capture creates no Source automatically. Explicit NEW/REUSE/REPLACEMENT binds the
exact CP11 Capture revision, verified original bytes and reviewed Source identities.
REUSE needs selected material equality and admitted ancestry, with no fabricated
acquisition receipt. REPLACEMENT preserves prior material and checks Source CAS;
pending replacement does not advance the current manifest. Binary admission requires
the installed actual format/profile verifier. Unsupported material is withheld.
After restart an uncertain binding recovers its same Source operation and original
BLOB; Account A→B→A invalidates every old callback.

The scheduler always excludes `C_PREPARE_CONFIRMATION`, `C_EXECUTE_EVENT_SLOT`,
`C_FINALIZE_EVENT_SLOT`, `C_ADMIT_CAPTURE_SOURCE` and `C_REVOKE_EVENT_SLOT`, even
with a permissive caller filter. There is no worker/runtime adapter, IO retry,
upload/provider activation or global gate change. Revocation requests retain the
local CREATE claim until exact authoritative permanent-revocation observation.
The [implementation report](architecture/TRIP_CHECKPOINT_13A2_CANONICAL_FLIGHT_IMPORT_IMPLEMENTATION_REPORT.md)
contains acceptance evidence and the terminal CREATE receipt clarification.

## CP14 durable continuations, runtime closed

SQLite50 journals logical continuations and concrete attempts; `sync_operations`
remains the only scheduler/claim owner. Attempt reservation requires its retained
claimed queue row. Wait/wake and queue attempt_count create no model attempt.
Lease expiry never proves provider terminality or permits blind redispatch.

Account-gated local transactions revalidate manifest/Trip/material/Run/Candidate/
Event pins and publication fences. Owning admission/policy/budget/wait/recovery
callbacks perform local checks only, never external I/O under a transaction.
Exact task→attempt→call→usage→publication correlation is typed and tested with
synthetic closed seams. UNKNOWN requires trusted exact terminal recovery; retained
results survive meter loss and installation rollback, without model replay.

Maintenance anti-joins and FK-OFF guards retain referenced queue/evidence/Source
revision/Input/attempt responsibility. UNKNOWN is never age-deleted. Pruning and
material release need positive closure and separately approved custody/privacy
policy. No new worker, provider adapter, startup hook or device bridge is wired;
existing Event/Source/Import gates and five C scheduler denials stay CLOSED.

## CP14 C2 continuation wake adaptation (providers closed)

The approved `INTELLIGENCE_CONTINUATION_WAKE` v1 operation re-evaluates the referenced
SQLite50 task; it never invokes a provider. Account/task/fence/version references
produce one deterministic retained queue ID/key. Repeated signals coalesce; a later
signal re-arms the same completed row, and conditional claim/signal finalization
preserves signals arriving during processing. Queue completion means completion of
that evaluation pass, independently of intelligence, publication and metering.

The existing central operational-sync owner accepts a closed injected continuation
adapter for cold-start/reconnect scheduling and its existing queue timer. Intelligence
activity is separately typed and excluded from Ledger UI counts. No second scheduler
or default provider/startup factory is installed. All three waits and pass completion
survive file restart; RUNNING/UNKNOWN and queue retries require exact recovery rather
than redispatch. Executor/usage/router seams run outside Account gates and transactions;
local installation revalidates retained pins, and canceled/stale tasks preserve late
responsibility. Runtime/provider gates remain CLOSED. See the
[C2 report](architecture/TRIP_CHECKPOINT_14_AGENT_C2_CONTINUATION_RUNTIME_REPORT.md).

## CP14 A2 synthetic orchestration (real dispatch closed)

The C2 wake adapter can admit a decision-only outbound route; wake never invokes
the executor. Explicit harness execution requires local attempt admission, exact
Server83 reservation+durable START, fresh local/server authorization and eligibility,
and verification that the real dispatch root remains CLOSED. After asynchronous
synthetic-start work, exact call/START, server eligibility and retained identity are
rechecked, followed by a final local attempt/task/fence/Trip admission CAS. Only
successful COMMIT and synchronous Account-gate release hand off to the fake, with
no further admission await. Failure retains START/synthetic responsibility and
admits no retry/fallback proof. Every injected I/O seam runs outside SQLite
transactions and the Account apply gate. No new scheduler,
queue kind, central timer, startup factory or retry worker is installed.

The test-only harness retains result/usage before completion metering. Meter failure
leaves success/result intact with COMPLETION_PENDING; recovery and installation never
call the fake again. Lost START acknowledgement can recover only the exact durable
call/START plus positive synthetic undispatched proof, with C2 NOT_STARTED CAS.
Possible execution, timeout, missing callbacks and queue/lease retry preserve exact
recovery responsibility. Only admitted terminal failure can create a new linked
attempt/call; UNKNOWN cannot auto-fallback. Shadows never become current, install,
or consume active attempt/attention bounds. Account generation and C2 installation
pins still fence A→B→A, revoked Trip and stale Run/Candidate/Event observations.

These are **CLOSED SYNTHETIC EXECUTION ACCEPTANCE** facts. Real dispatch remains
Server83-authorized only and structurally closed; synthetic observations never
write another real dispatch authority or production usage ledger. See the
[A2 report](architecture/TRIP_CHECKPOINT_14_AGENT_A2_OUTBOUND_RUNTIME_REPORT.md).

## CP14 B2 inbound replay and local preparation (activation closed)

B2 adds no scheduler or local authority. Server83 retains external package,
invocation and confirmed-decision responsibility; admitted private material and
CP13B publication refs support exact proposal replay without the external client
resending evidence. Missing exact material fails closed. Refresh uses a new admitted
review_version, while exact completed-invocation and sealed-decision recovery
preserves historical facts and current authorization fences ordinary disclosure.

For every NEW ACCEPT/REJECT/DEFER, custody preparation and protected authentication
complete before final current-package and CP13B owning admission. A read-only owning
pin/revision transaction releases the Account gate synchronously into the exact
Server83 reservation call; no local transaction spans remote I/O. Stale final pins
return the existing review-refresh error without a decision or CP13A preparation.
Sealed historical recovery bypasses this NEW-decision gate and remains reauthorized.

After a real OTR_USER ACCEPT, Server83 decision IDs precede existing CP13A local
preparation. Preparation response loss recovers the same persisted Confirmation,
slot, Input map and C_PREPARE_CONFIRMATION operation after SQLite reopen. If exact
preparation evidence is absent after an uncertain decision reservation, report
UNKNOWN; do not repeat preparation or allocate replacements. Canonical response
loss follows unchanged CP13A receipt/recovery, never B2 direct Event writes.

`sync_operations` remains the sole scheduler and all five C denials remain closed.
Server/package/prepare acceptance does not assert canonical Event acceptance.
No automatic A2 enrichment, OTR model cost or public/OAuth/provider activation.

## CP14 final cross-path closure

[Final integration acceptance](architecture/TRIP_CHECKPOINT_14_FINAL_INTEGRATION_REPORT.md)
installs the existing C2 scheduler alongside inbound B2, including after SQLite reopen:
proposal and authenticated ACCEPT create no outbound task, wake, reservation or model
usage. A same-UUID package/task Account A→B→A test preserves independent responsibility
and invalidates old Account generations. Existing C2/A2 restart, UNKNOWN and final
admission races remain passing. Queue COMPLETED means reevaluation-pass completion;
domain attention/debug facts retain execution, metering, installation and review state.
No generic pending-sync or Ledger success substitutes for those facts. No new scheduler,
startup wiring, recovery policy, UI or notification delivery is introduced.

## CP15B CLOSED Flight dispatch handoff

The remote executor is an injected implementation on the existing continuation
worker seam. `sync_operations` remains the sole scheduler. No live factory is
installed. The synthetic TEST harness remains separate and production-unreachable.

Async request custody/secret readiness precedes protected reserve+START+hold and
exact START recovery. The existing repository repeats Account generation, current
material/Trip/owning admission and task/attempt/publication CAS locally. COMMIT and
Account-gate release precede synchronous handoff to protected mark-dispatch. Only
a durable MAY_HAVE_STARTED/RUNNING ACK permits one fixture transport; no network
I/O occurs under SQLite/Account/SQL transactions. Independent server freshness
checks reject pre-mark kill, deselection, grant/scope/Trip changes or failed budget.

Lost ACK, response loss, timeout, cancel after possible dispatch and host recovery
never establish nonexecution. UNKNOWN keeps its hold; queue/lease retries cannot
redispatch the same attempt. Durable private result custody precedes metering and
local installation. Meter loss retains the result for exact recovery/installation,
not re-execution. Post-mark Account changes fence publication while responsibility
and usage remain associated with the original Account. Holds retain their UTC
admission day across midnight and never auto-refund on missing usage/failure.

Only an explicitly bounded new same-provider attempt with trusted terminal FAILED
predecessor, durable completion, C2 responsibility closure and fresh policy/budget/
privacy/config admission can qualify. Default selected retry bound is one; no
automatic repair prompt, shadow or commercial fallback is installed. Five C denials
and CP13A canonical authority remain unchanged.

CP15B F1–F4: private custody recovery completes before current owning disclosure
admission. Exact current task/attempt/result and Account/Trip/material authority
are rechecked after custody/hash awaits; a final generation fence precedes evidence
return without another await. Installation keeps its independent existing fence.
Denied disclosure never erases retained responsibility or creates execution work.
SQL mark serializes Trip/membership authorization using existing C/Trip lock order;
winning mark retains possible-execution responsibility after later revoke. Immutable
holds retain digest-bound executing pins and mark checks current Security selection.
Schedule-derived costs are estimates; missing/ambiguous billing remains UNKNOWN.

## CP15B-LIVE-W CLOSED host transport and retained recovery

The existing C2 executor seam can be composed explicitly in a private DEV host;
`sync_operations` remains the sole scheduler. Startup provisions no workload/session
and stays CLOSED; no background poll, second worker, queue draining or inbound→
outbound activation is added. Host transport/one-shot gates cannot override Server84.

One retained acceptance identity plus Server84 fresh mark CAS fences restart. Lost
mark ACK, MAY_HAVE_STARTED and UNKNOWN never resend. Durable raw response precedes
parsing/result retention/metering/installation. After host interruption, exact raw
recovery revalidates call/request/config and current Account/Trip/material authority
and reuses pure parsing, original-span rebinding and CP13B; it never invokes transport.
F1's post-custody disclosure and independent installation fences remain mandatory.
Missing usage remains UNKNOWN, calculated schedule cost remains ESTIMATED and model
witness rejection never deletes incurred usage. No monetary policy is activated.

## Capture C2 local intake and recovery

Authenticated offline intake uses the current local Account/generation and SQLite
only. One data operation freezes Add N, registers the entire roster before native
reader I/O, retains the first verified content pin, then commits each CP11 original
and Input binding in one transaction. Reader I/O occurs outside the apply gate.
Known acquisition/quota failures retain safe item facts; uncertain writes require
exact submission-key/Input readback before any retry. Failed readback never proves
absence. Retained recovery actions keep their original request through lost ACK.

Hide/unmount does not cancel local durable work or delete accepted evidence. Process
termination stops transient execution; the registered same Job is available through
scoped list/read/reopen, with explicit local resume rather than a new scheduler.
Accepted items need no temporary URI. Pinned resume requires verified original
bytes; unpinned reacquisition is a new explicit submission with immutable lineage.
All phases retain one Account-generation fence; fresh A may reopen A's Job after
A→B→A, while old callbacks/actions cannot regain authority. No Source/Run/queue,
provider, upload, automatic startup/reconnect task or canonical mutation is added.
C3 Activity discovery is still deferred.

## CP-UX-01 local Camera capture (2026-10-15)

Camera uses the existing local C3 byte retention and durable submission/recovery path. Native permission denial, cancellation, stale picker completion and Account changes must preserve the existing draft and cannot create a Batch. SQLite64 migration and source compatibility require isolated preservation/cold/replay validation before normal App startup is allowed to upgrade. No background upload, sync model or pre-submit process-death guarantee is added.


## Local Person edits and removal

The Account/Trip-scoped context cache carries the last known authoring capability
and Person version. A successful local save enqueues the exact Person command in
the shared queue and updates the People roster from the durable intent. A definite
rejection restores the original projection and shows an actionable sync state.
An ambiguous send recovers the original immutable receipt before making further
changes to that Person. SQLite and Cloud retain the stable Person ID for Ledger
and historical references. Account switches and revoked Trip authority invalidate
access to the edit context.

### Private PDF promotion candidate

Explicitly selected accepted owner imports use DOCUMENT_ORIGINAL_V21 on
the existing sync_operations queue. The target claim is fenced by active
account, trip, document version, digest and expected Core revision. A normal
online wake can resume after process loss. Check status before replay.
SERVER_VERIFIED requires authenticated independent original readback.
Retain the original through all outcomes and reconcile through Core.
Shared downloads remain memory-only. Device storage pressure may evict
owner copies. Reconcile the download index after an interruption.

### Local managed copies

Use a private cache index in SQLite 97. It references transient random file
IDs under a dedicated Expo cache directory. Only successful, digest-verified
downloads with a matching current Core certificate can publish a local
reference. Access requires an exact source, content, receipt, revision and
account match. Protect sole Import originals by keeping them out of this
store. Clear a cache reference before removing its bytes. The first private
rollout only caches owner downloads. Shared leases stay disabled until
authenticated grant expiry, revocation and membership generation are available.

### Document promotion replay

New explicit promotions derive an operation ID from the existing private
Import document identity and the canonical upload descriptor digest. Two
devices starting from the same accepted revision reconcile one operation.
Previously queued IDs stay unchanged. A changed request or an independent
collision must stop in conflict without replacing a bound original.
An existing shared, hidden, foreign or otherwise incompatible deterministic
Import document cannot serve as the target of a new private import.

### Personal PDF directory · private candidate

On a visible Inbox for an opted-in adopted QA account, load SQLite first and
refresh metadata in the background. Require one stable, ordered snapshot across
all pages and the original account generation before replacing the mirror in a
transaction. Failed or interrupted reads leave the previous directory intact.
Remove obsolete managed downloads only after commit. Fetch bytes on demand
with authenticated readback and the existing cache integrity checks. Never
infer upload consent from discovery of a local Capture.

A user action on a retained Inbox PDF may queue DOCUMENT_ORIGINAL_V21
with a null trip and base version, keyed by account, Capture UUID and the
descriptor digest. It uses the same claims, deadlines, retry and receipt
lookup as trip uploads. A new personal upload cannot be a promotion or
carry any trip links. On each handoff revalidate the local account,
Capture state and identity. Mark complete only after verified binary
readback. A private copy is never created by scanning earlier captures.

# OTR Mobile 2.0 Architecture Proposal

## Existing itinerary item editors in Sheets

Existing item details keep their read routes and open the qualified editor as the
first screen of the same itinerary Sheet stack. The originating detail owns the
opened draft, item revision, permissions, and save outcome. The Sheet confirms
return to that detail before publishing a successful edit. The unified Sheet is the standard presentation and requires no environment switch.
The original presentation remains available to internal callers when they need a
local fallback.

## Hosted itinerary transport type

Hosted P5 uses the existing transport types in a Sheet child. A choice updates
the same unsaved P5 draft only after returning to its editor. The standalone
fallback retains its existing native choice actions.

## Itinerary scan source presentation

The hosted manual itinerary editor opens the existing form-scan source choices as a
child of its Sheet stack. A system picker opens only after the child has popped to
its owning editor. Legacy editors keep their existing chooser. Material eligibility,
review, and application stay with the original form. Cancelling a system picker
preserves any prior staged material and review.

## Summary

Use React Native with Expo, TypeScript, Expo Router, Expo Development Builds, SQLite, a repository layer, and a dedicated sync engine. The local database is the primary data source for the mobile app. App launch is offline-tolerant: a valid local session opens the app immediately, while cloud session refresh runs silently in the background. The OTR Backend API is the synchronization and authorization boundary. Supabase remains behind the backend and must not appear in feature or UI code.

## Proposed Directory Structure

```text
src/
  app/                 Expo Router routes and navigation shells
  features/            Today, itinerary, ledger, tickets, capture, trips, settings
  domain/              Pure domain types, validation, calculations, policies
  data/
    api/               OTR Backend API client and endpoint modules
    db/                SQLite schema, migrations, query helpers
    repositories/      Feature-facing read/write interfaces
    sync/              Mutation queue, pull sync, conflict handling
  native/              Native capability adapters
  components/          Shared UI primitives
  hooks/               Shared hooks
  utils/               Small platform-neutral utilities
  types/               Cross-cutting TypeScript types
```

Feature modules may compose UI, hooks, and repositories. Domain modules must not import UI, SQLite, Expo APIs, or API clients. Repositories coordinate local reads/writes and enqueue sync operations.

## Application Sheet navigation

Ledger Analysis date, category, excluded expenses and chart period summaries
share the QA Sheet. Selection returns to the original Analysis scope. Expense
detail and period search open after the Sheet returns to the original report.

Ledger and Settlement share the same Journey selector. In QA the chooser uses
the common Sheet and the existing eligible Journey sections. A successful read
returns to the owning Ledger route. Failed or stale selections preserve the
current Ledger context. The Ledger Add Expense action belongs to the focused
screen and uses its committed Journey projection for the actor check and the
new draft. A retiring or unresolved projection cannot open a draft.

Day insertion can open the shared manual itinerary chooser directly. The
displayed date and suggested time come from the existing Day insertion
calculation, and the owning editor still controls local Save and recovery.

The expense editor can present currency, date, category and sharing fields
in the shared QA Sheet. Results apply after the Sheet returns to the same editor
and update its current draft. The existing Expense Save and allocation
contracts still own persistence.

### Import manual fallback

When both Import and manual-itinerary QA flags are enabled, the existing Import
Results fallback opens the authorized Trip and itinerary family inside the same
Sheet. Back restores the original Batch. A confirmed manual itinerary Save uses
the original editor, repository and Operation, then returns to that Batch
without changing its execution, materials or review state. Flag-off routes
retain the legacy handoff.

## Canonical Trip Person foundation

A1-I1 uses `journey_members.id` as the Trip-scoped `TripPersonId`, distinct from
Account identity and access. The minimal domain contract and account-scoped local
read boundary reuse `ledger_members`; Expense Participant remains Expense-specific.
Future Booking/Itinerary participation uses the same Person ID. Current permissions,
linking and roles are unchanged. See the
[A1-I1 report](architecture/TRIP_CANONICAL_A1_I1_REPORT.md) for the implementation,
projection limitations and review gate; the A1-D document remains a design record.

A1-I2A adds protected server participation state/revision and a nullable observation
pair in the existing SQLite Member cache (migration 42). Bootstrap emits the pair;
hydration preserves omitted/older observations and rejects contradictory equal
revisions atomically. `TripPerson.participation` exposes the observation or `null`
without filtering the complete list or deriving permissions. The reserved private
writer has no executable write path; lifecycle commands and freshness remain
outside this checkpoint. See the [A1-I2A report](architecture/TRIP_CANONICAL_A1_I2A_REPORT.md).
Implementation is complete with human and independent review pending.

A1-I2B2 implements the accepted participation snapshot contract: a service-only,
read-only SQL aggregate supplies the complete Member set; the shared Ledger cursor
uses v2 with fingerprint v1. SQLite migration 43 stores an Account/Trip completeness
certificate in `ledger_sync_cursors`. Bootstrap and verified pages commit rows,
actor/certificate and cursor atomically under a narrow Account-transition gate.
Legacy responses preserve known observations without claiming verification.
Private-payment cursor v1 and financial/temporal/source semantics are unchanged.
See the [I2B2 implementation report](architecture/TRIP_CANONICAL_A1_I2B2_IMPLEMENTATION_REPORT.md).
Status is implementation complete, review pending; device acceptance remains I2B3.

## React Native / Expo Setup

iOS builds with Xcode 27 enable UIKit scene lifecycle through the official
`expo-build-properties` `ios.enableSceneSupport` setting (Expo >=57.0.23,
build-properties >=57.0.20). Native output remains prebuild-generated; no custom
SceneDelegate is maintained. This is an OS startup compatibility change, not a
change to local auth, repositories, or synchronization.

Use Expo with Development Builds and prebuild support from day one. Expo Go is useful for simple iteration but must not define the architecture because future work may need Swift, Kotlin, Background URLSession, WorkManager, PhotoKit, MediaStore, nearby transfer, and custom file handling.

Recommended baseline:

- React Native through Expo SDK.
- TypeScript strict mode.
- Expo Router.
- `expo-sqlite` for local database.
- `expo-file-system` for cached documents and asset references.
- `expo-network` for development diagnostics and future sync reachability checks.
- `expo-secure-store` for refresh/session tokens or encrypted token material.
- Native folders generated via prebuild when needed.

## Navigation

Do not copy OTR Web information architecture. The currently implemented Phase
1 tabs remain:

- Today.
- Expenses.
- Capture as a central/global action.
- Trip.

Tickets may surface inside Today and Trip before becoming a top-level destination.

The approved long-term bottom-navigation target is Today / Ledger / Trip /
Album. Capture becomes a global creation action when the current Capture route
and state dependencies are deliberately migrated. The bottom-tab migration is
not part of the current Global Menu and Account Switching work.

The global menu is contextual:

- fixed account/global actions: current user, Settings, Language, Log out;
- current-module secondary actions: My Ledger and Currency while Ledger is
  active;
- no ordinary-menu entries for Review, diagnostics, or remembered Dev-account
  switching.

Review remains Journey/Ledger context. Currency owns Journey settlement-currency
settings and reference-rate lookup while reusing the existing Ledger FX resolver,
cache, provider, provenance and fallback policy. Settings owns the System Health
entry and the development-gated Debug Mode control. Account remains reachable
from the current-user card, and Language remains a first-level menu action.

It does not repeat the primary bottom destinations. Missing My Trips, My
Albums, Trip Settings, or Album Settings routes are omitted rather than
represented by placeholder screens.

## Shared Sheet navigation

The staged Day calendar uses a transparent root route with a single window-width
bottom Sheet and a nested native stack. Day retains ownership of the scoped date
coverage and list jump. A date applies only after its own completed dismissal.
Closing without selecting restores the originating Day viewport unless the user
starts scrolling. The original entry and presenter remain available behind the QA gate.
The calendar outlines the Day reader's visible dates in each week row, using
the active day before a viewport is measured. A separate localized Today label
uses a reserved line below the schedule markers. Neither indicator changes
which dates are available to jump to.

Day move confirmation reuses the existing proposal and Day-owned save in
the common Sheet. The move must still belong to the originating Day and
account. Dismissal runs the existing cancel callback only after returning
to that Day, and a write in progress guards exit.

The Plan Detail document picker uses the existing scoped document Reader and
link Operation in the shared Sheet. Opening the Sheet repeats the authorized
read for the same item revision. A queued result refreshes only the original
Detail after verified return.

The default-off Import QA entry places Trip Quick Add, its Import composer and
hosted Review inside the native Sheet Stack. Existing standalone routes remain
available to the legacy callers and with the flag off. Existing capture draft,
Operation and permissions continue to belong to Capture. An external Quick Add
handoff applies only after the originating Sheet's own successful close.

My Ledger display and journey currency settings reuse the shared Ledger
picker. Choices return only to the originating report or settings entry.
The existing settings owner retains its local save or Account preview and
commit flow.

Related Updates retains the exact originating Results entry while it opens in
the Import stack. The same authorized Job returns to that Results entry.
Review and other Jobs open as children of the Updates entry. A Review opened
directly from standalone Updates has its own Sheet close and retains the
existing Review reader, permission checks and operations.

The existing Settlement review payment row can open its draft currency in
the shared Ledger picker. The original row retains the draft and its payment
submission. The selection applies only after returning to the same row.

The My Trips start chooser opens in the same QA Sheet Stack. Import pushes the
existing composer. Manual creation closes the chooser before opening the
original Trip Create workspace.

The default-off Trip Create Sheet uses the existing create workspace and draft
owner. The native Stack presents the form and its field pickers. A saved trip
opens only after the Sheet returns to its originating My Trips route.

The default-off Trip Settings Sheet retains the existing editor and save
owner. Its date selector returns a draft choice only to that editor.
The personal cover chooser uses its own Sheet route and keeps the current Trip
and Account bound through the original system Photos handoff.

Compact My Trips rows can use a disposable thumbnail in the app's private
cache directory. It is scoped to the Account or Guest workspace, Trip, asset,
and retained original identity. The repository still checks live local access
and selection. A thumbnail miss verifies the original before deriving a new
copy. This cache does not own cover selection or the original and never syncs.

For the default-off Trip Members QA entry, the roster and Add Traveler share
one native Sheet Stack. The launching Trip and Account generation own the
roster invocation. The child uses the existing editor, dismissal guard and
save callback. Directed Invite opens after the owning roster dismisses and
rechecks the exact local member. See the Sheet acceptance matrix for device
and role coverage.

Day and Trip-scoped Ledger keep their last verified presentation in bounded
memory for native section replacement. Account transitions, scoped sync
updates and Trip retirement invalidate entries. First paint can reuse the
presentation while ordinary readers qualify current data and actions. Ledger
Spending publishes independently of the settlement comparison. Journey Recap
uses one current Day destination read and shows progress on the existing button.

PDF and supported image details opened from Documents stay in the owning Sheet Stack.
The route repeats the scoped read for the exact document, Trip (when present)
and invoking Account generation. Back returns to the directory.
Documents File Info opens a hosted QA Sheet from the document list and from
Document Detail. The route repeats the existing scoped metadata read using
only the document identity and invoking account generation. Open original
uses the scoped native viewer for PDFs and supported images when the installed bridge supports it.
Share a file copy uses the system share sheet after the existing confirmation
and repository authorization.

The default-off Trip Photos QA entry presents the compact Trip Home gallery
inside the shared Sheet. The originating Trip and Account generation still own
gallery reads and local photo writes. System Photos remains a native handoff.

The hosted Quick Add itinerary editor retains its draft while date ranges,
calendar dates, time wheels and place search appear as child routes. A child applies its value
only after returning to the original editor. Standalone itinerary editors keep
their existing picker paths.

## State Strategy

Use local SQLite as durable state and repositories as the authoritative app-facing API.

Use lightweight component state for ephemeral UI state. Use TanStack Query only for repository-backed async views, cache invalidation, and stale state orchestration. It should not become the source of truth and should not talk directly to the network from UI.

Avoid Redux, MobX, XState, or a large client state framework during initialization unless a specific workflow proves it is needed.

## Local Database

SQLite is the preferred storage foundation. Keep schema explicit and migration-controlled.

Separate:

- Domain data.
- Sync metadata.
- Data sync queue.
- File upload queue.
- Photo upload queue.
- Local asset references.
- Cache.

Every syncable record should reserve space for:

- `id` as local stable UUID.
- `server_id` when known.
- `created_at`.
- `updated_at`.
- `sync_status`.
- `sync_version`.
- `deleted_at`.

Do not freeze full migration details until the data model is confirmed.

## API Layer

Mobile talks to the OTR Backend API, not directly to Supabase. The API client handles auth headers, request ids, retries for safe operations, response validation, and error normalization.

Endpoint modules live under `src/data/api/`. They should return parsed DTOs, not raw `Response` objects.

## Repository Layer

Repositories are the only feature-facing data interface. They:

- Read from SQLite.
- Write user mutations locally first.
- Enqueue sync operations.
- Expose sync status.
- Reconcile backend responses into local records.

UI must not import database helpers, API clients, or sync internals directly.

## Sync Engine

The sync engine owns initial sync, incremental pull, mutation push, idempotency, conflicts, retries, deletes, auth expiration recovery, and app restart recovery.

Sync must be durable. A page unmount must not cancel the logical operation.

## File Storage

Use local file references for downloaded tickets, PDFs, thumbnails, previews, and future photo assets. Domain records should reference local asset ids, not raw file paths where possible.

The upload lifecycle belongs to queues and workers, not screens.

Expense Attachments & Receipt Scan 1.0 evolves the existing receipt asset
repository, worker, and private storage path. A New Expense scan uses a
temporary draft file until Save; durable attachment metadata and upload intent
are committed with the Expense locally. Unconfirmed local originals are
protected. See ADR 0048 for the ownership, visibility, and future storage
provider boundary; see the Phase 1 plan under `docs/ledger/` for implementation.

The QA receipt review Sheet keeps expense draft ownership in the originating
editor. The review and its child choices are scoped to the active scan and
account. A choice applies after returning to the originating review. The
existing confirmation transfers local receipt drafts to the expense editor.
The initial receipt source opens a short Sheet and returns to its original
expense editor before handing off to the system camera, photos, or files.

## Auth

Supabase Auth remains the Phase 1 identity provider, wrapped behind a Mobile auth adapter or repository. Mobile feature code must not call Supabase Auth directly. The OTR API validates Supabase-issued identity tokens.

Authentication must be offline-tolerant. App launch must never require network re-authentication when a valid local session exists. Cached trip data remains accessible offline even if the access token has expired. Token refresh and session validation happen silently in the background. Network/auth failures pause synchronization rather than blocking app access.

Launch flow:

```text
Launch app
  -> read local session from SecureStore/Keychain
  -> if no local session, show Login
  -> if local session exists, open local app immediately
  -> show SQLite-backed cached data
  -> refresh/revalidate cloud session in background
  -> if refresh succeeds, resume sync
  -> if offline, stay in Offline Mode and keep sync paused
```

Token expiry is not the same as logout. If the access token has expired but the device has no network, the user can still read local trip data, create expenses, edit itinerary, open cached tickets, capture input, and enqueue uploads. Server mutation, cloud upload, and fetching new team data wait until auth refresh succeeds.

Only explicit server rejection, revoked or invalid refresh session, disabled account, user logout, maximum trust expiry confirmed by the server, or a clear security event may transition the app to `REAUTH_REQUIRED`.

Use secure storage for token material. Face ID or Touch ID may later be used as local device unlock, but it is separate from server authentication.

The local session model includes an explicit stable user identity. Remembered
accounts store independent secure sessions, and one account is active at a
time. A switch boundary pauses new synchronization, lets the old account's
in-flight authenticated work settle, changes the active secure session,
invalidates in-memory projections, restores only the target account's scoped
cache, and then resumes synchronization for operations owned by that account.

Device-local `user_id`, `owner_user_id`, and `local_owner_user_id` fields are
isolation metadata. They do not redefine server ownership, Journey membership,
financial ownership, or authorization. Server-confirmed Journey records remain
shared locally for every active account that has a valid cached/Backend actor
context for that Journey. Local unconfirmed records remain visible only to the
account that created them.

Internal auth states:

- `AUTHENTICATED_ONLINE`
- `AUTHENTICATED_OFFLINE`
- `REFRESHING`
- `REAUTH_REQUIRED`
- `SIGNED_OUT`

## Native Modules

Native integrations should be isolated behind `src/native/*` adapters so domain and feature code remain Android-compatible even during iOS-first validation.

Likely future adapters:

- Photos.
- Background workers.
- Maps/navigation launcher.
- File/document access.
- Nearby transfer.

## Error Handling

Normalize errors into user-safe categories:

- Offline.
- Auth expired.
- Permission denied.
- Conflict.
- Validation.
- Server unavailable.
- File unavailable.
- Unknown.

Domain validation should produce actionable field errors. Sync errors should preserve enough metadata for retry and diagnostics.

## Logging

Use a small logging abstraction with levels and redaction. It should support local development output and future remote diagnostics. Never log tokens, booking QR payloads, full document text, or private expense notes by default.

## Analytics Placeholder

Create an analytics adapter later, but do not wire a vendor during initialization. Track only product-critical events once privacy policy and consent are clear.

## Environment Management

Use checked-in examples for environment variables, platform-specific app config, and API base URLs. Secrets must stay out of Git.

Proposed environments:

- Local development.
- Preview/staging backend.
- Production backend.

## Dependency Proposal

Core dependencies to evaluate during initialization:

- Expo SDK: stable React Native distribution and native config.
- Expo Router: file-based native navigation aligned with Expo.
- TypeScript: domain safety and DTO contracts.
- ESLint and Prettier: consistent multi-agent edits.
- `expo-sqlite`: official Expo SQLite path.
- TanStack Query: async view orchestration above repositories.
- Zod: runtime validation for API DTOs and parser outputs.
- Vitest or Jest: unit tests for domain/repository logic.
- React Native Testing Library: UI behavior tests once screens begin.

Keep package count small. Prefer official Expo modules and widely adopted libraries.

## CP14 persistence authority split (closed)

The approved [preflight](architecture/CP14_PERSISTENCE_CONTROL_PLANE_PREFLIGHT.md)
and [ADR](adr/2026-10-06-cp14-persistence-authority-split.md) govern Server83/SQLite50.
The owner's [VerifiedCallContextV1 clarification](architecture/CP14_VERIFIED_CALL_CONTEXT_V1.txt)
sets authentication at an injectable trusted gateway and durable authorization at
fixed SQL roots reached only through exact dedicated sessions. Private NOLOGIN
function owners/gateways have no runtime membership or canonical mutation edge.
Trusted database-owner administration remains outside the application guarantee.

Local continuation responsibility uses the existing Account gate and sole sync
queue; server call/usage responsibility has no worker lease. Closed repositories
and synthetic tests install these boundaries without activating adapters, HTTP
routes, secret resolution, live material custody, Admin UI or customer charging.

## CP14 final integration / closure

The [final integration report](architecture/TRIP_CHECKPOINT_14_FINAL_INTEGRATION_REPORT.md)
proves accepted Persistence → C2 → A2 → B2 together at exact base
`cbd11b414a691b4f3761b02877b45ef9b11545a8`. Final targeted independent rechecks
supersede historical correction-pending verdicts; original reports remain preserved.
Server83/SQLite50, continuation, closed outbound/inbound seams, CP13B N→M/supported
augmentation, usage/cost foundation and proposal/decision separation are implemented.
Real dispatch/credentials/secrets, public ChatGPT/Claude/MCP, production OAuth/JWT,
Admin Portal, billing, participant/member augmentation, booking persistence,
CXE adaptive runtime, Product Intelligence/training and notification sending remain
unimplemented or unactivated. Independent final closure review is the next checkpoint.

## PDF V2 Source adapter preparation

A default-closed HTTP adapter reuses the existing PDF V2 original verification,
derived registration and seal authorities. It adds no independent Source, Task,
Auth or worker authority. The parent Backend owns normal bearer authentication
and delegates only the three exact PDF metadata routes; its optional port is
absent by default and therefore fails closed. Worker/runtime composition remains
absent until the bounded
worker/custody/profile path and exact protected eligibility are qualified. The
adapter handles scoped metadata only; originals retain their existing custody.

The local Documents original viewer may open through the native adapter only when
its exact version-2 three-argument/token-close contract is advertised and both
methods exist. Older unversioned binaries remain closed in ordinary builds; the
explicit paired QA fallback is retained for already-qualified lifecycle fixtures.
This is local scoped custody reading, not PDF/OCR interpretation, cloud retention,
sharing or Source authority.

PDF execution preparation reuses the fixed qpdf-poppler worker through a private
Unix-socket, parse-only transport candidate. The Backend image cannot currently
launch Docker; the candidate does not expose the Docker socket to Backend or add
Source/Task authority. Only bytes and bounded producer output cross this port;
existing original rereads, output validation and owning SQL still decide proof.
No listener/startup, host mount or service activation is installed. A future host
execution/mount change requires its exact protected deployment review and approval.

The Ledger QA Sheet presents transaction date confirmation from Expense Detail and the two Settlement entry points. The parent supplies the expense and Journey scope, and the same repository operation confirms the date. The compatibility route remains available when the Sheet gate is off.

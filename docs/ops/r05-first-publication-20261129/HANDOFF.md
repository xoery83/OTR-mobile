# R05 · First Guest Adoption publication

Base remote main `9bf482d55e16148783ddf9fe242f2c87e882b09f`, with accepted recovery
candidate `9157dc875`. Branch `codex/r05-first-publication-20261129`.

## Execution

1. Auth freezes the whole Guest source and obtains an exact prepared recovery/4
   checkpoint through the existing Capture/Auth preparation and registry checks.
   Provisional verification is scoped to that Guest and confirmed target Account.
2. The existing Core publication routes accept the already frozen contract v2
   when explicitly negotiated with `X-OTR-Guest-Adoption-Version: 2`. The stage
   accepts the already specified composite plan/3, exact typed source/2 and
   unchanged Draft/Capture checkpoint. The finite QA runtime additionally
   requires an independent trusted pin.
3. The existing atomic publisher maps the actual target Owner Person, executes
   the ordinary Trip, Person, metadata and P1 commands in the same held
   transaction, and commits the v2 receipt to the same immutable journal.
   The source and target Trip/Item IDs and the original Operation IDs stay fixed.
   The executor verifies the receipt's preparation, plan, coverage and owning
   status pointer before COMMIT. A lost COMMIT response remains UNKNOWN.
4. The existing `publish-requested` file pins the original v2 request before
   the first send. A rebuilt controller uses only status and receipt after that
   marker exists, including NOT_FOUND and IN_PROGRESS. The marker is never
   replaced and a later controller cannot dispatch another adoption.
5. Native resumes through `createGuestCaptureAdoptionRecovery` and its optional
   `publication` attached to `createGuestAdoptionTransport(...).v2`. Use the
   existing verified v2 Core restore and Capture/Draft readers. Session
   installation continues to require the real Account transition lease,
   same Guest and provisional target, original receipt, readback and completion
   of local restoration. Keep source bytes and Guest data until ownership and
   restoration are confirmed.

## Exact interfaces and qualification

| Owner | Integration |
| --- | --- |
| Auth / Native V2 | Before the first call, keep the actual Guest frozen and call `prepare` with the existing full qualified partition. Use the optional `publication.publish(preflight, confirmedAccountId)` or `publication.recover()` over the same checkpoint. After the original PUBLISHED receipt, use `restoreGuestAdoptionV2` with the normal discovery/core reads, finish existing Draft/Capture readback, and compare the cache under the existing Account transition lease. The existing v1 launch controller stays available. Final native v2 Session wiring requires the owning App transition composition. |
| Import / Capture | Drafts, local source custody, non-executable Pending and prospective Document IDs stay with the existing restoration module. The original verified Core Operation/Item and existing formal Document/Source relationship reader from `9157dc875` remains available for exact, already-owned evidence. The existing handoff/1 codec still has an empty-only `retainedRecovery`. It therefore cannot safely publish a mixed dataset containing already attempted Source/Task work. Original Source-specific receipt and coverage is the remaining owning interface. Keep UNKNOWN and its original IDs, and leave source data intact. No attachment is silently dropped or claimed cloud-published. |
| Root2 / Core | `guest-adoption-v2.local.sql` is guarded for the disposable fixture. It keeps principals, schema/tables, ACL and triggers and changes the exact version checks in existing functions plus the version constraints of two existing tables. A separate exact live preimage/postimage and rollback package must be prepared before a protected DEV install. Neither SQL nor runtime is activated here. For a finite test supply original QA `accountId`, `sourceGuestLocalId`, `expiresAt`, plus `v2` pin with `adoptionId`, `inventorySha256`, `preparationSha256`, `projectionSha256`, `registrySha256` from independently verified frozen bytes. Never provision from request-supplied digests. Reads stay bound after the write deadline. |

The server projection remains the previously approved Trip/Person/P1 subset.
Existing remotely published Document/Source identities can be verified only
with their actual owning readers. This candidate does not transfer ownership of
existing cloud objects or move other unsupported Guest Core families.

## Simplification

Reuse the existing publisher, same transaction scope, staging, journal, status
and receipt routes, and immutable local publication marker. There is no second
census, registry, queue, table, runtime service or new contract version. Remove
the legacy fileless and no-live-drafts restrictions only from a qualified v2
partition. Drafts and local Capture custody are still local, carry their
original identity, and never silently trigger cloud submission. The v1 branch
keeps its existing constraints.

## Evidence and limits

- 281 focused tests across 16 suites passed. Full TypeScript, scoped lint,
  git diff check and the Capture Backend build passed. The missing runtime/type
  packages were restored in this worktree from the unchanged root and MCP
  lockfiles using cached, integrity-verified archives.

- Isolated application composition starts with a v2 frozen fixture containing a
  retained attachment, Pending input, a draft, and a P1 intent. It verifies the
  actual Core command and target Person, original Item/Operation identity,
  response loss with no republish, terminal status/receipt lookup, Core
  collection validation, and reopening the real target SQLite attachment.
  The test uses synthetic held owning ports and a synthetic terminal response.
- The in-process PostgreSQL runner exercised the actual SQL grant, stage, scope,
  publication and receipt-journal definitions on fresh synthetic relations. It
  checked the default disposable guard, v2 first publish, a single formal
  receipt, canonical hash, original Operation witness, independent status and
  receipt, cross-Account rejection and v1/v2 mismatch. Owning rows were seeded
  in that fixture, and only the historical test database name was adapted to
  PGlite. This does not constitute a run against the complete Core PG schema.
- The complete isolated Core fixture is unavailable while the local Colima
  volume is unmounted. Real first adoption from Native through the full owning
  PostgreSQL adapters, formal Source/Document coverage for attempted work and
  installed Session remain pending. No Hosted/DEV/real-account execution.

Beta/TestFlight NO GO.

## Native integration of the live freeze

The existing inventory freeze now lists retained Import submission files and
verifies an inert Capture manifest through the same already-open Guest SQLite
connection. The freeze is checked across the read and covers orphan and pending
intent files. Attempted work requires its owning receipt before qualification.
The cold source verifier opens a private native copy under the same basename, with
WAL or rollback journal when present. SQLite opens the copy only, and the source
files are checked before and after copying. The local Capture manifest preserves
its existing IDs, original bytes and relationships. The full owning Manifest,
original receipts and normal Session composition remain pending.

### Normal authenticated v2 startup

The sustained v3 Capture Backend mounts ordinary v2 and read-only v1 status
and receipt over the existing Core connection and journal. Old v3 mounts still
parse with or without `guestAdoption`. The field has no effect. The ordinary
path needs no mount edit. A missing owning PostgreSQL function returns an
unavailable response through the existing boundary. Database policy owns fresh
grant, stage and publication. Cancellation and terminal reads retain their
original grant and receipt rules.

An explicitly configured legacy finite runtime retains its original scope,
including recovery after expiry. Expiry never switches it to ordinary access.
An orphaned legacy scope leaves adoption unavailable. Keep the original finite
configuration until the Hosted writer verifies the window is closed and every
unfinished v1 attempt has reached a terminal state through its existing route.
Close the database write policy and retire the old selector and scope before
cutting over from that finite deployment.

The server verifies the submitted canonical records, registry compatibility,
Capture and P1 references, counts, request hashes and the original grant.
The phone checks its complete frozen workspace before submitting. Private
device SQLite remains under the device's own verification.

The publisher only creates new Trips for the authenticated Account. Trip Create,
People and subsequent Core mutations still run in the same locked transaction
using the sealed plan and existing ownership/CAS checks. The owning Trip CREATE
function rejects a duplicate creation Operation from the composite even if an
ordinary CREATE won concurrently after the new-Trip check. The normal Trip
gateway and the adoption journal retain their respective original replay paths.
Capture files and drafts remain local custody. The plan does not authorize
publishing attempted external Source/Task entries.

Two synthetic normal Accounts use the same route to obtain and seal separately
bound grants. Wrong target, registry mismatch and unknown registry version do
not reach seal. The ordinary imported-P1 executor test uses the normal
submission policy and retains the same target Item, original receipt, lost
response recovery and cold Capture readback. The SQL source remains a
disposable candidate. For actual operation, Root2 needs the owning composite
grant, stage, publish, status, receipt and cancel functions, their v2 journal
constraints, the principal patch including the duplicate Trip CREATE fence,
and the existing database policy enabled within the authorized scope. Runtime
startup does not query or enable the policy. Use the ordinary Account route
for Unified DEV acceptance after the paired Capture and SQL deployment. The
finite selector is needed only to finish an existing finite operation before
retiring that deployment. Do not create a new finite scope for first adoption.

Main 6894154a already includes the frozen Capture source, normal v2 preparation,
publication recovery and private Draft restoration. The old cold-source branch
ad7841d9 uses earlier versions of the same workspace and tests and should stay
out of the release. Five focused tests on the current code passed, including
normal login with and without a Capture composer draft against separate Guest
and target SQLite databases, frozen file inventory, and missing-marker recovery.
The tests use synthetic server ports. Hosted first publication, its independent
original receipt, and a real Account Session after recovery remain open.

A FULL original P1 Core receipt can give the committed revision of its exact
Item via `targetVector`. Verify the operation and receipt digest from the
publication journal and its target Item before consuming it. A CREATE receipt
describes the created revision only. Later frozen edits can advance that
revision, and an unsent v1 EDIT draft has no recorded source revision. Continue
to compare the mapped full editor baseline and use the independently accepted
target revision for ordinary Save CAS. No additional runtime condition.

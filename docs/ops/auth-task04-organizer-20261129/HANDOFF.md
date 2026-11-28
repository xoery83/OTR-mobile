# Auth Task04 — Organizer and Membership Integration

**Local Auth implementation / scoped independent review PASS; whole R03/R07/R08
PARTIAL. Beta/TestFlight NO GO.** No Hosted connection, protected SQL installation,
formal role/invite/removal, Provider, Session or Main merge/push occurred.

## Fixed sources and ownership

- Continue accepted Auth `833eb435f` in its existing worktree/branch.
- Root1 `a20a6efab335c894071c9234f10c8ecc75f8bda5`, parent Main `33aa27567`,
  consumed as `f1b5bdb7c`. Only current-state text needed conflict reconciliation.
- Root1 follow-up `a6d50b15936b7b69362f5b6632db1cf0784e8948`: exact Organizer SQL
  and handoff bytes reused. No Auth rewrite of Core role authority.
- Core explicitly ACKed Auth dispatcher/fixture ownership and the single `export`
  of existing `coreOrganizerReceiptSchema`. Schema contents are unchanged.
- Native V2 retains People/UI/Navigation writer ownership; source handoff sent,
  no Native UI modification or Native acceptance claimed here.

## Actual functionality

1. **Current management authority:** existing Auth dispatcher holds the Trip lock
   and validates the normal account, then consumes Root1's one Membership role
   predicate. Current Owner and delegated Organizer can issue targeted invites;
   Traveler, foreign Account/Trip, retained denial and historical creator alone
   cannot acquire management rights. No name/email/AKA binding.
2. **Coherent signed invite:** approved_by records the actual authorized issuer,
   matching the same invitation's created_by. Approval, Link, issued receipt and
   exact transaction read-state proof use this identity, instead of hardcoding
   Trip historical creator. Person/target/Trip, consent, expiry, denial and original
   Operation protections remain. Organizer demotion rejects new management but
   does not silently revoke previously lawful pending invitations or receipts.
   Core confirmed no approved automatic-invite-revocation rule. Explicit invite
   withdrawal remains the existing Owner-only SQL branch; this task does not
   expand it to arbitrary delegated cancellation. Member Removal stays Owner-only.
3. **Approval eligibility:** the existing Claim resolution transaction first binds
   trusted Actor/Trip and takes the Trip lock through the already-authorized Auth
   dispatcher. Request/CAS/effects run afterwards, in one lock order. Resolver uses
   that dispatcher's `organizer` method, not a new Reader or helper EXEC. Existing
   four choices and claimant consent remain unchanged. State/effect RPCs still
   require their actual owning storage/composition; role eligibility is not a
   claim that all four operations have executed in a real consumer.
4. **Role command recovery:** existing Member Core transport now accepts both
   approved commands, REVOKE_LINKED_MEMBER_ACCESS and SET_TRIP_ORGANIZER, and uses
   the shared original-bound receipt validator. The existing private checkpoint4
   slot exposes readMemberAccess / executeMemberAccessOnce / recoverMemberAccess /
   clearResolvedMemberAccess. No new state version, queue or persistence engine.
   A lost response stays on original Operation; recovery only GETs its receipt.
   Legacy readRemoval/executeRemovalOnce/recoverRemoval/clearResolvedRemoval remain
   strict REVOKE and reject Organizer originals. Role demotion does not call cache
   revoke; B cache invalidation still needs B's self ACCESS_LOSS after member removal.

## Actual integration failure repaired by Core

The initial isolated role fixture omitted ordinary all-Person invalidation. Adding
its canonical AFTER INSERT/UPDATE/DELETE trigger reproduced FIXTURE_GUARD_REJECTED
on the first grant: trigger advanced state during ORGANIZER proof while the old
command also expected an explicit STATE update. Sent exact RED to Core. Its a6 fix
uses the existing trigger's single increment, verifies same epoch and exactly +1
revision/accessRevision, and removes the duplicate update. Missing trigger rolls
back role and receipt. The final shared test fixture always retains this canonical
trigger; its Claim read-state exception is limited to that table, UPDATE, same
Trip/epoch, exact single increments and original transaction proof. No broad guard
bypass or synthetic success replaced the failure.

## Simplification

- Remove conflicting creator-only qualifications in the whole invite proof chain,
  reuse the same locked Membership authority. No second role or permission system.
- Reuse one Member transport, original receipt routes and existing checkpoint4 for
  both Owner operations. Retain old removal semantics without a second role queue.
- Reuse the existing disposable Core fixture across Core/Auth integration tests.
- No new user confirmation, role enum, HTTP route, Reader, server version, signing
  grant or offline optimistic role change. Scope/CAS, immutable receipt, explicit
  claimant consent and Account generation checks remain necessary protections.

## Validation and exact scope

- Initial affected Auth **171 tests / 8 files PASS**. After client checkpoint
  extension, **87 tests / 5 files PASS** (includes overlapping existing tests).
- Role/removal recovery and transport **36/36 PASS**, independently repeated.
  Includes grant/revoke boolean intent binding, UNKNOWN, old removal compatibility,
  original archive/reopen, Account generation and wrong-scope coverage.
- Final independent **33/33 PASS**: **2 actual disposable PGlite integration tests
  plus 31 Adapter tests**, none skipped. This verifies current role grant/demotion,
  no-trigger rollback, active Organizer invitation, Owner-only removal rejection,
  stale session scope rebinding, stale creator/Traveler denial, original receipt
  recovery, signed Claim after demotion, wrong issuer/target/Trip and duplicate
  original request behavior. Canonical trigger is active.
- Full repository TypeScript, scoped ESLint and diff check PASS. Independent pins
  and precise evidence boundaries: `INDEPENDENT_REVIEW.json`.

The SQL engine, transactions, role mutations, dispatcher and invalidation in the
PG tests are real local fixtures. Users and receipts are synthetic; Actor/roster
base wrappers and finite gates are isolated fixtures. No Hosted ACL qualification,
multi-connection lock contention, real iOS process or complete state/effects SQL
provider is proven. Existing controller/account-switch/cold-recovery tests do not
become a new Native-device PASS. Do not sum overlapping test runs as unique cases.

Reproduction (existing local PGlite only): set OTR_R03_PGLITE_MODULE to the installed
`/private/tmp/otr-n29-pg-runtime/node_modules/@electric-sql/pglite/dist/index.js`
and OTR_R03_MEMBER_SQL to the existing Core archived function source, then run
tripAuthOrganizer.sql.test.ts, tripCoreOrganizer.sql.test.ts and
tripClaimResolutionPg.test.ts. Private archive stays in its original location,
never copied into this delivery or Git. All databases close in finally blocks.

## Native minimum wiring

Reuse the normal authenticated Member Core transport at the existing optional
sixth argument of createMemberClaimAttemptRepository. For Owner grant/revoke,
construct Root1's existing SET_TRIP_ORGANIZER envelope from the current authorized
Person/Account binding and epoch/accessRevision; call executeMemberAccessOnce only
once. On reopening readMemberAccess → recoverMemberAccess; absent receipt is still
UNKNOWN. Refresh the normal roster/certificate after accepted role change. Do not
install an old role receipt as current management authority and do not evict Trip
cache for role demotion. Claim UI continues to consume formal eligibleActions and
canConsent; strings/canManageShared are not independent authority. Member Removal
retains its strict API and B's self access-loss path.

No new target Reader: reuse authorized Collection/Person bindings. If current
Native owning consumer cannot supply the exact linked Account and current role,
that submit stays closed. Corresponding Native source integration remains pending;
this report does not assign UI success based on a message.

## Remaining Core and formal DEV requirements

Core confirmed there is **no fixed delegated Organizer Person v2 SQL consumer**:
`2cc2d7bace4a902769717c71b3bf6f893f0c711c` is Owner-only; a20 provides the existing
v2 DTO/HTTP/PG boundary and a6 repairs role writes only. Minimum owning delivery is
same-Trip-lock current role + v2 epoch/access CAS in the normal Person command,
original Operation/receipt and Claim explicit consent/effect integration. Preserve
v1 history/receipts. Auth must not fabricate a parent or treat resolver eligibility
as permission to execute CREATE_NEW. The current Create New Person shape/normal
factory still uses the old v1 parent context, so that delegated path is not ready.

Existing Claim state/effect and General invite owning RPCs must also be qualified
and composed for the complete four-choice consumer flow; no replacement engine
was created here. Normal directed registered-account path is what the new real
PG combination actually executes.

Before any formal DEV action: Root2 must pin current Source/SQL/ACL/trigger image,
review exact forward/inverse differences for a20+a6+Auth dispatcher/proof, preserve
later Import/Parent/Guest/Member overlays, and obtain the still-required protected
installation/runtime and finite A/B execution qualification. This local SQL file
requires an explicit DISPOSABLE sentinel and is not a Hosted installation package.
No new GRANT is proposed by the Auth delta. Then Native/source integration and real
Owner→Organizer issue/approval→demote→Traveler read, Owner-only removal→B self
access-loss/cache/cold restore can be accepted. Historical finite QA windows and
original UNKNOWNs are neither extended nor replayed. Beta/TestFlight remains NO GO.

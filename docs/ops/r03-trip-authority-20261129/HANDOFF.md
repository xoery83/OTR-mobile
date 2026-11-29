# R03 Trip Owner and Organizer

Initial baseline `d78610596` and refreshed remote Main `33aa275675d1586bb795b3ff37385640f01df280`. **PARTIAL, isolated role authority implemented. Beta/TestFlight NO GO.**

## Approved role matrix

The [People product contract](../../people/design-v1-20261024/originals/OTR_People_Identity_Permissions_Product_Delta_20261024.docx) and later [Owner-only Revoke decision](../core-member-revoke-20261104/CONTRACT.md) govern this slice. `trips.created_by` stays as origin history. Current management requires the actual, uniquely linked normal Account and no retained denial. Guest, Traveler and legacy admin do not acquire Organizer authority through labels or historical receipts.

| Action | Owner | Delegated Organizer | Traveler | Delivery scope |
|---|---|---|---|---|
| Grant/revoke Organizer | Yes | No | No | Isolated Core command and immutable recovery |
| Remove a linked member | Yes | No | No | Original owning operation, retained denial and Access Loss retained |
| Add Person / Invite / Approve | Yes | Yes | No | Existing Person v2 HTTP/PG candidate reused with default-closed composition. Organizer subscription to this authority in the Person write, and the delegated Invite/Approve issuer/claim proof, remain separate integration gaps |
| Edit Trip basic information | Yes | Yes | No | Existing Metadata endpoints remain. The protected metadata write and read-base guards still bind the original creator and parent receipt |
| Edit/delete own Item | Yes | Yes | Yes within ordinary Item ACL | Existing CAS, ownership and lifecycle |
| Edit/delete another creator's Everyone Item | Yes | Yes | No | Core domain consumes explicit authority for readable WHOLE_GROUP Items. Ordinary finite write qualification and actual Native transport still require separate acceptance |
| Edit/delete another creator's non-Everyone Item | No | No | No | Existing read/privacy and ownership protections |

The Organizer bit grants no Booking, Document, Ledger, lifecycle management of the Trip, ownership transfer or Account reconnect. Current approved Account/Trip eligibility and product-specific command checks remain.

## Implemented

- Reuse `journey_members` with one optional Account-bound delegation field. Preserve its existing role enum and all Ledger and legacy membership callers. A linked identity change clears the delegation. Retained membership denial wins. One predicate over the existing Membership authority supplies both Core Actor and the existing People roster's OWNER/ORGANIZER/MEMBER display. A historical creator without the effective link has no management authority.
- Keep `POST /v2/trips/:trip/core/commands` and the existing Core Member transaction and Receipt. `SET_TRIP_ORGANIZER` uses the normal MANUAL v2 envelope, exact `TRIP_ACCESS` target and one access revision base. Payload is `{ personId, targetAccountId, coreEpoch, enabled }`. The server authenticates Actor, checks current Owner and exact active target under the original Trip lock, commits role plus Core/access revision plus receipt atomically, and keeps original receipt lookup available when writes close. NO_CHANGE leaves access revision and membership unchanged.
- Reuse existing roster data shape, normal Core version and refresh. The new Account-bound field stays inside PostgreSQL. The existing Person invalidation trigger advances both revisions once; the command verifies the successor before writing the receipt. Role changes advance the existing revision; Grant/Revoke Organizer is separate from Member Access Loss. The existing linked-member removal remains Owner-only and still revokes the affected account's cache via its own access-loss observation.
- Reuse the strict existing-Trip Person v2 envelope from `2cc2d7bac` and the same Person command/result HTTP and PG port. v2 carries the current epoch/access revision without an originating-device parent receipt; v1 retains its original fields. v2 writes remain default closed until the SQL and existing composition qualify. The prior Owner-only v2 SQL receipt stays historical evidence.

## Minimal Auth and Native consumption

- Native uses the current authorized roster and Core/access revision to show an Owner-only Organizer action. Submit online through the existing Member Core endpoint; retain the original Operation and query its original receipt on ambiguity. Refresh the existing roster and normal certificate after APPLIED or a stale conflict. Removal of a role keeps Traveler access and must not trigger trip cache eviction. Member removal still uses the original independent Access Loss path. No new offline role queue, Header, or SQLite migration.
- Auth retains existing target Account/Person, invite issuer, Registered Account, expiry, claimant consent, CAS and original receipt rules. For a future delegated issuance/approval integration, use the shared current role predicate inside the existing locked Auth transaction. The old directed-invite proof binds `approved_by` to the historical creator in its approval, claim and receipt branches. Those branches need a coordinated qualified issuer change and tests. A wrapper-level role check alone leaves that proof inconsistent. Owner-only member removal stays separate. Current C04 approval/revoke APIs were left in place.
- Native can consume Person v2 after qualification without reconstructing a local Trip Create operation. The reviewed Owner-only write SQL is a separate closed dependency. Granting a role does not by itself activate Person/Invite/Metadata. Reuse existing Metadata operations and status once the owning guards move from historical origin to current Owner/Organizer capability.

## Root2 and qualification

`organizer.local.sql` is disposable only. Before protected installation, Root2 must review live OID/definition/Owner/ACL/trigger preimages of `trip_core_member_access`, its write-proof helper, Actor scope and roster, preserve later Member/Guest/Core/Import overlays, and pin exact forward/inverse CAS. Verify the live `core_v2_person_read_invalidation` trigger and `trip_core_invalidate_actor_read()` definition, ownership and enabled state. Keep Organizer execution default false and reuse the existing finite normal synthetic Owner/Trip scope. Preserve existing SQL principals; there is no new externally callable role helper or EXEC. After any accepted operation, close the write scope and retain the compatible role Reader and immutable receipts.

Formal isolated DEV candidate sequence after separate execution authorization: Owner grants ordinary B, independent roster/access-version read and Native reopen; B reads allowed views and sees denied Owner-only operation; Owner removes only B's Organizer authority; B remains Traveler; original receipts recover without a second write. Separate qualified repetitions for existing Member Revoke and permitted Person/Invite/Metadata/Item writes establish public product acceptance. Review live RLS/trigger compatibility and deny spoofed/foreign/revoked/Guest callers. Hosted installation and genuine operations remain unverified.

## Evidence

13 focused suites, 214 tests passed on the refreshed Main baseline. Full TypeScript, scoped lint, Capture Backend build and diff check passed. Independent scoped review reported no implementation blocker and kept the owning consumer gaps above open. The isolated PostgreSQL test applies the disposable candidate over the archived Member function bodies and checked-in roster/hash functions, with synthetic users, memberships and the relevant guarded writes. It verifies a grant, current Actor and roster readback, Organizer Everyone Item domain scope, changed access revision, exact receipt recovery, stale CAS, foreign targets, direct role-write rejection, reconnect invalidation and original linked-member revoke. It does not exercise Hosted ACLs or a complete Native UI.

Trigger compatibility follow-up: Auth reproduced the first Organizer grant failing when the canonical Person invalidator ran under the Organizer proof before the command’s own state update. The candidate now lets that trigger own the advance. The isolated fixture executes the actual canonical function and trigger, confirms exactly one advance and ordinary identity invalidation, and proves the role and receipt roll back when the trigger is disabled.

## Person v2 Claim interoperability follow-up

`person-v2.local.sql` layers on the fixed Owner-v2 archived definitions and the R03 authority candidate. It keeps the existing Person command, shape and original receipts. The normal Person gateway retains the existing principal/policy check and now qualifies current Owner or Organizer. The existing Claim finalize gateway requires its private exact PERSON-stage proof for the original proposer, Trip, child request/operation and transaction, current management qualification and non-revoked Person policy. Parent Claim consent and claimant identity remain in Auth. The v1 branch stays byte-for-byte unchanged and the normal v2 result reader retains current scope and exact actor/Trip/Operation checks.

The precondition is the original epoch/access revision under the Trip lock. If a legacy v1 transaction holds the same advisory operation key, v2 fails immediately with SQLSTATE 40001 while retaining the original ID. The existing canonical Person INSERT trigger must advance both revisions exactly once before the child receipt is accepted. Missing or unexpected invalidation rolls back all effects. Direct Core Gateway writes without proof remain denied.

Isolated test `backend/src/tripCorePersonV2.sql.test.ts` uses `OTR_R03_PGLITE_MODULE`, `OTR_R03_PERSON_OWNER_SQL_DIR` pointing to the three archived `2cc2d7bac`-line definitions, and `OTR_R03_CLAIM_FINALIZE_SQL` pointing to Auth's fixed archived finalize SQL. It extracts the actual PERSON/read-state checks, injects synthetic same-transaction proof and checks rollback of Person/receipt. Auth owns the complete consent/finalize/parent receipt test. This SQL requires the disposable selector and no new grants. Root2 must qualify actual Person command/scope/receipt/read-state preimages before any separate installation; no Hosted write is authorized by this handoff.

# Auth Task05 — Membership Functional Closure

**Directed Invite / four-choice collaboration: LOCAL_FUNCTIONAL_PASS.**
Auth/Core implementation candidate and normal Claim Native ports are complete for
the tested directed path. **Whole Beta remains NO GO**: ordinary Native Add Traveler
v2 source consumption is still missing, and formal environment/device acceptance
has not run. Do not describe those two categories as the same environment blocker.

## Reuse and actual code

Parent `3b0402c8b`; same worktree, no new repository/queue/state engine/service.
Root1 `4c60e807a8cd41bcf331dcd1480ce194c714d7a9` supplies the exact existing Person
v2 SQL consumer over a6 Role authority. Auth copied its Person SQL/HANDOFF unchanged.
Read-only archived three Owner-v2 function definitions stay in their original
private directory and are never copied to Git.

Restore only these exact historical c96741c6e source files, not the old branch:
`tripClaimResolutionState.sql`, `tripClaimResolutionFinalize.sql` and
`tripDirectedInviteRead.sql`. Finalize/DirectedRead retain their historical bytes.
State deltas: central current role predicate; signed issuer source instead of
historical creator/current-issuer-role restriction; no missing General producer
pretending to verify an origin; current-Core Person context instead of a local
Trip Create receipt; explicit v1/v2 receipt namespace collision fence.

The normal runtime already composes these storage/effects through
`tripCreateRuntime.ts`. The existing Trip runtime now forwards a trusted, explicit Person v2 option through
its close guard to the Person PG port. Runtime callers still use the default closed
configuration. No new HTTP route.
The restored SQL is **source-only, default closed**, not a ready Hosted installer.

## Complete isolated user chain

A selects B from the actual prior-co-traveler Recipient Reader, not a guessed
Account UUID. B receives the real Incoming/Detail Reader result; an unrelated
Account cannot read that detail. A issues the directed invitation. B submits its
original request, and the actual current Organizer handles the four decisions:

| Decision | Real result |
|---|---|
| Confirm | Link the original unconnected Person; original receipt and authorized member read |
| Choose Another | Retain the same request, present the different stable Person, require B consent, then link |
| Create New | Prepare existing Person v2 without a device parent; after B consent, create and link with the same SQL transaction |
| Reject | Formal rejected request, no membership/read access; no optimistic join |

Identical display names are deliberately used for distinct Persons; binding always
uses the explicit UUID. New Person ID/operation are fixed in the proposal. The
original signed source and original Person are not retargeted to manufacture a
legacy proof. Current proposer must still be Owner/Organizer at Person creation.

For joined cases, real owning roster projection proves B's access. Owner grants
and removes B's Organizer bit; B remains a readable Traveler after demotion. Only
Owner then removes B's membership. B's own ACCESS_LOSS returns explicit denial,
normal roster reading fails, and old Claim receipt recovery cannot restore access.
The Person/Account historical row remains. B's other authorized historical Trip
still reads normally; target-Trip removal does not become an Account-wide purge.

## Failure, duplication and recovery

- Reopening server composition recovers the exact original receipt. Re-executing
  the same original request returns the same receipt and never duplicates a Person.
- Inject failure after child Person creation but before parent receipt: transaction
  rolls back Person and child receipt, leaves original pending revision unchanged.
  Original operation recovery is ABSENT_UNCONFIRMED; no resubmission/new ID follows.
- Withdraw the original Organizer role after its Create New proposal but before B
  consent: current-authority checks reject, no Person or link appears, and original
  request/operation are retained for reconciliation. This is distinct from the
  already-tested post-join demotion path.
- Existing Claim checkpoint codecs now accept the existing Person v1/v2 command
  and receipt unions. Historical v1 records/receipts remain decoded unchanged;
  no stored operation is silently upgraded or replayed.

## Simplification

- Existing Person v2 handles any qualified existing Trip: remove the original
  creation-device receipt restriction. Do not mint a parent or add a new issuer.
- Create New uses the existing Claim transaction proof plus current role/CAS for
  the existing Person operation. No independent Person preflight/session/queue.
- Reuse the existing create-person-context route and response version. Legacy parent
  and current Core reference are explicit exclusive variants, not parallel checks.
  Updated Native source must be paired with the prepared server response; this
  does not claim an older Native binary understands the new reference variant.
- Reuse one resolver result within the already-locked decision transaction, removing
  one duplicate permission RPC. Finalize/Person still independently enforce their
  actual write boundary; explicit correction consent, source/expiry, current role,
  CAS, immutable receipts and original-operation recovery are retained.
- Provisional/shared-read and General Link/QR are not activated or accepted by this
  directed slice. An absent optional General producer returns unverified/null.

## Verification

**6 real disposable PGlite scenarios PASS**: four decision chains, parent-receipt
rollback, and pre-consent proposer demotion. No mocked finalize/Person success.
Canonical INSERT/UPDATE invalidation, exact owning Person SQL, request/receipt
fences and actual owning Reader projection run in the local engine. Core separately
reviewed the exact same-lease/proposer/trigger boundaries: NO_BLOCKER.

**189 affected checks / 7 files PASS**; full-repository TypeScript, scoped ESLint,
UI Guard and diff check PASS. Independent review executed **8/8** (6 PG + 2 Native
ports), then re-executed the final **6/6** with real Recipient/Incoming/Detail input
and cross-Trip retained access. Exact final pins: `INDEPENDENT_REVIEW.json`.
Do not sum overlapping runs. Task04 unchanged role/recovery suites were not rerun.

Account rows, finite qualifications and base schema wrappers are synthetic local
fixtures. SQL transactions, child writes, receipts and readers are actual local
execution. These results do not prove real OAuth/OTP, Hosted ACLs, full Item/Document/
Ledger transport, multiple physical sessions, native screen gestures or App process
cold restore. Test databases close in finally; no Hosted or formal mutation occurred.

## Standalone Person v2 follow-up

An isolated HTTP request used the normal Person boundary, PG transport and fixed
Core Person SQL. The explicitly qualified Organizer wrote one Person and recovered
the original v2 receipt via GET. Default composition returned 503, the unrelated
account could not read the receipt, and demotion denied a fresh write. The test
uses an isolated read-state guard that checks the exact one-step revision shape.
Live guard and ACL evidence remains part of formal DEV qualification.

The existing runtime exposes a trusted internal option for the qualified port.
Both the inner PG port and the outer runtime wrapper preserve the option. No
server caller sets it by default. The Native V2 writer confirmed the standalone
producers and Worker remain source work on its lane.

## Native source handoff — implemented versus missing

**Implemented:** normal `app/claim-resolution.tsx` already consumes
`createClaimResolutionNativePorts` → `nativeDirectedInvitePorts`. Its Create New
callback now constructs existing Person v2 from the fresh request-bound Core
reference; Controller and command/receipt codecs accept it. Legacy parent context
still decodes. There is no navigation, UI copy/style or SQLite registry change.
Prepare only builds an intent; final SQL creation waits for approved B consent.
Account/Trip/generation guards and current-own-Person receipt readback remain.

**Still missing source:** Native V2 independently confirmed Main33aa2756 ordinary
Add Traveler ServerParentTripPeople/LocalTripWorkspace save paths and the existing
`tripPersonCloudCreateRepository.ts` worker remain v1/parent-only. Native must extend
those existing producers/worker to existing Person v2 and receipt union, preserving
original v1 operations and normal queue recovery. Request
`NATIVE-R03-PERSON-V2-CONSUME` is sent to its unique writer and registered by Native;
this is not merely a missing Hosted switch and is not claimed complete here.
No second Reader/queue or forged parent is the proposed solution.

**Acceptance pending, not missing Auth implementation:** actual Native scene and
App cold restore, source integration on fresh Main, and formal A/B DEV execution.
No protected installation, Session copy, OTP/Provider, shared deployment or Main
merge/push was performed. Guest/other Auth modules remain untouched.

## Formal DEV qualification

Root1/source integration must preserve current Import/Parent/Ledger/Guest changes.
Root2 then obtains fresh Actor/SQL/OID/ACL/trigger/runtime fingerprints and produces
an exact reviewed forward/inverse packet for existing role/Person writes and the
restored Claim state/finalize/readers. The source packet adds the previously-designed
private request/provisional/policy storage and v2 metadata on existing Claim receipts;
RLS/EXEC and live guard changes still require their own exact protected approval.
No such approval is inferred from this local task.

Only with compatible current Native+Backend, normal A/B authentication, actual
runtime qualification and effective close/restore ability may real invite→choice→
member read→Owner revoke→B access-loss/cache/cold restore be accepted. Historical
finite windows and UNKNOWNs are neither reused nor reset. Beta/TestFlight NO GO.

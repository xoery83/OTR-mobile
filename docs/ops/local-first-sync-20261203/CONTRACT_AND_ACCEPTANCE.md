# Local-first sync investigation and acceptance

Baseline Main `a4cb6177`. The Owner expanded this work from two Person conflicts
to common queue scheduling, operation lifecycle and version contracts. The
People-only recovery branch is retained for evidence and excluded from delivery.
Normal Create and Edit commit locally before any server reply, including when
offline. A user can keep entering data while the queue is working.

## Queue and version rules

- Stable business IDs and their associations identify the user's intent.
  An owning transport freezes its exact wire request and idempotency binding
  before dispatch. A claim or interrupted request is not an unsent state,
  even when a retry counter is zero. Only a demonstrated never-dispatched
  intent can first acquire a new version without superseding an old request.
- An uncertain dispatch starts with the original owning receipt or status.
  A contract-specific authoritative rejection can permit refresh and another
  qualified attempt. Typed facts and stable identity link any necessary
  successor to the original intent. An HTTP status or generic 409 is not proof
  of nonexecution. Field, permission and deleted-object conflicts are handled
  by the existing owning model.
- Same-entity work and explicit dependencies preserve ordering. A transient
  exception cannot fence an unrelated entity or another runner. Account
  generation and confirmed access loss retain their existing fences.
- The existing Trip access revision invalidates roster and permission-related
  projections. Inserting an unlinked Person increments it even though no
  Account receives access. Current v2 also uses that revision as its write CAS,
  which conflicts across different Persons. Preserve existing v1/v2 semantics
  and historical receipts. Evaluate an additive Person write that checks the
  current manager and epoch under the existing lock, enforces unique identity
  and advances existing projection revisions. Actual membership mutations and
  true Item, metadata, accounting and Settlement conflicts keep their CAS.
  No separate version counter is needed for this additive write.

## Delivery evidence

| Area | Baseline finding | Next validation |
| --- | --- | --- |
| Shared Trip and Ledger wake | A thrown child suppressed unrelated work in its Trip. A normal Trip exception suppressed the Ledger cycle, and an Expense exception suppressed independent receipt selection. | Test independent objects and lanes, dependencies, revocation, Account changes and cold resume. Each owning runner continues to check durable eligibility. |
| People / access / old Hh and Kk | Existing v2 stores the access CAS with the local request. SQLSTATE 40001 may represent stale CAS or a busy lock. Both old exact Hh/Kk results were missing at 07:53 NZDT, with stored v2 access revisions 2 and 3 and locally accepted revision 4. | Prove concurrent different Person writes with current authority, explicit revoked cases, lost responses, old readback compatibility and same Person recovery without an extra UI step. Refresh live original receipt and authority before changing either retained intent. |
| Trip Metadata and P1–P6 | Independent-wake fix only. Entity revisions and retained receipt paths remain owned by their current runners. P1 on the original iPhone has three blocked intents. Its exact eligibility is still unverified. | Test consecutive offline Create/Edit and two-device same-object changes against owning receipts. |
| Ledger / Expense / Settlement / Documents | Isolated audit found Personal Payment retries can rebuild bytes from a new local revision with an old key, and a claimed CREATE can still be coalesced. | Freeze dispatched bytes and prove cold, paused and UNKNOWN recovery, matching real receipts and unrelated queue progress. |
| Import / Guest Adoption | Main can hide a retained legacy Import Task on a cold V3 capability decision. Isolated tests also reproduce a late Account-generation confirmation write. | Preserve exact original owner and receipt selection. Verify no cross-version redispatch and preserve original Guest adoption identity and local restore. |

Real Shared DEV acceptance includes 10–20 rapid adds, consecutive trip and
expense creates/edits, full offline cold restore, concurrent different and same
objects, lost responses, typed STALE, process death, Account change, revocation
and unrelated progress after one failure. Inspect SQLite, official Server
receipts and independent readback by identity. Current results are isolated
tests. Historical originals, the approved Import deployment and Beta/TestFlight
remain at their separately recorded boundaries.

### Native Manual P1 and P6 successive edits

A new local P1 or P6 change authored against a predicted item revision records
the exact predecessor operation in the existing queue transaction. Wire
command bytes and original receipt lookups retain their existing contract.
Submit requires a positive same-scope receipt proving the child’s exact item
base. A matching numeric revision from another device cannot substitute for
the predecessor. Conflict retains the original intent and the local successor
for review. The accepted graph remains separate from the pending prediction.
Queue maintenance retains scoped predecessors while their dependents remain.

A second device with a current accepted item can author another Manual P1/P6
edit once all existing pending edits for that item replay against the accepted
graph. The fresh-device fallback still rejects incomplete Create provenance,
unprojectable commands, conflicting intents, and invalid scope. Local editing
during an unknown outcome retains the original request and dependency.

### Core dispatch interrupted before settlement

The owning worker records the original Core intent as in flight in the same
Account scope as its unexpired SQLite claim after authentication and immediately
before POST. A restarted
worker with this evidence queries the original operation and never infers
nonexecution from an absent receipt. A crash during receipt or capability
read keeps the original pre-dispatch state and can continue the same request.

The bounded Core transport distinguishes an owning `AUTH_REQUIRED` or
`INVALID_SESSION` response from a bare HTTP 401. Only the typed pre-handler
denial can clear the current marker and allow the normal authentication
refresh to continue the same original request. A later attempt receives a
new marker for the same operation. An ambiguous response keeps receipt-only
recovery.

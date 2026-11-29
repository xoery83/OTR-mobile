# R22/R23 ordinary Shared DEV closure — 30 November 2026

Owner removed Colima/Docker/cached fixtures as delivery conditions. Normal unified
Shared DEV is the formal verification path. No unlock, protected environment
start, Provider, formal write or Shared DEV request was made in this audit.

## Increment and database risk

`396ccda8641b2c6855a68cc514a32f354c7ca100` changes one Task-draft timestamp argument:
first creation uses actual preparation time; an existing Task uses its retained
creation time. Existing Task created_at/deadline values change for a fresh Task,
but SQLite schema, repository transaction, Attempt/Wake identity, PostgreSQL DTO,
function, ACL and receipt semantics do not. Ordinary V3 does not require the
old metered fixture's ModelTask/price/grant admission. There is no new PostgreSQL
behavior requiring an extra real isolated PostgreSQL test for this fix.

The positive delayed-upload HTTP/SQLite regression and its original-result cold
readback already passed. This round adds only the missing negative assertion:
a pre-existing expired, never-dispatched Task remains byte-for-field unchanged
after upload and SQLite reopen, with zero Attempts and zero Provider stub calls.
The new case PASS; the three earlier cases were skipped. This is a Task-boundary
test, not another single-TEXT formal or Provider E2E. No production code changed.

Other reviewed increments reuse existing contracts. `0bdaf3e2e` gives new v2
submits independent Candidate/Item/Operation identity while retaining v1 replay;
ordinary Item/Document commands remain unchanged. `6638b0a42` isolates receipt
read failures and preserves grouped UNKNOWN; these are client projection/review
changes. `cb85bd8b` retains the ordinary Flight lookup when AI binding is absent;
it is a consumer fallback. None introduces a PostgreSQL migration or new owning
transaction. Actual new mixed and TYPE_SCOPED use still needs the normal L3
checks below; the historical PG suite is not a prerequisite.

## Exact remaining assertions

| Normal stage | Existing evidence to reuse | Not yet proved in the current unified run / business risk |
| --- | --- | --- |
| Mixed intake/Analyze | Existing V3 Intake/Materials/Review contracts, fixed real S14 three-input hashes, delayed-upload regression and historical B1 formats | One ordinary new Batch retains PDF/PNG/text together; correct source membership; only one original Task/Attempt/dispatch. Missing material, lost source association or repeated paid work must not be hidden. |
| P2–P5 TYPE_SCOPED | Phase B historical provider harness; current four real fixture encoding/request checks; current form population/transport cases | Each normal form's actual Analyze returns only evidenced fields and all distinct objects, retains permitted windows/unknown values as such, never invents identity/time/type or overwrites user edits. Historical harness is not current Native PASS. |
| Review/Confirm | Existing NEW/LINK/field completion/conflict/UNKNOWN tests and independent source review | User can read originals, inspect/edit results, cancel or explicitly confirm. Independent same-booking objects remain independent; a failing/UNKNOWN sibling cannot silently certify or replace another. |
| Original Save | Historical BETA09 Create/Link receipts, historical B1 associations and unchanged ordinary Core Save/queue contracts | Each newly confirmed Item and intended Document relation uses its own original operation and gets owning acceptance. Local Save, enqueue or Task PUBLISHED alone is insufficient. No new commercial Booking/Ticket authority is inferred. |
| Independent readback/batch outcome | Existing immutable receipt validation and accepted Item/Document relation readers | Read original operation receipts plus actual accepted Item/Document/active edges through an independent normal owning read. Per-item/relation state must match. Only all verified outcomes justify complete; partial/UNKNOWN stays partial/UNKNOWN. UI counts/SQLite alone cannot certify it. |
| Cold recovery | Existing BETA09/B1 cold evidence and current deterministic Task/operation/original-store recovery tests | After actual Native process restart, same account reopens the same Batch/Task/operations and original bytes. No auto re-Analyze, replacement ID or duplicate Item. Wrong account/revoked scope cannot disclose results. Saved TYPE_SCOPED originals remain readable on their correct Items. |

Reusing historical BETA09 is mandatory; do not resubmit it. Historical B1 multi-
format evidence remains scoped to its own run. No new historical Golden Slice,
all-format suite or fresh commercial relationship mutation is added here.

## Minimum normal execution and owning readback

Native pins the installed unified source/build and an actually legitimate
synthetic normal Account/Trip. Historical iPhone16 evidence is not a current
Session or write grant; R15/Journey acceptance fixtures are not substitutes.
Root2 only requalifies the existing service/ordinary profile, decoder, actual
flags and approved Provider/operation scope, using its existing close/restore.
No old QA grant, price-table signing or ModelTask admission is a product gate.

Start with the existing S14 mixed files through ordinary Capture. Open the
normal Results/Review, inspect precision and material associations, explicitly
Confirm/Save only approved outcomes. Independently read each original owning
receipt and current Item/Document edge before checking batch completion. Cold
reopen those same IDs. P2–P5 then use their ordinary form Analyze/Review/Save
and Item Documents under the same approved bound. A separate privileged PG
test or new endpoint is not required for this unchanged Save contract.

AI Form advisory results are intentionally short-lived and have no permanent
Import Task requirement. Saved Item operations and V3/legacy UNKNOWN still use
their existing durable original recovery. Do not create an AI Task system just
to make the two paths look identical. Observe an ordinary failure through the
existing sanitized read logs; do not force the historical Photo503 to recur.

Provider remains closed until actually approved. The existing USD2.00/at-most7
dispatch proposal is not authorization; account/Trip, absolute window and spend
must be bound. Keep the server Provider switch while v2 lacks actual spend
admission. Ordinary Auth/Trip/Edit ACL, revision, input/integrity/concurrency and
old operation protections remain. No new account or OTP flow is introduced.

## Simplification / readiness

Removed the historical local-runtime prerequisite from current scheduling and
the handoff. Reused normal Task, Review, Save, receipt and original readers.
The one new negative test strengthens the changed Task lifetime seam without
rerunning successful business chains. No additional real isolated PostgreSQL
assertion is justified by these increments. Formal current mixed/TYPE_SCOPED
L3 and actual Native visual/cold acceptance remain unproved; Beta/TestFlight
NO GO.

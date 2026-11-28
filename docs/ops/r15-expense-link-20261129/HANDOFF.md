# R15 · Expense ↔ Trip Item

Base remote Main `9bf482d55e16148783ddf9fe242f2c87e882b09f`.
Source branch `codex/r15-expense-link-20261129`.
Adapted the repository and sync subset of `eaf03949680d7bcd5af762315f9fde6971cb406e`
to current Main. Native owns the picker and Main integration.

## Native integration

- Use `readExpenseItemChoices(context, itemId)` for accepted choices and
  `enqueueExpenseItemRelation(context, itemId, choice)` for one explicit
  add or remove. The choice includes Item/access/Expense revisions and the
  exact existing relation ID or null. The current Account and same Trip apply
  at selection, enqueue and dispatch. The picker must refresh stale choices
  and show the original operation as pending while its receipt/collection
  is outstanding.
- The normal Core queue uses the owning Item, not the relation UUID, to
  requalify the accepted snapshot. New writes require an active, manageable
  own Item, a confirmed Ledger Expense and existing Backend capability.
  The client receipt-first recovery can reach the prior Operation even if
  the target is no longer editable. No independent send or recovery worker.
- Both existing Details readers consume the accepted Core collection and
  Ledger data. Reopen the same Trip and use the existing repository refresh.
  Keep SQLite83 and current Layer 3 changes.

## Simplification

Removed the candidate's P6-only restriction. A Ledger relation depends on
an accepted Item and current ownership, without the P2 sparse-flight editing
qualification. Only these two relationship commands use the existing
accepted-cloud queue regardless of historical local Trip Create lineage or
the earlier local timestamp cutoff. Other commands retain their selection
rules. A no-change result writes only the original Core receipt and does
not increment the read-state revision.

Existing MANUAL capability, Trip/Actor scope, Expense owner/creator checks,
visibility, settlement precautions, Item and Expense CAS, and receipt
idempotency remain. No SQL change, migration, relationship model, Reader,
service or confirmation step was introduced.

## Build89 and formal DEV

The archived `BUILD89_S07_FIXTURE_READBACK.json` has a synced Expense at
revision 1, accepted Item at revision 1, active certificate/access revision 1,
and zero links or pending intents. Its existing relation ID, LINK Operation
and UNLINK Operation are **RESERVED_ONLY_NOT_QUEUED**. The archived fixture is
at `/Users/xoery/Project/otr-mobile-import/native-phase1-receipts-20261122/BUILD89_S07_FIXTURE_READBACK.json`.
No archived Operation was exercised here. Do not replace a reserved ID after
any submission or UNKNOWN. Before a DEV test, use normal identity and check
the exact current rows and receipts. A prior applied receipt goes through
readback only. If still unqueued and eligible, the existing queue can
capture the sealed command with those reserved IDs and current CAS.

Root2 must verify the live capability profile for the synthetic Account/Trip,
the existing beta lifecycle gate, the owning `trip_core_lock_expense_link`
and row trigger/RLS, and the existing authorized collection/receipt path.
The checked-in owning SQL uses a server-side Trip qualification. Local
routing cleanup does not relax the underlying Backend authorization.
If the relevant SQL and capability are present, only the normal qualified
software release and authorized synthetic acceptance are required. If
missing or different, record the exact protected delta before any change.

Native acceptance uses the two existing readers, a scoped Expense and Item,
and the original reserved identity. Verify APPLIED and independent readback,
then remove only that edge and cold-open both Details. Check same-Expense
multi-Item and same-Item multi-Expense, unchanged unrelated relationships and
financial fields. After ambiguity use original receipt lookup only. No
Hosted state or real financial data changed in this run.

## Evidence

- 274 focused Core, SQLite repository, normal Sync and Ledger Reader tests passed.
  Full TypeScript and scoped lint passed.
  The SQLite file was closed and reopened after applying independently built
  collections through the existing certificate. Three cross-links became
  exactly two and the two Ledger rows stayed unchanged.
- The in-process PostgreSQL check used the checked-in scope, Expense proof,
  row trigger and relation read function with synthetic tables and minimal
  local roles. It proved both relation directions, one-edge delete, unique
  pair protection, foreign Account/Trip, stale Expense revision and revocation.
  Money, currency, payer, splits, payment state and Expense revision were
  compared field by field on the original rows. This fixture did not install the
  full Core schema or confirm live SQL/capability identity.
- Independent source review returned NO_BLOCKER on the scoped production path.
  No Hosted, Native visual or full Core PostgreSQL E2E was run.

## Adjacent R14 status

R14 explicit MANUAL Document unlink is on Main since `5537b4432`. The
existing readiness record shows isolated implementation/receipt/readback
evidence and a local software build. No fresh official DEV or Native cold
acceptance receipt was found in the fixed evidence. Keep formal R14 acceptance
open with Native and Root2. R15 makes no Document contract change.

Beta/TestFlight NO GO.

# R22 metered ordinary V3 handoff

Root2's 1 December offline receipt `PR64_METERED_FORM_OFFLINE_READBACK_20261201/READBACK.json`
confirmed the existing task gateway and V3 selector, continuous scope and price
functions. The running ordinary V3 mount did not contain a metered connection.
The active price and remaining funding for the exact QA account were unresolved
at that readback.

## Runtime delta

Keep the ordinary V3 Capture entry point. The same private, hash-pinned runtime
mount can optionally carry `formBilling` with `integrationId` and `taskPg`
from the existing Universal integration and Model Task gateway. The existing
environment and project identifiers are required for this section. No
publication-catalog connector is involved in the price/hold/settlement path.
A missing or invalid section leaves Form admission unavailable and the generic
V3 and retained readers in service.

The existing Universal transport stop and provider key checks apply to Form.
The transaction marks the exact form Actor/Trip and explicitly enables the
existing cost guard. Generic V3 and the separate legacy Form/Flight switch
are independent. Price, account grant, cap, hold, admission, start and
completion use the installed Universal/CP15 chain.

## SQL candidate and rollback

[`trip_authority_candidate.sql`](../../../backend/sql/r22-metered-form/trip_authority_candidate.sql)
is an opt-in source patch for the existing shared eligibility helper. It changes
one conditional branch and preserves existing roles and grants. Only the
original Meter gateway may use the form branch, with an exact transaction-local
Actor/Trip and the cost guard on. A linked current Owner and the removal denial
are checked under the Trip lock. The pre-existing policy remains required.
Unmarked Source and Meter calls retain their historical query.

The same script supports forward and reverse in a maintenance transaction.
The operator supplies the independently captured OID, full
`pg_get_functiondef` SHA-256, and SHA-256 of
`coalesce(proacl::text,'<NULL>')` through the three `r22_expected_*`
settings named in the file, plus `r22_direction`. The script requires an
unchanged owner/config/ACL and checks the postimage before commit. Production
preimage and inverse hashes need fresh independent catalog verification.

Before enabling any Form attempt, verify the configured integration, exact QA
Actor/Trip, current linked Owner, policy, effective price, active account grant,
and remaining CP15 budget from current catalog and ledger. Qualified QA should
use only the original intended form materials and recover the same Task on
UNKNOWN. After a marked intake exists, closing Form admission must retain a
compatible V3 Reader and all original Task, Receipt and budget records.

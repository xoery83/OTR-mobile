# R22 metered ordinary V3 handoff

Root2's 1 December offline receipt `PR64_METERED_FORM_OFFLINE_READBACK_20261201/READBACK.json`
confirmed the existing task gateway and V3 selector, continuous scope and price
functions. The running ordinary V3 mount did not contain a metered connection.
The follow-up `PR64_CP15_ISSUANCE_INPUTS_20261201` confirmed the exact Actor
has no standing policy row, the installed identity guard prevents deleting a
new row, and Core shares that policy. It also found no effective price,
eligible V3 image profile, active scope, or exact CP15 account grant.
Admissible budget was USD 0.

## Runtime delta

Keep the ordinary V3 Capture entry point. The same private, hash-pinned runtime
mount can optionally carry `formBilling` with `integrationId`, `taskPg`, and
the exact `accountId` and `tripId` covered by the release. CP15's account grant
does not limit Trips by itself. The existing mount binds the release scope
before any provider qualification. No App field supplies the scope. The existing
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
are checked under the Trip lock. The form branch returns before the legacy
standing-policy and CREATE checks. It creates no standing row. Existing CP15
selection and the reserve, dispatch and settlement checks still own the
grant, price, budget and expiry. Unmarked Source and Meter calls retain their
legacy standing-policy and CREATE checks. Core uses the same logic as before.
The earlier PR #64 SQL candidate was not installed and its predicted postimage
does not apply to this revision.

The isolated engine emitted the same definition SHA-256 as the archived
Hosted preimage, `c6db4dc7f44cfb7de725b5f7e776ba1bf0140b38550f7da94035670f0cf90ac3`.
The new splice matches one anchor and predicts postimage
`5676aba31622f239d4dde13676af6542a7fb593b64288d2cc94232e79b3f84dd`.
That prediction is not an installation receipt.

The same script supports forward and reverse in a maintenance transaction.
The operator supplies the independently captured OID, full
`pg_get_functiondef` SHA-256, and SHA-256 of
`coalesce(proacl::text,'<NULL>')` through the three `r22_expected_*`
settings named in the file, plus `r22_direction`. The script requires an
unchanged owner/config/ACL and checks the postimage before commit. Production
preimage and inverse hashes need fresh independent catalog verification.

Before enabling any Form attempt, verify the configured integration, exact QA
Actor/Trip, current linked Owner, effective price, active account grant,
and remaining CP15 budget from current catalog and ledger. Qualified QA should
use only the original intended form materials and recover the same Task on
UNKNOWN. After a marked intake exists, closing Form admission must retain a
compatible V3 Reader and all original Task, Receipt and budget records.

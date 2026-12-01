# DEV V3 default Account allowance

Baseline Main `a0f5aa39bc4e` includes PR #64 and #66. This candidate replaces
their fixed Form mount for ordinary V3. The platform supplies the existing
`accountBilling` private mount section with `integrationId` and `taskPg`.
Existing DEV project, provider, transport stop and hash pin checks remain.
An absent or invalid mount leaves this runtime available for original reads
and closes new intake. This applies to ordinary V3 Form and Universal; the
separate Flight lookup and previous limited provider paths keep their contracts.

Current normal Account and Core Trip access are checked before intake and
retained reads. The SQL metered route independently verifies active normal
identity, current linked writer role and removal denial. Only an exact
server-generated transaction pin reaches this mode. Edit form checks,
original source/request hashes and Manual Save are unchanged.

## Accounting and compatibility

Use the existing CP15 scope, provider profile, price, calls, holds, Model Task
admissions, usage and settlement. When no explicit legacy grant exists, the
existing scope supplies the default Account caps. The hold stores revision
zero. Explicit legacy grant rows keep their old revision, expiry and revocation
semantics, including explicit denial. Existing SQL sums holds by Account and UTC
day across Trips, and keeps DEV, provider, concurrency and per-call limits.
The platform owns amounts and switches through the existing Admin Gateway.

The source patch checks five function definition hashes and the old FK shape
before using exact anchors. It preserves function ownership, ACL and identity.
It changes the existing hold constraint so positive revisions keep the same
grant FK and zero revisions have no grant row. No role, policy, budget balance,
grant or provider configuration is installed by the patch. Root2 supplies
fresh catalog pins and installer authorization.

## Verified and remaining

The isolated PostgreSQL fixture runs the tracked authorization body, the
candidate splice and FK DDL, and the existing CP15 cost predicate. It exercises
new normal Account, a second authorized Trip, another Account, Guest,
revocation, foreign Trip, original reservation replay, cross-Trip exhaustion,
dispatch revision binding and stale-preimage atomic rollback. The HTTP
fixture also covers metered Universal reserve-before-send, settled synthetic
response and Core denial after revoke. Provider transport and PostgreSQL
admission/settlement composition use test doubles in the HTTP fixture.

Before Hosted use, bind exact live catalog and CP15 configuration, and exercise
the installed reserve, dispatch, usage and independent receipt end to end.
Record the preimage and retain compatible original Task and receipt readers.
Before any revision-zero hold, an exact inverse may restore the old FK and
functions. After such a hold, close admission through existing controls,
preserve ledger entries and use a reader-compatible rollback. Never remove
revision-zero holds to make a schema rollback possible.

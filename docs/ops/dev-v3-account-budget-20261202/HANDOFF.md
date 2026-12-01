# DEV V3 default Account allowance

Baseline Main `a0f5aa39bc4e` includes PR #64 and #66. This candidate replaces
their fixed Form mount for ordinary V3. The platform supplies the existing
`accountBilling` private mount section with `integrationId` and `taskPg`.
Existing DEV project, provider, transport stop and hash pin checks remain.
An absent or invalid mount leaves this runtime available for original reads
and closes new intake. This applies to ordinary V3 Form and Universal; the
separate Flight lookup and previous limited provider paths keep their contracts.

Current normal Account and Core Trip access are checked before intake and
retained reads. The direct execution reader and capability response recheck
Core after loading a retained Universal result so mid-read revocation does
not expose candidate contents. The SQL metered route independently verifies
active normal identity, current linked writer role and removal denial. Only an exact
server-generated transaction pin reaches this mode. Edit form checks,
original source/request hashes and Manual Save are unchanged.

## Accounting and compatibility

Use the existing CP15 scope, provider profile, price, calls, holds, Model Task
admissions, usage and settlement. Ordinary V3 uses the existing scope's
default Account caps and hold revision zero when the legacy row is missing
or has `revoked=false`. The legacy expiry and revision never determine the
default. An existing `revoked=true` is an explicit denial and fails closed,
including after expiry. The schema stores expiry and revocation separately.
It does not record whether a revocation was cleanup or an indefinite denial,
so a revocation is not cleared automatically. Non-V3 callers and historical
positive-revision holds continue using the old grant, expiry and revision.
Existing SQL sums holds by Account and UTC day across Trips, and keeps DEV,
provider, concurrency and per-call limits.
The platform owns amounts and switches through the existing Admin Gateway.

The source patch checks five function definition hashes and the old FK shape
before using exact anchors. It preserves function ownership, ACL and identity.
It changes the existing hold constraint so positive revisions keep the same
grant FK and zero revisions have no grant row. No role, policy, budget balance,
grant or provider configuration is installed by the patch. Root2 supplies
fresh catalog pins and installer authorization.

## Other AI entry points inspected

- On the archived PR56 ordinary V3 release, generic Universal used the
  unmetered path. The Account-budget candidate replaces that path and
  closes new intake when the priced mount is unavailable.
- The current Native Flight-number button calls the legacy
  `POST /v2/trips/:tripId/flight-enrichment`. That endpoint shares the
  `OTR_DEV_AI_FORM_PROVIDER_ENABLED` switch with legacy synchronous
  `/form-assist` and has no CP15 reserve/settle path. Root2's archived
  runtime shows the switch absent. Clearing a V3 grant does not enable it.
- The separate `/v1/trips/:tripId/flight-enrichment` has its own Enrichment
  runtime and capability. It requires its existing opt-in and hash-pinned
  mount and uses its own cost controls. Current live qualification for this
  path was not checked, and the Native button above does not call it.
- Older Source/finite Universal routes retain their original provider
  qualification and recovery. This patch neither activates them nor changes
  the legacy Form, Flight, or Source routes.

## Verified and remaining

The isolated PostgreSQL fixture runs the tracked authorization body, the
candidate splice and FK DDL, and the existing CP15 cost predicate. It exercises
new normal Account, a second authorized Trip, another Account, Guest,
revocation, foreign Trip, original reservation replay, cross-Trip exhaustion,
dispatch revision binding, expired and active legacy grants, explicit
revocation after expiry, unmarked legacy selection, a historical
positive-revision hold, and stale-preimage atomic rollback. The HTTP fixture
also covers metered Universal reserve-before-send, a settled synthetic
response, and Core denial during retained custody reads on both endpoints. Provider transport and PostgreSQL
admission/settlement composition use test doubles in the HTTP fixture.

Before Hosted use, bind exact live catalog and CP15 configuration, and exercise
the installed reserve, dispatch, usage and independent receipt end to end.
Record the preimage and retain compatible original Task and receipt readers.
Before any revision-zero hold, an exact inverse may restore the old FK and
functions. After such a hold, close admission through existing controls,
preserve ledger entries and use a reader-compatible rollback. Never remove
revision-zero holds to make a schema rollback possible.

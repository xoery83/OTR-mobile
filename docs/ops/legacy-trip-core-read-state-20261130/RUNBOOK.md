# Legacy Trip Core read-state maintenance

An older Trip can appear in normal discovery and still return
`CORE_READ_UNAVAILABLE` from People or Capabilities. Both require a row in
`trip_core_read_state`. The maintenance creates only the initial read state.
It runs once against all eligible rows and adds no startup or request-time write.

## Source review

The candidate is an explicit `supabase/dev-forward` maintenance script. A source
merge makes it available for review and release preparation. Root2 owns any
environment preflight and separately authorized execution. Keep the existing
service, policy flags, grants, triggers, and RLS in force.

The isolated PGlite fixture covers multiple legacy Trips, archived and deleted
states, missing or revoked Owner, conflicting formal history, a stale plan,
preserved existing epochs and receipts, and an empty repeat. It uses the tracked
read-state trigger and existing Organizer fixtures. TypeScript, targeted lint
and independent review passed. The fixture does not attest the live catalog,
production volumes, network interruption, or formal endpoint acceptance.

## Root2 read-only preflight

1. Pin the source revision and SQL SHA-256. Verify the intended environment and
   existing database maintenance identity. The file expects both database
   session identities to be `postgres`.
2. Verify the actual R03 Owner helper and read-state trigger definitions and
   ownership, their required relations and the normal epoch/revision defaults.
   Check historical maintenance and restore records for directly seeded,
   purged or selectively restored read state. The journal exclusions identify
   tracked history. A prior administrative initialization that lost both its
   state and its journal cannot be detected from current rows alone. Stop if
   affected lineage cannot be established for the proposed run.
3. From the repository root, run the pinned file through the existing authorized
   SQL client. Capture the plan SHA-256, eligible count, exclusions and run time
   for this environment. Do this separately for every environment.

```sql
\set ON_ERROR_STOP on
BEGIN ISOLATION LEVEL READ COMMITTED READ ONLY;
\i supabase/dev-forward/core-v2/20261130000100_legacy_trip_initial_read_state.sql
ROLLBACK;
```

The notice summarizes the complete candidate set. The hash binds sorted
Trip and current Owner pairs. Deleted, Owner-unqualified and contradictory
history counts are excluded. Core CREATE, Core command, Person CREATE and
linked-member receipts are history signals. Ordinary metadata and invite
issuance do not establish a Core epoch. Archived Trips keep their lifecycle.

## Authorized execution and acceptance

Use the established sole writer and bind the exact approved plan hash in
the same transaction as the pinned file. Supply `plan_sha256` using the
SQL client's normal variable handling. Set timeouts from the actual
preflight and the approved maintenance window.

```sql
\set ON_ERROR_STOP on
BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE;
SELECT set_config('otr.core.legacy_read_state_plan_sha256', :'plan_sha256', true);
\i supabase/dev-forward/core-v2/20261130000100_legacy_trip_initial_read_state.sql
COMMIT;
```

The script checks the hash, locks the eligible Trips in order, and checks a
fresh plan before insertion. Drift, lock timeout or statement failure aborts
the transaction. A committed state or receipt that arrives before the second
scan changes the plan. The conflict handler preserves any incumbent epoch.
Account-wide eligibility is evaluated at the second snapshot, and normal
readers still enforce current account and Trip authorization.

After the transaction, independently read the original authorized People and
Capabilities endpoints and the affected state rows. Verify an initialized
legacy example, an unchanged initialized control, and denied access for the
existing unauthorized or revoked scenario. Run a fresh read-only plan, record
remaining exclusions, and preserve all original histories. A newly eligible
Trip after the frozen plan needs a fresh plan. Reconcile a lost commit response
from independent readback before considering another run. Once a state is
committed, keep its epoch and use the existing owning follow-up for any issue.
Deleting the row would invalidate certificates already issued from it.

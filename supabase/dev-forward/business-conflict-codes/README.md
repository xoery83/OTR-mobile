# Shared DEV business SQLSTATE follow-up

These candidates update six explicit business signals that use PostgreSQL
transaction rollback codes. They preserve the messages, owning authorization,
routine owner, grants, security mode, runtime configuration and receipt
contracts. Genuine PostgreSQL transaction failures keep their database codes.

| Protected package | Routine | Business signal | New SQLSTATE |
| --- | --- | --- | --- |
| [Runtime](runtime/forward.sql) | `trip_metadata_update_command` | `METADATA_STALE_REVISION_OR_TUPLE` | `PT409` |
| Runtime | `mcp_managed_l3_trip_delete_approval` | `OPERATION_APPROVAL_STALE_REVISION` | `PT409` |
| Runtime | `trip_person_cloud_create_command` | `PERSON_CREATE_STALE` | `PT409` |
| Runtime | `trip_person_cloud_create_command` | `PERSON_CREATE_OPERATION_BUSY` | `PT503` |
| [Standing configuration](cp14-standing/forward.sql) | `cp14_context` | `CP14_STANDING_CONFIG_INTEGRATION_CAS` | `PT409` |
| [Auth QA closure](auth-qa-close/forward.sql) | `close_qa_policy` | `AUTH_QA_CLOSE_CAS_FAILED` | `PT409` |

The runtime adapters accept both the exact legacy and corrected code for each
tag. They return a dependency error for an actual transaction failure. Native
reads the original Person Operation receipt before submitting again. A busy
operation therefore resumes under the original ID and a stale edit follows
the existing revision-conflict path. Standing configuration and Auth QA
closure retain their own callers and gates.

## Protected installation

Use the existing [database change procedure](../../../docs/ops/DEV_BACKEND_RUNBOOK.md#database-change-procedure). Integrate the dual-compatible Backend adapter before the runtime SQL.
The packages require the existing authority of each owning interface and deliberate
release gates. Keep their rollout and verification separate. Use the paired
read-only verification for [runtime](runtime/verify.sql),
[standing configuration](cp14-standing/verify.sql) and
[Auth QA closure](auth-qa-close/verify.sql). Each targeted signature must
match the recorded definition hash and authority before installation. After
the guarded transaction independently confirm `EXACT_POSTIMAGE` with matching
authority for every signature. These are forward candidates. Restoring a
business `40001` would restore the retry hazard.

Exercise the stale metadata, approval and Person state cases through their
owning interfaces. Check a busy Person Operation and recovery by its original
receipt separately. Check the operator decisions through their existing
protected flows. Preserve previously committed data and receipts. Local
qualification supports source integration, while Shared DEV acceptance
requires the corresponding protected evidence.

## Local and CI checks

The [fixture](isolated-check.mjs) runs the checked-in SQL guards with synthetic
catalog fingerprints and the recorded execute grants. It verifies both
gates, preimage and postimage, atomic drift rollback, authority matching,
stale and busy responses, unchanged transaction errors, repeated application
and denied execution. A separate local catalog rehearsal matched the exact
captured definitions and authority for all five routines. It covered the
catalog changes. The fixture and Backend tests cover the exercise paths.

```sh
node supabase/dev-forward/business-conflict-codes/isolated-check.mjs /path/to/pglite/index.js
npm run sql:guard
```

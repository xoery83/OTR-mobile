# Ledger Review conflict SQLSTATEs

This candidate changes the seven explicit stale-revision branches in four Ledger Review functions from `40001` to `PT409`. Old PostgREST builds can retry every transaction that reports `40001`, including cases where repeating the transaction cannot make an outdated revision current. The function messages and behavior of the existing Backend adapters are preserved. [Supabase incident guidance](https://supabase.com/kb/troubleshooting/high-cpu-and-infinite-transaction-retries-when-using-custom-error-codes-in-rpc-functions-77326b)

| Function | Reviewed source and caller |
| --- | --- |
| `reconcile_ledger_review_v2` | [20260923000100](../../migrations/20260923000100_settlement_2_phase_3a_human_findings.sql) supersedes the 20260916000100 function body. Used by the Backend refresh and repairable Review projection. |
| `ledger_raise_human_review_finding_3a` | [20260923000100](../../migrations/20260923000100_settlement_2_phase_3a_human_findings.sql). Used by the Backend human finding endpoint. |
| `act_on_ledger_review_finding_v2` | [20260917000100](../../migrations/20260917000100_review_v2_personal_decisions.sql). Used by the Backend Review decision endpoint. |
| `act_on_ledger_review_finding` | [20260913000300](../../migrations/20260913000300_ledger_2_stage_8_review_actions.sql). Live preflight found explicit `anon`, `authenticated` and `service_role` grants. The current Backend calls v2. |

[Read-only verification](verify.sql) classifies each full function definition fingerprint and reports its grants, owner and security mode. These expected fingerprints are derived from the specified Main migrations. Use the existing protected Shared DEV release flow to verify the effective target and compare these catalog results before and after the approved change. Treat a missing function, unexpected fingerprint or unexpected grant as preflight evidence to resolve. [Protected database procedure](../../../docs/ops/DEV_BACKEND_RUNBOOK.md#database-change-procedure)

The [forward candidate](20261208000100_ledger_review_conflict_codes.sql) checks the four exact definitions and the release gate, and verifies that the owner, ACL and all other function metadata match their original values before committing. An exact postimage is safe to verify again. The candidate changes no business rows, receipt formats or roles. If the rollout encounters an issue after commit, preserve the corrected conflict code while reconciling scope and application behavior. Restoring the old business `40001` would reintroduce the retry hazard.

The [isolated check](isolated-check.mjs) uses the checked-in function sources and synthetic [fixture](fixture.sql). It checks all seven stale branches before and after installation, original action replay, idempotency collision, unchanged grants and atomic rollback on definition drift. It mirrors the live legacy grants and confirms table access remains denied under the fixture's ordinary roles. The function retains its live grants through this SQLSTATE change. The Auth qualification workflow runs the fixture when the package or a source migration changes.

```sh
node supabase/dev-forward/ledger-review-conflicts/isolated-check.mjs /path/to/pglite/index.js
npm run sql:guard
```

## Other transaction rollback exceptions

The Main audit covers 425 tracked SQL files, two SQL templates and source generators at `ba81e7c84`. The prior provider transaction runner automatically retried `40001` and `40P01`. The audit identified 17 explicit business `40001` raises and one additional raise inside a Person SQL assembly template. It found no explicit business `40P01` or `40003` raises. Keep genuine database outcomes distinct. [Historical transaction runner](https://raw.githubusercontent.com/nikita-volkov/hasql-transaction/2a9a710bd6230cb0abae84f14f852ab14fc3fa85/library/Hasql/Transaction/Private/Sessions.hs)

- **Private Profile** used the old `PROFILE_CONFLICT` raise on its protected RPC. [#361](https://github.com/xoery83/OTR-mobile/pull/361) is the separate `PT409` migration. The Backend follow-up accepts the exact old `40001` plus `PROFILE_CONFLICT` pair while preserving transient handling for a genuine serialization failure.
- **Trip Metadata** uses `METADATA_STALE_REVISION_OR_TUPLE` in the V2 and structured destinations definitions and their historical rollback copies. The current update ports use parameterized PostgreSQL leases. Any future change should preserve the public `TRIP_METADATA_CONFLICT` response for the exact business tag and retain transient handling for real serialization failures. [Metadata caller](../../../backend/src/tripMetadataV2PgStorage.ts)
- **MCP approval** uses `OPERATION_APPROVAL_STALE_REVISION` in the managed L3 delete approval function. Its tracked grant excludes PostgREST application roles and its caller uses a dedicated lease. A follow-up must preserve the 409 approval outcome for that exact tag and the existing approval and decision recovery contract. [Approval caller](../../../backend/src/mcpOperationApproval.ts)
- **Person V2** uses `PERSON_CREATE_OPERATION_BUSY` in a local assembly patch, and the live catalog flags the installed Person command as class 40 with no execute grant to the REST roles. The tag describes a failed operation lock acquisition. The current v2 adapter maps broad `40001` to `409 PERSON_CREATE_STALE`. A follow-up needs the exact effective Person tag and an owning decision on committed receipt recovery, confirmed contention and real stale state before a SQLSTATE change. [Person assembly](../../../docs/ops/r03-trip-authority-20261129/person-v2.local.sql) · [Person caller](../../../backend/src/tripPersonCloudCreatePg.ts)
- **Person participation and Auth QA closure** use `PARTICIPATION_GATE_GENERATION_CONFLICT` and `AUTH_QA_CLOSE_CAS_FAILED` on operator-controlled functions. Their catalog roles and authority gates remain outside this candidate. An eventual contract migration should stop the stale operator decision and re-read the current gate state before a new decision. [Participation gate](../../migrations/20261005000200_trip_person_participation_activation_foundation.sql) · [QA closure caller](../../../backend/src/authQaCloseControl.ts)
- **CP14 context** appears in the live catalog's class-40 scan with no execute grant to the REST roles. Its tracked source raises context, command and authorization errors with `42501` or default `P0001`, and the tracked grant-revision patches retain those outcomes. Pin the exact effective raise or rethrow and its owning caller before changing SQLSTATEs. [CP14 base](../../migrations/20261006000100_external_integration_persistence.sql) · [Protected context patch](../../../backend/sql/flight-enrichment-standing/cp14-grant-revision.sql)

### Separate protected packages

The separate [business SQLSTATE follow-up](../business-conflict-codes/README.md) captures
the effective Metadata, managed approval, Person create, CP14 and Auth QA
closure definitions and qualifies the updated Backend mappings. The audit
above describes the original baseline.

For each remaining active domain tag, capture the installed function signature, definition fingerprint, owner, execute grants, security mode, search path and the tag with its exception code. Verify both the dedicated PostgreSQL caller and any authorized wrapper before choosing the owning API status. Test the old and new exact tag mappings alongside genuine database rollback errors, duplicate operations and response-loss recovery. Use the existing protected change flow to update the caller compatibility before the guarded SQL change. Preserve the least-privileged role and scope, and compare function ACLs and existing receipts after the change. Keep the native transport and its recovery contract aligned before reopening business acceptance.

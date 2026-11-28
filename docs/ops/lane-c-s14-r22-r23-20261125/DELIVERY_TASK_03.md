# R05 Guest Adoption — Capture Delivery Task 01 / Import Task 03

**Status: LOCAL_PASS for Capture custody and intake · BLOCKED_BY_OWNING_INTERFACE for full R05 · Beta/TestFlight NO GO.**

Review this candidate as the current Import worktree commit containing this handoff. Base Main verified at `1909b544814d3a9db5d21d68627741fe4e10a02c`. Import `6638b0a42` and `0bdaf3e2e`, and Auth `fce5f1f79` and `b760596b9`, are ancestors. The only merge conflict was the current-state handoff. It retains the Import checkpoint and links the Auth and Capture scopes.

## Capture coverage

| Frozen source | Candidate behavior |
| --- | --- |
| Accepted TEXT/PDF/PNG, original payload bytes, hashes, and retained Capture | Reuses Auth Task01 custody and the normal Capture reader. Preserves original payload/Capture IDs and Batch, Job, submission, Input and item-key identities, with verified target-local revisions and mapped Trip. Source remains available. |
| Unsubmitted Capture drafts and retained associated originals | Reuses Auth Task02's existing `adoptCaptureDraft` raw-record codec, with file verification, previous-file fallback, target edit protection and repeat recovery. |
| Unsubmitted intake | Restores mixed and Pending-only batches. Preserves READ, RECOVER_COMMIT, REACQUIRE and FAILED facts, safe failure code, and any existing content hash/count. Inputs without accepted originals keep null Capture/Document bindings. Ordinary intake can resume on the original Job and Input using its normal original-source/reacquisition rules after Native releases the recovery fence. |
| Coverage proof | Before Auth qualifies a partition, reads the frozen source DB and verifies actual schema, owner, generation and every payload/Capture/Batch/Input identifier. Ordinary readers verify source hashes, input facts, rosters and continuations. Omitted or foreign rows, executable intents and unreconciled retained recovery rows fail closed. |
| Attempted work / UNKNOWN | Preserves existing Job, Operation and request in the original store. Source/target fences block false `LOCAL_READY` for the Import submission file, PDF handoff, native Flight preparation, Capture assessment, Updates intake, processing/interpretation, photo decisions, Intelligence continuation and Core Capture-to-Source bindings. This is retention and fail-closed verification. Cross-account readback and adoption of those records are still open. |
| Formal Source, Document and Item associations | Existing prospective Document identity stays pinned. The custody receipt creates no formal Source/Document/Item relationship. Existing formal relations and owning receipts require same-identity Core readback before full closure. |

## Simplification

- Removed the assumption that every Input is accepted and that a partition must contain an accepted original. Pending-only and draft-only scopes can use the existing qualification path.
- Reused Capture SQLite tables, transaction readers and Auth's immutable checkpoints. Shared the same retained-recovery fence across source and target; no new migration, wire version, queue, Save path or adoption state machine.
- Retained exact scope, generation, original identities, immutable hashes, transaction rollback, independent destination readback, permission checks, storage quota and the source partition. An intake content pin by itself grants no new Analyze, Submit or Save authority.

## Data path checklist

| Check | Evidence / remaining delta |
| --- | --- |
| Data ownership | Capture custody and drafts stay local-private. Intake state is durable local recovery metadata. The canonical Source/Document/Item and publication Operation remain with Core/Auth. |
| Local storage | Existing frozen Guest SQLite and file storage, target owner transaction, original bytes and canonical readers. Original files are never released by this candidate. |
| Sync/backend contract | Existing Auth v2 publication and receipt qualification, plus existing Core Save/Sync/readback. No changes to the business write contract. |
| Conflict/offline behavior | Target partial or different state fails closed, lost ACK reconciles fixed IDs, existing recovery remains on the original job/operation, and Account/generation changes stop recovery. |
| Evidence | L1 isolated SQLite, real material files and separate Node process. L2 scoped Auth/Capture and ordinary Save/admission regression, with synthetic publication. L3 and Native-mounted lifecycle pending. |
| Integration delta | Frozen source composition, real complete census and target-bound original recovery/readback for blocked partitions. |

## Native, Auth and Root1 handoff

1. **Native V2 / Auth** compose `createGuestCaptureAdoptionRecovery` with the frozen Guest SQLite handle, trusted Guest account and generation, and a held writer freeze covering SQLite and Capture files. Source `readSubmissionIntent` must read original file-backed intent for the exact Guest Batch under the frozen Guest scope, including existing fallback handling. The current adopted-account Reader alone cannot read a Guest file under another identity. Supply the target account apply guard, real whole DB/file census, authenticated original publication and trip reader. Keep normal execution and source release fenced until all owning paths have verified their readback. The Capture proof supplements the full census.
2. **Root1 / Auth** provide authorized readback of the original attempted Operation and its immutable receipt for the explicit source→target binding. Preserve the original Job, Operation ID, intent hash and relationship IDs. Return UNKNOWN or unavailable as pending, and only resume processing when the owning path can establish authority. Existing Source/representation → Document → Item links must independently read back for the mapped Trip. No resubmit, re-Analyze or synthetic receipt is required.
3. **Native V2** verify an approved full-adoption run under the normal sign-in flow. Use a Guest with mixed material, an unsubmitted draft, an intake-pending Input, an already-dispatched UNKNOWN and an existing saved Document/Item link. Interrupt and cold restart at mapping/commit, repeat recovery, try a different Account, and read back the original bytes, Job/Operation IDs and formal relationships. Reuse the original authenticated publication and domain receipts. Keep this work under Native's execution gate until authorized.

## Isolated evidence

- Nine focused Auth, Capture and Trip Import admission suites passed all 243 tests. Full TypeScript, scoped lint and diff check passed. Independent review found the PDF handoff omission, which was fixed and re-reviewed with no remaining blocker in this scope.

- Separate-process recovery of mixed TEXT/PDF/PNG with Pending/Failed Inputs and a Pending-only batch after interrupted target write. Independent SQL readback verifies identities, input facts, content pins and zero new sync operations. Reopening again performs zero target/checkpoint writes.
- Source/target PDF UNKNOWN persists byte-for-byte in its original SQLite request and scopes out custody completion. Synthetic Import-intent PENDING/UNKNOWN, omitted staged source payload, and cross-account binding also fail closed. Existing Auth tests retain bytes, hashes, raw drafts, source generation, lost receipt and lost local commit evidence.
- No protected Hosted SQL, formal adoption, Provider call or physical device was used.

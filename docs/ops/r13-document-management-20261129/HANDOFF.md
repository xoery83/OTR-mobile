# R13 Document management handoff

Initial baseline `9bf482d55`; refreshed remote Main `ce08a12082741f81e7b8ab61373284ca8bddaca6`. This candidate is for Native integration and isolated testing. Beta/TestFlight **NO GO**.

| Scope | Delivery status | Acceptance boundary |
|---|---|---|
| DOC-OWN01 Rename | Isolated Core, PostgreSQL and SQLite candidate | Accepted Trip Document owner can change the display title. Document ID, original name and bytes, hash, custody, privacy and all links stay intact. Native action and formal DEV acceptance remain. Raw Capture Inbox entries without accepted Core metadata lack this path. |
| DOC-OWN02 Export / Share | Native copy export previously verified. Cloud grant and retract remain open. | System export uses currently readable bytes and an expiring temporary file. An exported copy cannot be recalled. Existing original Reader checks current access and lease on retrieval. To enable in-app Share, the existing ACL needs a current-member owning write and a matching per-recipient original custody grant/revoke. The actor-private original path and generic visibility command alone cannot provide this. Cloud original sync stays deferred. |
| DOC-OWN03 Add / Move | Owning relation missing | The canonical Document identity is Trip-scoped. A directory membership independent of that scope must support explicit source and target permission, stable Document ID and original Item links, and one atomic move or add. Existing Capture assignment or direct Trip reassignment changes identity semantics. A directory owning contract is the next dependency. |
| DOC-OWN04 Safe Remove | Existing retention and scoped Capture protections retained. Advanced removal UI remains deferred. | Eligibility for deleting a local duplicate needs proof of another independently readable copy and exclusion of pending/UNKNOWN or protected sources. Directory removal needs DOC-OWN03. Permanent original removal requires the distinct approved custody/retention operation. Existing Capture deletion and Core hide are separate operations. |
| R14 / R15 | R14 Main source retained, R15 still a separate accepted candidate | R14 awaits ordinary DEV unlink readback/cold recovery. Integrate R15 `c1da13e36` through Native separately and preserve both routes when composing the shared normal queue and coordinator. |

Product decisions and existing export evidence are in the [owning backlog](../documents-slice5-completion-20261114/DOCUMENT_OWNING_CAPABILITY_BACKLOG.md) and [Blueprint gap matrix](../documents-ux-correction-20261114/DOCUMENTS_BLUEPRINT_GAP_MATRIX.md).

## Native integration

1. For an accepted Trip Document, use the current account/Trip context, Document revision and accepted collection access revision. Bind the owner-only eligible action to `createTripCoreV2Repository(...).enqueueDocumentRename(context, documentId, { documentRevision, accessRevision }, title)`. Only enable it on a deployment qualified by Root2 for this command shape. A file can be renamed through metadata even when its original is locally unavailable.
2. This enqueues the existing v2 MANUAL `SET_ITEM_TEXT` with an exact Document base and only `payload.title`. The normal worker reads or recovers the original Operation receipt, refreshes the authorized collection and installs its normal SQLite projection. Treat a pending request as pending, reload on stale revision, and retain the original Operation on UNKNOWN. The existing Document title in list/detail is the display source.
3. Exercise rename from a second device or an existing cloud Trip with the same valid owner. Confirm the same title on Detail, Documents and after cold restart. Confirm the original opens from its existing custody and the existing Item references are stable. No new view route, SQLite version or sender is required.

## Root2 formal DEV conditions

- `document-title.local.sql` is a disposable test candidate. Prepare a protected exact forward/inverse package from the current two function definitions, OIDs, ownership, ACLs and triggers. Preserve current Member/Guest/Journey/Import/R14 overlays and verify exact CAS and failure rollback before any authorized installation. Compare actual Gateway/Writer permissions for the existing scope helpers and row guards. The local SQL intentionally requires a disposable-fixture selector and carries no live preimage.
- Verify real scope for the approved DEV synthetic owner/Trip, existing Manual Document metadata and text write, transaction identity, active membership and withdrawal. Keep the same normal token, Operation, original and contents. Use a single legitimate Rename and independent Core reader plus DB receipt, title, revision, original digest and edge check. Verify wrong account/Trip and withdrawn access in legitimate negative paths. Native owns cold launch evidence.
- Closing or reverting software/SQL must leave an accepted title and its receipt intact. Keep compatible readback. Resolve any attempted operation by original receipt before an inverse change and do not retry with a new ID.

## Verification

- 12 targeted suites, 437 tests passed on `ce08a1208`. Full TypeScript, scoped lint, diff check and Capture Backend bundle passed.
- Isolated PostgreSQL via PGlite executed the two checked-in parent guard bodies with synthetic role and membership fixtures, verified the exact title/receipt/read-state transaction and rolled it back on a mismatched receipt. The SQLite test reopened the durable store and verified the retained original bytes and document link alongside the new title.
- Independent scoped source review of `747e605a8` found no blockers. Native live and Hosted acceptance remain pending. The synchronized P2 regression fixture now supplies the proof helper already used by the newer Main coordinator.

## Simplification

Reuse the existing command, transaction, queue, Receipt and Reader. Rename uses accepted Document authority and skips the historical local Trip creation receipt/date prerequisites and Person lookup for this one operation. There is no new endpoint, table, role, directory model, confirmation flow or original-file access. The isolated SQL changes two existing guards for this typed command shape. Account/Actor/Trip authorization, owner scope, revisions, idempotency and custody remain enforced.

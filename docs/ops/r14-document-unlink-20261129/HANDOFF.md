# R14 / C09 explicit Document unlink

Actual remote Main: b5da74831de379495d649e8d832da6ea9d6d3139. Prior accepted link and reverse read evidence lives in Build82/84 and Native C09 Build556. Main already has the multi-to-multi relationship, the explicit remove vector, the retirement receipt, and bidirectional filtering on active edges.

## Simplification

Enable only an explicit single-edge MANUAL remove in the existing RECONCILE_ITEM_DOCUMENTS command. The allow rule needs an empty add vector and one remove ID, with current Item and Document revisions. The existing relation mutation deactivates the edge. It keeps both roots, original file/metadata, all other edges, and original link audit fields. Repeating the exact operation recovers the same receipt. An already absent edge with a fresh base returns NO_CHANGE with a receipt and no graph or read-state write. Old add-only packets keep their existing behavior. Omission never deletes. IMPORT and managed MCP retain their previous eligibility. There is no new service, command name, route, state model, confirmation, or migration.

The scope is the existing normal writer's own Core v2 Item, own PRIVATE/LOCAL_ONLY Document, and same-actor existing edge. Existing Actor/Trip scope, underlying visibility/manage checks and CAS continue to apply. This patch does not widen the previously qualified LINK writer scope to shared/remote-custody relationships.

## Native integration

Both Details pages can invoke the same repository enqueue path for one explicitly selected active edge. Read the current accepted snapshot for the scoped Item and Document. Offer unlink only for the own eligible endpoints and link, with the existing account generation and access checks. Queue a MANUAL RECONCILE_ITEM_DOCUMENTS with target ITEM, sorted DOCUMENT then ITEM base entries with current revisions, and payload `{ "add": [], "remove": ["<Document ID>"] }`. Use the existing Core v2 repository enqueue and sync worker. Freeze the operation identity once per user action, keep it across retry/UNKNOWN, and recover the original receipt, rather than issuing another command. Infer no deletion from an edited list. After receipt use the ordinary authorized collection refresh to update both Details readers. The file-store path is independent and requires no change.

## Evidence and DEV conditions

408 focused tests across command, backend, sync, SQLite and both Readers passed. The N:M test covers an additive packet leaving a prior link intact, removal of one of three links, unchanged Documents and second Item, original receipt replay, NO_CHANGE without a graph write, stale CAS, wrong account/Trip, expired actor, independent Collection and real SQLite close/reopen. The Document reader test keeps the original bytes available while dropping the retired Item from its relationship list. An isolated PostgreSQL WASM test runs the exact checked-in owning row-guard body with synthetic prerequisites. It allows MANUAL edge deactivation and rejects IMPORT removal, physical deletion and foreign actor. This is not current Hosted catalog evidence.

DEV handoff requires the ordinary Core source release carrying this candidate and live confirmation that the current MANUAL guard and existing document command capability match the tested contract. If the live guard differs, stop and reconcile the exact difference with its owner. No protected SQL installation is proposed by this patch. Native then uses a synthetic owned N:M fixture for the normal unlink action, original receipt, independent readback, both Details and App reopen. No Hosted or formal user write has been run here. Beta/TestFlight remains NO GO.

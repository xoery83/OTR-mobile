# Auth Delivery Task02 — Guest Adoption Completion & Simplification

Continues accepted `fce5f1f79` in the same Auth worktree and branch. No new worktree,
large cache, schema version, service, sync engine, signing authority or state layer.
Local implementation/review **PASS**; whole Guest Adoption **PARTIAL**.
Beta/TestFlight **NO GO**.

## Actual functionality

1. **Trip/P1 unsubmitted drafts** now coexist with Capture in recovery/4. Removed
   its historical `drafts=[]` restriction; reuse `guestAdoptionPreparation`'s
   existing snapshots, digest, scope and uniqueness validation. Raw partial dates,
   whitespace/Unicode, Item IDs and unsubmitted Trip Create Operation IDs survive
   real disk checkpoint and a separate Node process. No Trip/Item is created by
   restoring a draft. The old recovery1 P1-only decoder retains its original limit.
2. **Unsubmitted Capture drafts** use `adoptCaptureDraft` in the existing Capture
   Draft Repository. It retains editor text, selection/staging IDs and order,
   optional stored metadata, Trip association and original hashes. Only explicit
   owner namespace changes; existing original store verifies/copies bytes and
   deduplicates retry. No new draft format, archive, restore marker, Submit or Task.
3. **Safe resume/conflict handling**: final source and target comparison plus the
   ordinary synchronous atomic save happen without an await between them. A
   source edit, nonempty target edit, foreign Account/Trip scope, lost source
   ownership or missing original rejects. Empty target slots may be reused;
   identical target contents need no write. Previous-file fallback participates.
   Guest source is never deleted; partial original copies can safely retry.
4. **Capture recovery simplification**: the private Capture instance uses the
   just-qualified immutable mapping rather than fetching the same publication
   again inside every binding read. First recovery retains the qualification
   before writes and before completion. Completed recovery delegates to the
   checkpoint's one authoritative qualification/readback and immutable comparison.
   A missing completed target still fails; it is not recreated.

Clipboard placeholders retain ordinary unavailable/reselect semantics. Native
paste tokens are not copied or made executable. Guest Profile remote writes and
all business permission rules are unchanged.

## Simplification review

| Mechanism | Business value / decision in this delivery |
| --- | --- |
| v2 preflight | A verified/confirmed target and lawful server identity are necessary. A separate online preflight is not needed for local Capture draft custody; the new repository path does not call one. No new issuer or version is introduced. Normal server Trip ownership must still be proven by its owning mutation/Reader. |
| staging | Crash-safe fixed operations and transactional target writes matter; an additional draft staging state does not. Reused ordinary atomic draft save and content-addressed originals; no new draft staging record. Existing server stage remains unchanged, not assumed bypassable. |
| census / registry | Complete source coverage and recognizing actual supported data prevent silent loss. Retain those protections; do not treat a schema hash, synthetic callback or filtered list as complete ownership proof. No additional proof/signature service. |
| checkpoint | Keep the existing original target/mapping and completion boundary because files and SQLite cannot share one transaction. Reuse those records; Capture draft uses its ordinary file and `.previous`, not another checkpoint. |
| Receipt | Preserve original server Operation/Receipt and exact identity mapping. Removed redundant normal reads, not receipt integrity or authorization. Local custody is not server ownership. |
| draft / pending codecs | Merge Trip/P1 draft checking with the existing codec; remove mandatory-empty restriction. Reuse Capture draft/schema1 and original store. Attempted/pending mutations do not become new operations; their own original-receipt recovery remains required. |
| Capture partition | Existing ready original/Batch/Input mapping still protects relation and ID integrity. No new partition version. Ordinary draft copies use existing account-private custody, not Source registration or cloud-authority claims. |
| Core target Reader | Reuse the normal authoritative Account/Trip/Person/Core readers. Current access and identity must be proved; duplicate full target reads of already-completed Capture data were removed. No second Sync or Reader service. |

Measured assertions for three materials: first recovery publication reads **4→2**,
source-byte reads **6** (one transaction verification + one independent readback).
Completed recovery publication reads **4→1**, source-byte reads **3**, target writes
zero. No new persistent “simplification” states or user confirmations.

Existing `backend/src/guestAdoptionCompositePlan.ts` already handles the original
v1 grant's `liveDrafts` and existing draft codecs. Therefore a new v2/v3 server
mechanism must not be treated as a blanket prerequisite for all draft preservation.
Normal Trip/P1 Save/Sync and original receipts are the preferred reuse path.
Whether that path satisfies fixed-ID owner/Person mapping and atomic recovery for
the whole dataset still needs owning Core integration evidence; no bypass is
claimed. The normal Native login route still requires its unresolved target-draft
resume/Reader composition; this change does not silently remove that safety check.

## Fixes found by independent review

Two P2s were fixed, with their reports retained:

- Do not compare source raw persisted records with `readCaptureDraft`'s lossy UI
  projection: optional metadata and clipboard names can differ legitimately.
  Recovery now compares the original schema1 record and reuses the same private
  save body as normal saves, changing only owner. Raw metadata survives unchanged.
- Preserve normal-reader semantic validation before target writes. A malformed
  `magic_input` without text now fails before any copy/write, as do duplicate
  staging IDs. No invalid draft can be installed and rejected only at final read.

## Validation and evidence limits

- **18** actual SQLite/disk/child-process recovery tests PASS (12 Task01 + six
  draft/invalid-entry cases). Assertions pin fixed IDs, raw drafts and reduced I/O.
- **16** Capture Draft tests PASS, then the final missing-text guard independently
  **1 PASS / 16 unchanged cases skipped**. Includes interrupted save, same-content
  retry, source/target edits during copy, previous fallback, Account switching,
  wrong scope, missing originals, optional metadata and clipboard placeholders.
- **32** directly affected legacy recovery tests PASS; no unrelated full-history run.
- Full TypeScript, scoped ESLint and diff check PASS. Independent scoped review
  PASS; initial and final reports retain exact source pins and the two fixes.

SQLite, disk records, child process and raw materials are real local fixtures;
source-freeze/registry/full-census/authenticated publication capabilities remain
explicit synthetic test ports. Capture Draft filesystem tests use the existing
normal-repository fixture rather than a new framework. No normal login, real
Native route, Hosted publication, new Account or end-to-end Adoption PASS.

## Account / Session / completion / source release

Authentication, target confirmation, local data availability and cloud acceptance
are distinct facts. A user should see ordinary sign-in/data progress, not internal
checkpoint names. A valid cached Account must remain offline-tolerant; a draft
copy does not need online authorization refresh or a new preflight.

Current implementation still does **not** install a Session. Existing Auth install
must retain the explicit source→target binding and ensure every legal local
partition is available under the correct target namespace, with current ownership
and original pending identity preserved. Where normal local Save/Sync supports
this, cloud completion must not acquire an invented extra UI gate. Where the
current implementation lacks that actual safe local path, do not report success
or release source merely because this candidate returns local custody readiness.

No Guest source deletion is performed or newly required. Keep originals and
checkpoints through failures, pending/UNKNOWN and target conflicts. Completed
readback cannot be replaced by an unbound boolean or name/email match.

## Coordination and exact remaining requirements

Owner authorized direct engineering coordination. Core/Root1, Capture and Native
V2 were messaged without secrets/user data. Capture confirmed no conflicting
Writer in the two Draft Repository files and approved reuse of schema1/original
store; its fixed latest restore remains `38c5f290`, no newer pending codec exists.
Core was not asked to interrupt N30 or install/deploy anything. No new Core
staging candidate was received during this delivery. Native retains its shared
Navigation/Startup/SQLite/Session-install Writer ownership.

| Owner | Minimum remaining deliverable, reuse first |
| --- | --- |
| Auth + Native | Consume preserved Trip/P1 fields through normal editors with current target Person/Actor context; Guest EDIT revision/authority must be re-read, not retargeted by string substitution. Wire verified local handoff into existing Session install without exposing internal state. |
| Core | Confirm/reuse normal fixed-ID Trip/Person/P1 Save/Sync/Receipt/Reader for authoritative ownership and dependency ordering. Supply only the missing atomic owning operation if normal paths cannot express it; do not add a second adoption authority by default. |
| Capture + Auth census | Inventory actual Capture drafts/originals and raw Trip/P1 entries once, across current schema and frozen writers. Include all draft/pending/historical references; no filtered empty claim. |
| Owning pending/Queue/Source contracts | Restore or retain original attempted/UNKNOWN operations, dependencies and receipts. Do not run them as fresh operations under a changed Account. Unsubmitted typed drafts above are now supported, but attempted mutations are not silently relabelled drafts. |
| Native + Core data owners | Remaining P2–P6, Ledger, Document registrations/private access and Profile optional fields need supported normal repository ownership/persistence. No remote Profile or financial policy is expanded here. |

Formal DEV acceptance requires real normal synthetic login/target binding,
all source coverage and target reads, same original operations/receipts through
failure/cold recovery, cross-Account negatives, and qualified compatible Backend
runtime. Any protected install/runtime activation still needs its exact current
Writer/CAS/approval/close scope; old QA windows are not reused. Owner need not
perform OTP/physical-device/manual unlock for this isolated delivery.

No Hosted/protected SQL/formal adoption/Provider/Production/Main merge-push or
Guest data deletion. Completion remains **PARTIAL**; stop after this report.

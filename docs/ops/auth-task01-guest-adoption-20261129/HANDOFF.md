# Auth Delivery Task01 — Guest Adoption

Base: actual fetched GitHub Main
`9d2751dda116a7e223eb7a21a643d198bff30b6c`.
Branch: `codex/auth-guest-adoption-delivery-20261129`.
Status: **IMPLEMENTED / ISOLATED_LOCAL_PASS / INDEPENDENT_REVIEW_PASS**.
Whole Guest Adoption, Native, Hosted and Main integration are **NOT_COMPLETE**.
Beta/TestFlight remains **NO GO**.

## Actual new implementation and repair

`src/data/auth/guestCaptureAdoptionRecovery.ts` adds the missing explicit Auth
recovery entry over existing owning modules. `prepare` records only the qualified
original source2/partition1/recovery4. `resume` reads the saved original, requalifies
normal PUBLISHED receipt2, fixes MAPPED, calls Capture's separate owning target
transaction, obtains independent readback and writes RESTORED. Concurrent clicks
share one in-flight Promise; new process recovery uses the same durable records.
The factory generates no business IDs, timestamps, publication or sync requests.

First actual integrated failure: R05's qualified publication projection contains
`inventorySha256`, whereas the frozen local publication DTO is strict and does
not contain that field. Passing it unchanged failed before MAPPED. The new Auth
adapter explicitly selects the existing DTO, retaining inventory binding through
the exact preparation/partition hashes. No schema relaxation or new wire version.

After RESTORED exists, `resume` uses verify-only. Missing or changed target data
is an integrity failure and never triggers reconstruction. Before completion,
an interrupted transaction, lost COMMIT response or completion-file failure can
reconcile only the original fixed-ID mapping. Source/checkpoints are not removed
or re-targeted. All awaited authority and local phases have current Account/Guest
fences. No write is hidden in the destination readback callback; no nested gate.

## Partition / ownership / delivered evidence

| Partition | Owning path | Actual evidence and limit |
| --- | --- | --- |
| Trip / Person / P1 | Existing Core source/identity/receipt and Reader contracts | Real source2 structure and original operations/Person mapping are verified by actual v2 qualifier in the combined tests. Real server publication and target Core read authority remain synthetic; no new cloud Trip/P1 PASS. |
| Ready Capture TEXT/PDF/PNG | Existing Capture restore/Submission/LocalCapture stores | Real source BLOBs, real target SQLite, current migrations/triggers, one target transaction, fixed Capture/Payload/Batch/Input IDs, original hashes and acceptance revisions, independent readback. New Auth composition passes. |
| Immutable Auth records | Existing Guest recovery-file interface | Actual on-disk PREPARED/MAPPED/RESTORED; exact original preparation/plan/receipt; separate Node process reopens and resumes. No new repository or sync engine. |
| Unsubmitted drafts / pending / historical references | Auth typed recovery codecs plus respective Capture/Core owners | Original fixture draft bytes are preserved, not declared migrated. Nonempty unsupported retainedRecovery is rejected before target writes. Complete codecs and coverage remain required. |
| Documents / Source / Tasks / Import intents | Their existing owning pipelines | Only prospective Document identities are preserved by the manifest. No Document registration, Source, Task, executable Submit or Provider request is created. |
| Guest Profile / other P types / Ledger | Existing approved owning contracts | No remote Profile change or implicit migration. These are not exempt from full census; unknown/unsupported coverage must block activation, retain source and obtain its own codec/authority. |

`LOCAL_READY` means local inert custody only. It does not certify complete Guest
inventory, cloud ownership, Session installation, Guest release or deletion.

## Validation

New Auth tests: **12/12 PASS**. Independent reviewer separately ran the same 12
and returned SCOPED_SOURCE_AND_ISOLATED_LOCAL_PASS, no findings.
Current-Main compatibility for the reused Capture candidate: **16/16 PASS**.
Directly affected legacy recovery: **31 existing tests PASS**, plus the exact
historical checkpoint-file guard ported from `8f5064fa` **1 PASS** (the 31 stable
cases skipped on that final single-case run). No new/old checkpoint ambiguity.
Full `tsc --noEmit`, scoped ESLint and diff whitespace PASS. No UI changed.
Previously stable Auth/Import/Trip tests were not rerun indiscriminately.

Positive and negative tests include: three original materials; actual source
SQLite BLOBs and immutable source/draft hashes; target rollback at writes 1/4/12;
lost COMMIT response; completion missing before write; lost completion response;
independent child-process recovery; same-ID repeat; wrong target Account and
Account switch; another Account's same-ID private rows unchanged; UNKNOWN status;
cancelled history; corrupted source bytes; unqualified retainedRecovery; completed
target disk-loss fixture rejected without auto-recreation.

`DATA_INTEGRITY.json` records one actual synthetic run: materials 187 / 1676 /
42630 bytes with hashes `6469da14…` / `f58061aa…` / `078de830…`, same Capture IDs,
three Payloads/Inputs/Captures, one Batch, no sync operations; distinct parent
and child PIDs with child target/checkpoint writes both zero. Original receipt,
preparation/plan digests and source/draft integrity are pinned there. Source/target
SQLite and checkpoint files were disposable test fixtures, removed after tests.

Trusted source-freeze, schema registry/full-census qualification, authenticated
publication and no-submission-intent ports are **explicit synthetic fixtures**.
This proves local data integrity/transaction/process recovery, not actual server
or full-workspace eligibility. The retained raw draft is a preservation assertion,
not a claim that its typed recovery codec is implemented.

## Reused prerequisites — no whole old-branch merge

Prerequisite commit `0ca68f718` imports exact scoped code, preserving Main's
current Import/Native/migration registry:

- Auth checkpoint original `caf33c38`, integrated `8f5064fa`;
- Core source2 original `8003d754`, available through Auth `2e878e8a`;
- Auth original receipt2 qualifier `d3fa61cc8`, timing clarification `8a735cbf2`;
- Capture ready-custody manifest/restore `38c5f290` (local fixed candidate).

Old fileless/source1/receipt1/recovery1–3 semantics remain unchanged. New checkpoint
files are recognized only by their explicit new reader; legacy recovery refuses
new Capture history instead of treating it as empty. No SQLite 76 registry, old
Backend image, S02 parent, Invite/Revoke code or Profile authority is imported.

## Minimal Native hookup

Native remains the Settings/Navigation/Startup/SQLite unique writer. This candidate
does not edit those files or mount a Guest producer. In normal Auth composition:

1. Keep the legitimate Guest source frozen and explicitly confirmed target Account
   pinned. Supply the existing Account generation/context and Guest freeze guard;
   do not copy Session/Keychain/SQLite. The source guard must remain valid through
   publication recovery, not blindly reuse a pre-publication-only UI lease.
2. Open existing Guest recovery files and the canonical target Account DB. Inject
   real registry/complete-partition qualifiers, normal authenticated original
   publication/status/receipt reads, target Trip access Reader, frozen source-byte
   reader and actual Account ImportSubmission-intent reader. No boolean or callback
   from a feature screen may stand in for these owning capabilities.
3. Call `prepare` once on the confirmed immutable mapping; after normal authorized
   server publication, call `resume`. Reopen the same factory/files/binding after
   restart. Never create a new adoption/operation for UNKNOWN or missing response.
4. Do not install Session, activate target, release/delete Guest, enable Capture
   or report cloud sync from `LOCAL_READY`. First complete actual Core readback,
   every retained partition/codec and the existing formal Session install gates.

The Node child runner is DEV-only under `scripts/auth/`; it imports test fixtures
only and is not imported by Native or normal app bootstrap.

## Remaining exact interfaces / DEV qualification

| Owner | Minimum delivery | Acceptance / unlock condition |
| --- | --- | --- |
| Auth + Core | Normal preflight2 grant, immutable staging/composite3, original status2/receipt2 service and target Core Trip/Person/P1 readback | Actual source2/full-partition/current identity proof, atomic authority/receipt, original-ID UNKNOWN recovery, compatible normal authenticated Readers. Post-PUBLISHED receipt qualifier must NOT be used circularly to authorize creation of its original plan. |
| Capture + Auth/Core census | Real complete inventory/registry qualification and typed draft/pending/historical dispositions | Every frozen table, BLOB, draft, reference and producer accounted for; no filtered census, no unsupported rows silently omitted. |
| Capture + Native | Frozen source-byte and actual Account intent readers plus lifecycle fences | Valid original bytes/current source through recovery, inert target on open/foreground/cold, no hidden Submit/Task/Source work. |
| Native | Normal repository composition and Account activation checks | Above ports present; same target Account/cache binding, real Core readback and all partition completion before existing Session installation. |
| Root2 / protected Writer | Exact current compatible DEV software/schema/ACL/runtime and original synthetic scope | Fresh preimage/CAS, unique writer, independent close/restore and precise approval if protected change/runtime activation is necessary. No previous limited QA window is inherited. |

No Hosted, OTP, Provider, protected SQL, credential access, Production, source
deletion, formal adoption, Main merge/push or credits use occurred. No Owner
interaction is requested while these service/coverage dependencies remain unmet.

Automatic approval rejected direct read-only coordination messages to Core and
Capture because it did not recognize this turn's direct outbound authorization.
No message was sent and no proxy/reroute was used. Local fixed candidates and
source evidence were sufficient for the implementation/tests above; live Writer
or post-candidate interface status has not been confirmed through those chats.

Per Owner instruction, stop after the concentrated delivery. Beta/TestFlight NO GO.

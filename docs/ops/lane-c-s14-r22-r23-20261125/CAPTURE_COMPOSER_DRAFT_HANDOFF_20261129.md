# R05 local composer draft owning handoff

Base Native Main `24ed6e614cecff9df7d9f436de41c0829e23fcca`.
Branch `codex/lane-c-r05-capture-draft-20261129` in the existing Import worktree.
Import is sole Writer of `captureDraftRepository.ts` and its test. Auth explicitly
ACKed the ownership and inventory/restore shape. No Auth/Native file changed.

## Exact exports and consumption

```ts
readCaptureDraftInventory({ accountId, generation, assertCurrent })
  // Promise<CaptureDraftInventory>
captureDraftInventoryCheckpoint(inventory)
  // { canonicalText, bytes, sha256 }
adoptCaptureDraftInventory(inventory, {
  binding: { sourceGuestLocalId, targetAccountId, adoptionId },
  context, account, assertSourceGuest, assertPublished, assertTripReadable,
})
  // Promise<{ drafts: {owner, snapshot}[], readback: {canonicalText, bytes, sha256} }>
```

Inventory contains fixed Account/generation, sorted `files[]` with store/name,
actual byteCount/SHA256 and validated schema1 draft where applicable, and explicit
`uncovered[]`. It enumerates both entire account-private directories, not SQLite
Batch hints. Unassigned and Trip slots, `.json`, `.previous` and valid hash-named
orphan originals are included. Pending, unknown files/directories, unknown JSON
metadata, malformed/scope-mismatched drafts and missing originals are uncovered.
Directory read failures propagate. Empty means complete successful enumeration.

Auth must pin the exact canonical inventory checkpoint into its existing full
freeze/partition qualification. Its `assertPublished(inventory)` verifies that
fixed proof and the original verified PUBLISHED publication under the same
binding. This trusted callback grants no authority merely by receiving a local
digest. Source guard holds the original Guest writers frozen. Target context and
`account()` must be the verified provisional Account; every selected/prior Trip
is independently read before and after restoration.

Invoke outside the Session transition lease. Copying reuses the existing
`adoptCaptureDraft`, normal schema1 save/fallback and original hash store. Its
existing inner AccountApplyGate is preserved, with no outer nested acquisition.
Publication qualification is outside that gate. No Slot, Trip, Capture, Batch,
Task, Source, Operation or account is generated. A different/nonempty target
draft rejects; partial copies can retry on the original hashes and same owner.

The current normal record per owner is restored, with `.previous` used only by
the existing fallback rule. Guest current/backup/pending/unknown files are never
deleted or released. Valid backup/orphan original bytes are copied as private
custody, without execution rights. Historical backup metadata stays pinned in
the retained Guest source; the result is not proof that every historical backup
became a separate target editor. Source release is not authorized here.

Actual target drafts are reopened by normal `readCaptureDraft` and original
readers. After the final external await, a synchronous raw-byte scan pins the
selected target json/previous file and original staging IDs. The readback's
canonical bytes/digest binds target Account/generation, these actual file pins
and hash-verified copied originals. It is local readback evidence, not an Auth,
Core or Provider receipt. Auth still owns partition/census/locator and Session
installation. Normal Capture route already reads the same target account/Trip
slot into `createCaptureStaging.restore`; it never submits that snapshot.

## Normal Writer freeze coverage

`saveCaptureDraft` reaches `writePersistedDraft`, which now checks the existing
Auth `hasActiveGuestInventory` and `assertGuestPublicationNotRequested` before
any write. `retainCaptureDraftSelection` checks before native read and again
under the existing AccountApplyGate before original retention. A picker already
reading bytes cannot write past a newly acquired freeze. No second lock or
freeze registry was added. Adoption writes only to the verified target scope.

## Evidence and review

24 focused repository tests PASS. Coverage includes original regressions plus
multi-slot/unassigned restore, normal staging reopen and remapped container URI,
original preview, source preservation, orphan/pending inventory, publication and
source-pin failure, normal Writer freeze, unknown metadata, late target edit and
invalid UTF-8 target bytes. Test filesystem and Auth/publication are injected;
no real account, native filesystem, device, Provider, Hosted or SQL operation.
Full TypeScript, scoped ESLint and diff check PASS.

Independent source review passed. The reviewer found one P2 in the new raw-file
pin: decoding/re-encoding text could report a different SHA from the file bytes.
Fixed with installed Expo `bytesSync()` plus fatal UTF-8 decode of those same
bytes. Independent narrow re-review and the corruption regression PASS. No
remaining source blocker was found. Native/real Auth composition remains unrun.

## Simplification / data path checklist

Reused the original two directories, schema1, `adoptCaptureDraft`, normal editor
reader/staging, Auth freeze/publication fence and Account gate. No new persistent
store, queue, parser, schema version, account restriction or auto Analyze/Upload.

1. Ownership: existing local-private draft and originals; raw user text retained.
2. Storage: original `import-drafts`/`import-originals`; fixed account/Trip slots.
3. Sync/backend: no cloud field, DTO or Save change; existing PUBLISHED authority
   is consumed by Auth, not created here.
4. Conflict/offline: source freeze/CAS, target conflict, hash-idempotent copies,
   source retention and fail-closed uncovered inventory.
5. Evidence: local mocked-filesystem L1/L2, independent source review. Real
   Native cold restore and any formal publication evidence remain owning gates.
6. Remaining delta: Auth must include this exact source proof and destination
   readback in its existing partition/locator, then Native verifies ordinary
   Capture reopening after installation. Attempted cross-Actor/UNKNOWN keeps
   original IDs; this local draft path does not qualify it. Whole R05 and
   Beta/TestFlight remain NO GO.

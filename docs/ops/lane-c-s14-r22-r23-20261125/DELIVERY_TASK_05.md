# R05 Import submission scoped read — 29 November 2026 NZDT

LOCAL_PASS for the repository interface. Full R05 remains
BLOCKED_BY_OWNING_INTERFACE. Base `c03a00551`. No Auth/Native files, schema,
Hosted, device, Provider or formal business operation changed.

The ordinary `readImportSubmission(model)` requires the installed adopted
Account. It cannot read the frozen Guest or a verified provisional target before
Session installation. Import now exports a narrow read-only owning port from the
same `importSubmissionRepository.ts`:

```ts
const reader = createScopedImportSubmissionReader({
  accountId, generation, assertCurrent,
});
await reader.read({ tripId, batchId });
await reader.inventory();
```

Auth supplies `assertCurrent` bound to the exact held Guest freeze or verified
provisional target, Account and generation. It runs before and after native
reads. Repository scope is immutable, IDs are validated, and persisted Account,
Trip and Batch must match. For each source Batch, use its actual frozen Trip
assignment; missing assignment is not proof of missing intent. This port grants
no Session, Trip ACL, publication, Submit or Provider authority.

Both readers share the original schema and record decoder. The scoped reader
enumerates accessible native parent directories and the account directory. It
returns null only when both committed `.json` and `.previous` are absent from
that listing. Listing errors propagate. A malformed current record can use the
existing valid previous record; all-invalid records or scope mismatch reject.

`inventory()` lists the entire Account namespace, without SQLite Batch hints.
It returns each `.json`, `.previous` and `.pending` as
`{batchId, variant, record}`, including orphan IDs and pending-only evidence.
Unrecognized filenames, directories, malformed records or wrong owner/filename
bindings reject. Nothing is rewritten, discarded, adopted or treated as a new
Submit. A normal read returning null with pending-only evidence cannot certify
an empty census.

## Validation and exact remaining integration

- 12 focused repository tests PASS, including the five ordinary reader/write
  regressions and seven scoped-reader/census cases. They cover foreign installed
  Account, actual listed absence, unreadable directory, fallback, corrupt/mismatched
  records, lost freeze, generation/late-account change, orphan and replacement
  variants, pending-only evidence and unknown inventory files. Native filesystem
  uses an in-memory adapter in these tests.
- Full TypeScript, scoped ESLint and diff check PASS. Existing single TEXT and
  mixed Provider/Save suites were not rerun. No device or independent visual
  acceptance is claimed.
- Auth/Native must compose `read` into frozen-source and provisional-target
  `readSubmissionIntent`, and include `inventory` in the actual full file census.
  Do not filter the census to manifest/SQLite-listed Batch IDs. The complete
  workspace census must still cover the other stores.
- Existing Capture qualification continues to reject executable submission
  intent and retained Task/Source/processing rows. This read port does not add
  attempted/UNKNOWN adoption. Those records require original owning receipt and
  coverage/readback before release or execution can resume.
- No frozen Guest SQLite opener, Session install, Auth census or Native producer
  was modified. Those remain their owning writers' integration points.

## Simplification

Reused existing schema, account directory and fallback decoder. No second intent
store, adoption wire version, authentication path or migration. The new surface
contains reads and full namespace enumeration only; existing mutation authority
is unchanged.

## Data path checklist

1. Ownership: existing account-private local submission/recovery metadata.
2. Storage: unchanged `import-submissions/<Account>/<Batch>` files and variants.
3. Backend: no DTO, endpoint, sync or write change.
4. Conflict/offline: guard before/after, exact scope, error-preserving census;
   attempted evidence never becomes empty or a fresh operation.
5. Evidence: focused L1/L2 adapter tests; real frozen/provisional composition and
   authorized Native recovery remain pending.
6. Integration delta: Auth/Native full census/frozen handle/session wiring and
   original attempted-operation qualification.

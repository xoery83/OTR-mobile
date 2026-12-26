# Documents & Storage Beta V2.1

Baseline and branch · 2f9d9c0f01c9d7287b807141fdd711db279dcc4c,
codex/documents-storage-beta-v21. [Decision](../../adr/2026-12-26-attachment-storage.md)
and [60 independent cases](acceptance.csv). Resume with git status and log.
Never replay an unknown write without reading its original operation.

Sydney read-only check · 2026-12-26 07:46 UTC. otr-dev-backend
b4d460f18922 runs as otr with mounted server-capture and managed MCP
artifacts. Public Beta 015 runs 0eeffe332b42, issuer 03192d8fef03.
No dedicated attachment mount in either service. /srv shares ext4 root
(193 GiB, 155 GiB free, 24,991,144 free inodes), 8 CPUs, 23,463 MiB RAM.
This is no allocation or backup guarantee. No live changes. The connected
Trip.XO tool inventory has no stage_trip_file. No real client or device evidence.


## Owner amendment and operating boundary

At 08:16 UTC the current Sydney host reported 165,540,040,704 bytes
available and 24,991,144 free inodes. The Backend UID/GID is 10001/999,
with a read-only root. The approved 10 GiB budget fits with 32 GiB host
headroom. Use a persistent private host directory and bind mount. The
external APFS volume reports no volume encryption. Its 15 December Shared
DEV sparsebundle reports encryption enabled. Always use a verified private
encrypted image on this SSD. The existing PostgreSQL backup alone does not
contain any new attachment bytes. See the [Owner decision](../../adr/2026-12-26-attachment-storage.md)
and [backup procedure](../../ops/DEV_BACKEND_RUNBOOK.md#standard-shared-dev-postgresql-backup).

## Evidence

Code under review · 8216cd69c on the branch above. The matrix records
separate results for every supplied row. PARTIAL always means open. A
contract PASS applies only to the named synthetic decision.

- **Sydney host** · Created the approved empty directory with
  [the first-install script](../../../scripts/attachments/prepare-shared-dev.py).
  Two disposable containers used the existing Backend image, UID 10001,
  no network, no credentials, read-only root and only this bind mount.
  [The volume probe](../../../scripts/attachments/volume-probe.ts) wrote
  the generated hotel PDF, exited, then a fresh container mounted the
  directory read-only. Both reported 600 bytes and SHA-256
  `9e02ff949355e4d02fb7fd025da4c3f46023293e173364e133d11de1e6d6d7d5`.
  Synthetic probe ID `76438a81-5ef2-43f7-88b7-51ac09504612` is retained
  outside the business catalog for repeatable readback. It has no user,
  trip or operation receipt. No service restart, image replacement, live
  database change, customer file or public channel was involved.
- **Local** · 452 tests in 25 targeted suites, plus 67 MCP tests in
  beta and managedDevBeta. Root and MCP typechecks, scoped lint and UI
  and SQL guards. [SQLite cold reopen](../../../src/data/sync/documentUploadQueue.test.ts)
  uses real migrations and a simulated worker. Duplicate intent enqueues
  once, account switch prevents dispatch, ordinary workers skip this kind,
  hidden document conflicts. [Legacy projection](../../../backend/src/tripCoreV2PgRead.test.ts)
  preserves the prior owner metadata without disclosing the custody key.
- **PostgreSQL 17** · [Integration](../../../backend/src/attachments/catalog.sql.test.ts)
  uses seeded substitute parents and ACL functions, selected existing Core
  tables and guard preimages, candidate SQL, a real local directory and
  the same PDF. Mock platform and managed admission. One APPLIED receipt,
  one private Document and six links. Owner GET matched the source, a
  different account received 404. Native commit response loss recovered
  with a status GET and original GET after just one PUT. Failed scan,
  legacy operation collision, missing preview, revoked generation, stale
  store CAS, copy interruption, reserved capacity and inverse CAS covered.
- **Isolated restore** · [Rehearsal](../../../backend/src/attachments/recovery.testHelper.ts)
  exported one repeatable-read snapshot, encrypted a custom pg_dump, the
  manifest and four originals with an ephemeral test key, restored into
  an empty database and fresh private root, verified four hashes, compared
  Core receipt digests and links, replayed one later revocation and checked
  three remaining authorized catalog entries. No production key custody,
  old bucket restore, account deletion test, RPO or RTO claim.
- **MCP** · [Private SDK tests](../../../mcp/beta.test.ts) exercise
  discovery, annotations, grant rejection and parameter shape.
  [Admission](../../../backend/src/attachments/archive.ts) tests inject a
  synthetic risk decision. No active issuer expansion or client upload.
- **Shared contracts** · [X01–X09](../../../backend/src/attachments/storage.test.ts)
  use the supplied synthetic resource, two real temporary directories and
  policy helpers. No Photos domain registration, product entities or UI.

### Reproduce the isolated DB exercise

Use a fresh disposable PostgreSQL 17 cluster, empty listen_addresses and
a private socket directory matching /private/tmp/tripxo-attachments.XXXXXXXX.
Use only local postgres with no service file, password or linked credentials.
Create roles anon, authenticated, service_role, otr_trip_core_v2_gateway
and otr_trip_core_v2_writer as NOLOGIN. In a fresh otr_attachment_fixture_v21
database apply scripts/attachments/parents.sql, then
backend/sql/attachment_storage_v21_candidate.sql and the SQL printed by
`python3 scripts/attachments/isolated-core.py`, with ON_ERROR_STOP enabled.
Set OTR_ATTACHMENT_FIXTURE_SOCKET to that directory and
OTR_ATTACHMENT_RESTORE_DRILL=yes on its first run. Put pg_dump and
pg_restore on PATH. Run `node_modules/.bin/vitest run --configLoader runner --no-cache backend/src/attachments/catalog.sql.test.ts`.
Use a new database for every restore drill. Without the socket the
integration test skips. The test does not validate current hosted grants.

## Integration delta

Documents & Storage owns this candidate. Independent review at 548d1a5a4
accepted a closed PR only. 8216cd69c addresses failed transfer leases,
scope locks and legacy operation collisions, lifecycle and consent checks,
owner history, old-client projection, capacity floors and status during pause.
The public plugin, active Backend and TestFlight have no activation.

1. **Data ownership** · Cloud shared once explicitly saved. Private by default.
   Local sources stay local. File URLs, request tokens and in-memory bytes
   are transient. No drafts, guest files or historic pending uploads promoted.
2. **Local storage** · Existing Import source and SQLite Core mirror with
   sync_operations. No filesystem path in the business DTO.
3. **Sync and Backend** · Authenticated reservation, verified upload, CAS,
   bounded readback. New Ledger provider remains injectable only.
4. **Conflict and offline** · Check original operation first, preserve source
   on loss, never silently replace different content or adopt an old intent.
5. **Required evidence** · Scoped L2 and SQLite tests above. Native L1
   and real DEV L3 pending. No CLOUD_E2E_PASS.
6. **Remaining work** · Full role and schema rehearsal, managed issuer,
   real client origins, Inbox recovery and dispatch, member grants and
   revocation, background reconciliation, cache leases, Ledger cutover,
   extended formats, deletion, performance and paired live backup drill.
   First next task is validating Core guards against the full DEV schema
   and wiring transaction-bound managed admission before private activation.

## Activation, rollback and Owner queue

The Owner approved 10 GiB on the existing disk, encrypted SSD reuse, iPad
and simulator synthetic testing, and synthetic-only Shared DEV after review,
backup and safety checks. No additional disk or public release is requested.
The private upload client, synthetic identities and Trip must be positively
identified before any real test. No current connected tool exposes stage_trip_file.
Keep the legacy app and user files intact. Resolve missing client registration
or device login with the Owner only when the candidate is qualified.

Keep online writes closed until a verified paired encrypted backup and
empty-target restore include the new object manifest. Preserve all objects
referenced by a snapshot. Reapply later access restrictions and deletions
before enabling readback. Check image provenance, hashes, ACL and rollback
with a private candidate first. No public route, no default provider switch.
In an incident pause creation, uploads, backfill and distribution. Keep
authenticated status and reads on a compatible build. Reconcile the original
operation IDs and verify independent hashes before resuming. Revert location
by inverse CAS while retaining both copies. Never drop a used schema or
restore an older permissive ACL in place of the current decision.

## Simplification

One Backend, existing Auth and Core writer, one host directory and the
existing queue. No additional daemon, partition, billing system or photo
product. Unknown in-flight files remain reserved until reconciled.

### Follow-up review

8216cd69c was accepted for a closed PR only. Follow-up changes treat
live upload leases as retryable, refuse terminal queue reuse and block
promotion during unreconciled Core changes. The version transport now
negotiates the same projection. The runtime exposes the version reader
only with the candidate configured. The first activation must leave
importPromotion false until all legacy association commands and pending
unlink operations qualify. No Client SLA inferred from the version test.

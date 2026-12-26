# Documents & Storage Beta V2.1

## 27 December standby CI and Sydney preflight

[PR 780](https://github.com/xoery83/OTR-mobile/pull/780) merged as
`b41a6a133dfa629f0b12eafe658eea4962629495` after independent review and
[CI 51993381434](https://github.com/xoery83/OTR-mobile/actions/runs/51993381434)
on `78e55db0e00572f38dec8e29048656ae7849b243`.

Sydney built Backend image
`sha256:41e4dfc7c29e36b58382c04d40e3916c2af606a99c7fb9e438e546d11437d357`.
An offline container verified nine artifact digests, loaded the runtime
as user `10001:999`, and read and decoded the exact 600-byte synthetic PDF.
The corrupt sample was rejected. Caddy's in-memory comparison matched the
adapted incumbent configuration after removing the single synthetic Trip
matcher to port 8788. The source and draft digests are respectively
`eb71d034da51541dc44026d51c33554b2da1a6dcd41c7aa789af24dfda251310` and
`26b5683092869c7ff9e881e8962b0c38000b7e21451c2ef7b5380a4cd7897a99`.
No Caddy reload occurred. The initial loopback script stopped at its
container-absence precheck. The independently reviewed revision used an
explicit container inspect and reached its post-stop assertion after the
loopback health, authentication and out-of-scope route checks. Docker had
yet to finish auto-removal when the script checked. A subsequent separate
inspect confirmed the container absent, 8788 free and the incumbent image
healthy on 8787. Record the runtime checks and subsequent cleanup as
separate evidence. No public route or authenticated file was exercised.

The follow-up opened one normal OTP session for the verified ordinary
synthetic uploader. An authenticated attachment-aware Core collection
request reached the isolated Sydney candidate on loopback and returned
HTTP 200. The response matched the account and Trip and included the
known private P3 Item at revision 1. A different Trip returned 404.
The exact standby stopped, completed bounded auto-removal, and confirmed
the incumbent process start time and health. The OTP session was revoked,
then refresh was independently rejected by Auth. This verifies the
authenticated server metadata path. It did not bind or download a file.

The [ChatGPT file input schema](https://developers.openai.com/plugins/reference#define-file-inputs)
uses `file_id` and `download_url` with optional string `mime_type` and
`file_name`. The pilot descriptor uses this shape with a PDF-only media
constraint. The reference does not specify a fixed download host or its
addresses. The configured exact hostname and IPv4 set still require
qualification with a real handoff. Do not retain signed URLs in evidence.

A separate read-only query found zero issued, active Shared DEV OAuth
Grants for the verified synthetic uploader. It searched only that
account, the DEV issuer and the DEV resource. The current ChatGPT
connection represents another identity. The Owner Action Queue is to
identify the existing private ChatGPT test entry, or confirm one is
needed, so the uploader can authorize a separate test connection. The
Owner confirmed that no private entry exists. The published Shared DEV
OAuth metadata advertises `openid` and `offline_access` with the existing
issuer. It advertises no dynamic registration or client metadata support.
The owning ChatGPT registration uses HTTP Basic client authentication.
The separate `Trip.XO Documents QA` plugin was created in personal scope
with PRIVATE visibility. A platform readback verified the current release,
both connection manifest formats, the exact Shared DEV resource and
registered client identifier, and no packaged credentials. Keep client
secret entry in the platform interface and synthetic Grant authorization
in the ordinary account flow. Connection activation and attachment tool
discovery have yet to be verified.

### Linux volume fault rehearsal

The exact [fault probe](../../../scripts/attachments/volume-fault-probe.ts)
bundle `ac8c056017e9efe357edc3e8dc725fa37456d189f26ec90451ab9910613fb4d2`
ran in the Sydney candidate image under UID 10001 with no networking or
host mounts. Linux actually returned ENOSPC for a two MiB tmpfs and a
separate 48-inode tmpfs. In each case the provider refused a new publish,
returned the exact existing PDF, kept staging empty, and published and
read back verified bytes after the filler was removed. It also refused a
read-only provider, a missing mount and a synthetic scanner exception,
then recovered the valid file. The ordinary API was outside this fixture.
This is isolated provider evidence for F44.

## 27 December live synthetic fixture

[PR 779](https://github.com/xoery83/OTR-mobile/pull/779) merged after
independent review and [CI 51988847508](https://github.com/xoery83/OTR-mobile/actions/runs/51988847508)
on eacb11573. Main is `ed6a057279188cd30780182e2a19be75eeca6932`.
Continue in `codex/documents-storage-pilot-v21`.

Shared DEV Auth independently verified all three synthetic accounts.
The organizer used the normal Backend profile bootstrap. A legacy Trip
create request returned 400 and original receipt GET 404. A separate DB
read confirmed both the Trip and operation receipt were absent. The
sustained runtime requires V2. After reconciliation, the corrected V2
request kept the Trip and original operation, represented Sydney as a
structured destination, and succeeded. The individual receipt GET and
a separate TLS-verified read-only SQL query matched the Trip, organizer
and receipt. The temporary Host session was revoked. At this checkpoint
the Trip has zero ordinary members. The account labels are planned roles.

The standard DEV backup login reached the explicit session pooler using
verify-full with the pinned CA. Client introspection confirmed TLS and
the server confirmed a PostgreSQL 17.6 read-only transaction. This is
transport preflight. Retained paired backup and recovery qualification
remain outstanding. No attachment DDL has been applied and the private
candidate is inactive. A02 and B08 remain blocked pending the real client,
the attachment storage route and authenticated device verification.

### Retained preactivation backup and roster

Both synthetic Person slots were authored by the organizer through the
ordinary parent-bound V1 Person path and independently read back as
unlinked. No Trip member binding has yet been claimed from these receipts.

The SSD retained `attachments-dev-preactivation-20261226T183344Z.sparsebundle`
using AES-256 with a separate Keychain entry. It contains a consistent
Shared DEV public schema-only snapshot while the attachment catalog was
absent, the forward and empty-only inverse SQL, and the exact 600-byte
synthetic Sydney probe. No user rows were exported. The CLI Keychain read
timed out. The OS Keychain API then retrieved the original key with UI
interaction disabled, and a new process reopened the **same** archive
read-only, verified all four hashes and inspected its schema-only TOC.

A separate temporary PG17 Unix-only fixture installed the archived
forward SQL, applied the archived inverse, checked the four original
function fingerprints through the inverse guard, and confirmed the
attachment namespace was removed. It restored the probe independently
and matched length and SHA-256. The fixture shut down normally. This is
paired empty preactivation rollback and synthetic original recovery. The
full post-activation operational restore, deletion and retention evidence
remain open. Keep the exact archive and its Keychain reference separate.

### Membership and dormant Shared DEV installation

Both planned ordinary members independently read their linked Person
bindings and original claim receipts. A check of the owning
`journey_members` roster verified each synthetic account, matching Person,
`group_member` role and no removal marker. Both have their own profiles.
The one test invitation was limited to two uses and twenty minutes.
All three temporary sessions passed server-side revocation checks.

The managed forward package was applied once after rechecking the four
original function fingerprints and the absent namespace. Independent
readback verified the seven empty RLS relations, four installed
fingerprints and five restrictive authenticated SELECT policies. The
existing writer gained the expected storage schema grants. There are no
store registrations, persisted attachment bytes bound to business
records or new file grants. The schema is installed in Shared DEV.
The two live service images and the private file routing arrangement
are still in their pre-candidate state.

### P3 target and standby qualification

The ordinary synthetic uploader created a private, SELF P3 hotel Item
through the existing Core V2 transport. The normal Backend returned an
APPLIED original-operation receipt. A separate read-only check matched
the canonical intent and its SHA-256 domain digest, the created Item,
its owner, PRIVATE visibility and revision 1. The short-lived login
passed local-scope logout and provider refresh refusal. This Item is the
intended attachment target.

The incumbent Backend uses the required 8787 host port. Port 8788 was
free in Sydney and is reserved by the new explicit Shared DEV standby
profile. The listener canonicalizes its allowed routes once, declines
GET bodies and serves only health and the selected pilot Trip's necessary
attachment and Core read paths. Standby starts only the owning Trip
runtime. It leaves ordinary background work and the legacy MCP host to
the incumbent. Five local suites passed 108 tests. TypeScript and scoped
ESLint passed. The standby is not mounted or routed yet.

## 27 December candidate preparation

[PR 778](https://github.com/xoery83/OTR-mobile/pull/778) merged at 18:10 UTC from reviewed head 0640ad44c.
Main is `53d20ec291c54bd2a37c0cf12335eff6a882ac37`. [CI 51986425603](https://github.com/xoery83/OTR-mobile/actions/runs/51986425603)
passed on that head. The loaded Shared DEV tool inventory still lists 59
tools and no file stage tool.

The 18:04 UTC Shared DEV catalog read returned PostgreSQL 17.6, no
otr_attachment namespace, the expected no-login writer and gateway,
all four exact candidate preimages and RLS on the five relevant Core
tables. The query used a read-only transaction and inspected catalog
metadata. Repeat this check before applying any DDL.

The Sydney incumbent image IDs were unchanged. The 0700 attachment
directory was owned by 10001:999 with 165277872128 bytes available.
The incumbent Issuer configuration is read-only, 0:1000, with 0550
directories and 0440 files. The new image runs as 10001:999 for private
storage. Two offline container checks used the same synthetic file
and read-only attachment marker. With no supplemental group the
configuration read was denied. With GID 1000 it succeeded, and both
runs could read the volume marker. Use the supplemental group in the
private candidate assembly for the reviewed read-only configuration.
The test did not mount the incumbent configuration or start a listener.

The rendered managed forward SQL SHA-256 is
`1ffbfbd25d9359286a48ab3d73e1b2d24c09cad3db65ddf2b75a5498e407842c`.
The empty-only inverse SHA-256 is
`a322311779015e7e7f5d8735ceff93a573ed8641c4be3972fd0022718358e50d`.
The inverse must refuse retained attachment or consent history.
Deployment is still candidate preparation. Record the retained paired
backup, restore and actual route checks separately from the synthetic
rehearsal before authorizing file writes.

## 26 December overnight handoff

[PR 777](https://github.com/xoery83/OTR-mobile/pull/777)
[CI 51936453165](https://github.com/xoery83/OTR-mobile/actions/runs/51936453165)
passed for b07990a18. Merged at 10:54 UTC. Main
`59e1f90fd6b5b795ea1c0039a231b2c81c60e0b5` has the same tree as that reviewed
head. Continue in `codex/documents-storage-consent-qa-v21`.
The private ingress delta at `5c117eb6b63ce0bb7f3fe054e622ed3ccd618406`
passed independent review for default-off merge only. Its candidate Issuer
`sha256:64c0131709c935dc9cf18ae4b8ce2180d00f3754e8340ac807797d726f14758c` passed
8 file comparisons, module load, 600-byte marker read, decoder controls
and six simulated ingress checks inside the offline Sydney container.
Pair it with the b07990a18 Backend from [private consent ingress](#private-consent-ingress).
These are inactive QA images.

The final targeted run on that branch passed 32 overlapping cases for
identity, transfer and PG17. The encrypted SSD synthetic rehearsal sealed
six files and read them back from a read-only mount. Four originals restored,
three readable after revocation. Snapshot 45 ms, round trip with restore
2216 ms. No real data or retained operational pair. All four private PG17
fixtures stopped cleanly. Both iPad jobs finished with their QA builds
retained for the next session.

At handoff the 60 cases are 9 synthetic design passes, one controlled-source
pass, 40 partial, 8 not run and 2 blocked (A02 and B08). No L3 pass inferred.
No service replacement, hosted DDL, live grant change or public release.

The active edge file matched SHA-256
`eb71d034da51541dc44026d51c33554b2da1a6dcd41c7aa789af24dfda251310`.
The DEV resourceReader handles GET and POST for /mcp/connections. The
file-consent path instead reaches the closed MCP 503 fallback. An in-memory
Caddy adapt of the same file plus /mcp/file-consent on **only that DEV
matcher** gave candidate source hash
`835e4d3a2be5fa085b7d04c7611c9bbf9d701320c273bafc8dfba471bdfb1745`.
Removing just that path from the adapted matcher gave exactly the original
adapted JSON. The host file digest stayed unchanged. No file write, load,
restart, traffic cutover or live validation of the proposed route.
If the preimage changes, re-evaluate the diff. Keep the closed fallback
until the correct private handler is mounted and verified. Roll back that
single route only with a reviewed preimage and keep all bound objects.

The supplied CSV and repo match on all 60 IDs and seven definition fields.
The stored shared fixtures equal the supplied JSON. All referenced evidence
files and Markdown anchors exist. Use the row-specific evidence levels.

### Next session

1. Fetch main, confirm no competing change, publish the reviewed private
   consent branch and follow its PR, CI and independent review to completion.
   The latest local changes after code review are handoff records. Do not
   conflate the built Issuer with a merged or enabled one.
2. Validate the isolated candidate pair, current grants, role and DB
   preimages. Rehearse a retained operational pair and restore, including
   access changes, before activating synthetic-only ingress. No new volume.
3. Confirm an ordinary synthetic member, Trip and private ChatGPT Grant.
   The connected session and Host fixture are insufficient. Owner queue
   remains only interactive login or registration when needed. No tokens
   in reports. Start A02 and B08 with the known PDF and a clean recipient.
4. Continue independent gaps in the matrix, including Import inventory,
   Inbox to Trip with provenance, sharing and revocation, new Ledger
   writes and old receipt access, offline and recovery. Photos remains
   limited to the [shared design](../../adr/2026-12-26-attachment-storage.md).

## Starting baseline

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

Initial evidence · 8216cd69c. Later checks are recorded below. The matrix records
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
- **Local** · 438 tests in 23 targeted suites, plus 67 MCP tests in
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

## 26 December · deployment qualification

Independent review of 382458aafb2a1e402142d00a927515014ebd609b accepted
a default-off candidate only. The subsequent version reader also gates the
actor and Trip, with negative tests for mismatched principals and shutdown.
The Import feature requires both an explicit Native promotion flag and
Backend permission, including the binary phase. Keep them off.

A read-only catalog query to the linked Shared DEV project confirmed
PostgreSQL 17.6, no otr_attachment schema, the writer insert and scope gate,
gateway Import lock and legacy receipt read grants. It also found four
matches for the old read-state anchor. The updated anchor includes the
gateway and writer branch. All four current function definitions were
substituted in the isolated PG17 fixture. Other parent tables, membership
and guest checks remain simplified. The full binding and encrypted clean
restore rehearsal passed again. No hosted DDL was applied.

[Offline SQL packaging](../../../scripts/attachments/package-sql.py)
pins the four original function definitions and their postimages. Use
`forward` for one reviewed transaction and `inverse PRIVATE_PREIMAGE_DIRECTORY`
for its guarded inverse with separately retained pg_get_functiondef files.
The inverse requires an uninterrupted writer barrier and zero stores,
placements, transfers, bindings and copies. The rehearsal applied forward,
inverse and forward in a fresh empty database. A second inverse in the
populated fixture failed with ATTACHMENT_HISTORY_PRESENT, preserving eight
test objects. Deployment still requires an exact current schema and
constraint check and independent readback under the designated Writer.

| Local packaging result | SHA-256 |
| --- | --- |
| forward | f657d5264f259163c2ee1264e6793cc122f89847164d70f07a149cc1ccc65e18 |
| inverse | 40c1fe3a3e8dde4a530779e79b73752e8f01dbcedfc8a4831f0b9045055796e1 |

The only Sydney file read for the SSD test was the synthetic probe above.
A temporary AES-256 sparsebundle on the existing external SSD held its bytes
and digest manifest. After detaching and reattaching read-only all 600 bytes
matched the recorded digest. The temporary image was discarded. This proves
the object transfer path, not a retained backup or a paired Sydney restore.

Latest local regression · 453 tests in 25 suites and 69 tests in three MCP
suites. The added [managed decision cases](../../../mcp/managedAttachmentConsent.test.ts)
cover the versioned delta and client, scope, policy and evidence isolation.
Treat the scope names as unissued in the current Shared DEV client.

## Native and access

Main observed and integrated through 451fc82391d8a417b55d2c79cffce8c6b30fc50d
at f164133b1. PR [772](https://github.com/xoery83/OTR-mobile/pull/772)
on codex/documents-storage-beta-v21. The previous db1b966a9 head passed
[Actions](https://github.com/xoery83/OTR-mobile/actions/runs/51922766390)
and independent review for closed code. Recheck both on each pushed head.

Owner approved both iPads and isolated QA containers. Signed separate
art.xoery.otr.attachmentsqa with the existing development team, no shared
URL handlers. The M4 simulator installed the db1b966a9 QA build. The
wired iPad Air 5 installed and launched the f164133b1 QA build. These
builds predate cache migration 97. No login, sync, document opening,
performance or remote activation is inferred from startup.

Local follow-up · 474 tests across 28 suites including a clean PG17
encrypted restore, [five synthetic subjects](../../../backend/src/attachments/audience.test.ts)
through Core projections and HTTP original boundary with in-memory grants,
and [SQLite 97](../../../src/data/repositories/documentCache.test.ts)
with an in-memory file adapter. Tested selected replacement, stale revision,
departure and rejoin, withdrawal during delivery, pressure, corruption,
same digest with changed receipt, cold reopen and account fencing.
The STAGE admission test denies before reservation or download. The
owner may remove a verified download without touching the Import store.
Shared grants still require a persistent membership generation source.

Next qualify the current DEV parent schema, gateway and writer, consent
issuer and real risk admission. Then validate an isolated private runtime
with the synthetic identities. No hosted DDL or live candidate yet.
Owner queue remains limited to any interactive client or device login
once the private candidate is ready. The goal remains open.

### Review follow-up

At 1af2eb13a independent engineering review accepted integration with
the candidate disabled. Re-review is required for the follow-up. The
cleanup now runs after Core install, Trip revocation and deletion, even
with no visible documents. Cold startup retries unindexed cache files.
A damaged retained source remains untouched while a valid download can
open. STAGE rechecks expiry and grant generation at fetch. SQLite 97 now
participates in Guest schema recognition and cold restore.

Local test runs overlap. 475 tests in 28 suites included fresh PG17 with
restore enabled, zero fetches on expiry while queued and recovery by the
same reservation. 421 tests in seven suites included Guest cold restore,
Core and Trip deletion, an interrupted cache removal, an orphan and an
intact damaged source. TypeScript and scoped ESLint passed.

Shared DEV read-only catalog evidence · all nine inspected parent tables
have RLS enabled. Writer has SELECT, INSERT and UPDATE on Documents,
custody, links, Core receipts, itinerary events and read state. Authenticated
has no custody or Core receipt table privilege. Authenticated metadata
policies for Documents and links use trip_core_authenticated_root_access.
Its member checks must also enforce any selected grant generation.
The hosted itinerary table has 14 non-internal triggers, including
aggregate and lifecycle guards absent from the minimal fixture. No business
rows were requested. The private candidate remains disabled.

42586bf79 passed the closed-candidate follow-up review. A delayed
generator can wait for disk and DNS after the initial permission check.
The download adapter now rechecks after DNS immediately before HTTPS
dispatch and bounds the in-flight signal by authorization expiry.
Two platform tests passed using mocked DNS and HTTPS, with zero requests
on late revocation and expiry. No real platform URL or credential used.

[CI 51924499713](https://github.com/xoery83/OTR-mobile/actions/runs/51924499713)
on 1af2eb13a failed the Guest layout assertion on all five existing SQLite
upgrade baselines. The fix in 42586bf79 registers version 97. Both CI
suites passed locally with 64 tests, including an added 96 to 97 baseline
and denial of an unknown migration marker. Independent review accepted
03fa325b4 for default-off integration only. Recheck the new remote head.

## Managed private candidate

The opt-in [SQL increment](../../../backend/sql/attachment_mcp_v21_candidate.sql)
is separate from the earlier two-script package. Use only after the base
schema. Roll back by disabling the managed attachment configuration, leaving
all consent and admission records in place. The earlier empty-only inverse
must not be applied while this extension is installed.

The extra Native decision uses the managed host's existing first-party
operation approver, a registered ChatGPT client and an open session with
one approved evidence row. Native QA pins EXPO_PUBLIC_OTR_ATTACHMENT_QA_ACCOUNT,
EXPO_PUBLIC_OTR_ATTACHMENT_QA_TRIP and EXPO_PUBLIC_OTR_ATTACHMENT_QA_CLIENT.
Configure the server's optional managed block only with matching synthetic
IDs, approved policy hash, finite expiry and verified platform pins.
No platform origin or credential is included. Legacy grants confer no file
permissions by themselves. The private increment accepts only a single
L1 synthetic hotel PDF and additive owner links. It refuses other effects
and does not extend the destructive plan or L3 approval path.

The DEV gateway has column-level access to the fields read and locked in
the managed table. The status observation column is outside those grants.
The fixture now enforces column grants and scoped RLS on synthetic sessions.
[PG17 exercise](../../../backend/src/attachments/managed.testHelper.ts)
checks concurrent decision replay, stale replacement, issuer/session revoke,
preview mismatch and an immutable operation digest. 562 targeted tests
in 32 suites including clean restore and 120 MCP tests in four suites.
Both typechecks, scoped lint, SQL and UI guards passed. No actual grant
was issued. The Native consent screen has no on-device acceptance yet.

Use sh scripts/attachments/build-candidate.sh ABSOLUTE_NEW_DIRECTORY from
the root with matching lockfiles. The managed host needs both guides,
the registry, planning schema, the existing Ajv runtime and consent JS.
The script imports the standalone host and prints SHA-256 per file.
The [smoke Dockerfile](../../../scripts/attachments/Dockerfile.candidate)
requires only that isolated output and the Sydney local Node image.
Never include the source checkout, env files or credentials in the context.

### Sydney candidate qualification

[PR 772](https://github.com/xoery83/OTR-mobile/pull/772) merged normally
at 09:17 UTC on 26 December 2026. Head 0d031df31 passed independent
engineering review and [CI](https://github.com/xoery83/OTR-mobile/actions/runs/51925714107).
Main 9bf6d44e2a19713f4b19a8a330cf3386259a648f has the identical tree.
Resume on codex/documents-storage-managed-v21.

At 09:15 UTC Sydney reported 165,539,434,496 bytes free. Built
1c2204a4f21050ed4e42fc801acc3d57ea4fb592 as a local disposable candidate
`sha256:200a812118a750f3c0f81d8c3de1ae584e323d813fc2627170feabeebfd346ca`.
The local Node 24 base was pinned and the build used no network. Stream
only Dockerfile.candidate as Dockerfile and the nine output files with
ustar, excluding macOS ACLs and extended attributes. No buildx installed.
A read-only, no-network container under UID 10001 and GID 999 verified
all nine SHA-256 values and loaded createManagedDevConfiguredHost with
Node v24.24.0. A second disposable instance read the same 600-byte
synthetic PDF via the read-only bind and probe script. This did not
exercise a configured OAuth host or a database-backed Backend service.
The running Backend remained b4d460f18922. No port, traffic, identity,
grant, database or application configuration changed.

### Managed review corrections

Independent review accepted 1c2204a4f as closed code only. The image above
predates the fixes. Keep it isolated. Current source also checks live
first-party grant time with mcp_managed_connection_is_current. The isolated
rehearsal uses that function from the existing migration with synthetic
sessions. Ambiguous sessions and more recent OAuth grants reject issuance.
A write downgrade preserves metadata recovery within uninterrupted read
authority only. Revocation breaks that chain. Staging rechecks before
link and in the transaction marking VERIFIED. Revocation during the stream
leaves the operation reserved. A file linked before transaction failure
remains inaccessible and reserved for reconciliation.

Set the mandatory managed.windowUnits only for the synthetic cohort.
The isolated budget of three exercised exact retry and one winner for
the last unit. Unregistered and destructive actions are excluded.
Legacy SDK initialization now constructs the file descriptors for the
authorized identity. A loopback SDK session verified discovery, an excluded
second account and revocation on a live session. 128 MCP tests in seven
suites and 562 tests in 32 local suites passed, including a fresh PG17
restore. Actual ChatGPT and Native have not exercised this path yet.

### Grant deadline and paired SSD rehearsal

Follow-up [PR 773](https://github.com/xoery83/OTR-mobile/pull/773).
Independent review of 4ed51358b accepted the five corrections for closed
integration and identified a renewal gap. Each decision now stores its
own immutable deadline. A longer deployment window cannot revive expired
scopes. Reauthorizing after the gap cannot recover the earlier operation
through the later generation. PG17 checks both read and write denial and
the need for a new explicit decision.

At 09:27 UTC on 26 December, 562 tests in 32 suites passed with
OTR_ATTACHMENT_RESTORE_DRILL=yes and OTR_ATTACHMENT_SSD_DRILL=yes on the
isolated socket fixture. The [SSD drill](../../../scripts/attachments/ssd-drill.py)
used an ephemeral AES-256 sparsebundle on the existing external SSD.
The PG17 snapshot, manifest and four immutable objects were separately
sealed with authenticated encryption. Sealing and snapshot took 58 ms.
Writing six files took 687 ms including mount and detach. A fresh read-only
mount and copy took 438 ms. The full SSD round trip, empty database restore,
object verification and replay took 2434 ms. All four objects matched and
three remained available after one simulated post-snapshot revocation.
Document receipts, item links, file decisions and admission digests matched.
The disposable test image and key were not retained. This measures one
synthetic sample only. Live backup retention, post-snapshot deletion,
legacy receipt access and production RPO/RTO remain unverified.

### Runtime and V2 qualification

Independent engineering review accepted cbf3828c6 for closed integration.
Sydney static image b30b34af96e5 lacked the Import decoder. Do not use
it for file writes. The updated multistage recipe copies only the sandbox
from b4d460f18922 onto the same pinned Node base. The resulting image
`sha256:b563cb61b20c3dcdb40d84af1bf7e7c1df92990b8d892227122b0b8e53511025`
uses the nine cbf3828c6 artifacts. Read-only, offline processes checked
all nine hashes, loaded the module, read the synthetic mounted file and
ran [the decoder probe](../../../scripts/attachments/pdf-probe.ts).
One page, 600 bytes, same SHA-256. The malformed PDF was rejected.
No change to the served image, route, credentials or mount configuration.

The isolated runtime used an ordinary synthetic member, real Core gateway
session role, writer and catalog, staged one PDF, previewed and bound it,
then restarted with writes disabled. The owner saw the file in the new
collection and recovered the operation and original. A stranger and the
revoked object returned 404. The legacy projection omitted the new receipt.
The platform, scanner, mount and non-document parent fixtures were local
substitutes. The seven function grants were checked against Shared DEV
metadata only.

The new forward-managed and inverse-managed modes of package-sql.py
include the two file authority tables. Isolated PG17 applied forward,
empty inverse and forward again. A single historical decision then blocked
inverse and remained present. The plain package hashes are unchanged.
Managed forward SHA-256 dcf9d909872dde1383723d50c7e7e83c30bd4cebde5592d055f9c3590ecd6155.
Managed inverse SHA-256 04f3069210be61d941cde2306baed1761e2a0371720ac2285453bb26496f0211.

The live /mcp route terminates at the AUTH V2 Resource, separate from
the Backend's older Hosted adapter. Never activate the older adapter as
a substitute. Qualify both existing service images and the V2 locks before
any real write.

### AUTH V2 Resource

[PR 773](https://github.com/xoery83/OTR-mobile/pull/773) merged normally
at 09:37 UTC on 26 December. Both Actions runs succeeded, including
[the reviewed head cbf3828c6](https://github.com/xoery83/OTR-mobile/actions/runs/51928264875).
Main 14395af6573dab8596393c4d31a087ded4a37c4f is the base of
codex/documents-storage-issuer-v21. a0addfe86 adds the previous rehearsal.

The new optional resourcePorts.attachmentConfig is private to the Shared
DEV AUTH V2 host. Use the same JSON string as the Native catalog with
the one registered QA ChatGPT client and exact consent policy hash.
Never provide it to the public issuer. The State pool locates one active
candidate Grant. The existing transaction locks, Consent and identity
continuity decide access. First-party decisions use bindLogin. No new
OAuth scope is inferred and no V2 token is passed to the old adapter.

At 09:40 UTC the [runtime exercise](../../../backend/src/attachments/runtime.testHelper.ts)
passed with the actual SDK tools/list and tools/call on the V2 Resource.
An excluded actor saw no stage tool. Real Grant and Consent lock functions
from writeAuthority.sql ran on PG17 fixture tables with the Core gateway.
An independent operation lookup matched the committed response. Revoking
Consent blocked status. The Native owner could still retrieve the private
copy until object revocation. OAuth bearer verification, Supabase identity
continuity, platform transfer and scanner were fixture inputs. 677 tests
in 43 suites and ten separate configuration and TLS tests passed.
The [Native identity regression](../../../backend/src/mcpIssuer/identity.test.ts)
also passed with a signed test session, opaque OAuth denial, origin rejection,
public Resource exclusion and expiration.

Only tool metadata and the account context were read from the connected
Shared DEV client. It has the frozen 103-capability guide, no stage tool
and did not match the registered Host QA account. The latter still has a
profile and owns the registered test trip. No active V2 Grant was found
for that test account. Do not use it as ordinary-member proof. No business
data was queried through the connected plugin. The Owner queue remains
limited to personal sign-in or private ChatGPT registration if required.

### V2 review follow-up

[PR 774](https://github.com/xoery83/OTR-mobile/pull/774) began at
629b74ede. Sydney offline issuer smoke image
`sha256:a70731a248ef5744aa03e9457eb68498eeab18ad0f1c6a680e4f3b74554f3d54`
reused issuer dependencies from 03192d8fef03 after matching lockfiles
and the b4d460f18922 decoder. Eight file hashes, module import, mounted
read and both PDF decoder cases passed under 10001:999. The live issuer
still runs as 1000:1000. Do not change the private 0700 directory to
accommodate that identity. Verify the candidate can read only its approved
configuration under the new UID. No live configuration was mounted.

Independent review found two activation risks in that smoke build.
The corrected resolver ignores pending OAuth exchanges and accepts the
existing issued_at or prior token evidence rule. Pending-only, active plus
pending, legacy issued, dual issued and withdrawal are exercised. The
first-party route now bounds streaming requests at 2048 bytes and five
seconds, and checks the signed login deadline before and after the
decision under lock. Isolated PG17 with 678 tests in 43 suites and 128
MCP tests in seven suites passed. The above smoke image predates these
corrections. Keep it offline.

### Concurrent uploads and private Import

Independent review accepted the corrected 06da8dd47 for closed merge.
Its offline Sydney issuer image
`sha256:6b3ad7642bfb4c62916902f7396b3fd73e8ef939df8d22789878e5a10f05c199`
passed all eight hashes, import, synthetic PDF read, scanner and malformed
input rejection as UID 10001 and GID 999. No active mounts or services changed.

The next local PG17 rehearsal exercised concurrent Native HTTP reservations,
two uploads and commits, one receipt and binding, a changed digest and
a previous client with a different operation. Both conflicts returned 409.
New explicit private Import promotions derive the same operation for the
same document and canonical request. Existing queued IDs are untouched.
The isolated login test used valid decisions padded to 2048 and 2049 bytes.
The latter was rejected and the former accepted. The three focused Native
and Import suites passed 102 tests. A shared, hidden, wrong-owner or wrong-Trip
deterministic document now stops private Import planning, including when the
link already exists. A new private replacement identity and source mapping
still need end-to-end qualification. No dual-device transfer was run.

### Personal Inbox and Native queue

PR 774 merged as db23015dd224ec8fd27be725703191948273087e after independent
review and Actions 51930297947. Continue on codex/documents-storage-inbox-v21.
Retain all earlier deployment limits. Sydney images above predate this work.

1. The adopted Native QA owner alone can read and upload private PDFs.
   No MCP expansion or implicit access to personal files via a Trip grant.
2. SQLite 98 caches the descriptor per account. Retained Capture bytes
   stay local. Remote originals use the managed cache after verification.
3. The Native file information action enqueues an explicit copy on the
   existing sync queue. The nullable trip selects the account endpoint.
   The app requires EXPO_PUBLIC_OTR_ATTACHMENT_QA_INBOX=1 plus the
   specific QA account. Backend requires personalInbox and the account
   allowlist, plus nativeWrites for writes. All switches default closed.
4. Complete snapshots only. A page conflict, account change or offline
   error leaves the previous directory. Recover a lost commit by querying
   the original operation. Require independent readback before completion.
5. PG17 isolated run 796 tests in 48 suites including backup and restore,
   AUTH V2 and actual HTTP handlers. A separate overlapping run of 308
   tests includes Guest through schema 98. The 154-test focused run
   includes 101-row pagination, owner and generation checks, late result,
   SQLite reopen, corruption, reassignment, lost commit and failed readback.
   Typecheck and UI/SQL guards passed. Scoped lint has three pre-existing
   React dependency warnings. All these are local checks, no Native L3.
6. C24 remains partial. Exercise independent private copy to Trip with
   provenance, actual DEV write, device discovery and recovery. Verify
   full Core and role grants first. Owner queue unchanged.

### Inbox review follow-up

The 4081884fd review found that same-length local corruption masked a
verified Inbox original. Match the authenticated directory to the retained
UUID, PDF media, size, receipt and digest, then recover into managed cache
only. The original damaged bytes stay untouched. Lists now attach matching
receipts in one query and invalidate page caches on refocus. File information
observes the queue through the account generation and distinguishes
waiting, verification and conflict. Explicit saves only signal the existing
normal sync lifecycle. Account, network and session admission plus retry
deadlines stay with that coordinator. The 22 focused suites passed 410 tests
including the synthetic damaged Capture, wrong digest, terminal state,
account scope, interrupted commit and the scheduled retry. Typecheck and
UI guard passed. Cross-device and physical offline proof are still pending.

### Core role and revocation rehearsal

Main 36619c75a5adc466510ac9087e01a5b66dd7f568 includes PR 775 after independent
review and Actions 51933329868. Continue on codex/documents-storage-core-v21.
First isolated check without the new restrictive policies reproduced a
stale metadata path. With a journey removal marker alongside earlier
membership rows, Core refused the directory and original, but authenticated
table reads still returned one Document and six links. Three restrictive
SELECT policies now require the Backend projection for these new copies.
After the fix, direct owner and trip creator reads returned zero rows and
zero links. After removal, the original returned 404, refresh failed closed
and direct reads remained empty. No remote DDL or business writes.

The [PG17 role test](../../../backend/src/attachments/coreRole.sql.test.ts)
creates a synthetic creator and ordinary member and authors P1–P6 with
executeCoreCommandV2, including sparse flight, hotel and water taxi. One
600-byte PDF, six links, one applied operation on replay. Verify the
independent read collection manifest, receipt binding, original length,
SHA-256 and exact bytes. Includes the real gateway and writer roles,
lifecycle and deferred item checks, a local filesystem and a test scanner.
No actual iOS or ChatGPT traffic. No claim of full hosted parity.

Reproduced on a second empty socket-only PostgreSQL 17.12 cluster.
The [fixture generator](../../../scripts/attachments/schema-fixture.py)
takes a private directory of 35 pinned pg_get_functiondef values named
after their routine with .sql suffix, preserving the final newline.
Use --catalog for the read-only metadata queries. No auth secrets or
business records are needed. The pin fields are digest, writer and gateway
execute flags for the scoped Core routines. Auth utilities retain their
platform execution convention. Render to a private script before applying.
Only a new private cluster under /private/tmp/tripxo-attachments.XXXXXXXX/fullpg
with data in data/, TCP disabled, socket mode 0700 and an empty isolated_N
database (N numeric) is eligible. Set OTR_ATTACHMENT_SCHEMA_SOCKET to
that fullpg directory, OTR_ATTACHMENT_SCHEMA_DATABASE to that database
and run only coreRole.sql.test.ts with the existing Vitest runner.
Keep installed instances disposable and outside the normal Dev project.

This subset uses 109 of 110 base migrations, 12 DEV increments with
historical preimages, selected current functions and the managed package.
The platform-wide person activation inventory requires hosted roles and
extensions. The isolated role test excludes that activation and uses
minimal Auth, Storage and empty Guest tables. It does not reproduce all
subsequent operational deltas, cleanup triggers or hosted configuration.
The separate ordinary fixture passed 797 tests in 48 suites with this one
socket-specific test skipped and run separately. The empty-only inverse
and reinstall passed. Existing consent history correctly prevented removal.
Next work includes ingress, paired operational restore, grant freshness,
multi-member ACL, mobile delivery and remaining matrix rows.

The 111d97243 review extended the same restriction to retained Booking and
Entitlement links during promotion. The five installed predicates were
also exercised in a rollback-only control schema. Each relation has
nonempty synthetic rows for the new copy, an older Source and LOCAL_ONLY.
Direct SELECT excluded the new copy and retained both controls, including
audience rows. This is a predicate test. Only the real Document and six
item links were exercised end to end using the Core gateway fixture.
The expanded role test, guarded package reinstall and separate 797 tests
passed after this change, as did TypeScript, SQL guard and scoped ESLint.

The 36619c75a Native source was verified against the isolated external
build tree. Shared build storage produced the signed Release bundle with
the SQLite 98 marker. The approved wired iPad Air 5 installed and launched
the separate QA application. This proves build and launch only.

## Private source recovery

PR [776](https://github.com/xoery83/OTR-mobile/pull/776) merged as
ad59f724c33b080c09329f5d5a477da67f7d9fa5 after independent approval for
the disabled candidate. Actions runs [51934933912](https://github.com/xoery83/OTR-mobile/actions/runs/51934933912)
and [51935404726](https://github.com/xoery83/OTR-mobile/actions/runs/51935404726)
passed on 111d97243 and 0422cfa20 respectively. The final five policies
passed on a fresh expanded PG17 fixture and the 797 other scoped tests
passed on the small fixture. The encrypted SSD rehearsal reattached the
six files read-only. Four originals restored, three remained readable
after revocation. The synthetic snapshot took 74 ms and the round trip
with restore took 3028 ms. This is not a retained operational backup.

Both signed iPad Air 5 and iPad simulator QA builds used Native source
36619c75a. The independent Guest workspace on each retained the same DB
file across cold launch, max migration 98, personal_document_directory and
document_managed_copies present, SQLite quick_check(1) ok. Simulator began
without a SQLite directory. Only schema was checked. No authenticated
Native discovery, download or viewer result yet.

Sydney images built from 0422cfa20, both UID/GID 10001/999, network disabled
and root read-only during smoke. Backend
`sha256:fa8d2469fc1716198881b5de1a76dc2ee31b7315dd060e2897b1bc9644210045`
matched 9 package files. Issuer
`sha256:a9a1c843f0e80d022aba9d6b4b82d006bd75e6c18917583d9faa1f3f42de34cd`
matched 8. Both loaded the intended modules, independently read the
same retained 600-byte probe with the hash above and decoded one page.
Both rejected malformed input. No hosted SQL, live change or rollout.

B14 uses the specified **simulated source**. Five of the 16
[transport tests](../../../backend/src/attachments/platform.test.ts)
failed before the fix. DNS, grant recheck and response now share the
earlier of grant expiry, cancellation and the 90 second budget. The
controlled DNS and HTTPS doubles exercise redirects, expired URLs,
mixed pins, abort, late results and malformed bodies. Only negotiation
headers are sent. No retry to Location, console output or URL in errors.
This PASS covers only the controlled-source case.

B15 uses the [PG17 fixture](../../../backend/src/attachments/catalog.sql.test.ts)
and [SDK](../../../mcp/beta.test.ts). One failed handoff, status RESERVED,
changed identity rejected and refreshed URL accepted on the original
object. The expired source was never fetched again after VERIFIED. BOUND
returned one receipt. Unavailable operations give a sanitized check-original
response. The private guide requires a fresh handoff for an expired RESERVED
source. No real client re-selection. 811 scoped tests passed with the
separate expanded PG test excluded, plus 70 MCP SDK and host tests with
loopback enabled. Root and MCP TypeScript and scoped lint passed.

## Private consent ingress

PR [777](https://github.com/xoery83/OTR-mobile/pull/777) was reviewed at
b07990a18ce8899b48835ec1779c6d7a055b5310 for a default-off merge. Sydney
built Backend `sha256:af7635c26f2ee740bda95ad15d3c8d6ed65d9f0b87c823a0a962fca58fe39763`
and Issuer `sha256:029ee0a3a05e1fa843293e6981744233ca5561599fcd07289172771a787ca3da`
from that exact source. Both matched the package hashes, loaded the
modules, read the 600-byte marker with the recorded digest, decoded the
valid original and rejected the malformed sample. No network, credentials
or live service change. The [overnight handoff](#26-december-overnight-handoff) records the
subsequent Issuer rebuild with the ingress change.

At 10:46 UTC, the volume root was 0700, UID/GID 10001/999 with
165245124608 bytes free. The 10 GiB budget fits. The running Backend and
Issuer remained b4d460f18922 and 03192d8fef03 respectively. At 10:49 UTC
an unsigned GET of the actual Shared DEV /mcp/connections returned 401 and
/mcp/file-consent returned 503. Both were empty and no-store. The second
result cannot identify the serving process or prove correct routing.

The [issuer test](../../../backend/src/mcpIssuer/identity.test.ts)
reproduced a 503 for missing credentials on the candidate before the fix.
Reject missing or malformed credentials before binding. Disabled and
uncertain cases retain 503, including a late 401 after decision handling.
116 tests passed across 11 Issuer suites, plus 16 configuration, TLS and
[ingress tests](../../../deploy/mcp-issuer-candidate/check-ingress.test.mjs).
TypeScript and scoped lint passed. The probe requires explicit opt-in and
exact Shared DEV targets. This is handler and controlled ingress evidence.
Use the [runbook](../../mcp/MCP_AUTH_V2_CANDIDATE_RUNBOOK.md#optional-private-attachment-check)
after private mounting. Do not use the unsigned baseline as a grant test.

### Dedicated synthetic identities

The registered Host QA trip has no eligible ordinary synthetic member or
active V2 binding for one. The existing dedicated OTP receiving preflight
passed without requesting an OTP. The attachment lane can prepare fresh
synthetic accounts through the released normal DEV Email OTP path before
activating the candidate. Reserve each synthetic recipient in its own
private journal before sending. Verify the new identity through Auth
`/user`, require independent local-session revocation, and retain the
recipient and account ID for normal device sign-in. Never copy a Host
session to iOS. An uncertain send or verify remains recorded for
reconciliation. No automatic retries or account deletion. Use fresh
synthetic Trip and membership operations through existing owning routes.

In the first uploader run, the dedicated QA mailbox delivered one normal
DEV OTP. Auth /user independently verified the fresh synthetic identity,
then the provider rejected refresh after local-scope logout. The private
0600 run journal reached COMPLETE. TypeScript, scoped ESLint, sixteen Auth
tests, missing DEV guard, incorrect team guard and the correct receiving
preflight passed. Independent re-review approved code 29ec3082d. The
synthetic account is ready for Trip admission. Membership, attachment
grant, Native sign-in and real file transfer remain pending.

The organizer and recipient preparations each passed one real DEV OTP
and independent identity and local-session revocation checks using the
same reviewed source. Three separate private journals are COMPLETE.
Those labels describe fixture roles. The normal Trip and membership
receipts still need to prove the corresponding business access. The
[auth workflow](../../../.github/workflows/auth-qualification.yml) path
filter now includes the operator tool so its PR gets normal CI.

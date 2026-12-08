# Dev Backend Runbook

Domain: `https://api-dev.xoery.art`

Host: `root@178.105.151.143`

Directory: `/opt/otr/dev-backend`

Service/container: `backend` / `otr-dev-backend`

Always pass `-f deploy/dev-backend/compose.yml`; without it, Compose may discover the
unrelated `/opt/otr` AI/media project.

## Routine incremental Shared DEV releases

Native V3 coordinates one Shared DEV release at a time through the active
Sydney Writer. After code review, applicable CI and focused regression checks,
ship approved Beta features, defect fixes and UI improvements within existing
engineering authority. Use the same GitHub, Docker, Supabase, deployment and
rollback workflow. Complete the live business readback before closing the
release. Routine changes do not require a separate Owner scheduling decision.
The Hetzner procedure below records the former deployment path. Production,
destructive SQL, DNS, permission expansion, additional spend and formal
distribution retain their own approvals.

For a software-only change:

1. Take the reviewed change from Main. Run the affected tests and build only
   the affected service or packaged runtime artifact.
2. Record the deployed version and retain the previous stable image and its
   configuration, or the original container and mounted artifact for a
   file-only replacement. Under the existing Writer, use the service's current
   deploy script to replace only the affected image or artifact.
3. Check the deployed version and health, then verify the affected formal API
   using its ordinary authorization and an existing appropriate account.
   For performance changes record equivalent before and after measurements.
   If the release fails its checks, restore the retained version and verify
   service recovery. Reconcile an uncertain result before retrying.
4. Record the deployed version, check results and rollback reference. Remove
   superseded images, build cache and temporary artifacts only after checking
   that no active service or retained rollback uses them. Preserve release
   evidence and durable data.

Software-only releases require no database backup, restore exercise or SQL
qualification. Schema changes, data migrations, grants and database policies
follow the database section, including migrations that run at service startup.
Physical-device business acceptance runs on its own schedule.

An explicitly approved Shared DEV test Identity maintenance uses the
[Auth test Identity maintenance procedure](SHARED_DEV_AUTH_IDENTITY_MAINTENANCE.md).
It has its own write scope and durable audit receipt.

PR #11 was the first incremental release under this workflow. It deployed
only the Capture artifact. Health and both ordinary Forms QA reads passed,
and the previous stable container and artifact remained available. The single
matched Capabilities sample decreased from 26.351 s to 22.807 s. People
increased from 9.940 s to 10.985 s.

Database changes follow the risk-based migration section below. Production,
expanded authority and new Provider spend retain their existing approval
boundaries. Beta and TestFlight releases require Owner approval.

### Simulator QA timeout and cleanup

For a scripted simulator acceptance, install the reviewed build on the assigned
QA simulator, then run its interaction and evidence command under the simulator
runner. Pass the simulator's exact UUID, the case's expected interaction budget
in seconds and a command that starts after App launch.

```sh
python3 scripts/dev/run-native-simulator-qa.py --timeout "$qa_timeout_seconds" \
  "$qa_simulator_uuid" -- "$qa_interaction_script"
```

The runner owns App launch and exit. The interaction command can open URLs,
capture evidence and start helpers in its process group. Keep those helpers
attached to that group. The runner refuses an existing run or an already-open
Trip.XO instance on the same simulator. On completion, failure, cancellation or
timeout, it closes the processes it started and checks that the App it
launched has exited. A timed-out interaction exits with status `124` after
successful cleanup. Preserve device storage, account sessions and all QA
evidence. Recover an uncertain write through its original Operation before any
further submission.
For a manual Device Hub run, close Trip.XO on the assigned simulator after
capturing evidence and verify that its process exited.

### Shared GUI and clipboard

1. Name one operator for the host's shared GUI before starting. Record the
   approved action, exact project or device, target window and scope. Other
   operators and agents leave the keyboard, mouse, window focus and clipboard
   alone until the handoff.
2. Confirm the active window and editor focus immediately before typing or
   pasting. For a Dashboard query, confirm the project reference and query
   source. For Device Hub, confirm the target device and App. Paste only the
   staged nonsecret payload produced for that action. Confirm the intended
   text is visible in the target before submitting it.
3. If the focus or clipboard changes unexpectedly, stop and reconfirm ownership
   and target before starting a new input sequence. Avoid logging clipboard
   contents. Clear the operator's temporary payload only if it is still
   current, preserving any intervening Owner or operator content.
4. Capture the scoped result or error, then release ownership explicitly.
   If a submit result is uncertain, verify it through the owning interface
   before repeating any action.

### Existing closed Backend image procedure

Prepare an immutable packet in a private directory. Bind the DEV project,
source commit, unique 32-hex execution ID, Linux amd64 image ID, archive size
and digest. Include the actual retained CID and image, Writer inode and device,
Docker config/HostConfig/env/mount digests, mounted-file digests, closed Caddy
state and socket identity, protected probes and built bundle hashes in
`deploy-plan.json`. Copy the tracked Host entry into the packet as
`release.py`. Pin all artifacts by SHA256 in `EXECUTION_REQUEST.json`.
The packet declares zero SQL writes and Provider calls. An optional reviewed
non-root decoder smoke can be pinned with the packet.

```sh
python3 -B scripts/dev/backend_closed_release.py check   "$packet/EXECUTION_REQUEST.json" "$packet_sha"
python3 -B scripts/dev/backend_closed_release.py release "$packet/EXECUTION_REQUEST.json" "$packet_sha"
```

`check` is local. `release` stages under the existing Host Writer and verifies
the exact target, active container, image, closed routes, workers and health.
The original CID is retained for exact rollback. Read `closure.json` and its
independent Host result before reporting deployment. Any ambiguous SSH or
Host result requires read-only reconciliation of the original execution and
receipts. Keep its execution ID and intents.

There is no PDF/PNG/V3 packet-kind whitelist, Platform decision reference,
second Agent approval, human clock window or historical QA Attempt prerequisite
in this entry. Existing technical deadlines, exclusive Writer, hashes,
preimages, healthy rollback and protected runtime checks remain.

### Risk-based database migration and CP14

#### Shared DEV and Beta connection capacity

Inventory active replicas and all adapter instances per PostgreSQL login before
changing capacity. Distinguish occupied application leases, physical sessions
including reusable idle sessions, and provider-managed Auth/PostgREST/Supabase
Storage traffic. Read PostgreSQL's live connection limits, reservations and
aggregate activity. Container counts, role limits and provider load must be
confirmed on each change.

For the first Shared DEV capacity stage, use the existing sustained version 3
Trip runtime mount and set `coreCapacity` to `{"connections":8,"waiters":32}`.
Deploy this configuration only with matching reviewed PostgreSQL role and
sustained-scope definitions. Legacy mounts without the field continue to parse.
Core, People roster reads, the existing Claim/Invite/Guest/Consent consumers
and relevant Documents paths share those eight slots. Person writes and their
receipts use the separate one-connection Person adapter. Keep the existing wait timeout, scope rechecks, transaction locking,
receipt recovery and session reset.

The live starting census found one Backend instance, PostgreSQL maximum 60,
three superuser-reserved connections and 18 client sessions. The eight dedicated
OTR LOGIN roles each initially had a role connection limit of one. Increasing
only Core to eight brings the initial direct OTR role ceiling to 15. The
30–34 total application planning envelope includes provider-mediated database
work. Provider-managed physical consumption needs its own measurement and
reserve within this envelope. One observed idle snapshot does not establish
peak headroom. The sum of per-replica application slots must fit each role's
reviewed allocation, including deploy overlap. Keep the 12-slot Core option
out of the initial deployment.

Use the existing Host Writer and guarded linked DEV database path to review the
role and sustained-scope preimages together and prepare the coordinated forward
and rollback. Preserve all role attributes and membership outside the capacity
change. Roll back by draining the expanded service and its idle sessions
before reducing the role allowance. Verify ordinary access and existing
receipts from the retained runtime. The capacity policy does not grant Host or
database authority.

Increase ordinary synthetic workload in 1, 5, 10 and 20 active-user stages,
with 100 registered users as the Beta planning target. Hold the fixture mix and
observation window constant. Cover Home, People, itinerary, Ledger, Documents,
Import and MCP without repeated paid inference. Include distinct-account
independent writes and a separate same-object conflict with exact receipts.
Record request count and error rate, per-role active/idle/waiting, wait
P50/P95/P99, lease and SQL time, HTTP and original sync completion time,
database CPU/memory and connection high-water mark. The Core timing log
reports peak sampled pool counts per instrumented request and lease-held time.
Use PostgreSQL and host observations for physical limits and sustained peaks.

#### Database change procedure

Root2 uses the existing guarded linked DEV PostgreSQL transport
([SqlTransport](../../scripts/import/universal_scope_close.py)) under the same
Writer. Verify the linked project `tuqigdxrvrerfewsxqgm`, database system
identity and actual session/current role with a read-only transaction. Pin
the reviewed transactional SQL, independent postimage queries and exact
eligible inverse by SHA256. Under the Writer verify preimages, apply the
approved transaction once and compare independent postimages. Reconcile
uncertain commit outcomes read-only before any inverse. The closed software
entry above has zero SQL execution capability.

For a compatible SQL release, retain the exact routine definitions, constraints,
grants, and affected configuration rows with the release. Drain the affected
writers before applying the reviewed transaction. After commit, use the
reviewed inverse only while the write barrier remains intact and a fresh
readback confirms zero new durable history. Restore configuration rows before
restoring constraints that depend on their original values. Once writers may
have run, preserve new data and original receipts. Use an independently verified
same-SQL software fallback for a fault it covers, or repair forward from the
preserved state.

Size the backup and rollback work to the database change. A compatible
transaction with a verified inverse can reuse the existing encrypted backup
and restore evidence when its scope and recovery point cover the affected
data. Take a fresh backup or exercise restoration when the risk or recovery
needs require it. Reuse the established backup and isolated restore procedure.
Keep the recovery reference separate and retain original operation receipts.

#### Account Settings candidate

Use [AUTH-C03 install](../../backend/sql/accountPrivateProfileInstallCandidate.sql)
only against the verified absence of both Profile tables and both Profile
functions. The candidate reuses the earlier installer preconditions and the
reviewed Global AKA body. Isolated PostgreSQL verified missing-scope denial,
unexpected default ACL rollback, duplicate-install denial, Unicode field
round-trip, original receipt recovery after a second write, revision conflict,
and foreign Account, Guest and delegated OAuth denial. QA/test claims in this
fixture do not represent real Auth sessions.

[Contact Email install](../../backend/src/accountContactEmailPg.install.sql)
requires a separate exact preimage for the contact schema and its dedicated
role. The candidate creates a NOLOGIN role. Login provisioning is a separate
protected step for that role only, with a reviewed connection limit and
credential custody. Keep the password, TLS root, verifier and Backend Resend
Sending access key in the protected mount. Scope the sending key to
`auth.xoery.art` in the existing Resend team. Contact Email, invitations and
notifications share this Backend sending credential and the Resend transport.
Use `createResendEmailTransport` from `backend/src/resendEmailTransport.ts` for new mail
workflows and preserve their own templates, authorization and idempotency. Supabase Auth's
SMTP and the QA inbox retain their existing credential custody. Confirm Apple
Private Relay sender eligibility before the delivery fixture.

The opt-in Capture image reads `/run/otr/account-settings-runtime.json` on the
Sydney Host only. Mount it as a root-owned, group 999, mode 0440 regular file.
The first qualification sets `accountIds` to the exact test Accounts and
`expiresAt` within 24 hours. `privateProfile` selects AUTH-C03.
`contactEmail` selects Contact Email and holds `password`, `ca`, `resendKey`,
`from` and a 32-byte hex `verifierKeyHex`. Retain the same verifier across a
qualified restart so existing challenges and original receipts can recover.
Mount validation, scoped operations and connection expiry are tested locally.

Qualify Profile and Contact Email independently through the ordinary Account
APIs. Obtain the original receipt and an independent readback before claiming
a successful mutation. Use the retained service and removed Account Settings
mount for runtime rollback. Preserve Profile, Contact Email state and original
receipts once durable writes may have occurred. Reconcile uncertain database
or provider outcomes against original receipts before any retry.

#### Replacing routines owned by protected database roles

Use the existing linked DEV migration issuer and Writer. Before approving a
routine replacement, record the exact signatures, owners, definition hashes,
execution grants, security mode, function configuration and dependencies. Check
the issuer has effective owner privileges. For a migration that needs an
existing owner role, also record the exact owner role memberships, grantors and
effective `USAGE` and `SET` options. Check the target version of PostgreSQL,
schema CREATE authority and dependent table constraints in isolation.

Where the DEV issuer already has ADMIN OPTION and a matching non-inheritable
self-granted edge, the reviewed migration may temporarily enable INHERIT on
that single existing edge. Apply only the named routine replacements and
restore the same edge to its original options in the same transaction. Guard
both states against the exact catalog preimages. Preserve the original owners,
ACLs, execution roles, security mode, search path and all other role edges.
Do not grant SET, schema CREATE, or any new login or membership to make the
migration work. Keep application execution separate from its migration issuer.

Pin the forward, eligible inverse and independent catalog reads. Prove a
failed statement rolls back both DDL and membership options on the same
PostgreSQL version. Reconcile an uncertain submission read-only against its
original operation. If the existing issuer cannot open and restore the exact
edge, use the owning team's authorized database migration path for the named
routines. Do not substitute a runtime identity or transfer object ownership.

After the transaction, independently verify the original membership and
privileges and the exact routine postimage. Gate a schema inverse on the
affected workload's durable history. Once new data or paid audit history
exists, preserve it and use that workload's existing operational stop or
repair forward. A separate workload's successful configuration is neither a
prerequisite for this migration nor a reason to revert its data.

The Flight [owner-edge precheck and opening SQL](../../backend/sql/flight-enrichment-standing/meter-owner-edge-open.sql)
and [restoration SQL](../../backend/sql/flight-enrichment-standing/meter-owner-edge-close.sql)
are transaction fragments. Use the existing local PGlite fixture to verify the
non-superuser issuer and failure rollback before live review.

```sh
OTR_R22_PGLITE_ENTRY=/absolute/path/to/pglite/dist/index.js \
  npm test -- backend/src/flightStandingOwnerBridge.sql.test.ts
```

#### Shared DEV retry incident monitoring

Use the existing Sydney five-minute host monitor for Backend and pool pressure.
On a database incident, correlate Backend route and status counts with Supabase
Gateway route, source and status counts in the same 5-minute UTC buckets. Track
database errors by SQLSTATE and stable business tag, unique error events,
connection and transaction age, CPU wait, memory and Disk IO Balance. Compare
with the measured Nelson idle and single-client exercise baselines. Escalate a
sustained rise in retries or deterministic database errors even when the
project health badge is green. Do not include payloads, identity tokens or
credentials in monitoring data.

When controlled QA teardown lowers traffic but database connectivity stays
unavailable, record Direct and Pooler results and the remaining running
workload. Treat a provider restart as an approved, one-time recovery action.
Verify connected normal business flows, deployed function fingerprints and
recent error trends before resuming one QA client. Reintroduce parallel QA
in stages only after the single-client baseline is stable.

### Standard Shared DEV PostgreSQL backup

Use the existing database login for **OTR Development**. Get its connection
parameters from **Connect → Session pooler** on an IPv4-only Mac or
**Connect → Direct connection** on a host with IPv6. Use `sslmode=verify-full`
and the CA from **Database → Settings → SSL configuration**. Bind the password
to the client process from the approved Keychain or team vault. Keep it out of
command arguments, logs, source control, and plaintext files.
On the Mac, the login Keychain item is `Supabase OTR Development PostgreSQL`
and its database account is `postgres`.

1. Run `pg_dump -Fc --no-password` for the explicit database and reviewed
   application schemas and their dependencies. Write the archive directly
   into a private encrypted image on the external SSD. Keep the default
   `row_security=off` so inadequate read privileges fail the export. Record the
   source version, scope, snapshot time, and archive SHA-256. Keep the image's
   decryption reference separately. Hold a read-only repeatable-read
   transaction, export its snapshot with `pg_export_snapshot()`, and use
   `pg_dump --snapshot` for the archive and that open transaction for the source
   verification reads. A verified continuous write barrier across both reads
   and export can serve the same purpose.
2. Inspect the archive with `pg_restore --list`. Restore with
   `pg_restore --exit-on-error --single-transaction` into an isolated non-source
   database with the required roles and extensions. Keep the restore database,
   temporary files, and any raw output on approved private encrypted storage.
   Compare table counts, key relationships, and original receipt digests against
   the recorded source results. Shut down and remove the temporary restore
   cluster. Retain the encrypted image and restore record.

This backup covers the selected PostgreSQL contents. Supabase Storage object
bytes require separate custody from PostgreSQL storage metadata.

For an authorized CP14 admin operation, run the existing Host custody preflight
from the operator worktree. It automatically renews the same DEV Actor when
needed. A current session does not make an Auth request.

```sh
python3 -B scripts/import/cp14_host_session.py
```

The helper refreshes once at 60 seconds or less remaining, independently
checks the Actor with `/auth/v1/user`, and atomically replaces the root-private
custody file. Logs contain status, redacted Actor and expiry. On an uncertain
refresh, mismatch, or persistence failure, leave the private intent and any
staged rotation for Auth to reconcile. Automatic sends stay fenced until Auth
has reconciled that attempt. Use the real Admin Gateway and verify effective
grants separately. See [scoped authority and review boundary](../adr/2026-11-10-dev-execution-autonomy.md).

An operator that runs from a private bind mount must bundle its JavaScript
dependencies, including the existing `pg` driver. Verify the exact staged
bundle and SHA-256 in the same deployment image before opening administrative
authority. Use Node's import-only evaluation with the bundle as a read-only
mount, network disabled and no credentials. Keep the same runtime flags as the
formal launcher and confirm `NODE_PG_FORCE_NATIVE` is absent. Its presence
selects the optional native driver. Import the module without passing its file
as the Node script argument so the protected command entry point stays idle.
A service health or mount smoke test does not exercise operator imports.

Escalate new or expanded privilege or security policy, Production or
real-user impact, destructive or nonrecoverable operations, material product
decisions, and new or unbounded third-party costs. Ordinary technical
recovery stays with the execution owner within the task and actual authority.

For the Owner-approved Shared DEV Beta AI usage change, install the common
quota fragment and the Flight and Universal monetary admission fragments in
one protected transaction. Use the existing meter-owner edge open and close
fragments for the owning function replacements. Read back the exact routines,
the original permissions and the existing standing configurations before
switching the sole Capture Writer. The approved scope remains priced.
Use the inverse fragments in reverse order before removing the shared predicate.
Check for accepted attempts that rely on the new admission mode before restoring
an old runtime or schema. Retain and settle original attempts before restoring
any incompatible limit.

## R3 accepted installation and remaining device gate

2026-10-08: Owner accepted same-project DEV `tuqigdxrvrerfewsxqgm`, CLOSED-only
`otr-r3-dev-v1` and forward `otr-r3-dev-v1-ledger-init-1`. Existing Backend last
verified development/ok; 36 Hosted checks and final preservation checks PASS.
No Backend deployment/configuration change was needed for the forward correction.

The original destructive cutover and forward SQL each committed once. Do not rerun
either, reset DEV, repair migration history, or use normal historical migration
replay to emulate this separate R3 lineage. Server1–84 source files remain immutable;
Hosted historical records remain68. Installed catalog/hash/provenance and bounded
fixtures are recorded in [forward record](../../supabase/dev-forward/r3-v1/README.md)
and [execution report](../architecture/OTR_R3_SAME_PROJECT_DEV_REBUILD_REPORT.md).

The R3 closure only records that checkpoint. Routine Shared DEV updates use
the incremental workflow above. Historical CP15B/Server84 sections retain
their original closed scope and activation requirements.

Old device outboxes stay quarantined; do not replay/wipe/reset/logout/rebind or
re-enable clients under this acceptance. Device first-sync acceptance is a separate
Owner gate. Use only approved ordinary Account/Trip contracts for any future
synthetic continuation; no service-role financial seed bypass or legacy import.

## Check

```sh
curl --fail https://api-dev.xoery.art/health
ssh root@178.105.151.143
cd /opt/otr/dev-backend/source
docker compose -f deploy/dev-backend/compose.yml ps
curl --fail http://127.0.0.1:8787/health
```

## Operate Only This Service

```sh
docker compose -f deploy/dev-backend/compose.yml restart backend
docker compose -f deploy/dev-backend/compose.yml stop backend
docker compose -f deploy/dev-backend/compose.yml start backend
docker compose -f deploy/dev-backend/compose.yml logs --tail=100 backend
```

Expected server env names: `OTR_DEV_SUPABASE_URL`,
`OTR_DEV_SUPABASE_PUBLISHABLE_KEY`, `OTR_DEV_SUPABASE_SECRET_KEY`, and
`OTR_DEV_BACKEND_PORT`. Never print or commit their values.

## Update a Compose-managed Backend

Use this entry for a Backend already managed by this Compose definition. For
an active guarded Host deployment, use its existing deploy and rollback
controller.

Replace `/opt/otr/dev-backend/source` with a clean canonical source snapshot, then:

```sh
cd /opt/otr/dev-backend/source
docker compose -f deploy/dev-backend/compose.yml build backend
docker compose -f deploy/dev-backend/compose.yml up -d backend
curl --fail https://api-dev.xoery.art/health
```

Before updating, retain a reference to the previous stable image and the
configuration needed to run it. Restore that image and configuration on
rollback and repeat the health check and affected formal API probe. Restrict
Compose operations to this file and the affected service.

## CP15B-LIVE-W — CLOSED; future LIVE-1 prerequisites

No activation/deployment is authorized by the wiring checkpoint. Default examples
leave transport and one-shot disabled, all secrets and acceptance/session refs empty.
Required future steps: Owner's one-call approval; official current model/family and
currency/price revalidation; dedicated Mobile DEV key; dedicated trusted workload
issuer and exact DEV primary call-gateway session; current Account/Trip/material
admission; immutable price/scope/grant/monetary approval; persistent private custody
mount. Provisioning uses the private `FlightLiveProvisioning` contract, never a
synthetic verifier or generic service_role. The Web key is never reused.

The proposed first-call maximum remains **4,915,200 USD nanos / USD0.0049152**;
it is not seeded, selected or activated. Bind one acceptance session to exact
Account/task/attempt/call/request before starting. A new process reads that same
private binding and Server84 responsibility; it cannot recreate an ACK. No automatic
next call or next-day opening. Missing/corrupt custody or uncertain mark requires
inspection, never resetting/removing the mount or allocating a replacement call.

Before transport: kill/runtime/scope/grant/budget/current material and secret checks
must pass independently. After mark, revoke/abort only contains future work and
fences disclosure/install; it does not prove the provider stopped or undo incurred
usage. Preserve UNKNOWN/START/hold/raw response/result. Rotation requires kill/disable,
revoking the old dedicated key, protected nonlogging secret entry and separately
authorized container recreation; never print env files, process env or Docker env.

Local acceptance (fake secret; network-denied/injected HTTP only):

```sh
NODE_OPTIONS="--require=$PWD/scripts/cp15/live-w-network-deny.cjs" npx vitest run backend/src/flightLiveHost.test.ts backend/src/deepSeekFlight.test.ts backend/src/flightDevDispatch.test.ts src/data/interpretation/flightInterpretation.test.ts --configLoader runner --maxWorkers=1 --no-file-parallelism
```

The optional actual-root test requires a **new** task-owned Docker container named
`otr-live-w-server84`, network none, no published ports, exact84 replay and disposable
synthetic data. `LIVE_W_SERVER84=1` selects its production-composition E2E only.
`scripts/cp15/live-w-server84-fixture.py` is test-only fixture administration, never
an application/session connector and never a Hosted command.

Safe readback: use host `readback` under fresh current authorization for custody,
continuation/install, witness and nullable usage. Use existing protected
`external_integration_admin_report` with COST_READER and
`external_integration_recover_exact` with SUPPORT_RECOVERY for server-safe projections.
For missing hold/price/START details, only an already authorized, audited DEV database
operator may run the following explicit read-only projection with its single approved
opaque call ID. No table grants, service-role workaround or raw content query:

```sql
BEGIN READ ONLY;
SELECT call_id, environment, dispatch_state, execution_certainty, row_revision,
       dispatch_marked_at, terminal_observed_at, publication_fence,
       provider_id, model_id, model_version, price_schedule_id, safe_reason
FROM public.external_integration_calls
WHERE call_id=:'call_id'::uuid AND environment='DEV';
SELECT observation_id, observation_kind, status, input_tokens, output_tokens,
       total_tokens, cached_input_tokens, reasoning_tokens, usage_quality,
       cost_nanos, currency, cost_quality, price_schedule_id, provider_request_id,
       response_sha256, supersedes_observation_id
FROM public.external_integration_usage_events
WHERE call_id=:'call_id'::uuid ORDER BY received_at, observation_id;
SELECT call_id, scope_id, scope_revision, grant_revision, admission_day,
       input_ceiling, output_ceiling, worst_cost_nanos, currency, price_schedule_id,
       scope_sha256, execution_pins_sha256
FROM public.flight_call_resource_holds WHERE call_id=:'call_id'::uuid;
SELECT p.price_schedule_id, p.schedule_version, p.currency, p.schedule_sha256,
       p.source_reference, p.source_version, p.effective_from, p.effective_until,
       p.rounding_policy, u.unit_key, u.measurement_unit, u.unit_quantity,
       u.price_per_quantity, u.unit_definition
FROM public.external_integration_calls c
JOIN public.external_integration_price_schedules p
  ON p.price_schedule_id=c.price_schedule_id
JOIN public.external_integration_price_schedule_units u
  ON u.price_schedule_id=p.price_schedule_id
WHERE c.call_id=:'call_id'::uuid AND c.environment='DEV'
ORDER BY u.unit_key;
SELECT count(*) AS starts FROM public.external_integration_usage_events
WHERE call_id=:'call_id'::uuid AND observation_kind='START';
COMMIT;
```

These instructions are future procedures, not evidence of Hosted readback or call
activation. No Admin Portal is added. Response-model policy version
`deepseek-flash-live0-20261007-v1` permits exact returned `deepseek-flash` or
`DeepSeek-V4.1-Flash`, requires a witness, and rejects all other identifiers. This
is a reviewed alias-family conformance policy; LIVE-1 must check current official
Chat API/models/pricing documentation before relying on it.

### Linux-only anchored custody and restart admission

Real provider filesystem custody requires Linux Node24, genuine procfs and successful
runtime capability tests under UID10001 (use the built image's actual GID; currently999).
Container ancestors are walked from `/` through retained parent descriptors: no symlink,
root/service owner, no group/other write; final root must be service-owned0700.
All generated leaves are opened/linked/unlinked through the retained root FD. File0600,
bounds/hash/schema/association and both file/directory fsync remain enforced.
An existing instance continues on its original inode after rename/parent retargeting;
it never switches namespaces. Deleted/nonprivate admitted roots deny operations.

Before starting any future authorized container, independently provision host bind source
`/opt/otr/dev-backend/private/flight-custody` and container mount `/var/lib/otr/dev-flight`.
The override uses `create_host_path: false`; Docker must not create an empty substitute.
Provide a private0600 `store-identity.json` containing exactly
`{"version":1,"store_id":"<provisioned opaque UUID>"}`. Supply the expected UUID plus
mount device/inode through trusted `FlightLiveProvisioning.custody.identity` outside
that replaceable root, and the exact retained request pin through `requiredRequest`.
The app never initializes that marker or obtains its expected identity from the marker.
Startup verifies marker, current mount metadata, runtime capabilities and required
request bytes before constructing transport. Do not infer new expected values from a
replacement mount. Reboot/restore may need separately authorized host reattestation of
metadata and retained associations; device/inode alone is not durable store identity.
Absent continuity/content leaves transport CLOSED and responsibility UNKNOWN, with no
hold release/reset/replacement call/replay. No new dispatch journal is added.

Host bind-source ancestors/ACLs are operator provisioning responsibility; container
admission cannot certify them. No protection is claimed against compromised host root,
Docker administrators or malicious Backend-UID code. Use read-only root, dedicated
writable mount, normal private procfs/PID namespace, no privileged/extra capabilities;
the optional override drops ALL. macOS/Windows reject real filesystem custody.
Protocol tests can explicitly inject test custody and intercepted HTTP; startup never
uses that seam. Capability failure never falls back to pathname custody.

## R3-A3A dormant host-mode alternative — deployment not authorized

The standalone `compose.host.yml` preserves exact127.0.0.1:8787 application binding,
but requires an explicitly reviewed immutable image. Compose it with the accepted private API-key cutover override **before** a private
literal-ID copy of `compose.host-image.yml`; never merge the bridge file into forward
startup. The credential override currently pins the Bridge image, so the independently
reviewed forward image override must be last.
The original bridge profile and Dockerfile remain unchanged. No Driver, Auth or
Transport change is part of these F1/F2 corrections.

### Required Caddy administration prerequisite

The current DEV workflow uses `systemctl reload caddy`, whose ExecReload calls the
Admin API. `admin off` would break that workflow and require restarts for later
configuration changes. Retain reload through a permissioned Unix socket instead.
Before any host-mode Backend deployment, separately authorize these Caddy changes:

- Add `admin unix//run/caddy-admin/admin.sock` inside the existing Caddyfile global
  options block (create that block only if absent), with `origins localhost ""` in the
  admin sub-block for operator requests using Host localhost and the installed
  Caddy2.6.2 reload CLI, which sends an empty Host on Unix sockets. Preserve every site, upstream,
  TLS, certificate-storage and logging directive, including127.0.0.1:8787.
- Install `deploy/dev-backend/caddy-admin-isolation.conf` as
  `/etc/systemd/system/caddy.service.d/admin-isolation.conf`, root:root0644. It creates
  a caddy-owned0700 RuntimeDirectory, applies UMask0077 and replaces ExecReload with
  an explicit Unix address. Host caddy is UID996/GID988; reattest rather than assume
  those numeric IDs on another host. Backend UID10001 must not join that group.
- Require `/etc/caddy` root:root0755 and Caddyfile root:caddy0640 (follow the Caddyfile symlink and validate its target/ancestors; the
  observed target is root:root0644). No Backend mount of the socket, directory, Caddy config, certificate
  state, host `/run`, Docker/containerd sockets or host root is allowed.
- Back up Caddyfile, unit/drop-ins and original metadata privately; validate the
  candidate config and systemd unit before a separately approved maintenance window.
  Applying RuntimeDirectory/UMask requires daemon-reload and a Caddy service restart
  in this procedure. This interrupts **all Caddy sites**, not only DEV Backend;
  active connections can end. No zero-downtime or measured-duration claim.
- After restart require no TCP Admin listener on any host address, socket/ancestor
  ownership and permissions, Backend-UID denial, authorized operator GET/reload using
  the Unix address, public verifiedHTTPS/health/Auth and other-site checks.
  `systemctl reload caddy` remains supported by the drop-in; root may use
  `caddy reload --config /etc/caddy/Caddyfile --force --address unix//run/caddy-admin/admin.sock`.
- Inventory all host-local TCP/UDP and Unix/abstract listeners. An equivalent
  unauthenticated privileged management endpoint is a STOP condition. Keep Docker
  and containerd control sockets unmounted; host mode does not share their filesystem.

No live Caddy edit, unit installation, restart or reload is authorized here.
Caddy rollback must occur while Backend remains on bridge: if host Backend has been
started, first stop it and complete immutable bridge rollback. Only then restore the
accepted Caddyfile/unit backup, validate and restart in an approved all-site window.
Do not restore TCP administration while host Backend is running. Retain safe config
ownership/mode and the reviewed original symlink layout. Symlink0777 is not
world-writable target-file evidence.

### Immutable forward preflight and replacement

Use exact DEV host178.105.151.143 and cwd `/opt/otr/dev-backend/source`. The following
commands are a future procedure, **not deployment authorization**. Obtain the new
image ID from independently reviewed build/source evidence; do not infer acceptance
from a tag or from passing health. Build/stage it before stop, retain the original
source/profile and immutable rollback image, and set the Owner maintenance timeout.

1. Record all containers/networks, Caddy/config/unit/Compose hashes, sockets/routes,
   sysctls and normalized firewall baseline. Verify existing container belongs to
   project `dev-backend`, with exactly the expected original image and bridge profile.
   Confirm the Caddy prerequisite above is already accepted. Verify the accepted
   private `api_key_override=/opt/otr/dev-backend/env/backend-api-key.cutover.yml`
   and `credential_file=/opt/otr/dev-backend/env/backend.rotated.env`, root:root0600,
   regular/no symlinks/single links beneath root:root0700 custody. Freeze their
   identity/selection through startup without printing contents. Original `backend.env`
   retains the exposed credential and must never be selected, forward or rollback.
   Future rotation requires separate verified private publication/consumer acceptance
   and explicit approved `backend.rotated.<version>.env` contract; never infer a file
   from a glob, silently accept a stale selection or render credential values.
   Owner confirms old Modern key deletion; authoritative verification PENDING and
   authenticated member Ledger bootstrap DEFERRED. Repeat disposable
   credential-free Direct IPv6/TLS positives and hostname/chain negatives.
2. Set `OTR_DEV_BACKEND_REVIEWED_IMAGE_ID` to the exact accepted new `sha256:<64 lowercase hex>`
   and `rollback_image` to the exact retained old image ID. Neither is a credential.
   Both images must already exist. Reject equal IDs; the old wildcard image must never
   run in host mode. The host profile has no build fallback and fails without the
   explicit variable. Stage a private copy of `compose.host-image.yml` with that reviewed ID literally;
   the repository template intentionally contains an invalid placeholder.
3. Resolve **both forward files together**, with `--no-env-resolution --no-interpolate`, excluding
   credential-bearing env-file values, then validate **before stopping anything**:

   ```sh
   set -eu
   cd /opt/otr/dev-backend/source
   umask 077
   api_key_override=/opt/otr/dev-backend/env/backend-api-key.cutover.yml
   credential_file=/opt/otr/dev-backend/env/backend.rotated.env
   export OTR_DEV_BACKEND_REVIEWED_IMAGE_ID
   # forward_image_override is the private, reviewed literal-image file.
   test "$(docker image inspect "$OTR_DEV_BACKEND_REVIEWED_IMAGE_ID" --format '{{.Id}}')" = "$OTR_DEV_BACKEND_REVIEWED_IMAGE_ID"
   test "$(docker image inspect "$rollback_image" --format '{{.Id}}')" = "$rollback_image"
   docker compose -p dev-backend -f deploy/dev-backend/compose.host.yml -f "$api_key_override" -f "$forward_image_override" config --no-env-resolution --no-interpolate --format json > /opt/otr/dev-backend/env/otr-reviewed-host-config.json
   node scripts/dev/backend-host-image-check.mjs "$OTR_DEV_BACKEND_REVIEWED_IMAGE_ID" "$rollback_image" "$credential_file" host < /opt/otr/dev-backend/env/otr-reviewed-host-config.json
   ```

   On this installed Compose version, `--no-env-resolution` alone still resolves
   service env-file values; both flags are mandatory. Never render resolved credentials.
   The checker requires only Backend, project `dev-backend`, exact reviewed ID distinct
   from rollback, host mode, no build/ports/networks, exact loopback HTTP variables and
   exactly one required env-file matching the explicitly verified rotated credential path.
   Missing/stale/mixed/wrong credential selection or override order rejects before stop.
   Config does not resolve secret values.
   Inspect retained limits/read-only/tmpfs/user/health/log parity separately. Freeze the
   reviewed files/variables through startup; any drift requires repeating preflight.

Before maintenance, syntax-check the maintained combined acceptance probe:
`node --check scripts/dev/backend-host-private-smoke.cjs`. Use its exact checked
bytes inside the accepted running container (`docker exec -i otr-dev-backend node
-e '<checked public script source>'`), with only the approved public CA on stdin.
The credential stays in the already configured container; never pass it in command
arguments or render its environment. The probe discards API response bodies and
emits only status/connectivity results. Execute it only under deployment acceptance
authorization, not as part of a source-only diagnosis. Do not rebuild an inline copy.

Snapshot the replaced Backend's host-side veth identity before stop and the new
attachment after startup/rollback. Preservation may exclude only those attested
service-owned interfaces and their routes; compare every unrelated veth, interface,
route, network and host setting exactly. Do not discard all veth entries. The retained
one-time retry controller must call `preserved()` from
`scripts/dev/backend_host_network_guard.py` using fresh reciprocal namespace peer
indexes, endpoint ID/MAC/IP and bridge attestation before stop and after rollback.
For an instrumented attempt, call `preserved_with_evidence(before, after, direction,
backup)` instead of the raw `preserved()` call in both forward and rollback paths.
The backup must be a fresh owner0700 directory. Before evaluating the guard, this
wrapper writes/fsyncs bounded sanitized interface projections to exclusive0600
`preservation-<direction>-interfaces.json`. The wrapper also writes sanitized bounded container inputs to
`preservation-<direction>-containers.json`. Every comparison failure writes/fsyncs
`preservation-<direction>-mismatch.json` before raising the unchanged assertion.
Container records include ID, collected name (or explicit not_collected/redacted),
ownership, normalized field path, presence/type and safe before/after values.
Addresses/routes, Docker networks, firewall, sysctls and daemon use the same bounded
diff of their actual normalized comparison operands. Validation failures use clearly
marked snapshot context, not an assertion of which operand caused the failure.
Limits:32 rows,4096 visited nodes,128 keys/list items per traversal, exclusive0600
file and256KiB cap; truncation explicit. Unsafe values/keys redact. Firewall rules,
mount paths and arbitrary labels are not printed. Evidence failure never permits PASS.
The prepared controller collects Docker .Name and persists fixed phase/assertion/
timestamp before rollback for failures outside the snapshot guard as well.
Read/emit that bounded mismatch record before entering automatic rollback; retain
both files. Do not reuse a prior evidence filename or print a raw full snapshot,
resolved environment, arbitrary unknown field or exception. Diagnostics include
normalized field path, safe expected/observed values, interface ownership and indexes;
unknown values redact and truncation is explicit. Diagnostic failure never authorizes
acceptance or suppression of preservation failures. All existing guard rules remain.

The sole-port bridge's derived carrier/linkdown state may follow that attachment;
its administrative UP, MTU, MAC, addresses and routes remain unchanged. Only the
three exact Docker-managed8787 publication rules may disappear in Host mode and
return in Bridge mode; unrelated firewall rules/policies remain exact. No firewall
configuration command belongs to this procedure.

4. In the separately approved Backend maintenance window, stop only the old service:
   `docker compose -p dev-backend -f deploy/dev-backend/compose.yml stop backend`.
   Confirm8787 free, then use exactly the validated forward files and values:
   `docker compose -p dev-backend -f deploy/dev-backend/compose.host.yml -f "$api_key_override" -f "$forward_image_override" up -d --no-build --pull never backend`.
   No broad down, unrelated service, tag movement, rebuild, pull, Docker restart or
   live Caddy reload belongs to this Backend replacement step.
5. Immediately assert `docker inspect otr-dev-backend --format '{{.Image}}'` equals
   the accepted new ID; assert project/service, host mode/no published ports and one
   actual application listener127.0.0.1:8787. Require Docker health plus local and
   verified-publicHTTPS health200, protected401 and independent publicIPv4/IPv6 ingress
   negatives. Repeat Caddy Admin denial/operator access and Direct IPv6/TLS. Any identity,
   bind, health, exposure, deadline or preservation failure triggers rollback.

Downtime runs from Backend stop to validated startup. Requests may502/terminate;
there is no graceful-drain or zero-downtime certification. Actual combined host8787
startup and public replacement acceptance remain pending because the old Backend
currently owns that port.

### Immutable bridge rollback

Stop only candidate Backend using the exact forward project/files; confirm8787 free.
Restore the retained original source/bridge profile at its original directory layout.
Use a private **single-service literal** override:

```yaml
services:
  backend:
    image: sha256:<retained-old-image-id>
```

Resolve the original bridge file, accepted private API-key override, then this
rollback image override last, using both
`--no-env-resolution --no-interpolate`, without env-file values;
assert exact old ID, bridge networking, no host mode and original127.0.0.1:8787
publishing before starting. Validate with the same checker in `bridge` direction:

```sh
docker compose -p dev-backend -f deploy/dev-backend/compose.yml -f "$api_key_override" -f "$rollback_image_override" config --no-env-resolution --no-interpolate --format json > /opt/otr/dev-backend/env/otr-reviewed-bridge-config.json
node scripts/dev/backend-host-image-check.mjs "$OTR_DEV_BACKEND_REVIEWED_IMAGE_ID" "$rollback_image" "$credential_file" bridge < /opt/otr/dev-backend/env/otr-reviewed-bridge-config.json
```

The checker requires the exact approved rollback image, original default Bridge and
loopback publishing, no Host HTTP overrides, sole Backend and exclusive rotated env.
Never drop the private credential override or start base-only Compose. Use explicit `-p dev-backend`, all three rollback `-f` paths in that order,
`up -d --no-build --pull never backend`. Inspect the actual started `.Image` again,
bridge attachment, published port, health/Caddy and unrelated-container/host baseline.
Never use the forward image variable/host profile for rollback, rebuild the old image,
rely on a mutable tag, prune the bridge or modify credentials to make checks pass.
Caddy Unix isolation can remain in place during Backend rollback. Remove only private
preflight files after evidence retention; no deployment command ran in the correction.

### Attested Backend bridge carrier flag — R3-A3A correction

The empty attested dev-backend bridge may add NO-CARRIER after its Backend veth
is removed. The guard validates administrative UP, operstate/LOWER_UP against
remaining ports and rejects NO-CARRIER on an active bridge. Only this bridge's
empty-port NO-CARRIER is normalized; all other flags/fields and unrelated
interfaces remain exact. Rollback attests the fresh peer and validates restored
carrier. Persist diagnostics before rollback; never suppress unrelated drift.

### Firewall evidence and limits — R3-A3A diagnostic correction

Before guard evaluation, retain complete before/after firewall text privately in
exclusive0600 `preservation-<direction>-firewall-inputs.json`. On any normalized
comparison failure, write/fsync complete operands to private
`preservation-<direction>-comparison-operands.json` before public diagnostics and
rollback. These files may contain sensitive comments/labels/paths: never emit their
contents, put them in Git or attach them to a report. Keep owner0700 custody.

Firewall reports use insertion/deletion/replacement edit ranges and exact reorder
classification; public table/known chain/target/policy and normalized chain position,
Backend-reference booleans and SHA256 of public structure only. Never fingerprint
raw comments, addresses or secret-bearing values. Reports cap32 edit ranges and8
rules per side; truncation points to the complete private operands instead of losing
the failure. At most2048 lines are analyzed; files remain capped256KiB. Excess limits
fail closed; no diagnostic failure permits acceptance. Raw original positions can
be reconstructed privately. Docker chain/reference is an ownership hint, never an
exemption. Non-container ownership remains unattested. All original equality and
three exact publication-rule allowances remain unchanged.

### Verified Docker endpoint direct-access DROP lifecycle

Docker29.1.3 creates/deletes one raw/PREROUTING direct-access DROP per bridge
endpoint. For the uniquely attested DEV Backend address/bridge only, require
`-A PREROUTING -d <endpoint IPv4>/32 ! -i <attested bridge> -j DROP` exactly once
in raw while Bridge-attached and absent after Host transition. Rollback must restore
exactly one. Wrong table/action/address/bridge, duplicate/missing active rule or
shared endpoint address rejects. Preserve all other normalized rules and order;
no host firewall commands, general Docker-chain exception or global setting change.

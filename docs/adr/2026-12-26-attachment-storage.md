# A0 · Immutable attachments and business custody

Accepted product direction, 26 December 2026. Reviewed against main
`2f9d9c0f01c9d7287b807141fdd711db279dcc4c`. Activation and evidence are
tracked in [the delivery record](../qa/attachments-v21/README.md).

## Reuse and minimum delta

- Extend Backend's attachmentStorageProvider. Keep Supabase storage for
  recorded receipt assets and outstanding uploads. Select the new driver once,
  on reservation. GET, verification, completion and OCR resolve the recorded
  provider. Ledger retains expense authorization, finality, limits and receipts.
- PostgreSQL owns placement, sessions, reservations and immutable bindings.
  Trip Core owns Documents, revisions, operational links, visibility and
  Operation receipts. An Inbox entry belongs to the authenticated Account.
  Archiving it to a Trip makes an independent private copy. No cross-account
  content lookup. Import staging has no durable custody semantics.
- The 20261014000200 Source registry requires a real representation and
  rejects copies. The 20261110000100 trigger also fences identity updates.
  Use a versioned manual grant producer with a verified object and grant
  receipt, allowing null representation only for explicit AUTHORIZED_COPY.
  Keep the existing wire enum and opaque storage alias. Lock the actor, Trip,
  existing document and requested links. Only the exact private LOCAL_ONLY
  identity may upgrade in place. No forged Source, relaxed generic writer or
  client-provided custody proof. New saves bind privately in one transaction.
- Reuse tripCoreV2PgRead.currentDocumentAccess, tripCoreV2Collection,
  tripDocumentOriginalRead and its HTTP boundary. Supply current grant and
  retention before and after bounded reads. Deny stale membership bindings,
  even when a Person ID survives. Selected grants bind the actual membership.
  Require readable endpoints for links and their counts. Replace the audience,
  increment generation and invalidate directories atomically. Legacy MCP
  reads must stay closed to new documents.
- Native uses the existing Core projection, SQLite and file workers.
  Preserve the Import original and its deterministic ID on promotion.
  Filter by actor and business identity before joining Capture provenance.
  Download on demand outside TripHome and DayFeed. Never schedule drafts.
  Resolve unknown outcomes by original operation before retry.
- MCP AUTH V2 remains the authority. Separate explicit metadata, upload and
  sharing consent. The 16 KiB ingress admits a reference only. Stage once
  after authorization, budget and format checks. Bind the resulting opaque
  reference to client, account, consent generation and target. Existing exact
  preview, aggregate risk and receipt rules apply to the full effect.
  No URL in persistence, preview, telemetry or retry. No AI retrieval grant.

## Shared invariants and Photos handoff

A logical identity combines environment, scope kind and ID, resource kind
and ID, source version, role and spec. ORIGINAL uses original. A later
derived result needs the current source, spec and authorization generation.
The admission registry is explicit. Adding a placement default cannot open a
new domain. Resolve type and role, then type, then scope default. Persist
the result. Read by object location revision. A migration copies and verifies,
uses CAS on the old active location, rereads and retains the prior bytes.
An inverse CAS rolls back without changing content, permissions or links.

The business owner, authenticated actor, delegated client, containing scope
and nullable capacity subject are distinct. Count bound bytes once per
logical reference, physical bytes once per stored object, and reservations
and migration overlap separately. Neither billing nor link count grants access.

A business decision identifies subject, resource, version, role, action,
generation and expiry. Re-evaluate at delivery. No preview fallback to
original. Cache identity includes account and workspace. Pinning protects
from eviction only. Protect sole sources regardless of quota. Revocation
removes controlled copies and projections. Exported copies cannot be recalled.
Offline leases require an explicit policy. A missing local source cannot
be uploaded or counted as backed up.

The next agent can reuse the role, location, grant and cache contracts under
src/domain and backend/src/attachments. Re-review admission, media acquisition,
derivatives, authorization edges, budgets, transfer limits and cancellation
before adding any real domain. The nine synthetic cases confer no Photos
product approval, API, table or tool.

## Qualification

First fail X01–X09 against missing production contracts. Exercise two private
volumes, late delivery, authorization expiry, independent reads and rollback.
Then test stage, receipt replay, Core and Ledger isolation, SQLite cold open
and real clients separately. Until verified, keep new writes off. No deletion
of active bytes, unconfirmed local originals or uncertain operations.

## Owner amendment · Sydney Shared DEV

Use the current host filesystem and an isolated persistent directory at
`/srv/tripxo/attachments/dev-v1`. Bind only this directory to the candidate
Backend at `/var/lib/tripxo/attachments/dev-v1`. Require a verified marker,
owner 10001, private modes and a read-only container root. Keep the provider
and migration boundary. No new volume, partition, server or paid resource.
The initial hard budget is 10 GiB (10,737,418,240 bytes). Reserve at least
32 GiB and 1,000,000 free inodes for the host, reducing the budget if needed.
Use the existing external SSD encrypted image procedure for database and
object recovery. A separate disk on the server is no longer a prerequisite.
Activation is limited to synthetic Shared DEV principals and Trips after
independent review, safety checks and successful restoration. Public Beta
and existing production services stay unchanged.

## Private Backend standby

Keep the incumbent host listener on `127.0.0.1:8787`. The attachment
candidate first needs to load and verify its own Native endpoints on an
unused loopback listener while incumbent traffic continues. Only a Shared
DEV standby with the attachment ports configured can bind
`127.0.0.1:8788`. It omits the legacy MCP runtime and background rate
scanner. The existing Auth V2 Resource remains the MCP entry point. The
edge configuration controls the synthetic Trip's exact candidate paths
separately. A standby launch alone conveys no route or write permission.

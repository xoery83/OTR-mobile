# R05 · Guest Adoption Core

## Status

Remote main `9bf482d55e16148783ddf9fe242f2c87e882b09f`, branch
`codex/r05-guest-core-20261129`. Main includes the Auth Task 02 and Capture
Delivery Task 01 sources. The user path is a verified sign-in, preservation of
the same Guest Trips, Items, Documents and drafts, then normal Account reads.

The existing atomic composite publication already uses owning Trip Create,
Person Create, metadata and P1 commands inside the same PostgreSQL transaction.
Its deployed/new-execution qualification is outside this candidate. The source
currently accepts the old fileless `recovery/3` and rejects unsupported source
categories. Auth's `recovery/4` with Capture is integrated on Main for local
preparation and recovery, with its v2 receipt verifier still unmounted.

## What this candidate adds

- `restoreGuestAdoptionV2` qualifies the original authenticated v2 publication
  against its pinned preparation, exact partition/projection, plan and receipt.
  It then runs the same Profile, Discovery and Core cache installation and
  local transition proof as the v1 restore. The physical Guest records and original
  queue stay intact. The caller still owns a guarded Session transition.
- `verifyGuestAdoptionRetainedCore` allows a trusted consumer with an exact
  retained Operation/intent/Item to get one original full Core receipt via
  `targetReads.core.receipt`, then verify that the authorized target collection
  contains the same Item at or beyond its committed revision and the same active
  target Person. For a retained private original it additionally verifies the
  active Item/Document edge, Document custody representation ID and digest,
  and the same original Source and representation in the existing scoped
  Source Publication Catalog. It returns the original receipt identity.
- Missing, restricted, foreign, changed or unresolved evidence fails closed.
  It never sends a submit request, changes ownership, installs a Session or
  releases Guest data. This verifies durable formal metadata; Capture continues
  to qualify the retained payload and document bytes with its existing custody
  checks.

## Simplification

The same authorized Readers and cache transition checks serve both v1 and v2. No additional stage, census, registry, receipt journal,
repository, schema version, or user-facing confirmation was introduced. The
v2 path reuses the existing proof of the partition, the provisional Account,
the atomic publication result and existing Reader/Receipt operators.
The old publication's immutable staging remains necessary to pin exact intent
on an uncertain COMMIT. A local checkpoint or rehashed payload cannot replace
that owning binding. The old fileless path remains available under the exact
old qualification.

## Integration and remaining conditions

| Owner | Exact work and acceptance |
| --- | --- |
| Auth and Core | Bind normal authenticated v2 prepublish qualification to the actual frozen whole Guest inventory, target Account and approved ownership coverage. Allow the existing atomic publisher to consume that exact partition and durably expose the v2 status/receipt before attempting Session installation. Current v1 publisher, `begin_scope` and `seal_stage` path do not establish that, and a post-publication receipt cannot qualify first execution. Do not use the v1 fileless grant for a v2 partition. |
| Import/Capture | Feed only authoritative retained-operation evidence to the read-only adapter. Custody-only Capture remains local. Existing formal relationship verification uses exact mapped Trip/Item/Document/Source identities. The current manifest has an empty-only `retainedRecovery` codec, so this does not yet make attempted Capture work adoptable. Source-specific attempts such as PDF/PNG need their own original owning receipt/read result; incomplete or UNKNOWN remains held. Newly publishing Sources/Documents or updating ownership demands its existing owning authority. |
| Native V2 and Auth | Use the provisional verified target, same source/same generation, real v2 publication/partition ports and the ordinary Core/Discovery Readers. Run local transition qualification under the existing Account transition lease. Complete pre-existing Draft/Capture persistence and byte/readback checks as applicable before committing the Session or releasing Guest. No change to logout/Guest rules or to Main ownership. |
| Root2 | After authorized source integration, confirm actual installed publication, readback and rollback qualification. Validate one synthetic fresh-Guest adoption using the complete real PostgreSQL fixture, a lost response/original-read recovery, cross-Account/cross-Trip denial, and independent Owner/Item/Document/Source relationship readback. Keep default closed until explicitly authorized. |

Existing source coverage remains Trip/Person/P1 for the server projection.
The checked-in product rules explicitly withhold P3 and additional Guest Core
families. No family projection or relationship migration gets expanded by
calling the successful Reader. New sources, ownership claims and session
promotion remain separate acceptance steps.

## Verification

156 distinct focused cases passed, including scoped lint and diff checks. Full
TypeScript was blocked by missing dependencies elsewhere in the checkout.
Real isolated SQLite exercised checked v2 receipt → normal Reader → cache,
repeat recovery, original identity and zero extra queue operations. Test
HTTP transport exercised the provisional canonical original-operation GET
and wrong Account. Reader tests used actual digest-verified Core collection and receipt
formats with synthetic handlers to check missing outcomes, wrong digest,
wrong Account/Trip/Person, access loss and inactive/mismatched Document
and Source relationships. Independent scoped source review returned
NO_BLOCKER. Full PostgreSQL fixture unavailable (Colima volume not mounted).
The local tests use synthetic trusted partition/publication inputs. No Hosted
change, SQL install, new Operation, device login or Provider call.
Whole R05 remains PARTIAL. Beta/TestFlight NO GO.

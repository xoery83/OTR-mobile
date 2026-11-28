# Import Delivery Task 02 · 29 November 2026 NZDT

Verified GitHub Main `1909b544814d3a9db5d21d68627741fe4e10a02c`.
The existing Import branch carries accepted Task 01 `6638b0a42` and frozen
AI Form Phase C `fbbc0157` as ancestors. Beta/TestFlight **NO GO**.

| Feature | Result and remaining qualification |
| --- | --- |
| P2–P5 TYPE_SCOPED attachment assistance | Phase C is composed into the unified App source. The existing Create/Edit routes, hosted headers, ordinary Save, and private Documents are connected. Child modal pickers use their local controls and keep the parent scope check. Journey Edit completion refreshes the originating Item even when another leg is first. Native signed build and device smoke remain pending. |
| P1/P6 TYPE_SCOPED attachment assistance | **NOT REQUIRED — Owner Product Decision.** Ordinary P1/P6 attachments and eligible P1/P6 UNIVERSAL recognition remain in scope. |
| Mixed UNIVERSAL materials | The existing text, image and PDF path keeps legal siblings, candidate source indices and Document IDs when one optional field is outside the family contract. An unsupported-only candidate abstains. Family, subtype, bounded scalar values and source validation remain in force. |
| Independent Items in one Booking | A new local v2 Submit assigns each result its existing Candidate/Item/Operation identity. Booking alone neither merges Items nor selects an existing target. Exact flight identity may still consolidate evidence for the same leg. A known Booking without exact Item evidence goes to Review. Two independent Items can Save and link the same original with separate Item and link operations. |
| Existing batches and recovery | v1 retains its prior grouping and Operation IDs. In-flight resolutions cannot switch versions. Older binaries reject v2, so preserve a v2-compatible reader for any pending v2 batch. UNKNOWN, receipt validation, partial success and ordinary Save/Sync remain the owning paths. |
| Commercial Booking/Ticket relations | Existing relations and source originals are preserved. The proposal and Save fixture scope covers Items and Documents. New provider output has no authority to create or alter commercial relations. Root1 owns the smallest approved Core admission delta below. |

## Root1 interface request

Keep Candidate ID → existing Item ID mapping and use the existing N:M graph.
No new identity registry is needed. Confirm the narrow owning path for an
explicit Review decision linking already authorized, same-Trip Items to an
existing Booking, and if applicable linking an existing Ticket through its
Entitlement contract. Reuse `RECONCILE_BOOKING_LINKS` and the existing
Entitlement link model where lawful. Current ordinary IMPORT allowlist accepts
bounded Item/Document operations but excludes Booking/Entitlement mutations.
If a confirmed Import operation needs that authority, specify the supported
admission mode, target visibility and role, Booking and affected Item/Entitlement
CAS vector, bounded additions, and original immutable receipt plus independent
relationship readback. A common provider booking reference alone conveys no
target, merge, visibility or mutation authority. Preserve existing edges,
including the case that one Booking relates to multiple Items or a Ticket
relates to multiple legs. This handoff requests contract review only.

## Native integration and qualification

Use this composed worktree revision with the signed unified App. Keep the
current hosted quick-add and Item Edit routes. The flag remains opt-in via
`EXPO_PUBLIC_OTR_AI_FORM_ENABLED=true` in the authorized build. The existing
formal P2 requirement remains separate. Reconcile Main before moving the
candidate, use SQLite 81→82→83, and retain the version-aware Import reader
through any rollback. The [Phase C freeze](../../ai-form-simplification/v2/PHASE_C_NATIVE_INTEGRATION.md)
records migration checks, default-closed provider flags, guard approvals,
rollout and rollback. Provider enablement, actual configuration, and Shared
DEV qualification remain separately controlled. Verify P2–P5 hosted Create/Edit,
nested suggestion Cancel and picker, Journey reorder with original Item refresh,
and mixed Import independent Save, receipts and cold original reopen.

## Simplification

Removed Booking reference as implicit Item identity for new submits and
discarded only unsupported optional fields. Reused existing Item IDs,
relationship edges, Review, ordinary Save/Sync and Readers. Reused Native sheet
and picker contexts for the actual host. Standalone modals use the
existing local pickers. No parallel parser, queue, cloud proof or new
confirmation. Retained the original v1 recovery path, authorized scope,
evidence and source membership checks, CAS, immutable intent and receipt
checks, and Provider cost/dispatch boundaries.

## Data Path Checklist

1. Ownership: local versioned submission/Review identity; existing private
   material and Cloud-shared Core Items/links.
2. Storage: existing durable submission and recovery file, original store
   and ordinary Item/Document repositories. SQL changes are inherited
   Phase C candidate artifacts and remain unapplied to Shared DEV.
3. Sync/Backend: the existing request and Save/receipt contracts are reused.
4. Offline/conflict: v1 replay unchanged; v2 fails closed in old consumers;
   evidence-free fields are omitted; original UNKNOWN resumes readback.
5. Evidence: isolated material-to-candidate, per-item Review/Save command
   tests and current Native host, Provider transport and migration suites.
   Current Hosted and signed-device proof remain pending.
6. Integration Delta: Native signed composition and Core authorization of
   commercial links. Capture qualifies original reopen on the current
   mixed workload. Root2 qualifies the bounded Hosted provider and guards.

Full workspace TypeScript uses a small lock-pinned overlay for missing
packages and the existing MCP lockfile install. No manifests, lockfiles or
shared dependency trees were changed. No real Provider, Hosted/SQL deployment,
or formal business write was executed.

Final isolated validation covers 28 suites and 425 tests. Full TypeScript,
UI guard, scoped lint, both Backend builds and Git diff validation passed.
Independent source re-review found no remaining blocker in the changed paths.

# Phase A Manual Forms

## Source reconciliation

GitHub Main was `31e20eefa701f33c43498e03ebaa35f7caa94df8` when Phase A started. The shared V2 documentation commit `065c4599c7476837125755b99326b10004d2a15c` is its direct child and contains no product changes. Phase A uses that commit in an isolated clone and worktree. The audited form and persistence paths match Main. Main has no durable Flight Journey membership. Its multi-row P2 editor still refuses to save multiple rows.

The shared field contract is `OTR-AI-FORM-FIELDS-V2-2026-11-21.1`. Phase A preserves Create and Edit field sets. P3's baseline mixed-save test submitted an unchanged Place and hard-coded a revision bump. The repository builds each base revision from the previous mutation's actual result. The fixture now exercises a real Place change. P5's legacy service rows can omit `identity_state`. Canonical serialization must omit the missing property and preserve an existing identity object.

## P3–P5 Create

Each visible draft has a stable form key and its own original repository draft. The header invokes the same ordinary Save for each valid draft. Incomplete drafts stay in the workspace. A locally committed draft becomes read-only and is skipped by subsequent saves. A failed draft retains the same repository draft and first attempt. Closing abandons remaining drafts after confirmation. A committed item follows the existing queue and appears through the ordinary read surfaces after closing.

## P2 ordered Flight Journey contract

GAP-03 from the approved Forms Part 1 Core supplement makes a confirmed Flight Journey an ordered grouping of canonical P2 Item IDs. Creating or editing one independent Flight never changes that membership. Adding a leg to the same Journey is explicit. Removing a leg from the group leaves the Item intact. Removing enough legs to dissolve a Journey retires its grouping while retaining its identity and revision. No Booking, Ticket, cost or Flight qualification follows from grouping.

The minimum owning delta is a separate Core root for the ordered relationship. Main's Booking links are commercial, Item Day ordering applies to the Day Feed, and personal ordinary order is a member-specific Day preference. None can represent the approved group and its independent CAS. The new root uses the existing Core command, durable queue, immutable receipt and certified collection machinery. The root base revision and the old and new Item base revisions are checked together. All referenced Items must be P2 and manageable by the author. The group is visible to its author only while every member is readable. No raw group roster is exposed through Supabase client access. Older clients keep their existing strict Core v2 collection and capability shapes. Pending original commands keep their exact identities.

Deployment and Shared DEV verification are coordinated with Native. Local UI or enqueue success is L1 only. L3 requires the original server receipt, independent server readback, and cold Client recovery.

## Wire and integration

| Surface                 | Contract                                                                                                                                                                                                                                                                                                                             |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Existing Core v2 submit | `SET_FLIGHT_JOURNEY`, target `FLIGHT_JOURNEY`, payload `{ itemIds: UUID[] }`, MANUAL admission only                                                                                                                                                                                                                                  |
| Revision vector         | Group UUID and null/expected revision, then sorted Item UUIDs and expected revisions for the union of prior and intended members. The existing 32-root budget allows up to 31 member references. Empty membership retires an existing group. At least two members create or retain a group                                           |
| Read negotiation        | Request `X-OTR-Core-Flight-Journey: 1` on collection, authorized-version and capabilities. An opted-in collection carries `flightJourneyVersion: 1` and its own roster. A group with an inaccessible member is excluded                                                                                                              |
| Storage                 | PostgreSQL `trip_flight_journeys`, SQLite 82 `trip_core_trip_flight_journeys`. Drafts and form status are session-local. Existing queue intents remain version 2 and immutable                                                                                                                                                       |
| Existing P5 identity    | New manual P5 creations use the already-defined v1 `UNKNOWN` service descriptor. PostgreSQL rejects blank legacy issuer/value placeholders under its canonical physical checks. Edits omit an absent legacy descriptor and preserve an existing typed descriptor. Prior operations and persisted legacy facts keep their exact bytes |

Source integration is owned by Native. Before any Shared DEV deployment:

1. Reconcile this candidate with latest Main, preserving shared documentation commit `065c4599` and rechecking migration 82. Review the current Core guard preimages from the coordinated Shared DEV release.
2. Verify the existing P5 identity migration `20261117000100` and compatible readers, then qualify the additive Journey migration `20261121000100`. Review the narrow sustained DEV guard candidate under `supabase/dev-forward/core-v2/` against the exact installed guard definitions. It requires two explicitly reviewed preimage MD5 variables.
3. Deploy compatible Backend and verify continued old-client collections. Enable `OTR_DEV_MANUAL_FLIGHT_JOURNEY_ENABLED=1` only in Native's coordinated release after schema and guards are installed. The simulator must use the existing formal Manual P2 account/Trip eligibility and `EXPO_PUBLIC_OTR_MANUAL_P2_FORMAL_ENABLED=true` for the synthetic qualification Trip.
4. Run normal simulator Create, group Edit and single Edit for P2–P5 using a new synthetic Trip. Verify independently persisted receipts, group order and each Item's exact fields, then restart the Client and verify the same identities. Exercise a lost response through receipt-first recovery. Roll back capability with the Backend flag while retaining accepted rows and exact receipts.
5. Preserve the owner-scoped P3 Instruction admission. Its mixed local Save regression passed with a meaningful Place change. Shared DEV evidence for the protected Instruction append/correction path is outside this fixture.

Grouping controls support new segments, reordering and detaching members in the group editor. Linking existing standalone flights and moving members between two already-persisted Journeys lack a product entry point in this candidate. The existing single Flight editor remains independently available.

## Isolated evidence

Final candidate checks passed 567 targeted tests across 17 suites, one isolated
PostgreSQL E2E case, TypeScript, UI guard, Backend build and scoped ESLint. To
repeat the database case against the dedicated local fixture, set
`OTR_PHASE_A_SQL_FIXTURE` to an owned `otr-core-v2-test-<12 hex>` fixture and run
`npm test -- --cache=false --configLoader runner backend/src/manualFormsPhaseA.sql.test.ts`.
Use the Server84 synthetic fixture, apply Core 85–92, ordinary order, Trip Create,
local Document metadata and P5 identity migrations, and install the candidate
Journey table. The fixture uses the canonical Core writer plus scoped synthetic
P2 authored admission. The protected sustained guard candidate is qualified
against the coordinated deployment separately.


`backend/src/manualFormsPhaseA.sql.test.ts` exercises the real Client Repository,
SQLite, queue worker, Core HTTP boundary, PostgreSQL mutation and a separate
server collection. The test uses an isolated network-none synthetic PostgreSQL
fixture with the Core migrations and the current authored Sparse aggregate check.
Its scoped fixture admission uses the existing finite actor/Trip predicate. The
HTTP request adapter supplies the synthetic authenticated Account. This validates
the business path, while the Shared DEV principal, hosted guard overlay and
native authentication remain a separate acceptance gate.

The test covers three P2 Flights and six P3–P5 Items, original receipt recovery
after lost response with no further POST, original Item IDs, group revision CAS,
ordered cold SQLite recovery, reorder and detach. It also covers one normal edit
per P3–P5 family and real PostgreSQL readback for the edited fields. The form-host
test covers an invalid draft beside a committed draft and a failing draft, removal,
and retry of only the failed draft.

## iOS simulator scope

The exact candidate built, installed and launched in the isolated OTR Phase A
iPhone 17 Pro simulator on iOS 27.0 with bundle ID `art.xoery.otr.phasea`. The
app reached My Trips. This clean build had no qualified account or Trip and
did not open its business SQLite database. The simulator result is startup smoke.
Native must qualify the multi-object form interactions, native SQLite upgrade
and live receipt/readback on the coordinated synthetic Trip. SQLite 82 and cold
restore were exercised by the isolated Client test.

## Data Path Checklist

1. **Data ownership**. The Item fields and ordered Flight Journey are Cloud-shared business data. Draft input and unsubmitted state are session-local. The group has author-only visibility and independent Item permissions.
2. **Local storage**. Existing Item repositories and durable Core intents. SQLite 82 mirrors the negotiated Journey and stores its read version.
3. **Sync and Backend**. Each Item keeps its existing command path. Grouping uses one Core operation with its own UUID and immutable receipt. The worker waits for accepted leg revisions.
4. **Conflict and offline**. Validate the complete base vector after prior legs commit locally. On response loss, read the same operation receipt. Persisted Items survive a partial close, and invalid drafts never create Items.
5. **Evidence**. Targeted form tests and isolated Client/HTTP/PostgreSQL cold recovery. Shared DEV simulator and deployment evidence are pending.
6. **Integration Delta**. Native coordinates the Shared DEV schema/guard qualification and synthetic simulator write/readback. The gate closes on original SERVER_ACCEPTED receipts, independent SERVER_VERIFIED results and cold Client recovery.

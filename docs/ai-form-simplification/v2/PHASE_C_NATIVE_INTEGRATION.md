# Phase C candidate and Native handoff

Field contract **OTR-AI-FORM-FIELDS-V2-2026-11-21.1**. Independent worktree branch `codex/ai-form-v2-phase-c-20261121`. Source verification used GitHub HEAD and `refs/heads/main`, both `1a6ac9653dfd82e1745c86625372cd075c68729c` at intake.

| Source                                   | Commit                                                           |
| ---------------------------------------- | ---------------------------------------------------------------- |
| Phase A Manual Multi-Object              | `1d8853eb12558cc40d4cff1ce1cd4d07bef74377`                       |
| Phase B Provider Backend                 | `3a952f66d5d57b90b3ce9c5b6721ca98eff510c2`, following `4e466caa` |
| A/B common ancestor, shared V2 documents | `065c4599c7476837125755b99326b10004d2a15c`                       |
| Main common ancestor with A and B        | `31e20eefa701f33c43498e03ebaa35f7caa94df8`                       |
| A and B merge commits in the candidate   | `61ccac59`, `a9ecebcb`                                           |

Native's combined Core read transaction setup, rollback tests, latest Beta handoff, and original Import V3 changes were preserved. At intake Main's last SQLite migration was 81, and the latest canonical server migration was P5 identity `20261117000100`. Phase A adds SQLite 82, server Journey `20261121000100`, and a separate sustained DEV guard candidate. Phase B adds advisory routes with existing Core read authority. Phase C adds SQLite 83 for local Document links. Phase C has no server migration.

## User journeys and compatibility

| Journey                                    | Implemented behavior                                                                                                                                                                                                                                                        | Candidate evidence                                                                                                                                                                                                           |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P2 material Create                         | Text, image or PDF from the normal Flight form. The first suggestion fills the current draft. An explicit action adds remaining suggestions to the ordered Journey using A's existing Save and capability. Overflow stays available as independent drafts.                  | Zero, one and multiple DTO fixtures, flight mapper tests, isolated three-leg Save/reorder/detach/readback.                                                                                                                   |
| P2 material Edit                           | The user chooses which result applies to the opened segment when there are several. Remaining suggestions can be opened as independent Flight drafts.                                                                                                                       | Projector and selection tests. Native UI interaction remains part of the coordinated run.                                                                                                                                    |
| P2 Flight Search                           | User click sends the anchored flight number and local departure date. Only cited, dated, role-qualified evidence can auto-fill. Unknown values remain references. Multiple search matches stay as references.                                                               | B evidence-role and captured replay tests plus Native mapper and advisory HTTP tests.                                                                                                                                        |
| P3–P5 Create                               | Phase A holds distinct repository drafts. Blank fields fill automatically. Unsupported observations stay available. Missing P5 type requires a user choice, including when the ordinary form has a TRAIN default.                                                           | Zero/one/many DTOs, Create interaction, host partial-commit test and isolated multi-item SQLite/PostgreSQL.                                                                                                                  |
| P3–P5 Edit                                 | Request binds the opened Item and its read revision. Conflicts share one decision. Additional suggestions open a separate batch of ordinary Create drafts. P3 instruction observations and P4 Create-only vehicle-detail restrictions follow the shared contract.           | Edit target selection, binding/401/403/409 tests, per-family mapping and normal edits through isolated PostgreSQL.                                                                                                           |
| Cancel, Undo and failed advice             | Cancel fences a late advisory result. Undo reverts filled draft values before another form edit. Clear fields and existing values remain protected. Analysis submits no formal Item.                                                                                        | Interaction tests and stale account/target transport tests.                                                                                                                                                                  |
| Documents                                  | Selected original text, photo or PDF is retained by digest once per account. Each affected Item has its own SQLite link. PDF page representations refer to the PDF original. The Item's Documents section uses the existing verified preview.                               | Nine links to one synthetic original, injected custody failure rolled back the new Item intent, same draft retry, reopen before and after server sync. Isolated tests use a disk-backed substitute for the native file port. |
| Save, partial failure and existing clients | Ordinary Repository Save commits the local link alongside the Item intent. Existing operation IDs, CAS, receipts, worker and replay remain in use. SQLite 81/82 upgrade additively. Legacy collection shape remains compatible unless the client negotiates Flight Journey. | Isolated PostgreSQL APPLIED receipts, independent collection readback, lost-response receipt recovery and cold SQLite reopen. Existing migration and A/B regressions.                                                        |

For scanned PDFs, enter comma-separated 1-based page numbers. The request supports up to five representations, or four pages plus pasted text. The App sends the rendered pages on Analyze and keeps the original PDF for the Item. For P2, enabling the advisory feature requires the existing formal Manual P2 eligibility. Guest and legacy local-only P2 saves continue through their existing entry points. Pending unsaved advice is session-local. Undo acts on the filled values, while the user's selected source remains eligible for attachment on ordinary Save.

## Verification record

- 21 focused suites, 551 tests passed. Scoped ESLint, TypeScript, UI guard and both Backend bundles passed.
- The [isolated SQL journey](../../../backend/src/manualFormsPhaseA.sql.test.ts) passed on a disposable network-none Server84/PG fixture. It applies Core 85–92, ordinary order, Trip Create, the existing Documents metadata and P5 identity, and A's Journey migration. Its synthetic finite-scope and authored-P2 fixture overlays do not certify the installed Shared DEV guards.
- The isolated iPhone 17 Pro simulator (iOS 27.0) built, installed and launched `art.xoery.otr.phasec` to My Trips with a loopback API and an empty device. This verifies the candidate builds with the native PDFKit bridge and starts. It does not cover a signed-in form or native Documents playback. The startup image is `/private/tmp/otr-phase-c-simulator-launch.png`.
- The [advisory interaction tests](../../../src/features/day-feed/AiFormAction.test.ts), [transport tests](../../../src/data/api/aiFormTransport.test.ts) and [PDF representation tests](../../../src/native/aiFormMaterial.test.ts) exercise component or transport seams. The historical Phase B Provider replay remains separate evidence.

## Native qualification sequence

1. Reconcile the candidate against current Main. Keep the A/B merge ancestry and preserve Native's latest Import and revision behavior.
2. Follow [Phase A migration and guard qualification](PHASE_A_MANUAL_CONTRACT.md). Confirm P5 identity exists and compare both sustained guard preimages before any Shared DEV rollout. Only Native coordinates schema, compatible Backend and capability activation.
3. Qualify the Phase B advisory routes under ordinary account Auth and Core lifecycle scope with the default-closed `OTR_DEV_AI_FORM_PROVIDER_ENABLED=1` switch. Use the existing DEV-injected DeepSeek key. Qualify Journey separately with `OTR_DEV_MANUAL_FLIGHT_JOURNEY_ENABLED=1` and the established formal P2 App flag.
4. Enable `EXPO_PUBLIC_OTR_AI_FORM_ENABLED=true` on the coordinated iOS build. Rebuild the native binary for the PDFKit page renderer. Run text/image/PDF and selected scanned-PDF pages, one and several suggestions, source roles, user-field conflicts and Cancel through normal P2–P5 Create/Edit. Verify P2–P5 Item Documents after terminating and reopening the App offline.
5. Use authorized synthetic Trips and ordinary accounts. Cover foreign account, revoked membership and stale revision before Provider dispatch. Exercise ordinary partial Save and recovery from the original operation and immutable receipt. Independently verify saved fields and Journey order, then perform native sync and cold recovery. Keep the Shared DEV proof distinct from this isolated fixture.

## Data Path Checklist

1. **Data ownership**. Form data and AI suggestions are Draft. Provider inputs and results are transient on the Backend. Sources retained on Save are Local-private. Ordinary Item and A's Journey are Cloud-shared.
2. **Local storage**. Existing draft and intent stores plus SQLite 83 Item-to-original links. The account-scoped, content-addressed original store verifies bytes before preview. A failed SQLite transaction can leave an unlinked private blob in that account store.
3. **Sync/Backend contract**. Shared validated advisory DTO. Existing repository, queue, permission, CAS, immutable receipt and independent readback for formal Save. Local Document links and bytes are outside the cloud payload.
4. **Conflict/offline**. Row identity, touched values, target revision and account/form fences. Retry the same Save intent after a local failure. Advisory has no automatic replay.
5. **Required evidence**. Isolated SQLite/PostgreSQL and component/transport evidence delivered. Native Shared DEV and coordinated device journeys remain pending.
6. **Integration Delta**. Native owns final composition, Shared DEV hosted qualification and the device acceptance run. Closure requires original SERVER_ACCEPTED receipts, independent SERVER_VERIFIED readback, and cold recovery under the coordinated build.

Status **LOCAL_PASS / SYNC_CONTRACT_PASS (isolated) / CLOUD_PENDING**.

## Integration freeze for Native

**Status: HOLD_FOR_NATIVE_SAFE_PAUSE.** Use the tip of the local
`codex/ai-form-v2-phase-c-20261121` branch containing this freeze. Record the
full commit SHA on both release artifacts. That commit has verified GitHub Main
`f5ca1edba37191dd54d441ef0057d2700bb3a91d` and original Phase C
`30f43d2276891ca4db33bcb6b258bda1718b0aaf` as ancestors. The only textual
merge conflict was the current-state handoff. Native's accepted Import V3
Create/Edit/Cancel/cold evidence and Core lease correlation changes are retained.
Native can release the hold at its next safe P0 pause. Native must first confirm
the active environment and disposition of in-flight/UNKNOWN work, keep original
operation IDs, and recheck Main before any integration. P0 completion in full
is unnecessary.

### Reconciled candidate verification

- 27 affected suites passed (762 tests), followed by an explicit Native
  SQLite 81→83 upgrade case. The migration suite also exercises 82→83,
  cold reopen and preservation of existing pending operations.
- A new network-none PostgreSQL fixture passed ordinary P2–P5 Save, original
  receipt recovery, separate collection readback, and local Documents reopen.
  These fixture results do not establish the installed Shared DEV guard state.
- TypeScript, UI guard, affected lint, both Backend builds and the independent
  iOS arm64 simulator Release build passed. The reconciled iOS build was
  build-only. No simulator or physical device installation was performed in
  this preparation.
- Local build fingerprints are reproducibility evidence for the frozen source
  and do not identify the eventual Shared DEV release image or signed device build.

| Local build artifact          | SHA-256                                                            |
| ----------------------------- | ------------------------------------------------------------------ |
| Main Backend bundle           | `8be0868f3ab52bb59f23ba2c292ada02560dec104a740925d921279914821767` |
| Capture Backend bundle        | `02ec587b6751ec0be6c8572a47930c5735160c0027a28a25b54cd8b4e4d28da7` |
| iOS simulator build JS bundle | `0fea210d4b65d6aba5bc10bc1e1fcd17849b3c5543406abdc72b38dc04f04cce` |

### Deployment preflight and steps

1. **Pin the baseline.** Record the current Shared DEV source/bundle, image,
   mounts, flags, rollback bundle and role/gate profile from an independent
   readback. Keep the active Native configuration, including the standing MCP
   and protected BETA08/BETA11 state. The repository describes prior snapshots.
   Use the actual current target for the release decision.
2. **Client schema.** Native Main is SQLite 81. Phase A adds
   `82/core_flight_journey` and Phase C adds
   `83/manual_form_local_documents`. The installs are additive and ordered.
   Verify the 82 certificate version column and Journey mirror, and the 83
   account/Trip/Item/digest key. Retain the existing database, session, queue
   and originals across an in-place build. Phase C has no server SQL.
3. **Server schema and guard.** Confirm installed P5 identity
   `20261117000100` on the actual target. Prepare the additive
   `20261121000100_manual_flight_journey.sql` and the separate sustained
   guard overlay as two independently recorded changes. Keep Journey
   capability off until the table, RLS/role privileges, both triggers, both
   reviewed guard postimages, and existing ordinary P2 capability are verified.
   For each installed guard below, collect the actual definition, MD5,
   owner/ACL and trigger metadata. Review its ordering against the installed
   guest-composite and member-access fences before accepting either preimage.
   The overlay requires an exact single anchor in each definition and the
   guest-composite fence before the write anchor. MD5 is an execution
   assertion, not a replacement for review. Drift, missing fences, a bypass,
   or ambiguous anchors hold the overlay for Core/Native without changing
   permissions. The local SQL fixture validates the base Journey schema and
   writer. It does not certify this deployed overlay.
4. **Software first, closed.** Compose the pinned candidate with
   `OTR_DEV_MANUAL_FLIGHT_JOURNEY_ENABLED` and
   `OTR_DEV_AI_FORM_PROVIDER_ENABLED` off. Verify health, ordinary Save and
   receipt reads, and one legacy collection without Journey negotiation.
   Preserve the existing runtime/authority configuration.
5. **Qualify and enable deliberately.** The Journey flag
   `OTR_DEV_MANUAL_FLIGHT_JOURNEY_ENABLED=1` extends only the existing
   eligible ordinary P2 manual capability. Check negotiated collection and
   authorized-version reads using `X-OTR-Core-Flight-Journey: 1`.
   `OTR_DEV_AI_FORM_PROVIDER_ENABLED=1` also requires the exact DEV
   Supabase origin `https://tuqigdxrvrerfewsxqgm.supabase.co`, existing
   server-side `OTR_DEV_DEEPSEEK_API_KEY` injection, and the existing
   sustained Core advisory permission/lifecycle reader. Check secret presence
   without printing or moving it. Qualify both PDF text decoding and
   image normalization in the deployed bundle/image. Native enables
   `EXPO_PUBLIC_OTR_AI_FORM_ENABLED=true` and the existing authorized P2
   `EXPO_PUBLIC_OTR_MANUAL_P2_FORMAL_ENABLED=true` on the real test build.
   The signed build needs the native PDFKit bridge for scanned PDF pages.

| Pinned file                                     | SHA-256                                                            |
| ----------------------------------------------- | ------------------------------------------------------------------ |
| `src/data/db/migrations/coreFlightJourney.ts`   | `8fac0607724219880a8ed37086e498e055cbbb91dde65c7035147e2ed651ad62` |
| `src/data/db/migrations/manualFormDocuments.ts` | `1a966904bf7615ffee4e4275e2c32aba69d34b307c6c89e91badf15a7abb54fa` |
| Journey canonical SQL                           | `d741dc5bd4e8fc66bcda040b64aba1ed7c443137e2ce63261d0301415c33fada` |
| Journey sustained guard overlay                 | `1b79ef6a49bf0dcd4b3760c3a01228b581782af893c5b01512397a6cba99920e` |

The two guard preimages are
`public.trip_core_guard_write()` and
`public.trip_core_finite_read_state_guard()`. For the approved overlay, map
their reviewed current MD5 values to `core_write_md5` and
`core_read_state_md5` respectively. Record the exact authoritative inputs
and independently verified postimages with Native's execution evidence.

### Rollback order and closure

- First close incoming AI requests by setting the Provider flag off. Preserve
  the current compatible App/Backend and ordinary Save during any in-flight
  request or UNKNOWN write. Read original receipts and independently verify
  original targets before deciding whether any normal retry is appropriate.
- Close new Journey writes only at the coordinated boundary using the Journey
  flag or the exact approved owning control. With the flag off, the compatible
  backend still has the Journey receipt reader and the server table, while
  fresh collection negotiation omits Journey data. Verify original receipt
  reads and retain a compatible read path wherever accepted Journeys must
  remain visible. Rollback to a pre-Journey binary is not a valid recovery for
  existing Journey operations.
- Keep the additive SQL, SQLite 82/83, accepted objects, local links,
  receipts and pending intents. Restore the recorded preceding software and
  configuration only if compatible with existing data and work. Any Core
  guard restoration needs reviewed exact postimage/preimage and preservation
  of independent BETA08/BETA11 changes. Do not reuse a historical snapshot
  as the rollback target.
- Independently confirm health, legacy collections, ordinary Save, original
  receipt readability, and the closure of the selected capability before
  calling a rollback complete.

### Minimum real acceptance matrix

Use dedicated synthetic Trips, an ordinary eligible editor, a second
ordinary account, and authorized public/synthetic material. Log the release
SHA/build, request ID, account/Trip, Item/operation IDs and last read revision.
Track provider dispatch counts by request without retaining private sources.

| Run                                  | Cover and accept                                                                                                                                                                                                                                                                                                                              |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P2, one Search and one multi-leg PDF | Click Search once and confirm role/date-qualified evidence and references. Confirm explicit Journey grouping, Save with the original per-leg and Journey receipts, and independently read back ordered Item IDs. Open the original PDF from both Items after cold restart.                                                                    |
| P3 text, P4 image, P5 scanned PDF    | Exercise one normal Create per family and at least one multi-object Create. Verify untouched fields, one grouped conflict, unsupported observations, and stable source links. Show one Edit on the same Item/revision and one Cancel with zero formal operations. Check P5 unknown type requires a choice.                                    |
| Permission and revision              | A normal editor succeeds. A foreign account and a separately authorized revoked member are denied before provider dispatch. An old Edit revision returns 409 without dispatch. Qualify MCP-independence in an isolated profile if turning it off conflicts with the standing Shared DEV release.                                              |
| Partial Save and recovery            | Introduce one approved local/transport failure, preserve successful siblings, retry the original failed intent, and recover a lost response by reading the same receipt. Prove SERVER_ACCEPTED and independent SERVER_VERIFIED for every submitted target, then sync and cold-reopen on the coordinated device with IDs and Documents intact. |

Shared DEV guard preimages/configuration, hosted Provider and actual device
journeys are release gates for Native. No Shared DEV calls, deployment or
physical device activity are part of this freeze.

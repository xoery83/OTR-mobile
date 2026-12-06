# Shared DEV AI Enablement Report

## Owner decision · 6 December 2026

Use the approved AI features continuously in Shared DEV for normal registered
users through their existing business permissions. The operator authorizes a
configuration change through the Admin Gateway. The resulting audited scope,
budget and integration settings own runtime availability. A customer call never
requires an operator to stay logged in. See [Product](../PRODUCT.md) and
[API contract](../API_CONTRACT.md#persistent-shared-dev-ai--owner-decision-6-december-2026).

## Shared DEV model settings and live checks · 6 December 2026

PR #297 removed standing Beta product quotas and dollar caps for both metering
lanes. The Sydney Writer uses Capture bundle `ee1efd0379114794a2319ae082c630aa062a0b707238f355742e07f9b4502f3a`.
PRs #326 and #328 changed the Flight request and its exact protected protocol.
PR #327 repaired the standing V3 validator. The database readback matched the
original scope revisions, permissions, function identities and metering.

| Entry | Model, mode and output limit | Prompt and output validation |
| --- | --- | --- |
| Find a flight search | DeepSeek Search, five results with content. No completion token setting. | Flight number and departure date with bounded context. Empty evidence ends the lookup before extraction. |
| Find a flight extraction | `deepseek-flash`, thinking disabled, 1,200 output tokens, JSON object. | `ENRICHMENT_EXTRACTION_SYSTEM_PROMPT` requires literal source IDs and quotes. The decoder requires `stop` and valid proposal JSON. The projector separately verifies requested-date coverage before offering fields. |
| P2–P5 Form Assist and Universal Import | Sydney V3 structured profile, `deepseek-flash`, thinking disabled, 4,096 output tokens, JSON object. | `universalV3StructuredInstruction` binds facts to explicit source evidence and the form type. The decoder preserves actual usage for a completed provider call even when output is truncated, absent or invalid. Only validated advice is published to the form. |
| Device receipt OCR | Apple Vision text recognition, revision 3. No remote model, prompt or completion tokens. | Accurate recognition with language correction. Receipt review validates the locally recognized fields before Save. |
| Local Capture assistance | Apple Foundation Models when supported. Literal flight extraction uses 512 response tokens. Semantic grouping uses the system setting under the existing deadline and output-byte bound. | Generated Swift types and a dynamic schema. Existing error states cover unavailability, context limits, decode problems, cancellation and timeouts. Device smoke evidence is separate. |
| Historical synchronous Form Assist and Flight interpretation | Their source retains non-thinking JSON requests at 8,192 and 2,048 output tokens respectively. Sydney's synchronous Form Assist enable opt-in is absent. | Existing field and source validators and recovery interfaces remain. Current ordinary Form Assist uses V3. |

| Real Shared DEV sample | Input / reasoning / output tokens | Completion and estimated cost |
| --- | --- | --- |
| NZ401 before the Flight fix | 4,986 / 1,200 / 1,200 | `length` with zero visible characters. App response was `MALFORMED_OUTPUT`. Extraction US$0.002935800. |
| NZ401 after the Flight fix | 4,961 / unreported / 341 | Reference only, zero suggested fields and no automatic changes because date coverage was insufficient. Search plus extraction US$0.002647500. |
| QF144 after the Flight fix | 5,819 / unreported / 680 | `stop`, valid JSON, eight suggestions, about 8.6 seconds from click to extraction terminal readback. Search plus extraction US$0.003311700. |
| NZ412 pasted booking text | 1,138 / unreported / 286 | `stop`, valid JSON, about 8.2 seconds from click to terminal readback. US$0.000421176. |
| Stay pasted booking text | 1,143 / unreported / 278 | Successful terminal completion, about 3.3 seconds from dispatch. US$0.000413076. |
| Rental pasted booking text | 1,142 / unreported / 296 | Successful terminal completion, about 4.1 seconds from dispatch. US$0.000434376. |
| QA919 Transport booking text | 1,150 / unreported / 294 | Successful terminal completion, about 3.2 seconds from dispatch and 7.3 seconds from click to result read. US$0.000434376. |
| QA919 Stay reservation image | 1,523 / unreported / 318 | `stop` and valid JSON, about 4.0 seconds from dispatch and 8.1 seconds to provider terminal. US$0.000537444. Eight P3 facts carried TEXT evidence for an IMAGE source. The projector rejected those citations and the manual draft remained unchanged. Explicit Check processing status recovered the original result with one billed provider call. |
| Historical Universal Import, five synthetic sources | 1,858 / unreported / 413 | One original provider call and five verified saves. US$0.000676680. Historical grant 5 and older build, so current mixed/PDF latency and output headroom require a fresh run. |

Both current P2 successes used an ordinary simulator account and the same
synthetic Trip. The normal app populated an editable form, saved on explicit
confirmation and reopened from Day after process replacement. QF144 item
`24e99d18-4bb0-451a-aa91-5755ea22bda4` and NZ412 item
`5c5b77ff-6345-4617-826f-5b3fbb2f798e` each had the original
`CREATE_SPARSE_FLIGHT` and `SET_AUTHORED_FLIGHT_DETAILS` receipts APPLIED.
The ordinary simulator also filled dates and times from text for the Stay and
Rental forms and saved each with a single APPLIED CREATE_ITEM receipt. Independent
DEV readback confirmed Stay `f0014489-4d65-4dce-ba8a-bce6f95e2294` and Rental
`baaf9b56-631f-4ae4-ae4d-56ad0c92e9df`. The Rental route took about eight
seconds from the first Sydney request to the result read. The recorded click
preceded the first server request by 50 seconds. Its cause is unverified.

PR #330 removes the separate Form Assist capability read before intake. That
read took 765 ms on the recorded Flight text sample and 597 ms on Rental.
Server authorization remains on both manifest and file intake. The same
change moves Add another below the active Stay, Rental or Transport form and
opens the shared booking import UI above the same draft. QA919 used the exact
Native source from `dd05dd6b`. Stay selected and attached a synthetic Photo.
Rental selected and attached a synthetic PDF through Files. In Transport, the
ordinary account submitted text once. The sheet closed and returned the same
editable draft with the name, departure location and both times filled. The
departure date was corrected manually and the destination remained empty.
Add another created an empty second draft and preserved the first. Independent
DEV readback confirmed Transport `480bf4a0-f5fc-4e5d-9801-f4ed931b28a8`,
revision 1, with original APPLIED CREATE_ITEM `8a48ab4c-ff26-4608-9fd8-a29e22237597`.
The live request sequence had no standalone capability request. An App process replacement reopened the saved Transport on 7 December.

The earlier unconfirmed Form Assist attempt was preserved. Photo and PDF picker
checks above cover local attachment intake. The live Stay photo exercised fail-closed evidence handling. See the 7 December result below for positive photo and PDF backfill. The output caps
are recorded as configured. The current simple P2 runs do not establish the
right cap for the full Universal mixed-document envelope.

## Booking image and PDF acceptance · 7 December 2026 NZDT

PR #330 merged as `f7bf9c6e`. Sydney verified the Capture bundle
`b7dd031ed356c73114a5f67be89196b435aac4809efdfcc0343737876b48ad27`
on Writer `bd89a3c41b2a`. The predecessor `fcfeea8ead7b` is retained.
The image request identifies each image, its digest and its pixel coordinate
space next to the source. The registered system prompt, output schema, and
coordinate and digest verification retain their original contracts.

- Stay photo used normal Photos in QA919 with an ordinary account. The
  Provider emitted eight IMAGE citations and valid JSON with `stop`. The
  original operation completed 8.5 seconds after Extract. A read-only status
  check returned to the same form with the hotel, address, dates and times.
  One Provider completion used 1,636 input and 768 output tokens for an
  estimated US$0.001148976. The original Create `ebc7a3f2-a962-43fc-a902-4ca3908805bb`
  independently returned APPLIED for item `24c8cc1e-22af-4035-9378-d3a4dc720476`.
- Selectable rental PDF used normal Files. The app returned to the form with
  the rental name, dates, times and return location. The pickup location was
  set manually. One Provider completion used 1,190 input and 302 output tokens
  for an estimated US$0.000455976 and completed 6.2 seconds after Extract.
  The original Create `2f2ac288-cbb0-4a21-b863-420c8774bb82` independently
  returned APPLIED for item `c913ec54-ebf0-4360-b2f4-f178d27271bf`.
- The two saved plans remained visible after replacing the app process and
  loading the same trip. Scanned-only PDF, complex Universal Import and
  physical Camera are pending.

## Historical rollout inventory

| Capability | Owning path and identity | Current DEV observation | Remaining integration |
| --- | --- | --- | --- |
| Universal Import, P1–P6 | V3 intake and interpretation. Normal authenticated Account, authorized Trip, existing Batch and source identity. | Ordinary account-metering mount is present. Integration config 16 has its kill switch off. The latest priced execution scope is inactive at revision 34. Existing retained batch reads work. No new real Provider acceptance is established. | Commit the standing configuration through its existing audited admin management path and verify ordinary live intake and recovery. |
| Form Assist, P2–P5 | Same V3 intake and price configuration under `FORM_ASSIST`. The immutable form binding includes family, form instance, draft digest and the authorized create or edit context. | The physical QA883 request reached the availability check and returned unavailable before charging. The missing active scope is a runtime precondition shared with Universal Import. | Verify real suggestions, field acceptance and ordinary Save on each family through the normal form. |
| Text, photo/image and PDF interpretation | Inputs to the existing Universal/Form Assist paths. Existing picker, custody and format support apply. Whole-PDF interpretation requires selectable text. Form Assist can explicitly prepare selected PDF pages as image input. | Existing original text and PDF can reopen through their independent storage paths. This does not establish fresh paid extraction for each input. | Run genuine input and review checks for text, photos, selectable-text PDF, and explicitly prepared PDF pages when supported. |
| Find a flight | `/v1/trips/:tripId/flight-enrichment` with its own registered provider profile and distinct metered Search and Extraction children. Normal signed-in Account and authorized Trip provide business identity. | Integration config 7 has its kill switch on and scope revision 6 is inactive and expired. Sydney has no metered lookup opt-in, hash pin or mount. The legacy mount binds a test Account and Trip. The installed SQL still uses per-account grant revisions. | Qualify the standing Host and both protected accounting stages. Supply current priced schedules and the pinned operational mount through the normal admin path. |
| On-device receipt OCR and Capture assistance | Existing receipt Vision, local dictation and on-device Capture Vision/Foundation Models. Device, OS/model availability and existing UI permissions apply. | These have no DEV provider scope to activate. Local device execution and existing manual fallback remain separate from cloud interpretation. | Include smoke checks only where the approved device supports the feature. Do not widen cloud custody or upload audio. |
| Historical or synchronous AI endpoints | Existing source/task readers and legacy endpoint compatibility. | Legacy synchronous endpoints can return provider unavailable and do not establish ordinary metered availability. | Preserve immutable historical receipt reads and classification. Route newly approved paths through their metered implementations. |

## Evidence and remaining protections

- V3 uses the existing `accountBilling` runtime section. Ordinary qualifying
  Accounts use the controlled revision-zero accounting branch and its
  Account/day and DEV/Provider controls. Keep explicit revoked grants, fresh
  Trip authorization and exact metering identity. Existing legacy holds keep
  their positive grant revisions and historical readers.
- Normal Native flight creation and edit now share the v1 metered lookup
  entry. Document Form Assist remains in its own V3 flow. Older clients retain
  their legacy endpoint contract.
- Universal/Form Assist share priced, inactive scope revision 34. Previously
  approved revision 35 expires on 11 December at 21:32 NZDT. The documented
  Host helper recovered and verified the same first-party operator on
  6 December. Its session authorizes the Admin Gateway transaction. Customer
  execution uses the stored configuration after the operator logs out.
- The Flight candidate uses the verified Account and Trip, checks current
  authorization at lookup and dispatch, and accounts for both paid stages.
  An explicit revoked grant still denies new work. Prior positive-revision
  holds keep their original accounting and recovery. The shared SQL constraint
  allows open-ended scopes only for the two existing DEV workloads.
- Preserve actual Provider credentials and prices, normal authorization,
  existing admission budgets and rate limits, idempotent dispatch, original
  UNKNOWN recovery and audited platform emergency stop. No Production
  changes or new AI abilities are included.

## Shared DEV release scope

The independent 6 December DEV read found that the Universal price at scope
revision 34 is current through 10 December 21:32 NZDT. Flight's linked model
and Search prices both expired on 29 October. A standing release therefore
requires new current schedules for both integrations. The existing peak rates
match the provider's published rates, USD 0.006 cached input, USD 0.30 uncached
input and USD 1.20 output per million tokens. Direct Search is USD 0.75 per
1,000 successful requests. [DeepSeek pricing](https://api-docs.deepseek.com/quick_start/pricing/)


1. Obtain a fresh host, database and admin preimage. Apply the standing expiry,
   Flight accounting, call-gateway grammar and digest-bound Flight admin SQL
   in one reviewed transaction. Scope approval remains separate from the
   runtime deployment. The SQL itself issues no user grants or paid calls.
2. Stage the reviewed Sydney Backend with the existing cost guard on, the
   ordinary Universal mount and the new pinned Flight mount. Use the registered
   Flight Provider in existing custody. Price both the direct Search API and
   Flash Extraction through the owning accounting gateway. Use the existing peak upper-bound accounting for model tokens and
   retain the approved request and cost budgets. [DeepSeek pricing](https://api-docs.deepseek.com/quick_start/pricing/)
3. Use the same verified R22 operator through the existing Admin Gateway.
   Bind only the fresh command digests and revisions for the two integrations.
   Publish Universal's new standing scope. Publish Flight's current pricing,
   standing scope and release of its integration emergency stop. Flight also
   requires the existing DEV-only runtime control, which is currently off at
   environment revision 22. The live inventory contains only these two DEV
   integrations. Use the existing audited runtime command and leave the
   environment emergency stop independently available. Verify all settings,
   scopes and prices against independent database readback.
   Revoke the operator execution grants and restore the Gateway login state.
   Keep the committed scopes active. Preserve the platform emergency stop.
4. Verify both flows through ordinary App accounts, plus the original
   retention, revoke, budget, retry and restart checks below. Recover
   retained UNKNOWN attempts using their original identities.

## Protected admin preimage

The same actor's CONFIG_ADMIN revision 13 and SECURITY_ADMIN revision 45
are both revoked. The Admin Gateway remains NOLOGIN with connection limit
1 and zero sessions. The issued-grant trigger restricts changes to an
existing non-null scope. The current exception is specific to renewal of
the original Universal SECURITY scope. It does not cover changing the
revoked CONFIG scope or temporarily binding the Flight release scope.
Candidate SQL that admits a digest at the gateway therefore cannot, by
itself, issue those release grants. The protected execution plan needs
exact issuer transitions using the existing postgres identity and the
same Actor. Restore the original issuer guard and NOLOGIN after the
bounded execution and leave customer eligibility in the persisted scopes.

Four exact rebind transactions passed in isolated PostgreSQL using the
captured issuer definition. Each transaction compares the old permission,
actor, environment, revoked revision and scope, checks NOLOGIN and zero
sessions, and allows only the reviewed replacement scope. It restores
the original issuer definition before commit, and leaves the grant
revoked. Tests reject a tampered scope, active Gateway login and replay
of the same rebind. This operation carries no customer grant, live Gateway
connection or Provider request. The review manifest checksum is
`74195d09928a9560036f373069a32cd3c8d813a9e17e821596aade892f0c4dac`.

Sydney has the existing DeepSeek credential. The read-only preflight
found no Flight config or private store on either the active Sydney
container or the retired Writer. Shared DEV has one retained CLAIMED
Flight request and zero Flight child calls, holds or metering events.
Keep that request unchanged. The Flight mount can use a new, independently
pinned dedicated store and the unchanged workload PG pin already held by
Universal account billing. The live Shared DEV lease check found the
shared workload login permits one connection. Both adapters now use one bounded
queue for the same pinned PG config. Standing Flight sets metering on
within the SQL transaction and revalidates before non-settlement work
after waiting for that lease.

The pinned Sydney deployment image also loaded the standing Flight runtime
twice in a disposable container as the Backend UID. The test used synthetic
configuration, no network and no live mounts. The actual loader rejected a
different store inode, a different config digest and disabled metering, and
left only the identity marker after both loads. This verifies the Linux
startup guard against synthetic storage. The real private mount and Shared
DEV Provider admission remain pending.

The six-family device pass and the AI candidate are separate evidence.
After aligning this candidate to Main including #299, 272 targeted tests,
scoped lint and typecheck passed. The live platform state has not changed.

The Linux Writer's existing `AI_COST_GUARD_ENABLED` value reads false.
Both approved standing scopes are inactive. The staged release inputs now
explicitly set the cost guard to true before starting the candidate with the
new Flight mount. Preserve all unrelated environment entries and retained
mounts. Two independent Writer inspections agreed on the mount digest when
ordered by destination. The raw Docker order varied between inspections.

The scoped Admin Gateway runner now verifies the sealed approval, command
digest, phase and exact DEV operator before sending one command. It claims
the original request durably before SQL dispatch and requires a separate
readback after acknowledgement. All seven forward and four emergency
command selectors passed offline qualification. The bundled runner also
imported in the pinned Linux image with networking off and rejected the
unprivileged identity before any credential read.

A fresh scoped DEV read confirmed the existing administrator Gateway is
NOLOGIN with zero sessions and zero active DEV admin grants. Four exact
revoked rebind, open, close and independent readback phases passed in
isolated PostgreSQL. Each phase rejected stale time, another active DEV
grant and role drift. Closing restored the original role expiry and verified
the exact revoked grant revision. The phase windows only constrain the
protected operator. The resulting customer feature scope can remain active
after the operator logs out.

The four owning schema inputs also passed as one transaction against the
captured functions in isolation. The five changed functions retained their
original identities, owners, ACLs and runtime settings. The exact inverse
restored the original routines and constraint in the isolated fixture. It
refused to run after an open-ended scope or a protected command audit existed.
The linked Shared DEV read confirmed that the five current definitions
and the finite-expiry constraint match the exact forward preimage. The
forward transaction checks those same definitions again before writing.
The Sydney switch holds the existing exclusive Writer lock with both
containers stopped until the independent schema readback is acknowledged.
A missing, partial or invalid acknowledgement aborts the switch and
restores the retained Writer. A transport interruption after a possible
SQL commit requires read-only reconciliation of the original attempt.
The schema and switch review index SHA-256 is
`92c521a250e7a1b062b1c8f8f014910f1e6ce927d47f29d1de661abba7d4a8f9`.
Shared DEV execution still requires the sealed current approval.

The cutover operator now records one durable schema submission before
dispatch. It independently checks the live database before and after
draining Sydney. If the SQL transport loses its acknowledgement, a matching
postimage permits the same cutover to proceed. An unverified postimage
keeps the original attempt for read-only reconciliation and sends no
start acknowledgement. Five isolated orchestration tests passed, including
a lost acknowledgement and schema drift during the drain. The operator's
read-only mode confirmed `exact_schema_preimage=true` and
`exact_schema_postimage=false` on linked Shared DEV. The consolidated schema,
Writer and configuration review index SHA-256 is
`55b56c9a415f6cc425bfafc2fb23515d17d2cb09e63e0fb29b2ebfbf858f1961`.

## Current Sydney Writer reconciliation

The 6 December read-only comparison found a healthy active Sydney Writer with
the deployed invitation fix from Main #312. Its container identity, runtime
config, host config, bind list and Capture asset differ from the earlier
reviewed Flight switch pins. The image, canonical Universal mount and Writer
lock still match. Invitation preview is enabled. The Flight configuration and
custody mounts are absent.

The existing standing AI branch now includes Main through #321. A fresh Capture
build from the combined source passed the legacy invitation page, short route,
AASA and same-origin preview checks. It also rejected the cross-origin preview.
The focused Native, Flight, startup and invitation suite passed 155 tests, and
the two isolated accounting tests and one invitation SQL test also passed.
TypeScript and UI guard passed. The review build SHA-256 was
`fd8f9241295e0211341a7dde58fd5e8c6fd4416fa59055fcd9cebd451a7cc10a`.

Retain the active invitation configuration and mounts when refreshing the
sealed release evidence. The earlier switch packet targets a predecessor
container. Review and seal the current Capture bundle, host preimage, exact
admin envelopes and rollback before the approved normal operator opens scope.
This check made zero hosted writes and zero paid calls.

The refreshed review index SHA-256 is
`8dbb9e97769c90b08a729c7f2e5a9680c485d796fa772cd4db26710642eebbad`.
It pins the current Sydney preimage, the combined Capture build and the
existing rollback. Five isolated Writer switch tests and five schema
reconciliation and rollback tests passed. The exact Capture build also
passed the legacy and short invitation routes and AASA checks now required
after a switch. A read-only check against linked Shared DEV reported
`exact_schema_preimage=true` and `exact_schema_postimage=false`. The
current release and metered scope remain pending protected operator review.

## Sydney standby staging

The existing Same Actor session was renewed and independently verified at
19:56 NZDT. Linked Shared DEV still matched the exact revoked grant and
closed Gateway preimage. The Flight runtime configuration is staged in
Sydney with SHA-256
`a368c95033fc730dd6535d38e1c1fe9d113697e7d35f91cad733238dbdad1370`.
The current Capture candidate is staged stopped as `19a8f1fb3e01…`.
The original Writer remains live. No schema or scope change was sent.

The retained Host holds the pinned operator bundle, command list and
scope in existing private custody. The current review-only operator
selection manifest SHA-256 is
`b8d1505aa48f3c27554bf2751d06288b21aa088124f6bff2c4b32a0ad8399ce5`.
Independent review found the proposed Flight emergency authority expires
before the Universal phase completes. Arm usable exact recovery for both
workloads after the forward phases before opening either paid scope.

## Independent Universal activation and Flight migration

The combined schema attempt did not commit. The original Writer was restored
and independent readback matched the original preimage. The managed
`postgres` issuer could not replace three Flight routines owned by the meter
writer. Form Assist was released independently. The narrower expiry-only
transaction and restarted Sydney Writer verified under index
`ece24cd26f4a1df9a81bb039c404e4c7189dec230971605934a7d4de74fba177`.

Universal price and standing scope revision 35 have exact accepted audits.
The scope is active and open-ended. The Admin Gateway was independently
verified closed. A regular registered account created synthetic Trip
`88b7b675-0496-40ed-9669-196709c7fa7b` and submitted a new Flight Form Assist
draft. Its first original call had one admission, one start and one
completion. The old App required one read-only status check to show the
result. QA913 on the same registered account then cold-opened the Trip after
the Backend restart and automatically displayed the populated editable
Flight form for a separate new draft. Save required explicit confirmation.

The Flight-only migration subsequently passed independent preimage and
postimage checks, and the same Sydney Writer restarted healthy. The
migration used only the existing PostgreSQL meter-writer membership
INHERIT option inside the transaction. Its original value was restored
before commit. Routine identity, owner, ACL and SECURITY DEFINER settings
were verified. The bounded Flight admin CHECK keeps both Universal
alternatives. The retained historical Flight request was preserved. See
[protected database migration procedure](../ops/DEV_BACKEND_RUNBOOK.md).

## Acceptance and persistence

Status: **Shared DEV standing enablement in progress**. The Native and Host
candidate passed focused tests. Isolated PostgreSQL checks used the captured
Flight routines and verified both metered stages, Account/Trip checks,
emergency stop, the bounded admin digest checks, and ordinary Universal
reserve/replay under an open-ended scope. There is no hosted standing
activation or new paid Provider evidence yet.

Use ordinary Resend-registered Accounts across independently authorized Trips,
including a new Trip and new Draft. For each capability verify the normal App
entry, actual metered Provider attempt, structured result and appropriate review
and Save. Verify replay against the same original attempt and charge and the
negative unauthorized role or object cases. Check App and Mac restart, Backend
restart, administrator logout, ordinary account relogin and a normal Shared DEV
deployment using the committed settings. Use existing inspections of active
scopes, receipts and usage. Keep TestFlight release governed by its existing gate.

The isolated Flight SQL fixture recovered the exact retained UNKNOWN with
admission closed and preserved its two original calls. The current Flight HTTP
boundary checks admission before reading the request journal. The route test
verified that closure returns 503 without reaching the journal and that after
reopening, submitting the exact original request returns the retained terminal
result with one provider attempt and one usage settlement in total. The test
uses a synthetic provider. Native memory of an advisory request ends with its
editor session. Native cold recovery of a historical request remains open.
A closed-scope operational check must use the original receipt or a read-only
lookup that never creates a request.

An independent Shared DEV read pinned the one existing Flight request to
fingerprint `6d17284285a8050332fab70f5aedbb47697298f4eedaf5035e66c76171fcb86b`.
It remains CLAIMED with zero children, holds and usage events. The original
P3 operation `48809933-de87-49a7-bfec-839f27638eed` still has no receipt in its
exact test Trip. Both checks were read-only and preserve the originals.

# Shared DEV target rollout preflight — 13 December 2026

The public Caddy Issuer matcher does not expose `/healthz`. It returns a local
503 fallback for that path. The trusted loopback request to the same live
Issuer, with the ingress CA and canonical Host, returned 204. Public
discovery remains part of the perimeter checks. No health check was weakened.

The actual Shared DEV Metadata snapshot with definition MD5
`10416fb3c367b19dd14153f86b924aab` restricts both snapshot modes to the owner.
The #615 candidate therefore stays closed. Its successor uses the existing
private Metadata role and a standalone member read. The transaction patch
updates only that function and preserves its signature, owner and grants.
It leaves non-null operation reads, the writer, Consent and original
receipts on their existing paths. The ordinary read denies removed accounts,
unrelated accounts, deleted Trips and nullable creator mismatches.

The patch rehearsed in a disposable database using the exact live preimage
and synthetic accounts. Authorized owner and member returned the expected
revision. Unrelated, removed, ownerless unrelated and deleted Trip requests
were rejected. Member use of the operation-scoped snapshot was denied. The
resulting definition MD5 was `63083d1b9df722e2433bcc7156f628e8`. Rollback
restored the exact live definition. Applying this change to Shared DEV
requires separate protected SQL approval before candidate rollout.

# Shared DEV runtime completeness — 13 December 2026

| Evidence | Result |
| --- | --- |
| 59 tools / 103 frozen capabilities / 42 owning HTTP method-and-path pairs | Discovery verifies exact capability IDs and schemas. Registry-to-manifest and route review covered existing handlers. P1–P6 use Core, Expenses and Settlement reads use Ledger, and Trip details use Metadata V2. Settlement remains read-only. |
| Trip detail, update and original receipt | Shared DEV used the metadata role for lifecycle but did not mount its V2 port. Assembly now passes the existing port. Managed writes use the same transaction for Grant, Consent, CAS and the original receipt. The target role already has connection limit 1, no inherited or bypass-RLS privilege, issuer schema usage and both grant/consent locks. The candidate retains the existing owner bound for MCP Metadata reads. |
| Frozen availability gaps | Currency commit is implemented in the ordinary App. Its MCP route remains closed because it lacks the candidate writer transaction. The candidate now reports that status explicitly. General Ledger history and original operation still have excluded owning schema branches, separate from Expense history/receipt coverage. |
| 403, 503, invalid parameters and UNKNOWN | Actual owning error is preserved, including when a proxy error body is empty or non-JSON. Unavailable reads may retry. Writes with uncertain dispatch must use the original operation and receipt. A third-party Connector may still assign its own outer error label. |
| Dot first-pass P4/P6/Expense internal errors | Three Shared DEV rounds gave nine successful reads. The exact failing request trace was unavailable and no root cause is established. The candidate passes a seven-way nonempty synthetic MCP Handler and Backend route test and records only a bounded failure stage. No pool, serialization or retry policy change. |
| Nelson access | Shared DEV readback found one Nelson Tour with V3 metadata, an original create receipt and a linked creator-owner. It found no Trip named Nelson Hiking. The local Web environment points to a different Supabase origin. The deployed Web record's exact Trip ID, Account and membership were not independently confirmed. Preserve the recorded 403. If a transfer is needed, use an owner-approved export, explicit identity mapping and a dry-run before any import. |
| Install and rollback | Package the rebuilt index and Shared DEV assembly together. Use the existing controlled rollout and prior image/config rollback. No live changes were made. After approval, prove synthetic owner detail/update/original receipt, cross-account rejection, representative concurrent reads, an App foreground readback and normal OAuth/Revoke. |

# V4 update — 4 November 2026

S2 owning sparse Stay/Room port delivered at main4c8d0fd9; original Core gap is
resolved. Default-closed Adapter cc9997fc passes103 affected MCP +21 owning tests
and independent NO_BLOCKER, including complete REMOVE room set and parent proofs,
omission/null/NO_CHANGE/Source provenance/CAS/original Receipt. Clean latest-main
candidate59tests PASS; final independent NO_BLOCKER; source98470d01/packetd3f6864f submitted Root1. No public
capability activated, Hosted/Consumer/Native NOT_RUN for S2.

ChatGPT existing OTR settings read-only observation PASS; visible connection
requires authentication update. No reconnect or temporary authority attempted.
Root2 current Hosted qualification requested, S1 fresh discovery/Preview/Apply
still unqualified. No new owning interface or product decision established.
MCP-C02 IN_PROGRESS. Historical blocked statements below are superseded only for
Core Source delivery and current read-only browser-page readiness.

# Latest a2f8 delivery — 3 November 2026

C02 minimum guarded loader repair is deployed and independently verified; source
2b71f8c5, MCP review4877dd1a/16testsPASS. Actual finite EMPTY window was enabled and
early CLOSED, default0c723/68aa/eb99 healthy, Issuer denyall/Console restored/timers
disarmed. Own normalQA Session+logout/refresh rejection PASS; selected835 Grant
independently absent. No shared resource remains.

Consumer NOT_RUN: CUA automatic security-review service timed out twice on readonly
page observation, before reconnect/OTP/Consent/refresh/task. Not a safety rejection,
not ChatGPT refresh or Backend/Auth failure. No new P3 Preview/Apply/Operation/
Revision/readback/Native. A2F_E2E_ACCEPTANCE.json is the current scoped evidence.
Previous679c OAuth PASS and generic refresh failure remain historical, not repaired
or disproved by this window. MCP-C02 stays IN_PROGRESS.

A — MCP integration defects: missing C02 loader and omitted existing tool logger
name repaired; no new application defect established by CUA unavailability.
B — supported P3 Adapter/software ready; actual Consumer discovery and Save still
unqualified. C — no new Owning Interface gap; existing sparse-room S2 dependency
retained. D — no new product decision required. Check browser observation works
before a separately authorized unused window; no current access or Save approval.

# 679c Consumer discovery result — 3 November 2026

Normal ChatGPT QA OAuth/Consent PASS; P3 Consumer discovery/Preview BLOCKED.
Existing app remains old Notes7R1W catalog; refresh still failed after normal
reconnect, original task ended无法加载此回复. No canonical Apply or new business
Operation. Grant204+independent absence, ownSession refresh revoked, and Root
Console/Issuer/Host/timer closure completed; no protected window active.
MCP-owned task-before-catalog sequencing corrected; local actual SDK C02 catalog
8R2W/P3-only/zero business calls PASS. Hosted refresh root cause is not yet proven
or a new Owning permission gap. Route-only logs are insufficient; preserve raw
MCP_QA_REQUEST/correlation before deleting runtime. See c02/s1/
CONSUMER_DISCOVERY_RECOVERY.md and access-preflight/RENEWAL_CONSUMER_ACCEPTANCE_20261103.json.
Independent P4 manual endpoint source56256e6f remains LOCAL_PASS only; sparse
room S2 still waits Core. MCP-C02 IN_PROGRESS; no new product decision or capability.

# C02 independent slices — 3 November 2026

S1: supported P3 Fresh Consumer Create/safe Edit, LOCAL preconditions retained.
MCP now owns software/loader/window/close packet preparation; Root only performs
precise protected resource writes and closure verification. New runtime composition
reuses Auth public verifier/binding/Consent ports; Auth confirmed local engineering
boundary, not new authority. Protected qualification and actual Owner Gate pending.

S2: Core Writer ACKed no sparse Stay/room interface. Exact request is
c02/s2/CORE_INTERFACE_REQUEST.md. No room guard removed, no Notes substitute.
Only blocker: owning sparse-preservation command under existing Authority/CAS/Receipt.

S3: simple manual TEXT_ONLY Place adapter is now LOCAL_CORE_RECEIPT_READBACK_PASS;
previous blanket Place-unimplemented statements below are historical for this
narrow path. Source/qualified/hidden/structured places remain blocked. Full group
manual provenance reassertion is explicit; unrelated fields/children preserved.
No S1 field-tool activation implied. c02/s3/ACCEPTANCE.md has exact evidence.

# MCP-C02 P3 — 3 November 2026 local preparation

A — MCP room Create gap fixed locally: typed `item.rooms[]`, stable unique room
UUIDs, nullable unknowns, strict family/count bounds, material review and mandatory
independent room readback. Name/place limits align to approved Core500. P3_STAY_QA
is a new default-unselected local profile, not an activation authority.

B — P3 Create and text/schedule edits are prepared for a fresh consumer; Hosted
Create/Edit, independent Supabase persistence and Native remain NOT_RUN. Consumed751
cannot activate this slice. Original277 and its Item remain untouched.

C — Root directly confirmed no sparse P3 Stay/room edit exists: SET_STAY_DETAILS
requires a full rooms collection, replaces rows, and rewrites every submitted
field_state even for unchanged values. Required minimal owning contract: exact
actor/Trip/Item/room IDs + revision/operation, changed leaves only, omission is not
clear, unchanged rows/evidence/protected/origin/changed_revision preserved, normal
Core receipt/recovery. Current guard remains closed. Manual/qualified Place edit
also needs safe MCP adaptation; commercial Booking/guests, Document/Source and
Expense/link are separate domains, not P3 columns. No domain was reimplemented.

D — No new product decision requested. Full-field C02 is not COMPLETE from the
supported subset or prior Notes PASS. See c02/P3_FIELD_COVERAGE.md and
c02/LEDGER_INTERFACE_READINESS.md for precise limits.

# Current Notes slice —751 PASS_CLOSED, 2 November 2026

ChatGPT actual one277 APPLY/APPLIED, same Item rev2→3, consumer readback and
independent Supabase receipt/Notes/root/11children preservation PASS. Claude e389
remains scoped PASS. FullDetails canEdit now uses existing coreCanManage object
eligibility and was actually true in current consumerBase. Consent/tool/CAS/
confirmation remain separate. No new Auth/Core Owning interface was needed.
Earlier canEdit=false and NOT_SUBMITTED/NOT_RUN statements below are historical.

A: no unresolved blocking MCP implementation defect in this Notes slice; retained
pre-ready input/OTP execution failures were corrected without widening authority.
B: existing domain adapters remain local/default-closed, not implicitly activated.
C: true future private AKA, Item–Expense relationship and Source/document contracts
remain as listed below. They do not block this completed Notes contract.
D: no new product decision required for Notes. Native independent Pull/SQLite/UI
handoff returned NOT_RUN (no verified normal QA device session) and is not a
missing MCP/Core interface diagnosis.

# Previous Slice1 integration result — e389

Claude Notes Consumer Edit now PASS: actual one APPLY/APPLIED/rev2, consumer
same-ID readback and independent Supabase receipt/Notes/root/11children preservation.
The previous missing-clientId/serialization blockage below is historical and
resolved for this slice. No new Core/Auth permission or mutation interface was
needed; historical f107/9b recovery remains separate. ChatGPT Notes NOT_RUN.
Cleanup is fully CLOSED with shared resources released; E389_CONSUMER_ACCEPTANCE.json and
FRESH_CLAUDE_READBACK.json hold the actual evidence under slice1/.

Remaining precise metadata discrepancy: read projection capabilities.canEdit=false
before and after a formally authorized Core Edit. Do not use this projection to
bypass Core or infer broader authority. Reconcile the existing owning permission
projection before promising capability-discovery accuracy; no new scope requested.

# Phase4B consolidated interface register

1 November 2026. Local scope closed before a single Owner-scheduled handoff.
No request to interrupt Photo or another Owner. Paths below are repository-relative.
Tool availability, actual object authorization and consumer acceptance are separate.

## A — MCP itself unfinished

Nov2 focused7cb5 consumer trace now identifies an MCP-owned transport defect:
Core collection and Item returned200, then Auth POSTCHECK correctly rejected an
expired grant. MCP converted the Backend401 to HTTP200 tool AUTH_REQUIRED, which
did not invoke the installed SDK's normal refresh callback. This is not a missing
Read permission or a reason to widen TTL/scopes/ACL. The narrow source repair
converts only single JSON-RPC calls in the five-read registry to401; batches and
write/Preview/UNKNOWN retain their existing status/results to prevent POST replay.
Local4suites72/types/lint/build and independent scoped NO_BLOCKER pass; SDK45ff3aee
has51 pinned inputs, only server.ts changed (50 preserved), compiled discovery/
read401 smoke passes. Repair deployed in runtime416/SDK45ff; real Claude
Item/EditBase and freshPreview now PASS in acd60/78c. Current Notes Apply was
not run: confirmation wire V1 missedclientId, repairedV2 actualCAS verified too
late for normalclose. This is an integration serialization defect already fixed
and regression-verified, not a new Owning permission or Core API gap.
See slice1/FOCUSED_RECOVERY_DIAGNOSIS.json and READ_AUTH_SDK_CANDIDATE.json.

The Guide Notes↔description repair is already deployed in unchanged SDK3b5 and
was actually consumed without clarification during80dd. Historical f107/9b remain
UNKNOWN independently; 1d6 is still NOT_SUBMITTED (freshPreviewPASS/Apply0). No new Tool or
owning permission request is needed for this protocol repair.

No known implementation blocker remains in the approved local slice after final
checks/review. Live integration/default-off activation is not counted as local PASS.
The third blank-context Guide2 task passed. No new blocking MCP code/schema/guide
defect was observed. One address-without-place review warning was self-corrected
by the model; classify as nonblocking Model Reasoning/valid Schema feedback, not
an owning capability gap. The model's tentative future link wording is not proof
that an empty Item list establishes absence; require the C relationship reader.
These usability cautions stay visible in actual consumer acceptance.

## B — Existing Backend reused; MCP adapters implemented

| User task / existing interface                                   | Completed MCP request → response                                                                                                                                                       | Permission / required validation                                                                                                                                                                                   | Nelson impact                                                                       |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------- |
| Read/edit full legal Item; authorized Core collection + Item DTO | `read.ts` full edit-base `{trip_id,item_id}` → verified manifest/record + normal Item; `preservation.ts` and field adapters → exact Core command/receipt                               | Same actor/Trip, manifest hashes, matching revision, Backend redaction; raw Source tests + six-family minimal patches                                                                                              | Use every legal field; block lossy owning writes instead of degrading Notes         |
| Maintain Trip; Metadata V2/V3 HTTP                               | `domainAdapter.ts`, registry: read `{trip_id,operation_id,format_version}`; update exact owning before/after/CAS → real revisioned receipt/status                                      | Verified actor-bound port, explicit scope/enablement, current metadata binding, trusted digest confirmation; real HTTP boundary/replay/discovery/expiry tests                                                      | Name/destination/date maintenance ready locally                                     |
| Add unlinked traveler; existing Person Create HTTP/receipt       | Exact `personCloudCreateSchema` → Person ID + participation revision; original-operation GET                                                                                           | Original lawful Trip-create operation, manage permission, trusted confirmation; real boundary/lost-response/no duplicate tests                                                                                     | Add Traveler ready when original authority is legally available; no account connect |
| Read Trip names/participation; Ledger Bootstrap protocol2        | `list_trip_people` `{trip_id}` → scoped complete roster/local fingerprint, numeric revision null                                                                                       | Bootstrap actor ACL + explicit PEOPLE_READ grant; verified server participation vector; reject foreign/tampered/incomplete reads; private/financial projection stripped                                            | Names/matching/participation can proceed without inventing private AKA              |
| Expense read/create/edit; existing typed Ledger HTTP             | `list_expenses`; high-level create `{trip_id,request_id,expense}` / update `{trip_id,request_id,expense_id,base_expense,patch,audit_reason}` → owning typed envelope/validated receipt | Explicit scopes/Backend ACL/payer/split/minor-unit validation/current canonical revision/trusted confirmation; tests create/update/scope/response loss. Trusted recovery binding mandatory, otherwise tools absent | MCP adapter debt resolved; actual activation/recovery port is C below               |

All B adapters remain opt-in/default-off; synthetic boundary tests are not shared
DEV, consumer, financial or iOS acceptance. No new permission follows from this table.

## C — Exact owning capability / integration gaps

| Gap / user task                                       | Current code and completed MCP consumer                                                                                                                         | Expected owning request / response                                                                                                                              | Permission / necessary test                                                                                                      | Nelson impact                                                                                                 |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Lossless Core patch                                   | Existing SET_ITEM_PLACE, SET_STAY_DETAILS, SET_TRANSPORT_DETAILS, SET_ACTIVITY_DETAILS and schedule/flight setters; full legal base and fail-closed guard ready | Exact actor/Trip/target/revision/opID + only changed fields → receipt/current revision; unspecified values, field_state, evidence and protected flags unchanged | Core owns admission; Source fixtures + hidden address/temporal/room/endpoint/entry proof. No MCP RLS/SQL workaround              | Source-backed field completion blocked only on affected paths; text/participation/safe partial edits continue |
| P5 check-in Apply                                     | Existing operational-fact schema/adapter; MANUAL protected allowlist gap and historical UNKNOWN retained                                                        | Qualify existing command/table/receipt under lawful Source/Core policy                                                                                          | Sole protected Writer; original operation status before any retry                                                                | Water-taxi check-in remains pending; never move clock into Notes                                              |
| Private AKA/Profile                                   | Existing basic Trip roster now adapted; `aliasIntent`, explicit/correctable Person choice fixtures ready                                                        | Scoped legal aliases + exact Person/alias ID/revision/action/provenance → immutable receipt                                                                     | Auth owns TRIP vs GLOBAL_SELF ACL, revocation and evidence; same-name/cross-account/correction tests                             | Suggest identity; cannot persist private AKA or infer Account identity                                        |
| Existing-Trip Add Traveler authority discovery        | Person Create requires original `tripCreateOperationId`; discovery summaries expose Trip identity/dates, not a legal replacement token                          | Owning lawful selector/binding for original creation authority, or approved existing-Trip create port → authoritative receipt                                   | Auth/Trip Owner validates role/Trip; adopted/native-existing Trip + foreign denial                                               | Adapter exists; do not guess operation ID for an arbitrary existing Trip                                      |
| Expense immutable status / durable first-send binding | Typed Create/Edit/read exist and adapters are done; no qualified pure HTTP operation reader connected                                                           | Exact actor/Trip/command/idempotency/intent → verified receipt or durable FIRST_SEND_RESERVED/UNKNOWN                                                           | Ledger/host owning journal; response loss + process restart + no extra dispatch. Absence/not-visible never proves no commit      | Default-off until owning recovery binding; no blind replay of UNKNOWN                                         |
| Expense–Item links                                    | LINK/UNLINK declared but owning manual execution rejects capability; MCP link plan/report ready                                                                 | Exact Trip/Expense/Item IDs/revisions/opID → separate association receipt/status; authorized complete link reader                                               | Core/Ledger validates both objects and absence/visibility proof; link failure after object success, foreign denial, replay tests | Object success retained, relation BLOCKED; zero visible links never proves missing link                       |
| Source/Document originals and association             | Reuse Universal Source/Interpretation/Admission; MCP source inventory/claim locators ready                                                                      | Authorized Source/custody/task read + admitted target association → receipt/legal readback                                                                      | Import owns Storage/Source ACL/admission; unreadable/foreign/source-injection tests                                              | Chat attachments remain candidate evidence, not admitted permanent documents                                  |
| Host/Auth/consumer activation                         | Existing finite closed QA; opt-in identity/scope/expiry/confirmation binding ready                                                                              | Formal consent-scoped domain bindings/revocation + published reviewed server                                                                                    | Auth/host serial window; cross-account/expiry/revocation; actual ChatGPT/Claude fresh-chat calls                                 | Phase4B consumer NOT_TESTED; no scope expansion here                                                          |
| Native results                                        | Existing P3 downstream historical PASS; same-ID/revision obligations ready                                                                                      | Existing downstream/repositories observe saved Item/People/Expense/link                                                                                         | Native coordinated device acceptance only after legal integration                                                                | Expanded iOS NOT_TESTED; no direct SQLite change                                                              |

## D — Product choices

No emergency product decision blocks this local slice. Refund semantics, ambiguous
names, uncertain family and unaccepted booking changes remain focused user choices,
not new policy. Archive/delete/settlement/invitation/account linking are outside
this authorization; they were not added as implied future capabilities.

A single package can now be handed to Auth, Core, Ledger, Import and Native after
Owner schedules the integration window. This register requests no deployment,
SQL/RLS/GRANT, OAuth scope or historical-operation replay.

Expense recovery must return the persisted original actor/client/resource/Trip/
command/request-digest binding with either receipt or first-send reservation.
The adapter compares it to the pinned request; a same-ID different-intent or
foreign binding remains UNKNOWN and never causes a new POST. A host must not
echo a new caller digest over a previously stored receipt.

OAuth provider request scopes and signed OTR business permissions are separate.
Domain discovery/challenges reuse the server-approved provider read/write policy;
requiredScopes only filter actual signed business grants. Provider read-only policy
omits domain writes. No OIDC claim alone grants an OTR domain permission.

Final local qualification is frozen: `PHASE4B_LOCAL_FROZEN / CONSUMER_AND_HOSTED_PENDING`.
B adapters are ready for explicit formal activation and their real backend/consumer
validation; no scope or capability is enabled here. C remains the exact owning
interface table above. D has no new unresolved product decision. The ordered next
request is Slice1 only when Owner opens a shared window; see
[sequence](phase4b/INTEGRATION_SEQUENCE.md) and [final receipt](phase4b/FREEZE_RECEIPT.md).

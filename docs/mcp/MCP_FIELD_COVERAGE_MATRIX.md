# P1–P6 field maintenance — Phase4 local candidate

## Unified OAuth candidate evidence — 12 December 2026 NZDT

The exact candidate runtime at `2bddbcfcf0c0b748940049aaf01583d6062107c7` used two HTTPS processes, isolated PostgreSQL, official GoTrue Email OTP and the existing canonical Core writer. The synthetic Owner had no seeded per-account admission policy. Each of the six family cases used the frozen Create and Update Capability IDs and the original Core receipt.

| Capability IDs | Representative values read back after Create and Notes Edit |
| --- | --- |
| `otr.p1.create`, `otr.p1.update` | Place, address, authored local time and Notes. |
| `otr.p2.create`, `otr.p2.update` | Sparse flight number and Notes. A separate authorized edit added both airport codes, retained Notes and kept the same flight sparse. |
| `otr.p3.create`, `otr.p3.update` | Property, permitted check-in and check-out times, room category, quantity and capacity, and Notes. The next MCP read also reflected an ordinary App API edit on the same Item. |
| `otr.p4.create`, `otr.p4.update` | Supplier, reserved category, actual vehicle, plate, pick-up and return labels, addresses and times, and Notes. |
| `otr.p5.create`, `otr.p5.update` | Both endpoints, service number, operator, departure and arrival times, check-in time and place, and Notes. |
| `otr.p6.create`, `otr.p6.update` | Session, admission note, authored start and end times, and Notes. |

For P1, P2 and P4–P6, MCP read the exact Create receipt and each Notes edit produced a database-backed `APPLIED` receipt. A stale Notes edit produced a `CONFLICT` receipt and kept the current Item record. The ordinary App HTTPS Reader returned the exact Notes-edit receipt and returned the edited Item in its Core Collection response for all five cases. P3 separately verified exact replay, preserved stay details through Notes editing, both API directions, and denial of a pending Apply after OAuth revocation.

These are isolated runtime results for the listed capabilities and fields. Other field mutators, real Claude and ChatGPT Consumer workflows, physical iOS rendering and the ≤15-second frontend timing remain open. The frozen 103-capability catalog remains the scope for formal acceptance. [Redacted qualification record](acceptance/MCP_AUTH_V2_CORE_FAMILY_COVERAGE.json)

## Phase4 local candidate

| Family | Existing MCP                            | New isolated adapter                                                        | Remaining formal limit                                                                                                            |
| ------ | --------------------------------------- | --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| P1     | Create schedule/place; text/date edits  | Explicit participation; place intent validation                             | Place replacement blocked pending field/provenance preservation                                                                   |
| P2     | Sparse create + authored flight details | Explicit participation via existing Core command                            | No guessed literal or qualified-flight bypass; full qualification stays Core                                                      |
| P3     | Property/policy Create; dates/text Edit | Partial property/policy Edit when no rooms; participation                   | Existing rooms block detail Edit: retransmission overwrites provenance despite equal values; place replacement blocked            |
| P4     | Details/pickup/return Create            | Partial rental details and participation                                    | Pickup/return replacement blocked pending field/provenance preservation                                                           |
| P5     | Service/endpoints Create                | Participation Edit; service/endpoint intent validation and safe blocking    | Service/endpoint replacement rewrites provenance; requires owning preservation port. Operational-fact write remains protected gap |
| P6     | Basic Create/text/schedule              | Activity details/entry Create; participation Edit; detail intent validation | Activity detail/entry Edit blocked: Core requires entry rewrite; projected absence does not prove raw fields absent               |

Code: `fieldAdapter.ts`; tests execute all six representative edits through real
Core HTTP + in-memory transaction/receipts, not a mocked APPLIED string. This is
LOCAL_ONLY, not DEV or iOS qualification. New field tools and FIELD_CREATE/
FIELD_UPDATE in the existing Batch require host `taskAssistant:true`.

Every field edit carries unchanged `base_item` and expected Revision. PREVIEW and
first POST compare with fresh legal read. Recovery queries original receipt first;
an accepted edit can recover after its own revision advances. Core CAS/ACL remain.
Missing fields never clear unrelated details. Place/endpoint replacement intents
are visible but blocked, including text-only places with hidden identity, address
components or provenance. Unsafe aggregate rewrites fail closed. Value equality
alone does not establish preserved Source evidence or field protection.

Phase4B: get_trip_item_edit_base exposes the full already-authorized Core record,
children and field_state; redacted evidence remains redacted. The unchanged normal
Item DTO remains the write base. Review separately enriches real description/category
without fabricating DTO write identity. P1/P6 Create supports explicit category.
Notes-only TEXT omits untouched title; retaining a Source title by retransmission
is rejected. Source schedule/flight aggregate setters fail closed where they would
rewrite unspecified provenance. The guard applies to opt-in taskAssistant paths;
it is not installed in the unchanged historical bundled Host runtime.


## Current Shared DEV read control — 11 December 2026 NZDT

The existing C04 Codex connection recovered after one normal OTP and one
Consent decision. A serial live read returned P1 and P6 data and empty P2–P5,
Expense and Settlement lists for one authorized synthetic Trip. The original
rich P6 read confirmed revision, schedule, venue/address, entry, session,
category, separate notes, visibility and participation against the prior
owning Backend record. No write or new first-user coverage is implied.
[Exact evidence and timing](MCP_CONSUMER_TASK_E2E.md#c04-returning-connection-read-control--11-december-2026-nzdt)

The authorized Codex P6 notes edit separately verified one appended Trip
note, preserved other fields, and recovered the original receipt by
Operation ID. After the #496 owning projection fix, the independent
first-party read matched all 19 business field groups, including the exact
revision, category and note. The original receipt matched. Native visibility
and timing remain open.
[First-party parity readback](MCP_CONSUMER_TASK_E2E.md#sydney-refreshed-bearer-status-rollout--11-december-2026-nzdt)
[Original MCP edit and receipt](MCP_CONSUMER_TASK_E2E.md#c04-p6-notes-edit-control--11-december-2026-nzdt)


The later revision-3 notes-only edit matched all 19 groups independently.
Its foreground physical iPad first-render upper bound was 3.42 s in one
Codex-driven sample. [Timed P6 readback](MCP_CONSUMER_TASK_E2E.md#c04-foreground-p6-note-update--11-december-2026-nzdt).


The same physical QA1054 Item then advanced from revision 3 to 4 after
an authorized Native session-label edit. MCP readback matched the same
Item and preserved every other projected business field. The original
receipt matched. The Item audit showed only the session-label field-state change.
[Reverse readback](MCP_CONSUMER_TASK_E2E.md#c04-native-to-mcp-p6-reverse-update--11-december-2026-nzdt).


The existing Owner's private ChatGPT web installation read the iPad's
revision-4 session label, then a separate fresh conversation appended
a notes line as revision 5. Independent Item and receipt reads matched.
Physical iPad committed-to-visible upper bound was 7.8 seconds. The
platform required separate Preview and Apply confirmations.
[Actual ChatGPT P6 evidence](MCP_CONSUMER_TASK_E2E.md#owner-private-chatgpt-web-p6-read-write-and-ipad-visibility--11-december-2026-nzdt).

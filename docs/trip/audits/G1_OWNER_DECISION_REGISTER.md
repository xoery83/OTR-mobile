# G1 — Owner material decisions

## Owner decision · 2026-11-29 (Pacific/Auckland) · Beta convergence

**Approved and effective for every OTR development agent.** Product needs govern technical complexity. Prioritize complete features, simple interactions, local-first behavior, reliable data, maintainability, and reasonable operating cost.

For every remaining work package, establish the user need and check existing capabilities first. Remove unnecessary restrictions, reuse the owning path, and make the smallest adequate fix. Add an interface or architecture only when those options are insufficient. Consider obsolete gates and legacy paths, duplicate readers and models, redundant calls and confirmations, forced network dependencies, and proofs beyond the business need. Apply findings within current work packages. Changes to product semantics or necessary safety boundaries require an Owner decision.

Preserve approved functionality, authentication, business authorization, Account and Trip isolation, privacy and revocation, data integrity, concurrency control, Operation idempotency and recovery, financial accuracy, AI Provider cost controls, and necessary sync and offline recovery. Existing protected execution and Beta/TestFlight release authorization still apply.

N29 is the reference example. The Day Header uses ordinary saved structured Place data through the existing Core/SQLite path. Apple server verification, location issuance or signatures, App Attest, and extra user confirmation are outside the approved display requirement. Keep the approved header modes, accommodation priority, and fallback when the structured city is unavailable.

**N29 decision override.** `6a9f16bc` is the sole approved source candidate. Native's integration commit is `43826781`. Both preserve the existing normal Place save and Reader contract. Native owns the remaining real App select, Save, and cold-reopen acceptance.

**SUPERSEDED.** `b7322767` and `92fadd003` are historical signing and Apple-source verification candidates. Do not merge them, resume that work, or use their handoff documents as integration inputs. There is no Apple-credential, server-verification, App Attest, issuing-port, or proof-reader prerequisite for N29.

Each work-package report includes a short **Simplification** section covering unnecessary complexity found, any removal or consolidation and its effect on code, interfaces, dependencies or interactions, and protections retained. If there was no finding, record that directly. Native maintains this decision and the shared engineering guidance.

## Owner clarification · ordinary Item editing and offline Trip editing · 29 November 2026 NZDT

For an ordinary accepted Item, use the current Account/Trip/Item authorization and revision regardless of original Manual, Source, Import or Provider origin. Protect fields that carry an owning source contract. Retained Operation/Receipt integrity and recovery stay separate from editing permission. This supersedes the creation-time field marker rule in the historical P5 audit below.

P1/P3–P6 reuse the normal editor and queue. A v3 cloud Trip can reopen and queue metadata offline once the existing authorized server-parent receipt and confirmed baseline have been retained. Local Actor/Owner, epoch, Account/Trip, exact before state and revision still apply. Normal sync owns publication, server authorization, conflicts and original receipt recovery. Older caches without the authorized parent still need one normal read. After-sync readback still fetches the server.

Root1 follow-up: standalone P2 authored details under the sustained path still depend on an original Manual Sparse Create receipt in `backend/src/tripCoreV2PgStorage.ts`. Coordinate a field-scoped contract that keeps number/booking, verified temporal and service authority plus current Item ownership and CAS. Existing Beta lifecycle text and actual Journey authority remain separate. No Hosted or SQL activation is included. Beta/TestFlight **NO GO**.

## Legacy product restrictions · 29 November 2026 NZDT

Scope was the ordinary Beta product path on Main `ce08a120`. The global convergence decision applies. No roles, protected rollout approvals or product scope changed. A is fixed, B is retained for a business reason, and C needs an owning capability or release qualification. No new D decision was identified.

| Product path | Finding and disposition |
| --- | --- |
| P1–P6 Create/Edit | **A** P5 Manual Edit accepts certified creation-time Manual field metadata on a device without a local Create journal, using the existing P2 helper and normal queue. An existing local Create still requires its valid receipt. A later manual rename of a Source or Provider Item does not qualify it. P1/P3/P4/P6 already have an accepted-item path and P2 was fixed by `ce08a120`. **B** Keep Actor/Item rights, CAS, provisional parent dependency and original Operation recovery. **C** If all creation-time metadata is gone and there is no local receipt, only existing authoritative Core provenance can qualify that P5. Journey remains separately protected. |
| Trip Create/Edit | **B** The original local CREATE orders an unsynced Trip's dependent edits. An existing cloud Trip can use the owning server parent on another device. **C** Cold cloud-only edit still obtains the authorized server parent and confirmed v3 revision online. Root1 to confirm whether existing persisted authorized parent facts can support offline editing and unchanged CAS. Root2 to verify the normal Hosted capability before any migration or activation. |
| Documents | **B** Contract-v2 binary preview is available by Native capability. Explicit testing of unversioned binaries stays protected, as do original byte checks, owner/account/Trip scopes and close on access loss. **C** Hosted rename, move, permission changes and unlink still need their exact admitted production runs. |
| Ledger / Settlement | **B** The expense queue links to local Trip CREATE only for a provisional Trip. Keep monetary revision/FX and payment or link receipt checks for mutations and recovery. **C** Real Settlement and R15 link/unlink still need approved service capability and original readback. |
| Import / AI Form | **B** Preserve original v1/v2 Job/Operation identity and reviewed source rules. **C** P2–P5 AI Form and Universal controls depend on owning admission, Provider budget, and real review/terminal evidence. P1/P6 TYPE_SCOPED remains NOT REQUIRED. Ordinary attachments and eligible Universal paths remain in scope. |
| Search | **B** Local search and recents work without network. Account/Trip/Day isolation, accepted projection and trustworthy time are product conditions, as is the eight-entry recents cap. No device, account allowlist or date-cohort qualification found. |
| People / Membership | **B** Ordinary authorized read is independent of the person who created the Trip. Original claim/removal receipts, current owner/target authority and loss of access protect identity and privacy. **C** R07/R08 normal Hosted invite/claim/revoke chain needs the existing owning authority and exact real readback. |
| Sync / Data Health | **B** Normal Cloud Sync uses the active Account. Historical dates and allowlists remain on explicit QA profiles. Preserve account fences, ordered dependencies, immutable originals and receipt-only recovery protections. **C** The old Journey QA profile still selects more than one eligible Trip in C0. Root2 and Native retain the closed R10/N25 window until exact eligible execution exists. |

## Owner decision · Import form attachment scope

**TYPE_SCOPED附件识别仅支持 P2–P5。P1/P6 为 NOT REQUIRED — Owner Product Decision。**
P1/P6 通常没有标准预订单，表单内自动识别附件的价值较低。该决定保留
UNIVERSAL 对合法 P1/P6 事项的识别，以及两类事项原有的普通附件关联。
从 Beta 阻塞、未完成项和延期项中移除 P1/P6 表单内附件识别。

## Historical G0/G1 register

Date: 2026-10-11 (Pacific/Auckland). Status: **G0/G1 audit complete; proposed changes require Owner Review.**

Implementation baseline: canonical main `5076174`, `/Users/xoery/Project/otr-mobile`. Paths below are relative to that checkout unless marked **chat-only**. Source inspected directly; no live database accessed. IMPLEMENTED describes the named capability, not blanket product readiness. Tests, runtime wiring, historical DEV evidence and real-file E2E are separate dimensions. This audit authorizes no implementation or activation.

Product P1–P6 intent is accepted for audit. The following **four** items alone need substantive Owner resolution before implementation contract freeze. Recommended choices are proposals, not consent inferred from elapsed time or this report.

| ID  | Decision and conflict                                        | Recommended minimal resolution                                                                                                                                                                                                                                                         | Impact / evidence                                                                                                                              | Gate                      |
| --- | ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| D1  | Single schedule authority and real Flight-instance sharing   | preserve accepted Event/root or transport-endpoint boundaries as schedule writer; typed extensions own additional attributes; Booking retains source/commercial observations. Decide whether Beta needs a shared canonical operating-instance root or only qualified lookup reuse      | B-T3A root/endpoint contract; Owner v0.2 §12 notes Booking-vs-details tension; service PK is Event-local. Prevent double writers/false merge   | W0 schema/read contract   |
| D2  | Immediate flight-number+date save vs strict Flight admission | save unqualified dated plan at stable Item identity with bounded partial intent; qualify same Item through a separately reviewed command. No qualified Flight occurrence claim and no relaxation of current EXACT/proof rules                                                          | `flightAdmission.validateFlightCommand`; v0.2 P2. Existing Capture draft/legacy create alone cannot satisfy canonical saved Flight             | W1 save/qualification     |
| D3  | Shared Item/Booking/ticket access and SELF sensitive rights  | explicit object-level visibility separate from participation; dynamic group/self defaults under versioned permitted read/certificate contract. Share operational original only through its owning access contract; do not disclose private Source or credentials merely by association | UNASSIGNED row/collection/Day checks; baseline group RLS; C-I3A private owner/current-trip access; custody design                              | W1/W2 security and mirror |
| D4  | Automatic high-confidence creation and N:M atomicity         | preserve reviewed v1; approve future narrowly deterministic automatic policy only with actual actor/proof/version/admission contract. Atomic per supported aggregate, explicit dependent partial outcomes across objects; no file-wide compensating delete                             | CP12 explicit human disposition; CP13A reviewed intent/claims; v0.2 automatic creation target. Confidence/publication is not command authority | W4 activation semantics   |

## Implementation authorization after decisions

Owner review can authorize W0 exact contract drafting first, or a bounded W1–W5 implementation once concrete contract/schema/capability changes are reviewed. It must specify whether new migrations and DEV mutation are included; this audit includes neither. Provider activation, private originals, production, deploy/merge/push and native installation require their own applicable authorization.

## Agent-owned choices, no additional review queue

Ordinary field/table/method names, file placement, finite validation grammar, internal read adapters, test helpers, additive migration allocation at integration time, and package ordering within dependencies are implementation choices. Existing product decisions on one Booking↔many Items, Ticket↔many segments, Wallet as view, cancel meaning, Ledger separation, no Other renderer and Phase2 exclusions need no repeated reconfirmation.

Missing full Flexible/F0/F1 artifacts limit conformance certification, but do not block Core fixed-item contract work. Seek those authoritative artifacts when integrating the affected adapter; do not ask Owner to redesign their lines or claim UNKNOWN as MISSING implementation.

## Review outcome

Implementation readiness: **conditional**. Blocking gaps: canonical sparse save, participation/privacy and certificate evolution, Booking N:M and lifecycle, independent entitlements/operational attachments, P3–P6 typed admission/sync and runtime convergence. Core can settle the full contract once and implement in bounded additive packages. Capture's first canonical E2E can use qualified Flight with deferred commercial dimensions; it need not await all P3–P6 renderers. Experience may continue fixture-based work. Flexible/TTR remain independent with explicit shared adapters.

**STOP at G0/G1 Owner Review.** No accepted contract, production code, database or runtime gate was changed.

# Unified Beta Product Acceptance

Owner direction: 21 November 2026. Native is the single delivery lead after the MCP Main/Shared DEV handoff. This is the active product backlog; historical package evidence remains reference material. The goal is reliable Beta journeys, not clearing every historical TODO.

For current device delivery, scoped passes and release blockers, see the [December Beta checkpoint](beta/BETA_STATUS.md#release-candidate-checkpoint--5-december-2026-nzdt). The journey backlog below preserves the original coverage requirements.

## Baseline and execution

- Latest Main `1a6ac965` includes automatic Import Analyze, readable result preview and scoped receipt polling; fixed C0 Build32/source7c73d053 installed in place. Phone remains Build27/source31e20eef. Historical baseline: Build27/source31e20eef installed in place on fixed Forms QA and iPhone, Bundle `art.xoery.otr`, Team `3K49Z2Q5X7`, exact same JS bundle. Original data retained; simulator SQLite81. No new App Attest claim.
- Shared DEV uses Root2 diagnostic-only bundle14d2c21b/container5b23daf8 on unchanged imageb4d460f and standing policy/TTL3600/role limit1. Previous43715f retained; do not restore old preactivation configuration.
- One main QA Simulator: Forms QA `C0C23E00-5016-4289-B806-92C5484BD5BA`; physical iPhone UDID00008140-001C2980269B001C. Device Hub clicks/text work; App Switcher drag did not terminate, so Owner performed cold restart.
- Ordinary approved fixes may merge/push after focused checks and actual verification. No force push, Production, new authority, protected SQL or financial contract changes. TestFlight publication requires Owner approval.

## Prioritized journey backlog

Ledger acceptance focus (Owner clarification, 21 November): reuse the existing expense, split and settlement functional evidence. Remaining checks concern wiring: the selected Trip, current Account/Actor, canonical Member roster and payer identity, Trip currency settings, expense draft defaults, independent settings readback and restart. Account/Trip changes must invalidate stale currency previews and confirmations. Test currency changes on an independent empty owned QA Trip; do not finalize settlements or change existing expense currency merely to exercise this wiring. No new financial calculation or consistency contract is authorized by this check.

| ID | Priority | Journey / user result | State | Evidence / next step |
|---|---|---|---|---|
| BETA-01 | P0 | Launch, Google/Apple login, account-specific cached Trips and restart | QA883 physical PASS for the scoped sign-in and cache check | Google iPhone and Apple iPad both retained their actual login after process replacement. The unshared synthetic marker survived cold launch on the Google iPhone and returned no exact-name result on the Apple iPad. BETA-08 retains independent server authorization and live revocation coverage. |
| BETA-02 | P0 | First-use Guest and transition to account | QA883 first-use PASS and Build705 formal adoption evidence | Clean QA883 simulator manually created one local Guest Trip and restored it on cold launch. The ordinary Sign In entry opened. Build705 supplies the original PUBLISHED receipt, independent Shared DEV readback and account cold restoration for the mixed Guest adoption. The separate Build691 original stays in receipt-only recovery. |
| BETA-03 | P0 | Create/manage Trip and ordinary named travelers | PASS for original synthetic journey | Normal Create/companion queues and independent readback retained. Named travelers remain distinct from linked accounts/invitations. |
| BETA-04 | P0 | Day Feed, Details and P1–P6 Create/Edit/Cancel/reopen | QA909 shared Main physical PARTIAL PASS | [QA909 readback](beta/BETA_STATUS.md#beta-04-shared-main-candidate-qa909) verifies the merged P2 entry, manual fallback and one saved companion on the unified candidate. Day, Immersive and cold reopen observed for all six families across iPhone and iPad. The iPhone completed P2 manual Create/Edit/Cancel. The iPad completed P1 Create/rename, P3 Create, P4 Create and direct one-person Participants save, P5 Create/destination edit, and P6 Create/title edit. P1 and P3–P6 draft discard passed. Original APPLIED receipts independently matched the accepted manual operations. The separate historical P3 instruction still awaits its original receipt. Live flight lookup and AI Form output remain open. |
| BETA-05 | P0 | Original manual operations reach formal receipts and latest server fields | PASS for representative P1–P6 minimal formal Create/Edit; known P2 visibility limit | Original seven Edits COMPLETED/APPLIED and independent readback; same Item/revisions/no duplicate. Build24 cold Day retains latest fields. New P2 Itemef0bd2a9 Create/Edit APPLIED/independent readback/r4/NZ9003/cold PASS on Build25; original local NZ9001 is unchanged. P2 PRIVATE and WHOLE_GROUP participation are separate; no shared visibility PASS. BUILD24_RECOVERY_AND_CURRENCY_WIRING.json and BUILD25_CURRENCY_AND_P2_PROGRESS.json. |
| BETA-06 | P0 | Backend outage Create/Edit/restart, then reliable recovery | PASS — controlled transport fault, not physical network isolation | Original Create2005a186 and Edit4aa434fa APPLIED/independent readback, same Itemd1e9d2f9 and cold latest Edit1. No replacement operations. |
| BETA-07 | P0 | Basic expense, payer/splits and restart | PASS — Native/Queue/independent server/cold | QA Harbour lunch NZD24, self share12, two equal splits; SYNCED/revision1 and cold UI. Root2 independently verified formalAPPLIED receipt4f02ea28…, exactsameexpense, oneobject, NZD2400/1200+1200/Bpayer/rev1. Build22 cold UI retains the same values; BETA-07 PASS. |
| BETA-08 | P0 security | Account/Trip isolation; minimum collaborative leave/revocation boundary | Account isolation evidence retained; Default-closed SQL installed/verified; actual A/B access-loss still unqualified | Reuse representative cross-account sync evidence only where contracts match. Auth/Core must establish current authoritative access-loss behavior; a404 is not revocation proof. Member Removal UI is deferred, not permission to leave unauthorized shared access. Current normal composition does not enable memberAccess and ordinary Leave/Removal is absent; Native authoritative consumer exists but Hosted port/E2E is unqualified. See BETA08_ACCESS_LOSS_READINESS.json. |
| BETA-09 | P1 | Universal/Type-scoped Import: custody → review → manual confirmation → saved item | Original V3 Analyze/recognized preview PASS; Create/Edit/Cancel/server readback/cold PASS (one TEXT) | Original batchef88ec6e auto Analyze succeeded once (DeepSeek Flash579 tokens; authoritative Task PUBLISHED). Build31 preview title/date and explicit Add plans to trip PASS; original CREATE85e5bda0 and LINKf1af APPLIED, independent readback/Day/Details/cold PASS. Build33 repairs own Imported P1 Edit: same8266 Item,87fa text Edit APPLIEDr3, Source/Doc/links retained, Cancel/cold PASS. Formal local completed-result reads reduce Core load; no repeated Provider. This is one TEXT slice, not all PDF/Photo/family Import coverage. |
| BETA-10 | P1 | Ledger Trip/Account/Member/Currency wiring | Normal cloud/cold/draft wiring PASS; pre-acceptance repair integrated | Reuse historical Ledger functional evidence. Build24 AccountScope repair reviewed. Initial preview preceded Trip acceptance and403; explicit preview after acceptance succeeds. One normalUSD commit/revision2 independently verified, cold TripUSD, LedgerUSD and draftUSD/You retained; original TripNZD/expense unchanged. Pre-acceptance repair9e3f66d2:28tests/types/UIguard/lint/independentNO_BLOCKER; actual new Trip pending hint, subsequent preview/cancel PASS. Exact pending-selection no-POST branch remains deterministic evidence, not a device race claim. No financial math change. |
| BETA-11 | P1 | Invite → explicit join → shared read, two-account isolation | Qualification / targeted QA pending | Auth owns Invite/Claim and scope qualification. For a general invitation, explicitly confirm a matching Person, find another eligible Person, or submit a new name from an empty or nonmatching list. Verify pending makes no Person or membership, organizer approval creates and links exactly one Person, a changed identity requires consent, and a cold reopen recovers the original request and correct Trip. Verify legacy clients still list their supported requests. Use normal identities and existing formal flow; preserve prior C04 UNKNOWN operations, do not resurrect old windows or copy sessions/tokens. |
| BETA-12 | P1 | Main UX regression and final physical delivery | PARTIAL | Build27 unified phone/simulator in-place update complete; Google synthetic Create/server/cold PASS. Complete remaining affected UI/Cancel and coverage deltas; preserve data/signing identity. |
| BETA-13 | P2 | Member Removal UI and non-blocking advanced features | TODO | Not a Beta feature-expansion task. BETA-08 security boundary must still be established. Realtime/private channels, paid Enrichment, advanced documents and unsupported owning fields stay separately scoped. |
| BETA-14 | P0 | MCP ordinary DEV account journey | MINIMUM_GOOGLE_DEVICE_PASS | Actual Google Consent123a APPROVED, Guide/Trip/P1 reads200; single title-only APPLY298bc98b responded Transportclosed, originalReceipt0f5eb507 recovered FULL/APPLIED; independent PG/freshMCP rev2/unchanged fields and relations PASS. iPhone originalApp updated Details and process-cold recovery PASS with Owner-assisted navigation. No replay/duplicate. Evidence ops/native-mcp-closure-20261121/ACCEPTANCE.json. BETA-15 stays open. |
| BETA-15 | P1 stability | MCP Consent wait / intermittent connections | OPEN | Corrected stale managed-fragment binding in browser; deployed/reviewed and real Google Consent passed. Separate existing Core sample c12e3655 confirms PG connect timeout3001ms/budget3000/noSQL/leasewait0. Fixed sanitized HTTP CONNECT_TIMEOUT category only; no timeout/retry/ACL change. Underlying cause and new APPLY Transportclosed hop unknown; retain original failures, do not equate receipt recovery with connection reliability. |
| BETA-16 | P2 Auth | Apple browser OAuth | TODO, independent of Native Apple | Missing Web OAuth secret causes400validation_failed per handoff. Native Build14 Apple login/cold remains accepted. Auth owns existing Web configuration. |


MCP evidence: [Shared DEV handoff](ops/prebeta-user-journey-20261121/MCP_SHARED_DEV_HANDOFF.md). Owner-final candidatea397 was merged/pushed as2f4c123e by MC; Native now owns follow-up.

## Phase A integration delta

Native owns the new P2–P5 multi-object Shared DEV qualification. The isolated Client/HTTP/PostgreSQL candidate passed original receipt, independent readback and cold SQLite recovery for its synthetic scope. P2 needs negotiated reader, SQLite 82, hosted schema and reviewed exact guards. Closure requires the normal simulator flows on a new synthetic Trip, original SERVER_ACCEPTED receipts and independent SERVER_VERIFIED readback, with the same Item IDs and group order after restart. [Phase A contract and data checklist](ai-form-simplification/v2/PHASE_A_MANUAL_CONTRACT.md).

## Current fixes retained for integration

- Local-First drafts:3d585cbf, unchanged authorization/target/retry fences;196+17 focused checks and independent NO_BLOCKER.
- P6 gutter:6dde1bb9;226 focused activity tests/UI guard and actual simulator visual PASS.
- Bounded Core dependency reason:10923e37;110 tests/scoped lint and independent NO_BLOCKER. Diagnostic metadata only; no dispatch or authorization change.
- Settlement loading feedback:fa9512a8; canonical localized loading label and disabled duplicate tap, guard/lint PASS; actual flow still pending.
- QA-only one-shot receipt consumer is temporary diagnostic code, not a release feature; retain its evidence and remove unused probe code before final Main integration.

## Bottom Sheet pre-Beta retest

The unified Sheet presents by default in regular builds. Retest the following
through normal openings on the full build. Existing receipts and prior
synthetic evidence are reusable within their original scope.

| Journey | Remaining evidence |
|---|---|
| BETA-04 / P2 | Open and cancel the accepted NZ9003 editor on a qualified Native DEV build with isolated dispatch. Build542 read the existing item, and the prior formal Create/Edit receipts are retained. |
| BETA-09 / I3 | Open and return from an existing DEV batch with a nonempty pending Review. |
| BETA-09 / I4 | From an existing failed DEV batch, use Results → Add Manually and return to that same batch. Isolated synthetic navigation has passed. |
| BETA-12 / DOC3 | PASS on physical iPad QA869. The normal P1 Add Attachment chooser linked the same unlinked private Trip PDF with one Save. Independent Sydney readback matched both original APPLIED receipts and the new edge. The prior edges and private original remained, and Quick Look rendered the source after cold launch. |

Beta/TestFlight remains NO GO. Sample creation follows the existing DEV
execution boundaries for the owning workflow.

## Completion contract

Every journey records PASS / BUG / BLOCKED / TODO and an actual source/build/environment. Local, queue, Backend receipt, independent readback and device recovery are separate facts. Fixed IDs survive UNKNOWN and retries. No ordinary user should need internal technical concepts to finish a task. Runtime release and Main handoff do not themselves prove product PASS. Final delivery includes Main SHA, actual journey evidence, deferred items/reasons and a Beta/TestFlight recommendation, with publication still Owner-controlled.

## Owner priority update — continuous delivery

Execution order: BETA08 authoritative Hosted revoke boundary; BETA14 same-Google MCP→SharedDEV→iPhone; BETA09 one real-material Analyze→Review→Confirm→Save using existing Provider; BETA11 normal two-account Invite/Join; remaining Build27 matrix/P2 visibility/Cancel/probe cleanup. Track BETA15 actual failure concurrently; preserve all prior PASS/UNKNOWN.

Independent integration candidates (not Native daily coding ownership): Phase A P2–P5 Manual Multi-Object, prioritized foundational integration candidate; Phase B/C AI Form and Flight Enrichment, independent and do not consume P0 resources. Native owns final Main compatibility and Beta user acceptance. Candidate SHA/actual readiness pending owning-lane handoff; no invented completion or scope expansion.

## Frozen AI Form V2 integration queue — Owner21Nov

Candidate `fbbc01573e91ad30eed22fc43cba5e0ccb0f6d8d`, branch `codex/ai-form-v2-phase-c-20261121`, reported Main baseline `f5ca1edb`, SQLite81→83. Owner reports762 checks/isolatedPG/types/Backend/iOSRelease PASS; Native Hosted/device qualification NOT_RUN. Queue at next safe unified integration window after current P0 security/MCP; recheck currentMain/Guard/migration before integration. No current Runtime/DB/Provider change. Full cursor: `ops/ai-form-v2-frozen-candidate-20261121.json`.
BETA-04 AI Form integration delta（21 Nov，Phase B 候选）

(1) Data Ownership：原件 Local-private，材料表示与建议 Transient。 (2) Local Storage：B 无 SQLite/附件持久路径。 (3) Sync/Backend Contract：B 提供默认关闭的 `/v2` advisory DTO，A/Core 沿普通 Save；C owns Draft/原件关联。 (4) Conflict/Offline Behavior：旧写意图和回执沿原路径；AI 短请求可失败并保留手动编辑。 (5) Evidence：B 定向合同测试及 DEV Provider 小样本通过；Hosted Auth、Native、普通 Save 和 readback 仍待集成。 (6) Remaining Integration Delta：A/Core 的多对象/Journey；C 的显式点击、页图、Draft 与 Documents；Native 协调合并和端到端资格。 [Phase B 合同与证据](ai-form-simplification/v2/PHASE_B_BACKEND.md)

BETA-04 Phase B 定向修复已验证建议权限、输出隔离与 Flight 证据角色。Native 协调 Hosted 的正常账户、跨账户和撤权验证，含 MCP Layer1 关闭、目标可见性和过期 revision。A 的原收据／独立读回／冷恢复验收及 C Draft/Documents 消费仍为集成项。 [Phase B 审计计数与衔接](ai-form-simplification/v2/PHASE_B_INTEGRATION.md)

BETA-04 Phase C independent candidate delivered for Native integration. Isolated
L1/L2 passed for advisory, multi-Draft ordinary Save, local Documents, and
receipt-first recovery. Native owns coordinated Shared DEV and device
qualification. [Data Path Checklist, compatibility and closure conditions](ai-form-simplification/v2/PHASE_C_NATIVE_INTEGRATION.md)

BETA-04 Phase C is on hold for Native's next safe P0 pause. The integration
freeze reconciles Main `f5ca1edb` and includes release gates, rollback and the
minimum real acceptance matrix. [Native integration freeze](ai-form-simplification/v2/PHASE_C_NATIVE_INTEGRATION.md#integration-freeze-for-native)

**Import Task 02 scope.** TYPE_SCOPED attachment recognition covers P2–P5.
P1/P6 are **NOT REQUIRED — Owner Product Decision**. UNIVERSAL P1/P6 and
ordinary P1/P6 attachment association remain supported paths. The composed
candidate, mixed-material improvements and Core/Native dependencies are in the
[delivery matrix](ops/lane-c-s14-r22-r23-20261125/DELIVERY_TASK_02.md).
Beta/TestFlight remains **NO GO**.

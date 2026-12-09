# Phase4 consumer task acceptance

## Native V4 private Consumer checkpoint — 9 December 2026 NZDT

| Surface | Verified | Open |
| --- | --- | --- |
| Prior private Consumer | Install reached an OAuth URL with both authorization and resource on the previous temporary tunnel. The hostname returned NXDOMAIN. | Keep its historical evidence with the original environment. |
| Sydney | `/mcp` returned the protected-resource challenge. The issuer advertises authorization code, S256 and refresh. The existing Sydney-bound private App returned the normal OTR Consent challenge for the synthetic account. | Exact authorization, refresh, revoke and account isolation through the installed ChatGPT plugin. |
| Private Trip.XO plugin | Private release and ChatGPT plugin page verified. Owner reported completing Google login and observed tool discovery followed by a real tool call returning `OTR_CONSENT_REQUIRED` without a visible link. | Complete OTR Consent, confirm Account binding and read an authorized Trip. |
| Native | Both entries share provider management and a build-scoped direct ChatGPT plugin entry. The local candidate queries its first-party status route on entry, refresh, account switch and return. | Configure reviewed provider bindings, establish positive session proof, and verify the full physical-device round trip. See [Auth contract](MCP_AUTH_CONTRACT.md#native-connection-status--private-consumer). |
| ChatGPT R1–R5 and Claude | Test scope follows the frozen Beta capability matrix and risk delta. | All actual Consumer runs remain pending. Claude follows ChatGPT and has independent client, consent and evidence. |

**Sydney consent response release.** The previous Managed MCP module
`fb718f0ebb1423f657a60716a84c998fed10684b8b88f628f94b8413ff429737`
carried the link only in JSON-RPC error data. The reviewed implementation at
`c304d9dfc59120f45073fa1f83c62a9b11a8f1e6` renders it in the tool result.
The first locally built bundle loaded on the workstation but failed MCP
initialization in the Sydney image because Ajv was absent there. The Writer
verified rollback to the original healthy container. The corrected bundle
includes the existing lock-pinned Ajv. Seven compiled-host tests passed and
an isolated smoke using the Sydney image and current configuration returned
the expected anonymous 401 before the second cutover.

Independent live readback found a healthy Writer `ac828c4ebc9e`, Managed
MCP `aa24d2263fa242e7cd5ed88b47959d57461c21b9a206ebe60da9bcbe3fda2d1f`
and unchanged Capture `07672900d6ca127c168be715d232913375dc60c59825c7155d6556e912f21583`.
Public health, invitation page, association, and resource metadata returned
200. Anonymous MCP returned 401. Manifest
`2cb4499c2e371a70e5d9e7eff866550186dd54b1bbc0f4dd6466c5cfce962772`
retains `4685e21eba7b` for rollback. No SQL or OAuth policy change was made.
The Owner confirmed the real ChatGPT retry now shows Continue authorization. This proves the link is visible in the consumer flow. OTR Consent and the authorized Trip read are pending.

**Native private preview.** QA1033 is built and signed under the existing
iOS identity. Build readback confirms the development profile covers the
paired test iPad and Expo config contains the exact private Trip.XO plugin
entry. Its JS digest is `72bb29f1ff26a385ec18cbcc5381518a29fc50a33532177c503e54aac686862e`.
Owner authorized physical iPad testing. CoreDevice read back QA1032 before
in-place installation and QA1033 afterward. Launch through the Native route
rendered the Chinese light-mode AI Connections page with the current iPad
Account, Connect ChatGPT, and “暂时无法确认连接状态” for both providers. This
checks page rendering and user-visible state when the Reader is unavailable.
Settings navigation and the Import round trip remain open. No grant was
changed on the iPad. The Owner confirmed that AI Connections in Import is
an entry point at the start of the flow. Evidence for empty-start navigation
and the system-browser return is still required.

**ChatGPT browser entry.** A clean Chrome profile opened the direct private
plugin URL and landed on the ChatGPT sign-in page. A test tab in the existing
browser session displayed a Cloudflare verification interstitial. Neither
attempt reached Trip.XO OAuth. The private plugin metadata returned USER scope
and private discoverability. Access for a separate ChatGPT QA identity remains
unverified. The Owner approved the dedicated Resend Trip.XO QA identity for
user authorization. No OTP challenge was sent in these browser attempts.

**Tool discovery readback.** On 9 December Sydney returned the formal Auth
issuer and `openid` from protected-resource metadata. Anonymous
`tools/list` returned HTTP 401 `AUTH_REQUIRED`. The deployed module's
matching compiled artifact returned 58 unique tool names in the existing
offline signed-session discovery fixture. Its 53 business tool names map to
all 103 frozen Capability IDs, including shared P1–P6 names. Five additional
tools handle the Guide, plan validation, identity resolution, Account
context and schema discovery. See the [tool readback and Capability ID
mapping](acceptance/NATIVE_V4_SYDNEY_TOOL_DISCOVERY_20261209.json) and the
[frozen acceptance matrix](beta-contract-v1/MCP_BETA_API_GAP_AND_ACCEPTANCE_MATRIX.md).
Tool discovery leaves each business execution and permission status pending
until its real Consumer case passes. Signed-in ChatGPT discovery still needs a
captured list in the actual client.

**New-user entry.** Use two fresh private test connections with explicit
plugin access. For App-first, follow **Connect ChatGPT** from Settings,
complete one permission review, then issue the first trip read in the chat
without another authorization. For chat-first, issue the first trip read in a
chat with no connection. ChatGPT must surface its Connect action. Complete the
same single review and retry the read. Record sign-in and permission reviews
separately. A connected control must read without showing Connect. Also test
cancel and return from Import with an existing draft and attachment. These
paths remain pending while the exact Auth linkage is unqualified.

For the first ChatGPT run, start in a new conversation with the installed
Trip.XO plugin and ask which trips are available. Record the actual discovered
tool list and distinguish tool names from the 103 frozen Capability IDs. Next
ask for the itinerary, expenses and settlement for one authorized synthetic Trip.
Record normal-user clarifications and compare the result to the independent
owning read. For R2–R5, retain each original Operation, exact Preview, risk
classification, unique receipt, authorized independent object read and Native
observation. Measure foreground visibility from accepted external commit
through SQLite installation and rendered UI.

## Historical Phase4 evidence

Status: NOT_TESTED in ChatGPT/Claude. No new deployment, OAuth, Provider, device or
real Nelson action. Earlier P3 consumer PASS does not qualify these task flows.

Local evidence: SDK Initialize/discovery/guide/read policy; source amendment,
supplement/conflict/duplicate/provenance review; representative family field
preservation; seven-person matching; money/links candidate review; actual Core
HTTP/receipt same-ID Batch recovery. See focused `mcp/*.test.ts`.

After consolidated integration, start a fresh conversation with only ordinary
user instructions and synthetic attachments from `nelson-assistant-materials.md`.
Do not provide tool names, field mappings, developer guide or standard steps.
Record whether AI obtains the operating/field/capability guide itself, reads
existing legal objects, asks about changed hotel date/conflicting taxi time and
same-name travelers, avoids duplicate total/deposit and proposes exact changes.

User confirms only the presented operations. Require actual tool calls, verified
object/link receipts and independent readback, then Native same-ID visibility.
Second attachment changes hotel dates and one attendee; change only affected
objects. Third case loses a controlled response; recover original operation with
no duplicate Item/Expense. An unavailable link remains BLOCKED even when both
objects exist. Record each platform separately; model prose is not acceptance.

Phase4B actual-model local exercise completed with three blank-context Codex subagents;
see [evidence and limitations](phase4b/ACCEPTANCE.md). The second model read real
synthetic objects and exposed actionable guide/review bugs, now regression-tested.
This is model comprehension evidence for guide1, not ChatGPT/Claude consumer
acceptance. Third formal run on unchanged Guide2 passed the bounded synthetic
read-only preview task; see the [freeze receipt](phase4b/FREEZE_RECEIPT.md).
This does not qualify a hosted save, real consumer or iOS result.

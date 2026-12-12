# Connected AI — Native implementation contract v1

Owner Phase3, 31 October 2026. READY_FOR_NATIVE_IMPLEMENTATION, not shipped UI.
Native is the sole page/navigation/external-opening Writer. MCP owns this contract.
UI Foundation and Terminology Glossary apply; no business or permission change.

## Native V4 private Consumer acceptance

An authorized private Shared DEV build may supply a verified Trip.XO ChatGPT
plugin page using `OTR_PRIVATE_CHATGPT_PLUGIN_URL`. The checked-in App config
contains no private URL. Both Native entry points offer the same direct Connect
action when configured. ChatGPT owns installation and OAuth interaction. OTR
Consent still uses the exact Account, Client, resource and session. On return,
refresh the Auth-owned status and preserve Import draft and attachments.

Owner update, 10 December 2026 NZDT. Both entrances reuse the last
server-verified status for the current Trip.XO Account. A previously
confirmed connection displays “Connected when last checked” on reopening
or when current verification is unavailable. The stored evidence has
display scope only. An explicit revocation, expiry or absence from the
owning Reader supersedes the saved connected result. An Account without
a saved Reader result displays that verification is unavailable. Reader
calls are triggered by a return from the ChatGPT plugin page or Claude
Connector setup. Opening the view only reads saved status, even after the
previous verification failed or the on-device record is unavailable.
Merely reopening the view, ordinary chat handoff, routine foregrounding,
network changes and App launch do not refresh a saved result. Returning
from Connect or Manage is a trigger to verify, never evidence of connection.

For final App-first acceptance, use a distinct ChatGPT test identity with no
Trip.XO plugin installed and no existing Trip.XO connection or OAuth grant.
Pair it with a fresh, normal Trip.XO QA Account and confirm the private
distribution policy lets that ChatGPT identity open the plugin link from the
App. Start in Settings. The tester installs, signs in, makes one explicit
Trip.XO permission decision, asks a normal business question, and returns to
the same AI Connections context for authoritative status. Record installation,
sign-in, explicit permission decisions and manual steps separately. Plugin
search, copied authorization URLs, named tools, and staff intervention fail
the self-service acceptance. Verify Import from its original entry and
preserve any existing draft and attachments on return or cancellation.

### One permission confirmation across both entry points

- **App first:** Connect ChatGPT opens the exact authorized plugin entry.
  Identity sign-in and one explicit Trip.XO permission review complete
  connection. A fresh ChatGPT chat can then make its first permitted read
  without presenting another connection button.
- **Chat first:** A fresh user starts with a normal business request in the
  plugin chat. If that ChatGPT connection is unlinked, the chat surfaces
  **Connect Trip.XO**. It opens the same sign-in and one permission review.
  On return, repeating the first read uses the resulting grant.
- **Valid connection:** Returning from the chat or switching surfaces does not
  prompt again while the same Account, client and grant remain valid.
  Revoke, expiry and Account switch may require a new decision.

Both paths must prove using the actual ChatGPT client that the correct entry
appears, no business call executes before authorization, and the first permitted
read works after a single permission confirmation. Sign-in, provider prompts,
and business permission confirmations are measured separately. The current
post-exchange consent continuation remains a working compatibility path until
Auth can bind the first explicit consent to the exact issued session.

### Native V4 Beta brand and routine write confirmations

The plugin, its underlying connected App, the OAuth pages and the ChatGPT
approval card use the visible name **Trip.XO**. Preserve the existing plugin,
App, OAuth Client, callback and grants when the platform supports an in-place
name edit. Verify the settings and approval card after changing the display name.

Use the persistent Managed runtime for Beta-style verification. Normal eligible
Accounts can connect without a QA Account allowlist. Trip discovery, reads and
writes follow current owning membership, visibility, role and operation rules.
Include a fresh normal Account and a newly created Trip outside historical
fixtures in the final verification. Use a distinct ordinary Account for the
foreign Trip denial.

Count identity sign-in, account consent, platform tool confirmations and Trip.XO
trusted approvals separately. For the same Account, Client and valid grant,
qualify this routine experience with a normal platform permission baseline:

| User action | Expected user experience |
| --- | --- |
| First connection | One explicit Trip.XO account permission decision. |
| Subsequent authorized read | The requested result, without a new consent or confirmation. |
| First ordinary write, such as Trip, Trip Item or Expense creation or edit | One action confirmation. Preview, digest, original Operation and receipt are verified. |
| Further ordinary writes after that confirmation | No further routine prompt while the same authorization is valid. Preserve exact Preview, Digest, CAS, Idempotency and Receipt. |
| L3 operation | The existing trusted approval for the exact operation. |

Trip.XO must not add a second dialog on top of an equivalent platform action
confirmation. Record a visible platform prompt as an actual interaction even
when the server requires no per-write approval. The current dual-use tool's
write annotation is accurate for its full behavior. Any future read-only preview
entry must be provably side-effect-free, including approval preparation and
risk-fence registration. Keep legitimate platform controls, OAuth scopes and
owning safety checks. Surface any remaining platform-enforced prompts as an
acceptance gap. A permissive app or account override is a separate control case
and cannot qualify the normal-user Beta experience.

## Native AI Connections sheet — Owner direction, 11 December 2026 NZDT

Settings and the AI toolbar shortcuts in Start a Trip, Add to This Trip, and
Import share one provider list in the standard sheet container. On My Trips the
toolbar shortcut requires a signed-in Account with at least one visible Trip.
Import restores its current editor, target and attachments when returning. Its
Camera, Photos and Files actions appear as a three-tile row when the attachment
tray is empty. Its previous email and AI links are hidden from the body.

The sheet normally shows only the provider rows. The list orders ChatGPT,
Claude, Gemini and Muse. A row opens one chosen
platform path. It shows a connected tag only for live or saved authoritative
Account evidence (the latter keeps its last-checked accessibility status).
ChatGPT uses the exact build-scoped private plugin page for install, Connect and
Try in chat. ChatGPT owns the authenticated plugin selection and consent.
Claude uses its Connector setup when connection evidence is absent and the
existing chat handoff with the preset `@Trip.XO` draft for a verified connection.
A draft string is not an activated connector. Gemini and Muse remain unavailable
until their Trip.XO connector and launch path are verified.

## Small provider configuration

A checked-in typed four-entry list is sufficient: id, nameKey, summaryKey,
capabilityKey, availability, platformUrl, guideUrl, installationUrl, promptKey.
IDs: chatgpt / claude / gemini / other. No dynamic registry/marketplace or tokens.
Availability is GUIDE_ONLY or FUTURE today; it is not an Account connection state.
installationUrl is null for every provider until an official public OTR install
entry is approved and verified. Never use the Owner-only custom QA plugin URL.

| Provider | Current capability copy | Actions now |
| --- | --- | --- |
| ChatGPT | Limited-environment Trip-list Read verified; Item Read/Edit still in validation | Instructions; Open ChatGPT; selectable example |
| Claude | Limited QA OAuth/Trip/complete Item reads verified; editing pending | Instructions; Open Claude; selectable example |
| Gemini | Compatibility pending | Informational future entry; no Connect action |
| Other AI | Future compatible clients | Informational future entry; no Connect action |

Both current platforms prominently show public OTR connections not yet available.
An enabled Open action opens the platform only, never installs/grants anything.
Do not label it Connect OTR. Do not show internal QA identities, DEV resource URLs,
OAuth client IDs, service credentials or the personal test conversation.

## URLs and evidence, checked31 October2026

- ChatGPT platform https://chatgpt.com/ — actual browser and public page verified.
- ChatGPT plugin settings https://chatgpt.com/plugins — actual current-account
  custom-server flow verified; general access/plan is not inferred.
- Public instructions https://developers.openai.com/api/docs/guides/custom-mcp-server
  — official page fetched; current plugin UI agrees. Not a public OTR listing.
- Claude platform https://claude.ai/ — actual browser redirects to /new, signed-in.
- Claude settings https://claude.ai/customize/connectors — actual browser add
  custom connector draft verified, no connector created or permission granted.
- Official instructions https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp
  — fetched official source; settings access is not OTR OAuth/Read/Write PASS.

For existing connections, open the provider’s documented ChatGPT Plugins or Claude Connectors page directly. Keep these management links separate from an OTR installation URL.
Do not embed an unverified deep link, install URL or prefilled prompt that claims
automatic installation. Public users receive no temporary DEV connection steps.

## Revoke access — Owner decision, 12 December 2026

Keep the existing provider row and its normal destination. Expose **Revoke
Access** as a separate action for supported provider entries in the shared
Settings and Import panel. Use an account-scoped server capability to show
the action. Older backends without that capability retain the existing row
behavior. Localize the action and confirmation. The prompt
identifies the selected provider, explains that its Trip.XO permissions will
be removed, and allows cancellation before a request is sent. Preserve the
active panel and Import draft.

After a confirmed request, take the resulting status from the Auth-owned
Reader for the same Account. Discard a response for a different or replaced
Account. If the result is uncertain, show that the status could not be
confirmed and reconcile by reading it. Do not automatically replay the
mutation or mark it successful from local state. A new connection follows
the normal OAuth flow. Provider-side Disconnect is a separate compatibility
case and must be tested on its own.

## Account connection state

Before the Native status Reader and Revoke Access decision, the private online
QA checker alone did not support a connection status or revoke action. An explanation
may say connection status is managed in the AI platform. Never persist a local
connected boolean, AI token or inferred grant. Leaving the app/opening a link does
not change OTR authentication, Trip ACL, business state or launch behavior.

## Copy catalogue, en / zh-Hans

Use whole-message keys and useUiLocale; names stay official. Suggested key prefix
aiConnect, with no module-initialized translations. These messages reflect current
acceptance and must change only when evidence changes.

| Key | en | zh-Hans |
| --- | --- | --- |
| title | Connected AI | AI 连接 |
| intro | Use an AI platform with the OTR tools you authorize. | 通过你授权的 OTR 工具，在 AI 平台中使用旅行数据。 |
| notPublic | Public OTR connections are not available yet. | OTR 连接尚未公开开放。 |
| chatgptSummary | View your authorized OTR Trips in ChatGPT. | 在 ChatGPT 中查看你有权访问的 OTR 旅行。 |
| chatgptCapability | Trip-list reading verified in limited testing. Item details and editing are still being validated. | 已在受限测试中验证旅行列表读取；行程事项详情和编辑仍在验证。 |
| claudeSummary | Connect Claude to the same OTR travel service. | 通过 Claude 连接同一个 OTR 旅行服务。 |
| claudeCapability | OTR connection and tool capabilities are still being validated. | OTR 连接和工具能力仍在验证。 |
| future | Compatibility pending | 兼容性待验证 |
| otherSummary | More compatible AI platforms are planned. | 后续将支持更多兼容的 AI 平台。 |
| instructions | Connection instructions | 连接说明 |
| openChatgpt | Open ChatGPT | 打开 ChatGPT |
| openClaude | Open Claude | 打开 Claude |
| openHint | Opens the platform in your browser. It does not connect OTR automatically. | 在浏览器中打开平台，不会自动连接 OTR。 |
| officialGuide | Official platform guide | 平台官方说明 |
| statusHelp | Manage any existing authorization in the AI platform. | 请在 AI 平台中管理已有授权。 |
| example | Example prompt | 示例指令 |
| readPrompt | Use OTR to list Trips I can access. Do not change any data. | 使用 OTR 列出我有权访问的旅行，不要修改任何数据。 |
| selectCopy | Select and copy this example. | 选择并复制这段示例。 |
| futurePlanning | Planning and saving will be available after their tools are verified. | 规划和保存功能将在相关工具验证后开放。 |
| openFailed | Could not open the platform. Try again or open it in your browser. | 无法打开平台，请重试或在浏览器中打开。 |
| copyFailed | Could not copy. Select and copy the example instead. | 无法复制，请选择并复制示例文本。 |

For the first release, a selectable UiText prompt plus clear selection/copy hint
is acceptable when no existing clipboard writer is available. No clipboard writer
was found in the inspected callers; do not add a dependency merely for one button.
Native may reuse an already owned explicit-copy facility. Do not claim one-tap
Copy PASS if only text selection is implemented. Never read clipboard passively.
The longer Nelson Preview/Confirm/Save example remains a future guide example,
not a current verified consumer Write claim.

## Native behavior, accessibility and acceptance

Use canonical UiSection/UiButton/UiText/AppIcon, theme/visual roles and native
Stack title/Back. Generic link/chat SF symbols are sufficient; no unlicensed brand
asset or extra icon dependency. No network check at launch, login or every render.
Buttons >=44pt; provider name+availability in VoiceOver; text selectable and wraps
at Dynamic Type; long Chinese/English copy scrolls without clipping. All ScrollViews
use keyboardShouldPersistTaps=handled. Link failures are visible/localized and
retryable; app-return retains screen position and never fabricates Connected.
Unknown/missing configured URL disables that action instead of constructing one.

Native validation: ui:guard, terminology, types/scoped lint and affected navigation
checks. Device smoke: Settings entry + Capture shortcut/back/draft preservation,
provider labels/statuses, valid opens and return, explicit copy/selection, offline
instructions/link failure, both locales/appearances/large text. Report code checks
separately from actual installed/device results. MCP does not edit Native files.

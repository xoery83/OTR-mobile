# Phase4 consumer task acceptance

## Current approval and evidence reuse — 12 December 2026 NZDT

ChatGPT is the primary Consumer functional acceptance client. Shared runtime
and business evidence is reused only within the tested scope. Claude covers
new-account installation, Claude-specific interaction and authorization, and
required cross-client isolation, with the already-recorded representative
Trip and P3 operations. The [unified acceptance matrix](beta-contract-v1/MCP_BETA_API_GAP_AND_ACCEPTANCE_MATRIX.md#consumer-验收证据)
contains the current per-Capability evidence and platform/Auth checks. Earlier
sections below record their historical scope.

## ChatGPT isolated Consumer and QA1066 iPad

The approved Sydney isolated build `882c5c9cc` ran with a dedicated ChatGPT
registration alongside Claude. The Owner's existing ChatGPT account installed
and connected the private Trip.XO Beta Test plugin with one real OTP and one
Trip.XO Consent, returned to ChatGPT, and read the expected synthetic Trip in a
fresh chat. The exact grant and a fresh server observation were read back under
the approved Client, canonical Resource and expected synthetic Account.

A fresh chat used the explicit plugin and a natural-language title-only edit on
an existing P3 stay. The server Preview was L1 at revision 3. The operator
confirmed the platform's Allow once control for a single Save. ChatGPT returned
APPLIED. PostgreSQL independently identified one APPLIED receipt under the original
operation, one matching Item at revision 4, the new title, the same property
and the unchanged 10:30 checkout. The preview digest and the receipt's canonical
intent digest serve different inputs. The database comparison identifies the
original operation and outcome. No write was replayed.

On physical isolated QA1066, the old title was visible in frame 13 and the new
title in frame 14. The App remained foreground throughout and received no
touches after the platform confirmation. The earliest new frame's capture end,
the original receipt timestamp recorded before commit, the more conservative
of the two measured clock offsets and a 50 ms allowance give an observed upper
estimate of 8.31 seconds. This covers one isolated foreground P3 edit and the
actual visible label. No further latency distribution or full platform approval
policy was established by this case.

From Import AI Connections, QA1066 opened the private plugin in Safari. The
independent Free ChatGPT account already signed into Safari saw Plugin not found.
Returning to the App refreshed the state for the signed-in synthetic Trip.XO
Account that had authorized on desktop and displayed Connected in both Import
and Settings. The original unsent note, PDF and Trip target survived. This
verifies the account-level Reader and draft lifecycle. Independent private
installation, real refresh rotation, revoke/reconnect and cross-client
coexistence remain open.

### Real platform reauthorization and refresh window

At 15:10 NZDT the Owner's existing Claude Free account resumed testing. Claude
marked its isolated Connector login expired. Reconnect went through one real
Email OTP, formal Consent and automatic return. The platform displayed
Connected and listed 59 tools. A new conversation requested the current title
and checkout of the previously edited P3 stay. It returned the ChatGPT title,
the original property name and the scheduled 10:30 checkout, distinguished
from the property's 11:00 checkout policy. The user approved four platform
read-only tool prompts: List trips, Get operating guide, List trip items and
Get trip item. The two current provider bindings and observations were verified
independently for the same synthetic Account, and QA1066 displayed both as
Connected after returning from the browser.

The original ChatGPT Access Token then expired naturally. A read-only request
prompted Reconnect. PostgreSQL observed no valid Access Token, one unconsumed
Refresh Token and no current ChatGPT binding. Claude stayed current. On this
tested authorization the identity and Grant binding ended after 3,600 seconds,
and the original Access Token expired 48.029 seconds after that binding.
The data establishes that no rotation succeeded. The platform's exact refresh
request parameters remain unknown.

The next source candidate caps the MCP Access Token at 300 seconds and clips
it to the remaining verified authority. Both AI Clients use that rule.
A pinned-provider loopback test advanced beyond the original Access Token,
rejected a different Resource without consuming the Refresh Token, then
rotated the original Refresh Token using its own Resource when omitted. The
same Grant and authority deadline held. Actual platform auto-refresh then passed on Sydney isolation at Main
`8a74fd23d`. After a formal reauthorization, the interrupted read resumed.
The test then waited until PostgreSQL found zero active Access Tokens under
the new Grant and one active Refresh Token. With those Access Tokens naturally
expired, a single read-only ChatGPT question returned the current Trip dates
with HTTP 200 and no further login or Consent. PostgreSQL counted four active
Access Tokens and the consumed Refresh Token count advanced from 13 to 17
on that same Grant, leaving one current Refresh Token. Claude remained
connected. The number of token rotations is measured independently from the
conversation and is not a tool-call count. The actual Resource parameter for
these platform refreshes was not captured. Revocation remains a separate case.

### Claude platform disconnect

On isolated `8a74fd23d`, Claude's formal Connector menu showed Connected.
The operator selected Disconnect and confirmed it for the existing synthetic
connection. Claude then displayed Not connected. Independent database
reads immediately and at the follow-up still counted one current Claude
authorization and one current ChatGPT authorization for the same Account.
After an external round trip, QA1066 again displayed both as Connected.
This establishes that the platform disconnect and Trip.XO grant state
diverged in this case. The actual provider revocation HTTP request was
unobserved, so its presence and rejection remain unverified. The platform
test leaves Claude disconnected and preserves the evidence. Explicit
server-side revocation and cross-client revocation isolation remain open.

The independent Free account reproduced the discrepancy after its confirmed
automatic refresh. Before Disconnect, the ordinary isolated App API returned
Claude CONNECTED for the new Trip.XO Account after first-party Email OTP. The
operator selected Disconnect for that account and Claude displayed Not
connected. Independent PostgreSQL still found one active exact Claude Grant,
one usable Access Token and one active Refresh Token. A later first-party
session for the same Account independently read Claude CONNECTED again.
Each first-party session was logged out locally. The separate OAuth Grant
remained active. No other Client Grant or Trip membership existed on this
Account. After the remaining Access Token expired naturally, PostgreSQL
still found one active Claude Grant and one active Refresh Token. A fresh
first-party App session then received Claude UNKNOWN. This test did not
observe a provider revocation request and left Claude disconnected. It did
not test cross-client revocation isolation.

#### Claude reconnect and observed revocation transport

The same independent Claude Free account reconnected through a fresh Trip.XO
Email OTP and one Consent confirmation. The OAuth callback returned to Claude,
which showed Connected and 59 tools. The exact issuer, Account, Client and
Resource then had two current Grants and two active Refresh Tokens. It had
one current Grant and one active Refresh Token before reconnect. The old
family therefore survived the new consent and exchange.

The isolated diagnostic runtime `dff2ed79b` then passed all seven public
ingress checks. Requests to the advertised revocation endpoint before and
after the observation window used nonexistent synthetic tokens. Each returned
HTTP 200 and produced the expected status-only event. In the live replay,
Claude refreshed the usable token, read the empty list, and showed Not
connected after Disconnect. Neither the immediate nor delayed readback
recorded a matching revocation response or incomplete-response close event
at the issuer's exact POST route. The database still had two current Grants
and two active Refresh Tokens. The observations do not establish whether a
request stalled, used a different route or was never sent.

A separate real provider HTTP qualification used a same-Account public Client
and confidential Client with fixture credentials to verify exact owner
revocation, repeated revocation, rejection of peer revocation and independent
peer refresh. Keep that automated result distinct from the real Claude
platform flow. The isolated test account was left disconnected.

#### Atomic Claude reconnect on the isolated candidate

With the exact same independent Claude Free account and registered connector,
the operator chose Connect, completed the Trip.XO Email OTP and allowed one
Consent. The callback returned automatically. The running Sydney isolated
candidate was `9a205b38d`. PostgreSQL changed from two live Grants and two
active Refresh Tokens to one live stamped Grant and one active Refresh Token
for the exact connection. Both previous Grants were marked revoked and
neither had any remaining access, refresh or authorization-code artifacts.
One new Claude conversation made the natural-language Trip list request
with one platform tool confirmation. The exact `otr.trip.list` detail
showed HTTP 200 and the correct empty trip list.

The independent live check inspected durable state without obtaining the old
credentials. Automated PostgreSQL qualification separately verified rejection
of retired credentials, the tuple lock waiting for a concurrent exchange through two issuer
pools, exact peer isolation, and transaction rollback before commit. Claude platform Disconnect and first-party Revoke Access remain separate acceptance cases.


#### First-party Revoke Access on physical iPad

The isolated issuer and Resource runtime was `f66a3804f`, and QA1067 was
signed from the same source tree. The ordinary App version remained unchanged
after installing the separately identified QA build. The approved isolated
ingress passed all nine checks, including unauthenticated POST rejection on
both the App and Resource origins. PostgreSQL verified the narrow helper
permission and refusal of direct Consent updates under the runtime role.

The independent Claude Free test Account signed in to QA1067 through actual
Email OTP. From Settings → AI Connections, the ordinary Claude row still
opened its external destination. Returning to the sheet enabled the two
server-advertised management actions. The Claude action presented a
provider-specific confirmation. Cancel preserved one live Claude Grant, one
active Refresh Token and zero first-party revocation records. Confirming
the same action a second time showed the revoked state in the sheet. The
independent database showed zero live Claude Grants and zero active Refresh
Tokens, one new first-party revocation generation, no remaining child
credentials or codes for retired Grants, and one newly revoked business
Consent for the previously issued Grant.

Import opened the shared sheet and displayed the same revoked state.
Returning to the composer retained the unsent text draft. The ordinary
first-party App session remained usable. In a fresh Claude conversation,
the old connector could not list trips and displayed Connect. The user
selected it, completed the real Email OTP and approved one new Consent.
The original query then returned exact `otr.trip.list` HTTP 200 with an empty
list. The same account had one new active Refresh Token and one live Grant.
All three retired Grants and the old revoked Consent retained their state.
The iPad showed Connected on returning from the existing Import external
route. No Trip mutation was submitted.

This proves first-party Claude revoke and reconnect through the current App
and real Claude client. ChatGPT had no active Grant on this independent
Account during that original physical case. The following case covers a
live peer on the same account.

### Same-account live dual-client revoke

The same independent synthetic Trip.XO Account used the existing private
ChatGPT Beta Test plugin with a real Email OTP and one formal Consent.
The browser returned to ChatGPT. A new conversation explicitly selected
Trip.XO and read the expected empty Trip list. The isolated PostgreSQL
read found one live Grant and one eligible Refresh Token family for each
provider before the iPad action.

On physical QA1067, the user opened the management ellipsis on Claude's
row, then confirmed Revoke Access. The shared AI Connections panel showed ChatGPT Connected and Claude
Revoked. The independent database read found zero live Claude Grants and
zero active Claude Refresh Tokens. The issued Claude Consent was revoked
and the retired Grant had no child credentials or codes. ChatGPT retained
one live Grant and one active Refresh Token.

In the same conversation ChatGPT reported HTTP 200 and the empty Trip list
after a new query. Independent PostgreSQL recorded one additional
ChatGPT refresh rotation and preserved the live Grant and active family.
There were no business writes. The Claude chat subsequently displayed a real
authentication-required tool card. A fresh Email OTP and formal Consent
automatically returned to Claude and resumed the original empty-list query.
The database observed the new live Claude family alongside ChatGPT.

### Same-account reverse-direction live revoke

With both real Clients authorized for the same synthetic Trip.XO Account,
the user opened the ChatGPT management ellipsis on physical QA1067 and
confirmed Revoke Access. The iPad then showed ChatGPT Revoked and Claude
Connected. Independent PostgreSQL found zero live ChatGPT Grants, zero
active ChatGPT Refresh Tokens, and the issued ChatGPT Consent revoked.
Claude retained one active Grant and one active Refresh Token. A new
read-only request in the existing Claude conversation used the actual
List trips tool after one platform-level tool confirmation. The expanded
tool response showed HTTP 200 and the expected empty list. The same
database read still showed one live Claude family.

A new request in the original ChatGPT chat displayed the platform's reconnect
card. After Email OTP and one fresh Consent, the browser returned to the
same chat and it reported HTTP 200 with the empty Trip list. The database
confirmed one new live ChatGPT family and one live Claude family. The
retired ChatGPT Grant and its revoked Consent remained retired, with no
child credentials or codes. No Trip or other business write was requested.
Together the two directions prove first-party Revoke Access isolation on
the Sydney isolation candidate. Claude's platform Disconnect remains a
separate compatibility gate.

### Claude Disconnect after revocation discovery correction

[PR #592](https://github.com/xoery83/OTR-mobile/pull/592) was installed on
Sydney isolation at Main `a48c3e7875f1cc2b4246cda2573453b21be7a6fe`. Both
public discovery documents returned the issuer's revocation endpoint and
the same client authentication methods and signing algorithms as the token
endpoint, including the registered public Client method. All nine ingress
checks passed.

Claude Disconnect first showed Not connected on the existing Connector
while its current Grant and Refresh Token remained live. On the same
independent Free account, the tester then removed the disposable Connector,
added it again from the exact Remote MCP URL with the approved public Client,
completed real Email OTP and Consent, and returned to a new Connector
showing 59 discovered tools. One live Claude Grant and Refresh Token and
the ChatGPT peer family were present. On the new Connector, Disconnect
again changed Claude to Not connected. Immediate and delayed independent
PostgreSQL readback kept both families active. A 42-second observation
window spanning the action contained zero exact-route revocation response
events. Nonexistent-token controls on the same public Client returned HTTP
200 and produced exact-route events before and after the window.

This leaves platform-side revocation unverified after a new Connector
installation on the corrected candidate. Claude's backend discovery cache
and off-route transport were outside the observation. QA1067 Revoke Access
then removed the remaining synthetic Claude family's access and refresh
authority while the ChatGPT peer retained its live family. No business
data was changed.

### ChatGPT finance and first-account Expense

The real private ChatGPT read recorded NZD with zero Expenses and Settlements,
matching independent PostgreSQL readback for the same isolated Trip. That
establishes the empty Ledger case. It does not exercise non-empty totals.

ChatGPT then showed a platform approval for the Expense tool explicitly in
PREVIEW mode. After Allow once, the server rejected the proposed NZD 18.40
draft expense because the participant display-name snapshot was blank. The
same linked person was selected as payer. No validated digest or Apply
followed. Independent PostgreSQL found one linked member with blank Trip and
Profile names, and zero Expenses. That result is consistent with the empty
name from Profile bootstrap and the installed Trip creator trigger's
NULL-only Owner fallback.

The isolated candidate `8a74fd23d` includes the Expense tool discovery
hint for an unnamed verified Ledger member. The same natural-language
request in the original ChatGPT conversation was rejected again for a
blank participant snapshot. The retest produced no validated digest or
Expense write. A repeat in a fresh chat and deterministic Consumer handling
of a blank roster name remain open.

The QA1066 self-name editor could not load in isolation. The isolated
companion and database do not mount the existing ordinary self-nickname
port. Keep the Expense and repeated-confirmation checkpoints open.
Use the existing joined-member display-name rules to resolve the blank
input. Preserve stable Person identity, permissions and the original
Expense schema. Do not invent a user's name in the Consumer prompt.

### Fresh ChatGPT Expense on the unified issuer

A private ChatGPT Beta Test conversation created a new synthetic Auckland
Trip for the independent Account. PostgreSQL found one Trip Create receipt,
one linked owner with a blank Trip and Profile display name, no other
members, and zero Expenses. A separate fresh conversation requested the
NZD 18.40 Lunch by natural language. The server validated one unchanged L1
Preview while the database still had zero Expense rows and receipts.
ChatGPT presented the member as the Trip owner without inventing a name.

After a separate save request and one platform confirmation the same
operation returned HTTP 503. Receipt recovery returned `UNKNOWN` and no
receipt. Independent PostgreSQL still found zero Expense rows and
idempotency receipts. No Apply was replayed. Candidate diagnostics recorded
`expense_execute` with SQLSTATE `23514`. The conversation reported the
literal submitted category as `FOOD`, which is outside the installed
`expenses_category_check` values. Production-style PostgreSQL logging did
not expose the failed constraint name in that request. This result locates
a preflight gap and does not prove a successful live Expense write.

The risk preflight now enforces the same lowercase Ledger category IDs
on authored create and update values. The regression covers both Preview
and Apply, rejects the uppercase value before owning dispatch, and
preserves the explicit lowercase value in Preview. The original
`UNKNOWN` operation stays intact. A different legitimate synthetic
Expense is required for the next live Apply qualification.

### Expense category guard and bidirectional Expense round trip

On isolation `a48c3e787`, a separate NZD 4.50 Auckland bus fare used the
verified lowercase `transport` category, the existing unnamed Trip owner
as payer and sole participant, an EXACT split, DRAFT and EXCLUDED.
ChatGPT applied the final valid Preview once. Independent PostgreSQL
found one Expense and one matching typed APPLIED Create receipt at
revision 1. The owning create helper recorded its separate internal receipt
for the same single object. The original Lunch command had no receipt.

ChatGPT then previewed and applied a title-only update on the same Expense.
The database matched the second typed APPLIED receipt to the original
update operation and confirmed revision 2 with unchanged amount, category,
occurred time, payer, split, DRAFT and EXCLUDED. QA1067 was already on that
Expense detail. One-second captures before and after platform confirmation
show the old title in frame 05 and the new title in frame 06. Frame 06
completed within 4.920 seconds of the timestamp recorded immediately before
clicking Allow once. This is a conservative upper bound covering the
network, owning access, local installation and render. There was no
device interaction during that interval.

[PR #594](https://github.com/xoery83/OTR-mobile/pull/594) passed Auth CI
and independent review and was installed at isolated Main `acf02d233`.
A new ChatGPT validation-only request for a different synthetic snack with
literal `FOOD` returned `EXPENSE_CATEGORY_ID_REQUIRED` with the canonical
list, without a digest or Apply. The database found no receipt for that
attempt. The later Native-only edit added a title suffix to the same bus
fare. PostgreSQL matched one additional typed APPLIED receipt and revision
3 with the same captured business fields. A new ChatGPT read that did not
supply the suffix reported the revision 3 title, NZD 4.50 and `transport`
with HTTP 200. There was one Expense throughout the two title edits.

## Claude isolated Consumer observations — 12 December 2026 NZDT

On isolated Main `67e77cd36`, the Owner's existing Claude Free account created
its first Trip.XO Custom Connector for this issuer. The independent synthetic
Trip.XO Account completed Resend Email OTP and one Consent, and Claude's new
conversation used List trips to read its empty trip list. On `045f9690e`,
a later natural-language Trip preview produced an actionable diagnosis: the
model sent two different operation UUIDs and neither attempt wrote data.
After guided correction, one Apply created one Trip and one receipt. The
same Claude account previewed and created a P3 stay with address, schedule,
hotel policy times, room, notes and group sharing. Its Get read back those
fields and PostgreSQL independently matched the original APPLIED receipt.

Claude displayed approval buttons for both read and write tools. Each
observed permission prompt was handled with “Allow once”. This records the
default interaction exercised with that setting and does not infer how
“Always allow” behaves. The P3 checkout-time update used the same connection
and pre-replacement preview after `61a099aac` replaced the isolated container.
Claude and the App API read version 2 and the original APPLIED receipt. A fresh
first-party sign-in could also display authoritative Claude CONNECTED through
the Reader. No platform refresh or revoke was inferred from that result. In the
next expense conversation, Claude Free hit its quota before Preview and its
page reported 15:10 NZDT. No Expense Apply was submitted.

The isolated PostgreSQL readback later found the prior Claude Grant and one
unconsumed Refresh Token artifact still present. The 3,600-second
identity and effective Grant binding had both expired, with no live Access
Token or fresh observation. Reconnect through formal Consent after the
quota opens. Exercise actual platform refresh before the new binding
expires. This readback did not submit the platform's Refresh Token.

A loopback qualification exercised the real provider token endpoint with
in-memory synthetic Grants and tokens. With stored
Refresh Token expiry still in the future and authoritative usability
expired, the endpoint returned HTTP 400 `invalid_grant`, emitted no
Access Token and did not consume the Refresh Token. A separate current
authority control returned HTTP 200, rotated to a new token pair and
retained the same Account, Client and exact Resource when the refresh
request omitted Resource. Injected authority unavailability returned
HTTP 503 `temporarily_unavailable` before token consumption. The same
synthetic credential rotated after the dependency recovered. Auth
qualification runs the packaged issuer and authority logic with synthetic
bindings, Consent and session continuity. Real Claude and ChatGPT refresh
remain open.

### Physical iPad and existing ChatGPT control

The signed QA1063 isolation build (`art.xoery.otr.mcpqa`) completed ordinary
first-party Email OTP on an iPad Air 5. The original QA1055 build
(`art.xoery.otr`) remained installed. The same synthetic Account saw the
Claude-created Trip and the P3 stay with checkout at 10:30, hotel policy
times, room and address. This was a read after the commit. Foreground
commit-to-render timing remains unmeasured on this candidate.

Settings and Import both opened AI Connections. By this device check the
isolated database contained one Claude Grant binding and no fresh connection
observation. The Native Claude row displayed no Connected badge. Earlier,
the same Account had received CONNECTED from the first-party API while the
observation was fresh. From Import, opening the Claude row in Safari then
returning to the App kept the same composer and its synthetic text draft.
Attachment retention and a fresh Connected badge remain open on QA1063.

A Native attempt to rename that P3 stay returned to the detail with the
original name. Independent PostgreSQL reads confirmed a single Item still
at revision 2, the original property name, and the same two APPLIED
receipts. The isolated device SQLite contained one matching
`SET_ITEM_TEXT` queue entry in `DEPENDENCY_BLOCKED`, with zero dispatch
attempts and no predecessor operation recorded. The tester sent no repeat.
The focused P3 editor, hosted editor and stay repository suites passed 92 tests.

[PR #560](https://github.com/xoery83/OTR-mobile/pull/560) fixed the Native
dispatch gate for the signed isolation origin. On the same iPad and same
synthetic Account, signed QA1064 from exact Main `ff27fb026376` updated the
isolation bundle in place. Before the upgrade, the original queued intent had
zero attempts and no server receipt. After launch, with no new form
submission, isolated PostgreSQL matched the original operation and intent
digest to one APPLIED receipt. The same P3 Item advanced from revision 2 to
3, with the edited Item title, original property name, and 10:30 checkout.
A separate first-party Email OTP session read the updated Collection and
original receipt over HTTPS. The address and notes remained present. At that
time the Reader returned Claude EXPIRED and ChatGPT UNAVAILABLE. The test
logged out only its first-party session. The existing QA1055 bundle remained
installed. An actual Claude tool read of revision 3 and timed foreground
MCP-to-Native sync remain to be verified.

The physical iPad capture preflight produced four timestamped DeviceHub
frames at one-second cadence, without a write or device interaction. The
isolated PostgreSQL server has transaction commit timestamp tracking disabled.
For a timed write, use the persisted receipt timestamp assigned before the
database transaction commits as a conservative start bound. Bracket the
server clock against the capture host before and after the write. Calculate
the upper bound as first changed frame end minus the new APPLIED receipt
timestamp, plus the upper server-minus-Mac offset across both probes and a
clock-drift allowance. Check wall time against monotonic time during capture
and invalidate the result if the clock steps. A timed marker before dispatch
on the capture host can also provide a conservative monotonic bound. A
result is eligible only if the upper bound is at most 15 seconds. The
preflight alone establishes no elapsed time for an MCP write.

### QA1065 iPad Import attachment return

On the physical iPad, QA1064 retained the synthetic note through Safari
return but left the PDF tray and Trip target hidden in the old editor
state. [PR #564](https://github.com/xoery83/OTR-mobile/pull/564) fixed the
shared return handler used by the Import sheet header and its native child
return. The regression includes a delayed keyboard event on the AI page.

Signed QA1065 at reviewed head `cc3ecbcc43a2` updated the isolated bundle in
place on the same iPad. Its source tree matched merged Main `7f025657f12f`.
The existing draft reopened with its local PDF, note and selected synthetic
Trip. With the note field focused, the tester opened Import → AI
Connections → Claude in Safari, used the system Trip.XO return link, and
went back from AI Connections to the composer. The same note, Trip target
and one PDF card reappeared. The card opened the original one-page
synthetic PDF in the Native preview. Nothing was submitted. This checks
this Import draft and the Safari return on physical iPad. Claude platform
authorization and provider connection-state refresh remain separate.

### QA1065 iPad synthetic Account switch

The same signed isolation build used Manage Accounts → Add / Sign In
Another Account with a fresh synthetic email and real OTP. The second
Account opened the signed-in empty My Trips view and a clean Import
composer. The first Account's Trip, PDF and note were absent. Neither
provider in the AI Connections sheet showed Connected. Independent
PostgreSQL readback found two verified identities. The first Account had
one existing OAuth binding with no fresh observation. The second Account
had zero bindings and zero observations.

Signing back in to the first Account using its own OTP restored the
original Trip and its previously staged PDF and note. The original provider
row still showed no Connected badge while its authority was expired. This
checks Account data and presentation isolation on QA1065 with the two
observed OAuth states. Cross-client testing with simultaneous live grants
and a fresh physical Connected badge remain open.

The first test email entry dropped a domain separator during DeviceHub
keyboard forwarding. It left one unverified provisional signup in the
isolated Auth database. The malformed domain did not resolve during the
subsequent DNS check. The corrected run required an exact screen-read
match to the approved test mailbox before requesting OTP.

### QA1065 physical iPad offline cold launch

On 12 December 2026 at 13:00 NZDT, the wired physical iPad entered
Airplane Mode with its Wi-Fi disconnected. CoreDevice terminated and
launched the isolated signed QA1065 bundle `art.xoery.otr.mcpqa`. My
Trips opened with the existing session and cached synthetic Trip. The
Trip showed the existing P3 stay. Its Import composer retained the
same note, selected Trip and staged PDF card. No import was submitted.
The Airplane icon was visible through these screens. Wi-Fi was restored
and verified afterward. This covers an existing local session and
cached data on QA1065. It does not establish an expired-session or
Apple/Google sign-in result on this build.

In a fresh desktop chat on the existing private Trip.XO plugin, a read-only
connection check returned `OTR_CONSENT_REQUIRED`. That plugin points to the
existing Shared DEV path. This control did not exercise the isolated issuer
or change an authorization. Separate isolated results appear in
[the ChatGPT case](#chatgpt-isolated-consumer-and-qa1066-ipad) and
[the independent Claude case](#claude-free-independent-first-connection--12-december-2026-nzdt).

## Native V4 private Consumer checkpoint — 9 December 2026 NZDT

| Surface | Verified | Open |
| --- | --- | --- |
| Prior private Consumer | Install reached an OAuth URL with both authorization and resource on the previous temporary tunnel. The hostname returned NXDOMAIN. | Keep its historical evidence with the original environment. |
| Sydney | `/mcp` returned the protected-resource challenge. The issuer advertises authorization code, S256 and refresh. The existing Sydney-bound private App returned the normal OTR Consent challenge for the synthetic account. | Exact authorization, refresh, revoke and account isolation through the installed ChatGPT plugin. |
| Private Trip.XO plugin | Private release and ChatGPT plugin page verified. Owner reported completing Google login and observed tool discovery followed by a real tool call returning `OTR_CONSENT_REQUIRED` without a visible link. | Complete OTR Consent, confirm Account binding and read an authorized Trip. |
| Native | Both entries share provider management and the build-scoped ChatGPT entry. The physical iPhone returned to Import with its text draft intact. The candidate queries on entry, refresh, account switch and return. | Verify attachments separately, configure reviewed provider bindings, and verify authoritative status with the same Trip.XO Account in Native and ChatGPT. See [Auth contract](MCP_AUTH_CONTRACT.md#native-connection-status--private-consumer). |
| ChatGPT R1–R5 and Claude | Test scope follows the frozen Beta capability matrix and risk delta. | At this checkpoint, independent new-user runs were pending. The [later Claude Free case](#claude-free-independent-first-connection--12-december-2026-nzdt) passed manual setup and empty-list read. ChatGPT private distribution stays a separate gate. |

## Claude Free independent first connection — 12 December 2026 NZDT

The independent Claude Free account had zero custom connectors. The existing
owner's share link opened the Claude directory with no Trip.XO details or
installation action. The independent account then added the isolated
`https://mcp-consumer-qa.xoery.art/mcp` custom connector using the approved
public Claude OAuth client and no client secret. Claude detected OAuth.
[Anthropic remote connector setup](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp).

The Trip.XO authorization page requires an existing Trip.XO Account. It
rejected OTP initiation for the unregistered synthetic email. First-party
registration through the public isolated Auth endpoint then sent a real
Resend Email OTP, confirmed the new Account and read Claude NOT_CONNECTED.
The initial first-party session was revoked before OAuth. Using the same
Account, the Claude-launched browser flow sent its own OTP, presented one
Trip.XO Consent screen, returned automatically to Claude and displayed
Connected with 59 discovered tools.

In a fresh Claude conversation, the user asked to see trips they could access
without supplying tool names or internal IDs. Claude searched for a tool
once and prompted once for platform approval. Selecting Allow once ran one
`list_trips` call with `lifecycle: ALL`. Tool detail showed
`otr.trip.list`, HTTP 200 and `{"trips":[],"nextCursor":null}`. Independent
read-only PostgreSQL confirmed one verified Account, one active Grant bound
to the exact Claude Client and canonical MCP Resource, one fresh observation,
zero other active Client Grants, zero memberships and zero owned trips.
This case ran against isolated runtime `8a74fd23d`.

After all Access Tokens for this Claude Grant expired naturally, the
independent PostgreSQL baseline had zero usable Access Tokens, one active
Refresh Token and zero consumed Refresh Tokens. A second fresh conversation
requested the same read. One Claude tool approval was shown. Claude completed
the tool with HTTP 200 and the empty result without reopening Trip.XO login or
Consent. The same bound Grant then had one usable Access Token, one active
Refresh Token and one consumed Refresh Token. This proves live Claude refresh
rotation and reuse of the original authorized resource. The wire refresh
request body was not observed. No timing breakdown was collected.

This passes independent Free custom setup, first formal connection, empty
account read and automatic refresh. The user still needs to add the connector
manually and have a Trip.XO Account. App-initiated zero-setup installation, this
independent user's physical-device status, revocation and reconnect remain
separate checks.

## Claude First independent account — 11 December 2026 NZDT

**GO for Free connector setup preparation. BLOCKED at Shared DEV OAuth
resource admission.** On current Main `43654578c2e1`, the existing managed
runtime has a persistent deployment, no fixed Account, Trip or historical
Session, and no legacy QA override. Ordinary authorization, token and Consent lifetimes still apply. Its one
exact client/callback pair is ChatGPT, and the Auth Reader config has no Claude entry. The current resource
server will reject a Claude client even if the issuer can start authorization.

A fresh unauthenticated authorization request with a new S256 challenge, the
existing Claude public client and the exact Anthropic callback returned HTTP
302 to official Sydney Consent with a new pending authorization. No login,
decision, token exchange, grant or business call was performed. The resource
and issuer discovery advertised the exact resource, S256, refresh,
`offline_access` and no dynamic registration endpoint. This verifies current
client/callback recognition at the issuer's authorization entry. Issued and
refreshed token audience for this client remain unverified. Do not reuse any
finite prior Claude grant.

The current runtime already has a platform-neutral registered-client mode.
Target a standard issuer-backed OAuth flow that verifies client registration,
exact client–callback binding, account, active grant and the authorized MCP resource on
code exchange and refresh. Keep the Native provider status mapping
separate from MCP access. An identity token or an issuer client registration
alone does not confer MCP access, and the provider row must not infer a
connection from that data. A live Sydney catalog readback confirmed the historical hook function still
matches the original ChatGPT client and does not match Claude. The deployed
Auth Session relation has no resource column. This checks the installed
definition and schema, without observing a Claude-issued token or asserting
which hook is invoked by a particular request.
The live issuer binding and callback safety of the unpinned path need
Auth-owned qualification before changing Shared DEV. Preserve the same
business ACL, exact resource audience, current scopes, replay/revocation
rules and separate trusted L3 approval. No DCR or issuer replacement.
See the [owning issuer evidence](../ops/mcp-resource-audience-20261130/HANDOFF.md)
and [upstream resource-binding status](https://github.com/supabase/auth/pull/2894).

The issuer qualification reproduced the upstream migration collision on an
upgraded local database. A release-based candidate with a unique migration
number passed the OAuth Server suite. A separate resource-only issuance
experiment passed public-client S256 exchange, refresh and both issuer
identity reads. Exact Sydney rollout and first-party endpoint isolation
remain open. [Issuer qualification evidence](../ops/mcp-resource-audience-20261130/HANDOFF.md#claude-issuer-qualification--11-december-2026-nzdt).

### Claude Free setup after Auth readiness

1. Use a fresh Claude Free identity with zero connectors in macOS web.
   Free provides one custom remote connector. In Customize → Connectors,
   choose Add → Custom → Web or Add custom connector.
2. Name it Trip.XO and enter `https://api-dev.xoery.art/mcp`. Select OAuth
   and **Your own OAuth client**. Enter the existing public client
   `d2b8167f-ee42-4ac1-b5ef-4dc003c0d141`, with no client secret.
   Its exact registered callback is `https://claude.ai/api/mcp/auth_callback`.
   Do not add headers or use automatic registration.
3. Use a separately registered ordinary synthetic Trip.XO Account. Create it
   in Trip.XO first when using Email OTP, since the Consent OTP path does not
   create users. In Claude, Connect, authenticate, review the actual permission
   request and return by the formal callback. Do not send any credential,
   OTP, ID token or consent URL in chat. Capture UI interactions only after
   removing sensitive information. Start a fresh conversation and enable the
   connector there if required. Ask to list the trips you can access.
   Record the actual discovery and calls before claiming a pass.

[Anthropic custom connector instructions](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)

### Evidence to attach to the existing R1–R5 and 103-Capability records

- **Connection/R1:** exact Account and Claude Client identity, install/start
  clicks, consent count, callback, tool list/schema, legitimate Trip read,
  token refresh and no cross-provider inference. Use natural-language prompts.
- **R2/R3:** representative full-field P1–P6 plus Expense writes and edits,
  with Ledger and Settlement reads according to the frozen contract. Record
  exact Preview/Digest, risk tier, revision, original Operation, unique Receipt,
  owning Backend readback, no duplicates and reverse Native-to-Claude read.
  Time server commit to visible foreground Native render on one aligned clock
  including discovery, Reader, SQLite and rendering, with an acceptance
  threshold of ≤15 seconds. Keep Shared DEV writes
  serialized and attach per-case evidence to the existing field matrix.
- **R4/R5:** separate ordinary role Accounts, PRIVATE/Selected boundaries,
  revoke and cache denial, timeout, refresh, CAS conflict, UNKNOWN and
  original Receipt recovery. No blind automatic POST retry. Keep L3 approval
  independent. On QA1053, routine Claude chat handoff does not arm a Reader
  refresh. Verify revoke/reconnect via the Auth-owned service before accepting
  a persisted tag as evidence. Test both Settings and Import and preserve drafts.
- **Surfaces and metrics:** first configuration on Mac web, reopen and run
  independent cases on iPad and iPhone. Record Claude-only prompt/approval
  counts, end-to-end and available component times, discovery/guide calls,
  duplicate reads, user inputs, write calls and failures. Metrics absent from
  the host should be marked unavailable. Current R1–R5 and device timings
  for the new Claude identity are NOT RUN.

Validation on Main: 70 tests from the managed runtime, Native authorization
and direct read MCP suites passed. The independent Auth code review confirms
the issuer/resource prerequisite and the exact existing runtime blockers.
ChatGPT's private distribution block stays scoped to that platform. No
Shared DEV configuration or Grants were changed.

## Sydney refreshed-bearer status rollout — 11 December 2026 NZDT

Owner-approved [PR #493](https://github.com/xoery83/OTR-mobile/pull/493)
merged as `bc1d2a738c77b5c7510dde02b06b3277f0ab08df`. The approved
transaction installed before the matching Writer. Database readback found
RLS enabled, the original 12 explicitly granted columns, the isolated
proof column and the observer function. The gateway had no table-wide
access or direct SELECT on Auth sessions. The new Writer
`7bde22a2fe5598e13bbd24702323de734785f604530e20f469be92b335b25271`
was healthy with both runtime asset hashes verified. The prior Writer
was retained stopped for rollback. Public health, resource discovery and
Consent returned 200. Anonymous MCP and connection Reader returned 401.
Authenticated refreshed-bearer status and Native UI readback were still open at this checkpoint. See the QA1054 verification below.

**Post-deploy controls.** The existing synthetic C04 Codex connection
returned the expected Account from a normal context read in 2.129 seconds.
The same Account and verified client had one current approval, an unexpired
original bearer snapshot, zero issuer refreshes after Consent and zero new
proofs. This is a positive baseline check and a wait for natural issuer
refresh. The observed snapshot had about 39 minutes left, with about 2.5
additional minutes before business Consent expiry. No grant, token TTL or
authorization setting was modified.

On physical iPad QA1053, ChatGPT's independent account hit `Plugin not found`
on a fresh launch from the Native AI Connections sheet. Returning to the App
reopened the same sheet over My Trips and left the ChatGPT connected tag
absent. First install and OAuth remain blocked at private distribution.
The live C04 control used Codex and does not establish a positive iPad
ChatGPT return. The Claude resource-binding upstream change remained open
at the time of this check. The issuer/resource admission prerequisites above
still apply.

The post-deploy Auth and managed MCP suites passed 65 tests.

**Independent first-party verification.** Using the publishable key from
Sydney's current public Consent config and one normal registered QA email
OTP, an independent first-party session verified the exact C04 Account.
The Auth-owned Reader returned HTTP 200 in 357 ms with ChatGPT CONNECTED
and Claude UNAVAILABLE. This happened while the original snapshot bearer
was still valid. The later QA1054 verification below covers the refreshed
bearer and positive iPad tag. Only the newly established first-party QA session was closed;
its refresh revocation was confirmed.

The same first-party session read the exact revision-2 P6 object (HTTP 200,
733 ms), including the appended Trip note. It also matched the original
Operation, receipt ID, receipt hash and APPLIED outcome (HTTP 200, 177 ms).
A grouped assertion initially failed. A later field-by-field control
matched 18 of 19 groups and located the difference: the first-party Item
omitted `details.category` while MCP returned stored `POI`. A prior
diagnostic attempt had stopped before verifying identity.

[PR #496](https://github.com/xoery83/OTR-mobile/pull/496) restored that field
in the owning Core projection. The category test reproduced the failure and
passed with the fix. The full local projection suite retained a pre-existing
P5 fixture validation failure unrelated to the projection. Independent review
and [Auth CI](https://github.com/xoery83/OTR-mobile/actions/runs/48717423097)
passed on the exact code. Main `401b83157a57718ff557e032eff48ba56faba658`
was deployed by replacing only the Capture runtime asset
(`76278b21898b1197c1dd9a1fd123c542019ee202475602b97d3236d29b3eb240`).
Writer `19b5c092bd0be4067aad1bceee4d59de3a28b72bf22ca793c9832734ceefd0ce`
was healthy, with the previous Writer stopped and retained. Public health and
discovery returned 200, and anonymous MCP and connection status returned 401.

An independent normal QA login after cutover matched all 19 business field
groups on the existing P6 revision 2 (HTTP 200, 579 ms) and the original
APPLIED receipt (HTTP 200, 188 ms). The exact C04 Reader returned ChatGPT
CONNECTED and Claude UNAVAILABLE (HTTP 200, 435 ms). The first-party QA
session was closed with its refresh revoked. No business write was submitted
during these readbacks. Native rendering, update timing and refreshed
consumer-bearer evidence remain open.

## QA1054 refreshed ChatGPT client and physical iPad status — 11 December 2026 NZDT

After the ordinary C04 email sign-in on QA1053, Settings → AI Connections
→ ChatGPT → App yielded HTTP 200 (212 ms at the Writer) with no tag.
React Native's AbortSignal lacked `throwIfAborted`, reproducing the discarded
result in a focused test. [PR #497](https://github.com/xoery83/OTR-mobile/pull/497)
uses the compatible cancellation check and preserves account isolation
and the existing request cadence. Independent review, 47 focused tests,
typecheck and [Auth CI](https://github.com/xoery83/OTR-mobile/actions/runs/48719553768)
passed. Signed QA1054 matches Main `6c4ad2b4e06fc5db249849621d4c2fa9571d7094`.
It was installed in place on the same physical iPad. QA1053 is retained.

At 05:26:55 UTC the Sydney catalog showed one current C04 Consent,
an expired original bearer snapshot, one issuer refresh after Consent
and one persisted refreshed-bearer proof. No provider token was extracted
and no lifetime was changed. The existing Codex connection for this
ChatGPT Client read the same P6 revision 3 in 2084 ms. A separate ordinary
QA first-party login read the Reader in 281 ms with the exact C04 Account,
ChatGPT CONNECTED and Claude UNAVAILABLE. That separate session was closed.

QA1054 Settings → AI Connections → ChatGPT → App showed the ChatGPT
Connected tag at 05:28:33 UTC without an Account change. Import → AI
Connections used the same verified C04 evidence and showed the tag at
05:29:13 UTC. One external handoff from Import returned to the same
Composer with the same unsent synthetic text and target Trip. This sample
used a text draft. Attachment and distinct App-first install acceptance
retain their own scope. The external Safari identity was the existing
independent test identity; the positive Native status derived from the
authorized C04 ChatGPT Client connection exercised through Codex.
[Settings result](acceptance/NATIVE_V4_IPAD_QA1054_SETTINGS_CONNECTED.png).
[Import result](acceptance/NATIVE_V4_IPAD_QA1054_IMPORT_CONNECTED.png).
[Import draft after return](acceptance/NATIVE_V4_IPAD_QA1054_IMPORT_DRAFT_RETURN.png).

## C04 foreground P6 note update — 11 December 2026 NZDT

On physical iPad QA1053 the tester entered the synthetic C04 email and the
authorized operator completed one email OTP on the stock Trip.XO sign-in
screen. The existing synthetic C04 Trip and P6 Activity opened on the
iPad. At revision 2, the Activity detail showed the authored time and
zone, venue/address, entry location, session label, separate admission
and Trip notes and whole-group participation.

While the same detail stayed foregrounded and with no iPad interaction,
the authorized Codex MCP connection previewed and applied one non-destructive
L1 notes-only edit. Preview took 900 ms and used operation
`425ccb73-1a19-417e-bc39-d7cbb6cbe383` with digest
`dff5e848b27dfac02cbc479d73348fcddd9551138b090f87f752a55bcab0cdff`.
Apply took 1990 ms, changed just the existing Item from revision 2 to 3,
and created no objects. The original APPLIED receipt
`f819a962-b28d-4793-abf2-038ff95e83ca` was recovered in a separate call with
exact receipt hash `e0cc6cedbbf494e43561a4084c504a52456d90eff2460890704ecddbf191206b`.
The MCP read changed only description and revision. Independent first-party
readback matched all 19 business field groups (356 ms) and the exact receipt
(132 ms), both HTTP 200. Its separate first-party QA session was closed.

The receipt committed at 05:21:07.611405 UTC. Timestamped consecutive
DeviceHub captures showed the old note in frame 026 (05:21:09.356873 to
05:21:09.500791) and the appended note in frame 027 (05:21:09.806173 to
05:21:09.943873). The conservative upper bound is 3.42 s including up to
1.087 s of database/Mac clock offset bounded by the bracketing request
timestamps. No manual refresh, navigation, or background/foreground cycle
occurred within the capture window. This passes the 15-second target for
this Codex-to-Native P6 sample, covering actual rendered visibility.
Independent ChatGPT/Claude consumer runs, other fields/families and the
reverse update remain separate.
[First visible iPad frame](acceptance/NATIVE_V4_IPAD_C04_P6_FOREGROUND_NOTE.png).

## Owner private ChatGPT web P6 read, write and iPad visibility — 11 December 2026 NZDT

This control used the existing installed personal Trip.XO plugin in the real
desktop ChatGPT web client. The plugin was marked Connected and its backend App
was still named OTR DEV QA (openid). The first-party account association was
the existing synthetic C04 Owner QA. No permissions, scopes, private audience
or plugin identities were changed.

In a fresh conversation opened with Try in Chat, an ordinary read-only prompt
named the synthetic Trip and Activity, with no tool names, schemas or UUIDs.
ChatGPT returned the same P6 Item at revision 4, including Native's updated
session label, both authored clocks and zone, venue and address, entry,
admission note and the three original Trip-note lines. The Writer observed
one call each to guide, Trip list, Trip detail, Item search and Item detail
(165, 443, 634, 316 and 371 ms). The final tool completed about 15 seconds
after send. The UI reported 15 seconds of thinking, and completion was
first captured about 33 seconds after send. No approval, clarification,
consent interaction or write occurred. This qualifies the P6 Native-to-ChatGPT
web reverse read for the existing Owner installation.
[Observed ChatGPT fields](acceptance/NATIVE_V4_CHATGPT_WEB_P6_REVERSE_FIELDS.png).

In a separate fresh private ChatGPT conversation, one natural-language request
appended a single line to the same Activity's Trip notes. ChatGPT selected
the original write tool in PREVIEW mode and then used the unchanged call,
operation and digest in APPLY. Both platform cards required confirmation, and the operator selected Allow
Once each time. Both displayed the warning about risk and approval instructions
in the tool description. Standalone read-only preview was not invoked. Two platform
confirmations were needed; the single-confirmation UX therefore failed this
case. No new Trip.XO Consent, clarification or trusted L3 approval was needed.
The private plugin metadata remained USER/PRIVATE. The plugin update path
preserves App-owned naming and configuration; a supported way to refresh
this existing App-backed connection's tool definitions is still unverified.
[Apply card after the separate Preview confirmation](acceptance/NATIVE_V4_CHATGPT_WEB_P6_APPLY_CONFIRMATION.png).

| Observed measure | Result |
| --- | --- |
| Writer tools | 9: guide, Trip list and detail, Item search, capability schema, item detail before write, Preview, Apply, item detail after write |
| Preview / Apply on Writer | 144 ms / 830 ms, both HTTP 200 |
| Total Writer response duration | 3153 ms across all nine calls |
| Submission to final rendered answer | First final capture 220.35 s after Send, including two manually inspected approval cards |
| Model tokens and database-only time | Unavailable |

Preview bound operation `b87a291e-3c65-4e10-9a72-fb8c6d320e41`, Base
revision 4 and digest `0b8575e1c615a768271e7d727f35009fd4dd158e60485d0fb5989c3ddf299733`.
The one L1 Apply recorded one changed Item and zero created. The original
APPLIED receipt `16a6b206-6869-44fa-bafb-41568365cef7` matched the independently
read ledger record and separate operation lookup. Its SHA-256 was
`d0ac958659a3a5b95b2f27065fa2ea9736236f1ed730fd5b7cc3cdb25bd7f615`.
A normal first-party Account session independently matched all 19 business
field groups, revision 5, the full original note plus one new line, and
the receipt (HTTP 200, 279 ms Item and 147 ms receipt). The Item audit had
just one changed field-state leaf, `itinerary_events.description`.
That first-party session was closed with refresh revocation verified.

The server committed at 05:48:31.080164 UTC. Consecutive DeviceHub frames
125 and 126 showed old and new notes respectively. Frame 126 completed
at 05:48:37.710324 UTC on the Mac. Database/Mac clock probes had
overlapping bounds, including a conservative 1.1-second upper offset.
The first visible render was within **7.8 seconds** of commit with no
manual refresh or iPad interactions. This qualifies one actual
ChatGPT-web-to-physical-iPad P6 field edit. Other families, independent
new-user installation and Claude remain separate.
[First visible iPad frame](acceptance/NATIVE_V4_IPAD_CHATGPT_P6_FOREGROUND_NOTE.png).

## C04 Native-to-MCP P6 reverse update — 11 December 2026 NZDT

On the existing physical iPad QA1054 C04 Trip, the operator opened the
same P6 Item in the regular editor, appended ` encore` to the
session label and saved once. The Item stayed the same. The iPad settled
on `Evening Tour encore` with the previous venue, time, entry and admission
note. The Sydney command ledger confirmed APPLIED at 05:33:34.940670 UTC,
revision 3 → 4, one changed Item and zero created, with operation
`599c8330-f780-43b9-999c-a0da565f5da0` and original receipt
`fd46a735-48df-413d-9b4f-a0619c347580`. The command was
`SET_ACTIVITY_DETAILS`.

The existing Codex connection first returned `OTR_CONSENT_REQUIRED` before
business dispatch because the prior business Consent had expired. The
authorized operator reopened Trip.XO's managed Consent for C04, completed
one normal OTP and made one Allow Connection decision. The original
C04 connection then read the same P6 Item in 1333 ms (HTTP 200). The full
DTO differed only by revision and `details.sessionLabel`. A distinct
original-operation lookup took 1021 ms (HTTP 200) and matched receipt hash
`c3dac64ba0edad05c3faaae0f4c16ece65562bcae586ce77c99d334ed81c3017`.
The Item audit changed only the field-state entry for
`trip_activity_details.session_label`, its revision and update time.
Other fields, including the separate Trip note and admission data,
were preserved. This closes the same-Item reverse direction for this
Codex-client sample. ChatGPT and Claude remain separate Consumer cases.
[Physical iPad readback](acceptance/NATIVE_V4_IPAD_QA1054_P6_REVERSE_SYNC.png).

## C04 P6 notes edit control — 11 December 2026 NZDT

Before the rollout, the authorized live Codex connector on the existing
synthetic C04 Trip previewed one L1 `SET_ITEM_TEXT` on
`a7c4f8b2-91de-4a35-8b26-33f8c6d921ea` at revision 1. It appended
one QA line to the Trip note. The Preview (0.962 s) bound operation
`534e8cf7-b9b1-4fc5-85da-d18b2c16b6f0` and digest
`8cd526b08ab42c4ddfb4c66320b134669f751b59b34289b78c60c2e588b9d48c`.
One Apply (2.162 s) returned FULL/APPLIED with receipt
`1347391f-ecde-407c-b237-ee448ed9652d`, hash
`a211599ac4cc2d7b97f75751ee9876b194ff5bc81de5fc0bcb9db6502836c8f3`,
one changed item and zero created. Separate original-operation lookup
(1.358 s) returned the identical receipt. MCP item read (1.544 s)
confirmed revision 2 with only the expected note change and owning
field-state change. The first-party login control stopped before readback
when a QA OTP did not arrive. Native visibility and foreground timing
were not measured.

## C04 returning connection read control — 11 December 2026 NZDT

The existing Codex trip integration was tested through the formal private
connection for the approved synthetic C04 Owner. The current Guide call
initially returned `OTR_CONSENT_REQUIRED` for both existing test links, without
business dispatch. The original C04 managed continuation opened the
branded Trip.XO page. One matched QA email OTP, submitted once, reached
the permission review for the same C04 Account. One Allow Connection
action showed success. The manual Return to ChatGPT button returned to
the correct site. The original C04 link then returned Guide 1.1.0 on
retry in 1.339 seconds. The separate Primary link was not renewed.

A separate read-only Writer configuration check showed that the persistent
deployment sets the same-session business Consent lifetime to 3,600 seconds
and disables reuse. This is separate from the upstream OAuth token lifetime.
The control did not inspect either link's prior decision or exact session,
so it does not assign a cause to the two initial consent challenges.

The first Trip list attempt after renewal surfaced an external transport
error with no result. Only the safe read was retried. It returned HTTP 200
in 1.951 seconds with eight visible active test Trips and no next page.
All following business calls targeted the existing C04 A QA choose-another
fixture and were serial, using the current Codex connector and the original
read contracts. No Trip data was changed.

| Read | Current response | End-to-end tool round trip |
| --- | --- | --- |
| P1 list | HTTP 200, 2 visible items | 1.822 s |
| P2 list | HTTP 200, empty list | 1.430 s |
| P3 list | HTTP 200, empty list | 1.293 s |
| P4 list | HTTP 200, empty list | 1.654 s |
| P5 list | HTTP 200, empty list | 1.183 s |
| P6 list | HTTP 200, 2 visible items | 1.056 s |
| Rich P6 detail | HTTP 200, SERVER_CONFIRMED, original revision 1 | 1.595 s |
| Expense list | HTTP 200, empty list | 1.944 s |
| Settlement list | HTTP 200, empty list | 1.570 s |

The existing rich P6 matched the original owning readback. It retained
the two 12 December 2026 civil clocks (18:00 and 19:15 Pacific/Auckland)
without resolved instants, QA Gallery and its authored address, East Door,
Evening Tour, POI, separate admission and Trip notes, GROUP visibility and
WHOLE_GROUP participation. All six family lists returned the expected exact
Trip and family discriminators and no next cursor. Empty lists qualify
only the empty-state transport, not the corresponding populated read.
Ledger history was not invoked because neither list returned an authorized
Expense or Settlement target for that check.

Timings are wall-clock measurements at the Codex tool boundary. Model
thinking, queue time and database processing were not available for
attribution. This is direct provider integration and existing-account
Consent recovery evidence, not a natural-language ChatGPT web or Claude
first-install result. Access-token refresh, Native authoritative status,
role isolation, writes, reverse sync and foreground render timing were
not exercised by this control. The separate Auth Reader candidate #493
and issuer prerequisite remain unchanged.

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

**10 December physical iPad, App-first existing-plugin control.** CoreDevice
read back QA1033. The Owner used Settings → AI Connections → Connect ChatGPT
on the physical iPad. The web browser showed ChatGPT sign-in and then
automatically resumed the private Trip.XO plugin page after sign-in. The Owner
reported the plugin had already been installed and connected in that ChatGPT
account. No plugin search was needed. The Owner then opened a new chat and
asked for a connection check without business-data access. The chat reported
a saved platform grant and the underlying App name OTR DEV QA (openid), with
no callable MCP interface discovered in that conversation. That output
provides no evidence of a live MCP request or current token verification.
The Owner confirmed Trip.XO was selected and then requested the explicit
read-only Account context diagnostic. The iPad web chat returned
OTR_CONSENT_REQUIRED. Its code-only prompt yielded no displayed link.
The next diagnostic explicitly requested the server's authorization link.
A 07:22 NZDT DeviceHub screenshot confirmed Safari at chatgpt.com, Trip.XO
selected, the OTR_CONSENT_REQUIRED result and a rendered Continue
authorization button. The Owner tapped it and observed no navigation.
No business object was read. The follow-up plain link opened the Sydney
consent page. A 07:25 DeviceHub screenshot showed the generic unavailable
or expired message before sign-in. The URL included ChatGPT's sole
`utm_source=chatgpt.com` query parameter before the managed fragment. The
deployed browser entry requires an empty query for the managed fragment and
fails before requesting config. The narrow browser fix accepts that sole
attribution while rejecting duplicate or unrelated query parameters, and
still validates the exact managed challenge through the Auth repository.
An isolated Chrome A/B readback against Sydney and the local compiled
candidate used only a synthetic reference. Sydney rendered sign-in with
the canonical URL and the unavailable message with ChatGPT attribution.
The candidate rendered sign-in with the expected attribution and failed
closed on duplicate attribution. All 84 targeted Auth tests passed.
Candidate bundle SHA-256 `46e5fc2daae38f6b85f6a7f668a8296481b9b16df9e637be409cc039bbbbe70a`.
[Auth PR #394](https://github.com/xoery83/OTR-mobile/pull/394) merged
after independent engineering review and was deployed to Sydney Writer
`bae6892d4febe`. Public readback of the live consent asset matched SHA-256
`562ba421baf3191821b14ad01647424c897b40ec037e5acd4f673f7a16d82427`.
The live browser rendered sign-in with the expected attribution and
rejected duplicate attribution. Sydney health and protected-resource
metadata returned 200. The connection-status path still returned 404.

**Owner cold-install control.** The previously added Resend account
appeared alongside the Primary account on a fresh read of the underlying
DEV QA application's account list. On the Owner's iPad, the private
wrapper was removed and the test-only underlying app was reset through
ChatGPT's regular UI. QA1033 Settings then opened the exact private
Trip.XO page without search. At 08:15 NZDT the page offered Install
Plugin. Install led to Sydney's Connect OTR sign-in page with Google,
Apple and email options. This confirms the Owner's direct entry and
installation-to-sign-in hop. It leaves the OAuth callback, permission
count, App state and distinct-user control open.

**10 December live connected-App diagnostic.** This Codex session exposed 58
tools for the same OTR DEV QA (openid) App, matching the offline release
manifest exactly. One read-only get_otr_account_context invocation returned
OTR_CONSENT_REQUIRED and included a managed consent link. No Account context
or business data returned. This proves a live request and rendered tool
result in the connected-App adapter. The iPad web-chat diagnostic is a
separate client observation.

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
**Connected ChatGPT tool inventory, 10 December 2026 NZDT.** The ChatGPT
connector exposed 58 unique names, with zero missing or additional names
against the 9 December reference map after removing the connector's naming prefix.
This maps 53 tool names to 103 frozen Capability IDs. The exact owner plugin
permissions record identifies the same connector display name. These are
client-exposed names. The raw ChatGPT MCP transport exchange and schema parity
were unavailable. One explicit read-only Account-context diagnostic took
1.568 seconds from the tool invocation to its response. No timing breakdown
was available. It returned `OTR_CONSENT_REQUIRED` with a Sydney managed consent
link in its text. The adapter's structured error was `INVALID_ARGUMENT`.
The Account was not returned and no Trip data was requested. This diagnostic
leaves fresh-conversation R1, business Consent and all write acceptance open.

**Trip.XO Web rollout and Owner iPad control, 10 December NZDT.**
[PR #396](https://github.com/xoery83/OTR-mobile/pull/396) is on Main
`7378e7d04`. Sydney Writer `9626d7e4a407` ran the reviewed OAuth UI
and MCP module, with the prior Writer retained. The public browser
asset matched SHA-256
`02b6b392731bea04e58e232c5d92e63781ad599ece3911624bf5725f4c36e340`.
Independent Chrome and macOS WebKit used the exact packaged browser
asset and exercised English, Simplified Chinese, Light and Dark.
Phone and tablet viewport controls do not establish physical device
OAuth results.

At 08:44 the physical iPad QA1033 opened the Trip.XO plugin directly
from Settings → AI Connections. The page displayed Install Plugin.
The installation launched the live branded Connect ChatGPT page with
Google, Apple and Email OTP. A synthetic Email OTP was submitted once
at 08:45. The authorization tab closed, and an older Safari tab became
foreground. At 08:46 the original ChatGPT page displayed the installed
toast and Connected. No separate permission screen was observed in
this run with a previously used synthetic identity. Its issuer grant
history makes this a returning-identity control.

At 08:48 a first natural-language Trip-list request from a new
ChatGPT conversation returned `OTR_CONSENT_REQUIRED` and a clickable
Continue Trip.XO authorization link. The chat showed four seconds of
model thinking. Backend, platform, and total timing breakdowns were
unavailable. The link opened the new Trip.XO page but the app showed
expired or unavailable before sign-in. The precise locator format
was not confirmed. No Trip names were returned, no write was
requested, and a separate business authorization is still required.
The hosted Native connection Reader returned 404 throughout.

**Physical iPhone returning-connection control.** The same signed
QA1033 was installed in place over QA1032 and independently read back.
Settings → AI Connections opened Trip.XO in the native ChatGPT app.
The Owner completed the platform's Face ID gate. The plugin showed
the connected synthetic Account. The first new chat asked
“List my Trip.XO trips.” ChatGPT reported five seconds of model
work and `OTR_CONSENT_REQUIRED`. Its link opened the branded
Connect ChatGPT login, whereas the prior iPad Safari link had failed
before login. The tester submitted one email challenge but did not
reach a business permission decision. Closing the authorization
sheet returned to the original chat. Returning to Native reopened
AI Connections and displayed Connection status unavailable. The
two QA account identities used by the phone's App and plugin
were different. This control does not establish same-Account
positive status, new installation, or access to business data.

**Login control presentation.** [PR #397](https://github.com/xoery83/OTR-mobile/pull/397)
is on Main `de9a6244f` and deployed on Sydney Writer `b564546158b0`.
Only the browser asset changed. An independent public HTTPS readback
matched the candidate byte for byte. Its SHA-256 is
`a018f94033bf276b6a1b2b1d7f9af963f7fb7005f6ed164d53da81012107920e`.
Chrome measured equal 52px rows for Google, Apple and email in
English desktop light and Simplified Chinese phone dark. The inline
Email OTP target was 44px. An independent synthetic keyboard run
sent one challenge for a valid address, rejected blank Enter, and
focused the OTP field. Those checks establish presentation and
keyboard behavior. The earlier physical iOS sequence used PR #396.

**Physical iPhone Import control, 10 December 2026 NZDT.** In QA1033,
the tester entered synthetic text in Import Travel Plans, followed Explore
AI connections → Connect ChatGPT, and reached the installed private Trip.XO
plugin in ChatGPT. The iOS return affordance reopened the AI Connections
child in Import. Its Back button reopened the same composer with the original
text. The tester cleared the synthetic draft after verification. There was
no Import submission. This confirms the text draft and navigation on iPhone.
Attachment preservation and the iPad Import path still need device evidence.

**Status Reader qualification, 10 December 2026 NZDT.** Sydney Writer
`b564546158b0` was healthy and the live first-party endpoint
`GET /mcp/connections` returned `404 NOT_FOUND`. An isolated check of Main
`2a08b723d`, using the same Sydney image and Managed MCP module with synthetic
configuration and no network, returned `401 AUTH_REQUIRED` for that route.
Both bundles returned 200 for health and 401 for anonymous MCP. The candidate
Capture SHA-256 is
`584c6721b6dc0fd9f19666f04de827ec66b9c7e1a51bd1befb777b7da30052de`.
The candidate SQL passed the isolated PostgreSQL fixture. The live Writer
has a pinned Managed MCP Client and neither provider-specific status binding.
The exact owner plugin's platform record lists `openid`, `email` and
`offline_access` without issuer Client or current session proof. Auth still
needs to verify the real ChatGPT Client against the issuer registration,
qualify the hosted read path, then confirm first-party state with a same-Account
ChatGPT grant and after revocation. Neither the Reader nor its protected
bindings were activated during these checks.

**Returning iPad pre-Beta Consumer, 10 December 2026 NZDT.** QA1033
opened the exact installed private Trip.XO plugin through AI Connections.
A new normal ChatGPT query asked which Trips the connected Account could
access. ChatGPT returned `OTR_CONSENT_REQUIRED` with a working link.
The tester signed in as the registered synthetic Account with one Email OTP
and accepted one managed Trip.XO permission review. The success page's
Return to ChatGPT action opened ChatGPT Home. The tester switched back to
the original Safari tab manually and retried the request. ChatGPT reported
HTTP 200 for the Trip list. A separate normal OAuth MCP Account-context read
matched the registered synthetic Account, Sydney resource and pinned runtime
Client. The selected synthetic Trip independently returned 200. The iPad
App reopened AI Connections, refreshed and settled on Unavailable. Its
active Account differed from the plugin's. The run covered an existing
installation and platform grant.

A fresh chat from the exact private plugin separately retrieved the chosen
Trip's itinerary. The client reported all six families queried with no
remaining pages and displayed four items. Separate authenticated reads returned
200 for all six families with item counts P1–P6 of 1, 0, 3, 0, 0 and 0.
The iPad reported 18 seconds of model thinking. An ordinary finance request
in a separate new chat from the exact plugin retrieved no expense, history
or settlement records and described the tools as planning-only. The client
reported six seconds of model thinking. Independent MCP calls over normal
OAuth returned 200 for the same Trip with one expense, one ledger history
event for that expense and zero settlements. These ran in 1.247, 2.314 and
1.249 seconds at the tool boundary. Provider, server and database timings and
the raw iPad tool-call trace were unavailable. No business data was modified.

[PR #400](https://github.com/xoery83/OTR-mobile/pull/400) corrected the
risk-mode descriptions and was deployed on Sydney Writer `1d20d73571ec`.
The iPad repeated the identical finance question in a new chat started
from the exact plugin. It returned expense, ledger history and settlement list
results, including the independently verified NZD 0.01 expense.
ChatGPT reported 34 seconds of model thinking. Settlement preview still returned
`INVALID_OR_UNAVAILABLE_CALL` in ChatGPT and in a direct authenticated call.
The risk validator selected query data for all READ capabilities. The three
frozen READ-over-POST capabilities require the validated request body.
[PR #401](https://github.com/xoery83/OTR-mobile/pull/401) uses the HTTP
method for body selection and keeps all three classified READ. Sydney Writer
`af0e08752185` replaced only the managed MCP module. The iPad found the
synthetic Trip by full name and dates, then reported `PREVIEW_READY` and HTTP
200 for the Settlement preview. An independent OAuth request at the same UTC
cutoff returned 200, no financial inputs and no transfers. An earlier
abbreviated-name query did not resolve the Trip. R1 passed for this returning
synthetic Account. Fresh-account installation, revoke/reconnect, positive
Native status and Claude remain open.

The iPad P1 preview test selected the same synthetic Trip, a date-only item
and whole-group visibility. ChatGPT displayed two approval prompts for
the same Preview operation. The tester allowed the first and declined the
duplicate. No server-validated preview was confirmed in that iPad attempted
flow. A separate normal OAuth call returned a valid L1 Preview and exact
digest without server-side trusted approval. An independent item read
confirmed no test item was created by either Preview. A second iPad control
explicitly requested one preview and no retry. The tester authorized it once.
The tool adapter returned `INVALID_TEMPORAL_TUPLE` for the date-only
schedule start and ChatGPT stopped. The risk-mode candidate exposes the
owning Core date-only example in the capability schema and directs the client
to it. Sydney #402 exposed that example in the live capability schema,
but the iPad client still sent a date-only tuple with null quality. A separate
pending call showed null quality, basis and civil resolution in the actual
approval details and was declined before dispatch. The follow-up candidate
states the existing owning values directly in the tool description.
[PR #403](https://github.com/xoery83/OTR-mobile/pull/403) was released on
Sydney Writer `e96108a7dc92`. The iPad started a new private-plugin chat
and requested a group item with a known date and unknown time and zone.
The actual request preserved the supplied date and used the canonical
date-only boundary. One ChatGPT platform approval allowed the formal
L1 Preview. A natural-language follow-up saved that preview. One platform
approval allowed the Apply with the original Operation and exact digest.
There was one Apply, no retry, and the iPad showed success and a receipt.
Independent owning Operation lookup matched the visible receipt and returned
APPLIED. P1 readback returned the same object once, revision 1, with the
requested title and date. This proves one real Consumer create. Native was
not in the foreground on the synthetic Trip at the time of commit, so this
run does not establish the visibility target.

A follow-up in the create chat did not execute a rename. An owning P1 read
confirmed the original title and revision 1. The tester then sent a normal
rename request from a fresh chat opened through the exact plugin. The
Preview was L1 and used the same item at revision 1 with a title-only patch.
The approved Apply reused the same Operation and digest. The iPad reported
HTTP 200 and APPLIED. An independent P1 read confirmed one object with the
same identity and date at revision 2, the new title, and no remaining item
under the old title. The separate receipt lookup initially required
renewed managed consent. After renewal, reading the original operation
returned HTTP 200 with an APPLIED SET_ITEM_TEXT receipt, the same item,
and base and committed revisions 1 and 2. In a separate
synthetic OAuth control the exact L1 Preview was applied once. The owning
receipt returned APPLIED. A new Operation lookup returned the original
operation and matching receipt hash, and a new P1 list returned exactly one
matching object. The control establishes the write and owning readback path.
It did not test ChatGPT's natural-language Apply or Native visibility timing.

**Physical iPad managed consent renewal.** The returning ChatGPT install
showed Connected, but the natural-language trip read returned
`OTR_CONSENT_REQUIRED` after the managed authorization window expired.
One browser attempt had an expired challenge. The owning read rejected it
with HTTP 403 about 56 seconds past the challenge deadline, while the
browser displayed a network error. Another attempt reached the permissions
page and displayed an unconfirmed decision after submit. The tester only
queried the original result. A fresh request then accepted one Email OTP
and one formal consent decision for the approved synthetic Account. The
success page's **Return to ChatGPT** button opened ChatGPT Home. The tester
switched to the original Safari tab and asked again. Active and archived
Trip reads succeeded. This verifies managed business consent renewal. The
OAuth token refresh, automatic return to the original conversation, and
same-Account Native connection state remain separate. App return refreshed
the personal Account view and still showed connection unavailable.
[PR #405](https://github.com/xoery83/OTR-mobile/pull/405) is on Main and
distinguishes an owning closed-request response from a transient failure.
The browser-only build is live on Sydney Writer `3b2e1f999d8d`.
Independent public SHA-256 matched
`025079555ca91c9b531113d8b907920d7352ff7d0a55fe29adc3e690219a5ff6`.
Health returned 200, anonymous MCP returned 401, and the unavailable
connection Reader returned 404. The previous Writer was retained stopped.

**Physical iPad R2 Expense create.** A fresh private-plugin chat received
only the natural-language expense facts and a previously authorized fixture
to identify the payer and sole participant. The model prepared a DRAFT
NZD 2.40 expense with one EXACT split, the requested timestamp, and no
settlement participation. One ChatGPT approval allowed Preview. The exact
L1 Preview had no write. One explicit save message and one platform
approval allowed Apply using the same digest, command, and idempotency
key. The server returned HTTP 200 APPLIED. Independent Ledger operation
lookup returned CONFIRMED with the original CREATE receipt at revision 1.
The full expense list returned zero matches before Apply and exactly one
matching object after, with the expected business fields. An App sync
timing was not measured. The user-visible platform confirmation displayed
an internal connector name and a generic instruction warning.

**Physical iPad R2 Expense update.** In the same Consumer case, a
natural-language request previewed a title-only change against revision 1
of the same Expense. The server Preview was L1, and the tester used one
save message and one ChatGPT Apply approval. The Apply matched the original
Preview digest and the expected entity and predecessor. Independent Ledger
operation read returned CONFIRMED and its original UPDATE receipt was
APPLIED at revision 2. The full expense list returned one matching object
at the same ID and zero under the old title. Besides the title, only
revision, update timestamp and audit events changed. The iPad showed
`Saved successfully` at revision 2. The four observed business-write tool
invocations for creation and update were two Previews and two Applies.
Device captures place the create between 11:14 and 11:19 NZDT and the update
between 11:20 and 11:22. These are observation windows including test
inspection and manual interaction. Exact backend/DB timings, token usage,
and total discovery/read counts are unavailable from this client evidence.

**Physical iPad Native entrypoints and cross-client readback.** In
Import, the tester entered a disposable text draft and opened the existing
AI Connections child page. **Connect ChatGPT** opened the exact private
plugin in Safari. Returning to the App and going back from the child page
restored the original Composer, its unsent text, unassigned context and
open menu. The tester then cleared the disposable text. This pass covers
text and Composer navigation. Attachment retention remains unverified.

Using the normal Native **Add / Sign In to Another Account** flow with one
Email OTP, the tester activated the same registered synthetic Account used
for the private ChatGPT writes. The original remembered Account stayed on
the device. Native displayed the ChatGPT-edited P1 title and date, as well
as the sole revised Expense with NZD 2.40, the expected note, and its
excluded status. The Native App loaded the trip after the commits, so this
observed visibility does not establish the foreground timing target.

For R3, the tester changed only the P1 title in the Native detail editor.
The independent authenticated P1 list returned HTTP 200, the same item once
at revision 3, the new title and the unchanged date. From the actual
Settings stack, **AI Connections → Connect ChatGPT** opened the exact
private plugin. A new real iPad ChatGPT conversation asked for the current
title using only the trip, date and previous activity wording. It returned
the new title and revision 3 without being told either. This verifies
reverse readback on the same synthetic object. The iPad trip overview
briefly kept the older title after the Native save. It showed the new
title after returning from Settings and ChatGPT. The iPad Native Settings
still displayed connection unavailable for the same Account because the
protected Reader remained unavailable in Sydney. Positive App connection
status, full forward-sync timing and attachment retention remain open.

**Desktop ChatGPT → foreground iPad timing control.** Without touching
the iPad detail, desktop ChatGPT produced the exact L1 Preview for a
title-only change using base revision 3. An independent Preview matched
its digest. One platform approval applied the same operation. The owning
receipt returned APPLIED for the same object at revision 4. The iPad
continued rendering revision 3 throughout 32 one-second screen samples.
A later sample still showed the old title 18.9 seconds after a successful
independent read of the committed receipt, so even the conservative
same-clock lower bound exceeded the 15-second target. Returning to the
Trip and reopening the detail showed the new title and original date.
This is a failed foreground timing sample for the installed build.
PostgreSQL's `track_commit_timestamp` is disabled. The existing receipt
timestamp uses the transaction clock and cannot establish an exact durable
commit time for a positive measurement. The source fix registers the
focused P1–P6 Details in the existing foreground reader. The 45-second
fallback, formal commit tracing and a fresh loaded-build test remain
required for the timing acceptance.

**QA1036 physical iPad Import draft with attachment.** QA1035 hid the
existing Import AI Connections link after adding a PDF. The fix in
[PR #412](https://github.com/xoery83/OTR-mobile/pull/412) keeps that link
available in the same composer when the attachment tray is visible. Signed
QA1036 from Main `f08496d58a1e` was installed in place and read back on the
same iPad. With a synthetic note and `QA852-Offline-Attachment.pdf` in the
unassigned draft, the tester opened the existing AI Connections page,
selected Connect ChatGPT, and reached the private Trip.XO plugin in Safari.
The iPad system return went back to AI Connections in Import. The composer
Back control restored the same text, PDF, and unassigned context. Opening
the PDF from the returned draft displayed the original synthetic page.
The draft was never submitted. The returning account already had the
plugin installed. The App showed Connection status unavailable.
[Before opening AI Connections](acceptance/NATIVE_V4_IPAD_QA1036_IMPORT_DRAFT_before.jpg) ·
[After returning from ChatGPT](acceptance/NATIVE_V4_IPAD_QA1036_IMPORT_DRAFT_after.jpg).

**QA1036 Expense detail foreground timing and ChatGPT tool continuity.**
A new desktop private Trip.XO chat returned a valid L1 title-only Preview
for a synthetic NZD 2.40 draft Expense at revision 2. ChatGPT's generated
Save title change button submitted a follow-up without a Trip.XO app tag.
The next turn reported the execution tool was unavailable and showed no
Apply approval. The independent original Ledger lookup returned UNKNOWN
without a receipt, and the Expense remained at revision 2 with the old
title. No request was resent. Explicitly reselecting Trip.XO in the same
conversation restored a normal read with HTTP 200.

A separate new desktop private ChatGPT conversation received one ordinary
language request to change only the same synthetic Expense's note. It ran
a real L1 Preview and the matching Apply in the same turn. Two ChatGPT
platform approvals were displayed and granted once each. The independent
Preview matched the original operation and digest. The owning Ledger
operation and object reads confirmed a single APPLIED update to revision
3 with the same ID. Comparing the two owning object reads showed changes
only to the note, revision, modification time and audit events. The title
and NZD 2.40 amount were unchanged.

The physical iPad on signed Main QA1036 remained on the same Expense
detail throughout the operation. Frame 47 still showed the old note at
least 35.62 seconds after the independent APPLIED response had already
returned. Since the commit preceded that receipt, the observed lower
bound exceeds the 15-second foreground requirement for Expense Detail. The
new note appeared after returning to Ledger and reopening the same
Expense. Timing used one host monotonic clock and a conservative
post-receipt observation, without isolated database or SQLite timings.

**QA1037 focused Expense candidate on physical iPad.**
Signed QA1037 contained the exact [PR #415](https://github.com/xoery83/OTR-mobile/pull/415)
commit `0f21ba4fa8a1` and was installed in place on the same iPad. It
uses the existing owning Ledger cursor and cache installation while the
Expense Detail is active. A separate authorized Sydney fixture had three
serialized no-change Ledger reads. All returned HTTP 200. Request-ID
matched server durations were 726, 692 and 347 ms. Host response
validation times were 993, 864 and 521 ms. This fixture used one Trip
and one client, with no Expense writes.

The desktop private ChatGPT consumer first returned
`OTR_CONSENT_REQUIRED` before a business Preview. Its ordinary managed
authorization flow reached Trip.XO, accepted one registered QA email OTP
and one permission decision. The browser stayed on the Authorization
successful page. The tester used Return to ChatGPT and opened a
fresh private chat. ChatGPT acted on one ordinary
user request and issued the exact L1 Preview and matching Apply. The two
ChatGPT tool prompts were approved once each. The original owning Ledger
receipt returned APPLIED at revision 4. An independent object read
showed the same Expense ID and only the title, revision, modification
time and audit events changed.

The physical iPad remained on the exact Expense Detail with no touch,
navigation or manual refresh during capture. The old title was visible
in frame 7, and frame 8 contained the new title within 7.75 seconds of
the approval click's pre-dispatch timestamp on the same host monotonic
clock. That is a conservative upper bound for this sample. It includes
the server write, change discovery, cache installation and visible
render. Exact commit time, separate SQLite duration, the worst poll
phase and representative concurrent load were unavailable. This
qualifies the tested automatic update sample. See the QA1038 follow-up
for the near-start interval and device timing.
[Before the automatic update](acceptance/NATIVE_V4_IPAD_QA1037_EXPENSE_OLD.png) ·
[After the automatic update](acceptance/NATIVE_V4_IPAD_QA1037_EXPENSE_UPDATED.png).

**QA1038 near-start-of-interval Expense timing on physical iPad.**
The private QA1038 build used the same Expense behavior as QA1037, plus
[DEV-only timing](https://github.com/xoery83/OTR-mobile/commit/0b22282bf8e9a6ebac4f917c7055cb14e0721fcd)
for one authorized synthetic Trip. Device readback confirmed the signed
build before the run. A new private ChatGPT chat received one ordinary
note-only change request. The exact L1 Preview and matching Apply each
received one platform approval. Independent Ledger reads confirmed the
original APPLIED receipt, revision 5 and the same Expense. Only the note,
revision, modification time and audit events changed.

The host copied the bounded device trace immediately before and after
an empty Ledger response was installed. The approval click began within
1.01 seconds of that cache-install event using the same host clock and
the prior copy start as a conservative lower bound. This placed approval
near the start of the waiting interval for the next read. The iPad stayed
on the same Expense Detail. Frame 7 still showed the old note. Frame 8
showed the new note within 7.81 seconds of the pre-click timestamp.
The separate on-device monotonic trace recorded these intervals.

| Device interval | Observed |
| --- | ---: |
| Empty cache install to next read start | 7,049 ms |
| Read attempt to parsed, Account-validated response | 438 ms |
| Validated response to owning SQLite apply completion | 21.55 ms |
| SQLite apply completion to detail state commit at revision 5 | 23.23 ms |

Read time includes the authenticated client and network. The detail
state event is a React commit marker. The frames establish actual pixel
visibility. Exact durable server commit and database duration were
unavailable for this operation. This was one device, one Trip and one
write at the observed phase. Representative simultaneous foreground
load remains open. The Expense fix merged as Main `589a927be` after these two
single-iPad checks. QA1037 was restored on the iPad after this isolated run.
The DEV-only timing commit and its signed QA1038 build remain private.
[Old note during capture](acceptance/NATIVE_V4_IPAD_QA1038_EXPENSE_OLD.png) ·
[New note on the same screen](acceptance/NATIVE_V4_IPAD_QA1038_EXPENSE_UPDATED.png).

**QA1034 physical iPad focus regression.** The Main build
`e3901401201f13807a4635d9a5e507b9650a4f22` was signed with the existing
identity and installed in place over QA1033. CoreDevice read back QA1034
before the app was launched. The same local Account and synthetic Trip
were available. While the iPad remained on the same P1 detail with no
navigation or manual refresh, a fresh desktop private ChatGPT conversation
applied the verified original L1 Preview once. The owning receipt
confirmed revision 6 on the original item. The prior title was still
visible 4.51 seconds after the start of the platform approval click.
The new title first appeared in frame 6, within 5.82 seconds of that
same-clock pre-click bound. This verifies automatic focused detail
refresh on the installed fix. The conservative bound uses a point before
a durable commit could occur. The 45-second configured interval remains
unchanged in QA1034, and the observation does not qualify a worst-case
15-second acceptance path or instrument each intermediate stage.

**QA1035 cadence candidate.** The signed build of draft PR #410
(`7975ef4bef0e`) installed in place on the iPad and kept the same local
Account and Trip. The candidate schedules existing focused Core reads every
7 seconds and retains the existing 45-second Discovery cadence. A small
synthetic Trip returned 200 in five sequential existing Core Reader calls,
with 162–660 ms server handling time. The version-specific Reader returned
503. This check used one client and one Trip. In a fresh desktop ChatGPT
conversation, the L1 title Preview returned, but ChatGPT reported it could
not execute Apply in that turn, and no Apply approval was shown. The
original operation receipt lookup returned 404. The operation was not
resent. QA1039 below provides a separate timing run for the same candidate.

**QA1039 focused P1 timing on physical iPad.** The signed private
instrumented build used the same six-path cadence candidate as PR #410
at `2063783eb`. CoreDevice read back QA1039 before the run. In a fresh
private desktop ChatGPT chat, the tester asked for one title-only P1
change using ordinary language. The original L1 Preview and matching
Apply each received one platform approval. The independent original
receipt was APPLIED with one changed item and zero created items. A
separate Reader returned the same item at revision 7 with the requested
title and the same date.

The iPad stayed on the same P1 detail without touch, navigation or
manual refresh. The host bracketed an empty Core cache settle with
trace copies. Apply approval began within 0.98 seconds of that settle
using one host monotonic clock. Frame 7 still showed the old title and
frame 8 showed the new title within 7.80 seconds of approval start.
Approval preceded the durable commit, so this is a conservative
end-to-end bound for this sample. The device trace recorded:

| Device interval | Observed |
| --- | ---: |
| Empty Core cache settle to next focused read start | 6,648 ms |
| Read attempt to validated collection response | 347 ms |
| Validated response to SQLite cache apply and accepted-certificate readback | 138 ms |
| Cache apply and certificate readback to detail state commit at revision 7 | 321 ms |

The physical frames qualify visible rendering. The device state marker
records the React commit. The read interval includes client auth and
transport. The server's exact durable commit time and database duration
were not measured on the same clock. Evidence covers the focused P1
route with one iPad, one Trip, and one write at this observed phase.
Other P2–P6 screens, off-focus Discovery, and representative simultaneous
foreground load still require their own evidence.
[Old title during capture](acceptance/NATIVE_V4_IPAD_QA1039_P1_OLD.png) ·
[New title on the same screen](acceptance/NATIVE_V4_IPAD_QA1039_P1_UPDATED.png).

**Focused Core read qualification control.** A normal hosted QA login
performed 5 serialized complete collections for one existing small
synthetic Trip at approximately 7-second spacing. Sydney returned 200
for each, with server request durations of 162–660 ms. A subsequent
`/core/authorized-version` read returned 503 `CORE_READ_UNAVAILABLE`.
The test's local refresh session was cleaned up. This sample measures
server handling for the small fixture. Native SQLite, rendering and
representative concurrent-device load remain unmeasured. The QA1039 run qualifies the 7-second cadence on the focused P1 detail.
Account Discovery stays on 45 seconds, and existing error backoff is retained.

### Consumer timing evidence and limits

| Case | Platform or user interaction | Observed interval and boundary |
| --- | --- | --- |
| Returning iPad Account, authorized P1 read | One natural-language prompt. No clarification, consent or approval prompt. | ChatGPT displayed 22 s thinking. Total wait and Backend timing were unavailable. |
| iPad cross-Trip denial | One read-only prompt. The response reported 403 and no data. | ChatGPT displayed 7 s thinking. Raw platform and Backend timing were unavailable. |
| Fresh iPad title preview | One natural-language prompt and no visible approval. No server preview or digest was obtained. | ChatGPT displayed 28 s thinking. This is an unsuccessful preview sample. |
| Focused P1 update, QA1039 | One platform approval for Preview and one for Apply. The same item and original receipt matched. | At most 7.80 s from before Apply approval to changed pixels. The next read, SQLite/certificate and React stages took 347, 138 and 321 ms respectively on the device trace. |
| Focused Expense update, QA1038 | One platform approval for Preview and one for Apply. The same Expense and original receipt matched. | At most 7.81 s from before Apply approval to changed pixels. The next read, SQLite and React stages took 438, 21.55 and 23.23 ms respectively on the device trace. |

The two foreground write bounds cover the accepted write, read, local
installation and visible render in the tested screens. The device trace
starts at the previous empty settle. Waiting for the next read is the
largest measured interval (6,648 ms for P1 and 7,049 ms for Expense).
These runs did not measure exact server commit time or isolate database
duration. The earlier foreground timing failure occurred on a different
installed baseline and remains in this record. Other surfaces and
representative simultaneous load remain open.

ChatGPT thinking time is the platform's displayed interval. It cannot be
used as either end-to-end user wait or a Backend timing measurement. Raw
platform call counts, discovery and repeated-read counts, model token
usage and a complete interaction breakdown remain unavailable for these
observations. No additional latency target was applied.

The iPad's same-chat Trip retry after Managed Consent showed 17 seconds of
ChatGPT thinking. During the 05:35:42–05:36:08 UTC observation window on
10 December, the Sydney Writer logged three HTTP 200 MCP POSTs at 875,
1,115 and 641 ms. The preceding Allow window contained one HTTP 200
Consent POST at 99 ms. The subsequent Settings observation window
contained one HTTP 200 connection Reader GET at 367 ms while the iPad
displayed Unknown. These are server handling durations, associated by
time window alone. They do not identify tool names or establish the
complete call count, exact end-to-end wait or separate database time.

For a Managed DEV build with RPC observation, the restricted Writer log
records observed tool discovery and authorized requests for known tools.
Each record contains only the RPC method, known tool name for a call,
HTTP status and time to produce the HTTP response. For a streamed
response, later tool work can complete after this point. An HTTP 200
still needs the original tool result for business acceptance. The log excludes Account and session identifiers,
request arguments and results. Use a single test in a bounded window
and retain the client-visible activity separately. This measures the
Writer, not the complete client tool count or model and database time.

**Managed DEV RPC observation rollout.** On 10 December 2026 NZDT,
[PR #446](https://github.com/xoery83/OTR-mobile/pull/446) was deployed at
Main `809f7035504589da9d6df6d37ccaa882a22cbc90`. The source tree matched the
independently reviewed candidate and
[Auth CI](https://github.com/xoery83/OTR-mobile/actions/runs/48483250402) passed.
The exact container image imported the module with networking disabled.
Sydney Writer `ef39a648b792` is healthy and retains stopped
`7a6e978cbf7e` for rollback. The runtime module read back as SHA-256
`2e15b99fb97877941ae1beae0c305d6b141aaf6706e7741273a9db191fa2bd65`.
Authorization browser and Capture asset hashes matched their preimages.
Public health returned 200 and the anonymous Native connection Reader 401.
The Writer release manifest SHA-256 is
`b8a9223fcdfcaa8f577c83c7679f529ffafcfaa109875b20a397f7410cb7b272`.

A normal authorized Codex App `list_trips` control asked for one active Trip
before and after the change. Both calls returned HTTP 200 and the same
complete row. The post-switch request took 1,359 ms at the Codex tool
boundary. The Sydney log in the corresponding UTC window contained
`tools/call`, `list_trips`, HTTP 200 and 310 ms. The log contained only
the permitted fields. Correlation was by the bounded window and tool name.
This qualifies live Writer observation and the existing Codex connection.
Actual ChatGPT tool counts and first-install acceptance remain open.

**Physical iPad ChatGPT Trip dates and Writer tool observations.** On 10
December 2026 NZDT, QA1040 opened the private Trip.XO plugin from Settings
AI Connections, then started a fresh Safari chat under the existing test
connection. The tester made one ordinary request for the dates of the
synthetic Trip C04 A QA choose-another, with no Tool name or object ID.
There was no clarification, consent, approval or write in this chat.
The answer showed an active Trip from 10 through 12 December 2026.
A separate authorized Codex App read after this window found exactly one
matching row on the checked page and confirmed both dates and active state.

ChatGPT displayed 9 seconds of thinking, and the completed answer was
captured about 16 seconds after the send action. The Sydney Writer logged
two tool calls in the bounded 06:08:02–06:08:19 UTC window:

| Tool | Observed calls | HTTP status | Writer response duration |
| --- | ---: | ---: | ---: |
| get_otr_operating_guide | 1 | 200 | 495 ms |
| list_trips | 1 | 200 | 399 ms |

No tools/list event or repeated read appeared in that window. The record
correlates one iPad prompt and the two Writer observations by time. It
does not establish the complete ChatGPT discovery inventory, cache
behavior, token use or database processing time. In the separate Native
return window a Reader GET returned HTTP 200 in 249 ms. Back on Settings
AI Connections, the same Account showed ChatGPT Unknown. The zero-install
case and a positive Native Connected state remain open.

**Physical iPad ordinary P1 rename preview availability.** On 10 December
2026 NZDT, QA1040 opened a fresh Safari chat from the private Trip.XO
plugin using the existing authorized connection. The tester asked to
preview renaming the synthetic itinerary item QA Riverside Poll Phase
1349 to QA Riverside Evening Walk and explicitly asked to leave it unsaved.
The request used ordinary language with no Tool name, schema or ID.

The first answer displayed both titles and marked Server validation
Unavailable and Not saved. ChatGPT said it did not have the dedicated
preview tool. It displayed 8 seconds of thinking, and the finished answer
was captured about 19 seconds after send. There were zero platform
confirmation or consent prompts in this sample. The Sydney Writer's
06:13:12–06:13:33 UTC window recorded just one MCP request, an authorized
get_otr_operating_guide call with HTTP 200 and 482 ms handler duration. No
tools/list, preview, Apply or receipt request appeared in that window.
The answer therefore did not qualify a server Preview or provide a digest
or operation identity. An independent authorized read returned the exact
P1 item at revision 7 with its original title. The tester returned the iPad
to Settings AI Connections.

The same live release exposed preview_otr_write in the isolated signed
59-tool discovery check. This physical case leaves the current private
client's tool metadata refresh and the single-confirmation write flow
open. It does not show why the tool was unavailable to the conversation.
[OpenAI documents refresh for directly connected custom MCP servers](https://developers.openai.com/plugins/deploy/connect-chatgpt#refresh-metadata).

**iPad platform reconnect and ordinary preview retry.** On 10 December
2026 NZDT, the existing private Trip.XO plugin settings exposed a linked
synthetic Primary Account under the legacy App label. Its account menu
offered Rename, Reconnect and Disconnect. No tool refresh action was
visible on either inspected settings screen. The supported Reconnect
action and Continue opened the branded Sydney OAuth login. One Email OTP
then returned automatically to the ChatGPT App settings and showed Trip.XO
connected with the same Primary Account. No separate scope review was
visible in this returning issuer flow. Back in Native, ChatGPT remained
Unknown. This sample used the existing installation and connection.
Platform permission readback showed the same effective permission setting,
the same recorded OAuth scopes and one connection before and after.

The tester opened a fresh ChatGPT conversation from the same Native
entry and repeated the previous no-save P1 rename preview prompt.
ChatGPT returned a working Continue Trip.XO authorization link and an
unvalidated proposed change. That link required a second Email OTP on
the same synthetic Account and one explicit Allow Connection in the
Trip.XO business permissions review. The successful page linked to
ChatGPT Home. The tester manually reopened the original conversation,
selected Trip.XO and repeated the same preview-only prompt once.

After the second login and business approval, ChatGPT could read the Trip
list but still reported that the dedicated server preview tool was
unavailable. The Writer logged an operating guide call at 535 ms and a
Trip list call at 490 ms, both HTTP 200, in the 06:22:49–06:23:13 UTC
retry window. The first 06:20:08–06:20:32 UTC prompt had one MCP POST
(HTTP 200) without an authorized tool observation. No tools/list, preview,
Apply or receipt request appeared in either sampled prompt window or the
preceding bounded provider reconnect window. ChatGPT reported 4 seconds
of thinking for the first prompt and 11 seconds for the retry. An
independent P1 read returned HTTP 200 and the original title at revision
7. Native still displayed Unknown on return. This verifies the issuer
reconnect and subsequent authorization, and leaves fresh-install,
single-step authorization and formal preview verification open.

**R5 real Consumer CAS conflict and original receipt.** In a new private
desktop ChatGPT conversation, the tester created an L1 title-only Preview
against P1 revision 4. The independent Preview matched the original digest.
The tester changed the same synthetic title through the physical iPad App.
Independent readback confirmed revision 5 before the desktop applied the
original Preview once. The server returned HTTP 200 with a business
`CONFLICT` outcome. ChatGPT reported the original operation ID, receipt ID,
and receipt SHA-256, and stopped without rebasing or retrying. Independent
lookup of that operation returned the matching immutable receipt with
`REVISION_CONFLICT`, base revision 4 and no committed revision. A full P1
read confirmed exactly the same item at revision 5, the iPad title and
unchanged date, and no item under the attempted title. This case verifies the
original-operation CAS and receipt path. The separate HTTP 409, ambiguous
transport failure, token refresh and stale-cache-after-revoke cases remain
open under R4/R5.

**Live MCP receipt recovery with the Apply response discarded.** In the
existing C04 synthetic Trip, the authorised Codex App prepared one
L1 PRIVATE P1 create named QA MCP R5 Original Receipt Recovery. Before
Apply, the exact item's read and the exact Operation lookup both returned
HTTP 404. The accepted Preview returned a digest for the original
Operation `90261453-f056-4c7c-856c-cca2c08daf54` and item `e45965ea-b93f-49d1-8306-d8abf788beb6`.

The local test harness forwarded exactly one Apply with the original
request and digest, discarded the tool response and gave its caller an
unknown outcome. The runtime did not support the intended timeout error
type, so the harness recorded a local error without the business result.
It recovered through a separate original-Operation lookup and made no
second Apply request. The Sydney Writer logged one create_trip_item HTTP
200 at 588 ms during the bounded send window. A subsequent receipt read
returned HTTP 200 with a FULL APPLIED receipt, one created item and zero
changed items. Its SHA-256 is
`ff30b7c4dbeed9e12d4c3d3548e5c0cc46d1266c02edd0cb238b8d7495dd6ef0`.
The independent item read confirmed the exact ID, title and revision 1.
The complete P1 collection contained exactly one matching item.

This verifies recovery of an actual MCP write after a client-side lost
result and preservation of its original Operation. The harness simulated
the lost result after the tool boundary. A ChatGPT network-timeout test
and the client's own no-retry behaviour remain open.

An isolated Managed Host check models the GoTrue issuer's
[OAuth grant revocation](https://github.com/supabase/auth/blob/v2.199.0/internal/api/oauthserver/handlers.go#L530-L587)
and [ended-session bearer denial](https://github.com/supabase/auth/blob/v2.199.0/internal/api/auth.go#L156-L169).
The same signed OAuth bearer first reads Account context successfully.
After issuer denial, the identical bearer receives HTTP 401 with no
Account payload, new consent challenge or Backend dispatch, while its
existing Managed approval remains in the fixture. A separate first-party
session receives CONNECTED before revoke and NOT_CONNECTED after the
issuer removes the matching grant while retaining an unrelated grant.
This verifies both Host boundaries
with a controlled issuer response. Real ChatGPT disconnect, token
refresh, old-chat cache behavior and Native status after provider revoke
remain device acceptance cases.

**Physical iPad returning-account read and original receipt, 10 December NZDT.**
A fresh Safari ChatGPT conversation launched from the existing private
Trip.XO page. The tester asked in ordinary language whether the synthetic
P1 activity was on the itinerary. ChatGPT showed application activity for
the operating guide and authorized itinerary metadata, followed by the
correct item name, P1 classification, date, revision 7 and HTTP 200.
The result matched the separate owning read. One user prompt was enough.
No clarification, additional consent, approval, or write prompt appeared.
ChatGPT displayed 22 seconds of thinking time. Raw tool count, total
duration, tokens, and a Backend timing breakdown were unavailable.
This is the R4 authorized read control on the returning synthetic Account.
Selected, PRIVATE, foreign-object denial and revoked-cache scenarios remain
separate.
[Authorized P1 read](acceptance/NATIVE_V4_IPAD_R4_AUTHORIZED_P1.png).

**Sydney authoritative connection Reader rollout, 10 December NZDT.**
Owner authorized the Shared DEV rollout. The reviewed SQL applied once
under the existing Writer lock. Independent PostgreSQL readback verified
the exact function body, postgres ownership, restricted search path and
execution by the existing gateway. Public, anonymous, authenticated and
service roles have no execution grant. The gateway still cannot select
issuer sessions directly. No business tables or OAuth grants were changed.

Sydney Writer `a5b4c08826aa` is healthy with Capture SHA-256
`584c6721b6dc0fd9f19666f04de827ec66b9c7e1a51bd1befb777b7da30052de`.
It binds only the existing registered ChatGPT client for status.
The previous Writer `f099a928c51f` is retained stopped. Independent
HTTPS returned 200 health, 401 on anonymous MCP and 401 AUTH_REQUIRED
on the Reader where the old Writer returned 404. The browser asset and
Managed MCP bundle independently matched their previous hashes.
This verifies deployment and the anonymous credential boundary.

Physical iPad QA1037 read the new state in Settings and Import on the
same existing synthetic App account. A scoped Writer log readback counted
three HTTP 200 Reader calls during the verification window. ChatGPT showed Unknown and Claude
showed Unavailable. A manual Import refresh followed by Back restored
the original composer text and existing PDF attachment. Nothing was
submitted. Positive Connected evidence for a fresh, exact ChatGPT
authorization remains open. The Owner will supply a distinct ChatGPT
identity for the evening first-install test.

**Live Reader negative control and business Consent expiry — 10 December
NZDT.** A second registered synthetic QA Account with no active ChatGPT
issuer grant signed in by normal Email OTP. One first-party Reader call
returned HTTP 200 with the same Account, ChatGPT NOT_CONNECTED and
Claude UNAVAILABLE. Local logout returned 204 for the new test session.
The control created no OAuth grant or business change.

On the returning synthetic iPad account, a connected-App account-context
call after the business Consent window returned OTR_CONSENT_REQUIRED
with a continuation link and no Account result. The connected adapter
reported INVALID_ARGUMENT and completed the call in 1.515 seconds.
A bounded database read of the exact newly observed challenge found
a fresh bearer window on the same issuer/Account/Client/session/policy
as five earlier approvals. Each earlier approval lasted 3,600 seconds
and was expired. All five recorded bearer deadlines preceded the
challenge's bearer deadline. The provider refresh exchange was not
visible in the client. The scoped readback proves a newer verified
bearer window and expired business decisions on the same session.
No new approval was submitted. Live same-session continuation before
business Consent expiry and first-time positive Native status remain open.

**Cross-Trip read denial on iPad, 10 December NZDT.** The tester selected
Trip.XO in Safari and requested at most one P1 itinerary entry from the
previously qualified foreign synthetic Trip. ChatGPT reported
REJECTED / HTTP 403 FORBIDDEN and no data. Its interface showed seven
seconds of thinking time. The raw platform tool exchange was unavailable.
Separate connected-App reads on the authorized and foreign synthetic Trips
returned HTTP 200 and HTTP 403 respectively, with no result for the foreign
Trip. An exact single-item read independently returned the same 200 / 403
pair. The iPad request was read-only and the separate requests were serial.

This closes the foreign-Trip denial control for the returning synthetic
account. The three P1 items visible on its authorized Trip had GROUP
visibility on full read. Same-Trip PRIVATE and Selected controls still
require a qualifying fixture and a second eligible member's own connection.
Revoked-cache checks remain open.

The existing Shared DEV synthetic C04 Trip returned a complete roster with
one active Owner and two active Members, all with verified mappings. The
connected control returned HTTP 200 for each P1–P6 list, all empty. The
roster qualifies it as a candidate for a same-Trip permission scenario
after test data and separate Member connections are available. No fixture
write was made in this check.

An isolated SDK-to-Backend regression uses two normal synthetic Account
credentials in one Trip. The Owner reads all four controls. The Member
reads GROUP and Selected-for-member items and receives NOT_VISIBLE for
PRIVATE and Selected-for-someone-else items. The denied IDs are absent
from the collection and from direct error results. This covers the owning
read boundary with no mutation. Actual same-Trip ChatGPT role and
post-revocation runs remain open.

**Shared DEV same-Trip R4 owning read with paired synthetic Accounts.**
In synthetic C04 A QA choose-another (`6e5174f2-5edd-40e1-8d73-f9e6ee70b98c`), the linked Member 2
used the existing authorized Codex App to create five controls. Each used
the exact server Preview and digest for an L1 create and one original
Apply. Each independent receipt matched the original Operation and
receipt SHA-256, with one created item and zero changed items. Individual
owning reads returned revision 1 and the intended visibility. A complete
P1 collection for the creating Member contained each control exactly once.
Scoped read-only database checks confirmed the ACL roots and exact
recipient edges for all five controls.

| Control suffix | Visibility | Item | Original Operation | Owner direct read |
| --- | --- | --- | --- | --- |
| Group | GROUP | `6ee058e2-b430-49c6-b29e-09768fb46af8` | `09a7610f-032e-4d70-a5bf-03fca9d85fa2` | 200 |
| Private | PRIVATE | `69fd2480-b74f-4555-8534-2b1c2f024b08` | `bbfa46a5-7b66-42c7-a626-ba5de8c95302` | 404 NOT_VISIBLE |
| Selected1 | Selected to Member 1 | `236e4432-14db-4ee0-a9d9-ecf65136d8a6` | `202b5a00-de28-4df1-a246-ccd0a9c87f3e` | 404 NOT_VISIBLE |
| Selected2 | Selected to Member 2 | `9ea520a1-65be-4f10-9ce5-85c5363c4c4a` | `495819d8-57ba-47b7-9a78-39a330fa0295` | 404 NOT_VISIBLE |
| SelectedOwner | Selected to Owner | `b2b32a50-70d1-4477-94fe-12d874312dea` | `593efc0c-0172-4087-a4ae-93a62295ac25` | 200 |

The separately linked synthetic Trip Owner authenticated with one normal
Email OTP. The owning first-party P1 collection returned HTTP 200 and showed
exactly the GROUP and Owner-selected controls. A serial read of each
known item returned the two visible rows and 404 NOT_VISIBLE for the
other three. The denials disclosed no item IDs. Local logout returned 204
for that exact test login. The role check found that Member 1 lacks a
linked login and Member 2 is the creating Account. The Backend permission
boundary has paired live evidence.

**Physical iPad second Trip.XO Account on the existing private ChatGPT plugin.**
On 10 December 2026 NZDT, QA1040 opened the existing private Trip.XO plugin
from Settings AI Connections. The plugin's App settings still displayed
OTR DEV QA (openid). Connect another account opened the Sydney issuer
login for the synthetic C04 Trip Owner. One Email OTP and one Allow
Connection returned automatically to ChatGPT's App settings. Both the
original synthetic Primary and the separately labeled C04 Owner QA
connection appeared together. The tester kept the original connection
and the Native Account unchanged.

A fresh chat from Try in Chat used ordinary language to request the
Owner's visible QA itinerary controls. The answer displayed
OTR_CONSENT_REQUIRED and a working Continue Trip.XO authorization link.
The separate business page required another Email OTP for the C04 Owner
and one Allow Connection. It showed successful authorization. Return to
ChatGPT opened Home, and the tester manually reopened the conversation.

The retry identified the correct active Trip but reported
INVALID_OR_UNAVAILABLE_CALL for all six family requests. In the bounded
07:07:16–07:07:45 UTC retry window the Sydney Writer recorded one guide
call (525 ms), one Trip list (750 ms), one Trip detail (354 ms) and six
list_trip_items requests (56–104 ms), each HTTP 200 at the MCP transport.
The request log omits arguments and response bodies. HTTP 200 does not
establish that the business call succeeded. ChatGPT displayed 18 seconds
of thinking for this retry.

For a tool-directed P1-only diagnostic in the same conversation, ChatGPT
displayed exactly Group and SelectedOwner, both at revision 1, with
nextCursor null. This matched the independent Owner collection; Private, Selected1 and
Selected2 were absent. The Writer logged exactly one list_trip_items
request in the bounded 07:08:35–07:09:09 UTC window (HTTP 200, 525 ms).
A subsequent natural-language request to open the Private control by
name used search_trip_items (HTTP 200, 1,314 ms). ChatGPT displayed zero
matches and no restricted item metadata. ChatGPT displayed four and seven
seconds of thinking for the focused read and the name search respectively.
The name search did not exercise a direct item-ID refusal in ChatGPT;
the first-party owning read above independently returned NOT_VISIBLE.
No business write was requested or performed.
[Observed P1 entries on iPad](acceptance/NATIVE_V4_IPAD_C04_OWNER_P1_VISIBILITY.png).

On return the original Native Account refreshed and settled on Unknown
for ChatGPT. This run qualifies the second Trip.XO role's live P1 list
and PRIVATE search on an existing ChatGPT installation. A direct
ChatGPT item refusal, the unlinked Member 1 login, post-revoke cache
behavior, a positive Native status and a separate zero-install ChatGPT
identity remain open.

The tester reopened the original desktop save chat on the same iPad,
selected Trip.XO, and asked for the original receipt in ordinary language.
The request supplied no Operation ID and expressly requested no write or
retry. ChatGPT showed HTTP 200, a receipt marked FULL with APPLIED outcome,
base revision 6 and committed revision 7. The displayed original receipt ID and digest
matched both independent owning reads. The item was identical at revision
7 before and after, and no additional write approval appeared. ChatGPT
displayed 10 seconds of thinking time. It reported one receipt lookup;
the platform exposed no detailed tool event for that turn, so a fresh
ChatGPT-to-Backend receipt request and the exact tool count remain
unverified. This confirms the user-visible prior receipt and independent
durability, with no injected transport failure or ambiguous POST.
[Original receipt on iPad](acceptance/NATIVE_V4_IPAD_R5_ORIGINAL_RECEIPT.png).

**Beta permission and branding diagnostic, 10 December NZDT.** The private
plugin displayed Trip.XO. Its existing connected App still displayed
OTR DEV QA (openid) in ChatGPT settings and both iPad and desktop approval
cards. The same App was configured for Allow low-risk actions and had an
existing primary OAuth connection. The settings view exposed permissions,
connected accounts and details. An in-place App-owner branding edit was not
verified. Preserve the existing connector and grants while qualifying it.

A fresh natural-language iPad test asked to save a private, date-only
synthetic itinerary entry. ChatGPT stopped without showing a write approval.
The independent P1 collection was byte-equivalent at the item level before
and after and contained no matching title. An independent, Preview-only test
on the same fixture returned an exact digest with L1_NORMAL_WRITE, PRIVATE
visibility and SELF participation. A ChatGPT follow-up showed a platform
approval card for Preview, with a warning about instructive tool description
content. Its request selected P6 for the generic activity wording. The
tester declined before dispatch. A separate new chat explicitly asked for
a private general itinerary Preview. The platform confirmation payload
identified the correct P1 and PRIVATE and selected PREVIEW only. One
platform approval dispatched it. The Trip.XO response then reported
OTR_CONSENT_REQUIRED and returned a continuation link with no server Preview
digest. This records a separate consent challenge after platform action
approval. Its cause and lifecycle were not established from the client
evidence. The test did not apply or retry a write. Private writes and
non-owner visibility still require their own pass evidence.

The standing Managed path and normal Trip discovery take the actor from
verified OAuth and use owning permissions. The historical finite QA and
single-rename paths are isolated from persistent Managed operation. With
the current synthetic Account, an independent authorized P1 list returned
200 and the equivalent call against a separate documented synthetic Trip
returned 403 FORBIDDEN with no data. The old fixture's Trip metadata path
returned 503 TRIP_METADATA_CLOSED, which is a different result. Neither
probe establishes ordinary access for a second eligible Account, Selected or
PRIVATE denial in a shared Trip, or Beta readiness.
See the [first-write experience contract](MCP_AI_CONNECT_UX_CONTRACT.md#native-v4-beta-brand-and-routine-write-confirmations).

**New-user entry.** Final App-first acceptance starts in the iPad App from a
distinct private tester's ChatGPT identity with zero Trip.XO installs, zero
connections, and no prior Trip.XO grant. The tester follows **Connect
ChatGPT** from Settings, installs from the direct page, signs in, completes
one Trip.XO permission review, asks a natural-language Trip question, and
returns to the App for verified state. A plugin search, copied URL,
developer prompt, or support intervention fails this test. Record each
user action, platform sign-in, authorization decision, result and delay. For
chat-first, use a separate unlinked control. ChatGPT must surface Connect
from an ordinary request and require the same single review. A connected
control must read without showing Connect. Also validate cancellation and
return from the original Import entry with its draft context intact.

**Returning iPad account after the Consent recovery rollout — 10 December
2026 NZDT.** The installed private Trip.XO plugin returned a fresh managed
Consent link after an authorized-Trip request. On iPad Safari, the existing
synthetic Account used Email OTP and selected Allow Connection once. The
success screen's Return to ChatGPT action opened ChatGPT Home. The tester
reopened the originating conversation manually. The ChatGPT response
reported HTTP 200 for the Trip list and detail. No repeated permission
prompt was observed. This run did not start
with a zero-install ChatGPT identity.

A subsequent natural-language title-only preview returned a proposed title
without any visible confirmation, but explicitly reported that it had
neither a Trip.XO server preview nor its digest. An independent owning read
matched the prior item revision and fields. The Sydney operating guide
advertised the standalone preview tool, while the connected Codex App
inventory listed 58 tools without that tool. The iPad separately confirmed
that the private Trip.XO plugin still uses the underlying App named
OTR DEV QA (openid). Plugin Creator listed separate personal private records
for Trip.XO and the legacy developer plugin. The existing App's settings
and editor did not expose a Refresh action. The underlying App and OAuth
registration were left in place. These results leave standalone preview
tool discovery in the private ChatGPT plugin, confirmation cadence on
actual writes, automatic return to the original conversation,
and authoritative Native connection status open. The Sydney status route's
separate HTTPS check returned HTTP 404.

**Physical iPad post-rollout Consent renewal and Import return — 10
December 2026 NZDT.** QA1037 started in Import with a synthetic draft and
PDF. From Import → AI Connections → Connect ChatGPT, Safari opened the
installed private Trip.XO plugin. A new conversation using Trip.XO
requested an authorized synthetic Trip and received OTR_CONSENT_REQUIRED
with a working link. The tester completed one Email OTP verification and
one Allow Connection on the branded Sydney page. The success page's
Return to ChatGPT button opened ChatGPT Home. The tester then manually
reopened the original conversation and retried the read. ChatGPT reported
HTTP 200 for both the list and detail, with no further consent prompt.
An independent owning item read on the same Trip returned HTTP 200 and
revision 7. The initial and retried turns displayed 4 and 23 seconds of
ChatGPT thinking time. End-to-end duration, exact platform call counts
and per-layer timing were unavailable. No business write was requested.

**Service timing for this recovery.** A bounded read of the Sydney
Writer logs found two successful consent POSTs shortly before the iPad
review and success captures. At 16:48:58 NZDT the POST before the review
capture took 452 ms, and at 16:49:11 the POST before the approval success
capture took 115 ms. The return-window Native Reader GET was HTTP 200
in 194 ms. These are Backend handler times. The historical log does not
distinguish the JSON action or attach an iPad correlation ID. Browser and
network latency, database-only time, OTP delivery and entry, and the
manual return and retry are outside these measurements.

Returning to Trip.XO reopened Import AI Connections. ChatGPT displayed
Unknown with the same synthetic Account, and Claude was Unavailable.
A scoped database read showed one active issuer grant, four eligible
issuer sessions, one current signed approval joining to an eligible
session, and no managed revocation. The Reader's session uniqueness
condition explains the conservative result even with the new Consent.
Back restored the original import text and PDF. This verifies returning
account recovery, the manual platform return and draft preservation.
First-install authorization, automatic return to the originating chat,
overall PRIVATE_CONNECT_PASS and provider refresh/revoke remain open.

### Sydney live item discovery alignment and ordinary iPad read
[PR #455](https://github.com/xoery83/OTR-mobile/pull/455) makes the
operational list and search tools advertise the current, family-specific
owning query. The frozen planning shape had advertised includeDeleted
for item reads even though the execution validator rejects that field.
The fix maintains both execution validators, the owning permission
checks and all frozen Capability IDs. The affected tests and independent
review passed. Full MCP had the same three failing files and four failing
tests on the exact base and the candidate. Missing historical test
artifacts and a preexisting P5 Water Taxi assertion caused those failures.
[Auth CI](https://github.com/xoery83/OTR-mobile/actions/runs/48494253686)
passed. A signed synthetic discovery of the packaged module found 59
tools, the same 103 Capability IDs and the twelve corrected item query
variants. This was isolated from the live service.

Main `11e176de9fca7ff8214f9b22c13346384b3df38b` was deployed on Sydney
Writer `9d67accd6223` with previous Writer `ef39a648b792` retained stopped.
The running module matched SHA-256
`85e984df86ef17f7c72d007e9e85f845000d243cef589b69d2c52c3e6db83dd1`.
Independent readback confirmed the prior browser and Capture hashes.
Public HTTPS health returned 200 and unauthenticated MCP and connection
Reader returned 401. The first post-cutover check through the separate
connected Codex App returned OTR_CONSENT_REQUIRED. The already-approved
iPad ChatGPT connection below could read without fresh consent. These
are separate Consumer observations.

On 10 December 2026 NZDT, a fresh iPad Safari chat from the existing
private Trip.XO plugin received one ordinary prompt requesting the C04
Owner's itinerary for 10–12 December. The prompt supplied the Trip and
Account names and date range with no tool, schema or UUID. ChatGPT
displayed Group and SelectedOwner at revision 1 and showed all P1–P6
queries succeeded with counts 2/0/0/0/0/0 and no next page. The P1
results matched the independent owning read above. There was no extra
user clarification, consent or approval and no write.
[Observed six-family iPad result](acceptance/NATIVE_V4_IPAD_C04_OWNER_ITINERARY_RECOVERY.png).

The bounded 07:25:39–07:26:19 UTC Writer window logged nine HTTP 200
tool calls. One guide (273 ms), one Trip list (441 ms), one Trip detail
(368 ms) and six Item lists (537, 276, 270, 338, 256 and 233 ms).
There was no tools/list or duplicate read indicated in the platform's
six-family result. The recorded MCP responses took 2.992 seconds
summed across handlers. ChatGPT displayed 23 seconds of thinking;
platform queueing, token usage, request arguments and database timings
were not exposed. The previous rejected requests' argument values are
unknown. This confirms the returned iPad itinerary after rollout and
does not infer the exact cause of those prior requests. Returning to
Native refreshed the original Account and still showed ChatGPT Unknown.
A separately authenticated first-party login to the C04 Owner returned
HTTP 200 for that exact Account from the live Auth Reader. ChatGPT was
CONNECTED and Claude was UNAVAILABLE. The verifier received HTTP response
headers after 374 ms. Local logout of the verifier returned 204. This is a positive
service check for the same second Trip.XO Account that read the itinerary
in ChatGPT.
[Auth Reader contract and evidence](MCP_AUTH_CONTRACT.md#positive-status-reader).

### Physical iPad positive connection status in Settings and Import

On 10 December 2026 NZDT, QA1040 on the same physical iPad used the
existing Add / Sign In Another Account action and one normal Email OTP to
activate the second synthetic C04 Owner. The same Trip's Native Today
view displayed the two controls visible to that role, Group and
SelectedOwner. Settings AI Connections completed its refresh and showed
ChatGPT Connected and Claude Unavailable.
[Connected in Settings](acceptance/NATIVE_V4_IPAD_SETTINGS_CHATGPT_CONNECTED.png).

The original Import Composer was opened from that C04 Trip. The tester
entered a new synthetic text draft without submitting it and used the
Composer AI Connections link. It showed ChatGPT Connected. Connect
ChatGPT opened the existing private Trip.XO plugin in Safari. Returning
through the iPad's Trip.XO return control restored the Composer's
AI Connections page and refreshed to Connected. Back preserved the draft
and the same C04 Trip in the Composer. This control used text only.
The separate earlier iPad attachment and PDF preservation evidence above
applies to that prior account round trip.
[Connected in Import after returning from Safari](acceptance/NATIVE_V4_IPAD_IMPORT_CHATGPT_CONNECTED.png) ·
[Original synthetic text on return to Composer](acceptance/NATIVE_V4_IPAD_IMPORT_CHATGPT_DRAFT_RETURN.png).

The tester cleared only this new test draft and, through the same normal
Native sign-in flow, restored the original synthetic Account. Its Settings
AI Connections refreshed to ChatGPT Unknown, with no Connected carryover.
The existing private ChatGPT installation and both ChatGPT connections
were retained. This qualifies positive Native status in both entries,
refresh on app return, and separation of the two observed Account states.
It does not qualify new-user installation, single-review authorization,
provider revocation, or Claude connectivity.

### Live issuer revoke and recover on the existing iPad ChatGPT installation

On 10 December 2026 NZDT, the exact synthetic C04 Owner signed in
separately with normal Email OTP. The first-party Reader showed ChatGPT
CONNECTED. The issuer listed one grant for the pinned Sydney ChatGPT
Client. Using that Account's first-party bearer, the tester called the
issuer's self-service revoke for that one Client. It returned HTTP 204
at 07:45:29 UTC. A fresh issuer list contained zero matching grants and
the same first-party Reader returned NOT_CONNECTED. Claude stayed
UNAVAILABLE. This Account had no unrelated grants in the list, so this
sample does not independently test another grant on that Account.
The separate verifier session logged out locally with HTTP 204.
[Supabase self-service OAuth revocation](https://supabase.com/docs/reference/javascript/oauth-server-revokegrant).

At 07:46:50 UTC, QA1040 reopened the old Safari ChatGPT conversation that
contained the successful authorized itinerary. The tester selected the
Trip.XO plugin and asked it to check the latest itinerary with only
C04 Owner QA, with no use of history on failure. The new response
reported a live-read failure and displayed no trip items. It showed a
generic tool error with no reconnect link or HTTP status. The Writer
recorded three MCP POST 401s (278, 43 and 37 ms) and no dispatched tool
in the bounded 07:46:49–07:47:24 UTC window. The prior authorized
conversation content remained on screen. This demonstrates denial of
new server access in the existing chat and no data in this new response.
[Old conversation rejection](acceptance/NATIVE_V4_IPAD_CHATGPT_ISSUER_REVOKE.png).

The private plugin remained installed. ChatGPT settings still showed
the C04 Owner QA row beside the original Primary. The tester selected
Reconnect on the C04 row, then Continue, completed one Email OTP and
one issuer consent review, and was redirected to ChatGPT settings.
The first ordinary read in a fresh chat at 07:50:00 UTC presented
OTR_CONSENT_REQUIRED and a working continuation link with no data.
The second formal flow required another Email OTP on C04 Owner QA
and one business consent review. Allow succeeded. Return to ChatGPT
opened Home, so the tester reopened that new conversation and reselected
Trip.XO.

The 07:52:28 UTC retry showed exactly Group and SelectedOwner, both at
revision 1. It reported completed P1–P6 counts 2/0/0/0/0/0 with no next
page. ChatGPT displayed 18 seconds of thinking. The Writer logged
eight successful tool calls in the 07:52:28–07:53:00 UTC window (one
guide, one Trip list and six item lists). Summed handler time was
3.976 seconds. There was no write. A separate normal first-party
verification returned HTTP 200 for the exact C04 Owner with ChatGPT
CONNECTED, Claude UNAVAILABLE and local logout 204. The original
Primary row and the original Native Account were retained.
[Live post-reconnect results](acceptance/NATIVE_V4_IPAD_CHATGPT_ISSUER_RECONNECT.png).

This case qualifies actual provider grant revocation, denial of a new
read after revocation, and manual recovery of the same private connection.
Automatic OAuth refresh, an actionable in-chat response to 401, Native
rendering of NOT_CONNECTED for the revoked Account, zero-install,
and one-review connection acceptance remain open.

### OAuth 401 recovery signal and live iPad Preview approval

[PR #460](https://github.com/xoery83/OTR-mobile/pull/460) on Main
`e8c84e93e0ce3f4498ea70ba195f1a8ae3659bf9` was deployed on Sydney Writer
`f684b6bc77c2` with `9d67accd6223` retained stopped. The exact Managed
MCP bundle hash was
`7f5453d5cf1773903aa5b9801db69ec7fe5cd449e4c781685bd3f99654bb2a3b`.
The browser and Capture hashes were preserved. Targeted tests, independent
review, Auth CI and isolated packaged checks passed. Live HTTPS gave
health 200 and anonymous Reader 401. The public MCP challenge returned
401 with its resource metadata and scope when no credential was sent.
A deliberately invalid synthetic bearer returned the same 401 challenge
with `error="invalid_token"`. This demonstrates the HTTP signal, not a
real provider's user-facing recovery after the change.
[RFC 6750 bearer errors](https://www.rfc-editor.org/rfc/rfc6750#section-3.1).

After the C04 Owner's manual reconnect and before this rollout, a fresh
iPad ChatGPT conversation asked in ordinary language for a validated,
unsaved group-visible P1 proposal named QA C04 Preview Walk for
10 December 2026. The user supplied the date, no set time and visibility;
the ChatGPT proposal separately displayed whole-group participation.
The platform asked to allow the `create_trip_item` tool and displayed a
warning that the tool description attempted to prescribe risk and approval
behavior. Platform Details showed mode PREVIEW. Allow Once sent one
`create_trip_item` request (Writer HTTP 200, 421 ms). The displayed
result included L1_NORMAL_WRITE, an original Operation and a validated
Preview digest. The separate read-only `preview_otr_write` helper was not
invoked. Independent owning reads found no receipt at the exact Operation
(404 NOT_VISIBLE) and zero title matches in the complete P1 list. No Apply
or business write occurred in this sample.
[ChatGPT warning on Preview](acceptance/NATIVE_V4_IPAD_PREVIEW_APPROVAL_WARNING.png).

[PR #461](https://github.com/xoery83/OTR-mobile/pull/461) moved platform-
facing write descriptions to factual Preview and Apply semantics.
The existing operating guide, tool annotations, risk policy and execution
checks were unchanged. The exact reviewed Main
`6cc298c68320b28321da29e667e8d6ac55feae34` was deployed on Sydney
Writer `20a9630a3470`, retaining `f684b6bc77c2` stopped. The running
module SHA-256 matched
`94328b4500d2b9cb098dd323c290d2908a26ed57269752efdcf99f568ed7a0ce`.
Browser and Capture hashes were preserved. Independent HTTPS returned
200 for health and 401 for anonymous MCP and the Reader. A local signed
test of the installed package showed 59 tools, the same 103 Capability
IDs and factual descriptions for all 22 write tools with write
annotations preserved. Auth CI and independent review passed.

At 08:13:10 UTC on QA1040, the tester sent the same no-save prompt to a
fresh private Trip.XO chat using the same C04 Owner without changing
permissions. ChatGPT showed the proposal as unsaved, reported the
dedicated `preview_otr_write` unavailable and issued no Preview digest.
The Writer logged the guide, Trip list and Trip detail (814, 481 and
458 ms). The platform displayed 16 seconds of thinking. One no-save
diagnostic follow-up at 08:14:35 UTC still displayed an approval card
with the risk/approval warning. The tester declined it. A capability
schema call was logged (415 ms). No tools/list or Preview or Apply tool
was logged in the bounded 08:13:09–08:16:00 UTC window. The existing
private client has not demonstrated adoption of the updated catalog or
exposure of the standalone Preview. The two checks do not establish what
the platform cached or exactly which descriptions its classifier used.
[Observed standalone Preview unavailable](acceptance/NATIVE_V4_IPAD_STANDALONE_PREVIEW_UNAVAILABLE.png).

A later fresh ChatGPT P6 attempt on the same iPad used an ordinary
activity creation request for the synthetic C04 trip, with a named
activity, explicit date, whole-trip visibility and participation, and
no booking or ticket. The independently read complete P6 list was
empty before the request. ChatGPT reported the dedicated Preview
unavailable. A no-save preview follow-up also stopped. ChatGPT said it
interpreted the guide as requiring the dedicated helper, even though
the creation tool exposed PREVIEW. The Writer's bounded 08:24:44–08:26:22
UTC log recorded only guide, Trip list and Trip detail (853, 793 and
436 ms). No Preview or Apply was observed. The guide candidate explicitly
describes the existing single-operation Preview fallback when the
dedicated helper is unavailable. This preserves access, the digest,
original operation and Apply enforcement. One-confirmation UX still
depends on the actual ChatGPT client.

### Physical iPad P6 create and automatic OAuth refresh

[PR #464](https://github.com/xoery83/OTR-mobile/pull/464) deployed the
single-operation Preview instructions from Main `9f82f044aa19` on Sydney Writer
`5fed50bc993d`. The previous Writer `20a9630a3470` was retained stopped.
The unchanged dedicated read-only Preview remained unavailable in the
existing private ChatGPT client. The regular create tool reached the verified
Preview using its existing PREVIEW mode.

On QA1040, a fresh private ChatGPT conversation asked in ordinary language
for a group-visible activity with whole-group participation, no booking or
ticket, and a Preview before saving. The complete owning P6 list was empty
before the test. ChatGPT showed two separate action confirmations with the
legacy app name, first for PREVIEW and then for APPLY. The user reviewed the
proposed fields and requested the exact validated Preview be saved once.
Writer PREVIEW returned HTTP 200 in 146 ms and APPLY returned HTTP 200 in
1,389 ms. The action details showed the identical digest and Operation
`71a8f213-4e2a-4d4b-9c1f-8e5b2c79d603` on both calls.

A separate first-party read confirmed one APPLIED receipt
`237e1a9e-f8af-4ebb-a6e6-fd0c061ab71b` for the original Operation and one
P6 object in the complete list. The owning object was revision 1, on
11 December 2026, with GROUP visibility and WHOLE_GROUP participation.
The original authorized iPad member saw the same title on the correct day
after returning to the Native itinerary and scrolling.
[Native activity screenshot](acceptance/NATIVE_V4_IPAD_C04_P6_NATIVE_READBACK.png).
This case covers create only. The foreground 15-second target, P6 edit,
single write confirmation and platform action label remain open here.

The exact synthetic C04 Owner OAuth session had no refresh stamp at
08:30:40 UTC. Its issuer recorded a refresh at 08:41:19.159 UTC, immediately
before the first business tool call in that conversation. No new sign-in,
Connect or review occurred during that refresh. The same sole eligible
session and business approval remained at 08:50:25 UTC. In a new iPad
ChatGPT conversation at 08:50:13 UTC, after the original bearer expiry
of 08:49:16 UTC and before business Consent expiry of 08:51:22 UTC,
the Writer returned 200 for the guide, Trip list and two Item list calls
(365, 773, 65 and 521 ms). ChatGPT displayed the current activity and
reported 15 seconds of model thinking separately from the Writer timings.
[Refreshed ChatGPT read](acceptance/NATIVE_V4_IPAD_C04_REFRESH_READ.png).
This verifies an actual refreshed consumer connection on the existing
installation.

The same independently signed-in first-party verifier received ChatGPT
CONNECTED at 08:44:28 UTC and UNKNOWN at 08:49:53 UTC, both HTTP 200.
Its local logout returned 204. The Reader's original signed bearer proof
had expired while the refreshed third-party client could still call MCP
within the active business approval. This is an Auth-owned evidence gap.
Current Reader semantics correctly withhold Connected in this case.

### Physical iPad read-only finance after the timeout rollout

On QA1037 on 10 December 2026 NZDT, Import → AI Connections → Connect
ChatGPT opened the existing private Trip.XO plugin in Safari. The tester
started a new conversation and used one natural-language question about
expenses, the ledger balance and settlements in an authorized synthetic
Trip. ChatGPT reported HTTP 200 for Trip list, Trip detail, expense list,
settlement preview and settlement list. There was no clarification,
repeated consent or write prompt.

ChatGPT showed two expense records totaling NZD 2.41, a zero net balance
and no transfers. Separate owning reads confirmed both expense amounts,
240 and 1 NZD minor units, and both were DRAFT and excluded from settlement.
The independent settlement preview returned PREVIEW_READY with no
eligible inputs, two DRAFT exclusions, zero balance, and no transfers.
The settlement list contained no items. A separate owning Ledger history
read returned five events for the first expense. The ChatGPT response
did not report a Ledger history call. No business write was requested.

ChatGPT displayed 27 seconds of thinking time. The first screenshot of the
complete result was 53 seconds after sending the question. The bounded
Writer log showed MCP POST handler times of 47–782 ms in that initial
response interval, but did not expose client correlation or JSON-RPC
method. The platform tool count, exact user wait, model token usage and
database-only duration were unavailable.

Returning from Safari reopened Import AI Connections for the same
Account. The page displayed Unknown for ChatGPT and Unavailable for
Claude. One nearby Reader GET returned HTTP 200 in 212 ms. Back restored
the original text and PDF. This is a post-rollout returning-account read
and draft control. A true iPad consent timeout, positive Native Connected
and zero-install acceptance are still open.

### Owner ChatGPT P3 creation and foreground iPad timeline

On 11 December 2026 NZDT a fresh desktop conversation in the existing
private Trip.XO plugin used one natural-language synthetic stay confirmation:
Fern QA Lodge P3, 1 Example Road, Nelson, New Zealand, check-in 10 December
and checkout 12 December 2026, expected arrival 15:00 Nelson time,
hotel-permitted check-in 14:00–20:00, group sharing and no expense.
The tester supplied no schema, tool name or identifier. An independent
normal C04 OTP session verified zero exact matches in the owning
collection before Apply, then closed its own session.

ChatGPT displayed one platform Allow Once card for PREVIEW. The tool
reported PREVIEW and L1_NORMAL_WRITE with digest
`82b5a6d4661d39b7161bf500fa86ee96a575ea940d62bf9304561957301700a1`.
The preview labelled group visibility and whole-group participation
separately, but inferred the latter from sharing. The tester explicitly
confirmed that everyone was staying there before saving. The second
platform Allow Once card was APPLY with the same digest and operation
`87d2cc41-7e32-4d61-8ba7-3b88c993df62`. No OAuth or Consent prompt was
observed. Two platform approvals were still required.

The owning receipt `a0d4f946-898b-4be0-b4eb-6ddb9da1a2bf` was APPLIED,
with one created item `cf95c72e-1ab7-4a25-95ab-3e92d311cf81` at revision 1.
The independent authenticated collection contained exactly one matching
record. The object and original-operation routes both returned HTTP 200
(178 and 161 ms respectively). The independent receipt hash matched the
owning command ledger. Readback preserved the title, property name,
authored address and locality, both civil dates, the ESTIMATED 15:00
arrival in Pacific/Auckland, and the separate 14:00–20:00 property policy.
Checkout time and rooms stayed unset. Two nights were derived. Group
visibility and all three participants matched. Booking summaries and
expense links were empty. Only the independent login session was closed.

Sydney logged eight successful tools. The initial sequence was operating
guide, Trip list, capability schema, Trip detail and a second capability
schema. PREVIEW took 413 ms and APPLY 754 ms. One subsequent item read
took 294 ms. ChatGPT displayed 13 seconds of thinking in the saving turn.
This instrumented qualification included manual inspection of both
approval payloads. Tokens and database-only execution latency were
unavailable.

The physical QA1054 iPad stayed on the same Trip timeline without a tap,
refresh, or navigation from before Apply until the new item rendered.
The authoritative ledger recorded the write at 06:30:47.320039 UTC.
The first positive frame ended at 06:30:55.581700 UTC, a raw difference of
8.262 s. Independently of the server clock, that frame ended 11.263 s after
the Mac timestamp taken before the single Allow Once click. That provides
a conservative within-15-seconds foreground bound for this creation.
The detail page subsequently displayed the dates, two nights, time zone,
arrival, separate policy window, address and group participation.
[P3 timeline](acceptance/NATIVE_V4_QA1054_P3_CREATE_LIVE_TIMELINE.png) ·
[P3 detail](acceptance/NATIVE_V4_QA1054_P3_CREATE_DETAIL.png).

This case is evidence for otr.p3.create, the same-item read, and
foreground Native visibility.

#### Native P3 amendment and real ChatGPT reverse read

On the same physical QA1054 iPad, the tester opened the existing stay
and changed only its check-in date from 10 to 11 December 2026 through
the ordinary editor. The checkout date remained 12 December, so Native
displayed one night. Independent owning-object HTTP 200 (280 ms)
confirmed the same Trip and Item at revision 2, and the complete
authorized collection still contained exactly one match. A recursive
before/after comparison of the owning object verified that only the
check-in civil date, derived nights, and item revision changed.
The original Native write receipt was not independently read.

A new desktop Trip.XO conversation requested current dates, arrival,
property check-in window and address by stay and Trip names. The user
did not supply the expected new date. It first returned
OTR_CONSENT_REQUIRED without business data. A separate first-party
Auth Reader query returned UNKNOWN for ChatGPT in that interval. The
official continue link opened Trip.XO sign-in. An initial OTP request
was rate-limited, and one retry after cooldown delivered a code. One
normal C04 OTP sign-in and one Allow Connection completed the formal
authorization. The return button opened ChatGPT Home. The tester
manually switched to the original test conversation and retried the
read with Trip.XO selected. No tool approval was requested for the read.

Sydney logged five successful tool calls on that retry: operating
guide 146 ms, Trip list 381 ms, Trip detail 747 ms, item search 251 ms,
and item detail 311 ms. ChatGPT displayed 15 seconds of thinking and
reported the same authoritative Item at revision 2 with the 11–12
December dates, one night, 15:00 Pacific/Auckland arrival,
14:00–20:00 policy window, and unchanged text-only address. No write
tool ran. This is a Native-to-MCP R3 pass for the revised P3 date after
recovery, not a pass for direct return to the original chat. MCP-side
P3 update and room add/update/remove still require separate evidence.
[Native date amendment](acceptance/NATIVE_V4_QA1054_P3_NATIVE_DATE_EDIT.png) ·
[ChatGPT reverse date read](acceptance/NATIVE_V4_CHATGPT_P3_REVERSE_DATES.png).

#### ChatGPT P3 room addition and Native display gap

On 11 December 2026 NZDT a new desktop conversation in the existing
private Trip.XO plugin received a natural-language hotel confirmation
for the same synthetic stay. The tester specified two Twin rooms,
two guests per room, and asked for a preview while retaining the
other stay details. A complete independent owning read from the
preceding amendment had confirmed revision 2 with no rooms.

The deployed Managed Beta path accepted `otr.p3.update` and returned a
server-validated PREVIEW for `SET_STAY_DETAILS` at base revision 2.
The approved `roomChanges` contained one sparse ADD with one stable room
identity, category Twin, quantity 2, and capacity 2. That group represents
two rooms and does not change the three-person participation. A separate
audit prompt asked ChatGPT to expose the previous preview identifiers
without re-invoking the tool. The Apply card used the original operation
`c4e7d6c1-4a90-4c89-9e51-9a2e607bb310` and digest
`c59ede0ff50d85f52e01a341f6cf37bebd7fd868e707a47e1bf324a5ca748e39`.
The displayed risk was L1_NORMAL_WRITE. No platform prompt appeared for
Preview. After one explicit save message, one platform Allow Once card
appeared for Apply. There was no extra OAuth or Consent. The card still
displayed the legacy App label and a tool-description warning.

Sydney recorded nine successful calls: guide (119 ms), Trip list (387 ms),
Trip detail (328 ms), item search (267 ms), initial item read (278 ms),
capability schema (50 ms), PREVIEW (129 ms), APPLY (918 ms), and final
item read (289 ms). ChatGPT showed 28 seconds of thinking on the initial
preview turn. An independent normal C04 first-party session read the
complete authorized collection and found one stay. The owning item
and operation reads returned HTTP 200 (260 and 139 ms). The same item
advanced from revision 2 to 3 with the one expected room entry. Its
entire prior object matched after removing only the revision delta and
the new room entry. The original APPLIED receipt
`e41e0ca0-c5ff-40a3-9c11-12f1567acc55` matches the ChatGPT result and
proves the same target and base/committed revisions. Its timestamp was
06:54:19.587934 UTC. No duplicate stay, duplicate room record, booking
or expense link appeared. The separate login session was closed.

The physical QA1054 iPad remained on the same stay detail during Apply
and the foreground sample. It did not surface the saved room facts.
The Native presentation adapter `localStayPresentation` does not project
rooms into `StayRead`, and the stay detail therefore has no room field to
render. This is an open Native display and room-specific 15-second
acceptance gap. This sample qualifies MCP ADD under F301. PATCH,
explicit null clearing and REMOVE remain open, as does confirmation
behavior on subsequent writes.
[ChatGPT saved room and preserved details](acceptance/NATIVE_V4_CHATGPT_P3_ROOM_ADD.png).

#### QA1055 P3 room capacity change and foreground iPad display

[PR #506](https://github.com/xoery83/OTR-mobile/pull/506) carries Core room
facts into the existing Stay detail with localized room quantity and
per-room capacity. Independent review, 52 focused tests, typecheck,
UI guard, scoped ESLint, and [Auth CI](https://github.com/xoery83/OTR-mobile/actions/runs/48733025315)
passed. The QA1055 signature contains the reviewed source
`a213f8279da1495d7fdab94bb69db9cd33a101ed`, with tree
`2530ca11e370a0608db2ee0251a2ed46f0f6e900` identical to merged Main
`a92a3c9471996a7cd95ae352727b2398e2d8f72a`. CoreDevice confirmed the
in-place iPad upgrade from QA1054. QA1054 remains available for rollback.
The existing C04 Account opened the same stay, and the Chinese detail
showed Twin, quantity 2 and capacity 2 per room.

A fresh actual private ChatGPT conversation received a natural-language
hotel amendment: an extra bed increased capacity per Twin room from
two to three. It targeted the existing room group and retained room
quantity and category. The approved PREVIEW carried a sparse PATCH of
capacity only at base revision 3, operation
`f8a19c3e-9e2d-4c21-a1b8-5f8b23e917ac` and digest
`556ad24e71bfc726be3a13afccd272fde9187df3efdcb014de7d1a64fb62e587`.
One platform Allow Once appeared for PREVIEW. After a single explicit
save message, APPLY ran without another platform card. The two P3
samples thus place the platform prompt at different phases.

The original APPLIED receipt `91304462-f6c6-4965-92a9-6f7a1facef16`
matches the same Item with base revision 3 and committed revision 4.
An independent normal C04 session found exactly one stay and read the
owning item and receipt over HTTP 200 in 168 and 137 ms. A recursive
comparison found only capacity 2→3 and revision 3→4. The same room
identity, category and quantity remained, along with every other field.
The independent first-party login session was closed.

Sydney logged nine successful tool calls, including one guide, one
capability schema, PREVIEW in 98 ms, APPLY in 1007 ms and one post-save
item read in 466 ms. ChatGPT displayed 21 seconds of thinking on the
save turn. The physical iPad remained on the same detail with no tap,
manual refresh or navigation. The receipt recorded commit at
07:10:05.516715 UTC. The first positive frame ended at
07:10:07.415517 UTC. The raw clock difference was 1.899 s. The Mac
recorded the send lower bound at 07:09:58.050855 UTC on the same
clock as image capture, providing an upper bound of 9.365 s for the
commit-to-visible path, inside 15 seconds. This qualifies the affirmative
capacity PATCH under F301. Clearing and removal were tested separately below.
[Room before](acceptance/NATIVE_V4_QA1055_P3_ROOM_BEFORE.png) ·
[Room after](acceptance/NATIVE_V4_QA1055_P3_ROOM_UPDATED.png).

#### QA1055 explicit P3 room capacity clear

A new actual private ChatGPT conversation requested clearing the
withdrawn capacity for the existing Twin rooms while retaining the
room category, quantity and stay. A normal natural-language prompt
produced an L1_NORMAL_WRITE PREVIEW at Item revision 4 without a
platform card. The displayed operation was
`9b4a21e8-6f53-4c82-a5d1-87e3b620f942` and digest
`d3336c4915a9f36b75690fcbf538ba3505b6d85a90cd4c56f1bbda391a5e9aef`.
One explicit save message and one platform Allow Once applied the
exact preview. The Apply panel showed sparse PATCH on the same room
identity, only `capacity: null`, with the exact operation and digest.

The separate normal C04 session confirmed one stay in the authorized
collection. The original APPLIED receipt
`d72f2de6-9a88-41b9-9059-16365c1b5b3b` committed revision 4→5. Owning
item and original operation reads returned HTTP 200 in 263 and 234 ms.
The full before/after object changed only revision and capacity
3→omitted. The authoritative collection explicitly contained a null
capacity with field state CLEARED. The room identity, Twin category,
quantity 2 and every other stay field were preserved.

Sydney observed nine successful tool calls. It logged the guide
(635 ms), Trip list, capability schema, search, Trip and item reads,
PREVIEW (81 ms), APPLY (978 ms), and one final item read (326 ms).
The ChatGPT preview turn displayed 26 seconds of thinking.
The iPad remained on the same foreground detail without a tap or
manual refresh. The room card retained Twin and quantity 2 while the
capacity line disappeared. The receipt timestamp was
07:17:39.695643 UTC. Frame 015 still showed capacity. Frame 016
ended at 07:17:43.484966 UTC with it absent. The raw clock difference
was 3.789 s. The same Mac measured an upper bound of 7.136 s from the timestamp before
Allow Once to the positive frame end, bounding commit-to-visible.
[Capacity cleared](acceptance/NATIVE_V4_QA1055_P3_ROOM_CAPACITY_CLEARED.png).

#### QA1055 P3 room removal

In a separate actual private ChatGPT conversation, a natural-language
synthetic hotel update requested removing only the Twin room entry.
The first reply found the Trip but reported server validation incomplete.
Sydney logged only guide and Trip list. One follow-up asked ChatGPT to
read the existing stay and validate the same proposal without saving.
No manually supplied tool name, schema or identifier was used. The
result was an L1_NORMAL_WRITE PREVIEW for sparse REMOVE at Item revision
5. The original operation was `bc9e3f12-7d48-4b61-9a52-6c8f2e19d407`
and digest was
`ecff483e8cf0e2d4a825ffaf0545f96bd500e5d9b8ad30aa82b16f59a7be56eb`.
After one save message and one platform Allow Once, Apply used the
same operation and digest and removed only the reviewed room identity.

An independent normal C04 read found exactly one stay, the same Item at
revision 6, and no Room row for the target. The before/after owning
object comparison differed only in the room array and revision. Its
original APPLIED receipt `67352816-667c-4e4e-ba57-6c5f48f0ce69` matched
the ChatGPT result and revision 5→6. The owning item and receipt calls
returned HTTP 200 in 191 and 165 ms, respectively. The empty room list
did not cancel the stay or change dates, policies, place, participation
or linked business objects. The separate normal login was closed.

Sydney logged nine successful calls across the initial query, the
follow-up, and the save. The three Guide/Trip/schema discovery calls
were distinct. PREVIEW took 125 ms, APPLY 910 ms and its final item read
383 ms. ChatGPT showed 10 seconds of thinking on the first turn and
20 on the follow-up. The iPad stayed on the same foreground detail
with no tap, manual refresh or navigation. The receipt timestamp was
07:23:39.746765 UTC. Frame 024 showed the room, and frame 025 ended at
07:23:48.097393 UTC with the room card gone and the stay details still
visible. The raw clock difference was 8.351 s. On the single Mac clock
the pre-Allow timestamp to first positive frame was 11.183 s, bounding
commit-to-visible within 15 seconds.
[Room removed](acceptance/NATIVE_V4_QA1055_P3_ROOM_REMOVED.png).

Together the scoped existing-account runs qualify ADD, capacity PATCH,
explicit clearing and REMOVE for F301. The negative wrong-room cases
and a ChatGPT-side amendment to stay dates are separate. These runs do
not qualify a new private installation or Claude.

### Owner desktop empty finance case with a Writer trace

On 11 December 2026 NZDT the Owner's existing private Trip.XO installation
opened a new desktop ChatGPT conversation. One natural-language request
selected the synthetic C04 Owner QA account and named the C04 A QA
choose-another Trip, then asked for expense history and settlement
balances with no changes. No tool name, schema or identifier was supplied.

Sydney logged six successful tool calls for this sample: operating guide
146 ms, Trip list 450 ms, Trip detail 726 ms, expense list 1081 ms,
settlement preview 453 ms, settlement list 664 ms. All returned HTTP 200.
There were no duplicate reads, additional user turns, prompts for
authorization or approvals, or write, Apply or Receipt calls. ChatGPT
displayed 16 seconds of thinking. The first screenshot at 22 seconds showed
financial results still rendering. The first finished screenshot was taken
76 seconds after the send timestamp, so it is an upper bound for visible
completion. Platform-only overhead, tokens and database-only time were
unavailable.

ChatGPT showed zero expenses, NZD 0.00, three Ledger members and no confirmed
settlement or settlement history. An independent authenticated C04 MCP
client returned an empty complete expense list and settlement list, plus
three zero balances, no eligible inputs, exclusions, blockers or transfers
and no confirmed settlement. One independent expense lookup had a client
transport close after HTTP 200 at Sydney. A single read retry returned the
body. This was outside the ChatGPT measurement window. Evidence applies to
the existing matrix rows otr.expense.list, otr.settlement.preview and
otr.settlement.list for an empty authorized Trip. No expense was available
for per-expense Ledger history, and this sample does not validate
nonzero settlement arithmetic or an independent new user.

### Physical iPad network-loss control

On QA1037 on 10 December 2026 NZDT, Import AI Connections initially
showed ChatGPT Unknown and Claude Unavailable. The tester temporarily
enabled Airplane Mode on the wired iPad and verified Wi-Fi was off.
Both rows displayed Connection status unavailable, including after
a manual refresh. The Account label stayed in place. A bounded Sydney
Reader log showed no requests in the verified offline interval.

After restoring Airplane Mode and Wi-Fi to their original settings, the
page showed Checking connection. The nearby Reader logs returned HTTP 200.
Re-entering the same page settled to ChatGPT Unknown and Claude
Unavailable. Back returned to the same original Import text and PDF.
This physical run began with an Unknown ChatGPT state.

A separate component regression reproduces an earlier Connected snapshot
surviving a quick disconnect and reconnect before the offline effect settles.
The shared Native component now invalidates the pre-disconnect Reader
result, including a response that arrives after the offline render.
The tests show Unavailable offline, Checking connection on reconnect,
and the next authoritative result only after the fresh Reader resolves.
These component tests are separate from the QA1037 device run.

### QA1040 iPad build and authorization cancellation

The signed QA1040 build came from Main
`3a7da6e19126dc78fa60a22174a2d984d00fa001`. CoreDevice verified
the original QA1037 and the in-place QA1040 installation on the same
wired iPad. The bundle uses the existing App identifier and entitlements,
the Sydney DEV transport and the same private plugin URL in Expo config.
The [approved connectivity repair](https://github.com/xoery83/OTR-mobile/pull/440)
is present. Its native JS SHA-256 is
`5d906e97f9f1d85932ef2f663ff40f975cb619dfccb4adcdc5644cad73b49251`.
The signed QA1037 fallback remains available. No TestFlight or
Production distribution occurred.

The relaunch retained the previous synthetic Account and Trip list.
Reopening Import restored the original text and PDF. In QA1040,
Airplane Mode made both provider rows Unavailable. Wi-Fi was restored
and the page settled at ChatGPT Unknown and Claude Unavailable. The
nearby Sydney Reader requests returned HTTP 200. The device stayed on
QA1040. Its original Import draft is ready for the next run. The
positive Connected fast-reconnect case remains a component
regression because this live Account began Unknown.

Before the upgrade, a new QA1037 ChatGPT conversation requested an
ordinary Trip list through the existing private plugin. The expired
business Consent returned OTR_CONSENT_REQUIRED and no Trip list.
The generated Authorize Trip.XO button did not open anything on
iPad Safari even after the keyboard closed. A follow-up request for
the plain link reached the branded Sydney sign-in form. The tester
closed that tab before signing in. Safari selected another existing
tab and the tester manually reopened the originating conversation
before returning to Trip.XO. The App refreshed to Unknown, and Import
restored the original draft and PDF. The Writer recorded the consent
page GET and no consent POST in the bounded cancellation window.
This is pre-login cancellation. A formal Deny action and a first-time
OAuth cancellation still require separate live tests.

### Managed Consent timeout recovery

[PR #436](https://github.com/xoery83/OTR-mobile/pull/436) and
[Auth qualification](https://github.com/xoery83/OTR-mobile/actions/runs/48469948608)
passed for the browser change. A Managed decision and its automatic
read-only readback use one 20-second deadline. Once it elapses, the
existing Check access decision action starts a new read for the original
request. The browser never submits a second decision for that attempt.

The same isolated Chrome fault injected a 15-second failed decision
response followed by a stalled read. The previous asset showed the
uncertain state at 35.137 seconds and the new one at 20.154 seconds.
macOS WebKit on a tablet viewport ran the exact HTTPS-downloaded
deployed asset. It displayed the recovery state at 20.004 seconds,
recovered the original decision from the manual read, and intercepted
the verified ChatGPT destination after local sign-out. Both engines
observed one decision submission. Auth, business and platform requests
were intercepted by synthetic fixtures, including the return
destination. These are browser measurements under the specified fault.
Physical iPad timeout recovery remains open.

Sydney Shared DEV Writer `e0e947117fe9` replaced only the browser asset
after merging `ec8a4939f2589fc2b91b492f6305d221870483eb`. Writer
`5538dd0d02fa` is retained stopped. Public HTTPS independently matched
browser SHA-256 `3f2819edc04aee0b81a07277a9a116436c98d64c7b41b338aadc59c9ecf3ab4f`.
Health returned HTTP 200, anonymous Reader HTTP 401, and the existing
connected consumer Account context read succeeded. The Writer also
verified the existing Capture, Managed MCP and runtime configuration.

### Physical iPad chat authorization link and formal cancellation

[PR #442](https://github.com/xoery83/OTR-mobile/pull/442) is on Main
`01b3c0d4005b4d3303675484e9e608b7d378d28e`. Auth CI passed in
[run 48477648984](https://github.com/xoery83/OTR-mobile/actions/runs/48477648984).
The packed candidate differs from the preceding deployed Managed MCP
module only in the on-screen authorization message. Isolated signed
discovery kept 59 tool names and the existing 103 Capability IDs.
One exact challenge yielded the original branded Markdown URL. No
business dispatch happened in that fixture.

Sydney Writer `7a6e978cbf7e` is healthy and retains stopped Writer
`e0e947117fe9`. The independent runtime read matched Managed MCP
SHA-256 `91b8e66c9fbfee7ec5dca5f48e067bf98ea425b6732b8bbe8f9024f39c960aa3`.
The browser bundle byte hash, Capture, and Writer configuration were
preserved. Public HTTPS health returned 200 and the anonymous Native
connection Reader returned 401.

On QA1040 on 10 December 2026 NZDT, the returning synthetic tester
opened the private Trip.XO plugin from Native Import and started a
fresh Safari chat. One ordinary request to list accessible Trips
returned a clickable Trip.XO authorization text link on its first
response. The user tapped once and reached the official Sydney sign-in
page. There was no extra user prompt to obtain the link and no Trip
data before authorization. ChatGPT displayed seven seconds of thinking
time.

The tester signed in to the same synthetic Account with one Resend
Email OTP and reached the formal permission panel. Selecting Cancel once displayed Connection
canceled. Closing the authorization tab returned to a different
existing Safari chat tab. Returning to Trip.XO refreshed to ChatGPT
Unknown, and Back restored the original Import text and PDF. A bounded
Writer read found the consent page GET, two HTTP 200 consent POSTs near
the review and cancel captures, and a nearby HTTP 200 Reader response. The
log does not identify the JSON action or provide an iPad request ID.
The visible result verifies cancellation of this request after
sign-in. It does not qualify first-time OAuth cancellation, provider
revocation or a positive Native Connected state.

### Physical iPad retry after denying permission

On QA1040 on 10 December 2026 NZDT, the same synthetic tester opened
Trip.XO again through Import AI Connections after the formal cancellation.
ChatGPT still showed its existing provider connection. In a fresh chat,
the first request to list accessible Trips returned a new clickable
authorization link and no Trip data. The tester opened the link, signed
in with one Email OTP and selected Allow once in the official review.
Trip.XO showed Authorization successful within the four-second observation
window after selecting Allow.

Return to ChatGPT opened the platform home page. The tester manually
reopened the original conversation, selected Trip.XO and repeated the same
natural-language query. ChatGPT then showed that Trip.XO returned actual Trip
records, without another permission prompt. The only Trip request was a
read. Returning from Safari reopened Native at My Trips. Opening Settings
AI Connections for the same Account showed ChatGPT Unknown and Claude
Unavailable. This pass did not confirm restoration of the original Import
view on the successful return or verify the original draft again.

This verifies the retry after a denied permission request for an existing
provider connection. The provider OAuth flow redirects only after the
registered callback is validated. The managed recovery decision returns
a decision and request identity without a conversation destination, so
the current Return to ChatGPT action opens the provider homepage. The
current browser component and repository tests passed all 85 cases at
this checkpoint. The supported issuer callback and the conversation
return are separate acceptance checks. Original conversation return,
Native Connected status and zero-install acceptance remain open.

### Private App tool discovery reconciliation

On 10 December 2026 NZDT, Plugin Creator read the current releases of the
personal Trip.XO plugin and the legacy OTR DEV QA listing. Their .app.json
files reference the same exact App. The package has no separate tool
inventory. The connection and confirmation screens still showed the
legacy App label under the Trip.XO plugin.

The connected Codex App exposed exactly the 58 names in the
[previous discovery record](acceptance/NATIVE_V4_SYDNEY_TOOL_DISCOVERY_20261209.json).
There were no name additions or removals. An isolated discovery using a
signed synthetic OAuth session before Managed Consent on the exact Sydney
bundle from PR #421 returned those 58 plus the read-only
preview_otr_write, preserving the 103 frozen Capability IDs. The fixture
sent no business requests or network traffic. The connected Codex tool
inventory and the iPad conversation are separate observations. The raw
ChatGPT tool inventory is still unverified.

OpenAI documents a Refresh action for directly connected MCP servers and
owner-side App management controls where available. The settings and
editor inspected on this personal connection did not show Refresh.
The App reference, private audience, OAuth grant and permissions were
left in place. In the zero-install run, first verify that the new identity
can open the private plugin directly from the App. After successful
authorization, test a natural-language preview with a separate synthetic
write case and verify the server digest before applying any change.

[OpenAI connection and refresh guide](https://developers.openai.com/plugins/deploy/connect-chatgpt#refresh-metadata) ·
[OpenAI App management controls](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt)

**Owner desktop recheck — 11 December 2026 NZDT.** The personal Trip.XO
plugin settings opened the same underlying legacy App. Its App settings
showed Allow low-risk actions, existing account connections and the linked
legacy plugin. The legacy plugin editor exposed wrapper fields and an
Advanced view, where .app.json contained the same App reference. Neither
screen exposed an underlying App rename, tool scan or Refresh action.
OpenAI documents workspace-admin refresh and App rename where the relevant
controls are available. The desktop checks found no such action for this
personal installation.

At 06:13:58 UTC a fresh desktop ChatGPT chat explicitly selected Trip.XO
and requested an unsaved server preview of a synthetic C04 P6 notes
change without requesting write access. ChatGPT reported the read-only
server preview unavailable and showed 8 seconds of thinking. From
06:13:57 UTC through the completed response, the Sydney managed MCP log
recorded one operating-guide call, HTTP 200 in 247 ms. It recorded no
tools/list, Preview or Apply. The exact running MCP artifact was checked
separately using an isolated signed fixture, where tools/list exposed
preview_otr_write as read-only among 59 tools and preserved the 103
frozen Capability mappings. The browser result describes what this
conversation could use. The raw ChatGPT tool inventory and the cause of
any platform metadata divergence remain unverified. No write approval
was submitted.

**Second-account diagnostic on the existing installation.** The Owner
opened Connect another account on iPad; DeviceHub showed Sydney's connection
page. One normal Email OTP send reached the dedicated QA receiver. The
original code was submitted once through the original iPad form, which
returned to ChatGPT's App settings. The expected additional QA account was
absent in both the first settings view and the resumed readback; the
previous Primary remained visible. No second send, business read or grant
approval is inferred. This result is separate from final App-first acceptance.
The current plugin readback is personal USER scope and PRIVATE. A distinct
tester's access to the exact App entry is still unverified; the documented
private workspace invitation is subject to the Owner's workspace and test
identity selection.

For the first ChatGPT run, start in a new conversation with the installed
Trip.XO plugin and ask which trips are available. Record the actual discovered
tool list and distinguish tool names from the 103 frozen Capability IDs. Next
ask for the itinerary, expenses and settlement for one authorized synthetic Trip.
Record normal-user clarifications and compare the result to the independent
owning read. For R2–R5, retain each original Operation, exact Preview, risk
classification, unique receipt, authorized independent object read and Native
observation. Measure foreground visibility from accepted external commit
through SQLite installation and rendered UI.

## Native V4 Beta field acceptance

The first multi-field P6 control used the real private ChatGPT plugin on
QA1040. The new conversation specified civil start and end, venue and
address, separate entry, session label, admission and trip notes, category,
group visibility and participation, and no purchased ticket. The existing
business approval had expired. The user completed one renewed Email OTP
and Allow Connection. The return button opened ChatGPT Home, so the tester
reopened the same conversation. A follow-up reached the live guide. A second
follow-up reached the actual P6 PREVIEW after one platform confirmation.

The independent first-party P6 list before approval returned HTTP 200,
one existing activity and zero items with the proposed title. At 09:11:58 UTC
the Sydney Writer received `create_trip_item` and returned transport HTTP 200
in 204 ms. The tool returned `INVALID_TEMPORAL_TUPLE` for both authored
schedule boundaries. ChatGPT obtained no digest and did not execute Apply.
The full-field object and its edit therefore remain unverified. The code
candidate supplies the existing timed civil boundary as a complete
capability example, with a null instant and no fabricated provenance.

[Observed time-field rejection on iPad](acceptance/NATIVE_V4_IPAD_P6_AUTHORED_CLOCK_REJECTED.png).

[PR #467](https://github.com/xoery83/OTR-mobile/pull/467) merged at Main
`20eea8a8a709` after successful Auth qualification. Sydney Writer
`bc7f254a3cc7` installed only the new managed MCP artifact
`f47dbcc68abd7b7643348efdf4c2cf64d47ee9a4933fb125155e8b1ab7f6cd80`
and retained Writer `5fed50bc993d` stopped. Public health and OAuth resource metadata
were HTTP 200, and the anonymous Reader remained HTTP 401. The unchanged
Consent JS matched its previous SHA-256. The exact source's local SDK
returned an L1 digest for both clocks, venue, entry, session and notes
without dispatching a write.

A fresh physical iPad chat received the identical original user prompt
at 09:24:04 UTC. The new Writer recorded the guide, Trip list, Trip detail
and capability schema at 757, 507, 395 and 72 ms. The one platform approval
was for PREVIEW only. The Writer handled `create_trip_item` at 09:26:45 UTC
with transport HTTP 200 in 345 ms. The tool again returned `INVALID_TEMPORAL_TUPLE` for
`schedule.start` and `schedule.end`. ChatGPT received no digest; no APPLY
was sent. The schema request is observed, while the platform's exact
chosen clock tuple has yet to be independently captured. The full P6 create
and edit stay open. The earlier simple P6 create remains independently
qualified for its narrower field set.

[Observed failed live retest](acceptance/NATIVE_V4_IPAD_P6_AUTHORED_CLOCK_LIVE_RETEST.png).

### Real P6 authored-clock recovery and rich field save

[PR #469](https://github.com/xoery83/OTR-mobile/pull/469) merged at
`8f8d915c6fa55` after Auth CI and was deployed to Sydney Writer
`9964f4b5579a`, retaining `bc7f254a3cc7` stopped. Only the Managed MCP
artifact changed. Its SHA-256 is
`0cf4e5097c65978eb8cedfa7585d434be9e7379c765e7052408f2c50e5298b67`.
The public health and protected Reader readbacks passed. The Consent JS
hash matched the previous release.

The existing private app attempted the same ordinary P6 request at
09:51:37 UTC. The client initially marked unresolved local clocks EXACT.
The 317 ms tool response rejected both quality leaves and stated which
value was valid. The operator asked only to correct the reported format,
keep the reviewed facts and show the preview without saving. The client
preserved the 18:00 and 19:15 clocks, used ESTIMATED and received a
server-validated preview at 09:55:32 UTC. The 568 ms response issued the
digest `f4ecd2236e33e8a36dcfe556bdbf58bf53d9f3762db4ddebe8b183c1bcab5b45`.
The same original Operation `df8a73b1-ef4b-4b71-9e52-8273fbc65210` was sent
once in APPLY with that digest. The Writer handled the final call in
1,353 ms, followed by a 583 ms Item detail read. Both Preview requests
and Apply each showed a separate platform confirmation. No authorization
renewal took place in this run. The platform still displayed the legacy
App label. This supports guided recovery, while first-pass formatting and
the one-confirmation experience remain open.

The independent first-party account read returned one APPLIED receipt
`6766fd1e-a389-4604-8c3e-9af5166f4b98`, one matching P6 in the full list
and the same Item at revision 1. The result retained 12 December 2026,
18:00 and 19:15 at minute precision with Pacific/Auckland and no resolved
instant, QA Gallery and its authored address, the separate East Door entry,
Evening Tour session, POI category, distinct admission and trip notes,
GROUP visibility and WHOLE_GROUP participation. QA1041 Native displayed
the activity on 12 December, both local times, zone, venue and address,
session, entry and admission note, and the whole group participant section.
The separate trip note was present in the owning API but absent in the
Native detail. The owning day projection currently omits `description` for
P6 although the existing detail can render it. The Native view was opened
after the commit, so this result does not measure the foreground target or
verify any edit.

The full flow had three user messages, one guide call, three owning
read/discovery calls before Preview, two Preview calls, one Apply and one
post-save Item read. Wall time from first send to owning Apply was about
6m 51s, including operator inspection and time waiting for each platform
confirmation. ChatGPT reported 15 seconds of thinking for the save turn.
Per-turn token usage and isolated database execution time were unavailable.

[iPad validated Preview](acceptance/NATIVE_V4_IPAD_P6_RICH_PREVIEW.png) ·
[QA1041 Native activity](acceptance/NATIVE_V4_IPAD_P6_RICH_NATIVE.png).

### QA1041 status cadence regression

Signed Main `6b2865f6de32` QA1041 installed over QA1040 on the existing
wired iPad using the same bundle identifier, entitlements, provisioning,
private plugin and Sydney target. Native JS SHA-256
`c1de6f869a209b143f3586cf8664e95d36b03795d17b12fd256517007dfa2819`.
The device retained the original synthetic Account and C04 Trip. The
previous signed package remains available. No distribution was performed.

The physical Settings first-open at 10:05:25 UTC yielded HTTP 200 from
the Reader at 10:05:26 UTC in 531 ms. Routine reopen at 10:05:59 UTC
made another request completed at 10:06:01 UTC in 88 ms. The deliberate
Refresh at 10:06:20 UTC yielded one request at 10:06:21 UTC in 90 ms.
The app displayed that current status could not be verified for this
Account. Transport HTTP 200 does not establish Connected. The candidate
follow-up in [PR #472](https://github.com/xoery83/OTR-mobile/pull/472)
removes automatic reads on cache miss or storage failure.

The independent Auth observation draft [PR #471](https://github.com/xoery83/OTR-mobile/pull/471)
has green CI and isolated SQL forward/rollback tests. The exact Sydney
gateway currently holds table-wide SELECT and UPDATE on the existing
approval table. Those inherited privileges would cover an added column.
The draft SQL preflight stops before any change under that premise.
An approved Auth storage or privilege design remains necessary before
installing refreshed-bearer evidence.

### QA1042 physical iPad follow-up

[PR #472](https://github.com/xoery83/OTR-mobile/pull/472) and
[PR #473](https://github.com/xoery83/OTR-mobile/pull/473) passed independent
review and their exact GitHub Auth checks. Signed QA1042 source tree
`9139edbcbb9fc00876df646a3bb559aef73d2703` matched GitHub Main
`d956707c34f9`. Native JS SHA-256
`54cf0f519bcd140904ca811c6028b475718a060cb09b5bf31ba9d9d430018522`.
The physical iPad installed it over QA1041 using the same App ID and
retained the existing synthetic Account and Trip. The signed QA1041
package is retained.

- Settings first-open at 10:17:59 UTC and routine reopen at 10:18:10 UTC
  had no Reader request. One deliberate refresh at 10:18:13 UTC yielded
  one HTTP 200 at 10:18:14.497 UTC in 198 ms. The UI still reported
  that current status could not be confirmed for this Account. This
  sample verifies request cadence with no prior definitive state, while
  refreshed consumer evidence remains open in Auth.
- Opening AI Connections from the Import composer at 10:19:51 UTC
  produced no Reader request. Returning to the composer preserved the
  original unassigned text and PDF. This QA1042 sample exercised the
  internal round trip. Previous physical external-browser return evidence
  remains recorded separately.
- The same 12 December P6 item now displays the admission note and the
  separate trip note in separate sections. Native read the item from
  the existing Trip. This was a display verification of the existing
  receipt and adds no new write, edit or foreground timing evidence.
  [QA1042 Native notes](acceptance/NATIVE_V4_IPAD_QA1042_P6_NOTES.png).

### Field coverage checklist

Use the [frozen field rules](beta-contract-v1.1/GUIDE.md#fieldsp1) and
[existing capability matrix](beta-contract-v1/MCP_BETA_API_GAP_AND_ACCEPTANCE_MATRIX.md)
as the checklist. Record actual outcomes under the existing Capability IDs,
the F101–F601 field rows and the applicable named field leaves. The rows
below are test scenarios. They do not establish current tool availability.
Use the [synthetic Nelson source materials](../../mcp/fixtures/nelson-assistant-materials.md)
as the basis for provider confirmations, amendments, trip notes and payment
evidence. Use authorized synthetic accounts, documents and Trips. Supply files or
text in the conversation as evidence and exercise only existing ordinary business
commands. MCP document upload, Import and Booking writes are outside this case.

| Family | Realistic Consumer cases against the frozen fields | Current private ChatGPT evidence |
| --- | --- | --- |
| P1 Plan | Dated plan and scheduled plan, Notes, authored Place and address, category, grouping/order, status, visibility and participation. Change schedule, place and Notes separately. | Created title and civil date, preserving unknown clock/zone. Edits and reverse sync verified for title. |
| P2 Flight | Two segments as distinct items, actual flight literals and civil dates, a later authored endpoint patch with airport, terminal and applicable civil time and zone. Verify the result remains SPARSE and preserves unknown or protected facts. | No current family write pass. |
| P3 Stay | Confirmation followed by a check-in amendment. Verify scheduled arrival/departure against distinct property policy clocks, location, room adds/edits/removals, and preserving omitted parts. | Private desktop ChatGPT created a dated stay with expected arrival, distinct property policy, address and confirmed whole-group participation. One receipt and physical iPad visibility verified. A Native date amendment was read back in ChatGPT at revision 2. MCP room ADD passed with an exact receipt and preserved other fields. On QA1055 a ChatGPT room capacity PATCH preserved all other facts and automatically rendered within 15 seconds. Room clearing and REMOVE also passed with distinct original receipts and iPad updates within 15 seconds. A Consumer schedule amendment remains open. |
| P4 Rental | Known/unknown vehicle facts, supplier, reserved versus actual values, or-similar, pickup and return places, times and zones. Change one side and retain the other. | No current family write pass. |
| P5 Transport | Known, unknown and explicitly unnumbered identities, distinct origin/destination, annotations and operational roles. Resolve conflicting departures before apply. Change one confirmed fact on the same item. | No current family write pass. |
| P6 Activity | Venue versus entry Place, clock and zone, category, status, session label and admission note. Edit the session label without rewriting entry evidence. | Rich create verified title, date, both civil clocks, zone, venue/address, entry, session, category, both notes, visibility and participation after a recovery turn. Native changed the session label and a fresh ChatGPT conversation read it. A separate ChatGPT Trip-note edit preserved the accepted fields and appeared on the foreground iPad within 7.8 seconds. The single-confirmation UX remains open. |
| Expense | Explicit legitimate consumption, payer, allocation, amount/currency and time. Separate quotes, deposits and accepted totals; verify eligible and excluded records and read-only balances. | A scoped DRAFT create with one exact split, title edit, and later note-only edit passed. Other field coverage remains open. |

For each applicable writable leaf, record presence in the source, exact
Preview value, original Operation and receipt, independent owning read,
and Native value. On an independent sparse edit, record which field changed
and which neighboring values and provenance stayed intact. Exercise omission,
clear and unknown according to each field's rules. For derived, read-only,
source-owned and Post-Beta fields, verify lawful projection, preservation and
the correct rejection or unsupported result when a write is requested. A
fixture, prepared Preview or friendly model summary does not close a real
Consumer field. Run Shared DEV writes serially and verify the original
operation before any recovery.

### Connected registry and Consent readback — 11 December 2026 NZDT

The existing Codex connector exposed 58 tool names and all 103 Capability IDs
in the corresponding tool argument definitions. The schema helper separately
listed the same 103 IDs. The C04 Account-context attempt returned
`OTR_CONSENT_REQUIRED` before any business call. Sydney's anonymous
`tools/list` returned HTTP 401 with an authentication challenge. This records
the consumer wrapper's exposed names and enums and the observed Auth boundary.
Raw authenticated MCP transport and an independent Claude connection remain
open. [Current evidence overlay](acceptance/NATIVE_V4_SYDNEY_TOOL_DISCOVERY_20261209.json).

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

# MCP Auth Contract — 31 October 2026

## Native connection status — Private Consumer

Settings and Import share the same AI Connections surface. The Native reader
must report only the active first-party Account's status, scoped to an exact
registered provider client and the current OTR resource and permission policy.
Its result is transient. A missing reader, provider failure or proof limited to
historical grant metadata is unavailable or unknown. The App must discard an
in-flight result after any Account change.

The current Managed runtime proves client liveness on an MCP call using its
resource-bound bearer, issuer userinfo and the exact OTR Consent binding. The
Native first-party bearer cannot provide that client-session evidence.
`/user/oauth/grants` provides Account/client grant metadata. It does not
identify the consumer's current session or prove that it remains authorized.
The pending owning Reader must obtain equivalent current evidence without
exporting a consumer token or introducing a grant store. Expired or revoked
status requires explicit owning proof. Provider configuration or an unverified
empty response cannot establish Not Connected.

The managed Auth route `GET /mcp/connections` uses the normal first-party
bearer and accepts no Account, client or session input. Provider client IDs are
optional protected runtime bindings. Use the issuer's authenticated grant list
for a configured provider. Exact absence can establish Not Connected. A match
remains Unknown until the owning verifier can prove the active client session,
resource and current OTR Consent. An unbound provider remains Unavailable.
Return only Account ID and the per-provider status. The response is private
and uncached. Availability and connection state confer no tool permission.

### First-party MCP access revocation — Owner decision, 12 December 2026

`POST /mcp/connections` accepts only the supported provider key from the
existing Native app session and returns the same authoritative Account and
per-provider status shape as GET. Derive the Account from server-verified
first-party credentials. Resolve the issuer, registered Client and Resource
using protected server configuration. The request may not supply those
identifiers or access the consumer's credentials. A compatible GET client
can send `X-Trip-XO-MCP-Connection-Capabilities: 1` to receive the optional
`revocableProviders` list. The response to an older GET client keeps its exact
previous shape. The POST response can include the same list.

Revoke the selected connection's effective OAuth Grants and associated
Access Tokens, Refresh Tokens and business Consent in one transaction.
Invalidate pending authorization from before that revocation so it cannot
restore the old authority. Keep durable evidence for the Reader. Repeated
requests must be safe. Other Accounts, Clients and ordinary App sessions
retain their authorization. A later fresh OAuth and Consent may create a new
Grant. No grant or consent can become valid again through rollback of a
running application version.

Qualify immediate bearer denial, Refresh rejection, the Reader response,
failure and retry, concurrent exchange and refresh, and peer isolation.
Separately verify what the real platform sends when the user disconnects
inside that platform.

### Sydney public and Shared DEV coexistence

The existing Native endpoint can include the formal ChatGPT connection while
the Shared DEV connections are still active. The DEV resource host keeps
owning the Native route and sends only the already validated first-party
bearer and the fixed ChatGPT provider operation to the formal resource listener
over authenticated loopback TLS. Each Issuer verifies that bearer and owns its
Client registration, readback and revocation transaction. A peer response
must identify the same Trip.XO Account. Claude and ordinary Native routes
continue to use their existing owners.

Native still shows one row per provider. It reports ChatGPT as connected if
either Issuer confirms current access, and as unknown if no Issuer confirms
access and the formal peer cannot be verified. A deliberate ChatGPT revoke
addresses both registered connections, including pending authorizations.
Each Issuer preserves its own atomic revoke. If either operation has an
uncertain result, return 503 without automatically repeating either write.
Use the existing GET readback to reconcile the result. Existing callers and
deployments without the peer keep the single-Issuer contract.

### Positive status reader

For a configured client, validate the issuer's exact, unique active grant
and its OIDC scopes. The existing Auth-managed consent store may prove
Connected through the restricted `mcp_managed_connection_is_current`
function. It requires the identical Account, Client, issuer-held session,
current policy, an unexpired verified bearer window, approval at or
after the current issuer grant, and no managed revocation. An ended issuer
session cannot qualify. The function returns one boolean to the existing
gateway from a read-only transaction. Missing, older or ambiguous evidence
projects to Unknown. The function and the existing ChatGPT client binding
are deployed to Sydney Shared DEV. It creates no tables, changes no
sessions, and does not authorize any MCP tool. Positive Connected,
actual consumer token refresh and revoke still require device acceptance.

A scoped post-deploy read for one existing synthetic iPad Account found
one active issuer grant and four issuer sessions matching the Reader's
eligibility predicate. Of three Managed approvals for the exact policy,
zero retained their originally verified bearer window or joined to
current proof. No Managed revocation was recorded in that scope. The App's Unknown state is consistent with both
missing fresh proof and ambiguous sessions.

A follow-up on the same iPad Account captured a newly approved Consent,
then successful ChatGPT Trip reads. A separate read for the exact
Account, client and policy found one active issuer grant, four eligible
issuer sessions, one current signed approval joining to an eligible
session, and zero managed revocations. With multiple eligible sessions
the current Reader still returned Unknown in the App. This rules out
missing fresh approval as the only cause for that run. The issuer grant
read does not name the current provider session, and one fresh approval
alone does not establish which eligible session the provider retains.
Keep Unknown until Auth can bind current issuer evidence to that session.

On 10 December 2026 NZDT, the second synthetic Trip.XO Account on the
existing private ChatGPT installation completed both approval stages and
successfully read the C04 itinerary. A separate normal Email OTP sign-in
to that exact Account called the live Sydney Reader with a first-party
bearer. The Reader returned HTTP 200 for the same Account with ChatGPT
CONNECTED and Claude UNAVAILABLE. The verifier received HTTP response
headers after 374 ms. Local logout of
the first-party verifier session returned 204. The original iPad
Account still displayed ChatGPT Unknown. The positive result verifies the
owning service for the second Account. A subsequent physical QA1040 iPad
run used normal Add / Sign In Another Account to activate the same
second Account. Both Settings and Import showed Connected, including
after returning to Native from Safari. After reactivating the original
Account, its status refreshed to Unknown. Provider revocation and
first-install acceptance remain open.
[Positive status in both Native entries](MCP_CONSUMER_TASK_E2E.md#physical-ipad-positive-connection-status-in-settings-and-import).

A backend Consent adapter test with synthetic session evidence verifies
that a valid bearer in the same session can use the original unexpired
business Consent after the original bearer expires. The first-party Reader does not see that new
consumer bearer. Its evidence can become Unknown while business calls
with a live refreshed token are still permitted within the Consent
lifetime. A different OAuth session or an expired business Consent
requires its own eligible decision. Verify these as separate outcomes
during the fresh-user run.

The refresh-proof candidate observes a newer expiry only from the same
configured client's live resource bearer after issuer and exact Consent
checks. It records that expiry on the approved row for status only. The
original signed approval and Consent deadline remain authoritative. No token
is stored. Missing or failed observation has no effect on tool admission.
A different or ended session, revocation, expired Consent and ambiguous
issuer sessions still cannot produce Connected.

Private ChatGPT verification uses the Sydney-managed resource and its existing
issuer. An archived connector that sends authorization and the MCP resource
to a retired temporary tunnel cannot be used for acceptance. A new private
plugin may reuse an already registered Sydney App binding. Plugin creation
does not prove a new client was registered or that any user grant was issued.

## Single explicit permission review — issuer integration pending

The App-first and chat-first entry share a single permission decision.
The existing issuer-hosted consent UI accepts an `authorization_id`. The
Managed MCP gateway currently binds OTR consent to a resource-scoped OAuth
`session_id` received after exchange. Auth must establish an owning,
issuer-derived binding from the authorization under review to that exact
issued session before both decisions can be recorded from one user action.

The public Supabase OAuth API documents an authorization ID at review and a
redirect code at approval. The documented token Hook input exposes claims,
user ID and authentication method. Those surfaces do not establish a signed
authorization-ID-to-session link. The existing hosted implementation must be
qualified separately. Using only Account and Client, the newest pending
request, an observed grant or timing proximity cannot bind the two. Two
concurrent consents for the same Account and Client must remain distinct.

The published GoTrue v2.199.0 handler for the hosted preflight version
locks the exact authorization, issues the tokens and removes the used
authorization in the same transaction. The issuance arguments carry
the OAuth client and scopes but no authorization ID to bind in the
signed session claims. An OpenID nonce belongs to the ID token response,
not the MCP access token that the gateway verifies. This source
readback leaves the existing continuation as the current supported path.
[Issuer token exchange](https://github.com/supabase/auth/blob/v2.199.0/internal/api/oauthserver/handlers.go#L350-L436) ·
[Access token Hook contract](https://supabase.com/docs/guides/auth/auth-hooks/custom-access-token-hook)

Possible owning delivery is a supported issuer transaction or an equivalent
verified linkage supplied by Auth. It must preserve account/client/resource,
policy hash, reviewed scope, replay protection, revoke, expiry and refresh
semantics. Gate first use on that exact link. If the link cannot be verified,
keep the post-exchange OTR Consent continuation. No new issuer, grant store,
DCR or widening of Token scopes is authorized here.

## Standing Managed Supabase Consent on Shared DEV

The five-minute challenge is also capped by the initiating access token.
The finite business Consent period begins at explicit first-party approval.
The Shared DEV test policy used 600 seconds. The integration policy uses
3,600 seconds. All policy fields remain pinned by the policy hash, so the
policy change requires one fresh decision.

Requests require a live resource-bound token, the same account, client,
OAuth session and policy, an unexpired Consent, and the owning ACL. Normal
same-session token refresh changes neither the decision nor its deadline.
Reauthorization that creates a new session, revocation, a changed policy or
Consent expiry cannot revive prior evidence. A new explicit decision renews
expired Consent. Existing high-risk confirmation and already-accepted
Operation and Receipt behavior remain in force.

Core and Consent use one connection manager with bounded waiting, under the
existing Core gateway role's single-connection limit. When Core owns the
transaction, the final Consent check reads through that transaction's existing
gateway lease while it revalidates the provider token. The current Core
admission position and existing object privileges remain in effect.
One bounded retry is available only for capacity error 53300 before the
Consent transaction begins. A failed or ambiguous commit is never replayed.

The Managed configuration may explicitly opt into account-per-connection
binding using `managedDev.accountId: null` only on the persistent Native
Consent runtime. The registered OAuth client and callback remain fixed.
Gateway business calls use the verified OAuth subject, while browser
decisions use the verified first-party subject. Approval storage and replies
are checked against that subject. Existing fixed-account configurations
remain supported. This option does not enroll an account into an owning
database policy or activate the protected approval role.

Finite Claude QA now has actual fresh Read/Edit Consent, controlled P3 Create
and original-ID Edit, formal independent receipts/readback and Native cold restore
PASS. The R recovery Gate is consumed and fully closed before deadline; it does
not provide an always-on consumer connection or production authority. Earlier
failures and local expiry-projection limits remain recorded separately.

Expiry during an already-authorized APPLY must not disclose a business result or
imply that no commit occurred. The HTTP tool wrapper retains only caller-input
derived operation/query identity with UNKNOWN, null revision and empty summary;
batch review, duplicate identities and receipts are suppressed. The existing
invalid-token challenge remains. No recovery read or POST occurs after expiry;
a later valid grant may query the original operation, never replay it blindly.
Initial authorization failure and expired PREVIEW/status reads remain closed.

Current public qualification: **finite Synthetic QA Read OAuth PASS via official
SDK**, including normal OTP/explicit Consent/code+S256, production token and active
grant verification, own Trip/P3, foreign private denial, refresh and revoke denial.
See acceptance/SDK_REFRESH_OAUTH_E2E.json and CHATGPT_READ.json. ChatGPT also
completed normal QA OTP/explicit Read Consent and a real list_trips request with
four QA Trips. A later same-connection call failed after Hook/grant closure, but
consumer UI exposes only a generic tool error. Owning server logs prove two401
while MCP remained available. Final independent Hook/grant/runtime/config closure
passed; the original control wrapper FAIL_OR_UNKNOWN remains retained separately.
The finite consumer window is closed. No public Write policy or trusted consumer mutation
confirmation port is qualified. Do not reuse a closed window.
Auth remains the sole issuer/grant/consent/revoke owner; no second authorization
server or grant database was created.

The official SDK2.4.0 implements standard Streamable HTTP. `mcp/oauth.ts` uses jose
for asymmetric signature/algorithm, issuer, exact MCP audience, expiration and
required sub/client_id/session_id/token identity/signed otr_scopes validation. It rejects ordinary authenticated-
audience sessions, service role, invalid signatures and insufficient business
scope. Keys/issuer are trusted host configuration, never token-selected URLs.
PRM and401 discovery challenge are ready through protectedResourceMetadata;
AS discovery, PKCE, registration, issuance and consent remain Auth-owned.

Required Auth contracts:

1. Canonical HTTPS issuer and resource, approved asymmetric JWKS/key source.
2. OAuth code+PKCE S256, exact redirects, CIMD or registered clients; qualify any
   DCR separately. No implicit open registration or fake discovery metadata.
3. Resource-bound audience and otr.trips.read / otr.trips.write. Scope/client
   claims must come from real user consent, not MCP parameters or inferred email.
4. isGrantActive({accountId,clientId,tokenId,sessionId,resource,scopes,expiresAt},signal,{accessToken})
   checks current legitimate normal Account/client grant, disabled/revoked status
   and expiry. Missing/unknown returns closed; no hardcoded true production seam.
5. bindBackend(grant,signal,evidence) receives the exact same frozen
   `{accessToken}` evidence object used by isGrantActive, solely for Auth-owned
   same-issuer current-grant rechecks. Existing two-argument callbacks remain
   compatible. It binds that same Account to existing Backend read and
   mutation ports inside the trusted host; each query keeps owning ACL/CAS. Do not
   forward an MCP resource token to a separate audience or use a service role.

Protected finite-QA settings were applied only by owning lanes under precise Owner
approval. Any subsequent activation package must specify
issuer/resource/client+redirect values, audience/scope issuance mapping and grant
revocation behavior; Auth unique Writer approval precedes any setting/hook change.
Then Backend unique Writer mounts /mcp and PRM in an approved DEV software window.
No business schema/RLS/GRANT or Production change is required by this MCP code.
Do not interpret this as authority to create an Auth grant database here.

Trusted mutation confirmation is a separate host port. It receives complete
canonical user fields, exact operation IDs, Account/client/resource and digest;
only actual user interaction or this Owner-authorized fixed synthetic QA case may
approve. A model cannot submit confirmed=true. No confirmation handler means
NEEDS_CONFIRMATION. An OAuth grant alone is not approval of a particular batch.

Internal acceptance uses the existing registered-QA normal OTP helper in a
coordinated DEV/receiver window. Session remains in its action scope and cleanup
uses local logout plus proven refresh rejection. Its ordinary-session audience is
**not** promoted to public MCP OAuth. The internal write bridge is opt-in and
limited to exact existing Trip/Core command and receipt routes. It never mounts a
public endpoint or reads another device's Session/Keychain. The receiver may use
its already-approved dedicated mailbox credential through the owning helper.

References checked for this delivery: [MCP authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization),
[Supabase MCP](https://supabase.com/docs/guides/auth/oauth-server/mcp-authentication),
[Supabase token claims](https://supabase.com/docs/guides/auth/oauth-server/token-security),
[OpenAI plugin authentication](https://developers.openai.com/plugins/build/auth).
Supabase's default aud=authenticated and OIDC scope semantics alone do not satisfy
this OTR resource contract. These are capabilities, not claims about current DEV
configuration. Current finite ChatGPT OAuth/list_trips PASS is recorded above;
Claude remains NOT_TESTED.

Auth-owned discovery0e51bf13 confirms public DEV OIDC metadata200 at
/auth/v1/.well-known/openid-configuration with code/refresh, S256 and standard
OIDC scopes; the RFC8414 path returned404. That is discovery evidence, not an
enabled-client/grant/audience E2E. Existing SDK listGrants/revokeGrant are reusable
provider APIs; Auth still owns resource-token acceptance, exact Account/client
binding, consent and expiry/revocation qualification. No need to build a second
grant system. The verifier requires a signed session_id independently of optional jti. Auth
receives the bearer only as request-scoped verification evidence for its own
issuer; it is never returned in the grant DTO, logged, persisted or forwarded
to a business Backend. Neither identifier proves an active grant.

## Phase 2 exact interface delta — 31 October 2026

The existing MCP verifier/PRM remain the resource adapter. Auth owns implementation
and qualification of the five required ports above; do not wait for People,
Guest Adoption or Settings. First grant targets an existing normal Account's own
private Trip. No new issuer, Account, Session or grant database is authorized.

| Missing owning delivery | Minimum reviewable output / Writer                                                                                                                                                                                 |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Public DEV resource     | Existing Backend Writer: exact HTTPS origin + `/mcp`, PRM URL, TLS/forwarded-origin contract, current image/config baseline and compatible mount package. No production.                                           |
| OAuth client            | Auth: exact provider client IDs or approved CIMD, actual ChatGPT/Claude redirect metadata, code+S256, token endpoint auth method. No assumed callback or open DCR.                                                 |
| Audience and scopes     | Auth: approved provider issuance mapping for the exact resource and consent-derived read/write scopes, preserving ordinary Mobile tokens; protected token-hook/config changes need an exact authorization package. |
| Active grant / revoke   | Auth: provider-backed check on every authorized MCP HTTP request, failed/unknown/expired/revoked closed, real refresh/revoke evidence. A signed session_id alone is insufficient.                                  |
| Backend binding         | Auth/Core unique Writer: verified same Account bound in-process to existing Backend ports; token audience is not forwarded to a different resource and no service-role impersonation.                              |
| Per-change confirmation | MCP host: exact digest/operations bound to real user interaction. Platform tool approval is not assumed to reach this port; absent integration remains NEEDS_CONFIRMATION.                                         |

MCP supplies tool OAuth metadata and explicit tool-level re-link /
insufficient-scope challenges, preserving request-level authentication. The
installed SDK2.4 tool configuration supports `_meta`; use its documented metadata
surface, record any consumer compatibility limitation, and never rewrite SDK
JSON-RPC routing to imitate an authorization server. Local signed test tokens
qualify only protocol behavior, not hosted OAuth or consumer PASS.

Current sources rechecked: [ChatGPT auth](https://developers.openai.com/plugins/build/auth),
[tool metadata](https://developers.openai.com/plugins/reference),
[Claude remote connector](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp),
[MCP2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization).
Only actual account UI/connection receipts establish product access or limits.

Supabase provider requests use the qualified openid/offline_access pair; signed
otr_scopes remain separate business authority. The exact finite-QA mapping and
normal Consent were supplied by Auth and actually qualified. Any future general
account or Write activation needs its own approved contract; no internal Session
substitution or silent read-grant upgrade is allowed.

Historical preactivation checkpoint (superseded for finite QA by the receipts
at the top): Auth candidate28349170/d8f8b0fa supplied a closed same-issuer request-only
getUser/grants checker. Missing exact client/public DEV key policy is false/no IO;
no Session/store/mount is created. Its actual Hosted resource-token acceptance,
normal Account/session/ban semantics and old-token/refresh rejection still need
qualification. The client/request scope is `openid`; signed `otr_scopes` carries
business read permission. `protectedResourceMetadata` accepts an explicit
`authorizationScopes={read:["openid"]}` policy; PRM/challenges/tool metadata use
that request scope, while the verifier still requires signed OTR claims. Missing
write policy suppresses write discovery even with a stray Backend port. Neither
openid nor tool annotations grant business authority.

Resource token restrictions must also be qualified on ordinary Business HTTP and
Supabase Data/Storage. Audience alone is not proof of read-only access. Auth/Core
own any exact protected restriction delta; no RLS/GRANT or issuance is changed
here. Those initial P0 activation blockers were resolved for finite Synthetic
QA Read; general-account/Write and full Data/Storage qualification remain outside
that result. The active test window is now independently closed.

## Closed Read authentication diagnostics

Reuse optional `McpOptions.log` with exported `McpLogEvent`. Its optional
`authFailureSource` is limited to EXPIRED_BEFORE_BACKEND, EXPIRED_AFTER_BACKEND or
BACKEND_401 for Read tool failures. It records the local observed failure only,
not a causal diagnosis of consumer refresh/revocation. The public error code remains
AUTH_REQUIRED; expiry checks and 60-second qualification are unchanged. No
credential, token timestamp, Account/Trip/Item ID, path, arguments, response body
or arbitrary exception enters this event. Logging failures cannot change replies.
Auth owns optional ModulePort/host wiring; this source change activates no logger
or DEV configuration and does not replay the closed consumer window.

Bearer evidence stays request-scoped inside trusted Auth callbacks; it is never
added to OAuthGrant, tool context, logging, or a Business/Core request. The
authorizer projects only read/backend ports from the binding result, preserving
verified identity/scopes and discarding unexpected callback fields. This change
does not qualify fresh Write Consent or activate a Write grant.

## Read expiry recovery (focused Slice1 repair)

The 7cb5 consumer trace proves Core collection and Item both returned 200;
the immutable grant expired during the second read and Auth POSTCHECK rejected it.
That check remains mandatory. Token TTL, scopes, current-grant checks and ACL do
not change. A successful Core read alone does not authorize an expired response.

For a single JSON-RPC tools/call in the explicit read-tool registry (`list_trips`, `get_trip`, `list_trip_items`,
`get_trip_item`, `get_trip_item_edit_base`), AUTH_REQUIRED must leave the handler
as HTTP401 with the existing resource challenge plus `error="invalid_token"`.
The client can refresh normally and repeat a read; the server never retries.
HTTP200 tool-error metadata alone did not invoke the installed SDK's refresh
callback. Other read errors, Guide/domain tools and Operation Status are unchanged.
JSON-RPC batches retain their original result/status: a batch may already contain
a committed or uncertain write and must not invite transport replay of that POST.

Write/Preview tools are excluded from this conversion. In particular an expired
or uncertain submission retains HTTP200 UNKNOWN and its original operation;
it must never become a transport401 that automatically repeats a POST. This
source repair requires local SDK qualification and later consumer validation;
it does not reopen 7cb5 or describe a deployed consumer PASS.

The [MCP authorization specification](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization#token-handling)
requires HTTP401 for expired-token rejection. This repair changes that channel for
single read calls, without replacing domain UNKNOWN with an unsafe write retry.

## C02 private confirmation provenance — Root2 execution approval

The private confirmation table's sourceThreadId/sourceMessageId/evidence hash refer
to the actual human Owner confirmation source, not the consumer agent or model.
Do not relabel Root2-chat approvals as MCP-chat approvals. The smallest candidate
contract update permits exactly the existing MCP Owner chat and the Root2 Owner
chat, with the real user message ID and verified wire hash. This private metadata
is never an MCP Tool input and does not itself authorize an operation.

Root2 must independently verify the current user source and bind the exact Gate,
Actor/Trip/operation/target, original canonical command/intent, Preview digest and
CAS/close plan before installing a singleton confirmation. UNKNOWN same-ID replay
can perform the first real Create and requires explicit new Owner approval covering
that risk. GET-only approval and absent rows cannot authorize replay. No Source
activation or deployment follows from this local candidate; scopes, TTL, ACL,
Core authority, Receipt/CAS and no-automatic-retry semantics remain unchanged.

## Trip.XO Web authorization and return

The browser uses the existing Auth SDK for sign-in, then shows the verified
Account and requested authorization. It displays ChatGPT or Claude when the
registered callback identifies that platform. A request without trusted
platform metadata uses a generic label until Auth can verify the requester.
Issuer grant scopes are disclosed only after they are read from the exact
client's active grant. In the managed issuer path, OAuth identity and
Trip.XO business consent remain separate decisions under the current contract.

Standard issuer approval and denial navigate to the callback already
validated by Auth and the browser repository, after local sign-out. The
browser never repeats a decision when the response is uncertain. User
recovery for a managed consent uses the existing request's read-only result.
An issuer decision with no validated callback directs the user to check the
requesting app. A confirmed post-exchange permission decision carries no
OAuth callback. The original chat remains the continuation point. A named
platform home action is offered only when the authorized client has trusted
platform provenance. Neither page can attest to plugin token exchange or
tool availability.

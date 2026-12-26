# MCP OAuth candidate acceptance runbook

For the active Sydney environment, use the [Shared DEV deployment](#shared-dev-deployment)
record and its recovery instructions. The earlier isolation and preflight
sections below describe qualification history.

Published acceptance requires separate Owner authorization. Use synthetic Accounts and trips in the approved isolated environment. Record the effective source SHA and image digest from the deployed environment. Keep the existing Sydney deployment and its clients on the existing route during qualification.

## Fresh isolated MemberAccess Reader

The Native companion uses the Core gateway for original MemberAccess receipt recovery and self access-loss. On an empty Consumer QA database, install `isolated-member-reader.sql` after the canonical Core tables and candidate OAuth/Consent profile. It supports both existing MemberAccess receipt types and preserves the ordinary receipt fallback. Member management capability is closed on this profile. The Native input query offers no management action, and the owning function rejects EXECUTE. The Reader uses the original Trip and Account locks. Member management uses its own release procedure and guarded write functions.

## Fresh isolated Core baseline

The isolated signed iOS build uses its validated embedded API origin for
ordinary Account queue dispatch. Historical explicit Native QA replay scopes
remain pinned to Shared DEV. Verify the original Native operation through
the isolated Writer and independent receipt readback.

After the isolated Consent and MemberAccess installers, render the historical Sustained Core SQL against the pinned empty-database preimage. The renderer keeps that migration's checks and verifies ten function definitions and their exact execution grants. Omitting the historical Source Review helper leaves its separate authority uninstalled. No Account policy rows are added and the dedicated runtime logins remain closed.

From the reviewed checkout, run `node deploy/mcp-issuer-candidate/render-isolated-core-baseline.mjs` for a transactional rehearsal that ends in `ROLLBACK`. Supply `otr.mcp_candidate.install_scope=ISOLATED_CONSUMER_QA` and `otr.mcp_candidate.approved_issuer` matching the installed Consent policy on the same independently verified database session. Use `psql -X -v ON_ERROR_STOP=1` as the isolated database owner. After the rehearsal and separate readback, add `--install` to emit the committing transaction. A failed precondition, statement or postimage rolls back the entire transaction. For undo on the empty baseline, `--rollback` checks the exact installed image, restores the original functions and verifies their fingerprints before committing. Keep these procedures separate from any database with acceptance data or later Core changes.

**Simplification.** The baseline reuses the canonical Sustained migration and changes one preimage to match the real fresh database. It needs no historical project marker, per-account grants, second Writer or synthetic Guest functions. The separately audited ordinary Manual and Managed authority layers still need their own installer and readback before candidate startup.

## Fresh isolated Managed authority

The isolated Managed authority uses the Core baseline and designated database roles. Preserve the owning Metadata/Parent readers, current Managed SQL and candidate OAuth write fences in one transaction. Reuse the existing Guest proof tables and functions with policy disabled and publication unavailable in the isolated deployment. Core ordinary writes retain their existing Account, membership, Item and receipt checks. The separate production Guest Adoption path stays on its existing installation and release procedure.

Use `node deploy/mcp-issuer-candidate/render-isolated-managed-authority.mjs` from the reviewed checkout with the same `psql` isolation settings as the Core baseline. Rehearsal verifies postimages and ends in `ROLLBACK`. The explicit `--install` mode verifies the same postimages before committing. Before an empty-environment install, capture the existing isolated database and role inventory. A failed statement rolls back the package. After a successful install, the supported infrastructure rollback is to stop the test services and restore the pre-install snapshot into a fresh isolated database with the pre-install roles. If test data exists, take a separate protected backup and qualify recovery of data and authorization state before replacing the active isolated database.

**Simplification.** The two archived reader stages and pinned owning SQL cover ordinary reads, writes and approval with the existing roles. They require no restored historical Source Review or Claim authority. The only direct Core writer grant on the dormant Guest helper schema is execution of its existing mutation fence.

## Public ChatGPT authorization request

The plugin dashboard can send a code request without both resource and scope.
For the public issuer's registered ChatGPT confidential client only, that
request shape selects the same single resource and identity scopes as the
plugin manifest. The exact callback, state and S256 challenge are mandatory.
Explicit, partial and duplicate inputs never receive these defaults. A fresh
login and the existing consent decision precede any grant. Client authentication,
PKCE verification, token audience checks and revocation remain in force.

At code exchange the public ChatGPT registration may recover an absent
form resource only from the exact matching code and single approved Grant.
The provider must verify HTTP Basic authentication and the form byte count
must be known and below 1,000 to exclude parser truncation. This also requires S256 PKCE
and the registered callback in both the code and the request. An empty,
duplicate or different target is never repaired. The existing issuer resource
policy still requires the canonical URI. Record only the HTTP status, a fixed
error category and boolean request shape flags for this client. Never log form values.

Run the existing browser qualification with `--production-lifetimes --portal`
after the bundle path to exercise this request over loopback. Append one case
per run. Use `explicit` and `omitted` for successful exchange and `empty`,
`wrong`, `duplicate`, `other-client`, `form-secret`, `long-form` and `no-callback` for rejection.
Run `--production-lifetimes --regular omitted` for the non-public control.
Before activation,
verify the actual saved draft connects, exchanges a code and discovers tools
in a controlled window. Stop and restore the previous candidate if it fails.

## Candidate configuration record

Capture the issuer and exact MCP Resource URIs, published discovery and protected-resource-metadata addresses, immutable registration IDs, exact callbacks, client authentication methods and scope sets. Record secret references and key IDs only. Inventory OAuth state DB role, restore generation, redacted log sink and health probe. The issuer uses a separate HTTPS listener. A build or local port cannot provide a public connector address.

Use one deployment record for both platforms. Complete the environment fields before asking a tester to connect, then record the platform values as the individual connectors are created.

| Record | Evidence to attach |
| --- | --- |
| Isolated ingress | Candidate Issuer origin, exact MCP `/mcp` URL reachable by Anthropic on HTTPS 443, ordinary App API origin, TLS certificate or ingress reference, and disabled and enabled preflight outputs |
| Isolated identity and data | Approved Supabase Auth issuer, writable PostgreSQL deployment reference, ordinary App API forwarding for `/mcp/connections`, and source SHA and image digest |
| Claude registration | Exact callback `https://claude.ai/api/mcp/auth_callback`, predefined Client ID, token endpoint authentication method and scope set |
| ChatGPT registration | Private plugin access for the test account, callback copied from ChatGPT's management page, predefined Client ID, token endpoint authentication method and scope set |

Record secret references if a client needs a secret. Keep actual secrets, tokens, OTPs and full authorization URLs out of the record. The gateway, PostgreSQL and Native App targets must refer to the same approved isolated data environment.

Before opening network access, verify the closed default route on the current build, the candidate enable switch, and the existing ChatGPT endpoint against its unchanged configuration. Qualify browser TLS, HSTS and origin handling. Confirm backups exclude plaintext credentials, policy expiry is bounded, and the issuer uses independent encryption, indexing, cookie and signing key material.

The approved public Resource `https://mcp.xoery.art/mcp` uses the existing Core Reader with sensitive booking, ticket and document access fields omitted from the read projection. The public Issuer requires this scoped Reader before assembling the resource. The projection clears booking confirmation codes and booking management URLs, ticket references and dynamic ticket URLs, and private document storage keys on a read-only copy before Core snapshot hashing and Item detail construction. Existing App, Shared DEV and other Resource assemblies retain their existing read contract. The writable graph and stored operation receipts are untouched. For a Core receipt containing these private fields, the public Resource returns the existing STATUS_ONLY projection with the original operation identity, outcome and receipt digest. Verify both `read_core_snapshot` and `get_trip_item` against synthetic Booking, Ticket and Document records in the intended environment. Review other product fields separately.

The same public Resource omits free-text payment instrument labels and payment notes from Expense projections, including copies of the notes on payment audit events. The public tool accepts amounts and dates with null payment label and note fields. The owning Ledger Reader calculates list and export cursors from the public view. MCP also applies the projection to Expense mutation responses, conflicts and operation readback, while preserving original ledger values, request digests and stored receipts. Native and Shared DEV keep their existing responses.

On the public Resource, `get_otr_account_context` returns the verified Resource and scopes. `resolve_otr_plan_identities` returns the same Account-scoped operation and target UUIDs without the internal Account identifier. Owning authorization and existing private response shapes are unchanged.

Configure the mounted candidate module with `options.browserUi` containing the verified Supabase `authOrigin`, that project's public `publishableKey`, and the enabled `providers` list. The launcher loads the packaged `browser.mjs` artifact for both OAuth and trusted approvals. The issuer verifies the browser Auth origin matches the configured identity issuer. For Google or Apple, the owning Auth lane must qualify the exact isolated `/oauth/consent/provider-callback` URL before enabling that provider. Email verification uses the official existing-account flow.

A qualified release can opt into existing-account password sign-in in the Issuer login view with `options.browserUi.reviewerPasswordEnabled: true`. Leave unset for existing Shared DEV. The browser sends credentials directly to the bound Supabase Auth origin using its normal password exchange. Only the Supabase Auth proof is posted to the existing Issuer interaction. Trip permissions, Client binding, Consent, revocation and access scopes use the existing contract. Keep passwords and review-account data out of the config and plugin package. Verify the dedicated synthetic account, invalid-password handling, full redirect and scoped tool call on the intended environment before using it for review. Do not use this option to change ordinary account credentials or enable a new environment.

The loopback Chrome qualification used the packaged UI, official GoTrue, a persisted PostgreSQL interaction and a separately registered HTTPS callback. It verified Email OTP, the authenticated account label, one Consent, exact callback state, PKCE code exchange and the same-account MCP bearer. Revocation rejected the old bearer and refresh without Resource. Safari, Apple, Google, and real platform approval and callback behavior remain separate acceptance checks.

Configure `resourcePorts.dependencies` from the existing Backend composition and provide the owning `resourcePorts.metadataConnection`. Provide the separate `approval.connection` for the existing operation approval role and a distinct `approval.csrfSecret`. Use the candidate Resource pin and the original standing approval SQL in the isolated database profile. Install the candidate writer authority SQL after those roles and the OAuth-state migration. For typed Expense writes provide `resourcePorts.expenseConnection` using `createMcpExpenseWriterPgConnection` and the owning gateway that exposes the prepared Expense adapter. Install the candidate-only Expense authority SQL with the role disabled and verify its ACL before providing the approved isolated login. The candidate never borrows the previous deployment's active Resource setting. Before binding listeners, the packaged launcher probes the actual scoped Expense connection with a single read-only transaction. The primary database name, role, schema usage and the five exact writer and authorization function grants must match. Provision the schema and credential before starting even a disabled candidate. During the same startup transaction, both OAuth pools must observe a random transaction-scoped lock taken by the actual Expense writer in the same PostgreSQL database. A same-named database on a different server cannot pass. The lock releases with the transaction, requires no added grants, and does not share the canonical Expense idempotency lock namespace. Keep the approved endpoint pin and verify routing and failover in the actual deployment. Periodic health checks do not reserve the Expense writer.

The candidate requires `resourcePorts.tripCreateConnection` from the existing `createTripPgConnection` composition, authenticated as `otr_trip_create_gateway`. Use the same owning database for Trip Create, the new issuer Grant state and the reviewed Consent. Install the candidate writer authority SQL after the Trip Create role and existing write gates are in place. That role receives only schema usage and execution of the two exact candidate lock functions. Preserve the original Trip Create function, finite scope, operation ID, idempotency and Receipt. The candidate holds the issuer Grant and Consent locks through the original transaction commit. Ordinary App and Hosted MCP continue through their existing construction and admission contracts. Candidate currency commits and legacy Expense requests remain closed until their owning writer can share the issuer authorization transaction.

## Fresh isolated Consent store

For a fresh, approved isolated database, use `deploy/mcp-issuer-candidate/isolated-consent.sql`. This deployment profile installs the existing Managed Consent table and a login-disabled adapter role. It requires a separately approved exact issuer and an empty application database. It provides column-level write grants and an issuer-scoped RLS policy for the isolated runtime. It applies only to a fresh isolated database. Existing hosted tables and legacy connection-status evidence keep their owning migration path.

When using this role, configure the owning module with `managedConsent: { database, expiresAt }` for the exact same database endpoint as OAuth state. The assembly opens the scoped TLS connection and uses the existing managed Consent implementation. The approval lifetime and policy identifiers come directly from the reviewed candidate policy pin. Supply the approved absolute policy expiry as `expiresAt` in epoch milliseconds. Keep the role credential mounted separately and verify it cannot select Trips or Auth data, delete Consent rows or rewrite approved policy.

## Mounted runtime

The image is inert without an absolute `OTR_MCP_ISSUER_CONFIG_MODULE` path. Set it to `/artifact/config.mjs` to use the packaged assembly. Mount a reviewed owning configuration read-only at the absolute path in `OTR_MCP_ISSUER_OWNING_CONFIG_MODULE`. Its default export receives the image API and returns `{ options, databases, issuerEndpoint, resourceEndpoint, closeBusiness, supabaseGateway }`. The `databases` object contains `state`, `authority` and `maxIdentityLifetimeMs`. An equivalent reviewed assembly may also use the launcher contract directly. Pin both HTTPS origins and provide the two certificates, listening addresses and ports. Reverse proxies must preserve the registered request host. Keep credentials and private keys in their separate mounted references.

The packaged assembly uses `createMcpIssuerDeploymentPorts` for OAuth state, separate Auth continuity and observation query capacity, and exact HTTPS JWKS. Supply the scoped database roles and verified TLS settings through `databases`. The separately bounded pools must target the same writable database. The assembly accepts verified TLS with system trust or supplied CA and client material. Only a loopback-only lab may omit PostgreSQL TLS. The packaged readiness check requires both PostgreSQL pool checks and a bounded zero-row `trips` read through the pinned PostgREST service client. The read tests availability of that data path without fetching trip records. Set `options.readiness` for the remaining owning Backend and approval checks. The launcher closes the state and authority pools plus the optional `closeBusiness` callback.

## Production connector lifetime profile

For a qualified production deployment, set the candidate option
`connectionLifetimeProfile` to `production`. The reviewed Consent pin
must set `grant_ttl_seconds` to `7776000`, and the mounted identity
configuration must set `maxIdentityLifetimeMs` to `7776000000`. Missing
or mismatched values refuse startup. Existing development profiles
retain their existing lifetimes.

The profile caps access credentials at 15 minutes and rotating refresh
credentials at 30 days from their issuance or last successful rotation.
The original consent and identity binding cap both credentials at 90 days.
Current upstream identity checks, revocation, scope and Resource Binding
apply on every refresh. If the existing upstream Auth session is no
longer valid, reauthorization can be required sooner.

Before enabling the profile, verify ChatGPT and Claude refresh behavior
and the upstream identity-session lifetime on the approved deployment
target. Keep existing grants within their recorded Consent and identity
deadlines. No Native App session policy is changed.

## Replica and ingress qualification

Keep the canonical issuer and MCP Resource stable across instances. Each independently bound candidate listener must see the canonical Host over TLS. Keep the complete Consent policy, registrations and active database generation identical across nodes. Share cookie and operation-approval signing configuration with their respective peers using separate secret references. Enforce existing owning database role and connection limits across all replicas. Qualify writer availability in the actual deployment topology before enabling multi-node writes.

In the isolated two-process rehearsal, separate TCP listeners forwarded TLS unchanged to the selected candidate. Chrome started a real GoTrue Email OTP authorization on one node and finished Consent and callback on the other. The original opaque access remained valid across resource nodes, and refresh without a Resource inherited the original target. A different synthetic Account used an independently registered confidential Client, accessed its own Trip and stayed connected while the other Client's grants were revoked.

Two simultaneous refresh requests hit different issuer nodes. One exchange returned 200 and the other returned 400 `invalid_grant`. Reuse revoked the shared Grant, including the freshly returned credentials. The Native wire Reader reported REVOKED. After draining the original process, the surviving process still reported both revoked grants and could refresh the independent Client and read its Trip. The two mounted paths exercised OAuth, Trip read and the Native wire Reader. External ingress, real platform clients, and writer failover under the owning limits still need separate qualification.

For planned shutdown, stop routing new traffic to the instance before sending SIGTERM. Both listeners stop accepting new connections and reject newly dispatched requests on existing connections. Allow the packaged five-second drain window plus time to close database pools before the supervisor sends SIGKILL. At the deadline, a socket can close before a response arrives. For an uncertain business write, recover the original operation and Receipt through the surviving instance.

## Credential-free HTTPS ingress check

From an operator host that trusts the approved deployment certificates, run the packaged Node 24 `check-ingress.mjs` with the separately approved endpoint record. The target file takes only the exact Issuer origin, full MCP Resource URI, ordinary App API origin and reviewed protected origins. Fill it with the approved values. The following names illustrate the shape.

```json
{
  "issuer": "https://issuer-qa.example.invalid",
  "resource": "https://mcp-qa.example.invalid/mcp",
  "appApi": "https://app-api-qa.example.invalid",
  "protectedOrigins": ["https://production.example.invalid"]
}
```

```sh
node check-ingress.mjs disabled approved-endpoints.json
node check-ingress.mjs enabled approved-endpoints.json
```

Run the first command after the candidate is mounted in its approved disabled state. Enable it through the existing deployment procedure and then run the second. Supply the exact HTTPS origins even when the ordinary App API and Resource share an ingress host. Saved output names the checks without logging response bodies or OAuth material. The credential-free check verifies the deny behavior, issuer health, advertised Authorization Code and Refresh metadata, public JWKS, exact protected Resource metadata and challenge, and rejection at the Native Reader on each configured route. It verifies the HTTP contract from the operator host. Record actual provider reachability, valid-account business calls, authenticated Native Reader and PostgreSQL placement separately. Claude's remote MCP connector uses standard HTTPS 443 and Anthropic cloud reachability. [Anthropic network requirements](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)

### Optional private attachment check

Only for the Sydney Shared DEV attachment candidate, include
`"privateFileConsent": true` in the approved endpoints JSON and use
`--shared-dev`. This requires the exact existing DEV issuer and
`https://api-dev.xoery.art/mcp`. Route the exact path
`/mcp/file-consent` to the same Resource handler as `/mcp/connections`.
Preserve other routes. No query, wildcard, public alias or browser origin
is needed. Check the candidate before connecting clients. Do not disable
the active service to exercise a candidate.

When mounted and disabled, both unauthenticated GET and POST must return
503. When enabled they must return 401. Both must have empty bodies and
no-store. The probe sends an empty JSON object without credentials and
cannot describe a decision. An absent route, a redirect or an ordinary
Backend fallback is a failed check. Authorization service failures and
uncertain decisions remain 503. Inspect the original operation before any
further mutation. This test conveys no permission to change live routing.

## Gateway and database setup

The mounted module can import the existing Trip, Core, Metadata and approval connection factories from the image API. Supply `supabaseGateway.config` with the isolated URL and secret references, and `supabaseGateway.pin` with the independently approved isolated Auth issuer and protected origins from the deployment record. The launcher builds the candidate Gateway and checks its Auth issuer against the identity configuration before creating database pools. The isolation origin must match Auth Discovery and the data client, and must be distinct from Shared DEV and the environment's listed protected Supabase origins. The Gateway rejects foreign requests and redirects before sending project credentials. Supply the isolated Backend business ports through `resourcePorts.dependencies`. The launcher provides the isolated Gateway. The existing Shared DEV gateway stays under its current environment pin. The policy pin must include the same 103 Capability IDs exported by `betaCapabilities` and must be approved for the exact candidate Resource. Point the Consent service at that same policy and issuer.

Apply `20261211000100_mcp_oauth_issuer_state.sql`, `20261211000200_mcp_oauth_issuer_observations.sql` and `20261212000100_mcp_oauth_grant_issuance.sql` in order to an approved isolated database, followed by `identityAuthority.sql`, `connectionObservationAuthority.sql` and `writeAuthority.sql` after the owning role and Consent tables exist. Apply `20261212000200_mcp_connection_revocation.sql` after the owning Consent table is present and before enabling either first-party connection operation. Apply `expenseWriteAuthority.sql`, `expenseCommitEvidenceAuthority.sql`, `paymentRecordWriteAuthority.sql` and `expenseResolutionWriteAuthority.sql` in that order to install the private Payment Record and typed chain resolution delegates for the same Expense principal. Qualify the original decision and revision, exact journal replay and cross-Expense key refusal before enabling the candidate. If identity is installed by `supabase_admin` and the connection snapshot is installed by `postgres`, verify that the identity function grants EXECUTE to `postgres` as the snapshot definer. For an existing isolated installation with that exact ownership and a missing grant, apply the final identity grant as `supabase_admin` and rerun the connection Reader with the scoped runtime role. Confirm independent data, index, signing, cookie and approval secrets. With issuance disabled, verify that both listeners return 503 and no MCP data is served. Qualify the owning dependency readiness directly. Enable the instance behind the isolated ingress, verify `/healthz` returns 204 and verify protected-resource metadata before opening access to approved test clients. Keep the disabled state recoverable without rotating or reusing legacy secrets.

During the isolated OAuth browser login, the candidate verifies the first-party Auth proof and runs the existing first-party Account profile bootstrap before advancing to Consent. This initializes only the current Account's own profile under RLS and does not grant MCP permissions. If the user declines Consent, the Account profile remains and no OAuth Grant is issued. An unverified profile prevents the browser interaction from advancing. Existing profiles are preserved.

The candidate protects the Native connection Reader with the verified, current first-party Supabase identity. It does not pass opaque MCP access tokens to the ordinary App Gateway. Use the internal `mcp-isolated-qa` build profile. It uses bundle ID `art.xoery.otr.mcpqa`, scheme `tripxo-mcpqa`, embedded updates only, and its own application sandbox. Before provisioning or signing it, record a separately approved Auth and ordinary Backend pair. Pass the two exact HTTPS origins as `OTR_MCP_ISOLATED_QA_AUTH_ORIGIN` and `OTR_MCP_ISOLATED_QA_API_ORIGIN` and use the same values for `EXPO_PUBLIC_OTR_DEV_SUPABASE_URL` and `EXPO_PUBLIC_OTR_API_BASE_URL`. Provide the reviewed, comma-separated HTTPS list `OTR_MCP_ISOLATED_QA_PROTECTED_ORIGINS` for Production and other protected projects. Both known Shared DEV hosts and every reviewed protected host are rejected in either slot. Supply the approved project's public `EXPO_PUBLIC_OTR_DEV_SUPABASE_PUBLISHABLE_KEY` and the full `OTR_BUILD_SOURCE_SHA`. The optional `OTR_PRIVATE_CHATGPT_PLUGIN_URL` must be the candidate's private ChatGPT plugin. This iOS-only build uses Email OTP without Apple or Google sign-in registration. Its Auth and API requests use Expo's native fetch with exact-origin and redirect rejection. A feature transport that injects a separate fetch remains unavailable in this profile until its checks run around the approved sender. Qualify redirect rejection on the signed device before testing against the isolated ingress.

For itinerary writes mount the owning `resourcePorts.dependencies.coreConnection` with the canonical Core Gateway role, admission SQL and Writer transaction. Use the same writable isolated database as issuer Grant and Consent state. The mounted P3 Create check applied the existing ordinary Manual forward and verified six function postimage hashes using the installation lineage in `scripts/trip/core-import-admission-acceptance.py`. Real GoTrue Email OTP identified a fresh synthetic Owner without a preseeded account policy. The MCP Apply committed an APPLIED receipt. Exact replay returned the same receipt and kept one committed operation. Ordinary App HTTPS returned the original receipt and the committed Item in Core Collection. The linked member had no access to the Owner's receipt. This qualifies that isolated P3 Create path. Complete the other applicable P1–P6 write and Native readback cases before recording Consumer write acceptance.

Route only `/mcp/connections` on the isolated ordinary API to the candidate MCP Resource host. The isolated ordinary Backend must serve the other App routes, including bootstrap and incremental Trip reads, using the same isolated identity project and data as MCP. Only measure the existing Settings and Import Reader behavior and frontend synchronization after both hosts are qualified. A mounted MCP candidate alone does not provide those ordinary routes.

## Isolated ordinary Native Backend

Use the packaged `createMcpIssuerNativeBackend` from the reviewed isolated companion assembly. Give it the same pinned Supabase origin and credentials as the candidate data Gateway. Supply the direct isolated Core PostgreSQL endpoint and credentials for `otr_trip_core_v2_gateway`. Pin the independently approved host, port and database in `pin.approvedCoreDatabase`. The companion checks the Core Reader role and function grants before accepting ordinary Native requests. A read-only transaction resolves the same base graph columns as Collection under the scoped writer role and returns zero rows. Install required Core schema migrations before restarting the companion, including the P5 identity-state column used by the base graph. Mount only required owning business ports and use the same isolated data as the MCP resource. The preflight also requires the scoped `trip_core_member_access(uuid,uuid,text,jsonb)` entry point because the normal App original-operation Reader checks it before querying the Core receipt. Qualify its existing Gateway EXECUTE with member write admission closed. Confirm an actor-bound Core collection and an original receipt through the normal App HTTP path before device acceptance. An eligible fixture Trip must carry a version-2 Create Receipt, initialized Core read state and current linked membership.

For a single-process Consumer candidate, set `nativeCompanion: { endpoint, approvedAppApiOrigin, approvedCoreDatabase, corePg, owningPorts }` in the owning module. The packaged assembly exposes a third HTTPS listener for the ordinary API and composes both Core ports over the same scoped connection. Set the endpoint URL to the exact ordinary App API origin recorded independently in `approvedAppApiOrigin`. The OAuth state and scoped Core roles must use the same isolated PostgreSQL endpoint. Supply its TLS and bind settings like the other listeners. Route `/mcp/connections` at ingress as specified above. Run one process for this profile while the scoped Core role is limited to one session. Omit the separate MCP Core port in the owning configuration. The mounted companion owns and closes the shared connection. The companion recognizes the exact audited Beta Item SQL profile for ordinary Manual operations while keeping Native lifecycle commands outside that projection. The MCP port retains its separate Beta command contract and operation-authorization checks.

The companion exposes the existing Backend Fetch handler. Route ordinary Native API calls to it and send exactly `/mcp/connections` to the candidate Resource listener with its registered host. Keep the two issuer listeners on their own endpoints. The ordinary companion classifies the signed-in Account bearer before outbound Auth requests. GoTrue still verifies the token. Profile bootstrap uses the same Account JWT and the isolated publishable key for its `profiles` RLS round trip. The companion owns one Core connection and exposes `close` for the listener shutdown. Use a distinct signed Native test build with independently approved isolated API and Auth bases. The existing mobile Shared DEV literals mean changing environment values alone cannot activate this test build. For R2 measure focused Core and Ledger views from the canonical commit through SQLite installation and UI render. My Trips uses a separate discovery cadence.

## Consumer evidence

For each platform, use a distinct synthetic Trip.XO account and newly registered test connector. Confirm the registration and callback in that platform's UI before applying configuration. Point the connector at the confirmed candidate MCP Resource URL. Verify the provider uses candidate metadata and exact client registration.

1. Open the connector from the candidate App flow. Verify login identifies the expected existing Trip.XO Account. Record explicit Consent, callback, tool discovery and a natural-language Trip read.
2. Execute a representative eligible write. Record preview, apply, original operation identity, immutable receipt and independent App readback. Confirm applicable L3 trusted approval.
3. Trigger normal access expiry and recovery using the real platform. Record whether the platform refresh carries Resource, the effective audience and the observed client. Record counts and timing without raw tokens or credential material.
4. Revoke, verify both old access and refresh fail, and reconnect with new Consent. A different client keeps its own authorization. Switch Account in Native and verify both entries and cold recovery. Repeat after restarting the issuer and its resource host.
5. Confirm App API, PostgREST and Storage/RLS positive controls, and refusal of all MCP credentials. Verify old ChatGPT credentials cannot be redeemed or interpreted on the new issuer.

### First-connection operator steps

- **Claude Free.** In Customize → Connectors, choose Add custom connector. Set the name to Trip.XO and paste the candidate MCP URL. Select OAuth and Your own OAuth client. Use the individually registered Claude client ID, the client secret only if issued for that registration, and the exact callback `https://claude.ai/api/mcp/auth_callback`. Connect, sign in to the synthetic Trip.XO Account, approve the requested scopes, then start a fresh chat. If Trip.XO is inactive there, enable it under + → Connectors and request the trips that Account can access. Free currently allows one custom connector. [Anthropic instructions](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp).
- **ChatGPT private.** In ChatGPT Plugins, open the plus menu and choose Add custom MCP server. Use the confirmed Resource URL and predefined OAuth registration. Copy the exact callback shown in the MCP server management page. OpenAI documents a stable callback for issuers satisfying RFC 9207 and a callback-ID-specific URL otherwise. The exact URL shown by the platform is the registration input even when the candidate appears eligible for the stable URL. Finish creating and installing the private plugin, then select it using `@` in a new chat and use a different synthetic Trip.XO Account for the same natural-language read. [OpenAI connection guide](https://developers.openai.com/plugins/deploy/connect-chatgpt) and [authentication guide](https://developers.openai.com/plugins/build/auth#protect-callbacks-with-issuer-identification).

The mounted candidate advertised authorization-response issuer identification. Two isolated WebKit runs with GoTrue Email OTP verified that normal consent and `access_denied` both returned the exact advertised `iss` and original `state` to the registered HTTPS callback. Cancellation returned no code and left zero approved Consent rows and zero issuer Grant bindings. These loopback results qualify the candidate callback behavior. Record the real platform callback and its successful round trip separately.

The two client IDs, candidate MCP URL and exact ChatGPT callback must come from the isolated deployment/registration record. Enter any client secrets only in the owning platform configuration. Keep secrets and tokens out of acceptance evidence.

#### ChatGPT isolated activation — 12 December 2026 NZDT

A separate predefined ChatGPT Client was admitted only on the approved Sydney
isolation after the disabled overlay was checked. The live candidate
`882c5c9cc65e2ada6d109ec1047721f281ff1259` preserves the existing Claude
registration. Its image is
`sha256:38067bb16e137ccd0e5f0a2db086bc917256a02533e1dd0821af6bd918b10e7f`.
Use the exact configured HTTPS callback and confidential Client credentials.
Discovery offers the approved `openid offline_access` scopes. Registered
authorization requests that qualify for offline access enter formal Consent
even when the platform omits `prompt`. The old issuer and Shared DEV were
outside this activation. Restore the previously retained isolation artifact
with its matching deployment overlay if isolation recovery is needed.
[Real private connection, write and Native evidence](MCP_CONSUMER_TASK_E2E.md#chatgpt-isolated-consumer-and-qa1066-ipad)

#### ChatGPT isolated preflight — 12 December 2026 NZDT

The Owner's current desktop account opened Plugins → Add → Add custom MCP
server. With the approved isolation Resource entered, Advanced OAuth settings
offered predefined Client credentials and `client_secret_basic`. The
platform's Copy control returned the exact callback
`https://chatgpt.com/connector_platform_oauth_redirect`. Isolation discovery
advertised S256, issuer identification, `openid`, `email`, and
`offline_access`, with no dynamic registration endpoint. ChatGPT's form
showed DCR and CIMD unavailable. The current isolation registration only
covers Claude, so this was a configuration preflight. The issuer returned
HTTP 400 with no redirect when presented with the registered Claude Client
and the ChatGPT callback. The form was not submitted and no ChatGPT
authorization was issued.

Stage a separate confidential ChatGPT Client with the copied callback, a
dedicated secret and a separate Native Reader mapping. Keep the existing
Claude registration and business policy. Rehearse the disabled overlay before
routing the candidate on its existing isolation ingress. Retain the previous
container and never run two foreground Writers on the single-session Core role.
If rolling back after successful ChatGPT authorization, keep its exact Grant
record for targeted revoke before future reactivation.

## Fresh Trip Ledger settings in isolation

Check that the isolated snapshot includes the reviewed R3 fresh-Trip Ledger initializer before qualifying Expense or Settlement on a newly created Trip. The ordinary Ledger bootstrap reads existing settings. If the historical function is installed and settings are missing, run `node deploy/mcp-issuer-candidate/render-isolated-fresh-trip-ledger.mjs` for a rollback-only rehearsal on the approved empty candidate database. Set `otr.mcp_candidate.install_scope` to `ISOLATED_CONSUMER_QA`, `otr.mcp_candidate.approved_issuer` to the exact issuer in the existing Consent RLS policy, and `otr.mcp_candidate.approved_database` to the approved database name in the same SQL session. Execute with `psql -X -v ON_ERROR_STOP=1` as the existing `postgres` owner. After a successful rehearsal, the `--install` form commits the same reviewed trigger body, preserves its owner-only execution and leaves forced RLS intact. Restore the verified preinstall snapshot if rollback is needed. The isolated wrapper does not create historical R3 lineage, backfill Trips, or target Shared DEV.

## Typed Expense receipt recovery

The candidate Ledger write path distinguishes a definitive admission rejection from an authority check that throws. A definitive rejection remains HTTP 401 and the transaction rolls back. A check that throws returns HTTP 503 `MCP_WRITE_UNAVAILABLE_QUERY_ORIGINAL`; MCP reports UNKNOWN with the original operation identifier. Query its original Receipt before taking further action. The server does not automatically replay the Apply. The classification change does not establish the cause of the previously observed intermittent Sydney Expense Update denial.

The isolated Expense writer uses the canonical Ledger idempotency lock to distinguish a new business revision from a recovered receipt. A confirmed new revision can trigger derived Ledger Review and the configured rate scanner wake after commit. Recovery and uncertain commits leave those actions to their owning refresh and scanner paths. The original Receipt stays unchanged. After the base Expense authority, install `expenseCommitEvidenceAuthority.sql` before enabling the new Backend. It adds a scoped procedure and retains the former procedure and response format for rollback. The installation checks the exact canonical writer body whose idempotency lock it shares. The existing Backend rate-demand scanner is required when accepting unattended rate progression.

### Interrupted Expense Apply

Treat a lost response as an uncertain outcome. Keep the original operation key and its original Trip, Account, Client, Resource, typed intent and Preview digest. Query the exact operation first. The MCP `get_ledger_operation` read uses `kind=EXPENSE` and the original operation key. An ordinary first-party App read can also use the exact-key option. Leave `UNKNOWN` unresolved. On `CONFIRMED` use the returned original Receipt and verify the Expense through the normal Reader. Do not send a new write as a recovery probe.

The isolated two-process drill sent one Apply for each synthetic operation and stopped the writing process at controlled points. Process loss before PostgreSQL COMMIT rolled back the Expense and its journal. The surviving MCP node read `UNKNOWN` with no receipt. The App exact-key endpoint reported `NO_COMMITTED_RESULT` after the interrupted transaction closed. Process loss just after PostgreSQL COMMIT dropped the HTTP response while leaving one durable Expense and receipt. Both readers returned `CONFIRMED` and the exact original receipt. The App Ledger bootstrap and incremental feed from the pre-write cursor returned the same revision.

Recovery reads issued no repeat Apply. A separate, explicit post-confirmation replay in the lab verified idempotency with the unchanged key and Preview digest. It produced no additional Expense, Review evaluation or rate wake. An explicit request through the existing App Review refresh path then repaired the derived Review without modifying the Expense or the original receipt. On scanner startup without a wake, the existing worker recovered the committed demand from PostgreSQL, stored one synthetic quote and issued one owning valuation. Ordinary App readback showed the same Expense at revision two. A second scan did no repeated work and both original-Receipt reads still returned revision one. The approved scanner wiring, live rate provider, hosted failure modes, SQLite installation and physical rendering remain separate checks.

## Planned signing-key rollover

Keep the issuer, resource, client registrations, database, lookup index, state encryption ring and browser cookie keys fixed. Read the complete Consent policy from the same versioned mount on every node, including its absolute expiry. A per-process calculation of the policy expiry changes the recorded policy and invalidates previously approved Consent on restart.

1. Add the new signer after the current key in `signing.jwks` and reload every issuer instance. Verify both public keys appear at `/jwks`, no private fields are published and new ID tokens still use the current `kid`.
2. Move the new key first, keep the predecessor in the set and reload all issuer instances. Verify new ID tokens use the next `kid` and both signatures validate. Confirm an existing opaque access token can read its Trip, an existing refresh token succeeds without Resource and an in-progress browser authorization completes with its original account and callback. The two-pass sequence follows the pinned provider's [JWKS guidance](https://github.com/panva/node-oidc-provider/blob/v9.16.1/docs/README.md#jwks).
3. Keep the predecessor available through expiry of the last ID token signed with it, allowing for verifier clock tolerance and the deployment's JWKS cache behavior. The isolated drill observed a 3,600-second ID token lifetime. Read the actual lifetime and live verifier settings before retiring the key. Preserve both published keys if reverting signer order during the overlap.
4. Verify live Grant revocation, denial of the old refresh family and the first-party Native connection state. Record key IDs and configuration versions only. Exercise state encryption and cookie-key changes separately from a signer rollover.

A mounted, loopback rehearsal crossed two process restarts using the same PostgreSQL state. It validated both ID token signatures, existing Trip access, refresh before and after selection of the new signer, and Native status through revoke. A second Account paused at Consent before the signer switch and then completed authorization code exchange on the new process. A later two-process test also verified overlapping signer versions behind loopback TLS passthrough. Externally cached JWKS, the approved ingress, and retirement remain separate deployment checks.

## State and cookie key overlap

Rotate state encryption separately from signing and cookie keys. Give every node both encryption key versions before changing the active write key ID. Keep the lookup index unchanged and confirm each node can read OAuth records written by its peer. In the isolated test PostgreSQL stored both key IDs for Grant, AccessToken and RefreshToken before revoke. The nodes could continue the browser flow, read and refresh tokens across the overlap, and observe the same revocations. Verify no live artifact or accepted restore snapshot still requires the previous key before retiring it.

For planned cookie rotation install the same old and new cookie key set on every node before changing its preferred signing order. Keep both versions through the lifetime of cookies issued with the previous key. In a separate rehearsal Chrome left Consent pending on one process and completed the original callback on the peer with reversed cookie signing preference. Validate expiry, cache behavior and retirement in the approved deployment.

### Replacing an issued Grant on reconnect

A successful authorization-code exchange replaces prior issued Grants for
the same issuer, Trip.XO Account, registered Client and MCP Resource. The
exchange serializes this tuple before locking its Grant. It stamps successful
issuance in the OAuth artifact store, retires earlier issued Grants and
invalidates their credentials within the token transaction. An abandoned
interaction or an exchange that rolls back preserves the existing connection.
A response lost after commit leaves the replacement in effect. A pending Consent does
not retire an issued Grant. Existing Grants with stored Access or Refresh
Token artifacts count as issued during replacement. Consent records remain
historical and immutable. Other Accounts, Clients and Resources retain
their own authorization.

Apply `20261212000100_mcp_oauth_grant_issuance.sql` to the approved isolated
OAuth state database before enabling the candidate. Read back the new
column, index and constraint. The issuer health check probes the issuance
column. Drain the previous issuer before enabling
this code for the same state database so all code exchanges share the same
lock order and replacement rule. An application rollback may retain the
additive column and index. It does not restore any retired credentials.

### First-party Revoke Access

Forward the exact `/mcp/connections` path for both GET and POST from the
approved isolated App API origin directly to the candidate Resource listener.
The ordinary Hosted App route has a zero-body cap for this path. Run
`check-ingress.mjs` to verify each unauthorized POST is rejected with 401
while enabled, or 503 while disabled.

Drain all old issuer and browser nodes before exposing server capability or
handling a revoke. A rollback must preserve generation checks, or keep
authorization and token issuance closed until old browser interactions are
fenced or expired. Keep durable revocation state and retired Grant artifacts.
After an uncertain POST response, read the authoritative state before
considering a new deliberate revoke. A deliberate new request targets the
current authorization.

First verify that an unauthenticated POST is denied. Then use a real first-party
synthetic session and confirm a scoped Revoke Access while two provider
authorizations exist. Read back the selected provider, the peer provider
and the user's Native session. Prove the old selected bearer and Refresh
Token are denied and confirm a fresh Consent can bind a different valid
Grant. Check both Native entrances and Import draft retention. Continue
provider-side Disconnect verification separately.

### Revocation response diagnostics

The candidate publishes the authentication methods and signing algorithms
shared by the token and revocation endpoints in both OAuth and OIDC discovery.
Before this change, the Sydney isolation discovery advertised a revocation
URL but omitted its authentication methods. A scoped control confirmed that
the registered public Claude Client could use the existing endpoint with
client ID and no secret. RFC 8414 instead defaults omitted revocation
authentication metadata to `client_secret_basic`. Repeat the real Claude
Disconnect with newly discovered metadata and compare the endpoint event,
persisted Grant and Reader status. The discovery correction alone does not
establish that Claude will send the request. [RFC 8414](https://datatracker.ietf.org/doc/html/rfc8414#section-2)

The issuer writes a `mcp_issuer_revocation_response` event with a numeric HTTP
status or null for an incomplete response. It observes only POST requests to
the revocation route on the exact issuer host. It records no request data.
Use the event to distinguish a platform action with no observed issuer
request from one that reached the issuer. HTTP 200 also covers unknown or
out-of-client tokens. Verify durable Grant, credential and Reader state
before recording revocation as passed.

## Rollback and restore

### Sydney routed closure, restart and pinned rollback

The routed rehearsal started from isolated image
`sha256:227785c84cc9c4098ac3865b75f5a6520ded802eb2a9a07d07eb7ac5ba4b3c0e`
(`acf02d233`). A temporary rehearsal image reused the existing mounts,
environment and database with the candidate enable callback forced closed.
All eight closed ingress checks returned 503, including the two Reader and
two revoke requests, with the expected response constraints. The ordinary
isolated App health endpoint still returned HTTP 200. The same current
image was restarted and passed all nine enabled checks.

The separate routed rollback staged the already approved predecessor
`a48c3e787` and returned to `acf02d233`. Both builds passed nine enabled
checks. The isolated network, read-only mounts, environment and database
were preserved. Count-only database readback retained the active ChatGPT
Grant and Refresh Token while Claude remained revoked throughout both
rehearsals. Shared DEV health read HTTP 200. No database snapshot was
restored in this rehearsal. The later private routed restore qualified backup
recovery and fencing on the exact current candidate. In a subsequent
real ChatGPT read, the platform requested reconnection. The new database
sample showed zero current ChatGPT Grants and one stored refresh record
within its own expiry. The cause of that later state was not established.
The rollback checks qualify routed availability and its immediate persisted
readback. Continuous real-client access remains open.

### Restore procedure

Stop candidate issuance, hide the candidate entry from discovery, fail closed on its protected resource and mark unsupported status as unavailable. Retain the existing App identity and data. If rolling back state to a prior backup, do not re-enable the same reference-token namespace until the complete durable revocation history has been proven current. The fallback restore procedure stops all candidate processes, calls revokeRestoredIssuerState for the exact issuer on the restored database, verifies the old Grant and Reader observation are ineligible, switches to an unused index key and requires fresh authorization. Rotate session cookies before opening traffic. Do not run restore fencing on a live issuer. Obtain explicit authorization before any real migration or failover. Do not reuse or exchange historical hosted OAuth tokens or restore a weaker validation path.

On 12 December 2026 NZDT the repository restore integration test ran on Sydney against the isolated candidate's exact PostgreSQL image
`sha256:f371b5f3f2ac0a05703f33d6e6134515fb2498cab708fb948a0aeb7481467c00`
(PostgreSQL 17.6), with Node 24.24.0. A disposable database container
used loopback-only ingress, separate synthetic source and restore databases
and the checked migrations. Three checks passed. Backup restore with a new
index generation revoked stale Native Reader status and access/refresh
tokens, preserved the peer issuer, and accepted a fresh grant. The reconnect
case serialized concurrent requests for the same issuer across two PostgreSQL
connection pools and preserved the pending Consent and peer tuples.
The first-party revoke case fenced pending Consent and code exchange and
preserved ordinary App identity. No isolated active or Shared DEV data was
copied. This qualifies PostgreSQL restore and the application fence on the
matching image. It did not attach the public candidate to the restored
fixture or open external traffic after restore.

The local PostgreSQL restore drill captured a real pre-revocation snapshot, proved the old lookup generation could expose old state after restore, then proved a new index generation blocked the old token and accepted a fresh grant. Auth qualification runs this drill against disposable PostgreSQL with a loopback-only port and separate source and restore databases. An observed Native Reader connection restored from the old snapshot was initially CONNECTED. The fence made that exact issuer REVOKED and invalidated both old access and refresh artifacts. A separate issuer stayed CONNECTED, and a fresh grant for the original Account restored CONNECTED under the new index generation. The positive controls use synthetic identity and Consent fixture rows. A Shared DEV rollback rehearsal and old-login migration still need separate evidence.

### Sydney private routed restore

The exact current isolation image completed one PostgreSQL 17.6 backup and
restore on a temporary database with the current schema, one synthetic
Account and zero Trips. Its HTTPS routes were private. First-party Email OTP,
Consent, PKCE, MCP Account read and the Native-format Reader passed before
the backup. The test revoked the source Grant and stopped the private
listeners before restoring the pre-revoke snapshot. With issuance disabled,
the exact issuer was fenced using the packaged adapter and the fixture
index and browser cookie generations were replaced. The Reader returned
503 while disabled. The ordinary App health route returned 200.

After reopening, the old Access Token returned 401 and the old Refresh
Token returned 400 with `invalid_grant`. The original Supabase session
still identified the same Account and the Reader returned `REVOKED`.
The same ordinary session supported fresh explicit Consent and PKCE.
The MCP Account Read returned 200 and the Reader reported `CONNECTED`.
The renewed Grant, private services, network and disposable database
were removed. The active isolation database counts matched the preflight.
The redacted console record has SHA-256
`3aa47e1bdae0cb57d4573f1f2b472b4d168b6c357f408385d01fb856b15c6ec9`.

## Shared DEV cutover packet

**Final architecture decision — `AUTH_V2_GO`.** The frozen closure
checklist and independent engineering review passed. Signed standard
build QA1071 installed in place on the physical iPad and launched
with the ordinary App bundle and sign-in entitlements. The Owner
confirmed successful Google and Apple sign-in. Independent post-login
inspection confirmed My Trips and its normal UI. This observation
covers the last device screen after the sequence. The two provider
completions are Owner-observed.

**Historical isolated image preflight — `DEPLOY_NO_GO`.** The Owner approved
the controlled cutover. The exact isolated image listed below rejected
the canonical Shared DEV Supabase origin when its exported Gateway was
invoked in a read-only container with networking disabled and placeholder
credentials. The repository ingress checker also refused Shared DEV before
making a request. The deployed companion and its profile bootstrap use the
same isolation boundary, and the isolated Consent installer is scoped to
`ISOLATED_CONSUMER_QA`. The isolated image therefore cannot be promoted
directly.

The prior `DEPLOY_GO` recommendation has been withdrawn. `AUTH_V2_GO`
still records the isolated architecture acceptance. Shared DEV's ordinary
health returned 200 and its anonymous MCP and App connection Reader returned
401 before the cutover stopped. The current Shared DEV and isolated images
were verified. Traffic, data and Auth configuration were left untouched.

Resume with a reviewed target assembly and artifact that use the canonical
Shared DEV identity and owning business ports under exact target pins.
Keep the existing isolation guard in force for the QA assembly. Qualify the
target's state and Consent generation, scoped Writer, App Reader, separate
AI registrations and recoverable rollback before opening traffic. Protected
Supabase changes and real-user migration each retain their approval
boundaries. The staging steps below apply to that qualified target.

| Item | Pinned candidate |
| --- | --- |
| Signed Native QA1071 source | `d055800df6e80820439e859fb74423e10e896e8a`. The runtime code matches the reviewed Main baseline `b25c1167d896eff386ceeb9cd5c2493443a83d3b`, whose closure changes are documentation only. |
| Backend, MCP, deployment and Supabase sources | `2e98219b92c43c7ac912dd74dbe89952f131fd18`. The diff to the reviewed Main baseline under `backend/`, `mcp/`, `deploy/` and `supabase/` is empty. |
| Sydney isolated image | `sha256:91a1f08d128caf97641c1f72775d999e56dced3b71717db000991fb10e992182` |
| Rehearsed isolation rollback image | `a48c3e787`, `sha256:5132dc488a8d6afe5345ac6916ae3763d6d3ff8e9872cda0a7fa90a05535ae72`. Pin and verify the approved target artifact and revoke generation before a real switch. |
| Configuration | Separate HTTPS Issuer and MCP Resource, explicit ChatGPT and Claude registrations, exact callbacks, immutable Resource, existing Consent and scoped PostgreSQL roles. Carry forward only approved settings and secret references for the target. |

1. After explicit approval, pin the target origin, profile, registrations,
   image digest, database generation, role grants and backup reference in
   the deployment record. Keep candidate issuance closed during staging.
   Validate the owning Writer and ordinary App API, and confirm fail-closed
   MCP and Reader responses before exposing the new route.
2. Enable the approved candidates and verify discovery, protected-resource
   challenge, Reader, health and an approved synthetic read. Start with
   synthetic users and monitor the existing five-minute checks. Abort on
   issuer, identity, Writer or credential isolation failure.
3. Existing ChatGPT users reconnect through the approved platform connector
   and grant fresh Consent. Verify the same Trip.XO Account, correct Client
   and Resource, Reader status and a legal read before confirming the
   migration. Existing App sessions and Trip data remain usable. Schedule
   any real-user authorization migration separately. Old managed OAuth
   credentials cannot be exchanged into candidate Grants.
4. To roll back, stop candidate issuance and withdraw the candidate route
   and app connection entry, preserving ordinary App routing and data.
   If restoring an approved snapshot, fence the exact restored issuer
   and rotate the index and browser cookie generations before routing.
   The older hosted token path cannot serve as the rollback for the new
   issuer. Restore only a reviewed artifact that enforces the active
   revoke generation. If unavailable, keep candidate access closed and
   require fresh authorization when the approved candidate returns.

Claude platform Disconnect remains an accepted residual risk. First-party
Revoke Access is the authoritative user action. Private plugin distribution,
zero-configuration Claude onboarding and the wider business matrix remain
separate Programme gates.

## Shared DEV target assembly

Build a separate immutable image using the existing Dockerfile with
`--build-arg MCP_ISSUER_TARGET=shared-dev`. Set
`OTR_MCP_ISSUER_CONFIG_MODULE=/artifact/shared-dev-config.mjs` and mount the
owning module read-only using the existing owning-config variable. The
default build retains the isolated assembly. The Shared DEV module pins
the canonical hosted Auth/Data and direct PostgreSQL endpoints. Supply
`sharedDevTarget` with exact `issuer`, `resource` and `appApi` values from
the target record. Supply `sharedDevBusinessDatabases` entries for
`core`, `trip`, `metadata`, `expense` and `approval`. The assembly builds
the existing owning-role connections from those same pinned database
settings. Keep the ordinary App backend in service. Stage the existing
Resource Reader GET and POST separately before any routing switch. Use
`check-ingress.mjs --shared-dev disabled|enabled approved-endpoints.json`
only through the staging route before cutover.

Reuse the existing Consent table and logic through the dedicated candidate
role. The target expects the exact issuer-specific
`shared_dev_mcp_candidate_consent` policy, with no other applicable policy
for the candidate role. `shared-dev-consent.sql` adds that policy and its
column grants to the existing table after separate approval. Keep Hosted
Consent policies and rows. Do not run the empty QA installer on Shared DEV. Check actual schema, role, grants and
Writer placement with the target credential set before enabling issuance.
Candidate construction, read-only Auth discovery and isolation runs do
not qualify those permissions. Record an actual target startup, authorized
synthetic read and cross-account denial, then drain and restore the
approved route and artifact before recommending a switch.

### Target preflight readback — 12 December 2026 NZDT

Shared DEV's hosted JWKS returned HTTP 200 with an ES256 key. The
ordinary App health returned 200. An existing scoped Core login read
PostgreSQL catalog metadata in a `BEGIN READ ONLY` transaction. It confirmed
the existing Consent table. The expected candidate OAuth, Consent and
Expense writer logins were unavailable. The dedicated candidate Consent
policy, grant observations and identity and Reader functions were absent.
No application or Account rows were queried. That target remained
`DEPLOY_NO_GO` until the reviewed installation and live qualification below.

The first cutover recommendation checked the isolation image, source and
rollback without validating the target assembly against Shared DEV.
The deployment workflow now puts target catalog readback, exact artifact
startup, a synthetic authorized read and cross-Account refusal, and
shutdown and rollback evidence before the cutover recommendation.
Run that sequence against the separately authorized target. Reserve the
old Backend route while staging and keep candidate issuance disabled
if any protected prerequisite is missing.

## Shared DEV deployment

The Owner authorized the target installation, activation, one-time private
verification and controlled switch. On **12 December 2026, 10:11:38–10:12:17 UTC**,
Sydney moved to the Shared DEV image. **AUTH_V2_GO · DEPLOY_GO · DEPLOYED · VERIFIED.**
Retain the restricted operator bundle `610-private-20261212` for the
signed-off scripts, evidence and checksums. Never put credentials or browser state in this repository.

| Component | Live baseline |
| --- | --- |
| Source | Main `408071f76696c2272d7cfca42349ccd6dc56e8b9` (#610), Auth CI [48954845247](https://github.com/xoery83/OTR-mobile/actions/runs/48954845247) |
| Image | `tripxo-mcp-issuer-shared-dev@sha256:03c0aad6f76f57256116f119f35b5c9985510d72f52973ac929b6caeb10501ab` |
| Issuer and Resource | `https://mcp-issuer-dev.xoery.art` and `https://api-dev.xoery.art/mcp` |
| Identity | Existing Shared DEV Supabase Auth. Registered ChatGPT and Claude clients require fresh authorization. No bulk Grant conversion. |
| App Writer | Single active Writer from `f4825f03d416659b6369c5facf6d168eb2a2f23b` (#609). Five successful settlement review responses after the projection fix. |
| Runtime | Manual restart, profile expiry 12 March 2027 at 09:09:50 UTC. Verify inventory and renew through the existing controls before expiry. |

The [original #608 approval package](MCP_AUTH_V2_SHARED_DEV_INSTALL.md) was installed dormant.
The follow-up activation enabled three scoped logins, retained NOLOGIN for
the state group and granted only schema usage and two lock functions to
the four existing gateways. The legacy Core Consent path excludes the new Issuer.
Independent readback verified the one-time client had no active Consent
or Grant children after revocation. Its access returned 401 and refresh
returned 400. The listener and temporary registration were removed and
all 23 original mount files matched.

The private C04 flow used real OTP, Consent, callback and PKCE. It discovered
59 tools, refused a different Account's PRIVATE Item with 404 and applied a
single P6 edit. SQL and the ordinary App API matched the APPLIED Receipt
and Item revision 2. After cutover Claude returned the same note, visible
on the standard iPad. Ordinary App Email OTP, collection, Receipt and
Reader succeeded. The Resource denied an App credential with 401.
The existing five-minute monitor recorded 89 consecutive healthy cycles
from 10:15 through 17:35 UTC on 12 December, with no alerts or certificate
errors. After cleanup the image revision and digest still matched, both
edge configurations were open, the same Writer was running and its
predecessor was stopped.

The [Hosted verifier](../../mcp/managedNativeConsent.ts) accepts signed
compact JWTs. The running image's compiled [V2 verifier](../../backend/src/mcpIssuer/bearer.mjs)
rejects the period separators before token lookup. Readback of the
read-only image at 16:23 UTC confirmed this check and the Resource route
in bundle `f9bcc1cd5dff4ae400bd72968fbd4a864fe19614c33dca9032688fcabf506480`.
The old plugin prompted for authorization without exposing a downstream
HTTP result. Direct replay of a legacy platform token was not measured.
The App credential 401 above covers only the ordinary App session.

### Shared DEV verification

The first Claude binding expired after 3,600 seconds. Before resuming,
the operator checked the original operation and found zero Receipts and
revision 2. Fresh authorization allowed one Preview and one Apply using
the original operation. Independent SQL found one APPLIED Receipt. The
ordinary App API verified both original Receipt hashes, revision 3 and
the exact synthetic note. On a physical iPad running standard QA1071 the
foreground detail updated without input within **4.39 seconds** and was
stable within **5.11 seconds**, including clock uncertainty. Keep both
operations closed.

ChatGPT connected through an Owner-approved private Shared DEV registration,
Email OTP, Consent and callback. It read the same revision and note.
The iPad showed both connections after returning from their respective
providers. First-party Revoke Access for Claude revoked its Grants and
business Consent and left no active Claude access or refresh tokens.
The ChatGPT binding remained valid. The 17:31:14 UTC snapshot showed zero
active access tokens. The next read returned revision 3. At 17:31:30 UTC
one more refresh token had been consumed, one access token was active
and the resource had a fresh observation.
The request body was not captured. The ordinary App Reader confirmed
ChatGPT CONNECTED and Claude REVOKED.

Final cleanup revoked the synthetic ChatGPT authorization too. At 17:32:42
UTC all three post-switch test bindings and Consents were revoked. Both
clients had zero active test credentials. The private registrations remain.
Reconnect normally for future access. Refresh cannot extend an expired
identity binding. The iPad may show a previous observation until it returns
from the provider. Check current Reader evidence for the selected Account.

The restricted bundle retains the original cutover snapshot and later
timestamped evidence in `PUBLIC-SHA256SUMS`. Use `consumer-confirm.json`
and `consumer-peer.json` for the refresh interval and `consumer-cleanup.json`
for the final state. The accepted Claude Disconnect limitation is unchanged.

### Shared DEV safe shutdown and recovery

Use the restricted bundle's `SHARED-DEV-HANDOFF.md` and verify
`CUTOVER-SHA256SUMS` before executing its commands. Use the sealed V2
edge backup identified in that record. Quiesce competing edge edits.
Read disk and runtime pins separately.

1. Run `draft_v2.py close`, then `status`. Confirm both pins are closed.
   Independently probe ordinary App health, Issuer discovery, Resource
   metadata, unauthenticated MCP and Reader in order. Closure produced
   `200 / 503 / 503 / 503 / 503`. The open baseline was
   `200 / 200 / 200 / 401 / 401`.
2. Drain in-flight work, reconcile original operations and run
   `service_v2.py disable`. Check the stopped service and ordinary
   Writer. Restore the prior monitor file via `monitor_v2.py rollback`
   with the exact recorded hash. Leave the timer and alerts active.
   Preserve business data and revocation state. Never restore legacy
   Hosted MCP credential acceptance or the isolated image.
3. On drift, keep access closed and resolve the mismatched pins. For a
   qualified recovery verify the original role, mount, image and Writer
   inventory with the edge closed. Run `service_v2.py enable-public`,
   qualify private health and the App, then `draft_v2.py open`. Verify
   both pins, public responses and the target monitor checks. Restore
   the monitor patch if rolled back and check two five-minute cycles.

### Sydney public Beta Consent binding

The exact public Issuer `https://mcp-auth.xoery.art` and Resource
`https://mcp.xoery.art/mcp` use the existing Sydney App API and Supabase Auth
origin. The public Consent connection uses `otr_public_beta_consent_gateway`
and its own `sydney_public_beta_mcp_consent` policy, pinned to the exact
Issuer. The mounted configuration includes the existing Hosted and DEV OAuth
Client IDs, so neither registration can be reused by the public Issuer.
The existing DEV candidate and separate isolated assembly continue to bind
their respective existing Consent policies. A partial public URL pair, the
DEV Consent credentials on the public assembly, and a missing public policy
all fail readiness.

This is a startup and readback binding. The dedicated SQL principal, policy,
other Writer authority and public enablement are separately qualified before
use. The candidate cannot enable or install these privileges.

For the Sydney rollout, use the following separately reviewed
artifacts with `psql -v ON_ERROR_STOP=1` after verifying the pinned direct
database, owner, current Consent policies and rollback preconditions:

- `deploy/mcp-issuer-candidate/sydney-public-beta-consent-install.sql`
  adds the dedicated NOLOGIN role, exact column privileges and scoped policy.
  It requires session scope `SYDNEY_PUBLIC_BETA_CONSENT` and a vacant public
  Issuer on the existing Shared DEV table. Recheck grants and project identity
  through the existing deployment procedure before any separate activation.
  Recheck ambient PUBLIC grants, including public schema CREATE, direct and
  column-level table privileges, and access to SECURITY DEFINER routines.
  Use the same transaction lock, `hashtextextended('otr.mcp.shared-dev.install', 0)`,
  for role activation, retirement and membership changes before changing a role.
- `deploy/mcp-issuer-candidate/sydney-public-beta-consent-uninstall.sql`
  reverses that dormant installation while the role has no login, no live
  database sessions, no public Issuer Consent rows and no memberships beyond PostgreSQL's automatic
  non-inheriting ADMIN edge to the verified operator. For runtime rollback, close
  ingress, drain the candidate and disable its dedicated login. Preserve
  previously issued Consent and audit data.

The public profile uses `otr_public_beta_oauth_runtime` on both the state and
authority pools, a pinned database CA, and an OAuth credential distinct from
the Consent credential. Startup verifies the actual PostgreSQL session role,
absence of role inheritance, and the exact positive and restrictive policies
on the four state tables. The policies are `sydney_public_beta_state` for the
public role and `sydney_dev_exclude_public_state` for the existing state group.
Grant bindings and revocation records additionally bind the exact public
Resource. The three callable identity, connection snapshot and revocation
routines must match the reviewed installed definitions and grants. The identity
routine continues to evaluate the shared Sydney Auth account and session.
State installation and activation use their own reviewed operations.

Render the dormant state install and empty-state inverse separately with
`node deploy/mcp-issuer-candidate/render-sydney-public-beta-state.mjs install`
and `node deploy/mcp-issuer-candidate/render-sydney-public-beta-state.mjs uninstall`.
Both emitted transactions require session scope `SYDNEY_PUBLIC_BETA_STATE`,
the verified direct Sydney PostgreSQL 17 target and its observed operator.
Run reviewed SQL with `psql -v ON_ERROR_STOP=1`. The forward operation adds a
NOLOGIN role and fences the four state tables. The exact preimages cover the
legacy role graph, original policies, relevant grants, and routine definitions.
Before authorizing traffic, qualify the actual candidate with independently
provisioned credentials and run the existing OAuth and Writer checks.

The inverse requires drained sessions, the dormant role, and zero public
Issuer state and Consent rows. Once the public Issuer has issued state,
operational rollback closes ingress, drains the runtime and disables its
login while retaining the state and isolation policies. Record and review
the exact SQL digests alongside the target and verified rollback.

After the dormant State and Consent installs have passed their reviewed
readbacks, render the shared Writer overlay with
`node deploy/mcp-issuer-candidate/render-sydney-public-beta-writer.mjs install`.
Render its pre-use inverse with the same command and `uninstall`. Both SQL
directions require session scope `SYDNEY_PUBLIC_BETA_WRITER`, the pinned
Sydney target and `psql -v ON_ERROR_STOP=1`. They verify the original
routine metadata and grants, the approved isolation policies, and the
absence of public state before replacing any function. The existing
approval and Metadata roles keep their original grants.

A common 15-minute destructive-operation budget applies per actor across
the DEV and public Resources. Hosted operations already use the DEV
Resource and continue to count through it. Plans remain subject to the
existing confirmation rules. Approval and receipt recovery still bind the
original actor, Trip, request and operation ID, and approval lookup also
binds the Resource and destructive capability. After public use keep the
Writer authorities and receipts in place while closing public ingress,
draining sessions and disabling the public logins.

For Sydney public Journey Currency, first qualify the currency database
objects and opt in the existing Native backend via
`OTR_DEV_MCP_CURRENCY_RECOVERY=1`. Its existing Rate Demand scanner owns
follow-up on committed receipts and remains active when public ingress is
closed. A recent successful recovery sweep is observable on the existing
App `/health` response as `X-OTR-MCP-Currency-Recovery: ready`. The header
is omitted after failure or after six minutes without a successful sweep.

The public candidate checks that witness before opening its listeners and
before starting a currency write. It uses transaction-local Writer settings
for the fixed public Resource without starting a second scanner. Keep
Native recovery enabled through public rollback while currency follow-ups
remain pending. The isolated candidate keeps its existing local scanner.

After the shared Writer overlay passes its readback, render the dormant
Sydney currency install and pre-use inverse with:

```sh
node deploy/mcp-issuer-candidate/render-sydney-public-beta-currency.mjs install
node deploy/mcp-issuer-candidate/render-sydney-public-beta-currency.mjs uninstall
```

Use the verified direct Sydney PostgreSQL 17 target, session scope
`SYDNEY_PUBLIC_BETA_CURRENCY` and `psql -v ON_ERROR_STOP=1`. Record the exact
rendered digests and qualify both directions before touching Sydney. The
package binds the installed Writer fingerprints and the original Ledger
commit, table and grants. It serializes the owning settings lock with the
original receipt lookup. The audited service role retains effective write
access to the original audit columns. The recovery marker defaults to false.
The approved owning commit sets it and the checked Native recovery function
acknowledges it. While a row is pending, raw service operations cannot delete
it, change its recovery identity or truncate the table. The service role can
truncate only at READ COMMITTED so the guard sees any recently committed
marker. The trusted table owner and existing Trip foreign-key cascade retain their administrative
behavior.

Both directions require dormant, drained public roles and fail without
waiting if the required table locks are busy. Before the pre-use inverse,
stop Native Currency Recovery and verify it is stopped before setting
`otr.mcp_candidate.native_currency_recovery_stopped=on` for that session.
The inverse refuses any formal Currency approval context or pending marker.
After use, close public ingress, drain the runtime and disable its login.
Keep the database routines, original receipts and Native recovery available.

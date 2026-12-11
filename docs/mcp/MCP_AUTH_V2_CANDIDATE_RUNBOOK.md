# MCP OAuth candidate acceptance runbook

Published acceptance requires separate Owner authorization. Use synthetic Accounts and trips in the approved isolated environment. Record the effective source SHA and image digest from the deployed environment. Keep the existing Sydney deployment and its clients on the existing route during qualification.

## Candidate configuration record

Capture the issuer and exact MCP Resource URIs, published discovery and protected-resource-metadata addresses, immutable registration IDs, exact callbacks, client authentication methods and scope sets. Record secret references and key IDs only. Inventory OAuth state DB role, restore generation, redacted log sink and health probe. The issuer uses a separate HTTPS listener. A build or local port cannot provide a public connector address.

Before opening network access, verify the closed default route on the current build, the candidate enable switch, and the existing ChatGPT endpoint against its unchanged configuration. Qualify browser TLS, HSTS and origin handling. Confirm backups exclude plaintext credentials, policy expiry is bounded, and the issuer uses independent encryption, indexing, cookie and signing key material.

Configure the mounted candidate module with `options.browserUi` containing the verified Supabase `authOrigin`, that project's public `publishableKey`, and the enabled `providers` list. The launcher loads the packaged `browser.mjs` artifact for both OAuth and trusted approvals. The issuer verifies the browser Auth origin matches the configured identity issuer. For Google or Apple, the owning Auth lane must qualify the exact isolated `/oauth/consent/provider-callback` URL before enabling that provider. Email verification uses the official existing-account flow.

The loopback Chrome qualification used the packaged UI, official GoTrue, a persisted PostgreSQL interaction and a separately registered HTTPS callback. It verified Email OTP, the authenticated account label, one Consent, exact callback state, PKCE code exchange and the same-account MCP bearer. Revocation rejected the old bearer and refresh without Resource. Safari, Apple, Google, and real platform approval and callback behavior remain separate acceptance checks.

Configure `resourcePorts.dependencies` from the existing Backend composition and provide the owning `resourcePorts.metadataConnection`. Provide the separate `approval.connection` for the existing operation approval role and a distinct `approval.csrfSecret`. Use the candidate Resource pin and the original standing approval SQL in the isolated database profile. Install the candidate writer authority SQL after those roles and the OAuth-state migration. The candidate never borrows the previous deployment's active Resource setting.

The candidate requires `resourcePorts.tripCreateConnection` from the existing `createTripPgConnection` composition, authenticated as `otr_trip_create_gateway`. Use the same owning database for Trip Create, the new issuer Grant state and the reviewed Consent. Install the candidate writer authority SQL after the Trip Create role and existing write gates are in place. That role receives only schema usage and execution of the two exact candidate lock functions. Preserve the original Trip Create function, finite scope, operation ID, idempotency and Receipt. The candidate holds the issuer Grant and Consent locks through the original transaction commit. Ordinary App and Hosted MCP continue through their existing construction and admission contracts. Expense endpoints require separate approval transaction design through PostgREST.

## Mounted runtime

The image is inert without an absolute `OTR_MCP_ISSUER_CONFIG_MODULE` path. Set it to `/artifact/config.mjs` to use the packaged assembly. Mount a reviewed owning configuration read-only at the absolute path in `OTR_MCP_ISSUER_OWNING_CONFIG_MODULE`. Its default export receives the image API and returns `{ options, databases, issuerEndpoint, resourceEndpoint, closeBusiness }`. The `databases` object contains `state`, `authority` and `maxIdentityLifetimeMs`. An equivalent reviewed assembly may also use the launcher contract directly. Pin both HTTPS origins and provide the two certificates, listening addresses and ports. Reverse proxies must preserve the registered request host. Keep credentials and private keys in their separate mounted references.

The packaged assembly uses `createMcpIssuerDeploymentPorts` for OAuth state, separate Auth continuity and observation query capacity, and exact HTTPS JWKS. Supply the scoped database roles and verified TLS settings through `databases`. The separately bounded pools must target the same writable database. The assembly accepts verified TLS with system trust or supplied CA and client material. Only a loopback-only lab may omit PostgreSQL TLS. Set `options.readiness` to qualify the owning Backend and approval readiness. The launcher closes the state and authority pools plus the optional `closeBusiness` callback.

The mounted module can import the existing Trip, Core, Metadata and approval connection factories from the image API. Supply the isolated Backend gateway and its current business ports through `resourcePorts.dependencies`. The existing Shared DEV gateway stays under its current environment pin. The policy pin must include the same 103 Capability IDs exported by `betaCapabilities` and must be approved for the exact candidate Resource. Point the Consent service at that same policy and issuer.

Apply the two candidate state migrations to an approved isolated database, followed by `identityAuthority.sql`, `connectionObservationAuthority.sql` and `writeAuthority.sql` after the owning role and Consent tables exist. Confirm independent data, index, signing, cookie and approval secrets. Exercise the fail-closed startup, probe `/healthz` and protected-resource metadata, then enable the isolated instance. Keep the disabled state recoverable without rotating or reusing legacy secrets.

For the Native test build, route only `/mcp/connections` on its isolated ordinary API base to the candidate MCP Resource host. Ordinary App routes continue to use the owning Backend. Build with the matching isolated Supabase and test entry links, then measure the actual Settings and Import status behavior. The corresponding Sydney routes and existing installations remain protected.

## Consumer evidence

For each platform, use a distinct synthetic Trip.XO account and newly registered test connector. Confirm the registration and callback in that platform's UI before applying configuration. Point the connector at the confirmed candidate MCP Resource URL. Verify the provider uses candidate metadata and exact client registration.

1. Open the connector from the candidate App flow. Verify login identifies the expected existing Trip.XO Account. Record explicit Consent, callback, tool discovery and a natural-language Trip read.
2. Execute a representative eligible write. Record preview, apply, original operation identity, immutable receipt and independent App readback. Confirm applicable L3 trusted approval.
3. Trigger normal access expiry and recovery using the real platform. Record whether the platform refresh carries Resource, the effective audience and the observed client. Record counts and timing without raw tokens or credential material.
4. Revoke, verify both old access and refresh fail, and reconnect with new Consent. A different client keeps its own authorization. Switch Account in Native and verify both entries and cold recovery. Repeat after restarting the issuer and its resource host.
5. Confirm App API, PostgREST and Storage/RLS positive controls, and refusal of all MCP credentials. Verify old ChatGPT credentials cannot be redeemed or interpreted on the new issuer.

### First-connection operator steps

- **Claude Free.** In Customize → Connectors, choose Add custom connector. Set the name to Trip.XO and paste the candidate MCP URL. Select OAuth and Your own OAuth client. Use the individually registered Claude client ID, the client secret only if issued for that registration, and the exact callback `https://claude.ai/api/mcp/auth_callback`. Connect, sign in to the synthetic Trip.XO Account, approve the requested scopes, then start a fresh chat and request the trips that Account can access. Free currently allows one custom connector. [Anthropic instructions](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp).
- **ChatGPT private.** Use the workbench account permitted to create or install the private candidate. Create the candidate MCP app with the same confirmed Resource URL, choose OAuth and its predefined client credentials using the platform's configuration interface. Register the exact ChatGPT callback that the platform assigns. Validate the candidate app, open it in a new chat and use a different synthetic Trip.XO Account for the same natural-language read. [OpenAI connection guide](https://developers.openai.com/apps-sdk/deploy/connect-chatgpt) and [authentication guide](https://developers.openai.com/apps-sdk/build/auth).

The two client IDs, candidate MCP URL and exact ChatGPT callback must come from the isolated deployment/registration record. Enter any client secrets only in the owning platform configuration. Keep secrets and tokens out of acceptance evidence.

## Rollback and restore

Stop candidate issuance, hide the candidate entry from discovery, fail closed on its protected resource and mark unsupported status as unavailable. Retain the existing App identity and data. If rolling back state to a prior backup, do not re-enable the same reference-token namespace until the complete durable revocation history has been proven current. The fallback restore procedure stops all candidate processes, calls revokeRestoredIssuerState for the exact issuer on the restored database, verifies the old Grant and Reader observation are ineligible, switches to an unused index key and requires fresh authorization. Rotate session cookies before opening traffic. Do not run restore fencing on a live issuer. Obtain explicit authorization before any real migration or failover. Do not reuse or exchange historical hosted OAuth tokens or restore a weaker validation path.

The local PostgreSQL restore drill captured a real pre-revocation snapshot, proved the old lookup generation could expose old state after restore, then proved a new index generation blocked the old token and accepted a fresh grant. A Shared DEV rollback rehearsal and old-login migration still need separate evidence.

## Owner Action Queue

- When isolated HTTPS endpoints and both registrations are available, perform platform actions requiring the Owner's account. Use exact links and settings supplied by the candidate configuration record. No active request to approve, install or migrate a real account is queued before readiness.
- Separately decide Sydney cutover, protected Auth configuration and any real user migration after DEPLOY_GO evidence.

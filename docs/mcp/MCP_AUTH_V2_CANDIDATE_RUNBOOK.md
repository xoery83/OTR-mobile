# MCP OAuth candidate acceptance runbook

Published acceptance requires separate Owner authorization. Use synthetic Accounts and trips in the approved isolated environment. Record the effective source SHA and image digest from the deployed environment. Keep the existing Sydney deployment and its clients on the existing route during qualification.

## Candidate configuration record

Capture the issuer and exact MCP Resource URIs, published discovery and protected-resource-metadata addresses, immutable registration IDs, exact callbacks, client authentication methods and scope sets. Record secret references and key IDs only. Inventory OAuth state DB role, restore generation, redacted log sink and health probe. The issuer uses a separate HTTPS listener. A build or local port cannot provide a public connector address.

Before opening network access, verify the closed default route on the current build, the candidate enable switch, and the existing ChatGPT endpoint against its unchanged configuration. Qualify browser TLS, HSTS and origin handling. Confirm backups exclude plaintext credentials, policy expiry is bounded, and the issuer uses independent encryption, indexing, cookie and signing key material.

## Consumer evidence

For each platform, use a distinct synthetic Trip.XO account and newly registered test connector. Confirm the registration and callback in that platform's UI before applying configuration. Point the connector at the confirmed candidate MCP Resource URL. Verify the provider uses candidate metadata and exact client registration.

1. Open the connector from the candidate App flow. Verify login identifies the expected existing Trip.XO Account. Record explicit Consent, callback, tool discovery and a natural-language Trip read.
2. Execute a representative eligible write. Record preview, apply, original operation identity, immutable receipt and independent App readback. Confirm applicable L3 trusted approval.
3. Trigger normal access expiry and recovery using the real platform. Record whether the platform refresh carries Resource, the effective audience and the observed client. Record counts and timing without raw tokens or credential material.
4. Revoke, verify both old access and refresh fail, and reconnect with new Consent. A different client keeps its own authorization. Switch Account in Native and verify both entries and cold recovery. Repeat after restarting the issuer and its resource host.
5. Confirm App API, PostgREST and Storage/RLS positive controls, and refusal of all MCP credentials. Verify old ChatGPT credentials cannot be redeemed or interpreted on the new issuer.

## Rollback and restore

Stop candidate issuance, hide the candidate entry from discovery, fail closed on its protected resource and mark unsupported status as unavailable. Retain the existing App identity and data. If rolling back state to a prior backup, do not re-enable the same reference-token namespace until the complete durable revocation history has been proven current. The fallback restore procedure invalidates the prior namespace and requires fresh authorization under new issuer storage keys. Obtain explicit authorization before any real migration or failover. Do not reuse or exchange historical hosted OAuth tokens or restore a weaker validation path.

## Owner Action Queue

- When isolated HTTPS endpoints and both registrations are available, perform platform actions requiring the Owner's account. Use exact links and settings supplied by the candidate configuration record. No active request to approve, install or migrate a real account is queued before readiness.
- Separately decide Sydney cutover, protected Auth configuration and any real user migration after DEPLOY_GO evidence.

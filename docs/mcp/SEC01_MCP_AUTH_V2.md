# SEC01 MCP authorization work items

Track against the MCP-AUTH-V2 deployment gate. Actual evidence is required before closing an item.

- Confirm release lock integrity, security maintenance and ownership of dependency updates. Repeat resource, signing and revocation regression after upgrades.
- Verify distinct issuer, exact redirect/client registration, PKCE, immutable resource and client-owned rotation/revocation. Record real clients' refresh parameters.
- Verify authorized Account, current Consent and permission decisions across nodes. Exercise absence, expiry, disabled identity, account switching and lost dependency.
- Verify App API, PostgREST and real Storage policies with ordinary credentials as positive controls and MCP credentials as denials.
- Verify encryption, versioned signing and storage keys, split custody, rotation, restore safety and log redaction. A mounted local signer rehearsal verified public JWKS overlap, old and new ID token signatures, two process restarts, underlying Grant continuity, paused browser Consent completion and revoke. External multi-node routing, client caches, retirement and live key custody remain pending. Never retain browser proof credentials in OAuth protocol state.
- Rehearse startup checks, alerting, disable switch, cross-node revoke, interrupted transactions, restart and restore, and optionally drain old connections through their own qualified path.
- Isolated typed Expense recovery passed the derived Review and rate wake check. The canonical idempotency lock and confirmed new revision differentiate a fresh write without altering the original receipt. Two simultaneous candidate requests plus a read-only replay produced one mutation, one Review evaluation and one rate wake. Before deployment, verify the configured rate scanner and Review recovery path in the approved environment.

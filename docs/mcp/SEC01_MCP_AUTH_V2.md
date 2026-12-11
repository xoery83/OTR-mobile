# SEC01 MCP authorization work items

Track against the MCP-AUTH-V2 deployment gate. Actual evidence is required before closing an item.

- Confirm release lock integrity, security maintenance and ownership of dependency updates. Repeat resource, signing and revocation regression after upgrades.
- Verify distinct issuer, exact redirect/client registration, PKCE, immutable resource and client-owned rotation/revocation. Record real clients' refresh parameters.
- Verify authorized Account, current Consent and permission decisions across nodes. Exercise absence, expiry, disabled identity, account switching and lost dependency.
- Verify App API, PostgREST and real Storage policies with ordinary credentials as positive controls and MCP credentials as denials.
- Verify encryption, versioned signing and storage keys, split custody, rotation, restore safety and log redaction. Never retain browser proof credentials in OAuth protocol state.
- Rehearse startup checks, alerting, disable switch, cross-node revoke, interrupted transactions, restart and restore, and optionally drain old connections through their own qualified path.
- Audit typed Expense command recovery for derived Review and rate wake side effects. Correlate them with an independently confirmed fresh commit or existing repair. The original typed command receipt does not currently distinguish recovery from first commit.

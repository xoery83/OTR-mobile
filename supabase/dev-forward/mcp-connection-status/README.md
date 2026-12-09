# Managed MCP connection readback candidate

The managed Auth status route asks the issuer for the verified first-party
Account's grant list. If a reviewed OAuth client has one current grant, this
function checks the existing exact, unexpired session-bound OTR Consent.
It requires one eligible issuer session for the Account and OAuth client.
Multiple unexpired sessions leave the status Unknown, even when one has a
current OTR Consent. It returns one boolean to the existing Core gateway. Its result never
authorizes an MCP tool. There is no new table, durable status or token store.

Before activation, Auth must verify the Hosted session fields and session
validity semantics against the current provider, including revocation and
refresh. Inspect effective grants and an indexed plan for the exact consent
lookup. Allow only explicitly reviewed provider client bindings. Review the
minimal function's ownership and effective ACL before and after protected
DEV apply. No live SQL has been applied.

Remove only `public.mcp_managed_connection_is_current(uuid,uuid,text,text,timestamptz)`
for a rollback, after restoring the preceding runtime or removing its status
bindings. Preserve the pre-existing Managed Consent data and issuer sessions.

Isolated PostgreSQL verification used synthetic Accounts, Clients and sessions.
It covered current exact proof, an additional unapproved same-client session,
expired or unrelated sessions, mismatched Account/Client/issuer/policy, future
grant, ended session, managed revocation and signed-window expiry.
The normal browser roles cannot call the function, and the gateway cannot use
it to read the session table. The endpoint separately covers Unknown when
authority is missing, negative results and the first-party credential boundary.


## Hosted metadata preflight — 9 December 2026 NZDT

One bounded read-only query through the Sydney gateway confirmed the existing
role, UUID types for session, Account and OAuth client, and the expected
deadline and consent column types. The session primary key and client/user
indexes are valid. The Managed Consent partial unique approval index covers
issuer, Account, Client, session and policy; the session-key index supports
the revocation check. The candidate status function is absent.

Hosted Auth reports GoTrue v2.199.0. The matching published implementation
lists non-revoked grants, loads the issuer session from the signed session ID
and removes the exact user's client sessions upon provider revocation. Runtime
behavior after an actual consent, refresh and revoke still needs consumer
acceptance. The version's exchange destroys the authorization record after
issuance. Its documented public response and Hook contract do not expose a
verified authorization-ID-to-session link for one-screen consent.

[Grant and revoke source](https://github.com/supabase/auth/blob/v2.199.0/internal/api/oauthserver/handlers.go) ·
[Session lookup source](https://github.com/supabase/auth/blob/v2.199.0/internal/api/auth.go)

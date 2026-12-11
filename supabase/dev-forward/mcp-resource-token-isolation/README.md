# Managed MCP resource-token isolation

This Shared DEV candidate extends the existing PostgREST pre-request guard and
restrictive Storage object policy. A token with the canonical MCP resource in
its signed audience is denied at those boundaries without a provider-specific
rule. The original ChatGPT client marker remains denied for legacy tokens.
The candidate keeps the current PostgREST hook, function ownership and ACL,
Storage policy role and mode, and all ordinary first-party validation.

The forward and rollback require the recorded Sydney definition hashes, roles
and policy settings. Run them through the existing Auth/Writer protected SQL
procedure. To roll back an activated integration, first close resource-token
issuance and refresh and close the MCP admission for the new clients. Keep
both denies in place until all previously issued nonlegacy resource tokens
have expired, counting the full configured access-token lifetime from the
last confirmed issuance or refresh. An independently verified hosted denial
of those tokens at both services can replace the wait. Session revocation at
the issuer alone does not prove that either service rejects an unexpired
access token. Then restore the prior policies. No runtime or configuration
installs these files automatically.

## Qualification

Sydney readback on 11 December 2026 confirmed the original guard, its
pre-request binding, and the existing restrictive Storage policy for the
authenticated role. No applicable database-level PostgREST audience override
was observed. This does not establish any provider-level override. The live
Auth session catalog still had no resource field.

PostgreSQL 16.16 was initialized from the archived Sydney fixture and exact
prior SQL. Its function and policy hashes matched Sydney. With the same
pre-request configuration on local PostgREST 16.8, an ordinary issuer-signed
token returned HTTP 200 with one authorized row. A real S256 exchange and a
subsequent refresh from the local issuer candidate each produced a signed token
for the canonical resource. Both returned HTTP 403 / SQLSTATE 42501 through
the existing pre-request hook after the forward. An earlier separate local
audience-config test returned 401 for the two resource-only tokens. The
candidate uses the existing pre-request rule and does not depend on that
global audience configuration.

Direct SQL under the authenticated role verified rejection for the original
client marker and the resource string, singleton array and dual array. The
Storage policy hid the synthetic row and rejected an insert for each. An
ordinary audience retained the existing read and insert permission. The
forward rejected an already-migrated preimage. The rollback restored the exact
original function and Storage predicate hashes and passed the original
ordinary and legacy-client controls.

These are local Data API and Storage policy results. The Shared DEV gate
requires checks through the actual hosted Data API and Storage API and the
existing ChatGPT connection, with the qualified Hosted issuer. This candidate
does not enable Claude or change token issuance.

## Existing issuer Hook

The separately gated issuer forward changes the existing signed-claims Hook
only after the session resource column and both Data API and Storage denies
are in place. It preserves historical, unbound ChatGPT tokens with the default audience
and reduces the
qualified issuer's exact dual audience to the canonical singleton for a
non-Guest authenticated OAuth session with client and session identity.
Only the issuer-provided audience can trigger this normalization. The legacy exception applies only to the original client and its unbound
default audience. It cannot retarget an explicitly foreign resource. The
general path never derives authority from a client ID, scope, email or callback.

On 11 December the Sydney Hook owner, invoker mode, ACL and body hash matched
the archived baseline. The session resource column was still absent, so the
issuer forward is intentionally ineligible. A column alone is insufficient
to approve production of the dual audience. The owning Auth readback must
confirm actual resource binding on code exchange and refresh for the
qualified hosted release before the forward is authorized.

The exact SQL was checked against PostgreSQL 16.16 for both missing
prerequisites, additional audiences, foreign resource, missing identity,
service and Guest claims, ordinary login, and exact rollback. The actual
issuer Hook invocation was also exercised over the existing GoTrue API on
the isolated release-based upstream candidate. Both S256 code exchange and
refresh reached the two issuer identity routes. The historical ChatGPT
client without a stored resource retained its singleton on exchange and
refresh. Ordinary login retained the original first-party audience.

Coordinate the provider transition with the protection forwards. If the
provider cannot attest that the old ChatGPT client is confined to the
canonical resource, fence legacy OAuth issuance and MCP admission while
the resource-aware issuer still has the historical Hook. Install the
protected guard forward first, then the Hook forward, before reopening. Verify signed claims and live Data API and Storage
rejection, ordinary App access and existing ChatGPT access before enabling
the persistent registered-client configuration. Retain the original
ChatGPT status binding and use the independently registered Claude client
for its own status binding. Only then run the new Claude Account’s first
authorization and read. The issuer rollback restores only the exact prior
Hook. Keep the hardened Hook during a Writer-only rollback. Restore the old
Hook only after the Auth owner has reverted the issuer to its pre-resource
behavior. The rollback refuses a remaining session resource column. Keep the
Data API and Storage denies for the token drain described above.

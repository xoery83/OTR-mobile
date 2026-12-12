# Atomic MCP Grant replacement on reconnect

A live Claude reconnect created a second usable Grant for the same issuer,
Account, Client and Resource. Both Refresh Tokens remained active after a
later platform Disconnect. The OAuth service owns the lifetime of its own
credentials.

A successful code exchange replaces issued siblings for that exact
connection, using one PostgreSQL transaction. The adapter takes a
transaction-scoped lock for the connection before its individual Grant
lock. A waiting exchange sees committed changes in subsequent statements
under READ COMMITTED. Refresh and RFC 7009 revocation keep their individual
Grant locks. The issuer records first issuance on the Grant artifact.
Pre-upgrade siblings with stored access or refresh artifacts also qualify
for retirement. Pending Codes and Consent records retain their original
session bindings and lifetime. The transaction rolls back the old retirement,
new credentials and code consumption together if the exchange rolls back.
If the HTTP response is lost after commit, the new Grant remains in effect.

The additive migration also indexes the connection lookup. The candidate
requires it before release. Drain the old issuer before enabling the new
replacement rule on a shared state database and retain the schema on
application rollback. Keep the scope of real-platform Disconnect evidence
separate from this issuer-side reconnect behavior.

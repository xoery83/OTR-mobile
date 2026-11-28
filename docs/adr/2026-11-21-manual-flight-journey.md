# A confirmed Flight Journey has its own Core identity

Status: Phase A candidate, 21 November 2026.

The approved GAP-03 model requires user-confirmed, durable ordering across P2
Flight Items. Day ordering, Booking links and personal ordinary ordering express
different relationships. None supplies the Journey's independent revision and
membership.

A `FLIGHT_JOURNEY` Core root stores the ordered member Item IDs. The ordinary
`SET_FLIGHT_JOURNEY` command uses the existing queue, command executor, receipt
and certified collection. It changes only the group root. Vacating a group keeps
its identity and revision. The Base Vector covers the group and every old or
new member. Every member must be a manageable P2 Item in the same Trip. The
collection exposes the relationship only to its author while the members are
readable. Booking and expense associations stay with their current owners.

The extension is negotiated with `X-OTR-Core-Flight-Journey: 1`. Older clients
receive the original strict collection. SQLite 82 adds an account-scoped mirror
and records whether a certificate covers this extension. The Backend capability
is scoped to the existing P2 manual authority and is disabled until deployment
coordination. See [Phase A contract and integration instructions](../ai-form-simplification/v2/PHASE_A_MANUAL_CONTRACT.md).

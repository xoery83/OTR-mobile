# Unlinked Trip Person management

The candidate retains the Person and the Ledger Member as the same row. A current
Owner or Organizer can rename an eligible unlinked Person. Removal sets the
existing Core removed state once and retains the identity and its financial
history and inactive itinerary relationships. A currently referenced itinerary
Person or a Person with an open Claim
or active provisional grant requires the owning flow to resolve that dependency
first. An Owner may remove a Person with a pending directed invite. The same
transaction revokes the exact invite target. Existing directed invite rows are
already inactive as bearer links.

`GET /v2/trips/:tripId/people/:personId/management` returns the current eligible
Person's display name, canonical microsecond UTC timestamp, Core epoch and access
revision, and removal eligibility. The same route accepts `POST` with an
`Idempotency-Key` equal to the command's operation ID. Send the exact context
timestamp, epoch and access revision. A successful reply is an immutable
actor-scoped receipt. Recover it from
`GET /v2/trips/:tripId/people/:personId/management/operations/:operationId`.
A receipt lookup that returns `PERSON_MANAGEMENT_UNCONFIRMED` does not establish
the original operation outcome. Regular roster readback remains separate.

Installation uses the existing Person gateway and standing admission. Check the
installed Manager/Person admission, base status constraint, Core invalidation and
reference tables through the existing owning review. Before deployment, verify
current roster and planning exclude the retained removed Person and the Ledger
can still resolve it. Keep the receipt reader and protected retired rows on
rollback. The local regression uses a disposable Postgres-compatible database
with concrete Core invalidation and manager definitions and fixture standing
admission.

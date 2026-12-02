# Additive Person Create

The existing People endpoint accepts an opt-in v3 request with
`OTR-Person-Create-Version: 3`. The strict request retains the operation, Trip,
Person, display name, ownership and expected epoch. A v3 People GET advertises
`additivePersonV3` when the existing Person gateway can execute both owning
functions. Use the same header on the original operation receipt GET. The
roster and command response contracts for v1 and v2 remain unchanged.

Both v3 functions reuse the Person gateway and its current Owner or Organizer
authorization. Create holds the existing Trip lock and the original Person
operation lock. It checks the exact retained receipt before checking epoch.
A new operation inserts an unlinked Person and one immutable receipt. The
existing trigger continues to advance the Core collection and access revisions.
Existing membership mutations still use their own CAS.

The v3 errors distinguish a changed epoch, a reused operation, and an existing
Person. A busy lock or incidental transaction failure stays retryable and does
not establish that the original request was absent. Query the original
operation receipt before retrying. A qualified 404 means no receipt existed
under that scope at the time of the locked read. An existing receipt describes
the accepted original operation and stays readable after the Person's name,
account link or participation changes, or the Person is removed.

Native queues locally with the negotiated wire contract and preserves
retained older requests. A scoped v3 capability or a previously accepted
same-epoch v3 receipt allows additive authoring. The v3 operation reader
returns a version-specific absence code. A legacy 404 cannot authorize v3
dispatch. Applying a v3 receipt records the original result. It initializes
only an unchanged local placeholder and preserves any later Person projection.

For old v2 stale conflicts, Native refreshes the current owning collection
and manager roster, then checks the original receipt. The same epoch and a
strictly newer access revision make the original access CAS obsolete.
An authorized missing original receipt can produce a deterministic v3
operation for the same Person. The original request and conflict are
retained. If the original receipt exists, Native applies that result
instead.

The candidate SQL uses the existing installation owner and adds two restricted
functions. To pause new v3 submissions, the owning deployment can withdraw the
Person gateway's execute grant on the create function while retaining the
result function and a v3-aware runtime. The roster stops advertising v3,
queued v3 submissions get a retryable 503, and original v3 receipts remain
readable. Restore the same create grant to resume original queued requests.
Once v3 receipts exist, keep the result function and route available during
rollback so clients can reconcile them.

Run the targeted HTTP and transport tests with Vitest. To run the
isolated PostgreSQL test, set `OTR_PERSON_V3_PGLITE` to the installed PGlite
module and `OTR_PERSON_V3_OWNING_EVIDENCE` to the archived owning definition
fixture, then run:

```sh
vitest run backend/src/tripPersonCloudCreateAdditive.sql.test.ts
```

The isolated fixture uses the archived v1/v2 definitions and the existing
invalidation trigger. Test concurrent sessions and the deployed guards and
grants during the owning SQL review before installing the candidate.

# Universal Import V3 and Form Assist structured results

## Client integration

The client sends the optional `X-OTR-Import-Time-Zone` header (IANA or UTC).
For one inline text note submitted by the ordinary Universal Capture composer,
send its existing `fileId` in `X-OTR-Import-Relative-Input`. The compatible
backend also accepts earlier manifest fields `requestTimeZone` and
`relativeDateInputId`. The Backend accepts
this combination only for a single `text/plain` file in Universal mode with a
valid zone. Leave the marker absent for file uploads, PDF, images, mixed batches
and Form Assist. The marker describes intent context and carries no authority.
The client keeps the analysis, source, document and form identifiers as issued.

The first server-accepted manifest freezes its profile, UTC acceptance time,
zone, inline marker and any available authorized Trip date range. A duplicate
start never updates the frozen context. Existing intakes without the internal
profile marker, including those waiting for input, select schema version 1.
Existing Tasks select their original schema version. An attempted or published
Task retains its existing read and reconciliation behavior.

## Output and review

DeepSeek Chat Completions uses JSON mode on the current destination. The same
P1–P6 field table drives the actual system prompt and Backend field validation.
Numbers, ISO currency/minor units, civil dates and clocks, airport and flight codes
and existing enums use their owning domain contracts. Each proposed field carries
literal text evidence or an image SHA and in-bounds region. Image coordinates
establish where the model says it read the value. The model's transcription and
the semantic interpretation of a localized quote remain suggestions for review.

The public candidates retain the existing fields/document IDs and Manual Save
path. Field-level evidence and Booking/Ticket suggestions are persisted with the
private publication. They are currently outside the public DTO and do not issue
business writes. Form Assist emits only the requested item family.

A missing year may use the frozen Trip interval when it determines one possible
Gregorian date. Only the designated inline note may use relative days against
the frozen server acceptance time in the submitted zone. Unsupported fields and
conflicting aliases disappear from suggestions. A bad candidate or field does not
remove independent valid suggestions. A known provider completion with usable
metering and unusable JSON settles under the original attempt and yields no
suggestions. A transport UNKNOWN remains on the original attempt.

## Shared DEV prerequisites

The profile is dormant until the existing private V3 account-billing mount has
`structuredProfileSha256` set to the exact digest of the TypeScript
`universalV3StructuredProfile`. The existing account budget, active provider and
USD pricing must already qualify. No additional API route or public feature
switch is required.

Apply the paired dual-profile SQL in the established protected deployment process
before selecting the new profile. Bind all seven exact function definition hashes
using `otr.maintenance.v3_structured_preimages`. Compute them with the same
search path used during installation. The SQL source assumes the existing
post-account-budget overlays. Drift stops the transaction. Validate fresh
definitions, OIDs, owners, ACL and the original v1 profile on the actual target.
Only then select the new digest and ship clients that send the optional fields.
Test retained v1 and a new v2 Task, existing price/hold/usage, authorized and
denied readback, and the original receipt. Removing the profile pin stops v2
selection for newly accepted intakes. Keep the dual-profile server and reader
while any accepted v2 intake, Task, or receipt depends on them.

The isolated PostgreSQL fixture exercises exact source splices, the seven
definition hashes, late-drift rollback and metadata preservation. It does not
replace target-specific authorization and metering checks.

### Rental authorization evidence profile

The optional `rentalEvidenceProfileSha256` billing pin selects profile 3 only
for new P4 FORM_ASSIST intakes. Existing profile 1 and profile 2 selectors,
work and receipts stay readable. Before selecting profile 3 in Shared DEV,
apply the separate post-v2 candidate
`backend/sql/dev-v3-rental-evidence-profile/candidate.sql` with all seven
installed definition digests bound as `otr.maintenance.v3_rental_evidence_preimages`.
Confirm function identifiers, owners, grants and settings stay unchanged and
verify existing v1/v2 and new v3 metering and receipt readback. Removing the
profile 3 pin stops new profile 3 intakes. Keep compatible Worker and SQL
readers until all previously accepted profile 3 work and receipts are covered.

- [DeepSeek JSON Output](https://api-docs.deepseek.com/guides/json_mode/)
- [DeepSeek Function Calling](https://api-docs.deepseek.com/guides/tool_calls/)

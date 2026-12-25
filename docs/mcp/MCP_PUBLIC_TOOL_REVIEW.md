# Trip.XO public tool review

Draft 0.1.4, Sydney #756, 25 December 2026 UTC. The authenticated scan
listed 59 tools. Nine definitions require further platform review and three
warnings concern destructiveHint. The two findings on update_trip_item are
independent. The window was revoked and closed. The following rows describe
the **candidate**, pending a new hosted scan.

Apply the [OpenAI tool guidelines](https://developers.openai.com/plugins/plugin-guidelines)
to the strongest supported effect, including overwrite and access loss, even
when a preview is harmless or the change is reversible. Public discovery is
advisory. The server still checks the authenticated actor, Trip scope, current
base, exact preview and operation identity. Recover an uncertain outcome by
querying the original operation and receipt. Never replay it as a new write.

| Finding | Tool | Destructive | Effect and reviewer check on synthetic records |
| --- | --- | --- | --- |
| 1 definition | create_trip | No | Create a new trip with its owner membership. Read back the new ID. |
| 2 definition | update_trip | Yes | A complete replacement can overwrite dates, name or ordered destinations. Check the metadata revision and compare before and after. |
| 3 definition | archive_trip | Yes | Archive removes the trip from active views and restricts edits. Check the impact graph and archived list. |
| 4 definition | unarchive_trip | No | Restore an archived trip to active use under existing permissions. It cannot recover a deleted trip. |
| 5 definition | delete_trip | Yes | Deletion removes the trip from normal use. Check impact and financial references, then verify separate first-party approval is required for that exact operation. |
| 6 definition | update_trip_currency | Yes | Replace the settlement currency and revalue dependent amounts. Check original currencies, the settings revision, preview digest, finalized settlement lock and separate approval. No funds move. |
| 7 definition | create_trip_item | No | Add a P1–P6 itinerary record. No external booking is made. |
| 8 definition, 9 risk | update_trip_item | Yes | A revision-checked edit can overwrite text, schedule or family-specific details. Compare a P1 text replacement and a non-P1 edit. |
| 10 definition | hide_trip_item | Yes | A scoped hide removes an item from ordinary views and can also hide an exclusive linked booking. Verify the affected IDs and restore separately. |
| 11 risk | set_trip_item_visibility | Yes | Replacing an audience can revoke access or disclose details. Narrow a synthetic audience and verify loss of access from a second account. |
| 12 risk | expense_resolve | Yes | KEEP_SERVER can retain data, but APPLY_PATCH and APPLY_VALUATION can overwrite data and CONFIRM_DELETE can delete an expense. Check the conflict chain digest and selected outcome. |

The same rule covers six other tools. update_trip and update_trip_currency
appear above. set_trip_item_participation can remove assignments, expense_update
can replace allocations, expense_valuation can replace settlement values and
expense_unlink removes an association while preserving both records. Existing
delete and hide flags stay set.

## Evidence and limits

- Compare mcp/beta.ts public discovery with mcp/beta.test.ts. The frozen
  registry and risk levels remain unchanged. L3 approval applies to trip
  deletion and settlement currency change. A destructive hint alone does
  not determine the approval level.
- Trip evidence lives in src/domain/trip/tripStructuredDestinationContract.ts,
  tripLifecycleContract.ts, tripBetaCommandContract.ts and tripCoreV2Mutation.ts.
  Check backend/src/tripBetaCapabilities.ts and backend/src/mcpL3LifecycleAdmission.ts.
- Ledger evidence lives in src/data/api/ledgerMutationContracts.ts,
  backend/src/supabaseGateway.ts and the currencyWriteAuthority.sql and
  expenseResolutionWriteAuthority.sql files under backend/src/mcpIssuer.
- [Rescan the hosted tools](https://developers.openai.com/plugins/deploy/submission#scan-your-latest-changes)
  against the approved candidate. Compare names, schemas, security scopes,
  annotations and review findings. Do not infer platform clearance from local
  results or from an updated ZIP. No public submission is part of this check.

## Simplification

Describe the effects once per public write tool instead of inferring risk
from a verb suffix or selecting one family as the description of all six.
Reuse existing registration, preview, authorization, execution and receipt
paths. No additional service, permission, user step or database change.

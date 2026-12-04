# Trip Home Widgets V1.3

Owner-approved product change, 4 December 2026. Extends [UI Blueprint V1.2](OTR_TRIP_HOME_UI_BLUEPRINT_V1_2_2026-10-16.md) and retains the existing widget host and native navigation.

| Trip stage | Default order |
|---|---|
| Upcoming | Preparation, Members, Imports, Expenses |
| Active | Today's Journey, Imports, Expenses, Members |
| Past | Journey Snapshot, Expenses, Imports when recent or actionable |

The existing Undated planning presentation uses the Upcoming order. Only eligible cards are shown. Past Members remains accessible through the Members module. Imports requires a scoped, visible import or document. Past recency defaults to seven days, while actionable local work stays eligible. Expenses uses the existing Ledger qualification. An empty host is omitted.

## Local ranking and selection

1. P0 puts authorized actionable work first. This includes Import Review or actionable recovery, reviewable join requests, and a verified actionable Past Settlement.
2. P1 promotes analysis for 10 minutes from submission and successful import, ordinary file addition, person addition, or invite issuance for 30 minutes from their reliable event times. Use established local state and receipts as evidence.
3. P2 is the lifecycle's core widget. P3 is the remaining qualified content. Within each group, rank by reliable occurrence time, with lifecycle order for ties or unavailable time. Unbound persons and invitations awaiting acceptance are ordinary context.
4. Seed the order from the initial scoped local reads while the rest of Trip Home renders. Keep the tab order and selection stable while Home is open. Refresh badge and card content in place. Newly qualified tabs append, ineligible tabs disappear, and removal of the selected tab picks the next available tab. Returning from a child route preserves the selected widget. A fresh Trip Home visit can rank again. A single widget uses its own content height and hides tabs.

## Implementation slices

- W05 reads existing local Import Activity and authorized Trip Documents metadata. Show at most one batch and three documents, including ordinary attachments, with earned status, timestamps, and relationship evidence. Reuse the exact Review, recovery, preview, history, and import navigation. Definitive counts require existing verified candidate or saved-item results. The widget starts no recognition jobs.
- W06 reads the existing scoped People and invitation state. Show real counts, at most three not-joined people and five joined members. A true reviewable application precedes the roster. Exact Person invite, stable invitation/QR, review, and valid re-share reuse existing authorized routes and evidence. If a local reader lacks the fact or the existing UI lacks the operation, show only the qualified state and entry.
- Keep Widget projection and sort state in the App. Account generation and Trip scope fence every reader and callback. Existing SQLite data, backend, sync and permissions remain the owners. No new API, server sort configuration or persistent priority fields.
- Test lifecycle and role variants, tie and expiry rules, selection through background refresh, local cold start and account switch. Verify real existing navigation and adaptive light/dark layouts on iPhone and iPad with the unified candidate. Reuse the existing accepted cloud receipts for unchanged business contracts.

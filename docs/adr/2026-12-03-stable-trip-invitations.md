# Stable Trip invitation links

Owner decision, 3 December 2026. Implementation and Shared DEV verification are in progress.

The general Trip link lets a signed-in recipient request approval for a Person claim. The existing reviewer, role, membership, and receipt checks remain authoritative. A link can be used for multiple independently approved claims. Spending a limited-use link happens on an approved LINK, not on QR display or request submission.

For newly opened stable invitations the server owns the current link and its lifecycle. A Trip without an end date has no scheduled expiry. An ended Trip closes seven days after the authoritative end date. Closing or resetting invalidates the earlier link. Reopening issues a different link. A date edit cannot revive an invitation whose previous deadline has passed. No client timer issues another invitation. The legacy seven-day lifetime is independent of former QA policy windows. Existing receipts and pending claims retain their original expiry and fingerprint.

The new lifecycle version carries the authoritative sharing state independently from the immutable issue receipt. Reuse the existing invitation operations, accepted Trip metadata and Trip sync wake. Mutations retain their original IDs through ambiguous outcomes. The server checks the effective deadline and revocation on delivery and every claim transition where the original link is required. Changes to the effective deadline do not rewrite an existing issue receipt or claimant binding.

SQLite holds the last authorized sharing snapshot keyed by Account and Trip. A closed or expired snapshot has no shareable URL. Apply only the latest authoritative revision in the current account generation. The owner's QR, copy, and export actions read that snapshot without starting a network request. A known local revoke removes the cached URL immediately. Background sync updates sharing state and never renews or issues a link. Never log or include the URL in an operation receipt or diagnostic payload.

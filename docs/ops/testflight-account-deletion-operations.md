# TestFlight Beta account deletion operations

The request starts in Manage Account. The current Account verifies through
normal Apple, Google or Email OTP, confirms the request, and receives an opaque
reference and a due date. The verification session is provisional and is
discarded after use. The Backend reads or writes via the existing account
settings composition and the actor-scoped SQL at
[accountDeletionRequestIntake.sql](../../backend/sql/accountDeletionRequestIntake.sql).
The installed SQL starts dormant. Keep runtime `accountDeletion` off until
the independently reviewed DEV installation and verification are complete.
Only the actor-scoped function needs EXECUTE by `authenticated`. There is no
client table grant, service-role RPC grant or operator API.

## Run one case

1. In the existing restricted database console, select only the pending
   reference. Bind the immutable Account ID from that row to the case. Verify
   the owner and authenticated email from the original Auth record.
   Store the minimum contact information in the existing restricted case
   channel long enough to send the completion notice. Do not add the address
   to the receipt or use an unverified profile address. If Sign in with Apple
   hid the address, confirm the sending domain is registered with Private Relay.
2. With the same reference and Account ID, set `processing_at` once. The App
   shows processing when the account still has access, and the reference and
   due date stay stable. If awaiting a legitimate ownership decision or provider
   revocation, retain the open request and notify the user of the delay.
3. Inventory that exact Account's active sessions, Apple identity and grants,
   Native/MCP consent and credentials, profile and private inbox, authored
   content and attachments, outgoing invitations, memberships and sole-owned
   Trips. Use owner-approved retention for shared financial evidence and data
   owned by other travelers. Do not bulk-delete a Trip or indiscriminately
   reassign ownership. Escalate a case with unresolved shared-data ownership
   before irreversible action.
4. Revoke first-party sessions and MCP access through the owning admin
   operations and invalidate account-controlled invite credentials. For
   Apple-linked Accounts, revoke the Apple token using Apple's API before
   discarding the provider credentials. Remove private content and associated
   personal data from its owning systems, and use the normal hosted Auth
   administration surface to remove the exact Auth account. A disabled
   account, sign-out or removal from a device alone cannot close the case.
5. Independently verify the same account is absent in the owning systems,
   old sessions and credentials fail, device replay cannot republish the
   deleted state, and other travelers still see their allowed Trip data.
   Then mark the receipt complete and clear its actor key. Send the
   completion notice from the existing authorized email channel without any
   provider token, raw account identifier or unrelated trip detail.
   Retain only the restricted receipt and review evidence required by the
   retention policy. Delete the temporary delivery address when no retry is
   needed.

## Exact queue updates

Use bound UUID parameters for the confirmed reference and Account ID in the
existing restricted connection. Obtain a single row or stop to reconcile it.

```sql
SELECT request_id, account_id, received_at, due_at, processing_at
FROM public.otr_account_deletion_requests
WHERE request_id = $1::uuid AND completed_at IS NULL;

UPDATE public.otr_account_deletion_requests
SET processing_at = coalesce(processing_at, statement_timestamp())
WHERE request_id = $1::uuid AND account_id = $2::uuid AND completed_at IS NULL
RETURNING request_id, received_at, due_at, processing_at;

-- Execute only after independent data and authorization readback.
UPDATE public.otr_account_deletion_requests
SET completed_at = statement_timestamp(), account_id = NULL
WHERE request_id = $1::uuid AND account_id = $2::uuid AND completed_at IS NULL
  AND processing_at IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM auth.users WHERE id = $2::uuid)
RETURNING request_id, received_at, due_at, completed_at;
```

Runtime rollback closes the account-settings port. If authorized, revoke
the new function's EXECUTE grant. Preserve every accepted request for
fulfilment and do not drop the queue after it may have recorded a request.
The device uses a read to recover an uncertain result. No SQLite migration,
background sync command or QA1082 contract changes are needed.

## Qualification and remaining external gates

The isolated test exercises request persistence, a resumed case, a synthetic
operator completion, normalized errors, and separate-account denial. The
actual Sydney port still needs its exact installation and synthetic device
run. The production Sign in with Apple adapter only exchanges the identity
token today and discards `authorizationCode`. A reviewed Apple token
exchange/revocation path and the authenticated deletion rehearsal for a
synthetic Apple-linked account remain required. Also verify the real shared
content policy, a viable completion email for Apple relay addresses, and the
existing device-only guest deletion treatment before external submission.
No live account has been changed by this candidate.

[Apple account deletion guidance](https://developer.apple.com/help/app-review/guideline-reference/5-1-1-account-deletion).

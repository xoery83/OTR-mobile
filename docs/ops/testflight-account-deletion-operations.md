# TestFlight Beta account deletion operations

The request starts in Manage Account. The current Account verifies through
Email OTP sent only to the existing Auth-confirmed login address. The device
cannot enter a different address, sign into providers, or open a new account
from this flow. The user confirms and receives an opaque reference and due
date. Accounts without a matching verified Email identity or a working inbox
are outside this candidate. Phone-capable accounts are also outside scope
because GoTrue does not distinguish email and SMS in its server OTP AMR claim.
Keep the feature closed until the published population has a usable deletion
path. The verification session is provisional and is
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
   Record the erasure verification on the exact case. Keep the request open
   through notification, even when hosted sign-in can no longer read it.
6. Send the completion notice to the independently verified address using
   the existing authorized email channel. Record the stable per-case idempotency
   key, first-attempt time and exact recipient and payload with the restricted
   case. After a lost response, retry the identical request with the same key
   within Resend's 24-hour deduplication window to recover the original Email ID.
   Outside that window, reconcile the original send with the operator or provider
   before any new send. Verify delivery separately from HTTP acceptance. Record only the confirmation in the restricted case, then record
   the notice checkpoint and close the receipt, clearing
   its actor key. Neither the address nor the provider payload belongs in the
   receipt. Delete the temporary delivery address after verified delivery and
   retain only the restricted evidence required by policy.

## Exact queue updates

Use bound UUID parameters for the confirmed reference and Account ID in the
existing restricted connection. Obtain a single row or stop to reconcile it.

```sql
SELECT request_id, account_id, received_at, due_at, processing_at,
       erasure_verified_at, notice_sent_at
FROM public.otr_account_deletion_requests
WHERE request_id = $1::uuid AND completed_at IS NULL;

UPDATE public.otr_account_deletion_requests
SET processing_at = coalesce(processing_at, statement_timestamp())
WHERE request_id = $1::uuid AND account_id = $2::uuid AND completed_at IS NULL
RETURNING request_id, received_at, due_at, processing_at;

-- Only after independent business, credential and Hosted Auth readback.
UPDATE public.otr_account_deletion_requests
SET erasure_verified_at = coalesce(erasure_verified_at, statement_timestamp())
WHERE request_id = $1::uuid AND account_id = $2::uuid AND completed_at IS NULL
  AND processing_at IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM auth.users WHERE id = $2::uuid)
RETURNING request_id, erasure_verified_at;

-- Only after a separately verified result from the existing delivery channel.
UPDATE public.otr_account_deletion_requests
SET notice_sent_at = coalesce(notice_sent_at, statement_timestamp())
WHERE request_id = $1::uuid AND account_id = $2::uuid AND completed_at IS NULL
  AND erasure_verified_at IS NOT NULL
RETURNING request_id, notice_sent_at;

UPDATE public.otr_account_deletion_requests
SET completed_at = statement_timestamp(), account_id = NULL
WHERE request_id = $1::uuid AND account_id = $2::uuid AND completed_at IS NULL
  AND erasure_verified_at IS NOT NULL AND notice_sent_at IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM auth.users WHERE id = $2::uuid)
RETURNING request_id, received_at, due_at, completed_at;
```

### Rehearsal admission and rollback

The install grants no client table privileges and the rehearsal has no
admission row. The one-row gate allows the exact disposable Auth UUID even
when the caller reaches authenticated PostgREST directly. The operator checks
the pinned UUID and approved synthetic alias before the following transaction.
Use a private Backend candidate with no public route change until the exact
rehearsal is qualified. Record both effective grants and readbacks.

```sql
BEGIN;
SET LOCAL lock_timeout = '3s';
INSERT INTO public.otr_account_deletion_rehearsal (account_id) VALUES ($1::uuid);
GRANT EXECUTE ON FUNCTION public.otr_account_deletion_request(boolean) TO authenticated;
SELECT (SELECT count(*) FROM public.otr_account_deletion_rehearsal WHERE account_id = $1::uuid) = 1 AS exact_admission,
  has_function_privilege('authenticated', 'public.otr_account_deletion_request(boolean)', 'EXECUTE') AS app_rpc_enabled,
  has_function_privilege('anon', 'public.otr_account_deletion_request(boolean)', 'EXECUTE') AS anon_rpc_enabled,
  has_function_privilege('service_role', 'public.otr_account_deletion_request(boolean)', 'EXECUTE') AS service_rpc_enabled;
```

Commit only if the checks read true, true, false and false, and none of those
client roles has any table privilege on the receipt or admission table. Roll
back on any mismatch. Verify direct RPC and Backend denial using a second ordinary account before
qualifying the original. The rollback removes admission and revokes EXECUTE in
one transaction. Deleting the admission row waits for any in-flight caller
that holds the row lock. The grant revocation and admission removal take
effect together on commit. Roll back the transaction and stop if locking fails.

```sql
BEGIN;
SET LOCAL lock_timeout = '3s';
REVOKE EXECUTE ON FUNCTION public.otr_account_deletion_request(boolean)
  FROM PUBLIC, anon, authenticated, service_role;
DELETE FROM public.otr_account_deletion_rehearsal WHERE account_id = $1::uuid RETURNING account_id;
SELECT (SELECT count(*) FROM public.otr_account_deletion_rehearsal) = 0 AS admission_empty,
  has_function_privilege('authenticated', 'public.otr_account_deletion_request(boolean)', 'EXECUTE') AS app_rpc_enabled,
  has_function_privilege('anon', 'public.otr_account_deletion_request(boolean)', 'EXECUTE') AS anon_rpc_enabled,
  has_function_privilege('service_role', 'public.otr_account_deletion_request(boolean)', 'EXECUTE') AS service_rpc_enabled;
```

Commit only after DELETE returns the one expected UUID, the gate is empty and
all three EXECUTE checks read false. Roll back on any mismatch. After commit independently verify the effective grant is false, there is no
admission row, and the existing receipt is unchanged. Then stop or disable the
private candidate and verify denial through both interfaces. Preserve accepted
requests for fulfilment. Neither procedure undoes an irreversible deletion.
An uncertain submit is recovered by reading its existing receipt. No SQLite
migration, background sync command or QA1082 contract changes are required for
the request receipt.

The restricted rehearsal gate is not the distribution feature. Broader
activation requires the supported first-party methods and the shared-data
fulfilment cases to pass with the corresponding admission logic.

## Synthetic-only Shared DEV read-only preflight

Select a newly reserved disposable Account with no connection to Nelson,
reviewer logins, real data or the active iPad test session. Bind the exact
reviewed QA address and immutable Account UUID. Verify the account is a normal
registered profile with a confirmed email before requesting a baseline. Run
only metadata and existence reads inside a repeatable-read read-only
transaction with an 8-second statement timeout. Matching no Account or more
than the one expected identity stops the exercise.

1. Check that the pinned role is the approved restricted operator connection
   and that Auth, Storage, Consent and Core all point at the existing Shared DEV
   environment. Read `auth.users`, `auth.identities` and `auth.sessions`
   by the exact Account ID. Keep the output to provider type, booleans and
   counts. Never query or export token fields for this baseline.
2. Enumerate referencing columns through `pg_constraint` with
   `contype='f'` and `confrelid='auth.users'::regclass`. Join each
   `conkey`/ `confkey` position to `pg_attribute`. For each reference
   to `auth.users.id`, check `EXISTS` for the exact bound Account UUID.
   Record behavior and owning contract for each hit from `confdeltype`.
   A NO ACTION or RESTRICT hit has to be resolved by its owner before Auth
   removal. A SET NULL hit needs separate verification of associated content.
   Even CASCADE applies only to the matching database relationship.
3. Inventory dependencies without a direct Auth FK separately. Use
   `public.trips.created_by`, `public.trip_members.user_id`, existing
   person/claim and private ledger/account readers, both Storage ownership
   fields (`owner_id` and legacy `owner`), and OAuth state
   `mcp_oauth_state.grant_bindings.account_id` and its owning Consent
   projections. Check for pending Guest publication through the existing
   exact binding and receipt. Record only nonzero counts or booleans.
4. Begin with an account without any shared references. Read the projections
   again against the exact case ID after the owner-authorized rehearsal. Keep
   a separate Email OTP/Apple-linked and shared synthetic member follow-up for
   the restricted cleanup paths. Leave real Trip membership and shared
   accounting rules untouched.

The target catalog readback on 13 December 2026 from a read-only transaction
confirmed that the deletion intake is absent. `postgres` and
`supabase_auth_admin` have direct Auth-user delete privileges. The ordinary
`authenticated`, `service_role` SQL role and Core gateway do not. The
PostgreSQL catalog reported 42 RESTRICT and 19 NO ACTION public Auth-user
references, plus one NO ACTION Guest composite reference. Public also has
7 CASCADE and 13 SET NULL references. These counts show why a generic Auth
delete cannot be used as a full fulfilment method. Use the already authorized
hosted Auth admin surface for the final identity step only, after exact
account-owned cleanup. The database check did not enumerate real Accounts.

## Apple and device-only Guest paths

Apple TN3194 allows completing an existing account deletion where Apple access,
refresh token and authorization code are unavailable. Complete the developer-side
deletion, include Apple’s manual revocation instructions in the completion
email, and handle a confirmed Apple credential revocation. Manual revocation is
not a precondition to accepting or completing the request. This differs from
new Apple account creation, for which TN3194 calls for secure token lifecycle
handling.

The current native Apple adapter discards the authorization code; it records
the verified Trip.XO session but no stable Apple credential ID. Expo exposes
`addRevokeListener` and `getCredentialStateAsync(user)`; the event has no
account payload. There is no live App observer or account-to-Apple-subject
binding today. The normal auth-user identity endpoint could provide a
separately confirmed Apple subject, but the current wire projection does not
retain it. Do not treat the event alone, an unavailable lookup, or
NOT_FOUND as authorization to sign out or erase an Account. A scoped follow-up
must verify that the Apple subject belongs to the exact current, Apple-based
session, check the native credential status, and use the generation-fenced
account transition only on explicit REVOKED. Ordinary offline/cached access on
network errors remains valid. The current user-issued logout requires network
and is not a substitute for this confirmed security event.

A fresh device-only Guest explicitly has no cloud Account to delete. The
existing Guest Delete Trip operation only inserts an offline tombstone and
intentionally retains the underlying rows. It cannot satisfy deletion of all
Guest data. Full Guest deletion needs one owning, generation-fenced operation
that drains and closes the exact Guest SQLite workspace, removes its scoped
Capture drafts and managed external files, and records a recoverable launch
transition. If an adoption/publication is still unresolved, preserve its
recovery checkpoint and follow the verified target Account’s deletion flow
after reconciliation. Do not remove the whole app database, a shared account
workspace, or a pending publication to shortcut Guest erasure.

[Apple TN3194](https://developer.apple.com/documentation/technotes/tn3194-handling-account-deletions-and-revoking-tokens-for-sign-in-with-apple) ·
[Manual Apple sign-in revocation](https://support.apple.com/en-us/102571).

## Qualification and remaining external gates

The isolated test exercises request persistence, a resumed case, a synthetic
operator completion, normalized errors, and separate-account denial. The
actual Sydney port still needs its exact installation and synthetic device
run. Existing Apple accounts with no token can use the documented fallback after
the native observer and completion delivery are verified. New Apple account
token handling, real shared-content cleanup, the authenticated synthetic
rehearsal, and complete device-only Guest erasure remain open.
No live account has been changed by this candidate.

[Apple account deletion guidance](https://developer.apple.com/help/app-review/guideline-reference/5-1-1-account-deletion).

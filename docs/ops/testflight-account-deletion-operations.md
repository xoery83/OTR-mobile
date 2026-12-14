# TestFlight Beta account deletion operations

The request starts in Manage Account. The current Account verifies through
Email OTP sent only to the existing Auth-confirmed login address. The device
cannot enter a different address, sign into providers, or open a new account
from this flow. For a legacy Email-only identity, the Beta candidate uses the
existing confirmed address only when it matches the sole Email identity.
The request still requires a fresh same-account email OTP and the normal
first-party session. Apple and Google continue to require a verified provider
email for provider-only accounts. The user confirms and receives an opaque reference and due
date. Accounts without a matching verified Auth identity or a working inbox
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

The native Apple adapter still discards the authorization code. The client
observes the Apple revocation event and checks on foreground. For the
active Apple session it reads the Apple subject from the authenticated
Supabase user record, then checks that subject with the native credential API.
An explicit REVOKED result clears the matching local session and restores
the sign-in route through the existing account transition. Network errors,
unavailable identities and NOT_FOUND retain local access. The candidate
still needs Apple-signed device acceptance and the provider token lifecycle
for new Apple account creation remains separate.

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

## Shared expense history refresh

The approved erasure transaction owns the exact Trip and Person mapping.
When it redacts historical expense names, insert one Ledger change with
`entity_type = 'ACCOUNT_ERASURE'`, `revision = 1`, `is_tombstone = false` and
a fresh random `entity_id` per affected Trip in the same transaction.
Neither the Account UUID nor the intake receipt ID belongs in the feed.
Acquire `SHARE ROW EXCLUSIVE` on `public.ledger_changes` after the erasure data
updates and before allocating any erasure marker sequence. Verify beforehand
that the feed uses its existing identity sequence with CACHE 1, NO CYCLE and
no allocation outside normal feed insertion. PostgreSQL assigns sequences
before commit. The relation lock prevents a later insert from publishing a
higher cursor before the marker. Ordinary readers can continue. Use a short
lock timeout and abort the whole transaction on failure. Insert the markers
and commit without any further business-lock acquisition. An aborted attempt
must leave the pre-erasure state before retry. Retain the marker while an
older cursor can still resume. Do not publish feed markers before the
serialized erasure transaction is wired and verified.

Install the reader before enabling the erasure transaction. Confirm the exact
existing Ledger check constraint before applying
[the dormant SQL](../../backend/sql/accountDeletionLedgerBarrier.sql).
The change grants no privileges. Retain the compatible reader and the additive
constraint as long as any committed marker is still present. Disabling the
erasure writer stops new markers. Rolling back an uncommitted erasure rolls
back its marker and all of its participant redactions.

Typed Ledger participant edits use the Trip roster to recognize removed
Persons. They require the existing server snapshot for an already recorded
Person and the authoritative Trip name for a newly included removed Person.
An obsolete label fails validation before the owning Writer can change the
expense, financial group, valuation or receipt. The original request is
unchanged, completed operations use their existing replay path, and an existing
conflict can still keep the server data. Retained-evidence verification must
include any conflict resolution audit derived from the old intent. Resolve a
new validation failure through refreshed data and a user-confirmed edit.
Keep erasure closed until the owning transaction also covers concurrent
writes, legacy and settlement mutations, and access to old raw evidence.

QA1082's existing cursor recovery uses ordinary bootstrap. The clean SQLite
expense view takes the sanitized participant data without changing the amount
or split. Its canonical baseline still prefers the old same-revision snapshot,
and historical queued projections can contain the original name. Keep erasure
closed until old queued edits, canonical data, historical correction reads and
receipt access have safe behavior. A clean-cache refresh is not an erasure
proof. Preserve the existing financial revision, Participation v1 certificate
and original receipt contracts.

## Dormant shared member retirement

The isolated operator candidate uses the existing approved synthetic admission,
open deletion receipt and recorded Core revocation. It requires a terminal
LINKED Claim with a consumed directed invite, denies a delegated organizer and
refuses open links or provisional grants on that Trip. It binds one ordinary
member by Trip and Person ID, clears the old account association and personal
display fields, removes any exact legacy Account membership and preserves the
Person ID and Ledger relationships. The transaction records a private
non-authentication receipt and redacts current expense participant labels.
The operator runs this one action in a dedicated transaction, with a bounded
statement timeout, then commits immediately. The action checks deferred
constraints before acquiring the existing feed lock and publishing the marker.
Keep Auth erasure and intake verification in their own later transactions.
The candidate verifies both Core revision increments after the existing
membership triggers run.

The candidate is for qualification. It must not be executed on Hosted until
the exact trigger definitions and their rollback have been reviewed against the
target catalog and all outgoing write and historical read paths are ready.
This action cannot delete Auth, complete the case or handle an organizer's
ownership. Its receipt uses the same case reference to recover an uncertain
commit. Other cases or members must not use that receipt.

## Consumed directed Claim erasure

Run the terminal Claim procedure in a dedicated Read Committed transaction
after the Person retirement has committed. Keep parallel schema and deployment
changes paused from the catalog check through transaction completion. Use the admitted case, Trip, Person,
Claim request and original LINKED operation IDs. The candidate checks that
the grant is terminal, the single-use invitation is inactive and any targeted
link is already claimed without a delivery token. Unexpected related receipts,
origin bindings, grants and cascading foreign keys stop the case.

The subject's Claim request and LINKED receipt are removed along with the
matching directed target and consumed targeted link. The inaccessible invite
anchor remains spent, its token is replaced and its recipient email is
cleared. The organizer's existing issue receipt remains on the same anchor.
Keep the private key reservation while that anchor exists. The insert fence
preserves the Claim request and operation namespaces after raw deletion.
The operator retries with the same full tuple to verify a committed result.

Auth, Profile and Ledger identity detachment have their own verification and
execution steps. Keep this candidate dormant until target dependencies,
account detachment and rollback are verified. Recovery after a committed
erasure preserves the reservation and obtains the original terminal result.

## Restricted Ledger evidence reads

The operator passes the explicit approved inventory of completed historical
journal receipt IDs on this Trip and includes each affected payload separately.
An empty array asserts that the audited case has no payloads to restrict.
The retirement writes its erasure marker and holds atomically. A retry must
provide the same set. Each hold binds the original journal row and its
retirement marker without copying the body or modifying its digest. Multiple
cases can restrict the same receipt independently.

The ordinary original-operation reader returns 409 for a held receipt or its
held verified resolution. Direct resolution recovery checks its own receipt.
If a marked Trip cannot read the registry, recovery fails closed. The database
rejects deletion of a held receipt, private case record or erasure marker while
its hold exists. Any approved purge must preserve a non-replayable operation
identity before removing held evidence. Qualify that purge before applying
the minimum necessary retention period.

Install the hold-aware reader and registry before allowing a retirement.
The dormant Ledger replay SQL pins the exact owner, grants, search path and
bodies of the typed and legacy functions. It adds the hold lookup after the
existing idempotency comparison. Legacy creation, mutation, conflict
recording, conflict resolution replay, valuation and economic-date completion
return the same restricted-receipt conflict. The public conflict detail checks
original journal rows and linked v2 resolutions. For a held successful legacy
resolution or its copied update, the inventory must also hold every matching
original conflict and its replay copies. An unprovable association stops the
case. The ordinary sync metadata uses the existing chain digest and operation
identifiers.

Keep the original definitions for a definition-only rollback before any hold
exists. With held receipts, block stale readers and writers before rollback.
Qualify other accounting history, exports and mutation routes before enabling
Hosted retirement. Drain pre-change readers and writers before activating
this path.

## Preventing stale Ledger history from being copied

Install the compatible Backend error mapping before the Ledger history guard.
The guard applies to new Participant and Settlement label rows and the existing
Ledger journal, correction, audit and evidence payloads. It checks the private
retirement registry for the same Trip and Person. Regular removal does not
enter the registry. Retried operations keep their original identity and
existing receipt visibility.

Writers holding business locks use a nonblocking shared Trip lock. A busy
lock rejects the transaction before it can commit. The retirement acquires
the exclusive Trip lock before taking business locks and validates the supplied
receipt inventory again inside that transaction. A previously unlisted receipt,
or a matching copy outside the receipt hold mechanism, stops the operation.
Inventory must cover copies from other actors on the same Trip.

The typed Writer still verifies original historical evidence and request hashes.
It projects the anonymous label in new derived audit and observed-base copies.
Original journal payloads and historical evidence remain immutable. Qualify a
post-retirement typed edit and conflict resolution, along with the existing
Native and MCP write paths, before admitting a Hosted subject. A controlled
case with an existing correction containing an old label must stop at the
inventory check. An Expense that has both a restricted historical conflict
and a new open conflict still needs a compatible recovery projection before
general availability.

## Shared identity detachment

After the terminal Claim phase commits, run the detachment for the same
admitted case, Trip and Person. The database checks the original Core revoke
receipt and requires all former-actor journal rows on the approved hold
inventory. An unexpected denial, active Auth session or journal row outside
the verified Trip stops the transaction. Keep concurrent schema and
deployment changes paused during exact target qualification and execution.

The denial keeps the original UUID for existing authorization checks. A
generated reference keeps the original Profile cascade for ordinary denial
rows and removes only the checked subject's dependency. The Owner RLS keeps
its existing six columns. The two new internal columns are limited to
trusted backend roles. First-party callers already select named columns.

The approved journal rows lose only the deleted actor reference. Operation
IDs, hashes, original bodies and revision evidence remain under their holds.
The detached receipt ID inventory is private and binds rechecks to the exact
original case. Retry a missing response by invoking the same case after
independent readback. Retaining the minimum required evidence and retiring it
when eligible remain separate duties.

Before the permanent Auth removal, independently recheck the complete
identity and dependency graph, active sessions and Storage ownership. After
removal, read back the Auth user, identity, sessions, Profile and the preserved
Trip, denial, receipt digests, accounting history and owner/remaining-member
access before issuing the completion notice. After a committed Auth removal,
retain schema support for the detached denial and receipts during any runtime
rollback.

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

# Beta account deletion with manual fulfilment

This design applies before the first external TestFlight review. App Record
creation, distribution signing, build upload and internal testing can proceed
while this flow is implemented and qualified. No change to the Nelson QA devices
or Shared DEV follows from this document.

## Request and status

1. Put **Delete account** in Manage Account. Explain what gets deleted, what
   legitimately retained records are used for, and the expected completion
   date before confirmation. Use a proposed seven-calendar-day beta target,
   subject to confirmation of operator coverage and applicable deadlines.
2. Require fresh verification through an existing sign-in method tied to the
   same immutable Account ID. Require an explicit final confirmation. Submit
   through the normal authenticated Backend. Verify subject and freshness on
   the server. A cached offline session alone cannot authorize the request.
3. Store a private server-side request with an opaque ID, Account ID, status,
   due date, and audit timestamps. Reuse the same open request on retries or
   attempts from a second device. Show the confirmed request reference, due
   date and status in the app. Report success only after server confirmation.
   Keep the completion destination restricted to the deletion workflow. Use
   a verified channel the requester can receive without access to the deleted
   account. Delete it after fulfilment and the needed delivery retry window.
4. Keep any automatically created guest account and its data in scope. Test
   whether a guest is device-local or has a server identity. Use an explicit
   local deletion flow for a device-only guest. If a guest has been published
   or adopted, use the corresponding server-side request, preserving the
   original Account/Guest binding until the appropriate deletion is verified.

## Administrator fulfilment

Use the current restricted Backend and administration workflow. Track one
request through received, processing and completed, with a recoverable
exception state. Give users a status update if processing exceeds the date
shown. The administrator works against the exact Account ID, checks the data
and ownership inventory before irreversible work, and records each outcome.

- Close access first. Invalidate account sessions and app access, revoke MCP
  grants, token families and Consent for the account, and invalidate outgoing
  links controlled solely by it where necessary. Verify old credentials and
  queued writes cannot restore deleted data. Use Apple's token revocation API
  for Sign in with Apple. Confirm how the existing sign-in path can furnish
  an Apple token for this operation. Do not treat a local logout, provider
  logout, or ordinary Supabase session revocation as completion.
- Remove identity, contact information, personal/private content and
  associated shared content. Preserve other users' records, valid financial
  calculations and required references by applying the existing authorised
  ownership or retention treatment to each record. Remove personal fields and
  authored attachments wherever they have no confirmed basis for retention.
  A shared Trip is not a blanket reason to retain the deleted user's personal
  content. Keep documented, access-restricted exceptions only when required.
- Resolve a sole-owner Trip using existing supported actions where possible.
  Do not automatically reassign ownership or delete other members' data. Flag
  unresolved ownership for timely manual resolution and give the requester
  an update. Resume the same request after an interruption. Record the final
  result without restoring revoked access.
- Independently verify the account and associated personal data are deleted
  from the owning systems, storage access and original credentials fail, and
  other travellers' authorized records are consistent. Keep only the minimum
  restricted audit required to substantiate fulfilment. Send confirmation and
  describe any lawful retention. Establish the documented backup-expiry and
  restore procedure so recovery cannot silently resurrect deleted access.

## Beta verification

Exercise the actual entry and fulfilment with synthetic accounts and trips.
Cover fresh confirmation, duplicate submission, wrong-account scope, delay
and completion notification, private and shared content, owner and member
cases, Sign in with Apple revocation, stale Native and MCP credentials and
queued sync after the account is deleted. Ensure a device returning online
does not keep access to the deleted account or republish its cached data.
Prove an administrator can actually finish deletion before declaring external
review readiness. Full automated fulfilment is a later release improvement.

[Apple App Review account deletion guidance](https://developer.apple.com/help/app-review/guideline-reference/5-1-1-account-deletion).

## Prepared intake and qualification

The dormant SQL intake prototype stores one active request per Account with an opaque receipt and a stable due
date. It derives the Account from Auth and checks the same active first-party
session in the Auth database. Freshness uses the server session creation time
so a token refresh does not renew the five-minute issuance window. A repeat
returns the existing receipt. No execution grant is shipped, and the candidate
does not revoke or delete accounts.

Local synthetic PostgreSQL verified the private receipt, repeat readback and
denial of stale, mismatched, anonymous, OAuth-client and revoked sessions.
This covers the intake persistence contract only. Before enabling the feature,
wire the Manage Account confirmation and normal Backend, check fresh sign-in
and status on the device, confirm the proposed due date is operationally
supportable, and exercise administrative fulfilment including Sign in with
Apple revocation and handling shared Trip history.

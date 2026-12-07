# Shared DEV Auth test Identity maintenance

This procedure is for one explicitly authorized test Identity in Sydney Shared DEV.
The approval identifies the full Account ID, Provider, exact Identity, fallback
method and session treatment. The hosted project's Manual Linking stays disabled.
An approved operator uses the protected linked database channel.

1. Take a fresh read-only preimage of the exact Account, matching Identity,
   verified fallback, provider metadata, session and refresh-token sets,
   affected business relationships, and foreign-Account identity index. Check
   the current GoTrue schema, role grants and RLS behavior. Abort on an unexpected
   provider, occupied address, pending verification, state drift or missing fallback.
2. Store the original Identity row and relevant metadata in protected recovery
   custody. Seal the approved Account and Identity with the preimage fingerprint,
   operation ID and a one-attempt record. Sensitive recovery material stays out of
   the public QA receipt.
3. In one bounded transaction, lock the Account and its Identity rows and
   recheck the sealed preimage. Remove exactly the approved Identity and update
   Provider Metadata to match the verified retained method. In the qualified
   Google-to-Email shape the existing canonical email remains verified.
   Check invariants and append a database-operator audit receipt in the same
   transaction. Preserve all sessions unless separately authorized.
4. Recover an uncertain result by the original operation ID and independent
   readback. Compare Account ID, retained Identity, provider metadata, session
   sets, business rows and other identities. The normal-host Email OTP
   readback must use a registered fixture with registration disabled.
   Check the authenticated public Manual Linking capability with a read-only
   request. Provider sign-in is a separate, Owner-led acceptance step.
5. Roll back before commit on any failure. After commit a separately authorized
   compensation requires the original row, unchanged fallback and an unclaimed
   Provider subject. Refuse compensation if the subject has been reassigned.
6. Update Nelson's existing account and provider cases with masked fixture IDs,
   the original receipt and the independent readback. A provider's verified
   email may trigger automatic linking on a later login. Check current email
   matches before using a released test identity for first registration.

Hosted Auth does not expose this as an official standalone administrator unlink
API. Qualification is tied to the reviewed hosted schema and exact approved
fixture. The procedure retains existing sessions and does not use the project's
Manual Linking switch. Direct maintenance has no GoTrue unlink email notification.

## QA981 maintenance record

On 7 December 2026, one transaction removed the approved Google Identity
ending in `0db1a48c` from the Account ending in `077368c1`. Independent
readback matched the original Account and Email Identity, all 58 prior
Sessions and refresh-token sets, the scoped Trip, Membership, Ledger, Document
and Profile data, and 39 other Accounts and 37 other Identities. Ordinary Email
OTP delivered and authenticated the original Account. Auth's public capability
probe returned HTTP 404 `manual_linking_disabled`. The Owner's Google re-login
is pending and did not create another Account in this run.

[QA981 audit and verification receipt](SHARED_DEV_AUTH_IDENTITY_MAINTENANCE_QA981.json)

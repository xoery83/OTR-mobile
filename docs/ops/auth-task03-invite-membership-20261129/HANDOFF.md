# Auth Task03 — Invitation, Membership and Revocation

Local implementation and scoped independent review PASS. Complete R07/R08 remains
PARTIAL; normal Native/Hosted A→B→revoke is NOT_RUN in this task. Beta/TestFlight NO GO.
No Hosted, SQL, Provider, Session, formal invite/revoke, Main merge or push occurred.

## Baseline and product authority

Same Auth branch/worktree, parent `b760596b9`, based on Main `9d2751dda`.
Fetched and compared Main `5537b4432f27f1c24fab7a20b19c82a634972e4d`:
relevant Claim, attempt, Core-cache and access-loss sources have no intervening
change. This does not assert compatibility with future Main drift.

Read original product authority (not Agent summaries):

- `docs/people/design-v1-20261024/originals/OTR_People_Identity_Permissions_Product_Delta_20261024.docx`
  SHA256 `ccb0ecf4bf60accb628225f14117fd3a3e541b180c5a116e824888b5ada03fb8`.
- Same directory `OTR_People_Profile_Invitations_UI_Blueprint_20261024.docx`
  SHA256 `afe6bffed7397778a454c7cf4d8f1b6a979b1ee0ea389a06f5f772f958afff4d`.
- `docs/auth/design-v1-20261018/02_INVITES.md` (AUTH06).
- Owner 2026-11-14 resolution overrides the old ordinary-removal exclusion only
  for Original Owner removal of a connected non-Owner. Organizer/Traveler and
  Owner self-removal remain forbidden. No Person/history/Item deletion.
- `docs/ops/core-member-revoke-20261104/CONTRACT.md` and current normal transport.

Four choices, explicit identity linking and consent remain. An Organizer decision
that changes the requested Person requires claimant consent: that is an approved
identity safeguard, not a duplicate confirmation to delete. Name/Email/AKA matching
never creates authorization. Trip membership does not grant private Item rights.

## Actual fixes and reused functionality

1. **Claim receipt readback repair.** A claimant's original
   `CONSENT_TO_RESOLUTION` command establishes the own-Person readback requirement
   even when the subsequent history Reader is unavailable. Previously another
   connected Person plus an unrelated own Person could clear the LINKED original
   and lose retry responsibility. Keep the original receipt until current scoped
   People prove that exact target is the current Actor. A read retry, not another
   Claim, completes recovery.
2. **Original Member Removal recovery.** Reuse the precise removal additions from
   historical `c86dc7601` in `memberClaimAttemptRepository`, adapting to Main's
   current rejection provenance fields. Existing secure Account/Trip slot accepts
   its historical private v4 removal record; this is not a new server version,
   queue, table or state machine. Persist original before POST; keep it on response
   loss or local save failure. Recovery uses GET of the original Operation, never
   re-POSTs. Absent receipt retains UNKNOWN. Verified receipt is archived before
   clearing active state; competing intents and resolved Operation replay fail.
   Optional removal transport remains absent/closed by default.
3. **Idempotent local access-loss apply.** Inside the existing Account gate and
   SQLite transaction, an already-revoked Account/Trip with an equal or newer
   accessRevision requires no repeat fence, generation increment or queue write.
   First or higher-version denial preserves normal withholding and queue block.
   Existing two-argument API and self-authenticated ACCESS_LOSS transport remain.

Current Main already has Confirm/Choose Another/Create New/Reject command paths,
pending invite expiry/claimed/revoked presentation, normal original receipt routes
and own-Account ACCESS_LOSS. Do not rebuild them. Tests cover those existing paths;
local results do not establish real server/Native execution.

## Simplification

- Reuse one attempt slot and normal Core command/receipt transport. Do not restore
  old `0c97817d4` Member Removal Context Reader/controller merely to reuse recovery.
  That Reader is absent from current Main, and is not introduced here.
- Eliminate repeat denial cache writes/generation churn. No extra polling or
  Membership Reader, new service, grant/regrant mechanism or database version.
- Current cache installation rejects an epoch change and revoked scope refresh;
  no reachable normal regrant path was demonstrated. Do not add a hypothetical
  epoch baseline/expectedReference interface. Epoch UUIDs cannot be ordered.
- Keep authenticated scope, explicit choice/consent, Owner authority, receipt
  integrity, current own-Person proof, Account generation, accessRevision CAS and
  original-operation recovery. These prevent wrong-account links and data leakage.

## Validation — actual evidence scope

- Claim controller **20 PASS**, including a RED→GREEN receipt retention case.
- Actual isolated SQLite Core repository **117 PASS**. New RED showed generation
  2→4 on repeated/older denial; GREEN leaves scope/queue unchanged, still refuses
  reads, accepts higher denial and leaves another Trip unaffected. Existing cold
  database reopen, delayed collection and Account-generation fences pass.
- Reused removal-attempt tests **5 PASS**, plus **2 new PASS**: actual temporary
  file checkpoint and repository reconstruction (not a separate OS process),
  original recovery/archive without second POST; wrong Trip, Owner self-target,
  and B inability to read/recover A's retained original.
- Affected attempt, removal transport, self access-loss and incoming Claim
  controller: **39 additional PASS**. Total **183 distinct tests / 7 files** across
  focused runs; no requirement to rerun unchanged historical PG/OTP/Adoption.
- Full TypeScript, scoped ESLint and `git diff --check` PASS.
- Independent review: original three suites **142 PASS**, then final removal
  increment **7 PASS** with final test pin; Core Owner separately read the exact
  Core pair and returned NO_BLOCKER (not an independent test rerun).

Removal authority responses are synthetic normal-shaped receipts in these tests;
SQLite and disk writes are real local fixtures. No new PG role/authority proof,
real member mutation, real B read, Native cold restore or Hosted PASS is claimed.

## Native minimal integration and remaining interfaces

Use existing normal `createNativeDirectedInvitePorts` and Claim containers. The
Claim fix is consumed through the same controller; no UI/nav/registry patch.
For Member Removal, inject normal `createMemberRemovalTransport(account, hash)`
only at the approved composition into the optional sixth factory argument:
`createMemberClaimAttemptRepository(storage, account, undefined, undefined,
undefined, removal)`. On cold restart call `readRemoval` then `recoverRemoval`.
An UNKNOWN,404 or timeout must never call execute again. Clear only the exact
receipt-backed original after required Owner readback; never use A's receipt to
invalidate B. B consumes its own normal ACCESS_LOSS and existing cache revoke.
No new removal UI is mounted by this candidate.

Core confirmed no new removal command/access-loss port is required. However, Main
has no single Owner/target context Reader. A normal authorized Collection manifest
provides epoch/revision/accessRevision, Person bindings hold linked Accounts, and
roster provides role projection. Existing public People connections expose only
connected/isCurrentActor, not arbitrary Account IDs. Native must use a qualified
owning consumer of those sources or keep new Submit closed; canManageShared,
roster strings alone, name matching and ledger mapping are insufficient. Do not
restore the old context route or expose target Account information in UI by guess.

Formal DEV acceptance still requires the actual deployed capability/SQL/reader
fingerprints, current A/B authenticated execution eligibility and effective bounded
close/restore qualification from Hosted Ops. Historical finite windows are not
standing authority. Only then perform real A Invite→B incoming→choice/consent→same
Operation receipt→B Person/Member/Shared P1 read→cold restore→Owner removal→B
self access-loss/cache withholding, with private Item/cross-Trip negatives. Preserve
all unrelated original UNKNOWNs. No new protected change is requested by this local
candidate; any actual runtime gap must be qualified separately.

Guest Task02 remains accepted/PARTIAL, untouched. This task ends at concentrated
handoff; no invitation or revoke is dispatched to compensate for missing runtime.

# TestFlight 1083 internal device acceptance

Build: Trip.XO App Store Connect 6846635054, version 0.1.0 (1083),
`art.xoery.otr`, Sydney Shared DEV, Trip.XO Internal.

Both connected physical devices reported QA1082 at the baseline. The Owner
reserved the iPhone 16 Pro for Nelson and designated the iPad Air for TestFlight
1083. Update the iPad in place only. Stop if Apple requires uninstalling the
existing App. Keep its local data and existing Accounts, and use a separate
synthetic Account and Trip for verification. Record a clean installation on
an unused spare device separately, as an in-place iPad update does not cover it.

The actual signed builds have matching application identifier, Team ID, Apple
sign-in entitlement, and effective default Keychain access group. The migration
runner and source migration list match. These checks support an in-place
preflight. The iPad's launch, Account restoration and offline state still
need actual readback on 1083.

The v91 migration-compatibility regression initially still expected v84 and
omitted the nullable dispatch timestamp introduced in v90. Corrected the test
expectations against the shipped migrations. All five fresh/legacy fixture
paths now pass, including queued operation preservation, original metadata
readback, foreign-key checks and cold reopen. The test correction does not
change the installed or uploaded build.

## Actual installation evidence

App Store Connect finished processing 1083. Trip.XO Internal displayed one
assigned build. The Owner completed the manual Apple invitation and iPad
TestFlight install after the browser's automatic approval review blocked
automated tester selection. CoreDevice independently read 0.1.0 (1083) and
the executable of that exact installed bundle running on the iPad. The
Owner confirmed the original Account and Nelson Tour remained visible.
The travel iPhone independently remained 0.1.0 (1082). App signing identifies
the same Team and application, and the migration files match the exact QA1082
source marker 08a0bd59d. Fresh-install and synthetic business UI tests are
separate from this in-place result.

Ten targeted source test files passed 152 tests across SQLite compatibility,
login, general invitations, sync and Ledger. No server deployment or real
Nelson data write was performed.

## Build coverage found on the installed iPad

On TestFlight 1083, the synthetic Account passed Email OTP. Device Hub
created a synthetic Trip and a placeholder Person, then generated an ordinary
Trip invitation link without sharing it. The named Person action showed the
legacy recipient picker. This verifies the spot check on 1083 and leaves the
named link, second-account claim, cross-account sync and Expense split open.

Build 1083 used Main f1d6b6d05 plus the distribution settings. The later
invitation, widget, DayFeed, FX and Immersive work was in the QA workspace,
outside that archive's source. The follow-up candidate integrates that Native
source and centers the sign-in email field while preserving long-address wrap.
TypeScript, UI Guard and 110 targeted tests passed. Local 0.1.0 (1084)
archive and IPA export passed. Independent readback verified the Apple
Distribution signature, App Store Profile, app identity, Sydney API and the
targeted-invitation code in the bundle. IPA SHA-256 is
`02c735a6057357bdf8e7f69e4856397cda0f4f9c42420ef99e9a0b87637dbb90`.
That IPA is a local prototype from a modified worktree based on Main
`f1d6b6d05226556339ebbb81635bdfc0a26d6aa9`. The SHA identifies the base,
while the IPA digest identifies the prototype. It was never uploaded. Release
1084 is reserved for a verified archive from the resulting Main commit. The
on-device email layout and business acceptance remain open.

## Run the exact uploaded build

| Check | Action | Required evidence |
| --- | --- | --- |
| Installation and launch | Update the approved iPad in place through TestFlight. Use an unused spare device for a separate clean install when available. | TestFlight build and version readback, original iPad session and local data restore. Track fresh installation separately. |
| Login and recovery | Exercise Apple, Google and Email OTP with distinct test identities. Use the native sign-in screens, then relaunch. | Correct immutable Account ID, restored session and no account mix-up. |
| General invitation | Create a synthetic Trip. The recipient applies by general invitation and joins through the existing approval flow. | Separate accounts, real invite and server-confirmed membership. |
| Named member invitation | Use a second target slot with a preassigned participation and expense relationship. Follow a dedicated link as the recipient. | Exact existing slot becomes bound, no duplicate, original relations preserved. Record absence of the named-link path as a build gap if 1083 lacks QA1082’s integration. |
| Sync and expense split | Use a two-person expense in the synthetic Trip. Read both shares and the original receipt independently on the second identity. | Exact amount and currency, matching allocation and receipt, native foreground readback. |
| Isolation and offline recovery | Verify a separate uninvited test account cannot access the Trip. Use a synthetic offline edit and reconnect in the owner account. | Denied account remains isolated, queued write recovers once, durable local data reopens. |

Use the App's existing identity and server pathways. Keep QA inbox credentials
and reviewer credentials separate. Do not pass OTPs, receipts containing
sensitive information or enrollment credentials through chat or source control.
Mark only exact TestFlight device steps as passed.

## Reviewer account handoff

The existing Resend QA receiver reads a team-wide inbox. A reviewer-specific
alias on that inbox grants no independent access and must not be supplied as
reviewer credentials. Enable a dedicated restricted mailbox that the reviewer
can use independently, verify normal OTP login from a fresh installed build,
then provision only synthetic trips for that account. Store the inbox access and
review credentials only in approved custody and protected App Store Connect
review fields. No review account is ready until this path works end to end.

[Apple internal testing](https://developer.apple.com/help/app-store-connect/test-a-beta-version/add-internal-testers/).

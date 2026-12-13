# Trip.XO TestFlight external beta preparation

The first external beta candidate uses the Sydney Shared DEV App API and Hosted
Auth. Keep the official iOS app identity, the existing QA1082 installations,
and the current Sydney deployment. This candidate does not establish the
environment for a later App Store release.

## Delivery status on 13 December 2026 NZDT

- App Store Connect App Record **Trip.XO** holds Apple app ID `6846635054`,
  Bundle ID `art.xoery.otr`, SKU `TRIPXO-IOS-001`, and uses the existing
  Team `3K49Z2Q5X7`. The free-app agreement was active. The paid-app prompt
  is outside the free beta.
- Xcode archived version `0.1.0` build `1083` and exported an App Store IPA.
  Independent code-signature and profile readback confirmed Apple
  Distribution, the intended Team and app identifier, TestFlight enabled,
  `get-task-allow=false`, and no registered-device restriction. The local
  verified export had SHA-256
  `0764cbc22d27b114b393ca791d2dc3489198a9d330a34fe70a0c7bda915e8343`.
- Xcode confirmed the sanctioned App Store Connect upload from the same
  archive. On an independent browser readback, build 1083 appeared under
  uploads with status Processing. Xcode warned about missing dSYMs for
  bundled third-party frameworks; those warnings did not prevent upload.
- The internal group **Trip.XO Internal** was created and independently read
  back. After processing completed, the group showed one assigned build,
  matching the app’s sole 1083 build. The Owner will perform the manual tester
  selection after browser auto-review blocked the invitation. No external
  review was submitted.
- The public Expo config, TypeScript, UI Guard and sign-in/logout source
  regressions passed. Device-specific TestFlight sign-in and trip tests
  use the Owner-designated iPad. The iPhone remains QA1082 for Nelson.

## TestFlight release sequence

1. Reconcile accepted QA changes against the release source, including any
   dependencies already running in Shared DEV. Integrate those changes into
   Main through independent review and CI. Build from the exact clean Main
   commit. A dirty-worktree archive may be used for local checks only.
2. Reserve the next unused App Store Connect build number. Use the current
   Release signing and Shared DEV profile. Keep the actual Main SHA, build
   number, IPA SHA-256, user-visible changes, relevant CI and signing evidence,
   and the Shared DEV compatibility check in the release record.
3. Upload the verified archive, wait for processing and assign that exact
   build to Trip.XO Internal. Record assignment and the installed version.
   Update the iPad in place and verify cold launch, account and data retention,
   and the changed paths. Use synthetic accounts and Trips for writes. Keep
   the travel iPhone on QA1082 and verify Shared DEV changes against its
   contracts before rollout.
4. Choose an internally accepted build for the first external review after
   the in-app deletion request and manual fulfilment, reviewer access, and
   materials are verified. The Owner submits the first external review.
   Internal updates continue on newer build numbers while Apple reviews the
   pinned build. An ordinary fix does not withdraw that build. No App Store
   release is part of this flow.

## Signing and repeatable local build

1. Use a clean release checkout of the approved commit. Record the SHA, Team
   `3K49Z2Q5X7`, Bundle ID `art.xoery.otr`, marketing version, and a unique build
   number confirmed against processed and in-flight App Store Connect uploads.
   QA1082's installed version and App Store Connect's allocated version are
   separate inputs. Use the existing shared external build storage.
2. Apply [build.env.example](build.env.example) as exported environment variables.
   Supply the existing Shared DEV publishable key using the existing local
   build environment. Verify the Native and Metro bundle use the expected
   Shared DEV endpoints. Leave the private ChatGPT plugin URL, isolated MCP QA
   marker, and internal-only dev tools unset. Inspect the public Expo config
   before native generation. Keep the generated iOS project and its build
   settings in the release checkout.
3. On the correct Apple team, identify a valid Apple Distribution certificate
   with its private key or the existing authorized signing mechanism and an
   App Store Connect provisioning profile for the explicit App ID. If none can
   be reused, verify team certificate capacity and existing consumers before
   the Owner authorizes a separate certificate and profile. Creating a separate
   identity and profile preserves existing QA signing when the existing
   certificates, profiles, and project settings are retained. If the team is
   at its certificate quota, locate a reusable identity instead of revoking
   an existing certificate. Store new private material only in the approved
   signing Keychain/secret custody.
4. Generate the iOS project using the existing Expo prebuild method, then
   archive its Release scheme through
   `otr-build-storage xcodebuild JOB ... -configuration Release ... archive`.
   Export `OTR_BUILD_SOURCE_SHA=$(git rev-parse HEAD)` and read back the same
   `OTRBuildCommit` from the archive and the IPA. Supply release-only signing
   and version settings to this build. In a private
   working copy of [ExportOptions.plist](ExportOptions.plist), replace the
   placeholder with the installed App Store profile UUID. Use
   `otr-build-storage xcodebuild JOB -exportArchive -exportOptionsPlist PLIST`.
   The wrapper manages archive and export paths.
   This export is local. Use the same validated archive with Xcode Organizer's
   App Store Connect upload path. The TestFlight Internal Only upload option
   cannot be promoted to external testing.
5. Inspect the exact signed export for its Team, Bundle ID, version and build,
   `get-task-allow` off, Apple sign-in capability, Shared DEV associated domain,
   expected Google reversed client URL scheme, and actual encryption declaration.
   Check the export's privacy manifests and SDK declarations. Keep the archive,
   dSYMs and SHA-256 digest alongside the promotion record. Run Organizer
   validation, upload, and confirm that the exact build has processed before
   assigning it to Trip.XO Internal. Use the dedicated iPad to validate the
   exact build and use an independent synthetic identity for cross-account
   tests. The travel iPhone remains on QA1082. Use a private email-only external group and
   manual notification for the first rollout after the Owner submits and Apple
   approves review. Record the build, group, verification results and decision
   in the existing release record. Remove an affected build from the group or
   expire it if necessary, then verify the replacement through the same lane.
   Remove backend test access separately when needed, using the existing
   account or Trip permissions.

## First-pass compatibility and data verification

| Area | Acceptance on the TestFlight build |
| --- | --- |
| Apple | First sign-in and relaunch with the unchanged explicit App ID and signed Apple entitlement. Check Hide My Email and that an existing test account returns to its immutable Account ID. |
| Google | Verify the registered iOS client, its reversed callback scheme and the existing web audience/nonce exchange. Confirm the consent policy allows the selected testers. Check first sign-in and relaunch. |
| Email OTP | Verify delivery to a tester-accessible mailbox, single-use verification, return to the intended Account and cold launch. Use a supported delivery path for Apple Review. |
| Collaboration | Two synthetic Accounts and a dedicated synthetic Trip. Verify create, general invitation and targeted invitation on separate slots, sync across devices, expense split and readback after relaunch. |
| Isolation | Before invitation, the second account must have no access to the synthetic Trip or attachments. After joining, confirm only the expected role and data become visible. Confirm that a third synthetic Account cannot list, read or modify the Trip or its files. Check that app configuration contains public client credentials only. |
| External review access | Confirm the privacy link and run reviewer sign-in from a fresh install with an independently accessible synthetic OTP mailbox. Verify the in-app account deletion request and manual fulfilment before external review. Upload and internal testing can proceed independently. |

Existing QA provides Development-signed device evidence for Apple, Google and
Email OTP and narrowly scoped Shared DEV collaboration evidence. A public health
response or a valid provisioning profile does not establish external access
isolation. The first TestFlight group uses synthetic accounts and trips. All
trip access continues through the existing account, invitation and Trip ACL/RLS
checks. A TestFlight invitation grants access to the build, so business access
must still be qualified independently. Keep real Nelson data out of tester
accounts, screenshots and reviewer fixtures.

## Owner operations

- Sign in and complete any Apple MFA. The Account Holder accepts only agreements
  shown as pending. Confirm the app record's exact Bundle ID. If the correct
  team has no record, confirm the name, primary locale and SKU before creation.
- Authorize a separate Distribution signing identity and App Store profile only
  if the existing team signing assets cannot be reused and capacity is available.
- Confirm the feedback and review contacts, privacy policy operator/URL, and
  review-account access. Supply any credentials only in the protected release
  workflow. After internal verification, perform the first **Submit for Review**
  under TestFlight. Use individual email invitations for friends after approval.

Apple references: [App Store profile](https://developer.apple.com/help/account/provisioning-profiles/create-an-app-store-provisioning-profile/),
[upload builds](https://developer.apple.com/help/app-store-connect/manage-builds/upload-builds/),
[external testers](https://developer.apple.com/help/app-store-connect/test-a-beta-version/invite-external-testers/),
[account deletion](https://developer.apple.com/support/offering-account-deletion-in-your-app/).

## First external build qualification

The TestFlight-specific build flag requires the exact Shared DEV API and Auth
origins and the existing Team and Bundle ID. The flag keeps the Settings debug
switch, the UI fixture content and the private ChatGPT distribution URL out of
the external configuration. The generated iOS project has Sign in with Apple,
the Shared DEV associated domain, and the registered Google callback scheme.
A source/entitlement check is preparation evidence only.

Check release source lineage before uploading. The QA1082 targeted invitation
enhancements were running from an integration checkout. The branch started from
Main `f1d6b6d05226556339ebbb81635bdfc0a26d6aa9`; the Main-based candidate must
integrate and qualify the QA1082 targeted-link path before it can claim that
specific test coverage. Do not use the QA installation as a substitute for a
TestFlight build readback.

Account-management review found device account removal and sign-out. The
Owner approved continuing signing, upload and internal testing independently
of the [manual beta account deletion flow](account-deletion-beta.md). Before
external review, qualify the in-app request, identity verification, server-side
record, promised timeframe, actual deletion, revocations and completion
notice. Automated fulfilment is later work.

The Owner confirmed the operator, privacy and feedback email, and review
contact. The existing XOERY Wix site serves the bilingual policy at
https://www.xoery.art/privacy/. A Wix single-path redirect points to the
public policy PDF on the site’s existing media storage. An anonymous HTTPS
readback returned 200 and exactly matched SHA-256
`33c28eb9fd5d497e990f54ed10e80eac71acf681ef98f41a56ecb0958cadcbab`.
Use the verified trailing-slash URL in Native and App Store Connect.
Independent reviewer OTP mailbox access remains open.

### Build evidence

TypeScript, UI Guard and 40 targeted Apple, Google, Email OTP and logout
assertions passed. The unsigned Release compile succeeded on the common
external build volume. The compiled payload reported Bundle ID
`art.xoery.otr`, marketing version `0.1.0`, both Shared DEV origins, and
15 bundled privacy manifests. Its Info.plist still held the inherited build
number 19. The corrected configuration requires an explicit
`OTR_TESTFLIGHT_BUILD_NUMBER`. Expo config and the regenerated native plist
both show 1083 for the local preflight. Retry the full compile and verify the
new payload number after the build storage check permits a repeat. The check
currently reports `LIMIT_REPEAT` below 60 GiB available internally. Number
1083 is provisional until checked against App Store Connect's build history.

After the Owner-authorized simulator and temporary cache cleanup, the build
gate reopened. A Release archive completed for version 0.1.0, build 1083, SDK
iphoneos27.2. The exact archive readback verified the Bundle ID and 15 privacy
manifests. This archive was unsigned. The policy's verified URL was then
applied to the next signed archive attempt.

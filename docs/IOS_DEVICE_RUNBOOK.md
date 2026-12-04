# iOS Physical Device Runbook

## Purpose

Run the OTR Mobile Expo development build on a paired physical iPhone. A Simulator runtime is useful for simulator testing, but it is not required for physical-device development.

## Verified Setup

As of 2026-10-01, the owner's iPhone 16 Pro runs iOS 27.0.1 and the selected
Xcode is 27.0 (27A266a). `app.json` enables official Expo Scene support via
`expo-build-properties`; retain this setting when prebuilding. Expo >=57.0.23
and build-properties >=57.0.20 are required. A plain rebuild of the old
AppDelegate lifecycle crashes on iOS 27. See ADR 0058.

- Full Xcode is selected at `/Applications/Xcode.app/Contents/Developer`.
- Xcode first-launch tasks have completed.
- The target uses automatic signing with the `com.xoery.otrmobile` bundle identifier and Apple team `U9D5C58Z94`.
- The physical iPhone is paired, unlocked, connected, and has Developer Mode enabled.
- CocoaPods is available.
- Xcode's required iOS Platform Support component is installed. If Xcode marks a physical device ineligible with `iOS <version> is not installed`, install the Platform Support entry from Xcode > Settings > Components before troubleshooting Expo.

## Run On A Physical iPhone

From the canonical project root:

```text
npx expo run:ios --device
```

For multiple connected devices, select the intended device when Expo prompts. The command performs the native dependency install when needed, builds the development client, installs it, and starts or connects to Metro.

The Debug build expects Metro after a cold start. For a physical offline cold-start validation, install a Release build with an embedded JavaScript bundle:

```text
npx expo run:ios --configuration Release --device
```

Installing Debug or Release over the same bundle identifier preserves the app container and SQLite database. Do not uninstall the app between persistence checks.

## Verifying a shared QA build

- Build the reviewed candidate from the exact verified Main commit using the shared build-storage entry point. Record the source commit, build number, signed bundle identifier, and any QA-only profile or transport configuration. Confirmed product assets and changes ship from Main, including assets consumed by Expo prebuild.
- Before installation, compare the candidate against the accepted changes covered by that build. Check the generated config when the change affects a native resource. Record the embedded source commit and the embedded bundle digest with the installer.
- After an in-place update, read the installed bundle identifier and build number back from each intended device. Open the normal UI for the changed flows and record the device and outcome. Keep installation, UI acceptance and Shared DEV acceptance distinct in the current-state handoff.

## Metro And Network Notes

- Keep the iPhone connected by USB for the most reliable first deployment and Metro connection.
- The current iPhone tethering setup supports the local development connection, including the OTR React Native shell.
- macOS classifies tethering as expensive and constrained. Do not rely on it for large Xcode Component downloads.
- If Metro cannot connect after a network change, restart Metro once and reconnect the device; do not delete Xcode, Expo, or CoreSimulator caches as a first response.
- A Debug build that is force-closed and reopened without Metro can report `No script URL provided`. This is expected for the development client and does not prove that offline data failed. Use the embedded-bundle Release workflow above for that scenario.

## Regeneration-Safe Native Setting

`ENABLE_USER_SCRIPT_SANDBOXING=NO` is required by the current iOS build. It is declared through `plugins/withUserScriptSandboxing.js` in `app.json`, so `npx expo prebuild` reapplies it to every Xcode build configuration. Do not rely only on a manual edit to `ios/OTRMobile.xcodeproj/project.pbxproj`.

The Apple team id is also declared in `app.json` so regenerating the ignored native project does not depend on reselecting the signing team by hand.

## Expected Foundation Behavior

- App launch renders the local shell without requiring an online auth check.
- SQLite migration initialization runs on launch.
- SecureStore supplies any local auth session; an existing session maps to `AUTHENTICATED_OFFLINE` until background refresh succeeds.
- Pending sync operations remain durable across app restart and are rehydrated by the sync repository.

## Foundation Diagnostics

Development builds expose `otrmobile://foundation`. Open that URL from Safari on the device. The diagnostics screen reports SQLite initialization, schema version, local auth state, network reachability, total pending sync count, and pending Itinerary create count. It is not included as a product feature or production workflow.

## Repeatable Checks

```text
npm run typecheck
npm run lint
npm run format
npm run test
npx expo-doctor
xcodebuild -showdestinations -project ios/OTRMobile.xcodeproj -scheme OTRMobile
xcrun devicectl list devices
```

The last two commands should list the physical iPhone as an available and connected destination.

## Simulator builds that use SecureStore

Keep standard Xcode simulator signing enabled (`CODE_SIGNING_ALLOWED=YES`, or omit the override). Do not build the main App with `CODE_SIGNING_ALLOWED=NO` and expect a later plain ad-hoc signature to restore simulator identity. The working original OTR App embeds its existing `application-identifier` in Mach-O `__TEXT,__entitlements`; `codesign -d --entitlements` alone does not inspect that section.

Before a replacement preview, compare the generated `OTRMobile.app-Simulated.xcent` and executable identity against the preserved working App. Preserve the same application identifier and existing entitlements; do not add access groups or change the team to work around an unreadable account. A build/signature check is not a Keychain or Place Search Native PASS. Use normal App launch with retained account/data and keep the original App restore artifact.

## Import UX primary simulator baseline 2026-11-14

Owner selected a persistent **iPhone 16 Pro Simulator** as the main Import UX
runtime; existing iPad remains an auxiliary regression device. Keep its sessions,
SQLite, originals and queue. New simulator login uses the ordinary DEV Auth path;
never copy those stores from another device. The iPhone16 DEV app is a full App,
using standard Expo Router entry, real DEV transport/Provider wiring and all product
modules/assets. A per-slice read-only verification entry, if explicitly approved,
is a test seam rather than an alternative App/environment; remove it from the final
normal build. Historical local Batch discovery is not cloud history synchronization.

When embedding a Release JS bundle into an existing compatible full native App,
copy the **contents of `export:embed --assets-dest` directly into the App bundle
root**, not into another `assets` folder. React Native resolves the exported asset
relative paths next to the JS bundle. An extra folder made Trip Cover JPEGs exist
at the wrong path while the UI silently used its suitcase fallback. Check exported
paths/bytes against the installed App before signing, then actually open the cover
picker and Trip cover. This correction does not migrate user files or preferences.
Retain the existing native identity and SecureStore checks above; a copy/hash check
alone is not runtime UX acceptance.

Current device/build evidence and limits are recorded in
`docs/ops/import-ux-c1-20261114/README.md`; do not infer that all earlier product
flows were re-tested merely because their code/assets are included.

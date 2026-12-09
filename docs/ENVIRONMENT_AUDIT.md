# OTR Mobile Local Environment Audit

Date: 2026-09-09

## Owner direction for Beta and Production — 2026-12-05

Beta feature development and qualification continue on Shared DEV. OVHcloud
Sydney is the sole active Backend writer. The existing Supabase PostgreSQL
project remains in Sydney. Core stays at eight connections and 32 waiters.
Falkenstein remains fenced as a rollback environment. Review its retirement
conditions on December 12 at 10:13 NZDT. Retirement requires separate Owner
approval.

The pre-cutover reused TLS SELECT 1 samples took about 293 ms from Falkenstein
and 1.6 ms from Sydney. These measure the database round trip on a warm
connection. Continue shared improvements to query round trips, connection
reuse, transaction hold times and avoidable serialization. Keep the Beta focus on Main integration, Native UI,
collaboration, Local-first Sync, Auth, Import, MCP, Documents and Trip Home
Widgets.

Start a separate Production Deployment workstream after Beta features are
substantially complete and Main has a release candidate. Keep Shared DEV for
development and testing. Provision independent PROD infrastructure with the
Backend and Supabase in the same region or regions with measured low latency.
Oregon is a priority candidate. The Owner confirms the provider and region and
approves any paid provisioning and Production deployment.

Preparation can inventory the existing [deployment workflow](ops/DEV_BACKEND_RUNBOOK.md),
[Backend environment template](../.env.backend.example),
[client environment template](../.env.example), [database migrations](../supabase/migrations)
and [reviewed DEV forward SQL](../supabase/dev-forward). Validate which schema,
functions, triggers, RLS, Auth, Storage and configuration belong in the formal
bootstrap. Isolate DEV and PROD accounts, credentials, business data, AI
configuration and background jobs. Provision PROD without historical QA data,
test accounts, temporary flags or special QA constraints by default. Plan any
transfer of the Owner's real travel data separately.

After approved rollout, verify schema and business contract parity, measure
same-region RTT and representative business timing, then qualify multi-account
concurrency, permission boundaries, sync, Import, MCP and login. Verify the
Production domain, TLS, OAuth, backups and rollback. Reuse existing evidence for
unaffected paths. The Production-configured TestFlight build comes after these
checks, with release subject to the Owner's approval.

## Accepted R3 Hosted DEV state — 2026-10-08

Owner accepted DEV `tuqigdxrvrerfewsxqgm` with `otr-r3-dev-v1` plus installed
forward `otr-r3-dev-v1-ledger-init-1`. Existing Backend
`https://api-dev.xoery.art` last verified healthy (development/ok).
36 bounded Hosted checks and final lineage/catalog/function, historical68,
Auth/Storage, Account isolation and CLOSED verification PASS. This section records
accepted execution evidence; documentation closure made no new Hosted request.

Last verified fixtures: two synthetic Accounts/Profiles/Trips, four members, two
Ledger settings/Expenses, one uploaded Receipt and one finalized settlement.
Auth users12/sessions595; original591 sessions preserved. Storage43 comprises
original42 unchanged objects plus one synthetic Receipt; bucket hashes preserved.
Provider calls0; OCR PENDING; Person/Event/Source/Import and provider gates CLOSED.
Historical Server1–84 source bytes remain; Hosted migration history honestly
retains68 records. No Server73 OPEN equivalence is claimed.

Device first-sync/re-enable remains gated. Old outboxes must remain quarantined;
no replay, wipe, reset, logout or Account rebinding is authorized. Production and
provider activation remain outside this acceptance. See
[execution report](architecture/OTR_R3_SAME_PROJECT_DEV_REBUILD_REPORT.md),
[forward provenance](../supabase/dev-forward/r3-v1/README.md) and
[DEV runbook](ops/DEV_BACKEND_RUNBOOK.md).

## Machine

- macOS: 26.6.2
- Kernel: Darwin 25.6.0
- Architecture: arm64 / Apple Silicon

## Project Root

- Canonical root: `/Users/xoery/Project/otr-mobile`
- Git remote: `git@github.com:xoery83/OTR-mobile.git`
- The legacy OTR Web repository at `/Users/xoery/Project/otr` remains unchanged.

## Mission Control GitHub authentication

Use the existing SSH identity and OTR SSH endpoint for Git source operations.
Keep existing Git identities and correctly configured remotes. A temporary
checkout with no GitHub remote can use the explicit SSH URL. The expected SSH
endpoint is `git@github.com:xoery83/OTR-mobile.git`. Check the effective push
URL before sending a named development branch.

Use Homebrew's `gh` for OTR pull requests, Ready status, reviews, CI and normal
merges. For initial setup on this Mac, run:

```sh
brew install gh
gh auth login --hostname github.com --git-protocol ssh --skip-ssh-key --web
gh auth status --hostname github.com
```

Use the repository owner's existing GitHub account and complete GitHub's
one-time browser authorization. Confirm that `gh` uses macOS Keychain. Do
not use plaintext credential storage, run `gh auth setup-git`, or pass
tokens via environment variables, files or chat. Worktrees and agents under
the same macOS login reuse the same credential. If Codex restricts GitHub
network or Keychain access, use its normal shell permission path and verify
the actual command again.

Use `--repo xoery83/OTR-mobile` to pin the target, including in temporary
checkouts. Use `gh pr create`, `gh pr ready`, `gh pr review`, `gh pr checks`
and `gh pr merge` for their corresponding operations. Check the exact head
and required reviews and CI before a normal merge. Verify the resulting PR
state and remote Main SHA. Browser automation and GitHub connectors are
outside the routine workflow. Follow existing branch protection, review, CI
and release authorization for all work.

## Native coordination and independent review

The Native coordinator assigns ordinary development, tests, independent review,
fixes, re-review, integration and delivery within existing authorization.
The Owner makes new product decisions, completes personal identity or platform
authorization, and decides on extra permissions for protected operations, new
spend, irreversible changes to live business data and formal releases.
Escalate an external dependency to the Owner after establishing why the
coordinator cannot resolve it. Routine implementation and reviewer assignment
remain with the coordinator.

When the environment supports subagents, assign an independent Reviewer Agent
that did not implement the change and can review it in a separate context.
Give the reviewer the exact diff, relevant contracts, acceptance conditions and
test evidence. Require a substantive assessment of correctness, regressions
and relevant safety boundaries. Track the findings and the reviewed head.
Resolve findings, run the affected tests and obtain re-review on the corrected
head. If subagents are unavailable, record the actual limitation and seek an
available, authorized independent review channel. A developer's own review
does not qualify as independent.

Record the independent engineering review and GitHub's required approvals
separately. Query the actual branch protection, rulesets, required checks and
merge requirements. Keep the current review, CI and permission checks in the
normal merge path. When GitHub requires approval by another person, leave that
approval to an eligible authenticated user and cite the actual rule when it
blocks merge. Never impersonate a reviewer, submit a fabricated GitHub review
or bypass platform protections.

Track blockers at the step they affect. Record the blocked step, the actual
cause and verifiable evidence, the authorized remedies already attempted,
unaffected work that can proceed, and whether the Owner must act. Keep
independent work moving. Mark the whole Goal blocked only when every remaining
critical path is unable to advance within current authority.

## CI delivery closure

The agent making a push or opening a PR owns the applicable GitHub Actions
results. The Native coordinator manages ownership across worktrees. If work transfers,
hand off the PR, exact head SHA, run IDs, current failure or next verification,
and the new owner. Do not rely on Owner email notifications.

1. After pushing or creating a PR, read its remote head and expected checks.
   Use GitHub CLI to find and follow the run for that exact commit. When the
   workflow is queued or in progress, monitor it with a live command and
   re-check the same run if a local observation window ends. If no run appears,
   verify the trigger, path filters, and required checks.
2. When a check fails, read the failing job and step logs. Record the failure as
   a product code defect, a test or fixture defect, a runner/environment issue,
   or a provider/network outage or timeout. Compare the failing and candidate
   commits and reproduce the narrow failure where practical. A later green
   run alone does not establish that the cause was fixed.
3. Fix the cause and run the relevant local checks. Push the correction and
   track the replacement runs. Keep the assertions, coverage, merge protection
   and qualification thresholds. Never delete, weaken, skip, or ignore a
   necessary check to get a green result.
4. For an external transient failure, use the official failed-job rerun once
   after establishing a recovery signal. If the same head fails again, retain
   the logs and pursue a different diagnosis or documented recovery. Repeated
   blind reruns are outside the delivery workflow.
5. Merge only after the required checks pass on the exact current head and the
   [engineering review](#native-coordination-and-independent-review) and platform
   protections are satisfied. Verify the merge and remote Main. Isolate any
   remaining delivery blocker and report its exact evidence if Owner action
   or additional authorization is required.

```sh
gh run list --repo xoery83/OTR-mobile --commit "$commit"
gh run watch "$run_id" --repo xoery83/OTR-mobile --exit-status --interval 15
gh run view "$run_id" --repo xoery83/OTR-mobile --log-failed
gh pr checks "$pr" --repo xoery83/OTR-mobile --watch --interval 15
```

## Installed And Verified

- Node.js: v24.18.0 via nvm
- npm: 11.16.0
- Expo local CLI: 57.0.23 through `npx expo`
- EAS CLI: 23.2.0 through `npx eas-cli`
- Xcode: 26.6 (17F113), selected at `/Applications/Xcode.app/Contents/Developer`
- CocoaPods: 1.17.0 at `/opt/homebrew/bin/pod`
- iOS SDK: iPhoneOS 26.5
- iOS Simulator runtime: iOS 26.5 is installed
- Signing: one valid Apple Development identity; Xcode-managed profile for `com.xoery.otrmobile`

## Physical Device Validation

- Device: Leon's iPhone16pro, iPhone 16 Pro (iPhone17,1), iOS 26.6
- Connection: paired, wired, connected
- Developer Mode: enabled
- Developer Disk Image services: available
- `xcodebuild -showdestinations` lists the physical iPhone as an available iOS destination.
- The OTR Mobile development build launched on the physical device and rendered the React Native shell.
- Metro reached the device over the current wired/tethered development setup.

Cellular tethering is usable for local Metro traffic but is reported by macOS as expensive and constrained. Xcode component downloads may pause or fail on that network. Use an unrestricted connection for future Xcode platform or simulator downloads.

## Foundation Runtime Validation

- Root startup calls the SQLite bootstrap before any cloud work.
- SQLite opens `otr-mobile.db` and applies explicit migrations through `schema_migrations`.
- Local sessions are read from SecureStore and enter `AUTHENTICATED_OFFLINE` without network re-authentication.
- Sync operations are stored in SQLite and rehydrated through `src/data/sync/syncOperationRepository.ts`.
- The API client validates typed responses, injects auth, and normalizes HTTP, network, timeout, and validation failures.
- Development-only diagnostics report DB state, schema version, auth state, network reachability, and pending sync count.
- UI has no direct SQLite, API, or Supabase access. Repositories and the sync layer own those boundaries.
- `ENABLE_USER_SCRIPT_SANDBOXING=NO` is present in the current generated Xcode project and is enforced for future prebuilds by `plugins/withUserScriptSandboxing.js`.

## Validation Commands

All passed on 2026-09-09:

```text
npm run typecheck
npm run lint
npm run format
npm run test
npx expo-doctor
npx expo config --type prebuild --json
```

See `docs/IOS_DEVICE_RUNBOOK.md` for the repeatable physical-device workflow.

## Native Folder Policy

The generated `ios/` and `android/` directories remain ignored. Native settings required by this project must be represented in Expo config or config plugins so prebuild regeneration is safe. Do not commit generated native output until the project deliberately adopts a committed-native-folder policy.

Import Progress uses the native scrolling interaction in every build.

Binary Documents preview uses the existing Native bridge when it exposes
contract version 2. Unsupported Native binaries cannot preview binary originals.
The repository continues to verify Account and Trip access and the original
bytes before opening a preview.
Physical-device viewer lifecycle acceptance remains separately tracked.

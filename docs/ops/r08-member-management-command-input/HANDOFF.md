# R08 member management command input

Native/Auth can compose the existing `createMemberRemovalTransport` into `createMemberClaimAttemptRepository`. The UI-facing repository methods are:

- `readMemberAccessActions(context, personId)` returns only Remove, Appoint Organizer and Demote Organizer availability.
- The object returned by `readMemberAccessActions` also has `execute(operationId, action)`. It keeps the confirm-time target and Core access reference in the repository, compares the fresh resolution, and retains the canonical command before the existing write. A rebound Person, changed access revision or no-longer-applicable Organizer direction requires fresh confirmation.
- `readMemberAccess` / `recoverMemberAccess` recover an existing attempt without fresh eligibility or a second write.

The data-layer `resolveMemberRemovalInput(context, personId)` opts in on the existing authenticated People GET. The authorized roster and command input come from one Core repeatable-read transaction. Existing Member Access SQL resolves the unique linked non-Owner Person, checks current canonical Owner and both Actor/target revocation, and returns the matching Core reference and enabled owning actions. The target Account remains in the command data layer. The SQL mutation still checks authorization and epoch/access CAS in its own transaction. The ordinary People response is unchanged.

The companion SQL is disposable-fixture source. Root2 must build a fresh exact forward/rollback against the installed R03 and Member Access function, preserve ACL/owner/OID and keep default-closed member switches. Never install the fixture script in DEV. Native final acceptance uses normal A/B sessions and proves role change, removal, original recovery and the removed member's own Access Loss.

# Standing Member and Organizer controls

Use the existing authenticated Member Access route and the reviewed R03 Organizer,
R08 COMMAND_INPUT and role definitions. Apply the two predicate deltas in
`member-standing.local.sql` for a normal release. The two operator switches remain
false by default. Their shared row is still locked for the write transaction.
The functions retain the Core Gateway session, postgres execution identity, defined
input and existing private ACL requirements. They no longer read the synthetic
Actor, Trip or time fields. Both operator switches can be on independently of
ordinary Core and Source rollout. The owning command still checks the active
normal Actor, unique current Trip Owner, current target Person/Account, Trip row
lock, denial state, epoch/access revision, canonical intent and original
Operation. Both immutable receipt recovery and self access loss retain their
earlier read branches when the write switches are off.

## Root2 assembly

The ordinary sustained v3 Capture runtime mounts Person Create v2 on the
existing Person Gateway. Pair that Capture artifact with the v2 Person command
and receipt functions and the combined scope helper. Validate the ordinary
Owner/Organizer path and check that the matching Person routines are installed
before the service can advertise v2. Preserve older v1 receipts on cutover and
restore the prior compatible Capture artifact before any authorized SQL inverse.

The same runtime mounts Member Access, the Directed Invite Reader, and
directed Claim Resolution through the existing Core Gateway. Include their
owning SQL routines and Gateway ACLs in the release compatibility check.
Normal Core receipt lookup also uses Member Access when mounted, so qualify
the Member receipt route before sending normal traffic to this artifact.

Latest available Root2 evidence for this lane is
`R03_R08_CURRENT_DEV_READBACK_20261129.json` and the fresh routine comparisons in
`R08_DIRECTED_JOIN_SQL_DELTA_20261129/DEV_CATALOG.json` in the Native Phase 1 receipts
directory. In that evidence the current Member Access is OID 68491 and its
Member helper OID 68486. Both are postgres-only. The Organizer helper is absent
and the logged Capture build lacks COMMAND_INPUT. The reviewed default-closed
package is a candidate. These facts do not establish current install readiness.

Keep the original `finite_core_scope_contract` CHECK for Manual-only and
closed states, and the existing Source CHECK. Omit the reviewed package's later
replacement CHECK which adds finite Member/Organizer shapes and their mutual
exclusions. That replacement has not been proven installed. If the fresh
catalog shows a different CHECK, stop and rebase the assembly on its actual
definition. Preserve the existing role guard, roster, actor scope and
member-write helper replacements from the reviewed package, composing on their
actual postimages. In particular the Member helper's live fingerprint must be
checked even though the old reviewed installer did not replace it. This addon
replaces no shared P2/Document/Source write or read-state function. A fresh
catalog/trigger/ACL CAS, the existing exact Gateway EXEC decision, the normal
Backend Member Access composition and the existing Auth outcome readback are
still required. The disposable SQL is a source delta and has no Hosted
preimage, inverse or execution authorization.

## Directed Join

Retain the installed Join/Claim Gateway authority and the separately reviewed
two-function resolver/state delta. It shares the R03 current role predicate.
Apply the R07 State and Finalize source deltas over the existing Directed Join
postimage. Keep the runtime close guard and existing policy default off. The
existing enabled policy with null Trip and times, an empty Actor list, and
provisional reads disabled supports the existing directed submit, decision and
consent operations. The ordinary Caller passes a request ID to the existing
decision view. The view, Person context and writes use the same persisted
directed binding and current resolver or claimant in that Trip.

For normal startup, pass `{ mode: "DIRECTED_MANAGEMENT" }` to the existing
`createTripMemberClaimPgPort`. Keep the finite composition using its explicit
`inviteExpiresAt`. The normal mode omits the dispatcher's expiry argument.
The owning issue branch checks the exact registered recipient against the
existing linked co-traveler rule and calculates 24 hours from the database
clock, following the existing server expiry duration. The current Owner or
Organizer, unlinked Person, recipient status and original issue receipt checks
remain in the same Trip transaction. Normal management does not accept a new
legacy direct link. Use the existing v2 resolution for claimant decisions.
Historical receipts still use their original operation.

Root2 needs the exact anchor from `directed-issue.local.sql` on the
current-role-aware `trip_member_claim_transaction` in addition to the
resolution deltas. The normal port depends on this SQL behavior. The
ordinary and finite QA writers must be mutually exclusive for the same
route. SQL continues to support existing finite QA link operations, so
startup must never fall back to the finite port for an ordinary request.

The existing resolver handles confirm, reject, choose another and create new.
The latter two still require the original claimant's explicit consent. The
same Trip lock covers request CAS, the live directed invite recheck and final
link. The existing internal LINK/PERSON proof carries the authorization
through the Person command and read-state triggers in that transaction.
Source/recipient/Person, expiry, current role and operation checks remain.
Invite consumption, Person link and the original receipt commit together.
Original operation recovery uses the existing receipt path after close.

The scoped finite policy still governs General and provisional reads. The
standing path can revoke a previous grant as part of a qualified resolution
and cannot issue or serve one.

Root2 should compose the existing State, Finalize, Person-qualification and
read-state function deltas against fresh definitions. Preserve current OIDs,
owners, ACLs and triggers. Verify the active Person and read-state guard
callers use these functions before installation. Formal release still needs
protected installation, ordinary A/B DEV acceptance and an independent
receipt and membership readback.

Isolated PostgreSQL covers switches off, unpinned enablement, creator/Traveler
denial, foreign target, stale CAS, accepted Organizer and revoke operations,
recipient access loss and original receipt retention after shutdown. It uses
the existing archived member routines and synthetic identities. No Hosted
deployment, Role change or current SQL write was performed.

## Other named candidates for the shared release manifest

| Slice | Existing source or read-only packet | Shared boundary |
| --- | --- | --- |
| R05 | Main `bb4fad7a`, `R05_NORMAL_V2_CANDIDATE_20261129` | The normal v3 mount field and existing composite policy control release. Guest/Account/plan/Operation and collision protections remain. The five composite functions, two constraints and Trip CREATE conflict check need their own fresh preimages. If a missing older principal patch requires the shared sustained scope helper, compose its Guest branch against the current body and the P2 delta. |
| R13/R14 | `f2d59de70`, `7c689f0`, `5537b443`, `R13_R15_REVIEWED_CANDIDATE_20261129` | R13 title-only Rename changes two existing Core guard functions. Preserve their current Journal/Guest/Member/Source/Document branches. The R03 addon changes neither guard. R14 explicit UNLINK uses the existing server path. |
| Ordinary P2 | `67408def`, owning `b84d33c22`, `P2_ORDINARY_FIELD_PATCH_DEV_CANDIDATE_20261129` | Exact OID 66180 helper delta needs the paired Backend transaction marker. It removes historical CREATE only for the ordinary owned Sparse field patch. Retain the actor, same Trip, field protection, Booking/service, revocation, CAS, original Operation and existing Guest delegation. |
| R22/R23 | `IMP_R22_R23_RUNTIME_READBACK_20261129_01.json` | Running Capture has ordinary V3 and decoder readiness. AI Form selection and delayed first-Task fix `396ccda8` were absent at readback. Actual model credential validity and available paid budget were not proven. Provider qualification, policy and budget remain required. |

These pointers reuse the archived reads and commits. They do not qualify a fresh
Hosted deployment, create a new execution window or replay historical cases.

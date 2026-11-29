# Import Task 04 — delayed Analyze / 29 November 2026 NZDT

LOCAL_PASS. Base `643c9c4a0`. No Hosted, Provider, device, formal write or schema operation.

The ordinary Intake is retained for two hours, but execution incorrectly derived
its one-hour Task deadline from the original Intake acceptance time. Completing
the last upload after 90 minutes returned HTTP 204 and left execution permanently
at NEEDS_ACTION without a Task or Attempt. The new focused HTTP/SQLite regression
failed on the original source with NEEDS_ACTION instead of REVIEW_READY.

`createUniversalV3Execution.start` now creates a new Task using its actual creation
time. An existing Task retains its original creation time and deadline. Intake
acceptance/retention, material hashes, Task/Wake/Attempt IDs, permissions, Provider
selection and existing-attempt/UNKNOWN exclusions are unchanged.

Validation: only the new delayed Analyze case ran. It passed through normal HTTP,
durable SQLite Task/Wake, one in-process Provider stub invocation, retained result,
process-local database close/reopen and original-result replay without another
invocation. The two historical ordinary TEXT cases were skipped. The test also
checks Intake acceptance is unchanged and Task creation/deadline remain current.
Full TypeScript, scoped ESLint and diff check passed. No new Review/Save, live
Provider, independent review or visual acceptance is claimed.

## Simplification

One timestamp argument uses existing Task identity and storage. Removed accidental
coupling between Intake retention and execution lifetime. No new retry, clock,
queue, contract, account gate or user step. Existing protected execution and
budget/provider checks remain in force.

## Data path checklist

1. Ownership: existing server-private Intake and Task metadata.
2. Storage: unchanged Intake/Task/Wake stores and schemas.
3. Backend: unchanged normal Analyze HTTP and owning Task admission.
4. Offline/conflict: late upload can start a first Task; existing Task deadlines
   and attempted/UNKNOWN operations are never renewed or redispatched.
5. Evidence: focused isolated HTTP/SQLite regression; current L3 pending.
6. Integration delta: source integration and actual Runtime/authorized Native
   mixed Analyze→Review→Save acceptance remain with Native/Root2.

# Guest Adoption gateway capacity compatibility

Sydney's normal Trip Core V2 gateway uses a connection limit of eight. The
installed Guest Adoption principal check still requires one. Both supported
limits belong to the same gateway and writer roles. This guarded update
changes the capacity check inside one function. Session identity, role
attributes and expiry, memberships, ownership and execute grants retain their
existing checks. Guest publication and receipt contracts are unchanged.

Use the existing [protected database change procedure](../../../docs/ops/DEV_BACKEND_RUNBOOK.md#database-change-procedure)
for Sydney OTR Development. [verify.sql](verify.sql) reports the exact
known definition, authority and deployed capacity. Confirm one `EXACT_PREIMAGE`
row and the expected gateway configuration before applying [forward.sql](forward.sql).
Read back `EXACT_POSTIMAGE` on a fresh connection and compare owner, execute
ACL, runtime settings and role capacity to the captured preimage.

Resume the existing synthetic Guest Adoption through its original Operation.
Use the normal preflight, publication receipt, independent business readback
and cold session restore. Preserve local Guest data and any authenticated
receipt when an outcome is uncertain. [rollback.sql](rollback.sql) restores the
prior predicate, and leaves the original Operation, business data and receipts
intact. Rollback must be coordinated through the same owning interface.

The isolated check executes both exact packets against an in-process PostgreSQL
catalog. It covers the two recognized gateway capacities, mismatched capacity,
expired and privileged gateway, unexpected membership, wrong principal,
unchanged authority, repeat installation and rollback.

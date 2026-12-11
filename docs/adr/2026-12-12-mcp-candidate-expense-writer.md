# MCP candidate typed Expense writer

## Decision

The candidate puts the final typed Expense command on a dedicated PostgreSQL lease. The Backend starts the transaction and calls the existing Managed admission callback with the exact authenticated Account, Trip, operation key and original wire body. It takes the issuer Grant and Consent locks on that lease, then calls the canonical Ledger writer and commits before returning. Existing read-only preparation and verified receipt recovery stay on the current Gateway. The same prepared execution strategy is used if a definite revision conflict requires a retry.

The private candidate SQL entry point delegates the exact existing Expense writer. Its database principal starts as NOLOGIN and receives only schema usage and execution of the candidate entry point and two candidate lock functions. It receives no legacy writer, table, service role or PostgREST access. The wrapper verifies the exact database principal and forwards the original actor unchanged. The existing Ledger write ACL, CAS, idempotency, conflict handling and Receipt remain authoritative. Complete the seven existing deferred Expense checks after the canonical command inside the private writer function, before the scoped caller commits. The scoped login has no new helper privileges. The admitted Backend route is responsible for acquiring the locks before delegation. The candidate SQL role is part of the trusted writer boundary and is never issued to a platform or user.

## Scope and activation

The private entry point accepts typed CREATE, UPDATE, DELETE, RESTORE and APPLY_VALUATION. Conflict resolution, payment record creation, currency commit and legacy Expense wire commands retain their existing owning paths and require separate atomic qualification before candidate writes in those paths can be enabled. L1/L2 behavior and L3 approvals continue through the frozen risk contract.

Apply the supplemental candidate Expense SQL only after the existing Ledger writer, candidate state schema and candidate writer lock functions are installed in an authorized isolated database. Opening the role for a dedicated connection requires separately provisioned credentials and explicit candidate assembly. Preserve the existing Hosted and ordinary App PostgreSQL and PostgREST permissions. Local SQL and source tests do not qualify a Sydney change.

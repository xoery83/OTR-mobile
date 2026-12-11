# MCP candidate typed Expense writer

## Decision

The candidate puts the final typed Expense command on a dedicated PostgreSQL lease. The Backend starts the transaction and calls the existing Managed admission callback with the exact authenticated Account, Trip, operation key and original wire body. It takes the issuer Grant and Consent locks on that lease, then calls the canonical Ledger writer and commits before returning. Existing read-only preparation and verified receipt recovery stay on the current Gateway. The same prepared execution strategy is used if a definite revision conflict requires a retry.

The private candidate SQL entry point delegates the exact existing Expense writer. Its database principal starts as NOLOGIN and receives only schema usage and execution of the candidate entry point and two candidate lock functions. It receives no legacy writer, table, service role or PostgREST access. The wrapper verifies the exact database principal and forwards the original actor unchanged. The existing Ledger write ACL, CAS, idempotency, conflict handling and Receipt remain authoritative. Complete the seven existing deferred Expense checks after the canonical command inside the private writer function, before the scoped caller commits. The scoped login has no new helper privileges. The admitted Backend route is responsible for acquiring the locks before delegation. The candidate SQL role is part of the trusted writer boundary and is never issued to a platform or user.

## Scope and activation

The private entry point accepts typed CREATE, UPDATE, DELETE, RESTORE and APPLY_VALUATION. Currency commit and legacy Expense wire commands retain their existing owning paths and require separate atomic qualification before candidate writes in those paths can be enabled. L1/L2 behavior and L3 approvals continue through the frozen risk contract.

Apply the supplemental candidate Expense SQL only after the existing Ledger writer, candidate state schema and candidate writer lock functions are installed in an authorized isolated database. Opening the role for a dedicated connection requires separately provisioned credentials and explicit candidate assembly. Preserve the existing Hosted and ordinary App PostgreSQL and PostgREST permissions. Local SQL and source tests do not qualify a Sydney change.

## Payment Record

The L2 Payment Record capability uses its own private delegate to `public.ledger_add_payment_record_5_1(uuid,uuid,uuid,text,text,jsonb,jsonb)`. The existing Backend prepares the evidence from the current Expense and preserves its canonical request hash. The candidate holds the Grant and Consent locks on the same Expense-role lease until the original Ledger command commits. The source receipt and replay continue to use the original idempotency key. The delegate takes locks in canonical order. It derives the first receipt’s Expense revision and payer from the locked row and verifies the stored payment’s target and actor on first write and replay. The canonical writer owns payer or Owner eligibility, supersession, append-only audit and durable result. Review refresh follows as a best-effort projection.

Apply the supplemental Payment Record authority after the candidate Expense role exists. The existing role receives EXECUTE only on this additional private delegate. Keep the ordinary and Hosted paths on their current entry point. Candidate currency writes stay closed.


## Typed Conflict Resolution

The candidate L2 chain resolver uses a separate private delegate to the original Ledger v2 writer with its non-null resolution request. The request retains the user's choice, original command, reason, typed intent, expected chain digest, covered conflict IDs and current server revision. The dedicated role keeps the existing Grant and Consent locks until the resolution, journal and audit commit. The existing Ledger writer retains chain and membership checks, CAS, immutable decision and recovery. Recover the original covered intent envelope after closure so the canonical journal can replay the same decision even when it carried non-default causal data. First-write admission still requires open eligible conflicts in the canonical writer. Candidate resolution defers the optional review projection to existing review refresh and repair, keeping detached receipt recovery read-only.

Apply the supplemental resolution authority only after candidate Expense authority is present in the designated isolated database. Keep the Hosted and ordinary App resolver, the legacy resolution wire and currency commit on their current contracts.

# R05 v2 cancellation

The existing cancel endpoint also accepts the v2 status binding when the caller selects version 2 and sends the original adoption ID as its idempotency key. Use only a verified, original CANCELLED receipt to close the server-backed preparation. The existing SQL cancellation and publication routines serialize on the same adoption key. The receipt keeps the v2 envelope and hash domain, and repeat cancellation reads the original receipt. An existing PUBLISHED receipt cannot be converted to a cancellation.

The existing runtime pin continues to bind target Account, Guest, adoption ID and inventory hash. Bound closing of an existing grant follows the existing v1 expiry semantics even though preflight, stage and publish stop at the mutation deadline. An absent grant still cannot produce a server cancellation receipt.

Auth owns local phase and credential cleanup. Provably unstarted preparation may use the existing local-only cancellation. A durable publish-request marker or ambiguous response requires original status/receipt recovery, and this package never treats UNKNOWN as cancellation. Retained Capture/Source attempts still require their own original Actor authority and remain held otherwise.

The updated SQL remains disposable fixture source. Root2 must derive any Hosted request by exact comparison to the actual cancellation routine and terminal receipt constraint, preserving the existing principal, ACL, lock and v1 behavior. No Hosted change was applied.

# Guest Adoption manual item families

This candidate adds the P2–P6 scope under the existing v2 publication
transaction and exact operation inventory. It changes the sealed stage and its
transaction-scoped family check. The prior P1 projection and owning Core
triggers remain valid unchanged. The forward and rollback guards pin the two
function definitions and verify that their owners and grants are preserved.

The embedded check proves both transitions and denies a command scoped to the
wrong family or item. Before release, qualify normal Native saves through the
existing publication endpoint, independent reads and receipts for each family,
and an interrupted mixed-family publish. Apply only through the approved
Shared DEV database change process, with the related Native and Backend
candidate. No Production activation or new database role.

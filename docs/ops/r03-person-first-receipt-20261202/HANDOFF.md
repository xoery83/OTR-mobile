# R03 · Organizer Person Create receipt-first lookup

Main base `d6eb2c7d92fd4f5c4b0c9830b84b30d507ec4f19`. Build758 first normal
lookup of operation `6b1c2450…` returned 403 `PERSON_CREATE_FORBIDDEN`.
Root2's current read-only evidence correlates the request and shows zero
Person rows and zero original receipts. The installed result function uses
Person v2 authority only if an exact v2 receipt exists. Its legacy empty
lookup path requires a parent Trip CREATE receipt held by the Owner,
which the authorized Organizer does not hold.

`backend/sql/r03-person-first-receipt/candidate.sql` replaces only the
Person result function. A normal Person gateway caller on an empty lookup
can use the existing Person v2 scope. The current Trip lock, locked scope
recheck and original Account/Trip/Operation lookup hold before returning.
If a v1 receipt appeared while acquiring the Trip lock, it takes the
original v1 validation. An existing v1 receipt still needs its parent
proof and exact Person readback. No client change is required.

## Source pins and isolated verification

Root2 read-only input is
`native-phase1-receipts-20261122/R03_BUILD758_DELEGATED_PERSON_ORIGINAL_FORBIDDEN_READBACK_20261202.json`
under `/Users/xoery/Project/otr-mobile-import/`. SHA-256
`d819ca8b139440447c679fc8fd8c04ea2a27faae724b54685bf6aa1e7d59eed1`.

| Item | SHA-256 |
| --- | --- |
| Installed result preimage | `6f8b4fcc4cd04ea7f281efe7c986863efb8619ac7359296bfcff709ad6c0cfa3` |
| Result postimage | `9db01ff786e4d9731c2712d3e9ffbdb12e3f93ca2a96cd6c7f133f93fd8d708e` |
| Candidate SQL | `e54c646f0092bc03f989998c624eeabdb82b3021f2ccc2cf9105f2a8ba507897` |

The focused disposable PostgreSQL case uses Root2's four installed function
definitions, existing role helpers, original HTTP boundary and gateway.
On the exact previous definition, the expected 404 assertion gets 403
before POST. With the candidate it gets 404, one POST gets 201, and the
original GET gets 200 with the exact receipt. It checks empty read makes
zero rows, one receipt afterward, no foreign-Account receipt disclosure,
wrong Trip denial, demotion and removal, legacy v1 success and denial
without legacy parent proof. The candidate refuses repeat application
against the changed function. The fixture uses synthetic data and controlled
roles. Native's independent client regression `d3f34c7` covers zero POST
and retained payload on receipt 403 and can be integrated separately.

## DEV execution and acceptance

Root2 can package the single function through the existing protected
release after independent review and fresh exact CAS. Preserve the function
OID, owner, direct ACL, security-definer mode and search path. Before
committing verify the expected postimage, and preserve the current command
and helper definitions. Exact inverse is the previously captured result
definition, conditioned on the candidate postimage and approved recovery.
No new role, SQL grant, RLS, operation identity or HTTP endpoint is needed.

After installation, Auth/Native can verify the original Build758 command
under the same currently authorized actor, Trip and original ids, with fresh
original receipt/Person and CAS checks before any continuation. A definitive
404 permits the existing original worker step under authorized scope. If an
outcome is ambiguous, recover through the original receipt. Coordinate the
single Writer with the existing Import release. This candidate was not
installed and the original operation was not run.

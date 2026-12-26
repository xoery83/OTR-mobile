# Documents & Storage Beta V2.1

Baseline and branch · 2f9d9c0f01c9d7287b807141fdd711db279dcc4c,
codex/documents-storage-beta-v21. [Decision](../../adr/2026-12-26-attachment-storage.md)
and [60 independent cases](acceptance.csv). Resume with git status and log.
Never replay an unknown write without reading its original operation.

Sydney read-only check · 2026-12-26 07:46 UTC. otr-dev-backend
b4d460f18922 runs as otr with mounted server-capture and managed MCP
artifacts. Public Beta 015 runs 0eeffe332b42, issuer 03192d8fef03.
No dedicated attachment mount in either service. /srv shares ext4 root
(193 GiB, 155 GiB free, 24,991,144 free inodes), 8 CPUs, 23,463 MiB RAM.
This is no allocation or backup guarantee. No live changes. The connected
Trip.XO tool inventory has no stage_trip_file. No real client or device evidence.


## Owner amendment and operating boundary

At 08:16 UTC the current Sydney host reported 165,540,040,704 bytes
available and 24,991,144 free inodes. The Backend UID/GID is 10001/999,
with a read-only root. The approved 10 GiB budget fits with 32 GiB host
headroom. Use a persistent private host directory and bind mount. The
external APFS volume reports no volume encryption. Its 15 December Shared
DEV sparsebundle reports encryption enabled. Always use a verified private
encrypted image on this SSD. The existing PostgreSQL backup alone does not
contain any new attachment bytes. See the [Owner decision](../../adr/2026-12-26-attachment-storage.md)
and [backup procedure](../../ops/DEV_BACKEND_RUNBOOK.md#standard-shared-dev-postgresql-backup).

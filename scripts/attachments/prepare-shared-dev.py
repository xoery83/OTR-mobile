"""First install for the approved Sydney Shared DEV path. Never adopt existing data."""
from pathlib import Path
import os
import stat
import subprocess

root = Path("/srv/tripxo/attachments/dev-v1")
base = Path("/srv")
os.umask(0o077)
if os.geteuid() or base.resolve(strict=True) != base:
    raise SystemExit("HOST_CONTEXT")
identity = subprocess.check_output(
    ["docker", "exec", "otr-dev-backend", "id", "-u"], text=True
).strip()
if identity != "10001":
    raise SystemExit("UID_DRIFT")
space = os.statvfs(base)
if space.f_bavail * space.f_frsize < 42 * 1024**3 or space.f_favail < 1000100:
    raise SystemExit("HOST_HEADROOM")
for path in (base, root.parent.parent, root.parent):
    if not path.exists():
        path.mkdir(mode=0o700)
    info = path.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != 0 or info.st_mode & 0o022:
        raise SystemExit("INSECURE_PARENT")
root.mkdir(mode=0o700)
for name in ("staging", "quarantine", "objects"):
    path = root / name
    path.mkdir(mode=0o700)
    os.chown(path, 10001, 999)
marker = root / ".volume"
with marker.open("xb") as handle:
    handle.write(b"dev-v1")
    handle.flush()
    os.fsync(handle.fileno())
os.chown(marker, 10001, 999)
os.chown(root, 10001, 999)
for path in [root, root.parent, root.parent.parent, base]:
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)
print("PREPARED_EMPTY", root, "budget=10737418240")

"""Round trip just the sealed PG17 synthetic fixture via a disposable SSD image."""
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess
import sys
import tempfile
import time

os.umask(0o077)
source = Path(sys.argv[1])
disk = Path("/Volumes/Extreme SSD")
folder = disk / "OTR Shared DEV Encrypted Backups"
target = source.parent / "reattached"
if not (re.fullmatch(r"/private/tmp/tripxo-attachments\.[A-Za-z0-9]+/proof-[A-Za-z0-9]+/encrypted", str(source))
        and source.resolve(strict=True) == source and disk.is_mount()
        and folder.resolve(strict=True) == folder and folder.stat().st_dev == disk.stat().st_dev):
    raise ValueError("FIXTURE_AND_SSD_REQUIRED")
files = sorted(source.iterdir())
if not (len(files) == 6 and {"database", "manifest"} <= {f.name for f in files}
        and all(re.fullmatch(r"database|manifest|[a-f0-9-]{36}", f.name)
                and f.is_file() and not f.is_symlink() and 28 < f.stat().st_size < 8388608 for f in files)):
    raise ValueError("SEALED_SET_REQUIRED")
target.mkdir(mode=0o700)
password = secrets.token_hex(48).encode() + b'\n'


def image_tool(*args, unlock=False):
    return subprocess.run(["/usr/bin/hdiutil", *args], input=password if unlock else b"",
                          check=True, stdout=subprocess.PIPE, timeout=60).stdout


with tempfile.TemporaryDirectory(prefix="attachment-pair-", dir=folder) as scratch:
    image = Path(scratch) / "pair.sparsebundle"
    image_tool("create", "-quiet", "-size", "64m", "-type", "SPARSEBUNDLE", "-fs", "HFS+",
               "-volname", "OTRPrivatePair", "-encryption", "AES-256", "-stdinpass", image, unlock=True)
    if b"encrypted: YES" not in image_tool("isencrypted", image):
        raise ValueError("ENCRYPTION_REQUIRED")
    mount = Path(tempfile.mkdtemp(prefix="attachment-pair-", dir=source.parents[1]))
    for restore in [False, True]:
        start = time.monotonic()
        image_tool("attach", "-quiet", "-nobrowse", "-mountpoint", mount, "-stdinpass",
                   *(["-readonly"] if restore else []), image, unlock=True)
        try:
            if not mount.is_mount() or bool(os.statvfs(mount).f_flag & os.ST_RDONLY) != restore:
                raise ValueError("MOUNT_MODE")
            for f in files:
                if restore:
                    shutil.copyfile(mount / f.name, target / f.name)
                else:
                    shutil.copyfile(f, mount / f.name)
        finally:
            image_tool("detach", "-quiet", mount)
        print("SSD_READ_ONLY" if restore else "SSD_SEALED", len(files), round(time.monotonic() - start, 3))
    if mount.exists():
        mount.rmdir()

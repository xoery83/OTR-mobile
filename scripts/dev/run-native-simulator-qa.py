"""Run one QA command with ownership of an installed Trip.XO simulator app."""

import argparse
import fcntl
import math
import os
from pathlib import Path
import plistlib
import re
import signal
import subprocess
import sys
import tempfile
import time
from uuid import UUID


BUNDLE_ID = "art.xoery.otr"


def simctl(device, action, *args):
    return subprocess.check_output(
        ["xcrun", "simctl", action, device, *args], text=True, timeout=15
    ).strip()


def app_pids(executable):
    processes = subprocess.check_output(
        ["ps", "-axww", "-o", "pid=,comm="], text=True, timeout=5
    )
    matches = set()
    executable_name = Path(executable).name
    for line in processes.splitlines():
        fields = line.split(maxsplit=1)
        if len(fields) != 2:
            continue
        pid, name = fields
        if name.endswith(f"/{executable_name}") and os.path.realpath(name) == executable:
            matches.add(int(pid))
    return matches


def stop_job(child):
    def signal_group(signum):
        try:
            os.killpg(child.pid, signum)
        except ProcessLookupError:
            return False
        return True

    if signal_group(signal.SIGTERM):
        deadline = time.monotonic() + 2
        while time.monotonic() < deadline:
            child.poll()
            if not signal_group(0):
                break
            time.sleep(0.05)
        else:
            signal_group(signal.SIGKILL)
    child.wait(timeout=5)


def run(device, command, timeout_seconds):
    lock_dir = Path(tempfile.gettempdir()) / f"otr-native-qa-{os.getuid()}"
    lock_dir.mkdir(mode=0o700, exist_ok=True)
    with (lock_dir / device).open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise RuntimeError(f"Simulator {device} already has an active QA runner") from None

        container = Path(simctl(device, "get_app_container", BUNDLE_ID, "app"))
        app = plistlib.loads((container / "Info.plist").read_bytes())
        executable = os.path.realpath(container / app["CFBundleExecutable"])
        if app_pids(executable):
            raise RuntimeError(f"Trip.XO is already running on {device}. Close it before QA.")

        interrupted = None

        def record_signal(signum, _frame):
            nonlocal interrupted
            interrupted = signum

        previous_handlers = {
            signum: signal.signal(signum, record_signal)
            for signum in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP)
        }
        child = None
        launched_pid = None
        timed_out = False
        try:
            launched = simctl(device, "launch", BUNDLE_ID)
            match = re.fullmatch(rf"{re.escape(BUNDLE_ID)}:\s+([1-9]\d*)", launched)
            if not match:
                raise RuntimeError("Unable to identify the launched Trip.XO process")
            launched_pid = int(match[1])
            if interrupted is None:
                child = subprocess.Popen(
                    command, stdin=subprocess.DEVNULL, start_new_session=True
                )
                deadline = time.monotonic() + timeout_seconds
                while interrupted is None and child.poll() is None:
                    remaining = deadline - time.monotonic()
                    if remaining <= 0:
                        timed_out = True
                        print(
                            f"Native simulator QA: interaction timed out after {timeout_seconds:g}s",
                            file=sys.stderr,
                        )
                        break
                    time.sleep(min(remaining, 0.05))
        finally:
            try:
                if child is not None:
                    stop_job(child)
            finally:
                try:
                    live = app_pids(executable)
                    # A failed launch command can still have started this previously stopped App.
                    if launched_pid in live or (launched_pid is None and len(live) == 1):
                        owned_pid = launched_pid if launched_pid is not None else next(iter(live))
                        simctl(device, "terminate", BUNDLE_ID)
                        deadline = time.monotonic() + 2
                        while owned_pid in app_pids(executable):
                            if time.monotonic() >= deadline:
                                raise RuntimeError("Trip.XO is still running after simulator teardown")
                            time.sleep(0.05)
                finally:
                    for signum, handler in previous_handlers.items():
                        signal.signal(signum, handler)

        if interrupted is not None:
            return 128 + interrupted
        if timed_out:
            return 124
        return child.returncode if child.returncode >= 0 else 128 - child.returncode


def positive_seconds(value):
    try:
        seconds = float(value)
    except ValueError:
        seconds = 0
    if not math.isfinite(seconds) or seconds <= 0:
        raise argparse.ArgumentTypeError("timeout must be a finite positive number of seconds")
    return seconds


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--timeout", type=positive_seconds, required=True, metavar="SECONDS")
    parser.add_argument("device", type=lambda value: str(UUID(value)).upper())
    parser.add_argument("command", nargs=argparse.REMAINDER)
    args = parser.parse_args()
    command = args.command[1:] if args.command[:1] == ["--"] else args.command
    if not command:
        parser.error("provide a QA command")
    try:
        return run(args.device, command, args.timeout)
    except (OSError, RuntimeError, subprocess.SubprocessError) as error:
        print(f"Native simulator QA: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())

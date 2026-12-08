import os
from pathlib import Path
import plistlib
import signal
import subprocess
import sys
import tempfile
import time
import unittest


RUNNER = Path(__file__).with_name("run-native-simulator-qa.py")
DEVICE = "53EEAFC8-9B2F-4050-8E3F-D1AC5933142A"


class NativeSimulatorQATest(unittest.TestCase):
    def setUp(self):
        fixture = tempfile.TemporaryDirectory()
        self.addCleanup(fixture.cleanup)
        self.root = Path(fixture.name)
        self.app = self.root / "Simulator A" / "OTRMobile.app"
        self.app.mkdir(parents=True)
        (self.app / "Info.plist").write_bytes(
            plistlib.dumps({"CFBundleExecutable": "OTRMobile"})
        )
        self.live = self.root / "live"
        self.events = self.root / "events"
        self.env = {
            **os.environ,
            "PATH": f"{self.root}:{os.environ['PATH']}",
            "TMPDIR": str(self.root),
            "QA_FIXTURE": str(self.root),
        }
        self.fake_executable("xcrun", rf"""
import os, sys
from pathlib import Path
root = Path(os.environ["QA_FIXTURE"])
_, cli, action, device, bundle, *extra = sys.argv
assert cli == "simctl" and device == "{DEVICE}" and bundle == "art.xoery.otr"
assert extra == (["app"] if action == "get_app_container" else [])
with (root / "events").open("a") as events:
    events.write(action + "\n")
if action == "get_app_container":
    print(root / "Simulator A" / "OTRMobile.app")
elif action == "launch":
    (root / "live").touch()
    if os.environ.get("QA_LAUNCH_FAILED"):
        sys.exit(4)
    print("art.xoery.otr: 4321")
elif action == "terminate":
    (root / "live").unlink()
else:
    raise AssertionError(action)
""")
        self.fake_executable("ps", """
import os
from pathlib import Path
root = Path(os.environ["QA_FIXTURE"])
print("  1234", root / "Simulator B" / "OTRMobile.app" / "OTRMobile")
if (root / "live").exists():
    print("  4321", root / "Simulator A" / "OTRMobile.app" / "OTRMobile")
""")

    def fake_executable(self, name, body):
        path = self.root / name
        path.write_text(f"#!{sys.executable}\n{body}")
        path.chmod(0o700)

    def command(self, script, timeout_seconds=5):
        return [
            sys.executable, str(RUNNER), "--timeout", str(timeout_seconds),
            DEVICE.lower(), "--", sys.executable, "-c", script,
        ]

    def invoke(self, script, env=None, timeout_seconds=5):
        return subprocess.run(
            self.command(script, timeout_seconds),
            env=env or self.env,
            capture_output=True,
            timeout=10,
        )

    def test_success_and_task_failure_terminate_only_owned_app(self):
        for status in (0, 7):
            result = self.invoke(f"raise SystemExit({status})")
            self.assertEqual(result.returncode, status, result.stderr)
            self.assertFalse(self.live.exists())
        self.assertEqual(
            self.events.read_text().splitlines(), ["get_app_container", "launch", "terminate"] * 2
        )

    def test_refuses_preexisting_app(self):
        self.live.touch()
        self.assertEqual(self.invoke("raise AssertionError").returncode, 1)
        self.assertTrue(self.live.exists())
        self.assertEqual(self.events.read_text().splitlines(), ["get_app_container"])

    def test_failed_launch_that_started_app_still_cleans_up(self):
        result = self.invoke("raise AssertionError", {**self.env, "QA_LAUNCH_FAILED": "1"})
        self.assertEqual(result.returncode, 1)
        self.assertFalse(self.live.exists())
        self.assertEqual(
            self.events.read_text().splitlines(), ["get_app_container", "launch", "terminate"]
        )

    def background_job(self):
        ready = self.root / "ready"
        stopped = self.root / "stopped"
        background = (
            "import pathlib,signal,time,sys\n"
            f"def stop(*_):\n pathlib.Path({str(stopped)!r}).touch()\n sys.exit(0)\n"
            "signal.signal(signal.SIGTERM, stop)\n"
            f"pathlib.Path({str(ready)!r}).touch()\ntime.sleep(30)"
        )
        script = (
            "import subprocess,sys,time\n"
            f"subprocess.Popen([sys.executable, '-c', {background!r}])\n"
            "time.sleep(30)"
        )
        return script, ready, stopped

    def test_timeout_closes_runner_group_and_releases_device(self):
        script, ready, stopped = self.background_job()
        result = self.invoke(script, timeout_seconds=2)
        self.assertEqual(result.returncode, 124, result.stderr)
        self.assertIn(b"interaction timed out after 2s", result.stderr)
        self.assertTrue(ready.exists())
        self.assertTrue(stopped.exists())
        self.assertFalse(self.live.exists())
        self.assertEqual(self.invoke("pass").returncode, 0)

    def test_invalid_timeout_does_not_start_device_work(self):
        for timeout in ("0", "-1", "inf", "nan"):
            result = self.invoke("raise AssertionError", timeout_seconds=timeout)
            self.assertEqual(result.returncode, 2, result.stderr)
            self.assertIn(b"finite positive number of seconds", result.stderr)
        self.assertFalse(self.events.exists())

    def test_termination_closes_runner_group_and_releases_device(self):
        script, ready, stopped = self.background_job()
        job = subprocess.Popen(
            self.command(script, timeout_seconds=20),
            env=self.env,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        try:
            deadline = time.monotonic() + 5
            while not ready.exists() and job.poll() is None and time.monotonic() < deadline:
                time.sleep(0.05)
            self.assertTrue(ready.exists())
            second = self.invoke("raise AssertionError")
            self.assertEqual(second.returncode, 1)
            self.assertIn(b"already has an active QA runner", second.stderr)
            self.assertTrue(self.live.exists())
        finally:
            if job.poll() is None:
                job.send_signal(signal.SIGTERM)
            _, stderr = job.communicate(timeout=10)
        self.assertEqual(job.returncode, 143, stderr)
        self.assertTrue(stopped.exists())
        self.assertFalse(self.live.exists())
        self.assertEqual(self.invoke("pass").returncode, 0)


if __name__ == "__main__":
    unittest.main()

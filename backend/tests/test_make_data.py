"""`make data` and the rainfall refresh (SA8.5): a failed download warns, a failed build stops. No network:
`uv` is a stand-in script."""

import os
import shutil
import stat
import subprocess
from pathlib import Path

import pytest

from firecal.paths import REPO_ROOT
from firecal.stages.rain import table

pytestmark = pytest.mark.skipif(not (shutil.which("make") and shutil.which("timeout")), reason="needs make")


def make_data(tmp_path: Path, failing: str, extra: str = "exit 1", *args: str):
    uv = tmp_path / "uv"
    uv.write_text(
        f'#!/bin/sh\necho "uv $*" >> "{tmp_path}/calls"\ncase "$*" in *"{failing}"*) {extra};; esac\n'
    )
    uv.chmod(uv.stat().st_mode | stat.S_IEXEC)
    env = {k: v for k, v in os.environ.items() if k not in ("FIRMS_MAP_KEY", "GITHUB_ACTIONS", "MAKEFLAGS")}
    env["PATH"] = f"{tmp_path}{os.pathsep}{env['PATH']}"
    got = subprocess.run(
        ["make", "data", *args], cwd=REPO_ROOT, env=env, capture_output=True, text=True, timeout=60
    )
    return got, (tmp_path / "calls").read_text()


@pytest.mark.parametrize(
    ("extra", "args"), [("exit 1", ()), ("sleep 20", ("RAIN_TIMEOUT=1s",))], ids=["error", "timeout"]
)
def test_a_failed_rain_download_warns_and_builds_with_what_there_is(tmp_path, extra, args):
    got, calls = make_data(tmp_path, "rain download", extra, *args)
    assert got.returncode == 0, got.stderr
    assert "WARNING: CHIRPS download failed" in got.stdout
    assert "firecal rain build" in calls


def test_a_failed_rain_build_fails(tmp_path):
    got, _ = make_data(tmp_path, "rain build")
    assert got.returncode != 0


def test_a_build_without_any_month_leaves_no_table(tmp_path):
    table.build(tmp_path / "no-raw", tmp_path / "out")
    assert not table.read_index(tmp_path / "out")  # `publish export` then exports without rain

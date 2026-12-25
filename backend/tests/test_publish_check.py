"""`firecal publish check` (SA8.2): one failing and one passing case per rule, on small synthetic trees."""

import json
from pathlib import Path

import httpx
import pytest
from typer.testing import CliRunner

from firecal.cli import app
from firecal.stages.publish import check as chk

PROVINCES = ("p-a", "p-b")
SCALES = ("viirs_eq", "modis_eq")
BASE_URL = "https://example.test/data"


def months(start: str, end: str) -> list[str]:
    a, b = chk.month_index(start), chk.month_index(end)
    return [chk.month_label(i) for i in range(a, b + 1)]


def make_tree(root: Path, end: str = "2025-03", start: str = "2022-01", value: float = 100.0) -> Path:
    write(
        root / "manifest.json",
        {"version": 1, "calibration_version": "sf-1", "period": {"start": start, "end": end}},
    )
    areas = [{"id": p, "kind": "province"} for p in PROVINCES]
    write(root / "areas.json", {"areas": [*areas, {"id": "d-a-x", "kind": "department"}]})
    for p in PROVINCES:
        for scale in SCALES:
            rows = [
                {"year": int(m[:4]), "month": int(m[5:]), "viirs_eq": value, "modis_eq": value}
                for m in months(start, end)
            ]
            write(root / "calendar" / p / f"{scale}.json", {"scale": scale, "months": rows})
    write(root / "detections" / end / "index.json", {"month": end, "tiles": {"-35_-65": 3}})
    return root


def write(path: Path, obj) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj), encoding="utf-8")


def read(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def set_values(root: Path, month: str, value, provinces=PROVINCES, scales=SCALES) -> None:
    for p in provinces:
        for scale in scales:
            path = root / "calendar" / p / f"{scale}.json"
            cal = read(path)
            for row in cal["months"]:
                if f"{row['year']:04d}-{row['month']:02d}" == month:
                    row[scale] = value
            write(path, cal)


@pytest.fixture
def trees(tmp_path):
    return make_tree(tmp_path / "new"), make_tree(tmp_path / "pub")


def run(new: Path, pub: Path, **kw) -> chk.Report:
    return chk.run_check(new, str(pub), **kw)


def status(report: chk.Report) -> dict[str, str]:
    return {r.rule: r.status for r in report.results}


def assert_only_fails(report: chk.Report, *rules: str) -> None:
    assert {r for r, s in status(report).items() if s == "FAIL"} == set(rules)
    assert not report.ok


def test_identical_trees_pass(trees):
    report = run(*trees)
    assert report.ok
    assert status(report) == dict.fromkeys(
        ("Reference", "Export", "Period", "Calibration", "Areas", "History", "New months", "Rain",
         "Burned area", "Rain files", "Burned files", "Detections", "Size"),
        "PASS",
    )  # fmt: skip


def test_a_refresh_with_one_new_month_passes(tmp_path):
    new = make_tree(tmp_path / "new", end="2025-04")
    assert run(new, make_tree(tmp_path / "pub")).ok


@pytest.mark.parametrize(("end", "start"), [("2025-02", "2022-01"), ("2025-03", "2022-02")])
def test_period_fails(tmp_path, end, start):
    new = make_tree(tmp_path / "new", end=end, start=start)
    report = run(new, make_tree(tmp_path / "pub"))
    assert status(report)["Period"] == "FAIL"
    assert not report.ok


def test_calibration_fails(trees):
    new, pub = trees
    write(new / "manifest.json", read(new / "manifest.json") | {"calibration_version": "sf-2"})
    assert_only_fails(run(new, pub), "Calibration")


def test_areas_fails(trees):
    new, pub = trees
    areas = read(new / "areas.json")["areas"]
    write(new / "areas.json", {"areas": [a for a in areas if a["id"] != "d-a-x"]})
    assert_only_fails(run(new, pub), "Areas")


@pytest.mark.parametrize("scale", SCALES)
def test_history_national_above_1_percent_fails(trees, scale):
    new, pub = trees
    set_values(new, "2023-05", 103.0, provinces=("p-a",), scales=(scale,))  # national 1.5 %
    assert_only_fails(run(new, pub), "History")


def test_history_within_tolerance_passes(trees):
    new, pub = trees
    set_values(new, "2023-05", 101.0)  # national 1 %, not above
    assert run(new, pub).ok


def test_history_province_needs_both_thresholds(tmp_path):
    new, pub = make_tree(tmp_path / "new"), make_tree(tmp_path / "pub")
    # 15 hot spots on 100 is above 5 % but not above 20; national kept equal by the other province
    set_values(new, "2023-05", 115.0, provinces=("p-a",))
    set_values(new, "2023-05", 85.0, provinces=("p-b",))
    assert run(new, pub).ok
    set_values(new, "2023-05", 125.0, provinces=("p-a",))
    set_values(new, "2023-05", 75.0, provinces=("p-b",))
    assert_only_fails(run(new, pub), "History")


def test_history_ignores_the_last_11_months(trees):
    new, pub = trees
    set_values(new, "2024-04", 500.0)  # published end 2025-03: 11 months before
    assert run(new, pub).ok
    set_values(new, "2024-03", 500.0)  # 12 months before
    assert_only_fails(run(new, pub), "History")


def test_history_null_in_the_new_export_fails_and_null_in_published_is_skipped(trees):
    new, pub = trees
    set_values(pub, "2023-05", None)
    assert run(new, pub).ok
    set_values(new, "2023-06", None)
    assert_only_fails(run(new, pub), "History")


def test_history_month_absent_from_new_calendar_fails(trees):
    new, pub = trees
    path = new / "calendar" / "p-a" / "viirs_eq.json"
    cal = read(path)
    cal["months"] = [r for r in cal["months"] if (r["year"], r["month"]) != (2023, 5)]
    write(path, cal)
    assert_only_fails(run(new, pub), "History")


@pytest.mark.parametrize(("value", "ok"), [(300.0, True), (301.0, False), (0.0, False), (None, False)])
def test_new_months(tmp_path, value, ok):
    new = make_tree(tmp_path / "new", end="2025-04")
    set_values(new, "2025-04", value)
    report = run(new, make_tree(tmp_path / "pub"))
    assert status(report)["New months"] == ("PASS" if ok else "FAIL")
    assert report.ok is ok


def test_detections_fails_without_the_newest_month(trees):
    new, pub = trees
    (new / "detections" / "2025-03" / "index.json").unlink()
    assert_only_fails(run(new, pub), "Detections")


def test_detections_fails_with_empty_tiles(trees):
    new, pub = trees
    write(new / "detections" / "2025-03" / "index.json", {"month": "2025-03", "tiles": {}})
    assert_only_fails(run(new, pub), "Detections")


def test_size_fails_on_count_and_on_a_big_file(trees, monkeypatch):
    new, pub = trees
    n = sum(p.is_file() for p in new.rglob("*"))
    monkeypatch.setattr(chk, "MAX_FILES", n)
    assert run(new, pub).ok
    monkeypatch.setattr(chk, "MAX_FILES", n - 1)
    assert_only_fails(run(new, pub), "Size")
    monkeypatch.setattr(chk, "MAX_FILES", n + 10)
    monkeypatch.setattr(chk, "MAX_FILE_BYTES", 1000)
    (new / "big.bin").write_bytes(b"x" * 1001)
    assert_only_fails(run(new, pub), "Size")


def test_size_is_counted_on_the_site_when_given(trees, tmp_path, monkeypatch):
    new, pub = trees
    site = tmp_path / "site"
    site.mkdir()
    (site / "big.js").write_bytes(b"x" * 1001)
    monkeypatch.setattr(chk, "MAX_FILE_BYTES", 1000)
    assert_only_fails(run(new, pub, site=site), "Size")


def test_accept_changes_reports_but_does_not_block(trees):
    new, pub = trees
    write(new / "manifest.json", read(new / "manifest.json") | {"calibration_version": "sf-2"})
    report = run(new, pub, accept_changes=True)
    assert report.ok
    assert status(report)["Calibration"] == "WAIVED"


def test_accept_changes_never_waives_size(trees, monkeypatch):
    new, pub = trees
    monkeypatch.setattr(chk, "MAX_FILES", 1)
    report = run(new, pub, accept_changes=True)
    assert_only_fails(report, "Size")


def test_malformed_new_calendar_fails_even_with_accept_changes(trees):
    new, pub = trees
    write(new / "calendar" / "p-a" / "viirs_eq.json", {"months": [{"year": 2022}]})
    report = run(new, pub, accept_changes=True)
    assert_only_fails(report, "Export")
    assert status(report)["History"] == "SKIP"


def test_malformed_published_calendar_fails(trees):
    new, pub = trees
    (pub / "calendar" / "p-a" / "viirs_eq.json").write_text("{not json", encoding="utf-8")
    assert_only_fails(run(new, pub), "Reference")


def test_missing_published_directory_fails(trees, tmp_path):
    new, _ = trees
    assert_only_fails(run(new, tmp_path / "nothing"), "Reference")


def http_client(pub: Path, override=None) -> httpx.Client:
    def handler(request: httpx.Request) -> httpx.Response:
        if override is not None and (response := override(request)) is not None:
            return response
        path = pub / request.url.path.removeprefix("/data/")
        if not path.is_file():
            return httpx.Response(404)
        return httpx.Response(200, content=path.read_bytes())

    return httpx.Client(transport=httpx.MockTransport(handler))


def run_http(new: Path, client: httpx.Client) -> chk.Report:
    return chk.run_check(new, BASE_URL, client=client, backoff=0)


def test_published_url_passes(trees):
    new, pub = trees
    assert run_http(new, http_client(pub)).ok


@pytest.mark.parametrize(
    "response",
    [
        httpx.Response(200, text="<!doctype html><title>x</title>", headers={"content-type": "text/html"}),
        httpx.Response(404),
    ],
    ids=["html-200", "404"],
)
def test_published_bad_answer_fails(trees, response):
    new, pub = trees

    def override(request):
        return response if request.url.path.endswith("p-b/modis_eq.json") else None

    report = run_http(new, http_client(pub, override))
    assert_only_fails(report, "Reference")
    assert "p-b/modis_eq.json" in report.results[0].detail


def test_network_error_fails_after_retries(trees):
    new, pub = trees
    calls = []

    def override(request):
        calls.append(request.url.path)
        raise httpx.ConnectError("boom", request=request)

    assert_only_fails(run_http(new, http_client(pub, override)), "Reference")
    assert len(calls) == chk.ATTEMPTS


def test_transient_error_is_retried(trees):
    new, pub = trees
    seen: set[str] = set()

    def override(request):
        if request.url.path not in seen:
            seen.add(request.url.path)
            return httpx.Response(503)
        return None

    assert run_http(new, http_client(pub, override)).ok


def test_cli_exit_code_and_summary(trees, tmp_path):
    new, pub = trees
    summary = tmp_path / "summary.md"
    args = ["publish", "check", "--new", str(new), "--published", str(pub), "--summary", str(summary)]
    result = CliRunner().invoke(app, args)
    assert result.exit_code == 0, result.output
    assert "PASS" in result.output
    assert "| Rule | Result | Detail |" in summary.read_text(encoding="utf-8")

    write(new / "manifest.json", read(new / "manifest.json") | {"calibration_version": "sf-2"})
    assert CliRunner().invoke(app, args).exit_code == 1
    waived = CliRunner().invoke(app, [*args, "--accept-changes"])
    assert waived.exit_code == 0
    assert "WAIVED" in waived.output


def test_a_value_that_is_not_finite_fails(trees):
    new, pub = trees
    set_values(new, "2025-03", float("nan"))  # json writes NaN, and json.loads reads it back
    assert_only_fails(run(new, pub), "Export")


def test_a_recent_month_that_vanished_fails_but_a_revised_one_passes(trees):
    new, pub = trees
    set_values(new, "2025-02", 40.0)
    assert run(new, pub).ok
    set_values(new, "2025-02", None, provinces=("p-a",))
    assert_only_fails(run(new, pub), "History")

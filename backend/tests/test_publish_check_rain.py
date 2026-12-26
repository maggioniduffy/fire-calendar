"""`firecal publish check` and the rainfall files (SA8.5), on small synthetic trees."""

from pathlib import Path

import httpx
import pytest
from test_publish_check import BASE_URL, PROVINCES, make_tree, months, read, status, write

from firecal.stages.publish import check as chk

AREAS = (*PROVINCES, "d-a-x")


def add_rain(root: Path, end: str = "2025-03", start: str = "2022-01", mm: float = 100.0) -> Path:
    n = len(months(start, end))
    manifest = read(root / "manifest.json")
    write(
        root / "manifest.json",
        manifest | {"rain": {"available": True, "period": {"start": start, "end": end}}},
    )
    for a in AREAS:
        write(
            root / "rain" / f"{a}.json",
            {
                "period": {"start": start, "end": end},
                "mm": [mm] * n,
                "spi3": {"values": [None, *[0.1] * (n - 1)]},
                "spi6": {"values": [0.2] * n},
            },
        )
    return root


def set_mm(root: Path, month: str, value, areas=PROVINCES) -> None:
    for a in areas:
        f = read(root / "rain" / f"{a}.json")
        f["mm"][chk.month_index(month) - chk.month_index(f["period"]["start"])] = value
        write(root / "rain" / f"{a}.json", f)


@pytest.fixture
def trees(tmp_path):
    return add_rain(make_tree(tmp_path / "new")), add_rain(make_tree(tmp_path / "pub"))


def run(new, pub, **kw):
    return chk.run_check(new, str(pub), **kw)


def failed(report) -> set[str]:
    return {r for r, s in status(report).items() if s == "FAIL"}


def test_same_rainfall_and_a_new_month_pass(tmp_path, trees):
    assert run(*trees).ok
    new = add_rain(make_tree(tmp_path / "later"), end="2025-04")
    assert run(new, trees[1]).ok


def test_adding_rain_where_the_live_site_has_none_passes(tmp_path):
    report = run(add_rain(make_tree(tmp_path / "new")), make_tree(tmp_path / "pub"))
    assert report.ok and status(report)["Rain"] == "PASS"


def test_rain_that_disappears_fails(tmp_path):
    report = run(make_tree(tmp_path / "new"), add_rain(make_tree(tmp_path / "pub")))
    assert failed(report) == {"Rain"}
    accepted = run(tmp_path / "new", tmp_path / "pub", accept_changes=True)
    assert accepted.ok and status(accepted)["Rain"] == "WAIVED"


@pytest.mark.parametrize(
    ("value", "fails"),
    [(104.0, True), (101.0, False), (None, True)],  # total of two provinces: 2 %, 0.5 %, vanished
)
def test_history(trees, value, fails):
    new, pub = trees
    set_mm(new, "2023-05", value)
    assert (failed(run(new, pub)) == {"Rain"}) is fails


def test_one_province_needs_more_than_5_percent_and_5_mm(tmp_path):
    new = add_rain(make_tree(tmp_path / "new"), mm=10.0)
    pub = add_rain(make_tree(tmp_path / "pub"), mm=10.0)
    set_mm(new, "2023-05", 14.0, areas=("p-a",))
    report = run(new, pub)
    assert "p-a" not in next(r.detail for r in report.results if r.rule == "Rain")  # only the total
    set_mm(new, "2023-05", 16.0, areas=("p-a",))
    assert "p-a: 10 -> 16 mm" in next(r.detail for r in run(new, pub).results if r.rule == "Rain")


def test_recent_months_may_change(trees):
    new, pub = trees
    set_mm(new, "2025-01", 150.0)
    assert run(new, pub).ok


@pytest.mark.parametrize(("end", "start"), [("2025-02", "2022-01"), ("2025-03", "2022-02")])
def test_period_must_not_go_backwards(tmp_path, end, start):
    new = add_rain(make_tree(tmp_path / "new"), end=end, start=start)
    assert failed(run(new, add_rain(make_tree(tmp_path / "pub")))) == {"Rain"}


@pytest.mark.parametrize(
    "content",
    [None, "<html>", '{"period":{"start":"2022-01","end":"2025-03"},"mm":[NaN]}', '{"mm":[1]}'],
)
def test_missing_or_unreadable_new_rain_file_is_never_waived(trees, content):
    new, pub = trees
    path = new / "rain" / "d-a-x.json"
    path.unlink() if content is None else path.write_text(content)
    for accept in (False, True):
        report = run(new, pub, accept_changes=accept)
        assert failed(report) == {"Rain files"} and not report.ok


@pytest.mark.parametrize("bad", [float("nan"), "12", -1.0])
def test_bad_values_fail(trees, bad):
    new, pub = trees
    set_mm(new, "2024-07", bad, areas=("d-a-x",))
    assert failed(run(new, pub)) == {"Rain files"}


def test_unreadable_published_rain_fails_closed_over_http(trees):
    new, pub = trees

    def handler(request: httpx.Request) -> httpx.Response:
        rel = request.url.path.removeprefix("/data/")
        if rel == "rain/p-a.json":
            return httpx.Response(200, text="<html>not found</html>")
        return httpx.Response(200, content=(pub / rel).read_bytes())

    client = httpx.Client(transport=httpx.MockTransport(handler))
    report = chk.run_check(new, BASE_URL, client=client, backoff=0)
    assert failed(report) == {"Rain"}


@pytest.mark.parametrize("published", [True, False])
def test_truncated_rain_fails_even_the_first_time(tmp_path, published):
    new = add_rain(make_tree(tmp_path / "new"), end="2024-06")  # the calendar ends in 2025
    pub = make_tree(tmp_path / "pub")
    assert failed(run(new, add_rain(pub, end="2024-05") if published else pub)) == {"Rain"}

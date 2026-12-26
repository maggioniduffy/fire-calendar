"""`firecal publish check` and the burned-area files (SA8.7), on small synthetic trees."""

from pathlib import Path

import pytest
from test_publish_check import PROVINCES, make_tree, months, read, status, write

from firecal.stages.publish import check as chk

AREAS = (*PROVINCES, "d-a-x")


def add_burned(root: Path, end: str = "2025-02", start: str = "2022-01", changed: dict | None = None) -> Path:
    period = {"start": start, "end": end}
    manifest = read(root / "manifest.json")
    write(root / "manifest.json", manifest | {"burned": {"available": True, "period": period}})
    km2 = [(changed or {}).get(m, 12.5) for m in months(start, end)]
    for a in AREAS:
        write(root / "burned" / f"{a}.json", {"period": period, "km2": km2})
    return root


def run(new: Path, pub: Path, **kw):
    report = chk.run_check(new, str(pub), **kw)
    return report, {r for r, s in status(report).items() if s == "FAIL"}


@pytest.fixture
def pub(tmp_path):
    return add_burned(make_tree(tmp_path / "pub"))


def test_first_publication_same_table_and_a_new_month_pass(tmp_path, pub):
    assert run(pub, make_tree(tmp_path / "old"))[0].ok
    assert run(pub, pub)[0].ok
    assert run(add_burned(make_tree(tmp_path / "new"), end="2025-03"), pub)[0].ok


def test_disappearing_fails_unless_accepted(tmp_path, pub):
    new = make_tree(tmp_path / "new")
    assert run(new, pub)[1] == {"Burned area"}
    assert run(new, pub, accept_changes=True)[0].ok


@pytest.mark.parametrize(
    "kw",
    [
        {"end": "2025-01"},
        {"start": "2022-02"},
        {"changed": {"2024-08": 13.0}},
        {"changed": {"2025-02": None}},
    ],
)
def test_published_months_do_not_change(tmp_path, pub, kw):
    assert run(add_burned(make_tree(tmp_path / "new"), **kw), pub)[1] == {"Burned area"}


def test_a_month_without_value_may_get_one(tmp_path, pub):
    old = add_burned(make_tree(tmp_path / "old"), changed={"2024-08": None})
    assert run(pub, old)[0].ok


@pytest.mark.parametrize("content", [None, "<html>", '{"km2":[1]}'])
def test_unreadable_new_file_is_never_waived(tmp_path, pub, content):
    new = add_burned(make_tree(tmp_path / "new"))
    path = new / "burned" / "d-a-x.json"
    path.unlink() if content is None else path.write_text(content)
    assert run(new, pub, accept_changes=True)[1] == {"Burned files"}

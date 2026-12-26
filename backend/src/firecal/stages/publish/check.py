"""`firecal publish check` (SA8.2): compare a fresh static export with the published one before deploying.

Reads `manifest.json`, `areas.json` and the province calendars of both sides, plus the detections index of the
newest month of the new export. When the manifest announces rainfall or burned area it also reads every area's
file of that layer in the new export and the province ones of the published site. It fails
closed: anything missing, unreadable or not JSON is a failure.
"""

import json
import math
import re
import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, replace
from pathlib import Path

import httpx

from firecal.stages.publish.export import SCALES

# A priori thresholds (plan/08-backlog.md, SA8.2), not fitted.
HISTORY_LAG_MONTHS = 12  # months at least this long before the published end are compared
NATIONAL_REL_TOL = 0.01
PROVINCE_REL_TOL = 0.05
PROVINCE_ABS_TOL = 20.0  # hot spots; a province fails only above both tolerances
NEW_MONTH_MAX_RATIO = 3.0
# Rainfall history (SA8.5): the relative tolerances above; a province fails only above 5 % and 5 mm.
RAIN_PROVINCE_ABS_TOL_MM = 5.0
# CHIRPS final takes about a month: rainfall that ends further behind the calendar is a truncated table.
RAIN_MAX_LAG_MONTHS = 6
MAX_FILES = 20_000
MAX_FILE_BYTES = 25_000_000

CONCURRENCY = 6
TIMEOUT_S = 30.0
ATTEMPTS = 3
BACKOFF_S = 2.0

# Burned area (SA8.7) comes from a committed table: published months only change with a deliberate update.
BURNED_TOL_KM2 = 0.02
NEVER_WAIVED = ("Export", "Rain files", "Burned files", "Size")
_ID = re.compile(r"[a-z0-9-]+")
_MONTH = re.compile(r"(\d{4})-(0[1-9]|1[0-2])")

Values = dict[int, float | None]  # month index -> value; None means "no data"


class ReadError(Exception):
    pass


def month_index(label: str) -> int:
    m = _MONTH.fullmatch(label) if isinstance(label, str) else None
    if not m:
        raise ReadError(f"not a YYYY-MM month: {label!r}")
    return int(m[1]) * 12 + int(m[2]) - 1


def month_label(index: int) -> str:
    return f"{index // 12:04d}-{index % 12 + 1:02d}"


@dataclass
class Result:
    rule: str
    status: str  # PASS | FAIL | WAIVED | SKIP
    detail: str


@dataclass
class Report:
    results: list[Result]

    @property
    def ok(self) -> bool:
        return all(r.status in ("PASS", "WAIVED") for r in self.results)

    def lines(self) -> list[str]:
        return [f"{r.status:<6} {r.rule}: {r.detail}" for r in self.results]

    def markdown(self) -> str:
        rows = [f"| {r.rule} | {r.status} | {r.detail.replace('|', '/')} |" for r in self.results]
        verdict = "publish" if self.ok else "do not publish"
        return "\n".join(
            [f"### Publish check: {verdict}", "", "| Rule | Result | Detail |", "|---|---|---|", *rows, ""]
        )


# --- reading -----------------------------------------------------------------------------------------------

Reader = Callable[[str], object]


def _parse(rel: str, content: bytes):
    try:
        return json.loads(content)
    except ValueError as exc:
        raise ReadError(f"{rel}: not JSON") from exc


def _dir_reader(root: Path) -> Reader:
    def read(rel: str):
        try:
            content = (root / rel).read_bytes()
        except OSError as exc:
            raise ReadError(f"{rel}: cannot read ({exc.strerror})") from exc
        return _parse(rel, content)

    return read


def _url_reader(base: str, client: httpx.Client, backoff: float) -> Reader:
    def read(rel: str):
        url = f"{base.rstrip('/')}/{rel}"
        error = ""
        for attempt in range(ATTEMPTS):
            if attempt:
                time.sleep(backoff * attempt)
            try:
                response = client.get(url)
            except httpx.HTTPError as exc:
                error = f"{type(exc).__name__}: {exc}"
                continue
            if response.status_code == 200:
                return _parse(rel, response.content)
            error = f"HTTP {response.status_code}"
            if response.status_code != 429 and response.status_code < 500:
                break
        raise ReadError(f"{rel}: {error}")

    return read


@dataclass
class Side:
    start: int
    end: int
    calibration: str
    areas: set[str]
    provinces: list[str]
    values: dict[str, dict[str, Values]]  # scale -> province id -> month -> value
    rain: tuple[int, int] | None  # months of the rainfall the manifest announces; None: none
    burned: tuple[int, int] | None = None  # the same for burned area


def _values(rel: str, payload, scale: str) -> Values:
    try:
        out: Values = {}
        for row in payload["months"]:
            value = row[scale]
            if value is not None and (isinstance(value, bool) or not isinstance(value, int | float)):
                raise ReadError(f"{rel}: {scale} is not a number")
            if value is not None and not math.isfinite(value):
                raise ReadError(f"{rel}: {scale} is not finite")  # NaN would pass every comparison below
            out[month_index(f"{row['year']:04d}-{row['month']:02d}")] = value
    except (KeyError, TypeError, ValueError) as exc:
        raise ReadError(f"{rel}: malformed calendar ({type(exc).__name__}: {exc})") from exc
    if not out:
        raise ReadError(f"{rel}: malformed calendar (no months)")
    return out


def _layer_period(manifest: dict, layer: str) -> tuple[int, int] | None:
    block = manifest.get(layer)
    if block is None:
        return None
    try:
        if not block["available"]:
            return None
        start, end = month_index(block["period"]["start"]), month_index(block["period"]["end"])
    except (KeyError, TypeError) as exc:
        raise ReadError(f"manifest.json: malformed {layer} ({exc})") from exc
    if start > end:
        raise ReadError(f"manifest.json: malformed {layer} period")
    return start, end


def _series(rel: str, name: str, values: object, length: int) -> list:
    """A list of `length` finite numbers or nulls."""
    if not isinstance(values, list) or len(values) != length:
        raise ReadError(f"{rel}: {name} does not have {length} months")
    for v in values:
        if v is not None and (isinstance(v, bool) or not isinstance(v, int | float) or not math.isfinite(v)):
            raise ReadError(f"{rel}: {name} has a value that is not a finite number")
    return values


def _rain_file(read: Reader, area: str, period: tuple[int, int]) -> Values:
    """Monthly mm of `rain/{area}.json`, which must cover the announced period."""
    rel = f"rain/{area}.json"
    payload = read(rel)
    start, end = period
    length = end - start + 1
    try:
        own = (month_index(payload["period"]["start"]), month_index(payload["period"]["end"]))
        if own != period:
            raise ReadError(f"{rel}: period differs from the manifest")
        mm = _series(rel, "mm", payload["mm"], length)
        for key in ("spi3", "spi6"):
            _series(rel, key, payload[key]["values"], length)
    except (KeyError, TypeError) as exc:
        raise ReadError(f"{rel}: malformed rain ({type(exc).__name__}: {exc})") from exc
    if any(v is not None and v < 0 for v in mm):
        raise ReadError(f"{rel}: negative rainfall")
    return {start + i: v for i, v in enumerate(mm)}


def _burned_file(read: Reader, area: str, period: tuple[int, int]) -> Values:
    """Monthly km2 of `burned/{area}.json`, which must cover the announced period."""
    rel = f"burned/{area}.json"
    payload = read(rel)
    start, end = period
    try:
        own = (month_index(payload["period"]["start"]), month_index(payload["period"]["end"]))
        if own != period:
            raise ReadError(f"{rel}: period differs from the manifest")
        km2 = _series(rel, "km2", payload["km2"], end - start + 1)
    except (KeyError, TypeError) as exc:
        raise ReadError(f"{rel}: malformed burned area ({type(exc).__name__}: {exc})") from exc
    if any(v is not None and v < 0 for v in km2):
        raise ReadError(f"{rel}: negative burned area")
    return {start + i: v for i, v in enumerate(km2)}


def load_layer(
    read: Reader, areas: list[str], period: tuple[int, int], read_file=_rain_file
) -> tuple[dict[str, Values], list[str]]:
    """Monthly values per area, and the problems of the files that could not be used."""

    def one(area: str) -> tuple[str, Values | None, str]:
        try:
            return area, read_file(read, area, period), ""
        except ReadError as exc:
            return area, None, str(exc)

    with ThreadPoolExecutor(CONCURRENCY) as pool:
        got = list(pool.map(one, areas))
    return {a: v for a, v, _ in got if v is not None}, [e for _, _, e in got if e]


def load_side(read: Reader) -> Side:
    manifest = read("manifest.json")
    try:
        start = month_index(manifest["period"]["start"])
        end = month_index(manifest["period"]["end"])
        calibration = manifest["calibration_version"]
    except (KeyError, TypeError) as exc:
        raise ReadError(f"manifest.json: malformed ({exc})") from exc
    rain, burned = _layer_period(manifest, "rain"), _layer_period(manifest, "burned")
    if not isinstance(calibration, str) or not calibration:
        raise ReadError("manifest.json: no calibration_version")
    listing = read("areas.json")
    try:
        areas = {a["id"]: a["kind"] for a in listing["areas"]}
    except (KeyError, TypeError) as exc:
        raise ReadError(f"areas.json: malformed ({exc})") from exc
    provinces = sorted(i for i, kind in areas.items() if kind == "province")
    if not provinces or not all(isinstance(i, str) and _ID.fullmatch(i) for i in areas):
        raise ReadError("areas.json: no provinces or invalid ids")

    def calendar(key: tuple[str, str]) -> Values:
        scale, pid = key
        rel = f"calendar/{pid}/{scale}.json"
        return _values(rel, read(rel), scale)

    keys = [(s, p) for s in SCALES for p in provinces]
    # the first one alone: an unreachable site fails once instead of once per file
    first = calendar(keys[0])
    with ThreadPoolExecutor(CONCURRENCY) as pool:
        rest = list(pool.map(calendar, keys[1:]))
    values: dict[str, dict[str, Values]] = {s: {} for s in SCALES}
    for (scale, pid), v in zip(keys, [first, *rest], strict=True):
        values[scale][pid] = v
    return Side(start, end, calibration, set(areas), provinces, values, rain, burned)


# --- rules -------------------------------------------------------------------------------------------------


def _result(rule: str, problems: list[str], summary: str) -> Result:
    if not problems:
        return Result(rule, "PASS", summary)
    shown = "; ".join(problems[:3]) + (f"; {len(problems) - 3} more" if len(problems) > 3 else "")
    return Result(rule, "FAIL", f"{shown} ({summary})")


def rule_period(new: Side, pub: Side) -> Result:
    problems = []
    if new.end < pub.end:
        problems.append("the series ends earlier than the published one")
    if new.start != pub.start:
        problems.append("the start month changed")
    span = lambda s: f"{month_label(s.start)}..{month_label(s.end)}"  # noqa: E731
    return _result("Period", problems, f"new {span(new)}, published {span(pub)}")


def rule_calibration(new: Side, pub: Side) -> Result:
    problems = [] if new.calibration == pub.calibration else ["calibration_version differs"]
    return _result("Calibration", problems, f"new {new.calibration}, published {pub.calibration}")


def rule_areas(new: Side, pub: Side) -> Result:
    missing = sorted(pub.areas - new.areas)
    return _result(
        "Areas",
        [f"missing {m}" for m in missing],
        f"{len(missing)} missing; new {len(new.areas)}, published {len(pub.areas)}",
    )


def rule_history(new: Side, pub: Side) -> Result:
    """Only months and values present in the published calendars; a value that vanished is a failure,
    also in the recent months whose values may still change."""
    last = pub.end - HISTORY_LAG_MONTHS
    problems: list[str] = []
    n_months, n_values, max_national = 0, 0, 0.0
    for scale in SCALES:
        both = [p for p in pub.provinces if p in new.values[scale]]
        months = sorted({m for p in both for m in pub.values[scale][p] if m <= last})
        for p in both:
            for m, old in sorted(pub.values[scale][p].items()):
                if m > last and old is not None and new.values[scale][p].get(m) is None:
                    problems.append(f"{scale} {month_label(m)} {p}: {old:g} published, no data now")
        for m in months:
            total_old, total_new = 0.0, 0.0
            compared = False
            for p in both:
                old = pub.values[scale][p].get(m)
                if old is None:
                    continue
                value = new.values[scale][p].get(m)
                if value is None:
                    problems.append(f"{scale} {month_label(m)} {p}: {old:g} published, no data now")
                    value = 0.0
                elif abs(value - old) > PROVINCE_REL_TOL * old and abs(value - old) > PROVINCE_ABS_TOL:
                    problems.append(f"{scale} {month_label(m)} {p}: {old:g} -> {value:g}")
                total_old += old
                total_new += value
                compared = True
                n_values += 1
            if not compared:
                continue
            n_months += 1
            diff = abs(total_new - total_old)
            rel = diff / total_old if total_old else (float("inf") if diff else 0.0)
            max_national = max(max_national, rel)
            if diff > NATIONAL_REL_TOL * total_old:
                problems.append(f"{scale} {month_label(m)} national: {total_old:g} -> {total_new:g}")
    if not n_months:
        problems.append("nothing to compare")
    return _result(
        "History",
        problems,
        f"{n_months} scale-months and {n_values} province values up to {month_label(last)}; "
        f"largest national difference {max_national:.3%}",
    )


def _national(side: Side, scale: str, month: int) -> float | None:
    values = [v for p in side.provinces if (v := side.values[scale][p].get(month)) is not None]
    return sum(values) if values else None


def rule_new_months(new: Side, pub: Side) -> Result:
    """Each month after the published end, against the same calendar month up to that end (new export)."""
    added = range(pub.end + 1, new.end + 1)
    problems: list[str] = []
    notes: list[str] = []
    for scale in SCALES:
        for m in added:
            total = _national(new, scale, m)
            earlier = [
                t for k in range(m - 12, new.start - 1, -12)
                if k <= pub.end and (t := _national(new, scale, k)) is not None
            ]  # fmt: skip
            label = f"{scale} {month_label(m)}"
            if total is None or total == 0:
                problems.append(f"{label}: {'no data' if total is None else 'zero'}")
                continue
            top = max(earlier, default=None)
            notes.append(f"{label} {total:.0f} (earlier max {'none' if top is None else f'{top:.0f}'})")
            if top is not None and total > NEW_MONTH_MAX_RATIO * top:
                problems.append(f"{label}: {total:g} is above {NEW_MONTH_MAX_RATIO:g} x {top:g}")
    summary = ", ".join(notes) if notes else f"{len(added)} months after the published end"
    return _result("New months", problems, summary)


def rule_rain_files(read_new: Reader, new: Side) -> Result:
    """Integrity of the new export: every area has a readable rain file when the manifest announces rain."""
    if new.rain is None:
        return Result("Rain files", "PASS", "no rainfall announced")
    _, problems = load_layer(read_new, sorted(new.areas), new.rain)
    summary = f"{len(new.areas) - len(problems)} of {len(new.areas)} areas with a readable rain file"
    return _result("Rain files", problems, summary)


def rule_rain(read_new: Reader, read_pub: Reader, new: Side, pub: Side) -> Result:
    """Rainfall must reach the present; once live it must stay, not go back and keep its history."""
    if new.rain is not None and new.end - new.rain[1] > RAIN_MAX_LAG_MONTHS:
        return Result(
            "Rain",
            "FAIL",
            f"rainfall ends in {month_label(new.rain[1])}, more than {RAIN_MAX_LAG_MONTHS} months behind",
        )
    if pub.rain is None:
        what = "rainfall is added" if new.rain else "no rainfall on either side"
        return Result("Rain", "PASS", what)
    span = lambda p: f"{month_label(p[0])}..{month_label(p[1])}"  # noqa: E731
    if new.rain is None:
        return Result(
            "Rain", "FAIL", f"rainfall {span(pub.rain)} is published and absent from the new export"
        )
    problems = []
    if new.rain[1] < pub.rain[1]:
        problems.append("the rainfall ends earlier than the published one")
    if new.rain[0] != pub.rain[0]:
        problems.append("the first rainfall month changed")
    old, unreadable = load_layer(read_pub, pub.provinces, pub.rain)
    now, _ = load_layer(read_new, pub.provinces, new.rain)  # unreadable new files: rule "Rain files"
    problems += [f"published {e}" for e in unreadable]
    last = pub.rain[1] - HISTORY_LAG_MONTHS
    totals: dict[int, list[float]] = {}
    n_values, max_national = 0, 0.0
    for p in sorted(old.keys() & now.keys()):
        for m, was in sorted(old[p].items()):
            if was is None:
                continue
            value = now[p].get(m)
            if value is None:
                problems.append(f"{month_label(m)} {p}: {was:g} mm published, no data now")
                continue
            if m > last:
                continue
            diff = abs(value - was)
            if diff > PROVINCE_REL_TOL * was and diff > RAIN_PROVINCE_ABS_TOL_MM:
                problems.append(f"{month_label(m)} {p}: {was:g} -> {value:g} mm")
            total = totals.setdefault(m, [0.0, 0.0])
            total[0] += was
            total[1] += value
            n_values += 1
    for m, (was, value) in sorted(totals.items()):
        diff = abs(value - was)
        rel = diff / was if was else (float("inf") if diff else 0.0)
        max_national = max(max_national, rel)
        if diff > NATIONAL_REL_TOL * was:
            problems.append(f"{month_label(m)} all provinces: {was:g} -> {value:g} mm")
    if not n_values:
        problems.append("no rainfall history to compare")
    return _result(
        "Rain",
        problems,
        f"new {span(new.rain)}, published {span(pub.rain)}; {n_values} province values up to "
        f"{month_label(last)}; largest total difference {max_national:.3%}",
    )


def rule_burned_files(read_new: Reader, new: Side) -> Result:
    if new.burned is None:
        return Result("Burned files", "PASS", "no burned area announced")
    _, problems = load_layer(read_new, sorted(new.areas), new.burned, _burned_file)
    summary = f"{len(new.areas) - len(problems)} of {len(new.areas)} areas with a readable burned-area file"
    return _result("Burned files", problems, summary)


def rule_burned(read_new: Reader, read_pub: Reader, new: Side, pub: Side) -> Result:
    """Burned area that is live must stay, not go back and keep every published month."""
    if pub.burned is None:
        what = "burned area is added" if new.burned else "no burned area on either side"
        return Result("Burned area", "PASS", what)
    if new.burned is None:
        return Result("Burned area", "FAIL", "burned area is published and absent from the new export")
    problems = []
    if new.burned[1] < pub.burned[1]:
        problems.append("the burned area ends earlier than the published one")
    if new.burned[0] != pub.burned[0]:
        problems.append("the first burned-area month changed")
    old, unreadable = load_layer(read_pub, pub.provinces, pub.burned, _burned_file)
    # Unreadable new files: rule "Burned files".
    now, _ = load_layer(read_new, pub.provinces, new.burned, _burned_file)
    problems += [f"published {e}" for e in unreadable]
    n_values = 0
    for p in sorted(old.keys() & now.keys()):
        for m, was in sorted(old[p].items()):
            if was is None:
                continue
            n_values += 1
            value = now[p].get(m)
            if value is None:
                problems.append(f"{month_label(m)} {p}: {was:g} km2 published, no data now")
            elif abs(value - was) > BURNED_TOL_KM2:
                problems.append(f"{month_label(m)} {p}: {was:g} -> {value:g} km2")
    if not n_values:
        problems.append("no burned-area history to compare")
    return _result("Burned area", problems, f"{n_values} province values kept")


def rule_detections(read_new: Reader, new: Side) -> Result:
    month = month_label(new.end)
    try:
        tiles = read_new(f"detections/{month}/index.json")["tiles"]
        count = sum(tiles.values())
    except (ReadError, KeyError, TypeError, AttributeError) as exc:
        return Result("Detections", "FAIL", f"no raw detections index for {month} ({exc})")
    problems = [] if count > 0 else [f"no raw detections in {month}"]
    return _result("Detections", problems, f"{count} raw detections in {month}")


def rule_size(root: Path) -> Result:
    sizes = [(p.stat().st_size, p) for p in root.rglob("*") if p.is_file()]
    if not sizes:
        return Result("Size", "FAIL", f"no files under {root}")
    biggest, path = max(sizes)
    problems = []
    if len(sizes) > MAX_FILES:
        problems.append(f"more than {MAX_FILES} files")
    problems += [
        f"{p.relative_to(root)} is above {MAX_FILE_BYTES} bytes" for s, p in sizes if s > MAX_FILE_BYTES
    ]
    return _result(
        "Size", problems, f"{len(sizes)} files; largest {biggest} bytes ({path.relative_to(root)})"
    )


def run_check(
    new_dir: Path,
    published: str,
    *,
    accept_changes: bool = False,
    site: Path | None = None,
    client: httpx.Client | None = None,
    backoff: float = BACKOFF_S,
) -> Report:
    """Every rule of SA8.2. `published` is a URL or a directory; `site` is what Size counts (default new)."""
    read_new = _dir_reader(Path(new_dir))
    loaded: dict[str, Side] = {}
    results: list[Result] = []

    def load(rule: str, read: Reader, what: str) -> None:
        try:
            side = load_side(read)
        except ReadError as exc:
            results.append(Result(rule, "FAIL", f"{what} unreadable: {exc}"))
            return
        loaded[rule] = side
        results.append(
            Result(rule, "PASS", f"{what}: {len(side.provinces)} provinces, {len(side.areas)} areas read")
        )

    own = client is None and published.startswith(("http://", "https://"))
    if published.startswith(("http://", "https://")):
        client = client or httpx.Client(timeout=TIMEOUT_S, follow_redirects=True)
        read_pub = _url_reader(published, client, backoff)
    else:
        read_pub = _dir_reader(Path(published))
    try:
        load("Reference", read_pub, f"published {published}")
        load("Export", read_new, f"new {new_dir}")

        new, pub = loaded.get("Export"), loaded.get("Reference")
        compare = (
            ("Period", rule_period),
            ("Calibration", rule_calibration),
            ("Areas", rule_areas),
            ("History", rule_history),
            ("New months", rule_new_months),
        )
        for name, rule in compare:
            if new is None or pub is None:
                results.append(Result(name, "SKIP", "not checked: a side is unreadable"))
            else:
                results.append(rule(new, pub))
        if new is None or pub is None:
            results.append(Result("Rain", "SKIP", "not checked: a side is unreadable"))
            results.append(Result("Burned area", "SKIP", "not checked: a side is unreadable"))
        else:
            results.append(rule_rain(read_new, read_pub, new, pub))
            results.append(rule_burned(read_new, read_pub, new, pub))
    finally:
        if own:
            client.close()
    if new is None:
        results.append(Result("Rain files", "SKIP", "not checked: the new export is unreadable"))
        results.append(Result("Burned files", "SKIP", "not checked: the new export is unreadable"))
        results.append(Result("Detections", "SKIP", "not checked: the new export is unreadable"))
    else:
        results.append(rule_rain_files(read_new, new))
        results.append(rule_burned_files(read_new, new))
        results.append(rule_detections(read_new, new))
    results.append(rule_size(Path(site if site is not None else new_dir)))

    if accept_changes:
        # a skipped rule follows its side: waived with an unreadable reference, not with a broken export
        results = [
            replace(r, status="WAIVED")
            if r.rule not in NEVER_WAIVED and (r.status == "FAIL" or (r.status == "SKIP" and new is not None))
            else r
            for r in results
        ]
    return Report(results)

"""Bands of known provinces and departments (SA8.3b): frozen file, route of each month, labels and notes.

The file `backend/calibrations/area-bands-{calibration_version}.json` is written once by
`firecal harmonize area-bands-freeze` and only read here (nothing is refitted). It needs nothing in `data/`.

An area is known when the set of 0.1 degree cell centres inside it equals the set of a province or department
of the validation: the same cells give the same estimates, so the same band and coverage apply. No id is taken
from the client, so a drawn polygon cannot claim to be a province, and the API and the static export decide
alike. Anything else keeps method A, unverified.

Provinces keep method A (`matrix.area_band`, numbers unchanged). Departments use the conformal bounds fitted
on department residuals (method B), applied to the estimate the calendar shows. `verified` of the payload is
about the monthly band (the one the site draws); every row also carries its own `verified` and `route`.
"""

import hashlib
import json
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

import numpy as np
import pandas as pd

from firecal.stages.harmonize.intervals import BinnedConformal
from firecal.stages.harmonize.series import (
    FROZEN_DIR,
    CalibrationIntegrityError,
    _binned_from_dict,
)

BAND_METHOD_AREA = "area_conformal"
# Routes validated by SA8.3, per scale of the estimate. Every other route is labelled unverified.
VALIDATED_ROUTE = {"viirs_eq": "modis_to_viirs", "modis_eq": "viirs_to_modis"}
# modis_eq chained from transferred NOAA-21: no calibrated band at all.
NO_BAND_ROUTE = "noaa21_chain"
MODIS_ROUTES = ("modis_to_viirs", "terra_to_viirs")


def cells_fingerprint(lat, lon) -> str:
    """sha256 of the sorted set of 0.1 degree cell centres."""
    la = np.round(np.asarray(lat, dtype="float64") * 100).astype(np.int64)
    lo = np.round(np.asarray(lon, dtype="float64") * 100).astype(np.int64)
    keys = np.sort((la + 9000) * 100_000 + (lo + 18000))
    return hashlib.sha256(keys.astype("<i8").tobytes()).hexdigest()


@dataclass(frozen=True)
class KnownArea:
    id: str
    kind: str
    coverage: dict  # {direction: {period: coverage or None}}


@dataclass(eq=False)
class AreaBands:
    calibration_version: str
    nominal: float
    min_area_coverage: float
    median_department_km2: float
    period: dict
    group_passes: dict  # {kind: {direction: {period: bool}}} for the method adopted for the kind
    binned: dict[tuple[str, str], BinnedConformal]  # (direction, period) -> department bounds
    areas: dict[str, KnownArea]  # cells fingerprint -> area

    def lookup(self, lat, lon) -> KnownArea | None:
        return self.areas.get(cells_fingerprint(lat, lon))

    def passes(self, kind: str, direction: str, period: str) -> bool:
        return bool(self.group_passes[kind][direction][period])

    def area_ok(self, area: KnownArea, direction: str, period: str) -> bool:
        """Group rule, plus the area's own coverage.

        A department has too few years to judge its yearly coverage, so its monthly one decides both: a
        department whose monthly band fails is not verified by the year either.
        """
        if not self.passes(area.kind, direction, period):
            return False
        cov = area.coverage[direction]["month" if area.kind == "department" else period]
        return cov is not None and cov >= self.min_area_coverage - 1e-12


def bands_path(version: str, root: Path | None = None) -> Path:
    return (root or FROZEN_DIR) / f"area-bands-{version}.json"


def from_dict(d: dict) -> AreaBands:
    areas = {
        a["cells_sha256"]: KnownArea(area_id, a["kind"], a["coverage"]) for area_id, a in d["areas"].items()
    }
    binned = {
        (direction, period): _binned_from_dict(b)
        for direction, periods in d["department_bounds"].items()
        for period, b in periods.items()
    }
    return AreaBands(
        d["calibration_version"],
        float(d["nominal_coverage"]),
        float(d["min_area_coverage"]),
        float(d["median_department_km2"]),
        d["period"],
        d["group_passes"],
        binned,
        areas,
    )


@lru_cache(maxsize=4)
def _read(path: Path, mtime_ns: int) -> AreaBands:
    data = path.read_bytes()
    sidecar = path.with_name(path.name + ".sha256")
    expected = sidecar.read_text(encoding="utf-8").split()[:1] if sidecar.is_file() else []
    if expected != [hashlib.sha256(data).hexdigest()]:
        raise CalibrationIntegrityError(f"area bands {path.name}: missing or wrong checksum")
    return from_dict(json.loads(data))


def load_area_bands(version: str | None, root: Path | None = None) -> AreaBands | None:
    """The frozen file of a calibration version; None when there is none (every area stays unverified)."""
    if not version:
        return None
    path = bands_path(version, root)
    if not path.is_file():
        return None
    bands = _read(path, path.stat().st_mtime_ns)
    if bands.calibration_version != version:
        raise CalibrationIntegrityError(f"area bands {path.name} is of {bands.calibration_version}")
    return bands


# --------------------------------------------------------------------------- routes


def _route(target: str, viirs_source, modis_sats) -> str:
    """Route of an estimated month from what the series layer stores."""
    if target == "viirs_eq":
        if viirs_source == "noaa20_transferred":
            return "noaa20_to_snpp"
        if viirs_source == "noaa21_transferred":
            return "noaa21_to_snpp"
        return {"terra+aqua": "modis_to_viirs", "terra": "terra_to_viirs"}.get(modis_sats, "unknown")
    return {
        "snpp": "viirs_to_modis",
        "noaa20_transferred": "noaa20_to_modis",
        "noaa21_transferred": NO_BAND_ROUTE,
    }.get(viirs_source, "unknown")


def month_routes(rows: pd.DataFrame, target: str) -> dict[tuple[int, int], tuple[str, float]]:
    """(year, month) -> (route, source count of the area) of the area's estimated months with rows."""
    if rows.empty:
        return {}
    est = rows[rows[f"{target}_estimated"].astype(bool)]
    out = {}
    for (y, m), g in est.groupby(["year", "month"]):
        sats = g["modis_sats"].iloc[0] if "modis_sats" in g else None
        source = g["viirs_source"].iloc[0] if "viirs_source" in g else None
        route = _route(target, source, sats)
        col = "modis_reported" if route in MODIS_ROUTES else "viirs_reported"
        out[int(y), int(m)] = (route, float(g[col].sum()))
    return out


@dataclass(frozen=True)
class _Year:
    routes: set[str]
    all_estimated: bool  # every month of the year in the request is estimated
    complete: bool  # ... and they are twelve
    estimate: float  # total of the months the site shows
    source: float

    @property
    def route(self) -> str:
        return next(iter(self.routes)) if len(self.routes) == 1 else "mixed"


def _years(matrix: pd.DataFrame, routes: dict, target: str) -> dict[int, _Year]:
    out = {}
    for year, g in matrix.groupby("year"):
        y = int(year)
        est = g[f"{target}_status"] == "estimated"
        got = [routes[y, int(m)] for m in g.loc[est, "month"] if (y, int(m)) in routes]
        all_est = bool(est.all())
        out[y] = _Year(
            {r for r, _ in got},
            all_est,
            all_est and len(g) == 12,
            float(g[target].sum()),
            float(sum(s for _, s in got)),
        )
    return out


# --------------------------------------------------------------------------- rows


def _province_rows(df: pd.DataFrame, period: str, ok: bool, routes, years, valid: str) -> list[dict]:
    """Method A rows as they are, with their route and label."""
    out = []
    for r in df.to_dict("records"):
        year = int(r["year"])
        if period == "month":
            route = routes.get((year, int(r["month"])), ("unknown", 0.0))[0]
            verified = ok and route == valid
        else:
            route = years[year].route
            verified = ok and route == valid and years[year].complete
        out.append({**r, "verified": verified, "route": route})
    return out


def _row(bands: AreaBands, direction: str, period: str, estimate: float, route: str, verified: bool):
    lo, hi = bands.binned[direction, period].apply(np.array([estimate]))
    return {
        "estimate": estimate,
        "lo": float(lo[0]),
        "hi": float(hi[0]),
        "nominal": bands.nominal,
        "band_method": BAND_METHOD_AREA,
        "verified": verified,
        "route": route,
    }


def _department_rows(bands: AreaBands, area: KnownArea, matrix, routes, years, target: str):
    """Method B on the estimate the calendar shows. No row where there is no valid band."""
    valid = VALIDATED_ROUTE[target]
    month, year = [], []
    if bands.passes("department", valid, "month"):
        ok = bands.area_ok(area, valid, "month")
        for r in matrix[matrix[f"{target}_status"] == "estimated"].to_dict("records"):
            key = int(r["year"]), int(r["month"])
            route, source = routes.get(key, (NO_BAND_ROUTE, 0.0))
            if route == NO_BAND_ROUTE or source <= 0:
                continue
            row = _row(bands, valid, "month", float(r[target]), route, ok and route == valid)
            month.append({"year": key[0], "month": key[1], **row})
    if bands.passes("department", valid, "year"):
        ok = bands.area_ok(area, valid, "year")
        for y, info in years.items():
            if not info.all_estimated or info.source <= 0 or NO_BAND_ROUTE in info.routes:
                continue
            verified = ok and info.route == valid and info.complete
            year.append({"year": y, **_row(bands, valid, "year", info.estimate, info.route, verified)})
    return month, year


# --------------------------------------------------------------------------- notes


def _caveats(target: str) -> tuple[str, str]:
    if target == "viirs_eq":
        return (
            "La cobertura medida en 2012-2025 no prueba la cobertura en 2000-2011, cuando no existían focos "
            "VIIRS. Sin verificar: los meses estimados solo con Terra (antes de agosto de 2002) o a partir "
            "de NOAA-20 o NOAA-21, y los años con menos de 12 meses.",
            "Coverage measured on 2012-2025 does not prove coverage on 2000-2011, when there were no VIIRS "
            "detections. Unverified: months estimated from Terra alone (before August 2002) or from NOAA-20 "
            "or NOAA-21, and years with fewer than 12 months.",
        )
    return (
        "La cobertura medida en 2012-2025 no prueba la cobertura en otros años. Sin verificar: los meses "
        "estimados a partir de NOAA-20 o NOAA-21 y los años con menos de 12 meses.",
        "Coverage measured on 2012-2025 does not prove coverage in other years. Unverified: months estimated "
        "from NOAA-20 or NOAA-21, and years with fewer than 12 months.",
    )


def _low_coverage(bands: AreaBands, area: KnownArea, direction: str) -> tuple[str, str]:
    """Sentence with the area's own coverage where it decides and is under the rule; '' otherwise."""
    es, en = [], []
    if area.kind == "department":
        # The monthly coverage decides every band the department has.
        if bands.area_ok(area, direction, "month") or bands.area_ok(area, direction, "year"):
            return "", ""
        cov = area.coverage[direction]["month"]
        if cov is None:
            return (
                "Sin verificar en esta área: no hay casos para medir la cobertura.",
                "Unverified for this area: there are no cases to measure its coverage.",
            )
        return (
            f"Sin verificar en esta área: en 2012-2025 la banda mensual contuvo el valor observado el "
            f"{cov:.0%} de las veces (nominal {bands.nominal:.0%}).".replace("%", " %"),
            f"Unverified for this area: in 2012-2025 the monthly band held the observed value {cov:.0%} "
            f"of the time (nominal {bands.nominal:.0%}).",
        )
    for period, name_es, name_en in (("month", "mensual", "monthly"), ("year", "anual", "yearly")):
        if bands.area_ok(area, direction, period) or not bands.passes(area.kind, direction, period):
            continue
        cov = area.coverage[direction][period]
        if cov is None:
            es.append(f"Sin verificar la banda {name_es}: no hay casos para medir su cobertura en esta área.")
            en.append(f"The {name_en} band is unverified: there are no cases to measure its coverage here.")
        else:
            es.append(
                f"Sin verificar la banda {name_es} en esta área: en 2012-2025 contuvo el valor observado el "
                f"{cov:.0%} de las veces (nominal {bands.nominal:.0%})."
            )
            en.append(
                f"The {name_en} band is unverified for this area: in 2012-2025 it held the observed value "
                f"{cov:.0%} of the time (nominal {bands.nominal:.0%})."
            )
    return " ".join(es).replace("%", " %"), " ".join(en)


def _notes(bands: AreaBands, area: KnownArea, target: str) -> tuple[str, str]:
    direction = VALIDATED_ROUTE[target]
    low_es, low_en = _low_coverage(bands, area, direction)
    nominal = f"{bands.nominal:.0%}"
    nominal_es = nominal.replace("%", " %")
    if area.kind == "province":
        es = [
            f"Banda de la provincia ({nominal_es} nominal): la banda de cada bloque de 2,5° se escala por la "
            "fracción del área y se suma entre bloques.",
            low_es or "Validada con datos de 2012-2025.",
        ]
        en = [
            f"Province band ({nominal} nominal): the band of each 2.5 degree block is scaled by the area's "
            "share and summed across blocks.",
            low_en or "Validated on 2012-2025 data.",
        ]
    else:
        es, en = [], []
        if not bands.passes("department", direction, "month"):
            es.append("No hay banda mensual para departamentos en esta escala: ningún método pasó la prueba.")
            en.append("There is no monthly band for departments on this scale: no method passed the test.")
        es.append(
            f"Banda del departamento ({nominal_es} nominal), calculada con los errores observados en "
            "departamentos en 2012-2025."
        )
        en.append(
            f"Department band ({nominal} nominal), computed from the errors observed in departments in "
            "2012-2025."
        )
        if low_es:
            es.append(low_es)
            en.append(low_en)
        es.append(
            "No tienen banda los meses sin focos del satélite de origen ni los años que mezclan meses "
            "observados y estimados."
        )
        en.append(
            "Months without hot spots from the source satellite and years that mix observed and estimated "
            "months have no band."
        )
    cav_es, cav_en = _caveats(target)
    return " ".join([*es, cav_es]), " ".join([*en, cav_en])


SMALL_NOTE_ES = "El área es menor que un departamento típico: la banda probablemente sea demasiado angosta."
SMALL_NOTE_EN = "The area is smaller than a typical department: the band is probably too narrow."


def known_area_band(
    bands: AreaBands,
    area: KnownArea,
    rows: pd.DataFrame,
    matrix: pd.DataFrame,
    band_a: dict,
    target: str,
) -> dict:
    """The `band` block (without `target`) of a known province or department."""
    valid = VALIDATED_ROUTE[target]
    routes = month_routes(rows, target)
    years = _years(matrix, routes, target)
    if area.kind == "province":
        month = _province_rows(
            band_a["month"], "month", bands.area_ok(area, valid, "month"), routes, years, valid
        )
        year = _province_rows(
            band_a["year"], "year", bands.area_ok(area, valid, "year"), routes, years, valid
        )
        method = None
    else:
        month, year = _department_rows(bands, area, matrix, routes, years, target)
        method = BAND_METHOD_AREA
    # The monthly band: the rule holds for the area, and the request is not made of other routes only.
    verified = bands.area_ok(area, valid, "month") and (not month or any(r["route"] == valid for r in month))
    note_es, note_en = _notes(bands, area, target)
    out = {
        "month": month,
        "year": year,
        "verified": verified,
        "note_es": note_es,
        "note_en": note_en,
        "area_validation": {
            "area_id": area.id,
            "kind": area.kind,
            "route": valid,
            "period": bands.period,
            "coverage": area.coverage[valid],
            "min_coverage": bands.min_area_coverage,
        },
    }
    if method:
        out["band_method"] = method
    return out

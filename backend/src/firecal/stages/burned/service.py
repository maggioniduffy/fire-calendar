"""Burned-area payload of an area: the same function serves the API and the static export."""

import numpy as np
from pydantic import BaseModel, ConfigDict, model_validator

from firecal.io import burned_area as ba
from firecal.stages.burned.table import RES, BurnedTable, month_label
from firecal.stages.calendar.area import PRESETS, AreaSpec
from firecal.stages.calendar.service import AreaTooSmallError, cell_centers_in
from firecal.stages.grid.grid import cell_ids

MEDIAN_YEARS = (2001, 2025)
FLAG_ABOVE = 0.10  # share of unmapped land pixels above which a month is flagged
NO_VALUE_ABOVE = 0.50  # and above which it has no value
SOURCE = "NASA MCD64A1 Collection 6.1 burned area (LP DAAC), aggregated to 0.1 degree cells"
NOTE_ES = (
    "El área quemada y los focos de calor son mediciones distintas y no se suman. MCD64A1 no detecta los "
    "incendios chicos. Usa focos activos como insumo, así que no es una evidencia independiente de ellos. "
    "Se cuentan las celdas de 0,1° con el centro dentro del área: en departamentos chicos o de borde el "
    "total puede diferir mucho del que hay dentro del límite. No indica la causa de los incendios."
)
NOTE_EN = (
    "Burned area and hot spots are different measurements and are not added. MCD64A1 misses small fires. It "
    "uses active fires as an input, so it is not independent evidence of them. The 0.1 degree cells with "
    "their centre inside the area are counted: in small or border departments the total can differ a lot "
    "from the one inside the boundary. It does not show the cause of fires."
)


class BurnedRequest(BaseModel):
    """Area of /burned: explicit or preset. The whole period of the table is returned."""

    model_config = ConfigDict(extra="forbid")

    area: AreaSpec | None = None
    preset: str | None = None

    @model_validator(mode="after")
    def _check(self) -> "BurnedRequest":
        if (self.area is None) == (self.preset is None):
            raise ValueError("give exactly one of 'area' or 'preset'")
        if self.preset is not None and self.preset not in PRESETS:
            raise ValueError(f"unknown preset {self.preset!r}; available: {sorted(PRESETS)}")
        return self


def period(table: BurnedTable) -> dict:
    return {"start": month_label(table.start), "end": month_label(table.end)}


def meta() -> dict:
    return {
        "source": SOURCE,
        "product": f"{ba.SHORT_NAME}.{ba.VERSION}",
        "doi": ba.DOI,
        "url": ba.INFO_URL,
        "units": "km2",
        "median_years": f"{MEDIAN_YEARS[0]}-{MEDIAN_YEARS[1]}",
        "flag_above": FLAG_ABOVE,
        "no_value_above": NO_VALUE_ABOVE,
        "note_es": NOTE_ES,
        "note_en": NOTE_EN,
    }


def payload_for_cells(table: BurnedTable, lat: np.ndarray, lon: np.ndarray) -> dict:
    """Monthly values from the first to the last month of the table.

    `flags`: null, "partial" (more than 10 % of the land pixels unmapped), "no_value" (more than 50 %: `km2`
    is null) or "no_data" (month not in the table, or no land pixel of the source in the area).
    """
    ids = np.unique(cell_ids(lat, lon, RES))
    land_px = int(table.land_px[np.isin(table.land_cell, ids)].sum())
    n = table.end - table.start + 1
    keep = np.isin(table.cell_id, ids)
    k = table.ym[keep] - table.start
    km2 = np.bincount(k, weights=table.burned_km2[keep], minlength=n)
    unmapped_px = np.bincount(k, weights=table.unmapped_px[keep], minlength=n)
    present = np.isin(np.arange(table.start, table.end + 1), table.months)

    values: list[float | None] = []
    shares: list[float | None] = []
    flags: list[str | None] = []
    for i in range(n):
        if not present[i] or land_px == 0:
            values.append(None)
            shares.append(None)
            flags.append("no_data")
            continue
        # The water mask of the source changes a little between years, so a cell can exceed its land count.
        share = min(1.0, float(unmapped_px[i]) / land_px)
        flag = "no_value" if share > NO_VALUE_ABOVE else "partial" if share > FLAG_ABOVE else None
        values.append(None if flag == "no_value" else round(float(km2[i]), 2))
        shares.append(round(share, 4))
        flags.append(flag)

    median: list[float | None] = []
    for month in range(1, 13):
        picked = []
        for year in range(MEDIAN_YEARS[0], MEDIAN_YEARS[1] + 1):
            i = year * 12 + month - 1 - table.start
            if 0 <= i < n and values[i] is not None:
                picked.append(values[i])
        median.append(round(float(np.median(picked)), 2) if picked else None)

    return {
        "meta": meta(),
        "n_cells": len(ids),
        "land_km2": round(land_px * ba.PIXEL_AREA_KM2, 1),
        "period": period(table),
        "km2": values,
        "unmapped": shares,
        "flags": flags,
        "median": median,
    }


def burned_payload(table: BurnedTable, req: BurnedRequest) -> dict:
    lat, lon = cell_centers_in(req.area if req.area is not None else PRESETS[req.preset])  # type: ignore[index]
    if len(lat) == 0:
        raise AreaTooSmallError
    return payload_for_cells(table, lat, lon)

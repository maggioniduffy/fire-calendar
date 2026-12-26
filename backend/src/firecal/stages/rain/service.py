"""Rainfall payload of an area: the same function serves the API and the static export."""

from typing import TYPE_CHECKING

import numpy as np
from pydantic import BaseModel, ConfigDict, model_validator

from firecal.io import chirps
from firecal.stages.calendar.area import PRESETS, AreaSpec
from firecal.stages.calendar.service import AreaTooSmallError, cell_centers_in, fmt_ym
from firecal.stages.rain.spi import REF_YEARS, spi
from firecal.stages.rain.table import NCOLS, RainTable, cell_index

if TYPE_CHECKING:
    from firecal.stages.rain.history import ExtendedRain

WINDOWS = (3, 6)
NOTE_ES = (
    "SPI: índice estandarizado de precipitación, a partir de la lluvia solamente. Indica déficit o exceso "
    "de lluvia respecto de 1991-2020, no la sequía en general. En zonas o meses áridos el valor es "
    "inestable. Un mes sin dato no se completa. No indica la causa de los incendios."
)
NOTE_EN = (
    "SPI: Standardized Precipitation Index, from rainfall only. It shows a rainfall deficit or surplus "
    "against 1991-2020, not drought in general. In arid areas or months the value is unstable. A month "
    "without data is not filled. It does not show the cause of fires."
)


class RainRequest(BaseModel):
    """Area of /rain: explicit or preset. The whole rainfall period is returned."""

    model_config = ConfigDict(extra="forbid")

    area: AreaSpec | None = None
    preset: str | None = None

    @model_validator(mode="after")
    def _check(self) -> "RainRequest":
        if (self.area is None) == (self.preset is None):
            raise ValueError("give exactly one of 'area' or 'preset'")
        if self.preset is not None and self.preset not in PRESETS:
            raise ValueError(f"unknown preset {self.preset!r}; available: {sorted(PRESETS)}")
        return self


def area_rain(table: RainTable, lat: np.ndarray, lon: np.ndarray) -> np.ndarray:
    """Monthly mm: cos(latitude) weighted mean of the area's cells that have data that month."""
    i, j = cell_index(lat, lon)
    values = table.values[:, i * NCOLS + j].astype(np.float64)
    ok = np.isfinite(values)
    w = np.cos(np.radians(np.asarray(lat, dtype=np.float64)))
    total, weight = np.where(ok, values, 0.0) @ w, ok @ w
    with np.errstate(invalid="ignore", divide="ignore"):
        return np.where(weight > 0, total / weight, np.nan)


def _numbers(a: np.ndarray, digits: int) -> list[float | None]:
    return [round(float(v), digits) if np.isfinite(v) else None for v in a]


def period(table: "RainTable | ExtendedRain") -> dict:
    return {"start": fmt_ym(table.start), "end": fmt_ym(table.end)}


def meta() -> dict:
    return {
        "source": chirps.SOURCE,
        "license": chirps.LICENSE,
        "doi": chirps.DOI,
        "url": chirps.INFO_URL,
        "units": "mm",
        "reference": f"{REF_YEARS[0]}-{REF_YEARS[1]}",
        "note_es": NOTE_ES,
        "note_en": NOTE_EN,
    }


def payload_for_cells(table: "RainTable | ExtendedRain", lat: np.ndarray, lon: np.ndarray) -> dict:
    mm = area_rain(table, lat, lon) if isinstance(table, RainTable) else table.area_mm(lat, lon)
    out = {"meta": meta(), "n_cells": len(lat), "period": period(table), "mm": _numbers(mm, 1)}
    for window in WINDOWS:
        r = spi(mm, table.first_index, window)
        out[f"spi{window}"] = {"values": _numbers(r.values, 2), "arid": r.arid, "no_spi": r.no_spi}
    return out


def rain_payload(table: RainTable, req: RainRequest) -> dict:
    lat, lon = cell_centers_in(req.area if req.area is not None else PRESETS[req.preset])  # type: ignore[index]
    if len(lat) == 0:
        raise AreaTooSmallError
    return payload_for_cells(table, lat, lon)

"""`firecal burned reference` and `firecal burned append` (SA8.7), next to `download` and `grid`."""

import time
from datetime import date
from pathlib import Path
from typing import Annotated

import shapely
import typer

from firecal import paths
from firecal.io import burned_area as ba
from firecal.io.firms_area import load_argentina
from firecal.stages.burned import table as bt

burned_app = ba.burned_app


def _ym(text: str) -> int:
    d = date.fromisoformat(f"{text}-01")
    return d.year * 12 + d.month - 1


def _argentina():
    geom, sha = load_argentina()
    shapely.prepare(geom)
    return geom, sha


@burned_app.command("reference")
def reference_cmd(
    land_month: Annotated[str | None, typer.Option(help="Month of the land count; default: newest.")] = None,
    out: Annotated[Path | None, typer.Option(help="Default: backend/reference/burned")] = None,
    workers: Annotated[int, typer.Option(min=1, help="Threads.")] = 2,
) -> None:
    """Rewrite the committed table from data/interim/burned and count the land pixels from the raw files."""
    t0 = time.time()
    geom, sha = _argentina()
    out = out or bt.default_dir()
    prov = bt.make_reference(
        paths.interim_dir() / "burned" / bt.TABLE, paths.raw_dir() / "mcd64a1", geom, sha, out,
        land_month=_ym(land_month) if land_month else None, workers=workers,
    )  # fmt: skip
    typer.echo(f"{out}: {prov['period']}; {prov['files']}; {time.time() - t0:.0f} s")


@burned_app.command("append")
def append_cmd(
    end: Annotated[str | None, typer.Option(help="Default: the last complete month.")] = None,
    out: Annotated[Path | None, typer.Option(help="Default: backend/reference/burned")] = None,
    workers: Annotated[int, typer.Option(min=1, help="Parallel downloads.")] = 4,
    download: Annotated[bool, typer.Option(help="Fetch the new granules (needs an Earthdata login).")] = True,
) -> None:
    """Add new months to the committed table. The login is the session's or network's; none is read here."""
    out = out or bt.default_dir()
    raw = paths.raw_dir() / "mcd64a1"
    last = _ym(bt.read_provenance(out)["period"]["end"])
    y, m = ba.last_complete_month()
    stop = _ym(end) if end else y * 12 + m - 1
    if stop <= last:
        typer.echo(f"the table already ends at {bt.month_label(last)}: nothing to append")
        return
    if download:
        first = last + 1
        granules = ba.cmr_granules(
            ba.argentina_bbox(), (first // 12, first % 12 + 1), (stop // 12, stop % 12 + 1)
        )
        granules = [g for g in granules if first <= g.ym <= stop]
        counts = ba.download_granules(granules, raw, workers=workers, log=typer.echo)
        typer.echo(f"{len(granules)} granules: {counts}")
    geom, sha = _argentina()
    done = bt.append_months(out, raw, geom, sha, stop, workers=min(workers, 4), log=typer.echo)
    typer.echo(f"appended: {[bt.month_label(ym) for ym in done] or 'nothing'}")

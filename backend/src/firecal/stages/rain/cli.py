"""`firecal rain download` and `firecal rain build` (SA8.5)."""

import time
from datetime import date
from typing import Annotated

import typer
from pydantic import ValidationError

from firecal import paths
from firecal.io import chirps
from firecal.stages.rain import history, table

rain_app = typer.Typer(no_args_is_help=True, help="CHIRPS rainfall and SPI per area (SA8.5).")


def _ym(text: str) -> chirps.YM:
    d = date.fromisoformat(f"{text}-01")
    return d.year, d.month


@rain_app.command("download")
def download_cmd(
    start: Annotated[str, typer.Option(help="First month, YYYY-MM.")] = "1991-01",
    end: Annotated[str | None, typer.Option(help="Default: the last complete month.")] = None,
    workers: Annotated[int, typer.Option(min=1, max=chirps.MAX_WORKERS)] = chirps.MAX_WORKERS,
    after_history: Annotated[
        bool, typer.Option(help="Only months after the committed history (enough for the static export).")
    ] = False,
) -> None:
    """Fetch the months that are not in the table or in raw, or that changed on the server."""
    t0 = time.time()
    months = chirps.months_between(_ym(start), _ym(end) if end else chirps.last_complete_month())
    if after_history and (past := history.load()):
        months = [ym for ym in months if ym > past.end]
    known = {chirps.filename(ym): rec for ym, rec in table.read_index(table.default_dir()).items()}
    counts = chirps.download(
        months, paths.raw_dir() / "chirps3", known=known, workers=workers, log=typer.echo
    )
    typer.echo(f"{counts}; {time.time() - t0:.0f} s")
    if counts["error"]:
        raise typer.Exit(1)


@rain_app.command("build")
def build_cmd(workers: Annotated[int, typer.Option(min=1, help="Threads.")] = 4) -> None:
    """Add the new or changed raw months to the 0.1 degree table (data/interim/rain)."""
    t0 = time.time()
    out = table.default_dir()
    counts = table.build(paths.raw_dir() / "chirps3", out, workers=workers, log=typer.echo)
    typer.echo(f"{out}: {counts}; {len(table.read_index(out))} months; {time.time() - t0:.0f} s")


@rain_app.command("freeze")
def freeze_cmd() -> None:
    """Write the committed history per area (backend/reference/rain) from the full table."""
    from firecal.stages.calendar.area import PolygonArea
    from firecal.stages.calendar.service import cell_centers_in
    from firecal.stages.publish import boundaries as bnd
    from firecal.stages.publish.areas import build_areas

    root = bnd.boundaries_dir()
    levels = bnd.read_manifest(root)["levels"]
    built = build_areas(root / levels["ADM1"]["file"], root / levels["ADM2"]["file"])
    cells = {}
    for a in built.areas:
        try:
            cells[a.id] = cell_centers_in(PolygonArea(geojson=a.geojson))
        except ValidationError:  # too small: the export skips it as well
            typer.echo(f"skipped: {a.name}")
    info = history.freeze(table.load(), {i: c for i, c in cells.items() if len(c[0])}, history.default_dir())
    typer.echo(f"{history.default_dir()}: {info['areas']} areas, {info['period']}")

"""`firecal rain download` and `firecal rain build` (SA8.5)."""

import time
from datetime import date
from typing import Annotated

import typer

from firecal import paths
from firecal.io import chirps
from firecal.stages.rain import table

rain_app = typer.Typer(no_args_is_help=True, help="CHIRPS rainfall and SPI per area (SA8.5).")


def _ym(text: str) -> chirps.YM:
    d = date.fromisoformat(f"{text}-01")
    return d.year, d.month


@rain_app.command("download")
def download_cmd(
    start: Annotated[str, typer.Option(help="First month, YYYY-MM.")] = "1991-01",
    end: Annotated[str | None, typer.Option(help="Default: the last complete month.")] = None,
    workers: Annotated[int, typer.Option(min=1, max=chirps.MAX_WORKERS)] = chirps.MAX_WORKERS,
) -> None:
    """Fetch the months that are not in the table or in raw, or that changed on the server."""
    t0 = time.time()
    months = chirps.months_between(_ym(start), _ym(end) if end else chirps.last_complete_month())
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

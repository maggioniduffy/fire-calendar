"""`firecal season report`: the SA8.4 report."""

from pathlib import Path
from typing import Annotated

import typer

from firecal.paths import REPO_ROOT
from firecal.stages.season.report import build_report
from firecal.stages.season.run import run_season

season_app = typer.Typer(no_args_is_help=True, help="Fire season reports (SA8.4).")


@season_app.callback()
def main() -> None:
    """Fire season reports."""


@season_app.command("report")
def report_cmd(
    out: Annotated[Path, typer.Option(help="Markdown report path.")] = REPO_ROOT
    / "reports"
    / "08"
    / "SA8.4.md",
) -> None:
    """2026 fire season: sensor-by-sensor check, frozen calibration test and El Nino context."""
    res = run_season()
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(build_report(res), encoding="utf-8")
    typer.echo(f"control: January-April block-year coverage {res.control:.1f} %")
    typer.echo(str(out))

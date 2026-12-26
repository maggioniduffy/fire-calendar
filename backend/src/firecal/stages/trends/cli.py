"""`firecal trends report`: the SA8.6 report."""

from pathlib import Path
from typing import Annotated

import typer

from firecal.paths import REPO_ROOT
from firecal.stages.trends.report import build_report
from firecal.stages.trends.run import run_trends

trends_app = typer.Typer(no_args_is_help=True, help="Yearly trends per area (SA8.6).")


@trends_app.callback()
def main() -> None:
    """Yearly trends."""


@trends_app.command("report")
def report_cmd(
    out: Annotated[Path, typer.Option(help="Markdown report path.")] = REPO_ROOT
    / "reports"
    / "08"
    / "SA8.6.md",
) -> None:
    """Theil-Sen and Mann-Kendall trends of Argentina and its provinces, with power and checks."""
    res = run_trends()
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(build_report(res), encoding="utf-8")
    for a in res.areas:
        typer.echo(f"{a.name}: {a.verdict}")
    typer.echo(str(out))

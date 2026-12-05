"""Command line: `python -m evals`."""

import argparse
import asyncio
from collections.abc import Sequence
from pathlib import Path

from evals.cases import EvalCase, load_cases
from evals.errors import EvalSetupError
from evals.report import RunReport, write_report
from evals.runner import run_cases
from june.shared import ConfigError

EVALS_DIR = Path(__file__).resolve().parent
EXIT_OK, EXIT_CASES_FAILED, EXIT_SETUP_ERROR = 0, 1, 2


def _parse(argv: Sequence[str] | None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(prog="python -m evals", description="Run June's Eval cases.")
    parser.add_argument("--cases", type=Path, default=EVALS_DIR / "cases", help="case directory")
    parser.add_argument("--results", type=Path, default=EVALS_DIR / "results")
    parser.add_argument("--persona", type=Path, default=Path("persona/SOUL.md"))
    parser.add_argument("--case", action="append", default=[], help="run only this case id")
    return parser.parse_args(argv)


def _select(cases: tuple[EvalCase, ...], wanted: list[str]) -> tuple[EvalCase, ...]:
    if not wanted:
        return cases
    unknown = sorted(set(wanted) - {case.id for case in cases})
    if unknown:
        raise EvalSetupError(f"unknown case ids: {unknown}")
    return tuple(case for case in cases if case.id in wanted)


def _summary(report: RunReport, path: Path) -> str:
    lines = [f"{'PASS' if c.passed else 'FAIL'} {c.id}" for c in report.cases]
    for case in report.cases:
        lines.extend(f"  {case.id}: {failure}" for failure in case.failures)
    total = len(report.cases)
    lines.append(f"{total - report.failed}/{total} passed; result: {path}")
    return "\n".join(lines)


def main(argv: Sequence[str] | None = None) -> int:
    args = _parse(argv)
    try:
        cases = _select(load_cases(args.cases), args.case)
        report = asyncio.run(run_cases(cases, args.persona))
        path = write_report(report, args.results)
    except (EvalSetupError, ConfigError) as exc:
        print(f"evals: {exc}")
        return EXIT_SETUP_ERROR
    print(_summary(report, path))
    return EXIT_CASES_FAILED if report.failed else EXIT_OK

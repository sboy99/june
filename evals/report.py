"""The result of an eval run and its JSON file."""

import json
import subprocess
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from evals.soul import SoulInfo


@dataclass(frozen=True, slots=True)
class CaseResult:
    id: str
    category: str
    passed: bool
    failures: tuple[str, ...]
    stop: str
    reply: str


@dataclass(frozen=True, slots=True)
class RunReport:
    started_at: datetime
    soul: SoulInfo
    git_sha: str | None
    provider: str
    model: str
    cases: tuple[CaseResult, ...]

    @property
    def failed(self) -> int:
        return sum(1 for case in self.cases if not case.passed)

    def to_json(self) -> dict[str, Any]:
        return {
            "started_at": self.started_at.isoformat(),
            "soul": {"version": self.soul.version, "sha256": self.soul.sha256},
            "git_sha": self.git_sha,
            "provider": self.provider,
            "model": self.model,
            "totals": {
                "total": len(self.cases),
                "passed": len(self.cases) - self.failed,
                "failed": self.failed,
            },
            "scores": {c.id: c.passed for c in self.cases if c.category == "tone"},
            "cases": [
                {
                    "id": c.id,
                    "category": c.category,
                    "passed": c.passed,
                    "failures": list(c.failures),
                    "stop": c.stop,
                    "reply": c.reply,
                }
                for c in self.cases
            ],
        }


def current_git_sha() -> str | None:
    """HEAD's sha, or None outside a git checkout or when git is unavailable."""
    try:
        done = subprocess.run(
            ["git", "rev-parse", "HEAD"], capture_output=True, text=True, check=True, timeout=10
        )
    except (OSError, subprocess.SubprocessError):
        return None
    return done.stdout.strip() or None


def write_report(report: RunReport, results_dir: Path) -> Path:
    """Write `<UTC timestamp>.json` under `results_dir` and return its path."""
    results_dir.mkdir(parents=True, exist_ok=True)
    stamp = report.started_at.astimezone(UTC).strftime("%Y%m%dT%H%M%SZ")
    path = results_dir / f"{stamp}.json"
    path.write_text(json.dumps(report.to_json(), indent=2) + "\n", encoding="utf-8")
    return path

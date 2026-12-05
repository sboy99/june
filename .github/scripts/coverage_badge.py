"""Write a shields.io endpoint JSON from a coverage.xml (Cobertura) report."""

import json
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

# (minimum percent, color), highest first.
THRESHOLDS = ((90, "brightgreen"), (80, "green"), (70, "yellow"), (60, "orange"))
FALLBACK_COLOR = "red"


def badge(percent: float) -> dict[str, object]:
    color = next((c for floor, c in THRESHOLDS if percent >= floor), FALLBACK_COLOR)
    return {"schemaVersion": 1, "label": "coverage", "message": f"{percent:.0f}%", "color": color}


def main(xml_path: str, out_path: str) -> None:
    line_rate = ET.parse(xml_path).getroot().get("line-rate")
    if line_rate is None:
        sys.exit(f"no line-rate attribute in {xml_path}")
    out = Path(out_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(badge(float(line_rate) * 100), indent=2) + "\n")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit("usage: coverage_badge.py COVERAGE_XML OUT_JSON")
    main(sys.argv[1], sys.argv[2])

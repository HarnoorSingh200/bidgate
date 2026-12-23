"""Regression test: requirement values from cowork.md section 4, checked by hand against the PDFs.

Run: python pipeline/test_section4_values.py [--bids-dir DIR]

Fields: liquidatedDamagesPerDayUsd, generalLiabilityMinUsd (per occurrence), umbrellaMinUsd and
retainagePct for all six bids. "None" means the app must not show a confirmed value (status must
not be "found"). Otherwise the field must be status "found" with exactly the expected value.
The page found vs the expected page is printed for information only.

Soos Creek and WA Parks set insurance by contract size. The $1M per-occurrence figure applies to
contracts up to $5M (Soos Creek p.36, WA Parks p.89). The check is strict on purpose: if the merged
result is something else (for example needs_review because of a second value), the test fails and
the data is looked at by hand.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

BIDS_DIR = Path(__file__).resolve().parent.parent / "web" / "src" / "data" / "bids"

FIELDS = (
    "liquidatedDamagesPerDayUsd",
    "generalLiabilityMinUsd",
    "umbrellaMinUsd",
    "retainagePct",
)

# bid id -> {field: (expected value or None, PDF page of the source or None)}
TABLE = {
    "springfield-or-complete-bid-book": {
        "liquidatedDamagesPerDayUsd": (500, 22),
        "generalLiabilityMinUsd": (2_000_000, 19),
        "umbrellaMinUsd": (None, None),
        "retainagePct": (None, None),
    },
    "wa-omwbe-soos-creek-specs": {
        "liquidatedDamagesPerDayUsd": (3025, 15),
        "generalLiabilityMinUsd": (1_000_000, 36),
        "umbrellaMinUsd": (None, None),
        "retainagePct": (5, 65),
    },
    "wa-parks-2024-culverts-specs": {
        "liquidatedDamagesPerDayUsd": (1000, 82),
        "generalLiabilityMinUsd": (1_000_000, 89),
        "umbrellaMinUsd": (None, None),
        "retainagePct": (5, 109),
    },
    "fmarion-sc-project-manual-2024": {
        "liquidatedDamagesPerDayUsd": (500, 22),
        "generalLiabilityMinUsd": (1_000_000, 36),
        "umbrellaMinUsd": (3_000_000, 37),
        "retainagePct": (3.5, 28),
    },
    "tulsa-ok-144949-bid-book": {
        "liquidatedDamagesPerDayUsd": (2500, 63),
        "generalLiabilityMinUsd": (1_000_000, 62),
        "umbrellaMinUsd": (None, None),
        "retainagePct": (5, 69),
    },
    "imperial-ca-6321-specs-bid": {
        "liquidatedDamagesPerDayUsd": (3900, 42),
        "generalLiabilityMinUsd": (2_000_000, 123),
        "umbrellaMinUsd": (None, None),
        "retainagePct": (5, 132),
    },
}

EXPECTED = [(bid, field, *TABLE[bid][field]) for bid in TABLE for field in FIELDS]


def fmt(v) -> str:
    return f"{v:,}" if isinstance(v, (int, float)) and not isinstance(v, bool) else str(v)


def check(bid_id: str, field: str, expected: int | None, page: int | None, bids_dir: Path) -> str | None:
    path = bids_dir / f"{bid_id}.json"
    if not path.exists():
        return f"no output file {path.name}"
    data = json.loads(path.read_text(encoding="utf-8"))
    f = data["structuredRequirements"].get(field) or {}
    status, value = f.get("status"), f.get("value")
    print(f"      {bid_id} {field}: found p.{f.get('page')} (expected p.{page}) status={status} value={value}")
    if expected is None:
        if status == "found":
            return f"expected no confirmed value, got found {value} (p.{f.get('page')})"
        return None
    if status != "found":
        return f"expected found {fmt(expected)} (PDF p.{page}), got status {status} value {value}"
    if value != expected:
        return f"expected {fmt(expected)} (PDF p.{page}), got {value}"
    return None


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--bids-dir", type=Path, default=BIDS_DIR, help="Folder with the bid JSON files")
    bids_dir = parser.parse_args().bids_dir
    failures = 0
    for bid_id, field, expected, page in EXPECTED:
        err = check(bid_id, field, expected, page, bids_dir)
        label = f"{bid_id} {field}"
        if err:
            failures += 1
            print(f"FAIL  {label}: {err}")
        else:
            print(f"ok    {label}")
    print(f"\n{len(EXPECTED) - failures} of {len(EXPECTED)} passed")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())

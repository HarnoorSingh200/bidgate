"""Hand corrections to the six saved bids, each one checked against the page before it is saved.

A person read every "close" quote against its page (25 Dec 2026). These are the ones the AI got wrong
in a way code can't repair: words from two passages mixed together, or a quote about something else.
The run stops without saving if any corrected quote is not on its page word for word.

  python pipeline/correct_saved_quotes.py
  python pipeline/extract_bids.py --reverify
  python pipeline/prepare_web_assets.py
"""

from __future__ import annotations

import json
import sys
from typing import Any

import extract_bids as eb

CORRECTIONS: dict[str, list[tuple[list[Any], dict[str, Any]]]] = {
    "fmarion-sc-project-manual-2024": [
        (
            ["structuredRequirements", "generalLiabilityAggregateUsd"],
            {"quote": "policy limits of not less than $1,000,000 each occurrence, $1,000,000 general aggregate"},
        ),
    ],
    "imperial-ca-6321-specs-bid": [
        (
            ["structuredRequirements", "prevailingWageRequired"],
            {
                "page": 146,
                "section": "19. Prevailing Wage",
                "quote": "CONTRACTOR and its subcontractors shall pay all workers employed on the Project the higher of either the rates determined by the Director of the California Department of Industrial Relations (\"DIR\") or, when applicable, the Davis-Bacon Federal wage rates",
                "wageLaw": "California prevailing wage, Davis-Bacon Act",
                "plainEnglish": "Pay the higher of the California prevailing wage or the federal Davis-Bacon rate.",
            },
        ),
        (
            ["structuredRequirements", "generalLiabilityAggregateUsd"],
            {"quote": "$2 million per occurrence $5 million aggregate"},
        ),
        (
            ["complianceChecklist", "Execute Non-collusion Affidavit"],
            {"page": 106, "quote": "NONCOLLUSION AFFIDAVIT TO BE EXECUTED BY BIDDER AND SUBMITTED WITH BID"},
        ),
    ],
    "wa-parks-2024-culverts-specs": [
        (
            ["structuredRequirements", "dbeMbeGoalPct"],
            {
                "display": "10% MBE, 6% WBE",
                "quote": "The following voluntary numerical MWBE participation goals have been established for this solicitation: MBE 10% WBE 6%",
                "plainEnglish": "Voluntary goals: 10% minority-owned and 6% women-owned businesses.",
            },
        ),
    ],
    "tulsa-ok-144949-bid-book": [
        (
            ["structuredRequirements", "dbeMbeGoalPct"],
            {
                "programType": "Small Business Enterprise",
                "plainEnglish": "The city hopes for 10% small business participation. It calls the goal aspirational.",
            },
        ),
    ],
    "wa-omwbe-soos-creek-specs": [
        (
            ["preBidRfis", "Shoreline Substantial Development Permit Extension"],
            {
                "quote": "A single one-year extension is hereby granted for SHOR14-0010 with an expiration date of September 21, 2023."
            },
        ),
    ],
}


def find(data: dict[str, Any], path: list[Any]) -> dict[str, Any]:
    section = data[path[0]]
    if isinstance(section, dict):
        return section[path[1]]
    hits = [x for x in section if path[1] in (x.get("item"), x.get("title"), x.get("subject"))]
    if len(hits) != 1:
        raise SystemExit(f"{path}: expected one match, found {len(hits)}")
    return hits[0]


def main() -> int:
    ready = []
    for bid_id, fixes in CORRECTIONS.items():
        path = eb.OUTPUT_BIDS_DIR / f"{bid_id}.json"
        data = json.loads(path.read_text(encoding="utf-8"))
        pages = json.loads((eb.CACHE_DIR / f"{bid_id}.pages.json").read_text(encoding="utf-8"))["pages"]
        for where, change in fixes:
            item = find(data, where)
            item.update(change)
            page = item.get("page") or item["pages"][0]
            label, on_page = eb.match_quote(item["quote"], pages, [page])
            if (label, on_page) != ("exact", page):
                raise SystemExit(f"{bid_id} {where}: the quote is not on page {page} ({label}, {on_page})")
            print(f"{bid_id}: {where[1]} matches page {page} word for word")
        ready.append((path, data))
    for path, data in ready:
        eb.write_bid_json(path, data)
    return 0


if __name__ == "__main__":
    sys.exit(main())

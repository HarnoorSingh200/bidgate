"""Plain-assert tests for quote matching and repair. No AWS needed.

Run: python pipeline/test_quote_repair.py
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import extract_bids as eb  # noqa: E402

LEGAL = "\n".join(
    ["1 34. RETENTION", "2 COUNTY shall generally retain five percent (5%) of the total", "3 compensation payable until the Work is done."]
    + [f"{n} filler words on this line" for n in range(4, 16)]
)


def label(quote, page):
    return eb.match_quote(quote, [page], [1])[0]


def test_layout_is_ignored():
    assert label("COUNTY shall generally retain five percent (5%) of the total compensation payable", LEGAL) == "exact"
    assert label("subject to the 'BUY AMERICA' provisions.", 'It is SUBJECT TO THE "BUY AMERICA" PROVISIONS of the Act') == "exact"
    assert label("The bidder, proposed subcontractor, certifies", "The bidder , proposed subcontractor , certifies") == "exact"


def test_words_are_not_ignored():
    assert label("The requirements of 29 CFR Part 5 are incorporated", "The requirements of 49 CFR Part 26 are incorporated") != "exact"
    assert label("retain ten percent (10%) of the total compensation", LEGAL) != "exact"


def test_only_really_numbered_pages_lose_numbers():
    prices = "\n".join(["10 tons of rock", "250 feet of pipe", "3 manholes", "10 signs"])
    assert eb.strip_line_numbers(prices) == prices
    assert "2 COUNTY" not in eb.strip_line_numbers(LEGAL)


def test_repair():
    page = "The bidder to whom a contract is awarded will be required to furnish public liability and workmen's compensation insurance; Performance bonds follow."
    assert eb.snap_quote("Bidder must furnish public liability and workmen's compensation insurance.", page) == (
        "furnish public liability and workmen's compensation insurance"
    )


def test_no_repair_when_the_meaning_could_change():
    assert eb.snap_quote("The requirements of 29 CFR Part 5 are incorporated by reference here", "The requirements of 49 CFR Part 26 are incorporated by reference here") is None
    assert eb.snap_quote("a bid security of ten percent of the total bid price", "a bid security of five percent of the total bid price") is None
    assert eb.snap_quote("The bidder shall withdraw the bid after the opening time", "The bidder shall not withdraw the bid after the opening time") is None


def test_voluntary_goal():
    def goal(page, quote):
        data = {"structuredRequirements": {"dbeMbeGoalPct": {"status": "found", "value": 10, "page": 1, "quote": quote}}}
        eb.mark_voluntary_goal(data, [page])
        return data["structuredRequirements"]["dbeMbeGoalPct"].get("isMandatory")

    assert goal("These voluntary goals apply: MBE 10%", "MBE 10%") is False
    assert goal("The DBE Contract Goal is 10%", "The DBE Contract Goal is 10%") is None


if __name__ == "__main__":
    tests = [f for n, f in list(globals().items()) if n.startswith("test_")]
    for t in tests:
        t()
        print("ok", t.__name__)
    print(f"{len(tests)} groups passed")

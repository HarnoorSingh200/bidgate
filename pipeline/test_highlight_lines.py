"""Plain-assert tests: a highlight on a scanned page covers the quoted lines and nothing else.

Run: python pipeline/test_highlight_lines.py   (no AWS; uses the saved OCR lines in pipeline/cache/page-boxes)
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import render_highlighted_page as rh  # noqa: E402

HIGHLIGHTS_DIR = rh.WORKSPACE_ROOT / "web" / "src" / "data" / "highlights"


def page_lines(*texts: str, left: float = 0.1) -> list[dict]:
    return [
        {"text": t, "box": {"left": left, "top": 0.1 + 0.02 * i, "width": 0.6, "height": 0.016}}
        for i, t in enumerate(texts)
    ]


PAGE = page_lines(
    "The contractor shall begin work within ten days.",
    "Liquidated damages of $3,900 per day will be",
    "assessed for each calendar day of delay.",
    "The contractor shall pay all workers each day.",
    "The bidder shall submit a bid bond of ten percent.",
)


def saved_quotes():
    """(bid, page, quote, saved result, OCR lines) for every scanned-page quote the site shows."""
    for path in sorted(HIGHLIGHTS_DIR.glob("*.json")):
        for page, entry in json.loads(path.read_text(encoding="utf-8")).items():
            box_file = rh.DEFAULT_CACHE_DIR / "page-boxes" / f"{path.stem}-p{page}.json"
            for quote, saved in entry["quotes"].items():
                if saved["method"] == "textract_bbox":
                    yield path.stem, page, quote, saved, json.loads(box_file.read_text(encoding="utf-8"))


def exact_runs(lines: list[dict], quote: str) -> list[list[int]]:
    """Every place the quote reads straight through, as line numbers. Written apart from the matcher."""
    text, spans = " ", []
    for i, item in enumerate(lines):
        words = rh.normalize_text(item["text"])
        if words:
            spans.append((len(text), len(text) + len(words), i))
            text += words + " "
    wanted = f" {rh.normalize_text(quote)} "
    runs, at = [], text.find(wanted)
    while at >= 0:
        start, end = at + 1, at + len(wanted) - 1
        runs.append([i for a, b, i in spans if a < end and b > start])
        at = text.find(wanted, at + 1)
    return runs


def test_exact_run_marks_only_its_lines():
    got = rh.match_textract_line_numbers(PAGE, "damages of $3,900 per day will be assessed for each calendar day")
    assert got == [1, 2], got
    assert rh.match_textract_line_numbers(PAGE, "$3,900") == [1]


def test_parts_split_by_dots_are_found_separately():
    got = rh.match_textract_line_numbers(PAGE, "begin work within ten days ... a bid bond of ten percent")
    assert got == [0, 4], got


def test_small_ocr_slip():
    lines = page_lines("Something else entirely here.", "Liquidated damagcs of $3,900 per day will be")
    assert rh.match_textract_line_numbers(lines, "Liquidated damages of $3,900 per day") == [1]


def test_two_columns():
    left = page_lines("The requirements of the State", "program are incorporated by reference.")
    right = page_lines("roadway that is classified as highway", "roadways classified as local roads", left=0.55)
    lines = [left[0], right[0], right[1], left[1]]
    got = rh.match_textract_line_numbers(lines, "requirements of the State program are incorporated by reference")
    assert got == [0, 3], got


def test_common_words_alone_mark_nothing():
    quote = "The City shall pay the contractor within thirty days of the final invoice approval"
    assert rh.match_textract_lines(PAGE, quote) == []


def test_boxes_do_not_overlap():
    tight = [
        {"text": t, "box": {"left": 0.1, "top": 0.1 + 0.015 * i, "width": 0.6, "height": 0.015}}
        for i, t in enumerate(["first quoted line here", "second quoted line here"])
    ]
    a, b = rh.match_textract_lines(tight, "first quoted line here second quoted line here")
    assert a["top"] + a["height"] <= b["top"] + 1e-9, (a, b)


def test_saved_quotes_that_read_straight_through():
    checked, wrong = 0, []
    for bid, page, quote, _saved, lines in saved_quotes():
        runs = exact_runs(lines, quote)
        if not runs:
            continue
        checked += 1
        got = rh.match_textract_line_numbers(lines, quote)
        if got not in runs:
            wrong.append((bid, page, quote[:60], got, runs[0]))
    assert checked > 0 and not wrong, wrong


def test_saved_highlights_are_up_to_date():
    stale = [
        (bid, page, quote[:60])
        for bid, page, quote, saved, lines in saved_quotes()
        if saved["boxes"] != rh.match_textract_lines(lines, quote)
    ]
    assert not stale, f"run python pipeline/prepare_web_assets.py: {stale}"


if __name__ == "__main__":
    tests = [v for k, v in sorted(globals().items()) if k.startswith("test_") and callable(v)]
    for t in tests:
        t()
        print(f"ok  {t.__name__}")
    print(f"\nAll {len(tests)} test groups passed.")

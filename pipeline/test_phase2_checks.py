"""Plain-assert tests for the Phase 2 helpers (read every page). No AWS needed.

Run: python pipeline/test_phase2_checks.py
"""

from __future__ import annotations

import json
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import pypdf  # noqa: E402

import extract_bids as eb  # noqa: E402
import render_highlighted_page as rh  # noqa: E402


# ---------------------------------------------------------------------------
# build_page_chunks
# ---------------------------------------------------------------------------

def test_build_page_chunks():
    pages = ["a" * 40, "", "b" * 40, "c" * 40, "   ", "d" * 40]
    chunks = eb.build_page_chunks(pages, max_chars=10_000)
    assert len(chunks) == 1
    text, nums = chunks[0]
    assert nums == [1, 3, 4, 6], nums  # empty pages skipped, order kept
    assert text.startswith("=== [PAGE 1] ===\n" + "a" * 40)
    assert "=== [PAGE 2] ===" not in text and "=== [PAGE 6] ===" in text
    assert text.index("[PAGE 3]") < text.index("[PAGE 4]") < text.index("[PAGE 6]")

    # packing: each block is 17 + 40 = 57 chars, joined by 2 -> two blocks need 116
    small = eb.build_page_chunks(pages, max_chars=120)
    assert [n for _t, n in small] == [[1, 3], [4, 6]], small
    for t, _n in small:
        assert len(t) <= 120
    # flatten keeps every page exactly once, in order
    assert [p for _t, n in eb.build_page_chunks(pages, max_chars=60) for p in n] == [1, 3, 4, 6]

    # a page bigger than max_chars gets its own chunk and is never cut
    big = "x" * 500
    pages2 = ["a" * 30, big, "c" * 30]
    chunks2 = eb.build_page_chunks(pages2, max_chars=300)
    assert [n for _t, n in chunks2] == [[1], [2], [3]], chunks2
    assert big in chunks2[1][0] and "truncated" not in chunks2[1][0]
    assert eb.build_page_chunks([], 100) == []
    assert eb.build_page_chunks(["", "  "], 100) == []


def test_no_truncation_in_bundle():
    long_page = "liquidated damages " + ("word " * 2000)  # ~10k chars
    pages = [long_page] + ["filler text"] * 3
    bundle, nums = eb.select_high_signal_bundle(pages)
    assert nums == [1, 2, 3, 4]
    assert long_page.strip() in bundle and "truncated" not in bundle
    assert not hasattr(eb, "MAX_SCANNED_OCR_PAGES") and not hasattr(eb, "MAX_VECTOR_BLANK_OCR_PAGES")


# ---------------------------------------------------------------------------
# merge_chunk_requirements
# ---------------------------------------------------------------------------

def num(key, value, page, condition=None, status="found", quote=None):
    f = eb.empty_citation_field(key)
    f.update(
        {
            "value": value,
            "display": None,
            "condition": condition,
            "status": status,
            "page": page,
            "quote": quote or f"quote on page {page}",
        }
    )
    return f


def chunk(req=None, dates=None):
    d = {"keyDates": dates or {}, "structuredRequirements": req or {}}
    return d


def test_merge_same_values():
    c1 = chunk({"retainagePct": num("retainagePct", 5, 65)})
    c2 = chunk({"retainagePct": num("retainagePct", 5, 20)})
    out = eb.merge_chunk_requirements([c1, c2])
    f = out["structuredRequirements"]["retainagePct"]
    assert f["status"] == "found" and f["page"] == 20 and f["value"] == 5
    assert "alternatives" not in f and "reviewReason" not in f


def test_merge_different_values():
    c1 = chunk({"generalLiabilityMinUsd": num("generalLiabilityMinUsd", 2_000_000, 89)})
    c2 = chunk({"generalLiabilityMinUsd": num("generalLiabilityMinUsd", 1_000_000, 36)})
    out = eb.merge_chunk_requirements([c1, c2])
    f = out["structuredRequirements"]["generalLiabilityMinUsd"]
    assert f["status"] == "needs_review" and f["value"] == 1_000_000 and f["page"] == 36
    assert f["reviewReason"] == (
        "The bid gives different values: $1,000,000 (p.36), $2,000,000 (p.89). Check which applies."
    ), f["reviewReason"]
    assert [a["value"] for a in f["alternatives"]] == [2_000_000]
    alt = f["alternatives"][0]
    assert set(alt) == {"value", "display", "page", "quote", "condition"} and alt["page"] == 89

    # percentages are shown with %
    c3 = chunk({"retainagePct": num("retainagePct", 10, 7)})
    c4 = chunk({"retainagePct": num("retainagePct", 5, 9)})
    r = eb.merge_chunk_requirements([c3, c4])["structuredRequirements"]["retainagePct"]
    assert r["status"] == "needs_review" and "10% (p.7), 5% (p.9)" in r["reviewReason"], r["reviewReason"]
    assert r["value"] == 10

    # the flag survives the Phase 1 value check (number and topic are fine in the kept quote)
    data = {"structuredRequirements": {"generalLiabilityMinUsd": dict(f)}}
    data["structuredRequirements"]["generalLiabilityMinUsd"]["quote"] = "general liability limits of $1,000,000"
    flagged = eb.check_requirement_values(data)
    assert data["structuredRequirements"]["generalLiabilityMinUsd"]["status"] == "needs_review"
    assert [k for k, _ in flagged] == ["generalLiabilityMinUsd"]


def test_merge_different_values_all_conditional():
    c1 = chunk({"generalLiabilityMinUsd": num("generalLiabilityMinUsd", 1_000_000, 36, condition="up to $5M")})
    c2 = chunk({"generalLiabilityMinUsd": num("generalLiabilityMinUsd", 2_000_000, 37, condition="over $5M")})
    f = eb.merge_chunk_requirements([c1, c2])["structuredRequirements"]["generalLiabilityMinUsd"]
    assert f["status"] == "found" and f["value"] == 1_000_000 and f["page"] == 36
    assert [a["value"] for a in f["alternatives"]] == [2_000_000]
    assert "reviewReason" not in f and not f.get("valueConflict")
    # one candidate without a condition -> it is the general rule: primary, no conflict
    c3 = chunk({"generalLiabilityMinUsd": num("generalLiabilityMinUsd", 3_000_000, 50)})
    g = eb.merge_chunk_requirements([c1, c2, c3])["structuredRequirements"]["generalLiabilityMinUsd"]
    assert g["status"] == "found" and g["value"] == 3_000_000 and len(g["alternatives"]) == 2
    assert not g.get("valueConflict")


def test_merge_prefers_general_rule():
    c1 = chunk({"retainagePct": num("retainagePct", 10, 10, condition="for contracts $150,000 or less")})
    c2 = chunk({"retainagePct": num("retainagePct", 5, 65)})
    f = eb.merge_chunk_requirements([c1, c2])["structuredRequirements"]["retainagePct"]
    assert f["status"] == "found" and f["value"] == 5 and f["page"] == 65
    assert not f.get("valueConflict") and "reviewReason" not in f
    assert len(f["alternatives"]) == 1
    alt = f["alternatives"][0]
    assert alt["value"] == 10 and alt["page"] == 10 and alt["condition"] == "for contracts $150,000 or less"
    # empty-string condition counts as no condition
    c3 = chunk({"retainagePct": num("retainagePct", 7, 3, condition="  ")})
    g = eb.merge_chunk_requirements([c1, c3])["structuredRequirements"]["retainagePct"]
    assert g["value"] == 7 and g["status"] == "found" and g["alternatives"][0]["value"] == 10
    # two condition-free candidates that differ still conflict
    c4 = chunk({"retainagePct": num("retainagePct", 10, 7)})
    h = eb.merge_chunk_requirements([c4, c2, c1])["structuredRequirements"]["retainagePct"]
    assert h["status"] == "needs_review" and h["valueConflict"] and h["value"] == 10 and h["page"] == 7
    assert "10% (p.7), 5% (p.65)" in h["reviewReason"] and "p.10" not in h["reviewReason"], h["reviewReason"]
    assert [a["value"] for a in h["alternatives"]] == [5]  # same value as the primary is not repeated
    # only conditional candidates: lowest page wins, no conflict
    only = eb.merge_chunk_requirements([c1, chunk({"retainagePct": num("retainagePct", 3, 30, condition="over $1M")})])
    o = only["structuredRequirements"]["retainagePct"]
    assert o["value"] == 10 and o["status"] == "found" and len(o["alternatives"]) == 1


def test_merge_non_numeric_and_fallbacks():
    d1 = {"bidDueDate": {**eb.empty_citation_field("bidDueDate"), "value": "June 5", "status": "found", "page": 12, "quote": "q"}}
    d2 = {"bidDueDate": {**eb.empty_citation_field("bidDueDate"), "value": "June 9", "status": "found", "page": 3, "quote": "q"}}
    out = eb.merge_chunk_requirements([chunk(dates=d1), chunk(dates=d2)])
    f = out["keyDates"]["bidDueDate"]
    assert f["value"] == "June 9" and f["status"] == "found" and "reviewReason" not in f  # lowest page, no flag

    # not found candidates are ignored when a found one exists
    nf = eb.empty_citation_field("retainagePct")
    out = eb.merge_chunk_requirements([chunk({"retainagePct": nf}), chunk({"retainagePct": num("retainagePct", 5, 9)})])
    assert out["structuredRequirements"]["retainagePct"]["value"] == 5

    # needs_review fallback: lowest-page needs_review kept when nothing is found
    r1 = num("retainagePct", 7, 40, status="needs_review")
    r1["reviewReason"] = "x"
    r2 = num("retainagePct", 8, 30, status="needs_review")
    r2["reviewReason"] = "y"
    out = eb.merge_chunk_requirements([chunk({"retainagePct": r1}), chunk({"retainagePct": r2}), chunk({"retainagePct": nf})])
    f = out["structuredRequirements"]["retainagePct"]
    assert f["status"] == "needs_review" and f["page"] == 30 and f["reviewReason"] == "y"
    # a found candidate beats a needs_review one even on a later page
    out = eb.merge_chunk_requirements([chunk({"retainagePct": r2}), chunk({"retainagePct": num("retainagePct", 5, 99)})])
    assert out["structuredRequirements"]["retainagePct"]["status"] == "found"

    # not_found everywhere -> empty field
    out = eb.merge_chunk_requirements([chunk({"retainagePct": nf}), chunk({"retainagePct": dict(nf)})])
    f = out["structuredRequirements"]["retainagePct"]
    assert f["status"] == "not_found" and f["value"] is None and f["quote"] is None
    # a field missing from every chunk is not invented
    assert "umbrellaMinUsd" not in out["structuredRequirements"]


def test_chunked_pass1_with_fake_bedrock():
    pages = ["Insurance: general liability $1,000,000 each occurrence. " + "x" * 80, "y" * 90, "retainage of 5% will be retained. " + "z" * 80]
    calls = []

    class FakeBedrock:
        def converse(self, modelId, system, messages, inferenceConfig):
            prompt = messages[0]["content"][0]["text"]
            calls.append(prompt)
            assert "maxTokens" not in inferenceConfig
            if "[PAGE 1]" in prompt:
                body = {
                    "title": "T", "state": "WA", "primarySector": "Civil & Highway",
                    "structuredRequirements": {"generalLiabilityMinUsd": {
                        "value": 1000000, "display": "$1,000,000", "condition": None, "status": "found", "page": 1,
                        "quote": "general liability $1,000,000 each occurrence"}},
                }
            else:
                body = {"structuredRequirements": {"retainagePct": {
                    "value": 5, "display": "5%", "condition": None, "status": "found", "page": 3,
                    "quote": "retainage of 5% will be retained"}}}
            return {"usage": {"inputTokens": 10, "outputTokens": 3},
                    "output": {"message": {"content": [{"text": json.dumps(body)}]}}}

    old = eb.CHUNK_MAX_CHARS
    try:
        # force 2 chunks: pages 1-2 together, page 3 alone
        orig = eb.build_page_chunks
        eb.build_page_chunks = lambda pg, max_chars=0: orig(pg, max_chars=300)
        merged, tin, tout, chunks = eb.run_chunked_pass1(FakeBedrock(), "m", "f.pdf", 3, pages)
    finally:
        eb.build_page_chunks = orig
        eb.CHUNK_MAX_CHARS = old
    # two chunk calls plus one second-look call (liability page still has missing aggregate)
    assert len(chunks) == 2 and len(calls) == 3
    assert (tin, tout) == (30, 9)
    assert any("part 1 of 2" in c and "pages 1 to 2" in c for c in calls)
    sr = merged["structuredRequirements"]
    assert sr["generalLiabilityMinUsd"]["status"] == "found" and sr["generalLiabilityMinUsd"]["value"] == 1000000
    assert sr["retainagePct"]["status"] == "found" and sr["retainagePct"]["page"] == 3
    assert merged["title"] == "T" and merged["state"] == "WA"
    assert eb.chunk_coverage(chunks) == {"pagesSentToAi": 3, "pagesAnalyzed": 3, "aiChunks": 2}


def _fake_bedrock(calls, first_body, second_body=None, fail_second=False):
    class FakeBedrock:
        def converse(self, modelId, system, messages, inferenceConfig):
            prompt = messages[0]["content"][0]["text"]
            calls.append(prompt)
            assert "maxTokens" not in inferenceConfig
            if "Focus on these requirements" in prompt:
                if fail_second:
                    raise RuntimeError("boom")
                body = second_body
            else:
                body = first_body
            return {"usage": {"inputTokens": 10, "outputTokens": 3},
                    "output": {"message": {"content": [{"text": json.dumps(body)}]}}}
    return FakeBedrock()


def test_second_look_fills_only_missing_from_keyword_pages():
    pages = [
        "Insurance: general liability $1,000,000 each occurrence. " + "x" * 80,
        "Plain narrative with no figures at all. " + "y" * 80,
        "The Owner will retain retainage of 5% of each payment. " + "z" * 80,
        "Retainage is discussed here but no figure is given. " + "w" * 80,
    ]
    first = {"structuredRequirements": {"generalLiabilityMinUsd": {
        "value": 1000000, "display": "$1,000,000", "condition": None, "status": "found", "page": 1,
        "quote": "general liability $1,000,000 each occurrence"}}}
    second = {"structuredRequirements": {
        "retainagePct": {"value": 5, "display": "5%", "condition": None, "status": "found", "page": 3,
                         "quote": "retain retainage of 5% of each payment"},
        "generalLiabilityMinUsd": {"value": 9999999, "display": "$9,999,999", "condition": None, "status": "found",
                                   "page": 1, "quote": "general liability $9,999,999"},
        "liquidatedDamagesPerDayUsd": {"value": 500, "display": "$500", "condition": None, "status": "found",
                                       "page": 3, "quote": "liquidated damages $500 per day"}}}
    calls = []
    merged, tin, tout, _chunks = eb.run_chunked_pass1(_fake_bedrock(calls, first, second), "m", "f.pdf", 4, pages)
    assert len(calls) == 2
    sr = merged["structuredRequirements"]
    assert sr["retainagePct"]["status"] == "found" and sr["retainagePct"]["value"] == 5
    assert sr["generalLiabilityMinUsd"]["value"] == 1000000  # found in the first read: untouched
    assert (tin, tout) == (20, 6)
    focus = calls[1]
    assert "Focus on these requirements, which the first read did not find:" in focus
    assert "generalLiabilityMinUsd" not in focus.split("Still return the full JSON.")[0].split("did not find:")[1]
    assert "retainagePct" in focus
    body = focus.split("EXTRACTED BID DOCUMENT TEXT:")[1]
    assert "[PAGE 1]" in body and "[PAGE 3]" in body
    assert "[PAGE 2]" not in body and "[PAGE 4]" not in body  # no keyword hit / no digit
    # bid bond needs bid/proposal on the page: none here, so it is not looked for in pages
    assert eb.select_second_look_chunk(pages, ["bidBondPct"]) == ("", [])
    text, used = eb.select_second_look_chunk(
        ["Bid bond of 5%", "a bond of 5% for the work"], ["bidBondPct"])
    assert used == [1] and "[PAGE 2]" not in text
    # size limit: pages that do not fit are skipped, never cut
    text, used = eb.select_second_look_chunk(["retainage 5% " + "a" * 100, "retainage 5%"], ["retainagePct"], max_chars=60)
    assert used == [2] and len(text) <= 60


def test_second_look_nothing_missing_or_failure():
    pages = ["retainage of 5% applies. " + "z" * 80]
    # nothing missing -> no extra call
    full = {k: {"value": 1, "display": "1", "condition": None, "status": "found", "page": 1,
                "quote": "retainage of 5% applies."} for k in eb.NUMERIC_REQ_KEYS}
    calls = []
    eb.run_chunked_pass1(_fake_bedrock(calls, {"structuredRequirements": full}), "m", "f.pdf", 1, pages)
    assert len(calls) == 1
    # extra call fails -> first result kept, tokens only from the first call
    calls = []
    first = {"title": "T", "structuredRequirements": {}}
    merged, tin, tout, _c = eb.run_chunked_pass1(_fake_bedrock(calls, first, fail_second=True), "m", "f.pdf", 1, pages)
    assert len(calls) == 3  # first read, then the second look and its one retry
    assert (tin, tout) == (10, 3) and merged["title"] == "T"
    assert merged["structuredRequirements"]["retainagePct"]["status"] == "not_found"


# ---------------------------------------------------------------------------
# OCR targets and extract_pages_hybrid with a fake Textract client
# ---------------------------------------------------------------------------

def test_ocr_target_selection():
    texts = ["x" * 200, "x" * 199, "", "  " + "x" * 150 + "  ", "x" * 5000, "y" * 10]
    assert eb.select_ocr_targets(texts) == [2, 3, 4, 6]  # under 200 stripped chars, anywhere
    assert eb.OCR_MIN_CHARS == 200
    far = ["t" * 500] * 300 + [""] + ["t" * 500] * 10
    assert eb.select_ocr_targets(far) == [301]  # page 301 is OCR'd; no first-N limit


class FakePage:
    def __init__(self, text):
        self._t = text

    def extract_text(self):
        return self._t


def make_fake_reader(texts):
    class FakeReader:
        def __init__(self, _path):
            self.pages = [FakePage(t) for t in texts]
    return FakeReader


class FakeTextract:
    def __init__(self):
        self.calls: dict[int, int] = {}

    def detect_document_text(self, Document):
        pnum = int(Document["Bytes"].decode().split("-")[1])
        self.calls[pnum] = self.calls.get(pnum, 0) + 1
        if pnum == 3:
            raise RuntimeError("throttled")
        if pnum == 4:
            return {"Blocks": [{"BlockType": "PAGE", "Geometry": {}}]}
        if pnum == 5:
            return {"Blocks": [{"BlockType": "LINE", "Text": "short", "Geometry": {"BoundingBox": {"Left": 0.1, "Top": 0.2, "Width": 0.3, "Height": 0.04}}}]}
        return {"Blocks": [
            {"BlockType": "LINE", "Text": "Liquidated damages are $500 per day", "Geometry": {"BoundingBox": {"Left": 0.1, "Top": 0.2, "Width": 0.5, "Height": 0.03}}},
            {"BlockType": "WORD", "Text": "ignored", "Geometry": {}},
            {"BlockType": "LINE", "Text": "second line of scanned text " + "z" * 40, "Geometry": {"BoundingBox": {"Left": 0.1, "Top": 0.25, "Width": 0.4, "Height": 0.03}}},
        ]}


def test_extract_pages_hybrid_fake_textract():
    texts = ["p1 " + "a" * 400, "", "", "", "p5 pypdf text that is longer than the short OCR " + "q" * 100, "p6 " + "b" * 400, ""]
    with tempfile.TemporaryDirectory() as tmp:
        cache = Path(tmp) / "cache"
        saved = (eb.CACHE_DIR, eb.PAGE_BOXES_DIR, pypdf.PdfReader, eb.render_page_bytes)
        eb.CACHE_DIR = cache
        eb.PAGE_BOXES_DIR = cache / "page-boxes"
        pypdf.PdfReader = make_fake_reader(texts)
        eb.render_page_bytes = lambda pdf, idx, scale=1.5: f"page-{idx + 1}".encode()
        try:
            tx = FakeTextract()
            out = eb.extract_pages_hybrid(Path("fake-bid.pdf"), "fake-bid", tx)
            # targets: pages 2,3,4,5,7 (page 1 and 6 have 200+ chars)
            assert sorted(tx.calls) == [2, 3, 4, 5, 7], tx.calls
            assert tx.calls[3] == 2 and tx.calls[2] == 1  # one retry, then give up
            assert out["ocrPageNumbers"] == [2, 4, 5, 7], out["ocrPageNumbers"]
            assert out["unreadablePages"] == [3]
            assert out["blankPages"] == [4]
            assert out["ocrPages"] == 4 and out["ocrMinChars"] == 200 and out["totalPages"] == 7
            pages = out["pages"]
            assert pages[1].startswith("Liquidated damages are $500 per day\nsecond line")
            assert pages[2] == "" and pages[3] == ""
            assert pages[4].startswith("p5 pypdf text")  # OCR text was shorter -> keep pypdf
            assert pages[0].startswith("p1 ") and pages[5].startswith("p6 ")
            # boxes: written for pages with lines (2, 5, 7), in the highlighter's format
            box_files = sorted(p.name for p in (cache / "page-boxes").glob("*.json"))
            assert box_files == ["fake-bid-p2.json", "fake-bid-p5.json", "fake-bid-p7.json"], box_files
            lines = json.loads((cache / "page-boxes" / "fake-bid-p2.json").read_text(encoding="utf-8"))
            assert len(lines) == 2 and lines[0] == {
                "text": "Liquidated damages are $500 per day",
                "box": {"left": 0.1, "top": 0.2, "width": 0.5, "height": 0.03},
            }
            # cache file holds the new lists
            saved_payload = json.loads((cache / "fake-bid.pages.json").read_text(encoding="utf-8"))
            assert saved_payload["unreadablePages"] == [3] and saved_payload["blankPages"] == [4]
            cov = eb.coverage_from_pages_payload(saved_payload)
            assert cov == {"pagesRead": 6, "unreadablePages": [3], "blankPages": [4], "ocrPages": 4}, cov
            # second call uses the cache: no more Textract calls
            tx2 = FakeTextract()
            again = eb.extract_pages_hybrid(Path("fake-bid.pdf"), "fake-bid", tx2)
            assert tx2.calls == {} and again["unreadablePages"] == [3]
            # use_cache=False (what --refresh-ocr does) re-OCRs
            tx3 = FakeTextract()
            eb.extract_pages_hybrid(Path("fake-bid.pdf"), "fake-bid", tx3, use_cache=False)
            assert sorted(tx3.calls) == [2, 3, 4, 5, 7]
        finally:
            eb.CACHE_DIR, eb.PAGE_BOXES_DIR, pypdf.PdfReader, eb.render_page_bytes = saved


def test_slug_matches_highlighter():
    for name in ("Springfield OR Complete Bid Book.pdf", "wa-omwbe-soos_creek (specs).PDF", "x.pdf"):
        assert eb.slugify(name) == rh.slugify(name), name
    assert rh.DEFAULT_CACHE_DIR / "page-boxes" == eb.PAGE_BOXES_DIR


def test_old_cache_coverage():
    old = {"totalPages": 4, "ocrPages": 1, "pages": ["a" * 100, "", "b" * 39, "c" * 40]}
    cov = eb.coverage_from_pages_payload(old)
    assert cov == {"pagesRead": 2, "unreadablePages": [2, 3], "blankPages": [], "ocrPages": 1}, cov
    data = {"extractionMeta": {"pagesAnalyzed": 9}}
    eb.update_coverage_meta(data, old)
    assert data["extractionMeta"]["pagesRead"] == 2 and data["extractionMeta"]["pagesAnalyzed"] == 9
    data.update({"id": "x", "filename": "x.pdf", "totalPages": 4})
    entry = eb.build_summary_entry(data)
    assert entry["pagesRead"] == 2 and entry["totalPages"] == 4 and entry["unreadablePageCount"] == 2


# ---------------------------------------------------------------------------
# Highlighter fallback to the box cache
# ---------------------------------------------------------------------------

def write_text_pdf(path: Path, text: str) -> None:
    stream = f"BT /F1 12 Tf 72 700 Td ({text}) Tj ET".encode()
    objs = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
        b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" + stream + b"\nendstream",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    out = b"%PDF-1.4\n"
    offsets = []
    for i, o in enumerate(objs, 1):
        offsets.append(len(out))
        out += f"{i} 0 obj\n".encode() + o + b"\nendobj\n"
    xref = len(out)
    out += f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode()
    for off in offsets:
        out += f"{off:010d} 00000 n \n".encode()
    out += f"trailer\n<< /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    path.write_bytes(out)


def test_highlighter_box_cache_fallback():
    with tempfile.TemporaryDirectory() as tmp:
        tmpd = Path(tmp)
        pdf = tmpd / "My Bid.pdf"
        # Page has 40+ characters of text layer, but the quote is not in it.
        write_text_pdf(pdf, "This page has a text layer with plenty of characters on it")
        cache = tmpd / "cache"
        boxes_dir = cache / "page-boxes"
        boxes_dir.mkdir(parents=True)
        quote = "Liquidated damages are $500 per day"
        # no box file: nothing to fall back to
        r = rh.render_and_highlight(pdf, 1, quote, cache, "p", "r", allow_aws_ocr=False)
        assert r["boxes"] == [] and r["matchMethod"] == "none"
        # vector hit still wins
        r = rh.render_and_highlight(pdf, 1, "text layer with plenty", cache, "p", "r")
        assert r["matchMethod"] == "vector_text" and r["boxes"]
        # box file present: used
        (boxes_dir / "my-bid-p1.json").write_text(
            json.dumps([{"text": quote, "box": {"left": 0.1, "top": 0.2, "width": 0.5, "height": 0.03}}]),
            encoding="utf-8",
        )
        r = rh.render_and_highlight(pdf, 1, quote, cache, "p", "r")
        assert r["matchMethod"] == "textract_bbox" and r["boxes"], r


if __name__ == "__main__":
    tests = [v for k, v in sorted(globals().items()) if k.startswith("test_") and callable(v)]
    for t in tests:
        t()
        print(f"ok  {t.__name__}")
    print(f"\nAll {len(tests)} test groups passed.")

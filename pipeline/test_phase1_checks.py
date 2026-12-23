"""Plain-assert tests for the Phase 1 verification helpers. No AWS needed.

Run: python pipeline/test_phase1_checks.py
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import extract_bids as eb  # noqa: E402


def yes(value, text):
    assert eb.number_in_text(value, text), f"expected {value!r} in {text!r}"


def no(value, text):
    assert not eb.number_in_text(value, text), f"did not expect {value!r} in {text!r}"


def test_number_in_text():
    yes(1000000, "limits of $1,000,000 per occurrence")
    yes(1000000, "limits of $1,000,000.00 per occurrence")
    yes(1000000, "limits of 1000000 per occurrence")
    yes(1000000, "limits of $1 million per occurrence")
    yes(1000000, "limits of $1M per occurrence")
    yes(1500000, "limits of 1.5 million")
    yes(5, "bid security of 5%")
    yes(5, "five percent of the bid")
    yes(5, "five (5) percent")
    yes(5, "retain (5%) of each payment")
    yes(5, "5 percent")
    yes(3.5, "three and one-half percent (3.5%)")
    yes(3.5, "three and one-half percent")
    yes(10, "ten (10) percent")
    yes(60, "for 60 days after bid opening")
    yes(60, "sixty (60) days")
    yes(2500, "$2,500.00 per day")
    yes(2500, "Two Thousand Five Hundred Dollars")
    yes(2500, "two thousand five hundred dollars")
    yes(2000000, "two million dollars")
    yes(1250, "one thousand two hundred fifty dollars")
    yes(25, "twenty-five percent")
    yes(100, "one hundred percent")
    no(5, "limits of 500 dollars")
    no(5, "limits of 1.5 million")
    no(5, "limits of 1.5%")
    no(3.5, "limit of 35 days")
    no(5, "limit of 15 percent")
    no(5000000, "an All-Risk insurance policy equal to the completed value of the Contract")
    no(1000, "$1,000,000 per occurrence")
    no(60, "Section 5-1.60 applies")
    no(5, "see Section 5-1.10")
    no(5, "dated 12/5/2026")
    no(5, "the 5th day")
    no(None, "anything 5")
    no(True, "1")


def test_keywords():
    assert eb.field_keyword_ok("umbrella", "x") is True  # unknown key: no check
    assert eb.field_keyword_ok("umbrellaMinUsd", "Umbrella liability of $5,000,000")
    assert eb.field_keyword_ok("umbrellaMinUsd", "excess coverage of $5,000,000")
    assert not eb.field_keyword_ok("umbrellaMinUsd", "All-Risk builder's risk policy of $5,000,000")
    assert eb.field_keyword_ok("generalLiabilityMinUsd", "Commercial General Liability $1,000,000")
    assert eb.field_keyword_ok("generalLiabilityAggregateUsd", "general liability aggregate")
    assert not eb.field_keyword_ok("generalLiabilityMinUsd", "Auto policy $1,000,000")
    assert eb.field_keyword_ok("liquidatedDamagesPerDayUsd", "$500 for each day of delay")
    assert eb.field_keyword_ok("liquidatedDamagesPerDayUsd", "liquidated sum")
    assert not eb.field_keyword_ok("liquidatedDamagesPerDayUsd", "$500 fee")
    assert eb.field_keyword_ok("retainagePct", "The Owner will retain 5%")
    assert eb.field_keyword_ok("retainagePct", "5% retention")
    assert eb.field_keyword_ok("bidBondPct", "Bid security of 5%")
    assert eb.field_keyword_ok("bidBondPct", "Bid guaranty of 5%")
    assert not eb.field_keyword_ok("bidBondPct", "guaranty of 5%")  # must be about the bid
    assert eb.field_keyword_ok("bidBondPct", "guaranty of 5%", "bid security requirements")
    assert eb.field_keyword_ok("performancePaymentBondPct", "Performance Bond of 100%")
    assert eb.field_keyword_ok("bidValidityDays", "within 60 days")
    assert not eb.field_keyword_ok("bidValidityDays", "within 60 weeks")
    assert eb.field_keyword_ok("dbeMbeGoalPct", "DBE goal 10%")
    assert eb.field_keyword_ok("dbeMbeGoalPct", "Minority Business Enterprise 10%")
    assert not eb.field_keyword_ok("dbeMbeGoalPct", "adbeta 10%")
    assert eb.field_keyword_ok("selfPerformMinPct", "with its own forces at least 30%")
    assert eb.field_keyword_ok("selfPerformMinPct", "self-performed")


def test_quote_normalisation():
    page = "Bidders shall submit a bid\nsecurity of \u201cfive percent\u201d \u2013 not less than the pre-\nbid amount. It\u2019s required."
    pages = ["unrelated text", page]
    # exact despite curly quotes, en dash, line breaks, hyphen line break
    q = "bid security of \"five percent\" - not less than the prebid amount. It's required."
    label, pg = eb.match_quote(q, pages, [2])
    assert (label, pg) == ("exact", 2), (label, pg)
    # hyphen kept variant also matches
    label, _ = eb.match_quote("not less than the pre-bid amount", pages, [2])
    assert label == "exact"
    # soft hyphen stripped
    assert eb.normalize_for_match("sub\u00adstantial   WORK") == "substantial work"
    # close: one word changed
    label, pg = eb.match_quote("Bidders shall submit a bid security of ten percent not less than the amount", pages, [2])
    assert label == "close" and pg == 2, (label, pg)
    # none
    label, _ = eb.match_quote("Totally different sentence about asphalt paving operations", pages, [2])
    assert label == "none"
    # page correction on an exact match elsewhere
    obj = {"quote": "bid security of \"five percent\"", "page": 1, "status": "found"}
    assert eb.verify_single_citation(obj, pages) == (1, 1)
    assert obj["page"] == 2 and obj["quoteMatch"] == "exact" and obj["verifiedInText"] is True
    # ...and on a clearly better close match elsewhere (still not verified)
    obj = {"quote": "Bidders shall submit a bid security of ten percent not less than", "page": 1, "status": "found"}
    assert eb.verify_single_citation(obj, pages) == (0, 1)
    assert obj["page"] == 2 and obj["quoteMatch"] == "close" and obj["verifiedInText"] is False
    # "$ 500" on the page matches "$500" in a quote
    assert eb.normalize_for_match("the amount of $ 500 for each") == "the amount of $500 for each"
    # no quote
    obj = {"quote": None, "page": None, "status": "not_found"}
    assert eb.verify_single_citation(obj, pages) == (0, 0)
    assert obj["quoteMatch"] is None and obj["verifiedInText"] is None


def test_rfi():
    pages = ["alpha beta", "the retainage is not stated anywhere in this document"]
    rfi = {"pages": [1], "quote": "the retainage is not stated anywhere in this document"}
    v, c = eb.verify_rfi_citation(rfi, pages)
    assert (v, c) == (1, 1) and rfi["pages"] == [2, 1] and rfi["quoteMatch"] == "exact"
    rfi = {"pages": [1, 2], "quote": "retainage is not stated anywhere"}
    eb.verify_rfi_citation(rfi, pages)
    assert rfi["pages"] == [1, 2] and rfi["verifiedInText"] is True
    rfi = {"pages": [1], "quote": None}
    assert eb.verify_rfi_citation(rfi, pages) == (0, 0) and "verifiedInText" in rfi


def make_bid():
    pages = [
        "Section 5 INSURANCE. The Contractor shall maintain at all times an All-Risk insurance policy "
        "in an amount equal to the completed value of the Contract.",
        "Commercial General Liability insurance with limits of $1,000,000 each occurrence and "
        "$2,000,000 general aggregate. Liquidated damages are $500 per calendar day. "
        "The Owner will retain five percent (5%) of each progress payment.",
    ]
    def f(value, quote, page, display=None):
        d = eb.empty_citation_field("umbrellaMinUsd")
        d.update({"value": value, "display": display, "status": "found", "page": page, "quote": quote})
        return d
    data = {
        "keyDates": {},
        "structuredRequirements": {
            "umbrellaMinUsd": f(
                5000000,
                "The Contractor shall maintain at all times an All-Risk insurance policy in an amount equal to the completed value of the Contract.",
                1,
                "$5,000,000",
            ),
            "generalLiabilityMinUsd": f(1000000, "Commercial General Liability insurance with limits of $1,000,000 each occurrence", 2, "$1,000,000"),
            "generalLiabilityAggregateUsd": f(2000000, "Commercial General Liability insurance with limits of $1,000,000 each occurrence and $2,000,000 general aggregate", 2, "$2,000,000"),
            "liquidatedDamagesPerDayUsd": f(500, "Liquidated damages are $500 per calendar day", 2),
            "retainagePct": f(5, "The Owner will retain five percent (5%) of each progress payment", 2),
            "bidValidityDays": f(None, None, None),
        },
        "commercialRisks": [],
        "complianceChecklist": [],
        "preBidRfis": [],
    }
    data["structuredRequirements"]["bidValidityDays"]["status"] = "not_found"
    return data, pages


def test_needs_review_transition():
    data, pages = make_bid()
    verified, checked, flagged = eb.verify_bid_data(data, pages)
    sr = data["structuredRequirements"]
    um = sr["umbrellaMinUsd"]
    assert um["status"] == "needs_review", um
    assert um["valueInQuote"] is False
    assert um["value"] == 5000000 and um["page"] == 1 and um["quote"]  # kept for a human to look at
    assert "$5,000,000" in um["reviewReason"] and "does not appear" in um["reviewReason"]
    assert [k for k, _ in flagged] == ["umbrellaMinUsd"], flagged
    for key in ("generalLiabilityMinUsd", "generalLiabilityAggregateUsd", "liquidatedDamagesPerDayUsd", "retainagePct"):
        assert sr[key]["status"] == "found", (key, sr[key])
        assert sr[key]["valueInQuote"] is True
        assert "reviewReason" not in sr[key]
    assert sr["bidValidityDays"]["status"] == "not_found" and "valueInQuote" not in sr["bidValidityDays"]
    assert (verified, checked) == (5, 5), (verified, checked)
    # idempotent
    _, _, flagged2 = eb.verify_bid_data(data, pages)
    assert [k for k, _ in flagged2] == ["umbrellaMinUsd"]
    # wrong keyword with right number -> needs_review
    sr["retainagePct"]["quote"] = "The Owner will pay five percent (5%) of each progress payment"
    eb.check_requirement_values(data)
    assert sr["retainagePct"]["status"] == "needs_review" and "retainage" in sr["retainagePct"]["reviewReason"]
    # fixing the quote returns it to found
    sr["retainagePct"]["quote"] = "The Owner will retain five percent (5%) of each progress payment"
    eb.check_requirement_values(data)
    assert sr["retainagePct"]["status"] == "found" and "reviewReason" not in sr["retainagePct"]
    # summary does not treat needs_review as found
    data.update({"id": "x", "filename": "x.pdf"})
    data["structuredRequirements"]["bidBondPct"] = {"value": 5, "display": "5%", "status": "needs_review"}
    assert eb.build_summary_entry(data)["bidBondDisplay"] is None


def test_defaults_and_prompt():
    assert "generalLiabilityAggregateUsd" in eb.REQUIREMENT_KEYS
    assert "generalLiabilityAggregateUsd" in eb.NUMERIC_REQ_KEYS
    d = {"structuredRequirements": {"generalLiabilityMinUsd": {"value": 1}, "retainagePct": {"value": 2}}}
    eb.ensure_aggregate_field(d)
    assert list(d["structuredRequirements"]) == ["generalLiabilityMinUsd", "generalLiabilityAggregateUsd", "retainagePct"]
    assert d["structuredRequirements"]["generalLiabilityAggregateUsd"]["status"] == "not_found"
    prompt = eb.build_pass1_prompt("f.pdf", 10, "TEXT")
    for bad in ("5000000", "2000000", '"value": 5,', '"value": 100', '"value": 1000', '"value": 60'):
        assert bad not in prompt, bad
    assert "generalLiabilityAggregateUsd" in prompt and "condition" in prompt and "per-occurrence" in prompt.lower()
    for fn in (eb.build_pass2_prompt, eb.build_pass3_prompt):
        p = fn("f.pdf", "TEXT")
        assert '"page": 1' not in p and '[1]' not in p


def _req(key, value, quote, page):
    f = eb.empty_citation_field(key)
    f.update({"value": value, "display": None, "status": "found", "page": page, "quote": quote})
    return {"structuredRequirements": {key: f}}


def test_heading_context_for_topic():
    pages = [
        "intro text\n" + "filler " * 20 + "COMMERCIAL GENERAL LIABILITY\nEach Occurrence $1,000,000.00\nAggregate $2,000,000.00",
        "Nothing relevant here.\nEach Occurrence $1,000,000.00",
    ]
    quote = "Each Occurrence $1,000,000.00"
    # quote alone lacks the topic word: flagged without pages (old behaviour)
    d = _req("generalLiabilityMinUsd", 1_000_000, quote, 1)
    eb.check_requirement_values(d)
    assert d["structuredRequirements"]["generalLiabilityMinUsd"]["status"] == "needs_review"
    # with pages, the heading before the quote satisfies the topic
    d = _req("generalLiabilityMinUsd", 1_000_000, quote, 1)
    assert eb.check_requirement_values(d, pages) == []
    f = d["structuredRequirements"]["generalLiabilityMinUsd"]
    assert f["status"] == "found" and f["valueInQuote"] is True
    # page without a heading still fails
    d = _req("generalLiabilityMinUsd", 1_000_000, quote, 2)
    eb.check_requirement_values(d, pages)
    assert d["structuredRequirements"]["generalLiabilityMinUsd"]["status"] == "needs_review"
    # the number must be in the quote itself: context never satisfies it
    d = _req("generalLiabilityMinUsd", 2_000_000, quote, 1)
    eb.check_requirement_values(d, pages)
    f = d["structuredRequirements"]["generalLiabilityMinUsd"]
    assert f["status"] == "needs_review" and "does not appear" in f["reviewReason"]
    assert "does not mention" not in f["reviewReason"]
    # context is only the 800 characters before the quote
    far = ["LIABILITY INSURANCE\n" + "x " * 600 + quote]
    d = _req("generalLiabilityMinUsd", 1_000_000, quote, 1)
    eb.check_requirement_values(d, far)
    assert d["structuredRequirements"]["generalLiabilityMinUsd"]["status"] == "needs_review"
    # quote not on the page at all: no context
    assert eb.quote_context("totally different words", 1, pages) == ""
    # quote slightly off at the end: first 40 characters locate it
    long_q = "Each Occurrence $1,000,000.00 Aggregate $2,000,000.00 plus words that are not on the page"
    assert "commercial general liability" in eb.quote_context(long_q, 1, pages)
    # text field
    pg = ["Contractor licensing requirements\nThe firm must hold Class A status in this state."]
    t = {"structuredRequirements": {"licenseRequired": {
        "value": "Class A", "status": "found", "page": 1, "quote": "The firm must hold Class A status in this state."}}}
    eb.check_requirement_values(t, pg)
    assert t["structuredRequirements"]["licenseRequired"]["status"] == "found"
    eb.check_requirement_values(t)
    assert t["structuredRequirements"]["licenseRequired"]["status"] == "needs_review"


def test_bid_bond_must_be_about_bid():
    statutory = (
        "The Contractor shall execute and furnish a Statutory Bond for the protection of laborers "
        "and material suppliers in the amount of one hundred percent (100%) of the contract price"
    )
    pages = ["General conditions. " + statutory, "Bid security. Bidders Surety Bond, in the sum of 5% of the amount of the bid"]
    d = _req("bidBondPct", 100, statutory, 1)
    eb.check_requirement_values(d, pages)
    f = d["structuredRequirements"]["bidBondPct"]
    assert f["status"] == "needs_review" and "does not mention a bid bond, guarantee or security" in f["reviewReason"]
    good = "Bidders Surety Bond, in the sum of 5% of the amount of the bid"
    d = _req("bidBondPct", 5, good, 2)
    assert eb.check_requirement_values(d, pages) == []
    assert d["structuredRequirements"]["bidBondPct"]["status"] == "found"
    # "bid" only in the heading before the quote counts
    pages2 = ["BID SECURITY\nA bond in the sum of 5% of the amount is required."]
    d = _req("bidBondPct", 5, "A bond in the sum of 5% of the amount is required.", 1)
    eb.check_requirement_values(d, pages2)
    assert d["structuredRequirements"]["bidBondPct"]["status"] == "found"
    # performance/payment bond field is unaffected
    d = _req("performancePaymentBondPct", 100, statutory, 1)
    eb.check_requirement_values(d, pages)
    assert d["structuredRequirements"]["performancePaymentBondPct"]["status"] == "found"


if __name__ == "__main__":
    tests = [v for k, v in sorted(globals().items()) if k.startswith("test_") and callable(v)]
    for t in tests:
        t()
        print(f"ok  {t.__name__}")
    print(f"\nAll {len(tests)} test groups passed.")

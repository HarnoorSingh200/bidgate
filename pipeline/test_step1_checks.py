"""Plain-assert tests for the step 1 changes (risks, checklist, questions, values). No AWS needed.

Run:        python pipeline/test_step1_checks.py
Check data: python pipeline/test_step1_checks.py --data DIR   (asserts on every bid JSON in DIR)
"""

from __future__ import annotations

import argparse
import contextlib
import io
import json
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import extract_bids as eb  # noqa: E402


def cached_pages(bid_id: str) -> list[str] | None:
    path = eb.CACHE_DIR / f"{bid_id}.pages.json"
    if not path.exists():
        return None
    return json.loads(path.read_text(encoding="utf-8"))["pages"]


def fld(key, value, page, quote, status="found", **extra):
    f = eb.empty_citation_field(key)
    f.update({"value": value, "status": status, "page": page, "quote": quote, **extra})
    return f


def bid(**fields):
    data = {"keyDates": {}, "structuredRequirements": {}}
    eb.fill_requirement_defaults(data)
    for key, field in fields.items():
        data["keyDates" if key in eb.KEY_DATE_KEYS else "structuredRequirements"][key] = field
    return data


class FakeBedrock:
    """Answers by prompt type. `fail` = text that, if in a prompt, makes that call raise."""

    def __init__(self, pass2=None, pass3=None, insurance=None, fail=None):
        self.pass2, self.pass3, self.insurance, self.fail = pass2, pass3, insurance, fail
        self.prompts: list[str] = []

    def converse(self, modelId, system, messages, inferenceConfig):
        prompt = messages[0]["content"][0]["text"]
        self.prompts.append(prompt)
        assert inferenceConfig == {"temperature": 0.0}
        if self.fail and self.fail(prompt):
            raise RuntimeError("boom")
        if "extracting Pass 2" in prompt:
            body = self.pass2(prompt) if callable(self.pass2) else (self.pass2 or {})
        elif "extracting Pass 3" in prompt:
            body = self.pass3(prompt) if callable(self.pass3) else (self.pass3 or {})
        elif "insurance pages" in prompt:
            body = self.insurance or {}
        else:
            body = {}
        return {"usage": {"inputTokens": 10, "outputTokens": 3},
                "output": {"message": {"content": [{"text": json.dumps(body)}]}}}


PAGES = [
    "Liquidated damages of $500 per calendar day will be charged for late completion of the work.",
    "The Bidder shall acknowledge receipt of every addendum on the Bid Form. Failure to do so rejects the bid.",
    "No bid will be received unless the bidder has been pre-qualified by the City before the bid date.",
    "A bid bond of 5 percent of the bid amount shall accompany each proposal submitted to the City.",
    "Mobilization shall begin promptly. Work is due within 90 days. Work hours are 7 am to 5 pm on weekdays.",
]


def risk(title, page, quote, severity="medium", category="Liquidated Damages"):
    return {"category": category, "title": title, "severity": severity, "page": page, "quote": quote}


def chk(item, page, quote, mandatory="true"):
    return {"item": item, "page": page, "quote": quote, "mandatory": mandatory, "category": "Bid Form"}


def test_merge_risks():
    items = [
        risk("Late completion charge", 1, "Liquidated damages of $500 per calendar day will be charged", "medium"),
        risk("Daily charge for late finish", "1", "Liquidated damages of $500 per calendar day", "high"),
        risk("Invented", 1, "purple elephants must dance nightly", "high"),
        risk("No quote", 1, None, "high"),
        risk("Bid bond needed", 4, "A bid bond of 5 percent of the bid amount shall accompany", "low", "Payment & Retainage"),
    ]
    out = eb.merge_risks(items, PAGES)
    assert [r["id"] for r in out] == ["risk-1", "risk-2"]
    assert out[0]["severity"] == "high" and out[0]["page"] == 1 and out[1]["severity"] == "low"
    assert all(r["quoteMatch"] == "exact" for r in out)
    # same wording on two pages with different amounts stays two risks
    pages = ["Liquidated damages of $500 per calendar day apply to phase work.",
             "Liquidated damages of $900 per calendar day apply to phase work."]
    two = eb.merge_risks([risk("Phase A", 1, pages[0]), risk("Phase B charge", 2, pages[1])], pages)
    assert len(two) == 2, two


def test_merge_checklist_and_guarantees():
    items = [
        chk("Submit bid bond", 4, "A bid bond of 5 percent of the bid amount shall accompany each proposal"),
        chk("Include bid security", 4, "bid bond of 5 percent of the bid amount", "false"),
        chk("Made up", 1, "nothing like this is written anywhere at all"),
    ]
    out = eb.merge_checklist(items, PAGES)
    assert [eb.checklist_action(c["item"]) for c in out] == ["addenda", "prequalification", "bidbond"], out
    assert [c["id"] for c in out] == ["chk-1", "chk-2", "chk-3"]
    for c in out:
        assert c["quoteMatch"] == "exact" and c["quote"] in PAGES[c["page"] - 1]
    assert out[2]["mandatory"] is True
    # an addenda item from the AI means none is added by code
    out = eb.merge_checklist(
        [chk("Acknowledge addenda", 2, "The Bidder shall acknowledge receipt of every addendum on the Bid Form.")], PAGES)
    assert [eb.checklist_action(c["item"]) for c in out].count("addenda") == 1
    # pages that say nothing get nothing
    assert eb.merge_checklist([], ["Plain page about pipes."]) == []


def test_after_bid_repeats_and_saved_risks():
    def chk(item, quote):
        return eb.is_after_bid_item({"item": item, "quote": quote})

    assert chk("Furnish a Performance Bond", "The Contractor shall execute and furnish a Performance Bond")
    assert chk("Furnish a progress schedule", "Within 14 days after Bid Opening the successful Contractor will furnish a schedule")
    assert not chk("Submit Bid Security", "Each bid shall be accompanied by a bidder's bond of five percent")
    assert not chk("Submit certificate of insurance", "The certificate of insurance shall be submitted with the bid")
    assert not chk("Hold pre-qualification", "Bids will be accepted from holders of valid certificates")

    late = "the Contractor agrees to pay the City as liquidated damages the Sum of Two Thousand Five Hundred Dollars ($2,500.00) for each and every calendar day"
    start = "failure to commence work costs One Thousand Dollars ($1,000.00) per lane for each day of delay"
    boss = "without a superintendent on site the charge is One Thousand Dollars ($1,000.00) every calendar day"
    old = "The Contractor shall hold harmless the City from every claim"
    pages = [late + " beyond completion. " + start + ". " + boss + ".", late + " for failure to complete all work.", old + "."]

    def risk(cat, title, page, quote):
        return {"category": cat, "title": title, "severity": "high", "page": page, "quote": quote}

    new = [
        risk("Liquidated Damages", "Late finish", 1, late + " beyond completion"),
        risk("Liquidated Damages", "Project not completed", 2, late + " for failure to complete all work"),
        risk("Liquidated Damages", "Slow start", 1, start),
        risk("Liquidated Damages", "Missing superintendent", 1, boss),
    ]
    saved = [risk("Indemnity", "Hold harmless", 3, old), risk("Indemnity", "Invented", 3, "no such words anywhere here at all")]
    titles = [r["title"] for r in eb.merge_risks(new, pages, saved)]
    assert sorted(titles) == ["Hold harmless", "Late finish", "Missing superintendent", "Slow start"], titles


def test_question_deadline_before_opening():
    d = {"keyDates": {}, "structuredRequirements": {}}
    eb.fill_requirement_defaults(d)
    eb.fill_question_deadline(d, ["Bids are due May 1.", "Rules apply. Inquiries must be sent as a bidder inquiry prior to bid opening. Other text."])
    f = d["keyDates"]["rfiCutoffDate"]
    assert (f["status"], f["page"], f["quoteMatch"]) == ("found", 2, "exact") and f["quote"].startswith("Inquiries")
    assert "Deadline for bidder questions" not in [q["subject"] for q in eb.missing_fact_questions(d, [])]
    d["keyDates"]["rfiCutoffDate"] = eb.empty_citation_field("rfiCutoffDate")
    eb.fill_question_deadline(d, ["Any question about payment is settled later. Bid opening is at noon."])
    assert d["keyDates"]["rfiCutoffDate"]["status"] == "not_found"


def test_bid_day_rule():
    pages = ["The bidder signs this form. Affiant states he has no interest.", "Submit a wiring diagram and an affidavit of wages paid."]

    def ok(item, page, quote):
        return eb.is_bid_day_item({"item": item, "page": page, "quote": quote}, pages)

    assert ok("Seal the envelope", 2, "Each bid shall be enclosed in a sealed envelope")
    assert ok("Submit Interest Affidavit", 1, "Affiant states he has no interest")
    assert ok("Contractor licence", 2, "Contractor shall be licensed by the State")
    assert not ok("Submit wiring diagram", 2, "Submit a wiring diagram")
    assert not ok("Submit affidavit of wages paid", 2, "an affidavit of wages paid")


def test_review_only_removes_what_it_may():
    class Reviewer(FakeBedrock):
        def __init__(self, reviews, fail=False):
            super().__init__(fail=(lambda _p: True) if fail else None)
            self.reviews = reviews

        def converse(self, **kw):
            super().converse(**kw)
            return {"usage": {"inputTokens": 1, "outputTokens": 1},
                    "output": {"message": {"content": [{"text": json.dumps({"reviews": self.reviews})}]}}}

    def data():
        late = risk("Late", 1, "Liquidated damages of $500 per calendar day")
        seal = risk("Diaphragm seal", 1, "Diaphragm shall be provided", category="Supply Chain / BABA")
        goal = risk("Goal", 1, "The goal is 12 percent", category="Payment & Retainage")
        for i, r in enumerate((late, seal, goal), 1):
            r["id"] = f"risk-{i}"
        fact = {"id": "rfi-1", "source": "missing_fact", "pages": [], "quote": None, "subject": "Deadline", "draftQuestion": "When?"}
        weak = {"id": "rfi-2", "source": "ambiguity", "pages": [1], "quote": "Work hours", "subject": "Hours", "draftQuestion": "Define hours?"}
        return {"commercialRisks": [late, seal, goal], "preBidRfis": [fact, weak]}

    no = [{"id": i, "keep": "false", "reason": "weak"} for i in ("risk-1", "risk-2", "rfi-1", "rfi-2", "risk-99")]
    d = data()
    eb.review_insights(Reviewer(no), "m", "f.pdf", d, PAGES)
    assert [(r["id"], r["title"]) for r in d["commercialRisks"]] == [("risk-1", "Late"), ("risk-2", "Goal")]
    assert [q["subject"] for q in d["preBidRfis"]] == ["Deadline"]
    yes = {"id": "rfi-2", "keep": "true", "passageA": "Mobilization shall begin promptly", "passageB": "Work is due within 90 days"}
    for change, left in (({}, 2), ({"passageB": "words that are not in the bid"}, 1), ({"passageB": "shall begin promptly"}, 1), ({"passageB": None}, 1)):
        d = data()
        eb.review_insights(Reviewer([{**yes, **change}]), "m", "f.pdf", d, PAGES)
        assert len(d["preBidRfis"]) == left, change
    d = data()
    eb.review_insights(Reviewer([], fail=True), "m", "f.pdf", d, PAGES)
    assert len(d["commercialRisks"]) == 3 and len(d["preBidRfis"]) == 2


def test_guarantees_on_real_text():
    tulsa = cached_pages("tulsa-ok-144949-bid-book")
    if tulsa:
        out = eb.merge_checklist([], tulsa)
        by = {eb.checklist_action(c["item"]): c for c in out}
        assert by["prequalification"]["page"] == 8 and "No bid will be received" in by["prequalification"]["quote"]
        assert by["addenda"]["quoteMatch"] == "exact" and by["prequalification"]["quoteMatch"] == "exact"
    for bid_id in ("wa-parks-2024-culverts-specs", "wa-omwbe-soos-creek-specs",
                   "springfield-or-complete-bid-book", "fmarion-sc-project-manual-2024"):
        pages = cached_pages(bid_id)
        if pages:
            hit = eb.find_addenda_sentence(pages)
            assert hit and eb.match_quote(hit[0], pages, [hit[1]])[0] == "exact", (bid_id, hit)
    spr = cached_pages("springfield-or-complete-bid-book")
    if spr:
        assert eb.find_prequalification_sentence(spr) is None  # welding "prequalified procedures" is not it


def rfi(subject, question, quote, page, topics=("other",)):
    return {"subject": subject, "draftQuestion": question, "quote": quote, "pages": [page], "topics": list(topics)}


def test_questions():
    data = bid(
        retainagePct=fld("retainagePct", 5, 1, "q"),
        liquidatedDamagesPerDayUsd=fld("liquidatedDamagesPerDayUsd", 500, 1, "q"),
        bidDueDate=fld("bidDueDate", "June 1", 2, "q"),
    )
    items = [
        rfi("Money held", "What retainage will be withheld?", "Work hours are 7 am to 5 pm", 5),  # mislabelled
        rfi("Two topics", "Please confirm the work hours and the daily charge.", "Work is due within 90 days", 5,
            ("liquidatedDamagesPerDayUsd", "completionDuration")),
        rfi("No quote", "Which hours apply on weekends?", None, 5),
        rfi("Generic", "Please confirm if there are any conflicts in the documents.", "Mobilization shall begin", 5),
        rfi("Mobilization date",
            "Liquidated damages start after 90 days, so on what date must mobilization begin?",
            "Mobilization shall begin promptly.", 5),
        rfi("Mobilization timing", "Liquidated damages start after 90 days; on what date must mobilization begin?",
            "Mobilization shall begin promptly.", 5),
    ]
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        out = eb.build_questions(data, items, PAGES, [7, 8])
    log = buf.getvalue()
    ai = [q for q in out if q["source"] == "ambiguity"]
    assert [q["subject"] for q in ai] == ["Mobilization date"], (ai, log)
    for text in ("already found: retainagePct", "already found: liquidatedDamagesPerDayUsd", "no quote",
                 "generic question", "duplicate"):
        assert text in log, (text, log)
    missing = [q for q in out if q["source"] == "missing_fact"]
    assert [q["topics"][0] for q in missing] == ["rfiCutoffDate", "bidValidityDays"]
    assert [q["id"] for q in out] == ["rfi-1", "rfi-2", "rfi-3"] and out[:2] == missing
    for q in missing:
        assert q["pages"] == [] and q["quote"] is None and "Not every page could be read" in q["issueFound"]
    # a found field in conflict may be asked about; needs_review gets no missing-fact question
    data["structuredRequirements"]["retainagePct"]["valueConflict"] = True
    data["structuredRequirements"]["bidValidityDays"]["status"] = "needs_review"
    out = eb.build_questions(data, items[:1], PAGES, [])
    assert [q["source"] for q in out] == ["missing_fact", "ambiguity"]
    assert "Not every page" not in out[0]["issueFound"]
    facts = eb.found_facts_text(data)
    assert "bidDueDate: June 1 (page 2)" in facts and "retainagePct" not in facts
    # the code-written questions would pass their own filter for the field they ask about
    for key, _s, _i, question, _c in eb.MISSING_FACT_QUESTIONS:
        assert eb.TOPIC_ASK_PATTERNS[key].search(question.lower()), key


def test_reconcile_uses_only_the_quote():
    def run(**r):
        data = bid()
        data["commercialRisks"] = [{"category": "Liquidated Damages", "page": 1, **r}]
        eb.reconcile_risks_into_requirements(data)
        return data["structuredRequirements"]["liquidatedDamagesPerDayUsd"]

    good = "Liquidated damages of $500 per calendar day"
    assert run(quote=good, quoteMatch="exact")["value"] == 500
    assert run(quote=good, quoteMatch="close")["value"] == 500
    assert run(quote=good, quoteMatch="none")["status"] == "not_found"
    assert run(quote="Damages apply each calendar day", plainEnglish="$900 a day", quoteMatch="exact")["status"] == "not_found"
    assert run(quote="Liquidated damages may reach $50,000 in total", quoteMatch="exact")["status"] == "not_found"
    data = bid()
    data["commercialRisks"] = [{"category": "Prevailing Wage", "quote": "Prevailing wages apply", "quoteMatch": "none"}]
    eb.reconcile_risks_into_requirements(data)
    assert data["structuredRequirements"]["prevailingWageRequired"]["status"] == "not_found"


STATUTORY = ("The Contractor shall execute and furnish a Statutory Bond for the protection of laborers, "
             "mechanics, and material men in a sum equal to one hundred percent (100%) of the contract price.")


def test_bid_bond_strictness():
    assert not eb.field_keyword_ok("bidBondPct", STATUTORY, "bid bidder proposal")
    assert not eb.field_keyword_ok("bidBondPct", "Performance and payment bonds of 100% of the bid")
    assert eb.field_keyword_ok("bidBondPct", "A bid bond of 5% and a performance bond of 100% are required")
    assert eb.field_keyword_ok("bidBondPct", "Bid, performance and payment bonds: 5%, 100%, 100%")
    pages = ["A Certified or Cashier's Check or Bidders Surety Bond, in the sum of 5% of the amount of the bid",
             "Bidder notes. " + STATUTORY]
    data = bid(bidBondPct=fld(
        "bidBondPct", 5, 1, pages[0], status="needs_review", valueConflict=True, reviewReason="different",
        alternatives=[{"value": 100, "page": 2, "quote": STATUTORY, "condition": None}]))
    eb.check_requirement_values(data, pages)
    f = data["structuredRequirements"]["bidBondPct"]
    assert f["status"] == "found" and f["value"] == 5, f
    assert "alternatives" not in f and "reviewReason" not in f and "valueConflict" not in f
    # a conditional alternative that passes the checks stays
    pages = ["Retainage of 5% is withheld.", "For contracts under $150,000, retainage is 10% of the amount."]
    data = bid(retainagePct=fld("retainagePct", 5, 1, pages[0], alternatives=[
        {"value": 10, "page": 2, "quote": "retainage is 10%", "condition": "under $150,000"}]))
    eb.check_requirement_values(data, pages)
    assert data["structuredRequirements"]["retainagePct"]["alternatives"][0]["value"] == 10


def test_aggregate_strictness():
    q = "General Liability Insurance with a combined single limit of not less than $1,000,000.00 for each occurrence."
    data = bid(generalLiabilityAggregateUsd=fld("generalLiabilityAggregateUsd", 1000000, 1, q))
    eb.check_requirement_values(data, [q])
    f = data["structuredRequirements"]["generalLiabilityAggregateUsd"]
    assert f["status"] == "not_found" and f["value"] is None and f["quote"] is None
    imp = bid(generalLiabilityAggregateUsd=fld("generalLiabilityAggregateUsd", 5000000, 1,
                                               "Bodily Injury $5 million aggregate"))
    eb.check_requirement_values(imp, ["MINIMUM AMOUNTS Bodily Injury $5 million aggregate"])
    assert imp["structuredRequirements"]["generalLiabilityAggregateUsd"]["status"] == "needs_review"


def test_saved_tulsa_data():
    pages = cached_pages("tulsa-ok-144949-bid-book")
    path = eb.OUTPUT_BIDS_DIR / "tulsa-ok-144949-bid-book.json"
    if not pages or not path.exists():
        return
    data = json.loads(path.read_text(encoding="utf-8"))
    eb.check_requirement_values(data, pages)
    sr = data["structuredRequirements"]
    assert sr["bidBondPct"]["status"] == "found" and sr["bidBondPct"]["value"] == 5 and "alternatives" not in sr["bidBondPct"]
    assert sr["generalLiabilityAggregateUsd"]["status"] == "not_found"
    soos = cached_pages("wa-omwbe-soos-creek-specs")
    if soos:
        data = json.loads((eb.OUTPUT_BIDS_DIR / "wa-omwbe-soos-creek-specs.json").read_text(encoding="utf-8"))
        before = [a["value"] for a in data["structuredRequirements"]["retainagePct"].get("alternatives", [])]
        eb.check_requirement_values(data, soos)
        assert [a["value"] for a in data["structuredRequirements"]["retainagePct"].get("alternatives", [])] == before


def test_contract_value():
    cases = {
        "wa-omwbe-soos-creek-specs": (2500000, 2500000, 5),
        "wa-parks-2024-culverts-specs": (2026000, 2285000, 5),
        "fmarion-sc-project-manual-2024": (1500000, 2000000, 4),
    }
    for bid_id, expected in cases.items():
        pages = cached_pages(bid_id)
        if pages:
            hit = eb.find_contract_value(pages)
            assert (hit["low"], hit["high"], hit["page"]) == expected, (bid_id, hit)
            assert hit["quote"] in pages[hit["page"] - 1]
    for text in ("Projects estimated at or over $1,000,000 require apprentices.",
                 "ESTIMATED AT $1,000,000 OR MORE", "If the estimated cost: $1,000,000 or more",
                 "Estimate is in excess of $1,000,000 for Public Works"):
        assert eb.find_contract_value([text]) is None, text
    assert eb.find_contract_value(["Engineer\u2019s Estimate: $2.5 million"])["low"] == 2500000

    data = {"estimatedValueUsd": None}
    eb.apply_contract_value(data, ["ESTIMATED BID RANGE: $ 2,026,000 - $ 2,285,000 "])
    assert data["estimatedValueDisplay"] == "$2,026,000 to $2,285,000" and data["estimatedValueUsd"] == 2155500
    assert data["estimatedValuePage"] == 1 and data["estimatedValueLowUsd"] == 2026000
    data = {"estimatedValueUsd": 750000}
    eb.apply_contract_value(data, ["nothing", "The work is worth about $750,000 in total."])
    assert (data["estimatedValueLowUsd"], data["estimatedValueHighUsd"], data["estimatedValuePage"]) == (750000, 750000, 2)
    data = {"estimatedValueUsd": 750000}
    eb.apply_contract_value(data, ["no figure here"])
    assert data["estimatedValueUsd"] is None and data["estimatedValueDisplay"] == "Not Stated in Document"
    data.update({"id": "x", "filename": "x.pdf"})
    assert {"estimatedValueLowUsd", "estimatedValueHighUsd", "estimatedValuePage"} <= set(eb.build_summary_entry(data))


def soos_levels(page_header=35, page=36, top_occ=2000000, top_agg=4000000):
    return {"levels": [
        {"minContractUsd": None, "maxContractUsd": 100000, "perOccurrenceUsd": 1000000, "aggregateUsd": 1000000,
         "page": page, "conditionQuote": "For a contract less than $100,000.00",
         "perOccurrenceQuote": "Each Occurrence $1,000,000.00",
         "aggregateQuote": "General Aggregate Limits $1,000,000.00"},
        {"minContractUsd": 100000, "maxContractUsd": 5000000, "perOccurrenceUsd": None, "aggregateUsd": 2000000,
         "page": page, "conditionQuote": "For contracts over $100,000.00 but less than $5,000,000.00",
         "perOccurrenceQuote": None,
         "aggregateQuote": "General Aggregate and Products \u2013 Commercial Operations Limit of not less than $2,000,000.00."},
        {"minContractUsd": 5000000, "maxContractUsd": None, "perOccurrenceUsd": top_occ, "aggregateUsd": top_agg,
         "page": page, "conditionQuote": "contract over $5,000,000.00",
         "perOccurrenceQuote": f"Each Occurrence ${top_occ:,}.00",
         "aggregateQuote": f"General Aggregate Limits ${top_agg:,}.00"},
    ]}


def saved(bid_id):
    return json.loads((eb.OUTPUT_BIDS_DIR / f"{bid_id}.json").read_text(encoding="utf-8"))


def run_levels(bid_id, levels, low, high):
    pages = cached_pages(bid_id)
    data = saved(bid_id)
    data["estimatedValueLowUsd"], data["estimatedValueHighUsd"] = low, high
    fake = FakeBedrock(insurance=levels)
    eb.apply_insurance_by_size(fake, "m", "f.pdf", data, pages)
    assert len(fake.prompts) == 1
    eb.verify_bid_data(data, pages)
    sr = data["structuredRequirements"]
    return sr["generalLiabilityMinUsd"], sr["generalLiabilityAggregateUsd"], data, pages


def test_insurance_by_size():
    for bid_id, header, page, occ, agg in (
        ("wa-omwbe-soos-creek-specs", 35, 36, 2000000, 4000000),
        ("wa-parks-2024-culverts-specs", 89, 89, 2500000, 5000000),
    ):
        if not cached_pages(bid_id):
            continue
        assert page in eb.select_insurance_pages(cached_pages(bid_id))
        levels = soos_levels(header, page, occ, agg)
        # value in the middle level
        mn, ag, data, pages = run_levels(bid_id, levels, 2500000, 2500000)
        assert ag["status"] == "found" and ag["value"] == 2000000 and ag["page"] == page, ag
        assert ag["condition"] == "for contracts $100,000 to $5,000,000"
        assert sorted(a["value"] for a in ag["alternatives"]) == [1000000, agg]
        assert all(a["condition"] for a in ag["alternatives"])
        assert mn["status"] == "found" and mn["value"] == 1000000
        # the bid says "limits as listed for contracts below $100,000": same number, this contract's own size
        assert mn["condition"] == "for contracts $100,000 to $5,000,000", mn
        # --reverify style re-check keeps the chosen level
        eb.verify_bid_data(data, pages)
        again = data["structuredRequirements"]["generalLiabilityAggregateUsd"]
        assert again["status"] == "found" and again["value"] == 2000000 and len(again["alternatives"]) == 2
        # unknown value
        mn, ag, data, pages = run_levels(bid_id, levels, None, None)
        for f in (mn, ag):
            assert f["status"] == "needs_review" and f["levelUnresolved"] and "not stated" in f["reviewReason"], f
        eb.verify_bid_data(data, pages)
        assert data["structuredRequirements"]["generalLiabilityAggregateUsd"]["status"] == "needs_review"
        # range spanning levels
        mn, ag, _d, _p = run_levels(bid_id, levels, 4000000, 6000000)
        assert ag["status"] == "needs_review" and "more than one level" in ag["reviewReason"]
        assert mn["status"] == "needs_review"
    pages = cached_pages("wa-omwbe-soos-creek-specs")
    if pages:
        bad = soos_levels()["levels"][1]
        bad["aggregateUsd"] = 3000000  # number not in its quote
        assert eb.verify_insurance_levels([bad], pages)[0]["aggregateUsd"] is None
        bad["conditionQuote"] = "for contracts above the moon"
        assert eb.verify_insurance_levels([bad], pages) == []


def test_chunks_and_failures():
    pages = [PAGES[0], PAGES[1], PAGES[3]]
    original = eb.build_page_chunks
    eb.build_page_chunks = lambda pg, max_chars=0: original(pg, max_chars=150)  # one page per chunk
    try:
        def pass2(prompt):
            if "[PAGE 1]" in prompt:
                return {"commercialRisks": [risk("Late charge", 1, "Liquidated damages of $500 per calendar day")]}
            return {"complianceChecklist": [chk("Submit bid bond", 3, "A bid bond of 5 percent of the bid amount")]}

        fake = FakeBedrock(pass2=pass2, fail=lambda p: "extracting Pass 2" in p and "[PAGE 2]" in p)
        data = bid()
        in_tok, out_tok, failed = eb.run_insights(fake, "m", "f.pdf", data, pages, [], reconcile=True)
        assert failed == [2], failed
        p2 = [p for p in fake.prompts if "extracting Pass 2" in p]
        assert len(p2) == 4 and sum("[PAGE 2]" in p for p in p2) == 2  # failed chunk tried twice
        assert any("part 3 of 3 of this document: pages 3 to 3" in p for p in p2)
        assert len(data["commercialRisks"]) == 1
        assert {eb.checklist_action(c["item"]) for c in data["complianceChecklist"]} == {"addenda", "bidbond"}
        assert data["structuredRequirements"]["liquidatedDamagesPerDayUsd"]["value"] == 500
        assert (in_tok, out_tok) == (50, 15)
        # facts found are passed to pass 3, and no missing-fact question for them
        assert all("liquidatedDamagesPerDayUsd: $500/day" in p for p in fake.prompts if "extracting Pass 3" in p)
        assert "liquidatedDamagesPerDayUsd" not in [q["topics"][0] for q in data["preBidRfis"]]
        # every chunk failing raises instead of emptying saved lists
        try:
            eb.run_insights(FakeBedrock(fail=lambda p: True), "m", "f.pdf", bid(), pages, [], reconcile=False)
        except RuntimeError:
            pass
        else:
            raise AssertionError("expected an error")
    finally:
        eb.build_page_chunks = original


def live_snapshot():
    return {p.name: p.read_bytes() for p in eb.OUTPUT_BIDS_DIR.glob("*.json")}


def test_out_dir_leaves_live_files_alone():
    live = live_snapshot()
    pdfs = [name for name in sorted(live) if name != "index.json" and cached_pages(name[:-5])]
    if not pdfs:
        return
    saved_loader, saved_argv = eb.load_aws_clients, sys.argv
    with tempfile.TemporaryDirectory() as tmp:
        samples = Path(tmp) / "samples"
        samples.mkdir()
        for name in pdfs:
            (samples / f"{name[:-5]}.pdf").write_bytes(b"")  # pages come from the cache
        out = Path(tmp) / "out"
        fake = FakeBedrock()
        saved_samples = eb.REAL_SAMPLES_DIR
        eb.REAL_SAMPLES_DIR = samples
        eb.load_aws_clients = lambda profile, region: (None, fake)
        sys.argv = ["x", "--insights-only", "--all", "--out-dir", str(out)]
        try:
            assert eb.main() == 0
            assert live_snapshot() == live, "a live file changed"
            index = json.loads((out / "index.json").read_text(encoding="utf-8"))
            order = [e["id"] for e in json.loads(live["index.json"])]
            assert [e["id"] for e in index] == [i for i in order if f"{i}.json" in pdfs]
            for name in pdfs:
                new = json.loads((out / name).read_text(encoding="utf-8"))
                old = json.loads(live[name])
                assert new["regulatory2026Alerts"] == old["regulatory2026Alerts"]
                assert new["extractionMeta"]["insightsRerun"]["inputTokens"] > 0
                assert "insightsFailedPages" not in new["extractionMeta"]
                assert new["title"] == old["title"]
            assert not any("Regulatory Guardrails" in p for p in fake.prompts)
            sys.argv = ["x", "--insights-only", "--all", "--out-dir", str(eb.OUTPUT_BIDS_DIR)]
            with contextlib.redirect_stderr(io.StringIO()):
                try:
                    eb.main()
                except SystemExit:
                    pass
                else:
                    raise AssertionError("the live folder must be refused as --out-dir")
            assert live_snapshot() == live
        finally:
            eb.load_aws_clients, sys.argv, eb.REAL_SAMPLES_DIR = saved_loader, saved_argv, saved_samples


# ---------------------------------------------------------------------------
# Data check on real output
# ---------------------------------------------------------------------------

def check_data(bids_dir: Path) -> int:
    problems: list[str] = []
    files = [p for p in sorted(bids_dir.glob("*.json")) if p.name != "index.json"]
    if not files:
        print(f"No bid JSON files in {bids_dir}")
        return 1
    for path in files:
        data = json.loads(path.read_text(encoding="utf-8"))
        bid_id = path.stem
        sr = data["structuredRequirements"]
        for q in data.get("preBidRfis", []):
            asked = eb.found_topics_asked(data, q)
            if asked:
                problems.append(f"{bid_id}: {q.get('id')} asks about found {', '.join(asked)}")
            if q.get("source") != "missing_fact" and (not q.get("quote") or q.get("quoteMatch") not in ("exact", "close")):
                problems.append(f"{bid_id}: {q.get('id')} has no quote on the page")
        for item in data.get("commercialRisks", []) + data.get("complianceChecklist", []):
            if not item.get("quote") or item.get("quoteMatch") not in ("exact", "close"):
                problems.append(f"{bid_id}: {item.get('id')} has no quote on the page")
        agg = sr.get("generalLiabilityAggregateUsd") or {}
        if bid_id.startswith(("wa-omwbe-soos-creek", "wa-parks")):
            if (agg.get("status"), agg.get("value")) != ("found", 2000000):
                problems.append(f"{bid_id}: aggregate is {agg.get('status')} {agg.get('value')}, expected found 2000000")
        if bid_id.startswith("tulsa"):
            if agg.get("status") != "not_found":
                problems.append(f"{bid_id}: aggregate is {agg.get('status')} {agg.get('value')}, expected not_found")
            bond = sr.get("bidBondPct") or {}
            if (bond.get("status"), bond.get("value")) != ("found", 5) or bond.get("valueConflict") or bond.get("alternatives"):
                problems.append(f"{bid_id}: bid bond is not a plain found 5")
        actions = {eb.checklist_action(c.get("item")) for c in data.get("complianceChecklist", [])}
        pages = cached_pages(bid_id)
        if pages is None:
            problems.append(f"{bid_id}: no cached page text, addenda item not checked")
        elif eb.find_addenda_sentence(pages) and "addenda" not in actions:
            problems.append(f"{bid_id}: checklist has no addenda item")
        if bid_id.startswith("tulsa") and "prequalification" not in actions:
            problems.append(f"{bid_id}: checklist has no pre-qualification item")
    for p in problems:
        print(f"FAIL  {p}")
    print(f"\n{len(files)} bids checked, {len(problems)} problems")
    return 1 if problems else 0


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--data", type=Path, help="Check the bid JSON files in this folder instead of running tests")
    args = parser.parse_args()
    if args.data:
        return check_data(args.data)
    tests = [v for k, v in sorted(globals().items()) if k.startswith("test_") and callable(v)]
    for t in tests:
        with contextlib.redirect_stdout(io.StringIO()):
            t()
        print(f"ok  {t.__name__}")
    print(f"\nAll {len(tests)} test groups passed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())

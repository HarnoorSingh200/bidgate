"""Does the online reader turn away documents that aren't construction bids, and let real ones in?

Uses the real AI (about 10 cents). Run: python pipeline/check_guardrail.py
Reads the made-up documents in not_bids.py, the six example bids, and the first pages of those bids.
With --ai-only the free word check is skipped, to see how the AI does on its own.
"""

from __future__ import annotations

import concurrent.futures
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import bid_reader as br  # noqa: E402
from not_bids import NOT_BIDS  # noqa: E402

CACHE = Path(__file__).resolve().parent / "cache"


def main() -> int:
    if "--ai-only" in sys.argv:
        br.MIN_BID_TERMS = 0
    cases: list[tuple[str, bool, list[str]]] = [(name, False, pages) for name, pages in NOT_BIDS.items()]
    for f in sorted(CACHE.glob("*.pages.json")):
        saved = json.loads(f.read_text(encoding="utf-8"))
        pages = [p if isinstance(p, str) else p.get("text", "") for p in (saved["pages"] if isinstance(saved, dict) else saved)]
        name = f.name[:18]
        cases += [(name, True, pages), (f"{name} first 25 pages", True, pages[:25])]
    bedrock = br.MeteredBedrock(br.client("bedrock-runtime"), 0.5)

    def check(case: tuple[str, bool, list[str]]) -> tuple[bool, str]:
        name, is_bid, pages = case
        try:
            br.check_kind(bedrock, pages)
            let_in, why = True, ""
        except br.NotABid as exc:
            let_in, why = False, str(exc).split(". ")[0]
        return let_in == is_bid, f"{'ok   ' if let_in == is_bid else 'WRONG'} {'let in ' if let_in else 'refused'} {name} ({len(br.bid_terms(pages))} bid words) {why}"

    with concurrent.futures.ThreadPoolExecutor(6) as pool:
        results = list(pool.map(check, cases))
    print("\n".join(line for _ok, line in results))
    wrong = sum(not ok for ok, _line in results)
    print(f"{len(results) - wrong} of {len(results)} right, {bedrock.calls} AI calls, ${bedrock.spent_usd:.3f}")
    return 1 if wrong else 0


if __name__ == "__main__":
    raise SystemExit(main())

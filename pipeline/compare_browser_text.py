"""How well do the saved quotes match when the page text comes from the browser's PDF reader (pdf.js)?

The example bids were read with pypdf; a visitor's upload is read with pdf.js. This checks every saved
quote against the pdf.js text of the same page. Run: python pipeline/compare_browser_text.py
"""

from __future__ import annotations

import concurrent.futures
import json
import subprocess
import tempfile
from collections import Counter
from pathlib import Path

import extract_bids as eb

WEB = eb.WORKSPACE_ROOT / "web"


def read(pdf: Path) -> dict:
    out = Path(tempfile.mkdtemp()) / "pages.json"
    subprocess.run(["node", str(WEB / "tests" / "measure-pdf-text.mjs"), str(pdf), str(out)], check=True, cwd=WEB)
    return json.loads(out.read_text(encoding="utf-8"))


def main() -> None:
    pdfs = sorted((WEB / "public" / "pdfs").glob("*.pdf"))
    with concurrent.futures.ThreadPoolExecutor(3) as pool:
        texts = dict(zip(pdfs, pool.map(read, pdfs)))
    for pdf, got in texts.items():
        pages = got["pages"]
        bid = json.loads((eb.OUTPUT_BIDS_DIR / f"{pdf.stem}.json").read_text(encoding="utf-8"))
        short = {i + 1 for i, t in enumerate(pages) if len(t.strip()) < eb.OCR_MIN_CHARS}
        count: Counter = Counter()
        for obj in eb.iter_citation_objects(bid):
            if not obj.get("quote") or not isinstance(obj.get("page"), int):
                continue
            if obj["page"] in short:
                count["on a scanned page"] += 1
                continue
            label = eb.match_quote(obj["quote"], pages, [obj["page"]])[0]
            count[label] += 1
            if label == "none" or (label == "close" and obj.get("quoteMatch") == "exact"):
                print(f"   p{obj['page']} {label}: {obj['quote'][:110]!r}")
        print(f"{pdf.stem[:28]:28} {len(pages)} pages, {len(short)} short, read in {got['seconds']:.0f}s: {dict(count)}")


if __name__ == "__main__":
    main()

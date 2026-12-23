"""Save everything the quote viewer needs as ready-made files, so the website never runs Python.

For every page and quote the app can open, this writes:
  web/public/pages/<bid>/p<N>.webp    the page image
  web/src/data/highlights/<bid>.json  where to draw the highlight boxes
  web/public/pdfs/<file>.pdf          the full bid package

Run it again whenever the files in web/src/data/bids change:
  python pipeline/prepare_web_assets.py                 (no AWS calls)
  python pipeline/prepare_web_assets.py --allow-aws-ocr (reads scanned pages not yet cached)
"""

from __future__ import annotations

import argparse
import json
import shutil
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
from typing import Any

from PIL import Image

import render_highlighted_page as rh

WEB = rh.WORKSPACE_ROOT / "web"
BIDS_DIR = WEB / "src" / "data" / "bids"
HIGHLIGHTS_DIR = WEB / "src" / "data" / "highlights"
PAGES_DIR = WEB / "public" / "pages"
PDFS_DIR = WEB / "public" / "pdfs"
SAMPLES_DIR = rh.WORKSPACE_ROOT / "real-samples"


def collect_targets(bid: dict[str, Any]) -> set[tuple[int, str]]:
    """Every (page, quote) the verdict page can open. A missing page opens page 1, as in the viewer."""
    found: set[tuple[int, str]] = {(1, "")}

    def add(page: Any, quote: Any) -> None:
        p = page if isinstance(page, int) and page > 0 else 1
        found.add((p, quote if isinstance(quote, str) else ""))

    def walk(node: Any) -> None:
        if isinstance(node, dict):
            if "quote" in node:
                pages = node.get("pages")
                add(pages[0] if pages else node.get("page"), node["quote"])
            for value in node.values():
                walk(value)
        elif isinstance(node, list):
            for value in node:
                walk(value)

    walk(bid)
    # Two rows the scoring engine builds itself (web/src/lib/scoring-engine.ts).
    add(1, bid.get("projectSummaryPlainEnglish"))
    display = bid.get("estimatedValueDisplay")
    add(
        bid.get("estimatedValuePage"),
        bid.get("estimatedValueQuote") or (display if display != "Not Stated in Document" else ""),
    )
    return found


def prepare_bid(path: Path, allow_ocr: bool) -> dict[str, Any]:
    bid = json.loads(path.read_text(encoding="utf-8"))
    pdf = SAMPLES_DIR / bid["filename"]
    out_dir = PAGES_DIR / path.stem
    out_dir.mkdir(parents=True, exist_ok=True)

    pages: dict[str, Any] = {}
    unpinned: list[int] = []
    for page, quote in sorted(collect_targets(bid)):
        res = rh.render_and_highlight(
            pdf, page, quote, rh.DEFAULT_CACHE_DIR, rh.DEFAULT_PROFILE, rh.DEFAULT_REGION, allow_ocr
        )
        entry = pages.get(str(page))
        if entry is None:
            with Image.open(rh.DEFAULT_CACHE_DIR / "rendered-pages" / res["imageFilename"]) as im:
                im.convert("RGB").save(out_dir / f"p{page}.webp", "WEBP", quality=80, method=6)
            entry = pages[str(page)] = {"width": res["width"], "height": res["height"], "quotes": {}}
        if quote:
            entry["quotes"][quote] = {"method": res["matchMethod"], "boxes": res["boxes"]}
            if not res["boxes"]:
                unpinned.append(page)

    # Drop images of pages no longer quoted.
    for old in out_dir.glob("p*.webp"):
        if old.stem[1:] not in pages:
            old.unlink()

    HIGHLIGHTS_DIR.mkdir(parents=True, exist_ok=True)
    (HIGHLIGHTS_DIR / path.name).write_text(
        json.dumps(pages, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8", newline="\n"
    )
    PDFS_DIR.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(pdf, PDFS_DIR / pdf.name)
    return {
        "bid": path.stem,
        "pages": len(pages),
        "quotes": sum(len(p["quotes"]) for p in pages.values()),
        "unpinned": unpinned,
        "kb": sum(f.stat().st_size for f in out_dir.glob("*.webp")) // 1024,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--allow-aws-ocr", action="store_true", help="Call AWS Textract for uncached scanned pages")
    args = parser.parse_args()
    bids = [p for p in sorted(BIDS_DIR.glob("*.json")) if p.name != "index.json"]
    with ProcessPoolExecutor(max_workers=6) as pool:
        for r in pool.map(prepare_bid, bids, [args.allow_aws_ocr] * len(bids)):
            print(f"{r['bid']}: {r['pages']} pages, {r['quotes']} quotes, {r['kb']} KB, no box on pages {r['unpinned']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

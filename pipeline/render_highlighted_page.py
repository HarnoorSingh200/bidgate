"""Render a PDF page to a cached high-DPI PNG and locate exact highlight bounding boxes for a quote.

Supports both:
  1. Digital vector PDFs via pypdfium2 textpage search (normalized top-left rects).
  2. Scanned image PDFs via cached AWS Textract LINE bounding boxes.
"""

from __future__ import annotations

import argparse
import difflib
import io
import json
import re
import subprocess
import sys
from pathlib import Path
from typing import Any

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError
import pypdfium2 as pdfium


WORKSPACE_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_CACHE_DIR = WORKSPACE_ROOT / "pipeline" / "cache"
DEFAULT_PROFILE = "hackathon"
DEFAULT_REGION = "us-east-1"
MAX_TEXTRACT_BYTES = 4 * 1024 * 1024
RENDER_SCALE = 2.0


def slugify(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", Path(name).stem.lower()).strip("-")


def normalize_text(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", value.lower()).strip()


def merge_same_line_boxes(boxes: list[dict[str, float]]) -> list[dict[str, float]]:
    """Merge overlapping or adjacent highlight boxes that sit on the same horizontal line."""
    if not boxes:
        return []
    ordered = sorted(boxes, key=lambda b: (round(b["top"], 3), b["left"]))
    merged: list[dict[str, float]] = [ordered[0].copy()]
    for cur in ordered[1:]:
        prev = merged[-1]
        prev_bottom = prev["top"] + prev["height"]
        cur_bottom = cur["top"] + cur["height"]
        prev_right = prev["left"] + prev["width"]
        cur_right = cur["left"] + cur["width"]
        vert_overlap = min(prev_bottom, cur_bottom) - max(prev["top"], cur["top"])
        min_h = max(0.0001, min(prev["height"], cur["height"]))
        same_line = (vert_overlap / min_h) > 0.45
        near_horiz = cur["left"] <= (prev_right + 0.02)
        if same_line and near_horiz:
            new_left = min(prev["left"], cur["left"])
            new_top = min(prev["top"], cur["top"])
            new_right = max(prev_right, cur_right)
            new_bottom = max(prev_bottom, cur_bottom)
            prev["left"] = new_left
            prev["top"] = new_top
            prev["width"] = new_right - new_left
            prev["height"] = new_bottom - new_top
        else:
            merged.append(cur.copy())
    return merged


def clamp_box(left: float, top: float, width: float, height: float, pad: float = 0.004) -> dict[str, float]:
    l_pad = max(0.0, left - pad)
    t_pad = max(0.0, top - pad * 0.7)
    r_pad = min(1.0, left + width + pad)
    b_pad = min(1.0, top + height + pad * 0.7)
    return {
        "left": round(l_pad, 5),
        "top": round(t_pad, 5),
        "width": round(max(0.002, r_pad - l_pad), 5),
        "height": round(max(0.002, b_pad - t_pad), 5),
    }


def search_vector_rects(textpage: Any, page_w: float, page_h: float, quote: str) -> list[dict[str, float]]:
    """Search vector PDF textpage for exact quote, falling back to sliding word windows."""
    if not quote.strip() or page_w <= 0 or page_h <= 0:
        return []

    def rects_for_query(query: str) -> list[dict[str, float]]:
        found: list[dict[str, float]] = []
        q = query.strip()
        if len(q) < 4:
            return found
        searcher = textpage.search(q, match_case=False)
        hits = 0
        while hits < 25:
            res = searcher.get_next()
            if res is None:
                break
            char_idx, count = res
            n_rects = textpage.count_rects(char_idx, count)
            for i in range(n_rects):
                l_pt, b_pt, r_pt, t_pt = textpage.get_rect(i)
                norm_left = min(l_pt, r_pt) / page_w
                norm_right = max(l_pt, r_pt) / page_w
                # Convert PDF bottom-left origin to browser top-left origin.
                norm_top = (page_h - max(b_pt, t_pt)) / page_h
                norm_bottom = (page_h - min(b_pt, t_pt)) / page_h
                if norm_right > norm_left and norm_bottom > norm_top:
                    found.append(
                        clamp_box(
                            norm_left,
                            norm_top,
                            norm_right - norm_left,
                            norm_bottom - norm_top,
                        )
                    )
            hits += 1
        return found

    clean_quote = re.sub(r"\s+", " ", quote).strip(" \"'\u201c\u201d\u2018\u2019")
    direct = rects_for_query(clean_quote)
    if direct:
        return merge_same_line_boxes(direct)[:40]

    # Try shorter sliding word windows to handle multi-line breaks or minor punctuation differences.
    words = [w for w in clean_quote.split(" ") if w]
    collected: list[dict[str, float]] = []
    for win_size in (6, 4, 3):
        if len(words) < win_size:
            continue
        step = max(1, win_size - 2)
        for i in range(0, len(words) - win_size + 1, step):
            chunk = " ".join(words[i : i + win_size])
            chunk_hits = rects_for_query(chunk)
            if chunk_hits:
                collected.extend(chunk_hits)
        if collected:
            break

    # Final fallback: try significant 2-word pairs or longest distinctive phrase.
    if not collected and len(words) >= 2:
        for i in range(len(words) - 1):
            pair = f"{words[i]} {words[i + 1]}"
            if len(re.sub(r"[^a-zA-Z0-9]", "", pair)) >= 8:
                collected.extend(rects_for_query(pair))
                if len(collected) >= 8:
                    break

    return merge_same_line_boxes(collected)[:40]


def load_textract_client(profile: str, region: str) -> Any:
    """Create a Textract client using AWS CLI exported credentials."""
    try:
        raw = subprocess.check_output(
            ["aws", "configure", "export-credentials", "--profile", profile, "--format", "process"],
            text=True,
        )
        creds = json.loads(raw)
        session = boto3.Session(
            aws_access_key_id=creds["AccessKeyId"],
            aws_secret_access_key=creds["SecretAccessKey"],
            aws_session_token=creds.get("SessionToken"),
            region_name=region,
        )
    except (subprocess.CalledProcessError, KeyError, json.JSONDecodeError):
        session = boto3.Session(region_name=region)

    cfg = Config(retries={"total_max_attempts": 3, "mode": "adaptive"}, connect_timeout=10, read_timeout=60)
    return session.client("textract", config=cfg)


def get_or_fetch_textract_lines(
    png_path: Path,
    box_cache_path: Path,
    profile: str,
    region: str,
) -> list[dict[str, Any]]:
    """Return cached Textract LINE blocks (text + normalized bbox) for a scanned PDF page."""
    if box_cache_path.exists():
        return json.loads(box_cache_path.read_text(encoding="utf-8"))

    raw_bytes = png_path.read_bytes()
    if len(raw_bytes) > MAX_TEXTRACT_BYTES:
        from PIL import Image

        img = Image.open(io.BytesIO(raw_bytes)).convert("L")
        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=82, optimize=True)
        raw_bytes = buf.getvalue()

    tx = load_textract_client(profile, region)
    resp = tx.detect_document_text(Document={"Bytes": raw_bytes})
    lines: list[dict[str, Any]] = []
    for block in resp.get("Blocks", []):
        if block.get("BlockType") == "LINE" and block.get("Text"):
            bb = block.get("Geometry", {}).get("BoundingBox", {})
            lines.append(
                {
                    "text": block["Text"],
                    "box": {
                        "left": float(bb.get("Left", 0.0)),
                        "top": float(bb.get("Top", 0.0)),
                        "width": float(bb.get("Width", 0.0)),
                        "height": float(bb.get("Height", 0.0)),
                    },
                }
            )
    box_cache_path.parent.mkdir(parents=True, exist_ok=True)
    box_cache_path.write_text(json.dumps(lines, ensure_ascii=False), encoding="utf-8")
    return lines


def _page_tokens(lines: list[dict[str, Any]]) -> tuple[list[str], list[int]]:
    """All OCR words on the page in reading order, and which line each word is on."""
    tokens: list[str] = []
    owner: list[int] = []
    for i, item in enumerate(lines):
        for tok in normalize_text(item.get("text", "")).split():
            tokens.append(tok)
            owner.append(i)
    return tokens, owner


def _line_gap(lines: list[dict[str, Any]], i: int, chosen: set[int]) -> float:
    """Vertical distance (share of page height) from line i to the nearest chosen line."""
    a = lines[i]["box"]
    gaps = [
        max(0.0, a["top"] - (b["top"] + b["height"]), b["top"] - (a["top"] + a["height"]))
        for b in (lines[k]["box"] for k in chosen)
    ]
    return min(gaps, default=0.0)


def _match_part(lines: list[dict[str, Any]], tokens: list[str], owner: list[int], words: list[str]) -> set[int]:
    """Line numbers holding one unbroken part of a quote."""
    n, m = len(words), len(tokens)
    # 1. The whole part as one continuous run.
    for j in range(m - n + 1):
        if tokens[j : j + n] == words:
            return set(owner[j : j + n])

    # 2. Otherwise build it from the longest runs of words found on the page. This copes with
    # OCR slips, and with columns and tables where the reading order jumps around.
    vocab = list(dict.fromkeys(words))
    fixed: dict[str, str] = {}
    for tok in set(tokens) - set(vocab):
        if len(tok) >= 4 and tok.isalpha():
            close = difflib.get_close_matches(tok, vocab, n=1, cutoff=0.8)
            if close:
                fixed[tok] = close[0]
    page = [fixed.get(tok, tok) for tok in tokens]

    runs: list[tuple[int, int, int]] = []  # (length, quote start, page start)
    prev = [0] * (m + 1)
    for i in range(n):
        cur = [0] * (m + 1)
        for j in range(m):
            if words[i] == page[j]:
                cur[j + 1] = prev[j] + 1
        for j in range(m):
            length = cur[j + 1]
            if length >= 2 and (i + 1 == n or j + 1 == m or words[i + 1] != page[j + 1]):
                runs.append((length, i - length + 1, j - length + 1))
        prev = cur

    used = [False] * n
    chosen: set[int] = set()
    longest = 0
    while True:
        best: tuple[int, float, int, int] | None = None
        for length, qi, pj in runs:
            # Cut the run down to the quote words not explained yet.
            start = 0
            while start < length and used[qi + start]:
                start += 1
            end = start
            while end < length and not used[qi + end]:
                end += 1
            size = end - start
            if size < 2:
                continue
            gap = max(_line_gap(lines, owner[k], chosen) for k in (pj + start, pj + end - 1)) if chosen else 0.0
            # The first run must be 3+ words; short later runs must sit right beside it.
            if not chosen and size < min(3, n):
                continue
            if chosen and ((size < 3 and gap > 0.02) or (size < 6 and gap > 0.08)):
                continue
            key = (size, -gap, qi + start, pj + start)
            if best is None or key[:2] > best[:2]:
                best = key
        if best is None:
            break
        size, _, qi, pj = best
        used[qi : qi + size] = [True] * size
        chosen.update(owner[pj : pj + size])
        longest = max(longest, size)

    # Too little of the quote found: better no box than a wrong one.
    if sum(used) < 0.4 * n and longest < 5:
        return set()

    # A phrase said twice can leave a short wrapped line unclaimed. Take a line of 2+ words that
    # is wholly in the quote and sits right beside a chosen line in the same column.
    text = " " + " ".join(words) + " "
    for i in range(len(lines)):
        own = [page[j] for j in range(m) if owner[j] == i]
        if i in chosen or len(own) < 2 or " " + " ".join(own) + " " not in text:
            continue
        a = lines[i]["box"]
        beside = {
            k
            for k in chosen
            if min(a["left"] + a["width"], lines[k]["box"]["left"] + lines[k]["box"]["width"])
            > max(a["left"], lines[k]["box"]["left"])
        }
        if beside and _line_gap(lines, i, beside) <= 0.005:
            chosen.add(i)
    return chosen


def match_textract_line_numbers(lines: list[dict[str, Any]], quote: str) -> list[int]:
    """Which Textract LINE blocks the quote is on. Parts split by "..." are found separately."""
    tokens, owner = _page_tokens(lines)
    found: set[int] = set()
    for part in re.split(r"\.{3,}|\u2026", quote):
        words = normalize_text(part).split()
        if words:
            found |= _match_part(lines, tokens, owner, words)
    return sorted(found)


def separate_boxes(boxes: list[dict[str, float]]) -> list[dict[str, float]]:
    """Stop padded boxes of neighbouring lines overlapping: split the overlap down the middle."""
    out = sorted((dict(b) for b in boxes), key=lambda b: b["top"])
    for i, upper in enumerate(out):
        for lower in out[i + 1 :]:
            overlap = upper["top"] + upper["height"] - lower["top"]
            side = min(upper["left"] + upper["width"], lower["left"] + lower["width"]) - max(upper["left"], lower["left"])
            if overlap > 0 and side > 0:
                middle = round(lower["top"] + overlap / 2, 5)
                bottom = lower["top"] + lower["height"]
                upper["height"] = round(max(0.002, middle - upper["top"]), 5)
                lower["top"] = middle
                lower["height"] = round(max(0.002, bottom - middle), 5)
    return out


def match_textract_lines(lines: list[dict[str, Any]], quote: str) -> list[dict[str, float]]:
    """Highlight boxes for the Textract LINE blocks the quote is on."""
    raw = [dict(lines[i]["box"]) for i in match_textract_line_numbers(lines, quote)]
    return separate_boxes(
        [clamp_box(b["left"], b["top"], b["width"], b["height"]) for b in merge_same_line_boxes(raw)]
    )


def render_and_highlight(
    pdf_path: Path,
    page_num_1: int,
    quote: str,
    cache_dir: Path,
    profile: str,
    region: str,
    allow_aws_ocr: bool = False,
) -> dict[str, Any]:
    rendered_dir = cache_dir / "rendered-pages"
    box_dir = cache_dir / "page-boxes"
    rendered_dir.mkdir(parents=True, exist_ok=True)
    box_dir.mkdir(parents=True, exist_ok=True)

    slug = slugify(pdf_path.name)
    image_filename = f"{slug}-p{page_num_1}.png"
    png_path = rendered_dir / image_filename
    box_cache_path = box_dir / f"{slug}-p{page_num_1}.json"

    doc = pdfium.PdfDocument(str(pdf_path))
    try:
        total_pages = len(doc)
        safe_page = max(1, min(page_num_1, total_pages))
        if safe_page != page_num_1:
            image_filename = f"{slug}-p{safe_page}.png"
            png_path = rendered_dir / image_filename
            box_cache_path = box_dir / f"{slug}-p{safe_page}.json"

        page = doc[safe_page - 1]
        page_w, page_h = page.get_size()

        if not png_path.exists():
            bitmap = page.render(scale=RENDER_SCALE)
            pil_image = bitmap.to_pil()
            pil_image.save(png_path, format="PNG", optimize=True)
            img_w, img_h = pil_image.size
        else:
            from PIL import Image

            with Image.open(png_path) as im:
                img_w, img_h = im.size

        textpage = page.get_textpage()
        char_count = textpage.count_chars()

        boxes: list[dict[str, float]] = []
        match_method = "none"

        if quote.strip():
            if char_count >= 25:
                boxes = search_vector_rects(textpage, page_w, page_h, quote)
                if boxes:
                    match_method = "vector_text"
            if not boxes:
                lines: list[dict[str, Any]] = []
                if box_cache_path.exists():
                    lines = json.loads(box_cache_path.read_text(encoding="utf-8"))
                elif allow_aws_ocr and char_count < 25:
                    try:
                        lines = get_or_fetch_textract_lines(png_path, box_cache_path, profile, region)
                    except Exception:
                        lines = []
                if lines:
                    boxes = match_textract_lines(lines, quote)
                    if boxes:
                        match_method = "textract_bbox"

        return {
            "imageFilename": image_filename,
            "width": img_w,
            "height": img_h,
            "page": safe_page,
            "totalPages": total_pages,
            "matchMethod": match_method,
            "boxes": boxes,
        }
    finally:
        doc.close()


def main() -> int:
    parser = argparse.ArgumentParser(description="Render PDF page and locate quote bounding boxes")
    parser.add_argument("--pdf", type=Path, required=True, help="Path to source PDF")
    parser.add_argument("--page", type=int, required=True, help="1-based page number")
    parser.add_argument("--quote", type=str, default="", help="Quote text to highlight")
    parser.add_argument("--cache-dir", type=Path, default=DEFAULT_CACHE_DIR)
    parser.add_argument("--profile", type=str, default=DEFAULT_PROFILE)
    parser.add_argument("--region", type=str, default=DEFAULT_REGION)
    parser.add_argument(
        "--allow-aws-ocr",
        action="store_true",
        help="Allow live AWS Textract calls for uncached scanned pages (disabled by default to guarantee $0 local testing).",
    )
    args = parser.parse_args()

    try:
        if not args.pdf.exists():
            print(json.dumps({"error": f"PDF not found: {args.pdf}"}), file=sys.stderr)
            return 1
        result = render_and_highlight(
            args.pdf,
            args.page,
            args.quote,
            args.cache_dir,
            args.profile,
            args.region,
            allow_aws_ocr=args.allow_aws_ocr,
        )
        print(json.dumps(result))
        return 0
    except ClientError as exc:
        print(json.dumps({"error": f"AWS Error: {exc}"}), file=sys.stderr)
        return 1
    except Exception as exc:
        print(json.dumps({"error": str(exc)}), file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())

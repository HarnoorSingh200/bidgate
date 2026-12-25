import type { HighlightBox } from "@/lib/bid-assets";

/* Where on a page is this quote? Works on lines of text with their boxes, from pdf.js or Textract.
   The same idea as pipeline/render_highlighted_page.py: the whole quote as one run of words, else its
   longest pieces, and no box at all rather than a wrong one. */

export interface TextLine {
  text: string;
  box: HighlightBox;
}

const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);

export function findQuote(lines: TextLine[], quote: string): HighlightBox[] {
  const tokens: string[] = [];
  const owner: number[] = [];
  lines.forEach((l, i) => {
    for (const w of words(l.text)) {
      tokens.push(w);
      owner.push(i);
    }
  });
  const chosen = new Set<number>();
  for (const part of quote.split(/\.{3,}|\u2026/)) {
    for (const i of findPart(lines, tokens, owner, words(part))) chosen.add(i);
  }
  return mergeRows([...chosen].map((i) => pad(lines[i].box)));
}

function findPart(lines: TextLine[], tokens: string[], owner: number[], part: string[]): Set<number> {
  const n = part.length;
  const m = tokens.length;
  if (!n) return new Set();
  for (let j = 0; j + n <= m; j++) {
    if (part.every((w, k) => tokens[j + k] === w)) return new Set(owner.slice(j, j + n));
  }

  // Not in one piece (columns, a word the reader joined or split): take the longest pieces first.
  const used = Array<boolean>(n).fill(false);
  const chosen = new Set<number>();
  let longest = 0;
  for (;;) {
    let best = { size: 0, gap: 0, q: 0, p: 0 };
    let prev = new Int32Array(m + 1);
    for (let i = 0; i < n; i++) {
      const cur = new Int32Array(m + 1);
      if (!used[i]) {
        for (let j = 0; j < m; j++) {
          if (part[i] !== tokens[j]) continue;
          const size = (cur[j + 1] = prev[j] + 1);
          if (size < best.size || size < 2) continue;
          const p = j - size + 1;
          const gap = chosen.size ? Math.max(gapTo(lines, owner[p], chosen), gapTo(lines, owner[j], chosen)) : 0;
          // The first piece must be 3 words or more; later short ones must sit right beside it.
          if (!chosen.size ? size < Math.min(3, n) : (size < 3 && gap > 0.02) || (size < 6 && gap > 0.08)) continue;
          if (size > best.size || gap < best.gap) best = { size, gap, q: i - size + 1, p };
        }
      }
      prev = cur;
    }
    if (!best.size) break;
    used.fill(true, best.q, best.q + best.size);
    for (let j = best.p; j < best.p + best.size; j++) chosen.add(owner[j]);
    longest = Math.max(longest, best.size);
  }
  return used.filter(Boolean).length < 0.4 * n && longest < 5 ? new Set() : chosen;
}

/** Vertical distance, as a share of the page height, from a line to the nearest chosen one. */
function gapTo(lines: TextLine[], i: number, chosen: Set<number>): number {
  const a = lines[i].box;
  let gap = Infinity;
  for (const k of chosen) {
    const b = lines[k].box;
    gap = Math.min(gap, Math.max(0, a.top - (b.top + b.height), b.top - (a.top + a.height)));
  }
  return gap;
}

const clamp = (v: number) => Math.min(1, Math.max(0, v));

function pad(b: HighlightBox): HighlightBox {
  const left = clamp(b.left - 0.004);
  const top = clamp(b.top - 0.0028);
  return { left, top, width: clamp(b.left + b.width + 0.004) - left, height: clamp(b.top + b.height + 0.0028) - top };
}

/** One box per row instead of one per piece of text. */
function mergeRows(boxes: HighlightBox[]): HighlightBox[] {
  const out: HighlightBox[] = [];
  for (const b of boxes.sort((x, y) => x.top - y.top || x.left - y.left)) {
    const row = out.find((r) => {
      const overlap = Math.min(r.top + r.height, b.top + b.height) - Math.max(r.top, b.top);
      return (
        overlap > 0.45 * Math.min(r.height, b.height) && b.left <= r.left + r.width + 0.02 && r.left <= b.left + b.width + 0.02
      );
    });
    if (!row) {
      out.push({ ...b });
      continue;
    }
    const right = Math.max(row.left + row.width, b.left + b.width);
    const bottom = Math.max(row.top + row.height, b.top + b.height);
    row.left = Math.min(row.left, b.left);
    row.top = Math.min(row.top, b.top);
    row.width = right - row.left;
    row.height = bottom - row.top;
  }
  return out;
}

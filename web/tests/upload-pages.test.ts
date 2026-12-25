import fs from "node:fs";
import path from "node:path";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, test } from "vitest";
import type { HighlightBox } from "@/lib/bid-assets";
import { findQuote, type TextLine } from "@/lib/upload/find-quote";
import { readPage, type PageText } from "@/lib/upload/pdf-file";

const WEB = path.resolve(import.meta.dirname, "..");
type Saved = Record<string, { quotes: Record<string, { method: string; boxes: HighlightBox[] }> }>;

const middle = (b: HighlightBox) => b.top + b.height / 2;
/** Share of the saved highlighted lines that also have a new highlight on them. */
const covered = (saved: HighlightBox[], now: HighlightBox[]) =>
  saved.filter((a) => now.some((b) => middle(a) > b.top - 0.004 && middle(a) < b.top + b.height + 0.004 && a.left < b.left + b.width && b.left < a.left + a.width))
    .length / saved.length;

// The six example bids already have checked highlights. Read the same PDFs the way an upload is read
// and the same lines must light up.
describe.concurrent("quotes light up on the right lines", () => {
  for (const id of ["springfield-or-complete-bid-book", "fmarion-sc-project-manual-2024", "wa-parks-2024-culverts-specs", "wa-omwbe-soos-creek-specs"]) {
    test(id, { timeout: 60_000 }, async () => {
      const saved = JSON.parse(fs.readFileSync(path.join(WEB, `src/data/highlights/${id}.json`), "utf8")) as Saved;
      const data = new Uint8Array(fs.readFileSync(path.join(WEB, `public/pdfs/${id}.pdf`)));
      const doc = await getDocument({ data, verbosity: 0 }).promise;
      const misses: string[] = [];
      let checked = 0;
      for (const [num, entry] of Object.entries(saved)) {
        const page: PageText = await readPage(await doc.getPage(Number(num)));
        if (page.scanned) continue;
        for (const [quote, hit] of Object.entries(entry.quotes)) {
          if (!hit.boxes.length) continue;
          checked++;
          const boxes = findQuote(page.lines, quote);
          const share = boxes.length ? covered(hit.boxes, boxes) : 0;
          // Half is right for a sentence printed twice on a page: the saved boxes mark both, ours the first.
          if (share < 0.5 || boxes.length > hit.boxes.length + 4) misses.push(`p${num} ${share.toFixed(2)} ${boxes.length}/${hit.boxes.length}: ${quote.slice(0, 90)}`);
        }
      }
      await doc.loadingTask.destroy();
      expect(checked).toBeGreaterThan(15);
      expect(misses).toEqual([]);
    });
  }
});

describe("finding a quote", () => {
  const line = (text: string, top: number): TextLine => ({ text, box: { left: 0.1, top, width: 0.8, height: 0.015 } });
  const page = [line("The bidder shall furnish a bid bond", 0.1), line("in the amount of ten percent (10%).", 0.12), line("Bids are opened in public.", 0.5)];

  test("across a line break, ignoring punctuation and case", () => {
    const boxes = findQuote(page, "a Bid Bond in the amount of ten percent (10%)");
    expect(boxes.length).toBeGreaterThan(0);
    expect(Math.max(...boxes.map((b) => b.top + b.height))).toBeLessThan(0.2);
  });
  test("no box at all when the quote isn't there", () => {
    expect(findQuote(page, "liquidated damages of five hundred dollars per calendar day")).toEqual([]);
    expect(findQuote([], "anything")).toEqual([]);
    expect(findQuote(page, "")).toEqual([]);
  });
});

test("pdf.js helper files match the installed version", () => {
  const dir = path.join(WEB, "public/pdfjs");
  for (const f of fs.readdirSync(dir)) {
    const source = ["wasm", "standard_fonts"].map((d) => path.join(WEB, "node_modules/pdfjs-dist", d, f)).find((p) => fs.existsSync(p));
    expect(source, f).toBeTruthy();
    expect(fs.readFileSync(path.join(dir, f)).equals(fs.readFileSync(source!)), `${f} is out of date: copy it again from node_modules/pdfjs-dist`).toBe(true);
  }
});

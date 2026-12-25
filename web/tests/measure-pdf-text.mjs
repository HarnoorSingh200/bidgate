// Reads a PDF the way the upload page does (pdf.js) and writes its page texts as JSON.
// Used by pipeline/compare_browser_text.py. Run: node web/tests/measure-pdf-text.mjs <pdf> <out.json>
import fs from "node:fs";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";

const [, , file, out] = process.argv;
const doc = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(file)), verbosity: 0 }).promise;
const pages = [];
const started = Date.now();
for (let n = 1; n <= doc.numPages; n++) {
  const page = await doc.getPage(n);
  const content = await page.getTextContent();
  pages.push(content.items.map((i) => ("str" in i ? i.str + (i.hasEOL ? "\n" : "") : "")).join(""));
  page.cleanup();
}
fs.writeFileSync(out, JSON.stringify({ pages, seconds: (Date.now() - started) / 1000 }));
process.exit(0);

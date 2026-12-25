import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import type { PageHighlight } from "@/lib/bid-assets";
import { findQuote, type TextLine } from "./find-quote";
import { SCAN_MIN_CHARS } from "./limits";

/* A visitor's own PDF, opened in their browser with pdf.js. The file itself never leaves the browser:
   only its text does, and pictures of pages that are scans. */

export class FileProblem extends Error {
  /** True when the same request may work a moment later. */
  constructor(message: string, readonly passing = false) {
    super(message);
  }
}

export interface PageText {
  text: string;
  lines: TextLine[];
  /** Little text but a picture on it: the page has to be read from its image. */
  scanned: boolean;
}

/* The older-browser build: phones in the field aren't always up to date. */
async function pdfjs() {
  const lib = await import("pdfjs-dist/legacy/build/pdf.mjs");
  lib.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url).toString();
  return lib;
}

export async function openPdf(file: File): Promise<PDFDocumentProxy> {
  const lib = await pdfjs();
  const data = new Uint8Array(await file.arrayBuffer());
  if (!new TextDecoder("latin1").decode(data.subarray(0, 1024)).includes("%PDF")) {
    throw new FileProblem("This isn't a PDF. Save the bid as a PDF and try again.");
  }
  try {
    return await lib.getDocument({ data, wasmUrl: "/pdfjs/", standardFontDataUrl: "/pdfjs/", verbosity: 0 }).promise;
  } catch (err) {
    if ((err as Error)?.name === "PasswordException") {
      throw new FileProblem("This PDF is locked with a password. Save a copy without the password and try again.");
    }
    throw new FileProblem("This PDF is damaged and couldn't be opened. Download it again from the owner's site.");
  }
}

export async function readPage(page: PDFPageProxy): Promise<PageText> {
  const viewport = page.getViewport({ scale: 1 });
  const content = await page.getTextContent();
  let text = "";
  const lines: TextLine[] = [];
  for (const item of content.items) {
    if (!("str" in item)) continue;
    text += item.str + (item.hasEOL ? "\n" : "");
    if (!item.str.trim()) continue;
    // The text's own corner points, turned the way the page is shown.
    const [a, b, c, d, e, f] = item.transform as number[];
    const along = Math.hypot(a, b) || 1;
    const up = Math.hypot(c, d) || 1;
    const h = item.height || up;
    const dx = [(a / along) * item.width, (b / along) * item.width];
    const top = [(c / up) * h * 0.85, (d / up) * h * 0.85];
    const low = [(-c / up) * h * 0.2, (-d / up) * h * 0.2];
    const pts = [[0, 0], dx].flatMap(([x, y]) => [top, low].map((v) => viewport.convertToViewportPoint(e + x + v[0], f + y + v[1])));
    const xs = pts.map((p) => p[0] / viewport.width);
    const ys = pts.map((p) => p[1] / viewport.height);
    const left = Math.min(...xs);
    const t = Math.min(...ys);
    lines.push({ text: item.str, box: { left, top: t, width: Math.max(...xs) - left, height: Math.max(...ys) - t } });
  }
  const short = text.trim().length < SCAN_MIN_CHARS;
  return { text, lines, scanned: short && (await hasPicture(page)) };
}

/** A scan is a picture; some drawings are thousands of lines with no text at all. */
async function hasPicture(page: PDFPageProxy): Promise<boolean> {
  const { OPS } = await pdfjs();
  const { fnArray } = await page.getOperatorList();
  const pictures = new Set<number>([
    OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject,
    OPS.paintImageXObjectRepeat, OPS.paintImageMaskXObjectGroup, OPS.paintImageMaskXObjectRepeat, OPS.paintInlineImageXObjectGroup,
  ]);
  return fnArray.some((op) => pictures.has(op)) || fnArray.length > 400;
}

/** The page as a JPEG, `width` pixels across. */
export async function pagePicture(page: PDFPageProxy, width: number): Promise<{ blob: Blob; width: number; height: number }> {
  const base = page.getViewport({ scale: 1 });
  // Never longer than 3 times its width, so a rolled-out drawing can't use up a phone's memory.
  const scale = Math.min(width / base.width, (width * 3) / base.height);
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  try {
    await page.render({ canvas, viewport, background: "#fff" }).promise;
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.82));
    if (!blob) throw new Error("The page picture couldn't be made.");
    return { blob, width, height: Math.round((width * viewport.height) / viewport.width) };
  } finally {
    // Phones only give the memory back once the canvas is emptied.
    canvas.width = canvas.height = 0;
  }
}

/** An uploaded bid, kept open in this tab so every quote can be shown on its own page. */
export class UploadedFile {
  private pictures = new Map<number, Promise<{ url: string; width: number; height: number }>>();
  private fileUrl: string | null = null;

  constructor(
    private file: File,
    private doc: PDFDocumentProxy,
    private pages: PageText[],
  ) {}

  url(page: number): string {
    this.fileUrl ??= URL.createObjectURL(this.file);
    return `${this.fileUrl}#page=${page}`;
  }

  async highlight(pageNum: number, quote: string): Promise<PageHighlight> {
    const info = this.pages[pageNum - 1];
    if (!info) throw new Error(`There is no page ${pageNum}.`);
    let made = this.pictures.get(pageNum);
    if (!made) {
      made = this.doc.getPage(pageNum).then(async (p) => {
        const pic = await pagePicture(p, 1400);
        return { url: URL.createObjectURL(pic.blob), width: pic.width, height: pic.height };
      });
      made.catch(() => this.pictures.delete(pageNum));
      this.pictures.set(pageNum, made);
    }
    const pic = await made;
    const boxes = quote ? findQuote(info.lines, quote) : [];
    return {
      imageUrl: pic.url,
      width: pic.width,
      height: pic.height,
      page: pageNum,
      matchMethod: boxes.length ? (info.scanned ? "textract_bbox" : "vector_text") : "none",
      boxes,
    };
  }

  close(): void {
    if (this.fileUrl) URL.revokeObjectURL(this.fileUrl);
    for (const p of this.pictures.values()) p.then((x) => URL.revokeObjectURL(x.url)).catch(() => undefined);
    void this.doc.loadingTask.destroy();
  }
}

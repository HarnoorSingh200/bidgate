import type { BidSummary, ExtractedBid } from "./types";
import type { UploadedFile } from "./upload/pdf-file";
import index from "@/data/bids/index.json";

/* Where a bid's pages come from. The six examples ship with the site: their page images, highlight boxes
   and PDFs are static files made by pipeline/prepare_web_assets.py. A visitor's own file stays in their
   browser tab (lib/upload) and its pages are drawn there when a quote is opened. */

export interface HighlightBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

export type MatchMethod = "vector_text" | "textract_bbox" | "none";

export interface PageHighlight {
  imageUrl: string;
  width: number;
  height: number;
  page: number;
  matchMethod: MatchMethod;
  boxes: HighlightBox[];
}

type HighlightFile = Record<
  string,
  { width: number; height: number; quotes: Record<string, { method: MatchMethod; boxes: HighlightBox[] }> }
>;

export const BIDS = index as unknown as BidSummary[];

const slugOf = (filename: string) => filename.replace(/\.pdf$/i, "");

const uploads = new Map<string, UploadedFile>();

/** Keep a visitor's file for this visit, so its quotes can be shown. */
export function rememberUpload(filename: string, file: UploadedFile): void {
  uploads.get(filename)?.close();
  uploads.set(filename, file);
}

export const pdfUrl = (filename: string, page = 1) =>
  uploads.get(filename)?.url(page) ?? `/pdfs/${encodeURIComponent(filename)}#page=${page}`;

export async function loadBid(id: string): Promise<ExtractedBid> {
  const mod = await import(`@/data/bids/${id}.json`);
  return mod.default as ExtractedBid;
}

export async function loadHighlight(filename: string, page: number, quote: string): Promise<PageHighlight> {
  const upload = uploads.get(filename);
  if (upload) return upload.highlight(page, quote);
  const slug = slugOf(filename);
  const mod = await import(`@/data/highlights/${slug}.json`);
  const entry = (mod.default as HighlightFile)[String(page)];
  if (!entry) throw new Error(`Page ${page} isn't ready to show here.`);
  const match = entry.quotes[quote];
  return {
    imageUrl: `/pages/${slug}/p${page}.webp`,
    width: entry.width,
    height: entry.height,
    page,
    matchMethod: match?.method ?? "none",
    boxes: match?.boxes ?? [],
  };
}

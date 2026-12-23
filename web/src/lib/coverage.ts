import type { FieldAlternative } from "./types";

interface CoverageSource {
  totalPages?: number;
  pagesRead?: number;
  unreadablePageCount?: number;
  extractionMeta?: {
    pagesRead?: number;
    unreadablePages?: number[];
  };
}

export interface Coverage {
  /** False for older data that does not say how many pages were read. */
  known: boolean;
  pagesRead: number;
  totalPages: number;
  unreadable: number[];
  unreadableCount: number;
  fullyRead: boolean;
}

export function getCoverage(bid: CoverageSource): Coverage {
  const totalPages = bid.totalPages ?? 0;
  const meta = bid.extractionMeta;
  const read = meta?.pagesRead ?? bid.pagesRead;
  const unreadable = meta?.unreadablePages ?? [];
  if (typeof read !== "number") {
    return {
      known: false,
      pagesRead: 0,
      totalPages,
      unreadable,
      unreadableCount: unreadable.length,
      fullyRead: false,
    };
  }
  return {
    known: true,
    pagesRead: read,
    totalPages,
    unreadable,
    unreadableCount: unreadable.length || bid.unreadablePageCount || Math.max(0, totalPages - read),
    fullyRead: read >= totalPages,
  };
}

export function pageList(pages: number[]): string {
  return pages.map((p) => String(p)).join(", ");
}

export function formatAlternative(a: FieldAlternative, formatUsd: (n: number) => string): string {
  const value =
    a.display ||
    (typeof a.value === "number" ? formatUsd(a.value) : a.value === null ? "a value" : String(a.value));
  const bits: string[] = [];
  if (a.page) bits.push(`p.${a.page}`);
  if (a.condition) {
    const c = a.condition.trim().replace(/[.\s]+$/, "");
    bits.push(c.charAt(0).toLowerCase() + c.slice(1));
  }
  return bits.length ? `${value} (${bits.join(", ")})` : value;
}

export function alternativesText(
  alts: FieldAlternative[] | null | undefined,
  formatUsd: (n: number) => string
): string | null {
  if (!alts || alts.length === 0) return null;
  return `The bid also gives: ${alts.map((a) => formatAlternative(a, formatUsd)).join("; ")}.`;
}

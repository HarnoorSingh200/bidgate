/* What one upload may use, and what it is expected to cost. Shared by the browser and the server;
   the server's answer is the one that counts. */

export interface UploadLimits {
  maxPages: number;
  maxScanned: number;
  maxPerDay: number;
}

export const DEFAULT_LIMITS: UploadLimits = { maxPages: 250, maxScanned: 60, maxPerDay: 2 };

/** A page with less text than this is read from its picture, if it has one. */
export const SCAN_MIN_CHARS = 200;

/** The largest PDF, in megabytes. The biggest example bid is 12. */
export const MAX_FILE_MB = 25;

/** All the page text together. The hosting platform takes at most 6 MB in one request. */
export const MAX_CHARS = 1_000_000;

/** Room kept for the text a scanned page may turn out to hold. */
export const CHARS_PER_SCAN = 8_000;

const TEXTRACT_PER_PAGE = 0.0015;

/** Money held back before an upload starts, in US dollars. At least 1.3 times what real bids cost:
    414,000 characters cost $0.13 and 625,000 cost $0.20. The biggest file allowed fits in one day's budget. */
export const reserveUsd = (chars: number, scanned: number) =>
  Math.round((0.03 + chars * 0.00000038 + scanned * TEXTRACT_PER_PAGE) * 10_000) / 10_000;

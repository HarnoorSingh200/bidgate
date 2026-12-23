// Makes the bid report PDF in the browser. The PDF library is loaded only when
// a report is asked for, so the demo page does not get heavier.

import type {
  CompanyProfile,
  EvaluationResult,
  ExtractedBid,
  SignOffState,
} from "../types";
import type { ReportFonts } from "./ReportDocument";
import { breakWord } from "./text";

export interface ReportPayload {
  profile: CompanyProfile;
  bid: ExtractedBid;
  evaluation: EvaluationResult;
  selectedRfis?: Record<string, boolean>;
  rfiDrafts?: Record<string, string>;
  signOffs?: Record<string, SignOffState>;
  checkedItems?: Record<string, boolean>;
  generatedAt?: string;
  portalUrl?: string;
}

// One family per file. If a file cannot be loaded, that one falls back to a
// built-in PDF font, so the report is still made.
const FONT_FILES: Record<keyof ReportFonts, [string, string, string]> = {
  display: ["BG-Unbounded-Black", "Unbounded-Black.ttf", "Helvetica-Bold"],
  displayB: ["BG-Unbounded-ExtraBold", "Unbounded-ExtraBold.ttf", "Helvetica-Bold"],
  sans: ["BG-InstrumentSans", "InstrumentSans-Regular.ttf", "Helvetica"],
  sansB: ["BG-InstrumentSans-Bold", "InstrumentSans-Bold.ttf", "Helvetica-Bold"],
  mono: ["BG-GeistMono-SemiBold", "GeistMono-SemiBold.ttf", "Courier-Bold"],
};

const registered = new Set<string>();

async function canLoad(src: string): Promise<boolean> {
  // Outside the browser (a local file path) there is nothing to probe.
  if (!/^https?:/.test(src)) return true;
  try {
    return (await fetch(src)).ok;
  } catch {
    return false;
  }
}

/** `fontBase` is where the TTF files are served; only scripts need to set it. */
export async function makeReportPdf(
  payload: ReportPayload,
  options: { fontBase?: string } = {},
): Promise<Blob> {
  const [{ Font, pdf }, { ReportDocument }] = await Promise.all([
    import("@react-pdf/renderer"),
    import("./ReportDocument"),
  ]);

  const fontBase = options.fontBase ?? `${window.location.origin}/fonts`;
  const fonts = {} as ReportFonts;
  await Promise.all(
    (Object.keys(FONT_FILES) as (keyof ReportFonts)[]).map(async (key) => {
      const [family, file, fallback] = FONT_FILES[key];
      const src = `${fontBase}/${file}`;
      if (!registered.has(family) && (await canLoad(src)) && !registered.has(family)) {
        Font.register({ family, src });
        registered.add(family);
      }
      fonts[key] = registered.has(family) ? family : fallback;
    }),
  );
  Font.registerHyphenationCallback(breakWord as unknown as (word: string) => string[]);

  return pdf(<ReportDocument payload={payload} fonts={fonts} />).toBlob();
}

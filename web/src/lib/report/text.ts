// Text rules for the PDF report, ported from the old Python generator.

// The brand fonts contain these, so they are kept as written.
const KEPT_TYPOGRAPHY = new Set([..."\u2013\u2014\u2018\u2019\u201c\u201d\u2022\u2026"]);

// Characters the fonts cannot draw, mapped to plain equivalents.
const PLAIN: Record<string, string> = {
  "\u2265": ">=",
  "\u2264": "<=",
  "\u00a0": " ",
  "\u00b1": "+/-",
  "\u00b2": "2",
  "\u00b3": "3",
  "\u00b9": "1",
  "\u00bc": "1/4",
  "\u00bd": "1/2",
  "\u00be": "3/4",
  "\u00b5": "u",
  "\u00a6": "|",
  "\u00a4": "",
  "\u00ac": "",
  "\u00ad": "",
};

/** Make a value safe to draw: no character without a glyph, spaces collapsed. */
export function clean(value: unknown): string {
  if (value === null || value === undefined) return "";
  let out = "";
  for (const ch of String(value)) {
    const code = ch.codePointAt(0) ?? 0;
    if (ch in PLAIN) out += PLAIN[ch];
    else if (KEPT_TYPOGRAPHY.has(ch)) out += ch;
    else if (ch === "\n" || ch === "\t") out += ch;
    else if (code >= 0x20 && code <= 0xff && (code < 0x7f || code > 0x9f)) out += ch;
  }
  return out.replace(/[ \t]+/g, " ").trim();
}

export function fmtUsd(value: unknown): string {
  const n = value === null || value === undefined || value === "" ? NaN : Number(value);
  if (!Number.isFinite(n)) return "Not stated";
  return `$${n.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
}

/**
 * Line breaking: never hyphenate. Only a very long unbroken token (a web
 * address, say) may wrap, and no hyphen is added to it.
 */
export function breakWord(word: string) {
  if (word.length <= 24) return [word];
  const parts = word.match(/[^/]{1,14}\/?|\//g) ?? [word];
  return parts.map((string) => ({ string, hyphen: null }));
}

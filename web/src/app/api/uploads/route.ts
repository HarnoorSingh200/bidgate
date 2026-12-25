import { callDatabase, visitorCode } from "@/lib/server-db";
import { CHARS_PER_SCAN, MAX_CHARS, reserveUsd } from "@/lib/upload/limits";
import { answer, BROKEN, dailyBudgetUsd, problem, uploadLimits, uploadsOpen } from "@/lib/upload/server";

export const dynamic = "force-dynamic";

/** Are uploads open, and what may one be? */
export async function GET() {
  return answer({ open: uploadsOpen(), limits: uploadLimits() });
}

/** Start an upload. The browser has already read the PDF and says how big the job is. */
export async function POST(request: Request) {
  if (!uploadsOpen()) return problem(503, "Uploads are closed right now. The example bids still work.");
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const { pages, scanned, chars } = body ?? {};
  const whole = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
  if (!whole(pages) || !whole(scanned) || !whole(chars) || pages < 1 || scanned > pages) {
    return problem(400, "This file couldn't be read. Try another PDF.");
  }
  const limits = uploadLimits();
  if (pages > limits.maxPages) return problem(413, `This file has ${pages} pages. We can check up to ${limits.maxPages}.`);
  if (scanned > limits.maxScanned) {
    return problem(413, `This file has ${scanned} scanned pages. We can read up to ${limits.maxScanned}.`);
  }
  const maxChars = chars + scanned * CHARS_PER_SCAN;
  if (maxChars > MAX_CHARS) return problem(413, "This file has too much text for one check. Try the main bid document on its own.");

  try {
    const got = await callDatabase<{ id?: string; refused?: "site" | "visitor" }>("reserve_bid_check", {
      p_visitor: visitorCode(request.headers),
      p_pages: pages,
      p_scanned: scanned,
      p_max_chars: maxChars,
      p_cost: reserveUsd(maxChars, scanned),
      p_daily_budget: dailyBudgetUsd(),
      p_per_visitor: limits.maxPerDay,
    });
    if (got.refused === "visitor") {
      return problem(429, `You've checked ${limits.maxPerDay} files today. That's the limit while this is free. Try again tomorrow.`);
    }
    if (got.refused || !got.id) {
      return problem(429, "BidGate has used up today's free checks. Try again tomorrow, or open one of the example bids.");
    }
    return answer({ id: got.id }, 201);
  } catch (err) {
    console.error("Upload start failed:", err);
    return problem(500, BROKEN);
  }
}

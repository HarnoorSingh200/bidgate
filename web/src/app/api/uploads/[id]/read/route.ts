import { callDatabase } from "@/lib/server-db";
import { answer, BROKEN, callReader, GONE, isId, problem, uploadLimits, uploadsOpen } from "@/lib/upload/server";

/** Hand the page text to the reader. It works in the background; the page asks for the answer. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isId(id) || !uploadsOpen()) return problem(404, GONE);
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const pages = body?.pages;
  const scanned = body?.scanned;
  if (
    !Array.isArray(pages) || !pages.every((p) => typeof p === "string") || pages.length > uploadLimits().maxPages ||
    !Array.isArray(scanned) || !scanned.every((n) => Number.isInteger(n) && n >= 1 && n <= pages.length)
  ) {
    return problem(400, "This file couldn't be read. Try another PDF.");
  }
  const filename = (typeof body?.filename === "string" && body.filename.trim().slice(0, 200)) || "Your bid.pdf";
  const chars = pages.reduce((n: number, p: string) => n + p.length, 0);
  let started = false;
  try {
    const cap = await callDatabase<number | string | null>("start_bid_check", { p_id: id, p_pages: pages.length, p_chars: chars });
    if (cap === null) return problem(409, GONE);
    started = true;
    await callReader({ action: "read", id, filename, pages, scanned, cap: Number(cap) });
    return answer({ ok: true }, 202);
  } catch (err) {
    console.error("Upload read failed:", err);
    // Close the job so its money isn't held. If the reader did start after all, it can still finish first.
    if (started) {
      await callDatabase("finish_bid_check", { p_id: id, p_result: null, p_error: BROKEN, p_spent: null }).catch(() => undefined);
    }
    return problem(502, BROKEN);
  }
}

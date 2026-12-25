import { callDatabase } from "@/lib/server-db";
import { answer, BROKEN, GONE, isId, problem } from "@/lib/upload/server";

/** How far is it? The id is long and random, and only the visitor's own page knows it. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isId(id)) return problem(404, GONE);
  try {
    const check = await callDatabase<Record<string, unknown> | null>("get_bid_check", { p_id: id });
    return check ? answer(check) : problem(404, GONE);
  } catch (err) {
    console.error("Upload status failed:", err);
    return problem(500, BROKEN);
  }
}

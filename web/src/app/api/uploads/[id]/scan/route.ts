import { callDatabase } from "@/lib/server-db";
import { answer, BROKEN, callReader, GONE, isId, problem, uploadsOpen } from "@/lib/upload/server";

const MAX_BYTES = 4 * 1024 * 1024;

/** Read one scanned page: a JPEG in, its lines of text out. The picture is not kept. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isId(id) || !uploadsOpen()) return problem(404, GONE);
  if (Number(request.headers.get("content-length")) > MAX_BYTES) return problem(413, "This page is too big to read.");
  const image = Buffer.from(await request.arrayBuffer());
  if (image.length > MAX_BYTES) return problem(413, "This page is too big to read.");
  if (!(image[0] === 0xff && image[1] === 0xd8 && image[2] === 0xff)) return problem(400, "This page couldn't be read.");
  try {
    if (!(await callDatabase<boolean>("claim_scan", { p_id: id }))) return problem(409, GONE);
    return answer(await callReader({ action: "scan", image: image.toString("base64") }));
  } catch (err) {
    console.error("Scan failed:", err);
    return problem(502, BROKEN);
  }
}

import { afterEach, beforeEach, expect, test, vi } from "vitest";

/* The upload journey with a pretend PDF of six scanned pages and a pretend server. */

class FileProblem extends Error {
  constructor(message: string, readonly passing = false) {
    super(message);
  }
}
vi.mock("@/lib/upload/pdf-file", () => ({
  FileProblem,
  UploadedFile: class {},
  openPdf: async () => ({ numPages: 6, getPage: async () => ({ cleanup() {} }), loadingTask: { destroy: async () => {} } }),
  readPage: async () => ({ text: "", lines: [], scanned: true }),
  pagePicture: async () => ({ blob: new Blob(["x"]) }),
}));
const { checkFile } = await import("@/lib/upload/check-file");

const limits = { maxPages: 250, maxScanned: 60, maxPerDay: 2 };
const file = new File(["%PDF"], "a.pdf");
const later = <T,>(ms: number, v: T) => new Promise<T>((r) => setTimeout(() => r(v), ms));
let scans: (n: number) => Response;
let count: number;

beforeEach(() => {
  count = 0;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (init?.signal?.aborted) throw new DOMException("", "AbortError");
    if (url.endsWith("/scan")) return later(20 * (1 + (count % 3)), scans(++count));
    if (url.endsWith("/read")) return Response.json({ ok: true });
    if (init?.method === "POST") return Response.json({ id: "1" });
    return Response.json({ status: "done", result: { filename: "a.pdf" } });
  });
});
afterEach(() => vi.unstubAllGlobals());
const lines = () => Response.json({ lines: [{ text: "Bid bond 5%", box: { left: 0, top: 0, width: 1, height: 1 } }] });

test("nothing reports progress after one page fails for good", async () => {
  scans = (n) => (n === 1 ? Response.json({ error: "gone" }, { status: 409 }) : lines());
  const seen: string[] = [];
  await expect(checkFile(file, limits, (p) => seen.push(p.stage), new AbortController().signal)).rejects.toThrow("gone");
  const then = seen.length;
  await later(200, 0);
  expect(seen).toHaveLength(then);
  expect(count).toBeLessThan(6);
});

test("a page that fails once is sent again", async () => {
  scans = (n) => (n === 2 ? Response.json({ error: "busy" }, { status: 502 }) : lines());
  const bid = await checkFile(file, limits, () => {}, new AbortController().signal);
  expect(bid.filename).toBe("a.pdf");
  expect(count).toBe(7);
}, 15_000);

test("a server that stays down ends the upload with its message", async () => {
  scans = () => Response.json({ error: "busy" }, { status: 502 });
  await expect(checkFile(file, limits, () => {}, new AbortController().signal)).rejects.toThrow("busy");
  expect(count).toBeLessThanOrEqual(6);
}, 15_000);

test("a file over 25 MB is refused before anything is read or sent", async () => {
  const big = Object.defineProperty(new File(["%PDF"], "big.pdf"), "size", { value: 25 * 1024 * 1024 + 1 });
  scans = lines;
  await expect(checkFile(big, limits, () => {}, new AbortController().signal)).rejects.toThrow("This file is 26 MB");
  expect(count).toBe(0);
});

test("Stop ends it at once", async () => {
  scans = lines;
  const stop = new AbortController();
  const run = checkFile(file, limits, (p) => p.stage.startsWith("Reading scanned page 1") && stop.abort(), stop.signal);
  await expect(run).rejects.toMatchObject({ name: "AbortError" });
});

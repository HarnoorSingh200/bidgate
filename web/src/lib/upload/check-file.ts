import { BIDS, rememberUpload } from "@/lib/bid-assets";
import type { ExtractedBid } from "@/lib/types";
import { CHARS_PER_SCAN, MAX_CHARS, MAX_FILE_MB, type UploadLimits } from "./limits";
import type { TextLine } from "./find-quote";
import { FileProblem, openPdf, pagePicture, readPage, UploadedFile, type PageText } from "./pdf-file";

/* The whole journey of one uploaded bid: read it here, have scans and rules read by AWS, wait for the answer. */

export interface Progress {
  stage: string;
  /** 0 to 1. */
  done: number;
  pages?: number;
}

export { FileProblem };

const wait = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      reject(new DOMException("Stopped", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", stop);
      resolve();
    }, ms);
    if (signal.aborted) stop();
    else signal.addEventListener("abort", stop, { once: true });
  });

const OFFLINE = "The connection dropped. Check your internet and try again.";

async function ask<T>(path: string, init: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/uploads${path}`, init);
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    throw new FileProblem(OFFLINE, true);
  }
  const body = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok || !body) throw new FileProblem(body?.error ?? "Something went wrong on our side. Try again in a minute.", res.status >= 500);
  return body;
}

const json = (body: unknown, signal: AbortSignal): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
  signal,
});

export async function checkFile(
  file: File,
  limits: UploadLimits,
  report: (p: Progress) => void,
  stopped: AbortSignal,
): Promise<ExtractedBid> {
  if (file.size > MAX_FILE_MB * 1024 * 1024) {
    throw new FileProblem(`This file is ${Math.ceil(file.size / 1024 / 1024)} MB. We can check PDFs up to ${MAX_FILE_MB} MB. Try the main bid document on its own.`);
  }
  // Ends everything still running when the visitor stops, or when one of the pages read side by side fails.
  const ending = new AbortController();
  const end = () => ending.abort();
  if (stopped.aborted) end();
  stopped.addEventListener("abort", end, { once: true });
  const signal = ending.signal;
  const onProgress = (p: Progress) => {
    if (!signal.aborted) report(p);
  };
  onProgress({ stage: "Opening your file", done: 0 });
  const doc = await openPdf(file);
  let keep = false;
  try {
    const total = doc.numPages;
    if (total > limits.maxPages) {
      throw new FileProblem(`This file has ${total} pages. We can check up to ${limits.maxPages}. Try the main bid document on its own.`);
    }
    const pages: PageText[] = [];
    for (let n = 1; n <= total; n++) {
      signal.throwIfAborted();
      const page = await doc.getPage(n);
      pages.push(await readPage(page));
      page.cleanup();
      if (pages.filter((p) => p.scanned).length > limits.maxScanned) {
        throw new FileProblem(
          `More than ${limits.maxScanned} pages of this file are scans, and that's the most we can read. If the owner has a version with real text, use that one.`,
        );
      }
      onProgress({ stage: `Reading page ${n} of ${total} on your device`, done: (n / total) * 0.25, pages: total });
    }

    const scans = pages.flatMap((p, i) => (p.scanned ? [i + 1] : []));
    const chars = pages.reduce((n, p) => n + p.text.length, 0);
    if (chars + scans.length * CHARS_PER_SCAN > MAX_CHARS) {
      throw new FileProblem("This file has too much text for one check. Try the main bid document on its own.");
    }
    if (chars < 200 && !scans.length) throw new FileProblem("This PDF has no text we can read.");

    const { id } = await ask<{ id: string }>("", json({ pages: total, scanned: scans.length, chars }, signal));

    let read = 0;
    let retries = 3;
    const queue = [...scans];
    const scan = async (blob: Blob): Promise<{ lines: TextLine[] }> => {
      try {
        return await ask(`/${id}/scan`, { method: "POST", body: blob, signal });
      } catch (err) {
        if (!(err instanceof FileProblem && err.passing) || retries-- <= 0) throw err;
        await wait(2000, signal);
        return scan(blob);
      }
    };
    const readScans = async () => {
      for (let n = queue.shift(); n !== undefined; n = queue.shift()) {
        signal.throwIfAborted();
        const page = await doc.getPage(n);
        const { blob } = await pagePicture(page, 1700);
        page.cleanup();
        const { lines } = await scan(blob);
        const text = lines.map((l) => l.text).join("\n");
        // A drawing's title block can hold more real text than the scan gives back.
        if (text.trim().length > pages[n - 1].text.trim().length) pages[n - 1] = { text, lines, scanned: true };
        read++;
        onProgress({ stage: `Reading scanned page ${read} of ${scans.length}`, done: 0.25 + (read / scans.length) * 0.25, pages: total });
      }
    };
    if (scans.length) onProgress({ stage: `Reading ${scans.length} scanned pages`, done: 0.25, pages: total });
    await Promise.all([readScans(), readScans(), readScans()]);

    // Keep each page within what was reserved for it.
    const room = chars + scans.length * CHARS_PER_SCAN;
    let texts = pages.map((p) => p.text);
    if (texts.reduce((n, t) => n + t.length, 0) > room) texts = texts.map((t, i) => (scans.includes(i + 1) ? t.slice(0, CHARS_PER_SCAN) : t));

    onProgress({ stage: "Looking for the bid's rules", done: 0.5, pages: total });
    await ask(`/${id}/read`, json({ filename: file.name, pages: texts, scanned: scans }, signal));

    let bid = await waitForAnswer(id, total, onProgress, signal);
    // An example bid may have the same file name; its pages must not be mixed up with this file's.
    if (BIDS.some((b) => b.filename === bid.filename)) bid = { ...bid, filename: bid.filename.replace(/(\.pdf)?$/i, " (yours).pdf") };
    rememberUpload(bid.filename, new UploadedFile(file, doc, pages));
    keep = true;
    return bid;
  } finally {
    end();
    stopped.removeEventListener("abort", end);
    if (!keep) void doc.loadingTask.destroy();
  }
}

interface Status {
  status: "reserved" | "reading" | "done" | "failed";
  step: string | null;
  error: string | null;
  result: ExtractedBid | null;
}

async function waitForAnswer(id: string, pages: number, onProgress: (p: Progress) => void, signal: AbortSignal): Promise<ExtractedBid> {
  let misses = 0;
  for (let tries = 0; tries < 400; tries++) {
    await wait(2500, signal);
    let s: Status;
    try {
      s = await ask<Status>(`/${id}`, { signal });
      misses = 0;
    } catch (err) {
      // A phone that slept or changed network gets a few more chances.
      if (!(err instanceof FileProblem) || ++misses > 5) throw err;
      continue;
    }
    if (s.status === "done" && s.result) return s.result;
    if (s.status === "failed") throw new FileProblem(s.error ?? "The check stopped before it finished. Try again.");
    const part = /part (\d+) of (\d+)/.exec(s.step ?? "");
    onProgress({
      stage: s.step ?? "Looking for the bid's rules",
      done: part ? 0.5 + (Number(part[1]) / Number(part[2])) * 0.35 : s.step?.startsWith("Looking again") ? 0.9 : 0.52,
      pages,
    });
  }
  throw new FileProblem("This is taking too long. Try again later.");
}

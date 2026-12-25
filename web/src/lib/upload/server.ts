import { DEFAULT_LIMITS, type UploadLimits } from "./limits";

/* Server only: settings for uploads, and calls to the bid reader (infra/bid-reader.yaml).
   Without READER_URL and READER_KEY uploads are simply closed; the rest of the site is not affected. */

const num = (name: string, fallback: number) => {
  const v = Number(process.env[name]);
  return process.env[name]?.trim() && Number.isFinite(v) && v >= 0 ? v : fallback;
};

export const uploadsOpen = () =>
  Boolean(process.env.AMPLIFY_BACKEND_URL && process.env.READER_URL && process.env.READER_KEY) && dailyBudgetUsd() > 0;

export const uploadLimits = (): UploadLimits => ({
  maxPages: num("UPLOAD_MAX_PAGES", DEFAULT_LIMITS.maxPages),
  maxScanned: num("UPLOAD_MAX_SCANNED", DEFAULT_LIMITS.maxScanned),
  maxPerDay: num("UPLOAD_MAX_PER_DAY", DEFAULT_LIMITS.maxPerDay),
});

/** US dollars a day for the whole site. 0 closes uploads. */
export const dailyBudgetUsd = () => num("UPLOAD_DAILY_BUDGET_USD", 0.5);

export async function callReader<T>(body: Record<string, unknown>): Promise<T> {
  const res = await fetch(process.env.READER_URL!, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-bidgate-key": process.env.READER_KEY! },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(50_000), // the platform cuts a request off at 60 seconds
  });
  if (!res.ok) throw new Error(`Reader answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return (await res.json()) as T;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isId = (id: string) => UUID.test(id);

export const problem = (status: number, error: string) =>
  Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });

export const answer = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export const GONE = "This check has expired or doesn't exist. Upload the file again.";
export const BROKEN = "Something went wrong on our side. Try again in a minute.";

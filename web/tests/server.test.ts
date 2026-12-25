import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { reserveUsd } from "@/lib/upload/limits";

const callDatabase = vi.fn();
vi.mock("@/lib/server-db", async (real) => ({ ...(await real<typeof import("@/lib/server-db")>()), callDatabase }));

const { visitorCode } = await import("@/lib/server-db");
const start = await import("@/app/api/uploads/route");
const status = await import("@/app/api/uploads/[id]/route");
const scan = await import("@/app/api/uploads/[id]/scan/route");
const read = await import("@/app/api/uploads/[id]/read/route");

const ID = "7d0f4a3e-1111-4222-8333-444455556666";
const at = (id = ID) => ({ params: Promise.resolve({ id }) });
const post = (body: unknown) => new Request("http://x/api", { method: "POST", body: body instanceof Uint8Array ? (body as BodyInit) : JSON.stringify(body) });
const reader = vi.fn();

beforeEach(() => {
  vi.stubEnv("AMPLIFY_BACKEND_URL", "http://db");
  vi.stubEnv("READER_URL", "http://reader");
  vi.stubEnv("READER_KEY", "k");
  vi.stubGlobal("fetch", reader);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  callDatabase.mockReset();
  reader.mockReset().mockResolvedValue(Response.json({ ok: true }));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("starting an upload", () => {
  const ok = { pages: 100, scanned: 10, chars: 200_000 };

  test("reserves the expected cost and returns only the id", async () => {
    callDatabase.mockResolvedValue({ id: ID });
    const res = await start.POST(post(ok));
    expect([res.status, await res.json()]).toEqual([201, { id: ID }]);
    const [fn, args] = callDatabase.mock.calls[0];
    expect(fn).toBe("reserve_bid_check");
    expect(args).toMatchObject({ p_pages: 100, p_scanned: 10, p_max_chars: 280_000, p_cost: 0.1514, p_daily_budget: 0.5, p_per_visitor: 2 });
  });
  test("refuses files over the limits before touching the database", async () => {
    for (const change of [{ pages: 251 }, { scanned: 61, pages: 100 }, { chars: 2_000_000 }]) {
      expect((await start.POST(post({ ...ok, ...change }))).status).toBe(413);
    }
    for (const bad of [{}, [], null, { ...ok, pages: 0 }, { ...ok, pages: -1 }, { ...ok, scanned: 101 }, { ...ok, chars: 1.5 }, { ...ok, chars: "1" }]) {
      expect((await start.POST(post(bad))).status).toBe(400);
    }
    expect(callDatabase).not.toHaveBeenCalled();
  });
  test("says plainly which limit was reached", async () => {
    callDatabase.mockResolvedValueOnce({ refused: "visitor" }).mockResolvedValueOnce({ refused: "site" });
    const a = await start.POST(post(ok));
    const b = await start.POST(post(ok));
    expect([a.status, b.status]).toEqual([429, 429]);
    expect((await a.json()).error).toContain("You've checked 2 files today");
    expect((await b.json()).error).toContain("today's free checks");
  });
  test("closed without a reader or with a budget of 0", async () => {
    vi.stubEnv("UPLOAD_DAILY_BUDGET_USD", "0");
    expect(await (await start.GET()).json()).toMatchObject({ open: false });
    expect((await start.POST(post(ok))).status).toBe(503);
    vi.stubEnv("UPLOAD_DAILY_BUDGET_USD", "1.5");
    expect(await (await start.GET()).json()).toMatchObject({ open: true });
    vi.stubEnv("READER_KEY", "");
    expect(await (await start.GET()).json()).toMatchObject({ open: false });
  });
  test("the reserve covers what the example bids really cost", () => {
    expect(reserveUsd(414_623, 0)).toBeGreaterThan(0.129 * 1.3);
    expect(reserveUsd(625_091, 0)).toBeGreaterThan(0.199 * 1.3);
    expect(reserveUsd(1_000_000, 60)).toBeLessThanOrEqual(0.5); // the biggest file still fits in a day
  });
});

describe("reading", () => {
  const body = { filename: "a.pdf", pages: ["one", "two"], scanned: [2] };

  test("sends the text on with the amount the database allows", async () => {
    callDatabase.mockResolvedValue("0.1900");
    expect((await read.POST(post(body), at())).status).toBe(202);
    expect(callDatabase).toHaveBeenCalledWith("start_bid_check", { p_id: ID, p_pages: 2, p_chars: 6 });
    const [url, init] = reader.mock.calls[0];
    expect(url).toBe("http://reader");
    expect(init.headers["x-bidgate-key"]).toBe("k");
    expect(JSON.parse(init.body)).toEqual({ action: "read", id: ID, ...body, cap: 0.19 });
  });
  test("the AI is never called when the database says no", async () => {
    callDatabase.mockResolvedValue(null);
    expect((await read.POST(post(body), at())).status).toBe(409);
    callDatabase.mockResolvedValue(false);
    expect((await scan.POST(post(new Uint8Array([0xff, 0xd8, 0xff, 1])), at())).status).toBe(409);
    expect(reader).not.toHaveBeenCalled();
  });
  test("a reader that fails closes the job and hides the details", async () => {
    callDatabase.mockResolvedValue(0.2);
    reader.mockResolvedValue(new Response("inner secret", { status: 500 }));
    const res = await read.POST(post(body), at());
    expect(res.status).toBe(502);
    expect(await res.text()).not.toContain("secret");
    expect(callDatabase).toHaveBeenLastCalledWith("finish_bid_check", expect.objectContaining({ p_id: ID, p_result: null }));
  });
  test("refuses anything that isn't page text or a JPEG", async () => {
    for (const bad of [null, {}, { ...body, pages: [1] }, { ...body, scanned: [3] }, { ...body, scanned: ["1"] }, { ...body, pages: Array(251).fill("x") }]) {
      expect((await read.POST(post(bad), at())).status).toBe(400);
    }
    expect((await scan.POST(post(new Uint8Array([1, 2, 3])), at())).status).toBe(400);
    expect((await scan.POST(post(new Uint8Array(4 * 1024 * 1024 + 1)), at())).status).toBe(413);
    for (const id of ["1", "../x", `${ID}x`]) expect((await status.GET(post({}), at(id))).status).toBe(404);
    expect(callDatabase).not.toHaveBeenCalled();
  });
});

describe("telling visitors apart", () => {
  const code = (h: Record<string, string>, d = "2026-12-25T10:00:00Z") => visitorCode(new Headers(h), new Date(d));

  test("the same address gives the same code today and a new one tomorrow", () => {
    const h = { "x-forwarded-for": "203.0.113.7" };
    expect(code(h)).toBe(code(h, "2026-12-25T23:00:00Z"));
    expect(code(h)).not.toBe(code(h, "2026-12-26T01:00:00Z"));
    expect(code(h)).toMatch(/^[0-9a-f]{64}$/); // a code, not an address
  });
  test("made-up addresses in front don't make a new visitor", () => {
    expect(code({ "x-forwarded-for": "1.1.1.1, 203.0.113.7" })).toBe(code({ "x-forwarded-for": "9.9.9.9, 203.0.113.7" }));
    expect(code({ "cloudfront-viewer-address": "203.0.113.7:4711" })).toBe(code({ "cloudfront-viewer-address": "203.0.113.7:999" }));
  });
  test("one home's IPv6 block is one visitor", () => {
    expect(code({ "x-forwarded-for": "2001:db8:1:2::1" })).toBe(code({ "x-forwarded-for": "2001:db8:1:2:aaaa:bbbb:cccc:dddd" }));
    expect(code({ "x-forwarded-for": "2001:db8:1:2::1" })).not.toBe(code({ "x-forwarded-for": "2001:db8:1:3::1" }));
  });
});

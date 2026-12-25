import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, beforeEach, describe, expect, test } from "vitest";
import { rpc, startDatabase } from "./database";

let db: PGlite;
beforeAll(async () => {
  db = await startDatabase();
}, 60_000);
beforeEach(async () => {
  await db.exec("truncate public.bid_checks, public.visitor_hits");
});

const reserve = (o: Record<string, unknown> = {}) =>
  rpc(db, "reserve_bid_check", {
    p_visitor: "v1", p_pages: 10, p_scanned: 2, p_max_chars: 1000, p_cost: 0.4, p_daily_budget: 1, p_per_visitor: 2, ...o,
  }) as Promise<{ id?: string; refused?: string }>;
const start = (id: string, o = {}) => rpc(db, "start_bid_check", { p_id: id, p_pages: 10, p_chars: 900, ...o });
const get = (id: string) => rpc(db, "get_bid_check", { p_id: id }) as Promise<Record<string, unknown> | null>;

describe("limits", () => {
  test("the site-wide budget stops uploads, however many visitors there are", async () => {
    const all = await Promise.all(["a", "b", "c", "d", "e"].map((v) => reserve({ p_visitor: v })));
    expect(all.filter((r) => r.id)).toHaveLength(2); // 0.4 + 0.4, a third would pass 1.00
    expect(all.filter((r) => r.refused === "site")).toHaveLength(3);
  });
  test("a budget of zero closes uploads", async () => {
    expect(await reserve({ p_daily_budget: 0 })).toEqual({ refused: "site" });
  });
  test("one visitor gets two a day, and giving up early doesn't use a turn", async () => {
    await reserve({ p_cost: 0.01 });
    for (let i = 0; i < 2; i++) await start((await reserve({ p_cost: 0.01 })).id!);
    expect((await db.query("select 1 from bid_checks")).rows).toHaveLength(2);
    expect(await reserve({ p_cost: 0.01 })).toEqual({ refused: "visitor" });
    expect((await reserve({ p_cost: 0.01, p_visitor: "someone-else" })).id).toBeTruthy();
  });
  test("one visitor can't close uploads for everyone by never starting", async () => {
    for (let i = 0; i < 6; i++) expect((await reserve({ p_cost: 0.3 })).id).toBeTruthy();
    expect((await db.query("select 1 from bid_checks")).rows).toHaveLength(2);
    expect((await reserve({ p_visitor: "b", p_cost: 0.3 })).id).toBeTruthy();
  });
  test("the first failed upload of the day is free, the next ones are not", async () => {
    const fail = async () => {
      const { id } = await reserve({ p_cost: 0.01 });
      if (id) await start(id);
      if (id) await rpc(db, "finish_bid_check", { p_id: id, p_result: null, p_error: "x", p_spent: 0.01 });
      return Boolean(id);
    };
    expect([await fail(), await fail(), await fail(), await fail()]).toEqual([true, true, true, false]);
  });
  test("the real cost replaces the reservation, scans included", async () => {
    const { id } = await reserve({ p_cost: 0.9 });
    await rpc(db, "claim_scan", { p_id: id });
    await start(id!);
    expect(await reserve({ p_visitor: "b" })).toEqual({ refused: "site" });
    await rpc(db, "finish_bid_check", { p_id: id, p_result: { ok: 1 }, p_error: null, p_spent: 0.1 });
    expect((await db.query<{ s: string }>("select spent_usd s from bid_checks where id=$1", [id])).rows[0].s).toBe("0.1015");
    expect((await reserve({ p_visitor: "b" })).id).toBeTruthy();
  });
  test("a job that failed with an unknown cost still counts in full", async () => {
    const { id } = await reserve({ p_cost: 0.9 });
    await start(id!);
    await rpc(db, "finish_bid_check", { p_id: id, p_result: null, p_error: "x", p_spent: null });
    expect(await reserve({ p_visitor: "b" })).toEqual({ refused: "site" });
  });
  test("an upload given up before the AI started frees its money after 30 minutes", async () => {
    await reserve({ p_cost: 0.9 });
    expect(await reserve({ p_visitor: "b" })).toEqual({ refused: "site" });
    await db.exec("update bid_checks set created_at = now() - interval '31 minutes'");
    expect((await reserve({ p_visitor: "b" })).id).toBeTruthy();
  });
  test("the browser can't read more scans than it asked for", async () => {
    const { id } = await reserve();
    const got = [];
    // Two scans, and three spare for pages that have to be sent again.
    for (let i = 0; i < 6; i++) got.push(await rpc(db, "claim_scan", { p_id: id }));
    expect(got).toEqual([true, true, true, true, true, false]);
    expect(Number(await start(id!))).toBeCloseTo(0.4 - 5 * 0.0015);
    const none = await reserve({ p_scanned: 0, p_visitor: "b" });
    expect(await rpc(db, "claim_scan", { p_id: none.id })).toBe(false);
  });
  test("the AI starts once, with no more text or pages than reserved", async () => {
    const { id } = await reserve();
    expect(await start(id!, { p_chars: 1001 })).toBeNull();
    expect(await start(id!, { p_pages: 11 })).toBeNull();
    expect(Number(await start(id!))).toBeCloseTo(0.4 - 2 * 0.0015); // what the AI may spend
    expect(await start(id!)).toBeNull();
    expect(await rpc(db, "claim_scan", { p_id: id })).toBe(false);
  });
  test("a reservation that has lost its money can't be used", async () => {
    const { id } = await reserve();
    await db.exec("update bid_checks set created_at = now() - interval '31 minutes'");
    expect(await start(id!)).toBeNull();
    expect(await rpc(db, "claim_scan", { p_id: id })).toBe(false);
  });
  test("waitlist sign-ups are counted per visitor per day", async () => {
    const got = [];
    for (let i = 0; i < 4; i++) got.push(await rpc(db, "count_visit", { p_visitor: "v", p_kind: "waitlist", p_max: 3 }));
    expect(got).toEqual([true, true, true, false]);
  });
});

describe("results", () => {
  test("progress, then the answer, then gone after a day", async () => {
    const { id } = await reserve();
    await start(id!);
    await rpc(db, "save_bid_step", { p_id: id, p_step: "Reading part 1 of 3" });
    expect(await get(id!)).toMatchObject({ status: "reading", step: "Reading part 1 of 3" });
    await rpc(db, "finish_bid_check", { p_id: id, p_result: { title: "Job" }, p_error: null, p_spent: 0.2 });
    expect(await get(id!)).toMatchObject({ status: "done", result: { title: "Job" } });
    await db.exec("update bid_checks set expires_at = now()");
    expect(await get(id!)).toBeNull();
    expect(await rpc(db, "delete_expired")).toBe(1);
    expect((await db.query("select * from bid_checks")).rows).toHaveLength(0);
  });
  test("a finished answer can't be overwritten", async () => {
    const { id } = await reserve();
    await start(id!);
    await rpc(db, "finish_bid_check", { p_id: id, p_result: { a: 1 }, p_error: null, p_spent: 0 });
    await rpc(db, "finish_bid_check", { p_id: id, p_result: null, p_error: "late", p_spent: 9 });
    expect(await get(id!)).toMatchObject({ status: "done", result: { a: 1 } });
  });
  test("a job that died shows as failed", async () => {
    const { id } = await reserve();
    await start(id!);
    await db.exec("update bid_checks set started_at = now() - interval '17 minutes'");
    expect(await get(id!)).toMatchObject({ status: "failed" });
  });
});

describe("who can reach it", () => {
  test("the public key can't call any of it or read the tables", async () => {
    const { id } = await reserve();
    for (const role of ["anon", "authenticated"]) {
      await expect(rpc(db, "get_bid_check", { p_id: id }, role)).rejects.toThrow(/permission denied/);
      await expect(rpc(db, "delete_expired", {}, role)).rejects.toThrow(/permission denied/);
      await expect(db.transaction(async (tx) => { await tx.exec(`set local role ${role}`); return tx.query("select * from bid_checks"); })).rejects.toThrow(/permission denied/);
    }
    expect(await rpc(db, "ping", {}, "anon")).toBeTruthy();
  });
});

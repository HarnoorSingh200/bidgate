import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { evaluateBidForCompany, MIN_STATED_FOR_GO, type EvaluateOptions } from "@/lib/scoring-engine";
import { PRESET_COMPANIES } from "@/lib/presets";
import type { CompanyProfile, ExtractedBid } from "@/lib/types";

const DIR = path.resolve(import.meta.dirname, "../src/data/bids");
const bid = (start: string): ExtractedBid => {
  const file = fs.readdirSync(DIR).find((f) => f.startsWith(start))!;
  return JSON.parse(fs.readFileSync(path.join(DIR, file), "utf8"));
};
const company = (id: string, change: Partial<CompanyProfile> = {}): CompanyProfile => ({
  ...PRESET_COMPANIES.find((p) => p.id === id)!,
  ...change,
});
const row = (p: CompanyProfile, b: ExtractedBid, id: string, o?: EvaluateOptions) =>
  evaluateBidForCompany(p, b, o).comparisonRows.find((r) => r.id === id)!;

const imperial = bid("imperial");
const springfield = bid("springfield");
const tulsa = bid("tulsa");
const parks = bid("wa-parks");
const soos = bid("wa-omwbe");
const marion = bid("fmarion"); // states both a job value and a 100% bond
const pnw = company("pnw-heavy-civil");

describe("what the demo video shows", () => {
  test("Pacific Northwest on Imperial is conditional with four risks", () => {
    const e = evaluateBidForCompany(pnw, imperial);
    expect(e.verdict).toBe("CONDITIONAL_GO");
    expect(e.warningCount).toBe(4);
    expect(e.hardKnockoutCount).toBe(0);
  });
  test("lowering self-perform to 25% turns it into a no-go", () => {
    const e = evaluateBidForCompany({ ...pnw, maxSelfPerformPct: 25 }, imperial);
    expect(e.verdict).toBe("NO_GO");
    expect(e.comparisonRows.find((r) => r.id === "ko-self-perform")?.status).toBe("fail");
  });
});

describe("missing information", () => {
  test("a bid that answers too few checks never gets a clean GO", () => {
    for (const [p, b] of [
      [company("cascade-roofing"), springfield],
      [pnw, soos],
    ] as const) {
      const e = evaluateBidForCompany(p, b);
      expect(e.checksStated).toBeLessThan(MIN_STATED_FOR_GO);
      expect(e.verdict).toBe("CONDITIONAL_GO");
      expect(e.heldForMissing).toBe(true);
    }
  });
  test("stated and not stated always add up to every check, for all 24 pairs", () => {
    for (const p of PRESET_COMPANIES)
      for (const b of [imperial, springfield, tulsa, parks, soos, marion]) {
        const e = evaluateBidForCompany(p, b);
        expect(e.checksStated + e.notFoundCount).toBe(e.checksTotal);
        if (e.verdict === "GO") expect(e.checksStated).toBeGreaterThanOrEqual(MIN_STATED_FOR_GO);
      }
  });
});

describe("bond limit", () => {
  test("no job value and no price: can only warn", () => {
    expect(row(pnw, imperial, "ko-bond").status).toBe("warning");
  });
  test("the bidder's own price decides it", () => {
    expect(row(pnw, imperial, "ko-bond", { expectedPriceUsd: 3_000_000 }).status).toBe("pass");
    expect(row(pnw, imperial, "ko-bond", { expectedPriceUsd: 20_000_000 }).status).toBe("fail");
    expect(evaluateBidForCompany(pnw, imperial, { expectedPriceUsd: 20_000_000 }).verdict).toBe("NO_GO");
  });
  test("a value stated in the bid beats the bidder's price", () => {
    expect(row(pnw, marion, "ko-bond", { expectedPriceUsd: 99_000_000 }).status).toBe("pass");
  });
  test("bonded work already on the books uses up the all-jobs limit", () => {
    const busy = { ...pnw, currentBondedWorkUsd: 39_000_000 };
    expect(row(busy, marion, "ko-bond").status).toBe("fail");
    expect(row({ ...busy, currentBondedWorkUsd: 30_000_000 }, marion, "ko-bond").status).toBe("pass");
  });
  test("no capacity at all is a no-go even without a price", () => {
    expect(row({ ...pnw, singleJobBondLimitUsd: 0 }, imperial, "ko-bond").status).toBe("fail");
  });
  test("a subcontractor is warned, not knocked out", () => {
    const sub: CompanyProfile = { ...pnw, role: "Subcontractor" };
    expect(row(sub, imperial, "ko-bond", { expectedPriceUsd: 20_000_000 }).status).toBe("warning");
  });
});

describe("other rules", () => {
  test("a company that does both is judged as what it says it is for this job", () => {
    const both = { ...pnw, role: "Both" as const, maxSelfPerformPct: 25 };
    expect(row(both, imperial, "ko-self-perform").status).toBe("fail");
    expect(row(both, imperial, "ko-self-perform", { bidAs: "Subcontractor" }).status).toBe("pass");
  });
  test("no general liability cover is a knockout, a shortfall is a warning", () => {
    expect(row({ ...pnw, generalLiabilityLimitUsd: 0 }, imperial, "com-gl").status).toBe("fail");
    expect(evaluateBidForCompany({ ...pnw, generalLiabilityLimitUsd: 0 }, imperial).verdict).toBe("NO_GO");
    expect(row({ ...pnw, generalLiabilityLimitUsd: 500_000 }, imperial, "com-gl").status).toBe("warning");
  });
  test("a voluntary goal costs nothing, a contract goal still counts", () => {
    expect(row(pnw, parks, "com-dbe").status).toBe("pass");
    expect(row(pnw, tulsa, "com-dbe").status).toBe("pass");
    expect(row(pnw, imperial, "com-dbe").status).toBe("warning");
  });
  test("the AI's summary of the job is never shown as a quote", () => {
    const r = row(pnw, imperial, "ko-sector");
    expect(r.quote).toBeNull();
    expect(r.summary).toBe(imperial.projectSummaryPlainEnglish);
  });
  test("an unknown state or trade neither passes nor fails, and never gives a clean GO", () => {
    const known = evaluateBidForCompany(pnw, tulsa);
    const unknown = evaluateBidForCompany(pnw, { ...tulsa, state: "", primarySector: "", secondarySectors: [] });
    const status = (id: string) => unknown.comparisonRows.find((r) => r.id === id)?.status;
    expect([status("ko-state"), status("ko-sector")]).toEqual(["not_found", "not_found"]);
    expect(unknown.hardKnockoutCount).toBeLessThanOrEqual(known.hardKnockoutCount);
    expect(unknown.verdict).not.toBe("GO");
    expect(JSON.stringify(unknown)).not.toMatch(/licensed in [.",]|: {2}is/);
  });
  test("the licence row never claims the class was checked", () => {
    const r = row(pnw, imperial, "ko-state");
    expect(r.plainEnglish).toContain("Class A");
    expect(r.plainEnglish).toContain("compares the state only");
    expect(r.plainEnglish).not.toContain("active license");
  });
  test("the same bid and company always give the same answer", () => {
    expect(evaluateBidForCompany(pnw, imperial)).toEqual(evaluateBidForCompany(pnw, imperial));
  });
});

import { formatUsd } from "./format";
import { getCoverage } from "./coverage";
import {
  CheckStatus,
  CompanyProfile,
  ComparisonRow,
  EvaluationResult,
  ExposureMetric,
  ExtractedBid,
  CitationField,
} from "./types";

type AnyField = CitationField<string | number | boolean | null>;

// A field the AI filled in but could not back up from its own quote. It must not
// count as found anywhere in scoring, so scoring sees it as not_found. The page
// and quote stay on it so the page chip still opens the citation.
function asScored<T extends { status: string }>(f: T): T {
  return f.status === "needs_review" ? { ...f, status: "not_found" } : f;
}

function shownValue(f: AnyField, kind: "usd" | "pct" | "days" | "plain"): string {
  if (f.display) return f.display;
  if (typeof f.value === "number") {
    if (kind === "usd") return formatUsd(f.value);
    if (kind === "pct") return `${f.value}%`;
    if (kind === "days") return `${f.value} days`;
  }
  return f.value === null || f.value === undefined ? "a value" : String(f.value);
}

function clamp(val: number, min = 0, max = 100): number {
  return Math.max(min, Math.min(max, Math.round(val)));
}

/** A clean GO needs at least this many of the 14 checks to be stated in the bid. */
export const MIN_STATED_FOR_GO = 9;

export interface EvaluateOptions {
  /** The bidder's own price, used when the bid gives no job value. */
  expectedPriceUsd?: number | null;
  /** How a company that does both is bidding this job. */
  bidAs?: "GC" | "Subcontractor";
}

export function evaluateBidForCompany(
  profile: CompanyProfile,
  bid: ExtractedBid,
  options: EvaluateOptions = {}
): EvaluationResult {
  const rawReq = bid.structuredRequirements;
  const req = Object.fromEntries(
    Object.entries(rawReq).map(([k, v]) => [k, asScored(v as AnyField)])
  ) as typeof rawReq;
  const role = profile.role === "Both" ? (options.bidAs ?? "GC") : profile.role;
  const isSub = role === "Subcontractor";
  // The bid's own figure wins. The bidder's price only fills the gap.
  const ownPrice = !bid.estimatedValueUsd && options.expectedPriceUsd ? options.expectedPriceUsd : null;
  const jobValueUsd = bid.estimatedValueUsd || ownPrice;
  const cleanCompanyName = profile.name.replace(/\.+$/, "");
  const rows: ComparisonRow[] = [];
  const pros: string[] = [];
  const cons: string[] = [];
  const brokerGapItems: string[] = [];

  // ---- Track 4 dimension scores (0-100 each) ----
  let eligibilityScore = 100;
  let tradeLocationScore = 100;
  let financialScore = 100;
  let commercialScore = 100;

  // =========================================================================
  // GATE 1 — HARD KNOCKOUTS (Pass / Fail / Verify)
  // =========================================================================

  // 1. State Licensing Match. The state is compared; the licence class is shown, not judged.
  const licenceAsked =
    req.licenseRequired.status === "found" && req.licenseRequired.value ? req.licenseRequired.value : null;
  // An upload can leave the state or trade empty: then neither passes nor fails.
  const stateKnown = Boolean(bid.state);
  const stateMatch = profile.licensedStates.includes(bid.state);
  rows.push({
    id: "ko-state",
    gate: "Hard Knockout",
    label: "State Licence",
    bidRequirement:
      req.licenseRequired.status === "found" && req.licenseRequired.value
        ? `${bid.state || "State unclear"} — ${req.licenseRequired.value}`
        : stateKnown
          ? `Project located in ${bid.state}`
          : "State unclear",
    companyValue: profile.licensedStates.length
      ? `Licensed in ${profile.licensedStates.join(", ")}${profile.licenseClass ? ` (${profile.licenseClass})` : ""}`
      : "No states selected",
    status: !stateKnown ? "not_found" : stateMatch ? "pass" : "fail",
    plainEnglish: !stateKnown
      ? "BidGate couldn't tell which state this job is in, so it didn't check your licence. Look for the project address."
      : stateMatch
      ? licenceAsked
        ? `You're licensed in ${bid.state}. The bid asks for: ${licenceAsked}. BidGate compares the state only, so check that your licence class matches.`
        : `You're licensed in ${bid.state}. BidGate compares the state only, so check whether the job needs a specific licence class.`
      : `This project is in ${bid.state}, which is not in your licensed states (${profile.licensedStates.join(", ") || "none"}). Bidding without the proper state license at submission causes rejection on most public bids.`,
    actionHint: !stateKnown
      ? "Find the project's state and check that you're licensed there."
      : stateMatch
      ? "Check your licence class and expiry date against the bid form."
      : "Skip this bid or confirm whether a licensed joint-venture partner is allowed.",
    page: req.licenseRequired.page ?? 1,
    section: req.licenseRequired.section,
    quote: req.licenseRequired.quote,
    verifiedInText: req.licenseRequired.verifiedInText,
    quoteMatch: req.licenseRequired.quoteMatch,
    filename: bid.filename,
  });
  if (stateMatch) {
    pros.push(`Licensed in ${bid.state}. Check that your licence class matches.`);
  } else if (stateKnown) {
    tradeLocationScore -= 65;
    eligibilityScore -= 35;
    cons.push(`Hard knockout: Not licensed in ${bid.state}.`);
  }

  // 2. Sector / Trade Alignment
  const sectorKnown = Boolean(bid.primarySector);
  const primaryHit = bid.primarySector !== "" && profile.sectors.includes(bid.primarySector);
  const secondaryHit = sectorKnown && bid.secondarySectors.some((s) =>
    profile.sectors.some(
      (ps) =>
        ps.toLowerCase() === s.toLowerCase() ||
        s.toLowerCase().includes(ps.split(" ")[0].toLowerCase())
    )
  );
  const sectorStatus: CheckStatus = !sectorKnown
    ? "not_found"
    : primaryHit
    ? "pass"
    : secondaryHit
      ? "warning"
      : "fail";
  rows.push({
    id: "ko-sector",
    gate: "Hard Knockout",
    label: "Core Trade / Sector Fit",
    bidRequirement: bid.secondarySectors.length
      ? `${bid.primarySector} (plus: ${bid.secondarySectors.slice(0, 2).join(", ")})`
      : bid.primarySector || "Trade unclear",
    companyValue: profile.sectors.join(", ") || "None selected",
    status: sectorStatus,
    plainEnglish: !sectorKnown
      ? "BidGate couldn't tell which trade leads this job, so it didn't check the fit."
      : primaryHit
      ? `${bid.primarySector} is one of your core sectors.`
      : secondaryHit
        ? `Your company overlaps with a secondary scope on this job, not the primary scope (${bid.primarySector}). Consider bidding as a subcontractor rather than prime GC.`
        : `This project is ${bid.primarySector}, which falls outside your selected company sectors.`,
    actionHint: !sectorKnown
      ? "Read the scope of work and decide if it's your kind of job."
      : primaryHit
      ? "Good fit for self-performing or leading the prime bid."
      : secondaryHit
        ? "Bid your specialty trade package to a prime GC."
        : "No-Go unless expanding into this sector.",
    page: 1,
    section: "Cover page",
    quote: null,
    summary: bid.projectSummaryPlainEnglish,
    verifiedInText: null,
    filename: bid.filename,
  });
  if (primaryHit) {
    pros.push(`Core trade match: ${bid.primarySector}.`);
  } else if (secondaryHit) {
    tradeLocationScore -= 25;
    cons.push(`Only matches secondary scope — primary sector is ${bid.primarySector}.`);
  } else if (sectorKnown) {
    tradeLocationScore -= 60;
    cons.push(`Hard knockout: ${bid.primarySector} is outside your trade focus.`);
  }

  // 3. Performance & Payment Bond Capacity
  const bondRequired =
    req.performancePaymentBondPct.status === "found" &&
    (req.performancePaymentBondPct.value ?? 0) > 0;
  const bondPctText = req.performancePaymentBondPct.display || "100%";
  const singleLimit = profile.singleJobBondLimitUsd;
  const bondedNow = profile.currentBondedWorkUsd ?? 0;
  const roomLeft = Math.max(0, profile.aggregateBondLimitUsd - bondedNow);
  const bondRoom = Math.min(singleLimit, roomLeft);
  const allJobsIsTighter = roomLeft < singleLimit;
  const limitText = allJobsIsTighter
    ? `the ${formatUsd(roomLeft)} left in your all-jobs bond limit`
    : `your ${formatUsd(singleLimit)} single-job limit`;
  let bondStatus: CheckStatus = "not_found";
  let bondText = "Verify project cost estimate";
  if (bondRequired && !isSub && bondRoom <= 0) {
    // No price is needed to know this one.
    bondStatus = "fail";
    bondText = `Hard knockout: the bid needs a ${bondPctText} bond and you have no bond capacity left (${limitText}).`;
    financialScore -= 55;
    eligibilityScore -= 30;
    cons.push(bondText);
    brokerGapItems.push(
      `Surety Bond Gap (Ref: p.${req.performancePaymentBondPct.page ?? "?"}): ${bid.title} requires a ${bondPctText} bond and we have no capacity left.`
    );
  } else if (bondRequired && jobValueUsd) {
    const requiredBondDollars = jobValueUsd * ((req.performancePaymentBondPct.value ?? 100) / 100);
    const basis = ownPrice ? "at your price" : "est.";
    if (requiredBondDollars <= bondRoom) {
      bondStatus = "pass";
      bondText =
        isSub && !ownPrice
          ? `Even the full prime bond (~${formatUsd(requiredBondDollars)}) fits inside ${limitText}, so any sub-tier bond request will be covered.`
          : `The bond (${formatUsd(requiredBondDollars)} ${basis}) fits inside ${limitText}.`;
      pros.push(`Bond fits: ${formatUsd(requiredBondDollars)} ${basis}, inside ${limitText}.`);
    } else if (isSub) {
      bondStatus = "warning";
      bondText = ownPrice
        ? `A ${bondPctText} bond on your ${formatUsd(ownPrice)} price is above ${limitText}. Ask the bidding GCs whether they want a bond from their subs.`
        : `Sub-Tier Flow-Down Check: The prime contract requires a ${bondPctText} bond on the full project (~${formatUsd(requiredBondDollars)}), above ${limitText}. As a specialty subcontractor, your bond only covers your trade package — confirm sub-tier bonding with bidding GCs.`;
      financialScore -= 15;
      cons.push(
        `Check if the GC wants a bond from subs: ${formatUsd(requiredBondDollars)} ${basis} is above ${limitText}.`
      );
      brokerGapItems.push(
        `Sub-Tier Bond Check (Ref: p.${req.performancePaymentBondPct.page ?? "?"}): ${bid.title} has a ${bondPctText} prime bond (${formatUsd(requiredBondDollars)} ${basis}). Confirm if a sub-tier bond is required for our scope. That is above ${limitText}.`
      );
    } else {
      bondStatus = "fail";
      const shortfall = requiredBondDollars - bondRoom;
      bondText = `Hard knockout: the ${bondPctText} bond (${formatUsd(requiredBondDollars)} ${basis}) is ${formatUsd(shortfall)} more than ${limitText}.`;
      financialScore -= 55;
      eligibilityScore -= 30;
      cons.push(bondText);
      brokerGapItems.push(
        `Surety Bond Gap (Ref: p.${req.performancePaymentBondPct.page ?? "?"}): ${bid.title} requires a ${bondPctText} bond (${formatUsd(requiredBondDollars)} ${basis}), which is ${formatUsd(shortfall)} more than ${limitText}.`
      );
    }
  } else if (bondRequired) {
    bondStatus = "warning";
    bondText = isSub
      ? `Prime contract requires a ${bondPctText} P&P bond, and the bid gives no job value. Enter your price above to check it, and ask the bidding GCs whether subs need a bond.`
      : `A ${bondPctText} performance and payment bond is required, but the bid gives no job value. Enter your expected price above to check it against ${limitText}.`;
    financialScore -= 10;
    cons.push(`Bond required (${bondPctText}), but the bid gives no job value to check it against.`);
  } else if (req.performancePaymentBondPct.status === "not_found") {
    bondText = "Bond percentage was not found in the analyzed pages. Verify manually in Division 00.";
    financialScore -= 5;
  } else {
    bondStatus = "pass";
    bondText = "No performance/payment bond barrier detected.";
  }

  rows.push({
    id: "ko-bond",
    gate: isSub ? "Commercial Fit" : "Hard Knockout",
    label: isSub ? "P&P Bond (Verify Sub-Tier Flow-Down)" : "Performance & Payment Bond",
    bidRequirement:
      req.performancePaymentBondPct.status === "found"
        ? `${req.performancePaymentBondPct.display || `${req.performancePaymentBondPct.value}%`} (${ownPrice ? `your price: ${formatUsd(ownPrice)}` : `Est. value: ${bid.estimatedValueDisplay}`})`
        : "Not Found — Verify Manually",
    companyValue: allJobsIsTighter
      ? `${formatUsd(roomLeft)} left of your ${formatUsd(profile.aggregateBondLimitUsd)} all-jobs limit`
      : `${formatUsd(singleLimit)} single-job limit${isSub ? " (Sub)" : ""}`,
    status: bondStatus,
    plainEnglish: bondText,
    actionHint: isSub
      ? "Ask bidding GCs whether they require a sub-tier P&P bond (or Subguard) for your trade scope and price bond cost (~1–2%) if required."
      : bondStatus === "fail"
        ? "Request a temporary bond-line bump from your surety broker (note SBA caps: $9M / $14M federal) or skip."
        : "Check whether the agency mandates its own bond form rather than standard AIA.",
    page: req.performancePaymentBondPct.page,
    section: req.performancePaymentBondPct.section,
    quote: req.performancePaymentBondPct.quote,
    verifiedInText: req.performancePaymentBondPct.verifiedInText,
    quoteMatch: req.performancePaymentBondPct.quoteMatch,
    filename: bid.filename,
  });

  // 4. Prevailing Wage / Davis-Bacon Readiness
  let pwStatus: CheckStatus = "not_found";
  let pwText = "Not found in analyzed pages — verify manually with agency.";
  if (req.prevailingWageRequired.status === "found") {
    if (req.prevailingWageRequired.value) {
      if (profile.handlesPrevailingWage) {
        pwStatus = req.prevailingWageRequired.wageScheduleAttached === false ? "warning" : "pass";
        pwText =
          req.prevailingWageRequired.wageScheduleAttached === false
            ? "Prevailing wage applies, which you support — BUT the wage rate schedule may be missing from the front-end pages. Confirm before pricing."
            : "Prevailing wage / certified payroll applies, and your company is set up to handle it.";
        if (pwStatus === "pass") {
          pros.push("Prevailing wage ready — certified payroll already supported.");
        } else {
          commercialScore -= 10;
          cons.push("Prevailing wage applies, verify the latest county wage table is attached.");
        }
      } else {
        pwStatus = "fail";
        pwText =
          "Hard knockout: This public bid mandates prevailing wages & weekly certified payroll, which your profile marks as NOT supported. Pricing non-union rates here can cause major back-wage penalties.";
        eligibilityScore -= 40;
        commercialScore -= 25;
        cons.push("Hard knockout: Prevailing wage required, but your firm does not run certified payroll.");
      }
    } else {
      pwStatus = "pass";
      pwText = "Prevailing wage does not appear to be required.";
    }
  }
  rows.push({
    id: "ko-pw",
    gate: "Hard Knockout",
    label: "Prevailing Wage / Certified Payroll",
    bidRequirement:
      req.prevailingWageRequired.status === "found"
        ? req.prevailingWageRequired.value
          ? `Required (${req.prevailingWageRequired.wageLaw || "Public Wage Law"})`
          : "Not Required"
        : "Not Found — Verify Manually",
    companyValue: profile.handlesPrevailingWage
      ? "Supported (Certified Payroll Yes)"
      : "Not Supported",
    status: pwStatus,
    plainEnglish: pwText,
    // Plain advice for now. Rule-specific guidance should come from a maintained,
    // verified rules set once BidGate has one.
    actionHint:
      "Check the current wage determination for this county and trade before pricing labour. Rates and rules change, so use the version the bid documents name.",
    page: req.prevailingWageRequired.page,
    section: req.prevailingWageRequired.section,
    quote: req.prevailingWageRequired.quote,
    verifiedInText: req.prevailingWageRequired.verifiedInText,
    quoteMatch: req.prevailingWageRequired.quoteMatch,
    filename: bid.filename,
  });

  // 5. Project Labor Agreement (PLA)
  let plaStatus: CheckStatus = "pass";
  let plaText = "No Project Labor Agreement (PLA) mandate detected in analyzed pages.";
  if (req.plaRequired.status === "found" && req.plaRequired.value) {
    if (profile.willingToSignPLA) {
      plaStatus = "pass";
      plaText = "PLA is required and your company is willing to sign a PLA.";
    } else {
      plaStatus = "fail";
      plaText =
        "Hard knockout: This project requires signing a Project Labor Agreement (PLA), which conflicts with your open-shop / no-PLA policy.";
      eligibilityScore -= 40;
      cons.push("Hard knockout: Requires Project Labor Agreement (PLA).");
    }
  } else if (req.plaRequired.status === "not_found") {
    plaStatus = "not_found";
    plaText = "No PLA language found. Note: federal jobs >= $35M still mandate a PLA under EO 14063 as of 2026.";
  }
  rows.push({
    id: "ko-pla",
    gate: "Hard Knockout",
    label: "Project Labor Agreement (PLA)",
    bidRequirement:
      req.plaRequired.status === "found"
        ? req.plaRequired.value
          ? "Mandatory PLA"
          : "Not Required"
        : "Not Found — Verify Manually",
    companyValue: profile.willingToSignPLA
      ? `Yes (${profile.laborType})`
      : `No PLA (${profile.laborType})`,
    status: plaStatus,
    plainEnglish: plaText,
    page: req.plaRequired.page,
    section: req.plaRequired.section,
    quote: req.plaRequired.quote,
    verifiedInText: req.plaRequired.verifiedInText,
    quoteMatch: req.plaRequired.quoteMatch,
    filename: bid.filename,
  });

  // 6. Minimum Self-Perform %
  let spStatus: CheckStatus = "not_found";
  let spText = "No minimum self-performance % found in the analyzed pages.";
  if (req.selfPerformMinPct.status === "found" && req.selfPerformMinPct.value !== null) {
    const reqSp = req.selfPerformMinPct.value;
    if (isSub) {
      spStatus = "pass";
      spText = `Prime GC Rule (Sub-Tier Flow-Down): The ${reqSp}% minimum self-perform requirement applies to the Prime GC, not specialty subcontractors. Confirm any sub-tier subletting limits with your GC.`;
    } else if (reqSp <= profile.maxSelfPerformPct) {
      spStatus = "pass";
      spText = `Required ${reqSp}% self-performance fits inside your ${profile.maxSelfPerformPct}% crew capacity.`;
      pros.push(`Self-perform target (${reqSp}%) is achievable with your crews.`);
    } else {
      spStatus = "fail";
      spText = `Hard knockout: Bid requires you to self-perform at least ${reqSp}% of the work, above your ${profile.maxSelfPerformPct}% capacity.`;
      eligibilityScore -= 30;
      cons.push(`Hard knockout: Self-perform minimum (${reqSp}%) exceeds your ${profile.maxSelfPerformPct}% cap.`);
    }
  }
  rows.push({
    id: "ko-self-perform",
    gate: isSub ? "Commercial Fit" : "Hard Knockout",
    label: isSub ? "Self-Perform % (Prime GC Rule)" : "Minimum Self-Perform %",
    bidRequirement:
      req.selfPerformMinPct.status === "found"
        ? req.selfPerformMinPct.display || `${req.selfPerformMinPct.value}%`
        : "Not Found — Verify Manually",
    companyValue: isSub ? `Subcontractor (up to ${profile.maxSelfPerformPct}%)` : `Up to ${profile.maxSelfPerformPct}%`,
    status: spStatus,
    plainEnglish: spText,
    page: req.selfPerformMinPct.page,
    section: req.selfPerformMinPct.section,
    quote: req.selfPerformMinPct.quote,
    verifiedInText: req.selfPerformMinPct.verifiedInText,
    quoteMatch: req.selfPerformMinPct.quoteMatch,
    filename: bid.filename,
  });

  // =========================================================================
  // GATE 2 — COMMERCIAL FIT & MARGIN CHECKS
  // =========================================================================

  // 7. General Liability Insurance
  let glStatus: CheckStatus = "not_found";
  let glText = "Exact General Liability per-occurrence limit not found — verify Insurance Exhibit manually.";
  if (req.generalLiabilityMinUsd.status === "found" && req.generalLiabilityMinUsd.value) {
    const needed = req.generalLiabilityMinUsd.value;
    if (profile.generalLiabilityLimitUsd >= needed) {
      glStatus = "pass";
      glText = `Your ${formatUsd(profile.generalLiabilityLimitUsd)} GL limit meets the ${formatUsd(needed)} requirement.`;
      pros.push(`General Liability insurance (${formatUsd(profile.generalLiabilityLimitUsd)}) meets bid limit.`);
    } else if (profile.generalLiabilityLimitUsd <= 0) {
      glStatus = "fail";
      glText = `Hard knockout: the bid requires ${formatUsd(needed)} of general liability cover and your profile shows none. You can't sign the contract without it.`;
      commercialScore -= 45;
      cons.push(`Hard knockout: no general liability insurance (need ${formatUsd(needed)}).`);
      brokerGapItems.push(
        `General Liability (Ref: p.${req.generalLiabilityMinUsd.page ?? "?"}): Need a new policy, ${formatUsd(needed)} per occurrence. We have none today.`
      );
    } else {
      glStatus = "warning";
      const gap = needed - profile.generalLiabilityLimitUsd;
      glText = `Your GL policy (${formatUsd(profile.generalLiabilityLimitUsd)}) is ${formatUsd(gap)} below the required ${formatUsd(needed)}. This won't disqualify your bid up front, but you must price an endorsement before signing.`;
      commercialScore -= 20;
      cons.push(`GL insurance shortfall of ${formatUsd(gap)} (need ${formatUsd(needed)}).`);
      brokerGapItems.push(
        `General Liability Gap (Ref: p.${req.generalLiabilityMinUsd.page ?? "?"}): Need ${formatUsd(needed)} per occurrence (current: ${formatUsd(profile.generalLiabilityLimitUsd)}, gap: ${formatUsd(gap)}).`
      );
    }
  }
  const glAgg = rawReq.generalLiabilityAggregateUsd;
  if (glAgg && glAgg.status === "found" && glAgg.value) {
    glText = `${glText} Aggregate: ${formatUsd(glAgg.value)}.`;
  }
  rows.push({
    id: "com-gl",
    gate: glStatus === "fail" ? "Hard Knockout" : "Commercial Fit",
    label: "General Liability Insurance (per occurrence)",
    bidRequirement:
      req.generalLiabilityMinUsd.status === "found"
        ? req.generalLiabilityMinUsd.display || formatUsd(req.generalLiabilityMinUsd.value)
        : "Not Found — Verify Manually",
    companyValue: formatUsd(profile.generalLiabilityLimitUsd),
    status: glStatus,
    plainEnglish: glText,
    actionHint:
      glStatus === "warning" || glStatus === "fail"
        ? "Send this requirement to your insurance broker before bid day to quote the cost add."
        : "Verify Additional Insured / Primary & Non-Contributory endorsements.",
    page: req.generalLiabilityMinUsd.page,
    section: req.generalLiabilityMinUsd.section,
    quote: req.generalLiabilityMinUsd.quote,
    verifiedInText: req.generalLiabilityMinUsd.verifiedInText,
    quoteMatch: req.generalLiabilityMinUsd.quoteMatch,
    filename: bid.filename,
  });

  // 8. Umbrella / Excess Liability
  let umbStatus: CheckStatus = "not_found";
  let umbText = "Exact Umbrella/Excess limit not found — verify Insurance Exhibit manually.";
  if (req.umbrellaMinUsd.status === "found" && req.umbrellaMinUsd.value) {
    const needed = req.umbrellaMinUsd.value;
    if (profile.umbrellaLimitUsd >= needed) {
      umbStatus = "pass";
      umbText = `Your ${formatUsd(profile.umbrellaLimitUsd)} Umbrella limit meets the ${formatUsd(needed)} requirement.`;
    } else {
      umbStatus = "warning";
      const gap = needed - profile.umbrellaLimitUsd;
      umbText = `Your Umbrella policy (${formatUsd(profile.umbrellaLimitUsd)}) is ${formatUsd(gap)} short of ${formatUsd(needed)}. Ask your broker for a project-specific quote.`;
      commercialScore -= 18;
      cons.push(`Umbrella insurance shortfall of ${formatUsd(gap)} (need ${formatUsd(needed)}).`);
      brokerGapItems.push(
        `Umbrella / Excess Gap (Ref: p.${req.umbrellaMinUsd.page ?? "?"}): Need ${formatUsd(needed)} (current: ${formatUsd(profile.umbrellaLimitUsd)}, gap: ${formatUsd(gap)}).`
      );
    }
  }
  rows.push({
    id: "com-umbrella",
    gate: "Commercial Fit",
    label: "Umbrella / Excess Liability",
    bidRequirement:
      req.umbrellaMinUsd.status === "found"
        ? req.umbrellaMinUsd.display || formatUsd(req.umbrellaMinUsd.value)
        : "Not Found — Verify Manually",
    companyValue: formatUsd(profile.umbrellaLimitUsd),
    status: umbStatus,
    plainEnglish: umbText,
    page: req.umbrellaMinUsd.page,
    section: req.umbrellaMinUsd.section,
    quote: req.umbrellaMinUsd.quote,
    verifiedInText: req.umbrellaMinUsd.verifiedInText,
    quoteMatch: req.umbrellaMinUsd.quoteMatch,
    filename: bid.filename,
  });

  // 9. Liquidated Damages ($/day late fine)
  let ldStatus: CheckStatus = "not_found";
  let ldText = "Daily late fee (Liquidated Damages) was not found — verify Supplementary Conditions manually.";
  if (req.liquidatedDamagesPerDayUsd.status === "found" && req.liquidatedDamagesPerDayUsd.value !== null) {
    const ld = req.liquidatedDamagesPerDayUsd.value;
    if (ld <= profile.maxComfortableLDPerDayUsd) {
      ldStatus = "pass";
      ldText = `Daily late fine (${formatUsd(ld)}/day) is within your ${formatUsd(profile.maxComfortableLDPerDayUsd)}/day comfort limit.`;
      pros.push(`Manageable late penalty (${formatUsd(ld)}/day vs ${formatUsd(profile.maxComfortableLDPerDayUsd)}/day cap).`);
    } else {
      ldStatus = "warning";
      ldText = isSub
        ? `Prime daily late fine (${formatUsd(ld)}/day) exceeds your ${formatUsd(profile.maxComfortableLDPerDayUsd)}/day comfort limit. Verify subcontract flow-down language — GCs routinely pass prime LDs down to subs causing critical-path delays (30 days = ${formatUsd(ld * 30)}).`
        : `Daily late fine (${formatUsd(ld)}/day) exceeds your ${formatUsd(profile.maxComfortableLDPerDayUsd)}/day comfort limit. A 30-day delay would cost ${formatUsd(ld * 30)}.`;
      commercialScore -= ld > profile.maxComfortableLDPerDayUsd * 2 ? 30 : 18;
      cons.push(`Elevated late penalty: ${formatUsd(ld)}/day (your cap is ${formatUsd(profile.maxComfortableLDPerDayUsd)}/day).`);
    }
  }
  rows.push({
    id: "com-ld",
    gate: "Commercial Fit",
    label: "Liquidated Damages (Late Fee)",
    bidRequirement:
      req.liquidatedDamagesPerDayUsd.status === "found"
        ? req.liquidatedDamagesPerDayUsd.display || `${formatUsd(req.liquidatedDamagesPerDayUsd.value)}/day`
        : "Not Found — Verify Manually",
    companyValue: `Max ${formatUsd(profile.maxComfortableLDPerDayUsd)}/day`,
    status: ldStatus,
    plainEnglish: ldText,
    actionHint: "Check calendar days vs. working days and long-lead material delivery windows.",
    page: req.liquidatedDamagesPerDayUsd.page,
    section: req.liquidatedDamagesPerDayUsd.section,
    quote: req.liquidatedDamagesPerDayUsd.quote,
    verifiedInText: req.liquidatedDamagesPerDayUsd.verifiedInText,
    quoteMatch: req.liquidatedDamagesPerDayUsd.quoteMatch,
    filename: bid.filename,
  });

  // 10. Project Size Sweet Spot
  let sizeStatus: CheckStatus = "not_found";
  let sizeText = "No official engineer's estimate stated in PDF — confirm job value matches your sweet spot.";
  if (jobValueUsd) {
    const what = ownPrice ? "Your price" : "Estimated value";
    if (
      jobValueUsd >= profile.minProjectSizeUsd &&
      jobValueUsd <= profile.maxProjectSizeUsd
    ) {
      sizeStatus = "pass";
      sizeText = `${what} (${formatUsd(jobValueUsd)}) sits right inside your sweet spot.`;
      pros.push(`Ideal job size (${formatUsd(jobValueUsd)}).`);
    } else if (jobValueUsd > profile.maxProjectSizeUsd) {
      sizeStatus = "warning";
      sizeText = isSub && !ownPrice
        ? `Total prime project (~${formatUsd(jobValueUsd)}) exceeds your ${formatUsd(profile.maxProjectSizeUsd)} target max, but your trade package share may still fit your sweet spot.`
        : `${what} (${formatUsd(jobValueUsd)}) is above your preferred max (${formatUsd(profile.maxProjectSizeUsd)}). Stretch jobs strain cash flow and supervision.`;
      financialScore -= isSub && !ownPrice ? 10 : 25;
      cons.push(`Job size (${formatUsd(jobValueUsd)}) exceeds your ${formatUsd(profile.maxProjectSizeUsd)} target max.`);
    } else {
      sizeStatus = "warning";
      sizeText = `${what} (${formatUsd(jobValueUsd)}) is below your preferred minimum (${formatUsd(profile.minProjectSizeUsd)}).`;
      financialScore -= 12;
      cons.push(`Job size (${formatUsd(jobValueUsd)}) is smaller than your typical floor.`);
    }
  }
  rows.push({
    id: "com-size",
    gate: "Commercial Fit",
    label: "Project Size Sweet Spot",
    bidRequirement: ownPrice ? `Not stated (your price: ${formatUsd(ownPrice)})` : bid.estimatedValueDisplay,
    companyValue: `${formatUsd(profile.minProjectSizeUsd)} – ${formatUsd(profile.maxProjectSizeUsd)}`,
    status: sizeStatus,
    plainEnglish: sizeText,
    page: bid.estimatedValuePage ?? 1,
    section: "Project Overview / Estimate",
    quote: bid.estimatedValueQuote || null,
    verifiedInText: null,
    filename: bid.filename,
  });

  // 11. Bid Validity Hold Period
  let holdStatus: CheckStatus = "not_found";
  let holdText = "Bid hold/irrevocability period not found — verify supplier quote lock dates manually.";
  if (req.bidValidityDays.status === "found" && req.bidValidityDays.value !== null) {
    const days = req.bidValidityDays.value;
    if (days <= profile.maxBidValidityDays) {
      holdStatus = "pass";
      holdText = `You must hold your price for ${days} days, within your ${profile.maxBidValidityDays}-day comfort cap.`;
    } else {
      holdStatus = "warning";
      holdText = `You must lock your bid price for ${days} days (longer than your ${profile.maxBidValidityDays}-day cap). Material prices can jump during long holds.`;
      commercialScore -= 12;
      cons.push(`Long bid-validity hold: ${days} days (your cap: ${profile.maxBidValidityDays} days).`);
    }
  }
  rows.push({
    id: "com-hold",
    gate: "Commercial Fit",
    label: "Bid Validity Hold Period",
    bidRequirement:
      req.bidValidityDays.status === "found"
        ? req.bidValidityDays.display || `${req.bidValidityDays.value} days`
        : "Not Found — Verify Manually",
    companyValue: `Max ${profile.maxBidValidityDays} days`,
    status: holdStatus,
    plainEnglish: holdText,
    page: req.bidValidityDays.page,
    section: req.bidValidityDays.section,
    quote: req.bidValidityDays.quote,
    verifiedInText: req.bidValidityDays.verifiedInText,
    quoteMatch: req.bidValidityDays.quoteMatch,
    filename: bid.filename,
  });

  // 12. Retainage, BABA & DBE (Informational / Warning rows)
  const retStatus: CheckStatus =
    req.retainagePct.status === "found" && req.retainagePct.value !== null
      ? req.retainagePct.value > 5
        ? "warning"
        : "pass"
      : "not_found";
  if (retStatus === "warning") {
    commercialScore -= 8;
    cons.push(`High retainage: ${req.retainagePct.display || `${req.retainagePct.value}%`} withheld until completion.`);
  }
  rows.push({
    id: "com-retainage",
    gate: "Commercial Fit",
    label: "Retainage (Withheld Cash)",
    bidRequirement:
      req.retainagePct.status === "found"
        ? req.retainagePct.display || `${req.retainagePct.value}%`
        : "Not Found — Verify Manually",
    companyValue: "Target <= 5% standard",
    status: retStatus,
    plainEnglish:
      req.retainagePct.status === "found"
        ? `Owner holds back ${req.retainagePct.display || `${req.retainagePct.value}%`} of progress payments until completion — affects working capital.`
        : "Retainage % not found in analyzed pages — verify payment terms manually.",
    page: req.retainagePct.page,
    section: req.retainagePct.section,
    quote: req.retainagePct.quote,
    verifiedInText: req.retainagePct.verifiedInText,
    quoteMatch: req.retainagePct.quoteMatch,
    filename: bid.filename,
  });

  const babaStatus: CheckStatus =
    req.buyAmericaBabaRequired.status === "found"
      ? req.buyAmericaBabaRequired.value
        ? "warning"
        : "pass"
      : "not_found";
  if (req.buyAmericaBabaRequired.status === "found" && req.buyAmericaBabaRequired.value) {
    commercialScore -= 12;
    cons.push("Buy America / BABA domestic sourcing rules apply — supplier certifications required.");
  }
  rows.push({
    id: "com-baba",
    gate: "Commercial Fit",
    label: "Buy America / BABA Domestic Rule",
    bidRequirement:
      req.buyAmericaBabaRequired.status === "found"
        ? req.buyAmericaBabaRequired.value
          ? "Domestic Content Required"
          : "Not Required"
        : "Not Found — Verify Manually",
    companyValue: "Verify supplier BOM certs",
    status: babaStatus,
    plainEnglish:
      req.buyAmericaBabaRequired.status === "found" && req.buyAmericaBabaRequired.value
        ? "Requires US-sourced materials/components (>55% domestic test for FHWA manufactured products as of Oct 2026). Confirm supplier certifications before bid day."
        : "No Buy America/BABA restriction flagged in analyzed pages.",
    page: req.buyAmericaBabaRequired.page,
    section: req.buyAmericaBabaRequired.section,
    quote: req.buyAmericaBabaRequired.quote,
    verifiedInText: req.buyAmericaBabaRequired.verifiedInText,
    quoteMatch: req.buyAmericaBabaRequired.quoteMatch,
    filename: bid.filename,
  });

  const goalStated = req.dbeMbeGoalPct.status === "found" && (req.dbeMbeGoalPct.value ?? 0) > 0;
  // A goal the bid itself calls voluntary or aspirational can't cost you the job, so it costs no points.
  const goalVoluntary = goalStated && req.dbeMbeGoalPct.isMandatory === false;
  const dbeStatus: CheckStatus =
    goalStated && !goalVoluntary
      ? "warning"
      : req.dbeMbeGoalPct.status === "found"
        ? "pass"
        : "not_found";
  if (dbeStatus === "warning") {
    commercialScore -= 8;
    cons.push(`DBE/MBE/OMWBE participation goal noted (${req.dbeMbeGoalPct.display}) — verify 2026 status via RFI.`);
  }
  rows.push({
    id: "com-dbe",
    gate: "Commercial Fit",
    label: "Small or Diverse Business Goal",
    bidRequirement:
      req.dbeMbeGoalPct.status === "found"
        ? `${req.dbeMbeGoalPct.display || `${req.dbeMbeGoalPct.value}%`}${goalVoluntary ? " (voluntary)" : ""}`
        : "Not Found — Verify Manually",
    companyValue: profile.certifications.length
      ? `Certs: ${profile.certifications.join(", ")}`
      : "No DBE/MBE certs listed",
    status: dbeStatus,
    plainEnglish:
      dbeStatus === "warning"
        ? "Minority/disadvantaged business goal appears in the packet. Under the Sept 2026 USDOT final rule, federal-aid DBE goals are suspended during state UCP reevaluation — state/local programs remain separate. Send an RFI to confirm."
        : goalVoluntary
          ? "The bid sets this goal but calls it voluntary, so missing it doesn't rule you out. It has no effect on your score."
          : "No mandatory DBE/MBE participation goal detected.",
    page: req.dbeMbeGoalPct.page,
    section: req.dbeMbeGoalPct.section,
    quote: req.dbeMbeGoalPct.quote,
    verifiedInText: req.dbeMbeGoalPct.verifiedInText,
    quoteMatch: req.dbeMbeGoalPct.quoteMatch,
    filename: bid.filename,
  });


  // Requirements the AI could not back up from its own quote: show them as
  // not found, with the figure and page so a person can check. No score effect.
  const reviewRows: Record<string, [AnyField, "usd" | "pct" | "days" | "plain", string]> = {
    "ko-bond": [rawReq.performancePaymentBondPct, "pct", "Bond"],
    "ko-pw": [rawReq.prevailingWageRequired, "plain", "Prevailing wage"],
    "ko-pla": [rawReq.plaRequired, "plain", "Project Labor Agreement"],
    "ko-self-perform": [rawReq.selfPerformMinPct, "pct", "Self-perform"],
    "com-gl": [rawReq.generalLiabilityMinUsd, "usd", "General Liability"],
    "com-umbrella": [rawReq.umbrellaMinUsd, "usd", "Umbrella"],
    "com-ld": [rawReq.liquidatedDamagesPerDayUsd, "usd", "Liquidated damages"],
    "com-hold": [rawReq.bidValidityDays, "days", "Bid hold"],
    "com-retainage": [rawReq.retainagePct, "pct", "Retainage"],
    "com-baba": [rawReq.buyAmericaBabaRequired, "plain", "Buy America"],
    "com-dbe": [rawReq.dbeMbeGoalPct, "pct", "DBE goal"],
  };
  const reviewIds = new Set<string>();
  for (const row of rows) {
    const entry = reviewRows[row.id];
    if (!entry) continue;
    const f = entry[0];
    if (f.status === "found" && f.condition) {
      const c = f.condition.trim().replace(/[.\s]+$/, "");
      row.plainEnglish = `${row.plainEnglish} Applies ${c.charAt(0).toLowerCase()}${c.slice(1)}.`;
    }
    if (f.alternatives && f.alternatives.length > 0) row.alternatives = f.alternatives;
    if (f.status !== "needs_review") continue;
    reviewIds.add(row.id);
    const where = f.page ? `page ${f.page}` : "the cited page";
    row.status = "not_found";
    row.bidRequirement = `${shownValue(f, entry[1])} (needs checking)`;
    row.plainEnglish = `BidGate found a figure (${shownValue(f, entry[1])}) but couldn't confirm it in the quoted text. Check ${where} before relying on it.${f.reviewReason ? ` ${f.reviewReason}` : ""}`;
    row.page = f.page;
    row.section = f.section;
    row.quote = f.quote;
  }

  // Say how sure "not found" is, using how many pages we could read. Words
  // only: no score or verdict changes. Rows with their own needs-checking text
  // are left alone, and so is everything when coverage is unknown (old data).
  const coverage = getCoverage(bid);
  if (coverage.known) {
    for (const row of rows) {
      if (row.status !== "not_found" || reviewIds.has(row.id)) continue;
      row.actionHint = undefined;
      row.plainEnglish = coverage.fullyRead
        ? `Not stated anywhere in the bid (all ${coverage.totalPages} pages read).`
        : `Not found in the pages we could read (${coverage.unreadableCount} of ${coverage.totalPages} couldn't be read). Check them by hand.`;
    }
  }

  // Clamp dimension scores
  const dimEligibility = clamp(eligibilityScore);
  const dimTradeLoc = clamp(tradeLocationScore);
  const dimFinancial = clamp(financialScore);
  const dimCommercial = clamp(commercialScore);

  const hardKnockoutCount = rows.filter(
    (r) => r.gate === "Hard Knockout" && r.status === "fail"
  ).length;
  const warningCount = rows.filter((r) => r.status === "warning").length;
  const passCount = rows.filter((r) => r.status === "pass").length;
  const notFoundCount = rows.filter((r) => r.status === "not_found").length;

  // Normalize custom scoring weights from Step 1 to 100%
  const rawWeights = profile.scoringWeights ?? {
    eligibility: 30,
    tradeLocation: 25,
    bondingSize: 20,
    commercialSafety: 25,
  };
  const weightSum =
    rawWeights.eligibility +
      rawWeights.tradeLocation +
      rawWeights.bondingSize +
      rawWeights.commercialSafety || 100;
  const wEligibility = Math.round((rawWeights.eligibility / weightSum) * 100);
  const wTradeLoc = Math.round((rawWeights.tradeLocation / weightSum) * 100);
  const wBonding = Math.round((rawWeights.bondingSize / weightSum) * 100);
  const wCommercial = Math.max(0, 100 - wEligibility - wTradeLoc - wBonding);

  // Compute Limit Utilization metrics (% of Company Limit consumed by Bid Requirement)
  const exposureMetrics: ExposureMetric[] = [];
  if (bondRequired && jobValueUsd && bondRoom > 0) {
    const estBond = jobValueUsd * ((req.performancePaymentBondPct.value ?? 100) / 100);
    const rawPct = Math.round((estBond / bondRoom) * 100);
    exposureMetrics.push({
      metric: "Bonding Cap",
      utilizationPct: Math.min(200, rawPct),
      rawUtilizationPct: rawPct,
      bidDisplay: formatUsd(estBond),
      limitDisplay: formatUsd(bondRoom),
      status: rawPct > 100 ? (isSub ? "warning" : "fail") : rawPct >= 80 ? "warning" : "pass",
    });
  }
  if (
    req.generalLiabilityMinUsd.status === "found" &&
    req.generalLiabilityMinUsd.value &&
    profile.generalLiabilityLimitUsd > 0
  ) {
    const rawPct = Math.round(
      (req.generalLiabilityMinUsd.value / profile.generalLiabilityLimitUsd) * 100
    );
    exposureMetrics.push({
      metric: "Gen. Liability",
      utilizationPct: Math.min(200, rawPct),
      rawUtilizationPct: rawPct,
      bidDisplay: formatUsd(req.generalLiabilityMinUsd.value),
      limitDisplay: formatUsd(profile.generalLiabilityLimitUsd),
      status: rawPct > 100 ? "warning" : "pass",
    });
  }
  if (
    req.umbrellaMinUsd.status === "found" &&
    req.umbrellaMinUsd.value &&
    profile.umbrellaLimitUsd > 0
  ) {
    const rawPct = Math.round(
      (req.umbrellaMinUsd.value / profile.umbrellaLimitUsd) * 100
    );
    exposureMetrics.push({
      metric: "Umbrella Policy",
      utilizationPct: Math.min(200, rawPct),
      rawUtilizationPct: rawPct,
      bidDisplay: formatUsd(req.umbrellaMinUsd.value),
      limitDisplay: formatUsd(profile.umbrellaLimitUsd),
      status: rawPct > 100 ? "warning" : "pass",
    });
  }
  if (
    req.liquidatedDamagesPerDayUsd.status === "found" &&
    req.liquidatedDamagesPerDayUsd.value !== null &&
    profile.maxComfortableLDPerDayUsd > 0
  ) {
    const rawPct = Math.round(
      (req.liquidatedDamagesPerDayUsd.value / profile.maxComfortableLDPerDayUsd) * 100
    );
    exposureMetrics.push({
      metric: "Late Fee / Day",
      utilizationPct: Math.min(200, rawPct),
      rawUtilizationPct: rawPct,
      bidDisplay: `${formatUsd(req.liquidatedDamagesPerDayUsd.value)}/day`,
      limitDisplay: `${formatUsd(profile.maxComfortableLDPerDayUsd)}/day`,
      status: rawPct > 100 ? "warning" : "pass",
    });
  }
  if (
    req.bidValidityDays.status === "found" &&
    req.bidValidityDays.value !== null &&
    profile.maxBidValidityDays > 0
  ) {
    const rawPct = Math.round(
      (req.bidValidityDays.value / profile.maxBidValidityDays) * 100
    );
    exposureMetrics.push({
      metric: "Bid Hold Days",
      utilizationPct: Math.min(200, rawPct),
      rawUtilizationPct: rawPct,
      bidDisplay: `${req.bidValidityDays.value}d`,
      limitDisplay: `${profile.maxBidValidityDays}d`,
      status: rawPct > 100 ? "warning" : "pass",
    });
  }

  let overallScore = clamp(
    (dimEligibility * wEligibility +
      dimTradeLoc * wTradeLoc +
      dimFinancial * wBonding +
      dimCommercial * wCommercial) /
      100
  );
  if (hardKnockoutCount > 0) {
    overallScore = Math.min(overallScore, Math.max(12, 48 - hardKnockoutCount * 10));
  }

  const roleSuffix = isSub
    ? " Evaluated with Subcontractor lens (prime-only bond & self-perform rules flagged as sub-tier flow-down checks)."
    : "";

  const checksTotal = rows.length;
  const checksStated = checksTotal - notFoundCount;
  let heldForMissing = false;

  let verdict: EvaluationResult["verdict"] = "GO";
  let verdictHeadline = "GO — Strong Fit for Your Company";
  let verdictSummary = `No hard knockouts found for ${cleanCompanyName}. Review the bid-day checklist, double-check highlighted commercial terms, and proceed to estimating.${roleSuffix}`;

  if (hardKnockoutCount > 0) {
    verdict = "NO_GO";
    verdictHeadline = `NO-GO — ${hardKnockoutCount} Hard Knockout${hardKnockoutCount > 1 ? "s" : ""} Found`;
    verdictSummary = `Do NOT spend 80 hours estimating this bid as ${cleanCompanyName}. You hit ${hardKnockoutCount} critical eligibility barrier${hardKnockoutCount > 1 ? "s" : ""} against your company profile.${roleSuffix}`;
  } else if (warningCount >= 2 || overallScore < 75) {
    verdict = "CONDITIONAL_GO";
    verdictHeadline = "CONDITIONAL GO — Price Risks & Send RFIs First";
    verdictSummary = `Nothing found rules you out, but ${warningCount} commercial gap${warningCount === 1 ? "" : "s"} (such as insurance limits, LDs, or 2026 rules) need broker quotes, contingencies, or pre-bid RFIs before you commit.${roleSuffix}`;
  } else if (checksStated < MIN_STATED_FOR_GO || !stateKnown || !sectorKnown) {
    verdict = "CONDITIONAL_GO";
    heldForMissing = true;
    verdictHeadline = "CONDITIONAL GO — Too Much Isn't Stated";
    verdictSummary = `Nothing found rules ${cleanCompanyName} out, but the bid only answers ${checksStated} of our ${checksTotal} checks. Ask the agency about the other ${notFoundCount} before you commit.${roleSuffix}`;
  }

  // Ensure positive & negative summaries always stay crisp and helpful
  if (pros.length === 0) {
    pros.push(`Complete ${bid.totalPages}-page bid document indexed with verifiable page citations.`);
  }
  if (cons.length === 0 && notFoundCount > 0) {
    cons.push(
      coverage.known && coverage.fullyRead
        ? `${notFoundCount} clause(s) are not stated anywhere in the bid (all ${coverage.totalPages} pages read).`
        : coverage.known
          ? `${notFoundCount} clause(s) were not found in the pages we could read — check the ${coverage.unreadableCount} unread page(s) by hand.`
          : `${notFoundCount} clause(s) were not found in the scanned pages — verify manually in the full PDF.`
    );
  }

  return {
    verdict,
    verdictHeadline,
    verdictSummary,
    overallScore,
    hardKnockoutCount,
    warningCount,
    passCount,
    notFoundCount,
    checksStated,
    checksTotal,
    heldForMissing,
    categoryScores: [
      { name: "Eligibility", score: dimEligibility, weightPct: wEligibility, fullMark: 100 },
      { name: "Trade & State", score: dimTradeLoc, weightPct: wTradeLoc, fullMark: 100 },
      { name: "Bonding & Size", score: dimFinancial, weightPct: wBonding, fullMark: 100 },
      { name: "Commercial Safety", score: dimCommercial, weightPct: wCommercial, fullMark: 100 },
    ],
    severityCounts: [
      { name: "Pass", count: passCount, fill: "#059669" },
      { name: "Warnings", count: warningCount, fill: "#D97706" },
      { name: "Knockouts", count: hardKnockoutCount, fill: "#DC2626" },
      { name: "Not Found", count: notFoundCount, fill: "#64748B" },
    ],
    exposureMetrics,
    comparisonRows: rows,
    pros: pros.slice(0, 5),
    cons: cons.slice(0, 5),
    brokerGapItems,
  };
}

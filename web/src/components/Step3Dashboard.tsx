"use client";

import React, { useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  Copy,
  FileDown,
  Loader2,
  Mail,
  Pencil,
  TriangleAlert,
} from "lucide-react";
import {
  BidReviewState,
  CheckStatus,
  CitationPreviewTarget,
  CompanyProfile,
  ComparisonRow,
  ExtractedBid,
  SignOffState,
} from "@/lib/types";
import { evaluateBidForCompany, MIN_STATED_FOR_GO } from "@/lib/scoring-engine";
import { getCoverage, pageList, alternativesText } from "@/lib/coverage";
import { formatUsd } from "@/lib/format";
import { makeReportPdf } from "@/lib/report/make-report";
import { gsap, SplitText, useGSAP, prefersReducedMotion } from "@/lib/motion";
import { CitationDrawer } from "./CitationDrawer";
import { WaitlistForm } from "./WaitlistForm";
import { StatusPill, STATUS_WORD } from "./demo/Status";
import ui from "./demo/ui.module.css";
import s from "./demo/dashboard.module.css";

interface Step3Props {
  profile: CompanyProfile;
  bid: ExtractedBid;
  reviewState?: BidReviewState;
  onChangeReviewState?: (next: BidReviewState) => void;
  onPickAnother?: () => void;
}

type TaskKey = "ask" | "broker" | "risks" | "pack";

const VERDICT_WORD = {
  GO: "GO",
  CONDITIONAL_GO: "CONDITIONAL",
  NO_GO: "NO-GO",
} as const;
const ORDER: Record<CheckStatus, number> = {
  fail: 0,
  warning: 1,
  not_found: 2,
  pass: 3,
};
const DECISIONS: { value: SignOffState; label: string }[] = [
  { value: "Price Into Bid", label: "Priced in" },
  { value: "Send to Broker", label: "Sent to broker" },
  { value: "Verified", label: "Checked, it's fine" },
  { value: "N/A", label: "Doesn't apply" },
];
const SEVERITY_ORDER = ["high", "medium", "low"];
const GO_LINE = 75;
const RISKS_SHOWN = 8;

// A requirement's value for short text: confirmed values as written, flagged values
// marked for checking, anything else as `missing`.
function factText(
  f: { status: string; display?: string | null; value?: unknown; page?: number | null },
  missing = "Not found"
): string {
  const shown = f.display || (f.value !== null && f.value !== undefined ? String(f.value) : "");
  if (f.status === "found" && shown) return shown;
  if (f.status === "needs_review" && shown) return `${shown} (check p. ${f.page ?? "?"})`;
  return missing;
}

function plural(n: number, word: string, many = `${word}s`) {
  return `${n} ${n === 1 ? word : many}`;
}

function severityLabel(sev: string) {
  return sev === "high"
    ? "High risk"
    : sev === "medium"
      ? "Medium risk"
      : "Low risk";
}

// " (page 3, 4)", or nothing when the bid never states the fact.
function pageNote(pages: number[]) {
  return pages.length ? ` (page ${pageList(pages)})` : "";
}

function buildDefaultReviewState(bid: ExtractedBid): BidReviewState {
  const selectedRfis: Record<string, boolean> = {};
  const rfiDrafts: Record<string, string> = {};
  bid.preBidRfis.forEach((r) => {
    selectedRfis[r.id] = true;
    rfiDrafts[r.id] = r.draftQuestion;
  });
  return {
    checkedItems: {},
    signOffs: {},
    selectedRfis,
    rfiDrafts,
    agencyEmail: "",
  };
}

export function Step3Dashboard({
  profile,
  bid,
  reviewState,
  onChangeReviewState,
  onPickAnother,
}: Step3Props) {
  const root = useRef<HTMLDivElement>(null);
  const whyRef = useRef<HTMLElement>(null);
  const workRef = useRef<HTMLElement>(null);
  const [task, setTask] = useState<TaskKey>("ask");
  const [citationTarget, setCitationTarget] =
    useState<CitationPreviewTarget | null>(null);
  const [localReview, setLocalReview] = useState<BidReviewState>(() =>
    buildDefaultReviewState(bid),
  );
  const [sent, setSent] = useState({ ask: false, broker: false });
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [editingRfiId, setEditingRfiId] = useState<string | null>(null);
  const [addendumEnabled, setAddendumEnabled] = useState(false);
  const [showAllRisks, setShowAllRisks] = useState(false);
  const [risksBidId, setRisksBidId] = useState(bid.id);

  // A different bid starts with the risk list collapsed again.
  if (risksBidId !== bid.id) {
    setRisksBidId(bid.id);
    setShowAllRisks(false);
  }

  const supportsAddendumDemo = bid.id === "springfield-or-complete-bid-book";

  // A made-up addendum for the Springfield, OR bid: shows how a late change moves the verdict.
  // It never carries a page number or a quote, because no real page says this.
  const effectiveBid = useMemo<ExtractedBid>(() => {
    if (!supportsAddendumDemo || !addendumEnabled) return bid;
    const madeUp = {
      status: "found" as const,
      page: null,
      section: null,
      quote: null,
      quoteMatch: null,
      verifiedInText: null,
      alternatives: null,
      condition: null,
    };
    return {
      ...bid,
      keyDates: {
        ...bid.keyDates,
        bidDueDate: { ...bid.keyDates.bidDueDate, ...madeUp, value: "April 18, 2023 (example)" },
      },
      structuredRequirements: {
        ...bid.structuredRequirements,
        liquidatedDamagesPerDayUsd: {
          ...bid.structuredRequirements.liquidatedDamagesPerDayUsd,
          ...madeUp,
          value: 2500,
          display: "$2,500/day (example)",
        },
        bidValidityDays: {
          ...bid.structuredRequirements.bidValidityDays,
          ...madeUp,
          value: 120,
          display: "120 days (example)",
        },
      },
    };
  }, [bid, supportsAddendumDemo, addendumEnabled]);

  const review = reviewState ?? localReview;
  const updateReview = (updater: (prev: BidReviewState) => BidReviewState) => {
    const next = updater(reviewState ?? localReview);
    if (onChangeReviewState) onChangeReviewState(next);
    else setLocalReview(next);
  };
  const { checkedItems, signOffs, selectedRfis, rfiDrafts, agencyEmail } =
    review;
  const { expectedPriceUsd, bidAs } = review;
  const asksPrice = !bid.estimatedValueUsd;
  const asksRole = profile.role === "Both";

  const coverage = getCoverage(bid);
  const insightsFailed = bid.extractionMeta.insightsFailedPages ?? [];
  const sortedRisks = [...bid.commercialRisks].sort(
    (a, b) =>
      SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity),
  );
  const baseEvaluation = useMemo(
    () => evaluateBidForCompany(profile, bid, { expectedPriceUsd, bidAs }),
    [profile, bid, expectedPriceUsd, bidAs],
  );
  const evaluation = useMemo(
    () => evaluateBidForCompany(profile, effectiveBid, { expectedPriceUsd, bidAs }),
    [profile, effectiveBid, expectedPriceUsd, bidAs],
  );
  const scoreDelta = evaluation.overallScore - baseEvaluation.overallScore;
  const reqs = effectiveBid.structuredRequirements;

  const rows = useMemo(
    () =>
      [...evaluation.comparisonRows].sort(
        (a, b) => ORDER[a.status] - ORDER[b.status],
      ),
    [evaluation.comparisonRows],
  );
  const knockouts = rows.filter((r) => r.status === "fail");
  const warnings = rows.filter((r) => r.status === "warning");
  const unknowns = rows.filter((r) => r.status === "not_found");
  const passes = rows.filter((r) => r.status === "pass");

  /* ---------------------------------------------------- bid-day progress */
  const activeRfis = bid.preBidRfis.filter((r) => selectedRfis[r.id] !== false);
  const gaps = evaluation.brokerGapItems;
  const risksDecided = bid.commercialRisks.filter(
    (r) => signOffs[r.id] && signOffs[r.id] !== "Pending",
  ).length;
  const packed = bid.complianceChecklist.filter(
    (c) => checkedItems[c.id],
  ).length;
  const required = bid.complianceChecklist.filter((c) => c.mandatory);
  const optional = bid.complianceChecklist.filter((c) => !c.mandatory);

  const allTasks: {
    key: TaskKey;
    title: string;
    sub: string;
    done: number;
    total: number;
  }[] = [
    {
      key: "ask",
      title: "Ask the agency",
      sub: sent.ask
        ? "Sent"
        : bid.preBidRfis.length
          ? `${plural(bid.preBidRfis.length, "question")} drafted`
          : "No questions needed",
      done: bid.preBidRfis.length === 0 || sent.ask ? 1 : 0,
      total: 1,
    },
    {
      key: "broker",
      title: "Get broker quotes",
      sub: sent.broker
        ? "Sent"
        : gaps.length
          ? plural(gaps.length, "coverage gap")
          : "Your coverage meets the bid",
      done: gaps.length === 0 || sent.broker ? 1 : 0,
      total: 1,
    },
    {
      key: "risks",
      title: "Price the risks",
      sub: `${risksDecided} of ${bid.commercialRisks.length} decided`,
      done: risksDecided,
      total: bid.commercialRisks.length,
    },
    {
      key: "pack",
      title: "Pack the envelope",
      sub: `${packed} of ${bid.complianceChecklist.length} ready`,
      done: packed,
      total: bid.complianceChecklist.length,
    },
  ];
  // Risky contract terms are only looked for in the example bids, so don't show an empty list as "none".
  const tasks = allTasks.filter((t) => t.key !== "risks" || !bid.isUpload);
  const allDone = tasks.reduce((a, t) => a + Math.min(t.done, t.total), 0);
  const allTotal = Math.max(
    1,
    tasks.reduce((a, t) => a + t.total, 0),
  );

  const verdictLine =
    evaluation.verdict === "NO_GO"
      ? `${profile.name} can't win this one. ${plural(knockouts.length, "requirement")} rule${knockouts.length === 1 ? "s" : ""} you out, so don't spend estimating time on it.`
      : evaluation.heldForMissing
        ? `Nothing found rules you out, but the bid leaves ${unknowns.length} of ${evaluation.checksTotal} checks unanswered. Settle those before you commit.`
      : evaluation.verdict === "CONDITIONAL_GO"
        ? `You can bid it, but ${plural(warnings.length, "term")} could cost you. Ask, quote and price them before bid day.`
        : "Nothing in the package rules you out. Take it to estimating.";

  /* ------------------------------------------------------------- motion */
  useGSAP(
    () => {
      if (prefersReducedMotion()) return;
      const q = gsap.utils.selector(root);
      const word = SplitText.create(q(`.${s.word}`), {
        type: "chars",
        mask: "chars",
      });
      const o = { v: 0 };
      const num = q(`.${s.scoreNum}`)[0] as HTMLElement;
      gsap
        .timeline({ defaults: { ease: "power3.out" } })
        .from(word.chars, {
          yPercent: 110,
          duration: 0.75,
          stagger: 0.05,
          ease: "power4.out",
        })
        .from(
          q(`.${s.ringFill}`),
          { strokeDashoffset: 2 * Math.PI * 52, duration: 1.1 },
          0.1,
        )
        .to(
          o,
          {
            v: evaluation.overallScore,
            duration: 1.1,
            onUpdate: () => (num.textContent = String(Math.round(o.v))),
            onComplete: () =>
              (num.textContent = String(evaluation.overallScore)),
          },
          0.1,
        )
        .from(
          q(`.${s.planChip}`),
          { y: 12, autoAlpha: 0, duration: 0.4, stagger: 0.06 },
          0.5,
        );
    },
    { scope: root },
  );

  /* ------------------------------------------------------------ helpers */
  const openCitation = (
    t: Omit<CitationPreviewTarget, "filename" | "totalPages">,
  ) =>
    setCitationTarget({
      ...t,
      filename: bid.filename,
      totalPages: bid.totalPages,
    });

  const openRow = (row: ComparisonRow) =>
    openCitation({
      title: row.label,
      statusLabel: STATUS_WORD[row.status],
      statusTone: row.status,
      page: row.page,
      section: row.section,
      quote: row.quote,
      summary: row.summary,
      plainEnglish: row.plainEnglish,
      verifiedInText: row.verifiedInText,
      quoteMatch: row.quoteMatch,
      alternatives: row.alternatives,
    });

  const scrollTo = (el: HTMLElement | null) =>
    el?.scrollIntoView({
      behavior: prefersReducedMotion() ? "auto" : "smooth",
      block: "start",
    });

  const goTask = (k: TaskKey) => {
    setTask(k);
    scrollTo(workRef.current);
  };

  const handleCopyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      // Clipboard can be blocked; the text is still on screen to copy by hand.
    }
  };

  const openMailAppWithRfis = () => {
    if (activeRfis.length === 0) return;
    const subject = `Pre-bid questions: ${bid.title}${bid.solicitationNumber ? ` (#${bid.solicitationNumber})` : ""}`;
    const lines = [
      `To: ${bid.ownerAgency}, procurement contact`,
      `Project: ${bid.title}`,
      bid.solicitationNumber
        ? `Solicitation #: ${bid.solicitationNumber}`
        : null,
      `From: ${profile.name}`,
      "",
      "Hello,",
      "",
      `We are reviewing the solicitation documents for ${bid.title} and would like to ask the following question${activeRfis.length > 1 ? "s" : ""} before the question deadline:`,
      "",
      ...activeRfis.flatMap((r, idx) => [
        `Question ${idx + 1}: ${r.subject}${pageNote(r.pages)}`,
        rfiDrafts[r.id] ?? r.draftQuestion,
        "",
      ]),
      "Please confirm the answers in writing by addendum.",
      "",
      "Thank you,",
      profile.name,
      "Estimating",
    ].filter((l): l is string => l !== null);
    window.location.assign(
      `mailto:${encodeURIComponent(agencyEmail.trim())}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(lines.join("\n"))}`,
    );
  };

  const buildBrokerPacketText = () => {
    const obligee =
      profile.role === "Subcontractor"
        ? `Bidding general contractor (owner: ${effectiveBid.ownerAgency})`
        : effectiveBid.ownerAgency;
    return [
      "PRE-BID BROKER / SURETY REQUEST",
      `Principal: ${profile.name} (${profile.role})`,
      profile.licenseClass ? `Licence: ${profile.licenseClass}` : null,
      `Obligee: ${obligee}`,
      `Project: ${effectiveBid.title}`,
      `Solicitation #: ${effectiveBid.solicitationNumber || "See bid documents"} | Location: ${effectiveBid.cityOrCounty ? `${effectiveBid.cityOrCounty}, ` : ""}${effectiveBid.state}`,
      `Bid due: ${effectiveBid.keyDates.bidDueDate.value || "See bid documents"}`,
      `Estimated value: ${effectiveBid.estimatedValueDisplay}`,
      "",
      "TERMS",
      `- Bid bond: ${factText(reqs.bidBondPct, "Not stated")} | Performance & payment bond: ${factText(reqs.performancePaymentBondPct, "Not stated")}`,
      `- Completion: ${effectiveBid.keyDates.completionDuration.value || "Not stated"} | Liquidated damages: ${factText(reqs.liquidatedDamagesPerDayUsd, "Not stated")}`,
      `- Retainage: ${factText(reqs.retainagePct, "Not stated")} | Bid hold: ${factText(reqs.bidValidityDays, "Not stated")}`,
      "",
      "GAPS TO QUOTE (with bid page references)",
      ...gaps.map((item, idx) => `${idx + 1}. ${item}`),
      "",
      "PLEASE SEND BEFORE BID DAY",
      "1. A premium quote for any project-specific limit increase or endorsement.",
      "2. Confirmation of additional insured (CG 20 10 / CG 20 37), primary and non-contributory, waiver of subrogation, and umbrella follow-form.",
      "3. A letter of availability or sample certificate, and whether the owner requires its own bond form.",
      "",
      `Thank you,`,
      `${profile.name}, Estimating`,
    ]
      .filter((l): l is string => l !== null)
      .join("\n");
  };

  const openMailAppForBroker = () => {
    if (gaps.length === 0) return;
    const subject = `Pre-bid broker review: ${effectiveBid.title} (due ${effectiveBid.keyDates.bidDueDate.value || "TBD"})`;
    window.location.assign(
      `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(buildBrokerPacketText())}`,
    );
  };

  const handleExportPdf = async () => {
    setExportError(null);
    setExportingPdf(true);
    try {
      const blob = await makeReportPdf({
        profile,
        bid,
        // Never the made-up addendum: the report is about the real bid.
        evaluation: baseEvaluation,
        selectedRfis,
        rfiDrafts,
        signOffs,
        checkedItems,
        generatedAt: new Date().toLocaleDateString("en-US", {
          dateStyle: "medium",
        }),
        portalUrl: `${window.location.origin}/demo`,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `BidGate-Report-${bid.filename.replace(/\.pdf$/i, "")}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error(err);
      setExportError("The report couldn't be made. Try again.");
    } finally {
      setExportingPdf(false);
    }
  };

  const R = 52;
  const C = 2 * Math.PI * R;
  const wage = bid.structuredRequirements.prevailingWageRequired;
  const value =
    effectiveBid.estimatedValueDisplay &&
    effectiveBid.estimatedValueDisplay !== "Not Stated in Document"
      ? effectiveBid.estimatedValueDisplay
      : "Not stated";

  return (
    <div ref={root} className={s.page} data-v={evaluation.verdict}>
      {exportError && (
        <p role="alert" className={ui.alert}>
          {exportError}
        </p>
      )}

      {/* ============================================================ answer */}
      <section className={s.verdict} aria-labelledby="verdict-word">
        <div className={s.verdictMain}>
          <div className={s.verdictText}>
            <p className={s.bidMeta}>
              <span>
                {[bid.ownerAgency, bid.state].filter(Boolean).join(", ")}
              </span>
              <span className={s.metaTag}>{bid.totalPages} pages</span>
              <span className={s.metaTag}>
                {bid.isUpload ? "Your upload" : "Real public bid"}
              </span>
            </p>
            <h1 className={s.bidTitle}>{bid.title}</h1>
            <p id="verdict-word" className={s.word}>
              {VERDICT_WORD[evaluation.verdict]}
            </p>
            <p className={s.verdictLine}>{verdictLine}</p>
            {bid.isUpload && (
              <p className={s.uploadNote}>
                Your file was checked for requirements and dates only. We didn&apos;t look for risky contract terms, so read
                those yourself.
              </p>
            )}

            <ul className={s.plan} aria-label="What's next">
              {knockouts.length > 0 && (
                <li>
                  <button
                    type="button"
                    className={s.planChip}
                    data-tone="fail"
                    onClick={() => scrollTo(whyRef.current)}
                  >
                    <strong>{knockouts.length}</strong>{" "}
                    {knockouts.length === 1 ? "knockout" : "knockouts"}
                  </button>
                </li>
              )}
              <li>
                <button
                  type="button"
                  className={s.planChip}
                  onClick={() => goTask("ask")}
                >
                  <strong>{bid.preBidRfis.length}</strong>{" "}
                  {bid.preBidRfis.length === 1 ? "question" : "questions"} to
                  ask
                </button>
              </li>
              {!bid.isUpload && (
                <li>
                  <button
                    type="button"
                    className={s.planChip}
                    onClick={() => goTask("risks")}
                  >
                    <strong>{bid.commercialRisks.length}</strong>{" "}
                    {bid.commercialRisks.length === 1 ? "risk" : "risks"} to price
                  </button>
                </li>
              )}
              <li>
                <button
                  type="button"
                  className={s.planChip}
                  onClick={() => goTask("pack")}
                >
                  <strong>{bid.complianceChecklist.length}</strong>{" "}
                  {bid.complianceChecklist.length === 1 ? "item" : "items"} for
                  the envelope
                </button>
              </li>
            </ul>
          </div>

          <div className={s.scoreBox}>
            <div className={s.ring}>
              <svg viewBox="0 0 120 120" aria-hidden="true">
                <circle cx="60" cy="60" r={R} className={s.ringBase} />
                <circle
                  cx="60"
                  cy="60"
                  r={R}
                  className={s.ringFill}
                  strokeDasharray={C}
                  strokeDashoffset={C * (1 - evaluation.overallScore / 100)}
                />
              </svg>
              <span className={s.scoreNum}>{evaluation.overallScore}</span>
            </div>
            <p className={s.scoreLabel}>
              Fit score out of 100
              <span className={s.scoreBasis}>
                Based on {evaluation.checksStated} of {evaluation.checksTotal} checks. The other{" "}
                {evaluation.notFoundCount} {evaluation.notFoundCount === 1 ? "is" : "are"} missing or unclear in the bid.
              </span>
              <span>
                {evaluation.hardKnockoutCount > 0
                  ? "Capped because of the knockouts"
                  : `GO needs ${GO_LINE}+, at most one risk, and ${MIN_STATED_FOR_GO} checks stated`}
              </span>
            </p>
            <div className={s.verdictActions}>
              <button
                type="button"
                className={ui.btnYellow}
                disabled={exportingPdf}
                onClick={handleExportPdf}
              >
                {exportingPdf ? (
                  <Loader2 className={s.spin} aria-hidden="true" />
                ) : (
                  <FileDown aria-hidden="true" width={18} />
                )}
                {exportingPdf ? "Making the report" : "Download report"}
              </button>
              {onPickAnother && (
                <button
                  type="button"
                  className={s.textBtn}
                  onClick={onPickAnother}
                >
                  Check another bid
                </button>
              )}
            </div>
          </div>
        </div>

        <dl className={s.facts}>
          <div>
            <dt>Bid due</dt>
            <dd>{effectiveBid.keyDates.bidDueDate.value || "Not found"}</dd>
          </div>
          <div>
            <dt>Estimated value</dt>
            <dd>{value}</dd>
          </div>
          <div>
            <dt>Bid bond</dt>
            <dd>{factText(reqs.bidBondPct)}</dd>
          </div>
          <div>
            <dt>Late fee</dt>
            <dd>{factText(reqs.liquidatedDamagesPerDayUsd)}</dd>
          </div>
          <div>
            <dt>Prevailing wage</dt>
            <dd>
              {wage.status === "found"
                ? wage.value
                  ? "Required"
                  : "No"
                : "Not found"}
            </dd>
          </div>
          <div>
            <dt>Quotes matching the page word for word</dt>
            <dd>
              {bid.extractionMeta.verifiedCitations} of{" "}
              {bid.extractionMeta.totalCitationsChecked}
            </dd>
          </div>
        </dl>
        {(coverage.known || insightsFailed.length > 0) && (
          <div className={s.coverage}>
            {coverage.known && (
              <p className={s.coverageLine}>
                <strong>Pages read:</strong> {coverage.pagesRead} of{" "}
                {coverage.totalPages}
              </p>
            )}
            {coverage.known && coverage.unreadableCount > 0 && (
              <p className={s.coverageWarn} role="note">
                <TriangleAlert aria-hidden="true" width={18} height={18} />
                <span>
                  {coverage.unreadableCount === 1
                    ? "1 page couldn't be read"
                    : `${coverage.unreadableCount} pages couldn't be read`}
                  {coverage.unreadable.length > 0 &&
                    ` (p. ${pageList(coverage.unreadable)})`}
                  . Anything on {coverage.unreadableCount === 1 ? "it is" : "them is"} not checked.
                </span>
              </p>
            )}
            {insightsFailed.length > 0 && (
              <p className={s.coverageWarn} role="note">
                <TriangleAlert aria-hidden="true" width={18} height={18} />
                <span>
                  Risks and questions couldn&apos;t be checked on p.{" "}
                  {pageList(insightsFailed)}. Read{" "}
                  {insightsFailed.length === 1 ? "that page" : "those pages"}{" "}
                  yourself.
                </span>
              </p>
            )}
          </div>
        )}
      </section>

      {/* ==================================================== your numbers */}
      {(asksPrice || asksRole) && (
        <section className={s.whatIf} aria-labelledby="yours-title">
          <div className={s.whatIfHead}>
            <div>
              <h2 id="yours-title" className={s.h3}>
                {asksPrice ? "What would you bid?" : "How are you bidding this one?"}
              </h2>
              <p className={ui.small}>
                {asksPrice
                  ? "This bid gives no job value. Enter your price and BidGate can check your bond limit and job size."
                  : "Some rules only apply to the prime contractor."}
              </p>
            </div>
            <div className={s.yours}>
              {asksRole && (
                <label className={ui.field}>
                  <span className={ui.label}>Bidding as</span>
                  <select
                    className={ui.select}
                    value={bidAs ?? "GC"}
                    onChange={(e) => {
                      const next = e.target.value === "Subcontractor" ? "Subcontractor" : "GC";
                      updateReview((prev) => ({ ...prev, bidAs: next }));
                    }}
                  >
                    <option value="GC">Prime contractor</option>
                    <option value="Subcontractor">Subcontractor</option>
                  </select>
                </label>
              )}
              {asksPrice && (
                <label className={ui.field}>
                  <span className={ui.label}>
                    Your price, whole dollars
                    {expectedPriceUsd ? <span className={ui.labelNote}>{formatUsd(expectedPriceUsd)}</span> : null}
                  </span>
                  <input
                    className={`${ui.input} ${ui.mono}`}
                    type="number"
                    inputMode="numeric"
                    min={0}
                    step={50000}
                    placeholder="3500000"
                    value={expectedPriceUsd ?? ""}
                    onChange={(e) => {
                      const n = Math.max(0, Math.round(Number(e.target.value) || 0));
                      updateReview((prev) => ({ ...prev, expectedPriceUsd: n || null }));
                    }}
                  />
                </label>
              )}
            </div>
          </div>
        </section>
      )}

      {/* ========================================================= what-if */}
      {supportsAddendumDemo && (
        <section className={s.whatIf} aria-labelledby="whatif-title">
          <div className={s.whatIfHead}>
            <div>
              <h2 id="whatif-title" className={s.h3}>
                <span className={s.madeUp}>Fictional example</span> What if the
                agency changed the terms?
              </h2>
              <p className={ui.small}>
                We made this addendum up. The real bid doesn&apos;t say it, so it
                has no page to show. It raises the late fee, sets a 120-day price
                hold and moves the due date, so you can watch the verdict
                recalculate. The downloaded report always uses the real bid.
              </p>
            </div>
            <label className={s.switch}>
              <input
                type="checkbox"
                role="switch"
                checked={addendumEnabled}
                onChange={() => setAddendumEnabled((x) => !x)}
              />
              <span className={s.switchTrack} aria-hidden="true" />
              <span>{addendumEnabled ? "Example on" : "Example off"}</span>
            </label>
          </div>
          {addendumEnabled && (
            <div className={s.diffs}>
              <Diff
                label={`Late fee${bid.structuredRequirements.liquidatedDamagesPerDayUsd.page ? `, page ${bid.structuredRequirements.liquidatedDamagesPerDayUsd.page}` : ""}`}
                from={
                  bid.structuredRequirements.liquidatedDamagesPerDayUsd
                    .display || "Not stated"
                }
                to="$2,500/day"
              />
              <Diff
                label="Price hold"
                from={
                  bid.structuredRequirements.bidValidityDays.display ||
                  "Not stated"
                }
                to="120 days"
              />
              <Diff
                label={`Bid due${bid.keyDates.bidDueDate.page ? `, page ${bid.keyDates.bidDueDate.page}` : ""}`}
                from={bid.keyDates.bidDueDate.value || "Not stated"}
                to="April 18, 2023"
              />
              <Diff
                label="Fit score"
                from={String(baseEvaluation.overallScore)}
                to={`${evaluation.overallScore} (${scoreDelta > 0 ? "+" : ""}${scoreDelta})`}
                hot
              />
            </div>
          )}
        </section>
      )}

      {/* ============================================================== why */}
      <section ref={whyRef} className={s.section} aria-labelledby="why-title">
        <div className={s.sectionHead}>
          <div>
            <h2 id="why-title" className={s.h2}>
              Why it&apos;s {VERDICT_WORD[evaluation.verdict]}
            </h2>
            <p className={ui.small}>
              {rows.length} requirements from the bid, checked against{" "}
              {profile.name.replace(/\.$/, "")}. Each one links to its page.
            </p>
          </div>
          <Tally
            fail={knockouts.length}
            warn={warnings.length}
            unknown={unknowns.length}
            pass={passes.length}
          />
        </div>

        <div className={s.list}>
          {[...knockouts, ...warnings].map((row) => (
            <ReqRow key={row.id} row={row} onOpen={() => openRow(row)} />
          ))}
          {knockouts.length + warnings.length === 0 && (
            <p className={s.allClear}>
              <Check aria-hidden="true" /> Nothing found that rules you out or
              needs pricing in.
            </p>
          )}
          {unknowns.length > 0 && (
            <details className={s.fold}>
              <summary>
                <StatusPill
                  status="not_found"
                  label={`${unknowns.length} not stated`}
                />
                <span>
                  The documents don&apos;t say. Check these yourself or ask the
                  agency.
                </span>
                <ChevronDown className={s.foldIcon} aria-hidden="true" />
              </summary>
              {unknowns.map((row) => (
                <ReqRow key={row.id} row={row} onOpen={() => openRow(row)} />
              ))}
            </details>
          )}
          {passes.length > 0 && (
            <details className={s.fold}>
              <summary>
                <StatusPill status="pass" label={`${passes.length} met`} />
                <span>Requirements {profile.name} already meets.</span>
                <ChevronDown className={s.foldIcon} aria-hidden="true" />
              </summary>
              {passes.map((row) => (
                <ReqRow key={row.id} row={row} onOpen={() => openRow(row)} />
              ))}
            </details>
          )}
        </div>
      </section>

      {/* ======================================================= workspace */}
      <section ref={workRef} className={s.section} aria-labelledby="work-title">
        <div className={s.sectionHead}>
          <div>
            <h2 id="work-title" className={s.h2}>
              {evaluation.verdict === "NO_GO"
                ? "If you still want to bid"
                : "Get ready for bid day"}
            </h2>
            <p className={ui.small}>
              {evaluation.verdict === "NO_GO"
                ? "Only worth it if you can clear the knockouts, for example by teaming with a licensed partner."
                : "Four jobs, in the order their deadlines usually fall. Your progress stays while you work."}
            </p>
          </div>
          <div className={s.overall}>
            <span className={s.overallNum}>
              {allDone} of {allTotal} done
            </span>
            <span className={s.overallTrack} aria-hidden="true">
              <span style={{ width: `${(allDone / allTotal) * 100}%` }} />
            </span>
          </div>
        </div>

        <div className={s.work}>
          <div
            role="tablist"
            aria-label="Bid-day jobs"
            aria-orientation="vertical"
            className={s.taskList}
          >
            {tasks.map((t, i) => {
              const complete = t.total > 0 && t.done >= t.total;
              return (
                <button
                  key={t.key}
                  id={`task-${t.key}`}
                  type="button"
                  role="tab"
                  aria-selected={task === t.key}
                  aria-controls={`taskpanel-${t.key}`}
                  className={s.task}
                  data-complete={complete || undefined}
                  onClick={() => setTask(t.key)}
                >
                  <span className={s.taskNum}>
                    {complete ? <Check aria-hidden="true" /> : i + 1}
                  </span>
                  <span className={s.taskText}>
                    <span className={s.taskTitle}>{t.title}</span>
                    <span className={s.taskSub}>{t.sub}</span>
                  </span>
                </button>
              );
            })}
          </div>

          <div
            id={`taskpanel-${task}`}
            role="tabpanel"
            aria-labelledby={`task-${task}`}
            className={s.panel}
            key={task}
          >
            {/* ------------------------------------------------ ask the agency */}
            {task === "ask" && (
              <>
                <PanelHead
                  title="Ask the agency before the question deadline"
                  text="On public work, if a problem in the documents is obvious and you don't ask, you can lose the right to charge for it later. These questions are drafted from what BidGate found. Untick any you don't need, edit the wording, then send them."
                />
                {bid.preBidRfis.length === 0 ? (
                  <p className={s.allClear}>
                    <Check aria-hidden="true" /> No questions needed for this
                    bid.
                  </p>
                ) : (
                  <>
                    <ul className={s.items}>
                      {bid.preBidRfis.map((rfi) => {
                        const on = selectedRfis[rfi.id] !== false;
                        const editing = editingRfiId === rfi.id;
                        const draft = rfiDrafts[rfi.id] ?? rfi.draftQuestion;
                        return (
                          <li
                            key={rfi.id}
                            className={s.item}
                            data-off={!on || undefined}
                          >
                            <div className={s.itemTop}>
                              <label className={s.tick}>
                                <input
                                  type="checkbox"
                                  checked={on}
                                  onChange={() =>
                                    updateReview((prev) => ({
                                      ...prev,
                                      selectedRfis: {
                                        ...prev.selectedRfis,
                                        [rfi.id]: !on,
                                      },
                                    }))
                                  }
                                />
                                <span className={s.box} aria-hidden="true" />
                                <span className={s.itemTitle}>
                                  {rfi.subject}
                                </span>
                              </label>
                              {rfi.pages.length > 0 ? (
                                <button
                                  type="button"
                                  className={ui.pageChip}
                                  onClick={() =>
                                    openCitation({
                                      title: rfi.subject,
                                      statusLabel: "Question to ask",
                                      statusTone: "warning",
                                      page: rfi.pages[0],
                                      section: `Pages ${rfi.pages.join(", ")}`,
                                      quote: rfi.quote,
                                      plainEnglish: `${rfi.issueFound}\n\nIf you don't ask: ${rfi.costOrRiskImpact}`,
                                      verifiedInText: rfi.verifiedInText,
                                      quoteMatch: rfi.quoteMatch,
                                    })
                                  }
                                >
                                  p. {rfi.pages.join(", ")}
                                </button>
                              ) : (
                                <span className={ui.small}>
                                  Not stated in the bid
                                </span>
                              )}
                            </div>
                            <p className={s.itemText}>{rfi.issueFound}</p>
                            {editing ? (
                              <label>
                                <span className={ui.srOnly}>
                                  Edit the question
                                </span>
                                <textarea
                                  className={ui.textarea}
                                  rows={4}
                                  value={draft}
                                  onChange={(e) =>
                                    updateReview((prev) => ({
                                      ...prev,
                                      rfiDrafts: {
                                        ...prev.rfiDrafts,
                                        [rfi.id]: e.target.value,
                                      },
                                    }))
                                  }
                                />
                              </label>
                            ) : (
                              <blockquote className={s.draft}>
                                {draft}
                              </blockquote>
                            )}
                            <div className={s.itemFoot}>
                              <span className={s.cost}>
                                <strong>If you don&apos;t ask:</strong>{" "}
                                {rfi.costOrRiskImpact}
                              </span>
                              <span className={s.btnRow}>
                                <button
                                  type="button"
                                  className={`${ui.btnLine} ${ui.sm}`}
                                  onClick={() =>
                                    setEditingRfiId(editing ? null : rfi.id)
                                  }
                                >
                                  {editing ? (
                                    <Check aria-hidden="true" width={15} />
                                  ) : (
                                    <Pencil aria-hidden="true" width={15} />
                                  )}
                                  {editing ? "Done" : "Edit"}
                                </button>
                                <button
                                  type="button"
                                  className={`${ui.btnLine} ${ui.sm}`}
                                  onClick={() =>
                                    handleCopyText(
                                      rfi.id,
                                      `Pre-bid question: ${rfi.subject}${pageNote(rfi.pages)}\n\n${draft}`,
                                    )
                                  }
                                >
                                  {copiedId === rfi.id ? (
                                    <Check aria-hidden="true" width={15} />
                                  ) : (
                                    <Copy aria-hidden="true" width={15} />
                                  )}
                                  {copiedId === rfi.id ? "Copied" : "Copy"}
                                </button>
                              </span>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                    <div className={s.sendBar}>
                      <label className={s.email}>
                        <span className={ui.label}>
                          Agency contact email (optional)
                        </span>
                        <input
                          type="email"
                          className={ui.input}
                          value={agencyEmail}
                          placeholder="procurement@agency.gov"
                          onChange={(e) =>
                            updateReview((prev) => ({
                              ...prev,
                              agencyEmail: e.target.value,
                            }))
                          }
                        />
                      </label>
                      <button
                        type="button"
                        className={ui.btn}
                        disabled={activeRfis.length === 0}
                        onClick={openMailAppWithRfis}
                      >
                        <Mail aria-hidden="true" width={18} />
                        Email {plural(activeRfis.length, "question")}
                      </button>
                      <DoneToggle
                        done={sent.ask}
                        label="I've sent them"
                        onChange={(v) => setSent((p) => ({ ...p, ask: v }))}
                      />
                    </div>
                  </>
                )}
              </>
            )}

            {/* ------------------------------------------------------- broker */}
            {task === "broker" && (
              <>
                <PanelHead
                  title="Get your broker to quote the gaps"
                  text="These are the places the bid asks for more bond or insurance than your profile shows. Send your broker the request now so the quote is in hand before you price the job. You're not buying anything yet."
                />
                {gaps.length === 0 ? (
                  <p className={s.allClear}>
                    <Check aria-hidden="true" /> Your bonding and insurance meet
                    what this bid asks for.
                  </p>
                ) : (
                  <>
                    <ol className={s.gapList}>
                      {gaps.map((g, i) => (
                        <li key={i}>{g}</li>
                      ))}
                    </ol>
                    <div className={s.sendBar}>
                      <button
                        type="button"
                        className={ui.btn}
                        onClick={openMailAppForBroker}
                      >
                        <Mail aria-hidden="true" width={18} />
                        Email your broker
                      </button>
                      <button
                        type="button"
                        className={ui.btnLine}
                        onClick={() =>
                          handleCopyText("broker", buildBrokerPacketText())
                        }
                      >
                        {copiedId === "broker" ? (
                          <Check aria-hidden="true" width={16} />
                        ) : (
                          <Copy aria-hidden="true" width={16} />
                        )}
                        {copiedId === "broker" ? "Copied" : "Copy the request"}
                      </button>
                      <DoneToggle
                        done={sent.broker}
                        label="I've sent it"
                        onChange={(v) => setSent((p) => ({ ...p, broker: v }))}
                      />
                    </div>
                  </>
                )}
              </>
            )}

            {/* -------------------------------------------------------- risks */}
            {task === "risks" && (
              <>
                <PanelHead
                  title="Decide how to handle each money risk"
                  text="Contract terms that can eat your margin, highest risk first. For each one, pick what you did about it."
                />
                {bid.regulatory2026Alerts.some((a) => a.applies) && (
                  <div className={s.rules}>
                    <span className={s.rulesLabel}>Rules that apply here</span>
                    {bid.regulatory2026Alerts
                      .filter((a) => a.applies)
                      .map((a, i) => (
                        <span key={i} className={s.rule} title={a.note}>
                          {a.rule}
                        </span>
                      ))}
                  </div>
                )}
                <ul id="risk-list" className={s.items}>
                  {sortedRisks
                    .slice(0, showAllRisks ? sortedRisks.length : RISKS_SHOWN)
                    .map((risk) => {
                      const decided =
                        signOffs[risk.id] && signOffs[risk.id] !== "Pending"
                          ? signOffs[risk.id]
                          : null;
                      return (
                        <li
                          key={risk.id}
                          className={s.item}
                          data-done={decided ? true : undefined}
                        >
                          <div className={s.itemTop}>
                            <span className={s.itemHead}>
                              <span className={s.sev} data-sev={risk.severity}>
                                {severityLabel(risk.severity)}
                              </span>
                              <span className={s.itemTitle}>{risk.title}</span>
                            </span>
                            <button
                              type="button"
                              className={ui.pageChip}
                              data-muted={!risk.page || undefined}
                              onClick={() =>
                                openCitation({
                                  title: risk.title,
                                  statusLabel: severityLabel(risk.severity),
                                  statusTone:
                                    risk.severity === "high"
                                      ? "fail"
                                      : "warning",
                                  page: risk.page,
                                  section: risk.section,
                                  quote: risk.quote,
                                  plainEnglish: `${risk.plainEnglish}\n\nWhat to do: ${risk.actionHint}`,
                                  verifiedInText: risk.verifiedInText,
                                  quoteMatch: risk.quoteMatch,
                                })
                              }
                            >
                              {risk.page ? `p. ${risk.page}` : "Details"}
                            </button>
                          </div>
                          <p className={s.itemText}>{risk.plainEnglish}</p>
                          <p className={s.todo}>
                            <strong>Suggested:</strong> {risk.actionHint}
                          </p>
                          <div
                            className={s.decide}
                            role="radiogroup"
                            aria-label={`What you did about ${risk.title}`}
                          >
                            {DECISIONS.map((d) => (
                              <button
                                key={d.value}
                                type="button"
                                role="radio"
                                aria-checked={decided === d.value}
                                className={s.decideBtn}
                                onClick={() =>
                                  updateReview((prev) => ({
                                    ...prev,
                                    signOffs: {
                                      ...prev.signOffs,
                                      [risk.id]:
                                        prev.signOffs[risk.id] === d.value
                                          ? "Pending"
                                          : d.value,
                                    },
                                  }))
                                }
                              >
                                {decided === d.value && (
                                  <Check aria-hidden="true" />
                                )}
                                {d.label}
                              </button>
                            ))}
                          </div>
                        </li>
                      );
                    })}
                </ul>
                {sortedRisks.length > RISKS_SHOWN && (
                  <div className={s.btnRow}>
                    <button
                      type="button"
                      className={`${ui.btnLine} ${ui.sm}`}
                      aria-expanded={showAllRisks}
                      aria-controls="risk-list"
                      onClick={() => setShowAllRisks((x) => !x)}
                    >
                      {showAllRisks
                        ? "Show fewer"
                        : `Show all ${sortedRisks.length}`}
                    </button>
                  </div>
                )}
              </>
            )}

            {/* --------------------------------------------------------- pack */}
            {task === "pack" && (
              <>
                <PanelHead
                  title="Pack the bid envelope"
                  text="Everything the agency asks you to hand in. Miss a required item and they can reject the bid whatever the price, so tick each one off as it's ready."
                />
                {[
                  {
                    label: "Required. Missing one can get the bid rejected",
                    list: required,
                  },
                  { label: "Also asked for", list: optional },
                ]
                  .filter((g) => g.list.length > 0)
                  .map((g) => (
                    <div key={g.label} className={s.packGroup}>
                      <h3 className={s.packLabel}>
                        {g.label}
                        <span>
                          {g.list.filter((c) => checkedItems[c.id]).length}/
                          {g.list.length}
                        </span>
                      </h3>
                      <ul className={s.items}>
                        {g.list.map((chk) => {
                          const done = Boolean(checkedItems[chk.id]);
                          return (
                            <li
                              key={chk.id}
                              className={`${s.item} ${s.packItem}`}
                              data-done={done || undefined}
                            >
                              <label className={s.tick}>
                                <input
                                  type="checkbox"
                                  checked={done}
                                  onChange={() =>
                                    updateReview((prev) => ({
                                      ...prev,
                                      checkedItems: {
                                        ...prev.checkedItems,
                                        [chk.id]: !prev.checkedItems[chk.id],
                                      },
                                    }))
                                  }
                                />
                                <span className={s.box} aria-hidden="true" />
                                <span>
                                  <span className={s.itemTitle}>
                                    {chk.item}
                                  </span>
                                  <span className={s.itemText}>
                                    {chk.plainEnglish}
                                  </span>
                                </span>
                              </label>
                              <button
                                type="button"
                                className={ui.pageChip}
                                data-muted={!chk.page || undefined}
                                onClick={() =>
                                  openCitation({
                                    title: chk.item,
                                    statusLabel: chk.mandatory
                                      ? "Required"
                                      : chk.category,
                                    statusTone: chk.mandatory
                                      ? "warning"
                                      : "info",
                                    page: chk.page,
                                    section: chk.section,
                                    quote: chk.quote,
                                    plainEnglish: chk.plainEnglish,
                                    verifiedInText: chk.verifiedInText,
                                    quoteMatch: chk.quoteMatch,
                                  })
                                }
                              >
                                {chk.page ? `p. ${chk.page}` : "Details"}
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  ))}
              </>
            )}
          </div>
        </div>
      </section>

      {/* ============================================================ score */}
      <section className={s.section} aria-labelledby="score-title">
        <div className={s.sectionHead}>
          <div>
            <h2 id="score-title" className={s.h2}>
              How the {evaluation.overallScore} was worked out
            </h2>
            <p className={ui.small}>
              Fixed rules decide the verdict. The AI only reads the documents;
              it never makes the call.
            </p>
          </div>
        </div>
        <div className={s.charts}>
          <div className={s.chart}>
            <h3 className={s.h3}>Score by area</h3>
            <p className={ui.small}>
              Each area scores 0 to 100. Your weights from step 1 turn them into
              the fit score.
            </p>
            <div className={s.bars} role="list">
              {evaluation.categoryScores.map((c) => {
                const pts = ((c.score * c.weightPct) / 100).toFixed(1);
                return (
                  <div
                    key={c.name}
                    className={s.barRow}
                    role="listitem"
                    tabIndex={0}
                  >
                    <div className={s.barLabel}>
                      <span>{c.name}</span>
                      <span className={s.barWeight}>
                        {c.weightPct}% of score
                      </span>
                    </div>
                    <div className={s.barTrack}>
                      <span
                        className={s.barFill}
                        style={{ width: `${Math.max(2, c.score)}%` }}
                      />
                      <span
                        className={s.refLine}
                        style={{ left: `${GO_LINE}%` }}
                        aria-hidden="true"
                      />
                      <span
                        className={s.barValue}
                        data-in={c.score >= 85 || undefined}
                        style={{ left: `${Math.max(2, c.score)}%` }}
                      >
                        {c.score}
                      </span>
                    </div>
                    <span className={s.tip} role="tooltip">
                      {c.score} × {c.weightPct}% = {pts} of {c.weightPct} points
                    </span>
                  </div>
                );
              })}
              <p className={s.legendLine}>
                <span aria-hidden="true" /> {GO_LINE}, the GO line
              </p>
            </div>
          </div>

          <div className={s.chart}>
            <h3 className={s.h3}>What the bid demands vs your limits</h3>
            <p className={ui.small}>
              The dashed line is your limit. A bar past it means the bid asks
              for more than you carry.
            </p>
            {evaluation.exposureMetrics.length > 0 ? (
              <div className={s.bars} role="list">
                {evaluation.exposureMetrics.map((m) => {
                  const fill = Math.min(
                    100,
                    Math.max(2, (m.rawUtilizationPct / 200) * 100),
                  );
                  return (
                    <div
                      key={m.metric}
                      className={s.barRow}
                      role="listitem"
                      tabIndex={0}
                    >
                      <div className={s.barLabel}>
                        <span>{m.metric}</span>
                        <StatusPill
                          status={m.status}
                          label={`${m.rawUtilizationPct}%`}
                        />
                      </div>
                      <div className={s.barTrack}>
                        <span
                          className={s.barFill}
                          data-s={m.status}
                          style={{ width: `${fill}%` }}
                        />
                        <span
                          className={s.refLine}
                          style={{ left: "50%" }}
                          aria-hidden="true"
                        />
                      </div>
                      <span className={s.tip} role="tooltip">
                        Bid: {m.bidDisplay}. Your limit: {m.limitDisplay}.
                      </span>
                      <span className={s.barCompare}>
                        Bid {m.bidDisplay} · you {m.limitDisplay}
                      </span>
                    </div>
                  );
                })}
                <p className={s.legendLine}>
                  <span aria-hidden="true" /> 100%, your limit
                </p>
              </div>
            ) : (
              <p className={s.allClear}>
                The bid doesn&apos;t state dollar amounts for bonds, insurance
                or late fees.
              </p>
            )}
          </div>
        </div>
      </section>

      {/* ========================================================= waitlist */}
      <section className={`${s.waitlist} no-print`} aria-labelledby="waitlist-title">
        <div>
          <h2 id="waitlist-title" className={s.h2}>
            Want this for your own bids?
          </h2>
          <p className={s.waitlistText}>
            Checking your own files is free for now, with a daily limit. Leave
            your email and we&apos;ll tell you when you can check more.
          </p>
        </div>
        <WaitlistForm source="demo" />
      </section>

      <CitationDrawer
        target={citationTarget}
        onClose={() => setCitationTarget(null)}
      />
    </div>
  );
}

/* ---------------------------------------------------------------- parts */

function ReqRow({ row, onOpen }: { row: ComparisonRow; onOpen: () => void }) {
  return (
    <div className={s.req} data-s={row.status}>
      <div className={s.reqStatus}>
        <StatusPill status={row.status} />
      </div>
      <div className={s.reqBody}>
        <h3 className={s.reqTitle}>{row.label}</h3>
        <dl className={s.reqVs}>
          <div>
            <dt>The bid asks for</dt>
            <dd>{row.bidRequirement}</dd>
          </div>
          <div>
            <dt>You have</dt>
            <dd>{row.companyValue}</dd>
          </div>
        </dl>
        {row.status !== "pass" && (
          <p className={s.reqHint}>{row.actionHint || row.plainEnglish}</p>
        )}
        {alternativesText(row.alternatives, formatUsd) && (
          <p className={s.reqHint}>
            {alternativesText(row.alternatives, formatUsd)}
          </p>
        )}
      </div>
      <button
        type="button"
        className={ui.pageChip}
        data-muted={!row.page || undefined}
        onClick={onOpen}
        aria-label={
          row.page
            ? `Open page ${row.page}: ${row.label}`
            : `Details: ${row.label}`
        }
      >
        {row.page ? `See page ${row.page}` : "Details"}
      </button>
    </div>
  );
}

function Tally({
  fail,
  warn,
  unknown,
  pass,
}: {
  fail: number;
  warn: number;
  unknown: number;
  pass: number;
}) {
  const parts: { k: CheckStatus; n: number; word: string }[] = [
    { k: "fail", n: fail, word: fail === 1 ? "knockout" : "knockouts" },
    { k: "warning", n: warn, word: "to price in" },
    { k: "not_found", n: unknown, word: "not stated" },
    { k: "pass", n: pass, word: "met" },
  ];
  return (
    <div className={s.tally}>
      <div className={s.stack} aria-hidden="true">
        {parts
          .filter((p) => p.n > 0)
          .map((p) => (
            <span
              key={p.k}
              data-s={p.k}
              style={{ flexGrow: p.n }}
              title={`${p.n} ${p.word}`}
            />
          ))}
      </div>
      <ul className={s.legend}>
        {parts
          .filter((p) => p.n > 0)
          .map((p) => (
            <li key={p.k}>
              <StatusPill status={p.k} label={`${p.n} ${p.word}`} />
            </li>
          ))}
      </ul>
    </div>
  );
}

function PanelHead({ title, text }: { title: string; text: string }) {
  return (
    <div className={s.panelHead}>
      <h3 className={s.h3}>{title}</h3>
      <p className={s.panelText}>{text}</p>
    </div>
  );
}

function DoneToggle({
  done,
  label,
  onChange,
}: {
  done: boolean;
  label: string;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className={s.doneToggle} data-on={done || undefined}>
      <input
        type="checkbox"
        checked={done}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className={s.box} aria-hidden="true" />
      {label}
    </label>
  );
}

function Diff({
  label,
  from,
  to,
  hot,
}: {
  label: string;
  from: string;
  to: string;
  hot?: boolean;
}) {
  return (
    <div className={s.diff} data-hot={hot || undefined}>
      <span>{label}</span>
      <s>{from}</s>
      <strong>{to}</strong>
    </div>
  );
}

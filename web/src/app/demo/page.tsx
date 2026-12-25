"use client";

import React, { useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Check } from "lucide-react";
import { Step1CompanyProfile } from "@/components/Step1CompanyProfile";
import { Step2BidSelector } from "@/components/Step2BidSelector";
import { Step3Dashboard } from "@/components/Step3Dashboard";
import { Mark } from "@/components/demo/Status";
import s from "@/components/demo/shell.module.css";
import ui from "@/components/demo/ui.module.css";
import { gsap, useGSAP, prefersReducedMotion } from "@/lib/motion";
import { BIDS, loadBid } from "@/lib/bid-assets";
import { checkFile, FileProblem, type Progress } from "@/lib/upload/check-file";
import type { UploadLimits } from "@/lib/upload/limits";
import { PRESET_COMPANIES } from "@/lib/presets";
import { BidReviewState, BidSummary, CompanyProfile, ExtractedBid } from "@/lib/types";

type Step = 1 | 2 | 3;

const STEPS: { num: Step; label: string }[] = [
  { num: 1, label: "Your company" },
  { num: 2, label: "Pick a bid" },
  { num: 3, label: "Verdict" },
];

function cloneProfile(p: CompanyProfile): CompanyProfile {
  return {
    ...p,
    sectors: [...p.sectors],
    licensedStates: [...p.licensedStates],
    certifications: [...p.certifications],
    scoringWeights: { ...p.scoringWeights },
  };
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export default function DemoWorkspacePage() {
  const [step, setStep] = useState<Step>(1);
  const [profile, setProfile] = useState<CompanyProfile>(() => cloneProfile(PRESET_COMPANIES[0]));
  const [selectedBid, setSelectedBid] = useState<ExtractedBid | null>(null);
  const [reviewByBidId, setReviewByBidId] = useState<Record<string, BidReviewState>>({});
  const [reading, setReading] = useState<BidSummary | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [upload, setUpload] = useState<(Progress & { name: string }) | null>(null);
  const [myBids, setMyBids] = useState<ExtractedBid[]>([]);
  const stopUpload = useRef<AbortController | null>(null);
  const busy = Boolean(reading || upload);

  const go = (next: Step) => {
    setStep(next);
    window.scrollTo({ top: 0 });
  };

  const handleAnalyzeBid = async (bidId: string) => {
    setErrorMsg(null);
    setReading(BIDS.find((b) => b.id === bidId) ?? null);
    window.scrollTo({ top: 0 });
    try {
      const [data] = await Promise.all([loadBid(bidId), wait(1500)]);
      setSelectedBid(data);
      go(3);
    } catch {
      setErrorMsg("This bid couldn't be loaded. Pick it again or choose another bid.");
    } finally {
      setReading(null);
    }
  };

  const handleUpload = async (file: File, limits: UploadLimits) => {
    const stop = new AbortController();
    stopUpload.current = stop;
    setErrorMsg(null);
    setUpload({ name: file.name, stage: "Opening your file", done: 0 });
    window.scrollTo({ top: 0 });
    try {
      const bid = await checkFile(file, limits, (p) => setUpload({ ...p, name: file.name }), stop.signal);
      setMyBids((prev) => [bid, ...prev.filter((b) => b.filename !== bid.filename)]);
      setSelectedBid(bid);
      go(3);
    } catch (err) {
      if (!stop.signal.aborted) {
        if (!(err instanceof FileProblem)) console.error(err);
        setErrorMsg(err instanceof FileProblem ? err.message : "This file couldn't be read on your device. Try a newer browser or another PDF.");
      }
    } finally {
      setUpload(null);
    }
  };

  return (
    <div className={s.shell}>
      <header className={`${s.bar} no-print`}>
        <div className={s.top}>
          <div className={s.topInner}>
            <Link href="/" className={s.brand}>
              <Mark className={s.mark} />
              <span>BidGate</span>
            </Link>
            <span className={s.demoTag}>Demo</span>
            <Link href="/" className={s.exit}>
              <ArrowLeft aria-hidden="true" />
              Back to site
            </Link>
          </div>
        </div>
        <div className={s.stripes} aria-hidden="true" />
        <nav aria-label="Progress" className={s.track}>
          <ol className={s.steps}>
            {STEPS.map((st) => {
              const clickable = !busy && (st.num <= 2 || Boolean(selectedBid));
              const done = step > st.num;
              return (
                <li key={st.num} className={s.stepItem} data-done={done || undefined}>
                  <button
                    type="button"
                    className={s.step}
                    disabled={!clickable}
                    aria-current={step === st.num ? "step" : undefined}
                    data-done={done || undefined}
                    onClick={() => clickable && go(st.num)}
                  >
                    <span className={s.stepNum}>{done ? <Check aria-hidden="true" /> : st.num}</span>
                    <span className={s.stepLabel}>{st.label}</span>
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>
      </header>

      <main className={s.main}>
        {errorMsg && (
          <p role="alert" className={ui.alert} style={{ marginBottom: 24 }}>
            {errorMsg}
          </p>
        )}

        {upload ? (
          <ReadingUpload {...upload} onStop={() => stopUpload.current?.abort()} />
        ) : reading ? (
          <Reading bid={reading} company={profile.name} />
        ) : (
          <>
            {step === 1 && (
              <Step1CompanyProfile profile={profile} onChange={setProfile} onContinue={() => go(2)} />
            )}
            {step === 2 && (
              <Step2BidSelector
                profile={profile}
                bids={BIDS}
                onBack={() => go(1)}
                onAnalyzeBid={handleAnalyzeBid}
                myBids={myBids}
                onUpload={handleUpload}
                onOpenUpload={(bid) => {
                  setSelectedBid(bid);
                  go(3);
                }}
              />
            )}
            {step === 3 && selectedBid && (
              <Step3Dashboard
                profile={profile}
                bid={selectedBid}
                reviewState={reviewByBidId[selectedBid.id]}
                onChangeReviewState={(next) => setReviewByBidId((prev) => ({ ...prev, [selectedBid.id]: next }))}
                onPickAnother={() => go(2)}
              />
            )}
          </>
        )}
      </main>
    </div>
  );
}

/* A visitor's own file takes a minute or more, so this shows real progress, not an animation. */
function ReadingUpload({ name, stage, done, pages, onStop }: Progress & { name: string; onStop: () => void }) {
  return (
    <section className={s.reading} aria-label="Checking your file">
      <div className={s.readingInner}>
        <p className={s.readingWho} style={{ overflowWrap: "anywhere" }}>
          {name}
        </p>
        <p className={s.readingNum}>{pages ?? "…"}</p>
        <p className={s.readingOf}>pages in your file</p>
        <div
          className={s.readingTrack}
          role="progressbar"
          aria-label="Progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(done * 100)}
        >
          <div className={s.readingFill} style={{ width: `${Math.round(done * 100)}%`, transition: "width .4s ease" }} />
        </div>
        <p className={s.readingStage}>{stage}</p>
        <p className={ui.small}>A big file can take a few minutes. Keep this tab open.</p>
        <button type="button" className={`${ui.btnLine} ${s.readingStop}`} onClick={onStop}>
          Stop
        </button>
      </div>
    </section>
  );
}

/* The moment between picking a bid and the verdict: count through the package. */
function Reading({ bid, company }: { bid: BidSummary; company: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState("Opening the bid package");

  useGSAP(
    () => {
      const q = gsap.utils.selector(ref);
      const num = q(`.${s.readingNum}`)[0] as HTMLElement;
      const fill = q(`.${s.readingFill}`)[0] as HTMLElement;
      if (prefersReducedMotion()) {
        num.textContent = String(bid.totalPages);
        fill.style.width = "100%";
        return;
      }
      const o = { n: 0 };
      gsap
        .timeline()
        .to(o, {
          n: bid.totalPages,
          duration: 1.15,
          ease: "power2.inOut",
          onUpdate: () => (num.textContent = String(Math.round(o.n))),
        })
        .to(fill, { width: "100%", duration: 1.15, ease: "power2.inOut" }, 0)
        .call(() => setStage("Loading every requirement and the page it came from"), [], 0.2)
        .call(() => setStage(`Checking them against ${company}`), [], 0.9);
    },
    { scope: ref },
  );

  return (
    <section className={s.reading} aria-live="polite" aria-label="Loading the bid analysis">
      <div ref={ref} className={s.readingInner}>
        <p className={s.readingWho}>
          {[bid.ownerAgency, bid.state].filter(Boolean).join(", ")}
        </p>
        <p className={s.readingNum}>0</p>
        <p className={s.readingOf}>pages in this bid package</p>
        <div className={s.readingTrack} aria-hidden="true">
          <div className={s.readingFill} />
        </div>
        <p className={s.readingStage}>{stage}</p>
      </div>
    </section>
  );
}

"use client";

import React, { useMemo, useState } from "react";
import { CheckCircle2, XCircle, Search, FileText } from "lucide-react";
import { ALL_SECTORS, BidSummary, CompanyProfile, ExtractedBid } from "@/lib/types";
import type { UploadLimits } from "@/lib/upload/limits";
import { getCoverage } from "@/lib/coverage";
import { PdfPreviewDialog } from "./PdfPreviewDialog";
import { UploadCard } from "./UploadCard";
import ui from "./demo/ui.module.css";
import s from "./demo/bids.module.css";

interface Step2Props {
  profile: CompanyProfile;
  bids: BidSummary[];
  onBack: () => void;
  onAnalyzeBid: (bidId: string) => void;
  myBids: ExtractedBid[];
  onUpload: (file: File, limits: UploadLimits) => void;
  onOpenUpload: (bid: ExtractedBid) => void;
}

export function Step2BidSelector({ profile, bids, onBack, onAnalyzeBid, myBids, onUpload, onOpenUpload }: Step2Props) {
  const [previewBid, setPreviewBid] = useState<BidSummary | null>(null);
  const [query, setQuery] = useState("");
  const [sector, setSector] = useState("all");
  const [licensedOnly, setLicensedOnly] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return bids.filter((bid) => {
      if (licensedOnly && !profile.licensedStates.includes(bid.state)) return false;
      if (sector !== "all" && bid.primarySector !== sector && !(bid.secondarySectors || []).includes(sector)) return false;
      if (q) {
        const hay = `${bid.title} ${bid.ownerAgency} ${bid.state} ${bid.cityOrCounty} ${bid.primarySector} ${(bid.secondarySectors || []).join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [bids, licensedOnly, profile.licensedStates, query, sector]);

  const filtersOn = Boolean(query) || sector !== "all" || licensedOnly;
  const pageRange = bids.length
    ? `${Math.min(...bids.map((b) => b.totalPages))} to ${Math.max(...bids.map((b) => b.totalPages))}`
    : null;

  return (
    <div className={s.page}>
      <header className={s.head}>
        <div>
          <h1 className={ui.title}>Pick a bid package</h1>
          <p className={ui.lead}>
            {bids.length > 0 ? `${bids.length} real public bids` : "Real public bids"}
            {pageRange ? `, ${pageRange} pages each` : ""}. Preview any of them, or bring your own, then check it against your company.
          </p>
        </div>
        <div className={s.who}>
          <span className={s.whoLabel}>Checking as</span>
          <strong>{profile.name}</strong>
          <span className={s.whoStates}>
            {profile.licensedStates.length ? profile.licensedStates.join(" · ") : "No states"}
          </span>
          <button type="button" className={`${ui.btnGhost} ${s.whoEdit}`} onClick={onBack}>
            Change
          </button>
        </div>
      </header>

      <UploadCard mine={myBids} onFile={onUpload} onOpen={onOpenUpload} />

      {bids.length > 0 && (
        <div className={s.filters} role="search">
          <label className={s.search}>
            <Search aria-hidden="true" />
            <span className={ui.srOnly}>Search bid packages</span>
            <input
              type="search"
              className={ui.input}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by project, agency or state"
            />
          </label>
          <label>
            <span className={ui.srOnly}>Trade</span>
            <select className={ui.select} value={sector} onChange={(e) => setSector(e.target.value)}>
              <option value="all">All trades</option>
              {ALL_SECTORS.map((x) => (
                <option key={x} value={x}>
                  {x}
                </option>
              ))}
            </select>
          </label>
          <label className={s.only}>
            <input type="checkbox" checked={licensedOnly} onChange={(e) => setLicensedOnly(e.target.checked)} />
            <span>Only states I&apos;m licensed in</span>
          </label>
          <span className={s.count} aria-live="polite">
            {filtered.length} of {bids.length}
          </span>
          {filtersOn && (
            <button
              type="button"
              className={`${ui.btnGhost} ${ui.sm}`}
              onClick={() => {
                setQuery("");
                setSector("all");
                setLicensedOnly(false);
              }}
            >
              Clear filters
            </button>
          )}
        </div>
      )}

      {filtered.length === 0 ? (
        <div className={s.empty}>
          <p>
            <strong>No bids match these filters.</strong>
          </p>
          <p className={ui.small}>
            {licensedOnly && profile.licensedStates.length > 0
              ? `None of the sample bids are in ${profile.licensedStates.join(", ")}. Turn off "Only states I'm licensed in" to see all ${bids.length}.`
              : `Clear the filters to see all ${bids.length} bids.`}
          </p>
        </div>
      ) : (
        <ul className={s.grid}>
          {filtered.map((bid) => {
            const licensed = profile.licensedStates.includes(bid.state);
            const value =
              bid.estimatedValueDisplay && bid.estimatedValueDisplay !== "Not Stated in Document"
                ? bid.estimatedValueDisplay
                : "Not stated";
            const coverage = getCoverage(bid);
            return (
              <li key={bid.id} className={s.card}>
                <div className={s.cover}>
                  <span className={s.sheet} aria-hidden="true" />
                  <span className={s.sheet} aria-hidden="true" />
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`/bids/${bid.id}-p1.webp`} alt="" loading="lazy" className={s.coverImg} />
                  <span className={s.pages}>
                    <strong>{bid.totalPages}</strong> pages
                  </span>
                </div>
                <div className={s.body}>
                  <span className={s.licence} data-ok={licensed || undefined}>
                    {licensed ? <CheckCircle2 aria-hidden="true" /> : <XCircle aria-hidden="true" />}
                    {licensed ? `You're licensed in ${bid.state}` : `Not licensed in ${bid.state}`}
                  </span>
                  <p className={s.agency}>
                    {bid.ownerAgency}
                    {bid.cityOrCounty ? `, ${bid.cityOrCounty}` : ""}
                  </p>
                  <h2 className={s.title}>{bid.title}</h2>
                  <p className={s.summary}>{bid.projectSummaryPlainEnglish}</p>
                  <dl className={s.facts}>
                    <div>
                      <dt>Trade</dt>
                      <dd>{bid.primarySector}</dd>
                    </div>
                    <div>
                      <dt>Estimated value</dt>
                      <dd>{value}</dd>
                    </div>
                    <div>
                      <dt>Was due</dt>
                      <dd>{bid.bidDueDate || "Not stated"}</dd>
                    </div>
                    {coverage.known && (
                      <div>
                        <dt>Pages read</dt>
                        <dd>
                          {coverage.fullyRead
                            ? `All ${coverage.totalPages} pages read`
                            : `${coverage.pagesRead} of ${coverage.totalPages} pages read`}
                        </dd>
                      </div>
                    )}
                  </dl>
                  <div className={s.actions}>
                    <button type="button" className={ui.btn} onClick={() => onAnalyzeBid(bid.id)}>
                      Check this bid
                    </button>
                    <button type="button" className={ui.btnLine} onClick={() => setPreviewBid(bid)}>
                      <FileText aria-hidden="true" width={18} height={18} />
                      Preview
                    </button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <PdfPreviewDialog
        open={Boolean(previewBid)}
        onClose={() => setPreviewBid(null)}
        title={previewBid?.title || ""}
        filename={previewBid?.filename || ""}
        totalPages={previewBid?.totalPages}
      />
    </div>
  );
}

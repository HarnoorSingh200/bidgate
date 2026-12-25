"use client";

import React, { useEffect, useRef, useState } from "react";
import { X, CheckCircle2, AlertTriangle, ExternalLink, Loader2, Highlighter, FileText, ScanText } from "lucide-react";
import ui from "./demo/ui.module.css";
import v from "./demo/viewer.module.css";
import { CitationPreviewTarget } from "@/lib/types";
import { alternativesText } from "@/lib/coverage";
import { formatUsd } from "@/lib/format";
import { loadHighlight, pdfUrl as pdfLink, type PageHighlight } from "@/lib/bid-assets";

interface CitationDrawerProps {
  target: CitationPreviewTarget | null;
  onClose: () => void;
}

export function CitationDrawer({ target, onClose }: CitationDrawerProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const firstBoxRef = useRef<HTMLDivElement>(null);

  const [viewMode, setViewMode] = useState<"highlight" | "pdf">("highlight");
  const [highlightError, setHighlightError] = useState<string | null>(null);
  const [highlightData, setHighlightData] = useState<PageHighlight | null>(null);
  const [shownTarget, setShownTarget] = useState(target);

  // A new citation resets the viewer during render, before the fetch effect runs.
  if (shownTarget !== target) {
    setShownTarget(target);
    setViewMode("highlight");
    setHighlightData(null);
    setHighlightError(null);
  }
  const loadingHighlight = Boolean(target) && !highlightData && !highlightError;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (target && !dialog.open) {
      dialog.showModal();
    } else if (!target && dialog.open) {
      dialog.close();
    }
  }, [target]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      dialog.returnValue = "";
      onClose();
    };
    dialog.addEventListener("close", handleClose);

    if (!("closedBy" in HTMLDialogElement.prototype)) {
      const isOutside = (e: PointerEvent) => {
        const r = dialog.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      let pressedOutside = false;
      const onDown = (e: PointerEvent) => {
        pressedOutside = isOutside(e);
      };
      const onUp = (e: PointerEvent) => {
        if (pressedOutside && isOutside(e)) dialog.close();
      };
      dialog.addEventListener("pointerdown", onDown);
      dialog.addEventListener("pointerup", onUp);
      return () => {
        dialog.removeEventListener("close", handleClose);
        dialog.removeEventListener("pointerdown", onDown);
        dialog.removeEventListener("pointerup", onUp);
      };
    }

    return () => {
      dialog.removeEventListener("close", handleClose);
    };
  }, [onClose]);

  useEffect(() => {
    if (!target) return;
    let cancelled = false;

    loadHighlight(target.filename, target.page ?? 1, target.quote ?? "")
      .then((data) => {
        if (!cancelled) {
          setHighlightData(data);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setHighlightError("This page didn't load.");
        }
      });

    return () => {
      cancelled = true;
    };
  }, [target]);

  // Jump to the first highlighted line. Only the page view scrolls: scrollIntoView would
  // also scroll the dialog and push its header out of sight.
  useEffect(() => {
    if (!highlightData || highlightData.boxes.length === 0 || viewMode !== "highlight") return;
    const timer = setTimeout(() => {
      const stage = stageRef.current;
      const box = firstBoxRef.current;
      const paper = box?.parentElement;
      if (!stage || !box || !paper) return;

      // Phones only (the CSS ignores --zoom from 768px): enlarge the page until the highlighted
      // lines fill the width, so the text is as big as it can be without cutting them off.
      const left = Math.min(...highlightData.boxes.map((b) => b.left));
      const right = Math.max(...highlightData.boxes.map((b) => b.left + b.width));
      paper.style.setProperty("--zoom", String(Math.min(1.6, Math.max(1, 0.94 / (right - left)))));

      const boxAt = box.getBoundingClientRect();
      const stageAt = stage.getBoundingClientRect();
      stage.scrollTo({
        top: stage.scrollTop + boxAt.top - stageAt.top - stage.clientHeight * 0.3,
        left: paper.offsetWidth > stage.clientWidth ? paper.offsetLeft - stage.offsetLeft + left * paper.offsetWidth - 8 : 0,
        behavior: "instant",
      });
    }, 180);
    return () => clearTimeout(timer);
  }, [highlightData, viewMode]);

  const pageNum = target?.page ?? 1;
  const pdfUrl = target ? pdfLink(target.filename, pageNum) : "";

  const matchState: "exact" | "close" | "none" | null =
    target?.quoteMatch ??
    (target?.verifiedInText === true ? "exact" : target?.verifiedInText === false ? "close" : null);
  const tone = target?.statusTone && target.statusTone !== "info" ? target.statusTone : undefined;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="citation-drawer-title"
      {...({ closedby: "any" } as Record<string, string>)}
      className={`${v.dialog} ${v.proof}`}
    >
      {target && (
        <>
          <div className={v.head}>
            <div className={v.headText}>
              <div className={v.tags}>
                <span className={v.tag} data-tone="proof">
                  Page {pageNum}
                  {target.totalPages ? ` of ${target.totalPages}` : ""}
                </span>
                {target.statusLabel && (
                  <span className={v.tag} data-tone={tone}>
                    {target.statusLabel}
                  </span>
                )}
                {matchState === "exact" && (
                  <span className={v.tag} data-tone="verified">
                    <CheckCircle2 aria-hidden="true" />
                    <span className={v.long}>Quote matches the page word for word</span>
                    <span className={v.short} aria-hidden="true">
                      Word for word
                    </span>
                  </span>
                )}
                {matchState === "close" && (
                  <span className={v.tag} data-tone="paraphrase">
                    <AlertTriangle aria-hidden="true" />
                    <span className={v.long}>Close match: wording on the page differs slightly</span>
                    <span className={v.short} aria-hidden="true">
                      Close match
                    </span>
                  </span>
                )}
                {matchState === "none" && (
                  <span className={v.tag} data-tone="paraphrase">
                    <AlertTriangle aria-hidden="true" />
                    <span className={v.long}>Quote not found on this page — check it</span>
                    <span className={v.short} aria-hidden="true">
                      Not on page, check
                    </span>
                  </span>
                )}
              </div>
              <h1 id="citation-drawer-title" className={v.title}>
                {target.title}
              </h1>
              <p className={`${v.sub} ${v.file}`}>
                {target.filename}
                {target.section ? `, ${target.section}` : ""}
              </p>
              {target.reviewReason && <p className={v.sub}>{target.reviewReason}</p>}
            </div>
            <div className={v.headActions}>
              <a href={pdfUrl} target="_blank" rel="noopener noreferrer" className={`${v.hbtn} ${v.open}`}>
                <span className={v.long}>Open page {pageNum}</span> <ExternalLink aria-hidden="true" />
              </a>
              <button
                type="button"
                onClick={() => dialogRef.current?.close()}
                aria-label="Close"
                autoFocus
                className={`${v.hbtn} ${v.close}`}
              >
                <X aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className={v.split}>
            <div className={v.side}>
              <section className={v.says}>
                <h2 className={v.sideTitle}>{target.summary ? "The job, in BidGate's words" : "What the bid says"}</h2>
                {target.summary ? (
                  <p className={v.plain}>{target.summary} This is an AI summary, not a quote from the bid.</p>
                ) : target.quote ? (
                  <blockquote className={v.quote}>&ldquo;{target.quote}&rdquo;</blockquote>
                ) : (
                  <div className={v.noQuote}>
                    <strong>Not found in the bid documents</strong>
                    BidGate doesn&apos;t guess at missing terms. Check the general conditions yourself, or ask the agency
                    before the question deadline.
                  </div>
                )}
              </section>
              <section className={v.means}>
                <h2 className={v.sideTitle}>What it means for you</h2>
                <p className={v.plain}>{target.plainEnglish}</p>
                {alternativesText(target.alternatives, formatUsd) && (
                  <p className={v.plain}>
                    {alternativesText(target.alternatives, formatUsd)}
                  </p>
                )}
              </section>
              {highlightData && (
                <p className={v.method}>
                  {highlightData.matchMethod === "vector_text" && (
                    <>
                      <Highlighter aria-hidden="true" />
                      Highlighted from the PDF&apos;s own text, {highlightData.boxes.length} line
                      {highlightData.boxes.length === 1 ? "" : "s"} on page {highlightData.page}.
                    </>
                  )}
                  {highlightData.matchMethod === "textract_bbox" && (
                    <>
                      <ScanText aria-hidden="true" />
                      Scanned page. Highlighted from text recognition, {highlightData.boxes.length} line
                      {highlightData.boxes.length === 1 ? "" : "s"} on page {highlightData.page}.
                    </>
                  )}
                  {highlightData.matchMethod === "none" && (
                    <>
                      <FileText aria-hidden="true" />
                      {target.quote
                        ? `Showing page ${highlightData.page}. The exact line couldn't be pinned, so read the page yourself.`
                        : `Showing page ${highlightData.page}. There is no line to highlight.`}
                    </>
                  )}
                </p>
              )}
            </div>

            <div className={v.stageWrap}>
              <div className={v.stageBar}>
                <div className={v.seg} role="group" aria-label="View">
                  <button type="button" aria-pressed={viewMode === "highlight"} onClick={() => setViewMode("highlight")}>
                    Highlighted page
                  </button>
                  <button type="button" aria-pressed={viewMode === "pdf"} onClick={() => setViewMode("pdf")}>
                    Full PDF
                  </button>
                </div>
                <span className={v.stageNote}>
                  p. {pageNum}
                  {target.totalPages ? ` / ${target.totalPages}` : ""}
                </span>
              </div>

              {viewMode === "highlight" ? (
                <div ref={stageRef} className={v.stage}>
                  {loadingHighlight && (
                    <div className={v.state}>
                      <Loader2 className={v.spin} aria-hidden="true" />
                      <p>
                        <strong>Finding the quote on page {pageNum}</strong>
                      </p>
                    </div>
                  )}
                  {!loadingHighlight && highlightError && (
                    <div className={v.state}>
                      <AlertTriangle aria-hidden="true" />
                      <p>{highlightError}</p>
                      <button type="button" className={ui.btn} onClick={() => setViewMode("pdf")}>
                        Open the full PDF instead
                      </button>
                    </div>
                  )}
                  {!loadingHighlight && highlightData && (
                    <div className={v.paper}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={highlightData.imageUrl}
                        width={highlightData.width}
                        height={highlightData.height}
                        alt={`Page ${highlightData.page} of ${target.filename}`} />
                      {highlightData.boxes.map((box, idx) => (
                        <div
                          key={`${idx}-${box.top}-${box.left}`}
                          ref={idx === 0 ? firstBoxRef : undefined}
                          aria-hidden="true"
                          className={v.box}
                          style={{
                            left: `${box.left * 100}%`,
                            top: `${box.top * 100}%`,
                            width: `${box.width * 100}%`,
                            height: `${box.height * 100}%`,
                          }}
                        />
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <iframe key={pdfUrl} src={pdfUrl} title={`PDF page ${pageNum}`} className={v.frame} />
              )}
            </div>
          </div>
        </>
      )}
    </dialog>
  );
}

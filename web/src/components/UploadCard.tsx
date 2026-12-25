"use client";

import React, { useEffect, useRef, useState } from "react";
import { FileUp } from "lucide-react";
import { DEFAULT_LIMITS, MAX_FILE_MB, type UploadLimits } from "@/lib/upload/limits";
import type { ExtractedBid } from "@/lib/types";
import ui from "./demo/ui.module.css";
import s from "./demo/bids.module.css";

interface UploadCardProps {
  /** Files already checked in this visit. */
  mine: ExtractedBid[];
  onFile: (file: File, limits: UploadLimits) => void;
  onOpen: (bid: ExtractedBid) => void;
}

/* Check your own bid: drop a PDF or pick one. Closed (and says so) when the server has uploads turned off. */
export function UploadCard({ mine, onFile, onOpen }: UploadCardProps) {
  const input = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<{ open: boolean; limits: UploadLimits } | null>(null);
  const [over, setOver] = useState(false);

  useEffect(() => {
    const stop = new AbortController();
    fetch("/api/uploads", { signal: stop.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then(setState)
      .catch((err: Error) => {
        if (err.name !== "AbortError") setState({ open: false, limits: DEFAULT_LIMITS });
      });
    return () => stop.abort();
  }, []);

  const open = state?.open ?? false;
  const limits = state?.limits ?? DEFAULT_LIMITS;
  const take = (files: FileList | null) => {
    const file = files?.[0];
    if (file && open) onFile(file, limits);
  };

  return (
    <section
      className={s.upload}
      aria-labelledby="upload-title"
      data-over={over || undefined}
      data-closed={(state && !open) || undefined}
      onDragOver={(e) => {
        e.preventDefault();
        if (open) setOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        take(e.dataTransfer.files);
      }}
    >
      <div className={s.uploadText}>
        <h2 id="upload-title" className={ui.h3}>
          Check your own bid
        </h2>
        {state && !open ? (
          <p>Uploads are closed right now. The example bids below still work.</p>
        ) : (
          <>
            <p>
              Drop the bid PDF here, up to {limits.maxPages} pages and {MAX_FILE_MB} MB. It has to be a US
              construction bid package. You get the verdict, the bid&apos;s requirements and the
              page behind each one. Risky contract terms aren&apos;t checked in your own files yet.
            </p>
            <p className={ui.small}>
              The PDF stays on your device. Its text, and pictures of scanned pages, go to our AWS account to be read. The
              result is deleted after about a day. Don&apos;t upload anything confidential.
              There are only a few free checks a day for everyone together.
            </p>
          </>
        )}
        {mine.length > 0 && (
          <ul className={s.mine}>
            {mine.map((b) => (
              <li key={b.id}>
                <button type="button" className={ui.btnGhost} onClick={() => onOpen(b)}>
                  Open {b.filename} again
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <input
        ref={input}
        type="file"
        accept="application/pdf,.pdf"
        className={ui.srOnly}
        tabIndex={-1}
        aria-label="Bid PDF"
        onChange={(e) => {
          take(e.target.files);
          e.target.value = "";
        }}
      />
      <button type="button" className={ui.btnYellow} disabled={!open} onClick={() => input.current?.click()}>
        <FileUp aria-hidden="true" width={20} height={20} />
        Choose a PDF
      </button>
    </section>
  );
}

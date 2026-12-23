"use client";

import React, { useEffect } from "react";
import { X, ExternalLink } from "lucide-react";
import v from "./demo/viewer.module.css";
import { pdfUrl as pdfLink } from "@/lib/bid-assets";

interface PdfPreviewDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  filename: string;
  initialPage?: number;
  totalPages?: number;
}

/* The whole bid package in the browser's own PDF viewer: scroll, search, zoom. */
export function PdfPreviewDialog({ open, onClose, title, filename, initialPage = 1, totalPages }: PdfPreviewDialogProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  const pdfUrl = pdfLink(filename, initialPage);

  return (
    <div
      className={v.overlay}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div role="dialog" aria-modal="true" aria-labelledby="pdf-preview-title" className={v.dialog}>
        <div className={v.head}>
          <div className={v.headText}>
            <h1 id="pdf-preview-title" className={v.title}>
              {title}
            </h1>
            <p className={v.sub}>
              {totalPages ? `${totalPages} pages · ` : ""}
              {filename}
            </p>
          </div>
          <div className={v.headActions}>
            <a href={pdfUrl} target="_blank" rel="noopener noreferrer" className={v.hbtn}>
              New tab <ExternalLink aria-hidden="true" />
            </a>
            <button type="button" className={`${v.hbtn} ${v.close}`} onClick={onClose} aria-label="Close preview" autoFocus>
              <X aria-hidden="true" />
            </button>
          </div>
        </div>
        <iframe src={pdfUrl} title={`PDF: ${title}`} className={v.frame} />
      </div>
    </div>
  );
}

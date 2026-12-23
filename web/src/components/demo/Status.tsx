import { CheckCircle2, AlertTriangle, XCircle, HelpCircle } from "lucide-react";
import type { CheckStatus } from "@/lib/types";
import ui from "./ui.module.css";

export const STATUS_WORD: Record<CheckStatus, string> = {
  pass: "Meets it",
  warning: "Price it in",
  fail: "Knockout",
  not_found: "Not found",
};

const ICON = { pass: CheckCircle2, warning: AlertTriangle, fail: XCircle, not_found: HelpCircle };

export function StatusPill({ status, label }: { status: CheckStatus; label?: string }) {
  const Icon = ICON[status];
  return (
    <span className={ui.status} data-s={status}>
      <Icon aria-hidden="true" />
      {label ?? STATUS_WORD[status]}
    </span>
  );
}

export function Mark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 40 24" aria-hidden="true" className={className}>
      <path d="M0 0h8l8 24H8z M16 0h8l8 24h-8z M32 0h8v24z" />
    </svg>
  );
}

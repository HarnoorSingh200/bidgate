"use client";

import { useEffect, useId, useRef, useState } from "react";
import { CheckCircle2 } from "lucide-react";
import ui from "./demo/ui.module.css";
import s from "./waitlist.module.css";

export function WaitlistForm({ source }: { source: "home" | "demo" }) {
  const id = useId();
  const [state, setState] = useState<"idle" | "sending" | "done">("idle");
  const [error, setError] = useState<string | null>(null);
  const doneRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (state === "done") doneRef.current?.focus({ preventScroll: true });
  }, [state]);

  const onSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (state === "sending") return;
    const data = Object.fromEntries(new FormData(e.currentTarget));
    setError(null);
    setState("sending");
    try {
      const res = await fetch("/api/waitlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...data, source }),
      });
      if (!res.ok) {
        const json = await res.json().catch(() => null);
        setError(json?.error || "Your email wasn't saved. Try again in a minute.");
        setState("idle");
        return;
      }
      setState("done");
    } catch {
      setError("Your email wasn't saved. Check your connection and try again.");
      setState("idle");
    }
  };

  if (state === "done") {
    return (
      <div ref={doneRef} tabIndex={-1} role="status" className={s.done}>
        <CheckCircle2 aria-hidden="true" />
        <div>
          <p className={ui.h3}>You&apos;re on the list.</p>
          <p className={s.note}>We&apos;ll email you when you can check your own bids.</p>
        </div>
      </div>
    );
  }

  return (
    <form className={s.form} onSubmit={onSubmit} noValidate>
      <div className={ui.field}>
        <label className={ui.label} htmlFor={`${id}-email`}>
          Work email
        </label>
        <input
          id={`${id}-email`}
          name="email"
          type="email"
          autoComplete="email"
          maxLength={254}
          required
          className={ui.input}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
        />
      </div>
      <div className={ui.field}>
        <label className={ui.label} htmlFor={`${id}-company`}>
          Company (optional)
        </label>
        <input
          id={`${id}-company`}
          name="company"
          type="text"
          autoComplete="organization"
          maxLength={120}
          className={ui.input}
        />
      </div>
      <div className={s.trap} aria-hidden="true">
        <label htmlFor={`${id}-website`}>Leave this empty</label>
        <input id={`${id}-website`} name="website" type="text" tabIndex={-1} autoComplete="off" />
      </div>
      {error && (
        <p id={`${id}-error`} role="alert" className={ui.alert}>
          {error}
        </p>
      )}
      <button type="submit" className={ui.btn} disabled={state === "sending"}>
        {state === "sending" ? "Joining" : "Join the waitlist"}
      </button>
      <p className={s.note}>We&apos;ll only email you about BidGate.</p>
    </form>
  );
}

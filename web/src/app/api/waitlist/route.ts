import { NextResponse } from "next/server";
import { callDatabase, visitorCode } from "@/lib/server-db";
import { saveSignup } from "@/lib/waitlist-store";

// Enough for a whole office behind one address, too few to fill the list with junk.
const SIGNUPS_PER_DAY = 10;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export async function POST(request: Request) {
  let body: Record<string, unknown> | null;
  try {
    body = await request.json();
  } catch {
    body = null;
  }
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Enter your email to join." }, { status: 400 });
  }

  // Hidden field that people never see. If it's filled in, it's a bot: say yes, save nothing.
  if (body.website) return NextResponse.json({ ok: true });

  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const company = typeof body.company === "string" ? body.company.trim().slice(0, 120) : "";
  if (email.length > 254 || !EMAIL_RE.test(email)) {
    return NextResponse.json({ error: "Check your email address. It should look like name@company.com." }, { status: 400 });
  }

  if (process.env.AMPLIFY_BACKEND_URL) {
    try {
      const ok = await callDatabase<boolean>("count_visit", {
        p_visitor: visitorCode(request.headers),
        p_kind: "waitlist",
        p_max: SIGNUPS_PER_DAY,
      });
      if (!ok) return NextResponse.json({ error: "Too many sign-ups from here today. Try again tomorrow." }, { status: 429 });
    } catch (err) {
      // Losing a real sign-up is worse than missing one count.
      console.error("Waitlist count failed:", err);
    }
  }

  try {
    await saveSignup({
      email,
      company: company || null,
      source: body.source === "demo" ? "demo" : "home",
      joinedAt: new Date().toISOString(),
    });
    // Same answer for a repeat email, so nobody can test who is on the list.
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("Waitlist save failed:", err);
    return NextResponse.json({ error: "Your email wasn't saved. Try again in a minute." }, { status: 500 });
  }
}

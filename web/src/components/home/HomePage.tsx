"use client";

import { useRef } from "react";
import Link from "next/link";
import { Draggable } from "gsap/Draggable";
import { InertiaPlugin } from "gsap/InertiaPlugin";
import { WaitlistForm } from "@/components/WaitlistForm";
import s from "./home.module.css";
import { gsap, ScrollTrigger, SplitText, useGSAP, useSmoothScroll, prefersReducedMotion } from "@/lib/motion";
import { TRAPS, STEPS, FAQ, STATS, type Box } from "@/lib/site-content";

gsap.registerPlugin(Draggable, InertiaPlugin);

/* Heap of real pages. Positions are fixed so server and client markup match. */
const HEAP = [
  { src: "springfield-or-complete-bid-book-p1", l: 44, t: 18, r: -14 },
  { src: "wa-omwbe-soos-creek-specs-p1", l: 70, t: 10, r: 9 },
  { src: "fmarion-sc-project-manual-2024-p1", l: 58, t: 44, r: -6 },
  { src: "springfield-or-complete-bid-book-p21", l: 82, t: 40, r: 16 },
  { src: "wa-omwbe-soos-creek-specs-p37", l: 50, t: 58, r: 12 },
  { src: "fmarion-sc-project-manual-2024-p22", l: 74, t: 62, r: -11 },
  { src: "springfield-or-complete-bid-book-p18", l: 38, t: 50, r: 7 },
  { src: "imperial-ca-6321-specs-bid-p2", l: 64, t: 24, r: -18 },
  { src: "wa-omwbe-soos-creek-specs-p14", l: 86, t: 14, r: -4 },
  { src: "imperial-ca-6321-specs-bid-p12", l: 56, t: 6, r: 5 },
];

const KEEPERS: { src: string; page: number; l: number; t: number; r: number; tag: string; why: string; boxes: Box[] }[] = [
  {
    src: "imperial-ca-6321-specs-bid-p1",
    page: 1,
    l: 61,
    t: 43,
    r: -5,
    tag: "Knockout · p. 1",
    why: "Civil & highway work. You do roofing.",
    boxes: [],
  },
  {
    src: "imperial-ca-6321-specs-bid-p10",
    page: 10,
    l: 82,
    t: 40,
    r: 4,
    tag: "Knockout · p. 10",
    why: "Needs a California Class A licence. You hold OR and WA.",
    boxes: [{ left: 0.085, top: 0.377, width: 0.628, height: 0.017 }],
  },
];

const TAPE = [
  "$3,900 a day late",
  "California Class A licence",
  "Bid bond 10%",
  "$3M umbrella",
  "Mandatory pre-bid meeting",
  "Prevailing wage, every trade",
  "Missing page = rejected bid",
  "75-day price hold",
];

function Mark() {
  return (
    <svg viewBox="0 0 40 24" aria-hidden="true" className={s.mark}>
      <path d="M0 0h8l8 24H8z M16 0h8l8 24h-8z M32 0h8v24z" />
    </svg>
  );
}

function Hl({ boxes }: { boxes: Box[] }) {
  return (
    <>
      {boxes.map((b, i) => (
        <span
          key={i}
          className={s.hl}
          style={{ left: `${b.left * 100}%`, top: `${b.top * 100}%`, width: `${b.width * 100}%`, height: `${b.height * 100}%` }}
        />
      ))}
    </>
  );
}

export function HomePage() {
  const root = useRef<HTMLDivElement>(null);
  useSmoothScroll();

  useGSAP(
    () => {
      const q = gsap.utils.selector(root);
      const reduce = prefersReducedMotion();
      const hero = q(`.${s.hero}`)[0] as HTMLElement;
      const heap = q(`.${s.heapPage}`);
      const keep = q(`.${s.keeper}`);
      const num = q(`.${s.bigNum}`)[0] as HTMLElement;

      const l2 = SplitText.create(q(`.${s.line2}`), { type: "chars,words", mask: "words" });

      const enableDrag = () =>
        Draggable.create([...heap, ...keep], {
          type: "x,y",
          bounds: hero,
          inertia: true,
          zIndexBoost: true,
          edgeResistance: 0.8,
          onPress() {
            gsap.to(this.target, { scale: 1.04, duration: 0.2 });
          },
          onRelease() {
            gsap.to(this.target, { scale: 1, duration: 0.3 });
          },
        });

      if (reduce) {
        gsap.set(heap, { autoAlpha: 0 });
        gsap.set(q(`.${s.tag}, .${s.hl}`), { autoAlpha: 1, scaleX: 1 });
        enableDrag();
        return;
      }

      const o = { n: 0 };
      const tl = gsap.timeline({ defaults: { ease: "power3.out" } });
      tl.from(q(`.${s.line1}`), { yPercent: 100, duration: 0.9, ease: "power4.out" })
        .from(
          [...heap, ...keep],
          {
            x: () => gsap.utils.random(-900, 900),
            y: () => gsap.utils.random(-700, -300),
            rotation: () => gsap.utils.random(-90, 90),
            autoAlpha: 0,
            duration: 1.1,
            stagger: { each: 0.07, from: "random" },
            ease: "power3.out",
          },
          0.1,
        )
        .to(o, { n: 170, duration: 1.4, ease: "power2.out", onUpdate: () => (num.textContent = String(Math.round(o.n))) }, 0.1)
        // clear the noise
        .to(
          heap,
          {
            y: () => gsap.utils.random(700, 1000),
            x: () => gsap.utils.random(-300, 300),
            rotation: () => gsap.utils.random(-120, 120),
            autoAlpha: 0,
            duration: 1,
            stagger: { each: 0.04, from: "random" },
            ease: "power2.in",
          },
          "+=0.5",
        )
        .from(l2.chars, { yPercent: 110, duration: 0.7, stagger: 0.025, ease: "power4.out" }, "-=0.55")
        .to(keep, { scale: 1.08, duration: 0.6, ease: "back.out(2)" }, "<")
        .fromTo(q(`.${s.hl}`), { scaleX: 0 }, { scaleX: 1, duration: 0.6, ease: "power2.inOut" }, "-=0.2")
        .from(q(`.${s.tag}`), { y: 16, autoAlpha: 0, duration: 0.5, stagger: 0.15 }, "<")
        .from(q(`.${s.heroFoot} > *`), { y: 24, autoAlpha: 0, duration: 0.7, stagger: 0.08 }, "-=0.3")
        .call(() => {
          gsap.set(heap, { display: "none" });
          enableDrag();
        });

      /* Caution tape: loops, and speeds up with scroll velocity. */
      const loops = q(`.${s.tapeTrack}`).map((t, i) =>
        gsap.to(t, { xPercent: i % 2 ? 0 : -50, startAt: { xPercent: i % 2 ? -50 : 0 }, duration: 26, ease: "none", repeat: -1 }),
      );
      ScrollTrigger.create({
        trigger: q(`.${s.tapes}`)[0],
        start: "top bottom",
        end: "bottom top",
        onUpdate: (self) => {
          const v = Math.min(Math.abs(self.getVelocity()) / 300, 6);
          loops.forEach((l) => gsap.to(l, { timeScale: 1 + v, duration: 0.2, overwrite: true }));
          gsap.delayedCall(0.25, () => loops.forEach((l) => gsap.to(l, { timeScale: 1, duration: 0.8, overwrite: true })));
        },
      });

      /* Stacking trap cards: earlier cards sink as the next one lands. */
      const cards = q(`.${s.card}`);
      cards.forEach((card, i) => {
        if (i === cards.length - 1) return;
        // Explicit start values: from CSS "none", GSAP would start the filter at brightness(0) and flash black.
        gsap.fromTo(
          card,
          { scale: 1, filter: "brightness(1)" },
          {
            scale: 0.92,
            filter: "brightness(0.9)",
            ease: "none",
            immediateRender: false,
            scrollTrigger: { trigger: cards[i + 1], start: "top bottom", end: "top 18%", scrub: true },
          },
        );
      });
      cards.forEach((card) =>
        gsap.fromTo(
          card.querySelectorAll(`.${s.cardHl}`),
          { scaleX: 0 },
          { scaleX: 1, stagger: 0.15, ease: "power2.inOut", scrollTrigger: { trigger: card, start: "top 70%", end: "top 30%", scrub: true } },
        ),
      );

      /* Steps slide in from the side, one per row. */
      q(`.${s.stepRow}`).forEach((row, i) =>
        gsap.from(row, {
          xPercent: i % 2 ? 12 : -12,
          autoAlpha: 0,
          duration: 1,
          ease: "power3.out",
          scrollTrigger: { trigger: row, start: "top 85%" },
        }),
      );

      /* Final headline grows with scroll. */
      gsap.fromTo(
        q(`.${s.finalTitle}`),
        { scale: 0.7, autoAlpha: 0.3 },
        { scale: 1, autoAlpha: 1, ease: "none", scrollTrigger: { trigger: q(`.${s.final}`)[0], start: "top bottom", end: "center center", scrub: true } },
      );
    },
    { scope: root },
  );

  return (
    <div ref={root} className={s.root}>
      <header className={s.nav}>
        <Link href="/" className={s.brand}>
          <Mark /> BidGate
        </Link>
        <nav aria-label="Primary" className={s.navLinks}>
          <a href="#traps">What it catches</a>
          <a href="#how">How it works</a>
          <a href="#faq">Questions</a>
          <a href="#waitlist">Waitlist</a>
        </nav>
        <Link href="/demo" className={s.navCta}>
          Try the demo
        </Link>
      </header>

      <main>
        <section className={s.hero} aria-label="Introduction">
          <h1 className={s.title}>
            <span className={s.lineMask}>
              <span className={s.line1}>
                <span className={s.bigNum}>170</span> pages.
              </span>
            </span>
            <span className={s.line2}>Two decide it.</span>
          </h1>

          <div className={s.heap} aria-hidden="true">
            {HEAP.map((p) => (
              <div
                key={p.src}
                className={s.heapPage}
                style={{ left: `${p.l}%`, top: `${p.t}%`, rotate: `${p.r}deg` }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/bids/${p.src}.webp`} alt="" draggable={false} />
              </div>
            ))}
          </div>
          <div className={s.keepers}>
          {KEEPERS.map((k) => (
            <figure key={k.src} className={s.keeper} style={{ left: `${k.l}%`, top: `${k.t}%`, rotate: `${k.r}deg` }}>
              <div className={s.keeperPaper}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/bids/${k.src}.webp`} alt={`Page ${k.page} of the County of Imperial bid`} draggable={false} />
                <Hl boxes={k.boxes} />
              </div>
              <figcaption className={s.tag}>
                <strong>{k.tag}</strong>
                {k.why}
              </figcaption>
            </figure>
          ))}
          </div>

          <div className={s.heroFoot}>
            <p className={s.heroWho}>
              Cascade Roofing vs. County of Imperial, Rio Vista St. improvements. Real bid, real verdict.
            </p>
            <p className={s.heroSub}>
              BidGate checks the bid package against your company and shows you the pages that
              decide whether you should bid at all.
            </p>
            <div className={s.ctas}>
              <Link href="/demo" className={s.btnDark}>
                Try the demo
              </Link>
              <a href="#waitlist" className={s.btnLine}>
                Join the waitlist
              </a>
            </div>
            <p className={s.dragHint}>Go on, drag the pages around.</p>
          </div>
        </section>

        <div className={s.tapes} aria-hidden="true">
          {[0, 1].map((i) => (
            <div key={i} className={s.tape} data-i={i}>
              <div className={s.tapeTrack}>
                {[...TAPE, ...TAPE].map((t, j) => (
                  <span key={j}>{t}</span>
                ))}
              </div>
            </div>
          ))}
        </div>

        <section className={s.intro}>
          <p className={s.introBig}>
            Contractors don&apos;t go broke losing bids. They go broke winning the wrong ones.
          </p>
          <p className={s.introSmall}>
            Here&apos;s what was hiding in the real packages we tested: {STATS.bids} bids, {STATS.pages.toLocaleString("en-US")}{" "}
            pages, {STATS.citations} of {STATS.citationsChecked} quotes match their page word for word. The rest are marked as close matches so you can check them.
          </p>
        </section>

        <section id="traps" className={s.cards}>
          {TRAPS.map((t, i) => {
            const b = t.boxes[0];
            const cy = t.boxes.reduce((a, x) => a + x.top + x.height / 2, 0) / t.boxes.length;
            return (
              <article key={t.id} className={s.card} style={{ top: `${72 + i * 16}px` }} data-i={i % 3}>
                <div className={s.cardText}>
                  <p className={s.cardSrc}>
                    {t.agency} · page {t.page} of {t.totalPages}
                  </p>
                  <h2 className={s.cardFigure}>{t.figure}</h2>
                  <h3>{t.name}</h3>
                  <p>{t.hit}</p>
                  <blockquote>&ldquo;{t.quote}&rdquo;</blockquote>
                </div>
                <div className={s.cardLens}>
                  <div
                    className={s.cardLensInner}
                    style={{ "--cx": Math.min(Math.max(b.left + b.width / 2, 0.35), 0.65), "--cy": cy } as React.CSSProperties}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={t.image} alt={`Page ${t.page}, ${t.agency}`} loading="lazy" />
                    {t.boxes.map((bx, j) => (
                      <span
                        key={j}
                        className={s.cardHl}
                        style={{
                          left: `${bx.left * 100}%`,
                          top: `${bx.top * 100}%`,
                          width: `${bx.width * 100}%`,
                          height: `${bx.height * 100}%`,
                        }}
                      />
                    ))}
                  </div>
                </div>
              </article>
            );
          })}
        </section>

        <section id="how" className={s.steps} aria-labelledby="steps-title">
          <h2 id="steps-title" className={s.sectionTitle}>
            How it works
          </h2>
          {STEPS.map((st, i) => (
            <div key={st.title} className={s.stepRow}>
              <span className={s.stepNum}>{i + 1}</span>
              <h3>{st.title}</h3>
              <p>{st.body}</p>
            </div>
          ))}
        </section>

        <section id="waitlist" className={s.waitlist} aria-labelledby="waitlist-title">
          <div>
            <h2 id="waitlist-title" className={s.sectionTitle}>
              Got more bids than the free limit?
            </h2>
            <p className={s.waitlistSub}>
              You can check your own PDF in the demo, but only a few a day for all visitors together. Leave your email and we&apos;ll tell you when you can check more.
            </p>
          </div>
          <div className={s.waitlistCard}>
            <WaitlistForm source="home" />
          </div>
        </section>

        <section id="faq" className={s.questions} aria-labelledby="faq-title">
          <h2 id="faq-title" className={s.sectionTitle}>
            Fair questions
          </h2>
          <div className={s.faq}>
            {FAQ.map((f) => (
              <details key={f.q}>
                <summary>{f.q}</summary>
                <p>{f.a}</p>
              </details>
            ))}
          </div>
        </section>

        <section className={s.final}>
          <h2 className={s.finalTitle}>Bid the ones you can win.</h2>
          <Link href="/demo" className={s.btnDark}>
            Try the demo
          </Link>
          <p>Use a real bid or bring your own. No sign-up.</p>
        </section>
      </main>

      <footer className={s.footer}>
        <span className={s.brand}>
          <Mark /> BidGate
        </span>
        <span>Go/no-go for US construction bids. Built on AWS.</span>
      </footer>
    </div>
  );
}

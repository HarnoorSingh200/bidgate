// The shareable BidGate bid report. Sizes are PDF points on a US Letter page.
// Styled like the app (design.md): asphalt and safety yellow, the verdict
// page's colours and status words, yellow page chips, full borders only.

import { Document, Page, Path, Polygon, Svg, Text, View } from "@react-pdf/renderer";
import type { Style } from "@react-pdf/types";
import type { ReportPayload } from "./make-report";
import { clean, fmtUsd } from "./text";

export interface ReportFonts {
  display: string;
  displayB: string;
  sans: string;
  sansB: string;
  mono: string;
}

const C = {
  yellow: "#ffd60a",
  yellowSoft: "#fff4b8",
  asphalt: "#17181a",
  paper: "#f6f5f0",
  white: "#ffffff",
  line: "#dcdad2",
  mute: "#5e6166",
  ink2: "#3f4246",
  go: "#1c9a5c",
  goSoft: "#e3f4ea",
  goInk: "#12663c",
  goLine: "#9fd3b5",
  warn: "#e08a00",
  warnSoft: "#fff1d6",
  warnInk: "#8a5300",
  fail: "#d93425",
  failSoft: "#fde6e3",
  failInk: "#8f1d12",
  unknownSoft: "#eeeeec",
  unknownInk: "#4a4d52",
  grey: "#b9bcc1",
  rule: "#3b3e43",
  track: "#ecebe5",
};

const PAGE_W = 612;
const SIDE = 39.6;
const FULL_W = 532.8;

// Same words as the web app (components/demo/Status.tsx).
const STATUS = {
  fail: { word: "Knockout", bg: C.fail, fg: C.white, icon: "cross" },
  warning: { word: "Price it in", bg: C.warnSoft, fg: C.warnInk, icon: "!" },
  not_found: { word: "Not found", bg: C.unknownSoft, fg: C.unknownInk, icon: "?" },
  pass: { word: "Meets it", bg: C.goSoft, fg: C.goInk, icon: "check" },
} as const;

// Same wording as the risk decision chips on the verdict page.
const SIGN_OFF_WORD: Record<string, string> = {
  Pending: "Not decided yet",
  "Price Into Bid": "Priced in",
  "Send to Broker": "Sent to broker",
  Verified: "Checked, it's fine",
  "N/A": "Doesn't apply",
};

// wordSize: 52, or smaller so the word fits the band in Unbounded Black.
const VERDICT = {
  GO: { bg: C.go, fg: C.white, sub: "#dff3e8", word: "GO", wordSize: 52 },
  NO_GO: { bg: C.fail, fg: C.white, sub: "#fde6e3", word: "NO-GO", wordSize: 52 },
  CONDITIONAL_GO: { bg: C.yellow, fg: C.asphalt, sub: C.ink2, word: "CONDITIONAL", wordSize: 41 },
};

const SEVERITY = {
  high: { word: "High", bg: C.fail, fg: C.white },
  medium: { word: "Medium", bg: C.warnSoft, fg: C.warnInk },
  low: { word: "Low", bg: C.unknownSoft, fg: C.unknownInk },
};

function makeStyles(F: ReportFonts) {
  const st = (fontFamily: string, fontSize: number, leading: number, color: string): Style => ({
    fontFamily,
    fontSize,
    lineHeight: leading / fontSize,
    color,
  });
  return {
    h2: st(F.displayB, 12, 15.5, C.asphalt),
    h2Sub: st(F.sans, 8, 10.5, C.mute),
    body: st(F.sans, 8.5, 11.5, C.ink2),
    bodySm: st(F.sans, 7.6, 10, C.ink2),
    label: st(F.sans, 7, 9, C.mute),
    value: st(F.sansB, 8.5, 10.5, C.asphalt),
    strong: st(F.sansB, 8.2, 10.5, C.asphalt),
    tblHdr: st(F.sansB, 7.4, 9.5, C.white),
    quote: st(F.sans, 7.3, 9.6, C.ink2),
    st,
  };
}
type Styles = ReturnType<typeof makeStyles>;

/* ------------------------------------------------------------ small parts */

// Drawn, because the fonts have no check or cross glyph.
function Icon({ name, color }: { name: "check" | "cross"; color: string }) {
  return (
    <Svg width={7} height={7} viewBox="0 0 10 10">
      <Path
        d={name === "check" ? "M1 5.5 L4 8.5 L9 1.5" : "M1.5 1.5 L8.5 8.5 M8.5 1.5 L1.5 8.5"}
        stroke={color}
        strokeWidth={2.2}
        fill="none"
      />
    </Svg>
  );
}

function PageChip({ page, F }: { page: number | null | undefined; F: ReportFonts }) {
  if (!page) return <Text style={{ color: C.mute }}>-</Text>;
  return (
    <Text style={{ fontFamily: F.mono, backgroundColor: C.yellow, color: C.asphalt }}>
      {`\u00a0p.${clean(page)}\u00a0`}
    </Text>
  );
}

/** A full-border panel (never a one-sided accent). */
function boxStyle(bg: string, border: string): Style {
  return {
    width: FULL_W,
    backgroundColor: bg,
    borderWidth: 1,
    borderColor: border,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingTop: 5,
    paddingBottom: 6,
  };
}

function Heading({ title, sub, s }: { title: string; sub: string; s: Styles }) {
  return (
    <View style={{ width: FULL_W, marginBottom: 6 }}>
      <Text style={[s.h2, { paddingTop: 1, paddingBottom: 2 }]}>{clean(title)}</Text>
      <Text style={[s.h2Sub, { paddingTop: 1, paddingBottom: 5 }]}>{clean(sub)}</Text>
      <View style={{ height: 2, marginVertical: -1, backgroundColor: C.asphalt }} />
    </View>
  );
}

/** Starts a new page first if less than `room` points are left on this one. */
function Room({ room, gap }: { room: number; gap: number }) {
  return (
    <>
      <View style={{ height: gap }} />
      <View minPresenceAhead={room} />
    </>
  );
}

/* ----------------------------------------------------------------- tables */

type Cell = { content: React.ReactNode; style?: Style };

function TableRow({
  cells,
  widths,
  header,
  last,
}: {
  cells: Cell[];
  widths: number[];
  header?: boolean;
  last?: boolean;
}) {
  return (
    <View
      wrap={false}
      fixed={header}
      style={{
        flexDirection: "row",
        width: widths.reduce((a, b) => a + b, 0),
        borderColor: C.line,
        borderLeftWidth: 1,
        borderRightWidth: 1,
        borderTopWidth: header ? 1 : 0,
        borderBottomWidth: header ? 0 : last ? 1 : 0.5,
        backgroundColor: header ? C.asphalt : undefined,
      }}
    >
      {cells.map((cell, i) => (
        <View
          key={i}
          style={[
            {
              // The row's 1pt side borders come out of the outer columns.
              width: widths[i] - (i === 0 ? 1 : 0) - (i === cells.length - 1 ? 1 : 0),
              // Borders take layout space, so padding gives that much back.
              paddingTop: header ? 3.5 : 4.5,
              paddingBottom: header ? 4.5 : last ? 3.5 : 4,
              paddingHorizontal: 5,
            },
            cell.style ?? {},
          ]}
        >
          {cell.content}
        </View>
      ))}
    </View>
  );
}

/** A table whose header row repeats on every page it runs onto. */
function Table({
  head,
  rows,
  widths,
  s,
}: {
  head: string[];
  rows: Cell[][];
  widths: number[];
  s: Styles;
}) {
  return (
    <View>
      <TableRow
        header
        widths={widths}
        cells={head.map((h) => ({ content: <Text style={s.tblHdr}>{h}</Text> }))}
      />
      {rows.map((cells, i) => (
        <TableRow key={i} cells={cells} widths={widths} last={i === rows.length - 1} />
      ))}
    </View>
  );
}

/* ------------------------------------------------------------ page chrome */

function Chrome({ portalUrl, s, F }: { portalUrl: string; s: Styles; F: ReportFonts }) {
  const stripes: string[] = [];
  const h = 5.76;
  for (let x = -h; x < PAGE_W + h; x += 16) {
    stripes.push(`${x},${h} ${x + 8},${h} ${x + 8 + h},0 ${x + h},0`);
  }
  return (
    <>
      <View fixed style={{ position: "absolute", top: 0, left: 0, width: PAGE_W, height: 24.48, backgroundColor: C.asphalt }} />
      {/* The three-bar BidGate mark (same shape as the app's Mark component). */}
      <View fixed style={{ position: "absolute", top: 7.2, left: SIDE }}>
        <Svg width={18} height={10.8} viewBox="0 0 40 24">
          <Polygon points="0,0 8,0 16,24 8,24" fill={C.yellow} />
          <Polygon points="16,0 24,0 32,24 24,24" fill={C.yellow} />
          <Polygon points="32,0 40,0 40,24 32,24" fill={C.yellow} />
        </Svg>
      </View>
      <Text fixed style={{ position: "absolute", top: 8.2, left: SIDE + 21.6, fontFamily: F.displayB, fontSize: 9, color: C.white }}>
        BidGate
      </Text>
      <Text fixed style={{ position: "absolute", top: 9.2, right: SIDE, fontFamily: F.sans, fontSize: 8, color: C.grey }}>
        Bid report
      </Text>
      <View fixed style={{ position: "absolute", top: 24.48, left: 0 }}>
        <Svg width={PAGE_W} height={h} viewBox={`0 0 ${PAGE_W} ${h}`}>
          <Path d={`M0 0 H${PAGE_W} V${h} H0 Z`} fill={C.yellow} />
          {stripes.map((points) => (
            <Polygon key={points} points={points} fill={C.asphalt} />
          ))}
        </Svg>
      </View>

      <View fixed style={{ position: "absolute", top: 754.2, left: SIDE, width: FULL_W, height: 0.8, backgroundColor: C.line }} />
      <Text fixed style={{ position: "absolute", top: 758.9, left: SIDE, fontFamily: F.sansB, fontSize: 7.5, color: C.asphalt }}>
        BidGate
      </Text>
      <Text fixed style={{ position: "absolute", top: 758.9, left: SIDE + 33.1, fontFamily: F.sans, fontSize: 7.5, color: C.mute }}>
        {`Check the cited pages before you bid.  ${clean(portalUrl)}`}
      </Text>
      <Text
        fixed
        style={[s.label, { position: "absolute", top: 758.9, left: SIDE, width: FULL_W, textAlign: "right", fontSize: 7.5, lineHeight: 1.2 }]}
        render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`}
      />
    </>
  );
}

/* --------------------------------------------------------------- document */

export function ReportDocument({ payload, fonts: F }: { payload: ReportPayload; fonts: ReportFonts }) {
  const { profile, bid, evaluation: ev } = payload;
  const selectedRfis = payload.selectedRfis ?? {};
  const rfiDrafts = payload.rfiDrafts ?? {};
  const signOffs: Record<string, string> = payload.signOffs ?? {};
  const checkedItems = payload.checkedItems ?? {};
  const portalUrl = payload.portalUrl || "http://localhost:3000/demo";
  const generatedAt = payload.generatedAt || "";

  const s = makeStyles(F);
  const bold = { fontFamily: F.sansB };
  const mute = { color: C.mute };

  const v = VERDICT[ev.verdict] ?? VERDICT.CONDITIONAL_GO;
  const bandText = (family: string, size: number, leading: number, color: string = v.fg) =>
    s.st(family, size, leading, color);

  /* key facts */
  const sr = bid.structuredRequirements;
  const wage = sr?.prevailingWageRequired;
  const facts: [string, unknown][] = [
    ["Bid due", bid.keyDates?.bidDueDate?.value || "Not found"],
    ["Estimated value", bid.estimatedValueDisplay || "Not stated"],
    ["Solicitation", bid.solicitationNumber || "Not stated"],
    ["Bid bond", sr?.bidBondPct?.display || "Not found"],
    ["Late fee", sr?.liquidatedDamagesPerDayUsd?.display || "Not found"],
    [
      "Prevailing wage",
      wage?.status === "found" && wage.value ? "Required" : wage?.status === "found" ? "No" : "Not found",
    ],
  ];

  /* company */
  const profileLines: [string, string][] = [
    ["Trades:", clean((profile.sectors ?? []).join(", "))],
    ["Licensed in:", clean((profile.licensedStates ?? []).join(", "))],
    [
      "Bonding:",
      `${fmtUsd(profile.singleJobBondLimitUsd)} single job, ${fmtUsd(profile.aggregateBondLimitUsd)} all jobs (${fmtUsd(profile.currentBondedWorkUsd ?? 0)} in use)`,
    ],
    [
      "Insurance:",
      `General liability ${fmtUsd(profile.generalLiabilityLimitUsd)}, umbrella ${fmtUsd(profile.umbrellaLimitUsd)}`,
    ],
    ["Prevailing wage:", profile.handlesPrevailingWage ? "Yes" : "No"],
    ["Project labor agreement:", profile.willingToSignPLA ? "Yes" : "No"],
    ["Highest late fee you'll accept:", `${fmtUsd(profile.maxComfortableLDPerDayUsd)}/day`],
  ];
  const pros = ev.pros ?? [];
  const cons = ev.cons ?? [];
  const brokerGaps = ev.brokerGapItems ?? [];
  const barW = 73.44;

  /* requirements */
  const comparison = ev.comparisonRows ?? [];
  const count = (k: string) => comparison.filter((r) => r.status === k).length;
  const summary = [
    count("fail") && `${count("fail")} knockout${count("fail") === 1 ? "" : "s"}`,
    count("warning") && `${count("warning")} to price in`,
    count("not_found") && `${count("not_found")} not stated`,
    count("pass") && `${count("pass")} met`,
  ].filter(Boolean);
  const order: Record<string, number> = { fail: 0, warning: 1, not_found: 2, pass: 3 };
  const comparisonSorted = [...comparison].sort(
    (a, b) => (order[a.status ?? "not_found"] ?? 4) - (order[b.status ?? "not_found"] ?? 4),
  );

  /* risks */
  const severityRank: Record<string, number> = { high: 0, medium: 1, low: 2 };
  const severityOf = (r: { severity?: string }) => String(r.severity ?? "medium").toLowerCase();
  const risks = [...(bid.commercialRisks ?? [])].sort(
    (a, b) => (severityRank[severityOf(a)] ?? 3) - (severityRank[severityOf(b)] ?? 3),
  );
  const alerts = bid.regulatory2026Alerts ?? [];

  const riskCards = risks.map((risk) => {
    const signOff = String(signOffs[risk.id] ?? "Pending");
    const decided = signOff !== "Pending";
    const sev = SEVERITY[severityOf(risk) as keyof typeof SEVERITY] ?? SEVERITY.medium;
    return (
      <View key={risk.id} wrap={false} style={{ marginBottom: 5 }}>
        <View style={boxStyle(decided ? C.goSoft : C.white, decided ? C.goLine : C.line)}>
          <Text style={[s.strong, { lineHeight: 12 / 8.2 }]}>
            <Text style={{ backgroundColor: sev.bg, color: sev.fg }}>{`\u00a0${sev.word} risk\u00a0`}</Text>
            {"\u00a0\u00a0"}
            {clean(risk.title)}
            {"\u00a0\u00a0"}
            <PageChip page={risk.page} F={F} />
          </Text>
          <Text style={[s.bodySm, { marginTop: 3 }]}>{clean(risk.plainEnglish)}</Text>
          <Text style={[s.bodySm, { marginTop: 2 }]}>
            <Text style={bold}>Suggested:</Text> {clean(risk.actionHint)}
          </Text>
          {risk.quote ? (
            <Text style={[s.quote, { marginTop: 3 }]}>{`The bid says: "${clean(risk.quote)}"`}</Text>
          ) : null}
          <Text style={[s.bodySm, { marginTop: 3 }]}>
            <Text style={mute}>Your decision:</Text>{" "}
            <Text style={bold}>{clean(SIGN_OFF_WORD[signOff] ?? signOff)}</Text>
          </Text>
        </View>
      </View>
    );
  });

  /* checklist */
  const checklist = bid.complianceChecklist ?? [];
  const doneCount = checklist.filter((c) => checkedItems[c.id]).length;
  const requiredFirst = [...checklist].sort((a, b) => (a.mandatory ? 0 : 1) - (b.mandatory ? 0 : 1));

  /* questions */
  const activeRfis = (bid.preBidRfis ?? []).filter((r) => selectedRfis[r.id] !== false);
  // A card stays on one page, unless a very long edited draft cannot fit one.
  const fitsOnePage = (rfi: (typeof activeRfis)[number]) => {
    const draft = clean(rfiDrafts[rfi.id] ?? rfi.draftQuestion ?? "");
    return draft.length < 3000 && draft.split("\n").length < 40;
  };
  const questionCards = activeRfis.map((rfi, i) => {
    const question = clean(rfiDrafts[rfi.id] ?? rfi.draftQuestion ?? "");
    const impact = clean(rfi.costOrRiskImpact);
    return (
      <View key={rfi.id} wrap={!fitsOnePage(rfi)} style={{ marginBottom: 5 }}>
        <View style={boxStyle(C.white, C.line)}>
          <Text style={[s.strong, { lineHeight: 12 / 8.2 }]}>
            {`${i + 1}. ${clean(rfi.subject)}`}
            {"\u00a0\u00a0"}
            {(rfi.pages ?? []).map((p, j) => (
              <Text key={j}>
                {j > 0 ? " " : ""}
                <PageChip page={p} F={F} />
              </Text>
            ))}
          </Text>
          <Text style={[s.bodySm, { marginTop: 3 }]}>
            <Text style={mute}>What we found:</Text> {clean(rfi.issueFound)}
          </Text>
          <View
            style={{
              marginVertical: 4,
              backgroundColor: C.yellowSoft,
              borderWidth: 1,
              borderColor: C.yellow,
              borderRadius: 5,
              paddingHorizontal: 8,
              paddingTop: 5,
              paddingBottom: 6,
            }}
          >
            <Text style={[s.bodySm, { color: C.asphalt, lineHeight: 10.8 / 7.6 }]}>{question}</Text>
          </View>
          <Text style={[s.bodySm, mute]}>
            <Text style={bold}>{"If you don't ask:"}</Text> {impact}
          </Text>
        </View>
      </View>
    );
  });

  const questionHeading = (
    <Heading
      title={`5. Questions to ask the agency (${activeRfis.length})`}
      sub="Ask before the question deadline. On public work, an obvious problem you didn't ask about can cost you the right to charge for it later."
      s={s}
    />
  );
  const riskHeading = (
    <Heading
      title="3. Risks to price"
      sub={
        bid.isUpload
          ? "Not checked. In your own files BidGate reads requirements and dates only, so read the contract terms yourself."
          : "Terms in the documents that could cost you. Each shows what you decided on the verdict page."
      }
      s={s}
    />
  );

  return (
    <Document title={`BidGate report - ${bid.title || "Bid package"}`} author="BidGate">
      <Page size="LETTER" style={{ paddingTop: 50.6, paddingBottom: 55, paddingHorizontal: SIDE }}>
        <Chrome portalUrl={portalUrl} s={s} F={F} />

        {/* Verdict band (same colours as the verdict page) */}
        <View
          wrap={false}
          style={{
            flexDirection: "row",
            alignItems: "center",
            width: FULL_W,
            backgroundColor: v.bg,
            borderWidth: 2,
            borderColor: C.asphalt,
            borderTopLeftRadius: 12,
            borderTopRightRadius: 12,
          }}
        >
          <View style={{ width: 412, paddingLeft: 12, paddingRight: 14, paddingTop: 11, paddingBottom: 12 }}>
            <Text style={bandText(F.sans, 8, 10.5, v.sub)}>
              {clean(`${[bid.ownerAgency, bid.state].filter(Boolean).join(", ")}  |  ${[`${bid.totalPages ?? 0} pages`, bid.primarySector].filter(Boolean).join("  |  ")}`)}
            </Text>
            <Text style={[bandText(F.displayB, 11, 14.5), { marginTop: 3 }]}>{clean(bid.title ?? "Untitled bid")}</Text>
            <Text style={[bandText(F.display, v.wordSize, v.wordSize * 1.05), { marginTop: 4 }]}>{v.word}</Text>
            <Text style={[bandText(F.sansB, 9.5, 12.5), { marginTop: 6 }]}>{clean(ev.verdictHeadline)}</Text>
            <Text style={[bandText(F.sans, 8.3, 11.2), { marginTop: 2 }]}>{clean(ev.verdictSummary)}</Text>
          </View>
          <View style={{ width: 116.8, alignItems: "center" }}>
            <View
              style={{
                width: 97.2,
                backgroundColor: C.white,
                borderWidth: 2,
                borderColor: C.asphalt,
                borderRadius: 8,
                paddingVertical: 8,
                alignItems: "center",
              }}
            >
              <Text style={s.st(F.display, 28, 32, C.asphalt)}>{clean(ev.overallScore ?? 0)}</Text>
              <Text style={[s.label, { marginTop: 4 }]}>Fit score out of 100</Text>
              <Text style={[s.label, { marginTop: 2 }]}>{`${ev.checksStated} of ${ev.checksTotal} checks stated`}</Text>
            </View>
            {generatedAt ? (
              <Text style={[bandText(F.sans, 7.2, 9, v.sub), { marginTop: 6 }]}>{clean(`Made ${generatedAt}`)}</Text>
            ) : null}
          </View>
        </View>

        {/* Key facts: an asphalt strip under the band, like the verdict page */}
        <View
          wrap={false}
          style={{
            flexDirection: "row",
            width: FULL_W,
            backgroundColor: C.asphalt,
            borderBottomLeftRadius: 12,
            borderBottomRightRadius: 12,
            marginBottom: 12,
          }}
        >
          {facts.map(([k, value], i) => (
            <View
              key={k}
              style={{
                width: FULL_W / 6,
                paddingLeft: 8,
                paddingRight: 6,
                paddingTop: 7,
                paddingBottom: 8,
                borderRightWidth: i < facts.length - 1 ? 0.6 : 0,
                borderColor: C.rule,
              }}
            >
              <Text style={[s.label, { color: C.grey, marginBottom: 2 }]}>{k}</Text>
              <Text style={[s.value, { color: C.white }]}>{clean(value)}</Text>
            </View>
          ))}
        </View>

        {/* 1. Company and how the score was worked out */}
        <Heading
          title="1. Your company and how the score was worked out"
          sub="Fixed rules decide the verdict. The AI only reads the documents; it never makes the call."
          s={s}
        />

        <View wrap={false} style={{ flexDirection: "row", width: FULL_W }}>
          <View
            style={{
              width: 298.8,
              backgroundColor: C.paper,
              borderWidth: 1,
              borderColor: C.line,
              borderRadius: 6,
              paddingHorizontal: 9,
              paddingTop: 7,
              paddingBottom: 8,
            }}
          >
            <Text style={[s.bodySm, { lineHeight: 11.5 / 7.6 }]}>
              <Text style={bold}>{clean(profile.name)}</Text>
              {"  "}
              <Text style={mute}>{`${clean(profile.role)}, ${clean(profile.laborType)}`}</Text>
              {profileLines.map(([k, value]) => (
                <Text key={k}>
                  {"\n"}
                  <Text style={mute}>{k}</Text> {value}
                </Text>
              ))}
            </Text>
          </View>
          <View style={{ width: 234, paddingLeft: 10, alignItems: "center" }}>
            <View>
              <TableRow
                header
                widths={[72, 43.2, 109.44]}
                cells={["Area", "Weight", "Score"].map((h) => ({ content: <Text style={s.tblHdr}>{h}</Text> }))}
              />
              {(ev.categoryScores ?? []).map((c, i, all) => {
                const score = Math.max(0, Math.min(100, Number(c.score) || 0));
                return (
                  <TableRow
                    key={c.name}
                    widths={[72, 43.2, 28.8, 80.64]}
                    last={i === all.length - 1}
                    cells={[
                      { content: <Text style={s.bodySm}>{clean(c.name)}</Text> },
                      { content: <Text style={s.bodySm}>{`${clean(c.weightPct ?? 25)}%`}</Text> },
                      { content: <Text style={s.strong}>{clean(c.score ?? 0)}</Text> },
                      {
                        style: { justifyContent: "center", paddingLeft: 0 },
                        content: (
                          <View style={{ width: barW, height: 6, backgroundColor: C.track }}>
                            <View style={{ width: Math.max((barW * score) / 100, 0.01), height: 6, backgroundColor: C.asphalt }} />
                          </View>
                        ),
                      },
                    ]}
                  />
                );
              })}
            </View>
          </View>
        </View>

        <View wrap={false} style={{ flexDirection: "row", width: FULL_W, paddingHorizontal: 3, marginTop: 7 }}>
          {[
            { title: "Why it fits", items: pros, bg: C.goSoft, ink: C.goInk, check: true },
            { title: "Watch out for", items: cons, bg: C.failSoft, ink: C.failInk, check: false },
          ].map((col, i) => (
            <View
              key={col.title}
              style={{
                width: 260.4,
                marginLeft: i ? 6 : 0,
                backgroundColor: col.bg,
                paddingHorizontal: 9,
                paddingBottom: 6,
                paddingTop: 5,
              }}
            >
              <Text style={[s.bodySm, bold, { color: col.ink, marginBottom: 11 }]}>{col.title}</Text>
              {col.items.length === 0 ? <Text style={s.bodySm}>Nothing noted.</Text> : null}
              {col.items.map((item, j) => (
                <View key={j} style={{ flexDirection: "row" }}>
                  <View style={{ width: 11, paddingTop: col.check ? 1.5 : 0 }}>
                    {col.check ? (
                      <Icon name="check" color={C.goInk} />
                    ) : (
                      <Text style={[s.bodySm, bold, { lineHeight: 11 / 7.6 }]}>!</Text>
                    )}
                  </View>
                  <Text style={[s.bodySm, { flex: 1, lineHeight: 11 / 7.6 }]}>{clean(item)}</Text>
                </View>
              ))}
            </View>
          ))}
        </View>

        {brokerGaps.length > 0 ? (
          <View wrap={false} style={[boxStyle(C.warnSoft, C.warn), { marginTop: 7 }]}>
            <Text style={[s.bodySm, { color: C.asphalt, lineHeight: 11 / 7.6 }]}>
              <Text style={bold}>Ask your broker or surety about</Text>
              {brokerGaps.map((g) => `\n- ${clean(g)}`).join("")}
            </Text>
          </View>
        ) : null}

        {/* 2. Requirements checked */}
        <Room gap={12} room={115} />
        <Heading
          title={`2. Why it's ${v.word}`}
          sub={`${comparison.length} requirements from the bid, checked against your company: ${summary.join(", ")}.`}
          s={s}
        />
        <Table
          s={s}
          head={["Status", "Requirement", "The bid asks for", "You have", "Page"]}
          widths={[68.4, 183.6, 115.2, 118.8, 46.8]}
          rows={comparisonSorted.map((row) => {
            const st = STATUS[row.status] ?? STATUS.not_found;
            const rest: Style = row.status === "fail" ? { backgroundColor: C.failSoft } : {};
            const statusText = [s.bodySm, bold, { color: st.fg, fontSize: 7.2, lineHeight: 10 / 7.2 }];
            return [
              {
                style: { backgroundColor: st.bg },
                content: (
                  <View style={{ flexDirection: "row" }}>
                    <View style={{ width: 9.5 }}>
                      {st.icon === "check" || st.icon === "cross" ? (
                        <View style={{ paddingTop: 1.5 }}>
                          <Icon name={st.icon} color={st.fg} />
                        </View>
                      ) : (
                        <Text style={statusText}>{st.icon}</Text>
                      )}
                    </View>
                    <Text style={statusText}>{st.word}</Text>
                  </View>
                ),
              },
              {
                style: rest,
                content: (
                  <Text style={s.bodySm}>
                    <Text style={bold}>{clean(row.label)}</Text>
                    {"\n"}
                    <Text style={[mute, { fontSize: 6.9 }]}>{clean(row.plainEnglish)}</Text>
                  </Text>
                ),
              },
              { style: rest, content: <Text style={s.bodySm}>{clean(row.bidRequirement)}</Text> },
              { style: rest, content: <Text style={s.bodySm}>{clean(row.companyValue)}</Text> },
              {
                style: rest,
                content: (
                  <Text style={s.bodySm}>
                    <PageChip page={row.page} F={F} />
                  </Text>
                ),
              },
            ];
          })}
        />

        {/* 3. Risks to price, and rules that may apply */}
        {alerts.length > 0 ? (
          <>
            <Room gap={12} room={115} />
            {riskHeading}
            <Table
              s={s}
              head={["Rules that may apply here", "Applies?", "What it means"]}
              widths={[144, 61.2, 327.6]}
              rows={alerts.map((al) => [
                { content: <Text style={[s.bodySm, bold]}>{clean(al.rule)}</Text> },
                {
                  content: (
                    <Text style={al.applies ? [s.bodySm, bold] : s.bodySm}>
                      {al.applies ? "Check it" : "Doesn't apply"}
                    </Text>
                  ),
                },
                { content: <Text style={s.bodySm}>{clean(al.note)}</Text> },
              ])}
            />
            <View style={{ height: 7 }} />
            {riskCards}
          </>
        ) : (
          <>
            <View style={{ height: 12 }} />
            {/* The heading travels with the first card. */}
            <View wrap={false}>
              {riskHeading}
              {riskCards[0]}
            </View>
            {riskCards.slice(1)}
          </>
        )}

        {/* 4. Pack the envelope */}
        <Room gap={10} room={115} />
        <Heading
          title="4. Pack the envelope"
          sub={`${doneCount} of ${checklist.length} ready. Missing a required item can get the bid rejected.`}
          s={s}
        />
        <Table
          s={s}
          head={["Ready", "Item", "Type", "Needed", "Page"]}
          widths={[44.64, 290.16, 82.8, 68.4, 46.8]}
          rows={requiredFirst.map((chk) => {
            const done = Boolean(checkedItems[chk.id]);
            const bg: Style = done ? { backgroundColor: C.goSoft } : {};
            return [
              {
                style: bg,
                content: done ? (
                  <View style={{ flexDirection: "row" }}>
                    <View style={{ width: 8.5, paddingTop: 1.5 }}>
                      <Icon name="check" color={C.goInk} />
                    </View>
                    <Text style={[s.bodySm, bold, { color: C.goInk }]}>Ready</Text>
                  </View>
                ) : (
                  <Text style={[s.bodySm, mute]}>To do</Text>
                ),
              },
              {
                style: bg,
                content: (
                  <Text style={s.bodySm}>
                    <Text style={bold}>{clean(chk.item)}</Text>
                    {"\n"}
                    <Text style={[mute, { fontSize: 6.9 }]}>{clean(chk.plainEnglish)}</Text>
                  </Text>
                ),
              },
              { style: bg, content: <Text style={s.bodySm}>{clean(chk.category)}</Text> },
              {
                style: bg,
                content: (
                  <Text style={chk.mandatory ? [s.bodySm, bold] : s.bodySm}>
                    {chk.mandatory ? "Required" : "Also asked for"}
                  </Text>
                ),
              },
              {
                style: bg,
                content: (
                  <Text style={s.bodySm}>
                    <PageChip page={chk.page} F={F} />
                  </Text>
                ),
              },
            ];
          })}
        />

        {/* 5. Questions to ask the agency */}
        <View style={{ height: 12 }} />
        {activeRfis.length === 0 ? (
          <View wrap={false}>
            {questionHeading}
            <Text style={[s.body, { paddingHorizontal: 6 }]}>No questions were selected for this report.</Text>
          </View>
        ) : (
          <>
            {/* The heading travels with the first card. */}
            <View wrap={!fitsOnePage(activeRfis[0])}>
              {questionHeading}
              {questionCards[0]}
            </View>
            {questionCards.slice(1)}
          </>
        )}
      </Page>
    </Document>
  );
}

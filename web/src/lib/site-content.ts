// Shared, real content for the landing-page concepts.
// Quotes, pages and highlight boxes come from web/src/data/bids/*.json and
// pipeline/render_highlighted_page.py (normalised 0–1 boxes on the page image).

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface Trap {
  id: string;
  name: string;
  /** Plain-language consequence an estimator cares about. */
  hit: string;
  figure: string;
  quote: string;
  agency: string;
  page: number;
  totalPages: number;
  image: string;
  boxes: Box[];
}

export const TRAPS: Trap[] = [
  {
    id: "ld",
    name: "Late-finish penalty",
    hit: "Three weeks late costs $81,900 before anyone argues about whose fault it was.",
    figure: "$3,900 / day",
    quote:
      "The contractor shall pay to the County of Imperial the sum of $3,900 per day for Base Bid for each and every working days delay…",
    agency: "County of Imperial, CA",
    page: 42,
    totalPages: 170,
    image: "/bids/imperial-ca-6321-specs-bid-p42.webp",
    boxes: [
      { left: 0.1043, top: 0.292, width: 0.7885, height: 0.0153 },
      { left: 0.1047, top: 0.3083, width: 0.7448, height: 0.0151 },
    ],
  },
  {
    id: "bidform",
    name: "One missing page voids the bid",
    hit: "Skip a single page of the bid form and the owner can throw the whole bid out.",
    figure: "Rejected",
    quote: "FAILURE TO SUBMIT ALL PAGES OF BID FORM SHALL BE SUFFICIENT CAUSE TO REJECT THE BID.",
    agency: "WA Dept. of Fish and Wildlife",
    page: 14,
    totalPages: 512,
    image: "/bids/wa-omwbe-soos-creek-specs-p14.webp",
    boxes: [
      { left: 0.243, top: 0.1357, width: 0.5145, height: 0.0159 },
      { left: 0.3159, top: 0.1516, width: 0.3632, height: 0.0159 },
    ],
  },
  {
    id: "umbrella",
    name: "Insurance you don't carry",
    hit: "A $3M umbrella, buried on page 37. Find out you're short before bid day, not after award.",
    figure: "$3,000,000",
    quote: "The umbrella policy limits shall not be less than $3,000,000.",
    agency: "Francis Marion University, SC",
    page: 37,
    totalPages: 216,
    image: "/bids/fmarion-sc-project-manual-2024-p37.webp",
    boxes: [
      { left: 0.5093, top: 0.1939, width: 0.3246, height: 0.0173 },
      { left: 0.1126, top: 0.208, width: 0.0807, height: 0.017 },
    ],
  },
  {
    id: "wage",
    name: "Prevailing wage, every trade",
    hit: "Certified payroll for every worker in every trade. Price it in or lose the margin.",
    figure: "Every worker",
    quote:
      "Each worker in each trade or occupation employed in the performance of this Contract… must be paid not less than the applicable prevailing wage rate.",
    agency: "City of Springfield, OR",
    page: 23,
    totalPages: 170,
    image: "/bids/springfield-or-complete-bid-book-p23.webp",
    boxes: [{ left: 0.1472, top: 0.3237, width: 0.6307, height: 0.0177 }],
  },
  {
    id: "ld500",
    name: "Penalties by calendar day",
    hit: "Calendar days, not working days. Weekends and rain days count against you.",
    figure: "$500 / day",
    quote:
      "…the Agency shall retain as Liquidated Damages the amount of $500 for each Calendar Day the actual construction time required to achieve Substantial Completion exceeds the specified… time…",
    agency: "Francis Marion University, SC",
    page: 22,
    totalPages: 216,
    image: "/bids/fmarion-sc-project-manual-2024-p22.webp",
    boxes: [
      { left: 0.5802, top: 0.4014, width: 0.3541, height: 0.017 },
      { left: 0.1643, top: 0.4217, width: 0.0758, height: 0.0145 },
    ],
  },
];

export const HERO_PAGE = TRAPS[0];

export const COVERS = [
  "/bids/imperial-ca-6321-specs-bid-p1.webp",
  "/bids/springfield-or-complete-bid-book-p1.webp",
  "/bids/fmarion-sc-project-manual-2024-p1.webp",
  "/bids/wa-omwbe-soos-creek-specs-p1.webp",
];

export const STACK_PAGES = [
  "/bids/imperial-ca-6321-specs-bid-p1.webp",
  "/bids/imperial-ca-6321-specs-bid-p2.webp",
  "/bids/imperial-ca-6321-specs-bid-p10.webp",
  "/bids/imperial-ca-6321-specs-bid-p12.webp",
  "/bids/imperial-ca-6321-specs-bid-p42.webp",
];

export const AGENCIES = [
  "County of Imperial, CA",
  "City of Tulsa, OK",
  "City of Springfield, OR",
  "Francis Marion University, SC",
  "Washington State Parks",
  "WA Dept. of Fish and Wildlife",
];

export const STATS = {
  bids: 6,
  pages: 1579,
  // Quotes that match their page word for word, of all quotes, measured by
  // `python pipeline/extract_bids.py --reverify` on 25 Dec 2026. Update after each re-run.
  citations: 215,
  citationsChecked: 224,
};

export const STEPS = [
  {
    title: "Set up your company",
    body: "States you're licensed in, trades, bonding limits, insurance, and the late-fee risk you'll accept. Or start from one of four sample companies.",
  },
  {
    title: "Pick a bid package",
    body: "Choose one of six real public bids, 150 to 512 pages, or bring your own PDF. BidGate reads the text on the pages and notes where each requirement came from.",
  },
  {
    title: "Get GO, CONDITIONAL or NO-GO",
    body: "Plain code makes the call against your profile, not an AI guess. Click a page number to open the PDF with the quote highlighted.",
  },
];

export const FAQ = [
  {
    q: "Can I check my own bid package?",
    a: "Yes, in the demo. Add a construction bid package as a PDF of up to 25 MB and 250 pages, with up to 60 of them scanned, and you get the verdict, the requirements and the page behind each one. It checks requirements and dates, not risky contract terms. Any other kind of document is turned away. It's free for now, so there's a daily limit.",
  },
  {
    q: "What does it cost?",
    a: "The demo is free and needs no sign-up. We haven't opened paid plans yet. The waitlist will hear about them first.",
  },
  {
    q: "Does it work on scanned PDFs?",
    a: "Yes. Two of the six demo bids are scans you can't search with Ctrl+F, and BidGate read the text on their pages too. It does not interpret drawings.",
  },
  {
    q: "How do I know a number is real?",
    a: `Click its page number and see it in the PDF. BidGate also checks each quote against its page: ${STATS.citations} of ${STATS.citationsChecked} match word for word, and the rest are marked so you can check them.`,
  },
  {
    q: "Can it miss something?",
    a: "Yes. When BidGate can't find a requirement it says Not found instead of guessing, but it can still miss things, especially in drawings and complex tables. Use it to decide where to look first, not to replace reading the bid.",
  },
  {
    q: "Who decides GO or NO-GO, the AI?",
    a: "No. The AI only reads and cites. Fixed rules compare what it found with your company profile, so the same findings and the same profile always give the same answer.",
  },
  {
    q: "Do you keep the company details I type into the demo?",
    a: "No. They stay in your browser tab and are gone when you refresh. If you download a report, your browser makes the PDF, so they aren't sent to us.",
  },
  {
    q: "What happens to a PDF I add?",
    a: "The file stays on your device. Its text, and pictures of any scanned pages, go to our AWS account so the AI can read them. We don't save them, but Amazon Textract, which reads the scanned pages, may keep some to improve its service. We keep the result for about a day so your page can load it, then it's deleted. Don't add confidential files.",
  },
];

export type Sector =
  | "Civil & Highway"
  | "Water & Utilities"
  | "Commercial Building"
  | "Roofing & Envelope"
  | "Electrical & MEP"
  | "Sitework & Paving";

export const ALL_SECTORS: Sector[] = [
  "Civil & Highway",
  "Water & Utilities",
  "Commercial Building",
  "Roofing & Envelope",
  "Electrical & MEP",
  "Sitework & Paving",
];

const US_STATE_ENTRIES: [string, string][] = [
  // Demo-covered states first for quick access, followed by remaining states alphabetically
  ["CA", "California"], ["OK", "Oklahoma"], ["OR", "Oregon"], ["SC", "South Carolina"], ["WA", "Washington"],
  ["AL", "Alabama"], ["AK", "Alaska"], ["AZ", "Arizona"], ["AR", "Arkansas"], ["CO", "Colorado"],
  ["CT", "Connecticut"], ["DE", "Delaware"], ["DC", "District of Columbia"], ["FL", "Florida"], ["GA", "Georgia"],
  ["HI", "Hawaii"], ["ID", "Idaho"], ["IL", "Illinois"], ["IN", "Indiana"], ["IA", "Iowa"],
  ["KS", "Kansas"], ["KY", "Kentucky"], ["LA", "Louisiana"], ["ME", "Maine"], ["MD", "Maryland"],
  ["MA", "Massachusetts"], ["MI", "Michigan"], ["MN", "Minnesota"], ["MS", "Mississippi"], ["MO", "Missouri"],
  ["MT", "Montana"], ["NE", "Nebraska"], ["NV", "Nevada"], ["NH", "New Hampshire"], ["NJ", "New Jersey"],
  ["NM", "New Mexico"], ["NY", "New York"], ["NC", "North Carolina"], ["ND", "North Dakota"], ["OH", "Ohio"],
  ["PA", "Pennsylvania"], ["RI", "Rhode Island"], ["SD", "South Dakota"], ["TN", "Tennessee"], ["TX", "Texas"],
  ["UT", "Utah"], ["VT", "Vermont"], ["VA", "Virginia"], ["WV", "West Virginia"], ["WI", "Wisconsin"],
  ["WY", "Wyoming"],
];

export const US_STATES: { code: string; name: string }[] = US_STATE_ENTRIES.map(
  ([code, name]) => ({ code, name })
);

export type SignOffState = "Pending" | "Verified" | "Price Into Bid" | "Send to Broker" | "N/A";

export interface BidReviewState {
  checkedItems: Record<string, boolean>;
  signOffs: Record<string, SignOffState>;
  selectedRfis: Record<string, boolean>;
  rfiDrafts: Record<string, string>;
  agencyEmail: string;
  /** The bidder's own price, asked for when the bid gives no job value. */
  expectedPriceUsd?: number | null;
  /** How a company that does both is bidding this job. */
  bidAs?: "GC" | "Subcontractor";
}

export interface ScoringWeights {
  eligibility: number;
  tradeLocation: number;
  bondingSize: number;
  commercialSafety: number;
}

export interface CompanyProfile {
  id: string;
  name: string;
  tagline: string;
  role: "GC" | "Subcontractor" | "Both";
  sectors: Sector[];
  licensedStates: string[];
  singleJobBondLimitUsd: number;
  aggregateBondLimitUsd: number;
  /** Bonded work already on the books. It uses up part of the all-jobs limit. */
  currentBondedWorkUsd?: number;
  minProjectSizeUsd: number;
  maxProjectSizeUsd: number;
  generalLiabilityLimitUsd: number;
  umbrellaLimitUsd: number;
  laborType: "Open-Shop" | "Union" | "Both";
  handlesPrevailingWage: boolean;
  willingToSignPLA: boolean;
  certifications: string[];
  maxSelfPerformPct: number;
  maxComfortableLDPerDayUsd: number;
  maxBidValidityDays: number;
  scoringWeights: ScoringWeights;
  licenseClass?: string;
  hasWorkersComp?: boolean;
  emrRating?: number;
  hasCommercialAuto?: boolean;
  hasPollutionLiability?: boolean;
}

export type QuoteMatch = "exact" | "close" | "none";

export interface FieldAlternative {
  value: number | string | boolean | null;
  display?: string | null;
  page: number | null;
  quote: string | null;
  condition?: string | null;
}

export interface CitationField<T = string | number | boolean | null> {
  value: T;
  display?: string | null;
  status: "found" | "not_found" | "needs_review";
  page: number | null;
  section: string | null;
  quote: string | null;
  plainEnglish?: string;
  verifiedInText?: boolean | null;
  reviewReason?: string | null;
  valueInQuote?: boolean | null;
  quoteMatch?: QuoteMatch | null;
  condition?: string | null;
  isMandatory?: boolean;
  daysType?: string;
  wageLaw?: string | null;
  wageScheduleAttached?: boolean;
  programType?: string | null;
  /** Other values the bid states for the same requirement. */
  alternatives?: FieldAlternative[] | null;
}

export interface CommercialRisk {
  id: string;
  category: string;
  title: string;
  severity: "high" | "medium" | "low";
  plainEnglish: string;
  actionHint: string;
  page: number | null;
  section: string | null;
  quote: string | null;
  verifiedInText?: boolean | null;
  quoteMatch?: QuoteMatch | null;
}

export interface ComplianceItem {
  id: string;
  item: string;
  category: "Hard Disqualifier" | "Eligibility" | "Bid Form" | "Timeline" | string;
  mandatory: boolean;
  plainEnglish: string;
  page: number | null;
  section: string | null;
  quote: string | null;
  verifiedInText?: boolean | null;
  quoteMatch?: QuoteMatch | null;
}

export interface PreBidRfi {
  id: string;
  subject: string;
  issueFound: string;
  draftQuestion: string;
  costOrRiskImpact: string;
  /** Empty when the bid never states the fact. */
  pages: number[];
  quote: string | null;
  verifiedInText?: boolean | null;
  quoteMatch?: QuoteMatch | null;
  source?: "missing_fact" | "ambiguity";
  topics?: string[];
}

export interface RegulatoryAlert {
  rule: string;
  note: string;
  applies: boolean;
  page: number | null;
}

export interface ExtractionMeta {
  method: "pypdf_vector" | "hybrid_pypdf_textract" | string;
  ocrPages: number;
  pagesAnalyzed: number;
  modelId: string;
  inputTokens: number;
  outputTokens: number;
  estimatedAwsCostUsd: number;
  textractCostUsd?: number;
  bedrockCostUsd?: number;
  verifiedCitations: number;
  totalCitationsChecked: number;
  fileSizeMb?: number;
  /** Pages whose text we have (after OCR). */
  pagesRead?: number;
  /** Pages we could not read. */
  unreadablePages?: number[];
  /** Pages that are genuinely blank. */
  blankPages?: number[];
  pagesSentToAi?: number;
  aiChunks?: number;
  /** Pages where the risks and questions pass failed. */
  insightsFailedPages?: number[];
}

export interface ExtractedBid {
  id: string;
  /** A visitor's own file. It lives in their browser tab, not on the site. */
  isUpload?: boolean;
  filename: string;
  title: string;
  ownerAgency: string;
  state: string;
  cityOrCounty: string;
  solicitationNumber: string | null;
  /** Empty when an uploaded bid doesn't make its trade clear. The same goes for `state`. */
  primarySector: Sector | "";
  secondarySectors: string[];
  projectSummaryPlainEnglish: string;
  estimatedValueUsd: number | null;
  estimatedValueDisplay: string;
  estimatedValueLowUsd?: number | null;
  estimatedValueHighUsd?: number | null;
  estimatedValuePage?: number | null;
  estimatedValueQuote?: string | null;
  totalPages: number;
  extractionMeta: ExtractionMeta;
  keyDates: {
    bidDueDate: CitationField<string | null>;
    preBidMeeting: CitationField<string | null>;
    rfiCutoffDate: CitationField<string | null>;
    completionDuration: CitationField<string | null>;
  };
  structuredRequirements: {
    bidBondPct: CitationField<number | null>;
    performancePaymentBondPct: CitationField<number | null>;
    /** Per occurrence: the limit for any one claim. */
    generalLiabilityMinUsd: CitationField<number | null>;
    /** Total limit for all claims in the policy period. */
    generalLiabilityAggregateUsd?: CitationField<number | null>;
    umbrellaMinUsd: CitationField<number | null>;
    liquidatedDamagesPerDayUsd: CitationField<number | null>;
    prevailingWageRequired: CitationField<boolean | null>;
    plaRequired: CitationField<boolean | null>;
    dbeMbeGoalPct: CitationField<number | null>;
    buyAmericaBabaRequired: CitationField<boolean | null>;
    selfPerformMinPct: CitationField<number | null>;
    retainagePct: CitationField<number | null>;
    bidValidityDays: CitationField<number | null>;
    licenseRequired: CitationField<string | null>;
    submissionChannel: CitationField<string | null>;
  };
  commercialRisks: CommercialRisk[];
  complianceChecklist: ComplianceItem[];
  preBidRfis: PreBidRfi[];
  regulatory2026Alerts: RegulatoryAlert[];
}

export interface BidSummary {
  id: string;
  filename: string;
  title: string;
  ownerAgency: string;
  state: string;
  cityOrCounty: string;
  solicitationNumber: string | null;
  /** Empty when an uploaded bid doesn't make its trade clear. The same goes for `state`. */
  primarySector: Sector | "";
  secondarySectors: string[];
  projectSummaryPlainEnglish: string;
  estimatedValueUsd: number | null;
  estimatedValueDisplay: string;
  estimatedValueLowUsd?: number | null;
  estimatedValueHighUsd?: number | null;
  estimatedValuePage?: number | null;
  totalPages: number;
  extractionMeta: ExtractionMeta;
  bidDueDate: string | null;
  prevailingWage: boolean | null;
  bidBondDisplay: string | null;
  ldDisplay: string | null;
  riskCount: number;
  rfiCount: number;
  pagesRead?: number;
  unreadablePageCount?: number;
  checklistCount: number;
}

export type CheckStatus = "pass" | "warning" | "fail" | "not_found";

export interface ComparisonRow {
  id: string;
  gate: "Hard Knockout" | "Commercial Fit";
  label: string;
  bidRequirement: string;
  companyValue: string;
  status: CheckStatus;
  plainEnglish: string;
  actionHint?: string;
  page: number | null;
  section: string | null;
  quote: string | null;
  /** BidGate's own words about the job, for a check that rests on no single quote. */
  summary?: string | null;
  verifiedInText?: boolean | null;
  quoteMatch?: QuoteMatch | null;
  alternatives?: FieldAlternative[] | null;
  filename: string;
}

export interface ExposureMetric {
  metric: string;
  utilizationPct: number;
  rawUtilizationPct: number;
  bidDisplay: string;
  limitDisplay: string;
  status: CheckStatus;
}

export interface EvaluationResult {
  verdict: "GO" | "CONDITIONAL_GO" | "NO_GO";
  verdictHeadline: string;
  verdictSummary: string;
  overallScore: number;
  hardKnockoutCount: number;
  warningCount: number;
  passCount: number;
  notFoundCount: number;
  /** Checks the bid gave us something to check, out of all of them. */
  checksStated: number;
  checksTotal: number;
  /** True when the only thing stopping a clean GO is how much the bid leaves out. */
  heldForMissing: boolean;
  categoryScores: { name: string; score: number; weightPct: number; fullMark: number }[];
  severityCounts: { name: string; count: number; fill: string }[];
  exposureMetrics: ExposureMetric[];
  comparisonRows: ComparisonRow[];
  pros: string[];
  cons: string[];
  brokerGapItems: string[];
}

export interface CitationPreviewTarget {
  title: string;
  statusLabel?: string;
  statusTone?: CheckStatus | "info";
  page: number | null;
  section: string | null;
  quote: string | null;
  summary?: string | null;
  plainEnglish: string;
  verifiedInText?: boolean | null;
  quoteMatch?: QuoteMatch | null;
  reviewReason?: string | null;
  alternatives?: FieldAlternative[] | null;
  filename: string;
  totalPages?: number;
}

/**
 * Pure, browser-safe view model builder for portable HTML check and diff reports.
 * Accepts structurally typed report, diff, and playbook inputs with zero sibling
 * package dependencies so CLI and browser callers pass their exact objects directly.
 */

import { type CheckStatus, checkDomainLabel } from './check-registry.ts';

export type ReportUnknownReason =
  | 'waf'
  | 'paywall'
  | 'robots'
  | 'network'
  | 'dns'
  | 'tls'
  | 'timeout'
  | 'budget'
  | 'js'
  | 'ssrf'
  | 'parse'
  | 'not_observed';

export type ReportCoverageState = 'complete' | 'partial' | 'blocked' | 'unreachable';
export type ReportBotGroup = 'search_ad' | 'ai_search' | 'ai_training';
/** Observation context under which a CrawlVet check report was collected. */
export type ReportObservationMode = 'public' | 'local' | 'local-files' | (string & {});
export type ReportDiffClass =
  | 'REGRESSION'
  | 'IMPROVEMENT'
  | 'COVERAGE_LOST'
  | 'COVERAGE_GAINED'
  | 'UNCHANGED'
  | 'NOT_COMPARABLE';

export type SummaryTone = 'pass' | 'warn' | 'fail' | 'unknown' | 'na' | 'neutral';
export type CoverageBadgeTone =
  | 'complete'
  | 'partial'
  | 'blocked'
  | 'unreachable'
  | 'not-comparable';
export type CoverageCauseTone = 'blocked' | 'js' | 'partial' | 'unreachable';

export interface PlaybookStepLike {
  readonly platform: string;
  readonly text: string;
}

export interface PlaybookLike {
  readonly checkId: number;
  readonly key: string;
  readonly title: string;
  readonly domain?: string;
  readonly why: string;
  readonly steps: readonly PlaybookStepLike[];
  readonly expectedSignal: string;
  readonly verificationDays: number;
  readonly rollback: string;
}

export interface ReportTimingInput {
  readonly dnsMs?: number;
  readonly tcpMs?: number;
  readonly tlsMs?: number;
  readonly serverTtfbMs?: number;
  readonly totalTtfbMs?: number;
}

export interface ReportBotInput {
  readonly bot: string;
  readonly group?: ReportBotGroup;
  readonly allowedHome: boolean | null;
  readonly allowedPaths?: Readonly<Record<string, boolean | null>>;
}

export interface ReportPageInput {
  readonly requested: string;
  readonly finalUrl?: string;
  readonly status?: number;
  readonly fetched: boolean;
  readonly robotsBlocked?: boolean;
  readonly challenge?: boolean;
  readonly paywall?: boolean;
  readonly challengeVendor?: string;
  readonly hasNoindex?: boolean;
  readonly mayNeedJavaScript?: boolean;
  readonly timing?: ReportTimingInput;
}

/** Winning `Allow` or `Disallow` rule line from a parsed `robots.txt` file. */
export interface ReportRobotsWinningRuleInput {
  readonly directive: 'Allow' | 'Disallow';
  readonly pattern: string;
  readonly line: number;
}

/** Per-bot `robots.txt` decision trace emitted by the CrawlVet checker. */
export interface ReportRobotsTraceInput {
  readonly bot: string;
  readonly path: string;
  readonly allowed: boolean;
  readonly matchedGroup: string | null;
  readonly matchedGroupLine: number | null;
  readonly winningRule: ReportRobotsWinningRuleInput | null;
  readonly reason: string;
}

/** Concise `robots.txt` rule trace attached to a rendered {@link BotMatrixRow}. */
export interface BotTraceSummary {
  readonly matchedGroup: string | null;
  readonly matchedGroupLine: number | null;
  readonly winningRule: ReportRobotsWinningRuleInput | null;
  readonly reason: string;
}

/** Counts across the 5 mutually exclusive CrawlVet check statuses. */
export interface StatusDistribution {
  readonly pass: number;
  readonly warn: number;
  readonly fail: number;
  readonly unknown: number;
  readonly notApplicable: number;
  readonly total: number;
}

/** Net before/after diff transition counters displayed alongside visual verdict bars. */
export interface DiffDeltaBadges {
  readonly regressions: number;
  readonly coverageLost: number;
  readonly improvements: number;
  readonly coverageGained: number;
  readonly unchanged: number;
  readonly notComparable: number;
}

export interface ReportRobotsInput {
  readonly fetched?: boolean;
  readonly status?: number;
  readonly state?: string;
  readonly ourFetchAllowedHome?: boolean;
  readonly googlebotAllowedHome?: boolean;
  readonly sitemaps?: readonly string[];
  readonly bots?: readonly ReportBotInput[];
  readonly traces?: readonly ReportRobotsTraceInput[];
  readonly warnings?: readonly string[];
}

export interface ReportLlmsTxtInput {
  readonly checked: boolean;
  readonly status: string;
  readonly httpStatus?: number;
  readonly url?: string;
  readonly bytes?: number;
  readonly title?: string;
  readonly linkCount?: number;
  readonly linkedFromHome?: boolean;
}

export interface ReportCheckResultInput {
  readonly id: number;
  readonly key: string;
  readonly title: string;
  readonly status: CheckStatus;
  readonly evidence: readonly string[];
  readonly unknownReason?: ReportUnknownReason;
  readonly whitelistCandidate?: boolean;
}

export interface ReportSummaryInput {
  readonly total: number;
  readonly observed: number;
  readonly pass: number;
  readonly warn: number;
  readonly fail: number;
  readonly unknown: number;
  readonly notApplicable: number;
  readonly attention?: number;
}

/** Structural CheckReport v3 input accepted by {@link buildCheckViewModel} and {@link renderHtmlReport}. */
export interface CheckReportInput {
  readonly schemaVersion?: string;
  readonly checkSetVersion?: string;
  readonly checkerVersion?: string;
  readonly rulesVersion?: string;
  readonly checkedAt: string;
  readonly target: string;
  readonly domain: string;
  readonly targetPath?: string;
  readonly profile: string;
  readonly effectiveProfile: string;
  readonly observationMode?: ReportObservationMode;
  readonly localMode?: boolean;
  readonly userAgent?: string;
  readonly requestsUsed: number;
  readonly maxRequests: number;
  readonly coverage: ReportCoverageState;
  readonly timing?: ReportTimingInput;
  readonly summary: ReportSummaryInput;
  readonly results: readonly ReportCheckResultInput[];
  readonly pages?: readonly ReportPageInput[];
  readonly robots?: ReportRobotsInput;
  readonly llmsTxt?: ReportLlmsTxtInput;
}

export interface DiffChangeInput {
  readonly checkId: number;
  readonly key: string;
  readonly title: string;
  readonly classification: ReportDiffClass;
  readonly from: CheckStatus;
  readonly to: CheckStatus;
  readonly reason: string;
  readonly beforeEvidence?: readonly string[];
  readonly afterEvidence?: readonly string[];
  readonly unknownReason?: ReportUnknownReason;
  readonly priorFailureUnresolved?: boolean;
}

export interface PageDiffInput {
  readonly url: string;
  readonly field: string;
  readonly classification: string;
  readonly from: string;
  readonly to: string;
  readonly reason: string;
}

export interface BotDiffInput {
  readonly bot: string;
  readonly from: boolean | null;
  readonly to: boolean | null;
  readonly classification: string;
}

export interface DiffSummaryInput {
  readonly total: number;
  readonly regressions: number;
  readonly improvements: number;
  readonly coverageLost: number;
  readonly coverageGained: number;
  readonly unchanged: number;
  readonly notComparable: number;
}

/** Structural ReportDiff v1 input accepted by {@link buildDiffViewModel} and {@link renderHtmlReport}. */
export interface ReportDiffInput {
  readonly schemaVersion?: string;
  readonly label?: string;
  readonly comparable: boolean;
  readonly reason: string;
  readonly domain: string;
  readonly beforeCheckedAt: string;
  readonly afterCheckedAt: string;
  readonly summary: DiffSummaryInput;
  readonly changes: readonly DiffChangeInput[];
  readonly pageChanges: readonly PageDiffInput[];
  readonly botChanges: readonly BotDiffInput[];
  readonly profile?: string;
  readonly effectiveProfile?: string;
  readonly requestsUsed?: number;
  readonly maxRequests?: number;
  readonly coverage?: ReportCoverageState;
  readonly observationMode?: ReportObservationMode;
  readonly timing?: ReportTimingInput;
  readonly beforeTiming?: ReportTimingInput;
  readonly afterTiming?: ReportTimingInput;
  readonly llmsTxt?: ReportLlmsTxtInput;
  readonly bots?: readonly ReportBotInput[];
  readonly beforeReport?: CheckReportInput;
  readonly afterReport?: CheckReportInput;
}

/** Options accepted by {@link buildCheckViewModel} and {@link buildDiffViewModel}. */
export interface ViewModelOptions {
  /** Short badge label rendered in the report header (e.g. deploy SHA or release name). */
  readonly label?: string;
  /** Optional custom heading and `<title>` text (sanitized, max 160 chars). */
  readonly title?: string;
  /** Optional plain-text executive notes rendered as paragraphs (sanitized, max 2,000 chars). */
  readonly notes?: string;
  /** Marks the report as a synthetic example with a header badge. */
  readonly synthetic?: boolean;
  /** Optional fix playbooks indexed by check ID for FAIL/WARN disclosures. */
  readonly playbooks?: readonly PlaybookLike[];
  /** Optional baseline report supplying before-evidence and bot states for diff views. */
  readonly beforeReport?: CheckReportInput;
  /** Optional current report supplying after-evidence, coverage, and metadata for diff views. */
  readonly afterReport?: CheckReportInput;
}

/** Single KPI counter rendered in the portable report summary grid. */
export interface SummaryCounter {
  readonly label: string;
  readonly value: number;
  readonly tone: SummaryTone;
}

/** Rendered check or diff item card with evidence and optional fix playbook. */
export interface ReportItemViewModel {
  readonly checkId: number;
  readonly key: string;
  readonly title: string;
  readonly domain: string;
  readonly statusLabel: string;
  readonly tone: SummaryTone;
  readonly classification?: ReportDiffClass;
  readonly from?: CheckStatus;
  readonly to?: CheckStatus;
  readonly evidence: readonly string[];
  readonly beforeEvidence?: readonly string[];
  readonly afterEvidence?: readonly string[];
  readonly reason?: string;
  readonly priorFailureUnresolved?: boolean;
  readonly unverifiedBaseline?: boolean;
  readonly playbook?: PlaybookLike;
}

export interface CoverageLostItem {
  readonly checkId?: number;
  readonly key: string;
  readonly title: string;
  readonly domain?: string;
  readonly cause: ReportUnknownReason;
  readonly causeLabel: string;
  readonly causeTone: CoverageCauseTone;
  readonly statusLabel: string;
  readonly from?: CheckStatus;
  readonly to?: CheckStatus;
  readonly detail: string;
  readonly remediation: string;
  readonly evidence: readonly string[];
  readonly priorFailureUnresolved?: boolean;
}

export interface BotMatrixRow {
  readonly bot: string;
  readonly group: ReportBotGroup;
  readonly groupLabel: string;
  readonly semanticNote: string;
  readonly beforeAllowed?: boolean | null;
  readonly afterAllowed?: boolean | null;
  readonly allowedHome: boolean | null;
  readonly allowedPaths?: Readonly<Record<string, boolean | null>>;
  readonly changeLabel?: string;
  readonly trace?: BotTraceSummary;
  readonly beforeTrace?: BotTraceSummary;
  readonly afterTrace?: BotTraceSummary;
}

export interface LlmsTxtViewModel {
  readonly checked: boolean;
  readonly status: string;
  readonly statusLabel: string;
  readonly httpStatus?: number;
  readonly url?: string;
  readonly bytes?: number;
  readonly title?: string;
  readonly linkCount?: number;
  readonly linkedFromHome?: boolean;
}

export interface TimingViewModel {
  readonly label: string;
  readonly note: string;
  readonly dnsMs?: number;
  readonly tcpMs?: number;
  readonly tlsMs?: number;
  readonly serverTtfbMs?: number;
  readonly totalTtfbMs?: number;
}

/** Complete pure view model rendered into a portable HTML check or diff document. */
export interface ReportViewModel {
  readonly mode: 'check' | 'diff';
  readonly title: string;
  readonly customTitle?: string;
  readonly notes?: readonly string[];
  readonly subtitle: string;
  readonly domain: string;
  readonly target?: string;
  readonly checkedAt?: string;
  readonly beforeCheckedAt?: string;
  readonly afterCheckedAt?: string;
  readonly profile: string;
  readonly effectiveProfile: string;
  readonly observationMode?: ReportObservationMode;
  readonly beforeObservationMode?: ReportObservationMode;
  readonly afterObservationMode?: ReportObservationMode;
  readonly requestsUsed?: number;
  readonly maxRequests?: number;
  readonly checkSetVersion?: string;
  readonly checkerVersion?: string;
  readonly label?: string;
  readonly synthetic?: boolean;
  readonly comparable?: boolean;
  readonly comparableReason?: string;
  readonly coverageBadge: {
    readonly tone: CoverageBadgeTone;
    readonly label: string;
    readonly detail: string;
  };
  readonly summaryCounters: readonly SummaryCounter[];
  readonly statusDistribution?: StatusDistribution;
  readonly beforeStatusDistribution?: StatusDistribution;
  readonly diffDeltas?: DiffDeltaBadges;
  readonly attentionItems: readonly ReportItemViewModel[];
  readonly coverageLostItems: readonly CoverageLostItem[];
  readonly botMatrix: readonly BotMatrixRow[];
  readonly llmsTxt?: LlmsTxtViewModel;
  readonly pageChanges: readonly PageDiffInput[];
  readonly timing?: TimingViewModel;
  readonly beforeTiming?: TimingViewModel;
  readonly otherItems: {
    readonly improvements: readonly ReportItemViewModel[];
    readonly coverageGained: readonly ReportItemViewModel[];
    readonly unchanged: readonly ReportItemViewModel[];
    readonly passing: readonly ReportItemViewModel[];
    readonly notApplicable: readonly ReportItemViewModel[];
    readonly notComparable: readonly ReportItemViewModel[];
  };
  readonly methodologyNotes: readonly string[];
}

interface BotMetadata {
  readonly bot: string;
  readonly group: ReportBotGroup;
  readonly groupLabel: string;
  readonly semanticNote: string;
}

const CANONICAL_BOTS: readonly BotMetadata[] = Object.freeze([
  {
    bot: 'Googlebot',
    group: 'search_ad',
    groupLabel: 'Search & Ad',
    semanticNote:
      'Primary Google web search crawler; blocking prevents indexing and organic discovery.',
  },
  {
    bot: 'AdsBot-Google',
    group: 'search_ad',
    groupLabel: 'Search & Ad',
    semanticNote:
      'Special-case ad crawler for landing-page quality checks; ignores wildcard User-agent: * rules unless named explicitly.',
  },
  {
    bot: 'Mediapartners-Google',
    group: 'search_ad',
    groupLabel: 'Search & Ad',
    semanticNote:
      'Special-case ad crawler for AdSense page evaluation; ignores wildcard User-agent: * rules unless named explicitly.',
  },
  {
    bot: 'OAI-SearchBot',
    group: 'ai_search',
    groupLabel: 'AI Search',
    semanticNote:
      'OpenAI search-indexing crawler for search citations; distinct from model-training tokens.',
  },
  {
    bot: 'ChatGPT-User',
    group: 'ai_search',
    groupLabel: 'AI Search',
    semanticNote:
      'User-initiated access when a person asks ChatGPT to open a page, not an automated bulk crawler.',
  },
  {
    bot: 'PerplexityBot',
    group: 'ai_search',
    groupLabel: 'AI Search',
    semanticNote: 'Perplexity search-indexing crawler used to retrieve links for search answers.',
  },
  {
    bot: 'Google-Extended',
    group: 'ai_training',
    groupLabel: 'AI Training / Product-Use Control',
    semanticNote:
      'Product-use control token for Gemini and Vertex AI training/grounding — not a standalone HTTP crawler and does not affect Google Search indexing.',
  },
  {
    bot: 'GPTBot',
    group: 'ai_training',
    groupLabel: 'AI Training / Product-Use Control',
    semanticNote: 'OpenAI model-training crawler; controlling it is separate from search indexing.',
  },
  {
    bot: 'ClaudeBot',
    group: 'ai_training',
    groupLabel: 'AI Training / Product-Use Control',
    semanticNote: 'Anthropic crawler token; separate from search and ad crawler access.',
  },
  {
    bot: 'CCBot',
    group: 'ai_training',
    groupLabel: 'AI Training / Product-Use Control',
    semanticNote: 'Common Crawl open web crawler used in research and training datasets.',
  },
]);

const BOT_META_BY_LOWER = new Map<string, BotMetadata>(
  CANONICAL_BOTS.map((entry) => [entry.bot.toLowerCase(), entry]),
);

const GROUP_LABELS: Readonly<Record<ReportBotGroup, string>> = {
  search_ad: 'Search & Ad',
  ai_search: 'AI Search',
  ai_training: 'AI Training / Product-Use Control',
};

const CAUSE_METADATA: Readonly<
  Record<ReportUnknownReason, { label: string; tone: CoverageCauseTone; remediation: string }>
> = {
  waf: {
    label: 'WAF / Bot Challenge',
    tone: 'blocked',
    remediation:
      'A WAF or bot challenge prevented static HTTP inspection. Review bot-management rules and verified-crawler allowlists before re-running. Never treat blocked checks as PASS.',
  },
  paywall: {
    label: 'Paywall / Access Gate',
    tone: 'blocked',
    remediation:
      'A paywall or authentication gate restricted the response. Confirm which paths should be publicly crawlable before re-running.',
  },
  robots: {
    label: 'robots.txt Disallow',
    tone: 'blocked',
    remediation:
      'robots.txt disallowed fetching this resource under the checker user agent. Verify Disallow rules match your intended search and ad crawler policy.',
  },
  js: {
    label: 'JavaScript Required (mayNeedJavaScript)',
    tone: 'js',
    remediation:
      'The HTML response looks client-rendered; static HTTP cannot inspect JS-injected content, canonicals, or ad tags. Verify the rendered DOM separately.',
  },
  budget: {
    label: 'Request Budget Cap',
    tone: 'partial',
    remediation:
      'Skipped to stay within the 10-request politeness cap per run. Re-run targeting the specific URL or path if deeper coverage is needed.',
  },
  timeout: {
    label: 'Request Timeout',
    tone: 'unreachable',
    remediation:
      'The request timed out before receiving a complete response. Check origin latency, edge timeouts, or rate limiting and re-run.',
  },
  dns: {
    label: 'DNS Resolution Error',
    tone: 'unreachable',
    remediation:
      'Hostname resolution failed during the run. Confirm public DNS A/AAAA/CNAME records and re-run.',
  },
  tls: {
    label: 'TLS Handshake Error',
    tone: 'unreachable',
    remediation:
      'TLS negotiation failed. Check certificate chain validity, expiration, and supported TLS versions.',
  },
  ssrf: {
    label: 'SSRF Guard Blocked',
    tone: 'blocked',
    remediation:
      'The target or a redirect resolved to a private, loopback, link-local, or otherwise disallowed address and was blocked by the SSRF guard.',
  },
  parse: {
    label: 'Parse Error',
    tone: 'partial',
    remediation:
      'The response was fetched but could not be parsed cleanly (malformed XML, robots.txt, or HTML). Inspect the raw endpoint response.',
  },
  network: {
    label: 'Network Error',
    tone: 'unreachable',
    remediation:
      'The TCP/HTTP connection failed before completing. Confirm origin reachability from the public internet and re-run.',
  },
  not_observed: {
    label: 'Not Observed',
    tone: 'partial',
    remediation:
      'No observation was collected for this check during the run. Treat as unavailable evidence, never as PASS or recovery.',
  },
};

const LLMS_STATUS_LABELS: Readonly<Record<string, string>> = {
  valid_markdown: 'Valid Markdown',
  '404': 'Not Found (404)',
  soft_404_html: 'Soft 404 (HTML returned)',
  waf: 'Blocked by WAF / Challenge',
  paywall: 'Blocked by Paywall',
  error: 'HTTP or Fetch Error',
  skipped_budget: 'Skipped (10-request budget cap)',
  not_checked: 'Not Checked',
};

const METHODOLOGY_NOTES: readonly string[] = Object.freeze([
  'Static HTTP only: no headless browser, no JavaScript execution, and no cookies or authenticated sessions.',
  'Politeness and safety limits: maximum 10 physical GET requests per run with SSRF protection blocking private, loopback, and link-local addresses.',
  'Zero telemetry and zero external calls: this portable HTML file contains no scripts, no external stylesheets, fonts, or images, and works completely offline.',
  'UNKNOWN is never PASS: missing, blocked, timed-out, or client-rendered checks represent unavailable evidence and are never framed as healthy or recovered.',
  'Descriptive observations only: findings reflect what responded at check time and do not claim causal links to rankings, traffic, or ad revenue.',
  'Timing caveat: TTFB metrics reflect single-vantage post-TLS response wait (including network RTT and edge queuing), not isolated server CPU time.',
]);

const DIFF_REASON_LABELS: Readonly<Record<string, string>> = {
  DOMAIN_MISMATCH: 'The baseline and current reports target different domains.',
  SCHEMA_MISMATCH: 'The baseline and current reports use different report schema versions.',
  CHECK_SET_MISMATCH: 'The baseline and current reports use different check set versions.',
  OBSERVATION_MODE_MISMATCH:
    'The baseline and current reports were collected in different observation modes (public, local, or local-files).',
  INVALID_REPORT: 'One or both inputs did not pass structural report validation.',
};

const MAX_CUSTOM_TITLE_LENGTH = 160;
const MAX_NOTES_LENGTH = 2_000;

/**
 * Sanitize and bound an optional custom report title: normalizes line breaks and tabs to spaces,
 * strips control characters, trims, and caps at 160 characters.
 *
 * @param raw - Untrusted optional title text.
 * @returns Normalized title or `undefined` when empty.
 */
export function normalizeCustomTitle(raw: string | undefined): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const normalizedLines = raw.replace(/\r\n?/g, ' ').replace(/[\n\t]/g, ' ');
  let clean = '';
  for (const ch of normalizedLines) {
    const code = ch.codePointAt(0) ?? 0;
    if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) continue;
    clean += ch;
  }
  const trimmed = clean.trim().slice(0, MAX_CUSTOM_TITLE_LENGTH).trim();
  return trimmed === '' ? undefined : trimmed;
}

/**
 * Sanitize and split optional plain-text report notes into non-empty paragraphs: normalizes
 * CRLF/CR to LF, strips control characters, caps at 2,000 total characters, and splits on newlines.
 *
 * @param raw - Untrusted optional notes text.
 * @returns Non-empty list of plain-text paragraphs, or `undefined` when empty.
 */
export function normalizeReportNotes(raw: string | undefined): readonly string[] | undefined {
  if (typeof raw !== 'string') return undefined;
  const normalizedLf = raw.replace(/\r\n?/g, '\n');
  let clean = '';
  for (const ch of normalizedLf) {
    const code = ch.codePointAt(0) ?? 0;
    if (code === 0x09) {
      clean += ' ';
      continue;
    }
    if (code !== 0x0a && (code < 0x20 || (code >= 0x7f && code <= 0x9f))) continue;
    clean += ch;
  }
  const trimmed = clean.trim();
  if (trimmed === '') return undefined;

  const paragraphs: string[] = [];
  let remaining = MAX_NOTES_LENGTH;
  for (const segment of trimmed.split(/\n+/)) {
    if (remaining <= 0) break;
    const paragraph = segment.trim();
    if (paragraph === '') continue;
    if (paragraph.length <= remaining) {
      paragraphs.push(paragraph);
      remaining -= paragraph.length;
    } else {
      const clipped = paragraph.slice(0, remaining).trim();
      if (clipped !== '') paragraphs.push(clipped);
      remaining = 0;
    }
  }
  return paragraphs.length > 0 ? paragraphs : undefined;
}

function statusTone(status: CheckStatus): SummaryTone {
  switch (status) {
    case 'PASS':
      return 'pass';
    case 'WARN':
      return 'warn';
    case 'FAIL':
      return 'fail';
    case 'UNKNOWN':
      return 'unknown';
    case 'NOT_APPLICABLE':
      return 'na';
  }
}

function indexPlaybooks(playbooks?: readonly PlaybookLike[]): Map<number, PlaybookLike> {
  const map = new Map<number, PlaybookLike>();
  if (!playbooks) return map;
  for (const pb of playbooks) {
    map.set(pb.checkId, pb);
  }
  return map;
}

function finiteMs(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function buildTiming(timing?: ReportTimingInput): TimingViewModel | undefined {
  if (!timing) return undefined;
  const dnsMs = finiteMs(timing.dnsMs);
  const tcpMs = finiteMs(timing.tcpMs);
  const tlsMs = finiteMs(timing.tlsMs);
  const serverTtfbMs = finiteMs(timing.serverTtfbMs);
  const totalTtfbMs = finiteMs(timing.totalTtfbMs);
  if (
    dnsMs === undefined &&
    tcpMs === undefined &&
    tlsMs === undefined &&
    serverTtfbMs === undefined &&
    totalTtfbMs === undefined
  ) {
    return undefined;
  }
  return {
    label: 'Post-TLS TTFB / response wait',
    note: 'Single-vantage static-HTTP measurement reflecting time until first response byte after TLS (includes network RTT, edge/WAF queuing, and origin work), not isolated server CPU time.',
    ...(dnsMs !== undefined ? { dnsMs } : {}),
    ...(tcpMs !== undefined ? { tcpMs } : {}),
    ...(tlsMs !== undefined ? { tlsMs } : {}),
    ...(serverTtfbMs !== undefined ? { serverTtfbMs } : {}),
    ...(totalTtfbMs !== undefined ? { totalTtfbMs } : {}),
  };
}

function buildLlmsTxt(input?: ReportLlmsTxtInput): LlmsTxtViewModel | undefined {
  if (!input) return undefined;
  const statusLabel = LLMS_STATUS_LABELS[input.status] ?? input.status;
  return {
    checked: input.checked,
    status: input.status,
    statusLabel,
    ...(input.httpStatus !== undefined ? { httpStatus: input.httpStatus } : {}),
    ...(input.url !== undefined ? { url: input.url } : {}),
    ...(input.bytes !== undefined ? { bytes: input.bytes } : {}),
    ...(input.title !== undefined ? { title: input.title } : {}),
    ...(input.linkCount !== undefined ? { linkCount: input.linkCount } : {}),
    ...(input.linkedFromHome !== undefined ? { linkedFromHome: input.linkedFromHome } : {}),
  };
}

function indexHomeTraces(traces?: readonly ReportRobotsTraceInput[]): Map<string, BotTraceSummary> {
  const map = new Map<string, BotTraceSummary>();
  for (const trace of traces ?? []) {
    const key = trace.bot.trim().toLowerCase();
    if (key === '') continue;
    if (trace.path === '/' || !map.has(key)) {
      map.set(key, {
        matchedGroup: trace.matchedGroup,
        matchedGroupLine: trace.matchedGroupLine,
        winningRule: trace.winningRule,
        reason: trace.reason,
      });
    }
  }
  return map;
}

function buildCheckBotMatrix(
  bots?: readonly ReportBotInput[],
  traces?: readonly ReportRobotsTraceInput[],
): BotMatrixRow[] {
  const byLower = new Map<string, ReportBotInput>();
  for (const entry of bots ?? []) {
    const key = entry.bot.trim().toLowerCase();
    if (key !== '') byLower.set(key, entry);
  }
  const traceMap = indexHomeTraces(traces);
  const rows: BotMatrixRow[] = [];
  const seen = new Set<string>();
  for (const meta of CANONICAL_BOTS) {
    const lower = meta.bot.toLowerCase();
    seen.add(lower);
    const input = byLower.get(lower);
    const trace = traceMap.get(lower);
    rows.push({
      bot: input?.bot ?? meta.bot,
      group: input?.group ?? meta.group,
      groupLabel: GROUP_LABELS[input?.group ?? meta.group],
      semanticNote: meta.semanticNote,
      allowedHome: input ? input.allowedHome : null,
      ...(input?.allowedPaths ? { allowedPaths: input.allowedPaths } : {}),
      ...(trace ? { trace } : {}),
    });
  }
  for (const [lower, input] of byLower) {
    if (seen.has(lower)) continue;
    const group = input.group ?? 'ai_training';
    const trace = traceMap.get(lower);
    rows.push({
      bot: input.bot,
      group,
      groupLabel: GROUP_LABELS[group],
      semanticNote: 'Additional bot rule observed in robots.txt.',
      allowedHome: input.allowedHome,
      ...(input.allowedPaths ? { allowedPaths: input.allowedPaths } : {}),
      ...(trace ? { trace } : {}),
    });
  }
  return rows;
}

function buildDiffBotMatrix(
  beforeBots: readonly ReportBotInput[] | undefined,
  afterBots: readonly ReportBotInput[] | undefined,
  directBots: readonly ReportBotInput[] | undefined,
  botChanges: readonly BotDiffInput[],
  beforeTraces?: readonly ReportRobotsTraceInput[],
  afterTraces?: readonly ReportRobotsTraceInput[],
): BotMatrixRow[] {
  const beforeMap = new Map<string, ReportBotInput>();
  for (const entry of beforeBots ?? []) {
    beforeMap.set(entry.bot.trim().toLowerCase(), entry);
  }
  const afterMap = new Map<string, ReportBotInput>();
  for (const entry of afterBots ?? directBots ?? []) {
    afterMap.set(entry.bot.trim().toLowerCase(), entry);
  }
  const changeMap = new Map<string, BotDiffInput>();
  for (const entry of botChanges) {
    changeMap.set(entry.bot.trim().toLowerCase(), entry);
  }
  const beforeTraceMap = indexHomeTraces(beforeTraces);
  const afterTraceMap = indexHomeTraces(afterTraces);

  const rows: BotMatrixRow[] = [];
  const seen = new Set<string>();
  const addRow = (lower: string, fallbackName: string): void => {
    if (seen.has(lower)) return;
    seen.add(lower);
    const meta = BOT_META_BY_LOWER.get(lower);
    const beforeEntry = beforeMap.get(lower);
    const afterEntry = afterMap.get(lower);
    const diffEntry = changeMap.get(lower);
    const beforeTrace = beforeTraceMap.get(lower);
    const afterTrace = afterTraceMap.get(lower);
    const group = afterEntry?.group ?? beforeEntry?.group ?? meta?.group ?? 'ai_training';
    const beforeAllowed = diffEntry
      ? diffEntry.from
      : beforeEntry !== undefined
        ? beforeEntry.allowedHome
        : undefined;
    const afterAllowed = diffEntry
      ? diffEntry.to
      : afterEntry !== undefined
        ? afterEntry.allowedHome
        : undefined;
    rows.push({
      bot: diffEntry?.bot ?? afterEntry?.bot ?? beforeEntry?.bot ?? meta?.bot ?? fallbackName,
      group,
      groupLabel: GROUP_LABELS[group],
      semanticNote: meta?.semanticNote ?? 'Additional bot rule observed in robots.txt.',
      ...(beforeAllowed !== undefined ? { beforeAllowed } : {}),
      ...(afterAllowed !== undefined ? { afterAllowed } : {}),
      allowedHome: afterAllowed ?? null,
      ...(afterEntry?.allowedPaths ? { allowedPaths: afterEntry.allowedPaths } : {}),
      ...(diffEntry ? { changeLabel: diffEntry.classification } : {}),
      ...(afterTrace ? { trace: afterTrace, afterTrace } : {}),
      ...(beforeTrace ? { beforeTrace } : {}),
    });
  };

  for (const meta of CANONICAL_BOTS) {
    addRow(meta.bot.toLowerCase(), meta.bot);
  }
  for (const entry of botChanges) {
    addRow(entry.bot.trim().toLowerCase(), entry.bot);
  }
  for (const entry of afterBots ?? directBots ?? []) {
    addRow(entry.bot.trim().toLowerCase(), entry.bot);
  }
  for (const entry of beforeBots ?? []) {
    addRow(entry.bot.trim().toLowerCase(), entry.bot);
  }
  return rows;
}

function inferUnknownReason(
  explicit: ReportUnknownReason | undefined,
  evidence: readonly string[],
  robotsState?: string,
  pages?: readonly ReportPageInput[],
): ReportUnknownReason {
  if (explicit) return explicit;
  const joined = evidence.join(' ').toLowerCase();
  if (joined.includes('waf') || joined.includes('challenge') || joined.includes('captcha')) {
    return 'waf';
  }
  if (joined.includes('paywall')) return 'paywall';
  if (joined.includes('mayneedjavascript') || joined.includes('javascript')) return 'js';
  if (joined.includes('robots')) return 'robots';
  if (joined.includes('budget')) return 'budget';
  if (joined.includes('timeout')) return 'timeout';
  if (joined.includes('dns')) return 'dns';
  if (joined.includes('tls') || joined.includes('certificate')) return 'tls';
  if (joined.includes('ssrf')) return 'ssrf';
  if (joined.includes('parse') || joined.includes('malformed')) return 'parse';
  if (robotsState === 'waf') return 'waf';
  if (robotsState === 'paywall') return 'paywall';
  if (robotsState === 'malformed') return 'parse';
  if (robotsState === 'skipped_budget') return 'budget';
  if (pages?.some((p) => p.challenge)) return 'waf';
  if (pages?.some((p) => p.paywall)) return 'paywall';
  if (pages?.some((p) => p.robotsBlocked)) return 'robots';
  if (pages?.some((p) => p.mayNeedJavaScript)) return 'js';
  return 'not_observed';
}

function collectPageCoverageSignals(
  pages: readonly ReportPageInput[] | undefined,
  robots: ReportRobotsInput | undefined,
  existingCauses: ReadonlySet<ReportUnknownReason>,
): CoverageLostItem[] {
  const extras: CoverageLostItem[] = [];
  if (robots?.state === 'waf' && !existingCauses.has('waf')) {
    const meta = CAUSE_METADATA.waf;
    extras.push({
      key: 'robots-txt',
      title: 'robots.txt blocked by WAF / bot challenge',
      cause: 'waf',
      causeLabel: meta.label,
      causeTone: meta.tone,
      statusLabel: 'UNAVAILABLE',
      detail: 'robots.txt returned a challenge page instead of crawl directives.',
      remediation: meta.remediation,
      evidence:
        robots.status !== undefined ? [`HTTP ${robots.status} (state: waf)`] : ['state: waf'],
    });
  } else if (robots?.state === 'paywall' && !existingCauses.has('paywall')) {
    const meta = CAUSE_METADATA.paywall;
    extras.push({
      key: 'robots-txt',
      title: 'robots.txt restricted by paywall',
      cause: 'paywall',
      causeLabel: meta.label,
      causeTone: meta.tone,
      statusLabel: 'UNAVAILABLE',
      detail: 'robots.txt returned a paywall or access-gate response.',
      remediation: meta.remediation,
      evidence:
        robots.status !== undefined
          ? [`HTTP ${robots.status} (state: paywall)`]
          : ['state: paywall'],
    });
  } else if (robots?.state === 'malformed' && !existingCauses.has('parse')) {
    const meta = CAUSE_METADATA.parse;
    extras.push({
      key: 'robots-txt',
      title: 'robots.txt could not be parsed cleanly',
      cause: 'parse',
      causeLabel: meta.label,
      causeTone: meta.tone,
      statusLabel: 'UNAVAILABLE',
      detail: 'robots.txt contained malformed directives or unexpected content.',
      remediation: meta.remediation,
      evidence:
        robots.status !== undefined
          ? [`HTTP ${robots.status} (state: malformed)`]
          : ['state: malformed'],
    });
  }

  for (const page of pages ?? []) {
    const urlLabel = page.finalUrl ?? page.requested;
    if (page.challenge) {
      const meta = CAUSE_METADATA.waf;
      const vendorNote = page.challengeVendor ? ` (${page.challengeVendor})` : '';
      extras.push({
        key: 'page-challenge',
        title: `Page challenge detected: ${urlLabel}`,
        cause: 'waf',
        causeLabel: meta.label,
        causeTone: meta.tone,
        statusLabel: 'UNAVAILABLE',
        detail: `Static HTTP fetch hit a bot challenge${vendorNote}.`,
        remediation: meta.remediation,
        evidence: [
          `requested: ${page.requested}`,
          ...(page.status !== undefined ? [`HTTP ${page.status}`] : []),
          ...(page.challengeVendor ? [`vendor: ${page.challengeVendor}`] : []),
        ],
      });
    }
    if (page.paywall) {
      const meta = CAUSE_METADATA.paywall;
      extras.push({
        key: 'page-paywall',
        title: `Paywall / access gate detected: ${urlLabel}`,
        cause: 'paywall',
        causeLabel: meta.label,
        causeTone: meta.tone,
        statusLabel: 'UNAVAILABLE',
        detail: 'Static HTTP fetch encountered a paywall or restricted response.',
        remediation: meta.remediation,
        evidence: [
          `requested: ${page.requested}`,
          ...(page.status !== undefined ? [`HTTP ${page.status}`] : []),
        ],
      });
    }
    if (page.robotsBlocked) {
      const meta = CAUSE_METADATA.robots;
      extras.push({
        key: 'page-robots',
        title: `Blocked by robots.txt: ${urlLabel}`,
        cause: 'robots',
        causeLabel: meta.label,
        causeTone: meta.tone,
        statusLabel: 'UNAVAILABLE',
        detail: 'Page fetch was skipped because robots.txt disallowed access.',
        remediation: meta.remediation,
        evidence: [`requested: ${page.requested}`],
      });
    }
    if (page.mayNeedJavaScript) {
      const meta = CAUSE_METADATA.js;
      extras.push({
        key: 'page-js',
        title: `Client-rendered page (mayNeedJavaScript): ${urlLabel}`,
        cause: 'js',
        causeLabel: meta.label,
        causeTone: meta.tone,
        statusLabel: 'PARTIAL EVIDENCE',
        detail: 'HTML appears to require JavaScript rendering to reveal full page signals.',
        remediation: meta.remediation,
        evidence: [`requested: ${page.requested}`, 'mayNeedJavaScript: true'],
      });
    }
  }
  return extras;
}

function buildCheckCoverageBadge(
  coverage: ReportCoverageState,
  counts: { pass: number; warn: number; fail: number; unknown: number; notApplicable: number },
): ReportViewModel['coverageBadge'] {
  if (coverage === 'blocked') {
    return {
      tone: 'blocked',
      label: 'Blocked — evidence unavailable',
      detail: `Run coverage is blocked (${counts.unknown} UNKNOWN, ${counts.fail} FAIL, ${counts.warn} WARN). Blocked responses are never PASS.`,
    };
  }
  if (coverage === 'unreachable') {
    return {
      tone: 'unreachable',
      label: 'Unreachable — evidence unavailable',
      detail: `Target could not be reached (${counts.unknown} UNKNOWN, ${counts.fail} FAIL, ${counts.warn} WARN). Unreachable checks are never PASS.`,
    };
  }
  if (counts.unknown > 0) {
    return {
      tone: 'partial',
      label: 'Completed with incomplete evidence',
      detail: `${counts.unknown} check(s) returned UNKNOWN (${counts.fail} FAIL, ${counts.warn} WARN, ${counts.pass} PASS, ${counts.notApplicable} N/A). UNKNOWN is never treated as PASS.`,
    };
  }
  if (coverage !== 'complete') {
    return {
      tone: 'partial',
      label: 'Completed with incomplete evidence',
      detail: `Run coverage is ${coverage} (${counts.fail} FAIL, ${counts.warn} WARN, ${counts.pass} PASS, ${counts.notApplicable} N/A).`,
    };
  }
  if (counts.fail > 0 || counts.warn > 0) {
    return {
      tone: 'complete',
      label: 'Complete — issues observed',
      detail: `All checks observed with 0 UNKNOWN (${counts.fail} FAIL, ${counts.warn} WARN, ${counts.pass} PASS, ${counts.notApplicable} N/A).`,
    };
  }
  return {
    tone: 'complete',
    label: 'Complete — no issues observed',
    detail: `All checks observed with 0 UNKNOWN, 0 FAIL, and 0 WARN (${counts.pass} PASS, ${counts.notApplicable} N/A).`,
  };
}

function buildDiffCoverageBadge(
  diff: ReportDiffInput,
  afterCoverage: ReportCoverageState | undefined,
  unchangedUnknown: number,
  afterIssues: number,
  priorFailureUnresolvedCount: number,
): ReportViewModel['coverageBadge'] {
  if (!diff.comparable) {
    return {
      tone: 'not-comparable',
      label: 'Not comparable',
      detail: DIFF_REASON_LABELS[diff.reason] ?? `Comparison refused: ${diff.reason}.`,
    };
  }
  if (afterCoverage === 'blocked') {
    return {
      tone: 'blocked',
      label: 'Blocked — evidence unavailable',
      detail: `Current run coverage is blocked (${diff.summary.coverageLost} coverage lost, ${diff.summary.notComparable} not comparable). Lost coverage is never a recovery.`,
    };
  }
  if (afterCoverage === 'unreachable') {
    return {
      tone: 'unreachable',
      label: 'Unreachable — evidence unavailable',
      detail: `Current run was unreachable (${diff.summary.coverageLost} coverage lost, ${diff.summary.notComparable} not comparable). Unreachable checks are never a recovery.`,
    };
  }
  const hasIncomplete =
    diff.summary.coverageLost > 0 ||
    diff.summary.notComparable > 0 ||
    unchangedUnknown > 0 ||
    (afterCoverage !== undefined && afterCoverage !== 'complete');
  if (hasIncomplete) {
    const priorNote =
      priorFailureUnresolvedCount > 0
        ? ` ${priorFailureUnresolvedCount} prior FAIL item(s) lost coverage and remain unresolved.`
        : '';
    return {
      tone: 'partial',
      label: 'Completed with incomplete evidence',
      detail: `${diff.summary.coverageLost} coverage lost, ${diff.summary.notComparable} not comparable, ${unchangedUnknown} persisting UNKNOWN.${priorNote} Lost coverage is never treated as recovery.`,
    };
  }
  if (diff.summary.regressions > 0) {
    return {
      tone: 'complete',
      label: 'Complete — regressions observed',
      detail: `${diff.summary.regressions} regression(s), ${diff.summary.improvements} improvement(s), ${diff.summary.coverageGained} coverage gained, 0 coverage lost.`,
    };
  }
  if (diff.summary.coverageGained > 0) {
    return {
      tone: 'complete',
      label: 'Complete — changes observed (verify baseline gaps)',
      detail: `${diff.summary.coverageGained} check(s) moved from UNKNOWN/unavailable to observed. Baseline was unavailable, so those transitions are not confirmed fixes.`,
    };
  }
  if (diff.summary.improvements > 0) {
    return {
      tone: 'complete',
      label: 'Complete — improvements observed',
      detail: `${diff.summary.improvements} improvement(s), 0 regressions, 0 coverage lost, 0 UNKNOWN.`,
    };
  }
  if (afterIssues > 0) {
    return {
      tone: 'complete',
      label: 'Complete — persisting issues observed',
      detail: `No status transitions recorded, but ${afterIssues} FAIL/WARN item(s) remain active.`,
    };
  }
  return {
    tone: 'complete',
    label: 'Complete — no issues observed',
    detail: `Comparable run with 0 regressions, 0 coverage lost, 0 not comparable, and 0 active FAIL/WARN items.`,
  };
}

/**
 * Builds a pure, deterministic view model for a single v3 check report.
 */
export function buildCheckViewModel(
  report: CheckReportInput,
  options?: ViewModelOptions,
): ReportViewModel {
  const playbookMap = indexPlaybooks(options?.playbooks);

  let passCount = 0;
  let warnCount = 0;
  let failCount = 0;
  let unknownCount = 0;
  let naCount = 0;

  const attentionItems: ReportItemViewModel[] = [];
  const coverageLostItems: CoverageLostItem[] = [];
  const passing: ReportItemViewModel[] = [];
  const notApplicable: ReportItemViewModel[] = [];
  const existingCauses = new Set<ReportUnknownReason>();

  for (const result of report.results) {
    const domain = checkDomainLabel(result.id);
    const playbook = playbookMap.get(result.id);
    switch (result.status) {
      case 'FAIL':
        failCount += 1;
        attentionItems.push({
          checkId: result.id,
          key: result.key,
          title: result.title,
          domain,
          statusLabel: 'FAIL',
          tone: 'fail',
          evidence: result.evidence,
          ...(playbook ? { playbook } : {}),
        });
        break;
      case 'WARN':
        warnCount += 1;
        attentionItems.push({
          checkId: result.id,
          key: result.key,
          title: result.title,
          domain,
          statusLabel: 'WARN',
          tone: 'warn',
          evidence: result.evidence,
          ...(playbook ? { playbook } : {}),
        });
        break;
      case 'UNKNOWN': {
        unknownCount += 1;
        const cause = inferUnknownReason(
          result.unknownReason,
          result.evidence,
          report.robots?.state,
          report.pages,
        );
        existingCauses.add(cause);
        const meta = CAUSE_METADATA[cause];
        coverageLostItems.push({
          checkId: result.id,
          key: result.key,
          title: result.title,
          domain,
          cause,
          causeLabel: meta.label,
          causeTone: meta.tone,
          statusLabel: 'UNKNOWN',
          detail:
            result.evidence[0] ?? 'Check evidence was unavailable during this static HTTP run.',
          remediation: meta.remediation,
          evidence: result.evidence,
        });
        break;
      }
      case 'PASS':
        passCount += 1;
        passing.push({
          checkId: result.id,
          key: result.key,
          title: result.title,
          domain,
          statusLabel: 'PASS',
          tone: 'pass',
          evidence: result.evidence,
        });
        break;
      case 'NOT_APPLICABLE':
        naCount += 1;
        notApplicable.push({
          checkId: result.id,
          key: result.key,
          title: result.title,
          domain,
          statusLabel: 'NOT APPLICABLE',
          tone: 'na',
          evidence: result.evidence,
        });
        break;
    }
  }

  // Never understate UNKNOWN if summary reports more unavailable checks than rows.
  const effectiveUnknown = Math.max(unknownCount, report.summary.unknown);

  attentionItems.sort((a, b) => {
    const rank = (item: ReportItemViewModel) => (item.tone === 'fail' ? 0 : 1);
    const diff = rank(a) - rank(b);
    return diff !== 0 ? diff : a.checkId - b.checkId;
  });
  coverageLostItems.sort((a, b) => (a.checkId ?? 999) - (b.checkId ?? 999));
  passing.sort((a, b) => a.checkId - b.checkId);
  notApplicable.sort((a, b) => a.checkId - b.checkId);

  const pageSignals = collectPageCoverageSignals(report.pages, report.robots, existingCauses);
  coverageLostItems.push(...pageSignals);

  const coverageBadge = buildCheckCoverageBadge(report.coverage, {
    pass: passCount,
    warn: warnCount,
    fail: failCount,
    unknown: effectiveUnknown,
    notApplicable: naCount,
  });

  const summaryCounters: SummaryCounter[] = [
    { label: 'Fail', value: failCount, tone: 'fail' },
    { label: 'Warn', value: warnCount, tone: 'warn' },
    { label: 'Unknown', value: effectiveUnknown, tone: 'unknown' },
    { label: 'Pass', value: passCount, tone: 'pass' },
    { label: 'Not Applicable', value: naCount, tone: 'na' },
    { label: 'Requests Used', value: report.requestsUsed, tone: 'neutral' },
  ];

  const llmsTxt = buildLlmsTxt(report.llmsTxt);
  const timing = buildTiming(report.timing);
  const customTitle = normalizeCustomTitle(options?.title);
  const notes = normalizeReportNotes(options?.notes);
  const resolvedObservationMode: ReportObservationMode | undefined =
    report.observationMode ?? (report.localMode ? 'local' : undefined);
  const statusDistribution: StatusDistribution = {
    pass: passCount,
    warn: warnCount,
    fail: failCount,
    unknown: effectiveUnknown,
    notApplicable: naCount,
    total: passCount + warnCount + failCount + effectiveUnknown + naCount,
  };

  return {
    mode: 'check',
    title: `CrawlVet Check Report — ${report.domain}`,
    ...(customTitle !== undefined ? { customTitle } : {}),
    ...(notes !== undefined ? { notes } : {}),
    subtitle:
      resolvedObservationMode === 'local-files'
        ? `Offline local-files diagnostic (${report.effectiveProfile} profile)`
        : `Public static-HTTP diagnostic (${report.effectiveProfile} profile)`,
    domain: report.domain,
    target: report.target,
    checkedAt: report.checkedAt,
    profile: report.profile,
    effectiveProfile: report.effectiveProfile,
    ...(resolvedObservationMode !== undefined ? { observationMode: resolvedObservationMode } : {}),
    requestsUsed: report.requestsUsed,
    maxRequests: report.maxRequests,
    ...(report.checkSetVersion ? { checkSetVersion: report.checkSetVersion } : {}),
    ...(report.checkerVersion ? { checkerVersion: report.checkerVersion } : {}),
    ...(options?.label ? { label: options.label } : {}),
    ...(options?.synthetic ? { synthetic: true } : {}),
    coverageBadge,
    summaryCounters,
    statusDistribution,
    attentionItems,
    coverageLostItems,
    botMatrix: buildCheckBotMatrix(report.robots?.bots, report.robots?.traces),
    ...(llmsTxt ? { llmsTxt } : {}),
    pageChanges: [],
    ...(timing ? { timing } : {}),
    otherItems: {
      improvements: [],
      coverageGained: [],
      unchanged: [],
      passing,
      notApplicable,
      notComparable: [],
    },
    methodologyNotes: METHODOLOGY_NOTES,
  };
}

/**
 * Builds a pure, deterministic view model for a before/after report diff.
 */
export function buildDiffViewModel(
  diff: ReportDiffInput,
  options?: ViewModelOptions,
): ReportViewModel {
  const playbookMap = indexPlaybooks(options?.playbooks);
  const beforeReport = options?.beforeReport ?? diff.beforeReport;
  const afterReport = options?.afterReport ?? diff.afterReport;

  const beforeResults = new Map<number, ReportCheckResultInput>();
  for (const r of beforeReport?.results ?? []) beforeResults.set(r.id, r);
  const afterResults = new Map<number, ReportCheckResultInput>();
  for (const r of afterReport?.results ?? []) afterResults.set(r.id, r);

  const attentionItems: ReportItemViewModel[] = [];
  const coverageLostItems: CoverageLostItem[] = [];
  const improvements: ReportItemViewModel[] = [];
  const coverageGained: ReportItemViewModel[] = [];
  const unchanged: ReportItemViewModel[] = [];
  const notComparable: ReportItemViewModel[] = [];
  const existingCauses = new Set<ReportUnknownReason>();

  let unchangedUnknown = 0;
  let afterIssues = 0;
  let priorFailureUnresolvedCount = 0;

  for (const change of diff.changes) {
    const domain = checkDomainLabel(change.checkId);
    const beforeResult = beforeResults.get(change.checkId);
    const afterResult = afterResults.get(change.checkId);
    const beforeEvidence = change.beforeEvidence ?? beforeResult?.evidence;
    const afterEvidence = change.afterEvidence ?? afterResult?.evidence;
    const evidence = afterEvidence ?? beforeEvidence ?? [];
    const playbook = playbookMap.get(change.checkId);

    if (change.to === 'FAIL' || change.to === 'WARN') {
      afterIssues += 1;
    }

    switch (change.classification) {
      case 'REGRESSION':
        attentionItems.push({
          checkId: change.checkId,
          key: change.key,
          title: change.title,
          domain,
          statusLabel: `REGRESSION (${change.from} \u2192 ${change.to})`,
          tone: change.to === 'FAIL' ? 'fail' : 'warn',
          classification: change.classification,
          from: change.from,
          to: change.to,
          evidence,
          ...(beforeEvidence ? { beforeEvidence } : {}),
          ...(afterEvidence ? { afterEvidence } : {}),
          reason: change.reason,
          ...(playbook ? { playbook } : {}),
        });
        break;
      case 'COVERAGE_LOST': {
        const priorFailureUnresolved = change.priorFailureUnresolved ?? change.from === 'FAIL';
        if (priorFailureUnresolved) priorFailureUnresolvedCount += 1;
        const cause = inferUnknownReason(
          change.unknownReason ?? afterResult?.unknownReason,
          [change.reason, ...evidence],
          afterReport?.robots?.state,
          afterReport?.pages,
        );
        existingCauses.add(cause);
        const meta = CAUSE_METADATA[cause];
        const hasUnresolvedNote = /unresolved/i.test(change.reason);
        coverageLostItems.push({
          checkId: change.checkId,
          key: change.key,
          title: change.title,
          domain,
          cause,
          causeLabel: meta.label,
          causeTone: meta.tone,
          statusLabel: `COVERAGE LOST (${change.from} \u2192 ${change.to})`,
          from: change.from,
          to: change.to,
          detail:
            priorFailureUnresolved && !hasUnresolvedNote
              ? `${change.reason} Prior failure remains unresolved.`
              : change.reason,
          remediation: meta.remediation,
          evidence: afterEvidence ?? beforeEvidence ?? [],
          ...(priorFailureUnresolved ? { priorFailureUnresolved: true } : {}),
        });
        break;
      }
      case 'IMPROVEMENT':
        improvements.push({
          checkId: change.checkId,
          key: change.key,
          title: change.title,
          domain,
          statusLabel: `IMPROVEMENT (${change.from} \u2192 ${change.to})`,
          tone: 'pass',
          classification: change.classification,
          from: change.from,
          to: change.to,
          evidence,
          ...(beforeEvidence ? { beforeEvidence } : {}),
          ...(afterEvidence ? { afterEvidence } : {}),
          reason: change.reason,
        });
        break;
      case 'COVERAGE_GAINED': {
        const isUnverifiedPass = change.from === 'UNKNOWN' && change.to === 'PASS';
        const item: ReportItemViewModel = {
          checkId: change.checkId,
          key: change.key,
          title: change.title,
          domain,
          statusLabel: isUnverifiedPass
            ? 'UNVERIFIED BASELINE (UNKNOWN \u2192 PASS)'
            : `COVERAGE GAINED (${change.from} \u2192 ${change.to})`,
          tone: change.to === 'FAIL' ? 'fail' : change.to === 'WARN' ? 'warn' : 'unknown',
          classification: change.classification,
          from: change.from,
          to: change.to,
          evidence,
          ...(beforeEvidence ? { beforeEvidence } : {}),
          ...(afterEvidence ? { afterEvidence } : {}),
          reason: isUnverifiedPass
            ? `${change.reason} Baseline was UNKNOWN, so this observation is not verified as a fix or recovery.`
            : change.reason,
          ...(change.from === 'UNKNOWN' ? { unverifiedBaseline: true } : {}),
          ...(playbook && (change.to === 'FAIL' || change.to === 'WARN') ? { playbook } : {}),
        };
        coverageGained.push(item);
        if (change.to === 'FAIL' || change.to === 'WARN') {
          attentionItems.push({
            ...item,
            statusLabel: `NEWLY OBSERVED ${change.to} (was ${change.from})`,
          });
        }
        break;
      }
      case 'UNCHANGED':
        if (change.to === 'UNKNOWN') {
          unchangedUnknown += 1;
          const cause = inferUnknownReason(
            change.unknownReason ?? afterResult?.unknownReason ?? beforeResult?.unknownReason,
            [change.reason, ...evidence],
            afterReport?.robots?.state,
            afterReport?.pages,
          );
          existingCauses.add(cause);
          const meta = CAUSE_METADATA[cause];
          coverageLostItems.push({
            checkId: change.checkId,
            key: change.key,
            title: change.title,
            domain,
            cause,
            causeLabel: meta.label,
            causeTone: meta.tone,
            statusLabel: 'PERSISTING UNKNOWN',
            from: change.from,
            to: change.to,
            detail: 'Evidence remained unavailable across both runs. UNKNOWN is never PASS.',
            remediation: meta.remediation,
            evidence,
          });
        } else if (change.to === 'FAIL' || change.to === 'WARN') {
          attentionItems.push({
            checkId: change.checkId,
            key: change.key,
            title: change.title,
            domain,
            statusLabel: `PERSISTING ${change.to}`,
            tone: change.to === 'FAIL' ? 'fail' : 'warn',
            classification: change.classification,
            from: change.from,
            to: change.to,
            evidence,
            ...(beforeEvidence ? { beforeEvidence } : {}),
            ...(afterEvidence ? { afterEvidence } : {}),
            reason: change.reason,
            ...(playbook ? { playbook } : {}),
          });
        }
        unchanged.push({
          checkId: change.checkId,
          key: change.key,
          title: change.title,
          domain,
          statusLabel: `UNCHANGED (${change.to})`,
          tone: statusTone(change.to),
          classification: change.classification,
          from: change.from,
          to: change.to,
          evidence,
          ...(beforeEvidence ? { beforeEvidence } : {}),
          ...(afterEvidence ? { afterEvidence } : {}),
          reason: change.reason,
        });
        break;
      case 'NOT_COMPARABLE':
        notComparable.push({
          checkId: change.checkId,
          key: change.key,
          title: change.title,
          domain,
          statusLabel: `NOT COMPARABLE (${change.from} \u2192 ${change.to})`,
          tone: 'unknown',
          classification: change.classification,
          from: change.from,
          to: change.to,
          evidence,
          ...(beforeEvidence ? { beforeEvidence } : {}),
          ...(afterEvidence ? { afterEvidence } : {}),
          reason: change.reason,
        });
        break;
    }
  }

  const attentionRank = (item: ReportItemViewModel): number => {
    if (item.classification === 'REGRESSION') return item.tone === 'fail' ? 0 : 1;
    if (item.classification === 'COVERAGE_GAINED') return item.tone === 'fail' ? 2 : 3;
    return item.tone === 'fail' ? 4 : 5;
  };
  attentionItems.sort((a, b) => {
    const rankDiff = attentionRank(a) - attentionRank(b);
    return rankDiff !== 0 ? rankDiff : a.checkId - b.checkId;
  });

  const pageSignals = collectPageCoverageSignals(
    afterReport?.pages,
    afterReport?.robots,
    existingCauses,
  );
  coverageLostItems.push(...pageSignals);

  const afterCoverage = afterReport?.coverage ?? diff.coverage;
  const coverageBadge = buildDiffCoverageBadge(
    diff,
    afterCoverage,
    unchangedUnknown,
    afterIssues,
    priorFailureUnresolvedCount,
  );

  const summaryCounters: SummaryCounter[] = [
    { label: 'Regressions', value: diff.summary.regressions, tone: 'fail' },
    { label: 'Coverage Lost', value: diff.summary.coverageLost, tone: 'unknown' },
    { label: 'Improvements', value: diff.summary.improvements, tone: 'pass' },
    { label: 'Coverage Gained', value: diff.summary.coverageGained, tone: 'neutral' },
    { label: 'Unchanged', value: diff.summary.unchanged, tone: 'na' },
    { label: 'Not Comparable', value: diff.summary.notComparable, tone: 'warn' },
  ];

  const profile = afterReport?.profile ?? diff.profile ?? 'auto';
  const effectiveProfile = afterReport?.effectiveProfile ?? diff.effectiveProfile ?? 'unknown';
  const requestsUsed = afterReport?.requestsUsed ?? diff.requestsUsed;
  const maxRequests = afterReport?.maxRequests ?? diff.maxRequests;
  const llmsTxt = buildLlmsTxt(afterReport?.llmsTxt ?? diff.llmsTxt);
  const beforeTiming = buildTiming(beforeReport?.timing ?? diff.beforeTiming);
  const timing = buildTiming(afterReport?.timing ?? diff.afterTiming ?? diff.timing);
  const label = options?.label ?? diff.label;
  const domain = diff.domain || afterReport?.domain || beforeReport?.domain || 'unknown';
  const customTitle = normalizeCustomTitle(options?.title);
  const notes = normalizeReportNotes(options?.notes);

  const countFromReport = (rep: CheckReportInput | undefined): StatusDistribution | undefined => {
    if (!rep) return undefined;
    let pass = 0;
    let warn = 0;
    let fail = 0;
    let unknown = 0;
    let notApplicable = 0;
    for (const r of rep.results) {
      if (r.status === 'PASS') pass += 1;
      else if (r.status === 'WARN') warn += 1;
      else if (r.status === 'FAIL') fail += 1;
      else if (r.status === 'UNKNOWN') unknown += 1;
      else if (r.status === 'NOT_APPLICABLE') notApplicable += 1;
    }
    const effUnk = Math.max(unknown, rep.summary.unknown);
    return {
      pass,
      warn,
      fail,
      unknown: effUnk,
      notApplicable,
      total: pass + warn + fail + effUnk + notApplicable,
    };
  };

  const countFromDiffField = (field: 'from' | 'to'): StatusDistribution | undefined => {
    if (diff.changes.length === 0) return undefined;
    let pass = 0;
    let warn = 0;
    let fail = 0;
    let unknown = 0;
    let notApplicable = 0;
    for (const ch of diff.changes) {
      const s = ch[field];
      if (s === 'PASS') pass += 1;
      else if (s === 'WARN') warn += 1;
      else if (s === 'FAIL') fail += 1;
      else if (s === 'UNKNOWN') unknown += 1;
      else if (s === 'NOT_APPLICABLE') notApplicable += 1;
    }
    return {
      pass,
      warn,
      fail,
      unknown,
      notApplicable,
      total: pass + warn + fail + unknown + notApplicable,
    };
  };

  const beforeStatusDistribution = countFromReport(beforeReport) ?? countFromDiffField('from');
  const statusDistribution = countFromReport(afterReport) ?? countFromDiffField('to');
  const diffDeltas: DiffDeltaBadges = {
    regressions: diff.summary.regressions,
    coverageLost: diff.summary.coverageLost,
    improvements: diff.summary.improvements,
    coverageGained: diff.summary.coverageGained,
    unchanged: diff.summary.unchanged,
    notComparable: diff.summary.notComparable,
  };
  const beforeObservationMode: ReportObservationMode | undefined =
    beforeReport?.observationMode ?? (beforeReport?.localMode ? 'local' : undefined);
  const afterObservationMode: ReportObservationMode | undefined =
    afterReport?.observationMode ??
    (afterReport?.localMode ? 'local' : undefined) ??
    diff.observationMode;
  const observationMode = afterObservationMode ?? beforeObservationMode;

  return {
    mode: 'diff',
    title: `CrawlVet Diff Report — ${domain}`,
    ...(customTitle !== undefined ? { customTitle } : {}),
    ...(notes !== undefined ? { notes } : {}),
    subtitle: diff.comparable
      ? observationMode === 'local-files'
        ? 'Before / after offline local-files comparison'
        : 'Before / after static-HTTP comparison'
      : `Before / after comparison refused (${diff.reason})`,
    domain,
    ...(afterReport?.target ? { target: afterReport.target } : {}),
    beforeCheckedAt: diff.beforeCheckedAt,
    afterCheckedAt: diff.afterCheckedAt,
    profile,
    effectiveProfile,
    ...(observationMode !== undefined ? { observationMode } : {}),
    ...(beforeObservationMode !== undefined ? { beforeObservationMode } : {}),
    ...(afterObservationMode !== undefined ? { afterObservationMode } : {}),
    ...(requestsUsed !== undefined ? { requestsUsed } : {}),
    ...(maxRequests !== undefined ? { maxRequests } : {}),
    ...(afterReport?.checkSetVersion ? { checkSetVersion: afterReport.checkSetVersion } : {}),
    ...(afterReport?.checkerVersion ? { checkerVersion: afterReport.checkerVersion } : {}),
    ...(label ? { label } : {}),
    ...(options?.synthetic ? { synthetic: true } : {}),
    comparable: diff.comparable,
    comparableReason: diff.reason,
    coverageBadge,
    summaryCounters,
    ...(statusDistribution !== undefined ? { statusDistribution } : {}),
    ...(beforeStatusDistribution !== undefined ? { beforeStatusDistribution } : {}),
    diffDeltas,
    attentionItems,
    coverageLostItems,
    botMatrix: buildDiffBotMatrix(
      beforeReport?.robots?.bots,
      afterReport?.robots?.bots,
      diff.bots,
      diff.botChanges,
      beforeReport?.robots?.traces,
      afterReport?.robots?.traces,
    ),
    ...(llmsTxt ? { llmsTxt } : {}),
    pageChanges: diff.pageChanges,
    ...(timing ? { timing } : {}),
    ...(beforeTiming ? { beforeTiming } : {}),
    otherItems: {
      improvements,
      coverageGained,
      unchanged,
      passing: [],
      notApplicable: [],
      notComparable,
    },
    methodologyNotes: METHODOLOGY_NOTES,
  };
}

import type { CheckId, CheckStatus } from '@crawlvet/core';
import type { BotMatrixEntry } from './bots.ts';
import type { LlmsTxtStatus } from './llms.ts';
import type { RobotsDecisionTrace } from './parsers/robots-txt-analysis.ts';

/**
 * Checker v3 report shapes — the machine contract shared by the CLI, MCP and website
 * consumers. Evidence is sanitized upstream (no query strings, no page bodies, publisher
 * IDs last-4 only).
 */

export type { CheckStatus } from '@crawlvet/core';

/** JSON schema version emitted by Checker v3 reports. */
export const SCHEMA_VERSION = '3' as const;
/** Ruleset version identifying check evaluation semantics. */
export const RULES_VERSION = '3' as const;
/** Semantic version of the Checker engine. */
export const CHECKER_VERSION = '3.0.0';
/** Hard etiquette limit: physical requests per target per run. */
export const MAX_REQUESTS_PER_RUN = 10 as const;

/** Target check profile controlling monetization gating and CI policy defaults. */
export type CheckProfile = 'auto' | 'saas' | 'publisher' | 'docs' | 'ci';

/** Environment mode in which a report was observed (`public` internet, `local` loopback, or `local-files` static build directory). */
export type ObservationMode = 'public' | 'local' | 'local-files';

/** Single HTTP redirect hop recorded by the fetcher with query strings stripped. */
export type RedirectHop = {
  url: string;
  status: number;
  location?: string;
  temporary: boolean;
  protocolDowngrade?: boolean;
};

/** Conflict detected across `X-Robots-Tag`, `<meta name="robots">`, or `robots.txt` directives. */
export type RobotsDirectiveConflict = {
  kind: 'header_vs_meta_noindex' | 'header_vs_meta_nofollow' | 'robots_txt_blocks_noindex';
  headerValue?: string;
  metaValue?: string;
  effectiveDirective: string;
  detail: string;
};

/** Summary of `<link rel="alternate" hreflang="...">` annotations observed on a page. */
export type HreflangSummary = {
  count: number;
  hasSelfRef: boolean;
  hasXDefault: boolean;
  invalidCodes: string[];
  invalidHrefs: number;
};

/** Machine-readable reason why a check returned `UNKNOWN`. */
export type UnknownReason =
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

/** Outcome and sanitized evidence for one registered check (`id` 1..20). */
export type CheckResult = {
  id: CheckId;
  key: string;
  title: string;
  status: CheckStatus;
  evidence: string[];
  unknownReason?: UnknownReason;
  whitelistCandidate?: boolean;
};

/** Staged single-vantage HTTP socket and TTFB breakdown in milliseconds. */
export type TimingBreakdown = {
  dnsMs?: number;
  tcpMs?: number;
  tlsMs?: number;
  serverTtfbMs?: number;
  totalTtfbMs?: number;
};

/** Sanitized metadata extracted from one sampled page (no raw HTML bodies or query strings). */
export type ReportPage = {
  requested: string;
  finalUrl?: string;
  status?: number;
  fetched: boolean;
  robotsBlocked?: boolean;
  challenge?: boolean;
  paywall?: boolean;
  challengeVendor?: string;
  hasNoindex?: boolean;
  xRobotsTag?: string;
  metaRobots?: string;
  robotsConflicts?: RobotsDirectiveConflict[];
  redirectHops?: RedirectHop[];
  canonical?: { href: string; sameHost: boolean; selfReferencing: boolean } | null;
  adsenseScript?: boolean;
  publisherIdsLast4?: string[];
  ga4Ids?: string[];
  gtmIds?: string[];
  adNetworks?: string[];
  jsonLdTypes?: string[];
  jsonLdErrors?: string[];
  hreflang?: HreflangSummary;
  contentSignal?: string;
  mayNeedJavaScript?: boolean;
  bytes?: number;
  timing?: TimingBreakdown;
};

/** High-level fetch and parse outcome for `/robots.txt`. */
export type RobotsState =
  | 'parsed'
  | 'empty_200'
  | 'allow_all_404'
  | 'waf'
  | 'paywall'
  | 'malformed'
  | 'error'
  | 'skipped_budget';

/** Summary of `/robots.txt` status, 10-bot matrix, root decision traces, and parser warnings. */
export type ReportRobots = {
  fetched: boolean;
  status?: number;
  state?: RobotsState;
  ourFetchAllowedHome?: boolean;
  googlebotAllowedHome?: boolean;
  sitemaps?: string[];
  bots?: BotMatrixEntry[];
  traces?: RobotsDecisionTrace[];
  warnings?: string[];
};

/** Summary of `/ads.txt` reachability, managed redirect host, and seller-line counts. */
export type ReportAdsTxt = {
  fetched: boolean;
  present: boolean;
  status?: number;
  managedRedirect?: string;
  recordCount?: number;
  issueCount?: number;
};

/** Summary of HTTP-to-HTTPS and apex/www host canonicalization probes. */
export type ReportCanonicalization = {
  inputHost: string;
  canonicalHost?: string;
  http: string;
  alternate: string;
};

/** Summary of optional non-scored `/llms.txt` discovery probe. */
export type ReportLlmsTxt = {
  checked: boolean;
  status: LlmsTxtStatus;
  httpStatus?: number;
  url?: string;
  bytes?: number;
  title?: string;
  linkCount?: number;
  linkedFromHome?: boolean;
};

/** Complete Checker v3 machine-readable report emitted by `checkTarget` and `checkDirectory`. */
export type CheckReport = {
  schemaVersion: '3';
  checkSetVersion: 'v3';
  checkerVersion: string;
  rulesVersion: '3';
  checkedAt: string;
  target: string;
  domain: string;
  targetPath: string;
  profile: CheckProfile;
  effectiveProfile: Exclude<CheckProfile, 'auto'>;
  observationMode?: ObservationMode;
  userAgent: string;
  requestsUsed: number;
  maxRequests: 10;
  coverage: 'complete' | 'partial' | 'blocked' | 'unreachable';
  timing?: TimingBreakdown;
  summary: {
    total: 20;
    observed: number;
    pass: number;
    warn: number;
    fail: number;
    unknown: number;
    notApplicable: number;
    attention: number;
  };
  results: CheckResult[];
  pages: ReportPage[];
  robots: ReportRobots;
  adsTxt: ReportAdsTxt;
  llmsTxt: ReportLlmsTxt;
  canonicalization: ReportCanonicalization;
};

/**
 * Serialize a `CheckReport` as formatted UTF-8 JSON with a trailing newline.
 *
 * @param report - Completed `CheckReport` to serialize.
 * @returns Pretty-printed JSON string.
 */
export function toJson(report: CheckReport): string {
  return `${JSON.stringify(report, null, 2)}\n`;
}

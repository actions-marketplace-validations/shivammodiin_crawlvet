import type { CheckId, CheckStatus } from '@crawlvet/core';
import type { BotMatrixEntry } from './bots.ts';
import type { LlmsTxtStatus } from './llms.ts';

/**
 * Checker v3 report shapes — the machine contract shared by the CLI, MCP and website
 * consumers. Evidence is sanitized upstream (no query strings, no page bodies, publisher
 * IDs last-4 only).
 */

export type { CheckStatus } from '@crawlvet/core';

export const SCHEMA_VERSION = '3' as const;
export const RULES_VERSION = '3' as const;
export const CHECKER_VERSION = '3.0.0';
/** Hard etiquette limit: physical requests per target per run. */
export const MAX_REQUESTS_PER_RUN = 10 as const;

export type CheckProfile = 'auto' | 'saas' | 'publisher' | 'docs' | 'ci';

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

export type CheckResult = {
  id: CheckId;
  key: string;
  title: string;
  status: CheckStatus;
  evidence: string[];
  unknownReason?: UnknownReason;
  whitelistCandidate?: boolean;
};

export type TimingBreakdown = {
  dnsMs?: number;
  tcpMs?: number;
  tlsMs?: number;
  serverTtfbMs?: number;
  totalTtfbMs?: number;
};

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
  canonical?: { href: string; sameHost: boolean; selfReferencing: boolean } | null;
  adsenseScript?: boolean;
  publisherIdsLast4?: string[];
  ga4Ids?: string[];
  gtmIds?: string[];
  adNetworks?: string[];
  jsonLdTypes?: string[];
  mayNeedJavaScript?: boolean;
  bytes?: number;
  timing?: TimingBreakdown;
};

export type RobotsState =
  | 'parsed'
  | 'empty_200'
  | 'allow_all_404'
  | 'waf'
  | 'paywall'
  | 'malformed'
  | 'error'
  | 'skipped_budget';

export type ReportRobots = {
  fetched: boolean;
  status?: number;
  state?: RobotsState;
  ourFetchAllowedHome?: boolean;
  googlebotAllowedHome?: boolean;
  sitemaps?: string[];
  bots?: BotMatrixEntry[];
};

export type ReportAdsTxt = {
  fetched: boolean;
  present: boolean;
  status?: number;
  managedRedirect?: string;
  recordCount?: number;
  issueCount?: number;
};

export type ReportCanonicalization = {
  inputHost: string;
  canonicalHost?: string;
  http: string;
  alternate: string;
};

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

export function toJson(report: CheckReport): string {
  return `${JSON.stringify(report, null, 2)}\n`;
}

/**
 * Pure, zero-I/O before/after comparator for v3 check reports.
 *
 * The diff deliberately avoids claims about causes. Every entry is a classification of observed
 * status or page metadata transitions, and lost coverage is never presented as a recovery.
 */
import type { CheckId, CheckStatus } from '@crawlvet/core';

/** JSON schema version emitted by before/after {@link ReportDiff} outputs. */
export const DIFF_SCHEMA_VERSION = '1' as const;

/** Classification of a check status transition between a baseline and current report. */
export type DiffClass =
  | 'REGRESSION'
  | 'IMPROVEMENT'
  | 'COVERAGE_LOST'
  | 'COVERAGE_GAINED'
  | 'UNCHANGED'
  | 'NOT_COMPARABLE';

/** Per-check transition record emitted in {@link ReportDiff.changes}. */
export interface CheckDiffEntry {
  readonly checkId: CheckId;
  readonly key: string;
  readonly title: string;
  readonly classification: DiffClass;
  readonly from: CheckStatus;
  readonly to: CheckStatus;
  readonly reason: string;
  readonly priorFailureUnresolved?: boolean;
}

/** Per-page field transition record emitted in {@link ReportDiff.pageChanges}. */
export interface PageDiffEntry {
  readonly url: string;
  readonly field:
    | 'status'
    | 'noindex'
    | 'canonical'
    | 'ad-script'
    | 'analytics-presence'
    | 'challenge';
  readonly classification:
    | 'REGRESSION'
    | 'IMPROVEMENT'
    | 'COVERAGE_LOST'
    | 'COVERAGE_GAINED'
    | 'NOT_COMPARABLE';
  readonly from: string;
  readonly to: string;
  readonly reason: string;
}

/** Structured before/after comparison result returned by {@link compareReports}. */
export interface ReportDiff {
  readonly schemaVersion: '1';
  readonly label?: string;
  readonly comparable: boolean;
  readonly reason:
    | 'COMPARABLE'
    | 'DOMAIN_MISMATCH'
    | 'SCHEMA_MISMATCH'
    | 'CHECK_SET_MISMATCH'
    | 'OBSERVATION_MODE_MISMATCH'
    | 'INVALID_REPORT';
  readonly domain: string;
  readonly beforeCheckedAt: string;
  readonly afterCheckedAt: string;
  readonly summary: {
    readonly total: number;
    readonly regressions: number;
    readonly improvements: number;
    readonly coverageLost: number;
    readonly coverageGained: number;
    readonly unchanged: number;
    readonly notComparable: number;
  };
  readonly changes: readonly CheckDiffEntry[];
  readonly pageChanges: readonly PageDiffEntry[];
  readonly botChanges: readonly {
    readonly bot: string;
    readonly from: boolean | null;
    readonly to: boolean | null;
    readonly classification: 'REGRESSION' | 'IMPROVEMENT' | 'COVERAGE_LOST' | 'COVERAGE_GAINED';
  }[];
}

export type DiffableCheckProfile = 'auto' | 'saas' | 'publisher' | 'docs' | 'ci';
export type DiffableEffectiveProfile = Exclude<DiffableCheckProfile, 'auto'>;
export type DiffableCoverageState = 'complete' | 'partial' | 'blocked' | 'unreachable';
export type DiffableUnknownReason =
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
export type DiffableBotGroup = 'search_ad' | 'ai_search' | 'ai_training';
export type DiffableLlmsTxtStatus =
  | 'valid_markdown'
  | '404'
  | 'soft_404_html'
  | 'waf'
  | 'paywall'
  | 'error'
  | 'skipped_budget'
  | 'not_checked';
export type DiffableRobotsState =
  | 'parsed'
  | 'empty_200'
  | 'allow_all_404'
  | 'waf'
  | 'paywall'
  | 'malformed'
  | 'error'
  | 'skipped_budget';

export interface DiffableTimingBreakdown {
  readonly dnsMs?: number;
  readonly tcpMs?: number;
  readonly tlsMs?: number;
  readonly serverTtfbMs?: number;
  readonly totalTtfbMs?: number;
}

export interface DiffableCanonical {
  readonly href?: string;
  readonly sameHost?: boolean;
  readonly selfReferencing?: boolean;
}

export interface DiffableCheckResult {
  readonly id: CheckId;
  readonly key: string;
  readonly title: string;
  readonly status: CheckStatus;
  readonly evidence: readonly string[];
  readonly unknownReason?: DiffableUnknownReason;
  readonly whitelistCandidate?: boolean;
}

export interface DiffablePage {
  readonly requested: string;
  readonly finalUrl?: string;
  readonly status?: number;
  readonly fetched: boolean;
  readonly robotsBlocked?: boolean;
  readonly challenge?: boolean;
  readonly paywall?: boolean;
  readonly challengeVendor?: string;
  readonly hasNoindex?: boolean;
  readonly canonical?: string | DiffableCanonical | null;
  readonly adsenseScript?: boolean;
  readonly publisherIdsLast4?: readonly string[];
  readonly ga4Ids?: readonly string[];
  readonly gtmIds?: readonly string[];
  readonly adNetworks?: readonly string[];
  readonly jsonLdTypes?: readonly string[];
  readonly mayNeedJavaScript?: boolean;
  readonly bytes?: number;
  readonly timing?: DiffableTimingBreakdown;
  // Tolerated aliases from earlier report drafts; the v3 checker emits the fields above.
  readonly url?: string;
  readonly noindex?: boolean;
  readonly adScript?: boolean;
  readonly adScriptSeen?: boolean;
  readonly analyticsPresent?: boolean;
  readonly analyticsPresence?: boolean;
  readonly hasAnalytics?: boolean;
  readonly analytics?: boolean | Readonly<Record<string, unknown>>;
}

export interface DiffableBot {
  readonly bot: string;
  readonly group?: DiffableBotGroup;
  readonly allowedHome: boolean | null;
  readonly allowedPaths?: Readonly<Record<string, boolean | null>>;
}

/** Winning `Allow` or `Disallow` rule line in a diffable `robots.txt` trace. */
export interface DiffableRobotsWinningRule {
  readonly directive: 'Allow' | 'Disallow';
  readonly pattern: string;
  readonly line: number;
}

/** Per-bot `robots.txt` decision trace preserved on diffable check reports. */
export interface DiffableRobotsTrace {
  readonly bot: string;
  readonly path: string;
  readonly allowed: boolean;
  readonly matchedGroup: string | null;
  readonly matchedGroupLine: number | null;
  readonly winningRule: DiffableRobotsWinningRule | null;
  readonly reason: string;
}

export interface DiffableRobots {
  readonly fetched?: boolean;
  readonly status?: number;
  readonly state?: DiffableRobotsState;
  readonly ourFetchAllowedHome?: boolean;
  readonly googlebotAllowedHome?: boolean;
  readonly sitemaps?: readonly string[];
  readonly bots?: readonly DiffableBot[];
  readonly traces?: readonly DiffableRobotsTrace[];
  readonly warnings?: readonly string[];
}

export interface DiffableAdsTxt {
  readonly fetched: boolean;
  readonly present: boolean;
  readonly status?: number;
  readonly managedRedirect?: string;
  readonly recordCount?: number;
  readonly issueCount?: number;
}

export interface DiffableCanonicalization {
  readonly inputHost: string;
  readonly canonicalHost?: string;
  readonly http: string;
  readonly alternate: string;
}

export interface DiffableLlmsTxt {
  readonly checked: boolean;
  readonly status: DiffableLlmsTxtStatus;
  readonly httpStatus?: number;
  readonly url?: string;
  readonly bytes?: number;
  readonly title?: string;
  readonly linkCount?: number;
  readonly linkedFromHome?: boolean;
}

/**
 * Structural mirror of `@crawlvet/checker`'s CheckReport v3. schemaVersion and checkSetVersion are
 * typed as strings so mismatch fixtures remain type-safe while real reports narrow to literals.
 */
export interface CheckReportLike {
  readonly schemaVersion: string;
  readonly checkSetVersion: string;
  readonly checkerVersion: string;
  readonly rulesVersion: string;
  readonly checkedAt: string;
  readonly target: string;
  readonly domain: string;
  readonly targetPath: string;
  readonly profile: DiffableCheckProfile;
  readonly effectiveProfile: DiffableEffectiveProfile;
  readonly localMode?: boolean;
  readonly observationMode?: 'public' | 'local' | 'local-files' | (string & {});
  readonly userAgent: string;
  readonly requestsUsed: number;
  readonly maxRequests: 10;
  readonly coverage: DiffableCoverageState;
  readonly timing?: DiffableTimingBreakdown;
  readonly summary: {
    readonly total: 20;
    readonly observed: number;
    readonly pass: number;
    readonly warn: number;
    readonly fail: number;
    readonly unknown: number;
    readonly notApplicable: number;
    readonly attention: number;
  };
  readonly results: readonly DiffableCheckResult[];
  readonly pages: readonly DiffablePage[];
  readonly robots: DiffableRobots;
  readonly adsTxt: DiffableAdsTxt;
  readonly llmsTxt: DiffableLlmsTxt;
  readonly canonicalization: DiffableCanonicalization;
}

/** Alias for {@link CheckReportLike} accepted by {@link compareReports}. */
export type DiffableCheckReport = CheckReportLike;

type PageField = PageDiffEntry['field'];
type PageClassification = PageDiffEntry['classification'];
type BotChange = ReportDiff['botChanges'][number];
type NotComparableReason = Exclude<ReportDiff['reason'], 'COMPARABLE'>;

const REQUIRED_CHECK_IDS: readonly number[] = Array.from({ length: 20 }, (_, index) => index + 1);

const CHECK_STATUSES: readonly string[] = ['PASS', 'WARN', 'FAIL', 'UNKNOWN', 'NOT_APPLICABLE'];

const OBSERVED_STATUSES: readonly CheckStatus[] = ['PASS', 'WARN', 'FAIL'];

const STATUS_SEVERITY: Readonly<Partial<Record<CheckStatus, number>>> = {
  PASS: 0,
  WARN: 1,
  FAIL: 2,
};

const PAGE_FIELDS: readonly PageField[] = [
  'status',
  'noindex',
  'canonical',
  'ad-script',
  'analytics-presence',
  'challenge',
];

const CANONICAL_RANK: Readonly<Record<string, number>> = {
  self: 0,
  'same-origin-other': 1,
  none: 2,
  'off-origin': 2,
  invalid: 3,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCheckStatus(value: unknown): value is CheckStatus {
  return typeof value === 'string' && CHECK_STATUSES.includes(value);
}

function isObservedStatus(status: CheckStatus): boolean {
  return OBSERVED_STATUSES.includes(status);
}

function isValidCheckResult(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if (
    typeof value.id !== 'number' ||
    !Number.isInteger(value.id) ||
    value.id < 1 ||
    value.id > 20
  ) {
    return false;
  }
  if (typeof value.key !== 'string' || value.key.trim() === '') return false;
  if (typeof value.title !== 'string' || value.title.trim() === '') return false;
  if (!isCheckStatus(value.status)) return false;
  if (!Array.isArray(value.evidence) || !value.evidence.every((item) => typeof item === 'string')) {
    return false;
  }
  if (value.unknownReason !== undefined && typeof value.unknownReason !== 'string') return false;
  if (value.whitelistCandidate !== undefined && typeof value.whitelistCandidate !== 'boolean') {
    return false;
  }
  return true;
}

function isValidRobots(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if (value.fetched !== undefined && typeof value.fetched !== 'boolean') return false;
  if (value.bots === undefined) return true;
  if (!Array.isArray(value.bots)) return false;
  return value.bots.every((entry) => {
    if (!isRecord(entry)) return false;
    if (typeof entry.bot !== 'string' || entry.bot.trim() === '') return false;
    if (entry.group !== undefined) {
      if (
        entry.group !== 'search_ad' &&
        entry.group !== 'ai_search' &&
        entry.group !== 'ai_training'
      ) {
        return false;
      }
    }
    const allowedHome = entry.allowedHome;
    return allowedHome === undefined || allowedHome === null || typeof allowedHome === 'boolean';
  });
}

/**
 * Validate that an unknown value satisfies the structural contract of a v3 check report
 * (schema/check-set versions, timestamp, domain, 20 distinct checks, pages, and robots block).
 *
 * @param value - Untrusted input to validate.
 * @returns Type guard confirming `value` is a {@link CheckReportLike}.
 */
export function isValidCheckReport(value: unknown): value is CheckReportLike {
  if (!isRecord(value)) return false;
  if (typeof value.schemaVersion !== 'string' || value.schemaVersion.trim() === '') return false;
  if (typeof value.checkSetVersion !== 'string' || value.checkSetVersion.trim() === '') {
    return false;
  }
  if (typeof value.checkedAt !== 'string' || !Number.isFinite(Date.parse(value.checkedAt))) {
    return false;
  }
  if (typeof value.domain !== 'string' || value.domain.trim() === '') return false;
  if (value.localMode !== undefined && typeof value.localMode !== 'boolean') return false;
  if (
    value.observationMode !== undefined &&
    (typeof value.observationMode !== 'string' || value.observationMode.trim() === '')
  ) {
    return false;
  }
  if (!Array.isArray(value.results) || value.results.length !== REQUIRED_CHECK_IDS.length) {
    return false;
  }
  const ids = new Set<number>();
  for (const result of value.results) {
    if (!isValidCheckResult(result)) return false;
    ids.add(result.id);
  }
  for (const id of REQUIRED_CHECK_IDS) {
    if (!ids.has(id)) return false;
  }
  if (!Array.isArray(value.pages) || !value.pages.every(isRecord)) return false;
  if (!isValidRobots(value.robots)) return false;
  return true;
}

/**
 * Classify a single check status transition from `from` to `to` without treating lost
 * coverage (`UNKNOWN` / `NOT_APPLICABLE`) as a recovery or unverified baselines as confirmed fixes.
 *
 * @param from - Baseline check status.
 * @param to - Current check status.
 * @returns Transition classification, explanation, and optional `priorFailureUnresolved` flag.
 */
export function classifyTransition(
  from: CheckStatus,
  to: CheckStatus,
): { classification: DiffClass; reason: string; priorFailureUnresolved?: boolean } {
  if (!isCheckStatus(from) || !isCheckStatus(to)) {
    return {
      classification: 'NOT_COMPARABLE',
      reason: `Unrecognized status transition from ${String(from)} to ${String(to)}.`,
    };
  }
  if (from === to) {
    return { classification: 'UNCHANGED', reason: `Status remained ${from}.` };
  }
  const fromObserved = isObservedStatus(from);
  const toObserved = isObservedStatus(to);
  if (fromObserved && toObserved) {
    const fromRank = STATUS_SEVERITY[from] ?? 0;
    const toRank = STATUS_SEVERITY[to] ?? 0;
    if (toRank > fromRank) {
      return {
        classification: 'REGRESSION',
        reason: `Observed status moved from ${from} to ${to}.`,
      };
    }
    return {
      classification: 'IMPROVEMENT',
      reason: `Observed status moved from ${from} to ${to}.`,
    };
  }
  if (fromObserved && to === 'UNKNOWN') {
    if (from === 'FAIL') {
      return {
        classification: 'COVERAGE_LOST',
        priorFailureUnresolved: true,
        reason:
          'Prior observed status FAIL is now UNKNOWN; coverage was lost, this change is not a recovery, and the prior failure remains unresolved.',
      };
    }
    return {
      classification: 'COVERAGE_LOST',
      reason: `Prior observed status ${from} is now UNKNOWN; coverage was lost and this change is not a recovery.`,
    };
  }
  if (fromObserved && to === 'NOT_APPLICABLE') {
    return {
      classification: 'COVERAGE_LOST',
      reason: `Prior observed status ${from} is now NOT_APPLICABLE; applicability changed, coverage was lost, and this change is not a recovery.`,
    };
  }
  if (from === 'UNKNOWN' && toObserved) {
    if (to === 'PASS') {
      return {
        classification: 'COVERAGE_GAINED',
        reason: 'Check moved from UNKNOWN to PASS: evidence restored (prior state unverified).',
      };
    }
    return {
      classification: 'COVERAGE_GAINED',
      reason: `Check moved from UNKNOWN to ${to}: newly observed issue (prior state unverified).`,
    };
  }
  if (from === 'NOT_APPLICABLE' && toObserved) {
    return {
      classification: 'COVERAGE_GAINED',
      reason: `Check moved from NOT_APPLICABLE to observed status ${to}; applicability changed and comparison coverage increased.`,
    };
  }
  return {
    classification: 'NOT_COMPARABLE',
    reason: `Status moved from ${from} to ${to}; applicability changed and the two unavailable states are not comparable.`,
  };
}

function isIpv4Loopback(host: string): boolean {
  const parts = host.split('.');
  if (parts.length !== 4 || parts[0] !== '127') return false;
  return parts.every((part) => {
    if (!/^\d{1,3}$/u.test(part)) return false;
    const num = Number(part);
    return num >= 0 && num <= 255;
  });
}

function isLoopbackHost(rawHost: string): boolean {
  const host = rawHost.trim().toLowerCase().replace(/\.+$/u, '');
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (isIpv4Loopback(host)) return true;
  const bare = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
  if (bare === '::1' || bare === '0:0:0:0:0:0:0:1') return true;
  if (bare.startsWith('::ffff:')) {
    const tail = bare.slice('::ffff:'.length);
    if (isIpv4Loopback(tail)) return true;
    const hexMatch = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/u.exec(tail);
    if (hexMatch?.[1] && hexMatch[2]) {
      const hi = Number.parseInt(hexMatch[1], 16);
      return hi >> 8 === 127;
    }
  }
  return false;
}

function resolveObservationMode(report: CheckReportLike): string {
  if (typeof report.observationMode === 'string' && report.observationMode.trim() !== '') {
    return report.observationMode.trim().toLowerCase();
  }
  if (typeof report.localMode === 'boolean') {
    return report.localMode ? 'local' : 'public';
  }
  if (typeof report.target === 'string' && report.target.trim() !== '') {
    try {
      if (isLoopbackHost(new URL(report.target).hostname)) return 'local';
    } catch {
      /* ignore unparseable target and fall back to domain */
    }
  }
  return isLoopbackHost(report.domain) ? 'local' : 'public';
}

function normalizeDomain(value: string): string {
  let host = value.trim().toLowerCase();
  while (host.endsWith('.')) host = host.slice(0, -1);
  if (host.startsWith('www.')) host = host.slice(4);
  return host;
}

function normalizePagePath(value: string): string {
  const trimmed = value.trim();
  let path = trimmed;
  try {
    const url = new URL(trimmed);
    path = url.pathname;
  } catch {
    path = trimmed.split(/[?#]/u)[0] ?? trimmed;
  }
  if (!path.startsWith('/')) path = `/${path}`;
  path = path.replace(/\/{2,}/gu, '/');
  if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
  return path === '' ? '/' : path;
}

function compareStrings(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function readBoolean(page: DiffablePage, keys: readonly string[]): boolean | null {
  const record = page as unknown as Readonly<Record<string, unknown>>;
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'boolean') return value;
  }
  return null;
}

function readArray(page: DiffablePage, keys: readonly string[]): readonly unknown[] | null {
  const record = page as unknown as Readonly<Record<string, unknown>>;
  for (const key of keys) {
    const value = record[key];
    if (Array.isArray(value)) return value;
  }
  return null;
}

function pagePath(page: DiffablePage): string | null {
  const candidates: readonly unknown[] = [page.url, page.requested, page.finalUrl];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim() !== '') {
      return normalizePagePath(candidate);
    }
  }
  return null;
}

function classifyCanonicalHref(href: string, domain: string, targetPath: string): string {
  const trimmed = href.trim();
  if (trimmed.startsWith('/')) {
    return normalizePagePath(trimmed) === targetPath ? 'self' : 'same-origin-other';
  }
  try {
    const url = new URL(trimmed);
    if (normalizeDomain(url.hostname) !== domain) return 'off-origin';
    return normalizePagePath(url.pathname) === targetPath ? 'self' : 'same-origin-other';
  } catch {
    return 'invalid';
  }
}

function canonicalState(raw: unknown, domain: string, targetPath: string): string | null {
  if (raw === null) return 'none';
  if (typeof raw === 'string') {
    if (raw.trim() === '') return 'none';
    return classifyCanonicalHref(raw, domain, targetPath);
  }
  if (!isRecord(raw)) return null;
  const sameHost = typeof raw.sameHost === 'boolean' ? raw.sameHost : null;
  const selfReferencing = typeof raw.selfReferencing === 'boolean' ? raw.selfReferencing : null;
  if (selfReferencing === true && sameHost !== false) return 'self';
  const href = typeof raw.href === 'string' ? raw.href : null;
  if (href !== null && href.trim() !== '') {
    const state = classifyCanonicalHref(href, domain, targetPath);
    if (state === 'invalid') return state;
    if (sameHost === false) return 'off-origin';
    if (sameHost === true && selfReferencing === false && state === 'self') {
      return 'same-origin-other';
    }
    return state;
  }
  if (sameHost === true) return selfReferencing === true ? 'self' : 'same-origin-other';
  if (sameHost === false) return 'off-origin';
  return selfReferencing === true ? 'self' : null;
}

function analyticsPresence(page: DiffablePage): string | null {
  const flag = readBoolean(page, ['analyticsPresent', 'analyticsPresence', 'hasAnalytics']);
  if (flag !== null) return flag ? 'present' : 'absent';
  const ga4 = readArray(page, ['ga4Ids']);
  const gtm = readArray(page, ['gtmIds']);
  if (ga4 !== null || gtm !== null) {
    const count = (ga4?.length ?? 0) + (gtm?.length ?? 0);
    return count > 0 ? 'present' : 'absent';
  }
  const analytics = page.analytics;
  if (typeof analytics === 'boolean') return analytics ? 'present' : 'absent';
  if (isRecord(analytics)) {
    const nestedGa4 = Array.isArray(analytics.ga4Ids) ? analytics.ga4Ids : null;
    const nestedGtm = Array.isArray(analytics.gtmIds) ? analytics.gtmIds : null;
    if (nestedGa4 !== null || nestedGtm !== null) {
      const count = (nestedGa4?.length ?? 0) + (nestedGtm?.length ?? 0);
      return count > 0 ? 'present' : 'absent';
    }
    const nestedFlag = analytics.present ?? analytics.hasAnalytics ?? analytics.analyticsPresent;
    if (typeof nestedFlag === 'boolean') return nestedFlag ? 'present' : 'absent';
  }
  return null;
}

function readPageField(page: DiffablePage, field: PageField, domain: string): string | null {
  switch (field) {
    case 'status': {
      if (typeof page.status === 'number' && Number.isFinite(page.status)) {
        return String(page.status);
      }
      return null;
    }
    case 'noindex': {
      const value = readBoolean(page, ['noindex', 'hasNoindex']);
      return value === null ? null : String(value);
    }
    case 'challenge': {
      const value = readBoolean(page, ['challenge']);
      return value === null ? null : String(value);
    }
    case 'ad-script': {
      const flag = readBoolean(page, ['adScript', 'adsenseScript', 'adScriptSeen']);
      if (flag !== null) return String(flag);
      const networks = readArray(page, ['adNetworks']);
      return networks === null ? null : String(networks.length > 0);
    }
    case 'analytics-presence': {
      return analyticsPresence(page);
    }
    case 'canonical': {
      if (!Object.hasOwn(page, 'canonical')) return null;
      const raw = page.canonical;
      if (raw === undefined) return null;
      const targetPath = pagePath(page) ?? '/';
      return canonicalState(raw, domain, targetPath);
    }
  }
}

function statusRank(value: string): number | null {
  if (!/^\d{3}$/u.test(value)) return null;
  const code = Number(value);
  if (code >= 200 && code < 300) return 0;
  if (code >= 300 && code < 400) return 1;
  if (code >= 400 && code < 500) return 2;
  if (code >= 500 && code < 600) return 3;
  return null;
}

function classifyBooleanField(
  field: string,
  from: string,
  to: string,
  badWhenTrue: boolean,
): { classification: PageClassification; reason: string } {
  const reason = `${field} moved from ${from} to ${to} on the sampled page.`;
  if (from === 'false' && to === 'true') {
    return { classification: badWhenTrue ? 'REGRESSION' : 'IMPROVEMENT', reason };
  }
  if (from === 'true' && to === 'false') {
    return { classification: badWhenTrue ? 'IMPROVEMENT' : 'REGRESSION', reason };
  }
  return {
    classification: 'NOT_COMPARABLE',
    reason: `${field} changed between states that are not ordered for comparison.`,
  };
}

function classifyPageChange(
  field: PageField,
  from: string,
  to: string,
): { classification: PageClassification; reason: string } {
  switch (field) {
    case 'status': {
      const fromRank = statusRank(from);
      const toRank = statusRank(to);
      if (fromRank === null || toRank === null) {
        return {
          classification: 'NOT_COMPARABLE',
          reason: `HTTP status changed from ${from} to ${to}; the values are not ordered.`,
        };
      }
      if (toRank > fromRank) {
        return {
          classification: 'REGRESSION',
          reason: `HTTP status moved from ${from} to ${to}.`,
        };
      }
      if (toRank < fromRank) {
        return {
          classification: 'IMPROVEMENT',
          reason: `HTTP status moved from ${from} to ${to}.`,
        };
      }
      return {
        classification: 'NOT_COMPARABLE',
        reason: `HTTP status changed from ${from} to ${to} within the same class.`,
      };
    }
    case 'noindex':
      return classifyBooleanField('noindex', from, to, true);
    case 'challenge':
      return classifyBooleanField('challenge', from, to, true);
    case 'ad-script':
      return classifyBooleanField('ad-script', from, to, false);
    case 'analytics-presence': {
      if (from === 'present' && to === 'absent') {
        return {
          classification: 'REGRESSION',
          reason: 'analytics-presence moved from present to absent on the sampled page.',
        };
      }
      if (from === 'absent' && to === 'present') {
        return {
          classification: 'IMPROVEMENT',
          reason: 'analytics-presence moved from absent to present on the sampled page.',
        };
      }
      return {
        classification: 'NOT_COMPARABLE',
        reason: `analytics-presence changed from ${from} to ${to}; the values are not ordered.`,
      };
    }
    case 'canonical': {
      const fromRank = CANONICAL_RANK[from];
      const toRank = CANONICAL_RANK[to];
      if (fromRank === undefined || toRank === undefined) {
        return {
          classification: 'NOT_COMPARABLE',
          reason: `Canonical state changed from ${from} to ${to}; the states are not ordered.`,
        };
      }
      if (toRank < fromRank) {
        return {
          classification: 'IMPROVEMENT',
          reason: `Canonical state moved from ${from} to ${to}.`,
        };
      }
      if (toRank > fromRank) {
        return {
          classification: 'REGRESSION',
          reason: `Canonical state moved from ${from} to ${to}.`,
        };
      }
      return {
        classification: 'NOT_COMPARABLE',
        reason: `Canonical state changed from ${from} to ${to} within the same rank.`,
      };
    }
  }
}

function indexPages(pages: readonly DiffablePage[]): Map<string, DiffablePage[]> {
  const map = new Map<string, DiffablePage[]>();
  for (const page of pages) {
    const path = pagePath(page);
    if (path === null) continue;
    const existing = map.get(path);
    if (existing === undefined) {
      map.set(path, [page]);
    } else {
      existing.push(page);
    }
  }
  return map;
}

function buildPageChanges(
  before: CheckReportLike,
  after: CheckReportLike,
  beforeDomain: string,
  afterDomain: string,
): PageDiffEntry[] {
  const beforePages = indexPages(before.pages);
  const afterPages = indexPages(after.pages);
  const paths = [...new Set([...beforePages.keys(), ...afterPages.keys()])].sort(compareStrings);
  const entries: PageDiffEntry[] = [];
  for (const path of paths) {
    const beforeList = beforePages.get(path) ?? [];
    const afterList = afterPages.get(path) ?? [];
    if (beforeList.length > 1 || afterList.length > 1) continue;
    const beforePage = beforeList[0];
    const afterPage = afterList[0];
    if (beforePage !== undefined && afterPage === undefined) {
      entries.push({
        url: path,
        field: 'status',
        classification: 'COVERAGE_LOST',
        from: 'present',
        to: 'missing',
        reason:
          'Page was present in the baseline report but absent from the current report; coverage was lost.',
      });
      continue;
    }
    if (beforePage === undefined && afterPage !== undefined) {
      entries.push({
        url: path,
        field: 'status',
        classification: 'COVERAGE_GAINED',
        from: 'missing',
        to: 'present',
        reason:
          'Page was absent from the baseline report and is now present; comparison coverage increased.',
      });
      continue;
    }
    if (beforePage === undefined || afterPage === undefined) continue;
    for (const field of PAGE_FIELDS) {
      const fromValue = readPageField(beforePage, field, beforeDomain);
      const toValue = readPageField(afterPage, field, afterDomain);
      if (fromValue === toValue) continue;
      if (fromValue === null && toValue === null) continue;
      if (fromValue === null) {
        if (toValue === null) continue;
        entries.push({
          url: path,
          field,
          classification: 'COVERAGE_GAINED',
          from: 'unavailable',
          to: toValue,
          reason: `${field} was unavailable in the baseline report and is now observed.`,
        });
      } else if (toValue === null) {
        entries.push({
          url: path,
          field,
          classification: 'COVERAGE_LOST',
          from: fromValue,
          to: 'unavailable',
          reason: `${field} was observed in the baseline report and is unavailable in the current report; coverage was lost.`,
        });
      } else {
        const verdict = classifyPageChange(field, fromValue, toValue);
        entries.push({
          url: path,
          field,
          classification: verdict.classification,
          from: fromValue,
          to: toValue,
          reason: verdict.reason,
        });
      }
    }
  }
  return entries;
}

interface IndexedBot {
  readonly name: string;
  readonly allowedHome: boolean | null;
}

function indexBots(robots: DiffableRobots): Map<string, IndexedBot> {
  const map = new Map<string, IndexedBot>();
  for (const entry of robots.bots ?? []) {
    if (typeof entry.bot !== 'string') continue;
    const name = entry.bot.trim();
    if (name === '') continue;
    const allowedHome = typeof entry.allowedHome === 'boolean' ? entry.allowedHome : null;
    map.set(name.toLowerCase(), { name, allowedHome });
  }
  return map;
}

function buildBotChanges(before: CheckReportLike, after: CheckReportLike): BotChange[] {
  const beforeBots = indexBots(before.robots);
  const afterBots = indexBots(after.robots);
  const keys = [...new Set([...beforeBots.keys(), ...afterBots.keys()])].sort(compareStrings);
  const entries: BotChange[] = [];
  for (const key of keys) {
    const beforeBot = beforeBots.get(key);
    const afterBot = afterBots.get(key);
    const from = beforeBot === undefined ? null : beforeBot.allowedHome;
    const to = afterBot === undefined ? null : afterBot.allowedHome;
    if (from === to) continue;
    const name = beforeBot?.name ?? afterBot?.name ?? key;
    if (from === null && to !== null) {
      entries.push({
        bot: name,
        from,
        to,
        classification: 'COVERAGE_GAINED',
        // Coverage gained is intentionally distinct from an improvement in allowed status.
      });
      continue;
    }
    if (from !== null && to === null) {
      entries.push({
        bot: name,
        from,
        to,
        classification: 'COVERAGE_LOST',
      });
      continue;
    }
    if (from === true && to === false) {
      entries.push({ bot: name, from, to, classification: 'REGRESSION' });
      continue;
    }
    if (from === false && to === true) {
      entries.push({ bot: name, from, to, classification: 'IMPROVEMENT' });
    }
  }
  return entries;
}

function emptySummary(): ReportDiff['summary'] {
  return {
    total: 0,
    regressions: 0,
    improvements: 0,
    coverageLost: 0,
    coverageGained: 0,
    unchanged: 0,
    notComparable: 0,
  };
}

function summarize(changes: readonly CheckDiffEntry[]): ReportDiff['summary'] {
  let regressions = 0;
  let improvements = 0;
  let coverageLost = 0;
  let coverageGained = 0;
  let unchanged = 0;
  let notComparable = 0;
  for (const change of changes) {
    switch (change.classification) {
      case 'REGRESSION':
        regressions += 1;
        break;
      case 'IMPROVEMENT':
        improvements += 1;
        break;
      case 'COVERAGE_LOST':
        coverageLost += 1;
        break;
      case 'COVERAGE_GAINED':
        coverageGained += 1;
        break;
      case 'UNCHANGED':
        unchanged += 1;
        break;
      case 'NOT_COMPARABLE':
        notComparable += 1;
        break;
    }
  }
  return {
    total: changes.length,
    regressions,
    improvements,
    coverageLost,
    coverageGained,
    unchanged,
    notComparable,
  };
}

function rawString(value: unknown, key: string): string {
  if (!isRecord(value)) return '';
  const field = value[key];
  return typeof field === 'string' ? field : '';
}

function buildNotComparable(
  reason: NotComparableReason,
  before: unknown,
  after: unknown,
  label: string | undefined,
  domain: string,
): ReportDiff {
  return {
    schemaVersion: DIFF_SCHEMA_VERSION,
    ...(label === undefined ? {} : { label }),
    comparable: false,
    reason,
    domain,
    beforeCheckedAt: rawString(before, 'checkedAt'),
    afterCheckedAt: rawString(after, 'checkedAt'),
    summary: emptySummary(),
    changes: [],
    pageChanges: [],
    botChanges: [],
  };
}

/**
 * Compare a baseline and current v3 check report, returning check, page, and bot transitions.
 *
 * Refuses comparisons when reports are malformed or differ in schema version, check-set version,
 * observation mode (`public` vs `local` vs `local-files`), or domain (unless `allowTargetMapping`
 * is explicitly set).
 *
 * @param before - Baseline report (`CheckReport` v3 JSON object).
 * @param after - Current report (`CheckReport` v3 JSON object).
 * @param options - Optional diff label and cross-domain target-mapping opt-in.
 * @returns Structured {@link ReportDiff} v1 summary and transition lists.
 */
export function compareReports(
  before: unknown,
  after: unknown,
  options?: { readonly label?: string; readonly allowTargetMapping?: boolean },
): ReportDiff {
  const label = options?.label;
  if (!isValidCheckReport(before) || !isValidCheckReport(after)) {
    return buildNotComparable('INVALID_REPORT', before, after, label, '');
  }
  if (before.schemaVersion !== after.schemaVersion) {
    return buildNotComparable(
      'SCHEMA_MISMATCH',
      before,
      after,
      label,
      normalizeDomain(before.domain),
    );
  }
  if (before.checkSetVersion !== after.checkSetVersion) {
    return buildNotComparable(
      'CHECK_SET_MISMATCH',
      before,
      after,
      label,
      normalizeDomain(before.domain),
    );
  }
  const beforeMode = resolveObservationMode(before);
  const afterMode = resolveObservationMode(after);
  if (beforeMode !== afterMode) {
    return buildNotComparable(
      'OBSERVATION_MODE_MISMATCH',
      before,
      after,
      label,
      normalizeDomain(before.domain),
    );
  }
  const beforeDomain = normalizeDomain(before.domain);
  const afterDomain = normalizeDomain(after.domain);
  const domainsDiffer = beforeDomain !== afterDomain;
  if (domainsDiffer && options?.allowTargetMapping !== true) {
    return buildNotComparable('DOMAIN_MISMATCH', before, after, label, beforeDomain);
  }
  const diffDomain = domainsDiffer ? `${beforeDomain} -> ${afterDomain}` : beforeDomain;

  const beforeById = new Map<number, DiffableCheckResult>();
  for (const result of before.results) beforeById.set(result.id, result);
  const afterById = new Map<number, DiffableCheckResult>();
  for (const result of after.results) afterById.set(result.id, result);

  const changes: CheckDiffEntry[] = [];
  for (const id of REQUIRED_CHECK_IDS) {
    const beforeResult = beforeById.get(id);
    const afterResult = afterById.get(id);
    if (beforeResult === undefined || afterResult === undefined) {
      const existing = beforeResult ?? afterResult;
      changes.push({
        checkId: id as CheckId,
        key: existing?.key ?? `check-${id}`,
        title: existing?.title ?? `Check ${id}`,
        classification: 'NOT_COMPARABLE',
        from: beforeResult?.status ?? 'UNKNOWN',
        to: afterResult?.status ?? 'UNKNOWN',
        reason: 'Check result is missing from one of the reports; statuses are not comparable.',
      });
      continue;
    }
    const verdict = classifyTransition(beforeResult.status, afterResult.status);
    changes.push({
      checkId: beforeResult.id,
      key: beforeResult.key,
      title: beforeResult.title,
      classification: verdict.classification,
      from: beforeResult.status,
      to: afterResult.status,
      reason: verdict.reason,
      ...(verdict.priorFailureUnresolved === true ? { priorFailureUnresolved: true } : {}),
    });
  }

  const pageChanges = buildPageChanges(before, after, beforeDomain, afterDomain);
  const botChanges = buildBotChanges(before, after);

  return {
    schemaVersion: DIFF_SCHEMA_VERSION,
    ...(label === undefined ? {} : { label }),
    comparable: true,
    reason: 'COMPARABLE',
    domain: diffDomain,
    beforeCheckedAt: before.checkedAt,
    afterCheckedAt: after.checkedAt,
    summary: summarize(changes),
    changes,
    pageChanges,
    botChanges,
  };
}

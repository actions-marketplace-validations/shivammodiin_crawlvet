import { CHECK_SET_VERSION, type CheckStatus } from '@crawlvet/core';
import { BOT_MATRIX, type BotMatrixEntry } from './bots.ts';
import {
  type AdsTxtProbe,
  type CanonicalizationProbe,
  type ChecksInput,
  detectChallenge,
  type HomeProbe,
  isPaywalled,
  type PageProbe,
  type ProbeOutcome,
  type RobotsProbe,
  runChecks,
  type SitemapProbe,
} from './checks.ts';
import {
  buildUserAgent,
  isLoopbackHostname,
  normalizeHost,
  type ParsedTarget,
  parseTarget,
  siblingHost,
} from './config.ts';
import { createFetcher, type Fetcher, type FetcherDeps, type FetchResult } from './fetcher.ts';
import { classifyLlmsTxt } from './llms.ts';
import { parseAdsTxt } from './parsers/ads-txt.ts';
import { analyzeAdsTxt } from './parsers/ads-txt-analysis.ts';
import { detectRobotsConflicts, extractHtml } from './parsers/html.ts';
import { parseRobotsTxt, type Robots } from './parsers/robots.ts';
import { analyzeRobotsTxt, type RobotsDecisionTrace } from './parsers/robots-txt-analysis.ts';
import { parseSitemap, type SitemapUrl } from './parsers/sitemap.ts';
import {
  CHECKER_VERSION,
  type CheckProfile,
  type CheckReport,
  type CheckResult,
  MAX_REQUESTS_PER_RUN,
  type ObservationMode,
  type ReportAdsTxt,
  type ReportCanonicalization,
  type ReportLlmsTxt,
  type ReportPage,
  type ReportRobots,
  RULES_VERSION,
  SCHEMA_VERSION,
  type TimingBreakdown,
  type UnknownReason,
} from './report.ts';
import { validateUrl } from './ssrf/hostname.ts';

/**
 * Checker v3 orchestration. Request plan within the <=10-physical-requests-per-run budget:
 *   robots.txt → primary page (target URL for a page check, `/` for a domain) → ads.txt →
 *   sitemap → reserved content-page slots → canonicalization probes → content samples →
 *   optional non-scored /llms.txt (only when budget remains after core checks).
 *
 * Correctness rules: robots.txt is fetched FIRST; WAF/paywall/challenge responses become
 * UNKNOWN with an `unknownReason` (never WARN + whitelistCandidate); budget cuts read as
 * UNKNOWN `budget`; specific page URLs are fetched as the primary page with site-level files
 * derived from the origin; `allowLocal: true` permits ONLY loopback over http/https with ports
 * preserved and skips http→https/www probes.
 */

export { CHECKER_VERSION };

/** Options accepted by {@link checkTarget} and {@link checkDomain}. */
export type CheckTargetOptions = {
  /** Site profile (`auto` switches to `publisher` when ad signals are observed, else `saas`). */
  profile?: CheckProfile;
  /** Explicit opt-in for loopback-only local checks. Defaults to false (strict). */
  allowLocal?: boolean;
  /** Optional public https contact URL appended to the user agent as ` (+url)`. */
  contactUrl?: string;
  /** Optional 1–3 declared same-origin paths (starting with `/`) prioritized ahead of sitemap samples. */
  criticalPaths?: readonly string[];
  /** Maximum additional content pages sampled beyond the primary target (clamped `0..5`, default `2`). */
  maxPages?: number;
  /** Override user agent string (defaults to `CrawlVet-check/1.0` with optional contact URL). */
  userAgent?: string;
  /** Injectable clock function for deterministic timestamps in tests. */
  now?: () => number;
  /** Optional dependency overrides forwarded to the polite SSRF-guarded fetcher. */
  fetcherDeps?: FetcherDeps;
  /** Optional pre-configured {@link Fetcher} instance. */
  fetcher?: Fetcher;
};

/** Domain-friendly alias for {@link CheckTargetOptions}. */
export type CheckDomainOptions = CheckTargetOptions;

function stripQuery(url: string): string {
  try {
    const u = new URL(url);
    return `${u.origin}${u.pathname}`;
  } catch {
    return url.split('?')[0] ?? url;
  }
}

function budgetSkip(res: Awaited<ReturnType<Fetcher['fetch']>>): 'budget' | 'deadline' | undefined {
  if (res.ok) return undefined;
  if (res.code === 'budget') return 'budget';
  if (res.code === 'deadline') return 'deadline';
  return undefined;
}

function failureReason(res: Extract<FetchResult, { ok: false }>): UnknownReason {
  switch (res.code) {
    case 'budget':
      return 'budget';
    case 'deadline':
    case 'timeout':
      return 'timeout';
    case 'dns':
      return 'dns';
    case 'ssrf':
      return 'ssrf';
    default:
      return 'network';
  }
}

function statusFailureReason(status: number): UnknownReason {
  return status === 403 || status === 429 || status === 503 ? 'waf' : 'network';
}

function safeProtocol(url: string): string {
  try {
    return new URL(url).protocol;
  } catch {
    return 'https:';
  }
}

function buildHomeProbe(res: FetchResult): HomeProbe {
  if (!res.ok) {
    return {
      ok: false,
      https: true,
      failReason: res.reason,
      unknownReason: failureReason(res),
      redirectError:
        res.code === 'redirect-loop' || res.code === 'too-many-redirects' ? res.code : undefined,
    };
  }
  const https = safeProtocol(res.finalUrl) === 'https:';
  const shared = {
    status: res.status,
    finalUrl: stripQuery(res.finalUrl),
    redirectChain: res.redirectChain.map(stripQuery),
    ...(res.redirectHops && res.redirectHops.length > 0 ? { redirectHops: res.redirectHops } : {}),
    https,
    timing: res.timing,
  };
  const det = detectChallenge(res.status, res.headers, res.text);
  if (det.challenged) {
    return {
      ...shared,
      ok: false,
      challenge: true,
      challengeVendor: det.vendor,
      failReason: `bot-challenge page${det.vendor ? ` (${det.vendor})` : ''}`,
      unknownReason: 'waf',
    };
  }
  if (isPaywalled(res.status, res.headers)) {
    return {
      ...shared,
      ok: false,
      paywall: true,
      failReason: 'paywall / payment-required response',
      unknownReason: 'paywall',
    };
  }
  return {
    ...shared,
    ok: true,
    hsts: res.headers['strict-transport-security'] ?? null,
  };
}

function buildPageProbe(url: string, res: FetchResult): PageProbe {
  const requested = stripQuery(url);
  if (!res.ok) {
    return {
      url,
      requested,
      ok: false,
      failReason: res.reason,
      failReasonKind: failureReason(res),
      redirectError:
        res.code === 'redirect-loop' || res.code === 'too-many-redirects' ? res.code : undefined,
    };
  }
  const shared = {
    url,
    requested,
    status: res.status,
    finalUrl: stripQuery(res.finalUrl),
    redirectChain: res.redirectChain.map(stripQuery),
    ...(res.redirectHops && res.redirectHops.length > 0 ? { redirectHops: res.redirectHops } : {}),
    timing: res.timing,
    ttfbMs: res.ttfbMs,
  };
  const det = detectChallenge(res.status, res.headers, res.text);
  if (det.challenged) {
    return {
      ...shared,
      ok: false,
      challenge: true,
      challengeVendor: det.vendor,
      failReason: 'bot-challenge page',
      failReasonKind: 'waf',
    };
  }
  if (isPaywalled(res.status, res.headers)) {
    return {
      ...shared,
      ok: false,
      paywall: true,
      failReason: 'paywall / payment-required response',
      failReasonKind: 'paywall',
    };
  }
  const contentType = res.headers['content-type'];
  return {
    ...shared,
    ok: true,
    extracted: extractHtml(res.text, res.finalUrl, res.headers),
    htmlBytes: res.bytes,
    truncated: res.truncated,
    nonHtml:
      contentType !== undefined &&
      !/^(?:text\/html|application\/xhtml\+xml)(?:;|$)/i.test(contentType.trim()),
  };
}

function buildAdsProbe(res: FetchResult, host: string): AdsTxtProbe {
  const skip = budgetSkip(res);
  if (skip) {
    return { fetched: false, present: false, skipped: skip, failKind: 'budget' };
  }
  if (!res.ok) {
    return {
      fetched: false,
      present: false,
      failKind: failureReason(res),
      status: res.status,
    };
  }
  const det = detectChallenge(res.status, res.headers, res.text);
  if (det.challenged) {
    return {
      fetched: false,
      present: false,
      status: res.status,
      challenge: true,
      challengeVendor: det.vendor,
    };
  }
  if (isPaywalled(res.status, res.headers)) {
    return { fetched: false, present: false, status: res.status, paywall: true };
  }
  if (res.status !== 200) return { fetched: false, present: false, status: res.status };

  let managedRedirect: string | undefined;
  try {
    const normalizeAdsHost = (value: string) => value.toLowerCase().replace(/^www\./, '');
    const finalHost = normalizeAdsHost(new URL(res.finalUrl).hostname);
    if (finalHost !== normalizeAdsHost(host)) managedRedirect = finalHost;
  } catch {
    /* ignore */
  }
  const adsTxt = parseAdsTxt(res.text);
  const analysis = analyzeAdsTxt(res.text);
  return {
    fetched: true,
    present: true,
    status: res.status,
    managedRedirect,
    adsTxt,
    truncated: res.truncated,
    url: stripQuery(res.finalUrl),
    issueCount: analysis.ok ? analysis.problems : undefined,
    empty: adsTxt.records.length === 0 && !managedRedirect,
  };
}

type SitemapResolution = {
  found: boolean;
  reachable: boolean;
  url?: string;
  source?: 'robots' | 'default';
  kind?: string;
  urlCount?: number;
  sampleUrls?: string[];
  entries?: SitemapUrl[];
  truncated?: boolean;
  validXml?: boolean;
  indexSample?: boolean;
  invalidUrls?: number;
  requests: number;
  challenge?: boolean;
  paywall?: boolean;
  skipped?: 'budget' | 'deadline';
  unknownReason?: UnknownReason;
};

async function resolveSitemap(
  fetcher: Fetcher,
  parsed: ParsedTarget,
  robots: Robots | undefined,
  allowLocal: boolean,
): Promise<SitemapResolution> {
  const declared = robots?.sitemaps?.[0];
  const source: 'robots' | 'default' = declared ? 'robots' : 'default';
  const first = declared ?? `${parsed.origin}/sitemap.xml`;
  let requests = 0;
  // Never turn a robots declaration into a probe of an unrelated host.
  const target = validateUrl(first, { allowLocal });
  if (!target.ok || normalizeHost(target.url.hostname) !== normalizeHost(parsed.host)) {
    const unknownReason = !target.ok
      ? target.reason === 'not a valid URL'
        ? 'parse'
        : 'ssrf'
      : undefined;
    return {
      found: Boolean(declared),
      reachable: false,
      source,
      requests,
      ...(unknownReason !== undefined ? { unknownReason } : {}),
    };
  }

  const res = await fetcher.fetch(first, { kind: 'sitemap', gzip: first.endsWith('.gz') });
  requests += 1;
  const skip = budgetSkip(res);
  if (skip) {
    return {
      found: Boolean(declared),
      reachable: false,
      url: stripQuery(first),
      source,
      requests,
      skipped: skip,
      unknownReason: 'budget',
    };
  }
  if (!res.ok) {
    return {
      found: Boolean(declared),
      reachable: false,
      url: stripQuery(first),
      source,
      requests,
      unknownReason: failureReason(res),
    };
  }
  if (detectChallenge(res.status, res.headers, res.text).challenged) {
    return {
      found: Boolean(declared),
      reachable: false,
      url: stripQuery(first),
      source,
      requests,
      challenge: true,
      unknownReason: 'waf',
    };
  }
  if (isPaywalled(res.status, res.headers)) {
    return {
      found: Boolean(declared),
      reachable: false,
      url: stripQuery(first),
      source,
      requests,
      paywall: true,
      unknownReason: 'paywall',
    };
  }
  if (res.status !== 200) {
    return {
      found: Boolean(declared),
      reachable: false,
      url: stripQuery(first),
      source,
      requests,
      ...(res.status === 403 || res.status === 429 || res.status === 503
        ? { unknownReason: statusFailureReason(res.status) as UnknownReason }
        : {}),
    };
  }
  let parsedXml = parseSitemap(res.text, parsed.host, { allowLocal });
  let sitemapUrl = stripQuery(res.finalUrl);

  // For an index, take the first child (same host only).
  const indexSample = parsedXml.kind === 'index';
  let invalidUrls = parsedXml.invalidUrls;
  let truncated = res.truncated;
  if (!truncated && parsedXml.kind === 'index' && parsedXml.firstChild) {
    const childUrl = parsedXml.firstChild;
    const childTarget = validateUrl(childUrl, { allowLocal });
    if (childTarget.ok && normalizeHost(childTarget.url.hostname) === normalizeHost(parsed.host)) {
      const childRes = await fetcher.fetch(childUrl, {
        kind: 'sitemap',
        gzip: childUrl.endsWith('.gz'),
      });
      requests += 1;
      if (
        childRes.ok &&
        childRes.status === 200 &&
        !detectChallenge(childRes.status, childRes.headers, childRes.text).challenged
      ) {
        truncated = childRes.truncated;
        parsedXml = parseSitemap(childRes.text, parsed.host, { allowLocal });
        invalidUrls += parsedXml.invalidUrls;
        sitemapUrl = stripQuery(childRes.finalUrl);
      }
    }
  }

  const sampleUrls = truncated ? [] : parsedXml.urls.map((u) => u.loc);
  return {
    found: true,
    reachable: true,
    url: sitemapUrl,
    source,
    kind: parsedXml.kind,
    urlCount: parsedXml.urls.length,
    sampleUrls,
    entries: parsedXml.urls,
    truncated,
    invalidUrls,
    indexSample,
    validXml: parsedXml.validXml,
    requests,
  };
}

async function probeCanonicalization(
  fetcher: Fetcher,
  parsed: ParsedTarget,
  canonicalHost: string | undefined,
  homepageOffSite: string | undefined,
  robotsBlocksHome: boolean,
  localMode: boolean,
  reserve: number,
): Promise<CanonicalizationProbe> {
  const evidence: string[] = [];
  if (localMode) {
    return {
      inputHost: parsed.host,
      canonicalHost,
      http: 'not-run',
      alternate: 'not-run',
      localMode: true,
      evidence: ['loopback target: http→https and www sibling probes skipped'],
    };
  }
  if (canonicalHost === undefined) {
    if (robotsBlocksHome) {
      evidence.push(
        'robots.txt disallows our checker; homepage not fetched, canonical host unknown',
      );
    } else if (homepageOffSite) {
      evidence.push(`homepage redirects to another site (${homepageOffSite}); probes not run`);
    } else {
      evidence.push('homepage not fetched; canonical host unknown, probes not run');
    }
    return {
      inputHost: parsed.host,
      http: 'not-run',
      alternate: 'not-run',
      homepageOffSite,
      evidence,
    };
  }

  const sibling = siblingHost(canonicalHost);
  let skipped: 'budget' | undefined;
  let http: ProbeOutcome = 'not-run';
  let alternate: ProbeOutcome = 'not-run';
  if (fetcher.remaining() > reserve) {
    http = await probeOne(
      fetcher,
      `http://${canonicalHost}/`,
      canonicalHost,
      'http://',
      evidence,
      true,
    );
  } else {
    skipped = 'budget';
    evidence.push('http://: not run (request budget reserved for content pages)');
  }
  let alternateDowngrade = false;
  if (fetcher.remaining() > reserve) {
    alternate = await probeOne(
      fetcher,
      `https://${sibling}/`,
      canonicalHost,
      sibling,
      evidence,
      false,
      () => {
        alternateDowngrade = true;
      },
    );
  } else {
    skipped = 'budget';
    evidence.push(`${sibling}: not run (request budget reserved for content pages)`);
  }
  return {
    inputHost: parsed.host,
    canonicalHost,
    http,
    alternate,
    evidence,
    alternateDowngrade,
    ...(skipped ? { skipped } : {}),
  };
}

async function probeOne(
  fetcher: Fetcher,
  url: string,
  canonicalHost: string,
  label: string,
  evidence: string[],
  requireHttps: boolean,
  noteDowngrade?: () => void,
): Promise<ProbeOutcome> {
  const res = await fetcher.fetch(url, { kind: 'html', firstHopOnly: true });
  if (!res.ok) {
    if (res.code === 'dns') {
      evidence.push(`${label}: no DNS record (consistent)`);
      return 'no-dns';
    }
    evidence.push(`${label}: probe could not run (${res.reason})`);
    return 'unreachable';
  }
  const det = detectChallenge(res.status, res.headers, res.text);
  if (det.challenged) {
    evidence.push(
      `${label}: challenge/firewall page (status ${res.status}${det.vendor ? `, ${det.vendor}` : ''})`,
    );
    return 'challenge';
  }
  if (isPaywalled(res.status, res.headers)) {
    evidence.push(`${label}: paywall response (status ${res.status})`);
    return 'unreachable';
  }
  if (res.status >= 300 && res.status < 400 && res.redirectLocation) {
    let targetHost = '';
    let targetHttps = false;
    try {
      const target = new URL(res.redirectLocation, url);
      targetHost = target.hostname.replace(/\.$/, '');
      targetHttps = target.protocol === 'https:';
      if (target.protocol === 'http:') noteDowngrade?.();
    } catch {
      /* ignore */
    }
    const toCanonical = targetHost === canonicalHost && (!requireHttps || targetHttps);
    if (toCanonical) {
      const note = requireHttps ? '' : ' (via https)';
      evidence.push(`${label}: → ${res.status} to the canonical host ${canonicalHost}${note}`);
      return 'redirect-to-canonical';
    }
    const detail = targetHost ? `to ${targetHost}` : 'to another host';
    const stillHttp =
      requireHttps && targetHost === canonicalHost && !targetHttps ? ' (still http)' : '';
    evidence.push(
      `${label}: → ${res.status} ${detail}${stillHttp}, not to the canonical host ${canonicalHost}`,
    );
    return 'redirect-elsewhere';
  }
  if (res.status === 200) {
    evidence.push(
      `${label}: served 200 without redirecting to the canonical host ${canonicalHost}`,
    );
    return '200-no-redirect';
  }
  evidence.push(`${label}: status ${res.status}`);
  return 'unreachable';
}

function isReadableRobotsBody(text: string): boolean {
  if (text.includes('\u0000')) return false;
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.replace(/#.*$/, '').trim())
    .filter((l) => l !== '');
  return lines.some((l) => /^[a-z][a-z0-9-]*\s*:/i.test(l));
}

function isEmptyRobotsBody(text: string): boolean {
  if (text.includes('\u0000')) return false;
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.replace(/#.*$/, '').trim())
    .filter((l) => l !== '');
  return lines.length === 0;
}

function sanitizeDirectiveText(value: string): string {
  let out = '';
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;
    if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) continue;
    out += ch;
  }
  return out.replace(/\s+/g, ' ').trim().slice(0, 200);
}

function toReportPage(p: PageProbe, robotsParsed?: Robots): ReportPage {
  const e = p.extracted;
  const pubIds = e?.adsense.publisherIds.map((id) => `…${id.slice(-4)}`);
  const page: ReportPage = {
    requested: stripQuery(p.requested),
    fetched: p.ok,
  };
  if (p.finalUrl !== undefined) page.finalUrl = p.finalUrl;
  if (p.status !== undefined) page.status = p.status;
  if (p.robotsBlocked) page.robotsBlocked = true;
  if (p.challenge) page.challenge = true;
  if (p.paywall) page.paywall = true;
  if (p.challengeVendor !== undefined) page.challengeVendor = p.challengeVendor;
  if (p.redirectHops && p.redirectHops.length > 0) page.redirectHops = p.redirectHops;
  if (e) {
    page.hasNoindex = e.hasNoindex;
    if (e.xRobotsTag !== undefined) {
      const cleanHeader = sanitizeDirectiveText(e.xRobotsTag);
      if (cleanHeader !== '') page.xRobotsTag = cleanHeader;
    }
    if (e.metaRobots !== undefined) {
      const cleanMeta = sanitizeDirectiveText(e.metaRobots);
      if (cleanMeta !== '') page.metaRobots = cleanMeta;
    }
    const googlebotBlocked = robotsParsed
      ? !robotsParsed.isAllowedForGooglebot(p.requested)
      : false;
    const conflicts = detectRobotsConflicts(e, Boolean(p.robotsBlocked || googlebotBlocked));
    if (conflicts.length > 0) page.robotsConflicts = conflicts;
    page.canonical = e.canonical;
    page.adsenseScript = e.adsense.scriptFound;
    page.publisherIdsLast4 = pubIds;
    page.ga4Ids = e.analytics.ga4Ids;
    page.gtmIds = e.analytics.gtmIds;
    page.adNetworks = e.adNetworks;
    page.jsonLdTypes = e.jsonLdTypes;
    if (e.jsonLdErrors.length > 0) page.jsonLdErrors = e.jsonLdErrors;
    if (e.hreflang !== undefined) page.hreflang = e.hreflang;
    if (e.contentSignal !== undefined) page.contentSignal = e.contentSignal;
    page.mayNeedJavaScript = e.mayNeedJavaScript;
  }
  if (p.htmlBytes !== undefined) page.bytes = p.htmlBytes;
  if (p.timing !== undefined) page.timing = p.timing;
  return page;
}

function buildBotMatrix(
  robots: Robots | undefined,
  allowAll: boolean,
  homeUrl: string,
  paths: string[],
): BotMatrixEntry[] {
  return BOT_MATRIX.map(({ bot, group }) => {
    const entry: BotMatrixEntry = {
      bot,
      group,
      allowedHome: robots ? robots.isAllowedFor(bot, homeUrl) : allowAll ? true : null,
    };
    if (paths.length > 0) {
      const allowedPaths: Record<string, boolean | null> = {};
      for (const path of paths) {
        allowedPaths[path] = robots ? robots.isAllowedFor(bot, path) : allowAll ? true : null;
      }
      entry.allowedPaths = allowedPaths;
    }
    return entry;
  });
}

function toReportRobots(
  probe: RobotsProbe,
  parsed: Robots | undefined,
  origin: string,
  pages: PageProbe[],
  analysis?: { traces: RobotsDecisionTrace[]; warnings: string[] },
): ReportRobots {
  const allowAll = probe.state === 'allow_all_404' || probe.state === 'empty_200';
  const paths: string[] = [];
  for (const p of pages) {
    try {
      const path = new URL(p.requested).pathname || '/';
      if (!paths.includes(path)) paths.push(path);
    } catch {
      /* ignore */
    }
  }
  const canonicalHomeUrl = `${origin}/`;
  const bots = buildBotMatrix(parsed, allowAll, canonicalHomeUrl, paths);
  const report: ReportRobots = {
    fetched: probe.fetched,
    bots,
  };
  if (probe.status !== undefined) report.status = probe.status;
  if (probe.state !== undefined) report.state = probe.state;
  if (parsed) {
    report.ourFetchAllowedHome = parsed.isAllowed(canonicalHomeUrl, 'CrawlVet-check');
    report.googlebotAllowedHome = parsed.isAllowedFor('Googlebot', canonicalHomeUrl);
  } else if (allowAll) {
    report.ourFetchAllowedHome = true;
    report.googlebotAllowedHome = true;
  }
  if (parsed) report.sitemaps = parsed.sitemaps;
  else if (allowAll) report.sitemaps = [];
  if (analysis) {
    report.traces = analysis.traces;
    if (analysis.warnings.length > 0) report.warnings = analysis.warnings;
  }
  return report;
}

function summarize(results: CheckResult[]): CheckReport['summary'] {
  const counts: Record<CheckStatus, number> = {
    PASS: 0,
    WARN: 0,
    FAIL: 0,
    UNKNOWN: 0,
    NOT_APPLICABLE: 0,
  };
  for (const result of results) counts[result.status] += 1;
  return {
    total: 20,
    observed: counts.PASS + counts.WARN + counts.FAIL,
    pass: counts.PASS,
    warn: counts.WARN,
    fail: counts.FAIL,
    unknown: counts.UNKNOWN,
    notApplicable: counts.NOT_APPLICABLE,
    attention: counts.WARN + counts.FAIL,
  };
}

function invalidTargetReport(
  rawTarget: string,
  profile: CheckProfile,
  effectiveProfile: Exclude<CheckProfile, 'auto'>,
  observationMode: ObservationMode,
  userAgent: string,
  checkedAt: string,
): CheckReport {
  const domain = normalizeHost(rawTarget) || 'invalid';
  const checksInput: ChecksInput = {
    domain,
    checkedAt,
    profile,
    effectiveProfile,
    home: {
      ok: false,
      https: true,
      failReason: 'invalid target URL',
      unknownReason: 'parse',
    },
    canonicalization: {
      inputHost: '',
      http: 'not-run',
      alternate: 'not-run',
      evidence: ['invalid target URL; probes not run'],
    },
    robots: { fetched: false, state: 'error', unknownReason: 'parse' },
    sitemap: { found: false, reachable: false },
    pages: [],
    adsTxt: { fetched: false, present: false, failKind: 'parse' },
  };
  const results = runChecks(checksInput);
  return {
    schemaVersion: SCHEMA_VERSION,
    checkSetVersion: CHECK_SET_VERSION,
    checkerVersion: CHECKER_VERSION,
    rulesVersion: RULES_VERSION,
    checkedAt,
    target: rawTarget,
    domain,
    targetPath: '/',
    profile,
    effectiveProfile,
    observationMode,
    userAgent,
    requestsUsed: 0,
    maxRequests: MAX_REQUESTS_PER_RUN,
    coverage: 'unreachable',
    summary: summarize(results),
    results,
    pages: [],
    robots: { fetched: false, bots: buildBotMatrix(undefined, false, '', []) },
    adsTxt: { fetched: false, present: false },
    llmsTxt: { checked: false, status: 'not_checked' },
    canonicalization: { inputHost: '', http: 'not-run', alternate: 'not-run' },
  };
}

/**
 * Run a polite, SSRF-guarded static-HTTP v3 check against a domain or specific URL.
 *
 * Uses at most 10 physical GET requests per run (`robots.txt` first), executes no JavaScript,
 * sends no cookies, and reports blocked/unavailable observations honestly as `UNKNOWN`.
 *
 * @param target - Domain name (e.g. `example.com`) or full `http(s):` URL.
 * @param options - Optional profile, loopback opt-in, critical paths, budget, and DI overrides.
 * @returns Completed Checker v3 {@link CheckReport}.
 */
export async function checkTarget(
  target: string,
  options: CheckTargetOptions = {},
): Promise<CheckReport> {
  const now = options.now ?? Date.now;
  const profile: CheckProfile = options.profile ?? 'auto';
  const allowLocal = options.allowLocal === true;
  const userAgent = options.userAgent ?? buildUserAgent(options.contactUrl);
  const maxPages = Math.max(0, Math.min(options.maxPages ?? 2, 5));
  const checkedAt = new Date(now()).toISOString();

  const parsed = parseTarget(target, allowLocal);
  if (!parsed) {
    return invalidTargetReport(
      target,
      profile,
      profile === 'auto' ? 'saas' : profile,
      allowLocal ? 'local' : 'public',
      userAgent,
      checkedAt,
    );
  }

  const limit = options.fetcherDeps?.maxRequests ?? MAX_REQUESTS_PER_RUN;
  const maxRequests = Number.isSafeInteger(limit)
    ? Math.max(0, Math.min(limit, MAX_REQUESTS_PER_RUN))
    : 0;
  const localMode = allowLocal && isLoopbackHostname(parsed.host);
  const fetcher =
    options.fetcher ??
    createFetcher({
      ...options.fetcherDeps,
      userAgent,
      maxRequests,
      allowLocal: localMode,
    });

  const domain = parsed.domain;
  const origin = parsed.origin;
  const uaToken = 'CrawlVet-check';

  // 1. robots.txt FIRST.
  const robotsRes = await fetcher.fetch(`${origin}/robots.txt`, { kind: 'robots' });
  const robotsProbe: RobotsProbe = { fetched: false };
  let robotsParsed: Robots | undefined;
  let robotsAnalysis: { traces: RobotsDecisionTrace[]; warnings: string[] } | undefined;
  const robotsSkip = budgetSkip(robotsRes);
  if (robotsSkip) {
    robotsProbe.skipped = robotsSkip;
    robotsProbe.state = 'skipped_budget';
    robotsProbe.unknownReason = 'budget';
  } else if (!robotsRes.ok) {
    robotsProbe.state = 'error';
    robotsProbe.status = robotsRes.status;
    robotsProbe.unknownReason = failureReason(robotsRes);
  } else {
    robotsProbe.status = robotsRes.status;
    robotsProbe.url = stripQuery(robotsRes.finalUrl);
    const det = detectChallenge(robotsRes.status, robotsRes.headers, robotsRes.text);
    if (det.challenged) {
      robotsProbe.state = 'waf';
      robotsProbe.challenge = true;
      robotsProbe.challengeVendor = det.vendor;
      robotsProbe.unknownReason = 'waf';
    } else if (isPaywalled(robotsRes.status, robotsRes.headers)) {
      robotsProbe.state = 'paywall';
      robotsProbe.paywall = true;
      robotsProbe.unknownReason = 'paywall';
    } else if (robotsRes.status === 404 || robotsRes.status === 410) {
      robotsProbe.state = 'allow_all_404';
      robotsProbe.fetched = true;
    } else if (robotsRes.status === 200) {
      robotsProbe.fetched = true;
      if (isEmptyRobotsBody(robotsRes.text)) {
        robotsProbe.state = 'empty_200';
      } else if (!isReadableRobotsBody(robotsRes.text)) {
        robotsProbe.state = 'malformed';
      } else {
        try {
          robotsParsed = parseRobotsTxt(robotsRes.text, robotsRes.finalUrl);
          robotsProbe.state = 'parsed';
          robotsProbe.robots = robotsParsed;
          robotsProbe.readable = true;
          const analyzed = analyzeRobotsTxt(robotsRes.text, ['/']);
          if (analyzed.ok) {
            robotsAnalysis = { traces: analyzed.traces, warnings: analyzed.warnings };
          }
        } catch {
          robotsProbe.state = 'malformed';
        }
      }
    } else {
      robotsProbe.state = 'error';
      robotsProbe.unknownReason = statusFailureReason(robotsRes.status);
    }
  }

  // 2. Primary page: the exact target URL for a page check, `/` for a domain root.
  let home: HomeProbe;
  let primaryPage: PageProbe | undefined;
  let primaryRes: FetchResult | undefined;
  let canonicalHost: string | undefined;
  let homepageOffSite: string | undefined;
  const primaryUrl = parsed.isRoot ? `${origin}/` : parsed.url.href;
  const robotsBlocksHome = robotsParsed ? !robotsParsed.isAllowed(primaryUrl, uaToken) : false;

  if (robotsBlocksHome) {
    home = {
      ok: false,
      https: parsed.url.protocol === 'https:',
      failReason: 'robots.txt disallows our checker',
      unknownReason: 'robots',
    };
  } else {
    primaryRes = await fetcher.fetch(primaryUrl, { kind: 'html' });
    home = buildHomeProbe(primaryRes);
    primaryPage = buildPageProbe(primaryUrl, primaryRes);
    if (primaryRes.ok && home.ok) {
      try {
        const finalHost = new URL(primaryRes.finalUrl).hostname.replace(/\.$/, '');
        if (normalizeHost(finalHost) === domain) canonicalHost = finalHost;
        else homepageOffSite = finalHost;
      } catch {
        /* leave canonicalHost undefined */
      }
    }
  }

  // 3. ads.txt from the origin (always fetched, budget permitting).
  const adsRes = await fetcher.fetch(`${origin}/ads.txt`, { kind: 'ads' });
  const adsProbe = buildAdsProbe(adsRes, parsed.host);

  // 4. Sitemap: robots Sitemap: first, else /sitemap.xml on the origin.
  const sitemapProbe = await resolveSitemap(fetcher, parsed, robotsParsed, allowLocal);

  // 5. Content candidates (criticalPaths first, then sitemap) and budget reservation BEFORE extra canonicalization probes.
  const candidateUrls: string[] = [];
  const criticalCandidateUrls: string[] = [];
  for (const rawPath of options.criticalPaths ?? []) {
    if (typeof rawPath !== 'string') continue;
    const trimmed = rawPath.trim();
    if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('\\')) continue;
    let resolved: URL;
    try {
      resolved = new URL(trimmed, origin);
    } catch {
      continue;
    }
    if (resolved.origin !== origin) continue;
    const path = resolved.pathname || '/';
    if (path === '/' && parsed.isRoot) continue;
    if (!parsed.isRoot && path === parsed.targetPath) continue;
    const normalizedHref = resolved.href;
    if (!candidateUrls.includes(normalizedHref) && criticalCandidateUrls.length < 3) {
      criticalCandidateUrls.push(normalizedHref);
      candidateUrls.push(normalizedHref);
    }
  }
  for (const url of sitemapProbe.sampleUrls ?? []) {
    try {
      const u = new URL(url);
      if (normalizeHost(u.hostname) !== domain) continue;
      const path = u.pathname || '/';
      if (path === '/') continue;
      if (!parsed.isRoot && path === parsed.targetPath) continue;
      if (!candidateUrls.includes(url)) candidateUrls.push(url);
    } catch {
      /* ignore invalid sitemap entry */
    }
  }
  const effectiveMaxPages = Math.max(maxPages, criticalCandidateUrls.length);
  const reserve = parsed.isRoot
    ? Math.min(effectiveMaxPages, candidateUrls.length)
    : criticalCandidateUrls.length;

  // 6. Canonicalization probes only when budget remains above the content reservation.
  const canonicalization = await probeCanonicalization(
    fetcher,
    parsed,
    canonicalHost,
    homepageOffSite,
    robotsBlocksHome,
    localMode,
    reserve,
  );
  if (
    home.unknownReason === 'budget' &&
    canonicalization.http === 'not-run' &&
    canonicalization.canonicalHost === undefined
  ) {
    canonicalization.skipped = 'budget';
  }

  // 7. Sampled content pages (criticalPaths first, then sitemap), obeying robots for our UA.
  const sampled: PageProbe[] = [];
  for (const url of candidateUrls) {
    if (sampled.length >= effectiveMaxPages) break;
    if (fetcher.remaining() <= 0) break;
    let path = '/';
    try {
      path = new URL(url).pathname;
    } catch {
      /* keep default */
    }
    if (path === '/') continue;
    if (robotsParsed && !robotsParsed.isAllowed(url, uaToken)) {
      sampled.push({
        url,
        requested: stripQuery(url),
        ok: false,
        robotsBlocked: true,
        failReason: 'not fetched: robots.txt disallows our checker',
      });
      continue;
    }
    const res = await fetcher.fetch(url, { kind: 'html' });
    sampled.push(buildPageProbe(url, res));
  }

  const pages: PageProbe[] = primaryPage ? [primaryPage, ...sampled] : [...sampled];

  // 8. Effective profile from monetization signals observed in the fetched HTML.
  const hasAdSignals = pages.some(
    (p) =>
      p.extracted !== undefined &&
      (p.extracted.adsense.scriptFound || p.extracted.adNetworks.length > 0),
  );
  const effectiveProfile: Exclude<CheckProfile, 'auto'> =
    profile === 'auto' ? (hasAdSignals ? 'publisher' : 'saas') : profile;

  // 9. Optional non-scored /llms.txt ONLY when budget remains after the core checks.
  const linkedFromHome = primaryPage?.extracted?.llmsTxtLinked;
  let llmsTxt: ReportLlmsTxt;
  if (fetcher.remaining() > 0) {
    const llmsRes = await fetcher.fetch(`${origin}/llms.txt`, { kind: 'llms' });
    if (llmsRes.ok) {
      const cls = classifyLlmsTxt(llmsRes.status, llmsRes.headers, llmsRes.text, {
        detectChallenge,
        isPaywall: isPaywalled,
      });
      llmsTxt = {
        checked: true,
        status: cls.status,
        httpStatus: llmsRes.status,
        url: stripQuery(llmsRes.finalUrl),
        bytes: llmsRes.bytes,
        ...(cls.title !== undefined ? { title: cls.title } : {}),
        ...(cls.linkCount !== undefined ? { linkCount: cls.linkCount } : {}),
        ...(linkedFromHome !== undefined ? { linkedFromHome } : {}),
      };
    } else if (llmsRes.code === 'budget' || llmsRes.code === 'deadline') {
      llmsTxt = {
        checked: false,
        status: 'skipped_budget',
        ...(linkedFromHome !== undefined ? { linkedFromHome } : {}),
      };
    } else {
      llmsTxt = {
        checked: true,
        status: 'error',
        ...(linkedFromHome !== undefined ? { linkedFromHome } : {}),
      };
    }
  } else {
    llmsTxt = {
      checked: false,
      status: 'skipped_budget',
      ...(linkedFromHome !== undefined ? { linkedFromHome } : {}),
    };
  }

  // 10. Run the pure registry checks.
  const checksInput: ChecksInput = {
    domain,
    checkedAt,
    profile,
    effectiveProfile,
    localMode,
    pageTarget: !parsed.isRoot,
    home,
    canonicalization,
    robots: robotsProbe,
    sitemap: {
      found: sitemapProbe.found,
      reachable: sitemapProbe.reachable,
      url: sitemapProbe.url,
      source: sitemapProbe.source,
      kind: sitemapProbe.kind,
      urlCount: sitemapProbe.urlCount,
      validXml: sitemapProbe.validXml,
      truncated: sitemapProbe.truncated,
      invalidUrls: sitemapProbe.invalidUrls,
      entries: sitemapProbe.entries,
      indexSample: sitemapProbe.indexSample,
      challenge: sitemapProbe.challenge,
      paywall: sitemapProbe.paywall,
      skipped: sitemapProbe.skipped,
      unknownReason: sitemapProbe.unknownReason,
    } satisfies SitemapProbe,
    pages,
    adsTxt: adsProbe,
  };
  const results = runChecks(checksInput);

  const usableCount = pages.filter(
    (p) => p.ok && !p.challenge && !p.paywall && !p.skipped && p.extracted !== undefined,
  ).length;
  let coverage: CheckReport['coverage'];
  if (home.challenge || home.paywall) coverage = 'blocked';
  else if (!primaryPage?.ok && usableCount === 0) coverage = 'unreachable';
  else if (results.some((r) => r.status === 'UNKNOWN')) coverage = 'partial';
  else coverage = 'complete';

  const timing: TimingBreakdown | undefined = home.timing ?? primaryPage?.timing;

  const observationMode: ObservationMode = localMode ? 'local' : 'public';

  const report: CheckReport = {
    schemaVersion: SCHEMA_VERSION,
    checkSetVersion: CHECK_SET_VERSION,
    checkerVersion: CHECKER_VERSION,
    rulesVersion: RULES_VERSION,
    checkedAt,
    target: parsed.url.href,
    domain,
    targetPath: parsed.targetPath,
    profile,
    effectiveProfile,
    observationMode,
    userAgent,
    requestsUsed: fetcher.requestCount(),
    maxRequests: MAX_REQUESTS_PER_RUN,
    ...(timing !== undefined ? { timing } : {}),
    coverage,
    summary: summarize(results),
    results,
    pages: pages.map((page) => toReportPage(page, robotsParsed)),
    robots: toReportRobots(robotsProbe, robotsParsed, origin, pages, robotsAnalysis),
    adsTxt: {
      fetched: adsProbe.fetched,
      present: adsProbe.present,
      ...(adsProbe.status !== undefined ? { status: adsProbe.status } : {}),
      ...(adsProbe.managedRedirect !== undefined
        ? { managedRedirect: adsProbe.managedRedirect }
        : {}),
      ...(adsProbe.adsTxt ? { recordCount: adsProbe.adsTxt.records.length } : {}),
      ...(adsProbe.issueCount !== undefined ? { issueCount: adsProbe.issueCount } : {}),
    } satisfies ReportAdsTxt,
    llmsTxt,
    canonicalization: {
      inputHost: canonicalization.inputHost,
      ...(canonicalization.canonicalHost !== undefined
        ? { canonicalHost: canonicalization.canonicalHost }
        : {}),
      http: canonicalization.http,
      alternate: canonicalization.alternate,
    } satisfies ReportCanonicalization,
  };

  if (!options.fetcher) await fetcher.close();
  return report;
}

/** Domain-friendly alias for {@link checkTarget}. */
export const checkDomain = checkTarget;

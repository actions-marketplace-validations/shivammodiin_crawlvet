import { AI_SEARCH_BOTS, AI_TRAINING_BOTS, SEARCH_AD_BOTS } from './bots.ts';
import { makeResult } from './check-base.ts';
import { usableHtmlPage } from './page-evidence.ts';
import { type AdsTxt, findGoogleSeller } from './parsers/ads-txt.ts';
import { detectRobotsConflicts, type ExtractedHtml, noindexSource } from './parsers/html.ts';
import type { Robots } from './parsers/robots.ts';
import type { SitemapUrl } from './parsers/sitemap.ts';
import { publisherChecks } from './publisher-checks.ts';
import type {
  CheckProfile,
  CheckResult,
  RedirectHop,
  RobotsState,
  TimingBreakdown,
  UnknownReason,
} from './report.ts';

/**
 * The registry checks (pure): takes already-fetched, already-parsed inputs and returns
 * statuses + evidence. No I/O and no clock here, so every branch is unit-tested against
 * fixtures. Rules:
 *  - UNKNOWN is never promoted to FAIL or WARN ("not seen in raw HTML" != missing).
 *  - Bot challenges, WAF blocks, paywalls and budget skips are UNKNOWN with an
 *    `unknownReason` — never WARN with `whitelistCandidate: true`.
 *  - ads.txt checks are gated on monetization signals / publisher profile.
 */

export type { CheckStatus } from './report.ts';

export type ChallengeVendor =
  | 'cloudflare'
  | 'akamai'
  | 'datadome'
  | 'perimeterx'
  | 'imperva'
  | 'sucuri'
  | 'aws-waf'
  | 'vercel'
  | 'cloudfront'
  | 'captcha';

export type ChallengeDetection = { challenged: boolean; vendor?: ChallengeVendor };

export type PageProbe = {
  url: string;
  requested: string;
  ok: boolean;
  status?: number;
  finalUrl?: string;
  redirectChain?: string[];
  redirectHops?: RedirectHop[];
  robotsBlocked?: boolean;
  skipped?: 'budget' | 'deadline';
  challenge?: boolean;
  challengeVendor?: string;
  paywall?: boolean;
  failReason?: string;
  failReasonKind?: UnknownReason;
  extracted?: ExtractedHtml;
  ttfbMs?: number;
  timing?: TimingBreakdown;
  htmlBytes?: number;
  truncated?: boolean;
  redirectError?: 'redirect-loop' | 'too-many-redirects';
  nonHtml?: boolean;
};

export type HomeProbe = {
  ok: boolean;
  status?: number;
  finalUrl?: string;
  redirectChain?: string[];
  redirectHops?: RedirectHop[];
  https: boolean;
  hsts?: string | null;
  redirectError?: 'redirect-loop' | 'too-many-redirects';
  challenge?: boolean;
  challengeVendor?: string;
  paywall?: boolean;
  failReason?: string;
  unknownReason?: UnknownReason;
  timing?: TimingBreakdown;
};

export type ProbeOutcome =
  | 'redirect-to-canonical'
  | 'redirect-elsewhere'
  | '200-no-redirect'
  | 'no-dns'
  | 'challenge'
  | 'unreachable'
  | 'not-run';

export type CanonicalizationProbe = {
  inputHost: string;
  canonicalHost?: string;
  http: ProbeOutcome;
  alternate: ProbeOutcome;
  homepageOffSite?: string;
  alternateDowngrade?: boolean;
  /** Local mode: probes skipped intentionally (not a failure). */
  localMode?: boolean;
  /** A probe was cut short by budget/deadline. */
  skipped?: 'budget' | 'deadline';
  evidence: string[];
};

export type RobotsProbe = {
  fetched: boolean;
  status?: number;
  state?: RobotsState;
  robots?: Robots;
  readable?: boolean;
  url?: string;
  challenge?: boolean;
  challengeVendor?: string;
  paywall?: boolean;
  skipped?: 'budget' | 'deadline';
  unknownReason?: UnknownReason;
};

export type SitemapProbe = {
  found: boolean;
  reachable: boolean;
  url?: string;
  source?: 'robots' | 'default';
  kind?: string;
  urlCount?: number;
  validXml?: boolean;
  truncated?: boolean;
  invalidUrls?: number;
  entries?: readonly SitemapUrl[];
  indexSample?: boolean;
  challenge?: boolean;
  paywall?: boolean;
  skipped?: 'budget' | 'deadline';
  unknownReason?: UnknownReason;
};

export type AdsTxtProbe = {
  fetched: boolean;
  status?: number;
  present: boolean;
  managedRedirect?: string;
  adsTxt?: AdsTxt;
  truncated?: boolean;
  url?: string;
  challenge?: boolean;
  challengeVendor?: string;
  paywall?: boolean;
  skipped?: 'budget' | 'deadline';
  failKind?: UnknownReason;
  issueCount?: number;
  empty?: boolean;
};

export type ChecksInput = {
  domain: string;
  checkedAt?: string;
  profile?: CheckProfile;
  effectiveProfile?: Exclude<CheckProfile, 'auto'>;
  localMode?: boolean;
  /** The checked target is a specific page URL (not the site root). */
  pageTarget?: boolean;
  home: HomeProbe;
  canonicalization: CanonicalizationProbe;
  robots: RobotsProbe;
  sitemap: SitemapProbe;
  pages: PageProbe[];
  adsTxt: AdsTxtProbe;
};

const PAYWALL_HEADERS = [
  'crawler-price',
  'crawler-exact-price',
  'payment-required',
  'x-payment-required',
] as const;

const CHALLENGE_STATUSES = new Set([202, 403, 429, 503]);

function normalizeHeaders(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) out[key.toLowerCase()] = value;
  return out;
}

function header(headers: Record<string, string>, name: string): string {
  return (headers[name] ?? '').toLowerCase();
}

function hasCookie(cookieHeader: string, needle: string): boolean {
  return cookieHeader.toLowerCase().includes(needle.toLowerCase());
}

const CF_CHALLENGE_TITLE_RE =
  /^(?:just a moment(?:\.{3}|…)?|attention required!\s*\|\s*cloudflare)$/u;

function hasCloudflareChallengeTitle(body: string): boolean {
  const head = body.slice(0, 65_536).toLowerCase();
  let from = 0;
  while (from < head.length) {
    const open = head.indexOf('<title', from);
    if (open === -1) return false;
    const nextChar = head[open + 6];
    if (
      nextChar !== '>' &&
      nextChar !== '/' &&
      nextChar !== ' ' &&
      nextChar !== '\t' &&
      nextChar !== '\n' &&
      nextChar !== '\r' &&
      nextChar !== '\f'
    ) {
      from = open + 6;
      continue;
    }
    const openEnd = head.indexOf('>', open + 6);
    if (openEnd === -1) return false;
    if (head[openEnd - 1] === '/') {
      from = openEnd + 1;
      continue;
    }
    const close = head.indexOf('</title>', openEnd + 1);
    if (close === -1) return false;
    if (CF_CHALLENGE_TITLE_RE.test(head.slice(openEnd + 1, close).trim())) {
      return true;
    }
    from = close + 8;
  }
  return false;
}

function detectHttp200Challenge(body: string): ChallengeDetection | null {
  const hasCfTitle =
    hasCloudflareChallengeTitle(body) || body.includes('checking your browser before accessing');
  const hasCfToken =
    body.includes('/cdn-cgi/challenge-platform') ||
    body.includes('__cf_chl') ||
    body.includes('cf-browser-verification');
  if (hasCfTitle && hasCfToken) {
    return { challenged: true, vendor: 'cloudflare' };
  }

  if (body.includes('captcha-delivery.com') && body.includes('datadome')) {
    return { challenged: true, vendor: 'datadome' };
  }

  if (body.includes('px-captcha') && (body.includes('_pxhd') || body.includes('px-cdn.net'))) {
    return { challenged: true, vendor: 'perimeterx' };
  }

  if (body.includes('_incapsula_resource')) {
    return { challenged: true, vendor: 'imperva' };
  }

  if (
    body.includes('vercel security checkpoint') ||
    (body.includes('vercel-challenge') && body.includes('checkpoint'))
  ) {
    return { challenged: true, vendor: 'vercel' };
  }

  return null;
}

/**
 * Detect a bot challenge / WAF block from status + headers + body. Covers Cloudflare,
 * Akamai, DataDome, PerimeterX/HUMAN, Imperva, Sucuri, AWS WAF, Vercel Checkpoint,
 * CloudFront HTTP 202 edge challenges (header-backed only), strict multi-marker HTTP 200
 * browser challenges, and generic CAPTCHA interstitials.
 */
export function detectChallenge(
  status: number | undefined,
  rawHeaders: Record<string, string> = {},
  rawBody = '',
): ChallengeDetection {
  const headers = normalizeHeaders(rawHeaders);
  const body = (rawBody ?? '').toLowerCase();
  const server = header(headers, 'server');
  const cookie = header(headers, 'set-cookie');
  const challengeStatus = status !== undefined && CHALLENGE_STATUSES.has(status);
  const is202 = status === 202;

  const cfMitigated = header(headers, 'cf-mitigated');
  if (cfMitigated.includes('challenge') || cfMitigated === 'managed_challenge') {
    return { challenged: true, vendor: 'cloudflare' };
  }

  const awsAction = header(headers, 'x-amzn-waf-action');
  if (awsAction === 'challenge' || awsAction === 'captcha' || awsAction === 'block') {
    return { challenged: true, vendor: 'aws-waf' };
  }

  const vercelMitigated = header(headers, 'x-vercel-mitigated');
  if (vercelMitigated.includes('challenge')) {
    return { challenged: true, vendor: 'vercel' };
  }

  if (status === 200) {
    const http200Challenge = detectHttp200Challenge(body);
    if (http200Challenge !== null) return http200Challenge;
  }

  const cfBody =
    body.includes('just a moment') ||
    body.includes('cf-challenge') ||
    body.includes('cf-browser-verification') ||
    body.includes('/cdn-cgi/challenge-platform') ||
    body.includes('attention required! | cloudflare') ||
    body.includes('checking your browser before accessing') ||
    body.includes('__cf_chl') ||
    (body.includes('verify you are human') && body.includes('cloudflare'));
  if (challengeStatus && cfBody) {
    return { challenged: true, vendor: 'cloudflare' };
  }

  if (challengeStatus) {
    // CloudFront / AWS WAF HTTP 202 edge challenge: require explicit edge/WAF headers.
    const hasCloudFrontHeader =
      server.includes('cloudfront') ||
      headers['x-amz-cf-id'] !== undefined ||
      headers['x-amz-cf-pop'] !== undefined;
    const hasAwsWafHeader = awsAction !== '';
    if (is202 && (hasCloudFrontHeader || hasAwsWafHeader)) {
      if (
        hasAwsWafHeader ||
        body.includes('aws-waf-token') ||
        body.includes('awswaf') ||
        body.includes('challenge.js')
      ) {
        return { challenged: true, vendor: 'aws-waf' };
      }
      return { challenged: true, vendor: 'cloudfront' };
    }

    if (
      server.includes('cloudflare') ||
      headers['cf-ray'] !== undefined ||
      body.includes('cloudflare')
    ) {
      if (cfBody || body.includes('challenge')) return { challenged: true, vendor: 'cloudflare' };
    }

    if (
      server.includes('akamai') ||
      headers['akamai-grn'] !== undefined ||
      body.includes('akamai bot manager') ||
      body.includes('_abck') ||
      body.includes('bm-verify') ||
      (body.includes('access denied') && body.includes('reference #'))
    ) {
      return { challenged: true, vendor: 'akamai' };
    }

    if (
      headers['x-datadome'] !== undefined ||
      headers['x-dd-b'] !== undefined ||
      hasCookie(cookie, 'datadome') ||
      body.includes('datadome') ||
      body.includes('captcha-delivery.com') ||
      body.includes('dd_captcha')
    ) {
      return { challenged: true, vendor: 'datadome' };
    }

    if (
      headers['x-px'] !== undefined ||
      body.includes('px-captcha') ||
      body.includes('_pxhd') ||
      body.includes('perimeterx') ||
      body.includes('human security') ||
      body.includes('px-block') ||
      body.includes('blocked because we believe you are a bot') ||
      body.includes('captcha.px-cdn.net')
    ) {
      return { challenged: true, vendor: 'perimeterx' };
    }

    if (
      server.includes('incapsula') ||
      headers['x-iinfo'] !== undefined ||
      hasCookie(cookie, 'incap_ses') ||
      hasCookie(cookie, 'visid_incap') ||
      body.includes('incapsula incident') ||
      body.includes('_incapsula_resource') ||
      body.includes('request unsuccessful. incapsula')
    ) {
      return { challenged: true, vendor: 'imperva' };
    }

    if (
      server.includes('sucuri') ||
      headers['x-sucuri-id'] !== undefined ||
      headers['x-sucuri-block'] !== undefined ||
      body.includes('sucuri website firewall') ||
      body.includes('sucuri_cloudproxy') ||
      body.includes('access denied - sucuri')
    ) {
      return { challenged: true, vendor: 'sucuri' };
    }

    if (
      !is202 &&
      (body.includes('aws-waf-token') || body.includes('awswaf') || body.includes('challenge.js'))
    ) {
      return { challenged: true, vendor: 'aws-waf' };
    }

    if (
      body.includes('vercel security checkpoint') ||
      body.includes('vercel-challenge') ||
      (body.includes('checkpoint') && body.includes('vercel'))
    ) {
      return { challenged: true, vendor: 'vercel' };
    }

    if (
      body.includes('g-recaptcha') ||
      body.includes('h-captcha') ||
      body.includes('cf-turnstile') ||
      body.includes('captcha') ||
      body.includes('verify you are human') ||
      body.includes('are you a robot') ||
      body.includes('human verification')
    ) {
      return { challenged: true, vendor: 'captcha' };
    }
  }

  return { challenged: false };
}

/** Boolean wrapper over {@link detectChallenge}. Accepts `(status, body)` for convenience. */
export function looksLikeChallenge(
  status: number | undefined,
  headersOrBody: Record<string, string> | string = {},
  body = '',
): boolean {
  if (typeof headersOrBody === 'string') {
    return detectChallenge(status, {}, headersOrBody).challenged;
  }
  return detectChallenge(status, headersOrBody, body).challenged;
}

/** HTTP 402 or crawler-payment headers: a paywall, reported quietly as UNKNOWN. */
export function isPaywalled(
  status: number | undefined,
  rawHeaders: Record<string, string> = {},
): boolean {
  if (status === 402) return true;
  const headers = normalizeHeaders(rawHeaders);
  return PAYWALL_HEADERS.some((name) => headers[name] !== undefined);
}

function firstPubId(pages: PageProbe[]): string | undefined {
  for (const p of pages) {
    if (!usableHtmlPage(p)) continue;
    const ids = p.extracted.adsense.publisherIds ?? [];
    if (ids.length > 0) return ids[0];
    const meta = p.extracted.adsense.metaAccount;
    if (meta?.startsWith('ca-pub-')) return meta;
  }
  return undefined;
}

function safePath(url: string): string {
  try {
    const u = new URL(url);
    return `${u.origin}${u.pathname}`;
  } catch {
    return url.split('?')[0] ?? url;
  }
}

function notFetchedReason(skipped: 'budget' | 'deadline'): string {
  return skipped === 'deadline'
    ? 'not fetched: request time budget reached'
    : 'not fetched: request budget reached';
}

function failureReason(reason: UnknownReason | undefined, fallback: UnknownReason): UnknownReason {
  return reason ?? fallback;
}

function check1Homepage(home: HomeProbe, localMode: boolean): CheckResult {
  if (home.challenge) {
    const vendor = home.challengeVendor ? ` (${home.challengeVendor})` : '';
    return makeResult(1, 'UNKNOWN', [`homepage returned a bot-challenge page${vendor}`], {
      unknownReason: 'waf',
    });
  }
  if (home.paywall) {
    return makeResult(1, 'UNKNOWN', ['homepage returned a paywall / payment-required response'], {
      unknownReason: 'paywall',
    });
  }
  if (!home.ok) {
    return makeResult(
      1,
      'UNKNOWN',
      [`homepage not fetched: ${home.failReason ?? 'request failed'}`],
      { unknownReason: failureReason(home.unknownReason, 'network') },
    );
  }
  const hops = (home.redirectChain?.length ?? 1) - 1;
  const evidence = [`status ${home.status}`, `${hops} redirect(s)`, `final ${home.finalUrl}`];
  if (localMode) {
    // Local preview: http is expected; only a clean 200 with a short chain passes.
    if (home.status === 200 && hops <= 2) return makeResult(1, 'PASS', evidence);
    return makeResult(1, 'WARN', [...evidence, 'local target did not return a clean 200']);
  }
  if (home.status === 200 && home.https && hops <= 2) return makeResult(1, 'PASS', evidence);
  if (!home.https) {
    return makeResult(1, 'FAIL', [...evidence, 'final URL is not HTTPS'], {
      whitelistCandidate: true,
    });
  }
  if (home.status !== 200) {
    return makeResult(1, 'WARN', evidence, { whitelistCandidate: true });
  }
  return makeResult(1, 'WARN', [...evidence, 'more than 2 redirects']);
}

function check2Consistency(c: CanonicalizationProbe, localMode: boolean): CheckResult {
  if (localMode || c.localMode) {
    return makeResult(2, 'NOT_APPLICABLE', [
      'loopback target: http→https and www sibling probes skipped',
    ]);
  }
  if (c.canonicalHost === undefined) {
    if (c.homepageOffSite) {
      return makeResult(
        2,
        'UNKNOWN',
        [
          `homepage redirects to another site (${c.homepageOffSite}); canonicalization not assessed`,
        ],
        { unknownReason: 'not_observed' },
      );
    }
    return makeResult(2, 'UNKNOWN', ['homepage not fetched; canonical host unknown'], {
      unknownReason: c.skipped ? 'budget' : 'not_observed',
    });
  }

  const httpWarn = c.http === '200-no-redirect' || c.http === 'redirect-elsewhere';
  const altWarn = c.alternate === '200-no-redirect' || c.alternate === 'redirect-elsewhere';
  if (httpWarn || altWarn) {
    return makeResult(2, 'WARN', [
      ...c.evidence,
      'Duplicate content on more than one host can split ranking signals.',
    ]);
  }

  const httpOk = c.http === 'redirect-to-canonical';
  const altOk = c.alternate === 'redirect-to-canonical' || c.alternate === 'no-dns';
  if (httpOk && altOk) return makeResult(2, 'PASS', c.evidence);
  return makeResult(2, 'UNKNOWN', c.evidence, {
    unknownReason: c.skipped ? 'budget' : 'not_observed',
  });
}

function sampledPaths(pages: PageProbe[]): string[] {
  const paths: string[] = [];
  for (const p of pages) {
    if (p.skipped || p.robotsBlocked) continue;
    try {
      const path = new URL(p.requested).pathname || '/';
      if (!paths.includes(path)) paths.push(path);
    } catch {
      /* ignore unparseable */
    }
  }
  if (paths.length === 0) paths.push('/');
  return paths.slice(0, 10);
}

function botGroupSummary(agents: readonly string[], robots: Robots, paths: string[]): string {
  const blocked: string[] = [];
  for (const bot of agents) {
    const disallowed = paths.filter((path) => !robots.isAllowedFor(bot, path));
    if (disallowed.length > 0) blocked.push(`${bot} (${disallowed.join(', ')})`);
  }
  return blocked.length === 0 ? 'all allowed' : `disallowed — ${blocked.join('; ')}`;
}

function check3Robots(robots: RobotsProbe, pages: PageProbe[]): CheckResult {
  const state = robots.state;
  if (robots.challenge || state === 'waf') {
    const vendor = robots.challengeVendor ? ` (${robots.challengeVendor})` : '';
    return makeResult(
      3,
      'UNKNOWN',
      [`robots.txt returned a bot-challenge/firewall page${vendor}; it could not be assessed`],
      { unknownReason: 'waf' },
    );
  }
  if (robots.paywall || state === 'paywall') {
    return makeResult(3, 'UNKNOWN', ['robots.txt returned a paywall / payment-required response'], {
      unknownReason: 'paywall',
    });
  }
  if (robots.skipped || state === 'skipped_budget') {
    return makeResult(3, 'UNKNOWN', [notFetchedReason(robots.skipped ?? 'budget')], {
      unknownReason: 'budget',
    });
  }
  if (state === 'allow_all_404') {
    return makeResult(3, 'PASS', [
      'robots.txt absent (404/410): allow-all per RFC 9309; every bot allowed',
    ]);
  }
  if (state === 'empty_200') {
    return makeResult(3, 'PASS', [
      'robots.txt returned 200 with no rules: allow-all; every bot allowed',
    ]);
  }
  if (state === 'malformed') {
    return makeResult(3, 'WARN', [
      'robots.txt returned 200 but is malformed and could not be parsed',
    ]);
  }
  if (state === 'error') {
    return makeResult(
      3,
      'UNKNOWN',
      [
        `robots.txt not reachable${robots.status ? ` (status ${robots.status})` : ''}; could not be assessed`,
      ],
      { unknownReason: failureReason(robots.unknownReason, 'network') },
    );
  }
  if (!robots.robots) {
    if (!robots.fetched) {
      return makeResult(3, 'UNKNOWN', ['robots.txt not fetched; could not be assessed'], {
        unknownReason: failureReason(robots.unknownReason, 'not_observed'),
      });
    }
    return makeResult(3, 'WARN', ['robots.txt fetched but could not be parsed']);
  }
  if (robots.readable === false) {
    return makeResult(3, 'WARN', [
      'robots.txt fetched but not readable (non-text or no parseable lines)',
    ]);
  }

  const parsed = robots.robots;
  const paths = sampledPaths(pages);
  const evidence: string[] = ['robots.txt reachable'];
  evidence.push(`AI search (context): ${botGroupSummary(AI_SEARCH_BOTS, parsed, paths)}`);
  evidence.push(`AI training (info): ${botGroupSummary(AI_TRAINING_BOTS, parsed, paths)}`);

  const blocked: string[] = [];
  for (const bot of SEARCH_AD_BOTS) {
    for (const path of paths) {
      if (!parsed.isAllowedFor(bot, path)) blocked.push(`${bot} disallowed for ${path}`);
    }
  }
  if (blocked.length > 0) {
    return makeResult(3, 'WARN', [...evidence, ...blocked], { whitelistCandidate: true });
  }
  return makeResult(3, 'PASS', [...evidence, 'search & ad bots allowed for sampled paths']);
}

function check4Sitemap(sitemap: SitemapProbe): CheckResult {
  if (sitemap.challenge) {
    return makeResult(
      4,
      'UNKNOWN',
      ['sitemap returned a bot-challenge/firewall page; it could not be assessed'],
      { unknownReason: 'waf' },
    );
  }
  if (sitemap.paywall) {
    return makeResult(4, 'UNKNOWN', ['sitemap returned a paywall / payment-required response'], {
      unknownReason: 'paywall',
    });
  }
  if (sitemap.skipped) {
    return makeResult(4, 'UNKNOWN', [notFetchedReason(sitemap.skipped)], {
      unknownReason: 'budget',
    });
  }
  if (sitemap.unknownReason) {
    return makeResult(
      4,
      'UNKNOWN',
      [`sitemap could not be assessed${sitemap.url ? `: ${sitemap.url}` : ''}`],
      { unknownReason: sitemap.unknownReason },
    );
  }
  if (sitemap.found && sitemap.reachable) {
    if (sitemap.kind === 'urlset' || sitemap.kind === 'index') {
      return makeResult(4, 'PASS', [
        `sitemap ${sitemap.url}`,
        `via ${sitemap.source}`,
        `${sitemap.kind}, ${sitemap.urlCount ?? 0} url(s)`,
      ]);
    }
    return makeResult(4, 'WARN', [`sitemap fetched but not parseable: ${sitemap.url}`]);
  }
  if (sitemap.found && !sitemap.reachable) {
    return makeResult(
      4,
      sitemap.unknownReason ? 'UNKNOWN' : 'WARN',
      [`sitemap declared but not reachable: ${sitemap.url}`],
      sitemap.unknownReason ? { unknownReason: sitemap.unknownReason } : {},
    );
  }
  return makeResult(4, 'WARN', ['no sitemap found at robots Sitemap: or /sitemap.xml']);
}

function check5Pages(pages: PageProbe[]): CheckResult {
  if (pages.length === 0) {
    return makeResult(5, 'UNKNOWN', ['no pages were sampled'], { unknownReason: 'not_observed' });
  }
  const evidence: string[] = [];
  let ok = 0;
  let bad = 0;
  let failed = 0;
  let firstFailure: UnknownReason | undefined;
  let skippedCount = 0;
  for (const p of pages) {
    const path = safePath(p.requested);
    if (p.robotsBlocked) {
      evidence.push(`${path}: not fetched (robots.txt disallows our checker)`);
    } else if (p.skipped) {
      skippedCount += 1;
      evidence.push(`${path}: ${notFetchedReason(p.skipped)}`);
    } else if (p.challenge) {
      const vendor = p.challengeVendor ? ` (${p.challengeVendor})` : '';
      evidence.push(`${path}: bot-challenge page${vendor}`);
      failed += 1;
      firstFailure ??= 'waf';
    } else if (p.paywall) {
      evidence.push(`${path}: paywall / payment-required response`);
      failed += 1;
      firstFailure ??= 'paywall';
    } else if (!p.ok) {
      evidence.push(`${path}: ${p.failReason ?? 'fetch failed'}`);
      failed += 1;
      firstFailure ??= p.failReasonKind ?? 'network';
    } else if (p.status === 200) {
      evidence.push(`${path}: 200`);
      ok += 1;
    } else {
      evidence.push(`${path}: ${p.status}`);
      bad += 1;
    }
  }
  if (bad > 0) return makeResult(5, 'WARN', evidence);
  if (failed > 0) {
    return makeResult(5, 'UNKNOWN', evidence, {
      unknownReason: firstFailure ?? 'network',
    });
  }
  if (ok === 0) {
    return makeResult(5, 'UNKNOWN', evidence, {
      unknownReason: skippedCount > 0 ? 'budget' : 'not_observed',
    });
  }
  return makeResult(5, 'PASS', evidence);
}

function check6Noindex(pages: PageProbe[], robots?: Robots): CheckResult {
  const fetched = pages.filter(usableHtmlPage);
  if (fetched.length === 0) {
    return makeResult(6, 'UNKNOWN', ['no sampled page HTML available'], {
      unknownReason: 'not_observed',
    });
  }
  const noindexed: string[] = [];
  const conflictEvidence: string[] = [];
  let hasNoindexConflict = false;

  for (const p of fetched) {
    const path = safePath(p.requested);
    if (p.extracted.hasNoindex) {
      const src = noindexSource(p.extracted) ?? 'source unavailable';
      noindexed.push(`${path} (${src})`);
    }
    const googlebotBlocked = robots ? !robots.isAllowedForGooglebot(p.requested) : false;
    const conflicts = detectRobotsConflicts(
      p.extracted,
      Boolean(p.robotsBlocked || googlebotBlocked),
    );
    for (const conflict of conflicts) {
      if (conflict.kind === 'header_vs_meta_noindex') hasNoindexConflict = true;
      conflictEvidence.push(`${path}: ${conflict.kind} — ${conflict.detail}`);
    }
  }

  if (hasNoindexConflict) {
    const evidence: string[] = [];
    if (noindexed.length > 0) evidence.push(`noindex on: ${noindexed.join(', ')}`);
    evidence.push(...conflictEvidence);
    return makeResult(6, 'FAIL', evidence, { whitelistCandidate: true });
  }
  if (noindexed.length > 0 || conflictEvidence.length > 0) {
    const evidence: string[] = [];
    if (noindexed.length > 0) evidence.push(`noindex on: ${noindexed.join(', ')}`);
    evidence.push(...conflictEvidence);
    return makeResult(
      6,
      'WARN',
      evidence,
      noindexed.length > 0 ? { whitelistCandidate: true } : {},
    );
  }
  return makeResult(6, 'PASS', ['no noindex on sampled content pages']);
}

function check7Canonical(pages: PageProbe[]): CheckResult {
  const fetched = pages.filter(usableHtmlPage);
  if (fetched.length === 0) {
    return makeResult(7, 'UNKNOWN', ['no sampled page HTML available'], {
      unknownReason: 'not_observed',
    });
  }
  const evidence: string[] = [];
  const offHost: string[] = [];
  let invalid = 0;
  let withCanonical = 0;
  for (const p of fetched) {
    const c = p.extracted.canonical;
    if (p.extracted.publisher?.canonicalState === 'invalid') {
      invalid += 1;
      evidence.push(`${safePath(p.requested)}: invalid canonical`);
      continue;
    }
    if (!c) {
      evidence.push(`${safePath(p.requested)}: no canonical`);
      continue;
    }
    withCanonical += 1;
    if (!c.sameHost) offHost.push(`${safePath(p.requested)} → ${safePath(c.href)}`);
    else evidence.push(`${safePath(p.requested)}: same-host canonical`);
  }
  if (offHost.length > 0) {
    return makeResult(7, 'WARN', [`off-host canonical: ${offHost.join(', ')}`, ...evidence]);
  }
  if (invalid) return makeResult(7, 'WARN', evidence);
  if (withCanonical === 0) {
    return makeResult(7, 'WARN', ['no canonical tags seen on sampled pages']);
  }
  return makeResult(7, 'PASS', evidence);
}

function check8AdsTxtReachable(ads: AdsTxtProbe, monetizationActive: boolean): CheckResult {
  if (ads.challenge) {
    const vendor = ads.challengeVendor ? ` (${ads.challengeVendor})` : '';
    return makeResult(
      8,
      'UNKNOWN',
      [`ads.txt returned a bot-challenge/firewall page${vendor}; it could not be assessed`],
      { unknownReason: 'waf' },
    );
  }
  if (ads.paywall) {
    return makeResult(8, 'UNKNOWN', ['ads.txt returned a paywall / payment-required response'], {
      unknownReason: 'paywall',
    });
  }
  if (ads.skipped) {
    return makeResult(8, 'UNKNOWN', [notFetchedReason(ads.skipped)], {
      unknownReason: 'budget',
    });
  }
  if (ads.failKind) {
    return makeResult(8, 'UNKNOWN', ['ads.txt could not be fetched; it could not be assessed'], {
      unknownReason: ads.failKind,
    });
  }
  if (ads.status !== undefined && ads.status !== 200 && ads.status !== 404 && ads.status !== 410) {
    const reason: UnknownReason =
      ads.status === 403 || ads.status === 429 || ads.status === 503 ? 'waf' : 'network';
    return makeResult(
      8,
      'UNKNOWN',
      [`ads.txt returned status ${ads.status}; it could not be assessed`],
      { unknownReason: reason },
    );
  }

  const empty = ads.present && (ads.adsTxt?.records.length ?? 0) === 0 && !ads.managedRedirect;

  if (!monetizationActive) {
    if (ads.present && !empty) {
      const ev = [`ads.txt reachable at ${ads.url}`];
      if (ads.managedRedirect) ev.push(`managed redirect → ${ads.managedRedirect}`);
      return makeResult(8, 'PASS', ev);
    }
    if (ads.present && empty) {
      return makeResult(8, 'NOT_APPLICABLE', [
        'no ad signals and ads.txt is empty; monetization checks not applicable',
      ]);
    }
    return makeResult(8, 'NOT_APPLICABLE', [
      `no ad signals${ads.status ? ` and ads.txt absent (status ${ads.status})` : ' and no ads.txt'}; monetization checks not applicable`,
    ]);
  }

  if (ads.present) {
    if (empty) {
      return makeResult(8, 'WARN', [`ads.txt reachable at ${ads.url} but no records parsed`]);
    }
    const ev = [`ads.txt reachable at ${ads.url}`];
    if (ads.managedRedirect) ev.push(`managed redirect → ${ads.managedRedirect}`);
    return makeResult(8, 'PASS', ev);
  }
  return makeResult(8, 'WARN', [
    `ads.txt not reachable${ads.status ? ` (status ${ads.status})` : ''}`,
  ]);
}

function check9AdsTxtGoogle(
  ads: AdsTxtProbe,
  pages: PageProbe[],
  monetizationActive: boolean,
): CheckResult {
  if (ads.challenge) {
    return makeResult(
      9,
      'UNKNOWN',
      ['ads.txt returned a bot-challenge/firewall page; it could not be assessed'],
      { unknownReason: 'waf' },
    );
  }
  if (ads.paywall) {
    return makeResult(9, 'UNKNOWN', ['ads.txt returned a paywall / payment-required response'], {
      unknownReason: 'paywall',
    });
  }
  if (ads.skipped) {
    return makeResult(9, 'UNKNOWN', [notFetchedReason(ads.skipped)], {
      unknownReason: 'budget',
    });
  }
  if (ads.failKind) {
    return makeResult(9, 'UNKNOWN', ['ads.txt could not be fetched; it could not be assessed'], {
      unknownReason: ads.failKind,
    });
  }

  const usablePages = pages.filter(usableHtmlPage);
  const nonMonetizedNoAds = !monetizationActive && !ads.present;
  if (usablePages.length === 0) {
    if (nonMonetizedNoAds) {
      return makeResult(9, 'NOT_APPLICABLE', [
        'no usable page HTML and no ads.txt: publisher-line check not applicable',
      ]);
    }
    return makeResult(
      9,
      'UNKNOWN',
      ['no usable sampled page HTML available; AdSense publisher ID not assessed'],
      { unknownReason: 'not_observed' },
    );
  }
  const pubId = firstPubId(usablePages);
  if (!pubId) {
    return makeResult(9, 'NOT_APPLICABLE', ['no AdSense publisher ID found on sampled pages']);
  }
  const shown = `…${pubId.slice(-4)}`;
  const seller = ads.present && ads.adsTxt ? findGoogleSeller(ads.adsTxt, pubId) : null;
  if (seller) {
    return makeResult(9, 'PASS', [
      `google.com line present for pub id ${shown}`,
      `relationship ${seller.relationship}`,
      ...(ads.managedRedirect ? [`ads.txt is managed (redirects to ${ads.managedRedirect})`] : []),
    ]);
  }
  if (ads.managedRedirect) {
    return makeResult(9, 'WARN', [
      `pub id ${shown}`,
      `ads.txt is managed (redirects to ${ads.managedRedirect})`,
      'A managed ads.txt is expected for premium networks; verify by hand before acting.',
    ]);
  }
  if (!ads.present || !ads.adsTxt) {
    return makeResult(9, 'WARN', [`pub id ${shown} found on pages, but ads.txt is not reachable`]);
  }
  const pubInPageHtml = usablePages.some((p) =>
    (p.extracted.adsense.publisherIds ?? []).includes(pubId),
  );
  const directWithRecords = !ads.managedRedirect && (ads.adsTxt.records.length ?? 0) >= 1;
  const isCandidate = pubInPageHtml && directWithRecords;
  return makeResult(
    9,
    'WARN',
    [
      `no google.com line matching pub id ${shown} in ads.txt`,
      'WARN by default: re-check and confirm context before treating as a problem.',
    ],
    isCandidate ? { whitelistCandidate: true } : {},
  );
}

function check10AdScript(pages: PageProbe[], ads: AdsTxtProbe): CheckResult {
  const fetched = pages.filter(usableHtmlPage);
  if (fetched.length === 0) {
    return makeResult(10, 'UNKNOWN', ['no sampled page HTML available'], {
      unknownReason: 'not_observed',
    });
  }
  const networks = new Set<string>();
  let adsenseSeen = false;
  for (const p of fetched) {
    if (p.extracted.adsense.scriptFound) adsenseSeen = true;
    for (const n of p.extracted.adNetworks ?? []) networks.add(n);
  }
  const evidence: string[] = [];
  if (adsenseSeen) evidence.push('AdSense script seen');
  if (networks.size > 0) evidence.push(`ad network(s): ${[...networks].join(', ')}`);
  if (adsenseSeen || networks.size > 0) return makeResult(10, 'PASS', evidence);
  const note = ads.managedRedirect
    ? 'Managed ads.txt suggests a premium network; ad code may load via JavaScript.'
    : 'Ad code is often injected by JavaScript, so raw HTML alone cannot confirm it.';
  return makeResult(10, 'UNKNOWN', ['no ad script seen in raw HTML', note], {
    unknownReason: 'js',
  });
}

function check11Analytics(pages: PageProbe[]): CheckResult {
  const fetched = pages.filter(usableHtmlPage);
  if (fetched.length === 0) {
    return makeResult(11, 'UNKNOWN', ['no sampled page HTML available'], {
      unknownReason: 'not_observed',
    });
  }
  const ga4 = new Set<string>();
  const gtm = new Set<string>();
  for (const p of fetched) {
    for (const id of p.extracted.analytics.ga4Ids ?? []) ga4.add(id);
    for (const id of p.extracted.analytics.gtmIds ?? []) gtm.add(id);
  }
  const evidence: string[] = [];
  if (ga4.size > 0) evidence.push(`GA4: ${[...ga4].join(', ')}`);
  if (gtm.size > 0) evidence.push(`GTM: ${[...gtm].join(', ')}`);
  if (ga4.size > 0 || gtm.size > 0) return makeResult(11, 'PASS', evidence);
  return makeResult(
    11,
    'UNKNOWN',
    [
      'no GA4/GTM tag seen in raw HTML',
      'Tags may be loaded via a tag manager or after consent, so absence is not proof.',
    ],
    { unknownReason: 'js' },
  );
}

function check12StructuredData(pages: PageProbe[]): CheckResult {
  const fetched = pages.filter(usableHtmlPage);
  if (fetched.length === 0) {
    return makeResult(
      12,
      'UNKNOWN',
      ['no usable sampled page HTML available; structured data not assessed'],
      { unknownReason: 'not_observed' },
    );
  }
  const types = new Set<string>();
  for (const p of fetched) for (const t of p.extracted.jsonLdTypes ?? []) types.add(t);
  if (types.size > 0) {
    return makeResult(12, 'PASS', [`JSON-LD types: ${[...types].join(', ')}`]);
  }
  return makeResult(12, 'PASS', ['none seen in raw HTML (info only; may be added by JavaScript)']);
}

export function runChecks(input: ChecksInput): CheckResult[] {
  const localMode = input.localMode === true;
  const effectiveProfile = input.effectiveProfile ?? 'saas';
  const hasAdSignals = input.pages.some(
    (p) =>
      p.extracted !== undefined &&
      (p.extracted.adsense.scriptFound || p.extracted.adNetworks.length > 0),
  );
  const monetizationActive = effectiveProfile === 'publisher' || hasAdSignals;
  return [
    check1Homepage(input.home, localMode),
    check2Consistency(input.canonicalization, localMode),
    check3Robots(input.robots, input.pages),
    check4Sitemap(input.sitemap),
    check5Pages(input.pages),
    check6Noindex(input.pages, input.robots.robots),
    check7Canonical(input.pages),
    check8AdsTxtReachable(input.adsTxt, monetizationActive),
    check9AdsTxtGoogle(input.adsTxt, input.pages, monetizationActive),
    check10AdScript(input.pages, input.adsTxt),
    check11Analytics(input.pages),
    check12StructuredData(input.pages),
    ...publisherChecks(input, monetizationActive),
  ];
}

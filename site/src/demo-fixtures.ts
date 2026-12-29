/**
 * Build-time embedded synthetic CheckReport v3 fixtures for the offline /compare/ route.
 * Clearly labeled synthetic (domain: example.test). Covers all 6 canonical diff scenarios:
 *   1. Accidental noindex on a key page (Check 6 PASS -> WARN + /pricing noindex change)
 *   2. robots.txt blocking a search crawler (Check 3 PASS -> WARN + Googlebot true -> false)
 *   3. Canonical drift to another host (Checks 7 & 15 PASS -> WARN + off-origin canonical)
 *   4. ads.txt broken/unreachable regression (Checks 8 & 16 PASS -> FAIL, Check 9 -> UNKNOWN)
 *   5. Coverage loss via WAF challenge (Check 5 PASS -> UNKNOWN; Check 17 FAIL -> UNKNOWN unresolved)
 *   6. Improvement / restored evidence (Checks 4 & 13 WARN -> PASS; Check 11 UNKNOWN -> PASS)
 */

import { analyzeRobotsTxt } from '../../packages/checker/src/parsers/robots-txt-analysis.ts';
import { CHECK_REGISTRY, type CheckId, type CheckStatus } from '../../packages/core/src/index.ts';
import type {
  CheckReportLike,
  DiffableBot,
  DiffableCheckResult,
  DiffableRobotsTrace,
} from '../../packages/diff/src/index.ts';

export const EXAMPLE_ID = 'accidental-noindex';
export const DEFAULT_SCENARIO_ID = EXAMPLE_ID;

export interface DemoScenario {
  readonly id:
    | 'accidental-noindex'
    | 'coverage-lost'
    | 'clean-release'
    | 'wordpress-plugin-update'
    | 'migration-trap';
  readonly label: string;
  readonly description: string;
  readonly diffLabel: string;
  readonly before: CheckReportLike;
  readonly after: CheckReportLike;
}

type UnknownReason = NonNullable<DiffableCheckResult['unknownReason']>;

interface CheckOverride {
  readonly status: CheckStatus;
  readonly evidence: readonly string[];
  readonly unknownReason?: UnknownReason;
}

function buildResults(overrides: Readonly<Record<CheckId, CheckOverride>>): DiffableCheckResult[] {
  return CHECK_REGISTRY.map((definition) => {
    const entry = overrides[definition.id];
    return {
      id: definition.id,
      key: definition.key,
      title: definition.title,
      status: entry.status,
      evidence: [...entry.evidence],
      ...(entry.unknownReason !== undefined ? { unknownReason: entry.unknownReason } : {}),
    };
  });
}

function buildBots(googlebotAllowedHome: boolean): DiffableBot[] {
  return [
    {
      bot: 'Googlebot',
      group: 'search_ad',
      allowedHome: googlebotAllowedHome,
      allowedPaths: {
        '/': googlebotAllowedHome,
        '/pricing': googlebotAllowedHome,
        '/blog/launch-guide': googlebotAllowedHome,
      },
    },
    { bot: 'AdsBot-Google', group: 'search_ad', allowedHome: true },
    { bot: 'Mediapartners-Google', group: 'search_ad', allowedHome: true },
    { bot: 'OAI-SearchBot', group: 'ai_search', allowedHome: true },
    { bot: 'ChatGPT-User', group: 'ai_search', allowedHome: true },
    { bot: 'PerplexityBot', group: 'ai_search', allowedHome: true },
    { bot: 'Google-Extended', group: 'ai_training', allowedHome: false },
    { bot: 'GPTBot', group: 'ai_training', allowedHome: false },
    { bot: 'ClaudeBot', group: 'ai_training', allowedHome: true },
    { bot: 'CCBot', group: 'ai_training', allowedHome: false },
  ];
}

function buildTraces(googlebotAllowedHome: boolean): DiffableRobotsTrace[] {
  return [
    {
      bot: 'Googlebot',
      path: '/',
      allowed: googlebotAllowedHome,
      matchedGroup: googlebotAllowedHome ? '*' : 'Googlebot',
      matchedGroupLine: googlebotAllowedHome ? 1 : 4,
      winningRule: googlebotAllowedHome
        ? { directive: 'Allow', pattern: '/', line: 2 }
        : { directive: 'Disallow', pattern: '/', line: 5 },
      reason: 'matched_rule',
    },
    {
      bot: 'AdsBot-Google',
      path: '/',
      allowed: true,
      matchedGroup: null,
      matchedGroupLine: null,
      winningRule: null,
      reason: 'special_bot_ignores_wildcard',
    },
    {
      bot: 'Mediapartners-Google',
      path: '/',
      allowed: true,
      matchedGroup: null,
      matchedGroupLine: null,
      winningRule: null,
      reason: 'special_bot_ignores_wildcard',
    },
    {
      bot: 'OAI-SearchBot',
      path: '/',
      allowed: true,
      matchedGroup: '*',
      matchedGroupLine: 1,
      winningRule: { directive: 'Allow', pattern: '/', line: 2 },
      reason: 'matched_rule',
    },
    {
      bot: 'ChatGPT-User',
      path: '/',
      allowed: true,
      matchedGroup: '*',
      matchedGroupLine: 1,
      winningRule: { directive: 'Allow', pattern: '/', line: 2 },
      reason: 'matched_rule',
    },
    {
      bot: 'PerplexityBot',
      path: '/',
      allowed: true,
      matchedGroup: '*',
      matchedGroupLine: 1,
      winningRule: { directive: 'Allow', pattern: '/', line: 2 },
      reason: 'matched_rule',
    },
    {
      bot: 'Google-Extended',
      path: '/',
      allowed: false,
      matchedGroup: 'Google-Extended',
      matchedGroupLine: 8,
      winningRule: { directive: 'Disallow', pattern: '/', line: 9 },
      reason: 'matched_rule',
    },
    {
      bot: 'GPTBot',
      path: '/',
      allowed: false,
      matchedGroup: 'GPTBot',
      matchedGroupLine: 11,
      winningRule: { directive: 'Disallow', pattern: '/', line: 12 },
      reason: 'matched_rule',
    },
    {
      bot: 'ClaudeBot',
      path: '/',
      allowed: true,
      matchedGroup: '*',
      matchedGroupLine: 1,
      winningRule: { directive: 'Allow', pattern: '/', line: 2 },
      reason: 'matched_rule',
    },
    {
      bot: 'CCBot',
      path: '/',
      allowed: false,
      matchedGroup: 'CCBot',
      matchedGroupLine: 14,
      winningRule: { directive: 'Disallow', pattern: '/', line: 15 },
      reason: 'matched_rule',
    },
  ];
}

export const BEFORE_REPORT: CheckReportLike = {
  schemaVersion: '3',
  checkSetVersion: 'v3',
  checkerVersion: '1.0.0',
  rulesVersion: '3',
  checkedAt: '2026-12-20T09:00:00.000Z',
  target: 'https://example.test/',
  domain: 'example.test',
  targetPath: '/',
  profile: 'publisher',
  effectiveProfile: 'publisher',
  observationMode: 'public',
  userAgent: 'CrawlVet/1.0 (synthetic-example)',
  requestsUsed: 8,
  maxRequests: 10,
  coverage: 'partial',
  timing: {
    dnsMs: 28,
    tcpMs: 42,
    tlsMs: 85,
    serverTtfbMs: 210,
    totalTtfbMs: 365,
  },
  summary: {
    total: 20,
    observed: 17,
    pass: 14,
    warn: 2,
    fail: 1,
    unknown: 3,
    notApplicable: 0,
    attention: 3,
  },
  results: buildResults({
    1: { status: 'PASS', evidence: ['HTTP 200 on https://example.test/ after 0 redirects.'] },
    2: {
      status: 'PASS',
      evidence: ['http://example.test/ and www redirect cleanly to https://example.test/.'],
    },
    3: {
      status: 'PASS',
      evidence: [
        'robots.txt returned HTTP 200; Googlebot, AdsBot-Google, and Mediapartners-Google allowed on /.',
      ],
    },
    4: {
      status: 'WARN',
      evidence: [
        'Declared sitemap https://example.test/sitemap.xml returned HTTP 302 before reaching XML.',
      ],
    },
    5: { status: 'PASS', evidence: ['All 4 sampled pages returned HTTP 200.'] },
    6: {
      status: 'PASS',
      evidence: ['No meta robots noindex or X-Robots-Tag noindex found on sampled pages.'],
    },
    7: { status: 'PASS', evidence: ['Sampled canonicals point to https://example.test/.'] },
    8: {
      status: 'PASS',
      evidence: ['https://example.test/ads.txt returned HTTP 200 (text/plain).'],
    },
    9: {
      status: 'PASS',
      evidence: ['Google DIRECT seller line matched the publisher profile example record.'],
    },
    10: {
      status: 'UNKNOWN',
      unknownReason: 'js',
      evidence: [
        'Raw HTML contains app-shell markup (mayNeedJavaScript: true); static HTTP cannot observe JS-injected ad slots.',
      ],
    },
    11: {
      status: 'UNKNOWN',
      unknownReason: 'js',
      evidence: [
        'Raw HTML did not contain static GA4/GTM tags; client-side loader suspected (mayNeedJavaScript: true).',
      ],
    },
    12: { status: 'PASS', evidence: ['JSON-LD types observed: Organization, WebSite, Article.'] },
    13: {
      status: 'WARN',
      evidence: ['HTTPS active, but Strict-Transport-Security header was absent on /.'],
    },
    14: { status: 'PASS', evidence: ['Homepage redirect chain length: 0 (<= 2).'] },
    15: {
      status: 'PASS',
      evidence: ['All sampled HTML pages carried self-referencing canonical tags.'],
    },
    16: {
      status: 'PASS',
      evidence: ['ads.txt parsed cleanly: 2 valid records, 0 structural issues.'],
    },
    17: {
      status: 'FAIL',
      evidence: ['Child sitemap /sitemap-posts.xml listed 2 sample URLs returning HTTP 404.'],
    },
    18: {
      status: 'PASS',
      evidence: ['Post-TLS TTFB 210 ms; total TTFB 365 ms; HTML payload 42 KiB.'],
    },
    19: {
      status: 'UNKNOWN',
      unknownReason: 'js',
      evidence: [
        'Consent manager and ad-tag signals are client-rendered; static HTML cannot verify CMP state.',
      ],
    },
    20: {
      status: 'PASS',
      evidence: ['Open Graph title, description, URL, and image tags present on /.'],
    },
  }),
  pages: [
    {
      requested: 'https://example.test/',
      finalUrl: 'https://example.test/',
      status: 200,
      fetched: true,
      challenge: false,
      hasNoindex: false,
      canonical: {
        href: 'https://example.test/',
        sameHost: true,
        selfReferencing: true,
      },
      mayNeedJavaScript: true,
      bytes: 43008,
    },
    {
      requested: 'https://example.test/pricing',
      finalUrl: 'https://example.test/pricing',
      status: 200,
      fetched: true,
      challenge: false,
      hasNoindex: false,
      canonical: {
        href: 'https://example.test/pricing',
        sameHost: true,
        selfReferencing: true,
      },
      bytes: 31200,
    },
    {
      requested: 'https://example.test/blog/launch-guide',
      finalUrl: 'https://example.test/blog/launch-guide',
      status: 200,
      fetched: true,
      challenge: false,
      hasNoindex: false,
      canonical: {
        href: 'https://example.test/blog/launch-guide',
        sameHost: true,
        selfReferencing: true,
      },
      bytes: 58400,
    },
    {
      requested: 'https://example.test/docs/getting-started',
      finalUrl: 'https://example.test/docs/getting-started',
      status: 200,
      fetched: true,
      challenge: false,
      hasNoindex: false,
      canonical: {
        href: 'https://example.test/docs/getting-started',
        sameHost: true,
        selfReferencing: true,
      },
      bytes: 29500,
    },
  ],
  robots: {
    fetched: true,
    status: 200,
    state: 'parsed',
    ourFetchAllowedHome: true,
    googlebotAllowedHome: true,
    sitemaps: ['https://example.test/sitemap.xml'],
    bots: buildBots(true),
    traces: buildTraces(true),
  },
  adsTxt: {
    fetched: true,
    present: true,
    status: 200,
    recordCount: 2,
    issueCount: 0,
  },
  llmsTxt: {
    checked: true,
    status: 'valid_markdown',
    httpStatus: 200,
    url: 'https://example.test/llms.txt',
    bytes: 842,
    title: 'Example Test Docs',
    linkCount: 6,
    linkedFromHome: false,
  },
  canonicalization: {
    inputHost: 'example.test',
    canonicalHost: 'example.test',
    http: 'redirects-to-https',
    alternate: 'redirects-to-canonical',
  },
};

export const AFTER_REPORT: CheckReportLike = {
  schemaVersion: '3',
  checkSetVersion: 'v3',
  checkerVersion: '1.0.0',
  rulesVersion: '3',
  checkedAt: '2026-12-27T09:00:00.000Z',
  target: 'https://example.test/',
  domain: 'example.test',
  targetPath: '/',
  profile: 'publisher',
  effectiveProfile: 'publisher',
  observationMode: 'public',
  userAgent: 'CrawlVet/1.0 (synthetic-example)',
  requestsUsed: 9,
  maxRequests: 10,
  coverage: 'partial',
  timing: {
    dnsMs: 31,
    tcpMs: 44,
    tlsMs: 89,
    serverTtfbMs: 238,
    totalTtfbMs: 402,
  },
  summary: {
    total: 20,
    observed: 15,
    pass: 9,
    warn: 4,
    fail: 2,
    unknown: 5,
    notApplicable: 0,
    attention: 6,
  },
  results: buildResults({
    1: { status: 'PASS', evidence: ['HTTP 200 on https://example.test/ after 0 redirects.'] },
    2: {
      status: 'PASS',
      evidence: ['http://example.test/ and www redirect cleanly to https://example.test/.'],
    },
    3: {
      status: 'WARN',
      evidence: [
        'robots.txt now contains User-agent: Googlebot / Disallow: / blocking search crawling on /.',
      ],
    },
    4: {
      status: 'PASS',
      evidence: [
        'Declared sitemap https://example.test/sitemap.xml returned HTTP 200 directly with valid XML.',
      ],
    },
    5: {
      status: 'UNKNOWN',
      unknownReason: 'waf',
      evidence: [
        'Sampled page /docs/getting-started returned HTTP 403 WAF bot challenge; full sample coverage lost.',
      ],
    },
    6: {
      status: 'WARN',
      evidence: [
        'Observed <meta name="robots" content="noindex"> on https://example.test/pricing.',
      ],
    },
    7: {
      status: 'WARN',
      evidence: [
        'Canonical on /blog/launch-guide points off-origin to https://staging.example.test/blog/launch-guide.',
      ],
    },
    8: {
      status: 'FAIL',
      evidence: ['https://example.test/ads.txt returned HTTP 503 (expected HTTP 200 plain text).'],
    },
    9: {
      status: 'UNKNOWN',
      unknownReason: 'not_observed',
      evidence: [
        'Cannot verify Google publisher line while https://example.test/ads.txt returns HTTP 503.',
      ],
    },
    10: {
      status: 'UNKNOWN',
      unknownReason: 'js',
      evidence: [
        'Raw HTML contains app-shell markup (mayNeedJavaScript: true); static HTTP cannot observe JS-injected ad slots.',
      ],
    },
    11: {
      status: 'PASS',
      evidence: [
        'Server-rendered analytics tag marker observed on / (baseline run was JS-blind UNKNOWN).',
      ],
    },
    12: { status: 'PASS', evidence: ['JSON-LD types observed: Organization, WebSite, Article.'] },
    13: {
      status: 'PASS',
      evidence: ['Strict-Transport-Security: max-age=31536000; includeSubDomains observed on /.'],
    },
    14: { status: 'PASS', evidence: ['Homepage redirect chain length: 0 (<= 2).'] },
    15: {
      status: 'WARN',
      evidence: [
        'Canonical mismatch on /blog/launch-guide: href targets staging.example.test instead of self URL.',
      ],
    },
    16: {
      status: 'FAIL',
      evidence: [
        'https://example.test/ads.txt returned an HTML 503 error page; 0 usable seller records parsed.',
      ],
    },
    17: {
      status: 'UNKNOWN',
      unknownReason: 'waf',
      evidence: [
        'Child sitemap /sitemap-posts.xml returned HTTP 403 WAF bot challenge; prior FAIL remains unresolved.',
      ],
    },
    18: {
      status: 'PASS',
      evidence: ['Post-TLS TTFB 238 ms; total TTFB 402 ms; HTML payload 44 KiB.'],
    },
    19: {
      status: 'UNKNOWN',
      unknownReason: 'js',
      evidence: [
        'Consent manager and ad-tag signals are client-rendered; static HTML cannot verify CMP state.',
      ],
    },
    20: {
      status: 'PASS',
      evidence: ['Open Graph title, description, URL, and image tags present on /.'],
    },
  }),
  pages: [
    {
      requested: 'https://example.test/',
      finalUrl: 'https://example.test/',
      status: 200,
      fetched: true,
      challenge: false,
      hasNoindex: false,
      ga4Ids: ['G-SYNTH001'],
      canonical: {
        href: 'https://example.test/',
        sameHost: true,
        selfReferencing: true,
      },
      mayNeedJavaScript: true,
      bytes: 45056,
    },
    {
      requested: 'https://example.test/pricing',
      finalUrl: 'https://example.test/pricing',
      status: 200,
      fetched: true,
      challenge: false,
      hasNoindex: true,
      canonical: {
        href: 'https://example.test/pricing',
        sameHost: true,
        selfReferencing: true,
      },
      bytes: 31400,
    },
    {
      requested: 'https://example.test/blog/launch-guide',
      finalUrl: 'https://example.test/blog/launch-guide',
      status: 200,
      fetched: true,
      challenge: false,
      hasNoindex: false,
      canonical: {
        href: 'https://staging.example.test/blog/launch-guide',
        sameHost: false,
        selfReferencing: false,
      },
      bytes: 58900,
    },
    {
      requested: 'https://example.test/docs/getting-started',
      finalUrl: 'https://example.test/docs/getting-started',
      status: 403,
      fetched: true,
      challenge: true,
      challengeVendor: 'synthetic-waf',
      hasNoindex: false,
      canonical: {
        href: 'https://example.test/docs/getting-started',
        sameHost: true,
        selfReferencing: true,
      },
      bytes: 6400,
    },
  ],
  robots: {
    fetched: true,
    status: 200,
    state: 'parsed',
    ourFetchAllowedHome: true,
    googlebotAllowedHome: false,
    sitemaps: ['https://example.test/sitemap.xml'],
    bots: buildBots(false),
    traces: buildTraces(false),
  },
  adsTxt: {
    fetched: true,
    present: false,
    status: 503,
    recordCount: 0,
    issueCount: 1,
  },
  llmsTxt: {
    checked: true,
    status: 'valid_markdown',
    httpStatus: 200,
    url: 'https://example.test/llms.txt',
    bytes: 842,
    title: 'Example Test Docs',
    linkCount: 6,
    linkedFromHome: false,
  },
  canonicalization: {
    inputHost: 'example.test',
    canonicalHost: 'example.test',
    http: 'redirects-to-https',
    alternate: 'redirects-to-canonical',
  },
};

export const COVERAGE_LOST_BEFORE: CheckReportLike = {
  schemaVersion: '3',
  checkSetVersion: 'v3',
  checkerVersion: '1.0.0',
  rulesVersion: '3',
  checkedAt: '2026-12-20T09:00:00.000Z',
  target: 'https://example.test/',
  domain: 'example.test',
  targetPath: '/',
  profile: 'publisher',
  effectiveProfile: 'publisher',
  observationMode: 'public',
  userAgent: 'CrawlVet/1.0 (synthetic-example)',
  requestsUsed: 8,
  maxRequests: 10,
  coverage: 'partial',
  timing: {
    dnsMs: 24,
    tcpMs: 39,
    tlsMs: 81,
    serverTtfbMs: 198,
    totalTtfbMs: 342,
  },
  summary: {
    total: 20,
    observed: 17,
    pass: 16,
    warn: 0,
    fail: 1,
    unknown: 3,
    notApplicable: 0,
    attention: 1,
  },
  results: buildResults({
    1: { status: 'PASS', evidence: ['HTTP 200 on https://example.test/ after 0 redirects.'] },
    2: {
      status: 'PASS',
      evidence: ['http://example.test/ and www redirect cleanly to https://example.test/.'],
    },
    3: {
      status: 'PASS',
      evidence: [
        'robots.txt returned HTTP 200; Googlebot, AdsBot-Google, and Mediapartners-Google allowed on /.',
      ],
    },
    4: {
      status: 'PASS',
      evidence: ['Declared sitemap https://example.test/sitemap.xml returned HTTP 200 valid XML.'],
    },
    5: { status: 'PASS', evidence: ['All 3 sampled pages returned HTTP 200.'] },
    6: {
      status: 'PASS',
      evidence: ['No meta robots noindex or X-Robots-Tag noindex found on sampled pages.'],
    },
    7: { status: 'PASS', evidence: ['Sampled canonicals point to https://example.test/.'] },
    8: {
      status: 'PASS',
      evidence: ['https://example.test/ads.txt returned HTTP 200 (text/plain).'],
    },
    9: {
      status: 'PASS',
      evidence: ['Google DIRECT seller line matched the publisher profile example record.'],
    },
    10: {
      status: 'UNKNOWN',
      unknownReason: 'js',
      evidence: [
        'Raw HTML contains app-shell markup (mayNeedJavaScript: true); static HTTP cannot observe JS-injected ad slots.',
      ],
    },
    11: {
      status: 'UNKNOWN',
      unknownReason: 'js',
      evidence: ['Client-side analytics loader suspected; static HTML contains no GA4/GTM tag.'],
    },
    12: { status: 'PASS', evidence: ['JSON-LD types observed: Organization, WebSite, Article.'] },
    13: {
      status: 'PASS',
      evidence: ['Strict-Transport-Security: max-age=31536000; includeSubDomains observed on /.'],
    },
    14: { status: 'PASS', evidence: ['Homepage redirect chain length: 0 (<= 2).'] },
    15: {
      status: 'PASS',
      evidence: ['All sampled HTML pages carried self-referencing canonical tags.'],
    },
    16: {
      status: 'PASS',
      evidence: ['ads.txt parsed cleanly: 2 valid records, 0 structural issues.'],
    },
    17: {
      status: 'FAIL',
      evidence: ['Child sitemap /sitemap-posts.xml listed 2 sample URLs returning HTTP 404.'],
    },
    18: {
      status: 'PASS',
      evidence: ['Post-TLS TTFB 198 ms; total TTFB 342 ms; HTML payload 40 KiB.'],
    },
    19: {
      status: 'UNKNOWN',
      unknownReason: 'js',
      evidence: ['Consent manager and ad-tag signals are client-rendered.'],
    },
    20: {
      status: 'PASS',
      evidence: ['Open Graph title, description, URL, and image tags present on /.'],
    },
  }),
  pages: [
    {
      requested: 'https://example.test/',
      finalUrl: 'https://example.test/',
      status: 200,
      fetched: true,
      challenge: false,
      hasNoindex: false,
      canonical: { href: 'https://example.test/', sameHost: true, selfReferencing: true },
      mayNeedJavaScript: true,
      bytes: 40960,
    },
    {
      requested: 'https://example.test/pricing',
      finalUrl: 'https://example.test/pricing',
      status: 200,
      fetched: true,
      challenge: false,
      hasNoindex: false,
      canonical: { href: 'https://example.test/pricing', sameHost: true, selfReferencing: true },
      bytes: 29800,
    },
    {
      requested: 'https://example.test/blog/launch-guide',
      finalUrl: 'https://example.test/blog/launch-guide',
      status: 200,
      fetched: true,
      challenge: false,
      hasNoindex: false,
      canonical: {
        href: 'https://example.test/blog/launch-guide',
        sameHost: true,
        selfReferencing: true,
      },
      bytes: 51200,
    },
  ],
  robots: {
    fetched: true,
    status: 200,
    state: 'parsed',
    ourFetchAllowedHome: true,
    googlebotAllowedHome: true,
    sitemaps: ['https://example.test/sitemap.xml'],
    bots: buildBots(true),
    traces: buildTraces(true),
  },
  adsTxt: { fetched: true, present: true, status: 200, recordCount: 2, issueCount: 0 },
  llmsTxt: {
    checked: true,
    status: 'valid_markdown',
    httpStatus: 200,
    url: 'https://example.test/llms.txt',
    bytes: 842,
    title: 'Example Test Docs',
    linkCount: 6,
    linkedFromHome: false,
  },
  canonicalization: {
    inputHost: 'example.test',
    canonicalHost: 'example.test',
    http: 'redirects-to-https',
    alternate: 'redirects-to-canonical',
  },
};

export const COVERAGE_LOST_AFTER: CheckReportLike = {
  schemaVersion: '3',
  checkSetVersion: 'v3',
  checkerVersion: '1.0.0',
  rulesVersion: '3',
  checkedAt: '2026-12-27T09:00:00.000Z',
  target: 'https://example.test/',
  domain: 'example.test',
  targetPath: '/',
  profile: 'publisher',
  effectiveProfile: 'publisher',
  observationMode: 'public',
  userAgent: 'CrawlVet/1.0 (synthetic-example)',
  requestsUsed: 5,
  maxRequests: 10,
  coverage: 'blocked',
  timing: {
    dnsMs: 26,
    tcpMs: 41,
    tlsMs: 84,
    serverTtfbMs: 52,
    totalTtfbMs: 203,
  },
  summary: {
    total: 20,
    observed: 3,
    pass: 3,
    warn: 0,
    fail: 0,
    unknown: 17,
    notApplicable: 0,
    attention: 0,
  },
  results: buildResults({
    1: {
      status: 'UNKNOWN',
      unknownReason: 'waf',
      evidence: ['https://example.test/ returned HTTP 403 WAF bot challenge.'],
    },
    2: {
      status: 'PASS',
      evidence: ['http://example.test/ and www redirect cleanly to https://example.test/.'],
    },
    3: {
      status: 'UNKNOWN',
      unknownReason: 'waf',
      evidence: ['https://example.test/robots.txt returned HTTP 403 WAF bot challenge.'],
    },
    4: {
      status: 'UNKNOWN',
      unknownReason: 'waf',
      evidence: ['https://example.test/sitemap.xml returned HTTP 403 WAF bot challenge.'],
    },
    5: {
      status: 'UNKNOWN',
      unknownReason: 'waf',
      evidence: ['All 3 sampled pages returned HTTP 403 WAF bot challenge.'],
    },
    6: {
      status: 'UNKNOWN',
      unknownReason: 'waf',
      evidence: ['Indexability headers and meta tags could not be observed behind HTTP 403.'],
    },
    7: {
      status: 'UNKNOWN',
      unknownReason: 'waf',
      evidence: ['Canonical URLs could not be observed behind HTTP 403 challenge.'],
    },
    8: {
      status: 'UNKNOWN',
      unknownReason: 'waf',
      evidence: ['https://example.test/ads.txt returned HTTP 403 WAF bot challenge.'],
    },
    9: {
      status: 'UNKNOWN',
      unknownReason: 'not_observed',
      evidence: ['Cannot verify Google publisher line while /ads.txt is challenged.'],
    },
    10: {
      status: 'UNKNOWN',
      unknownReason: 'js',
      evidence: ['Static HTML cannot observe JS-injected ad slots.'],
    },
    11: {
      status: 'UNKNOWN',
      unknownReason: 'js',
      evidence: ['Static HTML cannot observe client-side analytics loaders.'],
    },
    12: {
      status: 'UNKNOWN',
      unknownReason: 'waf',
      evidence: ['Structured data could not be observed behind HTTP 403 challenge.'],
    },
    13: {
      status: 'PASS',
      evidence: ['Strict-Transport-Security: max-age=31536000; includeSubDomains observed on /.'],
    },
    14: { status: 'PASS', evidence: ['Homepage redirect chain length: 0 (<= 2).'] },
    15: {
      status: 'UNKNOWN',
      unknownReason: 'waf',
      evidence: ['Canonical integrity could not be observed behind HTTP 403 challenge.'],
    },
    16: {
      status: 'UNKNOWN',
      unknownReason: 'waf',
      evidence: ['/ads.txt hygiene could not be observed behind HTTP 403 challenge.'],
    },
    17: {
      status: 'UNKNOWN',
      unknownReason: 'waf',
      evidence: [
        'Child sitemap /sitemap-posts.xml returned HTTP 403 WAF bot challenge; prior FAIL remains unresolved.',
      ],
    },
    18: {
      status: 'UNKNOWN',
      unknownReason: 'waf',
      evidence: ['Origin HTML latency and payload could not be observed behind HTTP 403.'],
    },
    19: {
      status: 'UNKNOWN',
      unknownReason: 'js',
      evidence: ['Consent manager and ad-tag signals could not be observed.'],
    },
    20: {
      status: 'UNKNOWN',
      unknownReason: 'waf',
      evidence: ['Open Graph metadata could not be observed behind HTTP 403 challenge.'],
    },
  }),
  pages: [
    {
      requested: 'https://example.test/',
      finalUrl: 'https://example.test/',
      status: 403,
      fetched: true,
      challenge: true,
      challengeVendor: 'synthetic-waf',
      hasNoindex: false,
      bytes: 6200,
    },
    {
      requested: 'https://example.test/pricing',
      finalUrl: 'https://example.test/pricing',
      status: 403,
      fetched: true,
      challenge: true,
      challengeVendor: 'synthetic-waf',
      hasNoindex: false,
      bytes: 6200,
    },
    {
      requested: 'https://example.test/blog/launch-guide',
      finalUrl: 'https://example.test/blog/launch-guide',
      status: 403,
      fetched: true,
      challenge: true,
      challengeVendor: 'synthetic-waf',
      hasNoindex: false,
      bytes: 6200,
    },
  ],
  robots: {
    fetched: false,
    status: 403,
    state: 'waf',
    ourFetchAllowedHome: true,
    googlebotAllowedHome: true,
    sitemaps: [],
    bots: [],
  },
  adsTxt: { fetched: false, present: false, status: 403, recordCount: 0, issueCount: 0 },
  llmsTxt: {
    checked: true,
    status: 'waf',
    httpStatus: 403,
    url: 'https://example.test/llms.txt',
    bytes: 6200,
    linkCount: 0,
    linkedFromHome: false,
  },
  canonicalization: {
    inputHost: 'example.test',
    canonicalHost: 'example.test',
    http: 'redirects-to-https',
    alternate: 'redirects-to-canonical',
  },
};

function buildCleanReleaseReport(checkedAt: string, serverTtfbMs: number): CheckReportLike {
  const totalTtfbMs = serverTtfbMs + 153;
  return {
    schemaVersion: '3',
    checkSetVersion: 'v3',
    checkerVersion: '1.0.0',
    rulesVersion: '3',
    checkedAt,
    target: 'https://example.test/',
    domain: 'example.test',
    targetPath: '/',
    profile: 'saas',
    effectiveProfile: 'saas',
    observationMode: 'public',
    userAgent: 'CrawlVet/1.0 (synthetic-example)',
    requestsUsed: 7,
    maxRequests: 10,
    coverage: 'partial',
    timing: {
      dnsMs: 26,
      tcpMs: 41,
      tlsMs: 86,
      serverTtfbMs,
      totalTtfbMs,
    },
    summary: {
      total: 20,
      observed: 14,
      pass: 14,
      warn: 0,
      fail: 0,
      unknown: 1,
      notApplicable: 5,
      attention: 0,
    },
    results: buildResults({
      1: { status: 'PASS', evidence: ['HTTP 200 on https://example.test/ after 0 redirects.'] },
      2: {
        status: 'PASS',
        evidence: ['http://example.test/ and www redirect cleanly to https://example.test/.'],
      },
      3: {
        status: 'PASS',
        evidence: [
          'robots.txt returned HTTP 200; Googlebot, AdsBot-Google, and Mediapartners-Google allowed on /.',
        ],
      },
      4: {
        status: 'PASS',
        evidence: [
          'Declared sitemap https://example.test/sitemap.xml returned HTTP 200 valid XML.',
        ],
      },
      5: { status: 'PASS', evidence: ['All 3 sampled pages returned HTTP 200.'] },
      6: {
        status: 'PASS',
        evidence: ['No meta robots noindex or X-Robots-Tag noindex found on sampled pages.'],
      },
      7: { status: 'PASS', evidence: ['Sampled canonicals point to https://example.test/.'] },
      8: {
        status: 'NOT_APPLICABLE',
        evidence: ['Non-monetized SaaS profile; no ad script signals detected.'],
      },
      9: {
        status: 'NOT_APPLICABLE',
        evidence: ['Non-monetized SaaS profile; no publisher ID detected.'],
      },
      10: {
        status: 'NOT_APPLICABLE',
        evidence: ['Non-monetized SaaS profile; ad script check not applicable.'],
      },
      11: {
        status: 'UNKNOWN',
        unknownReason: 'js',
        evidence: ['Static HTML did not contain GA4/GTM tags; client-side loader suspected.'],
      },
      12: {
        status: 'PASS',
        evidence: ['JSON-LD types observed: Organization, SoftwareApplication.'],
      },
      13: {
        status: 'PASS',
        evidence: ['Strict-Transport-Security: max-age=31536000; includeSubDomains observed on /.'],
      },
      14: { status: 'PASS', evidence: ['Homepage redirect chain length: 0 (<= 2).'] },
      15: {
        status: 'PASS',
        evidence: ['All sampled HTML pages carried self-referencing canonical tags.'],
      },
      16: {
        status: 'NOT_APPLICABLE',
        evidence: ['Non-monetized SaaS profile; ads.txt hygiene not applicable.'],
      },
      17: {
        status: 'PASS',
        evidence: ['Sitemap XML parsed cleanly with all sampled URLs returning HTTP 200.'],
      },
      18: {
        status: 'PASS',
        evidence: [
          `Post-TLS TTFB ${serverTtfbMs} ms; total TTFB ${totalTtfbMs} ms; HTML payload 38 KiB.`,
        ],
      },
      19: {
        status: 'NOT_APPLICABLE',
        evidence: ['Non-monetized SaaS profile; consent/ad-tag check not applicable.'],
      },
      20: {
        status: 'PASS',
        evidence: ['Open Graph title, description, URL, and image tags present on /.'],
      },
    }),
    pages: [
      {
        requested: 'https://example.test/',
        finalUrl: 'https://example.test/',
        status: 200,
        fetched: true,
        challenge: false,
        hasNoindex: false,
        canonical: { href: 'https://example.test/', sameHost: true, selfReferencing: true },
        mayNeedJavaScript: true,
        bytes: 38912,
      },
      {
        requested: 'https://example.test/pricing',
        finalUrl: 'https://example.test/pricing',
        status: 200,
        fetched: true,
        challenge: false,
        hasNoindex: false,
        canonical: { href: 'https://example.test/pricing', sameHost: true, selfReferencing: true },
        bytes: 28400,
      },
      {
        requested: 'https://example.test/docs/getting-started',
        finalUrl: 'https://example.test/docs/getting-started',
        status: 200,
        fetched: true,
        challenge: false,
        hasNoindex: false,
        canonical: {
          href: 'https://example.test/docs/getting-started',
          sameHost: true,
          selfReferencing: true,
        },
        bytes: 32600,
      },
    ],
    robots: {
      fetched: true,
      status: 200,
      state: 'parsed',
      ourFetchAllowedHome: true,
      googlebotAllowedHome: true,
      sitemaps: ['https://example.test/sitemap.xml'],
      bots: buildBots(true),
    },
    adsTxt: {
      fetched: false,
      present: false,
      recordCount: 0,
      issueCount: 0,
    },
    llmsTxt: {
      checked: true,
      status: 'valid_markdown',
      httpStatus: 200,
      url: 'https://example.test/llms.txt',
      bytes: 912,
      title: 'Example Test Docs',
      linkCount: 8,
      linkedFromHome: true,
    },
    canonicalization: {
      inputHost: 'example.test',
      canonicalHost: 'example.test',
      http: 'redirects-to-https',
      alternate: 'redirects-to-canonical',
    },
  };
}

export const CLEAN_RELEASE_BEFORE: CheckReportLike = buildCleanReleaseReport(
  '2026-12-20T09:00:00.000Z',
  212,
);
export const CLEAN_RELEASE_AFTER: CheckReportLike = buildCleanReleaseReport(
  '2026-12-27T09:00:00.000Z',
  196,
);

export const WORDPRESS_UPDATE_BEFORE: CheckReportLike = {
  schemaVersion: '3',
  checkSetVersion: 'v3',
  checkerVersion: '1.0.0',
  rulesVersion: '3',
  checkedAt: '2026-12-20T14:00:00.000Z',
  target: 'https://example.test/',
  domain: 'example.test',
  targetPath: '/',
  profile: 'publisher',
  effectiveProfile: 'publisher',
  observationMode: 'public',
  userAgent: 'CrawlVet/1.0 (synthetic-example)',
  requestsUsed: 8,
  maxRequests: 10,
  coverage: 'partial',
  timing: {
    dnsMs: 25,
    tcpMs: 38,
    tlsMs: 82,
    serverTtfbMs: 224,
    totalTtfbMs: 369,
  },
  summary: {
    total: 20,
    observed: 18,
    pass: 18,
    warn: 0,
    fail: 0,
    unknown: 2,
    notApplicable: 0,
    attention: 0,
  },
  results: buildResults({
    1: { status: 'PASS', evidence: ['HTTP 200 on https://example.test/ after 0 redirects.'] },
    2: {
      status: 'PASS',
      evidence: ['http://example.test/ and www redirect cleanly to https://example.test/.'],
    },
    3: {
      status: 'PASS',
      evidence: [
        'robots.txt returned HTTP 200; Googlebot, AdsBot-Google, and Mediapartners-Google allowed on /.',
      ],
    },
    4: {
      status: 'PASS',
      evidence: ['Declared sitemap https://example.test/sitemap.xml returned HTTP 200 valid XML.'],
    },
    5: { status: 'PASS', evidence: ['All 3 sampled pages returned HTTP 200.'] },
    6: {
      status: 'PASS',
      evidence: ['No meta robots noindex or X-Robots-Tag noindex found on sampled pages.'],
    },
    7: { status: 'PASS', evidence: ['Sampled canonicals point to https://example.test/.'] },
    8: {
      status: 'PASS',
      evidence: ['https://example.test/ads.txt returned HTTP 200 (text/plain).'],
    },
    9: {
      status: 'PASS',
      evidence: ['Google DIRECT seller line matched the publisher profile example record.'],
    },
    10: {
      status: 'UNKNOWN',
      unknownReason: 'js',
      evidence: [
        'Raw HTML uses a deferred ad loader (mayNeedJavaScript: true); static HTTP cannot verify ad slots.',
      ],
    },
    11: {
      status: 'PASS',
      evidence: ['Server-rendered GA4 tag observed in raw HTML on /.'],
    },
    12: { status: 'PASS', evidence: ['JSON-LD types observed: Organization, WebSite, Article.'] },
    13: {
      status: 'PASS',
      evidence: ['Strict-Transport-Security: max-age=31536000; includeSubDomains observed on /.'],
    },
    14: { status: 'PASS', evidence: ['Homepage redirect chain length: 0 (<= 2).'] },
    15: {
      status: 'PASS',
      evidence: ['All sampled HTML pages carried self-referencing canonical tags.'],
    },
    16: {
      status: 'PASS',
      evidence: ['ads.txt parsed cleanly: 2 valid records, 0 structural issues.'],
    },
    17: {
      status: 'PASS',
      evidence: ['Sitemap XML parsed cleanly with all sampled URLs returning HTTP 200.'],
    },
    18: {
      status: 'PASS',
      evidence: ['Post-TLS TTFB 224 ms; total TTFB 369 ms; HTML payload 46 KiB.'],
    },
    19: {
      status: 'UNKNOWN',
      unknownReason: 'js',
      evidence: [
        'Consent manager and ad-tag signals are client-rendered; static HTML cannot verify CMP state.',
      ],
    },
    20: {
      status: 'PASS',
      evidence: ['Open Graph title, description, URL, and image tags present on /.'],
    },
  }),
  pages: [
    {
      requested: 'https://example.test/',
      finalUrl: 'https://example.test/',
      status: 200,
      fetched: true,
      challenge: false,
      hasNoindex: false,
      ga4Ids: ['G-WP001001'],
      canonical: { href: 'https://example.test/', sameHost: true, selfReferencing: true },
      mayNeedJavaScript: true,
      bytes: 47104,
    },
    {
      requested: 'https://example.test/blog/spring-guide',
      finalUrl: 'https://example.test/blog/spring-guide',
      status: 200,
      fetched: true,
      challenge: false,
      hasNoindex: false,
      canonical: {
        href: 'https://example.test/blog/spring-guide',
        sameHost: true,
        selfReferencing: true,
      },
      bytes: 53800,
    },
    {
      requested: 'https://example.test/about',
      finalUrl: 'https://example.test/about',
      status: 200,
      fetched: true,
      challenge: false,
      hasNoindex: false,
      canonical: { href: 'https://example.test/about', sameHost: true, selfReferencing: true },
      bytes: 28400,
    },
  ],
  robots: {
    fetched: true,
    status: 200,
    state: 'parsed',
    ourFetchAllowedHome: true,
    googlebotAllowedHome: true,
    sitemaps: ['https://example.test/sitemap.xml'],
    bots: buildBots(true),
    traces: buildTraces(true),
  },
  adsTxt: {
    fetched: true,
    present: true,
    status: 200,
    recordCount: 2,
    issueCount: 0,
  },
  llmsTxt: {
    checked: true,
    status: '404',
    httpStatus: 404,
    url: 'https://example.test/llms.txt',
    bytes: 0,
    linkCount: 0,
    linkedFromHome: false,
  },
  canonicalization: {
    inputHost: 'example.test',
    canonicalHost: 'example.test',
    http: 'redirects-to-https',
    alternate: 'redirects-to-canonical',
  },
};

export const WORDPRESS_UPDATE_AFTER: CheckReportLike = {
  schemaVersion: '3',
  checkSetVersion: 'v3',
  checkerVersion: '1.0.0',
  rulesVersion: '3',
  checkedAt: '2026-12-27T14:00:00.000Z',
  target: 'https://example.test/',
  domain: 'example.test',
  targetPath: '/',
  profile: 'publisher',
  effectiveProfile: 'publisher',
  observationMode: 'public',
  userAgent: 'CrawlVet/1.0 (synthetic-example)',
  requestsUsed: 10,
  maxRequests: 10,
  coverage: 'partial',
  timing: {
    dnsMs: 26,
    tcpMs: 39,
    tlsMs: 84,
    serverTtfbMs: 268,
    totalTtfbMs: 417,
  },
  summary: {
    total: 20,
    observed: 16,
    pass: 11,
    warn: 3,
    fail: 2,
    unknown: 4,
    notApplicable: 0,
    attention: 5,
  },
  results: buildResults({
    1: { status: 'PASS', evidence: ['HTTP 200 on https://example.test/ after redirects.'] },
    2: {
      status: 'PASS',
      evidence: ['http://example.test/ and www redirect cleanly to https://example.test/.'],
    },
    3: {
      status: 'PASS',
      evidence: [
        'robots.txt returned HTTP 200; Googlebot, AdsBot-Google, and Mediapartners-Google allowed on /.',
      ],
    },
    4: {
      status: 'PASS',
      evidence: ['Declared sitemap https://example.test/sitemap.xml returned HTTP 200 valid XML.'],
    },
    5: { status: 'PASS', evidence: ['All 3 sampled pages returned HTTP 200.'] },
    6: {
      status: 'PASS',
      evidence: ['No meta robots noindex or X-Robots-Tag noindex found on sampled pages.'],
    },
    7: {
      status: 'WARN',
      evidence: [
        'Canonical on /blog/spring-guide points off-origin to https://cdn-preview.example.test/blog/spring-guide after SEO plugin update.',
      ],
    },
    8: {
      status: 'FAIL',
      evidence: [
        'https://example.test/ads.txt returned HTTP 404 after plugin rewrite flush (expected HTTP 200 plain text).',
      ],
    },
    9: {
      status: 'UNKNOWN',
      unknownReason: 'not_observed',
      evidence: [
        'Cannot verify Google publisher line while https://example.test/ads.txt returns 404.',
      ],
    },
    10: {
      status: 'UNKNOWN',
      unknownReason: 'js',
      evidence: [
        'Raw HTML uses a deferred ad loader (mayNeedJavaScript: true); static HTTP cannot verify ad slots.',
      ],
    },
    11: {
      status: 'UNKNOWN',
      unknownReason: 'js',
      evidence: [
        'Script optimizer plugin deferred GA4 loader out of raw HTML; static HTTP lost analytics tag visibility.',
      ],
    },
    12: { status: 'PASS', evidence: ['JSON-LD types observed: Organization, WebSite, Article.'] },
    13: {
      status: 'PASS',
      evidence: ['Strict-Transport-Security: max-age=31536000; includeSubDomains observed on /.'],
    },
    14: {
      status: 'WARN',
      evidence: [
        '3-hop redirect chain observed after permalink and cache plugin update (threshold <= 2 hops).',
      ],
    },
    15: {
      status: 'WARN',
      evidence: [
        'Canonical mismatch on /blog/spring-guide: href targets cdn-preview.example.test instead of self URL.',
      ],
    },
    16: {
      status: 'FAIL',
      evidence: [
        'https://example.test/ads.txt returned an HTML 404 page; 0 usable seller records parsed.',
      ],
    },
    17: {
      status: 'PASS',
      evidence: ['Sitemap XML parsed cleanly with all sampled URLs returning HTTP 200.'],
    },
    18: {
      status: 'PASS',
      evidence: ['Post-TLS TTFB 268 ms; total TTFB 417 ms; HTML payload 48 KiB.'],
    },
    19: {
      status: 'UNKNOWN',
      unknownReason: 'js',
      evidence: [
        'Consent manager and ad-tag signals are client-rendered; static HTML cannot verify CMP state.',
      ],
    },
    20: {
      status: 'PASS',
      evidence: ['Open Graph title, description, URL, and image tags present on /.'],
    },
  }),
  pages: [
    {
      requested: 'https://example.test/',
      finalUrl: 'https://example.test/',
      status: 200,
      fetched: true,
      challenge: false,
      hasNoindex: false,
      canonical: { href: 'https://example.test/', sameHost: true, selfReferencing: true },
      mayNeedJavaScript: true,
      bytes: 49152,
    },
    {
      requested: 'https://example.test/blog/spring-guide',
      finalUrl: 'https://example.test/blog/spring-guide',
      status: 200,
      fetched: true,
      challenge: false,
      hasNoindex: false,
      canonical: {
        href: 'https://cdn-preview.example.test/blog/spring-guide',
        sameHost: false,
        selfReferencing: false,
      },
      bytes: 54100,
    },
    {
      requested: 'https://example.test/about',
      finalUrl: 'https://example.test/about',
      status: 200,
      fetched: true,
      challenge: false,
      hasNoindex: false,
      canonical: { href: 'https://example.test/about', sameHost: true, selfReferencing: true },
      bytes: 28600,
    },
  ],
  robots: {
    fetched: true,
    status: 200,
    state: 'parsed',
    ourFetchAllowedHome: true,
    googlebotAllowedHome: true,
    sitemaps: ['https://example.test/sitemap.xml'],
    bots: buildBots(true),
    traces: buildTraces(true),
  },
  adsTxt: {
    fetched: true,
    present: false,
    status: 404,
    recordCount: 0,
    issueCount: 1,
  },
  llmsTxt: {
    checked: true,
    status: '404',
    httpStatus: 404,
    url: 'https://example.test/llms.txt',
    bytes: 0,
    linkCount: 0,
    linkedFromHome: false,
  },
  canonicalization: {
    inputHost: 'example.test',
    canonicalHost: 'example.test',
    http: 'redirects-to-https',
    alternate: 'redirects-to-canonical',
  },
};

// The migration blocks wildcard crawlers, but the checker has its own explicit allow group.
function migrationPolicy(directive: 'Allow' | 'Disallow') {
  const policy = `User-agent: *
${directive}: /

User-agent: CrawlVet-check
Allow: /

Sitemap: https://example.test/sitemap.xml`;
  const analysis = analyzeRobotsTxt(policy, ['/', '/docs/guide', '/pricing']);
  if (!analysis.ok) throw new Error(analysis.reason);
  return { bots: analysis.bots, traces: analysis.traces };
}

export const MIGRATION_TRAP_BEFORE: CheckReportLike = {
  schemaVersion: '3',
  checkSetVersion: 'v3',
  checkerVersion: '1.0.0',
  rulesVersion: '3',
  checkedAt: '2026-12-20T11:00:00.000Z',
  target: 'https://example.test/',
  domain: 'example.test',
  targetPath: '/',
  profile: 'publisher',
  effectiveProfile: 'publisher',
  observationMode: 'public',
  userAgent: 'CrawlVet/1.0 (synthetic-example)',
  requestsUsed: 8,
  maxRequests: 10,
  coverage: 'partial',
  timing: {
    dnsMs: 22,
    tcpMs: 36,
    tlsMs: 79,
    serverTtfbMs: 195,
    totalTtfbMs: 332,
  },
  summary: {
    total: 20,
    observed: 18,
    pass: 18,
    warn: 0,
    fail: 0,
    unknown: 2,
    notApplicable: 0,
    attention: 0,
  },
  results: buildResults({
    1: { status: 'PASS', evidence: ['HTTP 200 on https://example.test/ after 0 redirects.'] },
    2: {
      status: 'PASS',
      evidence: ['http://example.test/ and www redirect cleanly to https://example.test/.'],
    },
    3: {
      status: 'PASS',
      evidence: [
        'robots.txt returned HTTP 200; Googlebot, AdsBot-Google, and Mediapartners-Google allowed on /.',
      ],
    },
    4: {
      status: 'PASS',
      evidence: ['Declared sitemap https://example.test/sitemap.xml returned HTTP 200 valid XML.'],
    },
    5: { status: 'PASS', evidence: ['All 3 sampled pages returned HTTP 200.'] },
    6: {
      status: 'PASS',
      evidence: ['No meta robots noindex or X-Robots-Tag noindex found on sampled pages.'],
    },
    7: { status: 'PASS', evidence: ['All three canonical URLs use the example.test host.'] },
    8: {
      status: 'PASS',
      evidence: ['https://example.test/ads.txt returned HTTP 200 (text/plain).'],
    },
    9: {
      status: 'PASS',
      evidence: ['Google DIRECT seller line matched the publisher profile example record.'],
    },
    10: {
      status: 'UNKNOWN',
      unknownReason: 'js',
      evidence: [
        'Raw HTML contains app-shell markup (mayNeedJavaScript: true); static HTTP cannot observe JS-injected ad slots.',
      ],
    },
    11: {
      status: 'PASS',
      evidence: ['Server-rendered analytics tag marker observed in raw HTML on /.'],
    },
    12: { status: 'PASS', evidence: ['JSON-LD types observed: Organization, WebSite, Article.'] },
    13: {
      status: 'PASS',
      evidence: ['Strict-Transport-Security: max-age=31536000; includeSubDomains observed on /.'],
    },
    14: { status: 'PASS', evidence: ['Homepage redirect chain length: 0 (<= 2).'] },
    15: {
      status: 'PASS',
      evidence: ['All sampled HTML pages carried self-referencing canonical tags.'],
    },
    16: {
      status: 'PASS',
      evidence: ['ads.txt parsed cleanly: 2 valid records, 0 structural issues.'],
    },
    17: {
      status: 'PASS',
      evidence: ['Sitemap XML parsed cleanly with all sampled URLs returning HTTP 200.'],
    },
    18: {
      status: 'PASS',
      evidence: ['Post-TLS TTFB 195 ms; total TTFB 332 ms; HTML payload 41 KiB.'],
    },
    19: {
      status: 'UNKNOWN',
      unknownReason: 'js',
      evidence: [
        'Consent manager and ad-tag signals are client-rendered; static HTML cannot verify CMP state.',
      ],
    },
    20: {
      status: 'PASS',
      evidence: ['Open Graph title, description, URL, and image tags present on /.'],
    },
  }),
  pages: [
    {
      requested: 'https://example.test/',
      finalUrl: 'https://example.test/',
      status: 200,
      fetched: true,
      challenge: false,
      hasNoindex: false,
      ga4Ids: ['G-MIG00101'],
      canonical: { href: 'https://example.test/', sameHost: true, selfReferencing: true },
      mayNeedJavaScript: true,
      bytes: 41984,
    },
    {
      requested: 'https://example.test/docs/guide',
      finalUrl: 'https://example.test/docs/guide',
      status: 200,
      fetched: true,
      challenge: false,
      hasNoindex: false,
      canonical: {
        href: 'https://example.test/docs/guide',
        sameHost: true,
        selfReferencing: true,
      },
      bytes: 36400,
    },
    {
      requested: 'https://example.test/pricing',
      finalUrl: 'https://example.test/pricing',
      status: 200,
      fetched: true,
      challenge: false,
      hasNoindex: false,
      canonical: {
        href: 'https://example.test/pricing',
        sameHost: true,
        selfReferencing: true,
      },
      bytes: 28900,
    },
  ],
  robots: {
    fetched: true,
    status: 200,
    state: 'parsed',
    ourFetchAllowedHome: true,
    googlebotAllowedHome: true,
    sitemaps: ['https://example.test/sitemap.xml'],
    ...migrationPolicy('Allow'),
  },
  adsTxt: {
    fetched: true,
    present: true,
    status: 200,
    recordCount: 2,
    issueCount: 0,
  },
  llmsTxt: {
    checked: true,
    status: 'valid_markdown',
    httpStatus: 200,
    url: 'https://example.test/llms.txt',
    bytes: 842,
    title: 'Example Test Docs',
    linkCount: 6,
    linkedFromHome: false,
  },
  canonicalization: {
    inputHost: 'example.test',
    canonicalHost: 'example.test',
    http: 'redirect-to-canonical',
    alternate: 'redirect-to-canonical',
  },
};

export const MIGRATION_TRAP_AFTER: CheckReportLike = {
  schemaVersion: '3',
  checkSetVersion: 'v3',
  checkerVersion: '1.0.0',
  rulesVersion: '3',
  checkedAt: '2026-12-27T11:00:00.000Z',
  target: 'https://example.test/',
  domain: 'example.test',
  targetPath: '/',
  profile: 'publisher',
  effectiveProfile: 'publisher',
  observationMode: 'public',
  userAgent: 'CrawlVet/1.0 (synthetic-example)',
  requestsUsed: 8,
  maxRequests: 10,
  coverage: 'partial',
  timing: {
    dnsMs: 24,
    tcpMs: 41,
    tlsMs: 84,
    serverTtfbMs: 248,
    totalTtfbMs: 397,
  },
  summary: {
    total: 20,
    observed: 17,
    pass: 12,
    warn: 5,
    fail: 0,
    unknown: 3,
    notApplicable: 0,
    attention: 5,
  },
  results: buildResults({
    1: { status: 'PASS', evidence: ['HTTP 200 on https://example.test/ after 0 redirects.'] },
    2: {
      status: 'WARN',
      evidence: [
        'http://example.test/ redirects to https://staging.example.test/ on the first hop.',
      ],
    },
    3: {
      status: 'WARN',
      evidence: [
        'The wildcard blocks Googlebot on all sampled paths. AdsBot-Google and Mediapartners-Google ignore the wildcard. CrawlVet-check has an explicit Allow rule.',
      ],
    },
    4: {
      status: 'PASS',
      evidence: ['Declared sitemap https://example.test/sitemap.xml returned HTTP 200 valid XML.'],
    },
    5: { status: 'PASS', evidence: ['All 3 sampled pages returned HTTP 200.'] },
    6: {
      status: 'PASS',
      evidence: ['No meta robots noindex or X-Robots-Tag noindex found on sampled pages.'],
    },
    7: {
      status: 'WARN',
      evidence: [
        'Canonical on /docs/guide drifted with trailing slash to https://staging.example.test/docs/guide/.',
      ],
    },
    8: {
      status: 'PASS',
      evidence: ['https://example.test/ads.txt returned HTTP 200 (text/plain).'],
    },
    9: {
      status: 'PASS',
      evidence: ['Google DIRECT seller line matched the publisher profile example record.'],
    },
    10: {
      status: 'UNKNOWN',
      unknownReason: 'js',
      evidence: [
        'Raw HTML contains app-shell markup (mayNeedJavaScript: true); static HTTP cannot observe JS-injected ad slots.',
      ],
    },
    11: {
      status: 'UNKNOWN',
      unknownReason: 'js',
      evidence: [
        'Migration moved analytics loader to deferred client-side script; static HTTP lost tag visibility.',
      ],
    },
    12: { status: 'PASS', evidence: ['JSON-LD types observed: Organization, WebSite, Article.'] },
    13: {
      status: 'PASS',
      evidence: ['Strict-Transport-Security: max-age=31536000; includeSubDomains observed on /.'],
    },
    14: {
      status: 'WARN',
      evidence: [
        'HTTPS pages returned 200 directly. The HTTP probe redirected to staging on its first hop.',
      ],
    },
    15: {
      status: 'WARN',
      evidence: [
        'Trailing-slash canonical mismatch on /docs/guide: href targets https://staging.example.test/docs/guide/ instead of self URL.',
      ],
    },
    16: {
      status: 'PASS',
      evidence: ['ads.txt parsed cleanly: 2 valid records, 0 structural issues.'],
    },
    17: {
      status: 'PASS',
      evidence: ['Sitemap XML parsed cleanly with all sampled URLs returning HTTP 200.'],
    },
    18: {
      status: 'PASS',
      evidence: ['Post-TLS TTFB 248 ms; total TTFB 397 ms; HTML payload 43 KiB.'],
    },
    19: {
      status: 'UNKNOWN',
      unknownReason: 'js',
      evidence: [
        'Consent manager and ad-tag signals are client-rendered; static HTML cannot verify CMP state.',
      ],
    },
    20: {
      status: 'PASS',
      evidence: ['Open Graph title, description, URL, and image tags present on /.'],
    },
  }),
  pages: [
    {
      requested: 'https://example.test/',
      finalUrl: 'https://example.test/',
      status: 200,
      fetched: true,
      challenge: false,
      hasNoindex: false,
      canonical: { href: 'https://example.test/', sameHost: true, selfReferencing: true },
      mayNeedJavaScript: true,
      bytes: 44032,
    },
    {
      requested: 'https://example.test/docs/guide',
      finalUrl: 'https://example.test/docs/guide',
      status: 200,
      fetched: true,
      challenge: false,
      hasNoindex: false,
      canonical: {
        href: 'https://staging.example.test/docs/guide/',
        sameHost: false,
        selfReferencing: false,
      },
      bytes: 36900,
    },
    {
      requested: 'https://example.test/pricing',
      finalUrl: 'https://example.test/pricing',
      status: 200,
      fetched: true,
      challenge: false,
      hasNoindex: false,
      canonical: {
        href: 'https://example.test/pricing',
        sameHost: true,
        selfReferencing: true,
      },
      bytes: 29200,
    },
  ],
  robots: {
    fetched: true,
    status: 200,
    state: 'parsed',
    ourFetchAllowedHome: true,
    googlebotAllowedHome: false,
    sitemaps: ['https://example.test/sitemap.xml'],
    ...migrationPolicy('Disallow'),
  },
  adsTxt: {
    fetched: true,
    present: true,
    status: 200,
    recordCount: 2,
    issueCount: 0,
  },
  llmsTxt: {
    checked: true,
    status: 'valid_markdown',
    httpStatus: 200,
    url: 'https://example.test/llms.txt',
    bytes: 842,
    title: 'Example Test Docs',
    linkCount: 6,
    linkedFromHome: false,
  },
  canonicalization: {
    inputHost: 'example.test',
    canonicalHost: 'example.test',
    http: 'redirect-elsewhere',
    alternate: 'redirect-to-canonical',
  },
};

export const DEMO_SCENARIOS: readonly DemoScenario[] = [
  {
    id: 'accidental-noindex',
    label: 'Accidental noindex & canonical drift',
    description:
      'Synthetic publisher diff covering noindex, Googlebot block, off-origin canonical, ads.txt 503, WAF coverage loss, and improvements.',
    diffLabel: 'Synthetic demo: accidental noindex & canonical drift (example.test)',
    before: BEFORE_REPORT,
    after: AFTER_REPORT,
  },
  {
    id: 'wordpress-plugin-update',
    label: 'WordPress plugin update break',
    description:
      'Synthetic publisher diff after a plugin update: /ads.txt 404, off-origin canonical on /blog/spring-guide, 3-hop redirect, deferred GA4 → UNKNOWN (5 regressions · 2 coverage lost · 13 unchanged).',
    diffLabel: 'Synthetic demo: WordPress plugin update break (example.test)',
    before: WORDPRESS_UPDATE_BEFORE,
    after: WORDPRESS_UPDATE_AFTER,
  },
  {
    id: 'coverage-lost',
    label: 'WAF challenge — coverage lost',
    description:
      'Synthetic diff showing HTTP 403 challenges turning 14 observed checks into UNKNOWN — including 1 prior FAIL that stays unresolved.',
    diffLabel: 'Synthetic demo: WAF challenge — coverage lost (example.test)',
    before: COVERAGE_LOST_BEFORE,
    after: COVERAGE_LOST_AFTER,
  },
  {
    id: 'clean-release',
    label: 'Clean deployment — zero regressions',
    description:
      'Synthetic SaaS release with 0 regressions, 0 coverage loss, and 20 unchanged checks (post-TLS TTFB 212 ms → 196 ms).',
    diffLabel: 'Synthetic demo: clean deployment — zero regressions (example.test)',
    before: CLEAN_RELEASE_BEFORE,
    after: CLEAN_RELEASE_AFTER,
  },
  {
    id: 'migration-trap',
    label: 'Site migration traps',
    description:
      'After migration, HTTP redirects to staging and the guide points to a staging canonical with a trailing slash. A wildcard blocks Googlebot. Deferred analytics leave a gap in coverage.',
    diffLabel: 'Synthetic demo: site migration traps (example.test)',
    before: MIGRATION_TRAP_BEFORE,
    after: MIGRATION_TRAP_AFTER,
  },
];

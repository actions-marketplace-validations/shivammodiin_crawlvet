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

import { CHECK_REGISTRY, type CheckId, type CheckStatus } from '../../packages/core/src/index.ts';
import type {
  CheckReportLike,
  DiffableBot,
  DiffableCheckResult,
} from '../../packages/diff/src/index.ts';

export const EXAMPLE_ID = 'accidental-noindex';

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

export const BEFORE_REPORT: CheckReportLike = {
  schemaVersion: '3',
  checkSetVersion: 'v3',
  checkerVersion: '1.0.0',
  rulesVersion: 'v3',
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
  rulesVersion: 'v3',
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

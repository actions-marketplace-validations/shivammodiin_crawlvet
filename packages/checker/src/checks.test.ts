import { CHECK_COUNT, CHECK_IDS, CHECK_REGISTRY } from '@crawlvet/core';
import { describe, expect, it } from 'vitest';
import { BOT_MATRIX } from './bots.ts';
import {
  type ChecksInput,
  detectChallenge,
  isPaywalled,
  looksLikeChallenge,
  type PageProbe,
  runChecks,
} from './checks.ts';
import { parseAdsTxt } from './parsers/ads-txt.ts';
import { extractHtml } from './parsers/html.ts';
import { parseRobotsTxt } from './parsers/robots.ts';
import { parseSitemap } from './parsers/sitemap.ts';

const TEXT =
  'This is a normal content page with plenty of visible text so it is not mistaken for an app shell. '.repeat(
    4,
  );
const POST = 'https://example.com/post';
const AD = '<script src="https://securepubads.g.doubleclick.net/tag/js/gpt.js"></script>';
const CMP = '<script src="https://cdn.cookielaw.org/consent.js"></script>';
const GRAPH =
  '<title>Story</title><meta name="description" content="Example"><meta property="og:title" content="Story"><meta property="og:image" content="https://example.com/img.jpg">';
const JSON_LD = '<script type="application/ld+json">{"@type":"Article"}</script>';
const SELF = '<link rel="canonical" href="/post">';

function page(url: string, html: string, overrides: Partial<PageProbe> = {}): PageProbe {
  return {
    url,
    requested: url,
    ok: true,
    status: 200,
    finalUrl: url,
    redirectChain: [url],
    extracted: extractHtml(html, url, {}),
    ...overrides,
  };
}

function baseInput(over: Partial<ChecksInput> = {}): ChecksInput {
  return {
    domain: 'example.com',
    checkedAt: '2026-12-01T00:00:00.000Z',
    profile: 'auto',
    effectiveProfile: 'saas',
    home: {
      ok: true,
      status: 200,
      finalUrl: 'https://example.com/',
      redirectChain: ['https://example.com/'],
      https: true,
      hsts: 'max-age=31536000; includeSubDomains',
    },
    canonicalization: {
      inputHost: 'example.com',
      canonicalHost: 'example.com',
      http: 'redirect-to-canonical',
      alternate: 'redirect-to-canonical',
      evidence: ['ok'],
    },
    robots: {
      fetched: true,
      status: 200,
      state: 'parsed',
      readable: true,
      robots: parseRobotsTxt('User-agent: *\nAllow: /'),
      url: 'https://example.com/robots.txt',
    },
    sitemap: {
      found: true,
      reachable: true,
      url: 'https://example.com/sitemap.xml',
      source: 'default',
      kind: 'urlset',
      urlCount: 1,
      validXml: true,
      entries: [{ loc: POST, lastmod: '2026-11-30' }],
    },
    pages: [page(POST, `${SELF}${TEXT}`)],
    adsTxt: {
      fetched: true,
      present: true,
      url: 'https://example.com/ads.txt',
      adsTxt: parseAdsTxt('google.com, pub-1111111111111111, DIRECT, f08c47fec0942fa0'),
    },
    ...over,
  };
}

function healthyInput(): ChecksInput {
  const input = baseInput();
  const adsense =
    '<script src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js"></script>';
  return {
    ...input,
    pages: [
      page(
        POST,
        [
          SELF,
          GRAPH,
          JSON_LD,
          adsense,
          AD,
          CMP,
          '<script>gtag("config","G-ABCDEF1234")</script>',
          TEXT,
        ].join(''),
        {
          timing: { dnsMs: 5, tcpMs: 10, tlsMs: 15, serverTtfbMs: 100, totalTtfbMs: 130 },
          ttfbMs: 130,
          htmlBytes: 2300,
        },
      ),
    ],
  };
}

function byId(results: ReturnType<typeof runChecks>, id: number) {
  const r = results.find((x) => x.id === id);
  if (!r) throw new Error(`no check ${id}`);
  return r;
}

describe('challenge / paywall classification', () => {
  it('detects Cloudflare challenges from body, headers or cf-mitigated', () => {
    expect(
      detectChallenge(403, { server: 'cloudflare' }, 'Just a moment... /cdn-cgi/challenge-platform')
        .vendor,
    ).toBe('cloudflare');
    expect(detectChallenge(503, {}, 'Checking your browser before accessing').vendor).toBe(
      'cloudflare',
    );
    expect(detectChallenge(200, { 'cf-mitigated': 'challenge' }, '').vendor).toBe('cloudflare');
    expect(looksLikeChallenge(403, 'Just a moment... /cdn-cgi/challenge-platform')).toBe(true);
  });

  it('detects Akamai, DataDome, PerimeterX, Imperva, Sucuri, AWS WAF, Vercel and generic CAPTCHA', () => {
    expect(
      detectChallenge(403, { server: 'AkamaiGHost' }, 'Access Denied reference #18').vendor,
    ).toBe('akamai');
    expect(detectChallenge(403, {}, 'geo.captcha-delivery.com datadome').vendor).toBe('datadome');
    expect(detectChallenge(403, {}, 'px-captcha perimeterx').vendor).toBe('perimeterx');
    expect(
      detectChallenge(403, { 'x-iinfo': '9-123' }, 'Request Unsuccessful. Incapsula incident')
        .vendor,
    ).toBe('imperva');
    expect(
      detectChallenge(403, { server: 'Sucuri/Cloudproxy' }, 'Sucuri Website Firewall').vendor,
    ).toBe('sucuri');
    expect(detectChallenge(403, { 'x-amzn-waf-action': 'challenge' }, '').vendor).toBe('aws-waf');
    expect(detectChallenge(403, { 'x-vercel-mitigated': 'challenge' }, '').vendor).toBe('vercel');
    expect(detectChallenge(403, {}, '<div class="g-recaptcha"></div>').vendor).toBe('captcha');
  });

  it('classifies CloudFront and AWS WAF HTTP 202 edge challenges only with headers', () => {
    const det = detectChallenge(202, { server: 'CloudFront', 'x-amz-cf-id': 'abc' }, 'Please wait');
    expect(det).toEqual({ challenged: true, vendor: 'cloudfront' });
    expect(looksLikeChallenge(202, { server: 'CloudFront', 'x-amz-cf-id': 'abc' }, '')).toBe(true);
    expect(detectChallenge(202, { 'x-amz-cf-pop': 'IAD89-C1' }, '')).toEqual({
      challenged: true,
      vendor: 'cloudfront',
    });
    expect(detectChallenge(202, { 'x-amzn-waf-action': 'challenge' }, '')).toEqual({
      challenged: true,
      vendor: 'aws-waf',
    });
    expect(detectChallenge(202, { server: 'CloudFront' }, 'aws-waf-token')).toEqual({
      challenged: true,
      vendor: 'aws-waf',
    });
  });

  it('never guesses a vendor on bare 403 or bare 202 without edge/WAF headers', () => {
    expect(detectChallenge(403, {}, 'Forbidden')).toEqual({ challenged: false });
    expect(detectChallenge(403, { server: 'Vercel' }, 'Forbidden')).toEqual({ challenged: false });
    expect(detectChallenge(202, {}, 'Accepted')).toEqual({ challenged: false });
    expect(detectChallenge(202, {}, 'This request is a challenge')).toEqual({
      challenged: false,
    });
    expect(detectChallenge(202, {}, 'cloudfront awswaf challenge.js')).toEqual({
      challenged: false,
    });
  });

  it('detects strict multi-marker browser challenges returning HTTP 200', () => {
    expect(
      detectChallenge(
        200,
        {},
        '<html><head><title>Just a moment...</title></head><body><script src="/cdn-cgi/challenge-platform/h/b/orchestrate"></script></body></html>',
      ),
    ).toEqual({ challenged: true, vendor: 'cloudflare' });
    expect(
      detectChallenge(
        200,
        {},
        '<html><head><title>Just a moment</title></head><body>__cf_chl_opt</body></html>',
      ),
    ).toEqual({ challenged: true, vendor: 'cloudflare' });
    expect(
      detectChallenge(
        200,
        {},
        '<html><head><title>Attention Required! | Cloudflare</title></head><body>cf-browser-verification</body></html>',
      ),
    ).toEqual({ challenged: true, vendor: 'cloudflare' });
    expect(
      detectChallenge(
        200,
        {},
        '<html><body><script src="https://geo.captcha-delivery.com/captcha/"></script>datadome</body></html>',
      ),
    ).toEqual({ challenged: true, vendor: 'datadome' });
    expect(
      detectChallenge(
        200,
        {},
        '<div id="px-captcha"></div><script src="https://captcha.px-cdn.net/"></script>',
      ),
    ).toEqual({ challenged: true, vendor: 'perimeterx' });
    expect(
      detectChallenge(200, {}, '<div id="px-captcha"></div><script>var x="_pxhd";</script>'),
    ).toEqual({ challenged: true, vendor: 'perimeterx' });
    expect(
      detectChallenge(200, {}, '<script src="/_Incapsula_Resource?SWJIYLWA=1"></script>'),
    ).toEqual({ challenged: true, vendor: 'imperva' });
    expect(
      detectChallenge(
        200,
        {},
        '<html><head><title>Vercel Security Checkpoint</title></head><body>Security checkpoint</body></html>',
      ),
    ).toEqual({ challenged: true, vendor: 'vercel' });
    expect(
      detectChallenge(
        200,
        {},
        '<html><head><title lang="en">Attention Required! | Cloudflare</title></head><body>__cf_chl</body></html>',
      ),
    ).toEqual({ challenged: true, vendor: 'cloudflare' });
    expect(
      detectChallenge(
        200,
        {},
        '<html><head><title>Just a moment…</title></head><body>__cf_chl</body></html>',
      ),
    ).toEqual({ challenged: true, vendor: 'cloudflare' });
    expect(
      detectChallenge(
        200,
        {},
        '<html><head><titlefoo>Just a moment...</titlefoo></head><body>__cf_chl</body></html>',
      ),
    ).toEqual({ challenged: false });
  });

  it('scans malformed repeated <title tags linearly without ReDoS', () => {
    const payload = '<title '.repeat(100_000);
    const started = performance.now();
    const det = detectChallenge(200, {}, payload);
    const elapsed = performance.now() - started;
    expect(det).toEqual({ challenged: false });
    expect(elapsed).toBeLessThan(500);
  });

  it('does not flag ordinary 200 articles mentioning security vendors or captcha', () => {
    expect(
      detectChallenge(200, { server: 'nginx' }, 'captcha policy explained in a blog post')
        .challenged,
    ).toBe(false);
    expect(
      detectChallenge(
        200,
        { server: 'cloudflare', 'x-datadome': 'protected' },
        '<article><h1>How Cloudflare and DataDome handle captcha challenges</h1><p>Just a moment to read our checkpoint guide on Vercel.</p></article>',
      ).challenged,
    ).toBe(false);
    expect(
      detectChallenge(200, {}, '<title>How __cf_chl works</title><p>Technical note</p>').challenged,
    ).toBe(false);
    expect(detectChallenge(404, {}, 'Not found').challenged).toBe(false);
    expect(
      detectChallenge(403, { 'content-type': 'text/html' }, 'Forbidden: login required').challenged,
    ).toBe(false);
  });

  it('turns an HTTP 200 browser challenge into UNKNOWN waf instead of valid article HTML', () => {
    const cf200 =
      '<html><head><title>Just a moment...</title></head><body><script src="/cdn-cgi/challenge-platform/h/b/orchestrate"></script></body></html>';
    const det = detectChallenge(200, {}, cf200);
    expect(det).toEqual({ challenged: true, vendor: 'cloudflare' });
    const challengedPage = page(POST, cf200, {
      ok: false,
      status: 200,
      challenge: det.challenged,
      challengeVendor: det.vendor,
    });
    const results = runChecks(
      baseInput({ effectiveProfile: 'publisher', pages: [challengedPage] }),
    );
    expect(byId(results, 5).status).toBe('UNKNOWN');
    expect(byId(results, 5).unknownReason).toBe('waf');
    expect(byId(results, 6).status).toBe('UNKNOWN');
    expect(byId(results, 6).unknownReason).toBe('not_observed');
    expect(byId(results, 10).status).toBe('UNKNOWN');
    expect(byId(results, 10).unknownReason).toBe('not_observed');
    expect(byId(results, 11).status).toBe('UNKNOWN');
    expect(byId(results, 11).unknownReason).toBe('not_observed');
  });

  it('classifies bare HTTP 402 and payment headers as generic paywalls without naming a vendor', () => {
    expect(isPaywalled(402, {})).toBe(true);
    for (const header of [
      'crawler-price',
      'crawler-exact-price',
      'payment-required',
      'x-payment-required',
    ]) {
      expect(isPaywalled(200, { [header]: '0.01' }), header).toBe(true);
    }
    expect(isPaywalled(200, {})).toBe(false);

    const results = runChecks(
      baseInput({
        home: { ok: false, https: true, status: 402, paywall: true, unknownReason: 'paywall' },
        robots: { fetched: false, status: 402, state: 'paywall', paywall: true },
        sitemap: { found: true, reachable: false, paywall: true },
        pages: [{ url: POST, requested: POST, ok: false, status: 402, paywall: true }],
        adsTxt: { fetched: false, present: false, status: 402, paywall: true },
      }),
    );
    for (const id of [1, 3, 4, 5, 8, 9]) {
      const check = byId(results, id);
      expect(check.status).toBe('UNKNOWN');
      expect(check.unknownReason).toBe('paywall');
      expect(check.evidence.join(' ')).toContain('paywall / payment-required response');
      expect(check.evidence.join(' ').toLowerCase()).not.toMatch(/stripe|tollbit|pay-per-crawl/);
    }
  });
});

describe('runChecks — healthy fixture and registry shape', () => {
  it('emits all 20 registry checks with id, key and title matching the registry', () => {
    const results = runChecks(healthyInput());
    expect(results).toHaveLength(CHECK_COUNT);
    expect(results.map((r) => r.id)).toEqual(CHECK_IDS);
    expect(results.map((r) => r.key)).toEqual(CHECK_REGISTRY.map((r) => r.key));
    expect(results.map((r) => r.title)).toEqual(CHECK_REGISTRY.map((r) => r.title));
    for (const result of results) {
      expect(result.evidence.length).toBeGreaterThan(0);
      if (result.status === 'UNKNOWN') expect(result.unknownReason).toBeDefined();
      if (result.status === 'UNKNOWN') expect(result.whitelistCandidate).toBeUndefined();
    }
  });

  it('passes every check except the pub-id check when no publisher id is present', () => {
    const results = runChecks(healthyInput());
    for (const result of results) {
      if (result.id === 9) expect(result.status).toBe('NOT_APPLICABLE');
      else expect(result.status, `${result.id} ${result.title}`).toBe('PASS');
    }
  });
});

describe('check 1 — homepage / primary target', () => {
  it('FAILs non-HTTPS and marks whitelistCandidate', () => {
    const r = byId(
      runChecks(
        baseInput({
          home: {
            ok: true,
            status: 200,
            https: false,
            finalUrl: 'http://example.com/',
            redirectChain: ['http://example.com/'],
          },
        }),
      ),
      1,
    );
    expect(r.status).toBe('FAIL');
    expect(r.whitelistCandidate).toBe(true);
  });

  it('WARNs on >2 redirects or non-200 status', () => {
    const hops = byId(
      runChecks(
        baseInput({
          home: {
            ok: true,
            status: 200,
            https: true,
            finalUrl: 'https://example.com/',
            redirectChain: ['a', 'b', 'c', 'd'],
          },
        }),
      ),
      1,
    );
    expect(hops.status).toBe('WARN');
    expect(hops.whitelistCandidate).toBeUndefined();
    const notFound = byId(
      runChecks(
        baseInput({
          home: {
            ok: true,
            status: 404,
            https: true,
            finalUrl: 'https://example.com/',
            redirectChain: ['https://example.com/'],
          },
        }),
      ),
      1,
    );
    expect(notFound.status).toBe('WARN');
  });

  it('classifies challenge and paywall pages as UNKNOWN (never WARN + whitelistCandidate)', () => {
    const challenge = byId(
      runChecks(
        baseInput({
          home: {
            ok: false,
            https: true,
            status: 403,
            challenge: true,
            challengeVendor: 'cloudflare',
            failReason: 'bot-challenge page',
            unknownReason: 'waf',
          },
        }),
      ),
      1,
    );
    expect(challenge.status).toBe('UNKNOWN');
    expect(challenge.unknownReason).toBe('waf');
    expect(challenge.whitelistCandidate).toBeUndefined();

    const paywall = byId(
      runChecks(
        baseInput({
          home: {
            ok: false,
            https: true,
            status: 402,
            paywall: true,
            failReason: 'paywall',
            unknownReason: 'paywall',
          },
        }),
      ),
      1,
    );
    expect(paywall.status).toBe('UNKNOWN');
    expect(paywall.unknownReason).toBe('paywall');
    expect(paywall.whitelistCandidate).toBeUndefined();
  });

  it('local mode passes a clean HTTP 200 and never FAILs for non-HTTPS', () => {
    const local = baseInput({
      localMode: true,
      home: {
        ok: true,
        status: 200,
        https: false,
        finalUrl: 'http://127.0.0.1:8080/',
        redirectChain: ['http://127.0.0.1:8080/'],
      },
    });
    const results = runChecks(local);
    expect(byId(results, 1).status).toBe('PASS');
    expect(byId(results, 2).status).toBe('NOT_APPLICABLE');
    expect(byId(results, 13).status).toBe('NOT_APPLICABLE');
  });
});

describe('check 2 — canonicalization probes', () => {
  const canon = (over: Partial<ChecksInput['canonicalization']>) =>
    runChecks(
      baseInput({
        canonicalization: {
          inputHost: 'example.com',
          canonicalHost: 'example.com',
          http: 'redirect-to-canonical',
          alternate: 'redirect-to-canonical',
          evidence: [],
          ...over,
        },
      }),
    );

  it('PASSes only when both http and the alternate redirect to the canonical host', () => {
    expect(byId(canon({}), 2).status).toBe('PASS');
    expect(byId(canon({ alternate: 'no-dns' }), 2).status).toBe('PASS');
  });

  it('WARNs on 200-without-redirect or wrong-host redirect', () => {
    expect(byId(canon({ http: '200-no-redirect' }), 2).status).toBe('WARN');
    expect(byId(canon({ alternate: '200-no-redirect' }), 2).status).toBe('WARN');
    expect(byId(canon({ alternate: 'redirect-elsewhere' }), 2).status).toBe('WARN');
    expect(byId(canon({ http: 'redirect-elsewhere' }), 2).status).toBe('WARN');
  });

  it('is UNKNOWN (never FAIL) when probes could not run due to challenge or budget', () => {
    const r = canon({ http: 'unreachable', alternate: 'challenge' });
    expect(byId(r, 2).status).toBe('UNKNOWN');
    expect(r.some((x) => x.status === 'FAIL')).toBe(false);
    const budget = canon({ http: 'not-run', alternate: 'not-run', skipped: 'budget' });
    expect(byId(budget, 2).unknownReason).toBe('budget');
  });

  it('is UNKNOWN when the homepage was not fetched or redirects off-site', () => {
    expect(
      byId(canon({ canonicalHost: undefined, http: 'not-run', alternate: 'not-run' }), 2).status,
    ).toBe('UNKNOWN');
    expect(
      byId(
        canon({
          canonicalHost: undefined,
          http: 'not-run',
          alternate: 'not-run',
          homepageOffSite: 'elsewhere.example.org',
        }),
        2,
      ).status,
    ).toBe('UNKNOWN');
  });
});

describe('check 3 — robots.txt states and 10-bot matrix', () => {
  it('404/410 and empty 200 are allow-all PASS with explanatory evidence', () => {
    const r404 = byId(
      runChecks(baseInput({ robots: { fetched: true, status: 404, state: 'allow_all_404' } })),
      3,
    );
    expect(r404.status).toBe('PASS');
    expect(r404.evidence.join(' ')).toMatch(/allow-all/i);
    const empty = byId(
      runChecks(baseInput({ robots: { fetched: true, status: 200, state: 'empty_200' } })),
      3,
    );
    expect(empty.status).toBe('PASS');
    expect(empty.evidence.join(' ')).toMatch(/empty|allow-all/i);
  });

  it('WAF, paywall, error and budget states are UNKNOWN with reasons', () => {
    const waf = byId(
      runChecks(
        baseInput({ robots: { fetched: false, status: 403, state: 'waf', challenge: true } }),
      ),
      3,
    );
    expect(waf.status).toBe('UNKNOWN');
    expect(waf.unknownReason).toBe('waf');
    expect(waf.whitelistCandidate).toBeUndefined();

    const paywall = byId(
      runChecks(
        baseInput({ robots: { fetched: false, status: 402, state: 'paywall', paywall: true } }),
      ),
      3,
    );
    expect(paywall.unknownReason).toBe('paywall');

    const budget = byId(
      runChecks(
        baseInput({ robots: { fetched: false, state: 'skipped_budget', skipped: 'budget' } }),
      ),
      3,
    );
    expect(budget.unknownReason).toBe('budget');

    const error = byId(
      runChecks(
        baseInput({
          robots: { fetched: false, status: 500, state: 'error', unknownReason: 'network' },
        }),
      ),
      3,
    );
    expect(error.status).toBe('UNKNOWN');
    expect(error.unknownReason).toBe('network');

    const malformed = byId(
      runChecks(baseInput({ robots: { fetched: true, status: 200, state: 'malformed' } })),
      3,
    );
    expect(malformed.status).toBe('WARN');
  });

  it('WARNs with whitelistCandidate when Googlebot or AdsBot-Google is disallowed for a sampled path', () => {
    const robots = parseRobotsTxt(
      'User-agent: *\nAllow: /\n\nUser-agent: Googlebot\nDisallow: /blocked\n\nUser-agent: AdsBot-Google\nDisallow: /ads\n',
    );
    const pages = [
      page('https://example.com/blocked', TEXT),
      page('https://example.com/ads', TEXT),
    ];
    const r = byId(
      runChecks(
        baseInput({
          robots: { fetched: true, status: 200, state: 'parsed', readable: true, robots },
          pages,
        }),
      ),
      3,
    );
    expect(r.status).toBe('WARN');
    expect(r.whitelistCandidate).toBe(true);
    expect(r.evidence.join(' ')).toContain('Googlebot disallowed for /blocked');
    expect(r.evidence.join(' ')).toContain('AdsBot-Google disallowed for /ads');
  });

  it('keeps AI bot disallows informational (never WARN) and reports context evidence', () => {
    const robots = parseRobotsTxt(
      'User-agent: *\nAllow: /\n\nUser-agent: GPTBot\nDisallow: /\n\nUser-agent: OAI-SearchBot\nDisallow: /\n',
    );
    const r = byId(
      runChecks(
        baseInput({
          robots: { fetched: true, status: 200, state: 'parsed', readable: true, robots },
        }),
      ),
      3,
    );
    expect(r.status).toBe('PASS');
    expect(r.evidence.join(' ')).toMatch(/AI search \(context\)/);
    expect(r.evidence.join(' ')).toMatch(/AI training \(info\)/);
    expect(r.evidence.join(' ')).toContain('GPTBot');
  });

  it('assigns explicit semanticRole and description metadata to all 10 BOT_MATRIX entries', () => {
    expect(BOT_MATRIX).toHaveLength(10);
    const byBot = new Map(BOT_MATRIX.map((entry) => [entry.bot, entry]));
    expect(byBot.get('Googlebot')).toMatchObject({
      group: 'search_ad',
      semanticRole: 'search_crawler',
    });
    expect(byBot.get('AdsBot-Google')).toMatchObject({
      group: 'search_ad',
      semanticRole: 'ad_crawler_special',
    });
    expect(byBot.get('AdsBot-Google')?.description).toContain('ignores the wildcard (*)');
    expect(byBot.get('Mediapartners-Google')).toMatchObject({
      group: 'search_ad',
      semanticRole: 'ad_crawler_special',
    });
    expect(byBot.get('OAI-SearchBot')).toMatchObject({
      group: 'ai_search',
      semanticRole: 'ai_search_crawler',
    });
    expect(byBot.get('ChatGPT-User')).toMatchObject({
      group: 'ai_search',
      semanticRole: 'user_initiated_access',
    });
    expect(byBot.get('PerplexityBot')).toMatchObject({
      group: 'ai_search',
      semanticRole: 'ai_search_crawler',
    });
    expect(byBot.get('Google-Extended')).toMatchObject({
      group: 'ai_training',
      semanticRole: 'product_use_control_token',
    });
    expect(byBot.get('GPTBot')).toMatchObject({
      group: 'ai_training',
      semanticRole: 'ai_training_crawler',
    });
    expect(byBot.get('ClaudeBot')).toMatchObject({
      group: 'ai_training',
      semanticRole: 'ai_training_crawler',
    });
    expect(byBot.get('CCBot')).toMatchObject({
      group: 'ai_training',
      semanticRole: 'ai_training_crawler',
    });
    for (const entry of BOT_MATRIX) {
      expect(entry.description.trim().length).toBeGreaterThan(0);
    }
  });
});

describe('check 4 — sitemap', () => {
  it('PASSes parseable urlset/index and WARNs unparseable or missing', () => {
    expect(byId(runChecks(baseInput()), 4).status).toBe('PASS');
    expect(
      byId(
        runChecks(
          baseInput({
            sitemap: {
              found: true,
              reachable: true,
              url: 'https://example.com/sitemap.xml',
              source: 'default',
              kind: 'unknown',
              urlCount: 0,
            },
          }),
        ),
        4,
      ).status,
    ).toBe('WARN');
    expect(
      byId(runChecks(baseInput({ sitemap: { found: false, reachable: false } })), 4).status,
    ).toBe('WARN');
  });

  it('challenge/paywall/budget/network are UNKNOWN with reasons', () => {
    expect(
      byId(runChecks(baseInput({ sitemap: { found: true, reachable: false, challenge: true } })), 4)
        .unknownReason,
    ).toBe('waf');
    expect(
      byId(runChecks(baseInput({ sitemap: { found: true, reachable: false, paywall: true } })), 4)
        .unknownReason,
    ).toBe('paywall');
    expect(
      byId(
        runChecks(baseInput({ sitemap: { found: true, reachable: false, skipped: 'budget' } })),
        4,
      ).unknownReason,
    ).toBe('budget');
    expect(
      byId(
        runChecks(
          baseInput({ sitemap: { found: false, reachable: false, unknownReason: 'network' } }),
        ),
        4,
      ).unknownReason,
    ).toBe('network');
  });
});

describe('check 5 — sampled pages', () => {
  const p200 = (url: string) => page(url, TEXT);

  it('WARNs only when a fetched page returned a non-200 status', () => {
    const bad: PageProbe = {
      url: 'https://example.com/gone',
      requested: 'https://example.com/gone',
      ok: true,
      status: 404,
    };
    expect(
      byId(runChecks(baseInput({ pages: [p200('https://example.com/a'), bad] })), 5).status,
    ).toBe('WARN');
  });

  it('does NOT WARN for robots-blocked or budget-skipped pages', () => {
    const blocked: PageProbe = {
      url: 'https://example.com/private',
      requested: 'https://example.com/private',
      ok: false,
      robotsBlocked: true,
    };
    const skipped: PageProbe = {
      url: 'https://example.com/late',
      requested: 'https://example.com/late',
      ok: false,
      skipped: 'budget',
    };
    const r = byId(
      runChecks(baseInput({ pages: [p200('https://example.com/a'), blocked, skipped] })),
      5,
    );
    expect(r.status).toBe('PASS');
    expect(r.evidence.join(' ')).toMatch(/robots\.txt disallows/i);
    expect(r.evidence.join(' ')).toMatch(/request budget/i);
  });

  it('challenge and paywall pages produce UNKNOWN with the matching reason', () => {
    const chal: PageProbe = {
      url: 'https://example.com/c',
      requested: 'https://example.com/c',
      ok: false,
      challenge: true,
      failReasonKind: 'waf',
    };
    const r = byId(runChecks(baseInput({ pages: [chal] })), 5);
    expect(r.status).toBe('UNKNOWN');
    expect(r.unknownReason).toBe('waf');
    const pay: PageProbe = {
      url: 'https://example.com/p',
      requested: 'https://example.com/p',
      ok: false,
      paywall: true,
      failReasonKind: 'paywall',
    };
    const r2 = byId(runChecks(baseInput({ pages: [pay] })), 5);
    expect(r2.status).toBe('UNKNOWN');
    expect(r2.unknownReason).toBe('paywall');
  });

  it('fetch failures without a non-200 status produce UNKNOWN not WARN', () => {
    const failed: PageProbe = {
      url: 'https://example.com/timeout',
      requested: 'https://example.com/timeout',
      ok: false,
      failReason: 'request failed: timeout',
      failReasonKind: 'timeout',
    };
    const r = byId(runChecks(baseInput({ pages: [p200('https://example.com/a'), failed] })), 5);
    expect(r.status).toBe('UNKNOWN');
    expect(r.unknownReason).toBe('timeout');
  });
});

describe('checks 6/7 — noindex and canonical host', () => {
  it('WARNs on meta noindex and X-Robots-Tag noindex', () => {
    const meta = page(POST, `<meta name="robots" content="noindex">${TEXT}`);
    expect(byId(runChecks(baseInput({ pages: [meta] })), 6).status).toBe('WARN');
    const header: PageProbe = {
      url: POST,
      requested: POST,
      ok: true,
      status: 200,
      extracted: extractHtml(TEXT, POST, { 'x-robots-tag': 'noindex' }),
    };
    expect(byId(runChecks(baseInput({ pages: [header] })), 6).status).toBe('WARN');
  });

  it('FAILs Check 6 on header_vs_meta_noindex conflict and WARNs on nofollow conflict or robots_txt_blocks_noindex crawling trap', () => {
    const noindexConflict: PageProbe = {
      url: POST,
      requested: POST,
      ok: true,
      status: 200,
      extracted: extractHtml(`<meta name="robots" content="index, follow">${TEXT}`, POST, {
        'x-robots-tag': 'noindex, follow',
      }),
    };
    const rFail = byId(runChecks(baseInput({ pages: [noindexConflict] })), 6);
    expect(rFail.status).toBe('FAIL');
    expect(rFail.evidence.join(' ')).toContain('header_vs_meta_noindex');

    const nofollowConflict: PageProbe = {
      url: POST,
      requested: POST,
      ok: true,
      status: 200,
      extracted: extractHtml(`<meta name="robots" content="index, follow">${TEXT}`, POST, {
        'x-robots-tag': 'index, nofollow',
      }),
    };
    const rNofollow = byId(runChecks(baseInput({ pages: [nofollowConflict] })), 6);
    expect(rNofollow.status).toBe('WARN');
    expect(rNofollow.evidence.join(' ')).toContain('header_vs_meta_nofollow');

    const crawlTrap = page(POST, `<meta name="robots" content="noindex">${TEXT}`);
    const robots = parseRobotsTxt('User-agent: Googlebot\nDisallow: /post\n');
    const rTrap = byId(
      runChecks(
        baseInput({
          robots: { fetched: true, status: 200, state: 'parsed', readable: true, robots },
          pages: [crawlTrap],
        }),
      ),
      6,
    );
    expect(rTrap.status).toBe('WARN');
    expect(rTrap.evidence.join(' ')).toContain('robots_txt_blocks_noindex');
  });

  it('WARNs off-host canonical and missing canonicals; PASSes same-host', () => {
    const off = page(POST, `<link rel="canonical" href="https://other.example/x">${TEXT}`);
    expect(byId(runChecks(baseInput({ pages: [off] })), 7).status).toBe('WARN');
    const none = page(POST, TEXT);
    expect(byId(runChecks(baseInput({ pages: [none] })), 7).status).toBe('WARN');
    expect(byId(runChecks(baseInput()), 7).status).toBe('PASS');
  });
});

describe('checks 8/9/16 — monetization gating (patch 7)', () => {
  const noAds404 = baseInput({
    effectiveProfile: 'saas',
    adsTxt: { fetched: false, present: false, status: 404 },
    pages: [page(POST, `${SELF}${TEXT}`)],
  });

  it('returns NOT_APPLICABLE for checks 8, 9 and 16 when non-monetized and no ads.txt', () => {
    const results = runChecks(noAds404);
    expect(byId(results, 8).status).toBe('NOT_APPLICABLE');
    expect(byId(results, 9).status).toBe('NOT_APPLICABLE');
    expect(byId(results, 16).status).toBe('NOT_APPLICABLE');
  });

  it('keeps Check 8 PASS when a valid ads.txt exists even without ad signals', () => {
    const r = byId(
      runChecks(baseInput({ effectiveProfile: 'saas', pages: [page(POST, TEXT)] })),
      8,
    );
    expect(r.status).toBe('PASS');
  });

  it('returns NOT_APPLICABLE for Check 8 when non-monetized and ads.txt is empty 200', () => {
    const r = byId(
      runChecks(
        baseInput({
          effectiveProfile: 'saas',
          pages: [page(POST, TEXT)],
          adsTxt: {
            fetched: true,
            present: true,
            status: 200,
            empty: true,
            adsTxt: parseAdsTxt(''),
          },
        }),
      ),
      8,
    );
    expect(r.status).toBe('NOT_APPLICABLE');
  });

  it('activates Check 8 under the publisher profile even without ad scripts', () => {
    const r = byId(
      runChecks(
        baseInput({
          effectiveProfile: 'publisher',
          pages: [page(POST, TEXT)],
          adsTxt: { fetched: false, present: false, status: 404 },
        }),
      ),
      8,
    );
    expect(r.status).toBe('WARN');
  });

  it('activates Check 8 when ad signals are present (adsenseScript or ad networks)', () => {
    const adsense = page(
      POST,
      `${SELF}<script src="//pagead2.googlesyndication.com/pagead/js/adsbygoogle.js"></script>${TEXT}`,
    );
    const r = byId(
      runChecks(
        baseInput({
          effectiveProfile: 'saas',
          pages: [adsense],
          adsTxt: { fetched: false, present: false, status: 404 },
        }),
      ),
      8,
    );
    expect(r.status).toBe('WARN');
  });

  it('keeps Check 8 UNKNOWN on challenge, network error and budget skip even when non-monetized', () => {
    const chal = byId(
      runChecks(
        baseInput({
          effectiveProfile: 'saas',
          pages: [page(POST, TEXT)],
          adsTxt: {
            fetched: false,
            present: false,
            status: 403,
            challenge: true,
            challengeVendor: 'cloudflare',
          },
        }),
      ),
      8,
    );
    expect(chal.status).toBe('UNKNOWN');
    expect(chal.unknownReason).toBe('waf');
    const net = byId(
      runChecks(
        baseInput({
          effectiveProfile: 'saas',
          pages: [page(POST, TEXT)],
          adsTxt: { fetched: false, present: false, failKind: 'network' },
        }),
      ),
      8,
    );
    expect(net.status).toBe('UNKNOWN');
    expect(net.unknownReason).toBe('network');
    const budget = byId(
      runChecks(
        baseInput({
          effectiveProfile: 'saas',
          pages: [page(POST, TEXT)],
          adsTxt: { fetched: false, present: false, skipped: 'budget', failKind: 'budget' },
        }),
      ),
      8,
    );
    expect(budget.status).toBe('UNKNOWN');
    expect(budget.unknownReason).toBe('budget');
  });

  it('returns NOT_APPLICABLE for Check 16 on a 404 ads.txt and WARN for an empty active one', () => {
    const r404 = byId(
      runChecks(
        baseInput({
          effectiveProfile: 'publisher',
          adsTxt: { fetched: false, present: false, status: 404 },
        }),
      ),
      16,
    );
    expect(r404.status).toBe('NOT_APPLICABLE');
    const emptyActive = byId(
      runChecks(
        baseInput({
          effectiveProfile: 'publisher',
          adsTxt: { fetched: true, present: true, status: 200, adsTxt: parseAdsTxt('') },
        }),
      ),
      16,
    );
    expect(emptyActive.status).toBe('WARN');
  });

  it('Check 9: PASS matching Google line, WARN missing line, WARN managed redirect, UNKNOWN on challenge', () => {
    const withPub = page(
      POST,
      `${SELF}<script src="//pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-4827391056283714"></script>${TEXT}`,
    );
    const match = byId(
      runChecks(
        baseInput({
          effectiveProfile: 'publisher',
          pages: [withPub],
          adsTxt: {
            fetched: true,
            present: true,
            status: 200,
            url: 'https://example.com/ads.txt',
            adsTxt: parseAdsTxt('google.com, pub-4827391056283714, DIRECT, f08c47fec0942fa0'),
          },
        }),
      ),
      9,
    );
    expect(match.status).toBe('PASS');
    const missing = byId(
      runChecks(
        baseInput({
          effectiveProfile: 'publisher',
          pages: [withPub],
          adsTxt: {
            fetched: true,
            present: true,
            status: 200,
            url: 'https://example.com/ads.txt',
            adsTxt: parseAdsTxt('exchange.example, 55, DIRECT'),
          },
        }),
      ),
      9,
    );
    expect(missing.status).toBe('WARN');
    expect(missing.whitelistCandidate).toBe(true);
    const managed = byId(
      runChecks(
        baseInput({
          effectiveProfile: 'publisher',
          pages: [withPub],
          adsTxt: {
            fetched: true,
            present: true,
            status: 200,
            url: 'https://example.com/ads.txt',
            managedRedirect: 'cdn.adnetwork.example',
          },
        }),
      ),
      9,
    );
    expect(managed.status).toBe('WARN');
    const chal = byId(
      runChecks(
        baseInput({
          effectiveProfile: 'publisher',
          pages: [withPub],
          adsTxt: { fetched: false, present: false, status: 403, challenge: true },
        }),
      ),
      9,
    );
    expect(chal.status).toBe('UNKNOWN');
    expect(chal.unknownReason).toBe('waf');
  });
});

describe('checks 10-12 — ad script, analytics, structured data', () => {
  it('never FAIL on absence; UNKNOWN when raw HTML lacks scripts/tags', () => {
    const r = runChecks(baseInput({ pages: [page(POST, `${SELF}${TEXT}`)] }));
    expect(byId(r, 10).status).toBe('UNKNOWN');
    expect(byId(r, 11).status).toBe('UNKNOWN');
    expect(byId(r, 12).status).toBe('PASS');
  });

  it('reports structured-data types and treats absence as informational PASS', () => {
    const withTypes = page(
      POST,
      `<script type="application/ld+json">{"@type":"Article"}</script>${TEXT}`,
    );
    const r = byId(runChecks(baseInput({ pages: [withTypes] })), 12);
    expect(r.status).toBe('PASS');
    expect(r.evidence.join(' ')).toContain('Article');
  });

  it('uses usable pages only (challenge/truncated pages do not count)', () => {
    const chal = page(POST, `${SELF}<script>gtag('config','G-ABC1234567')</script>${TEXT}`, {
      ok: false,
      status: 403,
      challenge: true,
    });
    const r = runChecks(baseInput({ effectiveProfile: 'publisher', pages: [chal] }));
    expect(byId(r, 10).status).toBe('UNKNOWN');
    expect(byId(r, 11).status).toBe('UNKNOWN');
    expect(byId(r, 6).status).toBe('UNKNOWN');
  });
});

describe('check 13 — HTTPS & HSTS', () => {
  it('is NOT_APPLICABLE for loopback local mode', () => {
    expect(byId(runChecks(baseInput({ localMode: true })), 13).status).toBe('NOT_APPLICABLE');
  });

  it('flags absent/invalid/short HSTS with WARN and mixed scripts with FAIL', () => {
    const base = healthyInput();
    expect(byId(runChecks({ ...base, home: { ...base.home, hsts: null } }), 13).status).toBe(
      'WARN',
    );
    expect(
      byId(runChecks({ ...base, home: { ...base.home, hsts: 'max-age=60' } }), 13).status,
    ).toBe('WARN');
    expect(byId(runChecks({ ...base, home: { ...base.home, hsts: 'max-age=0' } }), 13).status).toBe(
      'WARN',
    );
    expect(
      byId(runChecks({ ...base, home: { ...base.home, hsts: 'max-age=31536000; max-age=1' } }), 13)
        .status,
    ).toBe('WARN');
    const mixed = page(POST, `${SELF}${AD.replace('https:', 'http:')}${TEXT}`, {
      extracted: extractHtml(`${SELF}${AD.replace('https:', 'http:')}${TEXT}`, POST, {}),
    });
    expect(byId(runChecks({ ...base, pages: [mixed] }), 13).status).toBe('FAIL');
  });

  it('is UNKNOWN on challenge/non-200 homepage', () => {
    const base = healthyInput();
    expect(
      byId(
        runChecks({
          ...base,
          home: { ok: false, https: true, challenge: true, unknownReason: 'waf' },
        }),
        13,
      ).unknownReason,
    ).toBe('waf');
  });
});

describe('check 14 — redirect chains', () => {
  const base = healthyInput();

  it('is PASS on a clean local-mode chain without http/www probes', () => {
    const local = {
      ...base,
      localMode: true,
      home: {
        ...base.home,
        https: false,
        finalUrl: 'http://127.0.0.1:8080/',
        redirectChain: ['http://127.0.0.1:8080/'],
      },
      canonicalization: {
        inputHost: '127.0.0.1',
        canonicalHost: '127.0.0.1',
        http: 'not-run' as const,
        alternate: 'not-run' as const,
        localMode: true,
        evidence: [],
      },
      pages: [
        {
          ...(base.pages[0] as PageProbe),
          requested: 'http://127.0.0.1:8080/post',
          url: 'http://127.0.0.1:8080/post',
          finalUrl: 'http://127.0.0.1:8080/post',
          redirectChain: ['http://127.0.0.1:8080/post'],
        },
      ],
    };
    expect(byId(runChecks(local), 14).status).toBe('PASS');
  });

  it('FAILs downgrade and >limit chains; WARNs loops and >2 hops', () => {
    expect(
      byId(runChecks({ ...base, home: { ...base.home, redirectError: 'too-many-redirects' } }), 14)
        .status,
    ).toBe('FAIL');
    expect(
      byId(
        runChecks({
          ...base,
          home: {
            ...base.home,
            redirectChain: ['https://example.com/', 'http://example.com/', 'https://example.com/'],
          },
        }),
        14,
      ).status,
    ).toBe('FAIL');
    expect(
      byId(runChecks({ ...base, home: { ...base.home, redirectError: 'redirect-loop' } }), 14)
        .status,
    ).toBe('WARN');
    expect(
      byId(
        runChecks({
          ...base,
          home: {
            ...base.home,
            redirectChain: [
              'https://example.com/',
              'https://example.com/a',
              'https://example.com/b',
              'https://example.com/c',
            ],
          },
        }),
        14,
      ).status,
    ).toBe('WARN');
  });

  it('emits per-hop status chain evidence and flags temporary (302/307) or downgrade redirectHops', () => {
    const temp = byId(
      runChecks({
        ...base,
        home: {
          ...base.home,
          status: 200,
          redirectChain: [
            'https://example.com/',
            'https://www.example.com/',
            'https://www.example.com/home',
          ],
          redirectHops: [
            {
              url: 'https://example.com/',
              status: 301,
              location: 'https://www.example.com/',
              temporary: false,
            },
            {
              url: 'https://www.example.com/',
              status: 302,
              location: 'https://www.example.com/home',
              temporary: true,
            },
          ],
        },
      }),
      14,
    );
    expect(temp.status).toBe('WARN');
    expect(temp.evidence.join(' ')).toContain(
      'https://example.com/ (301) -> https://www.example.com/ (302 temporary) -> https://www.example.com/home (200)',
    );

    const downgrade = byId(
      runChecks({
        ...base,
        home: {
          ...base.home,
          status: 200,
          redirectChain: ['https://example.com/', 'http://example.com/'],
          redirectHops: [
            {
              url: 'https://example.com/',
              status: 301,
              location: 'http://example.com/',
              temporary: false,
              protocolDowngrade: true,
            },
          ],
        },
      }),
      14,
    );
    expect(downgrade.status).toBe('FAIL');
    expect(downgrade.evidence.join(' ')).toContain('https -> http downgrade');
  });
});

describe('check 15 — canonical integrity', () => {
  const base = healthyInput();

  it('PASSes self-referencing canonical; FAILs invalid/conflicting; WARNs repeated and missing', () => {
    expect(byId(runChecks(base), 15).status).toBe('PASS');
    expect(byId(runChecks({ ...base, pages: [page(POST, TEXT)] }), 15).status).toBe('WARN');
    expect(
      byId(
        runChecks({
          ...base,
          pages: [page(POST, `${SELF}<link rel="canonical" href="${POST}?x=1">${TEXT}`)],
        }),
        15,
      ).status,
    ).toBe('FAIL');
    expect(
      byId(runChecks({ ...base, pages: [page(POST, `<link rel="canonical">${TEXT}`)] }), 15).status,
    ).toBe('FAIL');
    expect(
      byId(runChecks({ ...base, pages: [page(POST, `${SELF}${SELF}${TEXT}`)] }), 15).status,
    ).toBe('WARN');
  });
});

describe('check 17 — sitemap health (patch 9: optional lastmod)', () => {
  const base = healthyInput();

  it('PASSes a complete sitemap whose entries omit lastmod (age is not required)', () => {
    const xml = `<urlset><url><loc>${POST}</loc></url></urlset>`;
    const parsed = parseSitemap(xml, 'example.com');
    const r = byId(
      runChecks({
        ...base,
        sitemap: {
          found: true,
          reachable: true,
          url: 'https://example.com/sitemap.xml',
          source: 'default',
          kind: parsed.kind,
          validXml: parsed.validXml,
          entries: parsed.urls,
          invalidUrls: parsed.invalidUrls,
        },
      }),
      17,
    );
    expect(r.status).toBe('PASS');
    expect(r.evidence.join(' ')).toContain('lastmod is optional and informational');
  });

  it('does not WARN on an old lastmod alone', () => {
    const xml = `<urlset><url><loc>${POST}</loc><lastmod>2020-01-01</lastmod></url></urlset>`;
    const parsed = parseSitemap(xml, 'example.com');
    const r = byId(
      runChecks({
        ...base,
        sitemap: {
          found: true,
          reachable: true,
          url: 'https://example.com/sitemap.xml',
          source: 'default',
          kind: parsed.kind,
          validXml: parsed.validXml,
          entries: parsed.urls,
          invalidUrls: parsed.invalidUrls,
        },
      }),
      17,
    );
    expect(r.status).toBe('PASS');
    expect(r.evidence.join(' ')).toMatch(/lastmod is optional/i);
  });

  it('still WARNs malformed or future lastmod, invalid XML FAILs, empty lists WARN', () => {
    const scan = (xml: string) => {
      const parsed = parseSitemap(xml, 'example.com');
      return byId(
        runChecks({
          ...base,
          sitemap: {
            found: true,
            reachable: true,
            url: 'https://example.com/sitemap.xml',
            source: 'default',
            kind: parsed.kind,
            validXml: parsed.validXml,
            entries: parsed.urls,
            invalidUrls: parsed.invalidUrls,
          },
        }),
        17,
      );
    };
    expect(
      scan(`<urlset><url><loc>${POST}</loc><lastmod>2027-01-01</lastmod></url></urlset>`).status,
    ).toBe('WARN');
    expect(
      scan(`<urlset><url><loc>${POST}</loc><lastmod>2026-02-31</lastmod></url></urlset>`).status,
    ).toBe('WARN');
    expect(scan('<urlset><url></urlset>').status).toBe('FAIL');
    expect(scan('<urlset/>').status).toBe('WARN');
  });

  it('FAILs a sitemap member returning 404/410 or noindex; UNKNOWN for challenge/budget', () => {
    expect(
      byId(
        runChecks({
          ...base,
          pages: [page(POST, '', { status: 404, ok: true, extracted: undefined })],
        }),
        17,
      ).status,
    ).toBe('FAIL');
    expect(
      byId(
        runChecks({
          ...base,
          pages: [page(POST, `<meta name="robots" content="noindex">${TEXT}`)],
        }),
        17,
      ).status,
    ).toBe('FAIL');
    expect(
      byId(runChecks({ ...base, sitemap: { ...base.sitemap, challenge: true } }), 17).unknownReason,
    ).toBe('waf');
    expect(
      byId(runChecks({ ...base, sitemap: { ...base.sitemap, skipped: 'budget' } }), 17)
        .unknownReason,
    ).toBe('budget');
  });
});

describe('check 18 — server TTFB thresholds and advisory payload (patches 5-6)', () => {
  const base = healthyInput();

  const withTiming = (timing?: PageProbe['timing'], extra: Partial<PageProbe> = {}) =>
    byId(
      runChecks({
        ...base,
        pages: [{ ...(base.pages[0] as PageProbe), timing, ttfbMs: undefined, ...extra }],
      }),
      18,
    );

  it('thresholds strictly on serverTtfbMs (800 WARN, 1800 FAIL boundaries)', () => {
    expect(withTiming({ serverTtfbMs: 800, totalTtfbMs: 2000 }).status).toBe('PASS');
    expect(withTiming({ serverTtfbMs: 801, totalTtfbMs: 2000 }).status).toBe('WARN');
    expect(withTiming({ serverTtfbMs: 1800, totalTtfbMs: 2000 }).status).toBe('WARN');
    expect(withTiming({ serverTtfbMs: 1801, totalTtfbMs: 2000 }).status).toBe('FAIL');
  });

  it('reports total TTFB and handshake breakdown as post-TLS wait without overclaiming server CPU', () => {
    const r = withTiming({ dnsMs: 5, tcpMs: 10, tlsMs: 15, serverTtfbMs: 850, totalTtfbMs: 880 });
    expect(r.status).toBe('WARN');
    const joined = r.evidence.join(' ');
    expect(joined).toContain('Post-TLS TTFB / response wait (after handshake) max: 850 ms');
    expect(joined).toContain('WARN above 800 ms post-TLS TTFB, FAIL above 1,800 ms');
    expect(joined).toContain('not isolated server CPU time');
    expect(joined).toContain('880 ms');
    expect(joined).toMatch(/DNS 5 ms, TCP 10 ms, TLS 15 ms/);
  });

  it('demotes decoded HTML bytes to advisory (large fast page PASSes; small slow page still WARNs)', () => {
    const large = withTiming({ serverTtfbMs: 50, totalTtfbMs: 70 }, { htmlBytes: 5 * 1024 * 1024 });
    expect(large.status).toBe('PASS');
    expect(large.evidence.join(' ')).toMatch(/advisory only/i);
    const smallSlow = withTiming({ serverTtfbMs: 950, totalTtfbMs: 980 }, { htmlBytes: 100 });
    expect(smallSlow.status).toBe('WARN');
  });

  it('falls back to ttfbMs when staged fields are absent; UNKNOWN when no timing exists', () => {
    expect(withTiming(undefined, { ttfbMs: 1900 }).status).toBe('FAIL');
    expect(withTiming(undefined, { ttfbMs: 200 }).status).toBe('PASS');
    const unknown = withTiming(undefined, { ttfbMs: undefined, htmlBytes: 1000 });
    expect(unknown.status).toBe('UNKNOWN');
    expect(unknown.unknownReason).toBe('not_observed');
  });
});

describe('checks 19/20 — consent signals and content metadata', () => {
  const base = healthyInput();

  it('19: PASSes recognized ad+CMP pair, WARNs unpaired ad, FAILs insecure reference', () => {
    expect(byId(runChecks(base), 19).status).toBe('PASS');
    const unpaired = page(POST, `${SELF}${AD}${TEXT}`);
    expect(byId(runChecks({ ...base, pages: [unpaired] }), 19).status).toBe('WARN');
    const insecure = page(POST, `${SELF}${AD.replace('https:', 'http:')}${TEXT}`);
    expect(byId(runChecks({ ...base, pages: [insecure] }), 19).status).toBe('FAIL');
  });

  it('20: requires complete content metadata; ignores homepage-only evidence', () => {
    expect(byId(runChecks(base), 20).status).toBe('PASS');
    const homeOnly = page(POST, `${SELF}${GRAPH}${JSON_LD}${TEXT}`, {
      requested: 'https://example.com/',
      finalUrl: 'https://example.com/',
    });
    expect(byId(runChecks({ ...base, pages: [homeOnly] }), 20).status).toBe('UNKNOWN');
    const broken = page(POST, `${SELF}${GRAPH}${JSON_LD.replace('{', '{,')}${TEXT}`);
    expect(byId(runChecks({ ...base, pages: [broken] }), 20).status).toBe('FAIL');
    const missingOg = page(
      POST,
      `${SELF}${GRAPH.replace('https://example.com/img.jpg', 'missing')}${JSON_LD}${TEXT}`,
    );
    expect(byId(runChecks({ ...base, pages: [missingOg] }), 20).status).toBe('WARN');

    const brokenCheck = byId(runChecks({ ...base, pages: [broken] }), 20);
    expect(brokenCheck.evidence.join(' ')).toContain('block #1: invalid JSON syntax');

    const missingType = page(
      POST,
      `${SELF}${GRAPH}<script type="application/ld+json">{"@context":"https://schema.org","name":"NoType"}</script>${TEXT}`,
    );
    const missingTypeCheck = byId(runChecks({ ...base, pages: [missingType] }), 20);
    expect(missingTypeCheck.status).toBe('WARN');
    expect(missingTypeCheck.evidence.join(' ')).toContain('block #1: missing @type');

    const badHreflang = page(
      POST,
      `${SELF}${GRAPH}${JSON_LD}<link rel="alternate" hreflang="en_US" href="/post">${TEXT}`,
    );
    const hreflangCheck = byId(runChecks({ ...base, pages: [badHreflang] }), 20);
    expect(hreflangCheck.status).toBe('WARN');
    expect(hreflangCheck.evidence.join(' ')).toContain('invalid hreflang code(s): en_US');
    expect(hreflangCheck.evidence.join(' ')).toContain('1 relative or invalid hreflang href(s)');
  });

  it('20: a page-target site treats the target path as a content page', () => {
    const target = page('https://blog.example.com/posts/hello', `${GRAPH}${JSON_LD}${TEXT}`, {
      requested: 'https://blog.example.com/posts/hello',
      finalUrl: 'https://blog.example.com/posts/hello',
      extracted: extractHtml(
        `${GRAPH}${JSON_LD}${TEXT}`,
        'https://blog.example.com/posts/hello',
        {},
      ),
    });
    const r = byId(
      runChecks({
        ...base,
        domain: 'blog.example.com',
        pageTarget: true,
        home: {
          ok: true,
          status: 200,
          finalUrl: 'https://blog.example.com/posts/hello',
          redirectChain: ['https://blog.example.com/posts/hello'],
          https: true,
          hsts: 'max-age=31536000',
        },
        pages: [target],
      }),
      20,
    );
    expect(r.status).toBe('PASS');
  });
});

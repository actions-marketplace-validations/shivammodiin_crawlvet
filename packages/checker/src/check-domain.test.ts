import { CHECK_COUNT, CHECK_IDS } from '@crawlvet/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkDomain, checkTarget } from './check-domain.ts';
import { FIXTURE_HOSTS, type FixtureServer, startFixtureServer } from './fixtures/server.ts';
import { type CheckReport, MAX_REQUESTS_PER_RUN } from './report.ts';

let fixture: FixtureServer;
const NOW = () => Date.parse('2026-12-01T00:00:00Z');

beforeAll(async () => {
  fixture = await startFixtureServer();
});
afterAll(async () => {
  await fixture.close();
});

function deps(maxRequests?: number) {
  return {
    resolver: fixture.resolver,
    transport: fixture.transport,
    sleep: async () => {},
    ...(maxRequests === undefined ? {} : { maxRequests }),
  };
}

function byId(report: CheckReport, id: number) {
  const result = report.results.find((r) => r.id === id);
  if (!result) throw new Error(`no check ${id}`);
  return result;
}

describe('checkTarget — healthy publisher fixture (exact report shape)', () => {
  it('produces a complete 20-check report matching the v3 contract', async () => {
    const report = await checkTarget(FIXTURE_HOSTS.content, {
      now: NOW,
      fetcherDeps: deps(),
    });

    expect(Object.keys(report).sort()).toEqual(
      [
        'adsTxt',
        'checkedAt',
        'checkerVersion',
        'canonicalization',
        'checkSetVersion',
        'coverage',
        'domain',
        'effectiveProfile',
        'llmsTxt',
        'maxRequests',
        'observationMode',
        'pages',
        'profile',
        'requestsUsed',
        'results',
        'robots',
        'rulesVersion',
        'schemaVersion',
        'summary',
        'target',
        'targetPath',
        'timing',
        'userAgent',
      ].sort(),
    );
    expect(report.schemaVersion).toBe('3');
    expect(report.checkSetVersion).toBe('v3');
    expect(report.rulesVersion).toBe('3');
    expect(report.checkerVersion).toBe('3.0.0');
    expect(report.checkedAt).toBe('2026-12-01T00:00:00.000Z');
    expect(report.target).toBe('https://fixture.example.com/');
    expect(report.domain).toBe('fixture.example.com');
    expect(report.targetPath).toBe('/');
    expect(report.profile).toBe('auto');
    expect(report.effectiveProfile).toBe('publisher');
    expect(report.observationMode).toBe('public');
    expect(report.userAgent).toBe('CrawlVet-check/1.0');
    expect(report.maxRequests).toBe(MAX_REQUESTS_PER_RUN);
    expect(report.requestsUsed).toBeLessThanOrEqual(10);
    expect(report.requestsUsed).toBeGreaterThanOrEqual(6);
    expect(report.coverage).toBe('complete');
    expect(report.timing?.serverTtfbMs).toBe(60);
    expect(report.timing?.totalTtfbMs).toBe(90);

    expect(report.results).toHaveLength(CHECK_COUNT);
    expect(report.results.map((r) => r.id)).toEqual(CHECK_IDS);
    for (const result of report.results) {
      expect(typeof result.key).toBe('string');
      expect(result.key.length).toBeGreaterThan(0);
      expect(result.evidence.length).toBeGreaterThan(0);
    }
    expect(report.summary).toEqual({
      total: 20,
      observed: 20,
      pass: 20,
      warn: 0,
      fail: 0,
      unknown: 0,
      notApplicable: 0,
      attention: 0,
    });
    for (const result of report.results) {
      expect(result.status, `${result.id} ${result.title}`).toBe('PASS');
    }

    // Pages: primary home + two sampled content pages, with timing and bytes.
    expect(report.pages.length).toBe(3);
    expect(report.pages[0]?.requested).toBe('https://fixture.example.com/');
    expect(report.pages[0]?.publisherIdsLast4).toEqual(['…3714']);
    expect(report.pages[0]?.adsenseScript).toBe(true);
    expect(report.pages[0]?.bytes).toBeGreaterThan(0);
    expect(report.pages[0]?.timing?.serverTtfbMs).toBe(60);
    expect(report.pages.map((p) => p.requested)).toContain('https://fixture.example.com/ok');

    // Robots: parsed state with the 10-bot matrix.
    expect(report.robots.fetched).toBe(true);
    expect(report.robots.state).toBe('parsed');
    expect(report.robots.ourFetchAllowedHome).toBe(true);
    expect(report.robots.googlebotAllowedHome).toBe(true);
    expect(report.robots.sitemaps).toContain('https://fixture.example.com/sitemap.xml');
    expect(report.robots.bots).toHaveLength(10);
    expect(report.robots.bots?.map((b) => b.bot)).toEqual([
      'Googlebot',
      'AdsBot-Google',
      'Mediapartners-Google',
      'OAI-SearchBot',
      'ChatGPT-User',
      'PerplexityBot',
      'Google-Extended',
      'GPTBot',
      'ClaudeBot',
      'CCBot',
    ]);
    expect(report.robots.bots?.every((b) => b.allowedHome === true)).toBe(true);
    expect(report.robots.traces).toHaveLength(10);
    expect(report.robots.traces?.find((t) => t.bot === 'Googlebot')?.reason).toBe('matched_rule');
    expect(report.robots.traces?.find((t) => t.bot === 'AdsBot-Google')?.reason).toBe(
      'special_bot_ignores_wildcard',
    );

    // ads.txt and llms.txt.
    expect(report.adsTxt).toMatchObject({
      fetched: true,
      present: true,
      status: 200,
      recordCount: 1,
      issueCount: 0,
    });
    expect(report.llmsTxt.checked).toBe(true);
    expect(report.llmsTxt.status).toBe('404');
    expect(report.llmsTxt.linkedFromHome).toBe(false);

    // Canonicalization probes both redirected to the canonical host.
    expect(report.canonicalization).toEqual({
      inputHost: 'fixture.example.com',
      canonicalHost: 'fixture.example.com',
      http: 'redirect-to-canonical',
      alternate: 'redirect-to-canonical',
    });
  });

  it('alias checkDomain is the same function', () => {
    expect(checkDomain).toBe(checkTarget);
  });
});

describe('checkTarget — non-monetized site and profile gating', () => {
  it('auto profile detects saas and returns NOT_APPLICABLE for 8/9/16 when no ads.txt', async () => {
    const report = await checkTarget(FIXTURE_HOSTS.saas, { now: NOW, fetcherDeps: deps() });
    expect(report.effectiveProfile).toBe('saas');
    expect(byId(report, 8).status).toBe('NOT_APPLICABLE');
    expect(byId(report, 9).status).toBe('NOT_APPLICABLE');
    expect(byId(report, 16).status).toBe('NOT_APPLICABLE');
    expect(byId(report, 10).status).toBe('UNKNOWN');
    expect(byId(report, 10).unknownReason).toBe('js');
    expect(report.adsTxt.present).toBe(false);
    expect(report.adsTxt.status).toBe(404);
  });

  it('publisher profile activates Check 8 even without ad scripts', async () => {
    const report = await checkTarget(FIXTURE_HOSTS.saas, {
      now: NOW,
      profile: 'publisher',
      fetcherDeps: deps(),
    });
    expect(report.effectiveProfile).toBe('publisher');
    expect(byId(report, 8).status).toBe('WARN');
  });

  it('docs profile is kept and still evaluates robots + /llms.txt', async () => {
    const report = await checkTarget(FIXTURE_HOSTS.llms, {
      now: NOW,
      profile: 'docs',
      fetcherDeps: deps(),
    });
    expect(report.profile).toBe('docs');
    expect(report.effectiveProfile).toBe('docs');
    expect(byId(report, 3).status).toBe('PASS');
    expect(report.llmsTxt.status).toBe('valid_markdown');
    expect(byId(report, 8).status).toBe('NOT_APPLICABLE');
  });
});

describe('checkTarget — challenges, paywalls and never-WARN guarantees', () => {
  it('Cloudflare 403 homepage is UNKNOWN waf, coverage blocked, no whitelistCandidate', async () => {
    const report = await checkTarget(FIXTURE_HOSTS.challenge, { now: NOW, fetcherDeps: deps() });
    const c1 = byId(report, 1);
    expect(c1.status).toBe('UNKNOWN');
    expect(c1.unknownReason).toBe('waf');
    expect(c1.whitelistCandidate).toBeUndefined();
    expect(c1.evidence.join(' ')).toContain('cloudflare');
    expect(report.coverage).toBe('blocked');
    expect(report.results.some((r) => r.status === 'FAIL')).toBe(false);
    expect(report.results.some((r) => r.status === 'WARN' && r.whitelistCandidate === true)).toBe(
      false,
    );
    expect(byId(report, 5).status).toBe('UNKNOWN');
    expect(byId(report, 5).unknownReason).toBe('waf');
    expect(report.pages[0]?.challenge).toBe(true);
    expect(report.pages[0]?.challengeVendor).toBe('cloudflare');
  });

  it('CloudFront HTTP 202 edge challenge is UNKNOWN waf, never WARN', async () => {
    const report = await checkTarget(FIXTURE_HOSTS.cloudfront202, {
      now: NOW,
      fetcherDeps: deps(),
    });
    const c1 = byId(report, 1);
    expect(c1.status).toBe('UNKNOWN');
    expect(c1.unknownReason).toBe('waf');
    expect(c1.evidence.join(' ')).toContain('cloudfront');
    expect(report.coverage).toBe('blocked');
    expect(report.pages[0]?.challengeVendor).toBe('cloudfront');
  });

  it('HTTP 402 paywall is UNKNOWN paywall, never WARN/FAIL', async () => {
    const report = await checkTarget(FIXTURE_HOSTS.paywall, { now: NOW, fetcherDeps: deps() });
    const c1 = byId(report, 1);
    expect(c1.status).toBe('UNKNOWN');
    expect(c1.unknownReason).toBe('paywall');
    expect(c1.whitelistCandidate).toBeUndefined();
    expect(report.coverage).toBe('blocked');
    expect(report.pages[0]?.paywall).toBe(true);
    expect(report.results.some((r) => r.status === 'FAIL')).toBe(false);
  });
});

describe('checkTarget — latency uses staged server TTFB only (patches 5-6)', () => {
  it('slow server TTFB (950 ms) is WARN and reports total TTFB context', async () => {
    const report = await checkTarget(FIXTURE_HOSTS.slow, { now: NOW, fetcherDeps: deps() });
    const c18 = byId(report, 18);
    expect(c18.status).toBe('WARN');
    expect(c18.evidence.join(' ')).toContain('950 ms');
    expect(c18.evidence.join(' ')).toContain('1010 ms');
    expect(c18.evidence.join(' ')).toMatch(/advisory only/i);
    expect(report.timing?.serverTtfbMs).toBe(950);
    expect(report.timing?.totalTtfbMs).toBe(1010);
  });

  it('very slow server TTFB (1900 ms) is FAIL', async () => {
    const report = await checkTarget(FIXTURE_HOSTS.veryslow, { now: NOW, fetcherDeps: deps() });
    expect(byId(report, 18).status).toBe('FAIL');
  });

  it('a large but fast page is PASS (HTML bytes are advisory only)', async () => {
    const report = await checkTarget(FIXTURE_HOSTS.bigpage, { now: NOW, fetcherDeps: deps() });
    const c18 = byId(report, 18);
    expect(c18.status).toBe('PASS');
    expect(c18.evidence.join(' ')).toMatch(/advisory only/i);
    expect(report.pages[0]?.bytes).toBeGreaterThan(500_000);
    expect(report.pages[0]?.timing?.serverTtfbMs).toBe(60);
  });
});

describe('checkTarget — robots.txt states (patch 8) and bot matrix', () => {
  it('404 robots.txt is allow-all PASS with explanatory evidence', async () => {
    const report = await checkTarget(FIXTURE_HOSTS.robots404, { now: NOW, fetcherDeps: deps() });
    expect(report.robots.state).toBe('allow_all_404');
    const c3 = byId(report, 3);
    expect(c3.status).toBe('PASS');
    expect(c3.evidence.join(' ')).toMatch(/allow-all/i);
    expect(report.robots.googlebotAllowedHome).toBe(true);
    expect(report.robots.bots?.every((b) => b.allowedHome === true)).toBe(true);
  });

  it('empty 200 robots.txt is allow-all PASS', async () => {
    const report = await checkTarget(FIXTURE_HOSTS.robotsempty, { now: NOW, fetcherDeps: deps() });
    expect(report.robots.state).toBe('empty_200');
    expect(byId(report, 3).status).toBe('PASS');
    expect(byId(report, 3).evidence.join(' ')).toMatch(/allow-all/i);
  });

  it('WAF-blocked robots.txt is UNKNOWN waf (never WARN), bots unknown (null)', async () => {
    const report = await checkTarget(FIXTURE_HOSTS.robotswaf, { now: NOW, fetcherDeps: deps() });
    expect(report.robots.state).toBe('waf');
    const c3 = byId(report, 3);
    expect(c3.status).toBe('UNKNOWN');
    expect(c3.unknownReason).toBe('waf');
    expect(c3.whitelistCandidate).toBeUndefined();
    expect(report.robots.bots?.every((b) => b.allowedHome === null)).toBe(true);
    expect(report.robots.googlebotAllowedHome).toBeUndefined();
  });

  it('malformed 200 robots.txt is WARN', async () => {
    const report = await checkTarget(FIXTURE_HOSTS.robotsmalformed, {
      now: NOW,
      fetcherDeps: deps(),
    });
    expect(report.robots.state).toBe('malformed');
    expect(byId(report, 3).status).toBe('WARN');
  });

  it('actual search/ad-bot disallow is WARN whitelistCandidate and appears in the bot matrix', async () => {
    const report = await checkTarget(FIXTURE_HOSTS.robotsdisallow, {
      now: NOW,
      fetcherDeps: deps(),
    });
    const c3 = byId(report, 3);
    expect(c3.status).toBe('WARN');
    expect(c3.whitelistCandidate).toBe(true);
    expect(c3.evidence.join(' ')).toContain('Googlebot disallowed for /page');
    expect(c3.evidence.join(' ')).toContain('AdsBot-Google disallowed for /page');
    const matrix = new Map(report.robots.bots?.map((b) => [b.bot, b]));
    expect(matrix.get('Googlebot')?.allowedHome).toBe(true);
    expect(matrix.get('Googlebot')?.allowedPaths?.['/page']).toBe(false);
    expect(matrix.get('AdsBot-Google')?.allowedPaths?.['/page']).toBe(false);
    expect(matrix.get('GPTBot')?.allowedPaths?.['/page']).toBe(true);
    expect(matrix.get('OAI-SearchBot')?.group).toBe('ai_search');
  });
});

describe('checkTarget — sitemap optional lastmod (patch 9)', () => {
  it('PASSes Check 17 when entries omit lastmod and the sampled page matches', async () => {
    const report = await checkTarget(FIXTURE_HOSTS.nolastmod, { now: NOW, fetcherDeps: deps() });
    const c17 = byId(report, 17);
    expect(c17.status).toBe('PASS');
    expect(c17.evidence.join(' ')).toMatch(/lastmod is optional/i);
    expect(report.pages.some((p) => p.requested === 'https://nolastmod.example.com/post-1')).toBe(
      true,
    );
  });
});

describe('checkTarget — /llms.txt optional probe (patch 11)', () => {
  it('valid markdown: title, linkCount and linkedFromHome', async () => {
    const report = await checkTarget(FIXTURE_HOSTS.llms, { now: NOW, fetcherDeps: deps() });
    expect(report.llmsTxt).toMatchObject({
      checked: true,
      status: 'valid_markdown',
      httpStatus: 200,
      url: 'https://llms.example.com/llms.txt',
      title: 'Example Guide',
      linkCount: 2,
      linkedFromHome: true,
    });
    expect(report.llmsTxt.bytes).toBeGreaterThan(0);
  });

  it('soft 404 HTML is classified soft_404_html', async () => {
    const report = await checkTarget(FIXTURE_HOSTS.softllms, { now: NOW, fetcherDeps: deps() });
    expect(report.llmsTxt.status).toBe('soft_404_html');
    expect(report.llmsTxt.httpStatus).toBe(200);
    expect(report.llmsTxt.linkedFromHome).toBe(true);
  });

  it('WAF-blocked llms.txt is classified waf', async () => {
    const report = await checkTarget(FIXTURE_HOSTS.llmswaf, { now: NOW, fetcherDeps: deps() });
    expect(report.llmsTxt.status).toBe('waf');
    expect(report.llmsTxt.checked).toBe(true);
  });

  it('is skipped_budget when no request budget remains after core checks (patch 12)', async () => {
    const report = await checkTarget(FIXTURE_HOSTS.content, {
      now: NOW,
      fetcherDeps: deps(4),
    });
    expect(report.requestsUsed).toBe(4);
    expect(report.llmsTxt.checked).toBe(false);
    expect(report.llmsTxt.status).toBe('skipped_budget');
  });
});

describe('checkTarget — specific page URL and budget reservation (patches 12-13)', () => {
  it('fetches the exact target page first and derives site-level files from the origin', async () => {
    const before = fixture.requests.length;
    const target = 'https://pagetarget.example.com/blog/my-post';
    const report = await checkTarget(target, { now: NOW, fetcherDeps: deps() });
    const requests = fixture.requests
      .slice(before)
      .filter((r) => r.host === 'pagetarget.example.com')
      .map((r) => r.path);

    expect(requests.slice(0, 4)).toEqual([
      '/robots.txt',
      '/blog/my-post',
      '/ads.txt',
      '/sitemap.xml',
    ]);
    expect(report.target).toBe(target);
    expect(report.domain).toBe('pagetarget.example.com');
    expect(report.targetPath).toBe('/blog/my-post');
    expect(report.pages[0]?.requested).toBe(target);
    expect(report.pages[0]?.finalUrl).toBe(target);
    expect(report.requestsUsed).toBeLessThanOrEqual(10);
    expect(byId(report, 1).status).toBe('PASS');
    expect(byId(report, 7).status).toBe('PASS');
    expect(byId(report, 20).status).toBe('PASS');
    expect(report.llmsTxt.status).toBe('valid_markdown');
    expect(report.llmsTxt.title).toBe('Page Target');
    expect(report.llmsTxt.linkCount).toBe(1);
    expect(report.llmsTxt.linkedFromHome).toBe(false);
    expect(report.adsTxt.status).toBe(404);
    expect(report.robots.fetched).toBe(true);
  });

  it('reserves content-page slots before canonicalization probes (no empty sampling)', async () => {
    const report = await checkTarget(FIXTURE_HOSTS.content, {
      now: NOW,
      fetcherDeps: deps(7),
    });
    expect(report.requestsUsed).toBe(7);
    // Both content pages were still sampled despite the tight budget.
    expect(report.pages.map((p) => p.requested)).toEqual([
      'https://fixture.example.com/',
      'https://fixture.example.com/ok',
      'https://fixture.example.com/article',
    ]);
    // The sibling canonicalization probe was the one cut, marked UNKNOWN budget.
    const c2 = byId(report, 2);
    expect(c2.status).toBe('UNKNOWN');
    expect(c2.unknownReason).toBe('budget');
    expect(report.llmsTxt.status).toBe('skipped_budget');
  });

  it('keeps page-target mode within budget when budget is tiny: target page still primary', async () => {
    const target = 'https://pagetarget.example.com/blog/my-post';
    const report = await checkTarget(target, { now: NOW, fetcherDeps: deps(4) });
    expect(report.requestsUsed).toBe(4);
    expect(report.pages.some((p) => p.requested === target)).toBe(true);
    expect(byId(report, 1).status).toBe('PASS');
    expect(report.llmsTxt.status).toBe('skipped_budget');
    expect([byId(report, 2).status, byId(report, 14).status]).toContain('UNKNOWN');
  });
});

describe('checkTarget — canonicalization and www behaviour', () => {
  it('split-host fixture (http and www serve 200) is check 2 WARN, never FAIL', async () => {
    const report = await checkTarget(FIXTURE_HOSTS.splitHost, { now: NOW, fetcherDeps: deps() });
    expect(byId(report, 2).status).toBe('WARN');
    expect(report.results.some((r) => r.status === 'FAIL')).toBe(false);
    expect(report.canonicalization.http).toBe('200-no-redirect');
    expect(report.canonicalization.alternate).toBe('200-no-redirect');
  });

  it('www redirects to the www canonical host and passes both probes', async () => {
    const report = await checkTarget(FIXTURE_HOSTS.wwwcanon, { now: NOW, fetcherDeps: deps() });
    expect(report.canonicalization.canonicalHost).toBe('www.wwwcanon.example.com');
    expect(byId(report, 2).status).toBe('PASS');
    expect(report.requestsUsed).toBeLessThanOrEqual(10);
  });
});

describe('checkTarget — user agent contact handling', () => {
  it('appends a valid public contact URL and rejects invalid ones', async () => {
    const withContact = await checkTarget(FIXTURE_HOSTS.saas, {
      now: NOW,
      fetcherDeps: deps(),
      contactUrl: 'https://crawlvet.example/bot',
    });
    expect(withContact.userAgent).toBe('CrawlVet-check/1.0 (+https://crawlvet.example/bot)');
    const invalid = await checkTarget(FIXTURE_HOSTS.saas, {
      now: NOW,
      fetcherDeps: deps(),
      contactUrl: 'mailto:person@example.com',
    });
    expect(invalid.userAgent).toBe('CrawlVet-check/1.0');
    expect(invalid.userAgent).not.toContain('@');
  });
});

describe('checkTarget — invalid target and SSRF rejection', () => {
  it('returns an unreachable report for an unparseable target', async () => {
    const report = await checkTarget('ftp://example.com/', { now: NOW, fetcherDeps: deps() });
    expect(report.coverage).toBe('unreachable');
    expect(report.results).toHaveLength(CHECK_COUNT);
    expect(byId(report, 1).status).toBe('UNKNOWN');
    expect(byId(report, 1).unknownReason).toBe('parse');
    expect(report.llmsTxt.status).toBe('not_checked');
    expect(report.requestsUsed).toBe(0);
  });

  it('strict mode rejects localhost and metadata targets end-to-end with no requests made', async () => {
    for (const target of ['http://127.0.0.1/', 'http://localhost/', 'http://169.254.169.254/']) {
      const report = await checkTarget(target, { now: NOW, fetcherDeps: deps() });
      expect(report.requestsUsed, target).toBe(0);
      expect(byId(report, 1).status, target).toBe('UNKNOWN');
      expect(byId(report, 1).unknownReason, target).toBe('ssrf');
      expect(report.coverage, target).toBe('unreachable');
    }
  });

  it('requestsUsed is the real fetcher count and never exceeds 10 with maxPages 5', async () => {
    const report = await checkTarget(FIXTURE_HOSTS.content, {
      now: NOW,
      maxPages: 5,
      fetcherDeps: deps(),
    });
    expect(report.requestsUsed).toBeLessThanOrEqual(10);
    expect(report.requestsUsed).toBeGreaterThanOrEqual(6);
  });
});

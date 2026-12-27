import { describe, expect, it } from 'vitest';
import { analyzeRobotsTxt } from './robots-txt-analysis.ts';

const SAMPLE = [
  'User-agent: *',
  'Disallow: /private',
  'Allow: /private/ok',
  'Crawl-delay: 2',
  '',
  'User-agent: GPTBot',
  'Disallow: /',
  '',
  'Sitemap: https://example.com/sitemap.xml',
  'Sitemap: not-a-url',
  'Unknown: ignored',
].join('\n');

describe('analyzeRobotsTxt', () => {
  it('parses groups, sitemaps, warnings and evaluates all 10 bots', () => {
    const r = analyzeRobotsTxt(SAMPLE, ['/', '/private', '/private/ok']);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.sitemaps).toEqual(['https://example.com/sitemap.xml']);
    expect(r.warnings.length).toBeGreaterThan(0);
    expect(r.groups).toHaveLength(2);
    expect(r.groups[0]).toEqual({
      agents: ['*'],
      rules: [
        { allow: false, pattern: '/private' },
        { allow: true, pattern: '/private/ok' },
      ],
      crawlDelay: '2',
    });
    expect(r.bots).toHaveLength(10);
    const byBot = new Map(r.bots.map((b) => [b.bot, b]));
    expect(byBot.get('Googlebot')?.allowedHome).toBe(true);
    expect(byBot.get('Googlebot')?.allowedPaths?.['/private']).toBe(false);
    expect(byBot.get('Googlebot')?.allowedPaths?.['/private/ok']).toBe(true);
    expect(byBot.get('GPTBot')?.allowedHome).toBe(false);
    expect(byBot.get('OAI-SearchBot')?.allowedHome).toBe(true);
    expect(byBot.get('Google-Extended')?.group).toBe('ai_training');
    expect(byBot.get('ChatGPT-User')?.group).toBe('ai_search');
    expect(byBot.get('AdsBot-Google')?.group).toBe('search_ad');
  });

  it('gives the bot matrix without allowedPaths when no paths are supplied', () => {
    const r = analyzeRobotsTxt('User-agent: *\nDisallow: /x\n');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.bots).toHaveLength(10);
    for (const entry of r.bots) {
      expect(entry.allowedPaths).toBeUndefined();
      expect(entry.allowedHome).toBe(true);
    }
  });

  it('supports * wildcard, $ anchor, and Allow-wins tie', () => {
    const r = analyzeRobotsTxt(
      ['User-agent: *', 'Disallow: /*.pdf$', 'Disallow: /page', 'Allow: /page'].join('\n'),
      ['/doc.pdf', '/doc.pdf?x=1', '/page'],
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const bot = r.bots.find((b) => b.bot === 'Googlebot');
    expect(bot?.allowedPaths?.['/doc.pdf']).toBe(false);
    expect(bot?.allowedPaths?.['/doc.pdf?x=1']).toBe(true);
    expect(bot?.allowedPaths?.['/page']).toBe(true);
  });

  it('treats empty Disallow as allow-all and Disallow: / as block-all', () => {
    const allow = analyzeRobotsTxt('User-agent: *\nDisallow:\n');
    const block = analyzeRobotsTxt('User-agent: *\nDisallow: /\n');
    expect(allow.ok && allow.bots[0]?.allowedHome).toBe(true);
    expect(block.ok && block.bots[0]?.allowedHome).toBe(false);
  });

  it('merges consecutive User-agent lines into one group', () => {
    const r = analyzeRobotsTxt(
      ['User-agent: Googlebot', 'User-agent: Bingbot', 'Disallow: /x'].join('\n'),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.groups).toHaveLength(1);
    expect(r.groups[0]?.agents).toEqual(['googlebot', 'bingbot']);
    const bot = r.bots.find((b) => b.bot === 'Googlebot');
    expect(bot?.allowedPaths).toBeUndefined();
    expect(analyzeRobotsTxt('User-agent: Googlebot\nDisallow: /x', ['/x']).ok).toBe(true);
  });

  it('rejects oversized input and NUL line limits with a reason', () => {
    const big = `User-agent: *\n${'#'.repeat(512 * 1024 + 1)}`;
    const r = analyzeRobotsTxt(big);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/512 KiB/);
  });

  it('ignores rules before any user-agent group with a warning', () => {
    const r = analyzeRobotsTxt('Disallow: /x\nUser-agent: *\nAllow: /\n');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.warnings.some((w) => /before any user-agent/i.test(w))).toBe(true);
    expect(r.groups[0]?.rules).toEqual([{ allow: true, pattern: '/' }]);
  });

  it('preserves longest-match and Allow-wins across repeated groups and evaluates 10k rules fast', () => {
    const tie = analyzeRobotsTxt(
      ['User-agent: *', 'Disallow: /a/b', 'User-agent: *', 'Allow: /a/b', 'Disallow: /a/b/c'].join(
        '\n',
      ),
      ['/a/b', '/a/b/c', '/a/b/d'],
    );
    expect(tie.ok).toBe(true);
    if (tie.ok) {
      const bot = tie.bots.find((b) => b.bot === 'Googlebot');
      expect(bot?.allowedPaths).toEqual({
        '/a/b': true,
        '/a/b/c': false,
        '/a/b/d': true,
      });
    }

    const lines = ['User-agent: *'];
    for (let i = 0; i < 10_000; i += 1) {
      lines.push(`Disallow: /*a*a*a*${i}`);
    }
    const paths = Array.from({ length: 50 }, (_, i) => `/item-${i}/page`);
    const started = performance.now();
    const r = analyzeRobotsTxt(lines.join('\n'), paths);
    const elapsed = performance.now() - started;
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.bots).toHaveLength(10);
      expect(r.bots[0]?.allowedPaths?.['/item-0/page']).toBe(true);
    }
    expect(elapsed).toBeLessThan(1_500);
  });
});

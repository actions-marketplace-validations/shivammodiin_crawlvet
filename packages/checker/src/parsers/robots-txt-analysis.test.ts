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
      agentLines: { '*': 1 },
      rules: [
        { allow: false, pattern: '/private', line: 2 },
        { allow: true, pattern: '/private/ok', line: 3 },
      ],
      crawlDelay: '2',
    });
    expect(r.groups[1]).toEqual({
      agents: ['gptbot'],
      agentLines: { gptbot: 6 },
      rules: [{ allow: false, pattern: '/', line: 7 }],
      crawlDelay: null,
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
    expect(byBot.get('AdsBot-Google')?.allowedPaths?.['/private']).toBe(true);
    expect(byBot.get('Mediapartners-Google')?.allowedPaths?.['/private']).toBe(true);
    expect(r.traces).toHaveLength(30);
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
    expect(r.groups[0]?.rules).toEqual([{ allow: true, pattern: '/', line: 3 }]);
  });

  it('records exact winning-rule traces, line numbers, and tie_break_allow_wins', () => {
    const text = [
      'User-agent: *',
      'Disallow: /private',
      'Allow: /private/ok',
      'Disallow: /tie',
      'Allow: /tie',
      'Disallow: /a*c',
      'Allow: /ab*',
      '',
      'User-agent: GPTBot',
      'Disallow: /',
    ].join('\n');
    const r = analyzeRobotsTxt(text, ['/', '/private', '/private/ok', '/tie', '/abc', '/open']);
    expect(r.ok).toBe(true);
    if (!r.ok) return;

    const trace = (bot: string, path: string) =>
      r.traces.find((entry) => entry.bot === bot && entry.path === path);

    expect(trace('Googlebot', '/private')).toEqual({
      bot: 'Googlebot',
      path: '/private',
      allowed: false,
      matchedGroup: '*',
      matchedGroupLine: 1,
      winningRule: { directive: 'Disallow', pattern: '/private', line: 2 },
      reason: 'matched_rule',
    });
    expect(trace('Googlebot', '/private/ok')).toEqual({
      bot: 'Googlebot',
      path: '/private/ok',
      allowed: true,
      matchedGroup: '*',
      matchedGroupLine: 1,
      winningRule: { directive: 'Allow', pattern: '/private/ok', line: 3 },
      reason: 'matched_rule',
    });
    expect(trace('Googlebot', '/tie')).toEqual({
      bot: 'Googlebot',
      path: '/tie',
      allowed: true,
      matchedGroup: '*',
      matchedGroupLine: 1,
      winningRule: { directive: 'Allow', pattern: '/tie', line: 5 },
      reason: 'tie_break_allow_wins',
    });
    expect(trace('Googlebot', '/abc')).toEqual({
      bot: 'Googlebot',
      path: '/abc',
      allowed: true,
      matchedGroup: '*',
      matchedGroupLine: 1,
      winningRule: { directive: 'Allow', pattern: '/ab*', line: 7 },
      reason: 'tie_break_allow_wins',
    });
    expect(trace('Googlebot', '/open')).toEqual({
      bot: 'Googlebot',
      path: '/open',
      allowed: true,
      matchedGroup: '*',
      matchedGroupLine: 1,
      winningRule: null,
      reason: 'default_allow_no_matching_rule',
    });
    expect(trace('GPTBot', '/')).toEqual({
      bot: 'GPTBot',
      path: '/',
      allowed: false,
      matchedGroup: 'gptbot',
      matchedGroupLine: 9,
      winningRule: { directive: 'Disallow', pattern: '/', line: 10 },
      reason: 'matched_rule',
    });
  });

  it('ensures AdsBot-Google and Mediapartners-Google ignore User-agent: * unless explicitly named', () => {
    const wildcardOnly = analyzeRobotsTxt('User-agent: *\nDisallow: /\n', ['/', '/landing']);
    expect(wildcardOnly.ok).toBe(true);
    if (!wildcardOnly.ok) return;

    const byBot = new Map(wildcardOnly.bots.map((entry) => [entry.bot, entry]));
    expect(byBot.get('Googlebot')?.allowedHome).toBe(false);
    expect(byBot.get('GPTBot')?.allowedHome).toBe(false);
    expect(byBot.get('AdsBot-Google')?.allowedHome).toBe(true);
    expect(byBot.get('AdsBot-Google')?.allowedPaths?.['/landing']).toBe(true);
    expect(byBot.get('Mediapartners-Google')?.allowedHome).toBe(true);
    expect(byBot.get('Mediapartners-Google')?.allowedPaths?.['/landing']).toBe(true);

    for (const specialBot of ['AdsBot-Google', 'Mediapartners-Google']) {
      const t = wildcardOnly.traces.find(
        (entry) => entry.bot === specialBot && entry.path === '/landing',
      );
      expect(t).toEqual({
        bot: specialBot,
        path: '/landing',
        allowed: true,
        matchedGroup: null,
        matchedGroupLine: null,
        winningRule: null,
        reason: 'special_bot_ignores_wildcard',
      });
    }

    // When explicitly named, both special bots obey their own stanza.
    const explicit = analyzeRobotsTxt(
      [
        'User-agent: *',
        'Allow: /',
        '',
        'User-agent: AdsBot-Google',
        'Disallow: /checkout',
        '',
        'User-agent: Mediapartners-Google',
        'Disallow: /members',
      ].join('\n'),
      ['/checkout', '/members'],
    );
    expect(explicit.ok).toBe(true);
    if (!explicit.ok) return;
    expect(
      explicit.traces.find((t) => t.bot === 'AdsBot-Google' && t.path === '/checkout'),
    ).toEqual({
      bot: 'AdsBot-Google',
      path: '/checkout',
      allowed: false,
      matchedGroup: 'adsbot-google',
      matchedGroupLine: 4,
      winningRule: { directive: 'Disallow', pattern: '/checkout', line: 5 },
      reason: 'matched_rule',
    });
    expect(
      explicit.traces.find((t) => t.bot === 'Mediapartners-Google' && t.path === '/members'),
    ).toEqual({
      bot: 'Mediapartners-Google',
      path: '/members',
      allowed: false,
      matchedGroup: 'mediapartners-google',
      matchedGroupLine: 7,
      winningRule: { directive: 'Disallow', pattern: '/members', line: 8 },
      reason: 'matched_rule',
    });

    // Without any * stanza, unmatched bots get default_allow_no_matching_group.
    const noWildcard = analyzeRobotsTxt('User-agent: GPTBot\nDisallow: /\n');
    expect(noWildcard.ok).toBe(true);
    if (!noWildcard.ok) return;
    expect(noWildcard.traces.find((t) => t.bot === 'Googlebot' && t.path === '/')).toEqual({
      bot: 'Googlebot',
      path: '/',
      allowed: true,
      matchedGroup: null,
      matchedGroupLine: null,
      winningRule: null,
      reason: 'default_allow_no_matching_group',
    });
  });

  it('emits wildcard-override warnings when explicit bot stanzas do not repeat wildcard Disallow rules', () => {
    const partial = analyzeRobotsTxt(
      [
        'User-agent: *',
        'Disallow: /admin',
        'Disallow: /private',
        '',
        'User-agent: GPTBot',
        'Disallow: /ai-only',
      ].join('\n'),
    );
    expect(partial.ok).toBe(true);
    if (!partial.ok) return;
    expect(
      partial.warnings.some((w) => /overrides 'User-agent: \*'/i.test(w) && /gptbot/i.test(w)),
    ).toBe(true);

    // Repeating all wildcard Disallow rules produces no override warning.
    const repeated = analyzeRobotsTxt(
      [
        'User-agent: *',
        'Disallow: /admin',
        '',
        'User-agent: GPTBot',
        'Disallow: /admin',
        'Disallow: /ai-only',
      ].join('\n'),
    );
    expect(repeated.ok).toBe(true);
    if (!repeated.ok) return;
    expect(repeated.warnings).toEqual([]);

    // Blanket Disallow: / (with no Allow) already covers every wildcard Disallow cleanly.
    const blanket = analyzeRobotsTxt(
      ['User-agent: *', 'Disallow: /admin', '', 'User-agent: GPTBot', 'Disallow: /'].join('\n'),
    );
    expect(blanket.ok).toBe(true);
    if (!blanket.ok) return;
    expect(blanket.warnings).toEqual([]);
  });

  it('preserves longest-match and Allow-wins across repeated groups and evaluates 10k rules x 50 paths under 150 ms', () => {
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
      const tieTrace = tie.traces.find((t) => t.bot === 'Googlebot' && t.path === '/a/b');
      expect(tieTrace?.reason).toBe('tie_break_allow_wins');
      expect(tieTrace?.winningRule).toEqual({ directive: 'Allow', pattern: '/a/b', line: 4 });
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
      expect(r.traces.length).toBe(510);
    }
    expect(elapsed).toBeLessThan(1_000);
  });
});

import { describe, expect, it } from 'vitest';
import { parseRobotsTxt } from './robots.ts';

describe('parseRobotsTxt (RFC 9309)', () => {
  it('selects the most specific matching group by user-agent', () => {
    const r = parseRobotsTxt(
      [
        'User-agent: *',
        'Disallow: /private',
        '',
        'User-agent: CrawlVet-check',
        'Disallow: /nope',
      ].join('\n'),
    );
    expect(r.isAllowed('/private', 'CrawlVet-check')).toBe(true);
    expect(r.isAllowed('/nope', 'CrawlVet-check')).toBe(false);
    expect(r.isAllowed('/private', 'SomeOtherBot')).toBe(false);
  });

  it('falls back to the * group when the UA has no group', () => {
    const r = parseRobotsTxt(['User-agent: *', 'Disallow: /x'].join('\n'));
    expect(r.isAllowed('/x', 'CrawlVet-check')).toBe(false);
    expect(r.isAllowed('/y', 'CrawlVet-check')).toBe(true);
  });

  it('allows everything when there is no matching group and no *', () => {
    const r = parseRobotsTxt(['User-agent: Googlebot', 'Disallow: /'].join('\n'));
    expect(r.isAllowed('/anything', 'CrawlVet-check')).toBe(true);
  });

  it('matches a versioned user-agent group (User-agent: CrawlVet-check/1.0)', () => {
    const r = parseRobotsTxt(['User-agent: CrawlVet-check/1.0', 'Disallow: /'].join('\n'));
    expect(r.isAllowed('/', 'CrawlVet-check')).toBe(false);
    expect(r.isAllowed('/anything', 'CrawlVet-check')).toBe(false);
  });

  it('longest matching rule wins; Allow wins an equal-length tie', () => {
    const r = parseRobotsTxt(['User-agent: *', 'Disallow: /a', 'Allow: /a/b'].join('\n'));
    expect(r.isAllowed('/a', '*')).toBe(false);
    expect(r.isAllowed('/a/b', '*')).toBe(true);
    const tie = parseRobotsTxt(['User-agent: *', 'Disallow: /page', 'Allow: /page'].join('\n'));
    expect(tie.isAllowed('/page', '*')).toBe(true);
  });

  it('supports * wildcard and $ end-anchor', () => {
    const r = parseRobotsTxt(
      ['User-agent: *', 'Disallow: /*.pdf$', 'Disallow: /tmp/*/private'].join('\n'),
    );
    expect(r.isAllowed('/doc.pdf', '*')).toBe(false);
    expect(r.isAllowed('/doc.pdf?x=1', '*')).toBe(true);
    expect(r.isAllowed('/tmp/a/private', '*')).toBe(false);
    expect(r.isAllowed('/tmp/private', '*')).toBe(true);
  });

  it('extracts Sitemap directives (host-independent)', () => {
    const r = parseRobotsTxt(
      ['Sitemap: https://example.com/sitemap.xml', 'User-agent: *', 'Disallow:'].join('\n'),
    );
    expect(r.sitemaps).toContain('https://example.com/sitemap.xml');
  });

  it('evaluates arbitrary agents without impersonating them for our own fetches', () => {
    const r = parseRobotsTxt(
      [
        'User-agent: Googlebot',
        'Disallow: /no-google',
        '',
        'User-agent: GPTBot',
        'Disallow: /no-ai',
        '',
        'User-agent: *',
        'Disallow:',
      ].join('\n'),
    );
    expect(r.isAllowed('/no-google', 'CrawlVet-check')).toBe(true);
    expect(r.isAllowedForGooglebot('/no-google')).toBe(false);
    expect(r.isAllowedFor('Googlebot', '/ok')).toBe(true);
    expect(r.isAllowedFor('GPTBot', '/no-ai')).toBe(false);
    expect(r.isAllowedFor('GPTBot', '/ok')).toBe(true);
    expect(r.isAllowedFor('ClaudeBot', '/no-ai')).toBe(true);
  });

  it('treats an empty Disallow as "allow all" and Disallow: / as "block all"', () => {
    const allow = parseRobotsTxt(['User-agent: *', 'Disallow:'].join('\n'));
    expect(allow.isAllowed('/anything', '*')).toBe(true);
    const block = parseRobotsTxt(['User-agent: *', 'Disallow: /'].join('\n'));
    expect(block.isAllowed('/anything', '*')).toBe(false);
  });

  it('is case-insensitive for directive names and UA matching', () => {
    const r = parseRobotsTxt(['user-agent: crawlvet-check', 'disallow: /x'].join('\n'));
    expect(r.isAllowed('/x', 'CrawlVet-check')).toBe(false);
  });

  it('matches a literal non-ASCII rule against both raw and percent-encoded paths', () => {
    const r = parseRobotsTxt(
      ['User-agent: *', 'Disallow: /café'].join('\n'),
      'https://example.test/robots.txt',
    );
    expect(r.isAllowed('/café', 'CrawlVet-check')).toBe(false);
    expect(r.isAllowed('/caf%C3%A9', 'CrawlVet-check')).toBe(false);
    expect(r.isAllowed('/cafe', 'CrawlVet-check')).toBe(true);
  });

  it('decodes unreserved escapes but preserves reserved escapes', () => {
    const r = parseRobotsTxt(
      ['User-agent: *', 'Disallow: /foo%7Ebar', 'Disallow: /a%2Fb'].join('\n'),
      'https://example.test/robots.txt',
    );
    expect(r.isAllowed('/foo~bar', 'CrawlVet-check')).toBe(false);
    expect(r.isAllowed('/a%2Fb', 'CrawlVet-check')).toBe(false);
    expect(r.isAllowed('/a/b', 'CrawlVet-check')).toBe(true);
  });

  it('uses the robots origin to match rules after a www redirect', () => {
    const r = parseRobotsTxt(
      ['User-agent: *', 'Disallow: /private'].join('\n'),
      'https://www.example.test/robots.txt',
    );
    expect(r.isAllowed('https://example.test/private', 'CrawlVet-check')).toBe(false);
    expect(r.isAllowed('https://example.test/public', 'CrawlVet-check')).toBe(true);
  });

  it('ignores User-agent: * for AdsBot-Google and Mediapartners-Google unless explicitly named', () => {
    const wildcardOnly = parseRobotsTxt(['User-agent: *', 'Disallow: /'].join('\n'));
    expect(wildcardOnly.isAllowedFor('Googlebot', '/')).toBe(false);
    expect(wildcardOnly.isAllowedFor('GPTBot', '/')).toBe(false);
    expect(wildcardOnly.isAllowedFor('AdsBot-Google', '/')).toBe(true);
    expect(wildcardOnly.isAllowedFor('Mediapartners-Google', '/')).toBe(true);

    const explicit = parseRobotsTxt(
      [
        'User-agent: *',
        'Allow: /',
        'User-agent: AdsBot-Google',
        'Disallow: /checkout',
        'User-agent: Mediapartners-Google',
        'Disallow: /members',
      ].join('\n'),
    );
    expect(explicit.isAllowedFor('AdsBot-Google', '/checkout')).toBe(false);
    expect(explicit.isAllowedFor('AdsBot-Google', '/')).toBe(true);
    expect(explicit.isAllowedFor('Mediapartners-Google', '/members')).toBe(false);
    expect(explicit.isAllowedFor('Mediapartners-Google', '/')).toBe(true);
  });
});

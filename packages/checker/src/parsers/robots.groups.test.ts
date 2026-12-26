import { describe, expect, it } from 'vitest';
import { parseRobotsTxt } from './robots.ts';

describe('combined robots groups', () => {
  it.each(['CrawlVet-check', '*'])('combines repeated matching groups for %s', (agent) => {
    const robots = parseRobotsTxt(
      [`User-agent: ${agent}`, 'Allow: /', `User-agent: ${agent}`, 'Disallow: /private'].join('\n'),
    );
    expect(robots.isAllowed('/private', 'CrawlVet-check')).toBe(false);
    expect(robots.isAllowed('/public', 'CrawlVet-check')).toBe(true);
  });

  it('combines repeated Googlebot evidence groups independently from checker permission', () => {
    const robots = parseRobotsTxt(
      [
        'User-agent: Googlebot',
        'Allow: /',
        'User-agent: Googlebot',
        'Disallow: /private',
        'User-agent: *',
        'Allow: /',
      ].join('\n'),
    );
    expect(robots.isAllowedForGooglebot('/private')).toBe(false);
    expect(robots.isAllowed('/private', 'CrawlVet-check')).toBe(true);
  });

  it('applies Allow precedence across combined groups without combining wildcard rules', () => {
    const robots = parseRobotsTxt(
      [
        'User-agent: CrawlVet-check',
        'Disallow: /private',
        'User-agent: CrawlVet-check',
        'Allow: /private',
        'User-agent: *',
        'Disallow: /',
      ].join('\n'),
    );
    expect(robots.isAllowed('/private', 'CrawlVet-check')).toBe(true);
    expect(robots.isAllowed('/public', 'CrawlVet-check')).toBe(true);
    expect(robots.isAllowed('/public', 'OtherBot')).toBe(false);
  });
});

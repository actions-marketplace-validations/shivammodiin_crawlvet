import { describe, expect, it } from 'vitest';
import { joinByUrl, normalizeUrl } from './url-join.ts';

describe('DC-8 normalizeUrl', () => {
  it('lowercases the host, forces https and drops query strings by default', () => {
    expect(normalizeUrl('HTTP://Example.COM/Path?utm=x')).toBe('https://example.com/Path');
  });

  it('keeps only allowed query params, sorted, and trims a default port', () => {
    expect(normalizeUrl('https://example.com:443/a?b=2&a=1&z=9', { keepParams: ['a', 'b'] })).toBe(
      'https://example.com/a?a=1&b=2',
    );
  });

  it('normalizes a trailing slash consistently (drops it except on root)', () => {
    expect(normalizeUrl('https://example.com/page/')).toBe('https://example.com/page');
    expect(normalizeUrl('https://example.com/')).toBe('https://example.com/');
  });

  it('returns null for an unparseable URL rather than guessing', () => {
    expect(normalizeUrl('not a url')).toBeNull();
  });

  it('keeps repeated allowed params in a stable order', () => {
    expect(normalizeUrl('https://example.com/p?a=1&a=2', { keepParams: ['a'] })).toBe(
      'https://example.com/p?a=1&a=2',
    );
  });

  it('keeps already-ascending kept params in order', () => {
    expect(normalizeUrl('https://example.com/p?a=1&b=2', { keepParams: ['a', 'b'] })).toBe(
      'https://example.com/p?a=1&b=2',
    );
  });
});

describe('DC-8 joinByUrl', () => {
  it('matches rows on the normalized URL and counts unmatched on both sides', () => {
    const left = [
      { url: 'https://example.com/a/', clicks: 10 },
      { url: 'http://example.com/b?utm=x', clicks: 5 },
      { url: 'https://example.com/only-left', clicks: 1 },
    ];
    const right = [
      { url: 'https://example.com/a', sessions: 20 },
      { url: 'https://EXAMPLE.com/b', sessions: 8 },
      { url: 'https://example.com/only-right', sessions: 2 },
    ];
    const r = joinByUrl(left, right, (x) => x.url);
    expect(r.matched).toHaveLength(2);
    expect(r.unmatchedLeft).toBe(1);
    expect(r.unmatchedRight).toBe(1);
    const a = r.matched.find((m) => m.key === 'https://example.com/a');
    expect(a?.left.clicks).toBe(10);
    expect(a?.right.sessions).toBe(20);
  });

  it('counts rows with an unparseable URL as unmatched, never force-joined', () => {
    const left = [{ url: 'garbage', clicks: 1 }];
    const right = [{ url: 'garbage', sessions: 2 }];
    const r = joinByUrl(left, right, (x) => x.url);
    expect(r.matched).toHaveLength(0);
    expect(r.unmatchedLeft).toBe(1);
    expect(r.unmatchedRight).toBe(1);
  });
});

import { describe, expect, it } from 'vitest';
import { joinByUrl, normalizeUrl } from './url-join.ts';

describe('URL join identity contract', () => {
  it('does not reinterpret encoded query delimiters as a second parameter', () => {
    const options = { keepParams: ['a', 'b'] };
    const encoded = normalizeUrl('https://example.com/p?a=x%26b%3Dy', options);
    const separate = normalizeUrl('https://example.com/p?a=x&b=y', options);
    expect(encoded).toBe('https://example.com/p?a=x%26b%3Dy');
    expect(separate).toBe('https://example.com/p?a=x&b=y');
    expect(encoded).not.toBe(separate);
  });

  it('preserves encoded parameter names, fragments and plus signs', () => {
    expect(normalizeUrl('https://example.com/p?a%26b=x%23y%2Bz', { keepParams: ['a&b'] })).toBe(
      'https://example.com/p?a%26b=x%23y%2Bz',
    );
  });

  it('counts every duplicate unmatched right row', () => {
    const right = [{ url: 'https://example.com/a' }, { url: 'https://example.com/a/' }];
    expect(joinByUrl<{ url: string }, { url: string }>([], right, (row) => row.url)).toEqual({
      matched: [],
      unmatchedLeft: 0,
      unmatchedRight: 2,
    });
  });

  it('does not select an arbitrary right row for a duplicated normalized key', () => {
    const left = [{ url: 'https://example.com/a', value: 1 }];
    const right = [
      { url: 'https://example.com/a', value: 2 },
      { url: 'https://example.com/a/', value: 3 },
    ];
    expect(joinByUrl(left, right, (row) => row.url)).toEqual({
      matched: [],
      unmatchedLeft: 1,
      unmatchedRight: 2,
    });
  });

  it('does not reuse one right row for duplicated normalized left keys', () => {
    const left = [{ url: 'https://example.com/a' }, { url: 'https://example.com/a/' }];
    const right = [{ url: 'https://example.com/a' }];
    expect(joinByUrl(left, right, (row) => row.url)).toEqual({
      matched: [],
      unmatchedLeft: 2,
      unmatchedRight: 1,
    });
  });

  it('continues matching unique keys while preserving all ambiguous and invalid rows', () => {
    const left = [
      { url: 'https://example.com/a' },
      { url: 'https://example.com/a/' },
      { url: 'https://example.com/b/' },
      { url: 'invalid' },
    ];
    const right = [{ url: 'https://example.com/a' }, { url: 'https://example.com/b' }];
    const result = joinByUrl(left, right, (row) => row.url);
    expect(result.matched.map((match) => match.key)).toEqual(['https://example.com/b']);
    expect(result.unmatchedLeft).toBe(3);
    expect(result.unmatchedRight).toBe(1);
  });
});

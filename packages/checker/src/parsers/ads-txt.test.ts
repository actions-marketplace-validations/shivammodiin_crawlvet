import { describe, expect, it } from 'vitest';
import { findGoogleSeller, parseAdsTxt } from './ads-txt.ts';

const SAMPLE = [
  '# ads.txt for example.com',
  'google.com, pub-1234567890123456, DIRECT, f08c47fec0942fa0',
  'rubiconproject.com, 12345, RESELLER',
  'CONTACT=ads@example.com',
  'OWNERDOMAIN=example.com',
  '',
  'GOOGLE.COM, pub-9999, reseller # trailing comment',
].join('\n');

describe('parseAdsTxt', () => {
  it('parses records with all four fields', () => {
    const r = parseAdsTxt(SAMPLE);
    const first = r.records[0];
    expect(first?.domain).toBe('google.com');
    expect(first?.publisherId).toBe('pub-1234567890123456');
    expect(first?.relationship).toBe('DIRECT');
    expect(first?.certificationAuthorityId).toBe('f08c47fec0942fa0');
  });

  it('parses records with only three fields (no cert id)', () => {
    const r = parseAdsTxt(SAMPLE);
    const rubicon = r.records.find((x) => x.domain === 'rubiconproject.com');
    expect(rubicon?.relationship).toBe('RESELLER');
    expect(rubicon?.certificationAuthorityId).toBeUndefined();
  });

  it('lowercases domains and strips trailing comments', () => {
    const r = parseAdsTxt(SAMPLE);
    const dupes = r.records.filter((x) => x.domain === 'google.com');
    expect(dupes).toHaveLength(2);
    expect(dupes[1]?.publisherId).toBe('pub-9999');
  });

  it('captures variables', () => {
    const r = parseAdsTxt(SAMPLE);
    expect(r.variables.OWNERDOMAIN).toBe('example.com');
    expect(r.variables.CONTACT).toBe('ads@example.com');
  });

  it('ignores blank lines and comment-only lines', () => {
    const r = parseAdsTxt(['# just a comment', '', '   '].join('\n'));
    expect(r.records).toHaveLength(0);
  });

  it('findGoogleSeller matches the pub ID case-insensitively on the google.com line', () => {
    const r = parseAdsTxt(SAMPLE);
    const found = findGoogleSeller(r, 'pub-1234567890123456');
    expect(found?.relationship).toBe('DIRECT');
    expect(found?.certificationAuthorityId).toBe('f08c47fec0942fa0');
    expect(findGoogleSeller(r, 'pub-0000000000000000')).toBeNull();
  });

  it('findGoogleSeller ignores non-google.com sellers with the same id', () => {
    const r = parseAdsTxt(['adnetwork.com, pub-777, DIRECT'].join('\n'));
    expect(findGoogleSeller(r, 'pub-777')).toBeNull();
  });

  it('records hygiene counts for malformed, duplicates and missing relationship', () => {
    const r = parseAdsTxt(
      [
        'exchange.example, p1, DIRECT',
        'exchange.example, p1, DIRECT',
        'exchange.example, p2, MAYBE',
        'bad row',
      ].join('\n'),
    );
    expect(r.hygiene?.valid).toBe(2);
    expect(r.hygiene?.duplicates).toBe(1);
    expect(r.hygiene?.missingRelationship).toBe(1);
    expect(r.hygiene?.malformed).toBe(1);
  });
});

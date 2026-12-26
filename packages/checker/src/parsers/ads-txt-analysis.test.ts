import { describe, expect, it } from 'vitest';
import { analyzeAdsTxt } from './ads-txt-analysis.ts';

describe('analyzeAdsTxt', () => {
  it('counts DIRECT/RESELLER records, directives and reports zero problems for clean text', () => {
    const r = analyzeAdsTxt(
      [
        '# comment',
        'google.com, pub-4827391056283714, DIRECT, f08c47fec0942fa0',
        'exchange.example.com, 12345, RESELLER',
        'OWNERDOMAIN=example.com',
        'CONTACT=ads@example.com',
      ].join('\n'),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.direct).toBe(1);
    expect(r.reseller).toBe(1);
    expect(r.directives).toBe(2);
    expect(r.problems).toBe(0);
    expect(r.issues).toEqual([]);
  });

  it('flags malformed rows, placeholder accounts, bad Google pub IDs and missing relationship', () => {
    const r = analyzeAdsTxt(
      [
        'google.com, pub-123, DIRECT',
        'google.com, pub-4827391056283714, MAYBE',
        'bad row',
        'exchange.example, XXXX, DIRECT',
        'example.com, 555',
      ].join('\n'),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.problems).toBeGreaterThan(0);
    const messages = r.issues.map((issue) => issue.message).join(' | ');
    expect(messages).toMatch(/16 digits/);
    expect(messages).toMatch(/DIRECT or RESELLER/);
    expect(messages).toMatch(/three fields/);
    expect(messages).toMatch(/placeholder/i);
  });

  it('flags duplicate/conflicting records and invalid directives with line numbers', () => {
    const r = analyzeAdsTxt(
      [
        'exchange.example, 111, DIRECT',
        'exchange.example, 111, RESELLER',
        'OWNERDOMAIN=https://example.com/path',
        'BOGUS=value',
        'SUBDOMAIN=',
      ].join('\n'),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.problems).toBeGreaterThanOrEqual(4);
    expect(r.issues.some((i) => i.line === 2 && /Conflicting relationship/i.test(i.message))).toBe(
      true,
    );
    expect(r.issues.some((i) => /Unrecognized directive/i.test(i.message))).toBe(true);
    expect(r.issues.some((i) => /Missing directive value/i.test(i.message))).toBe(true);
  });

  it('reports a problem when there are no usable DIRECT/RESELLER entries', () => {
    const r = analyzeAdsTxt('# empty\n');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.direct).toBe(0);
    expect(r.reseller).toBe(0);
    expect(r.problems).toBe(1);
    expect(r.issues[0]?.message).toMatch(/No usable DIRECT or RESELLER/i);
  });

  it('rejects oversized text, too many lines and NUL bytes without partial analysis', () => {
    const big = analyzeAdsTxt('a'.repeat(128 * 1024 + 1));
    expect(big.ok).toBe(false);
    if (!big.ok) expect(big.reason).toMatch(/128 KiB/);

    const lines = analyzeAdsTxt(Array.from({ length: 2501 }, () => 'x').join('\n'));
    expect(lines.ok).toBe(false);
    if (!lines.ok) expect(lines.reason).toMatch(/2,500 lines/);

    const nul = analyzeAdsTxt('google.com, pub-4827391056283714, DIRECT\u0000');
    expect(nul.ok).toBe(false);
    if (!nul.ok) expect(nul.reason).toMatch(/plain text/);
  });

  it('accepts regional MANAGERDOMAIN values', () => {
    const r = analyzeAdsTxt('MANAGERDOMAIN=managed.example, US\n');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.directives).toBe(1);
    expect(r.problems).toBe(1); // still no DIRECT/RESELLER entries
  });
});

import { CHECK_REGISTRY, type CheckStatus } from '@crawlvet/core';
import { describe, expect, it } from 'vitest';
import { batchSummaryToCsv, summarizeBatch } from './batch.ts';
import type { CheckReport, ReportPage } from './report.ts';

function report(
  domain: string,
  statuses: Partial<Record<number, CheckStatus>> = {},
  over: Partial<CheckReport> = {},
): CheckReport {
  const results = CHECK_REGISTRY.map((def) => {
    const status: CheckStatus = statuses[def.id] ?? 'PASS';
    return { id: def.id, key: def.key, title: def.title, status, evidence: ['evidence'] };
  });
  return {
    schemaVersion: '3',
    checkSetVersion: 'v3',
    checkerVersion: '3.0.0',
    rulesVersion: '3',
    checkedAt: '2026-12-01T00:00:00.000Z',
    target: `https://${domain}/`,
    domain,
    targetPath: '/',
    profile: 'auto',
    effectiveProfile: 'saas',
    userAgent: 'CrawlVet-check/1.0',
    requestsUsed: 5,
    maxRequests: 10,
    coverage: 'complete',
    summary: {
      total: 20,
      observed: 20,
      pass: 20,
      warn: 0,
      fail: 0,
      unknown: 0,
      notApplicable: 0,
      attention: 0,
    },
    results,
    pages: [] as ReportPage[],
    robots: { fetched: true },
    adsTxt: { fetched: true, present: false },
    llmsTxt: { checked: false, status: 'not_checked' },
    canonicalization: {
      inputHost: domain,
      http: 'redirect-to-canonical',
      alternate: 'redirect-to-canonical',
    },
    ...over,
  };
}

describe('summarizeBatch', () => {
  it('sorts rows by domain, totals status counts and derives coverage', () => {
    const b = report('b.example.com', { 1: 'FAIL', 6: 'WARN' }, { requestsUsed: 7 });
    const a = report(
      'a.example.com',
      { 3: 'UNKNOWN', 8: 'NOT_APPLICABLE' },
      { coverage: 'partial' },
    );
    const summary = summarizeBatch([b, a], { generatedAt: '2026-12-01T00:00:00.000Z' });
    expect(summary.reportCount).toBe(2);
    expect(summary.rows.map((row) => row.domain)).toEqual(['a.example.com', 'b.example.com']);
    expect(summary.totals).toEqual({
      pass: 36,
      warn: 1,
      fail: 1,
      unknown: 1,
      notApplicable: 1,
      attention: 2,
      requestsUsed: 12,
    });
    expect(summary.coverage).toBe('partial');
    expect(summary.rows[1]?.attention).toBe(2);
    expect(summary.rows[0]?.attention).toBe(0);
  });

  it('reports empty coverage for no reports and blocked for a blocked report', () => {
    const empty = summarizeBatch([], { generatedAt: '2026-12-01T00:00:00.000Z' });
    expect(empty.coverage).toBe('empty');
    expect(empty.totals.pass).toBe(0);
    const blocked = summarizeBatch([report('x.example.com', {}, { coverage: 'blocked' })], {
      generatedAt: '2026-12-01T00:00:00.000Z',
    });
    expect(blocked.coverage).toBe('blocked');
  });
});

describe('batchSummaryToCsv', () => {
  it('emits a header plus one line per row and escapes commas/quotes', () => {
    const summary = summarizeBatch(
      [report('a.example.com', { 1: 'WARN' }, { target: 'https://a.example.com/path,with,comma' })],
      { generatedAt: '2026-12-01T00:00:00.000Z' },
    );
    const csv = batchSummaryToCsv(summary);
    const lines = csv.trim().split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe(
      'target,domain,checked_at,profile,effective_profile,coverage,pass,warn,fail,unknown,not_applicable,attention,requests_used',
    );
    expect(lines[1]).toContain('"https://a.example.com/path,with,comma"');
    expect(lines[1]).toContain('a.example.com');
    expect(csv.endsWith('\n')).toBe(true);
  });

  it('neutralizes CSV formula injection prefixes in string cells', () => {
    const summary = summarizeBatch([report("=CMD|' /C calc'!A0", {}, { target: '=SUM(1,1)' })], {
      generatedAt: '2026-12-01T00:00:00.000Z',
    });
    const csv = batchSummaryToCsv(summary);
    expect(csv).toContain(`"'=SUM(1,1)"`);
    expect(csv).toContain(`,'=CMD|' /C calc'!A0,`);
  });
});

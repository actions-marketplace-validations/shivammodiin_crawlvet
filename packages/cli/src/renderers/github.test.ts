import { CHECK_REGISTRY, type CheckStatus } from '@crawlvet/core';
import { describe, expect, it } from 'vitest';
import { type CliCheckResult, type CliDiff, type CliReport, normalizeDiff } from '../normalize.ts';
import {
  escapeGithubData,
  escapeGithubProperty,
  githubAnnotation,
  renderGithubDiff,
  renderGithubReport,
} from './github.ts';

function resultsWith(
  statuses: Partial<Record<number, CheckStatus>>,
  evidence?: Partial<Record<number, string>>,
): CliCheckResult[] {
  return CHECK_REGISTRY.map((definition) => ({
    id: definition.id,
    key: definition.key,
    title: definition.title,
    domain: '',
    domainCode: definition.domain,
    status: statuses[definition.id] ?? 'PASS',
    evidence: evidence?.[definition.id] ?? `Detail for ${definition.key}`,
  }));
}

function reportWith(
  statuses: Partial<Record<number, CheckStatus>>,
  evidence?: Partial<Record<number, string>>,
): CliReport {
  return {
    checkSetVersion: 'v3',
    target: 'https://example.com',
    requestedProfile: 'auto',
    effectiveProfile: 'saas',
    results: resultsWith(statuses, evidence),
    bots: [],
    requestsUsed: 2,
    maxRequests: 10,
  };
}

describe('GitHub Actions escaping', () => {
  it('escapes data characters % CR LF', () => {
    expect(escapeGithubData('100% done\r\nnext')).toBe('100%25 done%0D%0Anext');
    expect(escapeGithubData('plain: text, with, commas')).toBe('plain: text, with, commas');
  });

  it('escapes property characters % CR LF : ,', () => {
    expect(escapeGithubProperty('CrawlVet: #3, a%b')).toBe('CrawlVet%3A #3%2C a%25b');
    expect(escapeGithubProperty('line1\nline2\rline3')).toBe('line1%0Aline2%0Dline3');
  });

  it('escapes percent before other sequences so it stays lossless', () => {
    expect(escapeGithubProperty('50%: ok')).toBe('50%25%3A ok');
  });

  it('builds annotation lines with escaped title and message', () => {
    expect(githubAnnotation('error', 'CrawlVet: x, y', 'msg: 100%\nnext')).toBe(
      '::error title=CrawlVet%3A x%2C y::msg: 100%25%0Anext',
    );
  });
});

describe('renderGithubReport', () => {
  it('emits exact error and warning annotations for FAIL and WARN only', () => {
    const report = reportWith(
      { 3: 'FAIL', 10: 'WARN', 6: 'UNKNOWN', 12: 'NOT_APPLICABLE' },
      {
        3: 'Blocked Googlebot on /; see https://example.com/a:b, 100%\nline two',
        10: 'No ad script seen',
      },
    );
    const output = renderGithubReport(report);
    const lines = output.trimEnd().split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe(
      '::error title=CrawlVet #3 robots-access::robots.txt reachable; search & ad bots allowed: Blocked Googlebot on /; see https://example.com/a:b, 100%25%0Aline two',
    );
    expect(lines[1]).toBe(
      '::warning title=CrawlVet #10 ad-script::Ad script seen on sampled pages: No ad script seen',
    );
    expect(output).not.toContain('UNKNOWN');
    expect(output).not.toContain('#6');
    expect(output).not.toContain('#12');
  });

  it('returns an empty string when nothing needs attention', () => {
    expect(renderGithubReport(reportWith({ 6: 'UNKNOWN', 12: 'NOT_APPLICABLE' }))).toBe('');
  });

  it('does not emit an error for UNKNOWN even when every check is unknown', () => {
    const statuses: Partial<Record<number, CheckStatus>> = {};
    for (const definition of CHECK_REGISTRY) {
      statuses[definition.id] = 'UNKNOWN';
    }
    const output = renderGithubReport(reportWith(statuses));
    expect(output).toBe('');
    expect(output).not.toContain('::error');
    expect(output).not.toContain('::warning');
  });
});

describe('renderGithubDiff', () => {
  it('emits error for REGRESSION and warning for COVERAGE_LOST (never silent)', () => {
    const diff: CliDiff = {
      comparable: true,
      entries: [
        {
          id: 5,
          key: 'sample-status',
          title: 'Sampled pages return 200',
          before: 'PASS',
          after: 'FAIL',
          kind: 'REGRESSION',
          message: 'Sampled URL now returns 500.',
        },
        {
          id: 6,
          key: 'sample-indexability',
          title: 'No unexpected noindex',
          before: 'PASS',
          after: 'UNKNOWN',
          kind: 'COVERAGE_LOST',
        },
        {
          id: 7,
          key: 'canonical-host',
          title: 'Canonicals',
          before: 'PASS',
          after: 'PASS',
          kind: 'UNCHANGED',
        },
      ],
      pageChanges: [],
      botChanges: [],
      counts: {
        regression: 1,
        improvement: 0,
        coverageLost: 1,
        coverageGained: 0,
        notComparable: 0,
        unchanged: 1,
        other: 0,
        total: 3,
        changes: 2,
      },
    };
    const output = renderGithubDiff(diff);
    const lines = output.trimEnd().split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe(
      '::error title=CrawlVet diff #5 sample-status::Sampled pages return 200: PASS -> FAIL - Sampled URL now returns 500.',
    );
    expect(lines[1]).toBe(
      '::warning title=CrawlVet diff #6 sample-indexability::No unexpected noindex: PASS -> UNKNOWN',
    );
    expect(output).not.toContain('#7');
  });

  it('annotates page and bot changes as well', () => {
    const diff: CliDiff = {
      comparable: true,
      entries: [],
      pageChanges: [
        {
          url: '/about',
          field: 'status',
          kind: 'REGRESSION',
          from: '200',
          to: '404',
          message: 'HTTP status moved from 200 to 404.',
        },
      ],
      botChanges: [{ bot: 'GPTBot', kind: 'COVERAGE_LOST', from: 'allow', to: 'unknown' }],
      counts: {
        regression: 0,
        improvement: 0,
        coverageLost: 0,
        coverageGained: 0,
        notComparable: 0,
        unchanged: 0,
        other: 0,
        total: 0,
        changes: 0,
      },
    };
    const output = renderGithubDiff(diff);
    expect(output).toContain('::error title=CrawlVet diff page /about status::200 -> 404');
    expect(output).toContain('::warning title=CrawlVet diff bot GPTBot::allow -> unknown');
  });

  it('renders notices for improvements and not-comparable entries, and skips unchanged', () => {
    const diff: CliDiff = {
      comparable: false,
      reason: 'DOMAIN_MISMATCH',
      entries: [
        {
          id: 18,
          key: 'latency-payload',
          title: 'Server TTFB & payload',
          before: 'WARN',
          after: 'PASS',
          kind: 'IMPROVEMENT',
        },
        {
          id: 19,
          key: 'consent-ad-signals',
          title: 'Consent & ad tag signals',
          before: 'UNKNOWN',
          after: 'NOT_APPLICABLE',
          kind: 'NOT_COMPARABLE',
        },
      ],
      pageChanges: [],
      botChanges: [],
      counts: {
        regression: 0,
        improvement: 1,
        coverageLost: 0,
        coverageGained: 0,
        notComparable: 1,
        unchanged: 0,
        other: 0,
        total: 2,
        changes: 2,
      },
    };
    const output = renderGithubDiff(diff);
    expect(output).toContain('::notice title=CrawlVet diff #18 latency-payload::');
    expect(output).toContain(
      '::notice title=CrawlVet diff #19 consent-ad-signals::Not comparable:',
    );
    expect(output).not.toContain('::error');
    expect(output).not.toContain('::warning');
  });

  it('normalizes a raw ReportDiff-shaped object (classification/from/to/reason)', () => {
    const raw = {
      schemaVersion: '1',
      comparable: true,
      reason: 'COMPARABLE',
      domain: 'example.com',
      beforeCheckedAt: '2026-01-01T00:00:00.000Z',
      afterCheckedAt: '2026-01-02T00:00:00.000Z',
      summary: {
        total: 1,
        regressions: 1,
        improvements: 0,
        coverageLost: 0,
        coverageGained: 0,
        unchanged: 0,
        notComparable: 0,
      },
      changes: [
        {
          checkId: 5,
          key: 'sample-status',
          title: 'Sampled pages return 200',
          classification: 'REGRESSION',
          from: 'PASS',
          to: 'FAIL',
          reason: 'Observed status moved from PASS to FAIL.',
        },
      ],
      pageChanges: [],
      botChanges: [],
    };
    const diff = normalizeDiff(raw);
    expect(diff.entries[0]?.kind).toBe('REGRESSION');
    expect(diff.entries[0]?.before).toBe('PASS');
    expect(diff.entries[0]?.after).toBe('FAIL');
    const output = renderGithubDiff(diff);
    expect(output).toContain('::error title=CrawlVet diff #5 sample-status::');
  });
});

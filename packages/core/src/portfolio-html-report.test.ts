import { describe, expect, it } from 'vitest';
import { type PortfolioSummaryInput, renderPortfolioHtmlReport } from './portfolio-html-report.ts';
import type { CheckReportInput } from './report-view-model.ts';

function sampleSummary(overrides?: Partial<PortfolioSummaryInput>): PortfolioSummaryInput {
  return {
    schemaVersion: '1',
    generatedAt: '2026-12-27T08:00:00.000Z',
    reportCount: 2,
    coverage: 'partial',
    totals: {
      pass: 31,
      warn: 2,
      fail: 2,
      unknown: 4,
      notApplicable: 1,
      attention: 4,
      requestsUsed: 14,
    },
    rows: [
      {
        target: 'https://clean.example.test/',
        domain: 'clean.example.test',
        checkedAt: '2026-12-27T07:55:00.000Z',
        profile: 'auto',
        effectiveProfile: 'saas',
        coverage: 'complete',
        pass: 19,
        warn: 0,
        fail: 0,
        unknown: 0,
        notApplicable: 1,
        attention: 0,
        requestsUsed: 6,
      },
      {
        target: 'https://broken.example.test/',
        domain: 'broken.example.test',
        checkedAt: '2026-12-27T07:56:00.000Z',
        profile: 'publisher',
        effectiveProfile: 'publisher',
        coverage: 'partial',
        pass: 12,
        warn: 2,
        fail: 2,
        unknown: 4,
        notApplicable: 0,
        attention: 4,
        requestsUsed: 8,
      },
    ],
    ...overrides,
  };
}

describe('portfolio-html-report', () => {
  it('renders a CSP-locked, zero-JS agency portfolio dashboard sorted attention-first', () => {
    const rawReport: CheckReportInput = {
      schemaVersion: '3',
      checkedAt: '2026-12-27T07:56:00.000Z',
      target: 'https://broken.example.test/',
      domain: 'broken.example.test',
      profile: 'publisher',
      effectiveProfile: 'publisher',
      observationMode: 'local-files',
      requestsUsed: 0,
      maxRequests: 10,
      coverage: 'partial',
      summary: {
        total: 2,
        observed: 1,
        pass: 0,
        warn: 0,
        fail: 1,
        unknown: 1,
        notApplicable: 0,
      },
      results: [
        {
          id: 8,
          key: 'ads-txt-reachable',
          title: 'ads.txt reachable',
          status: 'FAIL',
          evidence: ['/ads.txt missing'],
        },
        {
          id: 3,
          key: 'robots-access',
          title: 'robots.txt',
          status: 'UNKNOWN',
          evidence: ['WAF 403'],
        },
      ],
    };

    const html = renderPortfolioHtmlReport(sampleSummary(), {
      title: 'Agency Monthly Rollup',
      notes: 'Prepared for Q4 review.\n\nReview broken.example.test first.',
      reports: [rawReport],
    });

    expect(html).toContain('<!doctype html>');
    expect(html).toContain(
      "content=\"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none';\"",
    );
    expect(html).toContain('Agency Monthly Rollup');
    expect(html).toContain('Prepared for Q4 review.');
    expect(html).toContain('Review broken.example.test first.');
    expect(html).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
    expect(html).toContain('Completed with incomplete evidence across portfolio');
    expect(html).toContain('local-files — network timing N/A');
    expect(html).toContain('#8 ads-txt-reachable');
    expect(html).not.toMatch(/all\s+clear/i);
    expect(html).not.toMatch(/<script\b/i);
    expect(html).not.toMatch(/<img\b/i);
    expect(html).not.toContain('\r');

    // Attention-first order: broken.example.test appears before clean.example.test in table.
    const tableSlice = html.slice(html.indexOf('id="sec-portfolio-table"'));
    expect(tableSlice.indexOf('broken.example.test')).toBeLessThan(
      tableSlice.indexOf('clean.example.test'),
    );
  });

  it('escapes XSS payloads in title, notes, domains, targets, and finding evidence', () => {
    const xss = '<script>alert(1)</script>';
    const summary = sampleSummary({
      rows: [
        {
          target: 'javascript:alert(2)',
          domain: `${xss}.test`,
          checkedAt: '2026-12-27T07:56:00.000Z',
          profile: 'auto',
          effectiveProfile: 'saas',
          coverage: 'blocked',
          pass: 0,
          warn: 0,
          fail: 1,
          unknown: 1,
          notApplicable: 0,
          attention: 1,
          requestsUsed: 1,
        },
      ],
      reportCount: 1,
      coverage: 'blocked',
    });
    const html = renderPortfolioHtmlReport(summary, {
      title: `Audit ${xss}\r\nLine2`,
      notes: `Note ${xss}\r\n<img src=x onerror=alert(3)>`,
    });

    expect(html).not.toMatch(/<script\b/i);
    expect(html).not.toMatch(/href\s*=\s*['"]?\s*javascript:/i);
    expect(html).not.toContain('\r');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('<code>javascript:alert(2)</code>');
    expect(html).toContain('Blocked sites detected');
  });

  it('handles empty portfolios cleanly without claiming All Clear', () => {
    const html = renderPortfolioHtmlReport({
      schemaVersion: '1',
      generatedAt: '2026-12-27T08:00:00.000Z',
      reportCount: 0,
      coverage: 'empty',
      totals: {
        pass: 0,
        warn: 0,
        fail: 0,
        unknown: 0,
        notApplicable: 0,
        attention: 0,
        requestsUsed: 0,
      },
      rows: [],
    });
    expect(html).toContain('Empty portfolio');
    expect(html).toContain('No valid CrawlVet v3 reports found');
    expect(html).not.toMatch(/<script\b/i);
  });
});

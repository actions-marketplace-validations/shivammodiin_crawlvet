import { describe, expect, it } from 'vitest';
import { CHECK_REGISTRY } from './check-registry.ts';
import {
  CHART_STYLES,
  renderBotMatrixVisual,
  renderCoverageMeterChart,
  renderLatencyBreakdownChart,
  renderPortfolioHealthChart,
  renderReportCharts,
  renderVerdictShiftChart,
} from './html-charts.ts';
import {
  buildCheckViewModel,
  buildDiffViewModel,
  type CheckReportInput,
  type ReportCheckResultInput,
  type ReportDiffInput,
  type StatusDistribution,
} from './report-view-model.ts';

const ALL_TEN_BOTS = [
  { bot: 'Googlebot', group: 'search_ad' as const, allowedHome: true },
  { bot: 'AdsBot-Google', group: 'search_ad' as const, allowedHome: true },
  { bot: 'Mediapartners-Google', group: 'search_ad' as const, allowedHome: true },
  { bot: 'OAI-SearchBot', group: 'ai_search' as const, allowedHome: true },
  { bot: 'ChatGPT-User', group: 'ai_search' as const, allowedHome: true },
  { bot: 'PerplexityBot', group: 'ai_search' as const, allowedHome: true },
  { bot: 'Google-Extended', group: 'ai_training' as const, allowedHome: false },
  { bot: 'GPTBot', group: 'ai_training' as const, allowedHome: false },
  { bot: 'ClaudeBot', group: 'ai_training' as const, allowedHome: false },
  { bot: 'CCBot', group: 'ai_training' as const, allowedHome: false },
];

function assertPolyglotSafeSvg(svg: string): void {
  expect(svg).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  expect(svg).toMatch(/<\/svg>$/);
  expect(svg).toContain('role="img"');
  expect(svg).toContain('aria-labelledby=');
  expect(svg).toContain('<title id=');
  expect(svg).toContain('<desc id=');
  expect(svg).not.toContain('\r');
  expect(svg).not.toMatch(/<script\b/i);
  expect(svg).not.toMatch(/<foreignObject\b/i);
  expect(svg).not.toMatch(/\bon[a-z]+\s*=/i);
  expect(svg).not.toMatch(/\b(?:xlink:)?href\s*=/i);
  // Zero HTML-only named entities that break DOMParser('image/svg+xml').
  expect(svg).not.toMatch(/&(rarr|middot|nbsp|mdash|ndash|hellip);/i);
}

function makeResults(status: ReportCheckResultInput['status'] = 'PASS'): ReportCheckResultInput[] {
  return CHECK_REGISTRY.map((entry) => ({
    id: entry.id,
    key: entry.key,
    title: entry.title,
    status,
    evidence: [`Evidence for ${entry.key}`],
  }));
}

function makeCheck(overrides?: Partial<CheckReportInput>): CheckReportInput {
  const results = overrides?.results ?? makeResults();
  const pass = results.filter((r) => r.status === 'PASS').length;
  const warn = results.filter((r) => r.status === 'WARN').length;
  const fail = results.filter((r) => r.status === 'FAIL').length;
  const unknown = results.filter((r) => r.status === 'UNKNOWN').length;
  const notApplicable = results.filter((r) => r.status === 'NOT_APPLICABLE').length;
  return {
    schemaVersion: '3',
    checkSetVersion: 'v3',
    checkedAt: '2026-12-27T02:00:00.000Z',
    target: 'https://example.test/',
    domain: 'example.test',
    profile: 'auto',
    effectiveProfile: 'publisher',
    requestsUsed: 8,
    maxRequests: 10,
    coverage: 'complete',
    timing: { dnsMs: 12, tcpMs: 18, tlsMs: 34, serverTtfbMs: 92, totalTtfbMs: 156 },
    summary: {
      total: results.length,
      observed: pass + warn + fail,
      pass,
      warn,
      fail,
      unknown,
      notApplicable,
      attention: fail + warn,
    },
    results,
    robots: {
      fetched: true,
      status: 200,
      state: 'parsed',
      bots: ALL_TEN_BOTS,
      traces: [
        {
          bot: 'Googlebot',
          path: '/',
          allowed: false,
          matchedGroup: 'Googlebot',
          matchedGroupLine: 4,
          winningRule: { directive: 'Disallow', pattern: '/', line: 5 },
          reason: 'matched_rule',
        },
        {
          bot: 'AdsBot-Google',
          path: '/',
          allowed: true,
          matchedGroup: null,
          matchedGroupLine: null,
          winningRule: null,
          reason: 'special_bot_ignores_wildcard',
        },
      ],
    },
    ...overrides,
  };
}

describe('html-charts', () => {
  it('exports light, dark, data-theme, and print WCAG tokens in CHART_STYLES', () => {
    expect(CHART_STYLES).toContain('--cv-pass:#15803D');
    expect(CHART_STYLES).toContain(':root[data-theme="dark"]');
    expect(CHART_STYLES).toContain('@media (prefers-color-scheme:dark)');
    expect(CHART_STYLES).toContain('@media print');
    expect(CHART_STYLES).not.toContain('\r');
  });

  it('renders Graph 1 (Verdict Shift) cleanly in check, diff, and refused modes', () => {
    const before: StatusDistribution = {
      pass: 14,
      warn: 2,
      fail: 1,
      unknown: 3,
      notApplicable: 0,
      total: 20,
    };
    const after: StatusDistribution = {
      pass: 9,
      warn: 4,
      fail: 2,
      unknown: 5,
      notApplicable: 0,
      total: 20,
    };
    const diffSvg = renderVerdictShiftChart({
      mode: 'diff',
      before,
      after,
      deltas: {
        regressions: 6,
        coverageLost: 3,
        improvements: 2,
        coverageGained: 1,
        unchanged: 8,
        notComparable: 0,
      },
    });
    assertPolyglotSafeSvg(diffSvg);
    expect(diffSvg).toContain('Regressions: 6');
    expect(diffSvg).toContain('Coverage Lost: 3');
    expect(diffSvg).toContain('Improvements: 2');
    expect(diffSvg).toContain('Pass 14→9');

    const singleSvg = renderVerdictShiftChart({ mode: 'check', after: before });
    assertPolyglotSafeSvg(singleSvg);
    expect(singleSvg).toContain('Verdict distribution (20 checks)');

    const refusedSvg = renderVerdictShiftChart({
      mode: 'diff',
      after,
      comparable: false,
      comparableReason: 'OBSERVATION_MODE_MISMATCH',
    });
    assertPolyglotSafeSvg(refusedSvg);
    expect(refusedSvg).toContain('OBSERVATION_MODE_MISMATCH');
  });

  it('renders Graph 2 (Honest Coverage Meter) with hatch pattern and zero fake 0-100 scores', () => {
    const before: StatusDistribution = {
      pass: 15,
      warn: 1,
      fail: 1,
      unknown: 2,
      notApplicable: 1,
      total: 20,
    };
    const after: StatusDistribution = {
      pass: 10,
      warn: 1,
      fail: 0,
      unknown: 8,
      notApplicable: 1,
      total: 20,
    };
    const svg = renderCoverageMeterChart({
      mode: 'diff',
      before,
      after,
      coverageLabel: 'Completed with incomplete evidence',
      coverageTone: 'partial',
      coverageLostCount: 6,
      unknownCauses: { waf: 6, js: 2 },
    });
    assertPolyglotSafeSvg(svg);
    expect(svg).toContain('not a 0–100 score');
    expect(svg).toContain('UNKNOWN is never PASS');
    expect(svg).toContain('6 coverage lost');
    expect(svg).toContain('never treated as a recovery');
    expect(svg).toContain('waf (6)');
    expect(svg).toContain('cv-coverage-hatch');
  });

  it('renders Graph 3 (Staged Latency) with local-files N/A guard and diff delta', () => {
    const localSvg = renderLatencyBreakdownChart({
      mode: 'check',
      observationMode: 'local-files',
    });
    assertPolyglotSafeSvg(localSvg);
    expect(localSvg).toContain('Local build — network timing N/A');

    const missingSvg = renderLatencyBreakdownChart({ mode: 'check' });
    assertPolyglotSafeSvg(missingSvg);
    expect(missingSvg).toContain('Network timing unavailable');

    const diffSvg = renderLatencyBreakdownChart({
      mode: 'diff',
      before: { dnsMs: 12, tcpMs: 18, tlsMs: 34, serverTtfbMs: 92, totalTtfbMs: 156 },
      after: { dnsMs: 14, tcpMs: 22, tlsMs: 40, serverTtfbMs: 148, totalTtfbMs: 224 },
    });
    assertPolyglotSafeSvg(diffSvg);
    expect(diffSvg).toContain('Δ +68 ms');
    expect(diffSvg).toContain('Post-TLS Response Wait');
  });

  it('renders Graph 4 (Grouped 10-Bot Access Shift Matrix) with flips, winning lines, and XSS escaping', () => {
    const before = makeCheck();
    const after = makeCheck({
      robots: {
        fetched: true,
        status: 200,
        state: 'parsed',
        bots: [
          ...ALL_TEN_BOTS.map((b) => (b.bot === 'Googlebot' ? { ...b, allowedHome: false } : b)),
          { bot: '<script>evil</script>', group: 'ai_training', allowedHome: false },
        ],
        traces: [
          {
            bot: 'Googlebot',
            path: '/',
            allowed: false,
            matchedGroup: 'Googlebot',
            matchedGroupLine: 4,
            winningRule: { directive: 'Disallow', pattern: '/', line: 5 },
            reason: 'matched_rule',
          },
          {
            bot: 'AdsBot-Google',
            path: '/',
            allowed: true,
            matchedGroup: null,
            matchedGroupLine: null,
            winningRule: null,
            reason: 'special_bot_ignores_wildcard',
          },
        ],
      },
    });
    const diff: ReportDiffInput = {
      schemaVersion: '1',
      comparable: true,
      reason: 'COMPARABLE',
      domain: 'example.test',
      beforeCheckedAt: '2026-12-20T00:00:00.000Z',
      afterCheckedAt: '2026-12-27T00:00:00.000Z',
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
          checkId: 3,
          key: 'robots-access',
          title: 'robots.txt reachable; search & ad bots allowed',
          classification: 'REGRESSION',
          from: 'PASS',
          to: 'FAIL',
          reason: 'Googlebot blocked',
        },
      ],
      pageChanges: [],
      botChanges: [{ bot: 'Googlebot', from: true, to: false, classification: 'REGRESSION' }],
    };

    const vm = buildDiffViewModel(diff, { beforeReport: before, afterReport: after });
    const bundle = renderReportCharts(vm);
    assertPolyglotSafeSvg(bundle.verdictShiftSvg);
    assertPolyglotSafeSvg(bundle.coverageMeterSvg);
    assertPolyglotSafeSvg(bundle.latencyBreakdownSvg);
    assertPolyglotSafeSvg(bundle.botMatrixSvg);

    expect(bundle.botMatrixSvg).toContain('SEARCH');
    expect(bundle.botMatrixSvg).toContain('ADS (IGNORES USER-AGENT: *)');
    expect(bundle.botMatrixSvg).toContain('AI CRAWLERS &amp; CONTROL TOKENS');
    expect(bundle.botMatrixSvg).toContain('Allowed → Blocked');
    expect(bundle.botMatrixSvg).toContain('L5 Disallow: /');
    expect(bundle.botMatrixSvg).toContain('ignores * (default allow)');
    expect(bundle.botMatrixSvg).toContain('&lt;script&gt;evil&lt;/script&gt;');
  });

  it('renders single-check bundle with local-files N/A latency and portfolio health chart', () => {
    const localVm = buildCheckViewModel(
      makeCheck({ observationMode: 'local-files', timing: undefined, requestsUsed: 0 }),
    );
    const bundle = renderReportCharts(localVm, { idPrefix: 'bad prefix!' });
    assertPolyglotSafeSvg(bundle.verdictShiftSvg);
    assertPolyglotSafeSvg(bundle.coverageMeterSvg);
    assertPolyglotSafeSvg(bundle.latencyBreakdownSvg);
    assertPolyglotSafeSvg(bundle.botMatrixSvg);
    expect(bundle.latencyBreakdownSvg).toContain('Local build — network timing N/A');

    const emptyPortfolio = renderPortfolioHealthChart({
      reportCount: 0,
      totals: { pass: 0, warn: 0, fail: 0, unknown: 0, notApplicable: 0 },
      rows: [],
    });
    assertPolyglotSafeSvg(emptyPortfolio);
    expect(emptyPortfolio).toContain('No valid CrawlVet v3 reports found');

    const fullPortfolio = renderPortfolioHealthChart({
      reportCount: 2,
      totals: { pass: 30, warn: 3, fail: 2, unknown: 4, notApplicable: 1 },
      rows: [
        {
          domain: 'broken.example.test',
          coverage: 'partial',
          pass: 12,
          warn: 2,
          fail: 2,
          unknown: 4,
          notApplicable: 0,
        },
        {
          domain: 'clean.example.test',
          coverage: 'complete',
          pass: 18,
          warn: 1,
          fail: 0,
          unknown: 0,
          notApplicable: 1,
        },
      ],
    });
    assertPolyglotSafeSvg(fullPortfolio);
    expect(fullPortfolio).toContain('broken.example.test');
    expect(fullPortfolio).toContain('clean.example.test');
    expect(fullPortfolio).toContain('2F · 2W · 4U');

    const directBot = renderBotMatrixVisual({ mode: 'check', rows: localVm.botMatrix });
    assertPolyglotSafeSvg(directBot);
    expect(directBot).toContain('L5 Disallow: /');
  });
});

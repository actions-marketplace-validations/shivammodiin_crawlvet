import { describe, expect, it } from 'vitest';
import { CHECK_REGISTRY } from './check-registry.ts';
import { escapeAttr, escapeHtml, safeHref } from './html-escape.ts';
import { renderCheckHtmlReport, renderDiffHtmlReport, renderHtmlReport } from './html-report.ts';
import {
  buildCheckViewModel,
  buildDiffViewModel,
  type CheckReportInput,
  type PlaybookLike,
  type ReportCheckResultInput,
  type ReportDiffInput,
  type ReportUnknownReason,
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

function makeResults(
  overrides?: Partial<
    Record<
      number,
      {
        status: ReportCheckResultInput['status'];
        evidence?: string[];
        unknownReason?: ReportUnknownReason;
      }
    >
  >,
): ReportCheckResultInput[] {
  return CHECK_REGISTRY.map((entry) => {
    const patch = overrides?.[entry.id];
    return {
      id: entry.id,
      key: entry.key,
      title: entry.title,
      status: patch?.status ?? 'PASS',
      evidence: patch?.evidence ?? [`Observed ok for ${entry.key}.`],
      ...(patch?.unknownReason ? { unknownReason: patch.unknownReason } : {}),
    };
  });
}

function makeReport(overrides?: {
  domain?: string;
  target?: string;
  coverage?: CheckReportInput['coverage'];
  results?: ReportCheckResultInput[];
  pages?: CheckReportInput['pages'];
  robots?: CheckReportInput['robots'];
  llmsTxt?: CheckReportInput['llmsTxt'];
  timing?: CheckReportInput['timing'];
}): CheckReportInput {
  const results = overrides?.results ?? makeResults();
  const pass = results.filter((r) => r.status === 'PASS').length;
  const warn = results.filter((r) => r.status === 'WARN').length;
  const fail = results.filter((r) => r.status === 'FAIL').length;
  const unknown = results.filter((r) => r.status === 'UNKNOWN').length;
  const notApplicable = results.filter((r) => r.status === 'NOT_APPLICABLE').length;
  return {
    schemaVersion: '3',
    checkSetVersion: 'v3',
    checkerVersion: '3.0.0',
    rulesVersion: '3',
    checkedAt: '2026-12-27T02:00:00.000Z',
    target: overrides?.target ?? 'https://example.test/',
    domain: overrides?.domain ?? 'example.test',
    targetPath: '/',
    profile: 'auto',
    effectiveProfile: 'publisher',
    requestsUsed: 8,
    maxRequests: 10,
    coverage: overrides?.coverage ?? 'complete',
    timing: overrides?.timing ?? {
      dnsMs: 12,
      tcpMs: 18,
      tlsMs: 34,
      serverTtfbMs: 92,
      totalTtfbMs: 156,
    },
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
    pages: overrides?.pages ?? [
      {
        requested: 'https://example.test/',
        finalUrl: 'https://example.test/',
        status: 200,
        fetched: true,
      },
    ],
    robots: overrides?.robots ?? {
      fetched: true,
      status: 200,
      state: 'parsed',
      ourFetchAllowedHome: true,
      googlebotAllowedHome: true,
      bots: ALL_TEN_BOTS,
    },
    llmsTxt: overrides?.llmsTxt ?? {
      checked: true,
      status: 'valid_markdown',
      httpStatus: 200,
      url: 'https://example.test/llms.txt',
      bytes: 512,
      title: 'Example Docs Index',
      linkCount: 7,
      linkedFromHome: true,
    },
  };
}

function makeAllPlaybooks(): PlaybookLike[] {
  return CHECK_REGISTRY.map((entry) => ({
    checkId: entry.id,
    key: entry.key,
    title: entry.title,
    domain: entry.domain,
    why: `Explains why ${entry.key} matters for crawl access, indexing visibility, and ad tag observation.`,
    steps: [
      {
        platform: 'cloudflare',
        text: `Check edge rules affecting ${entry.key} and confirm a 200 response.`,
      },
      { platform: 'wordpress', text: `Verify plugin and site settings related to ${entry.key}.` },
      {
        platform: 'generic',
        text: `Inspect origin headers and static HTML output for ${entry.key}.`,
      },
    ],
    expectedSignal: `A fresh run reports PASS for check #${entry.id} (${entry.key}).`,
    verificationDays: 7,
    rollback: `Restore the prior configuration snapshot for ${entry.key}.`,
  }));
}

function assertZeroExternalOrScriptResources(html: string): void {
  expect(html).not.toMatch(/<script\b/i);
  expect(html).not.toMatch(/<link\b/i);
  expect(html).not.toMatch(/<img\b/i);
  expect(html).not.toMatch(/@import\b/i);
  expect(html).not.toMatch(/url\(\s*['"]?https?:/i);
  expect(html).not.toMatch(/\bsrc\s*=\s*['"]?https?:/i);
}

describe('html-escape', () => {
  it('escapes HTML special characters and coerces non-strings safely', () => {
    expect(escapeHtml('<script>"\'&`')).toBe('&lt;script&gt;&quot;&#39;&amp;&#96;');
    expect(escapeHtml(null)).toBe('');
    expect(escapeHtml(undefined)).toBe('');
    expect(escapeHtml(42)).toBe('42');
    expect(escapeHtml(false)).toBe('false');
  });

  it('strips control characters in attribute escaping', () => {
    expect(escapeAttr('a\r\n\0\tb"c')).toBe('ab&quot;c');
  });

  it('strictly validates safeHref allowlist and rejects dangerous schemes', () => {
    expect(safeHref('https://example.test/report?a=1#top')).toBe(
      'https://example.test/report?a=1#top',
    );
    expect(safeHref('http://example.test/')).toBe('http://example.test/');
    expect(safeHref('/reports/latest')).toBe('/reports/latest');

    expect(safeHref('//evil.test/x')).toBeNull();
    expect(safeHref('/\\evil.test/x')).toBeNull();
    expect(safeHref('javascript:alert(1)')).toBeNull();
    expect(safeHref('JAVASCRIPT:alert(1)')).toBeNull();
    expect(safeHref('data:text/html,<script>alert(1)</script>')).toBeNull();
    expect(safeHref('vbscript:msgbox(1)')).toBeNull();
    expect(safeHref('file:///etc/passwd')).toBeNull();
    expect(safeHref('https://evil.test\r\n/x')).toBeNull();
    expect(safeHref(' https://example.test/')).toBeNull();
    expect(safeHref('https://user@example.test/')).toBeNull();
    expect(safeHref('https://')).toBeNull();
    expect(safeHref(null)).toBeNull();
  });
});

describe('portable check HTML report', () => {
  it('renders a clean complete report with CSP, light/dark tokens, print rules, and 10-bot semantics', () => {
    const html = renderCheckHtmlReport(makeReport(), { synthetic: true });
    expect(html).toContain('<!doctype html>');
    expect(html).toContain(
      "content=\"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none';\"",
    );
    expect(html).toContain('@media (prefers-color-scheme:dark)');
    expect(html).toContain('@media print');
    expect(html).toContain('#FFFFFF');
    expect(html).toContain('#17212B');
    expect(html).toContain('#10151D');
    expect(html).toContain('#E7EDF5');
    expect(html).toContain('Complete — no issues observed');
    expect(html).toContain('SYNTHETIC EXAMPLE');
    expect(html).toContain('Post-TLS TTFB / response wait');
    expect(html).toContain('Product-use control token');
    expect(html).toContain('User-initiated access');
    expect(html).toContain('Special-case ad crawler');
    expect(html).toContain('Example Docs Index');
    expect(html).toContain('UNKNOWN is never PASS');
    assertZeroExternalOrScriptResources(html);
  });

  it('never displays All Clear when UNKNOWN > 0 even with zero FAIL and zero WARN', () => {
    const report = makeReport({
      coverage: 'partial',
      results: makeResults({
        3: {
          status: 'UNKNOWN',
          unknownReason: 'waf',
          evidence: ['WAF challenge returned HTTP 403'],
        },
      }),
    });
    const vm = buildCheckViewModel(report);
    const html = renderHtmlReport(vm);
    expect(vm.coverageBadge.label).toBe('Completed with incomplete evidence');
    expect(html).not.toMatch(/all\s+clear/i);
    expect(html).toContain('WAF / Bot Challenge');
    expect(html).toContain('Completed with incomplete evidence');
  });

  it('distinguishes WAF, paywall, robots.txt, and mayNeedJavaScript in coverage-lost box', () => {
    const report = makeReport({
      coverage: 'blocked',
      results: makeResults({
        3: { status: 'UNKNOWN', unknownReason: 'robots', evidence: ['robots.txt disallowed path'] },
        8: { status: 'UNKNOWN', unknownReason: 'paywall', evidence: ['paywall gate on /ads.txt'] },
        10: { status: 'UNKNOWN', unknownReason: 'js', evidence: ['mayNeedJavaScript detected'] },
        18: { status: 'UNKNOWN', unknownReason: 'waf', evidence: ['challenge page on homepage'] },
      }),
      pages: [
        {
          requested: 'https://example.test/app',
          fetched: true,
          status: 200,
          mayNeedJavaScript: true,
        },
        {
          requested: 'https://example.test/member',
          fetched: true,
          status: 402,
          paywall: true,
        },
        {
          requested: 'https://example.test/admin',
          fetched: false,
          robotsBlocked: true,
        },
        {
          requested: 'https://example.test/waf',
          fetched: true,
          status: 403,
          challenge: true,
          challengeVendor: 'EdgeShield',
        },
      ],
    });
    const html = renderCheckHtmlReport(report);
    expect(html).toContain('Blocked — evidence unavailable');
    expect(html).toContain('WAF / Bot Challenge');
    expect(html).toContain('Paywall / Access Gate');
    expect(html).toContain('robots.txt Disallow');
    expect(html).toContain('JavaScript Required (mayNeedJavaScript)');
    expect(html).toContain('EdgeShield');
    expect(html).not.toMatch(/all\s+clear/i);
  });

  it('renders expandable playbooks for FAIL and WARN items and keeps full 20-check size under 150 KB', () => {
    const overrides: Record<
      number,
      { status: ReportCheckResultInput['status']; evidence: string[] }
    > = {};
    for (const entry of CHECK_REGISTRY) {
      overrides[entry.id] = {
        status: entry.id % 2 === 0 ? 'FAIL' : 'WARN',
        evidence: [
          `Observed signal line 1 for check #${entry.id} (${entry.key}).`,
          `Observed signal line 2 for check #${entry.id} on https://example.test/path-${entry.id}.`,
        ],
      };
    }
    const report = makeReport({ results: makeResults(overrides) });
    const html = renderCheckHtmlReport(report, { playbooks: makeAllPlaybooks(), synthetic: true });
    const byteLength = new TextEncoder().encode(html).byteLength;
    expect(byteLength).toBeLessThan(150 * 1024);
    expect(html).toContain('data-print-open');
    expect(html).toContain('Fix &amp; verification playbook');
    expect(html).toContain('Rollback:');
    assertZeroExternalOrScriptResources(html);
  });
});

describe('portable diff HTML report', () => {
  it('renders REGRESSION, COVERAGE_LOST with priorFailureUnresolved, UNKNOWN->PASS unverified note, IMPROVEMENT, pageChanges, and botChanges', () => {
    const beforeReport = makeReport({
      results: makeResults({
        3: { status: 'FAIL', evidence: ['Googlebot disallowed in baseline robots.txt'] },
        8: { status: 'PASS', evidence: ['ads.txt returned 200 in baseline'] },
        9: { status: 'UNKNOWN', unknownReason: 'timeout', evidence: ['timeout in baseline'] },
        13: { status: 'WARN', evidence: ['HSTS missing in baseline'] },
      }),
    });
    const afterReport = makeReport({
      coverage: 'partial',
      results: makeResults({
        3: { status: 'UNKNOWN', unknownReason: 'waf', evidence: ['WAF challenge in current run'] },
        8: { status: 'FAIL', evidence: ['ads.txt returned 404 in current run'] },
        9: { status: 'PASS', evidence: ['ads.txt google line found in current run'] },
        13: { status: 'PASS', evidence: ['HSTS max-age=31536000 observed'] },
      }),
      robots: {
        fetched: true,
        status: 200,
        state: 'parsed',
        bots: ALL_TEN_BOTS.map((entry) =>
          entry.bot === 'Googlebot' ? { ...entry, allowedHome: false } : entry,
        ),
      },
    });
    const diff: ReportDiffInput = {
      schemaVersion: '1',
      label: 'after-waf-change',
      comparable: true,
      reason: 'COMPARABLE',
      domain: 'example.test',
      beforeCheckedAt: '2026-12-20T00:00:00.000Z',
      afterCheckedAt: '2026-12-27T00:00:00.000Z',
      summary: {
        total: 4,
        regressions: 1,
        improvements: 1,
        coverageLost: 1,
        coverageGained: 1,
        unchanged: 0,
        notComparable: 0,
      },
      changes: [
        {
          checkId: 8,
          key: 'ads-txt-reachable',
          title: 'ads.txt reachable',
          classification: 'REGRESSION',
          from: 'PASS',
          to: 'FAIL',
          reason: 'Observed status moved from PASS to FAIL.',
        },
        {
          checkId: 3,
          key: 'robots-access',
          title: 'robots.txt reachable; search & ad bots allowed',
          classification: 'COVERAGE_LOST',
          from: 'FAIL',
          to: 'UNKNOWN',
          reason:
            'Prior observed status FAIL is now UNKNOWN; coverage was lost and this change is not a recovery.',
        },
        {
          checkId: 9,
          key: 'ads-txt-publisher',
          title: 'ads.txt has the Google line for the pub ID on the pages',
          classification: 'COVERAGE_GAINED',
          from: 'UNKNOWN',
          to: 'PASS',
          reason: 'Check moved from UNKNOWN to observed status PASS.',
        },
        {
          checkId: 13,
          key: 'https-hsts',
          title: 'HTTPS & HSTS',
          classification: 'IMPROVEMENT',
          from: 'WARN',
          to: 'PASS',
          reason: 'Observed status moved from WARN to PASS.',
        },
      ],
      pageChanges: [
        {
          url: '/pricing',
          field: 'noindex',
          classification: 'REGRESSION',
          from: 'false',
          to: 'true',
          reason: 'noindex moved from false to true on the sampled page.',
        },
      ],
      botChanges: [
        {
          bot: 'Googlebot',
          from: true,
          to: false,
          classification: 'REGRESSION',
        },
      ],
    };

    const vm = buildDiffViewModel(diff, {
      beforeReport,
      afterReport,
      playbooks: makeAllPlaybooks(),
    });
    const html = renderHtmlReport(vm);
    expect(vm.coverageBadge.label).toBe('Completed with incomplete evidence');
    expect(html).toContain('REGRESSION (PASS → FAIL)');
    expect(html).toContain('PRIOR FAILURE UNRESOLVED');
    expect(html).toContain('UNVERIFIED BASELINE (UNKNOWN → PASS)');
    expect(html).toContain('not verified as a fix or recovery');
    expect(html).toContain('IMPROVEMENT (WARN → PASS)');
    expect(html).toContain('ads.txt returned 200 in baseline');
    expect(html).toContain('ads.txt returned 404 in current run');
    expect(html).toContain('/pricing');
    expect(html).toContain('noindex');
    expect(html).toContain('Googlebot');
    expect(html).toContain('after-waf-change');
    expect(html).not.toMatch(/all\s+clear/i);
    assertZeroExternalOrScriptResources(html);
  });

  it('renders NOT_COMPARABLE diffs cleanly without claiming All Clear', () => {
    const diff: ReportDiffInput = {
      schemaVersion: '1',
      comparable: false,
      reason: 'DOMAIN_MISMATCH',
      domain: 'example.test',
      beforeCheckedAt: '2026-12-20T00:00:00.000Z',
      afterCheckedAt: '2026-12-27T00:00:00.000Z',
      summary: {
        total: 0,
        regressions: 0,
        improvements: 0,
        coverageLost: 0,
        coverageGained: 0,
        unchanged: 0,
        notComparable: 0,
      },
      changes: [],
      pageChanges: [],
      botChanges: [],
    };
    const html = renderDiffHtmlReport(diff);
    expect(html).toContain('Not comparable');
    expect(html).toContain('DOMAIN_MISMATCH');
    expect(html).not.toMatch(/all\s+clear/i);
    assertZeroExternalOrScriptResources(html);
  });
});

describe('strict XSS escaping', () => {
  it('escapes script tags, event handlers, and dangerous URL schemes in every dynamic field', () => {
    const p1 = '<script>alert(1)</script>';
    const p2 = '" onload="alert(2)';
    const p3 = "'><img src=x onerror=alert(3)>";
    const p4 = 'javascript:alert(4)';
    const p5 = 'data:text/html,<script>';
    const p6 = 'vbscript:msgbox(1)';

    const report = makeReport({
      domain: `${p1}.test`,
      target: p4,
      results: makeResults({
        1: {
          status: 'FAIL',
          evidence: [p1, p2, p3, p4, p5, p6],
        },
        2: {
          status: 'UNKNOWN',
          unknownReason: 'waf',
          evidence: [`${p2} ${p3}`],
        },
      }),
      robots: {
        fetched: true,
        status: 200,
        state: 'parsed',
        bots: [{ bot: p3, group: 'ai_training', allowedHome: false }, ...ALL_TEN_BOTS],
      },
      llmsTxt: {
        checked: true,
        status: 'valid_markdown',
        httpStatus: 200,
        url: p5,
        title: `${p1} ${p2}`,
        linkCount: 1,
      },
    });

    const playbook: PlaybookLike = {
      checkId: 1,
      key: 'homepage-https',
      title: p1,
      why: `${p1} ${p2}`,
      steps: [{ platform: p2, text: `${p3} ${p4}` }],
      expectedSignal: p5,
      verificationDays: 3,
      rollback: p6,
    };

    const html = renderCheckHtmlReport(report, { playbooks: [playbook], label: p2 });
    expect(html).not.toMatch(/<script\b/i);
    expect(html).not.toMatch(/<[^>]*\bonload\s*=/i);
    expect(html).not.toMatch(/<[^>]*\bonerror\s*=/i);
    expect(html).not.toMatch(/href\s*=\s*['"]?\s*javascript:/i);
    expect(html).not.toMatch(/href\s*=\s*['"]?\s*data:/i);
    expect(html).not.toMatch(/href\s*=\s*['"]?\s*vbscript:/i);

    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('&quot; onload=&quot;alert(2)');
    expect(html).toContain('&#39;&gt;&lt;img src=x onerror=alert(3)&gt;');
    expect(html).toContain('<code>javascript:alert(4)</code>');
    expect(html).toContain('<code>data:text/html,&lt;script&gt;</code>');
    expect(html).toContain('vbscript:msgbox(1)');
    assertZeroExternalOrScriptResources(html);
  });
});

describe('polymorphic renderHtmlReport and policy section', () => {
  it('renders identical CSP-locked XSS-escaped HTML for CheckReportInput, ReportDiffInput, and ReportViewModel', () => {
    const xssEvidence = ['<script>alert(1)</script> " onload="alert(2)'];
    const report = makeReport({
      results: makeResults({ 3: { status: 'FAIL', evidence: xssEvidence } }),
    });
    const opts = { playbooks: makeAllPlaybooks(), synthetic: true };
    const vm = buildCheckViewModel(report, opts);
    const fromReport = renderHtmlReport(report, opts);
    const fromVm = renderHtmlReport(vm);
    const fromHelper = renderCheckHtmlReport(report, opts);

    expect(fromReport).toBe(fromVm);
    expect(fromReport).toBe(fromHelper);
    expect(fromReport).not.toMatch(/<script\b/i);
    expect(fromReport).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    assertZeroExternalOrScriptResources(fromReport);

    const diff: ReportDiffInput = {
      schemaVersion: '1',
      label: 'poly-diff',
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
          reason: 'Observed status moved from PASS to FAIL.',
        },
      ],
      pageChanges: [],
      botChanges: [],
    };
    const diffOpts = {
      beforeReport: makeReport(),
      afterReport: report,
      playbooks: makeAllPlaybooks(),
    };
    const diffVm = buildDiffViewModel(diff, diffOpts);
    const diffFromInput = renderHtmlReport(diff, diffOpts);
    const diffFromVm = renderHtmlReport(diffVm);
    const diffFromHelper = renderDiffHtmlReport(diff, diffOpts);

    expect(diffFromInput).toBe(diffFromVm);
    expect(diffFromInput).toBe(diffFromHelper);
    expect(diffFromInput).not.toMatch(/<script\b/i);
    expect(diffFromInput).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    assertZeroExternalOrScriptResources(diffFromInput);

    expect(() => renderHtmlReport({} as CheckReportInput)).toThrow(TypeError);
  });

  it('renders XSS-escaped policy ignores and warnings without mutating raw check statuses', () => {
    const report = makeReport({
      results: makeResults({
        8: { status: 'FAIL', evidence: ['ads.txt returned 404'] },
      }),
    });
    const htmlWithoutPolicy = renderHtmlReport(report, { policy: {} });
    expect(htmlWithoutPolicy).not.toContain('sec-policy');

    const htmlWithPolicy = renderHtmlReport(report, {
      policy: {
        ignoredFindings: [
          {
            checkId: 8,
            originalStatus: 'FAIL',
            reason: 'Migration in progress <script>alert(1)</script>',
            evidence: ['raw <img src=x onerror=alert(2)>'],
          },
        ],
        coverageLossWarnings: ['Coverage lost <script>alert(3)</script>'],
        expectationViolations: [
          {
            kind: 'robots',
            subject: 'GPTBot',
            expected: 'disallow',
            observed: 'allow',
            message: 'Expected GPTBot disallow <b>bad</b>',
          },
        ],
        unverifiedExpectations: ['Unverified <svg onload=alert(4)>'],
      },
    });
    expect(htmlWithPolicy).toContain('id="sec-policy"');
    expect(htmlWithPolicy).toContain('IGNORED');
    expect(htmlWithPolicy).toContain('Check #8');
    expect(htmlWithPolicy).toContain('FAIL');
    expect(htmlWithPolicy).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(htmlWithPolicy).toContain('raw &lt;img src=x onerror=alert(2)&gt;');
    expect(htmlWithPolicy).toContain('Coverage lost &lt;script&gt;alert(3)&lt;/script&gt;');
    expect(htmlWithPolicy).toContain('Expected GPTBot disallow &lt;b&gt;bad&lt;/b&gt;');
    expect(htmlWithPolicy).toContain('Unverified &lt;svg onload=alert(4)&gt;');
    expect(htmlWithPolicy).not.toMatch(/<script\b/i);
    assertZeroExternalOrScriptResources(htmlWithPolicy);
  });

  it('normalizes raw CR and CRLF to LF in rendered HTML text', () => {
    const html = renderCheckHtmlReport(makeReport(), { label: 'a\rb\r\nc' });
    expect(html).not.toContain('\r');
    expect(html).toContain('a\nb\nc');
  });

  it('supports agency custom title and notes with XSS escaping, CRLF normalization, and length caps', () => {
    const rawTitle = 'Q4 Launch Audit <script>alert(1)</script>\r\nfor Client';
    const rawNotes =
      'First paragraph <img src=x onerror=alert(2)>.\r\n\r\nSecond paragraph & summary.\rThird line.';

    const vm = buildCheckViewModel(makeReport(), { title: rawTitle, notes: rawNotes });
    expect(vm.customTitle).toBe('Q4 Launch Audit <script>alert(1)</script> for Client');
    expect(vm.notes).toEqual([
      'First paragraph <img src=x onerror=alert(2)>.',
      'Second paragraph & summary.',
      'Third line.',
    ]);

    const html = renderHtmlReport(makeReport(), { title: rawTitle, notes: rawNotes });
    expect(html).not.toContain('\r');
    expect(html).toContain(
      '<title>Q4 Launch Audit &lt;script&gt;alert(1)&lt;/script&gt; for Client</title>',
    );
    expect(html).toContain(
      '<h1>Q4 Launch Audit &lt;script&gt;alert(1)&lt;/script&gt; for Client</h1>',
    );
    expect(html).toContain('id="sec-notes"');
    expect(html).toContain('class="notes-box"');
    expect(html).toContain(
      '<p>First paragraph &lt;img src=x onerror=alert(2)&gt;.</p><p>Second paragraph &amp; summary.</p><p>Third line.</p>',
    );
    expect(html).toContain(
      "content=\"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none';\"",
    );
    assertZeroExternalOrScriptResources(html);

    // Prebuilt viewModel overload also honors title/notes overrides cleanly.
    const baseVm = buildCheckViewModel(makeReport());
    const overrideHtml = renderHtmlReport(baseVm, {
      title: 'Override Title',
      notes: 'Note A\n\nNote B',
    });
    expect(overrideHtml).toContain('<h1>Override Title</h1>');
    expect(overrideHtml).toContain('<p>Note A</p><p>Note B</p>');

    // Enforces length caps: 160 chars for customTitle, 2,000 total chars for notes.
    const cappedVm = buildCheckViewModel(makeReport(), {
      title: 'T'.repeat(250),
      notes: `${'A'.repeat(1_200)}\n\n${'B'.repeat(1_200)}`,
    });
    expect(cappedVm.customTitle?.length).toBe(160);
    const totalNotesChars = (cappedVm.notes ?? []).reduce((sum, p) => sum + p.length, 0);
    expect(totalNotesChars).toBe(2_000);
    expect(cappedVm.notes).toEqual(['A'.repeat(1_200), 'B'.repeat(800)]);
  });
});

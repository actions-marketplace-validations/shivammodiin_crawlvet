import type { CheckId, CheckStatus } from '@crawlvet/core';
import { describe, expect, it } from 'vitest';
import {
  type CheckReportLike,
  classifyTransition,
  compareReports,
  DIFF_SCHEMA_VERSION,
  type DiffableBot,
  type DiffableCheckResult,
  type DiffablePage,
  type DiffClass,
  isValidCheckReport,
} from './diff.ts';

const CHECK_IDS: readonly CheckId[] = Array.from(
  { length: 20 },
  (_, index) => (index + 1) as CheckId,
);

const ALL_STATUSES: readonly CheckStatus[] = ['PASS', 'WARN', 'FAIL', 'UNKNOWN', 'NOT_APPLICABLE'];

const EXPECTED_TRANSITIONS: Readonly<
  Record<CheckStatus, Readonly<Record<CheckStatus, DiffClass>>>
> = {
  PASS: {
    PASS: 'UNCHANGED',
    WARN: 'REGRESSION',
    FAIL: 'REGRESSION',
    UNKNOWN: 'COVERAGE_LOST',
    NOT_APPLICABLE: 'COVERAGE_LOST',
  },
  WARN: {
    PASS: 'IMPROVEMENT',
    WARN: 'UNCHANGED',
    FAIL: 'REGRESSION',
    UNKNOWN: 'COVERAGE_LOST',
    NOT_APPLICABLE: 'COVERAGE_LOST',
  },
  FAIL: {
    PASS: 'IMPROVEMENT',
    WARN: 'IMPROVEMENT',
    FAIL: 'UNCHANGED',
    UNKNOWN: 'COVERAGE_LOST',
    NOT_APPLICABLE: 'COVERAGE_LOST',
  },
  UNKNOWN: {
    PASS: 'COVERAGE_GAINED',
    WARN: 'COVERAGE_GAINED',
    FAIL: 'COVERAGE_GAINED',
    UNKNOWN: 'UNCHANGED',
    NOT_APPLICABLE: 'NOT_COMPARABLE',
  },
  NOT_APPLICABLE: {
    PASS: 'COVERAGE_GAINED',
    WARN: 'COVERAGE_GAINED',
    FAIL: 'COVERAGE_GAINED',
    UNKNOWN: 'NOT_COMPARABLE',
    NOT_APPLICABLE: 'UNCHANGED',
  },
};

const DEFAULT_BOTS: readonly DiffableBot[] = [
  { bot: 'AdsBot-Google', allowedHome: true },
  { bot: 'Applebot', allowedHome: true },
  { bot: 'Bingbot', allowedHome: true },
  { bot: 'CCBot', allowedHome: null },
  { bot: 'ClaudeBot', allowedHome: null },
  { bot: 'DuckDuckBot', allowedHome: true },
  { bot: 'Googlebot', allowedHome: true },
  { bot: 'GPTBot', allowedHome: true },
  { bot: 'Mediapartners-Google', allowedHome: true },
  { bot: 'YandexBot', allowedHome: true },
];

function makeResults(overrides: Readonly<Record<number, CheckStatus>> = {}): DiffableCheckResult[] {
  return CHECK_IDS.map((id) => ({
    id,
    key: `check-${id}`,
    title: `Check ${id}`,
    status: overrides[id] ?? 'PASS',
    evidence: [`observation for check ${id}`],
  }));
}

function makePage(overrides: Partial<DiffablePage> = {}): DiffablePage {
  return {
    requested: 'https://example.com/sample',
    status: 200,
    fetched: true,
    challenge: false,
    noindex: false,
    adsenseScript: true,
    ga4Ids: ['G-ABCDEF1234'],
    gtmIds: [],
    canonical: {
      href: 'https://example.com/sample',
      sameHost: true,
      selfReferencing: true,
    },
    ...overrides,
  };
}

interface ReportOptions {
  readonly statuses?: Readonly<Record<number, CheckStatus>>;
  readonly pages?: readonly DiffablePage[];
  readonly bots?: readonly DiffableBot[];
  readonly domain?: string;
  readonly target?: string;
  readonly localMode?: boolean;
  readonly observationMode?: 'public' | 'local' | 'local-files';
  readonly schemaVersion?: string;
  readonly checkSetVersion?: string;
  readonly checkedAt?: string;
}

function makeReport(options: ReportOptions = {}): CheckReportLike {
  return {
    schemaVersion: options.schemaVersion ?? '3',
    checkSetVersion: options.checkSetVersion ?? 'v3',
    checkerVersion: '1.0.0',
    rulesVersion: '3',
    checkedAt: options.checkedAt ?? '2026-12-01T00:00:00.000Z',
    target: options.target ?? 'https://example.com/',
    domain: options.domain ?? 'example.com',
    targetPath: '/',
    profile: 'publisher',
    effectiveProfile: 'publisher',
    ...(options.localMode === undefined ? {} : { localMode: options.localMode }),
    ...(options.observationMode === undefined ? {} : { observationMode: options.observationMode }),
    userAgent: 'CrawlVetBot/1.0',
    requestsUsed: 8,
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
    results: makeResults(options.statuses),
    pages: options.pages ?? [],
    robots: { fetched: true, bots: options.bots ?? DEFAULT_BOTS },
    adsTxt: { fetched: true, present: true },
    llmsTxt: { checked: false, status: 'not_checked' },
    canonicalization: {
      inputHost: 'example.com',
      canonicalHost: 'example.com',
      http: 'redirect-to-canonical',
      alternate: 'redirect-to-canonical',
    },
  };
}

function statusMap(overrides: Partial<Record<number, CheckStatus>>): Record<number, CheckStatus> {
  const base: Record<number, CheckStatus> = {};
  for (const id of CHECK_IDS) {
    base[id] = overrides[id] ?? 'PASS';
  }
  return base;
}

describe('classifyTransition', () => {
  it('classifies all 25 status transition pairs', () => {
    let pairs = 0;
    for (const from of ALL_STATUSES) {
      for (const to of ALL_STATUSES) {
        const verdict = classifyTransition(from, to);
        expect(verdict.classification).toBe(EXPECTED_TRANSITIONS[from][to]);
        expect(verdict.reason.trim().length).toBeGreaterThan(0);
        pairs += 1;
      }
    }
    expect(pairs).toBe(25);
  });

  it('treats PASS to UNKNOWN as lost coverage, not a clean result', () => {
    const verdict = classifyTransition('PASS', 'UNKNOWN');
    expect(verdict.classification).toBe('COVERAGE_LOST');
    expect(verdict.reason).toContain('not a recovery');
  });

  it('treats FAIL to UNKNOWN as lost coverage with priorFailureUnresolved', () => {
    const verdict = classifyTransition('FAIL', 'UNKNOWN');
    expect(verdict.classification).toBe('COVERAGE_LOST');
    expect(verdict.classification).not.toBe('IMPROVEMENT');
    expect(verdict.priorFailureUnresolved).toBe(true);
    expect(verdict.reason).toContain('not a recovery');
    expect(verdict.reason).toContain('prior failure remains unresolved');
  });

  it('never claims a verified fix on UNKNOWN to PASS and marks newly observed issues honestly', () => {
    const toPass = classifyTransition('UNKNOWN', 'PASS');
    expect(toPass.classification).toBe('COVERAGE_GAINED');
    expect(toPass.reason).toContain('evidence restored (prior state unverified)');
    expect(toPass.reason.toLowerCase()).not.toContain('fixed');
    expect(toPass.reason.toLowerCase()).not.toContain('resolved');
    expect(toPass.priorFailureUnresolved).toBeUndefined();

    for (const target of ['WARN', 'FAIL'] as const) {
      const verdict = classifyTransition('UNKNOWN', target);
      expect(verdict.classification).toBe('COVERAGE_GAINED');
      expect(verdict.reason).toContain('newly observed issue (prior state unverified)');
    }
  });

  it('marks every NOT_APPLICABLE transition with applicability changed', () => {
    const pairs: readonly (readonly [CheckStatus, CheckStatus, DiffClass])[] = [
      ['PASS', 'NOT_APPLICABLE', 'COVERAGE_LOST'],
      ['WARN', 'NOT_APPLICABLE', 'COVERAGE_LOST'],
      ['FAIL', 'NOT_APPLICABLE', 'COVERAGE_LOST'],
      ['UNKNOWN', 'NOT_APPLICABLE', 'NOT_COMPARABLE'],
      ['NOT_APPLICABLE', 'PASS', 'COVERAGE_GAINED'],
      ['NOT_APPLICABLE', 'WARN', 'COVERAGE_GAINED'],
      ['NOT_APPLICABLE', 'FAIL', 'COVERAGE_GAINED'],
      ['NOT_APPLICABLE', 'UNKNOWN', 'NOT_COMPARABLE'],
    ];
    for (const [from, to, expected] of pairs) {
      const verdict = classifyTransition(from, to);
      expect(verdict.classification).toBe(expected);
      expect(verdict.reason).toContain('applicability changed');
    }
  });

  it('treats WARN to NOT_APPLICABLE as lost coverage', () => {
    expect(classifyTransition('WARN', 'NOT_APPLICABLE').classification).toBe('COVERAGE_LOST');
  });

  it('treats UNKNOWN and NOT_APPLICABLE swaps as not comparable', () => {
    expect(classifyTransition('UNKNOWN', 'NOT_APPLICABLE').classification).toBe('NOT_COMPARABLE');
    expect(classifyTransition('NOT_APPLICABLE', 'UNKNOWN').classification).toBe('NOT_COMPARABLE');
  });

  it('enforces exact classification and reason contracts across all 25 ordered pairs', () => {
    const seen = new Set<string>();
    for (const from of ALL_STATUSES) {
      for (const to of ALL_STATUSES) {
        seen.add(`${from}->${to}`);
        const verdict = classifyTransition(from, to);
        expect(verdict.classification).toBe(EXPECTED_TRANSITIONS[from][to]);
        if (from === 'FAIL' && to === 'UNKNOWN') {
          expect(verdict.priorFailureUnresolved).toBe(true);
          expect(verdict.reason).toContain('prior failure remains unresolved');
        } else {
          expect(verdict.priorFailureUnresolved).toBeUndefined();
        }
        if (from === 'UNKNOWN' && to === 'PASS') {
          expect(verdict.reason).toContain('evidence restored (prior state unverified)');
        }
        if (from === 'UNKNOWN' && (to === 'WARN' || to === 'FAIL')) {
          expect(verdict.reason).toContain('newly observed issue (prior state unverified)');
        }
        if (from !== to && (from === 'NOT_APPLICABLE' || to === 'NOT_APPLICABLE')) {
          expect(verdict.reason).toContain('applicability changed');
        }
        if (from === to) {
          expect(verdict.classification).toBe('UNCHANGED');
        }
      }
    }
    expect(seen.size).toBe(25);
  });
});

describe('isValidCheckReport', () => {
  it('accepts a complete v3-shaped report', () => {
    expect(isValidCheckReport(makeReport())).toBe(true);
  });

  it('rejects malformed values', () => {
    expect(isValidCheckReport(null)).toBe(false);
    expect(isValidCheckReport({})).toBe(false);
    expect(isValidCheckReport([])).toBe(false);
    const missingCheck = makeReport();
    const shortResults = missingCheck.results.slice(0, 19);
    expect(isValidCheckReport({ ...missingCheck, results: shortResults })).toBe(false);
    expect(isValidCheckReport({ ...missingCheck, checkedAt: 'not-a-date' })).toBe(false);
    expect(isValidCheckReport({ ...missingCheck, domain: '  ' })).toBe(false);
    expect(isValidCheckReport({ ...missingCheck, robots: { bots: 'not-an-array' } })).toBe(false);
    const badStatus = missingCheck.results.map((result, index) =>
      index === 0 ? { ...result, status: 'BROKEN' } : result,
    );
    expect(isValidCheckReport({ ...missingCheck, results: badStatus })).toBe(false);
  });
});

describe('compareReports identity guards', () => {
  it('returns INVALID_REPORT when either side is malformed', () => {
    const valid = makeReport();
    const first = compareReports(null, valid);
    expect(first.comparable).toBe(false);
    expect(first.reason).toBe('INVALID_REPORT');
    expect(first.summary.total).toBe(0);
    expect(first.changes).toEqual([]);

    const second = compareReports(valid, { results: [] });
    expect(second.comparable).toBe(false);
    expect(second.reason).toBe('INVALID_REPORT');
  });

  it('returns SCHEMA_MISMATCH when schemaVersion differs', () => {
    const diff = compareReports(makeReport(), makeReport({ schemaVersion: '2' }));
    expect(diff.comparable).toBe(false);
    expect(diff.reason).toBe('SCHEMA_MISMATCH');
  });

  it('returns CHECK_SET_MISMATCH when checkSetVersion differs', () => {
    const diff = compareReports(makeReport(), makeReport({ checkSetVersion: 'v2' }));
    expect(diff.comparable).toBe(false);
    expect(diff.reason).toBe('CHECK_SET_MISMATCH');
  });

  it('returns DOMAIN_MISMATCH for different normalized domains', () => {
    const diff = compareReports(
      makeReport({ domain: 'example.com' }),
      makeReport({ domain: 'other.example' }),
    );
    expect(diff.comparable).toBe(false);
    expect(diff.reason).toBe('DOMAIN_MISMATCH');
    expect(diff.domain).toBe('example.com');
  });

  it('normalizes case, trailing dot and leading www before comparing domains', () => {
    const diff = compareReports(
      makeReport({ domain: 'WWW.Example.COM.' }),
      makeReport({ domain: 'example.com' }),
    );
    expect(diff.comparable).toBe(true);
    expect(diff.reason).toBe('COMPARABLE');
    expect(diff.domain).toBe('example.com');
  });

  it('checks schema before domain', () => {
    const diff = compareReports(
      makeReport({ domain: 'example.com' }),
      makeReport({ domain: 'other.example', schemaVersion: '4' }),
    );
    expect(diff.reason).toBe('SCHEMA_MISMATCH');
  });

  it('returns OBSERVATION_MODE_MISMATCH for local vs public flags or loopback targets', () => {
    const flagMismatch = compareReports(
      makeReport({ localMode: true }),
      makeReport({ localMode: false }),
    );
    expect(flagMismatch.comparable).toBe(false);
    expect(flagMismatch.reason).toBe('OBSERVATION_MODE_MISMATCH');

    const modeStringMismatch = compareReports(
      makeReport({ observationMode: 'local' }),
      makeReport({ observationMode: 'public' }),
    );
    expect(modeStringMismatch.comparable).toBe(false);
    expect(modeStringMismatch.reason).toBe('OBSERVATION_MODE_MISMATCH');

    const targetMismatch = compareReports(
      makeReport({ domain: 'localhost', target: 'http://localhost:3000/' }),
      makeReport({ domain: 'example.com', target: 'https://example.com/' }),
      { allowTargetMapping: true },
    );
    expect(targetMismatch.comparable).toBe(false);
    expect(targetMismatch.reason).toBe('OBSERVATION_MODE_MISMATCH');

    const ipv4Loopback = compareReports(
      makeReport({ domain: '127.0.0.1', target: 'http://127.0.0.1:8080/' }),
      makeReport({ domain: 'example.com', target: 'https://example.com/' }),
    );
    expect(ipv4Loopback.comparable).toBe(false);
    expect(ipv4Loopback.reason).toBe('OBSERVATION_MODE_MISMATCH');

    const ipv6Loopback = compareReports(
      makeReport({ domain: '[::1]', target: 'http://[::1]:8080/' }),
      makeReport({ domain: 'example.com', target: 'https://example.com/' }),
    );
    expect(ipv6Loopback.comparable).toBe(false);
    expect(ipv6Loopback.reason).toBe('OBSERVATION_MODE_MISMATCH');

    const localFilesVsLocalFiles = compareReports(
      makeReport({ observationMode: 'local-files', statuses: statusMap({ 6: 'PASS' }) }),
      makeReport({ observationMode: 'local-files', statuses: statusMap({ 6: 'WARN' }) }),
    );
    expect(localFilesVsLocalFiles.comparable).toBe(true);
    expect(localFilesVsLocalFiles.reason).toBe('COMPARABLE');
    expect(localFilesVsLocalFiles.changes.find((c) => c.checkId === 6)?.classification).toBe(
      'REGRESSION',
    );

    const localFilesVsPublic = compareReports(
      makeReport({ observationMode: 'local-files' }),
      makeReport({ observationMode: 'public' }),
    );
    expect(localFilesVsPublic.comparable).toBe(false);
    expect(localFilesVsPublic.reason).toBe('OBSERVATION_MODE_MISMATCH');

    const localFilesVsLocal = compareReports(
      makeReport({ observationMode: 'local-files' }),
      makeReport({ observationMode: 'local' }),
    );
    expect(localFilesVsLocal.comparable).toBe(false);
    expect(localFilesVsLocal.reason).toBe('OBSERVATION_MODE_MISMATCH');
  });

  it('allows domain mapping when allowTargetMapping is true and checks canonicals per report domain', () => {
    const before = makeReport({
      domain: 'staging.example.com',
      target: 'https://staging.example.com/',
      statuses: statusMap({ 1: 'FAIL' }),
      pages: [
        makePage({
          requested: 'https://staging.example.com/sample',
          canonical: {
            href: 'https://staging.example.com/sample',
            sameHost: true,
            selfReferencing: true,
          },
        }),
      ],
    });
    const after = makeReport({
      domain: 'example.com',
      target: 'https://example.com/',
      statuses: statusMap({ 1: 'UNKNOWN' }),
      pages: [
        makePage({
          requested: 'https://example.com/sample',
          canonical: {
            href: 'https://example.com/sample',
            sameHost: true,
            selfReferencing: true,
          },
        }),
      ],
    });
    const diff = compareReports(before, after, { allowTargetMapping: true, label: 'cutover' });
    expect(diff.comparable).toBe(true);
    expect(diff.reason).toBe('COMPARABLE');
    expect(diff.domain).toBe('staging.example.com -> example.com');
    expect(diff.label).toBe('cutover');
    expect(diff.pageChanges).toEqual([]);
    const check1 = diff.changes.find((entry) => entry.checkId === 1);
    expect(check1?.classification).toBe('COVERAGE_LOST');
    expect(check1?.priorFailureUnresolved).toBe(true);
    expect(check1?.reason).toContain('prior failure remains unresolved');
  });

  it('rejects malformed localMode or observationMode values', () => {
    const valid = makeReport();
    expect(isValidCheckReport({ ...valid, localMode: 'yes' })).toBe(false);
    expect(isValidCheckReport({ ...valid, observationMode: '   ' })).toBe(false);
  });
});

describe('compareReports check results', () => {
  it('reports 20 unchanged checks for identical reports', () => {
    const diff = compareReports(
      makeReport({ checkedAt: '2026-12-01T00:00:00.000Z' }),
      makeReport({ checkedAt: '2026-12-08T00:00:00.000Z' }),
      { label: 'weekly' },
    );
    expect(diff.schemaVersion).toBe(DIFF_SCHEMA_VERSION);
    expect(diff.label).toBe('weekly');
    expect(diff.comparable).toBe(true);
    expect(diff.reason).toBe('COMPARABLE');
    expect(diff.beforeCheckedAt).toBe('2026-12-01T00:00:00.000Z');
    expect(diff.afterCheckedAt).toBe('2026-12-08T00:00:00.000Z');
    expect(diff.changes).toHaveLength(20);
    expect(diff.changes.map((entry) => entry.checkId)).toEqual(CHECK_IDS);
    expect(diff.changes.every((entry) => entry.classification === 'UNCHANGED')).toBe(true);
    expect(diff.summary).toEqual({
      total: 20,
      regressions: 0,
      improvements: 0,
      coverageLost: 0,
      coverageGained: 0,
      unchanged: 20,
      notComparable: 0,
    });
  });

  it('omits the label when no options are passed', () => {
    const diff = compareReports(makeReport(), makeReport());
    expect(diff.label).toBeUndefined();
  });

  it('counts regressions, improvements, coverage changes and not-comparable checks', () => {
    const before = makeReport({
      statuses: statusMap({
        1: 'PASS',
        2: 'PASS',
        3: 'WARN',
        4: 'FAIL',
        5: 'FAIL',
        6: 'UNKNOWN',
        7: 'NOT_APPLICABLE',
        8: 'FAIL',
        9: 'WARN',
        10: 'PASS',
      }),
    });
    const after = makeReport({
      statuses: statusMap({
        1: 'WARN',
        2: 'PASS',
        3: 'PASS',
        4: 'UNKNOWN',
        5: 'PASS',
        6: 'PASS',
        7: 'UNKNOWN',
        8: 'NOT_APPLICABLE',
        9: 'FAIL',
        10: 'UNKNOWN',
      }),
    });
    const diff = compareReports(before, after);
    expect(diff.comparable).toBe(true);
    const byId = new Map(diff.changes.map((entry) => [entry.checkId, entry]));
    expect(byId.get(1)?.classification).toBe('REGRESSION');
    expect(byId.get(2)?.classification).toBe('UNCHANGED');
    expect(byId.get(3)?.classification).toBe('IMPROVEMENT');
    expect(byId.get(4)?.classification).toBe('COVERAGE_LOST');
    expect(byId.get(5)?.classification).toBe('IMPROVEMENT');
    expect(byId.get(6)?.classification).toBe('COVERAGE_GAINED');
    expect(byId.get(7)?.classification).toBe('NOT_COMPARABLE');
    expect(byId.get(8)?.classification).toBe('COVERAGE_LOST');
    expect(byId.get(9)?.classification).toBe('REGRESSION');
    expect(byId.get(10)?.classification).toBe('COVERAGE_LOST');
    expect(diff.summary).toEqual({
      total: 20,
      regressions: 2,
      improvements: 2,
      coverageLost: 3,
      coverageGained: 1,
      unchanged: 11,
      notComparable: 1,
    });
  });

  it('keeps deterministic check ordering even when results are shuffled', () => {
    const before = makeReport({
      statuses: statusMap({ 1: 'FAIL', 20: 'WARN' }),
    });
    const shuffledAfter = makeReport({
      statuses: statusMap({ 1: 'PASS', 20: 'FAIL' }),
    });
    const after: CheckReportLike = {
      ...shuffledAfter,
      results: [...shuffledAfter.results].reverse(),
    };
    const diff = compareReports(before, after);
    expect(diff.changes.map((entry) => entry.checkId)).toEqual(CHECK_IDS);
    expect(diff.changes[0]?.classification).toBe('IMPROVEMENT');
    expect(diff.changes[19]?.classification).toBe('REGRESSION');
  });

  it('does not report FAIL to UNKNOWN as an improvement', () => {
    const before = makeReport({ statuses: statusMap({ 1: 'FAIL' }) });
    const after = makeReport({ statuses: statusMap({ 1: 'UNKNOWN' }) });
    const diff = compareReports(before, after);
    const entry = diff.changes.find((change) => change.checkId === 1);
    expect(entry?.classification).toBe('COVERAGE_LOST');
    expect(diff.summary.improvements).toBe(0);
    expect(diff.summary.coverageLost).toBe(1);
  });
});

describe('compareReports page changes', () => {
  it('classifies noindex false to true as a regression', () => {
    const before = makeReport({ pages: [makePage({ noindex: false })] });
    const after = makeReport({ pages: [makePage({ noindex: true })] });
    const diff = compareReports(before, after);
    expect(diff.pageChanges).toHaveLength(1);
    expect(diff.pageChanges[0]).toMatchObject({
      url: '/sample',
      field: 'noindex',
      classification: 'REGRESSION',
      from: 'false',
      to: 'true',
    });
  });

  it('classifies a canonical change away from self as a regression', () => {
    const before = makeReport({
      pages: [
        makePage({
          canonical: {
            href: 'https://example.com/sample',
            sameHost: true,
            selfReferencing: true,
          },
        }),
      ],
    });
    const after = makeReport({
      pages: [
        makePage({
          canonical: {
            href: 'https://other.example/elsewhere',
            sameHost: false,
            selfReferencing: false,
          },
        }),
      ],
    });
    const diff = compareReports(before, after);
    expect(diff.pageChanges).toHaveLength(1);
    expect(diff.pageChanges[0]).toMatchObject({
      url: '/sample',
      field: 'canonical',
      classification: 'REGRESSION',
      from: 'self',
      to: 'off-origin',
    });
  });

  it('matches pages by normalized path and ignores query strings', () => {
    const before = makeReport({
      pages: [makePage({ requested: 'https://example.com/blog/post/?utm_source=old' })],
    });
    const after = makeReport({
      pages: [
        makePage({
          requested: 'https://example.com/blog/post',
          noindex: true,
          canonical: {
            href: 'https://example.com/blog/post',
            sameHost: true,
            selfReferencing: true,
          },
        }),
      ],
    });
    const diff = compareReports(before, after);
    expect(diff.pageChanges).toHaveLength(1);
    expect(diff.pageChanges[0]?.url).toBe('/blog/post');
    expect(diff.pageChanges[0]?.field).toBe('noindex');
  });

  it('reports missing and new pages as coverage changes', () => {
    const before = makeReport({
      pages: [makePage({ requested: 'https://example.com/old' })],
    });
    const after = makeReport({
      pages: [makePage({ requested: 'https://example.com/new' })],
    });
    const diff = compareReports(before, after);
    expect(diff.pageChanges).toEqual([
      {
        url: '/new',
        field: 'status',
        classification: 'COVERAGE_GAINED',
        from: 'missing',
        to: 'present',
        reason:
          'Page was absent from the baseline report and is now present; comparison coverage increased.',
      },
      {
        url: '/old',
        field: 'status',
        classification: 'COVERAGE_LOST',
        from: 'present',
        to: 'missing',
        reason:
          'Page was present in the baseline report but absent from the current report; coverage was lost.',
      },
    ]);
  });

  it('reports an unavailable observed field as coverage lost, not improved', () => {
    const before = makeReport({
      pages: [makePage({ requested: 'https://example.com/gone', noindex: false })],
    });
    const after = makeReport({
      pages: [makePage({ requested: 'https://example.com/gone', noindex: undefined })],
    });
    const diff = compareReports(before, after);
    const noindex = diff.pageChanges.find((entry) => entry.field === 'noindex');
    expect(noindex?.classification).toBe('COVERAGE_LOST');
    expect(noindex?.from).toBe('false');
    expect(noindex?.to).toBe('unavailable');
  });

  it('classifies status, challenge, ad-script and analytics loss as regressions', () => {
    const before = makeReport({
      pages: [
        makePage({
          requested: 'https://example.com/a',
          status: 200,
          challenge: false,
          adsenseScript: true,
          ga4Ids: ['G-1'],
          gtmIds: [],
        }),
      ],
    });
    const after = makeReport({
      pages: [
        makePage({
          requested: 'https://example.com/a',
          status: 500,
          challenge: true,
          adsenseScript: false,
          ga4Ids: [],
          gtmIds: [],
        }),
      ],
    });
    const diff = compareReports(before, after);
    const fields = new Map(diff.pageChanges.map((entry) => [entry.field, entry]));
    expect(fields.get('status')?.classification).toBe('REGRESSION');
    expect(fields.get('challenge')?.classification).toBe('REGRESSION');
    expect(fields.get('ad-script')?.classification).toBe('REGRESSION');
    expect(fields.get('analytics-presence')?.classification).toBe('REGRESSION');
  });

  it('sorts page changes deterministically by path then field order', () => {
    const before = makeReport({
      pages: [
        makePage({ requested: 'https://example.com/z', noindex: false }),
        makePage({ requested: 'https://example.com/a', noindex: false }),
      ],
    });
    const after = makeReport({
      pages: [
        makePage({ requested: 'https://example.com/a', noindex: true, challenge: true }),
        makePage({ requested: 'https://example.com/z', noindex: true }),
      ],
    });
    const diff = compareReports(before, after);
    expect(diff.pageChanges.map((entry) => `${entry.url}:${entry.field}`)).toEqual([
      '/a:noindex',
      '/a:challenge',
      '/z:noindex',
    ]);
  });
});

describe('compareReports bot changes', () => {
  it('classifies Googlebot true to false as a regression', () => {
    const bots = (googlebot: boolean, bingbot: boolean): readonly DiffableBot[] => [
      { bot: 'Googlebot', allowedHome: googlebot },
      { bot: 'Bingbot', allowedHome: bingbot },
    ];
    const diff = compareReports(
      makeReport({ bots: bots(true, true) }),
      makeReport({ bots: bots(false, true) }),
    );
    expect(diff.botChanges).toEqual([
      {
        bot: 'Googlebot',
        from: true,
        to: false,
        classification: 'REGRESSION',
      },
    ]);
  });

  it('classifies boolean, null and missing bot transitions', () => {
    const beforeBots: readonly DiffableBot[] = [
      { bot: 'Bingbot', allowedHome: false },
      { bot: 'ClaudeBot', allowedHome: null },
      { bot: 'GPTBot', allowedHome: true },
      { bot: 'Googlebot', allowedHome: true },
      { bot: 'MissingLaterBot', allowedHome: true },
    ];
    const afterBots: readonly DiffableBot[] = [
      { bot: 'Bingbot', allowedHome: true },
      { bot: 'ClaudeBot', allowedHome: true },
      { bot: 'GPTBot', allowedHome: null },
      { bot: 'Googlebot', allowedHome: true },
      { bot: 'NewBot', allowedHome: false },
    ];
    const diff = compareReports(makeReport({ bots: beforeBots }), makeReport({ bots: afterBots }));
    expect(diff.botChanges).toEqual([
      { bot: 'Bingbot', from: false, to: true, classification: 'IMPROVEMENT' },
      { bot: 'ClaudeBot', from: null, to: true, classification: 'COVERAGE_GAINED' },
      { bot: 'GPTBot', from: true, to: null, classification: 'COVERAGE_LOST' },
      { bot: 'MissingLaterBot', from: true, to: null, classification: 'COVERAGE_LOST' },
      { bot: 'NewBot', from: null, to: false, classification: 'COVERAGE_GAINED' },
    ]);
  });

  it('omits unchanged bots and keeps alphabetical ordering', () => {
    const bots: readonly DiffableBot[] = DEFAULT_BOTS.map((entry) =>
      entry.bot === 'YandexBot' ? { ...entry, allowedHome: false } : entry,
    );
    const diff = compareReports(makeReport(), makeReport({ bots }));
    expect(diff.botChanges).toEqual([
      { bot: 'YandexBot', from: true, to: false, classification: 'REGRESSION' },
    ]);
  });
});

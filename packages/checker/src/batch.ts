import type { CheckReport } from './report.ts';

/**
 * Pure batch aggregation over completed CheckReports. No I/O; deterministic given reports
 * and an optional generatedAt timestamp.
 */

export type BatchSummaryRow = {
  target: string;
  domain: string;
  checkedAt: string;
  profile: string;
  effectiveProfile: string;
  coverage: CheckReport['coverage'];
  pass: number;
  warn: number;
  fail: number;
  unknown: number;
  notApplicable: number;
  attention: number;
  requestsUsed: number;
};

export type BatchSummary = {
  schemaVersion: '1';
  generatedAt: string;
  reportCount: number;
  coverage: 'complete' | 'partial' | 'blocked' | 'unreachable' | 'empty';
  totals: {
    pass: number;
    warn: number;
    fail: number;
    unknown: number;
    notApplicable: number;
    attention: number;
    requestsUsed: number;
  };
  rows: BatchSummaryRow[];
};

function countResults(report: CheckReport) {
  let pass = 0;
  let warn = 0;
  let fail = 0;
  let unknown = 0;
  let notApplicable = 0;
  for (const result of report.results) {
    if (result.status === 'PASS') pass += 1;
    else if (result.status === 'WARN') warn += 1;
    else if (result.status === 'FAIL') fail += 1;
    else if (result.status === 'UNKNOWN') unknown += 1;
    else if (result.status === 'NOT_APPLICABLE') notApplicable += 1;
  }
  return { pass, warn, fail, unknown, notApplicable };
}

export function summarizeBatch(
  reports: readonly CheckReport[],
  opts: { generatedAt?: string } = {},
): BatchSummary {
  const rows: BatchSummaryRow[] = reports
    .map((report) => {
      const counts = countResults(report);
      return {
        target: report.target,
        domain: report.domain,
        checkedAt: report.checkedAt,
        profile: report.profile,
        effectiveProfile: report.effectiveProfile,
        coverage: report.coverage,
        ...counts,
        attention: counts.warn + counts.fail,
        requestsUsed: report.requestsUsed,
      };
    })
    .sort((a, b) => a.domain.localeCompare(b.domain) || a.target.localeCompare(b.target));

  const totals = {
    pass: 0,
    warn: 0,
    fail: 0,
    unknown: 0,
    notApplicable: 0,
    attention: 0,
    requestsUsed: 0,
  };
  for (const row of rows) {
    totals.pass += row.pass;
    totals.warn += row.warn;
    totals.fail += row.fail;
    totals.unknown += row.unknown;
    totals.notApplicable += row.notApplicable;
    totals.attention += row.attention;
    totals.requestsUsed += row.requestsUsed;
  }

  let coverage: BatchSummary['coverage'];
  if (rows.length === 0) coverage = 'empty';
  else if (rows.some((row) => row.coverage === 'blocked')) coverage = 'blocked';
  else if (rows.some((row) => row.coverage === 'unreachable')) coverage = 'unreachable';
  else if (rows.some((row) => row.coverage === 'partial')) coverage = 'partial';
  else coverage = 'complete';

  return {
    schemaVersion: '1',
    generatedAt: opts.generatedAt ?? new Date().toISOString(),
    reportCount: rows.length,
    coverage,
    totals,
    rows,
  };
}

function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  const raw = String(value);
  const text = typeof value === 'string' && /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function csvRow(values: readonly (string | number | null | undefined)[]): string {
  return values.map(csvCell).join(',');
}

const BATCH_CSV_HEADER = [
  'target',
  'domain',
  'checked_at',
  'profile',
  'effective_profile',
  'coverage',
  'pass',
  'warn',
  'fail',
  'unknown',
  'not_applicable',
  'attention',
  'requests_used',
] as const;

export function batchSummaryToCsv(summary: BatchSummary): string {
  const lines = [csvRow(BATCH_CSV_HEADER)];
  for (const row of summary.rows) {
    lines.push(
      csvRow([
        row.target,
        row.domain,
        row.checkedAt,
        row.profile,
        row.effectiveProfile,
        row.coverage,
        row.pass,
        row.warn,
        row.fail,
        row.unknown,
        row.notApplicable,
        row.attention,
        row.requestsUsed,
      ]),
    );
  }
  return `${lines.join('\n')}\n`;
}

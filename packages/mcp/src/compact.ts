/**
 * Compact, size-bounded JSON projections of CrawlVet results.
 *
 * Every MCP tool response is kept under the hard character budget so agents with
 * small context windows can call the tools repeatedly without exhausting context.
 * `compactJsonString` is the final guarantee: it deterministically shrinks string
 * and array sizes until the serialized JSON fits the requested limit.
 */
import type {
  AdsAnalysis,
  CheckReport,
  RobotsAnalysis,
  RobotsDecisionTrace,
} from '@crawlvet/checker';
import type { ReportDiff } from '@crawlvet/diff';
import type { FixPlaybook } from '@crawlvet/playbooks';

/** Target text budget for a single tool payload (characters of JSON). */
export const MAX_TOOL_TEXT_CHARS = 5800;

/** Hard ceiling for any serialized MCP response, including JSON-RPC envelope. */
export const MAX_RESPONSE_CHARS = 6400;

export function compactText(text: string, maxLength: number): string {
  const singleLine = text.replace(/\s+/g, ' ').trim();
  if (singleLine.length <= maxLength) {
    return singleLine;
  }
  if (maxLength <= 1) {
    return singleLine.slice(0, Math.max(0, maxLength));
  }
  return `${singleLine.slice(0, maxLength - 1)}\u2026`;
}

function shrinkValue(value: unknown, maxString: number, maxArray: number, depth: number): unknown {
  if (typeof value === 'string') {
    if (value.length <= maxString) {
      return value;
    }
    if (maxString <= 1) {
      return value.slice(0, Math.max(0, maxString));
    }
    return `${value.slice(0, maxString - 1)}\u2026`;
  }
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) {
    return value;
  }
  if (value === undefined) {
    return null;
  }
  if (depth >= 8) {
    return '[depth]';
  }
  if (Array.isArray(value)) {
    return value
      .slice(0, maxArray)
      .map((item) => shrinkValue(item, maxString, maxArray, depth + 1));
  }
  if (typeof value === 'object') {
    const output: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (entry === undefined) {
        continue;
      }
      output[key] = shrinkValue(entry, maxString, maxArray, depth + 1);
    }
    return output;
  }
  return String(value);
}

/**
 * Serialize `value` as compact JSON whose length never exceeds `limit` characters.
 * Shrinks strings first, then arrays, and finally falls back to a minimal marker.
 */
export function compactJsonString(value: unknown, limit: number = MAX_TOOL_TEXT_CHARS): string {
  const direct = JSON.stringify(value);
  if (typeof direct === 'string' && direct.length <= limit) {
    return direct;
  }
  const maxArrays = [60, 40, 24, 16, 10, 6, 4, 2];
  const maxStrings = [240, 180, 130, 96, 70, 48, 32, 20, 12, 6];
  for (const maxArray of maxArrays) {
    for (const maxString of maxStrings) {
      const candidate = JSON.stringify(shrinkValue(value, maxString, maxArray, 0));
      if (candidate.length <= limit) {
        return candidate;
      }
    }
  }
  const minimal = '{"truncated":true}';
  if (minimal.length <= limit) {
    return minimal;
  }
  return '{}';
}

export interface CompactCheck {
  id: number;
  key: string;
  status: string;
  detail?: string;
  reason?: string;
}

export interface CompactBot {
  bot: string;
  group: string;
  allow: boolean | null;
}

export interface CompactCheckReport {
  snapshotId?: string;
  target: string;
  profile: string;
  checkSetVersion: string;
  checkedAt: string;
  coverage: string;
  counts: {
    pass: number;
    warn: number;
    fail: number;
    unknown: number;
    notApplicable: number;
    observed: number;
    attention: number;
  };
  requests: { used: number; max: number };
  checks: CompactCheck[];
  bots: CompactBot[];
  llmsTxt?: { status: string; title?: string; linkCount?: number };
  timing?: { serverTtfbMs?: number; totalTtfbMs?: number };
}

function detailBudget(status: string): number {
  switch (status) {
    case 'FAIL':
    case 'WARN':
      return 240;
    case 'UNKNOWN':
      return 160;
    case 'PASS':
      return 80;
    default:
      return 0;
  }
}

export function compactCheckReport(report: CheckReport, snapshotId?: string): CompactCheckReport {
  const results = Array.isArray(report.results) ? report.results : [];
  const pass = report.summary?.pass ?? results.filter((r) => r.status === 'PASS').length;
  const warn = report.summary?.warn ?? results.filter((r) => r.status === 'WARN').length;
  const fail = report.summary?.fail ?? results.filter((r) => r.status === 'FAIL').length;
  const unknown = report.summary?.unknown ?? results.filter((r) => r.status === 'UNKNOWN').length;
  const notApplicable =
    report.summary?.notApplicable ?? results.filter((r) => r.status === 'NOT_APPLICABLE').length;
  const observed = report.summary?.observed ?? pass + warn + fail;
  const attention = report.summary?.attention ?? warn + fail;

  const checks: CompactCheck[] = [];
  for (const result of results) {
    const budget = detailBudget(result.status);
    const joined = Array.isArray(result.evidence) ? result.evidence.join('; ') : '';
    const detail = budget > 0 && joined !== '' ? compactText(joined, budget) : undefined;
    const check: CompactCheck = {
      id: result.id,
      key: result.key,
      status: result.status,
      ...(detail !== undefined ? { detail } : {}),
      ...(result.unknownReason !== undefined ? { reason: result.unknownReason } : {}),
    };
    checks.push(check);
  }

  const rawBots = Array.isArray(report.robots?.bots) ? report.robots.bots : [];
  const bots: CompactBot[] = rawBots.map((entry) => ({
    bot: entry.bot,
    group: entry.group,
    allow: entry.allowedHome,
  }));

  const compact: CompactCheckReport = {
    ...(snapshotId !== undefined ? { snapshotId } : {}),
    target: report.target,
    profile: report.effectiveProfile ?? report.profile,
    checkSetVersion: report.checkSetVersion,
    checkedAt: report.checkedAt,
    coverage: report.coverage,
    counts: { pass, warn, fail, unknown, notApplicable, observed, attention },
    requests: {
      used: report.requestsUsed,
      max: report.maxRequests,
    },
    checks,
    bots,
  };

  const llms = report.llmsTxt;
  if (llms !== undefined && typeof llms.status === 'string') {
    compact.llmsTxt = {
      status: llms.status,
      ...(llms.title !== undefined ? { title: compactText(llms.title, 100) } : {}),
      ...(llms.linkCount !== undefined ? { linkCount: llms.linkCount } : {}),
    };
  }

  const timing = report.timing;
  if (
    timing !== undefined &&
    (timing.serverTtfbMs !== undefined || timing.totalTtfbMs !== undefined)
  ) {
    compact.timing = {
      ...(timing.serverTtfbMs !== undefined
        ? { serverTtfbMs: Math.round(timing.serverTtfbMs) }
        : {}),
      ...(timing.totalTtfbMs !== undefined ? { totalTtfbMs: Math.round(timing.totalTtfbMs) } : {}),
    };
  }

  return compact;
}

const MAX_ROBOTS_TRACES = 40;

export function compactRobotsAnalysis(
  analysis: RobotsAnalysis,
  paths?: readonly string[],
  explain = false,
): unknown {
  if (!analysis.ok) {
    return { ok: false, reason: compactText(analysis.reason, 240) };
  }
  const base: Record<string, unknown> = {
    ok: true,
    ...(paths !== undefined && paths.length > 0 ? { paths: [...paths] } : {}),
    bots: analysis.bots.map((entry) => ({
      bot: entry.bot,
      group: entry.group,
      allowHome: entry.allowedHome,
      ...(entry.allowedPaths !== undefined ? { allowPaths: entry.allowedPaths } : {}),
    })),
    warnings: analysis.warnings.slice(0, 20).map((warning) => compactText(warning, 160)),
    sitemaps: analysis.sitemaps.slice(0, 20),
  };
  if (explain) {
    const rawTraces: readonly RobotsDecisionTrace[] = Array.isArray(analysis.traces)
      ? analysis.traces
      : [];
    const shown = rawTraces.slice(0, MAX_ROBOTS_TRACES);
    base['traces'] = shown.map((trace) => ({
      bot: trace.bot,
      path: compactText(trace.path, 120),
      allowed: trace.allowed,
      matchedGroup: trace.matchedGroup,
      matchedGroupLine: trace.matchedGroupLine,
      winningRule:
        trace.winningRule !== null
          ? {
              directive: trace.winningRule.directive,
              pattern: compactText(trace.winningRule.pattern, 120),
              line: trace.winningRule.line,
            }
          : null,
      reason: trace.reason,
    }));
    if (rawTraces.length > shown.length) {
      base['tracesTruncated'] = true;
    }
  }
  return base;
}

export function compactAdsAnalysis(analysis: AdsAnalysis): unknown {
  if (!analysis.ok) {
    return { ok: false, reason: compactText(analysis.reason, 240) };
  }
  const shown = Math.min(analysis.issues.length, 30);
  return {
    ok: true,
    counts: {
      direct: analysis.direct,
      reseller: analysis.reseller,
      directives: analysis.directives,
      problems: analysis.problems,
    },
    issuesShown: shown,
    issuesTruncated: analysis.problems > shown,
    issues: analysis.issues.slice(0, 30).map((issue) => ({
      line: issue.line,
      message: compactText(issue.message, 160),
    })),
  };
}

export function compactReportDiff(
  diff: ReportDiff,
  extra?: { beforeSnapshotId?: string; afterSnapshotId?: string },
): Record<string, unknown> {
  return {
    schemaVersion: diff.schemaVersion,
    ...(extra?.beforeSnapshotId !== undefined ? { beforeSnapshotId: extra.beforeSnapshotId } : {}),
    ...(extra?.afterSnapshotId !== undefined ? { afterSnapshotId: extra.afterSnapshotId } : {}),
    ...(diff.label !== undefined ? { label: diff.label } : {}),
    comparable: diff.comparable,
    reason: diff.reason,
    domain: diff.domain,
    beforeCheckedAt: diff.beforeCheckedAt,
    afterCheckedAt: diff.afterCheckedAt,
    summary: diff.summary,
    changes: diff.changes
      .filter((change) => change.classification !== 'UNCHANGED')
      .map((change) => ({
        id: change.checkId,
        key: change.key,
        classification: change.classification,
        from: change.from,
        to: change.to,
        reason: compactText(change.reason, 160),
      })),
    pageChanges: diff.pageChanges.slice(0, 20).map((change) => ({
      url: change.url,
      field: change.field,
      classification: change.classification,
      from: change.from,
      to: change.to,
    })),
    botChanges: diff.botChanges.slice(0, 12).map((change) => ({
      bot: change.bot,
      classification: change.classification,
      from: change.from,
      to: change.to,
    })),
  };
}

export function compactPlaybook(playbook: FixPlaybook): unknown {
  return {
    checkId: playbook.checkId,
    key: playbook.key,
    title: playbook.title,
    domain: playbook.domain,
    verificationDays: playbook.verificationDays,
    why: playbook.why,
    steps: playbook.steps.map((step) => ({ platform: step.platform, text: step.text })),
    expectedSignal: playbook.expectedSignal,
    rollback: playbook.rollback,
  };
}

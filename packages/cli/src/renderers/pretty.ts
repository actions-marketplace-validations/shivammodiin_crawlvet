/**
 * Human-readable terminal renderers. Deterministic, plain text when colors are off,
 * and safe to pipe into logs.
 */

import type { FixPlaybook } from '@crawlvet/playbooks';
import type { Colors } from '../color.ts';
import { createColors, statusColor } from '../color.ts';
import {
  type BotDecision,
  type CliAdsAnalysis,
  type CliBotEntry,
  type CliDiff,
  type CliReport,
  type CliRobotsAnalysis,
  type CliRobotsTrace,
  countStatuses,
  explainHintForId,
  reportCheckTotal,
  sanitizeTerminalText,
} from '../normalize.ts';

export interface PrettyReportOptions {
  colors?: Colors;
  explain?: boolean;
  quiet?: boolean;
}

function defaultColors(colors?: Colors): Colors {
  return colors ?? createColors(false);
}

function wrapText(text: string, width: number, indent: string): string[] {
  const words = text.split(/\s+/).filter((word) => word.length > 0);
  if (words.length === 0) {
    return [];
  }
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (current === '') {
      current = word;
    } else if (current.length + 1 + word.length <= width) {
      current = `${current} ${word}`;
    } else {
      lines.push(`${indent}${current}`);
      current = word;
    }
  }
  if (current !== '') {
    lines.push(`${indent}${current}`);
  }
  return lines;
}

function formatDecision(decision: BotDecision, colors: Colors): string {
  switch (decision) {
    case 'allow':
      return colors.green('allow');
    case 'block':
      return colors.red('block');
    default:
      return colors.magenta('unknown');
  }
}

function botGroups(entries: readonly CliBotEntry[]): { label: string; entries: CliBotEntry[] }[] {
  const order = ['Search/Ad', 'AI Search', 'AI Training', 'Other'];
  return order
    .map((label) => ({
      label,
      entries: entries.filter((entry) => entry.group === label),
    }))
    .filter((group) => group.entries.length > 0);
}

function renderBotMatrix(
  entries: readonly CliBotEntry[],
  colors: Colors,
  paths?: readonly string[],
): string[] {
  if (entries.length === 0) {
    return ['  Bot matrix unavailable (no bot data in report).'];
  }
  const lines: string[] = [];
  for (const group of botGroups(entries)) {
    lines.push(`  ${colors.bold(group.label)}`);
    const width = Math.max(
      ...group.entries.map((entry) => sanitizeTerminalText(entry.bot).length),
      10,
    );
    for (const entry of group.entries) {
      const padded = sanitizeTerminalText(entry.bot).padEnd(width + 2, ' ');
      let detail: string;
      const usesPaths =
        entry.pathDecisions !== undefined && paths !== undefined && paths.length > 0;
      if (usesPaths && entry.pathDecisions !== undefined) {
        detail = paths
          .map(
            (path) =>
              `${sanitizeTerminalText(path)} ${formatDecision(entry.pathDecisions?.[path] ?? 'unknown', colors)}`,
          )
          .join('  ');
      } else {
        detail = formatDecision(entry.decision, colors);
      }
      lines.push(`    ${padded}${detail}`);
    }
  }
  return lines;
}

function renderTimingLine(report: CliReport): string | undefined {
  const timing = report.timing;
  if (timing === undefined) {
    return undefined;
  }
  const server = timing.serverTtfbMs;
  const total = timing.totalTtfbMs;
  if (server !== undefined && total !== undefined) {
    const handshake = Math.max(0, total - server);
    const share = total > 0 ? Math.round((handshake / total) * 100) : 0;
    return `Timing: post-TLS TTFB ${Math.round(server)} ms / total TTFB ${Math.round(total)} ms (handshake share ${share}%)`;
  }
  if (server !== undefined) {
    return `Timing: post-TLS TTFB ${Math.round(server)} ms`;
  }
  if (total !== undefined) {
    return `Timing: total TTFB ${Math.round(total)} ms`;
  }
  return undefined;
}

function renderAttentionLines(report: CliReport, colors: Colors, explain: boolean): string[] {
  const attention = report.results
    .filter((result) => result.status === 'FAIL' || result.status === 'WARN')
    .slice()
    .sort((a, b) => {
      if (a.status !== b.status) {
        return a.status === 'FAIL' ? -1 : 1;
      }
      return a.id - b.id;
    });

  if (attention.length === 0) {
    const counts = countStatuses(report.results);
    if (counts.unknown > 0) {
      return ['  Completed with incomplete evidence.'];
    }
    return ['  All applicable checks passed.'];
  }
  const lines: string[] = [];
  for (const result of attention) {
    const paint = statusColor(colors, result.status);
    lines.push(
      `  ${colors.bold(`#${result.id} ${sanitizeTerminalText(result.key)}`)}  ${paint(result.status)}  ${sanitizeTerminalText(result.title)}`,
    );
    lines.push(...wrapText(sanitizeTerminalText(result.evidence), 100, '      '));
    if (explain) {
      const hint = explainHintForId(result.id);
      if (hint !== undefined) {
        lines.push(`      ${colors.cyan('Why:')}`);
        lines.push(...wrapText(hint.why, 100, '        '));
        lines.push(`      ${colors.cyan('Expected signal:')}`);
        lines.push(...wrapText(hint.expectedSignal, 100, '        '));
        lines.push(`      ${colors.cyan('Rollback:')}`);
        lines.push(...wrapText(hint.rollback, 100, '        '));
      }
    }
  }
  return lines;
}

export function renderPrettyReport(report: CliReport, options: PrettyReportOptions = {}): string {
  const colors = defaultColors(options.colors);
  const counts = countStatuses(report.results);
  const unknowns = report.results.filter((result) => result.status === 'UNKNOWN');

  if (options.quiet === true) {
    const quietLines: string[] = [];
    if (counts.attention > 0) {
      quietLines.push(...renderAttentionLines(report, colors, options.explain === true));
    }
    if (unknowns.length > 0) {
      quietLines.push(
        colors.magenta(
          `Completed with incomplete evidence (${unknowns.length} could not check; UNKNOWN is never PASS).`,
        ),
      );
      for (const result of unknowns) {
        const reason =
          result.reason !== undefined ? `reason=${sanitizeTerminalText(result.reason)} ` : '';
        quietLines.push(
          `  #${result.id} ${sanitizeTerminalText(result.key)}  ${colors.magenta('UNKNOWN')}  ${reason}- ${sanitizeTerminalText(result.evidence)}`,
        );
      }
    }
    return quietLines.length === 0 ? '' : `${quietLines.join('\n')}\n`;
  }

  const total = reportCheckTotal(report.results);
  const lines: string[] = [];

  const target = report.target === '' ? '(unknown target)' : sanitizeTerminalText(report.target);
  lines.push(
    colors.bold(
      `CrawlVet ${sanitizeTerminalText(report.checkSetVersion)} \u00b7 ${target} \u00b7 profile=${sanitizeTerminalText(report.effectiveProfile)} \u00b7 ` +
        `Observed ${counts.observed}/${total} \u00b7 ${counts.attention} need attention \u00b7 ` +
        `${counts.unknown} could not check \u00b7 ${counts.notApplicable} N/A \u00b7 ` +
        `req ${report.requestsUsed}/${report.maxRequests}`,
    ),
  );
  if (counts.unknown > 0) {
    lines.push(
      colors.magenta(
        `Completed with incomplete evidence (${counts.unknown} could not check; UNKNOWN is never PASS).`,
      ),
    );
  }
  lines.push('');

  lines.push(colors.bold(`Attention (${counts.attention})`));
  lines.push(...renderAttentionLines(report, colors, options.explain === true));
  lines.push('');

  lines.push(colors.bold(`10-Bot robots.txt Matrix (${report.bots.length})`));
  lines.push(...renderBotMatrix(report.bots, colors));
  lines.push('');

  if (report.llmsTxt !== undefined) {
    const llms = report.llmsTxt;
    const extras: string[] = [];
    if (llms.title !== undefined) {
      extras.push(`"${sanitizeTerminalText(llms.title)}"`);
    }
    if (llms.linkCount !== undefined) {
      extras.push(`${llms.linkCount} links`);
    }
    const suffix = extras.length > 0 ? ` (${extras.join(', ')})` : '';
    lines.push(colors.bold('/llms.txt'));
    lines.push(`  Status: ${sanitizeTerminalText(llms.status)}${suffix}`);
    lines.push('');
  }

  const timingLine = renderTimingLine(report);
  if (timingLine !== undefined) {
    lines.push(colors.bold('Timing'));
    lines.push(`  ${timingLine}`);
    lines.push('');
  }

  lines.push(colors.bold(`Could Not Check (${unknowns.length})`));
  if (unknowns.length === 0) {
    lines.push('  Nothing was skipped; UNKNOWN is never PASS.');
  } else {
    for (const result of unknowns) {
      const reason =
        result.reason !== undefined ? `reason=${sanitizeTerminalText(result.reason)} ` : '';
      lines.push(
        `  #${result.id} ${sanitizeTerminalText(result.key)}  ${colors.magenta('UNKNOWN')}  ${reason}- ${sanitizeTerminalText(result.evidence)}`,
      );
    }
    lines.push('  UNKNOWN is never PASS.');
  }
  lines.push('');

  const hintIds: number[] = [];
  const orderedAttention = report.results
    .filter((result) => result.status === 'FAIL')
    .concat(report.results.filter((result) => result.status === 'WARN'));
  for (const result of orderedAttention) {
    if (hintIds.length >= 3) {
      break;
    }
    if (!hintIds.includes(result.id)) {
      hintIds.push(result.id);
    }
  }
  if (hintIds.length > 0) {
    lines.push(colors.bold('Next fix playbooks'));
    for (const id of hintIds) {
      lines.push(`  Run: crawlvet playbook ${id}`);
    }
    lines.push('');
  }

  return `${lines.join('\n').replace(/\n+$/, '')}\n`;
}

function diffKindColor(kind: string, colors: Colors): (text: string) => string {
  switch (kind) {
    case 'REGRESSION':
    case 'COVERAGE_LOST':
      return colors.red;
    case 'IMPROVEMENT':
    case 'COVERAGE_GAINED':
      return colors.green;
    case 'NOT_COMPARABLE':
      return colors.magenta;
    default:
      return colors.gray;
  }
}

function diffKindOrder(kind: string): number {
  switch (kind) {
    case 'REGRESSION':
      return 0;
    case 'COVERAGE_LOST':
      return 1;
    case 'NOT_COMPARABLE':
      return 2;
    case 'IMPROVEMENT':
      return 3;
    case 'COVERAGE_GAINED':
      return 4;
    default:
      return 5;
  }
}

export function renderPrettyDiff(
  diff: CliDiff,
  options: { colors?: Colors; quiet?: boolean; explain?: boolean } = {},
): string {
  const colors = defaultColors(options.colors);
  const explain = options.explain === true;
  const changed = diff.entries
    .filter((entry) => entry.kind !== 'UNCHANGED')
    .slice()
    .sort((a, b) => {
      const order = diffKindOrder(a.kind) - diffKindOrder(b.kind);
      return order !== 0 ? order : a.id - b.id;
    });

  const appendDiffExplain = (target: string[], entryId: number, kind: string): void => {
    if (!explain || (kind !== 'REGRESSION' && kind !== 'COVERAGE_LOST')) {
      return;
    }
    const hint = explainHintForId(entryId);
    if (hint === undefined) {
      return;
    }
    target.push(`    ${colors.cyan('Why:')}`);
    target.push(...wrapText(hint.why, 100, '      '));
    target.push(`    ${colors.cyan('Expected signal:')}`);
    target.push(...wrapText(hint.expectedSignal, 100, '      '));
    target.push(`    ${colors.cyan('Rollback:')}`);
    target.push(...wrapText(hint.rollback, 100, '      '));
  };

  if (options.quiet === true) {
    const quietLines: string[] = [];
    if (!diff.comparable) {
      quietLines.push(
        colors.magenta(
          `Not comparable: ${sanitizeTerminalText(diff.reason ?? 'UNKNOWN')} - reports cannot be compared check by check.`,
        ),
      );
    }
    for (const entry of changed) {
      const paint = diffKindColor(entry.kind, colors);
      const before = entry.before === '' ? '?' : sanitizeTerminalText(entry.before);
      const after = entry.after === '' ? '?' : sanitizeTerminalText(entry.after);
      quietLines.push(
        `${paint(`[${entry.kind}]`)} ${colors.bold(`#${entry.id} ${sanitizeTerminalText(entry.key)}`)}: ${before} \u2192 ${after}`,
      );
      if (entry.message !== undefined) {
        quietLines.push(...wrapText(sanitizeTerminalText(entry.message), 100, '    '));
      }
      appendDiffExplain(quietLines, entry.id, entry.kind);
    }
    for (const entry of diff.pageChanges) {
      const paint = diffKindColor(entry.kind, colors);
      quietLines.push(
        `  ${paint(`[${entry.kind}]`)} ${sanitizeTerminalText(entry.url)} ${colors.gray(`(${sanitizeTerminalText(entry.field)})`)}: ${sanitizeTerminalText(entry.from)} \u2192 ${sanitizeTerminalText(entry.to)}`,
      );
      if (entry.message !== undefined) {
        quietLines.push(...wrapText(sanitizeTerminalText(entry.message), 100, '      '));
      }
    }
    for (const entry of diff.botChanges) {
      const paint = diffKindColor(entry.kind, colors);
      quietLines.push(
        `  ${paint(`[${entry.kind}]`)} ${sanitizeTerminalText(entry.bot)}: ${sanitizeTerminalText(entry.from)} \u2192 ${sanitizeTerminalText(entry.to)}`,
      );
    }
    if (diff.policy !== undefined) {
      for (const item of diff.policy.ignoredFindings) {
        quietLines.push(
          `  ${colors.gray('[IGNORED]')} #${item.checkId} (${sanitizeTerminalText(item.originalStatus)}): ${sanitizeTerminalText(item.reason)}`,
        );
        for (const ev of item.evidence) {
          quietLines.push(...wrapText(`Evidence: ${sanitizeTerminalText(ev)}`, 100, '      '));
        }
      }
      for (const violation of diff.policy.expectationViolations) {
        quietLines.push(
          `  ${colors.red('[EXPECTATION]')} ${sanitizeTerminalText(violation.message)}`,
        );
      }
      for (const warning of diff.policy.coverageLossWarnings) {
        quietLines.push(`  ${colors.yellow('[COVERAGE]')} ${sanitizeTerminalText(warning)}`);
      }
      for (const note of diff.policy.unverifiedExpectations) {
        quietLines.push(`  ${colors.magenta('[UNVERIFIED]')} ${sanitizeTerminalText(note)}`);
      }
    }
    return quietLines.length === 0 ? '' : `${quietLines.join('\n')}\n`;
  }

  const lines: string[] = [];
  const headingParts = ['CrawlVet diff'];
  if (diff.label !== undefined) {
    headingParts.push(sanitizeTerminalText(diff.label));
  }
  if (diff.domain !== undefined) {
    headingParts.push(sanitizeTerminalText(diff.domain));
  } else if (diff.beforeTarget !== undefined || diff.afterTarget !== undefined) {
    headingParts.push(
      `${sanitizeTerminalText(diff.beforeTarget ?? 'before')} \u2192 ${sanitizeTerminalText(diff.afterTarget ?? 'after')}`,
    );
  }
  lines.push(colors.bold(headingParts.join(' \u00b7 ')));
  if (diff.beforeCheckedAt !== undefined || diff.afterCheckedAt !== undefined) {
    lines.push(
      colors.gray(
        `Before: ${sanitizeTerminalText(diff.beforeCheckedAt ?? '?')} \u00b7 After: ${sanitizeTerminalText(diff.afterCheckedAt ?? '?')}`,
      ),
    );
  }
  if (!diff.comparable) {
    lines.push(
      colors.magenta(
        `Not comparable: ${sanitizeTerminalText(diff.reason ?? 'UNKNOWN')} - reports cannot be compared check by check.`,
      ),
    );
  }
  const c = diff.counts;
  lines.push(
    `Summary: ${c.regression} regression \u00b7 ${c.improvement} improvement \u00b7 ` +
      `${c.coverageLost} coverage lost \u00b7 ${c.coverageGained} coverage gained \u00b7 ` +
      `${c.notComparable} not comparable \u00b7 ${c.unchanged} unchanged`,
  );
  lines.push('');

  if (changed.length === 0) {
    lines.push('No check status changes between the two reports.');
  } else {
    for (const entry of changed) {
      const paint = diffKindColor(entry.kind, colors);
      const before = entry.before === '' ? '?' : sanitizeTerminalText(entry.before);
      const after = entry.after === '' ? '?' : sanitizeTerminalText(entry.after);
      lines.push(
        `${paint(`[${entry.kind}]`)} ${colors.bold(`#${entry.id} ${sanitizeTerminalText(entry.key)}`)}: ${before} \u2192 ${after}`,
      );
      if (entry.message !== undefined) {
        lines.push(...wrapText(sanitizeTerminalText(entry.message), 100, '    '));
      }
      appendDiffExplain(lines, entry.id, entry.kind);
    }
  }

  if (diff.pageChanges.length > 0) {
    lines.push('');
    lines.push(colors.bold(`Page changes (${diff.pageChanges.length})`));
    for (const entry of diff.pageChanges) {
      const paint = diffKindColor(entry.kind, colors);
      lines.push(
        `  ${paint(`[${entry.kind}]`)} ${sanitizeTerminalText(entry.url)} ${colors.gray(`(${sanitizeTerminalText(entry.field)})`)}: ${sanitizeTerminalText(entry.from)} \u2192 ${sanitizeTerminalText(entry.to)}`,
      );
      if (entry.message !== undefined) {
        lines.push(...wrapText(sanitizeTerminalText(entry.message), 100, '      '));
      }
    }
  }

  if (diff.botChanges.length > 0) {
    lines.push('');
    lines.push(colors.bold(`Bot changes (${diff.botChanges.length})`));
    for (const entry of diff.botChanges) {
      const paint = diffKindColor(entry.kind, colors);
      lines.push(
        `  ${paint(`[${entry.kind}]`)} ${sanitizeTerminalText(entry.bot)}: ${sanitizeTerminalText(entry.from)} \u2192 ${sanitizeTerminalText(entry.to)}`,
      );
    }
  }

  if (diff.policy !== undefined) {
    const { ignoredFindings, expectationViolations, coverageLossWarnings, unverifiedExpectations } =
      diff.policy;
    if (
      ignoredFindings.length > 0 ||
      expectationViolations.length > 0 ||
      coverageLossWarnings.length > 0 ||
      unverifiedExpectations.length > 0
    ) {
      lines.push('');
      lines.push(colors.bold('Policy'));
      for (const item of ignoredFindings) {
        lines.push(
          `  ${colors.gray('[IGNORED]')} #${item.checkId} (${sanitizeTerminalText(item.originalStatus)}): ${sanitizeTerminalText(item.reason)}`,
        );
        for (const ev of item.evidence) {
          lines.push(...wrapText(`Evidence: ${sanitizeTerminalText(ev)}`, 100, '      '));
        }
      }
      for (const violation of expectationViolations) {
        lines.push(`  ${colors.red('[EXPECTATION]')} ${sanitizeTerminalText(violation.message)}`);
      }
      for (const warning of coverageLossWarnings) {
        lines.push(`  ${colors.yellow('[COVERAGE]')} ${sanitizeTerminalText(warning)}`);
      }
      for (const note of unverifiedExpectations) {
        lines.push(`  ${colors.magenta('[UNVERIFIED]')} ${sanitizeTerminalText(note)}`);
      }
    }
  }

  return `${lines.join('\n')}\n`;
}

function formatTraceReason(reason: string): string {
  const safe = sanitizeTerminalText(reason);
  if (safe === 'special_bot_ignores_wildcard') {
    return `${safe} (ignores User-agent: *)`;
  }
  return safe;
}

function renderRobotsTraceLines(traces: readonly CliRobotsTrace[], colors: Colors): string[] {
  if (traces.length === 0) {
    return ['  No decision trace entries available.'];
  }
  const lines: string[] = [];
  for (const trace of traces) {
    const decision = formatDecision(trace.allowed ? 'allow' : 'block', colors);
    const groupText =
      trace.matchedGroup !== null
        ? `User-agent: ${sanitizeTerminalText(trace.matchedGroup)}${trace.matchedGroupLine !== null ? ` (line ${trace.matchedGroupLine})` : ''}`
        : 'none';
    const ruleText =
      trace.winningRule !== null
        ? `${trace.winningRule.directive}: ${sanitizeTerminalText(trace.winningRule.pattern)} (line ${trace.winningRule.line})`
        : 'none';
    lines.push(
      `  ${colors.bold(sanitizeTerminalText(trace.bot))}  ${sanitizeTerminalText(trace.path)}  ${decision}  group=${groupText}  rule=${ruleText}  reason=${formatTraceReason(trace.reason)}`,
    );
  }
  return lines;
}

export function renderPrettyRobots(
  analysis: CliRobotsAnalysis,
  options: { colors?: Colors; quiet?: boolean; explain?: boolean } = {},
): string {
  const colors = defaultColors(options.colors);
  if (options.quiet === true) {
    const quietLines: string[] = [];
    if (options.explain === true && analysis.traces.length > 0) {
      quietLines.push(...renderRobotsTraceLines(analysis.traces, colors));
    }
    for (const warning of analysis.warnings) {
      quietLines.push(`  - ${sanitizeTerminalText(warning)}`);
    }
    if (quietLines.length === 0) {
      return '';
    }
    return `${quietLines.join('\n')}\n`;
  }
  const lines: string[] = [];
  lines.push(colors.bold('CrawlVet robots.txt analysis'));
  if (analysis.paths.length > 0) {
    lines.push(`Paths: ${analysis.paths.map((p) => sanitizeTerminalText(p)).join(', ')}`);
  }
  lines.push('');
  lines.push(colors.bold(`Bot matrix (${analysis.bots.length})`));
  lines.push(
    ...renderBotMatrix(
      analysis.bots,
      colors,
      analysis.paths.length > 0 ? analysis.paths : undefined,
    ),
  );

  if (options.explain === true) {
    lines.push('');
    lines.push(colors.bold(`Decision trace (${analysis.traces.length})`));
    lines.push(...renderRobotsTraceLines(analysis.traces, colors));
  }

  if (analysis.sitemaps.length > 0) {
    lines.push('');
    lines.push(colors.bold(`Sitemaps (${analysis.sitemaps.length})`));
    for (const sitemap of analysis.sitemaps) {
      lines.push(`  ${sanitizeTerminalText(sitemap)}`);
    }
  }
  if (analysis.warnings.length > 0) {
    lines.push('');
    lines.push(colors.bold(`Warnings (${analysis.warnings.length})`));
    for (const warning of analysis.warnings) {
      lines.push(`  - ${sanitizeTerminalText(warning)}`);
    }
  }
  return `${lines.join('\n')}\n`;
}

export function renderPrettyAds(
  analysis: CliAdsAnalysis,
  options: { colors?: Colors; quiet?: boolean } = {},
): string {
  const colors = defaultColors(options.colors);
  if (options.quiet === true) {
    if (analysis.issues.length === 0) {
      return '';
    }
    return `${analysis.issues
      .map((issue) => {
        const where = issue.line !== undefined ? `line ${issue.line} ` : '';
        const paint =
          issue.severity === 'error'
            ? colors.red
            : issue.severity === 'warning'
              ? colors.yellow
              : colors.gray;
        return `  ${where}[${paint(issue.severity)}] ${sanitizeTerminalText(issue.message)}`;
      })
      .join('\n')}\n`;
  }
  const lines: string[] = [];
  lines.push(colors.bold('CrawlVet ads.txt analysis'));
  const counts: string[] = [];
  if (analysis.totalLines !== undefined) {
    counts.push(`${analysis.totalLines} total`);
  }
  if (analysis.validLines !== undefined) {
    counts.push(`${colors.green(String(analysis.validLines))} valid`);
  }
  if (analysis.invalidLines !== undefined) {
    counts.push(`${colors.red(String(analysis.invalidLines))} invalid`);
  }
  if (analysis.duplicateLines !== undefined) {
    counts.push(`${analysis.duplicateLines} duplicate`);
  }
  if (counts.length > 0) {
    lines.push(`Lines: ${counts.join(' \u00b7 ')}`);
  }
  const records: string[] = [];
  if (analysis.direct !== undefined) {
    records.push(`${analysis.direct} DIRECT`);
  }
  if (analysis.reseller !== undefined) {
    records.push(`${analysis.reseller} RESELLER`);
  }
  if (analysis.directives !== undefined) {
    records.push(`${analysis.directives} directive`);
  }
  if (analysis.problems !== undefined) {
    records.push(`${colors.red(String(analysis.problems))} problem`);
  }
  if (records.length > 0) {
    lines.push(`Records: ${records.join(' \u00b7 ')}`);
  }
  lines.push('');
  lines.push(colors.bold(`Issues (${analysis.issues.length})`));
  if (analysis.issues.length === 0) {
    lines.push('  No issues found.');
  } else {
    for (const issue of analysis.issues) {
      const where = issue.line !== undefined ? `line ${issue.line} ` : '';
      const paint =
        issue.severity === 'error'
          ? colors.red
          : issue.severity === 'warning'
            ? colors.yellow
            : colors.gray;
      lines.push(`  ${where}[${paint(issue.severity)}] ${sanitizeTerminalText(issue.message)}`);
    }
  }
  if (analysis.variables.length > 0) {
    lines.push('');
    lines.push(colors.bold(`Variables (${analysis.variables.length})`));
    for (const variable of analysis.variables) {
      lines.push(`  ${sanitizeTerminalText(variable)}`);
    }
  }
  if (analysis.sitemaps.length > 0) {
    lines.push('');
    lines.push(colors.bold(`Sitemaps (${analysis.sitemaps.length})`));
    for (const sitemap of analysis.sitemaps) {
      lines.push(`  ${sanitizeTerminalText(sitemap)}`);
    }
  }
  return `${lines.join('\n')}\n`;
}

const PLATFORM_LABELS: Record<string, string> = {
  wordpress: 'WordPress',
  cloudflare: 'Cloudflare',
  generic: 'Generic',
};

export function renderPrettyPlaybook(
  playbook: FixPlaybook,
  options: { colors?: Colors } = {},
): string {
  const colors = defaultColors(options.colors);
  const lines: string[] = [];
  lines.push(colors.bold(`#${playbook.checkId} ${playbook.key} \u2014 ${playbook.title}`));
  lines.push(`Domain: ${playbook.domain} \u00b7 Re-check: T+${playbook.verificationDays} days`);
  lines.push('');
  lines.push(colors.bold('Why it matters'));
  lines.push(...wrapText(playbook.why, 100, '  '));
  lines.push('');
  lines.push(colors.bold('Steps'));
  playbook.steps.forEach((step, index) => {
    const label = PLATFORM_LABELS[step.platform] ?? step.platform;
    lines.push(...wrapText(`${index + 1}. [${label}] ${step.text}`, 100, '  '));
  });
  lines.push('');
  lines.push(colors.bold('Expected signal'));
  lines.push(...wrapText(playbook.expectedSignal, 100, '  '));
  lines.push('');
  lines.push(colors.bold('Rollback'));
  lines.push(...wrapText(playbook.rollback, 100, '  '));
  return `${lines.join('\n').trimEnd()}\n`;
}

export function renderPrettyPlaybooks(
  playbooks: readonly FixPlaybook[],
  options: { colors?: Colors } = {},
): string {
  if (playbooks.length === 0) {
    return 'No playbooks found.\n';
  }
  return `${playbooks
    .map((playbook) => renderPrettyPlaybook(playbook, options).trimEnd())
    .join('\n\n')}\n`;
}

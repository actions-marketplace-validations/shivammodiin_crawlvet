/**
 * GitHub-flavored Markdown renderers for step summaries, pull-request comments
 * and agency handoff documents.
 */
import type { FixPlaybook } from '@crawlvet/playbooks';
import { formatPlaybookMarkdown } from '@crawlvet/playbooks';
import {
  type BotDecision,
  type CliAdsAnalysis,
  type CliBotEntry,
  type CliDiff,
  type CliReport,
  type CliRobotsAnalysis,
  countStatuses,
  explainHintForId,
  reportCheckTotal,
} from '../normalize.ts';

/** Escape a value so it never breaks a Markdown table row or injects raw HTML. */
export function mdCell(value: string): string {
  return value
    .replace(/\r\n|\r|\n/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|')
    .replace(/`/g, '\\`')
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .trim();
}

function codeSpan(value: string): string {
  const cleaned = value
    .replace(/\r\n|\r|\n/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|')
    .replace(/`/g, '&#96;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return `\`${cleaned}\``;
}

function statusText(status: string): string {
  return status === 'NOT_APPLICABLE' ? 'N/A' : status;
}

function attentionStatus(status: string): string {
  return status === 'FAIL' || status === 'WARN' ? `**${status}**` : status;
}

function decisionLabel(decision: BotDecision): string {
  return decision;
}

function botMatrixTable(entries: readonly CliBotEntry[]): string[] {
  if (entries.length === 0) {
    return ['_Bot matrix unavailable (no bot data in report)._'];
  }
  const order = ['Search/Ad', 'AI Search', 'AI Training', 'Other'];
  const rows: string[] = [];
  for (const group of order) {
    for (const entry of entries.filter((item) => item.group === group)) {
      rows.push(`| ${group} | ${mdCell(entry.bot)} | ${decisionLabel(entry.decision)} |`);
    }
  }
  if (rows.length === 0) {
    return ['_Bot matrix unavailable (no bot data in report)._'];
  }
  return ['| Group | Bot | robots.txt |', '| --- | --- | --- |', ...rows];
}

export interface MarkdownReportOptions {
  explain?: boolean;
  title?: string;
  notes?: string;
}

export interface MarkdownDiffOptions {
  title?: string;
  notes?: string;
}

export interface MarkdownRobotsOptions {
  explain?: boolean;
}

function appendCustomMetadata(lines: string[], meta: { title?: string; notes?: string }): void {
  let emitted = false;
  if (meta.title !== undefined && meta.title.trim() !== '') {
    lines.push(`**Title:** ${mdCell(meta.title)}`);
    emitted = true;
  }
  if (meta.notes !== undefined && meta.notes.trim() !== '') {
    lines.push(`**Notes:** ${mdCell(meta.notes)}`);
    emitted = true;
  }
  if (emitted) {
    lines.push('');
  }
}

export function renderMarkdownReport(
  report: CliReport,
  options: MarkdownReportOptions = {},
): string {
  const counts = countStatuses(report.results);
  const total = reportCheckTotal(report.results);
  const target = report.target === '' ? '(unknown target)' : report.target;
  const lines: string[] = [];

  lines.push(`# CrawlVet Report \u2014 ${mdCell(target)}`);
  lines.push('');
  appendCustomMetadata(lines, options);
  lines.push('| Metric | Value |');
  lines.push('| --- | --- |');
  lines.push(`| Target | ${codeSpan(target.trim())} |`);
  lines.push(`| Profile | ${codeSpan(report.effectiveProfile)} |`);
  lines.push(`| Check set | ${mdCell(report.checkSetVersion)} |`);
  lines.push(`| Observed | ${counts.observed}/${total} |`);
  lines.push(`| Need attention | ${counts.attention} |`);
  lines.push(`| Could not check | ${counts.unknown} |`);
  lines.push(`| Not applicable | ${counts.notApplicable} |`);
  lines.push(`| Requests | ${report.requestsUsed}/${report.maxRequests} |`);
  lines.push('');

  if (counts.unknown > 0) {
    lines.push(
      `Status: Completed with incomplete evidence (${counts.unknown} check(s) could not be verified; \`UNKNOWN\` is never \`PASS\`).`,
    );
    lines.push('');
  }

  const attention = report.results
    .filter((result) => result.status === 'FAIL' || result.status === 'WARN')
    .slice()
    .sort((a, b) => {
      if (a.status !== b.status) {
        return a.status === 'FAIL' ? -1 : 1;
      }
      return a.id - b.id;
    });

  lines.push('## Needs attention');
  lines.push('');
  if (attention.length === 0) {
    lines.push(
      counts.unknown > 0 ? 'Completed with incomplete evidence.' : 'All applicable checks passed.',
    );
  } else {
    lines.push('| # | Check | Status | Evidence |');
    lines.push('| --- | --- | --- | --- |');
    for (const result of attention) {
      lines.push(
        `| ${result.id} | ${codeSpan(result.key)} ${mdCell(result.title)} | ${attentionStatus(result.status)} | ${mdCell(result.evidence)} |`,
      );
    }
    if (options.explain === true) {
      lines.push('');
      lines.push('### Fix hints');
      lines.push('');
      for (const result of attention) {
        const hint = explainHintForId(result.id);
        if (hint === undefined) {
          continue;
        }
        lines.push(`- **#${result.id} ${codeSpan(result.key)}**`);
        lines.push(`  - Why: ${mdCell(hint.why)}`);
        lines.push(`  - Expected signal: ${mdCell(hint.expectedSignal)}`);
        lines.push(`  - Rollback: ${mdCell(hint.rollback)}`);
      }
    }
  }
  lines.push('');

  lines.push('## 10-bot robots.txt matrix');
  lines.push('');
  lines.push(...botMatrixTable(report.bots));
  lines.push('');

  lines.push('## /llms.txt');
  lines.push('');
  if (report.llmsTxt === undefined) {
    lines.push('_No `/llms.txt` classification in this report._');
  } else {
    const extras: string[] = [];
    if (report.llmsTxt.title !== undefined) {
      extras.push(`"${report.llmsTxt.title}"`);
    }
    if (report.llmsTxt.linkCount !== undefined) {
      extras.push(`${report.llmsTxt.linkCount} links`);
    }
    const suffix = extras.length > 0 ? ` \u2014 ${mdCell(extras.join(', '))}` : '';
    lines.push(`Status: ${codeSpan(report.llmsTxt.status)}${suffix}`);
  }
  lines.push('');

  if (report.timing !== undefined) {
    const server = report.timing.serverTtfbMs;
    const totalTtfb = report.timing.totalTtfbMs;
    const parts: string[] = [];
    if (server !== undefined) {
      parts.push(`Post-TLS TTFB: ${Math.round(server)} ms`);
    }
    if (totalTtfb !== undefined) {
      parts.push(`Total TTFB: ${Math.round(totalTtfb)} ms`);
    }
    if (server !== undefined && totalTtfb !== undefined && totalTtfb > 0) {
      const share = Math.round((Math.max(0, totalTtfb - server) / totalTtfb) * 100);
      parts.push(`Handshake share: ${share}%`);
    }
    if (parts.length > 0) {
      lines.push('## Timing');
      lines.push('');
      lines.push(parts.join(' \u00b7 '));
      lines.push('');
    }
  }

  const unknowns = report.results.filter((result) => result.status === 'UNKNOWN');
  lines.push('<details>');
  lines.push(`<summary>Full results (${report.results.length} checks)</summary>`);
  lines.push('');
  lines.push('| # | Check | Domain | Status | Evidence |');
  lines.push('| --- | --- | --- | --- | --- |');
  for (const result of report.results) {
    const reason =
      result.status === 'UNKNOWN' && result.reason !== undefined ? ` (${result.reason})` : '';
    lines.push(
      `| ${result.id} | ${codeSpan(result.key)} ${mdCell(result.title)} | ${mdCell(result.domain)} | ${attentionStatus(statusText(result.status))} | ${mdCell(result.evidence + reason)} |`,
    );
  }
  lines.push('');
  lines.push('</details>');
  lines.push('');

  lines.push('## What non-JS HTTP checks cannot see');
  lines.push('');
  lines.push(
    `CrawlVet only makes polite, read-only HTTP requests. ${unknowns.length} check(s) could not be verified ` +
      'in this run (for example a WAF challenge, paywall, JavaScript-only rendering, or the request budget). ' +
      '`UNKNOWN` is never counted as `PASS`. Content that only exists after client-side rendering, ' +
      'authenticated areas, and scripts that only run in a real browser are outside the scope of these checks.',
  );
  lines.push('');

  return lines.join('\n');
}

export function renderMarkdownDiff(diff: CliDiff, options: MarkdownDiffOptions = {}): string {
  const lines: string[] = [];
  const title =
    diff.label !== undefined ? `# CrawlVet Diff \u2014 ${mdCell(diff.label)}` : '# CrawlVet Diff';
  lines.push(title);
  lines.push('');
  appendCustomMetadata(lines, options);
  if (diff.domain !== undefined) {
    lines.push(`Domain: ${codeSpan(diff.domain)}`);
    lines.push('');
  }
  if (diff.beforeCheckedAt !== undefined || diff.afterCheckedAt !== undefined) {
    lines.push(
      `Before: ${codeSpan(diff.beforeCheckedAt ?? '?')} \u2192 After: ${codeSpan(diff.afterCheckedAt ?? '?')}`,
    );
    lines.push('');
  }
  if (!diff.comparable) {
    lines.push(`**Not comparable:** ${mdCell(diff.reason ?? 'UNKNOWN')}`);
    lines.push('');
  }
  const c = diff.counts;
  lines.push('| Change | Count |');
  lines.push('| --- | --- |');
  lines.push(`| Regression | ${c.regression} |`);
  lines.push(`| Improvement | ${c.improvement} |`);
  lines.push(`| Coverage lost | ${c.coverageLost} |`);
  lines.push(`| Coverage gained | ${c.coverageGained} |`);
  lines.push(`| Not comparable | ${c.notComparable} |`);
  lines.push(`| Unchanged | ${c.unchanged} |`);
  lines.push('');

  const changed = diff.entries
    .filter((entry) => entry.kind !== 'UNCHANGED')
    .slice()
    .sort((a, b) => a.id - b.id);

  lines.push('## Changes');
  lines.push('');
  if (changed.length === 0) {
    lines.push('No check status changes between the two reports.');
  } else {
    lines.push('| # | Check | Change | Before | After | Detail |');
    lines.push('| --- | --- | --- | --- | --- | --- |');
    for (const entry of changed) {
      lines.push(
        `| ${entry.id} | ${codeSpan(entry.key)} ${mdCell(entry.title)} | ${entry.kind} | ${mdCell(entry.before)} | ${mdCell(entry.after)} | ${mdCell(entry.message ?? '')} |`,
      );
    }
  }
  lines.push('');

  if (diff.pageChanges.length > 0) {
    lines.push('## Page changes');
    lines.push('');
    lines.push('| Page | Field | Change | Before | After | Detail |');
    lines.push('| --- | --- | --- | --- | --- | --- |');
    for (const entry of diff.pageChanges) {
      lines.push(
        `| ${mdCell(entry.url)} | ${mdCell(entry.field)} | ${entry.kind} | ${mdCell(entry.from)} | ${mdCell(entry.to)} | ${mdCell(entry.message ?? '')} |`,
      );
    }
    lines.push('');
  }

  if (diff.botChanges.length > 0) {
    lines.push('## Bot changes');
    lines.push('');
    lines.push('| Bot | Change | Before | After |');
    lines.push('| --- | --- | --- | --- |');
    for (const entry of diff.botChanges) {
      lines.push(
        `| ${mdCell(entry.bot)} | ${entry.kind} | ${mdCell(entry.from)} | ${mdCell(entry.to)} |`,
      );
    }
    lines.push('');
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
      lines.push('## Policy');
      lines.push('');
      lines.push('_Raw check statuses and evidence are never mutated by config ignore rules._');
      lines.push('');
      if (ignoredFindings.length > 0) {
        lines.push('### Ignored findings');
        lines.push('');
        lines.push('| # | Status | Reason | Raw evidence |');
        lines.push('| --- | --- | --- | --- |');
        for (const item of ignoredFindings) {
          lines.push(
            `| ${item.checkId} | ${mdCell(item.originalStatus)} | ${mdCell(item.reason)} | ${mdCell(item.evidence.join('; '))} |`,
          );
        }
        lines.push('');
      }
      if (expectationViolations.length > 0) {
        lines.push('### Expectation violations');
        lines.push('');
        for (const violation of expectationViolations) {
          lines.push(`- **${mdCell(violation.kind)}:** ${mdCell(violation.message)}`);
        }
        lines.push('');
      }
      if (coverageLossWarnings.length > 0) {
        lines.push('### Coverage-loss warnings');
        lines.push('');
        for (const warning of coverageLossWarnings) {
          lines.push(`- ${mdCell(warning)}`);
        }
        lines.push('');
      }
      if (unverifiedExpectations.length > 0) {
        lines.push('### Unverified expectations');
        lines.push('');
        for (const note of unverifiedExpectations) {
          lines.push(`- ${mdCell(note)}`);
        }
        lines.push('');
      }
    }
  }

  return lines.join('\n');
}

export function renderMarkdownRobots(
  analysis: CliRobotsAnalysis,
  options: MarkdownRobotsOptions = {},
): string {
  const lines: string[] = [];
  lines.push('# CrawlVet robots.txt Analysis');
  lines.push('');
  if (analysis.paths.length > 0) {
    lines.push(`Paths: ${analysis.paths.map((path) => codeSpan(path)).join(', ')}`);
    lines.push('');
  }
  lines.push('## Bot matrix');
  lines.push('');
  lines.push(...botMatrixTable(analysis.bots));
  lines.push('');
  if (options.explain === true) {
    lines.push('## Decision trace');
    lines.push('');
    if (analysis.traces.length === 0) {
      lines.push('_No decision trace entries available._');
    } else {
      lines.push('| Bot | Path | Decision | Matched group | Winning rule | Reason |');
      lines.push('| --- | --- | --- | --- | --- | --- |');
      for (const trace of analysis.traces) {
        const groupCell =
          trace.matchedGroup !== null
            ? `${codeSpan(`User-agent: ${trace.matchedGroup}`)}${trace.matchedGroupLine !== null ? ` (line ${trace.matchedGroupLine})` : ''}`
            : 'none';
        const ruleCell =
          trace.winningRule !== null
            ? `${codeSpan(`${trace.winningRule.directive}: ${trace.winningRule.pattern}`)} (line ${trace.winningRule.line})`
            : 'none';
        lines.push(
          `| ${mdCell(trace.bot)} | ${codeSpan(trace.path)} | ${trace.allowed ? 'allow' : 'block'} | ${groupCell} | ${ruleCell} | ${codeSpan(trace.reason)} |`,
        );
      }
    }
    lines.push('');
  }
  if (analysis.sitemaps.length > 0) {
    lines.push('## Sitemaps');
    lines.push('');
    for (const sitemap of analysis.sitemaps) {
      lines.push(`- ${mdCell(sitemap)}`);
    }
    lines.push('');
  }
  if (analysis.warnings.length > 0) {
    lines.push('## Warnings');
    lines.push('');
    for (const warning of analysis.warnings) {
      lines.push(`- ${mdCell(warning)}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

export function renderMarkdownAds(analysis: CliAdsAnalysis): string {
  const lines: string[] = [];
  lines.push('# CrawlVet ads.txt Analysis');
  lines.push('');
  lines.push('| Metric | Count |');
  lines.push('| --- | --- |');
  if (analysis.totalLines !== undefined) {
    lines.push(`| Total lines | ${analysis.totalLines} |`);
  }
  if (analysis.validLines !== undefined) {
    lines.push(`| Valid | ${analysis.validLines} |`);
  }
  if (analysis.invalidLines !== undefined) {
    lines.push(`| Invalid | ${analysis.invalidLines} |`);
  }
  if (analysis.duplicateLines !== undefined) {
    lines.push(`| Duplicate | ${analysis.duplicateLines} |`);
  }
  if (analysis.direct !== undefined) {
    lines.push(`| DIRECT records | ${analysis.direct} |`);
  }
  if (analysis.reseller !== undefined) {
    lines.push(`| RESELLER records | ${analysis.reseller} |`);
  }
  if (analysis.directives !== undefined) {
    lines.push(`| Directives | ${analysis.directives} |`);
  }
  if (analysis.problems !== undefined) {
    lines.push(`| Problems | ${analysis.problems} |`);
  }
  lines.push('');
  lines.push('## Issues');
  lines.push('');
  if (analysis.issues.length === 0) {
    lines.push('No issues found.');
  } else {
    lines.push('| Line | Severity | Message |');
    lines.push('| --- | --- | --- |');
    for (const issue of analysis.issues) {
      lines.push(
        `| ${issue.line !== undefined ? String(issue.line) : ''} | ${issue.severity} | ${mdCell(issue.message)} |`,
      );
    }
  }
  lines.push('');
  if (analysis.variables.length > 0) {
    lines.push('## Variables');
    lines.push('');
    for (const variable of analysis.variables) {
      lines.push(`- ${mdCell(variable)}`);
    }
    lines.push('');
  }
  if (analysis.sitemaps.length > 0) {
    lines.push('## Sitemaps');
    lines.push('');
    for (const sitemap of analysis.sitemaps) {
      lines.push(`- ${mdCell(sitemap)}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

export function renderMarkdownPlaybooks(playbooks: readonly FixPlaybook[]): string {
  if (playbooks.length === 0) {
    return '_No playbooks found._\n';
  }
  return `${playbooks.map((playbook) => formatPlaybookMarkdown(playbook).trimEnd()).join('\n\n---\n\n')}\n`;
}

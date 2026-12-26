/**
 * GitHub Actions workflow-command annotations.
 *
 * Escaping follows the Actions toolkit rules:
 *   data:     % -> %25, CR -> %0D, LF -> %0A
 *   property: data escapes plus : -> %3A, , -> %2C
 */
import type { CliDiff, CliDiffEntry, CliReport } from '../normalize.ts';

export function escapeGithubData(value: string): string {
  return value.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}

export function escapeGithubProperty(value: string): string {
  return escapeGithubData(value).replace(/:/g, '%3A').replace(/,/g, '%2C');
}

export function githubAnnotation(
  level: 'error' | 'warning' | 'notice',
  title: string,
  message: string,
): string {
  return `::${level} title=${escapeGithubProperty(title)}::${escapeGithubData(message)}`;
}

function checkMessage(report: CliReport, index: number): string {
  const result = report.results[index];
  if (result === undefined) {
    return '';
  }
  const evidence = result.evidence.trim();
  if (evidence === '' || evidence === result.title) {
    return result.title;
  }
  return `${result.title}: ${evidence}`;
}

export function renderGithubReport(report: CliReport): string {
  const lines: string[] = [];
  report.results.forEach((result, index) => {
    if (result.status !== 'FAIL' && result.status !== 'WARN') {
      return;
    }
    const level = result.status === 'FAIL' ? 'error' : 'warning';
    const title = `CrawlVet #${result.id} ${result.key}`;
    lines.push(githubAnnotation(level, title, checkMessage(report, index)));
  });
  return lines.length === 0 ? '' : `${lines.join('\n')}\n`;
}

function diffMessage(entry: CliDiffEntry): string {
  const before = entry.before === '' ? '?' : entry.before;
  const after = entry.after === '' ? '?' : entry.after;
  const base = `${before} -> ${after}`;
  return entry.message !== undefined && entry.message !== ''
    ? `${entry.title}: ${base} - ${entry.message}`
    : `${entry.title}: ${base}`;
}

function diffLevelForKind(kind: string): 'error' | 'warning' | 'notice' | undefined {
  switch (kind) {
    case 'REGRESSION':
      return 'error';
    case 'COVERAGE_LOST':
      return 'warning';
    case 'IMPROVEMENT':
    case 'COVERAGE_GAINED':
    case 'NOT_COMPARABLE':
      return 'notice';
    default:
      return undefined;
  }
}

export function renderGithubDiff(diff: CliDiff): string {
  const lines: string[] = [];
  for (const entry of diff.entries) {
    const title = `CrawlVet diff #${entry.id} ${entry.key}`;
    const level = diffLevelForKind(entry.kind);
    if (level === undefined) {
      continue;
    }
    const message = diffMessage(entry);
    lines.push(
      githubAnnotation(
        level,
        title,
        entry.kind === 'NOT_COMPARABLE' ? `Not comparable: ${message}` : message,
      ),
    );
  }

  for (const entry of diff.pageChanges) {
    const title = `CrawlVet diff page ${entry.url} ${entry.field}`;
    const level = diffLevelForKind(entry.kind);
    if (level === undefined) {
      continue;
    }
    const base = `${entry.from} -> ${entry.to}`;
    const message =
      entry.message !== undefined && entry.message !== '' ? `${base} - ${entry.message}` : base;
    lines.push(githubAnnotation(level, title, message));
  }

  for (const entry of diff.botChanges) {
    const title = `CrawlVet diff bot ${entry.bot}`;
    const level = diffLevelForKind(entry.kind);
    if (level === undefined) {
      continue;
    }
    lines.push(githubAnnotation(level, title, `${entry.from} -> ${entry.to}`));
  }

  return lines.length === 0 ? '' : `${lines.join('\n')}\n`;
}

/**
 * Browser-only dual-mode /compare/ route controller.
 * Zero network calls, zero browser storage, zero cookies, zero unsafe DOM injection.
 * Uses the exact shared @crawlvet/diff, @crawlvet/core, and @crawlvet/playbooks pure modules.
 */

import {
  buildCheckViewModel,
  buildDiffViewModel,
  type CheckReportInput,
  type CheckStatus,
  type ReportViewModel,
  renderCheckHtmlReport,
  renderDiffHtmlReport,
  renderReportCharts,
} from '../../packages/core/src/index.ts';
import {
  type CheckDiffEntry,
  type CheckReportLike,
  compareReports,
  type DiffClass,
  isValidCheckReport,
  type PageDiffEntry,
  type ReportDiff,
} from '../../packages/diff/src/index.ts';
import { getAllPlaybooks } from '../../packages/playbooks/src/index.ts';
import { DEFAULT_SCENARIO_ID, DEMO_SCENARIOS, type DemoScenario } from './demo-fixtures.ts';

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const DIFF_HTML_FILENAME = 'crawlvet-diff-report.html';
const CHECK_HTML_FILENAME = 'crawlvet-check-report.html';
const DIFF_JSON_FILENAME = 'crawlvet-diff.json';
const CHECK_JSON_FILENAME = 'crawlvet-report.json';
const GENERATE_CMD = 'npx crawlvet@1.0.0 check https://example.com --format json --out before.json';

type DiffFilterClass =
  | 'ALL'
  | 'REGRESSION'
  | 'COVERAGE_LOST'
  | 'IMPROVEMENT'
  | 'COVERAGE_GAINED'
  | 'UNCHANGED';

type SingleFilterClass = 'ALL' | CheckStatus;

interface SlotState {
  report: CheckReportLike | null;
  label: string;
  synthetic: boolean;
}

interface Elements {
  dropGrid: HTMLElement | null;
  beforeInput: HTMLInputElement;
  afterInput: HTMLInputElement;
  beforeDrop: HTMLElement;
  afterDrop: HTMLElement;
  beforeMeta: HTMLElement;
  afterMeta: HTMLElement;
  swapButton: HTMLButtonElement | null;
  allowDomainCheckbox: HTMLInputElement;
  scenarioButtons: HTMLButtonElement[];
  scenarioStatus: HTMLElement | null;
  downloadButton: HTMLButtonElement;
  downloadJsonButton: HTMLButtonElement | null;
  copyMdButton: HTMLButtonElement | null;
  copyEmailButton: HTMLButtonElement | null;
  copyStatus: HTMLElement | null;
  resetButton: HTMLButtonElement;
  noticeBox: HTMLElement | null;
  identicalBanner: HTMLElement | null;
  errorBox: HTMLElement;
  outputSection: HTMLElement;
  summaryBox: HTMLElement;
  chartsRoot: HTMLElement | null;
  chartVerdict: HTMLElement | null;
  chartCoverage: HTMLElement | null;
  chartLatency: HTMLElement | null;
  chartBots: HTMLElement | null;
  explorerRoot: HTMLElement | null;
  explorerTitle: HTMLElement | null;
  explorerFilters: HTMLElement | null;
  explorerSearch: HTMLInputElement | null;
  explorerCount: HTMLElement | null;
  explorerBody: HTMLElement | null;
  frame: HTMLIFrameElement;
}

const INCOMPATIBILITY_MESSAGES: Readonly<Record<string, string>> = {
  DOMAIN_MISMATCH:
    'The two reports target different domains. Enable cross-host comparison below to compare staging against production intentionally.',
  SCHEMA_MISMATCH:
    'Incompatible schemaVersion values. Both reports must be generated with the same CrawlVet report schema version.',
  CHECK_SET_MISMATCH:
    'Incompatible checkSetVersion values. Both reports must use the same check set version.',
  OBSERVATION_MODE_MISMATCH:
    'NOT_COMPARABLE (OBSERVATION_MODE_MISMATCH): reports from different observation modes cannot be diffed.',
  INVALID_REPORT:
    'One or both files did not pass CheckReport v3 structural validation. Re-generate them with the CrawlVet CLI.',
};

const DIFF_FILTER_OPTIONS: readonly { readonly key: DiffFilterClass; readonly label: string }[] = [
  { key: 'ALL', label: 'All' },
  { key: 'REGRESSION', label: 'Regressions' },
  { key: 'COVERAGE_LOST', label: 'Coverage Lost' },
  { key: 'IMPROVEMENT', label: 'Improvements' },
  { key: 'COVERAGE_GAINED', label: 'Coverage Gained' },
  { key: 'UNCHANGED', label: 'Unchanged' },
];

const SINGLE_FILTER_OPTIONS: readonly {
  readonly key: SingleFilterClass;
  readonly label: string;
}[] = [
  { key: 'ALL', label: 'All' },
  { key: 'FAIL', label: 'Fail' },
  { key: 'WARN', label: 'Warn' },
  { key: 'UNKNOWN', label: 'Unknown' },
  { key: 'PASS', label: 'Pass' },
  { key: 'NOT_APPLICABLE', label: 'N/A' },
];

const NON_JSON_EXTENSIONS = new Set([
  '.txt',
  '.html',
  '.htm',
  '.xml',
  '.csv',
  '.md',
  '.pdf',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.svg',
  '.zip',
  '.yml',
  '.yaml',
]);

const playbooks = getAllPlaybooks();
const playbookById = new Map(playbooks.map((pb) => [pb.checkId, pb]));

function byId<T extends HTMLElement>(id: string): T | null {
  return document.getElementById(id) as T | null;
}

function makeEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${bytes} bytes`;
}

function resolvedObservationMode(report: CheckReportLike): string {
  return report.observationMode ?? (report.localMode ? 'local' : 'public');
}

function describeReport(report: CheckReportLike, sourceLabel: string, synthetic: boolean): string {
  const mode = resolvedObservationMode(report);
  const tag = synthetic ? ' · synthetic example' : '';
  return `${sourceLabel} — ${report.domain} (${mode}, schema v${report.schemaVersion}, ${report.checkSetVersion}, ${report.checkedAt}${tag})`;
}

function decodeJsonBytes(bytes: Uint8Array): string {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes.subarray(3));
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  }
  return new TextDecoder('utf-8').decode(bytes);
}

function fileExtensionLower(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx >= 0 ? name.slice(idx).toLowerCase() : '';
}

function validateFileSize(file: File): string | null {
  if (file.size > MAX_FILE_BYTES) {
    return `"${file.name}" is ${formatBytes(file.size)}, exceeding the 2.00 MiB per-file limit. No file was parsed.`;
  }
  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseReportJson(
  rawText: string,
  fileName: string,
): { ok: true; report: CheckReportLike } | { ok: false; title: string; error: string } {
  const cleaned = rawText.replace(/^\uFEFF/, '');
  const trimmed = cleaned.trim();
  const ext = fileExtensionLower(fileName);

  if (trimmed === '') {
    return {
      ok: false,
      title: 'Empty file.',
      error: `"${fileName}" is empty. Generate a CheckReport v3 JSON file with: ${GENERATE_CMD}`,
    };
  }
  if (trimmed.startsWith('<')) {
    return {
      ok: false,
      title: 'Wrong file type (HTML/XML detected).',
      error: `"${fileName}" appears to be an HTML or XML document, not a CrawlVet JSON report. Export JSON with: ${GENERATE_CMD}`,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'invalid JSON syntax';
    const extHint = NON_JSON_EXTENSIONS.has(ext)
      ? `"${fileName}" (${ext}) is not a valid JSON file. `
      : `"${fileName}" contains malformed or truncated JSON (${detail}). `;
    return {
      ok: false,
      title: NON_JSON_EXTENSIONS.has(ext) ? 'Wrong file type.' : 'Malformed JSON file.',
      error: `${extHint}Re-generate a clean snapshot with: ${GENERATE_CMD}`,
    };
  }

  if (!isValidCheckReport(parsed)) {
    const looksLikeDiff =
      isRecord(parsed) &&
      typeof parsed['comparable'] === 'boolean' &&
      Array.isArray(parsed['changes']);
    if (looksLikeDiff) {
      return {
        ok: false,
        title: 'Not a CrawlVet report (diff JSON uploaded).',
        error: `"${fileName}" is a ReportDiff v1 output rather than a single CheckReport v3 snapshot. Upload the baseline before.json and after.json files produced by: ${GENERATE_CMD}`,
      };
    }
    return {
      ok: false,
      title: 'Not a CrawlVet report.',
      error: `"${fileName}" is valid JSON, but not a CrawlVet CheckReport v3 snapshot (missing schemaVersion "3", checkSetVersion, domain, checkedAt ISO timestamp, 20 results, pages, and robots). Generate one with: ${GENERATE_CMD}`,
    };
  }
  return { ok: true, report: parsed };
}

function isIdenticalCapture(before: CheckReportLike, after: CheckReportLike): boolean {
  if (
    before.domain !== after.domain ||
    before.checkedAt !== after.checkedAt ||
    before.target !== after.target ||
    resolvedObservationMode(before) !== resolvedObservationMode(after)
  ) {
    return false;
  }
  try {
    return (
      JSON.stringify(before.results) === JSON.stringify(after.results) &&
      JSON.stringify(before.robots) === JSON.stringify(after.robots) &&
      JSON.stringify(before.pages) === JSON.stringify(after.pages)
    );
  } catch {
    return false;
  }
}

function mountSvgSafely(container: HTMLElement | null, svgMarkup: string): void {
  if (!container) return;
  const doc = new DOMParser().parseFromString(svgMarkup, 'image/svg+xml');
  const root = doc.documentElement;
  if (!root || root.tagName.toLowerCase() !== 'svg' || doc.querySelector('parsererror')) {
    container.replaceChildren();
    return;
  }
  for (const bad of root.querySelectorAll('script, foreignObject')) {
    bad.remove();
  }
  for (const el of [root, ...root.querySelectorAll('*')]) {
    for (const attr of [...el.attributes]) {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on') || name === 'href' || name === 'xlink:href') {
        el.removeAttribute(attr.name);
      }
    }
  }
  container.replaceChildren(document.importNode(root, true));
}

function findScenario(id: string): DemoScenario | undefined {
  return DEMO_SCENARIOS.find((scenario) => scenario.id === id);
}

/** Escape Markdown table cell characters safely for PR comments, Slack, and email. */
function mdCell(value: string): string {
  return value
    .replace(/\r?\n/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|')
    .replace(/`/g, '\\`')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]');
}

function buildDiffMarkdownSummary(diff: ReportDiff, synthetic: boolean): string {
  const lines: string[] = [];
  const heading = diff.label ? `CrawlVet Diff — ${diff.label}` : `CrawlVet Diff — ${diff.domain}`;
  lines.push(`### ${mdCell(heading)}`);
  lines.push('');
  lines.push(
    `Domain: \`${mdCell(diff.domain)}\` · Before: \`${mdCell(diff.beforeCheckedAt)}\` · After: \`${mdCell(diff.afterCheckedAt)}\`${synthetic ? ' · *(synthetic example)*' : ''}`,
  );
  lines.push('');
  lines.push(
    '| Regressions | Coverage Lost | Improvements | Coverage Gained | Unchanged | Not Comparable |',
  );
  lines.push('| ---: | ---: | ---: | ---: | ---: | ---: |');
  lines.push(
    `| ${diff.summary.regressions} | ${diff.summary.coverageLost} | ${diff.summary.improvements} | ${diff.summary.coverageGained} | ${diff.summary.unchanged} | ${diff.summary.notComparable} |`,
  );

  const nonUnchanged = diff.changes.filter((entry) => entry.classification !== 'UNCHANGED');
  if (nonUnchanged.length > 0) {
    lines.push('');
    lines.push('#### Check changes');
    lines.push('');
    lines.push('| Check | Class | Transition | Reason |');
    lines.push('| --- | --- | --- | --- |');
    for (const entry of nonUnchanged) {
      const unresolved = entry.priorFailureUnresolved ? ' (prior FAIL unresolved)' : '';
      lines.push(
        `| #${entry.checkId} ${mdCell(entry.title)} (\`${mdCell(entry.key)}\`) | ${entry.classification} | ${entry.from} → ${entry.to} | ${mdCell(entry.reason + unresolved)} |`,
      );
    }
  } else {
    lines.push('');
    lines.push('All 20 checks remained `UNCHANGED` with zero regressions and zero coverage loss.');
  }

  if (diff.pageChanges.length > 0) {
    lines.push('');
    lines.push(`#### Page changes (${diff.pageChanges.length})`);
    lines.push('');
    lines.push('| Path | Field | Class | Transition |');
    lines.push('| --- | --- | --- | --- |');
    for (const page of diff.pageChanges) {
      lines.push(
        `| \`${mdCell(page.url)}\` | ${mdCell(page.field)} | ${page.classification} | ${mdCell(page.from)} → ${mdCell(page.to)} |`,
      );
    }
  }

  if (diff.botChanges.length > 0) {
    lines.push('');
    lines.push(`#### Bot changes (${diff.botChanges.length})`);
    lines.push('');
    lines.push('| Bot | Class | Transition |');
    lines.push('| --- | --- | --- |');
    for (const bot of diff.botChanges) {
      const fmt = (v: boolean | null): string => (v === null ? 'unknown' : v ? 'allow' : 'block');
      lines.push(
        `| \`${mdCell(bot.bot)}\` | ${bot.classification} | ${fmt(bot.from)} → ${fmt(bot.to)} |`,
      );
    }
  }

  lines.push('');
  lines.push(
    '> Generated offline with CrawlVet (`npx crawlvet@1.0.0 diff before.json after.json --fail-on regression`). `COVERAGE_LOST` is never treated as a recovery.',
  );
  return lines.join('\n');
}

function buildSingleMarkdownSummary(report: CheckReportLike, synthetic: boolean): string {
  const lines: string[] = [];
  lines.push(`### CrawlVet Audit — ${mdCell(report.domain)}`);
  lines.push('');
  lines.push(
    `Target: \`${mdCell(report.target)}\` · Checked: \`${mdCell(report.checkedAt)}\` · Mode: \`${mdCell(resolvedObservationMode(report))}\` · Coverage: \`${mdCell(report.coverage)}\`${synthetic ? ' · *(synthetic example)*' : ''}`,
  );
  lines.push('');
  lines.push('| Fail | Warn | Unknown | Pass | N/A |');
  lines.push('| ---: | ---: | ---: | ---: | ---: |');
  lines.push(
    `| ${report.summary.fail} | ${report.summary.warn} | ${report.summary.unknown} | ${report.summary.pass} | ${report.summary.notApplicable} |`,
  );

  const attention = report.results.filter(
    (r) => r.status === 'FAIL' || r.status === 'WARN' || r.status === 'UNKNOWN',
  );
  if (attention.length > 0) {
    lines.push('');
    lines.push('#### Attention & Unobserved Checks');
    lines.push('');
    lines.push('| Check | Status | Evidence |');
    lines.push('| --- | --- | --- |');
    for (const item of attention) {
      lines.push(
        `| #${item.id} ${mdCell(item.title)} (\`${mdCell(item.key)}\`) | ${item.status} | ${mdCell(item.evidence[0] ?? 'No evidence recorded.')} |`,
      );
    }
  }
  lines.push('');
  lines.push(
    '> Generated offline with CrawlVet (`npx crawlvet@1.0.0 check --format html`). `UNKNOWN` is never treated as `PASS`.',
  );
  return lines.join('\n');
}

function buildDiffClientEmail(diff: ReportDiff, synthetic: boolean): string {
  const regressions = diff.changes.filter((c) => c.classification === 'REGRESSION');
  const covLost = diff.changes.filter((c) => c.classification === 'COVERAGE_LOST');
  const improvements = diff.changes.filter((c) => c.classification === 'IMPROVEMENT');
  const unresolvedFails = covLost.filter((c) => c.priorFailureUnresolved);

  const statusLine =
    regressions.length > 0
      ? `Action needed: ${regressions.length} visibility regression(s) detected`
      : covLost.length > 0
        ? `Verification incomplete: ${covLost.length} check(s) could not be re-observed`
        : 'Verified clean: zero regressions detected';

  const lines: string[] = [
    `Subject: Website Search, Ad & AI Visibility Check — ${diff.domain} (${statusLine})`,
    '',
    'Hi,',
    '',
    `I ran a before-and-after automated visibility check on ${diff.domain} (comparing ${diff.beforeCheckedAt} against ${diff.afterCheckedAt}${synthetic ? ' — synthetic demo example' : ''}). Here is the plain-English summary:`,
    '',
    `- Regressions found: ${regressions.length}`,
    `- Checks blocked or unreadable (coverage lost): ${covLost.length}${unresolvedFails.length > 0 ? ` (${unresolvedFails.length} prior issue still unresolved)` : ''}`,
    `- Verified improvements: ${improvements.length}`,
    `- Unchanged checks: ${diff.summary.unchanged}`,
  ];

  if (regressions.length > 0) {
    lines.push('', 'What changed and needs attention:');
    for (const item of regressions.slice(0, 6)) {
      const pb = playbookById.get(item.checkId);
      const fixNote = pb ? ` — Suggested rollback/fix: ${pb.rollback}` : '';
      lines.push(
        `• #${item.checkId} ${item.title}: moved from ${item.from} to ${item.to} (${item.reason})${fixNote}`,
      );
    }
  }

  if (covLost.length > 0) {
    lines.push(
      '',
      'Items that could not be verified (honest coverage note):',
      `• ${covLost.length} check(s) returned UNKNOWN (typically a firewall/WAF challenge or JavaScript-only loader). These are never marked "All Clear" until re-verified cleanly.`,
    );
  }

  if (regressions.length === 0 && covLost.length === 0) {
    lines.push(
      '',
      'All monitored search indexing tags, canonical URLs, crawler rules, and ad plumbing checks matched the baseline with zero regressions.',
    );
  }

  lines.push(
    '',
    'I have also saved the full standalone HTML report (with visual before/after charts and rollback steps) — it opens directly in any web browser with no login required.',
    '',
    'Best regards,',
  );
  return lines.join('\n');
}

function buildSingleClientEmail(report: CheckReportLike, synthetic: boolean): string {
  const fails = report.results.filter((r) => r.status === 'FAIL');
  const warns = report.results.filter((r) => r.status === 'WARN');
  const unknowns = report.results.filter((r) => r.status === 'UNKNOWN');

  const statusLine =
    fails.length > 0 || warns.length > 0
      ? `${fails.length} critical issue(s) and ${warns.length} warning(s) found`
      : unknowns.length > 0
        ? `Incomplete verification (${unknowns.length} check(s) blocked or JS-only)`
        : 'All observed checks passed';

  const lines: string[] = [
    `Subject: Website Search, Ad & AI Visibility Snapshot — ${report.domain} (${statusLine})`,
    '',
    'Hi,',
    '',
    `I ran a read-only visibility snapshot on ${report.domain} (${report.checkedAt}${synthetic ? ' — synthetic demo example' : ''}) checking search indexing, canonicals, crawler access, and ad plumbing.`,
    '',
    `- Critical issues (FAIL): ${fails.length}`,
    `- Warnings (WARN): ${warns.length}`,
    `- Could not verify (UNKNOWN — WAF/JS): ${unknowns.length}`,
    `- Passing checks (PASS): ${report.summary.pass}`,
  ];

  const notable = [...fails, ...warns];
  if (notable.length > 0) {
    lines.push('', 'Priority items to review:');
    for (const item of notable.slice(0, 6)) {
      lines.push(
        `• #${item.id} ${item.title} (${item.status}): ${item.evidence[0] ?? 'See full report.'}`,
      );
    }
  }
  if (unknowns.length > 0) {
    lines.push(
      '',
      `Note: ${unknowns.length} check(s) could not be observed via static HTTP (for example WAF challenges or client-side scripts) and are reported honestly as UNKNOWN rather than PASS.`,
    );
  }
  lines.push(
    '',
    'The attached standalone HTML report includes visual evidence charts and opens offline in any browser with no login.',
    '',
    'Best regards,',
  );
  return lines.join('\n');
}

async function copyText(text: string): Promise<boolean> {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      /* fallback below */
    }
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.top = '-1000px';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  document.body.removeChild(area);
  return ok;
}

function triggerDownload(content: string, mimeType: string, filename: string): void {
  const blob = new Blob([content], { type: mimeType });
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => {
    URL.revokeObjectURL(objectUrl);
  }, 1000);
}

function pillClassForDiff(cls: DiffClass): string {
  switch (cls) {
    case 'REGRESSION':
      return 'pill pill-danger';
    case 'COVERAGE_LOST':
      return 'pill pill-warn';
    case 'IMPROVEMENT':
      return 'pill pill-ok';
    default:
      return 'pill';
  }
}

function pillClassForStatus(status: CheckStatus): string {
  switch (status) {
    case 'FAIL':
      return 'pill pill-danger';
    case 'WARN':
      return 'pill pill-warn';
    case 'PASS':
      return 'pill pill-ok';
    default:
      return 'pill';
  }
}

function formatBotState(value: boolean | null): string {
  if (value === null) return 'unknown';
  return value ? 'allow' : 'block';
}

function matchesSearchCheck(entry: CheckDiffEntry, query: string): boolean {
  if (query === '') return true;
  const hay = [
    `#${entry.checkId}`,
    String(entry.checkId),
    entry.key,
    entry.title,
    entry.classification,
    entry.from,
    entry.to,
    entry.reason,
  ]
    .join(' ')
    .toLowerCase();
  return hay.includes(query);
}

function matchesSearchPage(entry: PageDiffEntry, query: string): boolean {
  if (query === '') return true;
  const hay = [entry.url, entry.field, entry.classification, entry.from, entry.to, entry.reason]
    .join(' ')
    .toLowerCase();
  return hay.includes(query);
}

function matchesSearchBot(entry: ReportDiff['botChanges'][number], query: string): boolean {
  if (query === '') return true;
  const hay = [
    entry.bot,
    entry.classification,
    formatBotState(entry.from),
    formatBotState(entry.to),
  ]
    .join(' ')
    .toLowerCase();
  return hay.includes(query);
}

function countForDiffFilter(diff: ReportDiff, key: DiffFilterClass): number {
  switch (key) {
    case 'ALL':
      return diff.changes.length;
    case 'REGRESSION':
      return diff.summary.regressions;
    case 'COVERAGE_LOST':
      return diff.summary.coverageLost;
    case 'IMPROVEMENT':
      return diff.summary.improvements;
    case 'COVERAGE_GAINED':
      return diff.summary.coverageGained;
    case 'UNCHANGED':
      return diff.summary.unchanged;
  }
}

function renderPlaybookDetails(checkId: number): HTMLElement | null {
  const pb = playbookById.get(checkId);
  if (!pb) return null;
  const details = makeEl('details', 'explorer-pb-details');
  details.append(
    makeEl(
      'summary',
      'small',
      `Fix & rollback playbook #${pb.checkId} (verify in ${pb.verificationDays}d)`,
    ),
  );
  const body = makeEl('div', 'explorer-pb-body small');
  const whyP = makeEl('p');
  whyP.append(makeEl('strong', undefined, 'Why: '), document.createTextNode(pb.why));
  const ul = makeEl('ul');
  for (const step of pb.steps) {
    const li = makeEl('li');
    li.append(makeEl('span', 'pill', step.platform), document.createTextNode(` ${step.text}`));
    ul.append(li);
  }
  const expP = makeEl('p');
  expP.append(
    makeEl('strong', undefined, 'Expected signal: '),
    document.createTextNode(pb.expectedSignal),
  );
  const rollP = makeEl('p');
  rollP.append(makeEl('strong', undefined, 'Rollback: '), document.createTextNode(pb.rollback));
  body.append(whyP, ul, expP, rollP);
  details.append(body);
  return details;
}

function initCompareTool(): void {
  const dropGrid = byId<HTMLElement>('compare-drop-grid');
  const beforeInput = byId<HTMLInputElement>('compare-before-input');
  const afterInput = byId<HTMLInputElement>('compare-after-input');
  const beforeDrop = byId<HTMLElement>('compare-before-drop');
  const afterDrop = byId<HTMLElement>('compare-after-drop');
  const beforeMeta = byId<HTMLElement>('compare-before-meta');
  const afterMeta = byId<HTMLElement>('compare-after-meta');
  const swapButton = byId<HTMLButtonElement>('compare-swap');
  const allowDomainCheckbox = byId<HTMLInputElement>('compare-allow-domain-mapping');
  const scenarioButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-demo-scenario]')];
  const scenarioStatus = byId<HTMLElement>('compare-scenario-status');
  const downloadButton = byId<HTMLButtonElement>('compare-download');
  const downloadJsonButton = byId<HTMLButtonElement>('compare-download-json');
  const copyMdButton = byId<HTMLButtonElement>('compare-copy-md');
  const copyEmailButton = byId<HTMLButtonElement>('compare-copy-email');
  const copyStatus = byId<HTMLElement>('compare-copy-status');
  const resetButton = byId<HTMLButtonElement>('compare-reset');
  const noticeBox = byId<HTMLElement>('compare-notice');
  const identicalBanner = byId<HTMLElement>('compare-identical-banner');
  const errorBox = byId<HTMLElement>('compare-error');
  const outputSection = byId<HTMLElement>('compare-output');
  const summaryBox = byId<HTMLElement>('compare-summary');
  const chartsRoot = byId<HTMLElement>('compare-charts');
  const chartVerdict = byId<HTMLElement>('compare-chart-verdict');
  const chartCoverage = byId<HTMLElement>('compare-chart-coverage');
  const chartLatency = byId<HTMLElement>('compare-chart-latency');
  const chartBots = byId<HTMLElement>('compare-chart-bots');
  const explorerRoot = byId<HTMLElement>('compare-explorer');
  const explorerTitle = byId<HTMLElement>('compare-explorer-title');
  const explorerFilters = byId<HTMLElement>('compare-explorer-filters');
  const explorerSearch = byId<HTMLInputElement>('compare-search');
  const explorerCount = byId<HTMLElement>('compare-explorer-count');
  const explorerBody = byId<HTMLElement>('compare-explorer-body');
  const frame = byId<HTMLIFrameElement>('compare-frame');

  if (
    !beforeInput ||
    !afterInput ||
    !beforeDrop ||
    !afterDrop ||
    !beforeMeta ||
    !afterMeta ||
    !allowDomainCheckbox ||
    !downloadButton ||
    !resetButton ||
    !errorBox ||
    !outputSection ||
    !summaryBox ||
    !frame
  ) {
    return;
  }

  const els: Elements = {
    dropGrid,
    beforeInput,
    afterInput,
    beforeDrop,
    afterDrop,
    beforeMeta,
    afterMeta,
    swapButton,
    allowDomainCheckbox,
    scenarioButtons,
    scenarioStatus,
    downloadButton,
    downloadJsonButton,
    copyMdButton,
    copyEmailButton,
    copyStatus,
    resetButton,
    noticeBox,
    identicalBanner,
    errorBox,
    outputSection,
    summaryBox,
    chartsRoot,
    chartVerdict,
    chartCoverage,
    chartLatency,
    chartBots,
    explorerRoot,
    explorerTitle,
    explorerFilters,
    explorerSearch,
    explorerCount,
    explorerBody,
    frame,
  };

  const playbooksBaseHref = els.explorerRoot?.dataset.playbooksHref ?? '../playbooks/';

  const state: {
    mode: 'empty' | 'single' | 'diff' | 'blocked-diff';
    before: SlotState;
    after: SlotState;
    lastHtml: string;
    lastJsonExport: string;
    lastDiff: ReportDiff | null;
    lastSingleReport: CheckReportLike | null;
    lastViewModel: ReportViewModel | null;
    lastSynthetic: boolean;
    activeScenario: DemoScenario | null;
    diffFilter: DiffFilterClass;
    singleFilter: SingleFilterClass;
    query: string;
    autoSortBanner: string;
  } = {
    mode: 'empty',
    before: { report: null, label: '', synthetic: false },
    after: { report: null, label: '', synthetic: false },
    lastHtml: '',
    lastJsonExport: '',
    lastDiff: null,
    lastSingleReport: null,
    lastViewModel: null,
    lastSynthetic: false,
    activeScenario: null,
    diffFilter: 'ALL',
    singleFilter: 'ALL',
    query: '',
    autoSortBanner: '',
  };

  let copyTimer: number | null = null;
  const flashCopyStatus = (message: string): void => {
    if (!els.copyStatus) return;
    els.copyStatus.textContent = message;
    if (copyTimer !== null) window.clearTimeout(copyTimer);
    copyTimer = window.setTimeout(() => {
      if (els.copyStatus) els.copyStatus.textContent = '';
    }, 3000);
  };

  const syncScenarioButtons = (): void => {
    const activeId = state.activeScenario?.id ?? '';
    for (const button of els.scenarioButtons) {
      button.setAttribute(
        'aria-pressed',
        button.dataset.demoScenario === activeId ? 'true' : 'false',
      );
    }
    if (els.scenarioStatus) {
      els.scenarioStatus.textContent = state.activeScenario
        ? `Loaded synthetic scenario: ${state.activeScenario.label}. ${state.activeScenario.description}`
        : `Drop 1 report.json to inspect a single snapshot, drop 2 JSON files to auto-sort and diff them, or try one of the ${DEMO_SCENARIOS.length} synthetic scenarios.`;
    }
  };

  const clearBanners = (): void => {
    els.errorBox.replaceChildren();
    els.errorBox.hidden = true;
    if (els.noticeBox) {
      els.noticeBox.replaceChildren();
      els.noticeBox.hidden = true;
    }
    if (els.identicalBanner) {
      els.identicalBanner.replaceChildren();
      els.identicalBanner.hidden = true;
    }
  };

  const showError = (title: string, message: string): void => {
    els.errorBox.replaceChildren(
      makeEl('strong', undefined, title),
      document.createTextNode(` ${message}`),
    );
    els.errorBox.hidden = false;
  };

  const showNotice = (children: (Node | string)[]): void => {
    if (!els.noticeBox) return;
    els.noticeBox.replaceChildren(...children);
    els.noticeBox.hidden = false;
  };

  const showIdenticalBanner = (domain: string, checkedAt: string): void => {
    if (!els.identicalBanner) return;
    els.identicalBanner.replaceChildren(
      makeEl('strong', undefined, 'Identical snapshot loaded in both slots. '),
      document.createTextNode(
        `Before and After contain the exact same capture (${domain}, ${checkedAt}) — drop a different snapshot to compare changes.`,
      ),
    );
    els.identicalBanner.hidden = false;
  };

  const setExportsEnabled = (enabled: boolean, mode: 'single' | 'diff' | 'none'): void => {
    els.downloadButton.disabled = !enabled;
    els.downloadButton.textContent =
      mode === 'single' ? 'Download Portable HTML Report' : 'Download Portable HTML Diff';
    if (els.downloadJsonButton) {
      els.downloadJsonButton.disabled = !enabled;
      els.downloadJsonButton.textContent =
        mode === 'single' ? 'Download Report JSON' : 'Download Diff JSON';
    }
    if (els.copyMdButton) els.copyMdButton.disabled = !enabled;
    if (els.copyEmailButton) els.copyEmailButton.disabled = !enabled;
  };

  const syncSwapButton = (): void => {
    if (!els.swapButton) return;
    const hasAny = state.before.report !== null || state.after.report !== null;
    els.swapButton.disabled = !hasAny;
  };

  const clearPreview = (): void => {
    state.lastHtml = '';
    state.lastJsonExport = '';
    state.lastDiff = null;
    state.lastSingleReport = null;
    state.lastViewModel = null;
    state.lastSynthetic = false;
    setExportsEnabled(false, 'none');
    if (els.copyStatus) els.copyStatus.textContent = '';
    els.summaryBox.replaceChildren();
    mountSvgSafely(els.chartVerdict, '');
    mountSvgSafely(els.chartCoverage, '');
    mountSvgSafely(els.chartLatency, '');
    mountSvgSafely(els.chartBots, '');
    if (els.explorerFilters) els.explorerFilters.replaceChildren();
    if (els.explorerBody) els.explorerBody.replaceChildren();
    if (els.explorerCount) els.explorerCount.textContent = '';
    els.frame.removeAttribute('srcdoc');
    delete els.outputSection.dataset.compareMode;
    els.outputSection.hidden = true;
  };

  const renderSlotMeta = (slot: 'before' | 'after'): void => {
    const data = state[slot];
    const target = slot === 'before' ? els.beforeMeta : els.afterMeta;
    const drop = slot === 'before' ? els.beforeDrop : els.afterDrop;
    if (data.report) {
      target.textContent = describeReport(data.report, data.label, data.synthetic);
      drop.classList.add('is-loaded');
    } else {
      target.textContent = 'No file selected (max 2.00 MiB JSON · UTF-8 / UTF-16 BOM safe).';
      drop.classList.remove('is-loaded');
    }
    syncSwapButton();
  };

  const renderChartsIntoHost = (viewModel: ReportViewModel): void => {
    const bundle = renderReportCharts(viewModel, { idPrefix: 'wb' });
    mountSvgSafely(els.chartVerdict, bundle.verdictShiftSvg);
    mountSvgSafely(els.chartCoverage, bundle.coverageMeterSvg);
    mountSvgSafely(els.chartLatency, bundle.latencyBreakdownSvg);
    mountSvgSafely(els.chartBots, bundle.botMatrixSvg);
  };

  const renderSummaryFromViewModel = (
    viewModel: ReportViewModel,
    synthetic: boolean,
    unresolvedCount: number,
  ): void => {
    const header = makeEl('div', 'compare-summary-head');
    const titleWrap = makeEl('div');
    const badges = makeEl('div', 'compare-badges');
    badges.append(
      makeEl('span', 'pill', viewModel.mode === 'check' ? 'Single Report' : 'Before / After Diff'),
    );
    if (synthetic) {
      badges.append(makeEl('span', 'pill pill-warn', 'Synthetic example'));
    }
    const badgeClass =
      viewModel.coverageBadge.tone === 'complete'
        ? 'pill pill-ok'
        : viewModel.coverageBadge.tone === 'blocked' ||
            viewModel.coverageBadge.tone === 'unreachable'
          ? 'pill pill-danger'
          : 'pill pill-warn';
    badges.append(makeEl('span', badgeClass, viewModel.coverageBadge.label));

    titleWrap.append(
      badges,
      makeEl('h2', 'compare-summary-title', viewModel.title),
      makeEl('p', 'small muted compare-summary-detail', viewModel.coverageBadge.detail),
    );
    header.append(titleWrap);

    const grid = makeEl('div', 'stat-grid');
    for (const counter of viewModel.summaryCounters) {
      const stat = makeEl('div', `stat compare-stat-${counter.tone}`);
      stat.append(
        makeEl('span', 'stat-value', String(counter.value)),
        makeEl('span', 'stat-label', counter.label),
      );
      grid.append(stat);
    }

    const extras: HTMLElement[] = [];
    if (unresolvedCount > 0) {
      const note = makeEl('div', 'callout compare-callout-warn');
      note.append(
        makeEl('strong', undefined, `${unresolvedCount} prior FAIL item(s) unresolved. `),
        document.createTextNode(
          'Coverage was lost on those checks; they are never treated as recovered.',
        ),
      );
      extras.push(note);
    }

    els.summaryBox.replaceChildren(header, grid, ...extras);
  };

  const renderSingleExplorer = (): void => {
    if (
      !state.lastSingleReport ||
      !els.explorerFilters ||
      !els.explorerBody ||
      !els.explorerCount
    ) {
      return;
    }
    const report = state.lastSingleReport;
    if (els.explorerTitle) els.explorerTitle.textContent = 'Single-Report Check Explorer';

    const countByStatus = (key: SingleFilterClass): number => {
      if (key === 'ALL') return report.results.length;
      return report.results.filter((r) => r.status === key).length;
    };

    const buttons = SINGLE_FILTER_OPTIONS.map((opt) => {
      const btn = makeEl('button', 'filter-btn', `${opt.label} (${countByStatus(opt.key)})`);
      btn.type = 'button';
      btn.setAttribute('aria-pressed', state.singleFilter === opt.key ? 'true' : 'false');
      btn.addEventListener('click', () => {
        state.singleFilter = opt.key;
        renderSingleExplorer();
      });
      return btn;
    });
    els.explorerFilters.replaceChildren(...buttons);

    const query = state.query.trim().toLowerCase();
    const matches = report.results.filter((entry) => {
      const statusOk = state.singleFilter === 'ALL' || entry.status === state.singleFilter;
      if (!statusOk) return false;
      if (query === '') return true;
      const hay = [
        `#${entry.id}`,
        String(entry.id),
        entry.key,
        entry.title,
        entry.status,
        entry.unknownReason ?? '',
        ...entry.evidence,
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(query);
    });

    els.explorerCount.textContent = `Showing ${matches.length} of ${report.results.length} checks`;

    if (matches.length === 0) {
      els.explorerBody.replaceChildren(
        makeEl('p', 'empty-state', 'No checks match the current filter and search.'),
      );
      return;
    }

    const list = makeEl('div', 'explorer-check-list');
    for (const entry of matches) {
      const row = makeEl('div', 'explorer-check-row');
      const top = makeEl('div', 'explorer-check-top');
      const left = makeEl('div', 'explorer-check-title');
      left.append(
        makeEl('span', 'playbook-id', `#${entry.id}`),
        document.createTextNode(' '),
        makeEl('strong', undefined, entry.title),
        document.createTextNode(' '),
        makeEl('code', undefined, entry.key),
      );
      const badges = makeEl('div', 'explorer-check-badges');
      badges.append(makeEl('span', pillClassForStatus(entry.status), entry.status));
      if (entry.unknownReason) {
        badges.append(makeEl('span', 'pill mono', `reason: ${entry.unknownReason}`));
      }
      top.append(left, badges);

      const bottom = makeEl('div', 'explorer-check-bottom');
      bottom.append(
        makeEl('p', 'small muted explorer-check-reason', entry.evidence[0] ?? 'No evidence text.'),
      );
      const pbLink = makeEl('a', 'small explorer-playbook-link', `Playbook #${entry.id} →`);
      pbLink.href = `${playbooksBaseHref}#check-${entry.id}`;
      bottom.append(pbLink);

      row.append(top, bottom);
      if (entry.status === 'FAIL' || entry.status === 'WARN') {
        const pbEl = renderPlaybookDetails(entry.id);
        if (pbEl) row.append(pbEl);
      }
      list.append(row);
    }
    els.explorerBody.replaceChildren(list);
  };

  const renderDiffExplorer = (): void => {
    if (!state.lastDiff || !els.explorerFilters || !els.explorerBody || !els.explorerCount) {
      return;
    }
    const diff = state.lastDiff;
    if (els.explorerTitle) els.explorerTitle.textContent = 'Diff Explorer';

    const filterButtons: HTMLButtonElement[] = [];
    for (const option of DIFF_FILTER_OPTIONS) {
      const count = countForDiffFilter(diff, option.key);
      const btn = makeEl('button', 'filter-btn', `${option.label} (${count})`);
      btn.type = 'button';
      btn.setAttribute('aria-pressed', state.diffFilter === option.key ? 'true' : 'false');
      btn.addEventListener('click', () => {
        state.diffFilter = option.key;
        renderDiffExplorer();
      });
      filterButtons.push(btn);
    }
    els.explorerFilters.replaceChildren(...filterButtons);

    const query = state.query.trim().toLowerCase();
    const matchingChecks = diff.changes.filter((entry) => {
      const classOk = state.diffFilter === 'ALL' || entry.classification === state.diffFilter;
      return classOk && matchesSearchCheck(entry, query);
    });
    const matchingPages = diff.pageChanges.filter((entry) => {
      const classOk = state.diffFilter === 'ALL' || entry.classification === state.diffFilter;
      return classOk && matchesSearchPage(entry, query);
    });
    const matchingBots = diff.botChanges.filter((entry) => {
      const classOk = state.diffFilter === 'ALL' || entry.classification === state.diffFilter;
      return classOk && matchesSearchBot(entry, query);
    });

    const totalMatches = matchingChecks.length + matchingPages.length + matchingBots.length;
    els.explorerCount.textContent = `Showing ${matchingChecks.length} of ${diff.changes.length} checks · ${matchingPages.length} page change(s) · ${matchingBots.length} bot change(s)`;

    const fragments: HTMLElement[] = [];

    if (totalMatches === 0) {
      fragments.push(
        makeEl(
          'p',
          'empty-state',
          'No check, page, or bot transitions match the current filter and search.',
        ),
      );
    } else {
      if (matchingChecks.length > 0) {
        const list = makeEl('div', 'explorer-check-list');
        for (const entry of matchingChecks) {
          const row = makeEl('div', 'explorer-check-row');
          const top = makeEl('div', 'explorer-check-top');

          const left = makeEl('div', 'explorer-check-title');
          left.append(
            makeEl('span', 'playbook-id', `#${entry.checkId}`),
            document.createTextNode(' '),
            makeEl('strong', undefined, entry.title),
            document.createTextNode(' '),
            makeEl('code', undefined, entry.key),
          );

          const badges = makeEl('div', 'explorer-check-badges');
          badges.append(
            makeEl('span', pillClassForDiff(entry.classification), entry.classification),
            makeEl('span', 'pill mono', `${entry.from} → ${entry.to}`),
          );
          if (entry.priorFailureUnresolved) {
            badges.append(makeEl('span', 'pill pill-danger', 'Prior FAIL unresolved'));
          }

          top.append(left, badges);

          const bottom = makeEl('div', 'explorer-check-bottom');
          bottom.append(makeEl('p', 'small muted explorer-check-reason', entry.reason));
          const pbLink = makeEl(
            'a',
            'small explorer-playbook-link',
            `Playbook #${entry.checkId} →`,
          );
          pbLink.href = `${playbooksBaseHref}#check-${entry.checkId}`;
          bottom.append(pbLink);

          row.append(top, bottom);
          if (
            entry.classification === 'REGRESSION' ||
            entry.classification === 'COVERAGE_LOST' ||
            entry.to === 'FAIL' ||
            entry.to === 'WARN'
          ) {
            const pbEl = renderPlaybookDetails(entry.checkId);
            if (pbEl) row.append(pbEl);
          }
          list.append(row);
        }
        fragments.push(list);
      }

      if (matchingPages.length > 0) {
        const pageSection = makeEl('div', 'explorer-subtable');
        pageSection.append(makeEl('h4', undefined, `Page changes (${matchingPages.length})`));
        const wrap = makeEl('div', 'table-wrap');
        const table = makeEl('table');
        const thead = makeEl('thead');
        const headRow = makeEl('tr');
        for (const label of ['Path', 'Field', 'Class', 'Transition', 'Detail']) {
          const th = makeEl('th', undefined, label);
          th.scope = 'col';
          headRow.append(th);
        }
        thead.append(headRow);
        const tbody = makeEl('tbody');
        for (const page of matchingPages) {
          const tr = makeEl('tr');
          const tdUrl = makeEl('td');
          tdUrl.append(makeEl('code', undefined, page.url));
          const tdField = makeEl('td', undefined, page.field);
          const tdClass = makeEl('td');
          tdClass.append(
            makeEl('span', pillClassForDiff(page.classification), page.classification),
          );
          const tdTrans = makeEl('td', 'mono', `${page.from} → ${page.to}`);
          const tdReason = makeEl('td', 'small muted', page.reason);
          tr.append(tdUrl, tdField, tdClass, tdTrans, tdReason);
          tbody.append(tr);
        }
        table.append(thead, tbody);
        wrap.append(table);
        pageSection.append(wrap);
        fragments.push(pageSection);
      }

      if (matchingBots.length > 0) {
        const botSection = makeEl('div', 'explorer-subtable');
        botSection.append(makeEl('h4', undefined, `Bot changes (${matchingBots.length})`));
        const wrap = makeEl('div', 'table-wrap');
        const table = makeEl('table');
        const thead = makeEl('thead');
        const headRow = makeEl('tr');
        for (const label of ['Bot', 'Class', 'Transition']) {
          const th = makeEl('th', undefined, label);
          th.scope = 'col';
          headRow.append(th);
        }
        thead.append(headRow);
        const tbody = makeEl('tbody');
        for (const bot of matchingBots) {
          const tr = makeEl('tr');
          const tdBot = makeEl('td');
          tdBot.append(makeEl('code', undefined, bot.bot));
          const tdClass = makeEl('td');
          tdClass.append(makeEl('span', pillClassForDiff(bot.classification), bot.classification));
          const tdTrans = makeEl(
            'td',
            'mono',
            `${formatBotState(bot.from)} → ${formatBotState(bot.to)}`,
          );
          tr.append(tdBot, tdClass, tdTrans);
          tbody.append(tr);
        }
        table.append(thead, tbody);
        wrap.append(table);
        botSection.append(wrap);
        fragments.push(botSection);
      }
    }

    els.explorerBody.replaceChildren(...fragments);
  };

  const renderActiveExplorer = (): void => {
    if (state.mode === 'single') {
      renderSingleExplorer();
    } else if (state.mode === 'diff') {
      renderDiffExplorer();
    }
  };

  const recompute = (): void => {
    clearBanners();
    const hasBefore = state.before.report !== null;
    const hasAfter = state.after.report !== null;

    if (!hasBefore && !hasAfter) {
      state.mode = 'empty';
      clearPreview();
      return;
    }

    // SINGLE-REPORT INSPECTION MODE
    if (hasBefore !== hasAfter) {
      const slot = hasBefore ? state.before : state.after;
      const report = slot.report;
      if (!report) {
        state.mode = 'empty';
        clearPreview();
        return;
      }
      const synthetic = slot.synthetic;
      const viewModel = buildCheckViewModel(report as unknown as CheckReportInput, {
        playbooks,
        synthetic,
      });
      const html = renderCheckHtmlReport(report as unknown as CheckReportInput, {
        playbooks,
        synthetic,
      });

      state.mode = 'single';
      state.lastHtml = html;
      state.lastJsonExport = JSON.stringify(report, null, 2);
      state.lastDiff = null;
      state.lastSingleReport = report;
      state.lastViewModel = viewModel;
      state.lastSynthetic = synthetic;
      state.singleFilter = 'ALL';
      if (els.explorerSearch) {
        els.explorerSearch.value = '';
        state.query = '';
      }

      showNotice([
        makeEl('strong', undefined, 'Single-report audit loaded. '),
        document.createTextNode(
          `Inspecting ${report.domain} (${resolvedObservationMode(report)}) with all 4 visual charts. Drop a second CrawlVet JSON report in the empty slot to run a Before vs After diff.`,
        ),
      ]);

      renderSummaryFromViewModel(viewModel, synthetic, 0);
      renderChartsIntoHost(viewModel);
      renderSingleExplorer();
      els.frame.srcdoc = html;
      els.outputSection.dataset.compareMode = 'single';
      setExportsEnabled(true, 'single');
      els.outputSection.hidden = false;
      return;
    }

    // TWO-REPORT DIFF MODE
    const beforeReport = state.before.report;
    const afterReport = state.after.report;
    if (!beforeReport || !afterReport) {
      state.mode = 'empty';
      clearPreview();
      return;
    }

    const synthetic = state.before.synthetic && state.after.synthetic;
    const diffLabel = synthetic
      ? (state.activeScenario?.diffLabel ?? 'Synthetic demo (example.test)')
      : undefined;
    const diff = compareReports(beforeReport, afterReport, {
      allowTargetMapping: els.allowDomainCheckbox.checked,
      ...(diffLabel ? { label: diffLabel } : {}),
    });

    if (!diff.comparable) {
      state.mode = 'blocked-diff';
      clearPreview();
      if (diff.reason === 'DOMAIN_MISMATCH') {
        const enableBtn = makeEl(
          'button',
          'btn btn-primary btn-small',
          'Compare different hosts anyway (e.g. prod vs staging)',
        );
        enableBtn.type = 'button';
        enableBtn.id = 'compare-enable-cross-host';
        enableBtn.addEventListener('click', () => {
          els.allowDomainCheckbox.checked = true;
          recompute();
        });
        showNotice([
          makeEl('strong', undefined, 'Different hosts detected: '),
          document.createTextNode(
            `Baseline is "${beforeReport.domain}" and current is "${afterReport.domain}". By default CrawlVet guards against accidental cross-site diffs. `,
          ),
          enableBtn,
        ]);
      } else if (diff.reason === 'OBSERVATION_MODE_MISMATCH') {
        const bMode = resolvedObservationMode(beforeReport);
        const aMode = resolvedObservationMode(afterReport);
        showError(
          'NOT_COMPARABLE (OBSERVATION_MODE_MISMATCH).',
          `Baseline ran in "${bMode}" mode while current ran in "${aMode}" mode. Offline local-files builds cannot be diffed against live HTTP captures — compare matching observation modes.`,
        );
      } else {
        const reasonText =
          INCOMPATIBILITY_MESSAGES[diff.reason] ??
          `Reports could not be compared (${diff.reason}).`;
        showError(`Cannot compare reports (${diff.reason}).`, reasonText);
      }
      return;
    }

    const viewModel = buildDiffViewModel(diff, {
      synthetic,
      playbooks,
      beforeReport: beforeReport as unknown as CheckReportInput,
      afterReport: afterReport as unknown as CheckReportInput,
    });
    const html = renderDiffHtmlReport(diff, {
      synthetic,
      playbooks,
      beforeReport: beforeReport as unknown as CheckReportInput,
      afterReport: afterReport as unknown as CheckReportInput,
    });

    state.mode = 'diff';
    state.lastHtml = html;
    state.lastJsonExport = JSON.stringify(diff, null, 2);
    state.lastDiff = diff;
    state.lastSingleReport = null;
    state.lastViewModel = viewModel;
    state.lastSynthetic = synthetic;
    state.diffFilter = 'ALL';
    if (els.explorerSearch) {
      els.explorerSearch.value = '';
      state.query = '';
    }

    const noticeParts: (Node | string)[] = [];
    if (state.autoSortBanner !== '') {
      noticeParts.push(
        makeEl('strong', undefined, 'Auto-sorted by timestamp: '),
        document.createTextNode(`${state.autoSortBanner} `),
      );
      state.autoSortBanner = '';
    }
    const beforeMs = Date.parse(beforeReport.checkedAt);
    const afterMs = Date.parse(afterReport.checkedAt);
    if (Number.isFinite(beforeMs) && Number.isFinite(afterMs) && beforeMs > afterMs) {
      noticeParts.push(
        makeEl('strong', undefined, 'Reversed timestamps: '),
        document.createTextNode(
          `Before (${beforeReport.checkedAt}) is newer than After (${afterReport.checkedAt}). Click "Swap Before ↔ After" if you want chronological order.`,
        ),
      );
    }
    if (noticeParts.length > 0) {
      showNotice(noticeParts);
    }

    if (isIdenticalCapture(beforeReport, afterReport)) {
      showIdenticalBanner(beforeReport.domain, beforeReport.checkedAt);
    }

    const unresolvedCount = diff.changes.filter((entry) => entry.priorFailureUnresolved).length;
    renderSummaryFromViewModel(viewModel, synthetic, unresolvedCount);
    renderChartsIntoHost(viewModel);
    renderDiffExplorer();
    els.frame.srcdoc = html;
    els.outputSection.dataset.compareMode = 'diff';
    setExportsEnabled(true, 'diff');
    els.outputSection.hidden = false;
  };

  const readAndParseFile = async (
    file: File,
  ): Promise<
    | { ok: true; report: CheckReportLike; name: string }
    | { ok: false; title: string; error: string }
  > => {
    const sizeError = validateFileSize(file);
    if (sizeError !== null) {
      return { ok: false, title: 'File too large (limit 2.00 MiB).', error: sizeError };
    }
    let text: string;
    try {
      const buffer = await file.arrayBuffer();
      if (buffer.byteLength > MAX_FILE_BYTES) {
        return {
          ok: false,
          title: 'File too large (limit 2.00 MiB).',
          error: `"${file.name}" exceeds the 2.00 MiB per-file limit.`,
        };
      }
      text = decodeJsonBytes(new Uint8Array(buffer));
    } catch {
      return {
        ok: false,
        title: 'Could not read file.',
        error: `Failed to read "${file.name}" locally in the browser.`,
      };
    }
    const parsed = parseReportJson(text, file.name);
    if (!parsed.ok) return parsed;
    return { ok: true, report: parsed.report, name: file.name };
  };

  const loadFiles = async (
    preferredSlot: 'before' | 'after',
    fileList: FileList | File[],
  ): Promise<void> => {
    const files = [...fileList];
    if (files.length === 0) return;

    if (files.length > 2) {
      clearBanners();
      showError(
        'Too many files dropped.',
        `Received ${files.length} files. Drop 1 CrawlVet JSON report to inspect it, or drop 2 JSON reports (before.json and after.json) to compare them.`,
      );
      return;
    }

    if (files.length === 2) {
      const [first, second] = files;
      if (!first || !second) return;
      const [resA, resB] = await Promise.all([readAndParseFile(first), readAndParseFile(second)]);
      if (!resA.ok || !resB.ok) {
        const failed = !resA.ok ? resA : resB;
        if (!failed.ok) {
          state.activeScenario = null;
          state.before = { report: null, label: '', synthetic: false };
          state.after = { report: null, label: '', synthetic: false };
          syncScenarioButtons();
          renderSlotMeta('before');
          renderSlotMeta('after');
          clearBanners();
          clearPreview();
          showError(failed.title, failed.error);
        }
        return;
      }

      const msA = Date.parse(resA.report.checkedAt);
      const msB = Date.parse(resB.report.checkedAt);
      let older = resA;
      let newer = resB;
      let autoNote = `Placed "${resA.name}" in Before and "${resB.name}" in After.`;
      if (Number.isFinite(msA) && Number.isFinite(msB) && msA > msB) {
        older = resB;
        newer = resA;
        autoNote = `Sorted older snapshot "${older.name}" (${older.report.checkedAt}) → Before and newer "${newer.name}" (${newer.report.checkedAt}) → After.`;
      } else if (Number.isFinite(msA) && Number.isFinite(msB) && msA < msB) {
        autoNote = `Sorted older snapshot "${older.name}" (${older.report.checkedAt}) → Before and newer "${newer.name}" (${newer.report.checkedAt}) → After.`;
      }

      state.activeScenario = null;
      state.before = { report: older.report, label: older.name, synthetic: false };
      state.after = { report: newer.report, label: newer.name, synthetic: false };
      state.autoSortBanner = autoNote;
      syncScenarioButtons();
      renderSlotMeta('before');
      renderSlotMeta('after');
      recompute();
      return;
    }

    // Single file load into preferredSlot
    const file = files[0];
    if (!file) return;
    const res = await readAndParseFile(file);
    if (!res.ok) {
      state.activeScenario = null;
      state[preferredSlot] = { report: null, label: '', synthetic: false };
      syncScenarioButtons();
      renderSlotMeta(preferredSlot);
      clearBanners();
      clearPreview();
      showError(res.title, res.error);
      return;
    }

    state.activeScenario = null;
    state.autoSortBanner = '';
    state[preferredSlot] = { report: res.report, label: res.name, synthetic: false };
    syncScenarioButtons();
    renderSlotMeta(preferredSlot);
    recompute();
  };

  const swapSlots = (): void => {
    const prevBefore = state.before;
    state.before = state.after;
    state.after = prevBefore;
    state.activeScenario = null;
    state.autoSortBanner = '';
    els.beforeInput.value = '';
    els.afterInput.value = '';
    syncScenarioButtons();
    renderSlotMeta('before');
    renderSlotMeta('after');
    recompute();
  };

  const loadSyntheticScenario = (scenarioId: string, updateHash: boolean): void => {
    const scenario = findScenario(scenarioId) ?? findScenario(DEFAULT_SCENARIO_ID);
    if (!scenario) return;
    state.activeScenario = scenario;
    state.autoSortBanner = '';
    state.before = {
      report: scenario.before,
      label: `synthetic-${scenario.id}-before.json`,
      synthetic: true,
    };
    state.after = {
      report: scenario.after,
      label: `synthetic-${scenario.id}-after.json`,
      synthetic: true,
    };
    els.beforeInput.value = '';
    els.afterInput.value = '';
    els.allowDomainCheckbox.checked = false;
    if (updateHash) {
      const nextHash = `#example=${scenario.id}`;
      if (window.location.hash !== nextHash) {
        window.history.replaceState(
          null,
          '',
          `${window.location.pathname}${window.location.search}${nextHash}`,
        );
      }
    }
    syncScenarioButtons();
    renderSlotMeta('before');
    renderSlotMeta('after');
    recompute();
  };

  const resetAll = (): void => {
    state.mode = 'empty';
    state.activeScenario = null;
    state.autoSortBanner = '';
    state.before = { report: null, label: '', synthetic: false };
    state.after = { report: null, label: '', synthetic: false };
    state.diffFilter = 'ALL';
    state.singleFilter = 'ALL';
    state.query = '';
    els.beforeInput.value = '';
    els.afterInput.value = '';
    if (els.explorerSearch) els.explorerSearch.value = '';
    els.allowDomainCheckbox.checked = false;
    syncScenarioButtons();
    renderSlotMeta('before');
    renderSlotMeta('after');
    clearBanners();
    clearPreview();
    if (window.location.hash.startsWith('#example=')) {
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
    }
  };

  const wireDropZone = (
    slot: 'before' | 'after',
    zone: HTMLElement,
    input: HTMLInputElement,
  ): void => {
    const setActive = (active: boolean): void => {
      zone.classList.toggle('is-dragover', active);
    };

    zone.addEventListener('dragenter', (event) => {
      event.preventDefault();
      setActive(true);
    });
    zone.addEventListener('dragover', (event) => {
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
      setActive(true);
    });
    zone.addEventListener('dragleave', (event) => {
      const next = event.relatedTarget;
      if (next instanceof Node && zone.contains(next)) return;
      setActive(false);
    });
    zone.addEventListener('drop', (event) => {
      event.preventDefault();
      event.stopPropagation();
      setActive(false);
      const files = event.dataTransfer?.files;
      if (files && files.length > 0) {
        input.value = '';
        void loadFiles(slot, files);
      }
    });

    input.addEventListener('change', () => {
      if (input.files && input.files.length > 0) {
        void loadFiles(slot, input.files);
      }
    });
  };

  wireDropZone('before', els.beforeDrop, els.beforeInput);
  wireDropZone('after', els.afterDrop, els.afterInput);

  if (els.dropGrid) {
    els.dropGrid.addEventListener('dragover', (event) => {
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    });
    els.dropGrid.addEventListener('drop', (event) => {
      event.preventDefault();
      const files = event.dataTransfer?.files;
      if (files && files.length > 0) {
        void loadFiles('before', files);
      }
    });
  }

  if (els.swapButton) {
    els.swapButton.addEventListener('click', () => {
      swapSlots();
    });
  }

  els.allowDomainCheckbox.addEventListener('change', () => {
    recompute();
  });

  if (els.explorerSearch) {
    els.explorerSearch.addEventListener('input', () => {
      state.query = els.explorerSearch?.value ?? '';
      renderActiveExplorer();
    });
  }

  for (const button of els.scenarioButtons) {
    button.addEventListener('click', () => {
      const id = button.dataset.demoScenario;
      if (id) loadSyntheticScenario(id, true);
    });
  }

  els.downloadButton.addEventListener('click', () => {
    if (!state.lastHtml) return;
    const filename = state.mode === 'single' ? CHECK_HTML_FILENAME : DIFF_HTML_FILENAME;
    triggerDownload(state.lastHtml, 'text/html;charset=utf-8', filename);
  });

  if (els.downloadJsonButton) {
    els.downloadJsonButton.addEventListener('click', () => {
      if (!state.lastJsonExport) return;
      const filename = state.mode === 'single' ? CHECK_JSON_FILENAME : DIFF_JSON_FILENAME;
      triggerDownload(state.lastJsonExport, 'application/json;charset=utf-8', filename);
    });
  }

  if (els.copyMdButton) {
    els.copyMdButton.addEventListener('click', async () => {
      let md = '';
      if (state.mode === 'diff' && state.lastDiff) {
        md = buildDiffMarkdownSummary(state.lastDiff, state.lastSynthetic);
      } else if (state.mode === 'single' && state.lastSingleReport) {
        md = buildSingleMarkdownSummary(state.lastSingleReport, state.lastSynthetic);
      }
      if (!md) return;
      const ok = await copyText(md);
      flashCopyStatus(
        ok
          ? 'PR / Slack Markdown summary copied.'
          : 'Copy failed — download the HTML or JSON report instead.',
      );
    });
  }

  if (els.copyEmailButton) {
    els.copyEmailButton.addEventListener('click', async () => {
      let email = '';
      if (state.mode === 'diff' && state.lastDiff) {
        email = buildDiffClientEmail(state.lastDiff, state.lastSynthetic);
      } else if (state.mode === 'single' && state.lastSingleReport) {
        email = buildSingleClientEmail(state.lastSingleReport, state.lastSynthetic);
      }
      if (!email) return;
      const ok = await copyText(email);
      flashCopyStatus(
        ok
          ? 'Plain-English client email copied.'
          : 'Copy failed — download the HTML report instead.',
      );
    });
  }

  els.resetButton.addEventListener('click', () => {
    resetAll();
  });

  const applyHashExample = (): void => {
    const match = /^#example=([a-z0-9-]+)$/.exec(window.location.hash);
    if (match) {
      const scenario = findScenario(match[1] ?? '');
      if (scenario) {
        loadSyntheticScenario(scenario.id, false);
      }
    }
  };

  window.addEventListener('hashchange', applyHashExample);

  syncScenarioButtons();
  renderSlotMeta('before');
  renderSlotMeta('after');
  applyHashExample();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initCompareTool);
} else {
  initCompareTool();
}

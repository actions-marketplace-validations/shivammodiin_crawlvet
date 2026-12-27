/**
 * Browser-only /compare/ route controller.
 * Zero network calls, zero browser storage, zero cookies, zero unsafe DOM injection.
 * Uses the exact shared @crawlvet/diff, @crawlvet/core, and @crawlvet/playbooks pure modules.
 */

import { buildDiffViewModel, renderDiffHtmlReport } from '../../packages/core/src/index.ts';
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
const DOWNLOAD_FILENAME = 'crawlvet-diff-report.html';

type FilterClass =
  | 'ALL'
  | 'REGRESSION'
  | 'COVERAGE_LOST'
  | 'IMPROVEMENT'
  | 'COVERAGE_GAINED'
  | 'UNCHANGED';

interface SlotState {
  report: CheckReportLike | null;
  label: string;
  synthetic: boolean;
}

interface Elements {
  beforeInput: HTMLInputElement;
  afterInput: HTMLInputElement;
  beforeDrop: HTMLElement;
  afterDrop: HTMLElement;
  beforeMeta: HTMLElement;
  afterMeta: HTMLElement;
  allowDomainCheckbox: HTMLInputElement;
  scenarioButtons: HTMLButtonElement[];
  scenarioStatus: HTMLElement | null;
  downloadButton: HTMLButtonElement;
  copyMdButton: HTMLButtonElement | null;
  copyMdStatus: HTMLElement | null;
  resetButton: HTMLButtonElement;
  errorBox: HTMLElement;
  outputSection: HTMLElement;
  summaryBox: HTMLElement;
  explorerRoot: HTMLElement | null;
  explorerFilters: HTMLElement | null;
  explorerSearch: HTMLInputElement | null;
  explorerCount: HTMLElement | null;
  explorerBody: HTMLElement | null;
  frame: HTMLIFrameElement;
}

const INCOMPATIBILITY_MESSAGES: Readonly<Record<string, string>> = {
  DOMAIN_MISMATCH:
    'The two reports target different domains. Check "Allow comparing two different domains (staging vs production)" to compare them intentionally.',
  SCHEMA_MISMATCH:
    'Incompatible schemaVersion values. Both reports must be generated with the same CrawlVet report schema version.',
  CHECK_SET_MISMATCH:
    'Incompatible checkSetVersion values. Both reports must use the same check set version.',
  OBSERVATION_MODE_MISMATCH:
    'OBSERVATION_MODE_MISMATCH: one report ran in local/loopback mode and the other ran against a public host. Compare local-to-local or public-to-public snapshots.',
  INVALID_REPORT:
    'One or both files did not pass CheckReport v3 structural validation. Re-generate them with the CrawlVet CLI.',
};

const FILTER_OPTIONS: readonly { readonly key: FilterClass; readonly label: string }[] = [
  { key: 'ALL', label: 'All' },
  { key: 'REGRESSION', label: 'Regressions' },
  { key: 'COVERAGE_LOST', label: 'Coverage Lost' },
  { key: 'IMPROVEMENT', label: 'Improvements' },
  { key: 'COVERAGE_GAINED', label: 'Coverage Gained' },
  { key: 'UNCHANGED', label: 'Unchanged' },
];

const playbooks = getAllPlaybooks();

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

function validateLoadedFile(file: File): string | null {
  if (file.size > MAX_FILE_BYTES) {
    return `"${file.name}" is ${formatBytes(file.size)}, which exceeds the 2.00 MiB per-file limit. No file was parsed.`;
  }
  return null;
}

function describeReport(report: CheckReportLike, sourceLabel: string, synthetic: boolean): string {
  const mode = report.observationMode ?? (report.localMode ? 'local' : 'public');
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

function findScenario(id: string): DemoScenario | undefined {
  return DEMO_SCENARIOS.find((scenario) => scenario.id === id);
}

function parseReportJson(
  rawText: string,
  fileName: string,
): { ok: true; report: CheckReportLike } | { ok: false; error: string } {
  const cleaned = rawText.replace(/^\uFEFF/, '');
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'invalid JSON syntax';
    return {
      ok: false,
      error: `Could not parse "${fileName}" as JSON: ${detail}.`,
    };
  }
  if (!isValidCheckReport(parsed)) {
    return {
      ok: false,
      error: `"${fileName}" is valid JSON, but not a valid CrawlVet CheckReport. Expected schemaVersion, checkSetVersion, domain, checkedAt ISO timestamp, 20 results (IDs 1–20), pages array, and robots object.`,
    };
  }
  return { ok: true, report: parsed };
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

function buildMarkdownSummary(diff: ReportDiff, synthetic: boolean): string {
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
    lines.push('| --- | --- | --- | --- |');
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

function pillClassForDiff(cls: DiffClass): string {
  switch (cls) {
    case 'REGRESSION':
      return 'pill pill-danger';
    case 'COVERAGE_LOST':
      return 'pill pill-warn';
    case 'IMPROVEMENT':
      return 'pill pill-ok';
    case 'COVERAGE_GAINED':
      return 'pill';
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

function countForFilter(diff: ReportDiff, key: FilterClass): number {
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

function initCompareTool(): void {
  const beforeInput = byId<HTMLInputElement>('compare-before-input');
  const afterInput = byId<HTMLInputElement>('compare-after-input');
  const beforeDrop = byId<HTMLElement>('compare-before-drop');
  const afterDrop = byId<HTMLElement>('compare-after-drop');
  const beforeMeta = byId<HTMLElement>('compare-before-meta');
  const afterMeta = byId<HTMLElement>('compare-after-meta');
  const allowDomainCheckbox = byId<HTMLInputElement>('compare-allow-domain-mapping');
  const scenarioButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-demo-scenario]')];
  const scenarioStatus = byId<HTMLElement>('compare-scenario-status');
  const downloadButton = byId<HTMLButtonElement>('compare-download');
  const copyMdButton = byId<HTMLButtonElement>('compare-copy-md');
  const copyMdStatus = byId<HTMLElement>('compare-copy-status');
  const resetButton = byId<HTMLButtonElement>('compare-reset');
  const errorBox = byId<HTMLElement>('compare-error');
  const outputSection = byId<HTMLElement>('compare-output');
  const summaryBox = byId<HTMLElement>('compare-summary');
  const explorerRoot = byId<HTMLElement>('compare-explorer');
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
    beforeInput,
    afterInput,
    beforeDrop,
    afterDrop,
    beforeMeta,
    afterMeta,
    allowDomainCheckbox,
    scenarioButtons,
    scenarioStatus,
    downloadButton,
    copyMdButton,
    copyMdStatus,
    resetButton,
    errorBox,
    outputSection,
    summaryBox,
    explorerRoot,
    explorerFilters,
    explorerSearch,
    explorerCount,
    explorerBody,
    frame,
  };

  const playbooksBaseHref = els.explorerRoot?.dataset.playbooksHref ?? '../playbooks/';

  const state: {
    before: SlotState;
    after: SlotState;
    lastHtml: string;
    lastDiff: ReportDiff | null;
    lastSynthetic: boolean;
    activeScenario: DemoScenario | null;
    filter: FilterClass;
    query: string;
  } = {
    before: { report: null, label: '', synthetic: false },
    after: { report: null, label: '', synthetic: false },
    lastHtml: '',
    lastDiff: null,
    lastSynthetic: false,
    activeScenario: null,
    filter: 'ALL',
    query: '',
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
        : 'Select one of the 4 synthetic scenarios or drop your own before.json and after.json files (UTF-8, UTF-8 BOM, UTF-16 LE/BE).';
    }
  };

  const clearError = (): void => {
    els.errorBox.replaceChildren();
    els.errorBox.hidden = true;
  };

  const showError = (title: string, message: string): void => {
    els.errorBox.replaceChildren(
      makeEl('strong', undefined, title),
      document.createTextNode(` ${message}`),
    );
    els.errorBox.hidden = false;
  };

  const clearPreview = (): void => {
    state.lastHtml = '';
    state.lastDiff = null;
    state.lastSynthetic = false;
    els.downloadButton.disabled = true;
    if (els.copyMdButton) els.copyMdButton.disabled = true;
    if (els.copyMdStatus) els.copyMdStatus.textContent = '';
    els.summaryBox.replaceChildren();
    if (els.explorerFilters) els.explorerFilters.replaceChildren();
    if (els.explorerBody) els.explorerBody.replaceChildren();
    if (els.explorerCount) els.explorerCount.textContent = '';
    els.frame.removeAttribute('srcdoc');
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
      target.textContent = 'No file selected (max 2.00 MiB JSON).';
      drop.classList.remove('is-loaded');
    }
  };

  const renderExplorer = (): void => {
    if (!state.lastDiff || !els.explorerFilters || !els.explorerBody || !els.explorerCount) {
      return;
    }
    const diff = state.lastDiff;
    const filterButtons: HTMLButtonElement[] = [];
    for (const option of FILTER_OPTIONS) {
      const count = countForFilter(diff, option.key);
      const btn = makeEl('button', 'filter-btn', `${option.label} (${count})`);
      btn.type = 'button';
      btn.setAttribute('aria-pressed', state.filter === option.key ? 'true' : 'false');
      btn.addEventListener('click', () => {
        state.filter = option.key;
        renderExplorer();
      });
      filterButtons.push(btn);
    }
    els.explorerFilters.replaceChildren(...filterButtons);

    const query = state.query.trim().toLowerCase();
    const matchingChecks = diff.changes.filter((entry) => {
      const classOk = state.filter === 'ALL' || entry.classification === state.filter;
      return classOk && matchesSearchCheck(entry, query);
    });
    const matchingPages = diff.pageChanges.filter((entry) => {
      const classOk = state.filter === 'ALL' || entry.classification === state.filter;
      return classOk && matchesSearchPage(entry, query);
    });
    const matchingBots = diff.botChanges.filter((entry) => {
      const classOk = state.filter === 'ALL' || entry.classification === state.filter;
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

  const renderSummary = (diff: ReportDiff, synthetic: boolean): void => {
    const viewModel = buildDiffViewModel(diff, {
      synthetic,
      playbooks,
      ...(state.before.report ? { beforeReport: state.before.report } : {}),
      ...(state.after.report ? { afterReport: state.after.report } : {}),
    });

    const header = makeEl('div', 'compare-summary-head');
    const titleWrap = makeEl('div');
    const badges = makeEl('div', 'compare-badges');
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

    const unresolvedCount = diff.changes.filter((entry) => entry.priorFailureUnresolved).length;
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

  const recompute = (): void => {
    clearError();
    if (!state.before.report || !state.after.report) {
      clearPreview();
      return;
    }

    const synthetic = state.before.synthetic && state.after.synthetic;
    const diffLabel = synthetic
      ? (state.activeScenario?.diffLabel ?? 'Synthetic demo (example.test)')
      : undefined;
    const diff = compareReports(state.before.report, state.after.report, {
      allowTargetMapping: els.allowDomainCheckbox.checked,
      ...(diffLabel ? { label: diffLabel } : {}),
    });

    if (!diff.comparable) {
      clearPreview();
      const reasonText =
        INCOMPATIBILITY_MESSAGES[diff.reason] ?? `Reports could not be compared (${diff.reason}).`;
      showError(`Cannot compare reports (${diff.reason}).`, reasonText);
      return;
    }

    const html = renderDiffHtmlReport(diff, {
      synthetic,
      playbooks,
      beforeReport: state.before.report,
      afterReport: state.after.report,
    });

    state.lastHtml = html;
    state.lastDiff = diff;
    state.lastSynthetic = synthetic;
    state.filter = 'ALL';
    if (els.explorerSearch) {
      els.explorerSearch.value = '';
      state.query = '';
    }
    renderSummary(diff, synthetic);
    renderExplorer();
    els.frame.srcdoc = html;
    els.downloadButton.disabled = false;
    if (els.copyMdButton) els.copyMdButton.disabled = false;
    els.outputSection.hidden = false;
  };

  const loadFile = async (slot: 'before' | 'after', file: File | undefined): Promise<void> => {
    if (!file) return;
    clearError();
    const sizeError = validateLoadedFile(file);
    if (sizeError !== null) {
      state[slot] = { report: null, label: '', synthetic: false };
      renderSlotMeta(slot);
      clearPreview();
      showError('File too large.', sizeError);
      return;
    }

    let text: string;
    try {
      const buffer = await file.arrayBuffer();
      text = decodeJsonBytes(new Uint8Array(buffer));
    } catch {
      state[slot] = { report: null, label: '', synthetic: false };
      renderSlotMeta(slot);
      clearPreview();
      showError('Could not read file.', `Failed to read "${file.name}" in the browser.`);
      return;
    }

    const parsed = parseReportJson(text, file.name);
    if (!parsed.ok) {
      state[slot] = { report: null, label: '', synthetic: false };
      renderSlotMeta(slot);
      clearPreview();
      showError('Invalid report file.', parsed.error);
      return;
    }

    state.activeScenario = null;
    state[slot] = {
      report: parsed.report,
      label: file.name,
      synthetic: false,
    };
    syncScenarioButtons();
    renderSlotMeta(slot);
    recompute();
  };

  const loadSyntheticScenario = (scenarioId: string, updateHash: boolean): void => {
    const scenario = findScenario(scenarioId) ?? findScenario(DEFAULT_SCENARIO_ID);
    if (!scenario) return;
    state.activeScenario = scenario;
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
    state.activeScenario = null;
    state.before = { report: null, label: '', synthetic: false };
    state.after = { report: null, label: '', synthetic: false };
    state.filter = 'ALL';
    state.query = '';
    els.beforeInput.value = '';
    els.afterInput.value = '';
    if (els.explorerSearch) els.explorerSearch.value = '';
    els.allowDomainCheckbox.checked = false;
    syncScenarioButtons();
    renderSlotMeta('before');
    renderSlotMeta('after');
    clearError();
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
      setActive(false);
      const file = event.dataTransfer?.files?.[0];
      if (file) {
        input.value = '';
        void loadFile(slot, file);
      }
    });

    input.addEventListener('change', () => {
      const file = input.files?.[0];
      void loadFile(slot, file);
    });
  };

  wireDropZone('before', els.beforeDrop, els.beforeInput);
  wireDropZone('after', els.afterDrop, els.afterInput);

  els.allowDomainCheckbox.addEventListener('change', () => {
    recompute();
  });

  if (els.explorerSearch) {
    els.explorerSearch.addEventListener('input', () => {
      state.query = els.explorerSearch?.value ?? '';
      renderExplorer();
    });
  }

  for (const button of els.scenarioButtons) {
    button.addEventListener('click', () => {
      const id = button.dataset.demoScenario;
      if (id) loadSyntheticScenario(id, true);
    });
  }

  if (els.copyMdButton) {
    let copyTimer: number | null = null;
    els.copyMdButton.addEventListener('click', async () => {
      if (!state.lastDiff) return;
      const md = buildMarkdownSummary(state.lastDiff, state.lastSynthetic);
      const ok = await copyText(md);
      if (els.copyMdStatus) {
        els.copyMdStatus.textContent = ok
          ? 'Markdown summary copied (PR / Slack / Email safe).'
          : 'Copy failed — select from the downloaded HTML report instead.';
        if (copyTimer !== null) window.clearTimeout(copyTimer);
        copyTimer = window.setTimeout(() => {
          if (els.copyMdStatus) els.copyMdStatus.textContent = '';
        }, 2800);
      }
    });
  }

  els.downloadButton.addEventListener('click', () => {
    if (!state.lastHtml) return;
    const blob = new Blob([state.lastHtml], { type: 'text/html;charset=utf-8' });
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = DOWNLOAD_FILENAME;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    window.setTimeout(() => {
      URL.revokeObjectURL(objectUrl);
    }, 1000);
  });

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

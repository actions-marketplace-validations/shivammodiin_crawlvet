/**
 * Browser-only /compare/ route controller.
 * Zero network calls, zero browser storage, zero cookies, zero unsafe DOM injection.
 * Uses the exact shared @crawlvet/diff, @crawlvet/core, and @crawlvet/playbooks pure modules.
 */

import { buildDiffViewModel, renderDiffHtmlReport } from '../../packages/core/src/index.ts';
import {
  type CheckReportLike,
  compareReports,
  isValidCheckReport,
  type ReportDiff,
} from '../../packages/diff/src/index.ts';
import { getAllPlaybooks } from '../../packages/playbooks/src/index.ts';
import { DEFAULT_SCENARIO_ID, DEMO_SCENARIOS, type DemoScenario } from './demo-fixtures.ts';

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const DOWNLOAD_FILENAME = 'crawlvet-diff-report.html';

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
  demoButton: HTMLButtonElement;
  scenarioButtons: HTMLButtonElement[];
  scenarioStatus: HTMLElement | null;
  downloadButton: HTMLButtonElement;
  resetButton: HTMLButtonElement;
  errorBox: HTMLElement;
  outputSection: HTMLElement;
  summaryBox: HTMLElement;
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

function initCompareTool(): void {
  const beforeInput = byId<HTMLInputElement>('compare-before-input');
  const afterInput = byId<HTMLInputElement>('compare-after-input');
  const beforeDrop = byId<HTMLElement>('compare-before-drop');
  const afterDrop = byId<HTMLElement>('compare-after-drop');
  const beforeMeta = byId<HTMLElement>('compare-before-meta');
  const afterMeta = byId<HTMLElement>('compare-after-meta');
  const allowDomainCheckbox = byId<HTMLInputElement>('compare-allow-domain-mapping');
  const demoButton = byId<HTMLButtonElement>('compare-load-demo');
  const scenarioButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-demo-scenario]')];
  const scenarioStatus = byId<HTMLElement>('compare-scenario-status');
  const downloadButton = byId<HTMLButtonElement>('compare-download');
  const resetButton = byId<HTMLButtonElement>('compare-reset');
  const errorBox = byId<HTMLElement>('compare-error');
  const outputSection = byId<HTMLElement>('compare-output');
  const summaryBox = byId<HTMLElement>('compare-summary');
  const frame = byId<HTMLIFrameElement>('compare-frame');

  if (
    !beforeInput ||
    !afterInput ||
    !beforeDrop ||
    !afterDrop ||
    !beforeMeta ||
    !afterMeta ||
    !allowDomainCheckbox ||
    !demoButton ||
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
    demoButton,
    scenarioButtons,
    scenarioStatus,
    downloadButton,
    resetButton,
    errorBox,
    outputSection,
    summaryBox,
    frame,
  };

  const state: {
    before: SlotState;
    after: SlotState;
    lastHtml: string;
    activeScenario: DemoScenario | null;
  } = {
    before: { report: null, label: '', synthetic: false },
    after: { report: null, label: '', synthetic: false },
    lastHtml: '',
    activeScenario: null,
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
        : 'Select a synthetic scenario or drop your own before.json and after.json files (UTF-8, UTF-8 BOM, UTF-16 LE/BE).';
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
    els.downloadButton.disabled = true;
    els.summaryBox.replaceChildren();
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
    renderSummary(diff, synthetic);
    els.frame.srcdoc = html;
    els.downloadButton.disabled = false;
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
    els.beforeInput.value = '';
    els.afterInput.value = '';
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

  els.demoButton.addEventListener('click', () => {
    loadSyntheticScenario(state.activeScenario?.id ?? DEFAULT_SCENARIO_ID, true);
  });

  for (const button of els.scenarioButtons) {
    button.addEventListener('click', () => {
      const id = button.dataset.demoScenario;
      if (id) loadSyntheticScenario(id, true);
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

/**
 * Self-contained, zero-JavaScript, offline-safe HTML5 report renderer.
 * Emits a strict Content-Security-Policy blocking scripts and external fetches,
 * responsive light/dark CSS, print rules for A4/US Letter, and accessible native disclosures.
 */

import { CHART_STYLES, renderReportCharts } from './html-charts.ts';
import { escapeAttr, escapeHtml as escapeRawHtml, safeHref } from './html-escape.ts';
import type { ExpectationViolation, IgnoredFinding } from './policy.ts';
import {
  type BotMatrixRow,
  buildCheckViewModel,
  buildDiffViewModel,
  type CheckReportInput,
  type CoverageLostItem,
  type LlmsTxtViewModel,
  normalizeCustomTitle,
  normalizeReportNotes,
  type PlaybookLike,
  type ReportDiffInput,
  type ReportItemViewModel,
  type ReportViewModel,
  type SummaryTone,
  type TimingViewModel,
  type ViewModelOptions,
} from './report-view-model.ts';

function escapeHtml(value: unknown): string {
  return escapeRawHtml(value).replace(/\r\n?/g, '\n');
}

const CSP_POLICY =
  "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none';";

const STYLES = `:root{color-scheme:light dark;--bg:#FFFFFF;--ink:#17212B;--muted:#4A5A6B;--surface:#F6F8FA;--surface2:#EEF2F6;--border:#D7DEE6;--accent:#0F4C81;--pass-fg:#14532D;--pass-bg:#ECFDF3;--pass-bd:#86EFAC;--warn-fg:#7C2D12;--warn-bg:#FFF7ED;--warn-bd:#FDBA74;--fail-fg:#7F1D1D;--fail-bg:#FEF2F2;--fail-bd:#FCA5A5;--unk-fg:#3B2F63;--unk-bg:#F5F3FF;--unk-bd:#C4B5FD;--na-fg:#334155;--na-bg:#F1F5F9;--na-bd:#CBD5E1;--synth-fg:#713F12;--synth-bg:#FEF9C3;--synth-bd:#EAB308}
@media (prefers-color-scheme:dark){:root{--bg:#10151D;--ink:#E7EDF5;--muted:#9FB0C4;--surface:#171F2A;--surface2:#1E2836;--border:#2B3746;--accent:#7CC4FA;--pass-fg:#86EFAC;--pass-bg:#0E291A;--pass-bd:#1E5A37;--warn-fg:#FDBA74;--warn-bg:#2E1C0E;--warn-bd:#7A4319;--fail-fg:#FCA5A5;--fail-bg:#2F1215;--fail-bd:#7F262C;--unk-fg:#C4B5FD;--unk-bg:#201A36;--unk-bd:#564691;--na-fg:#CBD5E1;--na-bg:#1B2430;--na-bd:#3A495C;--synth-fg:#FDE047;--synth-bg:#2C250B;--synth-bd:#856D17}}
*,*::before,*::after{box-sizing:border-box}
html,body{margin:0;padding:0;background:var(--bg);color:var(--ink);font-family:system-ui,-apple-system,'Segoe UI',sans-serif;font-size:15px;line-height:1.5}
body{padding:16px}
.wrap{max-width:980px;margin:0 auto}
code,.mono{font-family:ui-monospace,'Cascadia Mono',Consolas,monospace;font-size:.9em;overflow-wrap:anywhere}
a{color:var(--accent);text-decoration:underline;overflow-wrap:anywhere}
.hdr{border:1px solid var(--border);background:var(--surface);border-radius:10px;padding:16px;margin-bottom:16px}
.hdr-top{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:8px}
.brand{font-weight:700;font-size:.95rem;letter-spacing:.01em;color:var(--accent)}
h1{font-size:1.35rem;line-height:1.25;margin:0 0 4px;overflow-wrap:anywhere}
h2{font-size:1.05rem;line-height:1.3;margin:0 0 10px}
h3{font-size:.95rem;line-height:1.3;margin:12px 0 6px}
.sub{color:var(--muted);margin:0 0 10px;font-size:.92rem}
.meta{display:flex;flex-wrap:wrap;gap:6px 14px;font-size:.84rem;color:var(--muted);margin:0 0 12px;padding:0;list-style:none}
.badge{display:inline-block;padding:2px 8px;border-radius:999px;font-size:.75rem;font-weight:700;letter-spacing:.02em;border:1px solid var(--border);background:var(--surface2);color:var(--ink);vertical-align:middle}
.t-pass,.b-complete{color:var(--pass-fg);background:var(--pass-bg);border-color:var(--pass-bd)}
.t-warn,.b-not-comparable{color:var(--warn-fg);background:var(--warn-bg);border-color:var(--warn-bd)}
.t-fail,.b-blocked,.b-unreachable{color:var(--fail-fg);background:var(--fail-bg);border-color:var(--fail-bd)}
.t-unknown,.b-partial{color:var(--unk-fg);background:var(--unk-bg);border-color:var(--unk-bd)}
.t-na{color:var(--na-fg);background:var(--na-bg);border-color:var(--na-bd)}
.t-neutral{color:var(--ink);background:var(--surface2);border-color:var(--border)}
.b-synth{color:var(--synth-fg);background:var(--synth-bg);border-color:var(--synth-bd)}
.verdict{border:1px solid var(--border);border-left-width:5px;border-radius:8px;padding:10px 12px;background:var(--bg)}
.verdict strong{display:block;font-size:.96rem;margin-bottom:2px}
.verdict p{margin:0;font-size:.88rem;color:var(--muted)}
section{margin-bottom:18px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:8px}
.stat{border:1px solid var(--border);border-radius:8px;padding:10px;background:var(--surface)}
.stat-lbl{font-size:.76rem;color:var(--muted);text-transform:uppercase;letter-spacing:.04em}
.stat-val{font-size:1.35rem;font-weight:700;line-height:1.2;margin-top:2px}
.card{border:1px solid var(--border);border-left-width:4px;border-radius:8px;padding:12px;background:var(--surface);margin-bottom:10px}
.card-hdr{display:flex;flex-wrap:wrap;gap:6px 8px;align-items:center;margin-bottom:6px}
.card-title{font-weight:600;margin:0;overflow-wrap:anywhere}
.card-meta{font-size:.8rem;color:var(--muted);margin:0 0 6px}
.ev-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:8px;margin-top:6px}
.ev-box{border:1px solid var(--border);border-radius:6px;padding:8px;background:var(--bg)}
.ev-box h4{font-size:.78rem;text-transform:uppercase;letter-spacing:.04em;color:var(--muted);margin:0 0 4px}
.ev-list{margin:4px 0 0;padding-left:18px;font-size:.86rem}
.ev-list li{overflow-wrap:anywhere;margin-bottom:2px}
.cov-box{border:2px solid var(--unk-bd);background:var(--unk-bg);border-radius:10px;padding:14px}
.notes-box{border:1px solid var(--border);border-left:4px solid var(--accent);border-radius:8px;padding:12px 14px;background:var(--surface)}
.notes-box p{margin:6px 0 0;font-size:.9rem;overflow-wrap:anywhere}
.notes-box p:first-of-type{margin-top:0}
.cov-item{border:1px solid var(--border);border-radius:8px;padding:10px;background:var(--bg);margin-top:8px}
.cov-item p{margin:4px 0;font-size:.88rem;overflow-wrap:anywhere}
details{border:1px solid var(--border);border-radius:8px;background:var(--surface);margin-bottom:8px;overflow:hidden}
summary{cursor:pointer;padding:9px 12px;font-weight:600;font-size:.9rem;list-style-position:inside}
summary:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
.det-body{padding:0 12px 12px;border-top:1px solid var(--border);font-size:.88rem}
.pb{margin-top:8px;background:var(--bg)}
.pb-list{margin:6px 0;padding-left:18px}
.pb-list li{margin-bottom:4px;overflow-wrap:anywhere}
.table-wrap{overflow-x:auto;-webkit-overflow-scrolling:touch;border:1px solid var(--border);border-radius:8px;background:var(--surface)}
table{width:100%;border-collapse:collapse;font-size:.84rem;min-width:480px}
th,td{padding:7px 9px;border-bottom:1px solid var(--border);text-align:left;vertical-align:top;overflow-wrap:anywhere}
th{background:var(--surface2);font-weight:600;white-space:nowrap}
tr:last-child td{border-bottom:0}
.muted{color:var(--muted)}
.empty{border:1px dashed var(--border);border-radius:8px;padding:10px 12px;color:var(--muted);font-size:.88rem;background:var(--surface)}
.foot{border-top:1px solid var(--border);padding-top:10px;margin-top:20px;font-size:.8rem;color:var(--muted)}
@media print{@page{margin:12mm}:root{--bg:#FFFFFF;--ink:#17212B;--muted:#4A5A6B;--surface:#F6F8FA;--surface2:#EEF2F6;--border:#D7DEE6;--accent:#0F4C81;--pass-fg:#14532D;--pass-bg:#ECFDF3;--pass-bd:#86EFAC;--warn-fg:#7C2D12;--warn-bg:#FFF7ED;--warn-bd:#FDBA74;--fail-fg:#7F1D1D;--fail-bg:#FEF2F2;--fail-bd:#FCA5A5;--unk-fg:#3B2F63;--unk-bg:#F5F3FF;--unk-bd:#C4B5FD;--na-fg:#334155;--na-bg:#F1F5F9;--na-bd:#CBD5E1;--synth-fg:#713F12;--synth-bg:#FEF9C3;--synth-bd:#EAB308}body{padding:0;font-size:10pt}.card,.cov-box,.notes-box,tr,.stat,.verdict{break-inside:avoid;page-break-inside:avoid}.table-wrap{overflow:visible}table{min-width:0;font-size:8.5pt}details[data-print-open]::details-content{display:block;content-visibility:visible}details[data-print-open]>.det-body{display:block}}
${CHART_STYLES}`;

function renderSafeUrlOrCode(raw: string): string {
  const safe = safeHref(raw);
  if (safe !== null) {
    return `<a href="${escapeAttr(safe)}" rel="noopener noreferrer">${escapeHtml(safe)}</a>`;
  }
  return `<code>${escapeHtml(raw)}</code>`;
}

function toneClass(tone: SummaryTone): string {
  return `t-${tone}`;
}

function formatBoolAllow(value: boolean | null | undefined): string {
  if (value === true) return '<span class="badge t-pass">ALLOWED</span>';
  if (value === false) return '<span class="badge t-fail">BLOCKED</span>';
  return '<span class="badge t-unknown">UNKNOWN</span>';
}

function renderEvidenceList(lines: readonly string[]): string {
  if (lines.length === 0) return '<p class="muted">No evidence lines recorded.</p>';
  return `<ul class="ev-list">${lines.map((line) => `<li>${escapeHtml(line)}</li>`).join('')}</ul>`;
}

function renderPlaybook(playbook: PlaybookLike): string {
  const steps = playbook.steps
    .map(
      (step) =>
        `<li><span class="badge t-neutral">${escapeHtml(step.platform)}</span> ${escapeHtml(step.text)}</li>`,
    )
    .join('');
  return `<details class="pb" data-print-open><summary>Fix &amp; verification playbook (verify in ${escapeHtml(playbook.verificationDays)} days)</summary><div class="det-body"><p><strong>Why it matters:</strong> ${escapeHtml(playbook.why)}</p><ul class="pb-list">${steps}</ul><p><strong>Expected signal:</strong> ${escapeHtml(playbook.expectedSignal)}</p><p><strong>Rollback:</strong> ${escapeHtml(playbook.rollback)}</p></div></details>`;
}

function renderItemCard(item: ReportItemViewModel, showDiffEvidence: boolean): string {
  const cls = toneClass(item.tone);
  const metaParts = [`#${item.checkId}`, item.key, item.domain];
  const flags: string[] = [];
  if (item.priorFailureUnresolved) {
    flags.push('<span class="badge t-fail">PRIOR FAILURE UNRESOLVED</span>');
  }
  if (item.unverifiedBaseline) {
    flags.push('<span class="badge t-unknown">UNVERIFIED BASELINE</span>');
  }
  const evidenceHtml =
    showDiffEvidence && (item.beforeEvidence !== undefined || item.afterEvidence !== undefined)
      ? `<div class="ev-grid"><div class="ev-box"><h4>Before</h4>${renderEvidenceList(item.beforeEvidence ?? [])}</div><div class="ev-box"><h4>After</h4>${renderEvidenceList(item.afterEvidence ?? [])}</div></div>`
      : renderEvidenceList(item.evidence);
  const reasonHtml = item.reason ? `<p class="card-meta">${escapeHtml(item.reason)}</p>` : '';
  const playbookHtml = item.playbook ? renderPlaybook(item.playbook) : '';
  return `<article class="card ${cls}"><div class="card-hdr"><span class="badge ${cls}">${escapeHtml(item.statusLabel)}</span>${flags.join('')}<h3 class="card-title">${escapeHtml(item.title)}</h3></div><p class="card-meta mono">${escapeHtml(metaParts.join(' · '))}</p>${reasonHtml}${evidenceHtml}${playbookHtml}</article>`;
}

function renderCoverageLostItem(item: CoverageLostItem): string {
  const causeCls =
    item.causeTone === 'blocked'
      ? 't-fail'
      : item.causeTone === 'unreachable'
        ? 't-warn'
        : 't-unknown';
  const idMeta = item.checkId !== undefined ? `#${item.checkId} · ` : '';
  const domainMeta = item.domain ? ` · ${item.domain}` : '';
  const priorFlag = item.priorFailureUnresolved
    ? ' <span class="badge t-fail">PRIOR FAILURE UNRESOLVED</span>'
    : '';
  const evHtml = item.evidence.length > 0 ? renderEvidenceList(item.evidence) : '';
  return `<article class="cov-item"><div class="card-hdr"><span class="badge ${causeCls}">${escapeHtml(item.causeLabel)}</span><span class="badge t-unknown">${escapeHtml(item.statusLabel)}</span>${priorFlag}<strong class="card-title">${escapeHtml(item.title)}</strong></div><p class="card-meta mono">${escapeHtml(`${idMeta}${item.key}${domainMeta}`)}</p><p>${escapeHtml(item.detail)}</p><p class="muted"><strong>Next step:</strong> ${escapeHtml(item.remediation)}</p>${evHtml}</article>`;
}

function renderBotMatrix(rows: readonly BotMatrixRow[], mode: 'check' | 'diff'): string {
  const isDiff = mode === 'diff';
  const headCols = isDiff
    ? '<th>Bot</th><th>Group</th><th>Before</th><th>After</th><th>Change</th><th>Semantics</th>'
    : '<th>Bot</th><th>Group</th><th>Home</th><th>Paths</th><th>Semantics</th>';
  const bodyRows = rows
    .map((row) => {
      const pathEntries = row.allowedPaths ? Object.entries(row.allowedPaths) : [];
      const pathsText =
        pathEntries.length > 0
          ? pathEntries
              .map(
                ([p, allowed]) =>
                  `${p}: ${allowed === true ? 'allow' : allowed === false ? 'block' : 'unknown'}`,
              )
              .join(', ')
          : '—';
      if (isDiff) {
        const changeBadge = row.changeLabel
          ? `<span class="badge ${row.changeLabel === 'REGRESSION' ? 't-fail' : row.changeLabel === 'IMPROVEMENT' ? 't-pass' : 't-unknown'}">${escapeHtml(row.changeLabel)}</span>`
          : '<span class="muted">Unchanged</span>';
        return `<tr><td class="mono"><strong>${escapeHtml(row.bot)}</strong></td><td>${escapeHtml(row.groupLabel)}</td><td>${formatBoolAllow(row.beforeAllowed)}</td><td>${formatBoolAllow(row.afterAllowed)}</td><td>${changeBadge}</td><td>${escapeHtml(row.semanticNote)}</td></tr>`;
      }
      return `<tr><td class="mono"><strong>${escapeHtml(row.bot)}</strong></td><td>${escapeHtml(row.groupLabel)}</td><td>${formatBoolAllow(row.allowedHome)}</td><td class="mono">${escapeHtml(pathsText)}</td><td>${escapeHtml(row.semanticNote)}</td></tr>`;
    })
    .join('');
  return `<div class="table-wrap"><table><thead><tr>${headCols}</tr></thead><tbody>${bodyRows}</tbody></table></div>`;
}

function renderLlmsTxt(llms: LlmsTxtViewModel): string {
  const parts: string[] = [
    `<li><strong>Status:</strong> <span class="badge t-neutral">${escapeHtml(llms.statusLabel)}</span></li>`,
  ];
  if (llms.httpStatus !== undefined) {
    parts.push(`<li><strong>HTTP:</strong> ${escapeHtml(llms.httpStatus)}</li>`);
  }
  if (llms.bytes !== undefined) {
    parts.push(`<li><strong>Size:</strong> ${escapeHtml(llms.bytes)} bytes</li>`);
  }
  if (llms.linkCount !== undefined) {
    parts.push(`<li><strong>Links:</strong> ${escapeHtml(llms.linkCount)}</li>`);
  }
  if (llms.linkedFromHome !== undefined) {
    parts.push(`<li><strong>Linked from home:</strong> ${llms.linkedFromHome ? 'Yes' : 'No'}</li>`);
  }
  const titleHtml = llms.title ? `<p><strong>Title:</strong> ${escapeHtml(llms.title)}</p>` : '';
  const urlHtml = llms.url ? `<p><strong>URL:</strong> ${renderSafeUrlOrCode(llms.url)}</p>` : '';
  return `<div class="card t-neutral"><ul class="meta">${parts.join('')}</ul>${titleHtml}${urlHtml}<p class="muted">Non-scored optional discovery file; unavailable or missing /llms.txt does not fail search/ad checks.</p></div>`;
}

function renderPageChanges(viewModel: ReportViewModel): string {
  if (viewModel.pageChanges.length === 0) return '';
  const rows = viewModel.pageChanges
    .map(
      (pc) =>
        `<tr><td class="mono">${escapeHtml(pc.url)}</td><td>${escapeHtml(pc.field)}</td><td><span class="badge ${pc.classification === 'REGRESSION' ? 't-fail' : pc.classification === 'IMPROVEMENT' ? 't-pass' : 't-unknown'}">${escapeHtml(pc.classification)}</span></td><td class="mono">${escapeHtml(pc.from)}</td><td class="mono">${escapeHtml(pc.to)}</td><td>${escapeHtml(pc.reason)}</td></tr>`,
    )
    .join('');
  return `<h3 id="sec-pages">Sampled Page Changes (${viewModel.pageChanges.length})</h3><div class="table-wrap"><table><thead><tr><th>Path</th><th>Field</th><th>Class</th><th>Before</th><th>After</th><th>Detail</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

function renderTiming(timing: TimingViewModel): string {
  const cells: string[] = [];
  if (timing.dnsMs !== undefined)
    cells.push(`<li><strong>DNS:</strong> ${escapeHtml(timing.dnsMs)} ms</li>`);
  if (timing.tcpMs !== undefined)
    cells.push(`<li><strong>TCP:</strong> ${escapeHtml(timing.tcpMs)} ms</li>`);
  if (timing.tlsMs !== undefined)
    cells.push(`<li><strong>TLS:</strong> ${escapeHtml(timing.tlsMs)} ms</li>`);
  if (timing.serverTtfbMs !== undefined) {
    cells.push(`<li><strong>Post-TLS TTFB:</strong> ${escapeHtml(timing.serverTtfbMs)} ms</li>`);
  }
  if (timing.totalTtfbMs !== undefined) {
    cells.push(`<li><strong>Total TTFB:</strong> ${escapeHtml(timing.totalTtfbMs)} ms</li>`);
  }
  return `<details><summary>Timings — ${escapeHtml(timing.label)}</summary><div class="det-body"><ul class="meta">${cells.join('')}</ul><p class="muted">${escapeHtml(timing.note)}</p></div></details>`;
}

function renderCollapsibleList(
  heading: string,
  items: readonly ReportItemViewModel[],
  showDiffEvidence: boolean,
): string {
  if (items.length === 0) return '';
  const body = items.map((item) => renderItemCard(item, showDiffEvidence)).join('');
  return `<details><summary>${escapeHtml(heading)} (${items.length})</summary><div class="det-body">${body}</div></details>`;
}

/** Optional policy evaluation summary rendered alongside raw findings without mutating them. */
export interface HtmlReportPolicySummary {
  readonly ignoredFindings?: readonly IgnoredFinding[];
  readonly coverageLossWarnings?: readonly string[];
  readonly expectationViolations?: readonly ExpectationViolation[];
  readonly unverifiedExpectations?: readonly string[];
}

/** Options accepted by {@link renderHtmlReport}, {@link renderCheckHtmlReport}, and {@link renderDiffHtmlReport}. */
export interface HtmlReportOptions extends ViewModelOptions {
  /** Optional policy evaluation findings and expectation diagnostics to display in a dedicated section. */
  readonly policy?: HtmlReportPolicySummary;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isReportViewModel(value: unknown): value is ReportViewModel {
  if (!isRecord(value)) return false;
  return (
    (value['mode'] === 'check' || value['mode'] === 'diff') &&
    Array.isArray(value['summaryCounters']) &&
    Array.isArray(value['attentionItems']) &&
    isRecord(value['coverageBadge']) &&
    Array.isArray(value['botMatrix'])
  );
}

function isReportDiffInput(value: unknown): value is ReportDiffInput {
  if (!isRecord(value)) return false;
  return typeof value['comparable'] === 'boolean' && Array.isArray(value['changes']);
}

function isCheckReportInput(value: unknown): value is CheckReportInput {
  if (!isRecord(value)) return false;
  return Array.isArray(value['results']);
}

function hasPolicyContent(policy: HtmlReportPolicySummary | undefined): boolean {
  if (!policy) return false;
  return (
    (policy.ignoredFindings !== undefined && policy.ignoredFindings.length > 0) ||
    (policy.coverageLossWarnings !== undefined && policy.coverageLossWarnings.length > 0) ||
    (policy.expectationViolations !== undefined && policy.expectationViolations.length > 0) ||
    (policy.unverifiedExpectations !== undefined && policy.unverifiedExpectations.length > 0)
  );
}

function renderPolicySection(policy: HtmlReportPolicySummary | undefined): string {
  if (!policy || !hasPolicyContent(policy)) return '';
  const parts: string[] = [];
  const ignored = policy.ignoredFindings ?? [];
  if (ignored.length > 0) {
    const cards = ignored
      .map(
        (item) =>
          `<article class="card t-neutral"><div class="card-hdr"><span class="badge t-neutral">IGNORED</span><span class="badge t-unknown">${escapeHtml(item.originalStatus)}</span><h3 class="card-title">Check #${escapeHtml(item.checkId)}</h3></div><p><strong>Ignore reason:</strong> ${escapeHtml(item.reason)}</p>${renderEvidenceList(item.evidence)}</article>`,
      )
      .join('');
    parts.push(`<h3>Ignored Findings (${ignored.length})</h3>${cards}`);
  }
  const violations = policy.expectationViolations ?? [];
  if (violations.length > 0) {
    parts.push(
      `<h3>Expectation Violations (${violations.length})</h3><ul class="ev-list">${violations
        .map(
          (v) =>
            `<li><span class="badge t-fail">${escapeHtml(v.kind)}</span> ${escapeHtml(v.message)}</li>`,
        )
        .join('')}</ul>`,
    );
  }
  const warnings = policy.coverageLossWarnings ?? [];
  if (warnings.length > 0) {
    parts.push(
      `<h3>Coverage-Loss Warnings (${warnings.length})</h3><ul class="ev-list">${warnings
        .map((w) => `<li>${escapeHtml(w)}</li>`)
        .join('')}</ul>`,
    );
  }
  const unverified = policy.unverifiedExpectations ?? [];
  if (unverified.length > 0) {
    parts.push(
      `<h3>Unverified Expectations (${unverified.length})</h3><ul class="ev-list">${unverified
        .map((u) => `<li>${escapeHtml(u)}</li>`)
        .join('')}</ul>`,
    );
  }
  return `<section aria-labelledby="sec-policy"><h2 id="sec-policy">Policy Evaluation</h2><p class="muted">Raw check statuses and evidence are never mutated by config ignore rules.</p>${parts.join('')}</section>`;
}

function renderViewModelDocument(
  viewModel: ReportViewModel,
  policy?: HtmlReportPolicySummary,
): string {
  const modeLabel = viewModel.mode === 'diff' ? 'Before / After Diff' : 'Check Report';
  const syntheticBadge = viewModel.synthetic
    ? '<span class="badge b-synth">SYNTHETIC EXAMPLE</span>'
    : '';
  const labelBadge = viewModel.label
    ? `<span class="badge t-neutral">${escapeHtml(viewModel.label)}</span>`
    : '';

  const metaItems: string[] = [
    `<li><strong>Domain:</strong> <span class="mono">${escapeHtml(viewModel.domain)}</span></li>`,
  ];
  if (viewModel.target) {
    metaItems.push(`<li><strong>Target:</strong> ${renderSafeUrlOrCode(viewModel.target)}</li>`);
  }
  if (viewModel.mode === 'check' && viewModel.checkedAt) {
    metaItems.push(
      `<li><strong>Checked:</strong> <span class="mono">${escapeHtml(viewModel.checkedAt)}</span></li>`,
    );
  } else {
    if (viewModel.beforeCheckedAt) {
      metaItems.push(
        `<li><strong>Before:</strong> <span class="mono">${escapeHtml(viewModel.beforeCheckedAt)}</span></li>`,
      );
    }
    if (viewModel.afterCheckedAt) {
      metaItems.push(
        `<li><strong>After:</strong> <span class="mono">${escapeHtml(viewModel.afterCheckedAt)}</span></li>`,
      );
    }
  }
  metaItems.push(
    `<li><strong>Profile:</strong> ${escapeHtml(viewModel.profile)} &rarr; ${escapeHtml(viewModel.effectiveProfile)}</li>`,
  );
  if (viewModel.requestsUsed !== undefined && viewModel.maxRequests !== undefined) {
    metaItems.push(
      `<li><strong>Requests:</strong> ${escapeHtml(viewModel.requestsUsed)} / ${escapeHtml(viewModel.maxRequests)}</li>`,
    );
  }
  if (viewModel.checkSetVersion) {
    metaItems.push(`<li><strong>Check set:</strong> ${escapeHtml(viewModel.checkSetVersion)}</li>`);
  }

  const countersHtml = viewModel.summaryCounters
    .map(
      (counter) =>
        `<div class="stat ${toneClass(counter.tone)}"><div class="stat-lbl">${escapeHtml(counter.label)}</div><div class="stat-val">${escapeHtml(counter.value)}</div></div>`,
    )
    .join('');

  const showDiffEvidence = viewModel.mode === 'diff';
  const attentionHtml =
    viewModel.attentionItems.length > 0
      ? viewModel.attentionItems.map((item) => renderItemCard(item, showDiffEvidence)).join('')
      : `<p class="empty">${
          viewModel.coverageLostItems.length > 0
            ? 'No observed FAIL/WARN items or regressions, but evidence is incomplete — see Unavailable Evidence below.'
            : viewModel.mode === 'diff' && viewModel.comparable === false
              ? 'Comparison could not run; no check transitions were classified.'
              : 'No regressions, FAIL, or WARN items observed in this run.'
        }</p>`;

  const coverageSectionHtml =
    viewModel.coverageLostItems.length > 0
      ? `<section aria-labelledby="sec-coverage"><div class="cov-box"><h2 id="sec-coverage">Coverage Lost &amp; Unavailable Evidence (${viewModel.coverageLostItems.length})</h2><p class="muted">These items could not be fully verified via static HTTP. They are never counted as PASS or recovery.</p>${viewModel.coverageLostItems.map(renderCoverageLostItem).join('')}</div></section>`
      : '';

  const policySectionHtml = renderPolicySection(policy);

  const llmsHtml = viewModel.llmsTxt
    ? `<h3 id="sec-llms">/llms.txt</h3>${renderLlmsTxt(viewModel.llmsTxt)}`
    : '';

  const pageChangesHtml = viewModel.mode === 'diff' ? renderPageChanges(viewModel) : '';
  const timingHtml = viewModel.timing ? renderTiming(viewModel.timing) : '';
  const methodologyHtml = `<details><summary>Methodology &amp; Limitations</summary><div class="det-body"><ul class="ev-list">${viewModel.methodologyNotes.map((note) => `<li>${escapeHtml(note)}</li>`).join('')}</ul></div></details>`;

  const detailsSections = [
    renderCollapsibleList('Improvements', viewModel.otherItems.improvements, true),
    renderCollapsibleList(
      'Coverage Gained (Unverified Baseline)',
      viewModel.otherItems.coverageGained,
      true,
    ),
    renderCollapsibleList('Passing Checks', viewModel.otherItems.passing, false),
    renderCollapsibleList('Unchanged Checks', viewModel.otherItems.unchanged, true),
    renderCollapsibleList('Not Applicable', viewModel.otherItems.notApplicable, false),
    renderCollapsibleList('Not Comparable', viewModel.otherItems.notComparable, true),
    timingHtml,
    methodologyHtml,
  ]
    .filter((chunk) => chunk !== '')
    .join('');

  const headingTitle = viewModel.customTitle ?? viewModel.title;
  const subText = viewModel.customTitle
    ? `${viewModel.title} — ${viewModel.subtitle}`
    : viewModel.subtitle;
  const notesSectionHtml =
    viewModel.notes && viewModel.notes.length > 0
      ? `<section id="sec-notes" aria-labelledby="sec-notes-heading"><div class="notes-box"><h2 id="sec-notes-heading">Report Notes</h2>${viewModel.notes.map((paragraph) => `<p>${escapeHtml(paragraph)}</p>`).join('')}</div></section>`
      : '';
  const charts = renderReportCharts(viewModel);
  const visualsSectionHtml = `<section aria-labelledby="sec-visuals"><h2 id="sec-visuals">Visual Comparison &amp; Evidence Charts</h2><div class="cv-chart-grid"><div class="cv-chart-card"><h3>${viewModel.mode === 'diff' ? 'Before vs After Verdict Shift' : 'Check Verdict Breakdown'}</h3><p class="cv-chart-sub">Observed status mix across all checks${viewModel.mode === 'diff' ? ' with net transition deltas' : ''}.</p>${charts.verdictShiftSvg}</div><div class="cv-chart-card"><h3>Honest Evidence Coverage</h3><p class="cv-chart-sub">Verified checks vs unobserved (UNKNOWN) — never a fake 0–100 score.</p>${charts.coverageMeterSvg}</div></div><div class="cv-chart-card"><h3>Staged Latency Breakdown (ms)</h3><p class="cv-chart-sub">DNS, TCP, and TLS handshake vs post-TLS response wait.</p>${charts.latencyBreakdownSvg}</div></section>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${CSP_POLICY}">
<meta name="color-scheme" content="light dark">
<title>${escapeHtml(headingTitle)}</title>
<style>${STYLES}</style>
</head>
<body>
<div class="wrap">
<header class="hdr">
<div class="hdr-top"><span class="brand">CrawlVet</span><span class="badge t-neutral">${escapeHtml(modeLabel)}</span>${syntheticBadge}${labelBadge}</div>
<h1>${escapeHtml(headingTitle)}</h1>
<p class="sub">${escapeHtml(subText)}</p>
<ul class="meta">${metaItems.join('')}</ul>
<div class="verdict b-${escapeAttr(viewModel.coverageBadge.tone)}" role="status"><strong>${escapeHtml(viewModel.coverageBadge.label)}</strong><p>${escapeHtml(viewModel.coverageBadge.detail)}</p></div>
</header>
${notesSectionHtml}
<section aria-labelledby="sec-summary"><h2 id="sec-summary">Summary</h2><div class="grid">${countersHtml}</div></section>
${visualsSectionHtml}
<section aria-labelledby="sec-attention"><h2 id="sec-attention">${viewModel.mode === 'diff' ? 'Attention — Regressions &amp; Active Issues' : 'Attention — FAIL &amp; WARN Checks'}</h2>${attentionHtml}</section>
${coverageSectionHtml}
<section aria-labelledby="sec-bots"><h2 id="sec-bots">Bot Access Matrix (robots.txt)</h2><div class="cv-chart-card cv-chart-spaced"><h3>Grouped 10-Bot Access Matrix</h3><p class="cv-chart-sub">Search, Ads (ignores wildcard User-agent: *), and AI crawler rules with winning line traces.</p>${charts.botMatrixSvg}</div>${renderBotMatrix(viewModel.botMatrix, viewModel.mode)}${llmsHtml}${pageChangesHtml}</section>
${policySectionHtml}
<section aria-labelledby="sec-details"><h2 id="sec-details">Additional Details</h2>${detailsSections}</section>
<footer class="foot">Self-contained CrawlVet portable report &middot; zero JavaScript &middot; zero external requests &middot; zero telemetry.</footer>
</div>
</body>
</html>
`;
}

/**
 * Renders a prebuilt {@link ReportViewModel} as a complete, self-contained, zero-JS HTML5 document.
 *
 * @param viewModel - Prebuilt check or diff view model.
 * @param options - Optional custom title/notes override and policy summary.
 * @returns Portable HTML5 document string with strict CSP and no `<script>` tags.
 */
export function renderHtmlReport(viewModel: ReportViewModel, options?: HtmlReportOptions): string;
/**
 * Builds a check view model from a {@link CheckReportInput} and renders a portable zero-JS HTML5 document.
 *
 * @param report - Checker v3 report object.
 * @param options - Optional playbooks, custom title/notes, label, synthetic badge, and policy summary.
 * @returns Portable HTML5 document string with strict CSP and no `<script>` tags.
 */
export function renderHtmlReport(report: CheckReportInput, options?: HtmlReportOptions): string;
/**
 * Builds a diff view model from a {@link ReportDiffInput} and renders a portable zero-JS HTML5 document.
 *
 * @param diff - Before/after `ReportDiff` v1 object.
 * @param options - Optional baseline/after reports, playbooks, custom title/notes, label, and policy summary.
 * @returns Portable HTML5 document string with strict CSP and no `<script>` tags.
 */
export function renderHtmlReport(diff: ReportDiffInput, options?: HtmlReportOptions): string;
export function renderHtmlReport(
  input: CheckReportInput | ReportDiffInput | ReportViewModel,
  options?: HtmlReportOptions,
): string {
  if (isReportViewModel(input)) {
    const customTitle =
      options?.title !== undefined ? normalizeCustomTitle(options.title) : input.customTitle;
    const notes = options?.notes !== undefined ? normalizeReportNotes(options.notes) : input.notes;
    const merged: ReportViewModel = {
      ...input,
      ...(customTitle !== undefined ? { customTitle } : {}),
      ...(notes !== undefined ? { notes } : {}),
    };
    return renderViewModelDocument(merged, options?.policy);
  }
  if (isReportDiffInput(input)) {
    return renderViewModelDocument(buildDiffViewModel(input, options), options?.policy);
  }
  if (isCheckReportInput(input)) {
    return renderViewModelDocument(buildCheckViewModel(input, options), options?.policy);
  }
  throw new TypeError(
    'renderHtmlReport expected a CheckReportInput, ReportDiffInput, or ReportViewModel',
  );
}

/**
 * Convenience helper: builds a check view model and renders a portable HTML report.
 *
 * @param report - Checker v3 report object.
 * @param options - Optional playbooks, custom title/notes, label, synthetic badge, and policy summary.
 * @returns Portable HTML5 document string.
 */
export function renderCheckHtmlReport(
  report: CheckReportInput,
  options?: HtmlReportOptions,
): string {
  return renderHtmlReport(report, options);
}

/**
 * Convenience helper: builds a diff view model and renders a portable HTML report.
 *
 * @param diff - Before/after `ReportDiff` v1 object.
 * @param options - Optional baseline/after reports, playbooks, custom title/notes, label, and policy summary.
 * @returns Portable HTML5 document string.
 */
export function renderDiffHtmlReport(diff: ReportDiffInput, options?: HtmlReportOptions): string {
  return renderHtmlReport(diff, options);
}

/**
 * Self-contained, zero-JavaScript, offline-safe HTML5 portfolio dashboard renderer
 * for `crawlvet batch --format html`. Zero I/O, strict CSP, light/dark/print WCAG 2.2 AA.
 */

import { CHART_STYLES, renderPortfolioHealthChart } from './html-charts.ts';
import { escapeAttr, escapeHtml as escapeRawHtml, safeHref } from './html-escape.ts';
import {
  type CheckReportInput,
  normalizeCustomTitle,
  normalizeReportNotes,
  type ReportCoverageState,
} from './report-view-model.ts';

function escapeHtml(value: unknown): string {
  return escapeRawHtml(value).replace(/\r\n?/g, '\n');
}

const CSP_POLICY =
  "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none';";

const PORTFOLIO_STYLES = `:root{color-scheme:light dark;--bg:#FFFFFF;--ink:#17212B;--muted:#4A5A6B;--surface:#F6F8FA;--surface2:#EEF2F6;--border:#D7DEE6;--accent:#0F4C81;--pass-fg:#14532D;--pass-bg:#ECFDF3;--pass-bd:#86EFAC;--warn-fg:#7C2D12;--warn-bg:#FFF7ED;--warn-bd:#FDBA74;--fail-fg:#7F1D1D;--fail-bg:#FEF2F2;--fail-bd:#FCA5A5;--unk-fg:#3B2F63;--unk-bg:#F5F3FF;--unk-bd:#C4B5FD;--na-fg:#334155;--na-bg:#F1F5F9;--na-bd:#CBD5E1}
@media (prefers-color-scheme:dark){:root{--bg:#10151D;--ink:#E7EDF5;--muted:#9FB0C4;--surface:#171F2A;--surface2:#1E2836;--border:#2B3746;--accent:#7CC4FA;--pass-fg:#86EFAC;--pass-bg:#0E291A;--pass-bd:#1E5A37;--warn-fg:#FDBA74;--warn-bg:#2E1C0E;--warn-bd:#7A4319;--fail-fg:#FCA5A5;--fail-bg:#2F1215;--fail-bd:#7F262C;--unk-fg:#C4B5FD;--unk-bg:#201A36;--unk-bd:#564691;--na-fg:#CBD5E1;--na-bg:#1B2430;--na-bd:#3A495C}}
*,*::before,*::after{box-sizing:border-box}
html,body{margin:0;padding:0;background:var(--bg);color:var(--ink);font-family:system-ui,-apple-system,'Segoe UI',sans-serif;font-size:15px;line-height:1.5}
body{padding:16px}
.wrap{max-width:1040px;margin:0 auto}
code,.mono{font-family:ui-monospace,'Cascadia Mono',Consolas,monospace;font-size:.9em;overflow-wrap:anywhere}
a{color:var(--accent);text-decoration:underline;overflow-wrap:anywhere}
.hdr{border:1px solid var(--border);background:var(--surface);border-radius:10px;padding:16px;margin-bottom:16px}
.hdr-top{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:8px}
.brand{font-weight:700;font-size:.95rem;color:var(--accent)}
h1{font-size:1.35rem;line-height:1.25;margin:0 0 4px;overflow-wrap:anywhere}
h2{font-size:1.05rem;line-height:1.3;margin:0 0 10px}
.sub{color:var(--muted);margin:0 0 10px;font-size:.92rem}
.meta{display:flex;flex-wrap:wrap;gap:6px 14px;font-size:.84rem;color:var(--muted);margin:0 0 12px;padding:0;list-style:none}
.badge{display:inline-block;padding:2px 8px;border-radius:999px;font-size:.75rem;font-weight:700;letter-spacing:.02em;border:1px solid var(--border);background:var(--surface2);color:var(--ink);vertical-align:middle}
.t-pass,.b-complete{color:var(--pass-fg);background:var(--pass-bg);border-color:var(--pass-bd)}
.t-warn{color:var(--warn-fg);background:var(--warn-bg);border-color:var(--warn-bd)}
.t-fail,.b-blocked,.b-unreachable{color:var(--fail-fg);background:var(--fail-bg);border-color:var(--fail-bd)}
.t-unknown,.b-partial{color:var(--unk-fg);background:var(--unk-bg);border-color:var(--unk-bd)}
.t-na,.b-empty{color:var(--na-fg);background:var(--na-bg);border-color:var(--na-bd)}
.t-neutral{color:var(--ink);background:var(--surface2);border-color:var(--border)}
.verdict{border:1px solid var(--border);border-left-width:5px;border-radius:8px;padding:10px 12px;background:var(--bg)}
.verdict strong{display:block;font-size:.96rem;margin-bottom:2px}
.verdict p{margin:0;font-size:.88rem;color:var(--muted)}
section{margin-bottom:18px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:8px}
.stat{border:1px solid var(--border);border-radius:8px;padding:10px;background:var(--surface)}
.stat-lbl{font-size:.76rem;color:var(--muted);text-transform:uppercase;letter-spacing:.04em}
.stat-val{font-size:1.35rem;font-weight:700;line-height:1.2;margin-top:2px}
.notes-box{border:1px solid var(--border);border-left:4px solid var(--accent);border-radius:8px;padding:12px 14px;background:var(--surface)}
.notes-box p{margin:6px 0 0;font-size:.9rem;overflow-wrap:anywhere}
.notes-box p:first-of-type{margin-top:0}
.table-wrap{overflow-x:auto;-webkit-overflow-scrolling:touch;border:1px solid var(--border);border-radius:8px;background:var(--surface)}
table{width:100%;border-collapse:collapse;font-size:.84rem;min-width:620px}
th,td{padding:7px 9px;border-bottom:1px solid var(--border);text-align:left;vertical-align:top;overflow-wrap:anywhere}
th{background:var(--surface2);font-weight:600;white-space:nowrap}
tr:last-child td{border-bottom:0}
details{border:1px solid var(--border);border-radius:8px;background:var(--surface);margin-bottom:8px;overflow:hidden}
summary{cursor:pointer;padding:9px 12px;font-weight:600;font-size:.9rem;list-style-position:inside}
.det-body{padding:0 12px 12px;border-top:1px solid var(--border);font-size:.88rem}
.ev-list{margin:6px 0 0;padding-left:18px;font-size:.86rem}
.ev-list li{overflow-wrap:anywhere;margin-bottom:4px}
.muted{color:var(--muted)}
.empty{border:1px dashed var(--border);border-radius:8px;padding:10px 12px;color:var(--muted);font-size:.88rem;background:var(--surface)}
.foot{border-top:1px solid var(--border);padding-top:10px;margin-top:20px;font-size:.8rem;color:var(--muted)}
@media print{@page{margin:12mm}:root{--bg:#FFFFFF;--ink:#17212B;--muted:#4A5A6B;--surface:#F6F8FA;--surface2:#EEF2F6;--border:#D7DEE6;--accent:#0F4C81;--pass-fg:#14532D;--pass-bg:#ECFDF3;--pass-bd:#86EFAC;--warn-fg:#7C2D12;--warn-bg:#FFF7ED;--warn-bd:#FDBA74;--fail-fg:#7F1D1D;--fail-bg:#FEF2F2;--fail-bd:#FCA5A5;--unk-fg:#3B2F63;--unk-bg:#F5F3FF;--unk-bd:#C4B5FD;--na-fg:#334155;--na-bg:#F1F5F9;--na-bd:#CBD5E1}body{padding:0;font-size:10pt}.notes-box,tr,.stat,.verdict{break-inside:avoid;page-break-inside:avoid}.table-wrap{overflow:visible}table{min-width:0;font-size:8.5pt}details[data-print-open]::details-content{display:block;content-visibility:visible}details[data-print-open]>.det-body{display:block}}
${CHART_STYLES}`;

/** Single site row inside a {@link PortfolioSummaryInput}. */
export interface PortfolioSummaryRowInput {
  readonly target: string;
  readonly domain: string;
  readonly checkedAt: string;
  readonly profile: string;
  readonly effectiveProfile: string;
  readonly coverage: ReportCoverageState;
  readonly pass: number;
  readonly warn: number;
  readonly fail: number;
  readonly unknown: number;
  readonly notApplicable: number;
  readonly attention: number;
  readonly requestsUsed: number;
}

/** Structural batch portfolio summary compatible with CrawlVet `BatchSummary`. */
export interface PortfolioSummaryInput {
  readonly schemaVersion?: string;
  readonly generatedAt: string;
  readonly reportCount: number;
  readonly coverage: ReportCoverageState | 'empty';
  readonly totals: {
    readonly pass: number;
    readonly warn: number;
    readonly fail: number;
    readonly unknown: number;
    readonly notApplicable: number;
    readonly attention: number;
    readonly requestsUsed: number;
  };
  readonly rows: readonly PortfolioSummaryRowInput[];
}

/** Options for {@link renderPortfolioHtmlReport}. */
export interface PortfolioHtmlReportOptions {
  /** Optional custom portfolio heading and `<title>` (sanitized, max 160 chars). */
  readonly title?: string;
  /** Optional plain-text executive summary notes (sanitized, max 2,000 chars). */
  readonly notes?: string;
  /** Optional raw v3 check reports enabling per-site expandable finding disclosures. */
  readonly reports?: readonly CheckReportInput[];
}

function renderSafeUrlOrCode(raw: string): string {
  const safe = safeHref(raw);
  if (safe !== null) {
    return `<a href="${escapeAttr(safe)}" rel="noopener noreferrer">${escapeHtml(safe)}</a>`;
  }
  return `<code>${escapeHtml(raw)}</code>`;
}

function sortRowsAttentionFirst(
  rows: readonly PortfolioSummaryRowInput[],
): readonly PortfolioSummaryRowInput[] {
  return [...rows].sort((a, b) => {
    if (b.fail !== a.fail) return b.fail - a.fail;
    if (b.unknown !== a.unknown) return b.unknown - a.unknown;
    if (b.warn !== a.warn) return b.warn - a.warn;
    return a.domain.localeCompare(b.domain) || a.target.localeCompare(b.target);
  });
}

function coverageBadgeForPortfolio(summary: PortfolioSummaryInput): {
  tone: string;
  label: string;
  detail: string;
} {
  if (summary.reportCount === 0 || summary.coverage === 'empty') {
    return {
      tone: 'empty',
      label: 'Empty portfolio — no valid v3 reports found',
      detail: 'Add CrawlVet CheckReport v3 JSON files to the target folder and re-run batch.',
    };
  }
  if (summary.coverage === 'blocked') {
    return {
      tone: 'blocked',
      label: 'Blocked sites detected — incomplete portfolio evidence',
      detail: `${summary.totals.unknown} UNKNOWN, ${summary.totals.fail} FAIL, and ${summary.totals.warn} WARN across ${summary.reportCount} site(s). Blocked checks are never PASS.`,
    };
  }
  if (summary.coverage === 'unreachable') {
    return {
      tone: 'unreachable',
      label: 'Unreachable sites detected — incomplete portfolio evidence',
      detail: `${summary.totals.unknown} UNKNOWN, ${summary.totals.fail} FAIL, and ${summary.totals.warn} WARN across ${summary.reportCount} site(s). Unreachable checks are never PASS.`,
    };
  }
  if (summary.coverage === 'partial' || summary.totals.unknown > 0) {
    return {
      tone: 'partial',
      label: 'Completed with incomplete evidence across portfolio',
      detail: `${summary.totals.unknown} UNKNOWN, ${summary.totals.fail} FAIL, and ${summary.totals.warn} WARN across ${summary.reportCount} site(s). UNKNOWN is never treated as PASS.`,
    };
  }
  if (summary.totals.fail > 0 || summary.totals.warn > 0) {
    return {
      tone: 'complete',
      label: 'Complete coverage — sites need attention',
      detail: `All ${summary.reportCount} site(s) observed with 0 UNKNOWN (${summary.totals.fail} FAIL, ${summary.totals.warn} WARN, ${summary.totals.pass} PASS).`,
    };
  }
  return {
    tone: 'complete',
    label: 'Complete coverage — no issues observed',
    detail: `All ${summary.reportCount} site(s) observed with 0 UNKNOWN, 0 FAIL, and 0 WARN (${summary.totals.pass} PASS, ${summary.totals.notApplicable} N/A).`,
  };
}

function coverageCellBadge(coverage: ReportCoverageState): string {
  return `<span class="badge b-${escapeAttr(coverage)}">${escapeHtml(coverage.toUpperCase())}</span>`;
}

function renderSiteDisclosures(
  orderedRows: readonly PortfolioSummaryRowInput[],
  reports: readonly CheckReportInput[] | undefined,
): string {
  if (!reports || reports.length === 0) return '';
  const byKey = new Map<string, CheckReportInput>();
  for (const rep of reports) {
    byKey.set(`${rep.domain}::${rep.target}::${rep.checkedAt}`, rep);
    if (!byKey.has(rep.domain)) byKey.set(rep.domain, rep);
  }

  const cards: string[] = [];
  for (const row of orderedRows) {
    if (row.fail === 0 && row.warn === 0 && row.unknown === 0) continue;
    const rep =
      byKey.get(`${row.domain}::${row.target}::${row.checkedAt}`) ?? byKey.get(row.domain);
    if (!rep) continue;
    const notable = rep.results
      .filter((r) => r.status === 'FAIL' || r.status === 'WARN' || r.status === 'UNKNOWN')
      .sort((a, b) => {
        const rank = (s: string) => (s === 'FAIL' ? 0 : s === 'UNKNOWN' ? 1 : 2);
        return rank(a.status) - rank(b.status) || a.id - b.id;
      });
    const modeNote =
      rep.observationMode === 'local-files'
        ? 'local-files — network timing N/A'
        : rep.timing?.totalTtfbMs !== undefined
          ? `TTFB ${Math.round(rep.timing.totalTtfbMs)} ms`
          : 'timing unavailable';
    const itemsHtml = notable
      .map((r) => {
        const tone = r.status === 'FAIL' ? 't-fail' : r.status === 'WARN' ? 't-warn' : 't-unknown';
        const firstEv = r.evidence[0] ?? 'No evidence text recorded.';
        return `<li><span class="badge ${tone}">${escapeHtml(r.status)}</span> <code class="mono">#${escapeHtml(r.id)} ${escapeHtml(r.key)}</code> — ${escapeHtml(firstEv)}</li>`;
      })
      .join('');
    cards.push(
      `<details data-print-open><summary>${escapeHtml(row.domain)} — ${escapeHtml(row.fail)} fail · ${escapeHtml(row.warn)} warn · ${escapeHtml(row.unknown)} unknown (${escapeHtml(modeNote)})</summary><div class="det-body"><p class="muted"><strong>Target:</strong> ${renderSafeUrlOrCode(row.target)} &middot; <strong>Profile:</strong> ${escapeHtml(row.effectiveProfile)} &middot; <strong>Coverage:</strong> ${escapeHtml(row.coverage)}</p><ul class="ev-list">${itemsHtml}</ul></div></details>`,
    );
  }

  if (cards.length === 0) return '';
  return `<section id="sec-site-details" aria-labelledby="sec-site-details-heading"><h2 id="sec-site-details-heading">Per-Site Findings &amp; Unobserved Checks (${cards.length})</h2>${cards.join('')}</section>`;
}

/**
 * Renders a self-contained, zero-JavaScript, offline-safe HTML5 multi-site agency portfolio
 * rollup dashboard from a CrawlVet batch summary.
 *
 * @param summary - Aggregated batch summary produced by `summarizeBatch`.
 * @param options - Optional sanitized custom `title`, executive `notes`, and raw `reports` for drill-down cards.
 * @returns Portable HTML5 document string with strict CSP and zero `<script>` tags.
 */
export function renderPortfolioHtmlReport(
  summary: PortfolioSummaryInput,
  options?: PortfolioHtmlReportOptions,
): string {
  const customTitle = normalizeCustomTitle(options?.title);
  const notes = normalizeReportNotes(options?.notes);
  const headingTitle = customTitle ?? 'CrawlVet Portfolio Report';
  const orderedRows = sortRowsAttentionFirst(summary.rows);
  const badge = coverageBadgeForPortfolio(summary);
  const chartSvg = renderPortfolioHealthChart({
    reportCount: summary.reportCount,
    totals: summary.totals,
    rows: orderedRows,
  });

  const cleanSites = orderedRows.filter(
    (r) => r.fail === 0 && r.warn === 0 && r.unknown === 0 && r.coverage === 'complete',
  ).length;
  const attentionSites = orderedRows.filter((r) => r.fail > 0 || r.warn > 0).length;
  const incompleteSites = orderedRows.filter(
    (r) => r.unknown > 0 || r.coverage !== 'complete',
  ).length;

  const counters = [
    { label: 'Sites Audited', value: summary.reportCount, tone: 't-neutral' },
    {
      label: 'Sites Needing Attention',
      value: attentionSites,
      tone: attentionSites > 0 ? 't-fail' : 't-pass',
    },
    {
      label: 'Incomplete / WAF Sites',
      value: incompleteSites,
      tone: incompleteSites > 0 ? 't-unknown' : 't-pass',
    },
    { label: 'Clean Complete Sites', value: cleanSites, tone: 't-pass' },
    { label: 'Total Fail', value: summary.totals.fail, tone: 't-fail' },
    { label: 'Total Warn', value: summary.totals.warn, tone: 't-warn' },
    { label: 'Total Unknown', value: summary.totals.unknown, tone: 't-unknown' },
    { label: 'Requests Used', value: summary.totals.requestsUsed, tone: 't-neutral' },
  ]
    .map(
      (c) =>
        `<div class="stat ${c.tone}"><div class="stat-lbl">${escapeHtml(c.label)}</div><div class="stat-val">${escapeHtml(c.value)}</div></div>`,
    )
    .join('');

  const notesHtml =
    notes && notes.length > 0
      ? `<section id="sec-notes" aria-labelledby="sec-notes-heading"><div class="notes-box"><h2 id="sec-notes-heading">Portfolio Notes</h2>${notes.map((p) => `<p>${escapeHtml(p)}</p>`).join('')}</div></section>`
      : '';

  const tableHtml =
    orderedRows.length === 0
      ? '<p class="empty">No valid CrawlVet v3 reports were found in the target folder.</p>'
      : `<div class="table-wrap"><table><thead><tr><th>#</th><th>Domain &amp; Target</th><th>Profile</th><th>Coverage</th><th>Fail</th><th>Warn</th><th>Unknown</th><th>Pass</th><th>N/A</th><th>Req</th><th>Checked At</th></tr></thead><tbody>${orderedRows
          .map(
            (row, idx) =>
              `<tr><td>${idx + 1}</td><td><strong>${escapeHtml(row.domain)}</strong><br>${renderSafeUrlOrCode(row.target)}</td><td>${escapeHtml(row.effectiveProfile)}</td><td>${coverageCellBadge(row.coverage)}</td><td>${row.fail > 0 ? `<span class="badge t-fail">${escapeHtml(row.fail)}</span>` : '0'}</td><td>${row.warn > 0 ? `<span class="badge t-warn">${escapeHtml(row.warn)}</span>` : '0'}</td><td>${row.unknown > 0 ? `<span class="badge t-unknown">${escapeHtml(row.unknown)}</span>` : '0'}</td><td>${escapeHtml(row.pass)}</td><td>${escapeHtml(row.notApplicable)}</td><td>${escapeHtml(row.requestsUsed)}</td><td class="mono">${escapeHtml(row.checkedAt)}</td></tr>`,
          )
          .join('')}</tbody></table></div>`;

  const siteDetailsHtml = renderSiteDisclosures(orderedRows, options?.reports);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${CSP_POLICY}">
<meta name="color-scheme" content="light dark">
<title>${escapeHtml(headingTitle)}</title>
<style>${PORTFOLIO_STYLES}</style>
</head>
<body>
<div class="wrap">
<header class="hdr">
<div class="hdr-top"><span class="brand">CrawlVet</span><span class="badge t-neutral">Portfolio Rollup</span></div>
<h1>${escapeHtml(headingTitle)}</h1>
<p class="sub">Multi-site static-HTTP &amp; build audit rollup sorted attention-first (UNKNOWN is never PASS).</p>
<ul class="meta"><li><strong>Sites:</strong> ${escapeHtml(summary.reportCount)}</li><li><strong>Generated:</strong> <span class="mono">${escapeHtml(summary.generatedAt)}</span></li><li><strong>Total requests:</strong> ${escapeHtml(summary.totals.requestsUsed)}</li></ul>
<div class="verdict b-${escapeAttr(badge.tone)}" role="status"><strong>${escapeHtml(badge.label)}</strong><p>${escapeHtml(badge.detail)}</p></div>
</header>
${notesHtml}
<section aria-labelledby="sec-summary"><h2 id="sec-summary">Portfolio Summary</h2><div class="grid">${counters}</div></section>
<section aria-labelledby="sec-chart"><h2 id="sec-chart">Portfolio Health &amp; Honest Coverage</h2><div class="cv-chart-card">${chartSvg}</div></section>
<section id="sec-portfolio-table" aria-labelledby="sec-table-heading"><h2 id="sec-table-heading">All Audited Sites (${orderedRows.length})</h2>${tableHtml}</section>
${siteDetailsHtml}
<footer class="foot">Self-contained CrawlVet portable portfolio report &middot; zero JavaScript &middot; zero external requests &middot; zero telemetry.</footer>
</div>
</body>
</html>
`;
}

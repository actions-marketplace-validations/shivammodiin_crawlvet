/**
 * Pure, zero-JavaScript, polyglot XML/HTML5 inline SVG visual charts for CrawlVet
 * portable HTML reports, portfolio rollups, and the offline `/compare/` workbench.
 *
 * Zero I/O, deterministic IDs, strict escaping, WCAG 2.2 AA contrast in light, dark,
 * and print modes, and zero HTML-only named entities inside `<svg>` markup.
 */

import { escapeAttr, escapeHtml as escapeRawHtml } from './html-escape.ts';
import type {
  BotMatrixRow,
  BotTraceSummary,
  CoverageBadgeTone,
  DiffDeltaBadges,
  ReportObservationMode,
  ReportTimingInput,
  ReportViewModel,
  StatusDistribution,
} from './report-view-model.ts';

function escapeSvg(value: unknown): string {
  return escapeRawHtml(value).replace(/\r\n?/g, '\n');
}

function sanitizeIdPrefix(raw: string | undefined, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (/^[a-zA-Z][a-zA-Z0-9_-]{0,40}$/.test(trimmed)) {
    return trimmed;
  }
  return fallback;
}

function clampNonNeg(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 0;
  return value;
}

function pctLabel(part: number, total: number): string {
  if (total <= 0) return '0%';
  return `${Math.round((part / total) * 100)}%`;
}

function truncateText(value: string, maxChars: number): string {
  if (value.length <= maxChars) return value;
  return `${value.slice(0, Math.max(1, maxChars - 1))}…`;
}

function niceCeiling(maxValue: number): number {
  const safe = Math.max(maxValue, 40);
  if (safe <= 100) return Math.ceil(safe / 20) * 20;
  if (safe <= 500) return Math.ceil(safe / 100) * 100;
  if (safe <= 2_000) return Math.ceil(safe / 200) * 200;
  return Math.ceil(safe / 500) * 500;
}

/**
 * Shared WCAG 2.2 AA CSS styles for inline CrawlVet SVG charts across light, dark,
 * `[data-theme="dark"]`, and `@media print`.
 */
export const CHART_STYLES = `:root{--cv-surface:#F6F8FA;--cv-card-bg:#FFFFFF;--cv-border:#D7DEE6;--cv-ink:#17212B;--cv-muted:#4A5A6B;--cv-bar-ink:#FFFFFF;--cv-pass:#15803D;--cv-warn:#B45309;--cv-fail:#B91C1C;--cv-unk:#6D28D9;--cv-na:#475569;--cv-verified:#0F4C81;--cv-dns:#0F4C81;--cv-tcp:#0E7490;--cv-tls:#6D28D9;--cv-wait:#B45309;--cv-axis:#64748B;--cv-grid:#CBD5E1;--cv-pass-fg:#14532D;--cv-pass-bg:#ECFDF3;--cv-pass-bd:#86EFAC;--cv-warn-fg:#7C2D12;--cv-warn-bg:#FFF7ED;--cv-warn-bd:#FDBA74;--cv-fail-fg:#7F1D1D;--cv-fail-bg:#FEF2F2;--cv-fail-bd:#FCA5A5;--cv-unk-fg:#3B2F63;--cv-unk-bg:#F5F3FF;--cv-unk-bd:#C4B5FD;--cv-na-fg:#334155;--cv-na-bg:#F1F5F9;--cv-na-bd:#CBD5E1;--cv-row-alt:#F8FAFC;--cv-row-fail:#FEF2F2;--cv-row-pass:#ECFDF3;--cv-row-unk:#F5F3FF}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--cv-surface:#171F2A;--cv-card-bg:#141B24;--cv-border:#2B3746;--cv-ink:#E7EDF5;--cv-muted:#9FB0C4;--cv-bar-ink:#10151D;--cv-pass:#4ADE80;--cv-warn:#FB923C;--cv-fail:#F87171;--cv-unk:#A78BFA;--cv-na:#94A3B8;--cv-verified:#60A5FA;--cv-dns:#60A5FA;--cv-tcp:#22D3EE;--cv-tls:#A78BFA;--cv-wait:#FB923C;--cv-axis:#94A3B8;--cv-grid:#334155;--cv-pass-fg:#86EFAC;--cv-pass-bg:#0E291A;--cv-pass-bd:#1E5A37;--cv-warn-fg:#FDBA74;--cv-warn-bg:#2E1C0E;--cv-warn-bd:#7A4319;--cv-fail-fg:#FCA5A5;--cv-fail-bg:#2F1215;--cv-fail-bd:#7F262C;--cv-unk-fg:#C4B5FD;--cv-unk-bg:#201A36;--cv-unk-bd:#564691;--cv-na-fg:#CBD5E1;--cv-na-bg:#1B2430;--cv-na-bd:#3A495C;--cv-row-alt:#1A2330;--cv-row-fail:#2A1418;--cv-row-pass:#10291B;--cv-row-unk:#1F1934}}
:root[data-theme="dark"]{--cv-surface:#171F2A;--cv-card-bg:#141B24;--cv-border:#2B3746;--cv-ink:#E7EDF5;--cv-muted:#9FB0C4;--cv-bar-ink:#10151D;--cv-pass:#4ADE80;--cv-warn:#FB923C;--cv-fail:#F87171;--cv-unk:#A78BFA;--cv-na:#94A3B8;--cv-verified:#60A5FA;--cv-dns:#60A5FA;--cv-tcp:#22D3EE;--cv-tls:#A78BFA;--cv-wait:#FB923C;--cv-axis:#94A3B8;--cv-grid:#334155;--cv-pass-fg:#86EFAC;--cv-pass-bg:#0E291A;--cv-pass-bd:#1E5A37;--cv-warn-fg:#FDBA74;--cv-warn-bg:#2E1C0E;--cv-warn-bd:#7A4319;--cv-fail-fg:#FCA5A5;--cv-fail-bg:#2F1215;--cv-fail-bd:#7F262C;--cv-unk-fg:#C4B5FD;--cv-unk-bg:#201A36;--cv-unk-bd:#564691;--cv-na-fg:#CBD5E1;--cv-na-bg:#1B2430;--cv-na-bd:#3A495C;--cv-row-alt:#1A2330;--cv-row-fail:#2A1418;--cv-row-pass:#10291B;--cv-row-unk:#1F1934}
.cv-chart-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(320px,100%),1fr));gap:12px;margin-bottom:12px}
.cv-chart-card{border:1px solid var(--cv-border);border-radius:10px;padding:12px;background:var(--cv-surface);min-width:0}
.cv-chart-card h3{margin:0 0 4px;font-size:.92rem;color:var(--cv-ink)}
.cv-chart-sub{margin:0 0 8px;font-size:.78rem;color:var(--cv-muted)}
.cv-chart-spaced{margin-bottom:12px}
.cv-svg{display:block;width:100%;height:auto;font-family:system-ui,-apple-system,'Segoe UI',sans-serif}
.cv-svg text{fill:var(--cv-ink)}
.cv-svg .cv-lbl{font-size:12px;font-weight:600;fill:var(--cv-ink)}
.cv-svg .cv-sub{font-size:11px;fill:var(--cv-muted)}
.cv-svg .cv-mono{font-family:ui-monospace,'Cascadia Mono',Consolas,monospace;font-size:11px}
.cv-svg .cv-bar-lbl{font-size:11px;font-weight:700;fill:var(--cv-bar-ink)}
.cv-svg .cv-track{fill:var(--cv-card-bg);stroke:var(--cv-border);stroke-width:1}
.cv-svg .cv-gridline{stroke:var(--cv-grid);stroke-width:1;stroke-dasharray:2 3}
.cv-svg .cv-axis-line{stroke:var(--cv-axis);stroke-width:1}
.cv-svg .cv-seg-pass{fill:var(--cv-pass)}
.cv-svg .cv-seg-warn{fill:var(--cv-warn)}
.cv-svg .cv-seg-fail{fill:var(--cv-fail)}
.cv-svg .cv-seg-unk{fill:var(--cv-unk)}
.cv-svg .cv-seg-na{fill:var(--cv-na)}
.cv-svg .cv-seg-verified{fill:var(--cv-verified)}
.cv-svg .cv-seg-dns{fill:var(--cv-dns)}
.cv-svg .cv-seg-tcp{fill:var(--cv-tcp)}
.cv-svg .cv-seg-tls{fill:var(--cv-tls)}
.cv-svg .cv-seg-wait{fill:var(--cv-wait)}
.cv-svg .cv-hatch-line{stroke:var(--cv-bar-ink);stroke-width:1.4;stroke-opacity:.26}
.cv-svg .cv-pill-pass{fill:var(--cv-pass-bg);stroke:var(--cv-pass-bd);stroke-width:1}
.cv-svg .cv-pill-pass-txt{fill:var(--cv-pass-fg);font-size:11px;font-weight:700}
.cv-svg .cv-pill-warn{fill:var(--cv-warn-bg);stroke:var(--cv-warn-bd);stroke-width:1}
.cv-svg .cv-pill-warn-txt{fill:var(--cv-warn-fg);font-size:11px;font-weight:700}
.cv-svg .cv-pill-fail{fill:var(--cv-fail-bg);stroke:var(--cv-fail-bd);stroke-width:1}
.cv-svg .cv-pill-fail-txt{fill:var(--cv-fail-fg);font-size:11px;font-weight:700}
.cv-svg .cv-pill-unk{fill:var(--cv-unk-bg);stroke:var(--cv-unk-bd);stroke-width:1}
.cv-svg .cv-pill-unk-txt{fill:var(--cv-unk-fg);font-size:11px;font-weight:700}
.cv-svg .cv-pill-na{fill:var(--cv-na-bg);stroke:var(--cv-na-bd);stroke-width:1}
.cv-svg .cv-pill-na-txt{fill:var(--cv-na-fg);font-size:11px;font-weight:700}
.cv-svg .cv-row-alt{fill:var(--cv-row-alt)}
.cv-svg .cv-row-fail{fill:var(--cv-row-fail)}
.cv-svg .cv-row-pass{fill:var(--cv-row-pass)}
.cv-svg .cv-row-unk{fill:var(--cv-row-unk)}
.cv-svg .cv-group-hdr{fill:var(--cv-na-bg);stroke:var(--cv-border);stroke-width:1}
.cv-svg .cv-group-txt{fill:var(--cv-na-fg);font-size:11px;font-weight:700;letter-spacing:.03em}
@media print{:root{--cv-surface:#F6F8FA;--cv-card-bg:#FFFFFF;--cv-border:#D7DEE6;--cv-ink:#17212B;--cv-muted:#4A5A6B;--cv-bar-ink:#FFFFFF;--cv-pass:#15803D;--cv-warn:#B45309;--cv-fail:#B91C1C;--cv-unk:#6D28D9;--cv-na:#475569;--cv-verified:#0F4C81;--cv-dns:#0F4C81;--cv-tcp:#0E7490;--cv-tls:#6D28D9;--cv-wait:#B45309;--cv-axis:#64748B;--cv-grid:#CBD5E1;--cv-pass-fg:#14532D;--cv-pass-bg:#ECFDF3;--cv-pass-bd:#86EFAC;--cv-warn-fg:#7C2D12;--cv-warn-bg:#FFF7ED;--cv-warn-bd:#FDBA74;--cv-fail-fg:#7F1D1D;--cv-fail-bg:#FEF2F2;--cv-fail-bd:#FCA5A5;--cv-unk-fg:#3B2F63;--cv-unk-bg:#F5F3FF;--cv-unk-bd:#C4B5FD;--cv-na-fg:#334155;--cv-na-bg:#F1F5F9;--cv-na-bd:#CBD5E1;--cv-row-alt:#F8FAFC;--cv-row-fail:#FEF2F2;--cv-row-pass:#ECFDF3;--cv-row-unk:#F5F3FF}.cv-chart-grid{grid-template-columns:1fr}.cv-chart-card,.cv-svg{break-inside:avoid;page-break-inside:avoid;print-color-adjust:exact;-webkit-print-color-adjust:exact}}`;

/** Input payload for {@link renderVerdictShiftChart}. */
export interface VerdictShiftChartInput {
  readonly mode: 'check' | 'diff';
  readonly after: StatusDistribution;
  readonly before?: StatusDistribution;
  readonly deltas?: DiffDeltaBadges;
  readonly comparable?: boolean;
  readonly comparableReason?: string;
  readonly idPrefix?: string;
}

/** Input payload for {@link renderCoverageMeterChart}. */
export interface CoverageMeterChartInput {
  readonly mode: 'check' | 'diff';
  readonly after: StatusDistribution;
  readonly before?: StatusDistribution;
  readonly coverageLabel: string;
  readonly coverageTone: CoverageBadgeTone;
  readonly coverageLostCount?: number;
  readonly unknownCauses?: Readonly<Record<string, number>>;
  readonly idPrefix?: string;
}

/** Input payload for {@link renderLatencyBreakdownChart}. */
export interface LatencyBreakdownChartInput {
  readonly mode: 'check' | 'diff';
  readonly observationMode?: ReportObservationMode;
  readonly beforeObservationMode?: ReportObservationMode;
  readonly afterObservationMode?: ReportObservationMode;
  readonly after?: ReportTimingInput;
  readonly before?: ReportTimingInput;
  readonly idPrefix?: string;
}

/** Input payload for {@link renderBotMatrixVisual}. */
export interface BotMatrixVisualInput {
  readonly mode: 'check' | 'diff';
  readonly rows: readonly BotMatrixRow[];
  readonly idPrefix?: string;
}

/** Input row for {@link renderPortfolioHealthChart}. */
export interface PortfolioHealthChartRow {
  readonly domain: string;
  readonly coverage: string;
  readonly pass: number;
  readonly warn: number;
  readonly fail: number;
  readonly unknown: number;
  readonly notApplicable: number;
}

/** Input payload for {@link renderPortfolioHealthChart}. */
export interface PortfolioHealthChartInput {
  readonly reportCount: number;
  readonly totals: {
    readonly pass: number;
    readonly warn: number;
    readonly fail: number;
    readonly unknown: number;
    readonly notApplicable: number;
  };
  readonly rows: readonly PortfolioHealthChartRow[];
  readonly idPrefix?: string;
}

/** Complete bundle of the 4 executive inline SVG charts for a CrawlVet report. */
export interface ReportChartsBundle {
  readonly verdictShiftSvg: string;
  readonly coverageMeterSvg: string;
  readonly latencyBreakdownSvg: string;
  readonly botMatrixSvg: string;
}

interface BarSegment {
  readonly label: string;
  readonly count: number;
  readonly className: string;
  readonly hatch?: boolean;
}

function renderStackedBar(
  x: number,
  y: number,
  width: number,
  height: number,
  total: number,
  segments: readonly BarSegment[],
  clipId: string,
  hatchId?: string,
): string {
  const parts: string[] = [
    `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="5" class="cv-track" />`,
  ];
  if (total <= 0) {
    parts.push(
      `<text x="${x + width / 2}" y="${y + height / 2 + 4}" text-anchor="middle" class="cv-sub">No checks recorded</text>`,
    );
    return parts.join('');
  }
  const inner: string[] = [];
  let cursor = x;
  let remaining = width;
  const nonZero = segments.filter((seg) => seg.count > 0);
  for (let i = 0; i < nonZero.length; i += 1) {
    const seg = nonZero[i];
    if (!seg) continue;
    const isLast = i === nonZero.length - 1;
    const rawW = isLast ? remaining : Math.max(2, Math.round((seg.count / total) * width));
    const segW = Math.max(0, Math.min(remaining, rawW));
    if (segW <= 0) continue;
    const tip = `${seg.label}: ${seg.count} of ${total} (${pctLabel(seg.count, total)})`;
    inner.push(
      `<rect x="${cursor}" y="${y}" width="${segW}" height="${height}" class="${seg.className}"><title>${escapeSvg(tip)}</title></rect>`,
    );
    if (seg.hatch && hatchId) {
      inner.push(
        `<rect x="${cursor}" y="${y}" width="${segW}" height="${height}" fill="url(#${escapeAttr(hatchId)})"><title>${escapeSvg(tip)}</title></rect>`,
      );
    }
    if (segW >= 26) {
      inner.push(
        `<text x="${cursor + segW / 2}" y="${y + height / 2 + 4}" text-anchor="middle" class="cv-bar-lbl">${escapeSvg(seg.count)}</text>`,
      );
    }
    cursor += segW;
    remaining -= segW;
  }
  parts.push(`<g clip-path="url(#${escapeAttr(clipId)})">${inner.join('')}</g>`);
  return parts.join('');
}

function buildStatusSegments(dist: StatusDistribution): readonly BarSegment[] {
  return [
    { label: 'Pass', count: dist.pass, className: 'cv-seg-pass' },
    { label: 'Warn', count: dist.warn, className: 'cv-seg-warn' },
    { label: 'Fail', count: dist.fail, className: 'cv-seg-fail' },
    { label: 'Unknown', count: dist.unknown, className: 'cv-seg-unk', hatch: true },
    { label: 'Not Applicable', count: dist.notApplicable, className: 'cv-seg-na' },
  ];
}

function renderHatchPattern(hatchId: string): string {
  return `<pattern id="${escapeAttr(hatchId)}" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="8" class="cv-hatch-line" /></pattern>`;
}

/**
 * Graph 1: Renders a WCAG 2.2 AA inline SVG verdict distribution / before-vs-after shift bar
 * with net regression, coverage-lost, improvement, and coverage-gained delta pills.
 */
export function renderVerdictShiftChart(input: VerdictShiftChartInput): string {
  const id = sanitizeIdPrefix(input.idPrefix, 'cv-verdict');
  const hatchId = `${id}-hatch`;

  if (input.mode === 'diff' && input.comparable === false && !input.before) {
    const reason = input.comparableReason ?? 'NOT_COMPARABLE';
    const title = 'Verdict shift unavailable — comparison refused';
    const desc = `Comparison refused (${reason}); verdict shift bar was not computed.`;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 680 96" width="100%" role="img" aria-labelledby="${id}-title ${id}-desc" preserveAspectRatio="xMidYMid meet" class="cv-svg"><title id="${id}-title">${escapeSvg(title)}</title><desc id="${id}-desc">${escapeSvg(desc)}</desc><rect x="12" y="14" width="656" height="68" rx="8" class="cv-pill-warn" /><text x="28" y="42" class="cv-pill-warn-txt">Comparison refused (${escapeSvg(reason)})</text><text x="28" y="64" class="cv-sub">Verdict shift is not computed when reports are not comparable.</text></svg>`;
  }

  if (input.mode === 'check' || !input.before) {
    const d = input.after;
    const total = Math.max(d.total, d.pass + d.warn + d.fail + d.unknown + d.notApplicable);
    const clipId = `${id}-clip-single`;
    const title = `Check verdict breakdown (${d.pass} pass, ${d.warn} warn, ${d.fail} fail, ${d.unknown} unknown, ${d.notApplicable} N/A)`;
    const desc = `Horizontal stacked bar across ${total} checks: ${d.pass} pass, ${d.warn} warn, ${d.fail} fail, ${d.unknown} unknown (never pass), ${d.notApplicable} not applicable.`;
    const legend = [
      { label: `Pass (${d.pass})`, cls: 'cv-seg-pass', x: 16 },
      { label: `Warn (${d.warn})`, cls: 'cv-seg-warn', x: 126 },
      { label: `Fail (${d.fail})`, cls: 'cv-seg-fail', x: 238 },
      { label: `Unknown (${d.unknown})`, cls: 'cv-seg-unk', x: 344 },
      { label: `N/A (${d.notApplicable})`, cls: 'cv-seg-na', x: 486 },
    ]
      .map(
        (item) =>
          `<rect x="${item.x}" y="84" width="11" height="11" rx="2" class="${item.cls}" /><text x="${item.x + 16}" y="94" class="cv-sub">${escapeSvg(item.label)}</text>`,
      )
      .join('');
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 680 116" width="100%" role="img" aria-labelledby="${id}-title ${id}-desc" preserveAspectRatio="xMidYMid meet" class="cv-svg"><title id="${id}-title">${escapeSvg(title)}</title><desc id="${id}-desc">${escapeSvg(desc)}</desc><defs><clipPath id="${clipId}"><rect x="16" y="34" width="648" height="32" rx="5" /></clipPath>${renderHatchPattern(hatchId)}</defs><text x="16" y="22" class="cv-lbl">Verdict distribution (${escapeSvg(total)} checks)</text>${renderStackedBar(16, 34, 648, 32, total, buildStatusSegments(d), clipId, hatchId)}${legend}</svg>`;
  }

  const b = input.before;
  const a = input.after;
  const bTotal = Math.max(b.total, b.pass + b.warn + b.fail + b.unknown + b.notApplicable);
  const aTotal = Math.max(a.total, a.pass + a.warn + a.fail + a.unknown + a.notApplicable);
  const deltas: DiffDeltaBadges = input.deltas ?? {
    regressions: 0,
    coverageLost: 0,
    improvements: 0,
    coverageGained: 0,
    unchanged: 0,
    notComparable: 0,
  };
  const clipBefore = `${id}-clip-b`;
  const clipAfter = `${id}-clip-a`;
  const title = `Before vs After verdict shift (${deltas.regressions} regressions, ${deltas.coverageLost} coverage lost, ${deltas.improvements} improvements)`;
  const desc = `Before: ${b.pass} pass, ${b.warn} warn, ${b.fail} fail, ${b.unknown} unknown, ${b.notApplicable} N/A. After: ${a.pass} pass, ${a.warn} warn, ${a.fail} fail, ${a.unknown} unknown, ${a.notApplicable} N/A. Net deltas: ${deltas.regressions} regressions, ${deltas.coverageLost} coverage lost, ${deltas.improvements} improvements, ${deltas.coverageGained} coverage gained.`;

  const pills = [
    {
      label: `Regressions: ${deltas.regressions}`,
      rectCls: deltas.regressions > 0 ? 'cv-pill-fail' : 'cv-pill-na',
      txtCls: deltas.regressions > 0 ? 'cv-pill-fail-txt' : 'cv-pill-na-txt',
      x: 16,
      w: 152,
      tip: 'Checks whose observed status degraded (for example PASS to WARN or FAIL).',
    },
    {
      label: `Coverage Lost: ${deltas.coverageLost}`,
      rectCls: deltas.coverageLost > 0 ? 'cv-pill-unk' : 'cv-pill-na',
      txtCls: deltas.coverageLost > 0 ? 'cv-pill-unk-txt' : 'cv-pill-na-txt',
      x: 178,
      w: 162,
      tip: 'Checks that became UNKNOWN; never counted as a recovery.',
    },
    {
      label: `Improvements: ${deltas.improvements}`,
      rectCls: deltas.improvements > 0 ? 'cv-pill-pass' : 'cv-pill-na',
      txtCls: deltas.improvements > 0 ? 'cv-pill-pass-txt' : 'cv-pill-na-txt',
      x: 350,
      w: 152,
      tip: 'Checks whose observed status genuinely improved from FAIL or WARN.',
    },
    {
      label: `Cov. Gained: ${deltas.coverageGained}`,
      rectCls: 'cv-pill-na',
      txtCls: 'cv-pill-na-txt',
      x: 512,
      w: 152,
      tip: 'Checks that moved from UNKNOWN to observed; baseline was unverified.',
    },
  ]
    .map(
      (p) =>
        `<g><title>${escapeSvg(p.tip)}</title><rect x="${p.x}" y="98" width="${p.w}" height="26" rx="13" class="${p.rectCls}" /><text x="${p.x + p.w / 2}" y="115" text-anchor="middle" class="${p.txtCls}">${escapeSvg(p.label)}</text></g>`,
    )
    .join('');

  const legend = [
    { label: `Pass ${b.pass}→${a.pass}`, cls: 'cv-seg-pass', x: 16 },
    { label: `Warn ${b.warn}→${a.warn}`, cls: 'cv-seg-warn', x: 146 },
    { label: `Fail ${b.fail}→${a.fail}`, cls: 'cv-seg-fail', x: 274 },
    { label: `Unknown ${b.unknown}→${a.unknown}`, cls: 'cv-seg-unk', x: 396 },
    { label: `N/A ${b.notApplicable}→${a.notApplicable}`, cls: 'cv-seg-na', x: 548 },
  ]
    .map(
      (item) =>
        `<rect x="${item.x}" y="144" width="11" height="11" rx="2" class="${item.cls}" /><text x="${item.x + 16}" y="154" class="cv-sub">${escapeSvg(item.label)}</text>`,
    )
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 680 172" width="100%" role="img" aria-labelledby="${id}-title ${id}-desc" preserveAspectRatio="xMidYMid meet" class="cv-svg"><title id="${id}-title">${escapeSvg(title)}</title><desc id="${id}-desc">${escapeSvg(desc)}</desc><defs><clipPath id="${clipBefore}"><rect x="86" y="18" width="578" height="28" rx="5" /></clipPath><clipPath id="${clipAfter}"><rect x="86" y="56" width="578" height="28" rx="5" /></clipPath>${renderHatchPattern(hatchId)}</defs><text x="16" y="36" class="cv-lbl">Before</text>${renderStackedBar(86, 18, 578, 28, bTotal, buildStatusSegments(b), clipBefore, hatchId)}<text x="16" y="74" class="cv-lbl">After</text>${renderStackedBar(86, 56, 578, 28, aTotal, buildStatusSegments(a), clipAfter, hatchId)}${pills}${legend}</svg>`;
}

function buildCoverageSegments(dist: StatusDistribution): readonly BarSegment[] {
  const verified = dist.pass + dist.warn + dist.fail;
  return [
    { label: 'Verified (PASS + WARN + FAIL)', count: verified, className: 'cv-seg-verified' },
    {
      label: 'Could Not Observe (UNKNOWN — never PASS)',
      count: dist.unknown,
      className: 'cv-seg-unk',
      hatch: true,
    },
    { label: 'Not Applicable (N/A)', count: dist.notApplicable, className: 'cv-seg-na' },
  ];
}

/**
 * Graph 2: Renders an Honest Evidence Coverage Meter (explicitly NOT a 0–100 score)
 * splitting Verified checks vs Could Not Observe (`UNKNOWN`) vs Not Applicable (`N/A`).
 */
export function renderCoverageMeterChart(input: CoverageMeterChartInput): string {
  const id = sanitizeIdPrefix(input.idPrefix, 'cv-coverage');
  const hatchId = `${id}-hatch`;
  const a = input.after;
  const aVerified = a.pass + a.warn + a.fail;
  const aTotal = Math.max(a.total, aVerified + a.unknown + a.notApplicable);

  const causeEntries = Object.entries(input.unknownCauses ?? {}).filter(([, count]) => count > 0);
  const causeLine =
    causeEntries.length > 0
      ? `Unobserved causes: ${causeEntries.map(([cause, count]) => `${cause} (${count})`).join(' · ')}`
      : '';

  if (input.mode === 'check' || !input.before) {
    const clipId = `${id}-clip-single`;
    const h = causeLine !== '' ? 148 : 130;
    const title = `Honest evidence coverage: ${aVerified}/${aTotal} verified, ${a.unknown} could not observe, ${a.notApplicable} N/A`;
    const desc = `Evidence coverage meter (not a score; UNKNOWN is never PASS): ${aVerified} of ${aTotal} checks verified (${pctLabel(aVerified, aTotal)}), ${a.unknown} could not observe, ${a.notApplicable} not applicable. ${causeLine}`;
    const summaryText = `${aVerified}/${aTotal} verified (${pctLabel(aVerified, aTotal)}) · ${a.unknown} could not observe (UNKNOWN) · ${a.notApplicable} N/A`;
    const legend = [
      { label: `Verified (${aVerified})`, cls: 'cv-seg-verified', x: 16 },
      { label: `Could Not Observe / UNKNOWN (${a.unknown})`, cls: 'cv-seg-unk', x: 158 },
      { label: `Not Applicable (${a.notApplicable})`, cls: 'cv-seg-na', x: 432 },
    ]
      .map(
        (item) =>
          `<rect x="${item.x}" y="102" width="11" height="11" rx="2" class="${item.cls}" /><text x="${item.x + 16}" y="112" class="cv-sub">${escapeSvg(item.label)}</text>`,
      )
      .join('');
    const causeEl =
      causeLine !== ''
        ? `<text x="16" y="136" class="cv-sub">${escapeSvg(truncateText(causeLine, 96))}</text>`
        : '';
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 680 ${h}" width="100%" role="img" aria-labelledby="${id}-title ${id}-desc" preserveAspectRatio="xMidYMid meet" class="cv-svg"><title id="${id}-title">${escapeSvg(title)}</title><desc id="${id}-desc">${escapeSvg(desc)}</desc><defs><clipPath id="${clipId}"><rect x="16" y="38" width="648" height="30" rx="5" /></clipPath>${renderHatchPattern(hatchId)}</defs><text x="16" y="22" class="cv-sub">Evidence coverage (not a 0–100 score) — UNKNOWN is never PASS</text>${renderStackedBar(16, 38, 648, 30, aTotal, buildCoverageSegments(a), clipId, hatchId)}<text x="16" y="88" class="cv-lbl">${escapeSvg(summaryText)}</text>${legend}${causeEl}</svg>`;
  }

  const b = input.before;
  const bVerified = b.pass + b.warn + b.fail;
  const bTotal = Math.max(b.total, bVerified + b.unknown + b.notApplicable);
  const clipBefore = `${id}-clip-b`;
  const clipAfter = `${id}-clip-a`;
  const lostCount = input.coverageLostCount ?? 0;
  const dropped = a.unknown > b.unknown || lostCount > 0;
  const deltaUnk = a.unknown - b.unknown;
  const calloutText = dropped
    ? `Coverage dropped (${lostCount > 0 ? `${lostCount} coverage lost` : `+${deltaUnk} UNKNOWN`}) — never treated as a recovery`
    : a.unknown > 0
      ? `${a.unknown} check(s) remain UNKNOWN — incomplete evidence is never PASS`
      : `Full observation coverage (${aVerified}/${aTotal} verified, 0 UNKNOWN)`;
  const calloutRectCls = dropped ? 'cv-pill-unk' : a.unknown > 0 ? 'cv-pill-warn' : 'cv-pill-pass';
  const calloutTxtCls = dropped
    ? 'cv-pill-unk-txt'
    : a.unknown > 0
      ? 'cv-pill-warn-txt'
      : 'cv-pill-pass-txt';

  const h = causeLine !== '' ? 190 : 172;
  const title = `Evidence coverage shift: ${bVerified}/${bTotal} before to ${aVerified}/${aTotal} after (${a.unknown} UNKNOWN)`;
  const desc = `Evidence coverage meter (not a 0–100 score): Before ${bVerified}/${bTotal} verified (${b.unknown} UNKNOWN, ${b.notApplicable} N/A); After ${aVerified}/${aTotal} verified (${a.unknown} UNKNOWN, ${a.notApplicable} N/A). ${calloutText}.`;

  const legend = [
    { label: `Verified ${bVerified}→${aVerified}`, cls: 'cv-seg-verified', x: 16 },
    { label: `Could Not Observe ${b.unknown}→${a.unknown}`, cls: 'cv-seg-unk', x: 186 },
    { label: `N/A ${b.notApplicable}→${a.notApplicable}`, cls: 'cv-seg-na', x: 422 },
  ]
    .map(
      (item) =>
        `<rect x="${item.x}" y="148" width="11" height="11" rx="2" class="${item.cls}" /><text x="${item.x + 16}" y="158" class="cv-sub">${escapeSvg(item.label)}</text>`,
    )
    .join('');

  const causeEl =
    causeLine !== ''
      ? `<text x="16" y="180" class="cv-sub">${escapeSvg(truncateText(causeLine, 96))}</text>`
      : '';

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 680 ${h}" width="100%" role="img" aria-labelledby="${id}-title ${id}-desc" preserveAspectRatio="xMidYMid meet" class="cv-svg"><title id="${id}-title">${escapeSvg(title)}</title><desc id="${id}-desc">${escapeSvg(desc)}</desc><defs><clipPath id="${clipBefore}"><rect x="86" y="34" width="578" height="24" rx="5" /></clipPath><clipPath id="${clipAfter}"><rect x="86" y="68" width="578" height="24" rx="5" /></clipPath>${renderHatchPattern(hatchId)}</defs><text x="16" y="20" class="cv-sub">Evidence coverage (not a 0–100 score) — UNKNOWN is never PASS</text><text x="16" y="50" class="cv-lbl">Before</text>${renderStackedBar(86, 34, 578, 24, bTotal, buildCoverageSegments(b), clipBefore, hatchId)}<text x="16" y="84" class="cv-lbl">After</text>${renderStackedBar(86, 68, 578, 24, aTotal, buildCoverageSegments(a), clipAfter, hatchId)}<rect x="16" y="106" width="648" height="28" rx="6" class="${calloutRectCls}" /><text x="28" y="124" class="${calloutTxtCls}">${escapeSvg(calloutText)}</text>${legend}${causeEl}</svg>`;
}

interface NormalizedLatency {
  readonly dns: number;
  readonly tcp: number;
  readonly tls: number;
  readonly wait: number;
  readonly total: number;
  readonly handshakeSharePct: number;
  readonly waitSharePct: number;
}

function normalizeLatency(timing?: ReportTimingInput): NormalizedLatency | undefined {
  if (!timing) return undefined;
  const dns = clampNonNeg(timing.dnsMs);
  const tcp = clampNonNeg(timing.tcpMs);
  const tls = clampNonNeg(timing.tlsMs);
  const handshake = dns + tcp + tls;
  const rawServer =
    timing.serverTtfbMs !== undefined ? clampNonNeg(timing.serverTtfbMs) : undefined;
  const rawTotal = timing.totalTtfbMs !== undefined ? clampNonNeg(timing.totalTtfbMs) : undefined;
  if (handshake === 0 && rawServer === undefined && rawTotal === undefined) {
    return undefined;
  }
  const wait =
    rawServer !== undefined
      ? rawServer
      : rawTotal !== undefined
        ? Math.max(0, rawTotal - handshake)
        : 0;
  const total = Math.max(rawTotal ?? handshake + wait, handshake + wait);
  if (total <= 0) return undefined;
  const handshakeSharePct = Math.round((handshake / total) * 100);
  const waitSharePct = Math.max(0, 100 - handshakeSharePct);
  return { dns, tcp, tls, wait, total, handshakeSharePct, waitSharePct };
}

function renderLatencyRow(
  label: string,
  y: number,
  barX: number,
  barW: number,
  barH: number,
  maxMs: number,
  data: NormalizedLatency,
  clipId: string,
): string {
  const segs: readonly { label: string; ms: number; cls: string }[] = [
    { label: 'DNS', ms: data.dns, cls: 'cv-seg-dns' },
    { label: 'TCP', ms: data.tcp, cls: 'cv-seg-tcp' },
    { label: 'TLS', ms: data.tls, cls: 'cv-seg-tls' },
    { label: 'Post-TLS Response Wait', ms: data.wait, cls: 'cv-seg-wait' },
  ];
  const totalPx = Math.max(4, Math.min(barW, Math.round((data.total / maxMs) * barW)));
  const rects: string[] = [];
  let cursor = barX;
  const nonZero = segs.filter((s) => s.ms > 0);
  let consumed = 0;
  for (let i = 0; i < nonZero.length; i += 1) {
    const seg = nonZero[i];
    if (!seg) continue;
    const isLast = i === nonZero.length - 1;
    const w = isLast
      ? Math.max(1, totalPx - consumed)
      : Math.max(2, Math.round((seg.ms / data.total) * totalPx));
    const bounded = Math.max(0, Math.min(barX + barW - cursor, w));
    if (bounded <= 0) continue;
    const tip = `${label} — ${seg.label}: ${Math.round(seg.ms)} ms (${pctLabel(seg.ms, data.total)})`;
    rects.push(
      `<rect x="${cursor}" y="${y}" width="${bounded}" height="${barH}" class="${seg.cls}"><title>${escapeSvg(tip)}</title></rect>`,
    );
    if (bounded >= 34) {
      rects.push(
        `<text x="${cursor + bounded / 2}" y="${y + barH / 2 + 4}" text-anchor="middle" class="cv-bar-lbl">${escapeSvg(Math.round(seg.ms))}</text>`,
      );
    }
    cursor += bounded;
    consumed += bounded;
  }
  const readout = `${Math.round(data.total)} ms (hs ${data.handshakeSharePct}% · wait ${data.waitSharePct}%)`;
  return `<text x="16" y="${y + barH / 2 + 4}" class="cv-lbl">${escapeSvg(label)}</text><rect x="${barX}" y="${y}" width="${barW}" height="${barH}" rx="4" class="cv-track" /><g clip-path="url(#${escapeAttr(clipId)})">${rects.join('')}</g><text x="${barX + barW + 10}" y="${y + barH / 2 + 4}" class="cv-mono">${escapeSvg(readout)}</text>`;
}

/**
 * Graph 3: Renders a stacked DNS + TCP + TLS vs Post-TLS Response Wait (`ms`) chart.
 * Cleanly reports `"Local build — network timing N/A"` in `local-files` observation mode.
 */
export function renderLatencyBreakdownChart(input: LatencyBreakdownChartInput): string {
  const id = sanitizeIdPrefix(input.idPrefix, 'cv-latency');
  const afterData = normalizeLatency(input.after);
  const beforeData = normalizeLatency(input.before);
  const isLocalFiles =
    input.observationMode === 'local-files' ||
    input.afterObservationMode === 'local-files' ||
    input.beforeObservationMode === 'local-files';

  if (isLocalFiles && !afterData && !beforeData) {
    const title = 'Local build — network timing N/A';
    const desc =
      'Audited offline from local build files (observationMode: local-files, 0 HTTP requests). Network DNS, TCP, TLS, and TTFB timings are not applicable.';
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 680 86" width="100%" role="img" aria-labelledby="${id}-title ${id}-desc" preserveAspectRatio="xMidYMid meet" class="cv-svg"><title id="${id}-title">${escapeSvg(title)}</title><desc id="${id}-desc">${escapeSvg(desc)}</desc><rect x="12" y="12" width="656" height="62" rx="8" class="cv-pill-na" /><text x="28" y="38" class="cv-pill-na-txt">Local build — network timing N/A</text><text x="28" y="58" class="cv-sub">Audited offline from local build files (observationMode: local-files · 0 HTTP requests).</text></svg>`;
  }

  if (!afterData && !beforeData) {
    const title = 'Network timing unavailable';
    const desc =
      'No single-vantage DNS, TCP, TLS, or Post-TLS TTFB breakdown was recorded in this report.';
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 680 86" width="100%" role="img" aria-labelledby="${id}-title ${id}-desc" preserveAspectRatio="xMidYMid meet" class="cv-svg"><title id="${id}-title">${escapeSvg(title)}</title><desc id="${id}-desc">${escapeSvg(desc)}</desc><rect x="12" y="12" width="656" height="62" rx="8" class="cv-pill-na" /><text x="28" y="38" class="cv-pill-na-txt">Network timing unavailable</text><text x="28" y="58" class="cv-sub">No single-vantage DNS/TCP/TLS/TTFB breakdown recorded (target unreachable or summary-only diff).</text></svg>`;
  }

  const barX = 86;
  const barW = 390;
  const barH = 26;
  const hasBoth = input.mode === 'diff' && beforeData !== undefined && afterData !== undefined;
  const maxMs = niceCeiling(Math.max(beforeData?.total ?? 0, afterData?.total ?? 0));

  const gridTop = 26;
  const gridBottom = hasBoth ? 104 : 68;
  const ticks = [0, 0.25, 0.5, 0.75, 1];
  const gridLines = ticks
    .map((ratio) => {
      const gx = barX + Math.round(ratio * barW);
      const val = Math.round(ratio * maxMs);
      return `<line x1="${gx}" y1="${gridTop}" x2="${gx}" y2="${gridBottom}" class="${ratio === 0 ? 'cv-axis-line' : 'cv-gridline'}" /><text x="${gx}" y="${gridBottom + 14}" text-anchor="middle" class="cv-sub">${val} ms</text>`;
    })
    .join('');

  const legendY = hasBoth ? 136 : 102;
  const legend = [
    { label: 'DNS', cls: 'cv-seg-dns', x: 16 },
    { label: 'TCP', cls: 'cv-seg-tcp', x: 86 },
    { label: 'TLS', cls: 'cv-seg-tls', x: 156 },
    { label: 'Post-TLS Response Wait', cls: 'cv-seg-wait', x: 226 },
  ]
    .map(
      (item) =>
        `<rect x="${item.x}" y="${legendY}" width="11" height="11" rx="2" class="${item.cls}" /><text x="${item.x + 16}" y="${legendY + 10}" class="cv-sub">${escapeSvg(item.label)}</text>`,
    )
    .join('');

  const caveatY = legendY + 26;
  const caveat =
    'Single-vantage static-HTTP measurement (includes network RTT & edge queuing, not isolated server CPU).';

  if (hasBoth && beforeData && afterData) {
    const clipB = `${id}-clip-b`;
    const clipA = `${id}-clip-a`;
    const deltaMs = Math.round(afterData.total - beforeData.total);
    const deltaSign = deltaMs > 0 ? '+' : deltaMs < 0 ? '−' : '±';
    const deltaLabel = `Δ ${deltaSign}${Math.abs(deltaMs)} ms`;
    const deltaPillCls =
      deltaMs > 100 ? 'cv-pill-warn' : deltaMs < -50 ? 'cv-pill-pass' : 'cv-pill-na';
    const deltaTxtCls =
      deltaMs > 100 ? 'cv-pill-warn-txt' : deltaMs < -50 ? 'cv-pill-pass-txt' : 'cv-pill-na-txt';
    const title = `Staged latency comparison: ${Math.round(beforeData.total)} ms before vs ${Math.round(afterData.total)} ms after (${deltaLabel})`;
    const desc = `Before: DNS ${Math.round(beforeData.dns)} ms, TCP ${Math.round(beforeData.tcp)} ms, TLS ${Math.round(beforeData.tls)} ms, post-TLS wait ${Math.round(beforeData.wait)} ms (total ${Math.round(beforeData.total)} ms). After: DNS ${Math.round(afterData.dns)} ms, TCP ${Math.round(afterData.tcp)} ms, TLS ${Math.round(afterData.tls)} ms, post-TLS wait ${Math.round(afterData.wait)} ms (total ${Math.round(afterData.total)} ms).`;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 680 ${caveatY + 14}" width="100%" role="img" aria-labelledby="${id}-title ${id}-desc" preserveAspectRatio="xMidYMid meet" class="cv-svg"><title id="${id}-title">${escapeSvg(title)}</title><desc id="${id}-desc">${escapeSvg(desc)}</desc><defs><clipPath id="${clipB}"><rect x="${barX}" y="32" width="${barW}" height="${barH}" rx="4" /></clipPath><clipPath id="${clipA}"><rect x="${barX}" y="70" width="${barW}" height="${barH}" rx="4" /></clipPath></defs><text x="16" y="18" class="cv-lbl">Staged latency breakdown (ms)</text><rect x="546" y="4" width="118" height="22" rx="11" class="${deltaPillCls}" /><text x="605" y="19" text-anchor="middle" class="${deltaTxtCls}">${escapeSvg(deltaLabel)}</text>${gridLines}${renderLatencyRow('Before', 32, barX, barW, barH, maxMs, beforeData, clipB)}${renderLatencyRow('After', 70, barX, barW, barH, maxMs, afterData, clipA)}${legend}<text x="16" y="${caveatY}" class="cv-sub">${escapeSvg(caveat)}</text></svg>`;
  }

  const single = afterData ?? beforeData;
  if (!single) return '';
  const clipS = `${id}-clip-s`;
  const rowLabel = input.mode === 'diff' ? (afterData ? 'After' : 'Before') : 'Run';
  const title = `Staged latency breakdown: ${Math.round(single.total)} ms total (${single.handshakeSharePct}% handshake, ${single.waitSharePct}% post-TLS wait)`;
  const desc = `DNS ${Math.round(single.dns)} ms, TCP ${Math.round(single.tcp)} ms, TLS ${Math.round(single.tls)} ms, post-TLS response wait ${Math.round(single.wait)} ms (total ${Math.round(single.total)} ms).`;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 680 ${caveatY + 14}" width="100%" role="img" aria-labelledby="${id}-title ${id}-desc" preserveAspectRatio="xMidYMid meet" class="cv-svg"><title id="${id}-title">${escapeSvg(title)}</title><desc id="${id}-desc">${escapeSvg(desc)}</desc><defs><clipPath id="${clipS}"><rect x="${barX}" y="34" width="${barW}" height="${barH}" rx="4" /></clipPath></defs><text x="16" y="18" class="cv-lbl">Staged latency breakdown (ms)</text>${gridLines}${renderLatencyRow(rowLabel, 34, barX, barW, barH, maxMs, single, clipS)}${legend}<text x="16" y="${caveatY}" class="cv-sub">${escapeSvg(caveat)}</text></svg>`;
}

interface BotVisualBand {
  readonly label: string;
  readonly bots: readonly string[];
}

const VISUAL_BOT_BANDS: readonly BotVisualBand[] = Object.freeze([
  { label: 'SEARCH', bots: ['googlebot', 'oai-searchbot', 'perplexitybot'] },
  { label: 'ADS (IGNORES USER-AGENT: *)', bots: ['adsbot-google', 'mediapartners-google'] },
  {
    label: 'AI CRAWLERS & CONTROL TOKENS',
    bots: ['chatgpt-user', 'google-extended', 'gptbot', 'claudebot', 'ccbot'],
  },
]);

function formatBotPill(x: number, y: number, w: number, value: boolean | null | undefined): string {
  const h = 20;
  if (value === true) {
    return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10" class="cv-pill-pass" /><text x="${x + w / 2}" y="${y + 14}" text-anchor="middle" class="cv-pill-pass-txt">ALLOWED</text>`;
  }
  if (value === false) {
    return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10" class="cv-pill-fail" /><text x="${x + w / 2}" y="${y + 14}" text-anchor="middle" class="cv-pill-fail-txt">BLOCKED</text>`;
  }
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10" class="cv-pill-unk" /><text x="${x + w / 2}" y="${y + 14}" text-anchor="middle" class="cv-pill-unk-txt">UNKNOWN</text>`;
}

function formatTraceShort(
  trace: BotTraceSummary | undefined,
  botName: string,
): { short: string; full: string } {
  if (trace) {
    if (trace.winningRule !== null) {
      const full = `L${trace.winningRule.line} ${trace.winningRule.directive}: ${trace.winningRule.pattern}`;
      return { short: truncateText(full, 28), full };
    }
    if (trace.reason === 'special_bot_ignores_wildcard') {
      const full = 'Ignores User-agent: * (default allow)';
      return { short: 'ignores * (default allow)', full };
    }
    if (trace.matchedGroupLine !== null) {
      const full = `L${trace.matchedGroupLine} User-agent: ${trace.matchedGroup ?? '*'} (default allow)`;
      return { short: truncateText(`L${trace.matchedGroupLine} default allow`, 28), full };
    }
    return { short: truncateText(trace.reason, 28), full: trace.reason };
  }
  const lower = botName.toLowerCase();
  if (lower === 'googlebot')
    return { short: 'Primary search [Check #3]', full: 'Primary search crawler (Check #3)' };
  if (lower === 'adsbot-google' || lower === 'mediapartners-google') {
    return {
      short: 'Ad crawler (ignores *)',
      full: 'Special-case Google ad crawler; ignores wildcard User-agent: *',
    };
  }
  if (lower === 'oai-searchbot' || lower === 'perplexitybot') {
    return { short: 'AI search crawler', full: 'AI search citation crawler' };
  }
  if (lower === 'chatgpt-user') {
    return {
      short: 'User-initiated fetch',
      full: 'User-initiated fetch when a person requests a page',
    };
  }
  if (lower === 'google-extended') {
    return {
      short: 'Product-use control token',
      full: 'Gemini/Vertex AI control token; does not affect Search',
    };
  }
  return { short: 'AI training / crawler', full: 'AI training or open web crawler' };
}

/**
 * Graph 4: Renders the grouped 10-Bot Access Shift Matrix (Search · Ads · AI Crawlers/Tokens)
 * highlighting exact `Allowed → Blocked` / `Blocked → Allowed` flips and winning `robots.txt` lines.
 */
export function renderBotMatrixVisual(input: BotMatrixVisualInput): string {
  const id = sanitizeIdPrefix(input.idPrefix, 'cv-bots');
  const byLower = new Map<string, BotMatrixRow>();
  for (const row of input.rows) {
    byLower.set(row.bot.trim().toLowerCase(), row);
  }

  const grouped: { label: string; rows: BotMatrixRow[] }[] = [];
  const used = new Set<string>();
  for (const band of VISUAL_BOT_BANDS) {
    const bandRows: BotMatrixRow[] = [];
    for (const botLower of band.bots) {
      const found = byLower.get(botLower);
      if (found) {
        bandRows.push(found);
        used.add(botLower);
      }
    }
    if (bandRows.length > 0) {
      grouped.push({ label: band.label, rows: bandRows });
    }
  }
  const extras = input.rows.filter((row) => !used.has(row.bot.trim().toLowerCase()));
  if (extras.length > 0) {
    grouped.push({ label: 'OTHER BOTS', rows: extras });
  }

  const headerH = 34;
  const bandH = 24;
  const rowH = 32;
  const padBottom = 14;
  const totalHeight =
    headerH + grouped.reduce((sum, g) => sum + bandH + g.rows.length * rowH, 0) + padBottom;

  const isDiff = input.mode === 'diff';
  let flipCount = 0;
  let blockFlips = 0;
  const parts: string[] = [];

  if (isDiff) {
    parts.push(
      '<text x="16" y="22" class="cv-lbl">Bot</text><text x="200" y="22" class="cv-lbl">Before</text><text x="314" y="22" class="cv-lbl">After</text><text x="412" y="22" class="cv-lbl">Shift &amp; Winning robots.txt Rule</text>',
    );
  } else {
    parts.push(
      '<text x="16" y="22" class="cv-lbl">Bot</text><text x="224" y="22" class="cv-lbl">Home (/)</text><text x="336" y="22" class="cv-lbl">Winning robots.txt Rule / Role</text>',
    );
  }

  let y = headerH;
  for (const group of grouped) {
    parts.push(
      `<rect x="8" y="${y}" width="664" height="${bandH - 2}" rx="4" class="cv-group-hdr" /><text x="18" y="${y + 15}" class="cv-group-txt">${escapeSvg(group.label)}</text>`,
    );
    y += bandH;
    for (let i = 0; i < group.rows.length; i += 1) {
      const row = group.rows[i];
      if (!row) continue;
      const traceInfo = formatTraceShort(row.afterTrace ?? row.trace, row.bot);

      if (isDiff) {
        const beforeVal = row.beforeAllowed;
        const afterVal = row.afterAllowed ?? row.allowedHome;
        const allowedToBlocked = beforeVal === true && afterVal === false;
        const blockedToAllowed = beforeVal === false && afterVal === true;
        const lostCov = beforeVal !== null && beforeVal !== undefined && afterVal === null;
        const gainedCov = beforeVal === null && (afterVal === true || afterVal === false);
        if (allowedToBlocked || blockedToAllowed || lostCov || gainedCov) flipCount += 1;
        if (allowedToBlocked) blockFlips += 1;

        let rowBg = i % 2 === 1 ? 'cv-row-alt' : '';
        let accentCls = '';
        let shiftText = traceInfo.short;
        let shiftCls = 'cv-mono';
        if (allowedToBlocked) {
          rowBg = 'cv-row-fail';
          accentCls = 'cv-seg-fail';
          shiftText = `Allowed → Blocked · ${traceInfo.short}`;
          shiftCls = 'cv-pill-fail-txt';
        } else if (blockedToAllowed) {
          rowBg = 'cv-row-pass';
          accentCls = 'cv-seg-pass';
          shiftText = `Blocked → Allowed · ${traceInfo.short}`;
          shiftCls = 'cv-pill-pass-txt';
        } else if (lostCov) {
          rowBg = 'cv-row-unk';
          accentCls = 'cv-seg-unk';
          shiftText = 'Coverage Lost (→ UNKNOWN)';
          shiftCls = 'cv-pill-unk-txt';
        } else if (gainedCov) {
          shiftText = `Baseline Unknown · ${traceInfo.short}`;
        }

        const bgRect =
          rowBg !== ''
            ? `<rect x="8" y="${y}" width="664" height="${rowH}" class="${rowBg}" />`
            : '';
        const accentRect =
          accentCls !== ''
            ? `<rect x="8" y="${y}" width="4" height="${rowH}" class="${accentCls}" />`
            : '';
        parts.push(
          `<g><title>${escapeSvg(`${row.bot}: ${traceInfo.full}`)}</title>${bgRect}${accentRect}<text x="18" y="${y + 20}" class="cv-mono">${escapeSvg(truncateText(row.bot, 22))}</text>${formatBotPill(194, y + 6, 82, beforeVal)}<text x="292" y="${y + 20}" text-anchor="middle" class="cv-sub">→</text>${formatBotPill(308, y + 6, 82, afterVal)}<text x="406" y="${y + 20}" class="${shiftCls}">${escapeSvg(truncateText(shiftText, 38))}</text></g>`,
        );
      } else {
        const bgRect =
          i % 2 === 1
            ? `<rect x="8" y="${y}" width="664" height="${rowH}" class="cv-row-alt" />`
            : '';
        const accentCls = row.allowedHome === false ? 'cv-seg-fail' : '';
        const accentRect =
          accentCls !== ''
            ? `<rect x="8" y="${y}" width="4" height="${rowH}" class="${accentCls}" />`
            : '';
        parts.push(
          `<g><title>${escapeSvg(`${row.bot}: ${traceInfo.full}`)}</title>${bgRect}${accentRect}<text x="18" y="${y + 20}" class="cv-mono">${escapeSvg(truncateText(row.bot, 24))}</text>${formatBotPill(218, y + 6, 86, row.allowedHome)}<text x="330" y="${y + 20}" class="cv-mono">${escapeSvg(truncateText(traceInfo.short, 48))}</text></g>`,
        );
      }
      y += rowH;
    }
  }

  const title = isDiff
    ? `Grouped 10-bot access shift matrix (${flipCount} changes, ${blockFlips} newly blocked)`
    : `Grouped 10-bot robots.txt access matrix (${input.rows.length} bots)`;
  const desc = isDiff
    ? `Search, Ads, and AI crawler access changes across ${input.rows.length} bots with winning robots.txt rule traces.`
    : `Search, Ads, and AI crawler access on home (/) across ${input.rows.length} bots with winning robots.txt rule traces.`;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 680 ${totalHeight}" width="100%" role="img" aria-labelledby="${id}-title ${id}-desc" preserveAspectRatio="xMidYMid meet" class="cv-svg"><title id="${id}-title">${escapeSvg(title)}</title><desc id="${id}-desc">${escapeSvg(desc)}</desc>${parts.join('')}</svg>`;
}

/**
 * Renders the portfolio-wide inline SVG health & honest coverage chart for
 * `crawlvet batch --format html` agency dashboards (up to 25 sites plotted in SVG).
 */
export function renderPortfolioHealthChart(input: PortfolioHealthChartInput): string {
  const id = sanitizeIdPrefix(input.idPrefix, 'cv-portfolio');
  const hatchId = `${id}-hatch`;
  if (input.reportCount === 0 || input.rows.length === 0) {
    const title = 'Portfolio summary — no valid reports loaded';
    const desc = 'No valid CrawlVet v3 check reports were found in the target folder.';
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 680 86" width="100%" role="img" aria-labelledby="${id}-title ${id}-desc" preserveAspectRatio="xMidYMid meet" class="cv-svg"><title id="${id}-title">${escapeSvg(title)}</title><desc id="${id}-desc">${escapeSvg(desc)}</desc><rect x="12" y="12" width="656" height="62" rx="8" class="cv-pill-na" /><text x="28" y="38" class="cv-pill-na-txt">No valid CrawlVet v3 reports found</text><text x="28" y="58" class="cv-sub">Generate JSON reports with crawlvet check --format json --out ./reports/site.json first.</text></svg>`;
  }

  const totals = input.totals;
  const aggTotal = totals.pass + totals.warn + totals.fail + totals.unknown + totals.notApplicable;
  const aggVerified = totals.pass + totals.warn + totals.fail;
  const plotted = input.rows.slice(0, 25);
  const clipAgg = `${id}-clip-agg`;
  const rowStartY = 98;
  const rowH = 26;
  const extraCaption = input.rows.length > plotted.length ? 22 : 0;
  const height = rowStartY + plotted.length * rowH + 34 + extraCaption;

  const defs: string[] = [
    `<clipPath id="${clipAgg}"><rect x="16" y="34" width="648" height="24" rx="5" /></clipPath>`,
    renderHatchPattern(hatchId),
  ];

  const aggBar = renderStackedBar(
    16,
    34,
    648,
    24,
    aggTotal,
    [
      { label: 'Verified (PASS+WARN+FAIL)', count: aggVerified, className: 'cv-seg-verified' },
      {
        label: 'Could Not Observe (UNKNOWN)',
        count: totals.unknown,
        className: 'cv-seg-unk',
        hatch: true,
      },
      { label: 'Not Applicable', count: totals.notApplicable, className: 'cv-seg-na' },
    ],
    clipAgg,
    hatchId,
  );

  const siteRows: string[] = [];
  for (let i = 0; i < plotted.length; i += 1) {
    const row = plotted[i];
    if (!row) continue;
    const y = rowStartY + i * rowH;
    const clipId = `${id}-r-${i}`;
    defs.push(
      `<clipPath id="${clipId}"><rect x="194" y="${y + 3}" width="356" height="18" rx="4" /></clipPath>`,
    );
    const rowTotal = row.pass + row.warn + row.fail + row.unknown + row.notApplicable;
    const dist: StatusDistribution = {
      pass: row.pass,
      warn: row.warn,
      fail: row.fail,
      unknown: row.unknown,
      notApplicable: row.notApplicable,
      total: rowTotal,
    };
    const badge = `${row.fail}F · ${row.warn}W · ${row.unknown}U`;
    siteRows.push(
      `<text x="16" y="${y + 16}" class="cv-mono">${escapeSvg(truncateText(row.domain, 22))}</text>${renderStackedBar(194, y + 3, 356, 18, rowTotal, buildStatusSegments(dist), clipId, hatchId)}<text x="560" y="${y + 16}" class="cv-mono">${escapeSvg(badge)}</text>`,
    );
  }

  const legendY = rowStartY + plotted.length * rowH + 10;
  const legend = [
    { label: `Pass (${totals.pass})`, cls: 'cv-seg-pass', x: 16 },
    { label: `Warn (${totals.warn})`, cls: 'cv-seg-warn', x: 136 },
    { label: `Fail (${totals.fail})`, cls: 'cv-seg-fail', x: 256 },
    { label: `Unknown (${totals.unknown})`, cls: 'cv-seg-unk', x: 372 },
    { label: `N/A (${totals.notApplicable})`, cls: 'cv-seg-na', x: 522 },
  ]
    .map(
      (item) =>
        `<rect x="${item.x}" y="${legendY}" width="11" height="11" rx="2" class="${item.cls}" /><text x="${item.x + 16}" y="${legendY + 10}" class="cv-sub">${escapeSvg(item.label)}</text>`,
    )
    .join('');

  const overflowNote =
    input.rows.length > plotted.length
      ? `<text x="16" y="${legendY + 28}" class="cv-sub">Showing top ${plotted.length} of ${input.rows.length} sites (sorted attention-first); full table appears below.</text>`
      : '';

  const title = `Portfolio health across ${input.reportCount} site(s): ${totals.fail} fail, ${totals.warn} warn, ${totals.unknown} unknown`;
  const desc = `Aggregate evidence coverage (${aggVerified}/${aggTotal} verified, ${totals.unknown} unknown) and per-site verdict distribution bars across ${input.reportCount} site(s).`;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 680 ${height}" width="100%" role="img" aria-labelledby="${id}-title ${id}-desc" preserveAspectRatio="xMidYMid meet" class="cv-svg"><title id="${id}-title">${escapeSvg(title)}</title><desc id="${id}-desc">${escapeSvg(desc)}</desc><defs>${defs.join('')}</defs><text x="16" y="20" class="cv-lbl">Portfolio evidence coverage (${escapeSvg(`${aggVerified}/${aggTotal}`)} verified · ${escapeSvg(totals.unknown)} UNKNOWN · not a 0–100 score)</text>${aggBar}<text x="16" y="84" class="cv-lbl">Per-site check verdicts (attention-first)</text>${siteRows.join('')}${legend}${overflowNote}</svg>`;
}

function fallbackDistributionFromViewModel(vm: ReportViewModel): StatusDistribution {
  if (vm.statusDistribution) return vm.statusDistribution;
  if (vm.mode === 'check') {
    const getVal = (label: string) =>
      vm.summaryCounters.find((c) => c.label.toLowerCase() === label.toLowerCase())?.value ?? 0;
    const pass = getVal('pass');
    const warn = getVal('warn');
    const fail = getVal('fail');
    const unknown = getVal('unknown');
    const notApplicable = getVal('not applicable');
    return {
      pass,
      warn,
      fail,
      unknown,
      notApplicable,
      total: pass + warn + fail + unknown + notApplicable,
    };
  }
  let pass = 0;
  let warn = 0;
  let fail = 0;
  let unknown = 0;
  let notApplicable = 0;
  const all = [
    ...vm.attentionItems,
    ...vm.otherItems.improvements,
    ...vm.otherItems.coverageGained,
    ...vm.otherItems.unchanged,
    ...vm.otherItems.notComparable,
  ];
  const seen = new Set<number>();
  for (const item of all) {
    if (seen.has(item.checkId)) continue;
    seen.add(item.checkId);
    const s = item.to;
    if (s === 'PASS') pass += 1;
    else if (s === 'WARN') warn += 1;
    else if (s === 'FAIL') fail += 1;
    else if (s === 'UNKNOWN') unknown += 1;
    else if (s === 'NOT_APPLICABLE') notApplicable += 1;
  }
  for (const cov of vm.coverageLostItems) {
    if (cov.checkId !== undefined && !seen.has(cov.checkId)) {
      seen.add(cov.checkId);
      unknown += 1;
    }
  }
  return {
    pass,
    warn,
    fail,
    unknown,
    notApplicable,
    total: pass + warn + fail + unknown + notApplicable,
  };
}

/**
 * Renders all 4 executive inline SVG comparison charts for a CrawlVet {@link ReportViewModel}.
 * Shared identically by portable `--format html` reports and the offline `/compare/` browser workbench.
 */
export function renderReportCharts(
  viewModel: ReportViewModel,
  options?: { readonly idPrefix?: string },
): ReportChartsBundle {
  const prefix = sanitizeIdPrefix(options?.idPrefix, 'cv');
  const afterDist = fallbackDistributionFromViewModel(viewModel);

  const unknownCauses: Record<string, number> = {};
  for (const item of viewModel.coverageLostItems) {
    if (item.checkId !== undefined) {
      unknownCauses[item.cause] = (unknownCauses[item.cause] ?? 0) + 1;
    }
  }

  const verdictShiftSvg = renderVerdictShiftChart({
    mode: viewModel.mode,
    after: afterDist,
    ...(viewModel.beforeStatusDistribution !== undefined
      ? { before: viewModel.beforeStatusDistribution }
      : {}),
    ...(viewModel.diffDeltas !== undefined ? { deltas: viewModel.diffDeltas } : {}),
    ...(viewModel.comparable !== undefined ? { comparable: viewModel.comparable } : {}),
    ...(viewModel.comparableReason !== undefined
      ? { comparableReason: viewModel.comparableReason }
      : {}),
    idPrefix: `${prefix}-verdict`,
  });

  const coverageMeterSvg = renderCoverageMeterChart({
    mode: viewModel.mode,
    after: afterDist,
    ...(viewModel.beforeStatusDistribution !== undefined
      ? { before: viewModel.beforeStatusDistribution }
      : {}),
    coverageLabel: viewModel.coverageBadge.label,
    coverageTone: viewModel.coverageBadge.tone,
    ...(viewModel.diffDeltas !== undefined
      ? { coverageLostCount: viewModel.diffDeltas.coverageLost }
      : {}),
    unknownCauses,
    idPrefix: `${prefix}-coverage`,
  });

  const latencyBreakdownSvg = renderLatencyBreakdownChart({
    mode: viewModel.mode,
    ...(viewModel.observationMode !== undefined
      ? { observationMode: viewModel.observationMode }
      : {}),
    ...(viewModel.beforeObservationMode !== undefined
      ? { beforeObservationMode: viewModel.beforeObservationMode }
      : {}),
    ...(viewModel.afterObservationMode !== undefined
      ? { afterObservationMode: viewModel.afterObservationMode }
      : {}),
    ...(viewModel.timing !== undefined ? { after: viewModel.timing } : {}),
    ...(viewModel.beforeTiming !== undefined ? { before: viewModel.beforeTiming } : {}),
    idPrefix: `${prefix}-latency`,
  });

  const botMatrixSvg = renderBotMatrixVisual({
    mode: viewModel.mode,
    rows: viewModel.botMatrix,
    idPrefix: `${prefix}-bots`,
  });

  return {
    verdictShiftSvg,
    coverageMeterSvg,
    latencyBreakdownSvg,
    botMatrixSvg,
  };
}

/**
 * CrawlVet static site generator.
 *
 * Reads the real playbooks from packages/playbooks, CITATION.cff from repo root, and the exact
 * CSV study datasets from site/data; bundles the browser-only /compare/, /robots-txt-checker/,
 * and /config-builder/ controllers with esbuild; renders 7 HTML routes + 7 clean .md twins with
 * inline WCAG 2.2 AA SVG charts; copies public assets and mirrors repo-root discovery files.
 * No network access, no third-party scripts, no telemetry.
 */
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build as esbuild } from 'esbuild';
import { getAllPlaybooks } from '../packages/playbooks/src/index.ts';

const SITE_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(SITE_DIR, '..');
const DIST_DIR = join(SITE_DIR, 'dist');
const DATA_DIR = join(SITE_DIR, 'data');
const ASSETS_DIR = join(SITE_DIR, 'assets');
const PUBLIC_DIR = join(SITE_DIR, 'public');

const LAST_MOD = '2026-12-27';
const REPO_URL = 'https://github.com/shivammodiin/crawlvet';
const DISTRIBUTION = [
  ['CLI and SDK on npm', 'https://www.npmjs.com/package/crawlvet'],
  ['MCP server on npm', 'https://www.npmjs.com/package/crawlvet-mcp'],
  [
    'Official MCP Registry',
    'https://registry.modelcontextprotocol.io/v0.1/servers/io.github.shivammodiin%2Fcrawlvet/versions/latest',
  ],
  ['Glama', 'https://glama.ai/mcp/servers/shivammodiin/crawlvet'],
  ['MCP Servers', 'https://mcpservers.org/servers/shivammodiin/crawlvet'],
  ['GitHub Marketplace', 'https://github.com/marketplace/actions/crawlvet'],
  ['LibHunt', 'https://www.libhunt.com/r/crawlvet'],
];
const DEFAULT_BASE_URL = 'https://shivammodiin.github.io/crawlvet';
const rawBaseUrl = (process.env.SITE_BASE_URL ?? DEFAULT_BASE_URL).trim();
let parsedBase;
try {
  parsedBase = new URL(rawBaseUrl);
} catch {
  throw new Error(`SITE_BASE_URL is not a valid URL: ${rawBaseUrl}`);
}
if (parsedBase.protocol !== 'http:' && parsedBase.protocol !== 'https:') {
  throw new Error(`SITE_BASE_URL must use http or https: ${rawBaseUrl}`);
}
const BASE_PATH = parsedBase.pathname.replace(/\/+$/, '').replace(/\/{2,}/g, '/');
const BASE_URL = `${parsedBase.origin}${BASE_PATH}`;

function link(routePath) {
  return `${BASE_PATH}${routePath}`;
}

function canonical(routePath) {
  return `${BASE_URL}${routePath}`;
}

const HTML_ESCAPES = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function esc(value) {
  return String(value).replace(/[&<>"']/g, (character) => HTML_ESCAPES[character]);
}

function jsonForScript(value) {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

function parseCsv(fileName) {
  const text = readFileSync(join(DATA_DIR, fileName), 'utf8').trim();
  const lines = text.split(/\r?\n/);
  const headers = lines[0].split(',');
  return lines.slice(1).map((line) => {
    const cells = line.split(',');
    const row = {};
    headers.forEach((header, index) => {
      row[header] = cells[index] ?? '';
    });
    return row;
  });
}

const bucketRows = parseCsv('bucket-survival.csv');
const cdnRows = parseCsv('cdn-survival-ab.csv');
const botRows = parseCsv('robots-10-bot-disallow.csv');
const llmsRows = parseCsv('llms-txt-and-402.csv');
const timingRows = parseCsv('timing-breakdown.csv');
const defectRows = parseCsv('defect-prevalence.csv');
const citationCffText = readFileSync(join(ROOT_DIR, 'CITATION.cff'), 'utf8').trim();

function figureBlock({ id, title, desc, width, height, content, legend, note, wide = false }) {
  const legendHtml = legend
    ? `<ul class="chart-legend">${legend
        .map(
          ([cls, label]) =>
            `<li><span class="swatch ${cls}" aria-hidden="true"></span>${esc(label)}</li>`,
        )
        .join('')}</ul>`
    : '';
  return `<figure class="figure-wrap${wide ? ' figure-wide' : ''}">
  <div class="figure-scroll">
    <svg viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="${id}-title ${id}-desc" preserveAspectRatio="xMidYMid meet">
      <title id="${id}-title">${esc(title)}</title>
      <desc id="${id}-desc">${esc(desc)}</desc>
      ${content}
    </svg>
  </div>
  <p class="figure-scroll-hint" aria-hidden="true">Scroll horizontally to inspect full chart →</p>
  <figcaption>
    <div class="figure-title">${esc(title)}</div>
    ${legendHtml}
    ${note ? `<p class="figure-note">${esc(note)}</p>` : ''}
  </figcaption>
</figure>`;
}

function buildBucketChart() {
  const width = 760;
  const height = 370;
  const left = 48;
  const right = 14;
  const top = 40;
  const bottom = 78;
  const plotW = width - left - right;
  const plotH = height - top - bottom;
  const series = [
    { key: 'v2_200_pct', cls: 'chart-bar-muted', label: 'v2 HTTP 200 %' },
    { key: 'v3_200_pct_of_50', cls: 'chart-bar-primary', label: 'v3 HTTP 200 %' },
    { key: 'v3_waf_pct_of_50', cls: 'chart-bar-warn', label: 'v3 WAF-class %' },
  ];
  const groupW = plotW / bucketRows.length;
  const barW = 28;
  const gap = 7;
  const clusterW = series.length * barW + (series.length - 1) * gap;
  const parts = [];
  for (const tick of [0, 25, 50, 75, 100]) {
    const y = top + plotH - (tick / 100) * plotH;
    parts.push(
      `<line class="chart-grid" aria-hidden="true" x1="${left}" y1="${y.toFixed(1)}" x2="${left + plotW}" y2="${y.toFixed(1)}"></line>`,
      `<text class="chart-text-muted" x="${left - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end">${tick}%</text>`,
    );
  }
  bucketRows.forEach((row, index) => {
    const groupX = left + index * groupW;
    const startX = groupX + (groupW - clusterW) / 2;
    series.forEach((entry, seriesIndex) => {
      const value = Number.parseFloat(row[entry.key]);
      const h = (value / 100) * plotH;
      const x = startX + seriesIndex * (barW + gap);
      const y = top + plotH - h;
      parts.push(
        `<rect class="${entry.cls}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW}" height="${h.toFixed(1)}" rx="2"><title>${esc(row.bucket)} — ${esc(entry.label)}: ${value.toFixed(1)}%</title></rect>`,
        `<text class="chart-text-muted" x="${(x + barW / 2).toFixed(1)}" y="${(y - 6).toFixed(1)}" text-anchor="middle">${value.toFixed(1)}%</text>`,
      );
    });
    parts.push(
      `<text class="chart-text" x="${(groupX + groupW / 2).toFixed(1)}" y="${height - bottom + 28}" text-anchor="middle">${esc(row.bucket)}</text>`,
    );
  });
  return figureBlock({
    id: 'chart-bucket',
    title: 'Bucket survival and WAF-class rate (v2 vs v3)',
    desc: 'Grouped vertical bar chart of v2 HTTP 200 percentage, v3 HTTP 200 percentage and v3 WAF-class percentage for Publishers, SaaS, E-commerce, Long-Tail and Overall cohorts.',
    width,
    height,
    content: parts.join('\n      '),
    legend: [
      ['swatch-muted', 'v2 HTTP 200 %'],
      ['swatch-primary', 'v3 HTTP 200 %'],
      ['swatch-warn', 'v3 WAF-class % (403/429/202)'],
    ],
    note: 'Share of each 50-site cohort. v2 is the baseline checker pass; v3 is the targeted probe pass adding Accept and Accept-Language. Overall v3 WAF-class = 42/200 (21.0%).',
  });
}

function buildCdnChart() {
  const rowH = 38;
  const top = 44;
  const width = 780;
  const height = top + cdnRows.length * rowH + 44;
  const labelX = 0;
  const plotX = 152;
  const plotW = 396;
  const valueX = 564;
  const axisY = top + cdnRows.length * rowH;
  const parts = [];
  for (const tick of [0, 25, 50, 75, 100]) {
    const x = plotX + (tick / 100) * plotW;
    parts.push(
      `<line class="chart-grid" aria-hidden="true" x1="${x.toFixed(1)}" y1="${top - 6}" x2="${x.toFixed(1)}" y2="${axisY}"></line>`,
      `<text class="chart-text-muted" x="${x.toFixed(1)}" y="${axisY + 18}" text-anchor="middle">${tick}%</text>`,
    );
  }
  cdnRows.forEach((row, index) => {
    const y = top + index * rowH;
    const isCloudflare = row.cdn === 'Cloudflare';
    if (isCloudflare) {
      parts.push(
        `<rect x="${labelX}" y="${y}" width="${width - 6}" height="${rowH - 4}" rx="4" fill="var(--accent-soft)" aria-hidden="true"></rect>`,
        `<rect x="${labelX}" y="${y}" width="3" height="${rowH - 4}" rx="1.5" fill="var(--accent)" aria-hidden="true"></rect>`,
      );
    }
    parts.push(
      `<text class="chart-text" x="${labelX + 10}" y="${y + 16}" font-weight="${isCloudflare ? '750' : '550'}">${esc(row.cdn)}</text>`,
      `<text class="chart-text-muted" x="${labelX + 10}" y="${y + 31}">n=${esc(row.total)}</text>`,
    );
    const pct2 = Number.parseFloat(row.v2_200_pct);
    const pct3 = Number.parseFloat(row.v3_200_pct);
    const w2 = pct2 === 0 ? 2 : Math.max(2, (pct2 / 100) * plotW);
    const w3 = pct3 === 0 ? 2 : Math.max(2, (pct3 / 100) * plotW);
    parts.push(
      `<rect class="chart-bar-muted" x="${plotX}" y="${y + 6}" width="${w2.toFixed(1)}" height="11" rx="2"><title>${esc(row.cdn)} v2 HTTP 200: ${row.v2_200_pct}%</title></rect>`,
      `<rect class="chart-bar-primary" x="${plotX}" y="${y + 20}" width="${w3.toFixed(1)}" height="11" rx="2"><title>${esc(row.cdn)} v3 HTTP 200: ${row.v3_200_pct}%</title></rect>`,
      `<text class="chart-text" x="${valueX}" y="${y + 16}">${esc(row.v2_200_pct)}% → ${esc(row.v3_200_pct)}%</text>`,
    );
    const delta = Number.parseFloat(row.delta_200_pct_pts);
    const rawDelta = row.delta_200_pct_pts.replace('-', '−');
    const deltaText = `${delta > 0 ? '+' : ''}${rawDelta} pts`;
    const deltaClass =
      delta < 0 ? 'chart-delta-neg' : delta > 0 ? 'chart-delta-pos' : 'chart-text-muted';
    parts.push(
      `<text class="chart-delta ${deltaClass}" x="${valueX}" y="${y + 31}">${esc(deltaText)}</text>`,
    );
  });
  return figureBlock({
    id: 'chart-cdn',
    title: 'CDN-by-CDN survival A/B (v2 → v3)',
    desc: 'Paired horizontal bar chart comparing v2 and v3 HTTP 200 survival percentages for ten edge or CDN groups. Cloudflare declined from 67.06 percent to 65.88 percent.',
    width,
    height,
    content: parts.join('\n      '),
    legend: [
      ['swatch-muted', 'v2 HTTP 200 %'],
      ['swatch-primary', 'v3 HTTP 200 %'],
    ],
    note: 'Sites grouped by edge or CDN family; percentage returning HTTP 200 in v2 vs v3. Cloudflare moved from 57/85 (67.06%) to 56/85 (65.88%) — net −1 site (−1.18 pts). Hairline 2 px baseline ticks mark 0.0% entries. Unprobed/Error (16) counts hosts with 0% HTTP 200 in both passes and no edge/CDN bucket; the v3 probe summary counts 17 unreachable hosts (200 − 183) because DNS/TLS/timeout/SSRF failures also included a host classified outside Unprobed/Error (see the 1 v2-200 → v3-timeout regression).',
  });
}

function buildBotsChart() {
  const rowH = 38;
  const groupTagH = 22;
  const top = 36;
  const width = 780;
  const labelX = 0;
  const plotX = 178;
  const plotW = 394;
  const valueX = 588;

  const groupStart = new Map([
    [0, 'Search & Ad'],
    [3, 'AI Search'],
    [6, 'AI Training'],
  ]);

  let cursorY = top;
  const positioned = botRows.map((row, index) => {
    const tag = groupStart.get(index) ?? null;
    let dividerY = null;
    let tagY = null;
    if (tag !== null) {
      if (index > 0) {
        dividerY = cursorY + 4;
        cursorY += 12;
      }
      tagY = cursorY + 13;
      cursorY += groupTagH;
    }
    const y = cursorY;
    cursorY += rowH;
    return { row, y, dividerY, tag, tagY };
  });

  const axisY = cursorY + 4;
  const height = axisY + 34;
  const parts = [];
  for (const tick of [0, 25, 50, 75, 100]) {
    const x = plotX + (tick / 100) * plotW;
    parts.push(
      `<line class="chart-grid" aria-hidden="true" x1="${x.toFixed(1)}" y1="${top - 6}" x2="${x.toFixed(1)}" y2="${axisY}"></line>`,
      `<text class="chart-text-muted" x="${x.toFixed(1)}" y="${axisY + 19}" text-anchor="middle">${tick}%</text>`,
    );
  }

  for (const item of positioned) {
    if (item.dividerY !== null) {
      parts.push(
        `<line class="chart-divider" aria-hidden="true" x1="${labelX}" y1="${item.dividerY}" x2="${width - 10}" y2="${item.dividerY}"></line>`,
      );
    }
    if (item.tag !== null && item.tagY !== null) {
      parts.push(
        `<text class="chart-group-tag" x="${labelX}" y="${item.tagY}">${esc(item.tag)}</text>`,
      );
    }
    const { row, y } = item;
    const overall = Number.parseFloat(row.overall_disallowed_pct);
    const publisher = Number.parseFloat(row.publisher_disallowed_pct);
    const overallW = overall === 0 ? 2 : Math.max(2, (overall / 100) * plotW);
    const publisherW = publisher === 0 ? 2 : Math.max(2, (publisher / 100) * plotW);
    parts.push(
      `<text class="chart-text" x="${labelX}" y="${y + 22}">${esc(row.bot)}</text>`,
      `<rect class="chart-bar-muted" x="${plotX}" y="${y + 6}" width="${overallW.toFixed(1)}" height="11" rx="2"><title>${esc(row.bot)} overall disallow rate: ${row.overall_disallowed_pct}% (${row.overall_disallowed}/${row.overall_parsed})</title></rect>`,
      `<rect class="chart-bar-primary" x="${plotX}" y="${y + 20}" width="${publisherW.toFixed(1)}" height="11" rx="2"><title>${esc(row.bot)} publisher disallow rate: ${row.publisher_disallowed_pct}% (${row.publisher_disallowed}/${row.publisher_parsed})</title></rect>`,
      `<text class="chart-text" x="${valueX}" y="${y + 22}">${esc(row.overall_disallowed_pct)}% / ${esc(row.publisher_disallowed_pct)}%</text>`,
    );
  }
  return figureBlock({
    id: 'chart-bots',
    title: '10-bot robots.txt disallow rate: all parsed vs publishers',
    desc: 'Paired horizontal bar chart showing the percentage of parsed robots.txt files that disallow each of ten search, ad, AI-search and AI-training bots, grouped into Search and Ad, AI Search, and AI Training cohorts.',
    width,
    height,
    content: parts.join('\n      '),
    legend: [
      ['swatch-muted', 'All parsed (n=158)'],
      ['swatch-primary', 'Publishers (n=46)'],
    ],
    note: 'Share of parsed robots.txt files that disallow the bot (overall% / publisher%). Hairline 2 px baseline ticks indicate 0.0% disallow rates. Parsed states: 158 (155 parsed 200s, 1 empty 200, 2 404 allow-all); 42/200 were UNKNOWN.',
  });
}

function buildLlmsChart() {
  const width = 760;
  const height = 358;
  const left = 48;
  const right = 14;
  const top = 56;
  const bottom = 84;
  const plotW = width - left - right;
  const plotH = height - top - bottom;
  const groupW = plotW / llmsRows.length;
  const barW = 48;
  const parts = [];
  for (const tick of [0, 25, 50, 75, 100]) {
    const y = top + plotH - (tick / 100) * plotH;
    parts.push(
      `<line class="chart-grid" aria-hidden="true" x1="${left}" y1="${y.toFixed(1)}" x2="${left + plotW}" y2="${y.toFixed(1)}"></line>`,
      `<text class="chart-text-muted" x="${left - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end">${tick}%</text>`,
    );
  }
  parts.push(
    `<rect x="${width - 252}" y="8" width="238" height="32" rx="6" fill="var(--warn-soft)" stroke="var(--warn)" stroke-width="1.2"></rect>`,
    `<text class="chart-badge-warn" x="${width - 133}" y="29" text-anchor="middle">HTTP 402 = 0/200 (0.0%)</text>`,
  );
  llmsRows.forEach((row, index) => {
    const groupX = left + index * groupW;
    const value = Number.parseFloat(row.llms_valid_pct);
    const h = (value / 100) * plotH;
    const x = groupX + (groupW - barW) / 2;
    const y = top + plotH - h;
    const centerX = (groupX + groupW / 2).toFixed(1);
    parts.push(
      `<rect class="${row.segment === 'Overall' ? 'chart-bar-warn' : 'chart-bar-primary'}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW}" height="${h.toFixed(1)}" rx="2"><title>${esc(row.segment)} /llms.txt valid Markdown: ${row.llms_valid_markdown}/${row.n} (${row.llms_valid_pct}%)</title></rect>`,
      `<text class="chart-text" x="${(x + barW / 2).toFixed(1)}" y="${(y - 6).toFixed(1)}" text-anchor="middle" font-weight="650">${value.toFixed(1)}%</text>`,
      `<text class="chart-text" x="${centerX}" y="${height - bottom + 24}" text-anchor="middle">${esc(row.segment)}</text>`,
      `<text class="chart-text-muted" x="${centerX}" y="${height - bottom + 41}" text-anchor="middle">${esc(row.llms_valid_markdown)}/${esc(row.n)}</text>`,
    );
  });
  return figureBlock({
    id: 'chart-llms',
    title: '/llms.txt valid Markdown adoption by segment',
    desc: 'Vertical bar chart of valid Markdown responses at /llms.txt by cohort: Publishers 7/50 (14.0%), SaaS 35/50 (70.0%), E-commerce 14/50 (28.0%), Long-Tail 8/50 (16.0%), Overall 64/200 (32.0%). HTTP 402 was 0/200.',
    width,
    height,
    content: parts.join('\n      '),
    legend: [
      ['swatch-primary', 'Segment valid Markdown %'],
      ['swatch-warn', 'Overall (64/200 = 32.0%)'],
    ],
    note: 'Share of each 50-site cohort serving valid Markdown at /llms.txt (HTTP 200, non-HTML body with a Markdown heading or list). HTTP 402 and crawler-pricing headers appeared on 0/200 homepages.',
  });
}

function buildTimingChart() {
  const timing = Object.fromEntries(timingRows.map((row) => [row.metric, row]));
  const total = timing.v3_total_ttfb_ms;
  const server = timing.v3_server_ttfb_after_tls_ms;
  const handshake = timing.v3_handshake_dns_tcp_tls_ms;
  const share = timing.v3_handshake_share_pct;
  const width = 780;
  const plotX = 154;
  const plotW = 416;
  const valueX = 590;
  const parts = [];
  const shareY = 30;
  const shareH = 24;
  const hsShare = Number.parseFloat(share.p50);
  const srvShare = 100 - hsShare;
  const hsW = (hsShare / 100) * plotW;
  const srvW = plotW - hsW;
  parts.push(
    `<text class="chart-text" x="0" y="20" font-weight="650">p50 share of total TTFB</text>`,
    `<rect class="chart-bar-warn" x="${plotX}" y="${shareY}" width="${hsW.toFixed(1)}" height="${shareH}" rx="2"><title>Handshake share of total TTFB p50: ${hsShare}%</title></rect>`,
    `<rect class="chart-bar-primary" x="${(plotX + hsW).toFixed(1)}" y="${shareY}" width="${srvW.toFixed(1)}" height="${shareH}" rx="2"><title>Server after TLS share of total TTFB p50: ${srvShare.toFixed(1)}%</title></rect>`,
    `<text class="chart-text-muted" x="${plotX}" y="${shareY + shareH + 17}">Handshake p50 ${esc(handshake.p50)} ms (${esc(share.p50)}%)</text>`,
    `<text class="chart-text-muted" x="${plotX + plotW}" y="${shareY + shareH + 17}" text-anchor="end">Server after TLS p50 ${esc(server.p50)} ms (${srvShare.toFixed(1)}%)</text>`,
  );

  const quantTop = 114;
  const rowH = 54;
  const maxMs = 1400;
  const metrics = [
    {
      row: total,
      label: 'Total TTFB',
      barClass: 'chart-bar-total',
      colorVar: 'var(--ink-soft)',
    },
    {
      row: server,
      label: 'Server after TLS',
      barClass: 'chart-bar-primary',
      colorVar: 'var(--chart-primary)',
    },
    {
      row: handshake,
      label: 'DNS+TCP+TLS',
      barClass: 'chart-bar-warn',
      colorVar: 'var(--chart-warn)',
    },
  ];

  const axisY = quantTop + metrics.length * rowH + 6;
  parts.push(
    `<text class="chart-text" x="0" y="${quantTop - 12}" font-weight="650">Quantiles (n=138)</text>`,
    `<text class="chart-text-muted" x="${valueX}" y="${quantTop - 12}">p50 / p75 / p90</text>`,
  );
  for (const tick of [0, 350, 700, 1050, 1400]) {
    const x = plotX + (tick / maxMs) * plotW;
    parts.push(
      `<line class="chart-grid" aria-hidden="true" x1="${x.toFixed(1)}" y1="${quantTop - 4}" x2="${x.toFixed(1)}" y2="${axisY}"></line>`,
    );
  }

  const fmtRound = (val) => String(Math.round(Number.parseFloat(val)));

  metrics.forEach((metric, index) => {
    const rowY = quantTop + index * rowH;
    const centerY = rowY + 22;
    const p50 = Number.parseFloat(metric.row.p50);
    const p75 = Number.parseFloat(metric.row.p75);
    const p90 = Number.parseFloat(metric.row.p90);
    const x50 = plotX + (Math.min(p50, maxMs) / maxMs) * plotW;
    const x75 = plotX + (Math.min(p75, maxMs) / maxMs) * plotW;
    const x90 = plotX + (Math.min(p90, maxMs) / maxMs) * plotW;
    const dSize = 6;
    const diamondPoints = `${x75.toFixed(1)},${(centerY - dSize).toFixed(1)} ${(x75 + dSize).toFixed(1)},${centerY.toFixed(1)} ${x75.toFixed(1)},${(centerY + dSize).toFixed(1)} ${(x75 - dSize).toFixed(1)},${centerY.toFixed(1)}`;
    const readout = `${fmtRound(metric.row.p50)} / ${fmtRound(metric.row.p75)} / ${fmtRound(metric.row.p90)} ms`;

    parts.push(
      `<text class="chart-text" x="0" y="${centerY + 4}">${esc(metric.label)}</text>`,
      `<line class="chart-whisker" x1="${x50.toFixed(1)}" y1="${centerY}" x2="${x90.toFixed(1)}" y2="${centerY}" aria-hidden="true"></line>`,
      `<rect class="${metric.barClass}" x="${plotX}" y="${centerY - 6}" width="${(x50 - plotX).toFixed(1)}" height="12" rx="2"><title>${esc(metric.label)} p50: ${metric.row.p50} ms</title></rect>`,
      `<polygon points="${diamondPoints}" fill="${metric.colorVar}" stroke="var(--surface)" stroke-width="1.5"><title>${esc(metric.label)} p75: ${metric.row.p75} ms</title></polygon>`,
      `<circle cx="${x90.toFixed(1)}" cy="${centerY}" r="5" fill="var(--surface)" stroke="${metric.colorVar}" stroke-width="2.5"><title>${esc(metric.label)} p90: ${metric.row.p90} ms</title></circle>`,
      `<text class="chart-text mono" x="${valueX}" y="${centerY + 4}">${esc(readout)}</text>`,
    );
  });

  parts.push(
    `<line class="chart-axis" aria-hidden="true" x1="${plotX}" y1="${axisY}" x2="${plotX + plotW}" y2="${axisY}"></line>`,
  );
  for (const tick of [0, 350, 700, 1050, 1400]) {
    const x = plotX + (tick / maxMs) * plotW;
    parts.push(
      `<text class="chart-text-muted" x="${x.toFixed(1)}" y="${axisY + 19}" text-anchor="middle">${tick} ms</text>`,
    );
  }
  const height = axisY + 34;
  return figureBlock({
    id: 'chart-timing',
    title: 'TTFB timing breakdown: handshake share and quantiles',
    desc: 'Stacked bar showing handshake at 38.4 percent of median total TTFB and server after TLS at 61.6 percent, plus solid-opacity bullet quantile plots (0 to p50 bar, p50 to p90 whisker, p75 diamond, p90 ring) for Total TTFB (587 / 861 / 1347 ms), Server after TLS (393 / 573 / 1007 ms), and DNS+TCP+TLS (177 / 249 / 416 ms).',
    width,
    height,
    content: parts.join('\n      '),
    legend: [
      ['swatch-total', 'Total TTFB'],
      ['swatch-primary', 'Server after TLS'],
      ['swatch-warn', 'DNS+TCP+TLS handshake'],
      ['swatch-diamond', 'p75 marker'],
      ['swatch-ring', 'p90 marker'],
    ],
    note: 'n=138 v3-200 responses. Every bar and marker renders at 100% solid opacity (>= 3.5:1 contrast in light and dark modes). Exact CSV quantiles: Total TTFB 587.0 / 861.0 / 1347.1 ms; Server after TLS 393.0 / 572.5 / 1007.2 ms; DNS+TCP+TLS 177.0 / 249.0 / 415.8 ms (maxima: 9,785 / 9,432 / 1,274 ms).',
  });
}

function buildDefectTable() {
  const rows = defectRows
    .map(
      (row) =>
        `<tr><td><code>${esc(row.tier)}</code></td><td>${esc(row.label)}</td><td class="num">${esc(row.sites)}</td><td class="num">${esc(row.pct_of_observed_133)}%</td><td class="num">${esc(row.pct_of_200)}%</td></tr>`,
    )
    .join('\n          ');
  return `<div class="table-wrap">
        <table>
          <caption class="table-caption" style="caption-side: top; text-align: left; padding: 0.6rem 0.75rem 0;">Defect prevalence across the 133 v2-observed HTTP 200 sites (overlapping descriptive tiers).</caption>
          <thead>
            <tr><th scope="col">Tier</th><th scope="col">Label</th><th scope="col" class="num">Sites</th><th scope="col" class="num">% of 133</th><th scope="col" class="num">% of 200</th></tr>
          </thead>
          <tbody>
          ${rows}
          </tbody>
        </table>
      </div>`;
}

function pipelineSvg() {
  const boxes = [
    { title: 'Target', sub: 'URL, JSON, or ./dist dir' },
    { title: 'SSRF Guard', sub: 'validate · resolve · pin · ≤10 req' },
    { title: 'Checker v3', sub: '20 checks · 10 bots · /llms.txt' },
    { title: 'Truthful Verdicts', sub: 'PASS · WARN · FAIL · UNKNOWN · N/A' },
    { title: 'Outputs', sub: 'CLI · diff · HTML · SARIF · MCP' },
  ];
  const boxW = 200;
  const boxH = 88;
  const y = 44;
  const gap = 25;
  const parts = [];
  boxes.forEach((box, index) => {
    const x = 10 + index * (boxW + gap);
    const fill = index === 1 ? 'var(--accent-soft)' : 'var(--surface)';
    const stroke = index === 1 ? 'var(--accent)' : 'var(--rule-strong)';
    parts.push(
      `<rect x="${x}" y="${y}" width="${boxW}" height="${boxH}" rx="10" fill="${fill}" stroke="${stroke}" stroke-width="1.3"></rect>`,
      `<text x="${x + 14}" y="${y + 22}" font-family="ui-monospace, Consolas, monospace" font-size="11.5" fill="var(--muted)">0${index + 1}</text>`,
      `<text x="${x + boxW / 2}" y="${y + 47}" text-anchor="middle" font-size="14" font-weight="750" fill="var(--ink)">${esc(box.title)}</text>`,
      `<text x="${x + boxW / 2}" y="${y + 69}" text-anchor="middle" font-size="11" fill="var(--muted)">${esc(box.sub)}</text>`,
    );
    if (index < boxes.length - 1) {
      const arrowX = x + boxW + 3;
      const arrowEnd = arrowX + gap - 6;
      parts.push(
        `<line aria-hidden="true" x1="${arrowX}" y1="${y + boxH / 2}" x2="${arrowEnd - 6}" y2="${y + boxH / 2}" stroke="var(--rule-strong)" stroke-width="1.6"></line>`,
        `<polygon aria-hidden="true" points="${arrowEnd - 7},${y + boxH / 2 - 5} ${arrowEnd},${y + boxH / 2} ${arrowEnd - 7},${y + boxH / 2 + 5}" fill="var(--rule-strong)"></polygon>`,
      );
    }
  });
  return figureBlock({
    id: 'pipeline-svg',
    title: 'CrawlVet execution pipeline',
    desc: 'Five stages: Target, SSRF Guard with at most 10 requests, Checker v3, Truthful Verdicts, and Outputs for CLI, diff, portable HTML, SARIF, and MCP.',
    width: 1120,
    height: 176,
    wide: true,
    content: parts.join('\n      '),
    note: 'The same checker and diff packages power the CLI, node24 GitHub Action, and 6-tool read-only MCP server. The browser workbench runs 100% locally with zero network requests.',
  });
}

const HOME_DIRECT_ANSWER =
  "CrawlVet is git diff for your website's search, ad, and AI visibility. Before and after any deploy, plugin update, or CDN edit, it runs 20 read-only checks (at most 10 HTTP requests, or offline on ./dist) to catch accidental noindex, wiped ads.txt, blocked bots, and WAF coverage loss. MIT, zero accounts.";

const COMPARE_DIRECT_ANSWER =
  'Inspect one CrawlVet JSON snapshot or diff two before-and-after reports locally in your browser with zero uploads, accounts, or storage. View four inline SVG comparison graphs, auto-sort multi-file drops, compare staging against production hosts, filter regressions versus honest WAF coverage loss, and export zero-JS HTML, Diff JSON, PR Markdown, or a plain-English client email.';

const ROBOTS_DIRECT_ANSWER =
  'The CrawlVet robots.txt 10-bot debugger simulates Googlebot, AdsBot-Google, Mediapartners-Google, OAI-SearchBot, ChatGPT-User, PerplexityBot, Google-Extended, GPTBot, ClaudeBot, and CCBot offline in your browser using the exact @crawlvet/checker engine. Click any bot-by-path cell to inspect the winning directive, line number, matched User-agent group, special-bot wildcard-ignore rules, four presets, and one-click crawlvet.config.json expect.robots export.';

const ADS_DIRECT_ANSWER =
  'The CrawlVet ads.txt validator lints IAB Tech Lab ads.txt 1.1 syntax and structural hygiene locally in your browser with zero uploads or network fetches. It verifies DIRECT and RESELLER seller records, 16-digit Google pub- IDs, directives, placeholders, and duplicate or conflicting lines, strips UTF-8 BOM headers, jumps to flagged lines, and exports requiredLines config JSON.';

const CONFIG_BUILDER_DIRECT_ANSWER =
  'The CrawlVet Config and CI Builder generates schema-validated crawlvet.config.json v1 policies, minimal-permission GitHub Actions workflows on shivammodiin/crawlvet@v1, and ready-to-run npx crawlvet@1.0.0 CLI commands offline in your browser with zero uploads. Powered by @crawlvet/core validateConfig, it enforces canonical hosts, indexable paths, 10-bot robots rules, ads.txt seller lines, reasoned ignores, and exit thresholds automatically.';

const PLAYBOOKS_DIRECT_ANSWER =
  'CrawlVet ships 20 rollback-ready remediation playbooks mapped 1:1 to every v3 check (CV001 through CV020) across Crawl and Indexing, Monetization and Ad Stack, Security and Transport, and Performance and Metadata. Generated directly from @crawlvet/playbooks, each entry lists why it matters, Generic, WordPress, and Cloudflare fix steps, the expected re-check signal, verification window, and rollback step.';

const STUDY_DIRECT_ANSWER =
  'On December 26, 2026, CrawlVet ran an aggregate-only static-HTTP crawl across 200 Tranco ZZ79G websites (four 50-site cohorts, zero domains named, max 10 GETs per site). Valid Markdown /llms.txt reached 70.0% in SaaS versus 14.0% in publishers (32.0% overall), WAF-class blocks hit 46.0% of e-commerce, HTTP 402 was 0/200, and DNS+TCP+TLS averaged 38.4% median TTFB share.';

const PERSONAS = [
  {
    id: 'frontend-ci',
    label: '1. Next.js / Astro PRs',
    title: 'Block accidental noindex & canonical leaks before merge',
    command:
      'npx crawlvet@1.0.0 check ./dist --base-url https://example.com --fail-on fail --format html --out report.html',
    ctaLabel: 'Generate CI YAML in Config Builder →',
    ctaHref: '/config-builder/',
    scenarioAnchor: '1-nextjs-or-astro-pr-gate',
    outcome: [
      'Audit static build folders (./dist) completely offline (0 network requests) or diff live Vercel/Netlify/GitLab preview URLs.',
      'GitHub Action shivammodiin/crawlvet@v1 runs natively on node24 with minimal contents: read permissions, optional sticky PR comments, and SARIF 2.1.0.',
      'Deterministic CI exit codes: 0 clean, 1 runtime error, 2 invalid usage/config, 3 regression or failure threshold triggered.',
    ],
  },
  {
    id: 'wordpress-agencies',
    label: '2. WordPress & Client Email',
    title: 'Verify plugin/theme updates and send plain-English client proof',
    command:
      'npx crawlvet@1.0.0 diff before.json https://example.com --profile publisher --title "WP Update" --notes "After plugin patch" --fail-on regression --format html --out diff.html',
    ctaLabel: 'Try WordPress Update Demo in /compare/ →',
    ctaHref: '/compare/#example=wordpress-plugin-update',
    scenarioAnchor: '2-wordpress-plugin-or-theme-update-client-email-receipt',
    outcome: [
      'Snapshot before updates, run 1-command diff afterward, and catch wiped /ads.txt, broken permalinks, or shifted canonicals immediately.',
      'Drop the JSON files into offline /compare/ to click "Copy Plain-English Client Email" or download a zero-JS HTML report with 4 visual charts.',
      'Every warning links to WordPress, Cloudflare, and generic rollback playbooks with T+3 to T+14 verification steps.',
    ],
  },
  {
    id: 'publishers-adops',
    label: '3. Publisher Ad Revenue',
    title: 'Protect ads.txt seller lines & AdsBot-Google from silent deploy wipes',
    command: 'npx crawlvet@1.0.0 ads ./public/ads.txt --fail-on issue',
    ctaLabel: 'Open Offline ads.txt Validator →',
    ctaHref: '/ads-txt-checker/',
    scenarioAnchor: '3-publisher-ad-revenue-protection',
    outcome: [
      'Lint IAB ads.txt 1.1 syntax in CI or lint-staged pre-commit hooks (--fail-on issue exits 3 on syntax errors, placeholders, or duplicates).',
      'Enforce mandatory Google/partner lines with expect.adsTxt.requiredLines and verify AdsBot-Google / Mediapartners-Google wildcard-ignore rules.',
      'Catches invisible CDN X-Robots-Tag vs HTML <meta> conflicts and robots.txt + noindex crawling traps.',
    ],
  },
  {
    id: 'ai-docs',
    label: '4. AI Search vs AI Training',
    title: 'Control AI training scrapers without blocking Googlebot or AI search',
    command:
      'npx crawlvet@1.0.0 robots ./public/robots.txt --paths /,/blog,/docs,/api --explain --fail-on issue',
    ctaLabel: 'Open 10-Bot robots.txt Debugger →',
    ctaHref: '/robots-txt-checker/',
    scenarioAnchor: '4-ai-search-vs-ai-training-robotstxt-and-llmstxt',
    outcome: [
      '--explain prints the exact winning Allow/Disallow line number, matched User-agent group, and wildcard-override warnings across 10 bots.',
      'Separates Search (Googlebot, OAI-SearchBot, PerplexityBot), Ads (AdsBot-Google, Mediapartners-Google), and AI Training (GPTBot, ClaudeBot, CCBot, Google-Extended).',
      'Classifies /llms.txt as an optional non-scored Markdown check (Google Search ignores llms.txt for ranking).',
    ],
  },
  {
    id: 'tech-seo',
    label: '5. WAF & Staging Cutover',
    title: 'Compare staging vs production and never mistake WAF blocks for fixes',
    command:
      'npx crawlvet@1.0.0 diff https://staging.example.com https://example.com --allow-target-mapping --fail-on regression --format html --out diff.html',
    ctaLabel: 'Open WAF Coverage-Lost Demo →',
    ctaHref: '/compare/#example=coverage-lost',
    scenarioAnchor: '5-cloudflare-or-akamai-waf-unknown-honesty-and-staging-cutover',
    outcome: [
      'When Cloudflare or Akamai returns HTTP 403/429, CrawlVet reports UNKNOWN (reason: waf) and COVERAGE_LOST — never a fake PASS or false recovery.',
      'Prior FAIL checks that lose coverage stay flagged PRIOR FAILURE UNRESOLVED so broken sitemaps or ads.txt never disappear behind a WAF rule.',
      'In /compare/, cross-host diffs offer a 1-click "Compare different hosts anyway (prod vs staging)" toggle.',
    ],
  },
  {
    id: 'mcp-agents',
    label: '6. Agency Rollup & MCP Agents',
    title: 'Generate multi-site portfolio HTML dashboards and connect coding agents',
    command:
      'npx crawlvet@1.0.0 batch --reports ./client-reports --format html --title "Monthly Portfolio" --fail-on fail --out portfolio.html',
    ctaLabel: 'Browse 20 Rollback-Ready Playbooks →',
    ctaHref: '/playbooks/',
    scenarioAnchor: '6-autonomous-ai-coding-agents-and-multi-site-agency-portfolio-rollup',
    outcome: [
      'Turn a folder of client JSON reports into ONE zero-JS agency HTML portfolio dashboard with inline SVG coverage bars sorted attention-first — at ₹0/month.',
      'Connect crawlvet-mcp@1.0.0 to Claude Code, Cursor, Codex, or OpenCode for 6 strictly read-only tools (check_url, diff_reports, diff_urls, check_robots_ai, check_ads_txt, get_fix_playbook).',
      'SSRF connect-time IP pinning is permanently locked ON in MCP; allowLocal is rejected with JSON-RPC -32602.',
    ],
  },
];

const DISASTER_SIMS = [
  {
    id: 'sim-noindex',
    tabLabel: '1. Next.js noindex leak',
    badgeClass: 'pill-danger',
    exitLabel: 'Exit 3 · CI Blocked',
    counts: '6 REGRESSION · 3 COVERAGE_LOST · 2 IMPROVEMENT',
    barSegments: [
      { cls: 'sim-seg-pass', pct: 45, label: '9 PASS' },
      { cls: 'sim-seg-warn', pct: 20, label: '4 WARN' },
      { cls: 'sim-seg-fail', pct: 10, label: '2 FAIL' },
      { cls: 'sim-seg-unk', pct: 25, label: '5 UNK' },
    ],
    items: [
      '#6 sample-indexability: PASS → WARN (/pricing noindex: false → true)',
      '#7 / #15 canonical: PASS → WARN (/blog/launch-guide → staging.example.test)',
      '#3 robots-access: PASS → WARN (Googlebot: allow → block at L5 Disallow: /)',
    ],
    fix: 'Remove the staging noindex tag on /pricing, restore the production canonical host, and drop Disallow: / for Googlebot (Playbooks #3, #6, #7).',
    href: '/compare/#example=accidental-noindex',
  },
  {
    id: 'sim-wordpress',
    tabLabel: '2. WordPress ads.txt wipe',
    badgeClass: 'pill-danger',
    exitLabel: 'Exit 3 · Rollback Needed',
    counts: '5 REGRESSION · 2 COVERAGE_LOST · 13 UNCHANGED',
    barSegments: [
      { cls: 'sim-seg-pass', pct: 55, label: '11 PASS' },
      { cls: 'sim-seg-warn', pct: 15, label: '3 WARN' },
      { cls: 'sim-seg-fail', pct: 10, label: '2 FAIL' },
      { cls: 'sim-seg-unk', pct: 20, label: '4 UNK' },
    ],
    items: [
      '#8 ads-txt-reachable: PASS → FAIL (/ads.txt returned HTTP 404 HTML)',
      '#16 ads-txt-hygiene: PASS → FAIL (0 usable seller records parsed)',
      '#14 redirect-chain: PASS → WARN (0 → 3 redirect hops after cache flush)',
    ],
    fix: 'Restore /ads.txt in your ads plugin or webroot, flush WordPress permalinks and CDN cache, and revert the SEO plugin canonical host (Playbooks #8, #14, #16).',
    href: '/compare/#example=wordpress-plugin-update',
  },
  {
    id: 'sim-waf',
    tabLabel: '3. Cloudflare WAF (UNKNOWN != PASS)',
    badgeClass: 'pill-warn',
    exitLabel: 'Exit 3 · Coverage Lost',
    counts: '0 REGRESSION · 14 COVERAGE_LOST · 1 PRIOR FAIL UNRESOLVED',
    barSegments: [
      { cls: 'sim-seg-pass', pct: 15, label: '3 PASS' },
      { cls: 'sim-seg-unk', pct: 85, label: '17 UNKNOWN (WAF / JS)' },
    ],
    items: [
      'Observation coverage dropped from 17/20 → 3/20 (HTTP 403 WAF challenge)',
      '13 prior PASS checks moved to UNKNOWN (waf) — never faked as green',
      '#17 sitemap-health: FAIL → UNKNOWN (PRIOR FAILURE UNRESOLVED — never a recovery)',
    ],
    fix: 'Never treat missing alerts behind a 403 as a fix. Keep /sitemap-posts.xml open until re-observed at HTTP 200, or audit ./dist offline (Playbook #17).',
    href: '/compare/#example=coverage-lost',
  },
];

const COMPARE_FAQ = [
  {
    q: 'Can I inspect a single CrawlVet report.json without uploading two files?',
    a: 'Yes. Drop one CheckReport v3 JSON file into either slot to view the full single-report KPI summary, all four inline SVG visual charts, the filterable Check Explorer, and all four client-side exports (Portable HTML, Report JSON, PR/Slack Markdown, and Plain-English Client Email). Drop a second JSON file whenever you want to diff Before vs After.',
  },
  {
    q: 'How do I compare production against a staging or preview domain in /compare/?',
    a: 'Drop both JSON files (or drop two files together to auto-sort older → Before and newer → After). When the two reports have different domains, CrawlVet shows a friendly cross-host notice with a 1-click "Compare different hosts anyway (e.g. prod vs staging)" toggle that runs compareReports with allowTargetMapping enabled.',
  },
  {
    q: 'Why does COVERAGE_LOST never clear a prior FAIL check in the diff?',
    a: 'If a check was FAIL before your deploy and returns HTTP 403, 429, or a timeout afterward, the underlying issue was not verified fixed — observation coverage was lost. CrawlVet marks it COVERAGE_LOST with PRIOR FAILURE UNRESOLVED so broken sitemaps or ads.txt files never vanish behind a WAF rule.',
  },
];

const HOME_FAQ = [
  {
    q: 'How do I catch accidental noindex or canonical regressions in Next.js or Astro GitHub Actions PRs?',
    a: 'Run shivammodiin/crawlvet@v1 against a loopback preview server (allow-local: "true") or audit a static build directory offline with target: ./dist and base-url: https://example.com (0 network requests). You can also diff two snapshots or live URLs with crawlvet diff --fail-on regression so accidental noindex directives, off-origin canonicals, blocked search bots, and coverage loss exit with code 3.',
  },
  {
    q: 'How does CrawlVet compare to paid SaaS SEO monitors like Little Warden, ContentKing, or Stillindexed?',
    a: 'Paid SaaS monitors excel at 24/7 hosted polling, team alerting, and historical cloud dashboards. CrawlVet is MIT-licensed and free forever with zero accounts or database, purpose-built for CI/CD pull requests, local static builds (./dist), portable zero-JS HTML artifacts, SARIF 2.1.0 Code Scanning, and local stdio MCP coding agents.',
  },
  {
    q: 'Can CrawlVet audit a static build directory like ./dist or ./out before deploying?',
    a: 'Yes. Run npx crawlvet@1.0.0 check ./dist --base-url https://example.com to audit local HTML files, robots.txt, sitemap.xml, and ads.txt offline (observationMode: "local-files", requestsUsed: 0). Network-only checks such as HSTS and server TTFB honestly report NOT_APPLICABLE.',
  },
  {
    q: 'Can crawlvet diff compare two live URLs directly without saving JSON files first?',
    a: 'Yes. crawlvet diff accepts two JSON snapshots, two live URLs, mixed JSON + URL, or two build directories. Pass --allow-target-mapping when comparing staging against production, and optionally persist snapshots with --save-before and --save-after.',
  },
  {
    q: 'How do I debug which exact robots.txt line allows or blocks Googlebot, AdsBot-Google, OAI-SearchBot, GPTBot, and ClaudeBot?',
    a: 'Run npx crawlvet@1.0.0 robots ./public/robots.txt --paths /,/docs,/api --explain or use the offline /robots-txt-checker/ tool. Both share the exact same analyzer, showing the winning Allow/Disallow line number, matched User-agent group, wildcard-override warnings, and AdsBot-Google/Mediapartners-Google special-case wildcard ignore behavior.',
  },
  {
    q: 'Why does CrawlVet return UNKNOWN instead of FAIL when Cloudflare or Akamai challenges a request?',
    a: 'HTTP 202, 403, 429, or 503 challenge pages hide the origin response from a polite non-JS HTTP client. Reporting UNKNOWN with unknownReason: "waf" prevents false PASS verdicts or false origin alarms; in diffs, observed → UNKNOWN reports COVERAGE_LOST instead of a recovery.',
  },
  {
    q: 'How do I verify a WordPress plugin or theme update and hand a clean report to a client?',
    a: 'Capture a baseline with npx crawlvet@1.0.0 check https://example.com --profile publisher --format json --out before.json, apply updates, then run crawlvet diff before.json https://example.com --profile publisher --title "Client Update" --notes "After plugin patch" --format html --out diff.html. The zero-JS HTML file opens offline with zero external requests.',
  },
  {
    q: 'Can CrawlVet test http://127.0.0.1:3000 in CI without weakening SSRF protection?',
    a: 'Yes on the CLI only: pass --allow-local (or allow-local: "true" in the GitHub Action) to permit loopback hosts (localhost, 127.0.0.1, [::1]) while RFC1918 private, link-local, cloud metadata (169.254.169.254), and reserved ranges stay blocked. crawlvet.config.json cannot enable allowLocal, and crawlvet-mcp rejects allowLocal permanently with JSON-RPC -32602.',
  },
  {
    q: 'How do I connect CrawlVet to Claude Code, Cursor, Codex CLI, or OpenCode via MCP?',
    a: 'Register the local stdio server crawlvet-mcp@1.0.0 (registry name io.github.shivammodiin/crawlvet) with command "npx" and args ["-y", "crawlvet-mcp@1.0.0"]. It exposes 6 read-only tools — check_url (with ephemeral snapshotId), diff_reports, diff_urls, check_robots_ai (with explain: true), check_ads_txt, and get_fix_playbook — all capped under 6,400 chars.',
  },
  {
    q: 'Does CrawlVet execute JavaScript or measure Core Web Vitals?',
    a: 'No. CrawlVet sends polite read-only HTTP GET requests without JavaScript execution, cookies, or a headless browser. Client-rendered ad scripts, analytics tags, and CMPs stay UNKNOWN with reason js, and check #18 measures post-TLS server TTFB rather than LCP, CLS, or INP. Pair CrawlVet with Lighthouse or Playwright for rendered DOM and Core Web Vitals.',
  },
  {
    q: 'Can non-CLI users inspect a single report.json or copy a plain-English client email offline?',
    a: 'Yes. Open /compare/ in any browser and drop 1 JSON report to inspect a single snapshot (or drop 2 JSON files to auto-sort and diff them). All four inline SVG visual charts render locally with zero uploads, and you can download zero-JS HTML, download Diff JSON, copy PR/Slack Markdown, or copy a Plain-English Client Email in one click.',
  },
  {
    q: 'Can I run CrawlVet outside GitHub Actions (GitLab CI, Vercel/Netlify previews, lint-staged, or multi-site agency portfolios)?',
    a: 'Yes. CrawlVet ships ready-to-copy recipes for GitLab CI (examples/gitlab-ci.yml), Vercel/Netlify deployment_status preview diffs (examples/vercel-netlify-preview-diff.yml), pre-commit robots.txt/ads.txt checks via lint-staged (--fail-on issue), Vitest/Node SDK tests (crawlvet/sdk), and multi-site agency rollups via crawlvet batch --reports ./reports --format html.',
  },
];

const STUDY_FAQ = [
  {
    q: 'Why did /llms.txt adoption reach 70.0% in SaaS/dev-docs but only 14.0% in publishers?',
    a: 'In the December 26, 2026 Tranco ZZ79G 200-site snapshot, developer-focused documentation sites frequently published plain Markdown at /llms.txt (35/50 = 70.0%), while curated publishers served it on 7/50 (14.0%) and linked to it from only 6/138 (4.35%) v3-200 homepages overall. Existence alone does not prove model consumption or ranking impact.',
  },
  {
    q: 'Did adding Accept and Accept-Language headers improve Cloudflare HTTP 200 survival?',
    a: 'No. Across the 85 Cloudflare-fronted sites in the study, clean HTTP 200 survival moved from 57/85 (67.06%) in v2 to 56/85 (65.88%) in v3 (net −1 site, −1.18 percentage points). Only 1/200 sites overall moved directly from a WAF status to HTTP 200 (an Akamai-fronted site).',
  },
  {
    q: 'Why are third-party domain names excluded from the CSV datasets?',
    a: 'CrawlVet publishes aggregate-only study counts by design so teams can cite real industry baselines without shaming individual site operators or conflating single-IP observations with operator intent.',
  },
];

const DOMAIN_FILTERS = [
  { label: 'All', value: 'all' },
  { label: 'Crawl & Indexing', value: 'Crawl & Indexing' },
  { label: 'Monetization & Ad Stack', value: 'Monetization & Ad Stack' },
  { label: 'Security & Transport', value: 'Security & Transport' },
  { label: 'Performance & Metadata', value: 'Performance & Metadata' },
];

function breadcrumbList(items) {
  return {
    '@type': 'BreadcrumbList',
    itemListElement: items.map(([name, path], index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name,
      item: canonical(path),
    })),
  };
}

function homeBody() {
  const disasterTabs = DISASTER_SIMS.map(
    (sim, index) =>
      `<button class="tab sim-tab" type="button" role="tab" id="tab-${sim.id}" aria-controls="panel-${sim.id}" aria-selected="${index === 0 ? 'true' : 'false'}" tabindex="${index === 0 ? '0' : '-1'}">${esc(sim.tabLabel)}</button>`,
  ).join('\n          ');

  const disasterPanels = DISASTER_SIMS.map(
    (
      sim,
      index,
    ) => `<div class="sim-panel" role="tabpanel" id="panel-${sim.id}" aria-labelledby="tab-${sim.id}"${index === 0 ? '' : ' hidden'}>
          <div class="sim-head">
            <span class="pill ${sim.badgeClass}">${esc(sim.exitLabel)}</span>
            <span class="mono small muted">${esc(sim.counts)}</span>
          </div>
          <div class="sim-bar" aria-label="Visual verdict split">
            ${sim.barSegments.map((seg) => `<span class="sim-seg ${seg.cls}" style="width:${seg.pct}%" title="${esc(seg.label)}">${esc(seg.label)}</span>`).join('')}
          </div>
          <ul class="sim-list">
            ${sim.items.map((line) => `<li>${esc(line)}</li>`).join('\n            ')}
          </ul>
          <p class="sim-fix"><strong>Plain-English fix:</strong> ${esc(sim.fix)}</p>
          <a class="btn btn-primary btn-small" href="${link(sim.href)}">Open full 4-chart visual diff in /compare/ →</a>
        </div>`,
  ).join('\n        ');

  const personaTabs = PERSONAS.map(
    (persona, index) =>
      `<button class="tab" type="button" role="tab" id="tab-${persona.id}" aria-controls="panel-${persona.id}" aria-selected="${index === 0 ? 'true' : 'false'}" tabindex="${index === 0 ? '0' : '-1'}">${esc(persona.label)}</button>`,
  ).join('\n        ');
  const personaPanels = PERSONAS.map(
    (
      persona,
      index,
    ) => `<div class="tabpanel" role="tabpanel" id="panel-${persona.id}" aria-labelledby="tab-${persona.id}"${index === 0 ? '' : ' hidden'}>
        <h3>${esc(persona.title)}</h3>
        <div data-copy-wrap>
          <div class="copy-box">
            <code>${esc(persona.command)}</code>
            <button class="btn btn-small" type="button" data-copy-value="${esc(persona.command)}">Copy</button>
          </div>
          <p class="copy-status" role="status" aria-live="polite"></p>
        </div>
        <ul>
          ${persona.outcome.map((line) => `<li>${esc(line)}</li>`).join('\n          ')}
        </ul>
        <div class="cta-row" style="margin: 0.75rem 0 0">
          <a class="btn btn-small" href="${link(persona.ctaHref)}">${esc(persona.ctaLabel)}</a>
          <a class="btn btn-small" href="${REPO_URL}/blob/main/docs/scenarios.md#${persona.scenarioAnchor}">Step-by-step recipe →</a>
        </div>
      </div>`,
  ).join('\n      ');

  return `<section class="hero">
    <div class="hero-copy">
      <span class="eyebrow">MIT · ₹0/month · Zero accounts · CLI · GitHub Action · Offline Web · MCP</span>
      <h1><code>git diff</code> for your website's search, ad, and AI visibility.</h1>
      <p class="lede">${esc(HOME_DIRECT_ANSWER)}</p>
      <div class="cta-row">
        <a class="btn btn-primary" href="${link('/compare/')}">Open Offline /compare/ Workbench →</a>
        <a class="btn" href="${link('/config-builder/')}">Build Config &amp; CI YAML</a>
        <a class="btn" href="${REPO_URL}/blob/main/docs/scenarios.md">6 Step-by-Step Scenarios</a>
      </div>
      <div data-copy-wrap>
        <div class="copy-box">
          <code>npx crawlvet@1.0.0 diff before.json https://example.com --format html --out diff.html</code>
          <button class="btn" type="button" data-copy-value="npx crawlvet@1.0.0 diff before.json https://example.com --format html --out diff.html">Copy command</button>
        </div>
        <p class="copy-status" role="status" aria-live="polite"></p>
      </div>
      <p class="small muted">Node.js 22+ · 20 checks · ≤10 GETs (or 0 on <code>./dist</code>) · <a href="${link('/examples/report.html')}">Inspect sample 4-chart zero-JS HTML report (64.5 KB)</a></p>
    </div>
    <aside class="hero-aside disaster-sim" aria-label="Try a 1-click disaster right here" data-disaster-sim>
      <div>
        <h2>Try a 1-click disaster right here</h2>
        <p class="small muted" style="margin: 0.2rem 0 0">Click a real deployment mistake to see CrawlVet's exact exit code, verdict shift, and fix — 0 uploads, 0 network calls.</p>
      </div>
      <div class="tabs sim-tabs" data-tabs>
        <div class="tablist sim-tablist" role="tablist" aria-label="Simulated deployment disasters">
          ${disasterTabs}
        </div>
        ${disasterPanels}
      </div>
    </aside>
  </section>

  <section aria-labelledby="how-it-works-title">
    <span class="eyebrow">How it works in 10 seconds</span>
    <h2 id="how-it-works-title">Three plain-English steps — before and after any change</h2>
    <div class="three-step-grid">
      <div class="card">
        <span class="pill pill-ok">Step 1 · Before</span>
        <h3>Snapshot your healthy site</h3>
        <p class="muted small">Save a baseline JSON from your live site (<code>check https://example.com</code>) or local build folder (<code>check ./dist</code>) in seconds.</p>
      </div>
      <div class="card">
        <span class="pill">Step 2 · Ship</span>
        <h3>Deploy, update plugins, or edit CDN</h3>
        <p class="muted small">Push your Next.js/Astro PR, run WordPress updates, edit <code>robots.txt</code> or <code>ads.txt</code>, or change Cloudflare WAF rules.</p>
      </div>
      <div class="card">
        <span class="pill pill-warn">Step 3 · Compare After</span>
        <h3>Catch regressions — never fake green</h3>
        <p class="muted small">Run 1-command <code>crawlvet diff</code> (or drop JSON into <code>/compare/</code>) for 4 inline SVG charts, exit code <code>3</code> on regressions, and rollback steps.</p>
      </div>
    </div>
  </section>

  <section aria-labelledby="personas-title">
    <span class="eyebrow">Start here</span>
    <h2 id="personas-title">What are you trying to do today?</h2>
    <div class="tabs" data-tabs>
      <div class="tablist" role="tablist" aria-label="Choose your real-world scenario">
        ${personaTabs}
      </div>
      ${personaPanels}
    </div>
  </section>

  <section aria-labelledby="trust-title">
    <span class="eyebrow">Verifiable engineering proof</span>
    <h2 id="trust-title">Why you can trust CrawlVet</h2>
    <div class="trust-strip">
      <div class="trust-item"><strong>MIT &amp; Zero Accounts</strong><span>Runs locally via <code>npx</code> or offline in <code>/compare/</code> — ₹0/month forever, zero SaaS lock-in.</span></div>
      <div class="trust-item"><strong>Hard-Capped ≤10 Polite GETs</strong><span><code>MAX_REQUESTS_PER_RUN = 10</code> (or <code>0</code> on <code>./dist</code>), honest UA, zero cookies, zero WAF bypass.</span></div>
      <div class="trust-item"><strong>4-Stage Connect-Time SSRF Guard</strong><span>Blocks private &amp; cloud metadata IPs on every hop; <code>crawlvet-mcp</code> rejects <code>allowLocal</code> (<code>-32602</code>).</span></div>
      <div class="trust-item"><strong>Zero-Script Portable HTML</strong><span>Strict <code>CSP: default-src 'none'</code> — <code>0</code> <code>&lt;script&gt;</code> tags, <code>0</code> CDNs, 4 WCAG AA inline SVG charts.</span></div>
      <div class="trust-item"><strong>Honest UNKNOWN != PASS</strong><span>WAF 403/429 challenges &amp; client-JS shells stay <code>UNKNOWN</code>; <code>COVERAGE_LOST</code> never fakes recovery.</span></div>
      <div class="trust-item"><strong>Minimal-Permission CI</strong><span><code>@crawlvet/core</code> is 100% pure (zero I/O); <code>shivammodiin/crawlvet@v1</code> defaults to <code>contents: read</code>.</span></div>
    </div>
  </section>

  <section aria-labelledby="tools-title">
    <span class="eyebrow">Free offline workbench</span>
    <h2 id="tools-title">Five tools that run 100% locally in your browser</h2>
    <div class="grid grid-2">
      <a class="card card-link" href="${link('/compare/')}">
        <span class="pill pill-ok">Offline · Dual Mode · 4 SVG Charts</span>
        <h3>Inspect 1 report or compare 2 snapshots</h3>
        <p class="muted">Drop 1 JSON report to inspect it, or drop 2 JSON files to auto-sort and diff them with 4 inline SVG charts, 1-click staging-vs-prod cross-host toggle, Diff Explorer, and 4 zero-upload exports (HTML, Diff JSON, PR Markdown, Plain-English Client Email).</p>
        <span class="more">Open /compare/ workbench →</span>
      </a>
      <a class="card card-link" href="${link('/robots-txt-checker/')}">
        <span class="pill">Offline · Shared engine</span>
        <h3>robots.txt 10-bot debugger</h3>
        <p class="muted">Inspect exact winning directives, line numbers, AdsBot-Google / Mediapartners-Google wildcard-ignore rules, 4 policy presets, and 1-click copy into crawlvet.config.json expect.robots.</p>
        <span class="more">Open robots.txt debugger →</span>
      </a>
      <a class="card card-link" href="${link('/ads-txt-checker/')}">
        <span class="pill">Offline</span>
        <h3>ads.txt validator</h3>
        <p class="muted">Lint IAB ads.txt 1.1 syntax, jump directly to flagged line numbers, strip BOM characters automatically, and export valid seller lines into crawlvet.config.json expect.adsTxt.requiredLines.</p>
        <span class="more">Validate ads.txt →</span>
      </a>
      <a class="card card-link" href="${link('/config-builder/')}">
        <span class="pill pill-ok">Live validator</span>
        <h3>Config &amp; CI Builder</h3>
        <p class="muted">Configure crawlvet.config.json v1 with live @crawlvet/core validation, 4 framework presets (Next.js, Astro ./dist, WordPress, Scheduled cron), and copy/download ready GitHub Actions YAML.</p>
        <span class="more">Build config &amp; CI YAML →</span>
      </a>
    </div>
    <p class="small muted" style="margin-top: 0.9rem">Looking for remediation steps? <a href="${link('/playbooks/')}">Browse all 20 rollback-ready fix playbooks</a> or <a href="${link('/examples/report.html')}">view the 64.5 KB zero-JS 4-chart sample HTML report</a>.</p>
  </section>

  <section aria-labelledby="pipeline-section-title">
    <span class="eyebrow">Architecture</span>
    <h2 id="pipeline-section-title">One bounded pipeline, from URL or ./dist to evidence</h2>
    <p class="lede">Every live check validates the target, pins connect-time DNS resolution to a screened public IP, spends at most 10 GET requests, and emits deterministic verdicts (<code>0</code> clean · <code>1</code> runtime · <code>2</code> usage/config · <code>3</code> threshold triggered).</p>
    ${pipelineSvg()}
  </section>

  <section aria-labelledby="study-highlights-title">
    <span class="eyebrow">Aggregate study · December 26, 2026</span>
    <h2 id="study-highlights-title">What 200 sites showed on December 26, 2026</h2>
    <p class="lede">A bounded, aggregate-only crawl of 200 Tranco-ranked sites (list ZZ79G) across publishers, SaaS/dev-docs, e-commerce, and random long-tail cohorts. Zero third-party domains named.</p>
    <div class="grid grid-3">
      <div class="proof-card">
        <span class="proof-metric">64/200 (32.0%)</span>
        <span class="proof-title">Valid Markdown at /llms.txt</span>
        <p class="proof-detail">SaaS/dev-docs hit 70.0% (35/50) vs 14.0% (7/50) for publishers; only 6/138 (4.35%) v3-200 homepages linked to it.</p>
      </div>
      <div class="proof-card">
        <span class="proof-metric">42/200 (21.0%)</span>
        <span class="proof-title">WAF-class 403/429/202 in v3</span>
        <p class="proof-detail">E-commerce returned WAF-class statuses on 46.0% (23/50) vs 4.0% (2/50) for SaaS/dev-docs.</p>
      </div>
      <div class="proof-card">
        <span class="proof-metric">0/200 (0.0%)</span>
        <span class="proof-title">HTTP 402 at homepage layer</span>
        <p class="proof-detail">Zero homepages returned HTTP 402, crawler-price, PAYMENT-REQUIRED, or Content-Signal headers on Dec 26, 2026.</p>
      </div>
      <div class="proof-card">
        <span class="proof-metric">67.06% → 65.88%</span>
        <span class="proof-title">Cloudflare Accept header A/B</span>
        <p class="proof-detail">57/85 to 56/85 (−1 site, −1.18 pts). Adding Accept + Accept-Language did not lift Cloudflare survival.</p>
      </div>
      <div class="proof-card">
        <span class="proof-metric">38.4%</span>
        <span class="proof-title">Median handshake share of TTFB</span>
        <p class="proof-detail">DNS+TCP+TLS p50 was 177 ms of 587 ms total TTFB (server wait after TLS p50: 393 ms across n=138 v3-200 sites).</p>
      </div>
      <div class="proof-card">
        <span class="proof-metric">38.94%–45.37%</span>
        <span class="proof-title">v2 noise eliminated in Checker v3</span>
        <p class="proof-detail">Self-audit eliminated up to 49.72% broad raw v2 warnings, led by 133 ads.txt warnings on non-monetized sites.</p>
      </div>
    </div>
    <div class="cta-row">
      <a class="btn" href="${link('/study/200-site-crawler-report/')}">Read the full 200-site study &amp; download CSVs →</a>
    </div>
  </section>

  <section aria-labelledby="compare-tools-title">
    <span class="eyebrow">Honest positioning</span>
    <h2 id="compare-tools-title">How CrawlVet compares to paid SaaS monitors and OSS tools</h2>
    <div class="table-wrap">
      <table class="comparison-table">
        <thead>
          <tr>
            <th scope="col">Tool</th>
            <th scope="col">Best For</th>
            <th scope="col">Pricing &amp; Account</th>
            <th scope="col">Browser / JS</th>
            <th scope="col">Before/After Diff &amp; Honest UNKNOWN</th>
            <th scope="col">robots.txt 10-Bot &amp; ads.txt</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td><strong>CrawlVet</strong></td>
            <td>Pre/post-deploy static-HTTP &amp; <code>./dist</code> SEO/ad/AI regression gates</td>
            <td><strong>MIT · Free (₹0/mo)</strong> · Zero accounts</td>
            <td>No (≤10 GETs or 0 on <code>./dist</code>)</td>
            <td><strong>Yes</strong> (<code>REGRESSION</code> vs <code>COVERAGE_LOST</code>; <code>UNKNOWN != PASS</code>)</td>
            <td><strong>Built in</strong> (<code>--explain</code>, 10 bots, <code>ads.txt</code>, offline tools)</td>
          </tr>
          <tr>
            <td><strong>Little Warden 3.0</strong></td>
            <td>Hosted 24/7 agency alerts (SEO, SSL, DNS, DMARC)</td>
            <td>Paid SaaS · Account required</td>
            <td>Hosted polling</td>
            <td>Post-deploy checks &amp; plain-English alerts</td>
            <td>robots.txt / sitemap alerts (no dedicated ads.txt linter)</td>
          </tr>
          <tr>
            <td><strong>Conductor Monitoring</strong> <em>(ex-ContentKing)</em></td>
            <td>Enterprise 24/7 real-time crawling &amp; audit trails</td>
            <td>Enterprise quote · Account required</td>
            <td>Cloud crawler + optional JS</td>
            <td>Real-time changelog &amp; team alerting</td>
            <td>Enterprise robots &amp; index monitoring</td>
          </tr>
          <tr>
            <td><strong>Coffeepot</strong></td>
            <td>Lightweight daily URL change alerts for solo SEOs</td>
            <td>Freemium / Paid SaaS · Account</td>
            <td>Yes (JS-rendered)</td>
            <td>Daily email diffs on watched URLs</td>
            <td>robots.txt watch (no 10-bot AI matrix or ads.txt)</td>
          </tr>
          <tr>
            <td><strong>WP Umbrella</strong></td>
            <td>WordPress backups, bulk updates &amp; visual QA</td>
            <td>Paid SaaS (per site) · WP plugin</td>
            <td>Visual + Lighthouse</td>
            <td>Pre/post update visual &amp; PageSpeed checks</td>
            <td>Not a robots.txt / ads.txt diff gate</td>
          </tr>
          <tr>
            <td><strong>Screaming Frog (v25)</strong></td>
            <td>Deep multi-thousand-URL desktop technical crawls</td>
            <td>Freemium / annual desktop license</td>
            <td>Optional Chromium</td>
            <td>Auto Compare Crawls (desktop/CLI paid)</td>
            <td>Custom extraction &amp; robots tester</td>
          </tr>
          <tr>
            <td><strong>Lighthouse CI / Unlighthouse</strong></td>
            <td>Core Web Vitals (LCP, CLS, INP) &amp; rendered audits</td>
            <td>OSS Free · Zero accounts</td>
            <td>Yes (Chromium)</td>
            <td>Score &amp; metric budget assertions</td>
            <td>Basic robots.txt validity only</td>
          </tr>
          <tr>
            <td><strong>Lychee</strong></td>
            <td>Exhaustive broken-link scanning across thousands of URLs</td>
            <td>MIT/Apache Free · Zero accounts</td>
            <td>No (fast Rust HTTP)</td>
            <td>Pass/fail link lists per run</td>
            <td>None</td>
          </tr>
          <tr>
            <td><strong>UptimeRobot</strong></td>
            <td>24/7 multi-region uptime, SSL &amp; vendor status</td>
            <td>Freemium / Paid SaaS · Account</td>
            <td>HTTP / keyword pings</td>
            <td>Outage &amp; latency incidents (200 OK misses noindex)</td>
            <td>None</td>
          </tr>
          <tr>
            <td><strong>Playwright</strong></td>
            <td>Full E2E user flows &amp; client-rendered DOM tests</td>
            <td>Apache 2.0 Free · Zero accounts</td>
            <td>Yes (Chromium/WebKit/FF)</td>
            <td>Custom test assertions</td>
            <td>Custom code required</td>
          </tr>
        </tbody>
      </table>
    </div>
    <div class="callout"><strong>When to use another tool (and pair it with CrawlVet):</strong> use <strong>Little Warden</strong>, <strong>Coffeepot</strong>, <strong>UptimeRobot</strong>, or <strong>Conductor Monitoring</strong> for 24/7 hosted polling and SSL/DNS paging; <strong>WP Umbrella</strong> for WordPress backups and bulk updates; <strong>Screaming Frog</strong> or <strong>Lychee</strong> for 10,000-URL deep crawls/link scans; <strong>Lighthouse CI</strong> or <strong>Playwright</strong> for Core Web Vitals and JS-rendered flows. Use <strong>CrawlVet</strong> for fast, SSRF-safe, ₹0/month pre/post-deploy regression diffs across CLI, CI, agencies, and MCP coding agents.</div>
  </section>

  <section aria-labelledby="automation-title">
    <span class="eyebrow">Automation</span>
    <h2 id="automation-title">Drop it into GitHub Actions, GitLab CI, or an MCP coding agent</h2>
    <div class="grid grid-2">
      <div class="card">
        <h3>GitHub Action (<code>node24</code>) &amp; Universal CI</h3>
        <p class="muted">Self-contained <code>shivammodiin/crawlvet@v1</code> supports live checks, <code>./dist</code> builds, diffs, optional PR comments (<code>comment-on-pr: 'true'</code>), portable 4-chart HTML, and SARIF 2.1.0. Also ships ready-to-copy <a href="${REPO_URL}/blob/main/examples/gitlab-ci.yml">GitLab CI</a>, <a href="${REPO_URL}/blob/main/examples/vercel-netlify-preview-diff.yml">Vercel/Netlify preview</a>, <a href="${REPO_URL}/blob/main/examples/lint-staged.json">lint-staged</a>, and <a href="${REPO_URL}/blob/main/examples/preview-test.spec.ts">SDK test</a> recipes.</p>
        <div data-copy-wrap>
          <div class="copy-box">
            <pre><code>- name: CrawlVet
  uses: shivammodiin/crawlvet@v1
  with:
    mode: check
    target: https://example.com
    profile: auto
    fail-on: fail
    json-file: crawlvet-report.json
    html-file: crawlvet-report.html
    sarif-file: crawlvet.sarif</code></pre>
            <button class="btn btn-small" type="button" data-copy-value="- name: CrawlVet
  uses: shivammodiin/crawlvet@v1
  with:
    mode: check
    target: https://example.com
    profile: auto
    fail-on: fail
    json-file: crawlvet-report.json
    html-file: crawlvet-report.html
    sarif-file: crawlvet.sarif">Copy</button>
          </div>
          <p class="copy-status" role="status" aria-live="polite"></p>
        </div>
      </div>
      <div class="card">
        <h3>MCP server (6 read-only tools)</h3>
        <p class="muted">Local stdio server (<code>crawlvet-mcp@1.0.0</code>) exposing <code>check_url</code>, <code>diff_reports</code>, <code>diff_urls</code>, <code>check_robots_ai</code>, <code>check_ads_txt</code>, and <code>get_fix_playbook</code>. <code>allowLocal</code> is permanently forbidden (<code>-32602</code>).</p>
        <div data-copy-wrap>
          <div class="copy-box">
            <pre><code>{
  "mcpServers": {
    "crawlvet": {
      "command": "npx",
      "args": ["-y", "crawlvet-mcp@1.0.0"]
    }
  }
}</code></pre>
            <button class="btn btn-small" type="button" data-copy-value='{
  "mcpServers": {
    "crawlvet": {
      "command": "npx",
      "args": ["-y", "crawlvet-mcp@1.0.0"]
    }
  }
}'>Copy</button>
          </div>
          <p class="copy-status" role="status" aria-live="polite"></p>
        </div>
      </div>
    </div>
  </section>

  <p class="small muted">${DISTRIBUTION.map(([label, url]) => `<a href="${esc(url)}">${esc(label)}</a>`).join(' · ')}</p>

  <section aria-labelledby="faq-title" class="faq">
    <span class="eyebrow">FAQ</span>
    <h2 id="faq-title">Questions engineers and SEOs ask</h2>
    ${HOME_FAQ.map(
      (item) => `<details><summary>${esc(item.q)}</summary><p>${esc(item.a)}</p></details>`,
    ).join('\n    ')}
  </section>`;
}

function compareBody() {
  const cliCommand =
    'npx crawlvet@1.0.0 diff before.json after.json --fail-on regression --format html --out report.html';
  return `<section>
    <span class="eyebrow">Offline dual-mode JSON workbench</span>
    <h1>Inspect or compare CrawlVet JSON reports</h1>
    <p class="lede">${esc(COMPARE_DIRECT_ANSWER)}</p>
    <p class="privacy-badge">Your files stay in this browser. Zero uploads. Zero storage. Zero network requests.</p>
    <noscript><div class="callout">This tool needs JavaScript to inspect and compare JSON snapshots locally. Your files never leave your device.</div></noscript>

    <div class="compare-drop-grid" id="compare-drop-grid">
      <div class="compare-drop" id="compare-before-drop">
        <label class="compare-drop-title" for="compare-before-input">Baseline report (before.json — or drop 1–2 files here)</label>
        <p class="small muted" style="margin: 0">Drop 1 JSON file to inspect it, or drop 2 JSON files together to auto-sort older → Before and newer → After.</p>
        <input class="compare-file-input" id="compare-before-input" type="file" accept=".json,application/json" multiple>
        <p class="compare-file-meta" id="compare-before-meta">No file selected (max 2.00 MiB JSON · UTF-8 / UTF-16 BOM safe).</p>
      </div>
      <div class="compare-drop" id="compare-after-drop">
        <label class="compare-drop-title" for="compare-after-input">Current report (after.json — optional for single-report mode)</label>
        <p class="small muted" style="margin: 0">Drop your post-deploy snapshot here, or drop 2 files together anywhere above.</p>
        <input class="compare-file-input" id="compare-after-input" type="file" accept=".json,application/json" multiple>
        <p class="compare-file-meta" id="compare-after-meta">No file selected (max 2.00 MiB JSON · UTF-8 / UTF-16 BOM safe).</p>
      </div>
    </div>

    <div class="compare-controls">
      <div class="compare-demo-group">
        <span class="compare-demo-label">5 instant synthetic demos (no upload, no network)</span>
        <div class="compare-demo-row" role="group" aria-label="Synthetic demo scenarios">
          <button class="compare-demo-btn" type="button" data-demo-scenario="accidental-noindex" aria-pressed="false">Accidental noindex &amp; canonical drift</button>
          <button class="compare-demo-btn" type="button" data-demo-scenario="wordpress-plugin-update" aria-pressed="false">WordPress plugin update break</button>
          <button class="compare-demo-btn" type="button" data-demo-scenario="migration-trap" aria-pressed="false">Site migration traps</button>
          <button class="compare-demo-btn" type="button" data-demo-scenario="coverage-lost" aria-pressed="false">WAF challenge — coverage lost</button>
          <button class="compare-demo-btn" type="button" data-demo-scenario="clean-release" aria-pressed="false">Clean deployment — zero regressions</button>
        </div>
        <p class="compare-scenario-status" id="compare-scenario-status" role="status" aria-live="polite">Drop 1 report.json to inspect a single snapshot, drop 2 JSON files to auto-sort and diff them, or try one of the 5 synthetic scenarios.</p>
      </div>
      <div class="compare-options-row">
        <label class="compare-check-label" for="compare-allow-domain-mapping">
          <input id="compare-allow-domain-mapping" type="checkbox">
          <span>Allow comparing two different domains (e.g. prod vs staging)</span>
        </label>
        <button class="btn btn-small" type="button" id="compare-swap" disabled>Swap Before ↔ After</button>
      </div>
      <div class="tool-actions" style="margin: 0">
        <button class="btn btn-primary" type="button" id="compare-download" disabled>Download Portable HTML Diff</button>
        <button class="btn" type="button" id="compare-download-json" disabled>Download Diff JSON</button>
        <button class="btn" type="button" id="compare-copy-md" disabled>Copy PR / Slack Markdown</button>
        <button class="btn" type="button" id="compare-copy-email" disabled>Copy Plain-English Client Email</button>
        <button class="btn" type="button" id="compare-reset">Reset</button>
        <a class="btn btn-small" href="${link('/examples/report.html')}">View sample HTML report</a>
      </div>
      <p class="copy-status" id="compare-copy-status" role="status" aria-live="polite" style="margin: 0"></p>
      <p class="small muted" style="margin: 0">Dual-mode workbench: inspect 1 snapshot or diff 2 snapshots with 4 inline SVG charts. Accepts UTF-8, UTF-8 BOM, and UTF-16 LE/BE JSON files (including PowerShell output). Hard limit: 2.00 MiB per file, enforced before parsing. Zero browser storage, zero cookies, zero network requests.</p>
    </div>

    <div class="compare-notice" id="compare-notice" role="status" aria-live="polite" hidden></div>
    <div class="compare-identical-banner" id="compare-identical-banner" role="status" aria-live="polite" hidden></div>
    <div class="compare-alert" id="compare-error" role="alert" hidden></div>

    <div class="compare-output" id="compare-output" hidden>
      <div class="compare-summary" id="compare-summary" role="status" aria-live="polite"></div>

      <section class="compare-charts" id="compare-charts" aria-labelledby="compare-charts-title" style="margin: 0">
        <h2 id="compare-charts-title" style="font-size: 1.15rem; margin: 0 0 0.75rem">Executive Visual Comparison Graphs (Zero-JS Inline SVG)</h2>
        <div class="cv-chart-grid">
          <div class="cv-chart-card">
            <h3>1. Verdict Shift Bar</h3>
            <p class="cv-chart-sub">Stacked Pass / Warn / Fail / Unknown / N/A distribution with net deltas.</p>
            <div id="compare-chart-verdict"></div>
          </div>
          <div class="cv-chart-card">
            <h3>2. Honest Evidence Coverage Meter</h3>
            <p class="cv-chart-sub">Verified vs Could Not Observe (UNKNOWN — never a fake 0–100 score).</p>
            <div id="compare-chart-coverage"></div>
          </div>
        </div>
        <div class="cv-chart-card cv-chart-spaced">
          <h3>3. Staged Latency Comparison (ms)</h3>
          <p class="cv-chart-sub">DNS + TCP + TLS handshake vs Post-TLS response wait (shows N/A for offline ./dist builds).</p>
          <div id="compare-chart-latency"></div>
        </div>
        <div class="cv-chart-card">
          <h3>4. Grouped 10-Bot Access Shift Matrix</h3>
          <p class="cv-chart-sub">Search · Ads (ignores wildcard *) · AI Crawlers &amp; Control Tokens with winning robots.txt line traces.</p>
          <div id="compare-chart-bots"></div>
        </div>
      </section>

      <section class="compare-explorer" id="compare-explorer" data-playbooks-href="${link('/playbooks/')}" aria-labelledby="compare-explorer-title" style="margin: 0">
        <h2 id="compare-explorer-title" style="font-size: 1.15rem; margin: 0">Diff Explorer</h2>
        <div class="explorer-toolbar">
          <div class="filter-row" id="compare-explorer-filters" role="group" aria-label="Filter check results"></div>
          <div>
            <label class="field-label" for="compare-search">Search checks, pages, and bots</label>
            <input id="compare-search" type="search" placeholder="Filter by #id, key, title, status, URL, or bot token…" autocomplete="off" spellcheck="false">
          </div>
          <p class="small muted" id="compare-explorer-count" role="status" aria-live="polite" style="margin: 0"></p>
        </div>
        <div id="compare-explorer-body"></div>
      </section>

      <div class="compare-frame-wrap">
        <p class="small muted" style="margin: 0">Sandboxed preview of the exact zero-JS portable HTML report (<code>sandbox=""</code> — scripts, cookies and same-origin access are disabled). Disclosures expand natively without JavaScript.</p>
        <iframe id="compare-frame" class="compare-frame" sandbox="" title="CrawlVet portable diff report preview"></iframe>
      </div>
    </div>

    <script defer src="${link('/assets/compare-tool.js')}"></script>
  </section>

  <section class="prose" aria-labelledby="compare-cli-title">
    <h2 id="compare-cli-title">CLI equivalents</h2>
    <p>Compare two JSON files, two live URLs, mixed JSON + URL, or two static build directories directly from a terminal or CI:</p>
    <div data-copy-wrap>
      <div class="copy-box">
        <code>${esc(cliCommand)}</code>
        <button class="btn btn-small" type="button" data-copy-value="${esc(cliCommand)}">Copy</button>
      </div>
      <p class="copy-status" role="status" aria-live="polite"></p>
    </div>
    <p class="small muted">Add <code>--title</code> and <code>--notes</code> for client-ready HTML headers, run <code>npx crawlvet@1.0.0 batch --reports ./reports --format html --out portfolio.html</code> for multi-site agency rollups, or read all <a href="${REPO_URL}/blob/main/docs/scenarios.md">6 step-by-step real-world scenarios</a>.</p>
  </section>

  <section aria-labelledby="compare-faq-title" class="faq">
    <span class="eyebrow">Compare FAQ</span>
    <h2 id="compare-faq-title">Questions about offline JSON inspection and diffs</h2>
    ${COMPARE_FAQ.map(
      (item) => `<details><summary>${esc(item.q)}</summary><p>${esc(item.a)}</p></details>`,
    ).join('\n    ')}
  </section>

  <section class="prose">
    <div class="callout"><strong>Static-HTTP limitations.</strong> CrawlVet compares raw static-HTTP snapshots only: it executes no JavaScript, uses no cookies or authenticated sessions, and caps each live CLI run at 10 GET requests. A status moving from PASS or FAIL to UNKNOWN means coverage was lost (for example via a WAF challenge or timeout), never that the issue was resolved. Prior FAIL items that lose coverage remain unresolved.</div>
  </section>`;
}

function robotsBody() {
  const cliCommand =
    'npx crawlvet@1.0.0 robots ./public/robots.txt --paths /,/blog,/api --explain --format markdown';
  return `<section>
    <span class="eyebrow">Offline browser debugger</span>
    <h1>robots.txt 10-bot policy debugger</h1>
    <p class="lede">${esc(ROBOTS_DIRECT_ANSWER)}</p>
    <p class="privacy-badge">Runs 100% locally in your browser — nothing leaves this page.</p>
    <noscript><div class="callout">This tool needs JavaScript to evaluate robots.txt locally. Nothing is uploaded.</div></noscript>

    <div class="compare-demo-group" style="margin-bottom: 1rem">
      <span class="compare-demo-label">One-click policy presets</span>
      <div class="compare-demo-row" role="group" aria-label="robots.txt policy presets">
        <button class="compare-demo-btn" type="button" data-robots-preset="allow-search-block-ai" aria-pressed="true">Allow Search / Block AI Training</button>
        <button class="compare-demo-btn" type="button" data-robots-preset="open-all" aria-pressed="false">Open to All</button>
        <button class="compare-demo-btn" type="button" data-robots-preset="strict-publisher" aria-pressed="false">Strict Publisher</button>
        <button class="compare-demo-btn" type="button" data-robots-preset="staging-disallow-trap" aria-pressed="false">Staging Disallow Trap</button>
      </div>
    </div>

    <div class="tool-grid">
      <div class="panel">
        <div class="field">
          <label class="field-label" for="robots-input">robots.txt content <span class="field-hint">click any matrix cell to jump to its winning line</span></label>
          <textarea id="robots-input" spellcheck="false" autocomplete="off" rows="18" aria-describedby="robots-input-hint"></textarea>
          <p class="field-hint" id="robots-input-hint">Limits: 512 KiB, 20,000 lines. Comments start with #.</p>
        </div>
        <div class="field">
          <label class="field-label" for="robots-paths">Paths to simulate <span class="field-hint">comma or newline separated</span></label>
          <input id="robots-paths" type="text" value="/, /blog, /pricing, /api" spellcheck="false" autocomplete="off">
        </div>
        <div class="tool-actions">
          <button class="btn btn-primary" type="button" id="robots-run">Analyze robots.txt</button>
          <button class="btn btn-small" type="button" id="robots-reset-sample">Reset preset</button>
        </div>
      </div>
      <div class="panel" aria-live="polite">
        <div id="robots-results" data-config-builder-href="${link('/config-builder/')}"></div>
        <textarea id="robots-report-out" hidden aria-hidden="true" tabindex="-1"></textarea>
        <textarea id="robots-config-out" hidden aria-hidden="true" tabindex="-1"></textarea>
      </div>
    </div>
    <script defer src="${link('/assets/robots-tool.js')}"></script>
  </section>

  <section class="prose" aria-labelledby="robots-rules-title">
    <h2 id="robots-rules-title">What this debugger checks</h2>
    <p>This page bundles the exact <code>analyzeRobotsTxt</code> module from <code>@crawlvet/checker</code> (an RFC 9309 subset). It parses the file locally with zero network calls, extracts <code>Sitemap:</code> declarations, warns on malformed or wildcard-overridden lines, and traces all ten bots in three groups:</p>
    <ul>
      <li><strong>Search &amp; Ad</strong>: <code>Googlebot</code>, <code>AdsBot-Google</code> (ignores <code>*</code> unless named explicitly), <code>Mediapartners-Google</code> (ignores <code>*</code> unless named explicitly). Only this group drives check <code>#3</code> verdicts.</li>
      <li><strong>AI Search</strong>: <code>OAI-SearchBot</code>, <code>ChatGPT-User</code> (user-initiated fetch token), <code>PerplexityBot</code>.</li>
      <li><strong>AI Training</strong>: <code>Google-Extended</code> (product-use control token, not Search indexing), <code>GPTBot</code>, <code>ClaudeBot</code>, <code>CCBot</code>.</li>
    </ul>
    <p>Exact product-token groups take precedence over <code>*</code>; longest matching path wins; <code>Allow</code> beats <code>Disallow</code> on ties; <code>$</code> anchors end-of-path; empty <code>Disallow:</code> allows all.</p>
    <h3>CLI equivalent</h3>
    <div data-copy-wrap>
      <div class="copy-box">
        <code>${esc(cliCommand)}</code>
        <button class="btn btn-small" type="button" data-copy-value="${esc(cliCommand)}">Copy</button>
      </div>
      <p class="copy-status" role="status" aria-live="polite"></p>
    </div>
    <p class="small muted">Enforce your crawler matrix in CI with <a href="${link('/config-builder/')}">Config &amp; CI Builder</a>, or inspect <a href="${link('/playbooks/')}#check-3">check #3 fix playbook</a>.</p>
  </section>

  <section class="prose">
    <div class="callout"><strong>Static-HTTP limitations.</strong> This debugger simulates pasted rules offline. It cannot observe whether a WAF or bot challenge blocks a crawler before <code>robots.txt</code> is served, nor how crawlers interpret proprietary non-RFC extensions.</div>
  </section>`;
}

function adsBody() {
  const cliCommand = 'npx crawlvet@1.0.0 ads ./public/ads.txt --format json';
  return `<section>
    <span class="eyebrow">Offline browser tool</span>
    <h1>ads.txt validator</h1>
    <p class="lede">${esc(ADS_DIRECT_ANSWER)}</p>
    <p class="privacy-badge">Runs 100% locally in your browser — nothing leaves this page.</p>
    <noscript><div class="callout">This tool needs JavaScript to lint ads.txt locally. Nothing is uploaded.</div></noscript>
    <div class="tool-grid">
      <div class="panel">
        <div class="field">
          <label class="field-label" for="ads-input">ads.txt content <span class="field-hint">click any Line N badge on the right to highlight it here</span></label>
          <textarea id="ads-input" spellcheck="false" autocomplete="off" rows="16" aria-describedby="ads-input-hint"></textarea>
          <p class="field-hint" id="ads-input-hint">Limits: 128 KiB, 2,500 lines. Leading UTF-8 BOM is stripped automatically. Comments start with #.</p>
        </div>
        <div class="active-line-strip" id="ads-active-line" role="status" aria-live="polite" hidden></div>
        <div class="tool-actions">
          <button class="btn btn-primary" type="button" id="ads-run">Validate ads.txt</button>
          <button class="btn btn-small" type="button" id="ads-load-clean">Load clean sample</button>
          <button class="btn btn-small" type="button" id="ads-load-issues">Load sample with issues</button>
          <button class="btn btn-small" type="button" id="ads-clear">Clear</button>
        </div>
      </div>
      <div class="panel" aria-live="polite">
        <div id="ads-results" data-config-builder-href="${link('/config-builder/')}"></div>
        <textarea id="ads-report-out" hidden aria-hidden="true" tabindex="-1"></textarea>
        <textarea id="ads-config-out" hidden aria-hidden="true" tabindex="-1"></textarea>
      </div>
    </div>
    <script defer src="${link('/assets/ads-tool.js')}"></script>
    <div class="callout"><strong>Static-HTTP limitations.</strong> This validator lints pasted syntax and structural consistency only — it does not fetch live bytes, execute JavaScript, or verify seller authorization, inventory ownership or revenue. Confirm flagged records with your advertising partners before editing.</div>
  </section>

  <section class="prose" aria-labelledby="ads-rules-title">
    <h2 id="ads-rules-title">Rules mirrored from the checker</h2>
    <ul>
      <li>Seller records use three fields plus an optional fourth certification ID: <code>domain, account, DIRECT|RESELLER[, certificate]</code>.</li>
      <li>Seller domains must be bare hosts (no scheme, path or port); account IDs must not contain spaces.</li>
      <li>Google seller records must use <code>pub-</code> followed by exactly 16 digits; example and placeholder IDs are flagged.</li>
      <li>Directives recognised: <code>CONTACT</code>, <code>OWNERDOMAIN</code>, <code>MANAGERDOMAIN</code>, <code>SUBDOMAIN</code>, <code>INVENTORYPARTNERDOMAIN</code>. Domain declarations must be hostnames, not full URLs.</li>
      <li>Repeated domain and account pairs are flagged as duplicate seller records, conflicting relationships or different certificates, with clickable line jumps.</li>
      <li>Limits: 128 KiB of plain text and at most 2,500 lines; the first 100 issues are shown with line numbers.</li>
    </ul>
    <h3>CLI equivalent</h3>
    <div data-copy-wrap>
      <div class="copy-box">
        <code>${esc(cliCommand)}</code>
        <button class="btn btn-small" type="button" data-copy-value="${esc(cliCommand)}">Copy</button>
      </div>
      <p class="copy-status" role="status" aria-live="polite"></p>
    </div>
    <p class="small muted">Need CI enforcement? Export into <a href="${link('/config-builder/')}">Config &amp; CI Builder</a> or read the <a href="${link('/playbooks/')}#check-16">ads.txt hygiene playbook</a>.</p>
  </section>`;
}

const CONFIG_BUILDER_FAQ = [
  {
    q: 'Why does CrawlVet reject allowLocal, headers, or maxRequests inside crawlvet.config.json?',
    a: 'Config files are often committed inside pull requests. Keeping SSRF guards, loopback blocking, robots.txt etiquette, and the 10-request ceiling hardcoded prevents untrusted repository changes from weakening CI security boundaries. Any forbidden key exits with code 2.',
  },
  {
    q: 'Why does $schema point to ./node_modules/crawlvet/schemas/config.v1.schema.json?',
    a: 'CrawlVet ships its strict JSON Schema draft 2020-12 files inside the npm package so editors get offline autocomplete with zero external network lookups.',
  },
  {
    q: 'When should I enable comment-on-pr: true in the generated GitHub Actions workflow?',
    a: 'Only when you want shivammodiin/crawlvet@v1 to post or update a sticky pull-request summary comment. By default comment-on-pr is false so workflows stay on minimal contents: read permissions; enabling it adds pull-requests: write.',
  },
];

function configBuilderBody() {
  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebApplication',
        name: 'CrawlVet Config & CI Builder',
        applicationCategory: 'DeveloperApplication',
        operatingSystem: 'Any modern browser',
        url: canonical('/config-builder/'),
        description:
          'Offline browser builder for crawlvet.config.json v1 and GitHub Actions YAML with live @crawlvet/core schema validation and starter presets.',
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
        isPartOf: { '@type': 'WebSite', name: 'CrawlVet', url: canonical('/') },
      },
      {
        '@type': 'HowTo',
        name: 'Generate a validated crawlvet.config.json and GitHub Actions workflow',
        step: [
          {
            '@type': 'HowToStep',
            position: 1,
            name: 'Pick a starter preset',
            text: 'Choose Next.js PR Preview, Astro Static Docs, WordPress Publisher, or Scheduled Live Monitor.',
          },
          {
            '@type': 'HowToStep',
            position: 2,
            name: 'Customize expectations and verify live validation',
            text: 'Set criticalPaths, canonicalHost, 10-bot robots rules, ads.txt seller lines, and fail-on thresholds while validateConfig() checks config.v1 compliance in real time.',
          },
          {
            '@type': 'HowToStep',
            position: 3,
            name: 'Copy or download config, workflow YAML, or CLI command',
            text: 'Commit crawlvet.config.json and .github/workflows/crawlvet.yml into your repository or run the generated npx crawlvet@1.0.0 command locally.',
          },
        ],
      },
      {
        '@type': 'FAQPage',
        mainEntity: CONFIG_BUILDER_FAQ.map((item) => ({
          '@type': 'Question',
          name: item.q,
          acceptedAnswer: { '@type': 'Answer', text: item.a },
        })),
      },
      breadcrumbList([
        ['Home', '/'],
        ['Config & CI Builder', '/config-builder/'],
      ]),
    ],
  };

  return {
    jsonLd,
    body: `<section>
    <span class="eyebrow">Offline config &amp; CI generator</span>
    <h1>Config &amp; CI Builder</h1>
    <p class="lede">${esc(CONFIG_BUILDER_DIRECT_ANSWER)}</p>
    <p class="privacy-badge">Runs 100% locally in your browser — zero uploads, zero storage.</p>
    <noscript><div class="callout">This interactive builder requires JavaScript to run <code>validateConfig()</code> locally. Alternatively run <code>npx crawlvet@1.0.0 init --profile saas</code> in your terminal.</div></noscript>

    <div class="compare-controls">
      <div class="compare-demo-group">
        <span class="compare-demo-label">4 starter presets</span>
        <div class="compare-demo-row" role="group" aria-label="Config builder starter presets">
          <button class="compare-demo-btn" type="button" data-cb-preset="nextjs-pr-preview" aria-pressed="true">Next.js PR Preview</button>
          <button class="compare-demo-btn" type="button" data-cb-preset="astro-static-docs" aria-pressed="false">Astro Static Docs (./dist)</button>
          <button class="compare-demo-btn" type="button" data-cb-preset="wordpress-publisher" aria-pressed="false">WordPress Publisher</button>
          <button class="compare-demo-btn" type="button" data-cb-preset="scheduled-live-monitor" aria-pressed="false">Scheduled Live Monitor</button>
        </div>
        <p class="compare-scenario-status" id="cb-preset-summary" role="status" aria-live="polite"></p>
      </div>
    </div>

    <div class="cb-grid">
      <form class="panel" id="cb-form" onsubmit="return false" aria-label="CrawlVet configuration controls">
        <div class="cb-section">
          <h3>Profile &amp; Policy</h3>
          <div class="cb-two-col">
            <div class="field">
              <label class="field-label" for="cb-profile">Profile</label>
              <select id="cb-profile">
                <option value="auto">auto</option>
                <option value="saas">saas</option>
                <option value="publisher">publisher</option>
                <option value="docs">docs</option>
                <option value="ci">ci (defaults failOn: fail)</option>
              </select>
            </div>
            <div class="field">
              <label class="field-label" for="cb-fail-on">policy.failOn</label>
              <select id="cb-fail-on">
                <option value="never">never</option>
                <option value="warn">warn</option>
                <option value="fail">fail</option>
                <option value="regression">regression</option>
              </select>
            </div>
          </div>
          <div class="field">
            <label class="field-label" for="cb-coverage-loss">policy.coverageLoss</label>
            <select id="cb-coverage-loss">
              <option value="warn">warn (fail regression gate when coverage is lost)</option>
              <option value="ignore">ignore (tolerate WAF/timeout coverage loss)</option>
            </select>
          </div>
        </div>

        <div class="cb-section">
          <h3>Paths &amp; Canonical Host</h3>
          <div class="field">
            <label class="field-label" for="cb-canonical-host">expect.canonicalHost <span class="field-hint">lowercase bare hostname</span></label>
            <input id="cb-canonical-host" type="text" placeholder="example.com" spellcheck="false" autocomplete="off">
          </div>
          <div class="cb-two-col">
            <div class="field">
              <label class="field-label" for="cb-critical-paths">criticalPaths <span class="field-hint">1–3 same-origin paths</span></label>
              <textarea id="cb-critical-paths" class="textarea-sm" rows="3" spellcheck="false"></textarea>
            </div>
            <div class="field">
              <label class="field-label" for="cb-indexable-paths">expect.indexablePaths <span class="field-hint">subset of criticalPaths</span></label>
              <textarea id="cb-indexable-paths" class="textarea-sm" rows="3" spellcheck="false"></textarea>
            </div>
          </div>
        </div>

        <div class="cb-section">
          <h3>10-Bot <code>expect.robots</code></h3>
          <p class="small muted" style="margin-bottom: 0.6rem">Leave unset to omit from config, or enforce <code>allow</code>, <code>disallow</code>, or <code>observe</code> per canonical bot token.</p>
          <div class="cb-robot-grid" id="cb-robots-grid"></div>
        </div>

        <div class="cb-section">
          <h3>Required <code>expect.adsTxt.requiredLines</code></h3>
          <div class="field">
            <label class="field-label" for="cb-ads-lines">IAB seller lines <span class="field-hint">one per line</span></label>
            <textarea id="cb-ads-lines" class="textarea-sm" rows="3" placeholder="google.com, pub-4829173056182947, DIRECT, f08c47fec0942fa0" spellcheck="false"></textarea>
            <p class="field-hint" id="cb-ads-hint"></p>
          </div>
        </div>

        <div class="cb-section">
          <div class="result-head" style="margin-bottom: 0.4rem">
            <h3 style="margin: 0">Reasoned <code>ignore[]</code></h3>
            <button class="btn btn-small" type="button" id="cb-add-ignore">+ Add ignore rule</button>
          </div>
          <div id="cb-ignore-list"></div>
        </div>

        <div class="cb-section">
          <h3>CI Workflow &amp; Report Branding</h3>
          <div class="cb-two-col">
            <div class="field">
              <label class="field-label" for="cb-ci-mode">Workflow style</label>
              <select id="cb-ci-mode">
                <option value="loopback-preview">Loopback PR Preview</option>
                <option value="static-dir">Static Build Dir (./dist)</option>
                <option value="live-url">Live URL Check</option>
                <option value="scheduled-diff">Scheduled Diff (actions/cache@v5)</option>
              </select>
            </div>
            <div class="field">
              <label class="field-label" for="cb-ci-target">Target URL or ./dist</label>
              <input id="cb-ci-target" type="text" spellcheck="false" autocomplete="off">
            </div>
          </div>
          <div class="field">
            <label class="field-label" for="cb-ci-base-url">base-url <span class="field-hint">used for static build dir checks</span></label>
            <input id="cb-ci-base-url" type="text" placeholder="https://example.com" spellcheck="false" autocomplete="off">
          </div>
          <div class="cb-two-col">
            <div class="field">
              <label class="field-label" for="cb-ci-title">Report --title <span class="field-hint">optional</span></label>
              <input id="cb-ci-title" type="text" placeholder="Client Release Audit">
            </div>
            <div class="field">
              <label class="field-label" for="cb-ci-notes">Report --notes <span class="field-hint">optional</span></label>
              <input id="cb-ci-notes" type="text" placeholder="After template deploy">
            </div>
          </div>
          <div class="cb-checkbox-group">
            <label class="compare-check-label" for="cb-ci-allow-local">
              <input id="cb-ci-allow-local" type="checkbox">
              <span><code>allow-local: 'true'</code> (loopback preview server only; never written into config JSON)</span>
            </label>
            <label class="compare-check-label" for="cb-ci-comment-pr">
              <input id="cb-ci-comment-pr" type="checkbox">
              <span><code>comment-on-pr: 'true'</code> (opt-in PR summary comment; adds <code>pull-requests: write</code>)</span>
            </label>
            <label class="compare-check-label" for="cb-ci-sarif">
              <input id="cb-ci-sarif" type="checkbox">
              <span>Upload SARIF 2.1.0 to GitHub Code Scanning (adds <code>security-events: write</code>)</span>
            </label>
          </div>
        </div>
      </form>

      <div class="panel">
        <div class="cb-validation" id="cb-validation" role="status" aria-live="polite"></div>

        <div class="tabs" data-tabs style="margin-top: 0">
          <div class="tablist" role="tablist" aria-label="Generated configuration outputs">
            <button class="tab" type="button" role="tab" id="tab-cb-json" aria-controls="panel-cb-json" aria-selected="true" tabindex="0">crawlvet.config.json</button>
            <button class="tab" type="button" role="tab" id="tab-cb-yaml" aria-controls="panel-cb-yaml" aria-selected="false" tabindex="-1">.github/workflows/crawlvet.yml</button>
            <button class="tab" type="button" role="tab" id="tab-cb-cli" aria-controls="panel-cb-cli" aria-selected="false" tabindex="-1">CLI Command</button>
          </div>

          <div class="tabpanel" role="tabpanel" id="panel-cb-json" aria-labelledby="tab-cb-json" style="padding: 0.9rem">
            <div data-copy-wrap>
              <div class="tool-actions" style="margin-top: 0">
                <button class="btn btn-primary btn-small" type="button" data-copy-target="#cb-copy-json-val">Copy JSON</button>
                <button class="btn btn-small" type="button" id="cb-download-json">Download crawlvet.config.json</button>
              </div>
              <p class="copy-status" role="status" aria-live="polite"></p>
            </div>
            <pre><code id="cb-out-json"></code></pre>
            <textarea id="cb-copy-json-val" hidden aria-hidden="true" tabindex="-1"></textarea>
          </div>

          <div class="tabpanel" role="tabpanel" id="panel-cb-yaml" aria-labelledby="tab-cb-yaml" hidden style="padding: 0.9rem">
            <div data-copy-wrap>
              <div class="tool-actions" style="margin-top: 0">
                <button class="btn btn-primary btn-small" type="button" data-copy-target="#cb-copy-yaml-val">Copy Workflow YAML</button>
                <button class="btn btn-small" type="button" id="cb-download-yaml">Download crawlvet.yml</button>
              </div>
              <p class="copy-status" role="status" aria-live="polite"></p>
            </div>
            <pre><code id="cb-out-yaml"></code></pre>
            <textarea id="cb-copy-yaml-val" hidden aria-hidden="true" tabindex="-1"></textarea>
          </div>

          <div class="tabpanel" role="tabpanel" id="panel-cb-cli" aria-labelledby="tab-cb-cli" hidden style="padding: 0.9rem">
            <div data-copy-wrap>
              <div class="tool-actions" style="margin-top: 0">
                <button class="btn btn-primary btn-small" type="button" data-copy-target="#cb-copy-cli-val">Copy CLI Command</button>
              </div>
              <p class="copy-status" role="status" aria-live="polite"></p>
            </div>
            <pre><code id="cb-out-cli"></code></pre>
            <textarea id="cb-copy-cli-val" hidden aria-hidden="true" tabindex="-1"></textarea>
          </div>
        </div>
      </div>
    </div>

    <script defer src="${link('/assets/config-builder.js')}"></script>
  </section>

  <section aria-labelledby="cb-faq-title" class="faq">
    <span class="eyebrow">Config &amp; CI FAQ</span>
    <h2 id="cb-faq-title">Security and schema guarantees</h2>
    ${CONFIG_BUILDER_FAQ.map(
      (item) => `<details><summary>${esc(item.q)}</summary><p>${esc(item.a)}</p></details>`,
    ).join('\n    ')}
  </section>`,
  };
}

function playbooksBody() {
  const playbooks = getAllPlaybooks();
  const platformLabels = { generic: 'Generic', wordpress: 'WordPress', cloudflare: 'Cloudflare' };
  const platformOrder = ['generic', 'wordpress', 'cloudflare'];

  const domainButtons = DOMAIN_FILTERS.map(
    (entry, index) =>
      `<button class="filter-btn" type="button" data-domain-filter="${esc(entry.value)}" aria-pressed="${index === 0 ? 'true' : 'false'}">${esc(entry.label)}</button>`,
  ).join('\n          ');

  const platformButtons = platformOrder
    .map(
      (platform, index) =>
        `<button class="filter-btn" type="button" data-platform-filter="${platform}" aria-pressed="${index === 0 ? 'true' : 'false'}">${platformLabels[platform]}</button>`,
    )
    .join('\n          ');

  const cards = playbooks
    .map((playbook) => {
      const weighted = [
        `#${playbook.checkId}`,
        playbook.key,
        playbook.title,
        playbook.domain,
        playbook.why,
        playbook.expectedSignal,
        playbook.rollback,
        ...playbook.steps.map((step) => step.text),
      ]
        .join(' ')
        .toLowerCase();
      const steps = platformOrder
        .map((platform) => {
          const step = playbook.steps.find((entry) => entry.platform === platform);
          if (!step) return '';
          return `<div class="playbook-step" data-platform-step="${platform}"><span class="step-platform">${platformLabels[platform]}</span>${esc(step.text)}</div>`;
        })
        .join('\n        ');
      return `<article class="playbook-card" id="check-${playbook.checkId}" data-playbook data-domain="${esc(playbook.domain)}" data-search="${esc(weighted)}">
        <div class="playbook-head">
          <span class="playbook-id">#${playbook.checkId}</span>
          <h3>${esc(playbook.title)}</h3>
        </div>
        <div class="playbook-meta">
          <span class="pill">${esc(playbook.domain)}</span>
          <span class="pill">key: ${esc(playbook.key)}</span>
          <span class="pill">Re-check T+${playbook.verificationDays}</span>
        </div>
        <p class="playbook-why">${esc(playbook.why)}</p>
        ${steps}
        <div class="playbook-details">
          <p><strong>Expected signal:</strong> ${esc(playbook.expectedSignal)}</p>
          <p class="playbook-rollback"><strong>Rollback:</strong> ${esc(playbook.rollback)}</p>
        </div>
      </article>`;
    })
    .join('\n      ');

  const itemList = playbooks.map((playbook) => ({
    '@type': 'ListItem',
    position: playbook.checkId,
    name: `${playbook.checkId}. ${playbook.title}`,
    url: `${canonical('/playbooks/')}#check-${playbook.checkId}`,
  }));

  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'TechArticle',
        headline: 'CrawlVet fix playbooks — all 20 checks',
        description:
          'Filterable reference of all 20 CrawlVet checks with WordPress, Cloudflare and generic fix steps, expected re-check signals and rollback hints.',
        dateModified: LAST_MOD,
        author: { '@type': 'Organization', name: 'CrawlVet' },
        publisher: { '@type': 'Organization', name: 'CrawlVet' },
        mainEntityOfPage: canonical('/playbooks/'),
        url: canonical('/playbooks/'),
      },
      { '@type': 'ItemList', numberOfItems: playbooks.length, itemListElement: itemList },
      breadcrumbList([
        ['Home', '/'],
        ['Playbooks', '/playbooks/'],
      ]),
    ],
  };

  return {
    jsonLd,
    body: `<section>
    <span class="eyebrow">Reference</span>
    <h1>20 checks. 20 rollback-ready playbooks.</h1>
    <p class="lede">${esc(PLAYBOOKS_DIRECT_ANSWER)}</p>
    <div class="filters">
      <label class="field-label" for="playbook-search">Search checks and playbooks</label>
      <input id="playbook-search" type="search" data-playbook-search placeholder="Search by id, key, title, step or symptom…" autocomplete="off" spellcheck="false">
      <div class="filter-row" role="group" aria-label="Filter by domain">
        ${domainButtons}
      </div>
      <div class="filter-row" role="group" aria-label="Choose platform steps">
        ${platformButtons}
      </div>
      <p class="small muted" data-playbook-count aria-live="polite">${playbooks.length} of ${playbooks.length} playbooks shown</p>
    </div>
    <noscript><div class="callout">Search and filters need JavaScript. Every playbook is still listed below with all platform steps visible.</div></noscript>
    <div data-playbook-list>
      ${cards}
    </div>
    <p class="empty-state" data-playbook-empty hidden>No playbooks match that filter. Clear the search or choose All domains.</p>
  </section>

  <section class="prose" aria-labelledby="playbooks-note-title">
    <h2 id="playbooks-note-title">How to use a playbook</h2>
    <p>Run <code>npx crawlvet@1.0.0 check &lt;url&gt; --explain</code> or open the Diff Explorer in <a href="${link('/compare/')}"><code>/compare/</code></a>, find the matching check id here, apply one change at a time, then re-check inside the stated verification window. Each playbook ends with a rollback step so a change can be reverted without guesswork.</p>
    <h3>CLI equivalent</h3>
    <div data-copy-wrap>
      <div class="copy-box">
        <code>npx crawlvet@1.0.0 playbook all --format markdown</code>
        <button class="btn btn-small" type="button" data-copy-value="npx crawlvet@1.0.0 playbook all --format markdown">Copy</button>
      </div>
      <p class="copy-status" role="status" aria-live="polite"></p>
    </div>
    <p class="small muted">Fetch a single check with <code>npx crawlvet@1.0.0 playbook &lt;id|key&gt; --format markdown</code>, or call the read-only MCP tool <code>get_fix_playbook</code> with <code>checkId</code> 1–20.</p>
  </section>`,
  };
}

function studyBody() {
  const defectTable = buildDefectTable();
  const downloadEntries = [
    ['bucket-survival.csv', 'Chart 1 — bucket survival and WAF-class rate'],
    ['cdn-survival-ab.csv', 'Chart 2 — CDN-by-CDN survival A/B (v2 vs v3)'],
    ['robots-10-bot-disallow.csv', 'Chart 3 — 10-bot robots.txt disallow rate'],
    ['llms-txt-and-402.csv', 'Chart 4 — /llms.txt and HTTP 402 adoption'],
    ['timing-breakdown.csv', 'Chart 5a — TTFB timing quantiles and handshake share'],
    ['defect-prevalence.csv', 'Chart 5b — defect prevalence tiers'],
  ];
  const downloads = downloadEntries
    .map(
      ([file, description]) =>
        `<li><a href="${link(`/study/data/${file}`)}" download>${esc(file)}<span>${esc(description)}</span></a></li>`,
    )
    .join('\n        ');

  const csvDownloads = downloadEntries.length;

  const bibtexCitation = `@software{crawlvet_2026,
  author       = {shivammodiin and {CrawlVet Contributors}},
  title        = {{CrawlVet: Polite, SSRF-Safe Technical Site Checker and December 26, 2026 200-Site Non-JS Crawler Study}},
  version      = {1.0.0},
  year         = {2026},
  month        = dec,
  license      = {MIT},
  url          = {${canonical('/study/200-site-crawler-report/')}},
  repository   = {${REPO_URL}}
}`;

  const plainCitation = `CrawlVet Contributors (2026). CrawlVet (v1.0.0) and December 26, 2026 200-Site Aggregate Non-JS Crawler Study (Tranco ZZ79G, n=200). MIT License. ${canonical('/study/200-site-crawler-report/')} · ${REPO_URL}`;

  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'TechArticle',
        headline:
          '200-Site Crawler Report: llms.txt Is a SaaS Habit. WAF Blocks Are an E-Commerce Habit.',
        description:
          'Aggregate-only December 26, 2026 study of 200 Tranco-ranked sites covering /llms.txt adoption, WAF-class blocks, robots.txt AI-bot rules, Cloudflare A/B survival, timing quantiles and defect prevalence.',
        datePublished: '2026-12-26',
        dateModified: LAST_MOD,
        author: { '@type': 'Organization', name: 'CrawlVet', url: canonical('/') },
        publisher: { '@type': 'Organization', name: 'CrawlVet', url: canonical('/') },
        mainEntityOfPage: canonical('/study/200-site-crawler-report/'),
        url: canonical('/study/200-site-crawler-report/'),
      },
      {
        '@type': 'Dataset',
        name: 'CrawlVet 200-site aggregate crawler study (December 26, 2026)',
        description:
          'Six aggregate CSV datasets sampled from Tranco daily list ZZ79G (2026-12-25, ranks #503-#98,883): bucket survival, CDN survival A/B, 10-bot robots.txt disallow rates, /llms.txt and HTTP 402 adoption, TTFB timing breakdown, and defect prevalence.',
        version: '1.0.0',
        license: 'https://opensource.org/licenses/MIT',
        isAccessibleForFree: true,
        temporalCoverage: '2026-12-26',
        datePublished: '2026-12-26',
        dateModified: LAST_MOD,
        measurementTechnique:
          'Bounded read-only non-JS HTTP GET crawl from a single workstation IP (max 10 requests/site in v2 Node 24 undici baseline; max 3 requests/site in v3 Python 3.13 http.client probe with Accept + Accept-Language); aggregate counts only with zero third-party domains named.',
        variableMeasured: [
          'HTTP 200 survival rate by cohort (v2 vs v3)',
          'WAF-class 403/429/202 rate by cohort and CDN',
          '10-bot robots.txt disallow rate (all parsed vs publishers)',
          '/llms.txt valid Markdown adoption and HTTP 402 rate',
          'DNS+TCP+TLS handshake share and post-TLS server TTFB quantiles (p50/p75/p90)',
          'Overlapping technical defect prevalence tiers',
        ],
        citation: plainCitation,
        sameAs: [`${REPO_URL}/tree/main/site/data`, `${REPO_URL}/blob/main/CITATION.cff`],
        creator: { '@type': 'Organization', name: 'CrawlVet', url: canonical('/') },
        distribution: [
          'bucket-survival.csv',
          'cdn-survival-ab.csv',
          'robots-10-bot-disallow.csv',
          'llms-txt-and-402.csv',
          'timing-breakdown.csv',
          'defect-prevalence.csv',
        ].map((file) => ({
          '@type': 'DataDownload',
          name: file,
          encodingFormat: 'text/csv',
          contentUrl: `${BASE_URL}/study/data/${file}`,
        })),
      },
      {
        '@type': 'FAQPage',
        mainEntity: STUDY_FAQ.map((item) => ({
          '@type': 'Question',
          name: item.q,
          acceptedAnswer: { '@type': 'Answer', text: item.a },
        })),
      },
      breadcrumbList([
        ['Home', '/'],
        ['200-site crawler report', '/study/200-site-crawler-report/'],
      ]),
    ],
  };

  return {
    jsonLd,
    body: `<article class="study-layout">
    <header class="study-header">
      <span class="eyebrow">Aggregate study · December 26, 2026 · 200 sites</span>
      <h1>200-Site Crawler Report: llms.txt Is a SaaS Habit. WAF Blocks Are an E-Commerce Habit.</h1>
      <p class="lede">${esc(STUDY_DIRECT_ANSWER)}</p>
      <div class="stat-grid">
        <div class="stat"><span class="stat-value">200</span><span class="stat-label">sites in four 50-site cohorts</span></div>
        <div class="stat"><span class="stat-value">183</span><span class="stat-label">reachable hosts in v3</span></div>
        <div class="stat"><span class="stat-value">64/200</span><span class="stat-label">valid Markdown at /llms.txt (32.0%)</span></div>
        <div class="stat"><span class="stat-value">42/200</span><span class="stat-label">WAF-class in v3 (21.0%)</span></div>
        <div class="stat"><span class="stat-value">0/200</span><span class="stat-label">HTTP 402 or crawler-pricing headers</span></div>
      </div>
      <p class="small muted">Strictly aggregate-only. Zero individual third-party domain names appear anywhere in this report or its datasets.</p>
    </header>

    <section class="prose" aria-labelledby="tldr-title">
      <h2 id="tldr-title">TL;DR: five empirical takeaways</h2>
      <ul>
        <li><strong>/llms.txt adoption is sharply segmented, not universal:</strong> 35/50 (70.0%) of SaaS/dev-docs sites served valid Markdown at /llms.txt, versus 14/50 (28.0%) e-commerce, 8/50 (16.0%) random long-tail and 7/50 (14.0%) publishers (64/200 = 32.0% overall).</li>
        <li><strong>WAF-class responses hit e-commerce hardest:</strong> 23/50 (46.0%; 47.92% of reachable) e-commerce sites returned a WAF-class status (403/429/202) to an honest non-JS HTTP GET, versus 2/50 (4.0%) of SaaS sites, 10/50 (20.0%) publishers and 7/50 (14.0%) long-tail (42/200 = 21.0% overall; 22.95% of 183 reachable).</li>
        <li><strong>HTTP 402 Pay-Per-Crawl was absent at the homepage layer:</strong> 0/200 (0.0%) returned HTTP 402, 0/200 returned crawler-price, crawler-exact-price or PAYMENT-REQUIRED headers, and 0/200 returned Content-Signal headers.</li>
        <li><strong>Publishers separate training bots from search bots in robots.txt:</strong> across 46 parsed publisher robots.txt files, CCBot was disallowed by 23 (50.0%) and ClaudeBot by 20 (43.48%), versus PerplexityBot at 11 (23.91%), OAI-SearchBot and ChatGPT-User at 2 (4.35%), and Googlebot / AdsBot-Google / Mediapartners-Google at 0 (0.0%).</li>
        <li><strong>Adding Accept + Accept-Language did not lift Cloudflare survival:</strong> across 85 Cloudflare-fronted sites, clean HTTP 200 responses moved from 57/85 (67.06%) to 56/85 (65.88%) — net −1 site (−1.18 percentage points). Only 1/200 sites overall moved directly from a WAF status to 200 (an Akamai-fronted site).</li>
      </ul>

      <h2 id="method-title">Method</h2>
      <p>On December 26, 2026, we ran a bounded, read-only, aggregate-only crawl of 200 public websites drawn from Tranco daily list ZZ79G (created December 25, 2026; ranks #503–#98,883). The sample held four 50-site cohorts: curated publishers (A), curated SaaS and developer-docs sites (B), curated e-commerce storefronts and directories (C), and a seeded random draw of long-tail sites ranked #25,000–#100,000 (D). Every request came from a single workstation IP, used an honest non-JS HTTP client user agent, executed no JavaScript, obeyed robots.txt on the baseline checker pass, and stayed capped at ≤10 requests per domain. Zero individual domains are named in this report.</p>
      <p>We ran two passes: a baseline checker pass (v2, sending user-agent and accept-encoding) and a targeted probe pass (v3, adding standard Accept and Accept-Language headers while requesting /robots.txt, /, and /llms.txt with a ≥1.05 s gap per host).</p>

      <h2 id="finding-1-title">Finding 1: /llms.txt tracks developer-facing sites, not the open web</h2>
      <p>Overall, 64/200 (32.0%) of requests to /llms.txt returned HTTP 200 with valid Markdown (# heading or Markdown list line, not HTML). Behind that average sits a 5× segment gap: 35/50 (70.0%) of SaaS/dev-docs sites published valid Markdown, compared to 14/50 (28.0%) of e-commerce sites, 8/50 (16.0%) of random long-tail sites, and 7/50 (14.0%) of publishers.</p>
      <p>Across the full sample, the most common response at /llms.txt was HTTP 404 (74/200, 37.0%), followed by valid Markdown (64, 32.0%), WAF or rate-limit responses (30, 15.0%), network/TLS errors (17, 8.5%), HTML soft-404s (9, 4.5%), and other HTTP/non-HTML responses (6, 3.0%). Only 6/138 (4.35%) of v3-200 homepages included an HTML link or reference to /llms.txt. Existence and formatting alone do not show whether any model consumes the file or whether it alters retrieval.</p>

      <h2 id="finding-2-title">Finding 2: e-commerce blocks non-JS clients nearly half the time</h2>
      <p>In the v3 pass, 138/200 (69.0% of all 200; 75.41% of 183 reachable hosts) returned HTTP 200. Forty-two sites (21.0% of 200; 22.95% of 183 reachable) returned a WAF-class status (37 × 403, 3 × 429, 2 × 202), 17 failed at DNS/TLS/timeout/SSRF checks (13 of them in Bucket D), and 3 returned another HTTP status (400/404/405).</p>
      <p>Segment variance was stark: 23/50 (46.0%; 47.92% of 48 reachable) e-commerce sites returned WAF-class responses, versus 10/50 (20.0%) publishers, 7/50 (14.0%) long-tail sites, and just 2/50 (4.0%) SaaS/dev-docs sites (47/50 = 94.0% clean HTTP 200). HTTP status codes describe what one honest non-JS client received; they do not establish operator intent or full bot-management policy.</p>

      <h2 id="finding-3-title">Finding 3: HTTP 402 and crawl-pricing headers were absent</h2>
      <p>Despite heavy industry discussion around paid-crawl protocols in late 2026, 0/200 (0.0%) sites returned HTTP 402, 0/200 exposed crawler-price, crawler-exact-price or PAYMENT-REQUIRED headers, and 0/200 sent Content-Signal headers on the homepage pass. Absence in a single non-JS homepage pass does not show that closed-beta programs do not exist — it sets a factual baseline at the public homepage layer as of December 26, 2026.</p>

      <h2 id="finding-4-title">Finding 4: robots.txt distinguishes training agents from search agents</h2>
      <p>We successfully parsed 158 robots.txt states (155 parsed 200s, 1 empty 200, 2 404 allow-all); the remaining 42 (21.0%) were UNKNOWN (21 WAF-blocked, 16 errors, 5 other/HTML).</p>
      <p>Across all 158 parsed files, disallow rates climbed sharply from search/ad bots to training crawlers: Googlebot 1 (0.63%), AdsBot-Google 1 (0.63%), Mediapartners-Google 3 (1.90%), OAI-SearchBot 3 (1.90%), ChatGPT-User 5 (3.16%), PerplexityBot 14 (8.86%), Google-Extended 19 (12.03%), GPTBot 23 (14.56%), ClaudeBot 27 (17.09%), and CCBot 32 (20.25%).</p>
      <p>Among the 46 parsed publisher files, the split was sharper: CCBot 23 (50.0%), ClaudeBot 20 (43.48%), GPTBot 14 (30.43%), Google-Extended 12 (26.09%), and PerplexityBot 11 (23.91%), while OAI-SearchBot and ChatGPT-User sat at 2 (4.35%) and Google's search/ad bots sat at 0 (0.0%). This pattern is consistent with publishers separating training crawlers from referral-oriented search crawlers, though 46 is a small denominator and rules alone do not prove editorial strategy.</p>

      <h2 id="finding-5-title">Finding 5: adding Accept + Accept-Language barely moved survival — and did not help Cloudflare</h2>
      <p>Overall HTTP 200 survival rose from 133/200 (66.5%) in v2 to 138/200 (69.0%) in v3 (+2.5 pts). Paired site-by-site inspection showed the real story: 129 were 200 in both passes, 39 were WAF-blocked in both passes, and only 1/200 sites moved directly from a WAF status to 200 (an Akamai-fronted e-commerce site, 403 → 200). The remaining net lift came from 6 error/timeout recoveries and 2 robots.txt gating differences (v3 did not enforce robots.txt on /), offset by 4 regressions (1 Cloudflare 200 → 429, 2 CloudFront 200 → 202, 1 timeout).</p>
      <p>On the 85 Cloudflare-fronted sites, clean 200 survival went from 57/85 (67.06%) to 56/85 (65.88%) — net −1 site (−1.18 percentage points). Header hygiene does not bypass edge reputation, ASN, TLS-fingerprint or JavaScript challenges.</p>

      <h2 id="else-title">What else we measured</h2>
      <p>Across the 133 v2-observed HTTP 200 sites, 44 (33.08%) carried at least one strict Tier-1 technical defect (21 broken declared sitemaps, 14 redirect/HTTP-canonicalization warnings, 4 unexpected noindex, 2 sampled non-200 pages, 1 search/ad bot block, 1 redirect loop, plus malformed/unparseable sitemaps); adding malformed/FAIL ads.txt moved that count to 50/133 (37.59%), and broad plumbing (including missing HSTS and OG/schema issues) reached 84/133 (63.16%). These are descriptive hygiene observations that overlap across sites, not predictions of traffic, ranking or revenue.</p>
      <p>Equally important, auditing our own crawler kept us honest: 197/200 reports had partial coverage (3 complete), 94/200 (47.0%) hit our 10-request cap, and 38.94% (206/529 strict) to 49.72% (263/529 broad) of raw warnings were noise — led by 133 ads.txt warnings on sites with no detected ad scripts (0 on monetized sites!), 36 missing/empty robots.txt warnings, 15 WAF 403/429 status warnings, 12 optional-lastmod sitemap warnings, and 8 latency false positives where connection setup (DNS + TCP + TLS, median 38.4% of total TTFB!) pushed total time past 800 ms while server time after TLS stayed below 800 ms.</p>
    </section>

    <section aria-labelledby="charts-title">
      <h2 id="charts-title">Measured data</h2>
      <p class="lede">All five WCAG 2.2 AA charts and the defect table below are rendered at build time from the exact CSV datasets in <code>site/data/</code>.</p>
      <div class="grid">
        ${buildBucketChart()}
        ${buildCdnChart()}
        ${buildBotsChart()}
        ${buildLlmsChart()}
        ${buildTimingChart()}
      </div>
      <h3 style="margin-top: 1.6rem">Defect prevalence (n=133 v2-observed HTTP 200)</h3>
      ${defectTable}
    </section>

    <section class="prose" aria-labelledby="limits-title">
      <h2 id="limits-title">Honest methodology and limitations</h2>
      <ul>
        <li><strong>Sample frame:</strong> 200 public sites drawn from Tranco list ZZ79G (2026-12-25, ranks #503–#98,883, filterPLD: on). Buckets A/B/C (50 each) were curated commercial domains verified inside Tranco; Bucket D (50) was a seeded random draw from #25,000–#100,000 after excluding adult, gambling, piracy, crypto, gov/mil/edu, banking/auth and infrastructure hosts.</li>
        <li><strong>Client and politeness:</strong> honest non-JS HTTP client, HTTP GET without JavaScript execution, no cookies, no rendered DOM, one workstation IP, point-in-time snapshot on December 26, 2026 UTC. v2 used ≤10 requests/domain (1,627 total, mean 8.1, 94/200 hit cap 10); v3 used ≤3 GETs/domain (/robots.txt, /, /llms.txt) with a ≥1.05 s per-host gap.</li>
        <li><strong>Two-stack caveat:</strong> v2 ran on Node 24 + undici; v3 ran on Python 3.13 http.client + ssl and did not gate / on robots.txt. Therefore the +2.5 pt overall difference (66.5% → 69.0%) reflects headers, stack/TLS differences, timing and 2 robots-gating flips — not pure header causality.</li>
        <li><strong>Known limits:</strong> 17 v3 fetch errors (13 in Bucket D); 197/200 partial reports; 42/200 robots.txt UNKNOWN; 38.94%–49.72% attributed noise in v2 raw warnings; static HTML blindness (c10 93.0% UNKNOWN, c19 95.5% UNKNOWN). No revenue, ranking, traffic or intent claims are made.</li>
        <li><strong>Zero shaming:</strong> aggregate statistics only. No third-party domain is named, ranked or criticized.</li>
      </ul>

      <h2 id="open-questions-title">Open questions for further measurement</h2>
      <ol>
        <li>Does a valid /llms.txt measurably change retrieval quality or citation rates under controlled queries?</li>
        <li>Which CI/origin-executed audits close the 46% e-commerce and 20% publisher WAF visibility gaps cleanly?</li>
        <li>How quickly (if at all) will HTTP 402 and Content-Signal move past closed pilots in 2027?</li>
      </ol>
    </section>

    <section aria-labelledby="citation-title">
      <h2 id="citation-title">Cite this study</h2>
      <p class="muted">Copy citation metadata sourced directly from repo-root <code>CITATION.cff</code>.</p>
      <div class="tabs" data-tabs>
        <div class="tablist" role="tablist" aria-label="Citation formats">
          <button class="tab" type="button" role="tab" id="tab-cite-bibtex" aria-controls="panel-cite-bibtex" aria-selected="true" tabindex="0">BibTeX</button>
          <button class="tab" type="button" role="tab" id="tab-cite-cff" aria-controls="panel-cite-cff" aria-selected="false" tabindex="-1">CITATION.cff</button>
          <button class="tab" type="button" role="tab" id="tab-cite-plain" aria-controls="panel-cite-plain" aria-selected="false" tabindex="-1">Plain Text</button>
        </div>
        <div class="tabpanel" role="tabpanel" id="panel-cite-bibtex" aria-labelledby="tab-cite-bibtex">
          <div data-copy-wrap>
            <div class="copy-box">
              <pre><code>${esc(bibtexCitation)}</code></pre>
              <button class="btn btn-small" type="button" data-copy-value="${esc(bibtexCitation)}">Copy BibTeX</button>
            </div>
            <p class="copy-status" role="status" aria-live="polite"></p>
          </div>
        </div>
        <div class="tabpanel" role="tabpanel" id="panel-cite-cff" aria-labelledby="tab-cite-cff" hidden>
          <div data-copy-wrap>
            <div class="copy-box">
              <pre><code>${esc(citationCffText)}</code></pre>
              <button class="btn btn-small" type="button" data-copy-value="${esc(citationCffText)}">Copy CITATION.cff</button>
            </div>
            <p class="copy-status" role="status" aria-live="polite"></p>
          </div>
        </div>
        <div class="tabpanel" role="tabpanel" id="panel-cite-plain" aria-labelledby="tab-cite-plain" hidden>
          <div data-copy-wrap>
            <div class="copy-box">
              <pre><code>${esc(plainCitation)}</code></pre>
              <button class="btn btn-small" type="button" data-copy-value="${esc(plainCitation)}">Copy Plain Text</button>
            </div>
            <p class="copy-status" role="status" aria-live="polite"></p>
          </div>
        </div>
      </div>
    </section>

    <section aria-labelledby="downloads-title">
      <h2 id="downloads-title">Download the aggregate datasets</h2>
      <p class="muted">Six CSV files — the exact source for every chart above. Aggregate-only; no individual domains.</p>
      <ul class="download-list">
        ${downloads}
      </ul>
      <p class="small muted">${csvDownloads} datasets · dated December 26, 2026 · generated from verified aggregate counts.</p>
    </section>

    <section aria-labelledby="study-faq-title" class="faq">
      <span class="eyebrow">Study FAQ</span>
      <h2 id="study-faq-title">Methodology questions</h2>
      ${STUDY_FAQ.map(
        (item) => `<details><summary>${esc(item.q)}</summary><p>${esc(item.a)}</p></details>`,
      ).join('\n      ')}
    </section>
  </article>`,
  };
}

function mdRouteFor(routePath) {
  return routePath === '/' ? '/index.md' : `${routePath}index.md`;
}

function buildHomeMarkdown() {
  const faqLines = HOME_FAQ.map((item) => `### ${item.q}\n\n${item.a}`).join('\n\n');
  const personaLines = PERSONAS.map(
    (p) =>
      `### ${p.label} — ${p.title}\n\n\`\`\`bash\n${p.command}\n\`\`\`\n\n${p.outcome.map((line) => `- ${line}`).join('\n')}`,
  ).join('\n\n');
  return `# CrawlVet

> ${HOME_DIRECT_ANSWER}

Canonical HTML: ${canonical('/')}
Markdown index: ${canonical('/llms.txt')}
Source repository: ${REPO_URL}

## Quickstart

\`\`\`bash
npx crawlvet@1.0.0 check https://example.com
npx crawlvet@1.0.0 check ./dist --base-url https://example.com
npx crawlvet@1.0.0 init --profile saas
npx crawlvet@1.0.0 diff before.json after.json --fail-on regression --format html --out diff.html
npx crawlvet@1.0.0 diff https://staging.example.com https://example.com --allow-target-mapping
\`\`\`

## Packages and directories

${DISTRIBUTION.map(([label, url]) => `[${label}](${url})`).join(' · ')}

## Key facts

- 20 deterministic checks (\`v3\`, SARIF \`CV001\`–\`CV020\`)
- 10-bot \`robots.txt\` matrix (\`search_ad\`, \`ai_search\`, \`ai_training\`) with \`--explain\` rule/line traces
- Optional non-scored \`/llms.txt\` classification (Google Search ignores \`llms.txt\` for ranking)
- Offline static build audit (\`crawlvet check ./dist --base-url https://example.com\`, \`requestsUsed: 0\`)
- At most 10 physical GET requests per live run; no JavaScript execution, no cookies, zero telemetry
- Connect-time SSRF IP pinning; loopback requires CLI-only \`--allow-local\` (\`crawlvet-mcp\` rejects \`allowLocal\` with \`-32602\`)
- 6 strictly read-only MCP stdio tools (\`check_url\`, \`diff_reports\`, \`diff_urls\`, \`check_robots_ai\`, \`check_ads_txt\`, \`get_fix_playbook\`)
- Exit codes: \`0\` clean/below threshold · \`1\` runtime error · \`2\` usage/config error · \`3\` policy threshold triggered
- Node.js \`>=22.14.0\` · MIT license · free (\`₹0/month\`)

## Workflows

${personaLines}

## Offline browser workbench & Markdown twins

- Compare reports: ${canonical('/compare/')} (Markdown: ${canonical('/compare/index.md')})
- robots.txt 10-bot debugger: ${canonical('/robots-txt-checker/')} (Markdown: ${canonical('/robots-txt-checker/index.md')})
- ads.txt validator: ${canonical('/ads-txt-checker/')} (Markdown: ${canonical('/ads-txt-checker/index.md')})
- Config & CI Builder: ${canonical('/config-builder/')} (Markdown: ${canonical('/config-builder/index.md')})
- Fix playbooks (20 checks): ${canonical('/playbooks/')} (Markdown: ${canonical('/playbooks/index.md')})
- 200-site crawler report (Dec 26, 2026): ${canonical('/study/200-site-crawler-report/')} (Markdown: ${canonical('/study/200-site-crawler-report/index.md')})
- Sample portable HTML report: ${canonical('/examples/report.html')}

## Frequently Asked Questions

${faqLines}
`;
}

function buildCompareMarkdown() {
  const faqLines = COMPARE_FAQ.map((item) => `### ${item.q}\n\n${item.a}`).join('\n\n');
  return `# Inspect or Compare CrawlVet JSON Reports

> ${COMPARE_DIRECT_ANSWER}

Canonical HTML: ${canonical('/compare/')}

## Dual-mode browser workflow (zero uploads)

- **Single-report inspection:** drop 1 \`CheckReport\` v3 JSON file to inspect all 20 checks, 4 inline SVG visual charts, filterable Check Explorer, and all 4 client-side exports.
- **Two-file diff with auto-sort & Swap:** drop 2 JSON files together (older \`checkedAt\` → \`Before\`, newer → \`After\`), swap slots in one click, or enable cross-host prod-vs-staging comparison inline.
- **4 pure client-side exports (0 uploads):** Download Portable HTML, Download Diff/Report JSON, Copy PR/Slack Markdown, and Copy Plain-English Client Email.

## 5 embedded synthetic scenarios (no upload required)

- \`#example=accidental-noindex\` — Accidental noindex & canonical drift
- \`#example=wordpress-plugin-update\` — WordPress plugin update break (\`/ads.txt\` 404, off-origin canonical on \`/blog/spring-guide\`, 3-hop redirect, deferred GA4 → \`UNKNOWN\`; 5 regressions · 2 coverage lost · 13 unchanged)
- \`#example=migration-trap\` : Site migration traps (HTTP to HTTPS redirect loop, trailing-slash canonical drift to \`staging.example.test\`, wildcard \`robots.txt\` blocking Googlebot while \`AdsBot-Google\` ignores \`User-agent: *\`, and deferred analytics \`UNKNOWN\`)
- \`#example=coverage-lost\` — WAF challenge — coverage lost (shows why \`UNKNOWN\` is never a recovery)
- \`#example=clean-release\` — Clean deployment — zero regressions (20 unchanged checks)

## Encoding and file limits

- Accepts UTF-8, UTF-8 BOM (\`0xEF 0xBB 0xBF\`), UTF-16 LE BOM (\`0xFF 0xFE\`), and UTF-16 BE BOM (\`0xFE 0xFF\`) JSON files, including Windows PowerShell output.
- Hard limit: \`2.00 MiB\` per file enforced before parsing.
- Zero browser storage, zero cookies, zero network requests.

## CLI equivalents

\`\`\`bash
npx crawlvet@1.0.0 diff before.json after.json --fail-on regression --format html --out report.html
npx crawlvet@1.0.0 diff https://staging.example.com https://example.com --allow-target-mapping --title "Release Check" --notes "Staging vs prod" --format html --out diff.html
npx crawlvet@1.0.0 batch --reports ./reports --format html --title "Monthly Portfolio" --out portfolio.html
\`\`\`

## Transition classes

- \`REGRESSION\`: observed severity worsened, page field regressed, or bot flipped \`allow -> block\` (exit \`3\` on \`--fail-on regression\`).
- \`COVERAGE_LOST\`: observed status became \`UNKNOWN\` or \`NOT_APPLICABLE\`. Never treated as recovery; prior \`FAIL\` remains unresolved (exit \`3\` unless \`policy.coverageLoss: "ignore"\`).
- \`IMPROVEMENT\`: observed severity improved or bot flipped \`block -> allow\`.
- \`COVERAGE_GAINED\`: previously unobserved check is now observed. Never treated as improvement.
- \`NOT_COMPARABLE\`: schema, check-set, observation mode, or domain mismatch (use \`--allow-target-mapping\` intentionally for staging vs production).
- \`UNCHANGED\`: identical status before and after.

## Compare FAQ

${faqLines}

## Static-HTTP limits

Raw static HTTP snapshots only: no JavaScript execution, no cookies, max 10 GET requests per live CLI run.
`;
}

function buildRobotsMarkdown() {
  return `# robots.txt 10-Bot Policy Debugger

> ${ROBOTS_DIRECT_ANSWER}

Canonical HTML: ${canonical('/robots-txt-checker/')}

## Bots evaluated

- **Search & Ad (\`search_ad\`)**: \`Googlebot\`, \`AdsBot-Google\` (ignores \`*\` unless named explicitly), \`Mediapartners-Google\` (ignores \`*\` unless named explicitly). Only this group drives check \`#3\` verdicts.
- **AI Search (\`ai_search\`)**: \`OAI-SearchBot\`, \`ChatGPT-User\` (user-initiated fetch token), \`PerplexityBot\`
- **AI Training (\`ai_training\`)**: \`Google-Extended\` (product-use control token, not Search indexing), \`GPTBot\`, \`ClaudeBot\`, \`CCBot\`

## Rule semantics

- Exact product-token group takes precedence over \`*\`.
- \`AdsBot-Google\` and \`Mediapartners-Google\` ignore \`User-agent: *\` unless explicitly named.
- Longest matching pattern wins; \`Allow\` wins ties.
- \`$\` anchors end-of-path; \`*\` matches any run of characters; empty \`Disallow:\` allows all.
- Limits: \`512 KiB\`, \`20,000\` lines.

## CLI equivalents

\`\`\`bash
npx crawlvet@1.0.0 robots ./public/robots.txt --paths /,/blog,/api --explain --format markdown
cat ./public/robots.txt | npx crawlvet@1.0.0 robots - --paths /,/blog --explain --format json
\`\`\`

PowerShell BOM-safe stdin is supported automatically. See also fix playbook \`#3\`: ${canonical('/playbooks/index.md')}#check-3 and Config & CI Builder: ${canonical('/config-builder/index.md')}.
`;
}

function buildAdsMarkdown() {
  return `# ads.txt Validator

> ${ADS_DIRECT_ANSWER}

Canonical HTML: ${canonical('/ads-txt-checker/')}

## Structural rules checked

- Seller records: \`domain, account, DIRECT|RESELLER[, certificate]\` (bare seller hostname, no scheme/path/port).
- Google seller records: \`pub-\` followed by exactly 16 digits; placeholder IDs flagged.
- Directives recognized: \`CONTACT\`, \`OWNERDOMAIN\`, \`MANAGERDOMAIN\`, \`SUBDOMAIN\`, \`INVENTORYPARTNERDOMAIN\`.
- Detects duplicate seller records, conflicting relationships, and differing certification IDs with clickable line numbers.
- Limits: \`128 KiB\`, \`2,500\` lines; displays up to \`100\` issues.

## Scope caveat

Structural syntax lint only: does not fetch live bytes, execute JavaScript, or verify seller authorization, inventory ownership, or revenue.

## CLI equivalents

\`\`\`bash
npx crawlvet@1.0.0 ads ./public/ads.txt --format json
cat ./public/ads.txt | npx crawlvet@1.0.0 ads - --format markdown
\`\`\`

See also fix playbook \`#16\`: ${canonical('/playbooks/index.md')}#check-16 and Config & CI Builder: ${canonical('/config-builder/index.md')}.
`;
}

function buildConfigBuilderMarkdown() {
  const faqLines = CONFIG_BUILDER_FAQ.map((item) => `### ${item.q}\n\n${item.a}`).join('\n\n');
  return `# CrawlVet Config & CI Builder

> ${CONFIG_BUILDER_DIRECT_ANSWER}

Canonical HTML: ${canonical('/config-builder/')}

## Starter presets

- **Next.js PR Preview**: \`profile: "saas"\`, loopback \`http://127.0.0.1:3000\` with \`allow-local: 'true'\` and portable HTML artifacts.
- **Astro Static Docs**: \`profile: "docs"\`, offline static build directory \`./dist\` with \`base-url: https://docs.example.com\` (\`requestsUsed: 0\`).
- **WordPress Publisher**: \`profile: "publisher"\`, split AI crawler rules, required Google \`ads.txt\` line, and opt-in \`comment-on-pr: 'true'\`.
- **Scheduled Live Monitor**: \`profile: "ci"\`, weekly cron check + \`actions/cache@v5\` baseline diff + SARIF 2.1.0 Code Scanning upload.

## Local CLI alternative

\`\`\`bash
npx crawlvet@1.0.0 init --profile saas
\`\`\`

Every generated config uses \`"$schema": "./node_modules/crawlvet/schemas/config.v1.schema.json"\` and obeys \`additionalProperties: false\`. Security-weakening keys (\`allowLocal\`, \`headers\`, \`cookies\`, \`maxRequests\`, \`bypassRobots\`, etc.) are permanently rejected with exit \`2\`.

## FAQ

${faqLines}
`;
}

function buildPlaybooksMarkdown() {
  const playbooks = getAllPlaybooks();
  const sections = playbooks
    .map((pb) => {
      const steps = ['generic', 'wordpress', 'cloudflare']
        .map((platform) => {
          const step = pb.steps.find((entry) => entry.platform === platform);
          return step ? `- **${platform}**: ${step.text}` : '';
        })
        .filter(Boolean)
        .join('\n');
      return `## #${pb.checkId} ${pb.title} (\`${pb.key}\`)

- Domain: ${pb.domain} · Verification window: \`T+${pb.verificationDays}\`
- Why it matters: ${pb.why}

${steps}

- **Expected signal**: ${pb.expectedSignal}
- **Rollback**: ${pb.rollback}`;
    })
    .join('\n\n');
  return `# CrawlVet Fix Playbooks — All 20 Checks

> ${PLAYBOOKS_DIRECT_ANSWER}

Canonical HTML: ${canonical('/playbooks/')}

## CLI & MCP equivalents

\`\`\`bash
npx crawlvet@1.0.0 playbook all --format markdown
npx crawlvet@1.0.0 playbook 18 --format markdown
\`\`\`

MCP tool: \`get_fix_playbook\` with \`checkId\` integer \`1..20\`.

${sections}
`;
}

function buildStudyMarkdown() {
  const bucketTable = bucketRows
    .map(
      (r) => `| ${r.bucket} | ${r.v2_200_pct}% | ${r.v3_200_pct_of_50}% | ${r.v3_waf_pct_of_50}% |`,
    )
    .join('\n');
  const cdnTable = cdnRows
    .map(
      (r) =>
        `| ${r.cdn} | ${r.total} | ${r.v2_200_pct}% | ${r.v3_200_pct}% | ${r.delta_200_pct_pts.replace('-', '−')} |`,
    )
    .join('\n');
  const botTable = botRows
    .map(
      (r) =>
        `| \`${r.bot}\` | ${r.overall_disallowed}/${r.overall_parsed} (${r.overall_disallowed_pct}%) | ${r.publisher_disallowed}/${r.publisher_parsed} (${r.publisher_disallowed_pct}%) |`,
    )
    .join('\n');
  const llmsTable = llmsRows
    .map(
      (r) =>
        `| ${r.segment} | ${r.llms_valid_markdown}/${r.n} (${r.llms_valid_pct}%) | 0/${r.n} (0.0%) |`,
    )
    .join('\n');
  const timingTable = timingRows
    .map((r) => `| \`${r.metric}\` | ${r.p50} | ${r.p75} | ${r.p90} |`)
    .join('\n');
  const defectTable = defectRows
    .map(
      (r) =>
        `| \`${r.tier}\` | ${r.label} | ${r.sites} | ${r.pct_of_observed_133}% | ${r.pct_of_200}% |`,
    )
    .join('\n');
  const faqLines = STUDY_FAQ.map((item) => `### ${item.q}\n\n${item.a}`).join('\n\n');
  return `# 200-Site Crawler Report (December 26, 2026)

> ${STUDY_DIRECT_ANSWER}

Canonical HTML: ${canonical('/study/200-site-crawler-report/')}
Citation metadata: ${REPO_URL}/blob/main/CITATION.cff

## Five empirical takeaways

1. **\`/llms.txt\` tracks developer-facing sites**: \`35/50\` (\`70.0%\`) SaaS/dev-docs vs \`14/50\` (\`28.0%\`) e-commerce, \`8/50\` (\`16.0%\`) long-tail, \`7/50\` (\`14.0%\`) publishers (\`64/200 = 32.0%\` overall; \`6/138 = 4.35%\` linked from v3-200 homepages).
2. **WAF-class responses hit e-commerce hardest**: \`23/50\` (\`46.0%\`) e-commerce vs \`10/50\` (\`20.0%\`) publishers, \`7/50\` (\`14.0%\`) long-tail, \`2/50\` (\`4.0%\`) SaaS (\`42/200 = 21.0%\` overall; \`22.95%\` of \`183\` reachable).
3. **\`HTTP 402\` absent at homepage layer**: \`0/200\` (\`0.0%\`); \`0/200\` sent \`crawler-price\`, \`crawler-exact-price\`, \`PAYMENT-REQUIRED\`, or \`Content-Signal\` headers (homepage-layer baseline only; does not rule out closed pilots).
4. **Publishers separate training bots from search bots**: across \`46\` parsed publisher \`robots.txt\` files, \`CCBot\` \`50.0%\` (\`23\`) and \`ClaudeBot\` \`43.48%\` (\`20\`) vs \`Googlebot\`/\`AdsBot-Google\`/\`Mediapartners-Google\` \`0.0%\`.
5. **\`Accept\` + \`Accept-Language\` did not lift Cloudflare survival**: \`57/85\` (\`67.06%\`) -> \`56/85\` (\`65.88%\`, net \`−1\` site, \`−1.18\` pts). Only \`1/200\` sites overall flipped directly from WAF to \`200\` (Akamai).

## Bucket survival (v2 vs v3)

CSV: ${canonical('/study/data/bucket-survival.csv')}

| Bucket | v2 HTTP 200 | v3 HTTP 200 | v3 WAF-class (403/429/202) |
| --- | ---: | ---: | ---: |
${bucketTable}

## CDN survival A/B (v2 -> v3)

CSV: ${canonical('/study/data/cdn-survival-ab.csv')}

| CDN | n | v2 HTTP 200 | v3 HTTP 200 | Delta (pts) |
| --- | ---: | ---: | ---: | ---: |
${cdnTable}

Note: \`Unprobed/Error\` (\`16\`) counts hosts with \`0%\` HTTP \`200\` in both passes and no edge/CDN bucket; the v3 probe summary counts \`17\` unreachable hosts (\`200 − 183\`) because DNS/TLS/timeout/SSRF failures also included a host classified outside \`Unprobed/Error\` (see the \`1\` v2-200 → v3-timeout regression).

## 10-bot \`robots.txt\` disallow rate

CSV: ${canonical('/study/data/robots-10-bot-disallow.csv')}

Parsed: \`158/200\` overall (\`46/50\` publishers); \`42/200\` \`UNKNOWN\`.

| Bot | Overall (n=158) | Publishers (n=46) |
| --- | ---: | ---: |
${botTable}

## \`/llms.txt\` valid Markdown and \`HTTP 402\`

CSV: ${canonical('/study/data/llms-txt-and-402.csv')}

| Segment | Valid Markdown \`/llms.txt\` | \`HTTP 402\` |
| --- | ---: | ---: |
${llmsTable}

## TTFB timing breakdown (n=138 v3-200)

CSV: ${canonical('/study/data/timing-breakdown.csv')}

| Metric | p50 | p75 | p90 |
| --- | ---: | ---: | ---: |
${timingTable}

Static HTML limits: ad wrapper \`UNKNOWN\` \`93.0%\` (\`186/200\`); consent/CMP \`UNKNOWN\` \`95.5%\` (\`191/200\`).
Self-audit noise reduction: \`38.94%–45.37%\` strict (up to \`49.72%\` broad) of raw v2 warnings eliminated by Checker v3.

## Defect prevalence (n=133 v2-observed HTTP 200)

CSV: ${canonical('/study/data/defect-prevalence.csv')}

| Tier | Label | Sites | % of 133 | % of 200 |
| --- | --- | ---: | ---: | ---: |
${defectTable}

## Study FAQ

${faqLines}

## Caveats

Single workstation IP, single date (December 26, 2026 UTC), non-JS raw HTML only, two HTTP stacks across passes (Node 24 + \`undici\` vs Python 3.13 \`http.client\` + \`ssl\`). Observations do not prove operator intent, rankings, traffic, or revenue.
`;
}

const ROUTES = [
  {
    path: '/',
    file: 'index.html',
    mdFile: 'index.md',
    active: 'home',
    title: 'CrawlVet — Polite, SSRF-Safe Technical Site Checker',
    description:
      'CrawlVet runs 20 polite, SSRF-safe site checks for crawl, indexing, HTTPS, ads.txt, robots.txt AI bots, metadata and performance — CLI, MCP and CI.',
    buildMd: buildHomeMarkdown,
    build: () => ({
      body: homeBody(),
      jsonLd: {
        '@context': 'https://schema.org',
        '@graph': [
          {
            '@type': 'Organization',
            '@id': `${canonical('/')}#organization`,
            name: 'CrawlVet',
            url: canonical('/'),
            sameAs: [REPO_URL],
          },
          {
            '@type': 'WebSite',
            '@id': `${canonical('/')}#website`,
            name: 'CrawlVet',
            url: canonical('/'),
            publisher: { '@id': `${canonical('/')}#organization` },
          },
          {
            '@type': 'SoftwareApplication',
            '@id': `${canonical('/')}#software`,
            name: 'CrawlVet',
            softwareVersion: '1.0.0',
            applicationCategory: 'DeveloperApplication',
            operatingSystem: 'Node.js 22 or newer on any OS; MCP over stdio',
            description: HOME_DIRECT_ANSWER,
            url: canonical('/'),
            image: canonical('/og.png'),
            sameAs: DISTRIBUTION.map(([, url]) => url),
            downloadUrl: 'https://www.npmjs.com/package/crawlvet',
            softwareHelp: {
              '@type': 'CreativeWork',
              url: `${REPO_URL}/blob/main/docs/scenarios.md`,
            },
            author: { '@id': `${canonical('/')}#organization` },
            publisher: { '@id': `${canonical('/')}#organization` },
            offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
            featureList: [
              '20 deterministic checks (v3)',
              '4 zero-JS inline SVG visual comparison graphs in portable HTML and /compare/',
              'Dual-mode offline /compare/ workbench (1-file inspect or 2-file auto-sort diff + Plain-English Client Email export)',
              'Multi-site agency portfolio HTML rollup (crawlvet batch --format html)',
              '10-bot robots.txt policy debugger with --explain line traces and --fail-on issue',
              'Offline static build directory audit (./dist, 0 network requests)',
              '/llms.txt classification (optional, non-scored)',
              'ads.txt structural lint with --fail-on issue for lint-staged pre-commit hooks',
              'Portable zero-JS HTML reports with custom --title and --notes',
              'Offline & live before/after report diffs with coverage classes',
              'SARIF 2.1.0, GitHub Actions, GitLab CI, Vercel/Netlify preview, and opt-in PR comments',
              'Read-only MCP stdio server with 6 tools (incl. diff_urls & snapshotId)',
            ],
          },
          {
            '@type': 'SoftwareSourceCode',
            '@id': `${canonical('/')}#source`,
            name: 'CrawlVet',
            codeRepository: REPO_URL,
            version: '1.0.0',
            description:
              'Open-source, MIT-licensed technical site checker monorepo (CLI, pure diff engine, portable HTML renderer, playbooks, GitHub Action and 6-tool read-only MCP server).',
            programmingLanguage: 'TypeScript',
            runtimePlatform: 'Node.js 22+',
            license: 'https://opensource.org/licenses/MIT',
            author: { '@id': `${canonical('/')}#organization` },
            url: canonical('/'),
          },
          {
            '@type': 'HowTo',
            '@id': `${canonical('/')}#howto`,
            name: 'Catch technical SEO regressions before and after a deployment with CrawlVet',
            step: [
              {
                '@type': 'HowToStep',
                position: 1,
                name: 'Capture a baseline JSON snapshot',
                text: 'Run npx crawlvet@1.0.0 check https://example.com --format json --out before.json before deploying or updating plugins.',
              },
              {
                '@type': 'HowToStep',
                position: 2,
                name: 'Deploy your change or build preview',
                text: 'Apply one release, WordPress plugin update, or CDN change (or build ./dist locally).',
              },
              {
                '@type': 'HowToStep',
                position: 3,
                name: 'Run a coverage-aware regression diff',
                text: 'Run npx crawlvet@1.0.0 diff before.json https://example.com --fail-on regression --format html --out diff.html to fail CI on real regressions or coverage loss.',
              },
            ],
          },
          {
            '@type': 'FAQPage',
            '@id': `${canonical('/')}#faq`,
            mainEntity: HOME_FAQ.map((item) => ({
              '@type': 'Question',
              name: item.q,
              acceptedAnswer: { '@type': 'Answer', text: item.a },
            })),
          },
        ],
      },
    }),
  },
  {
    path: '/compare/',
    file: 'compare/index.html',
    mdFile: 'compare/index.md',
    active: 'compare',
    title: 'Compare Two CrawlVet JSON Reports — Offline HTML Diff',
    description:
      'Compare two CrawlVet CheckReport v3 JSON files in your browser. Separate regressions from lost coverage, export a portable HTML report, zero uploads.',
    buildMd: buildCompareMarkdown,
    build: () => ({
      body: compareBody(),
      jsonLd: {
        '@context': 'https://schema.org',
        '@graph': [
          {
            '@type': 'WebApplication',
            name: 'CrawlVet Report Comparator',
            applicationCategory: 'DeveloperApplication',
            operatingSystem: 'Any modern browser',
            url: canonical('/compare/'),
            description:
              'Dual-mode offline workbench for 1 or 2 CrawlVet CheckReport v3 JSON files with 4 inline SVG charts, cross-host prod-vs-staging toggle, and 4 zero-upload exports including Plain-English Client Email.',
            offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
            featureList: [
              'Single-file report.json inspection mode and two-file before/after diff mode',
              'Four zero-JS inline SVG charts (Verdict Shift, Honest Coverage Meter, Staged Latency, 10-Bot Access Matrix)',
              'Two-file multi-drop timestamp auto-sort and 1-click Swap Before/After',
              'One-click cross-host staging-vs-production comparison toggle',
              'Four zero-upload client-side exports: Portable HTML, Diff JSON, PR/Slack Markdown, Plain-English Client Email',
              'UTF-8, UTF-8 BOM, and UTF-16 LE/BE BOM decoding with 2 MiB size guard',
            ],
            isPartOf: { '@type': 'WebSite', name: 'CrawlVet', url: canonical('/') },
          },
          {
            '@type': 'HowTo',
            name: 'Inspect or diff CrawlVet JSON reports offline in your browser',
            step: [
              {
                '@type': 'HowToStep',
                position: 1,
                name: 'Drop 1 or 2 CrawlVet JSON reports (or pick a synthetic demo)',
                text: 'Drop one report.json to inspect a single site snapshot, or drop before.json and after.json together to auto-sort chronologically.',
              },
              {
                '@type': 'HowToStep',
                position: 2,
                name: 'Review the 4 inline SVG charts and Diff Explorer',
                text: 'Inspect the Verdict Shift bar, Honest Evidence Coverage Meter, Staged Latency Breakdown, and Grouped 10-Bot Access Matrix with expandable fix playbooks.',
              },
              {
                '@type': 'HowToStep',
                position: 3,
                name: 'Export zero-JS HTML, Diff JSON, PR Markdown, or a Client Email',
                text: 'Download a standalone zero-JS HTML file or copy a plain-English client email directly in the browser with zero uploads.',
              },
            ],
          },
          {
            '@type': 'FAQPage',
            mainEntity: COMPARE_FAQ.map((item) => ({
              '@type': 'Question',
              name: item.q,
              acceptedAnswer: { '@type': 'Answer', text: item.a },
            })),
          },
          breadcrumbList([
            ['Home', '/'],
            ['Compare reports', '/compare/'],
          ]),
        ],
      },
    }),
  },
  {
    path: '/robots-txt-checker/',
    file: 'robots-txt-checker/index.html',
    mdFile: 'robots-txt-checker/index.md',
    active: 'robots',
    title: 'robots.txt 10-Bot Checker — Search, Ad & AI Crawlers',
    description:
      'Simulate 10 search, ad, AI-search and AI-training bots against any robots.txt in your browser. Exact winning-line traces, presets, zero uploads.',
    buildMd: buildRobotsMarkdown,
    build: () => ({
      body: robotsBody(),
      jsonLd: {
        '@context': 'https://schema.org',
        '@graph': [
          {
            '@type': 'WebApplication',
            name: 'robots.txt 10-bot policy debugger',
            applicationCategory: 'DeveloperApplication',
            operatingSystem: 'Any modern browser',
            url: canonical('/robots-txt-checker/'),
            description:
              'Free browser-side robots.txt debugger powered by @crawlvet/checker for ten search, ad, AI-search and AI-training crawlers with winning-rule line numbers and presets.',
            offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
            isPartOf: { '@type': 'WebSite', name: 'CrawlVet', url: canonical('/') },
          },
          breadcrumbList([
            ['Home', '/'],
            ['robots.txt 10-bot debugger', '/robots-txt-checker/'],
          ]),
        ],
      },
    }),
  },
  {
    path: '/ads-txt-checker/',
    file: 'ads-txt-checker/index.html',
    mdFile: 'ads-txt-checker/index.md',
    active: 'ads',
    title: 'ads.txt Validator — Syntax & Hygiene Check Offline',
    description:
      'Lint ads.txt syntax and structural hygiene offline: DIRECT/RESELLER counts, directives, Google publisher IDs, clickable line jumps and config export.',
    buildMd: buildAdsMarkdown,
    build: () => ({
      body: adsBody(),
      jsonLd: {
        '@context': 'https://schema.org',
        '@graph': [
          {
            '@type': 'WebApplication',
            name: 'ads.txt validator',
            applicationCategory: 'DeveloperApplication',
            operatingSystem: 'Any modern browser',
            url: canonical('/ads-txt-checker/'),
            description:
              'Browser-side ads.txt structural validator mirroring IAB ads.txt 1.1 field and directive rules, Google publisher ID checks, clickable line jumps, and config export.',
            offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
            isPartOf: { '@type': 'WebSite', name: 'CrawlVet', url: canonical('/') },
          },
          breadcrumbList([
            ['Home', '/'],
            ['ads.txt validator', '/ads-txt-checker/'],
          ]),
        ],
      },
    }),
  },
  {
    path: '/config-builder/',
    file: 'config-builder/index.html',
    mdFile: 'config-builder/index.md',
    active: 'config',
    title: 'CrawlVet Config & CI Builder — config.v1 & Actions YAML',
    description:
      'Build and validate crawlvet.config.json v1 and GitHub Actions YAML offline with @crawlvet/core presets for Next.js, Astro, WordPress and cron.',
    buildMd: buildConfigBuilderMarkdown,
    build: () => configBuilderBody(),
  },
  {
    path: '/playbooks/',
    file: 'playbooks/index.html',
    mdFile: 'playbooks/index.md',
    active: 'playbooks',
    title: 'CrawlVet Fix Playbooks — 20 Checks with Rollback Steps',
    description:
      'Browse all 20 CrawlVet checks with fix playbooks for WordPress, Cloudflare and generic stacks, expected re-check signals, T+N windows and rollback steps.',
    buildMd: buildPlaybooksMarkdown,
    build: () => playbooksBody(),
  },
  {
    path: '/study/200-site-crawler-report/',
    file: 'study/200-site-crawler-report/index.html',
    mdFile: 'study/200-site-crawler-report/index.md',
    active: 'study',
    title: '200-Site Crawler Report — Dec 26, 2026 Aggregate Data',
    description:
      'Aggregate-only December 26, 2026 study of 200 Tranco-ranked sites: /llms.txt adoption, WAF blocks, robots.txt AI-bot rules, Cloudflare A/B and timing.',
    buildMd: buildStudyMarkdown,
    build: () => studyBody(),
    ogType: 'article',
  },
];

for (const route of ROUTES) {
  if (route.title.length < 50 || route.title.length > 60) {
    throw new Error(
      `Title length ${route.title.length} out of 50-60 range for ${route.path}: ${route.title}`,
    );
  }
  if (route.description.length < 140 || route.description.length > 160) {
    throw new Error(
      `Description length ${route.description.length} out of 140-160 range for ${route.path}: ${route.description}`,
    );
  }
}

const NAV_ITEMS = [
  { path: '/compare/', label: 'Compare', key: 'compare' },
  { path: '/robots-txt-checker/', label: 'robots.txt', key: 'robots' },
  { path: '/ads-txt-checker/', label: 'ads.txt', key: 'ads' },
  { path: '/config-builder/', label: 'Config', key: 'config' },
  { path: '/playbooks/', label: 'Playbooks', key: 'playbooks' },
  { path: '/study/200-site-crawler-report/', label: 'Study', key: 'study' },
];

function brandSvg() {
  return `<svg viewBox="0 0 64 64" aria-hidden="true" focusable="false"><rect width="64" height="64" rx="14" fill="var(--accent)"></rect><path d="M14 22 L26 44 L38 22" fill="none" stroke="var(--accent-ink)" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"></path><path d="M36 40 L44 48 L54 30" fill="none" stroke="var(--accent-ink)" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"></path></svg>`;
}

function renderPage({ path, title, description, active, body, jsonLd, ogType = 'website' }) {
  const canonicalUrl = canonical(path);
  const mdTwinPath = mdRouteFor(path);
  const mdTwinUrl = canonical(mdTwinPath);
  const ogImage = `${BASE_URL}/og.png`;
  const ogImageAlt =
    'CrawlVet — polite, SSRF-safe site checks: 20 deterministic checks, 10-bot robots.txt matrix, /llms.txt, ads.txt, diffs, CLI, MCP, and GitHub Action + SARIF.';
  const nav = NAV_ITEMS.map(
    (item) =>
      `<a href="${link(item.path)}"${item.key === active ? ' aria-current="page"' : ''}>${esc(item.label)}</a>`,
  ).join('\n        ');
  const footerRoutes = NAV_ITEMS.map(
    (item) => `<a href="${link(item.path)}">${esc(item.label)}</a>`,
  ).join('\n          ');
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(description)}">
  <link rel="canonical" href="${esc(canonicalUrl)}">
  <link rel="alternate" type="text/markdown" href="${esc(mdTwinUrl)}">
  <meta property="og:type" content="${esc(ogType)}">
  <meta property="og:site_name" content="CrawlVet">
  <meta property="og:title" content="${esc(title)}">
  <meta property="og:description" content="${esc(description)}">
  <meta property="og:url" content="${esc(canonicalUrl)}">
  <meta property="og:image" content="${esc(ogImage)}">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:type" content="image/png">
  <meta property="og:image:alt" content="${esc(ogImageAlt)}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${esc(title)}">
  <meta name="twitter:description" content="${esc(description)}">
  <meta name="twitter:image" content="${esc(ogImage)}">
  <meta name="twitter:image:alt" content="${esc(ogImageAlt)}">
  <link rel="icon" href="${esc(link('/favicon.svg'))}" type="image/svg+xml">
  <link rel="stylesheet" href="${esc(link('/assets/style.css'))}">
  <script type="application/ld+json">${jsonForScript(jsonLd)}</script>
  <script defer src="${esc(link('/assets/app.js'))}"></script>
</head>
<body>
  <a class="skip-link" href="#content">Skip to content</a>
  <header class="site-header">
    <div class="header-inner">
      <a class="brand" href="${link('/')}"${active === 'home' ? ' aria-current="page"' : ''}>${brandSvg()}<span>CrawlVet</span></a>
      <nav class="site-nav" aria-label="Primary">
        ${nav}
        <button class="theme-toggle" type="button" data-theme-toggle aria-label="Switch to dark theme">Theme</button>
      </nav>
    </div>
  </header>
  <main id="content">
${body}
  </main>
  <footer class="site-footer">
    <div class="footer-inner">
      <div class="footer-row">
        <p>CrawlVet — read-only, SSRF-safe site checks. No JavaScript execution, no telemetry. MIT licensed.</p>
        <nav class="footer-nav" aria-label="Tools and reference">
          ${footerRoutes}
        </nav>
      </div>
      <div class="footer-row">
        <span class="small muted">Discovery &amp; machine-readable links</span>
        <nav class="footer-nav" aria-label="Discovery">
          <a href="${REPO_URL}">GitHub</a>
          <a href="${link('/llms.txt')}">llms.txt</a>
          <a href="${link('/SKILL.md')}">SKILL.md</a>
          <a href="${REPO_URL}/blob/main/CITATION.cff">CITATION.cff</a>
          <a href="${link(mdTwinPath)}">Markdown (.md)</a>
        </nav>
      </div>
    </div>
  </footer>
</body>
</html>
`;
}

function ensureCleanDist() {
  if (existsSync(DIST_DIR)) rmSync(DIST_DIR, { recursive: true, force: true });
  mkdirSync(DIST_DIR, { recursive: true });
}

function writeRoute(route) {
  const built = route.build();
  const html = renderPage({
    path: route.path,
    title: route.title,
    description: route.description,
    active: route.active,
    body: built.body,
    jsonLd: built.jsonLd,
    ogType: route.ogType ?? 'website',
  });
  const outPath = join(DIST_DIR, route.file);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, html, 'utf8');
  const md = route.buildMd();
  const mdOutPath = join(DIST_DIR, route.mdFile);
  mkdirSync(dirname(mdOutPath), { recursive: true });
  writeFileSync(mdOutPath, md, 'utf8');
  return {
    file: route.file,
    bytes: Buffer.byteLength(html),
    mdFile: route.mdFile,
    mdBytes: Buffer.byteLength(md),
  };
}

function copyAssets() {
  const target = join(DIST_DIR, 'assets');
  mkdirSync(target, { recursive: true });
  for (const name of readdirSync(ASSETS_DIR)) {
    const source = join(ASSETS_DIR, name);
    copyFileSync(source, join(target, name));
  }
}

function writePublicFiles() {
  const template = (name) =>
    readFileSync(join(PUBLIC_DIR, name), 'utf8').replaceAll('{{SITE_BASE_URL}}', BASE_URL);
  writeFileSync(join(DIST_DIR, 'robots.txt'), template('robots.txt'), 'utf8');
  writeFileSync(join(DIST_DIR, 'sitemap.xml'), template('sitemap.xml'), 'utf8');
  for (const name of ['og.png', 'og.svg', 'favicon.svg']) {
    copyFileSync(join(PUBLIC_DIR, name), join(DIST_DIR, name));
  }
}

function copyExamples() {
  const examplesSource = join(PUBLIC_DIR, 'examples');
  if (!existsSync(examplesSource)) return 0;
  const target = join(DIST_DIR, 'examples');
  mkdirSync(target, { recursive: true });
  let count = 0;
  for (const name of readdirSync(examplesSource)) {
    const source = join(examplesSource, name);
    if (!statSync(source).isFile()) continue;
    copyFileSync(source, join(target, name));
    count += 1;
  }
  return count;
}

const BROWSER_ALIAS = {
  '@crawlvet/core': join(ROOT_DIR, 'packages', 'core', 'src', 'index.ts'),
  '@crawlvet/diff': join(ROOT_DIR, 'packages', 'diff', 'src', 'index.ts'),
  '@crawlvet/playbooks': join(ROOT_DIR, 'packages', 'playbooks', 'src', 'index.ts'),
};

async function buildBrowserBundle(entryFile, outName) {
  const outFile = join(DIST_DIR, 'assets', outName);
  await esbuild({
    entryPoints: [join(SITE_DIR, 'src', entryFile)],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: ['es2022'],
    outfile: outFile,
    minify: false,
    legalComments: 'none',
    alias: BROWSER_ALIAS,
  });
  return statSync(outFile).size;
}

const PAGES_MIRRORED_FILES = new Set(['llms.txt', 'llms-full.txt', 'SKILL.md']);
const REPO_BLOB_BASE = `${REPO_URL}/blob/main/`;

function rewriteLlmsLinks(markdown) {
  return markdown.replace(/\]\(([^)\s]+)\)/g, (match, target) => {
    if (/^(?:[a-z][a-z0-9+.-]*:|#|\/\/)/i.test(target)) {
      return match;
    }
    if (target.startsWith('/')) {
      return `](${BASE_URL}${target})`;
    }
    const clean = target.replace(/^\.\//, '');
    const filePart = clean.split('#', 1)[0];
    if (PAGES_MIRRORED_FILES.has(filePart)) {
      return `](${BASE_URL}/${clean})`;
    }
    return `](${REPO_BLOB_BASE}${clean})`;
  });
}

function mirrorDiscoveryFiles() {
  const liveOrigin = DEFAULT_BASE_URL;
  const llmsText = rewriteLlmsLinks(
    readFileSync(join(ROOT_DIR, 'llms.txt'), 'utf8').replaceAll(liveOrigin, BASE_URL),
  );
  writeFileSync(join(DIST_DIR, 'llms.txt'), llmsText, 'utf8');
  for (const name of ['llms-full.txt', 'SKILL.md']) {
    const text = readFileSync(join(ROOT_DIR, name), 'utf8').replaceAll(liveOrigin, BASE_URL);
    writeFileSync(join(DIST_DIR, name), text, 'utf8');
  }
  return llmsText;
}

function runBuildSelfChecks(llmsDistText) {
  const badLinks = [];
  for (const match of llmsDistText.matchAll(/\]\(([^)\s]+)\)/g)) {
    const href = match[1] ?? '';
    if (!href.startsWith('https://')) {
      if (!(parsedBase.protocol === 'http:' && href.startsWith(BASE_URL))) {
        badLinks.push(href);
      }
    }
  }
  if (badLinks.length > 0) {
    throw new Error(
      `Self-check failed: site/dist/llms.txt contains non-https:// markdown link(s): ${badLinks.join(', ')}`,
    );
  }
  const filesToScan = [
    join(DIST_DIR, 'llms.txt'),
    join(DIST_DIR, 'llms-full.txt'),
    join(DIST_DIR, 'SKILL.md'),
    ...ROUTES.flatMap((r) => [join(DIST_DIR, r.file), join(DIST_DIR, r.mdFile)]),
  ];
  for (const filePath of filesToScan) {
    const content = readFileSync(filePath, 'utf8');
    if (/crawlvet\.dev/i.test(content)) {
      throw new Error(`Self-check failed: forbidden crawlvet.dev URL found in ${filePath}`);
    }
  }
}

function copyStudyData() {
  const target = join(DIST_DIR, 'study', 'data');
  mkdirSync(target, { recursive: true });
  for (const name of readdirSync(DATA_DIR)) {
    if (!name.endsWith('.csv')) continue;
    copyFileSync(join(DATA_DIR, name), join(target, name));
  }
}

async function main() {
  ensureCleanDist();
  const results = ROUTES.map((route) => writeRoute(route));
  copyAssets();
  const compareBundleBytes = await buildBrowserBundle('compare-entry.ts', 'compare-tool.js');
  const robotsBundleBytes = await buildBrowserBundle('robots-tool-entry.ts', 'robots-tool.js');
  const configBuilderBytes = await buildBrowserBundle(
    'config-builder-entry.ts',
    'config-builder.js',
  );
  writePublicFiles();
  const examplesCopied = copyExamples();
  const llmsDistText = mirrorDiscoveryFiles();
  copyStudyData();
  runBuildSelfChecks(llmsDistText);

  const playbookCount = getAllPlaybooks().length;
  console.log(`CrawlVet site built at ${BASE_URL}`);
  for (const result of results) {
    console.log(`  /${result.file}  ${result.bytes} bytes`);
    console.log(`  /${result.mdFile}  ${result.mdBytes} bytes`);
  }
  console.log(`  /assets/compare-tool.js  ${compareBundleBytes} bytes`);
  console.log(`  /assets/robots-tool.js  ${robotsBundleBytes} bytes`);
  console.log(`  /assets/config-builder.js  ${configBuilderBytes} bytes`);
  console.log(`  playbooks rendered: ${playbookCount}`);
  console.log(`  examples copied: ${examplesCopied}`);
  console.log(`  study CSVs copied: ${readdirSync(join(DIST_DIR, 'study', 'data')).length}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

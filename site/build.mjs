/**
 * CrawlVet static site generator.
 *
 * Reads the real playbooks from packages/playbooks and the exact CSV study datasets from
 * site/data, bundles the browser-only /compare/ controller with esbuild, renders six routes
 * with inline SVG charts, copies public assets and mirrors repo-root discovery files.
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

function figureBlock({ id, title, desc, width, height, content, legend, note }) {
  const legendHtml = legend
    ? `<ul class="chart-legend">${legend
        .map(
          ([cls, label]) =>
            `<li><span class="swatch ${cls}" aria-hidden="true"></span>${esc(label)}</li>`,
        )
        .join('')}</ul>`
    : '';
  return `<figure class="figure-wrap">
  <svg viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="${id}-title ${id}-desc" preserveAspectRatio="xMidYMid meet">
    <title id="${id}-title">${esc(title)}</title>
    <desc id="${id}-desc">${esc(desc)}</desc>
    ${content}
  </svg>
  <figcaption>
    <div class="figure-title">${esc(title)}</div>
    ${legendHtml}
    ${note ? `<p class="figure-note">${esc(note)}</p>` : ''}
  </figcaption>
</figure>`;
}

function buildBucketChart() {
  const width = 760;
  const height = 360;
  const left = 46;
  const right = 14;
  const top = 34;
  const bottom = 78;
  const plotW = width - left - right;
  const plotH = height - top - bottom;
  const series = [
    { key: 'v2_200_pct', cls: 'chart-bar-muted', label: 'v2 HTTP 200 %' },
    { key: 'v3_200_pct_of_50', cls: 'chart-bar-primary', label: 'v3 HTTP 200 %' },
    { key: 'v3_waf_pct_of_50', cls: 'chart-bar-warn', label: 'v3 WAF-class %' },
  ];
  const groupW = plotW / bucketRows.length;
  const barW = 26;
  const gap = 6;
  const clusterW = series.length * barW + (series.length - 1) * gap;
  const parts = [];
  for (const tick of [0, 25, 50, 75, 100]) {
    const y = top + plotH - (tick / 100) * plotH;
    parts.push(
      `<line class="chart-grid" x1="${left}" y1="${y.toFixed(1)}" x2="${left + plotW}" y2="${y.toFixed(1)}"></line>`,
      `<text class="chart-text-muted" x="${left - 8}" y="${(y + 3.5).toFixed(1)}" text-anchor="end">${tick}%</text>`,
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
        `<text class="chart-text-muted" x="${(x + barW / 2).toFixed(1)}" y="${(y - 4).toFixed(1)}" text-anchor="middle">${value.toFixed(1)}</text>`,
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
    content: parts.join('\n    '),
    legend: [
      ['swatch-muted', 'v2 HTTP 200 %'],
      ['swatch-primary', 'v3 HTTP 200 %'],
      ['swatch-warn', 'v3 WAF-class % (403/429/202)'],
    ],
    note: 'Share of each 50-site cohort. v2 is the baseline checker pass; v3 is the targeted probe pass adding Accept and Accept-Language. Overall v3 WAF-class = 42/200 (21.0%).',
  });
}

function buildCdnChart() {
  const rowH = 36;
  const top = 46;
  const width = 780;
  const height = top + cdnRows.length * rowH + 42;
  const labelX = 0;
  const plotX = 148;
  const plotW = 420;
  const valueX = 586;
  const axisY = top + cdnRows.length * rowH;
  const parts = [];
  for (const tick of [0, 25, 50, 75, 100]) {
    const x = plotX + (tick / 100) * plotW;
    parts.push(
      `<line class="chart-grid" x1="${x.toFixed(1)}" y1="${top - 6}" x2="${x.toFixed(1)}" y2="${axisY}"></line>`,
      `<text class="chart-text-muted" x="${x.toFixed(1)}" y="${axisY + 18}" text-anchor="middle">${tick}%</text>`,
    );
  }
  cdnRows.forEach((row, index) => {
    const y = top + index * rowH;
    const isCloudflare = row.cdn === 'Cloudflare';
    if (isCloudflare) {
      parts.push(
        `<rect x="${labelX}" y="${y}" width="${width - 10}" height="${rowH - 4}" rx="4" fill="var(--accent-soft)"></rect>`,
      );
    }
    parts.push(
      `<text class="chart-text" x="${labelX + 8}" y="${y + 16}" font-weight="${isCloudflare ? '750' : '550'}">${esc(row.cdn)}</text>`,
      `<text class="chart-text-muted" x="${labelX + 8}" y="${y + 30}">n=${esc(row.total)}</text>`,
    );
    const pct2 = Number.parseFloat(row.v2_200_pct);
    const pct3 = Number.parseFloat(row.v3_200_pct);
    parts.push(
      `<rect class="chart-bar-muted" x="${plotX}" y="${y + 6}" width="${((pct2 / 100) * plotW).toFixed(1)}" height="11" rx="2"><title>${esc(row.cdn)} v2 HTTP 200: ${row.v2_200_pct}%</title></rect>`,
      `<rect class="chart-bar-primary" x="${plotX}" y="${y + 20}" width="${((pct3 / 100) * plotW).toFixed(1)}" height="11" rx="2"><title>${esc(row.cdn)} v3 HTTP 200: ${row.v3_200_pct}%</title></rect>`,
      `<text class="chart-text" x="${valueX}" y="${y + 17}">${esc(row.v2_200_pct)}% → ${esc(row.v3_200_pct)}%</text>`,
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
    content: parts.join('\n    '),
    legend: [
      ['swatch-muted', 'v2 HTTP 200 %'],
      ['swatch-primary', 'v3 HTTP 200 %'],
    ],
    note: 'Sites grouped by edge or CDN family; percentage returning HTTP 200 in v2 vs v3. Cloudflare moved from 57/85 (67.06%) to 56/85 (65.88%) — net −1 site (−1.18 pts). Unprobed/Error (16) counts hosts with 0% HTTP 200 in both passes and no edge/CDN bucket; the v3 probe summary counts 17 unreachable hosts (200 − 183) because DNS/TLS/timeout/SSRF failures also included a host classified outside Unprobed/Error (see the 1 v2-200 → v3-timeout regression).',
  });
}

function buildBotsChart() {
  const rowH = 36;
  const top = 46;
  const width = 780;
  const height = top + botRows.length * rowH + 46;
  const labelX = 0;
  const plotX = 164;
  const plotW = 410;
  const valueX = 590;
  const axisY = top + botRows.length * rowH;
  const parts = [];
  for (const tick of [0, 25, 50, 75, 100]) {
    const x = plotX + (tick / 100) * plotW;
    parts.push(
      `<line class="chart-grid" x1="${x.toFixed(1)}" y1="${top - 6}" x2="${x.toFixed(1)}" y2="${axisY}"></line>`,
      `<text class="chart-text-muted" x="${x.toFixed(1)}" y="${axisY + 18}" text-anchor="middle">${tick}%</text>`,
    );
  }
  botRows.forEach((row, index) => {
    const y = top + index * rowH;
    const overall = Number.parseFloat(row.overall_disallowed_pct);
    const publisher = Number.parseFloat(row.publisher_disallowed_pct);
    parts.push(
      `<text class="chart-text" x="${labelX}" y="${y + 21}">${esc(row.bot)}</text>`,
      `<rect class="chart-bar-muted" x="${plotX}" y="${y + 6}" width="${((overall / 100) * plotW).toFixed(1)}" height="11" rx="2"><title>${esc(row.bot)} overall disallow rate: ${row.overall_disallowed_pct}% (${row.overall_disallowed}/${row.overall_parsed})</title></rect>`,
      `<rect class="chart-bar-primary" x="${plotX}" y="${y + 20}" width="${((publisher / 100) * plotW).toFixed(1)}" height="11" rx="2"><title>${esc(row.bot)} publisher disallow rate: ${row.publisher_disallowed_pct}% (${row.publisher_disallowed}/${row.publisher_parsed})</title></rect>`,
      `<text class="chart-text" x="${valueX}" y="${y + 22}">${esc(row.overall_disallowed_pct)}% / ${esc(row.publisher_disallowed_pct)}%</text>`,
    );
  });
  return figureBlock({
    id: 'chart-bots',
    title: '10-bot robots.txt disallow rate: all parsed vs publishers',
    desc: 'Paired horizontal bar chart showing the percentage of parsed robots.txt files that disallow each of ten search, ad, AI-search and AI-training bots, for all parsed files and for publisher files.',
    width,
    height,
    content: parts.join('\n    '),
    legend: [
      ['swatch-muted', 'All parsed (n=158)'],
      ['swatch-primary', 'Publishers (n=46)'],
    ],
    note: 'Share of parsed robots.txt files that disallow the bot. Values show overall% / publisher%. Parsed states: 158 (155 parsed 200s, 1 empty 200, 2 404 allow-all); 42/200 were UNKNOWN.',
  });
}

function buildLlmsChart() {
  const width = 760;
  const height = 336;
  const left = 46;
  const right = 14;
  const top = 54;
  const bottom = 70;
  const plotW = width - left - right;
  const plotH = height - top - bottom;
  const groupW = plotW / llmsRows.length;
  const barW = 46;
  const parts = [];
  for (const tick of [0, 25, 50, 75, 100]) {
    const y = top + plotH - (tick / 100) * plotH;
    parts.push(
      `<line class="chart-grid" x1="${left}" y1="${y.toFixed(1)}" x2="${left + plotW}" y2="${y.toFixed(1)}"></line>`,
      `<text class="chart-text-muted" x="${left - 8}" y="${(y + 3.5).toFixed(1)}" text-anchor="end">${tick}%</text>`,
    );
  }
  parts.push(
    `<rect x="${width - 240}" y="8" width="226" height="30" rx="6" fill="var(--warn-soft)" stroke="var(--warn)"></rect>`,
    `<text class="chart-text" x="${width - 127}" y="28" text-anchor="middle" fill="var(--warn)" font-weight="700">HTTP 402 = 0/200 (0.0%)</text>`,
  );
  llmsRows.forEach((row, index) => {
    const groupX = left + index * groupW;
    const value = Number.parseFloat(row.llms_valid_pct);
    const h = (value / 100) * plotH;
    const x = groupX + (groupW - barW) / 2;
    const y = top + plotH - h;
    parts.push(
      `<rect class="${row.segment === 'Overall' ? 'chart-bar-warn' : 'chart-bar-primary'}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW}" height="${h.toFixed(1)}" rx="2"><title>${esc(row.segment)} /llms.txt valid Markdown: ${row.llms_valid_markdown}/${row.n} (${row.llms_valid_pct}%)</title></rect>`,
      `<text class="chart-text-muted" x="${(x + barW / 2).toFixed(1)}" y="${(y - 5).toFixed(1)}" text-anchor="middle">${value.toFixed(1)}%</text>`,
      `<text class="chart-text" x="${(groupX + groupW / 2).toFixed(1)}" y="${height - bottom + 26}" text-anchor="middle">${esc(row.segment)}</text>`,
    );
  });
  return figureBlock({
    id: 'chart-llms',
    title: '/llms.txt valid Markdown adoption by segment',
    desc: 'Vertical bar chart of valid Markdown responses at /llms.txt by cohort: Publishers 14.0 percent, SaaS 70.0 percent, E-commerce 28.0 percent, Long-Tail 16.0 percent, Overall 32.0 percent. HTTP 402 was 0 of 200.',
    width,
    height,
    content: parts.join('\n    '),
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
  const plotX = 150;
  const plotW = 420;
  const valueX = 590;
  const parts = [];
  const shareY = 30;
  const shareH = 24;
  const hsShare = Number.parseFloat(share.p50);
  const srvShare = 100 - hsShare;
  const hsW = (hsShare / 100) * plotW;
  const srvW = plotW - hsW;
  parts.push(
    `<text class="chart-text" x="0" y="20">p50 share of total TTFB</text>`,
    `<rect class="chart-bar-warn" x="${plotX}" y="${shareY}" width="${hsW.toFixed(1)}" height="${shareH}" rx="2"><title>Handshake share of total TTFB p50: ${hsShare}%</title></rect>`,
    `<rect class="chart-bar-primary" x="${(plotX + hsW).toFixed(1)}" y="${shareY}" width="${srvW.toFixed(1)}" height="${shareH}" rx="2"><title>Server after TLS share of total TTFB p50: ${srvShare.toFixed(1)}%</title></rect>`,
    `<text class="chart-text-muted" x="${plotX}" y="${shareY + shareH + 15}">Handshake p50 ${esc(handshake.p50)} ms (${esc(share.p50)}%)</text>`,
    `<text class="chart-text-muted" x="${plotX + plotW}" y="${shareY + shareH + 15}" text-anchor="end">Server after TLS p50 ${esc(server.p50)} ms (${srvShare.toFixed(1)}%)</text>`,
  );
  const quantTop = 106;
  const rowH = 58;
  const maxMs = 1400;
  const metrics = [
    { row: total, label: 'Total TTFB', cls: 'chart-bar-primary' },
    { row: server, label: 'Server after TLS', cls: 'chart-bar-muted' },
    { row: handshake, label: 'DNS+TCP+TLS', cls: 'chart-bar-warn' },
  ];
  parts.push(
    `<text class="chart-text" x="0" y="${quantTop - 10}">Quantiles (n=138)</text>`,
    `<text class="chart-text-muted" x="${valueX}" y="${quantTop - 10}">p50 / p75 / p90</text>`,
  );
  metrics.forEach((metric, index) => {
    const rowY = quantTop + index * rowH;
    parts.push(`<text class="chart-text" x="0" y="${rowY + 22}">${esc(metric.label)}</text>`);
    ['p50', 'p75', 'p90'].forEach((quantile, qIndex) => {
      const value = Number.parseFloat(metric.row[quantile]);
      const barW = (Math.min(value, maxMs) / maxMs) * plotW;
      const y = rowY + 2 + qIndex * 14;
      const opacity = [1, 0.66, 0.36][qIndex];
      parts.push(
        `<rect class="${metric.cls}" x="${plotX}" y="${y}" width="${barW.toFixed(1)}" height="10" rx="2" fill-opacity="${opacity}"><title>${esc(metric.label)} ${quantile}: ${value} ms</title></rect>`,
      );
    });
    parts.push(
      `<text class="chart-text-muted" x="${plotX}" y="${rowY + 52}">p50 ${esc(metric.row.p50)} · p75 ${esc(metric.row.p75)} · p90 ${esc(metric.row.p90)} ms</text>`,
    );
  });
  const axisY = quantTop + metrics.length * rowH + 4;
  parts.push(
    `<line class="chart-axis" x1="${plotX}" y1="${axisY}" x2="${plotX + plotW}" y2="${axisY}"></line>`,
  );
  for (const tick of [0, 350, 700, 1050, 1400]) {
    const x = plotX + (tick / maxMs) * plotW;
    parts.push(
      `<line class="chart-grid" x1="${x.toFixed(1)}" y1="${axisY}" x2="${x.toFixed(1)}" y2="${axisY + 5}"></line>`,
      `<text class="chart-text-muted" x="${x.toFixed(1)}" y="${axisY + 18}" text-anchor="middle">${tick} ms</text>`,
    );
  }
  const height = axisY + 30;
  return figureBlock({
    id: 'chart-timing',
    title: 'TTFB timing breakdown: handshake share and quantiles',
    desc: 'Stacked bar showing handshake at 38.4 percent of median total TTFB and server after TLS at 61.6 percent, plus horizontal quantile bars for total TTFB (p50 587 ms), server after TLS (p50 393 ms) and DNS plus TCP plus TLS handshake (p50 177 ms).',
    width,
    height,
    content: parts.join('\n    '),
    legend: [
      ['swatch-warn', 'DNS+TCP+TLS handshake'],
      ['swatch-primary', 'Total TTFB / server after TLS'],
      ['swatch-muted', 'Server stage quantiles'],
    ],
    note: 'n=138 v3-200 responses. The share bar uses the median per-site handshake share (38.4%); stage medians (177 ms + 393 ms) do not sum to the total median (587 ms) because medians are per stage. Quantile bars use a 0–1,400 ms scale; maxima were total 9,785 ms, server 9,432 ms, handshake 1,274 ms.',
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
    { title: 'Target', sub: 'URL, domain or site file' },
    { title: 'SSRF Guard', sub: 'validate · resolve · pin · ≤10 req' },
    { title: 'Checker v3', sub: '20 checks · 10 bots · /llms.txt' },
    { title: 'Truthful Verdicts', sub: 'PASS · WARN · FAIL · UNKNOWN · N/A' },
    { title: 'Outputs', sub: 'CLI · diff · SARIF · GitHub · MCP' },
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
      `<rect x="${x}" y="${y}" width="${boxW}" height="${boxH}" rx="10" fill="${fill}" stroke="${stroke}"></rect>`,
      `<text x="${x + 14}" y="${y + 22}" font-family="ui-monospace, Consolas, monospace" font-size="11" fill="var(--muted)">0${index + 1}</text>`,
      `<text x="${x + boxW / 2}" y="${y + 46}" text-anchor="middle" font-size="14" font-weight="750" fill="var(--ink)">${esc(box.title)}</text>`,
      `<text x="${x + boxW / 2}" y="${y + 68}" text-anchor="middle" font-size="10" fill="var(--muted)">${esc(box.sub)}</text>`,
    );
    if (index < boxes.length - 1) {
      const arrowX = x + boxW + 3;
      const arrowEnd = arrowX + gap - 6;
      parts.push(
        `<line x1="${arrowX}" y1="${y + boxH / 2}" x2="${arrowEnd - 6}" y2="${y + boxH / 2}" stroke="var(--rule-strong)" stroke-width="1.5"></line>`,
        `<polygon points="${arrowEnd - 7},${y + boxH / 2 - 5} ${arrowEnd},${y + boxH / 2} ${arrowEnd - 7},${y + boxH / 2 + 5}" fill="var(--rule-strong)"></polygon>`,
      );
    }
  });
  return `<svg viewBox="0 0 1120 176" role="img" aria-labelledby="pipeline-title-svg pipeline-desc-svg" preserveAspectRatio="xMidYMid meet">
    <title id="pipeline-title-svg">CrawlVet architecture pipeline</title>
    <desc id="pipeline-desc-svg">Five stages: Target, SSRF Guard with at most 10 requests, Checker v3, Truthful Verdicts, and Outputs for CLI, diff, SARIF, GitHub and MCP.</desc>
    ${parts.join('\n    ')}
  </svg>`;
}

const PERSONAS = [
  {
    id: 'frontend',
    label: 'Frontend / Next.js',
    title: 'Check a preview before you ship',
    command: 'npx crawlvet@1.0.0 check http://127.0.0.1:3000 --allow-local --profile auto',
    outcome: [
      'Loopback targets work only with --allow-local; HTTP is expected in local mode.',
      'Canonicalization and HTTPS/HSTS checks return NOT_APPLICABLE for loopback instead of false failures.',
      'Point at a hosted preview URL and drop the flag to test the real edge path.',
    ],
  },
  {
    id: 'wordpress',
    label: 'WordPress / Agencies',
    title: 'Give clients fixes with rollback steps',
    command:
      'npx crawlvet@1.0.0 check https://example.com --profile publisher --explain --format markdown',
    outcome: [
      'The publisher profile activates ads.txt checks 8, 9 and 16 even without detected ad scripts.',
      '--explain prints why each attention item matters, the expected signal and a rollback hint.',
      'Playbooks include WordPress, Cloudflare and generic steps with a T+3, T+7 or T+14 re-check window.',
    ],
  },
  {
    id: 'seo',
    label: 'Tech SEOs',
    title: 'Separate regressions from lost coverage',
    command:
      'npx crawlvet@1.0.0 check https://example.com --format json --out after.json && npx crawlvet@1.0.0 diff before.json after.json --fail-on regression',
    outcome: [
      'Each CheckReport v3 carries 20 statuses with evidence, the 10-bot robots.txt matrix, /llms.txt status and timing.',
      'Diffs classify REGRESSION, IMPROVEMENT, COVERAGE_LOST, COVERAGE_GAINED, UNCHANGED and NOT_COMPARABLE.',
      '--fail-on regression exits 3 for REGRESSION or COVERAGE_LOST; lost coverage is never shown as a recovery.',
    ],
  },
  {
    id: 'aidocs',
    label: 'AI / Docs',
    title: 'Know what AI crawlers are told',
    command: 'npx crawlvet@1.0.0 robots ./public/robots.txt --paths /,/docs,/api --format markdown',
    outcome: [
      'Ten bots grouped into Search & Ad, AI Search and AI Training with per-path decisions.',
      'Exact product-token group first, else the * group; longest match wins and Allow wins ties.',
      '/llms.txt is optional and non-scored: valid_markdown, 404, soft_404_html, waf, paywall, error, skipped_budget or not_checked.',
    ],
  },
  {
    id: 'publishers',
    label: 'Publishers / AdOps',
    title: 'Lint the ad stack without guessing',
    command: 'npx crawlvet@1.0.0 ads ./public/ads.txt --format json',
    outcome: [
      'Structural ads.txt lint: DIRECT and RESELLER counts, directive checks and line-numbered issues.',
      'Checks 8, 9 and 16 are gated on monetization signals or the publisher profile — not applicable sites stay NOT_APPLICABLE.',
      'Checks 10 and 11 report UNKNOWN with reason js when raw HTML lacks ad or analytics markers.',
    ],
  },
  {
    id: 'devops',
    label: 'DevOps / SRE',
    title: 'Gate deploys with deterministic exit codes',
    command:
      'npx crawlvet@1.0.0 check https://example.com --format sarif --out crawlvet.sarif --fail-on fail',
    outcome: [
      'Exit codes: 0 clean or below threshold, 1 runtime error, 2 usage error, 3 threshold triggered.',
      'SARIF 2.1.0, GitHub workflow annotations and a Markdown step summary from one check run.',
      'The node24 GitHub Action supports check and diff modes with json-file, html-file and sarif-file outputs.',
    ],
  },
  {
    id: 'agents',
    label: 'AI Coding Agents',
    title: 'Call read-only tools over MCP',
    command: 'npx -y crawlvet-mcp@1.0.0',
    outcome: [
      'Five read-only tools: check_url, diff_reports, check_robots_ai, check_ads_txt and get_fix_playbook.',
      'allowLocal is permanently forbidden in crawlvet-mcp; only public http(s) targets are accepted.',
      'Responses are compact JSON capped under 6,400 characters (under 2,000 tokens) including the envelope.',
    ],
  },
];

const FAQ = [
  {
    q: 'How do I catch accidental noindex or canonical regressions in Next.js / Astro GitHub Actions PRs?',
    a: 'Run shivammodiin/crawlvet@v1 against a loopback preview server with allow-local: "true", or save baseline and candidate JSON snapshots and run crawlvet diff before.json after.json --fail-on regression. Accidental noindex directives, off-origin canonicals, blocked search crawlers, and coverage loss exit with code 3 and upload portable HTML, JSON, and SARIF 2.1.0 artifacts.',
  },
  {
    q: 'How do I check robots.txt for Googlebot, AdsBot-Google, OAI-SearchBot, GPTBot, and ClaudeBot offline?',
    a: 'Run npx crawlvet@1.0.0 robots ./public/robots.txt --paths /,/blog,/docs --format markdown (or pipe via stdin with -), or paste the file into the offline /robots-txt-checker/ tool. It evaluates all 10 bots in three groups (search_ad, ai_search, ai_training) using exact product-token priority, longest match, and Allow tie-breaking.',
  },
  {
    q: 'Why does CrawlVet return UNKNOWN instead of FAIL when Cloudflare or Akamai challenges a request?',
    a: 'HTTP 202, 403, 429, or 503 challenge pages hide the underlying origin page from a static non-JS client. Marking them UNKNOWN with reason waf avoids fabricating a PASS or falsely claiming your origin broke; in diffs, observed -> UNKNOWN reports COVERAGE_LOST rather than a recovery.',
  },
  {
    q: 'How do I verify a WordPress plugin or theme update without a SaaS monitoring account?',
    a: 'Save a baseline with npx crawlvet@1.0.0 check https://example.com --profile publisher --format json --out before.json, apply one update, run the same check to after.json, then run crawlvet diff before.json after.json --fail-on regression --format html --out diff.html. The publisher profile enables ads.txt checks 8, 9, and 16 and prints rollback hints via --explain or crawlvet playbook.',
  },
  {
    q: 'Can CrawlVet run against http://localhost:3000 in CI without weakening SSRF protection?',
    a: 'Yes on the CLI only: pass --allow-local to check or robots (or allow-local: "true" in the GitHub Action). Loopback hosts (localhost, 127.0.0.1, [::1]) are permitted while RFC1918 private, link-local, metadata (169.254.169.254), and reserved ranges stay blocked. crawlvet.config.json cannot enable allowLocal, and crawlvet-mcp rejects allowLocal permanently with JSON-RPC -32602.',
  },
  {
    q: 'How do I connect CrawlVet to Claude Code, Cursor, Codex CLI, or OpenCode via MCP?',
    a: 'Register the local stdio server crawlvet-mcp@1.0.0 (registry name io.github.shivammodiin/crawlvet) with command "npx" and args ["-y", "crawlvet-mcp@1.0.0"] in .mcp.json, .cursor/mcp.json, claude_desktop_config.json, ~/.codex/config.toml, or opencode.json. It exposes 5 read-only tools with SSRF protection locked on and compact JSON responses under 6,400 chars.',
  },
  {
    q: 'Does CrawlVet execute JavaScript or measure Core Web Vitals?',
    a: 'No. CrawlVet sends read-only HTTP GET requests without JavaScript execution, cookies, or a browser engine. Client-rendered ad scripts, analytics tags, and CMPs stay UNKNOWN with reason js, and check 18 measures post-TLS server TTFB rather than LCP, CLS, or INP. Use Lighthouse or Playwright for rendered DOM and Core Web Vitals.',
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
      </div>`,
  ).join('\n      ');

  return `<section class="hero">
    <div class="hero-copy">
      <span class="eyebrow">Technical site checks · Portable HTML · Offline compare · CI</span>
      <h1>See what crawlers, ad buyers and AI agents actually get.</h1>
      <p class="lede">CrawlVet runs 20 polite, SSRF-safe checks against a public URL or local preview — at most 10 GET requests, portable zero-JS HTML reports, offline before/after diffing, and PR preview checks. Free forever (₹0/month), zero accounts, zero telemetry.</p>
      <p class="lede">Verdicts stay honest: UNKNOWN is never promoted to PASS, WAF blocks are labeled, and every diff tells coverage loss from improvement.</p>
      <div data-copy-wrap>
        <div class="copy-box">
          <code>npx crawlvet check https://example.com</code>
          <button class="btn btn-primary" type="button" data-copy-value="npx crawlvet check https://example.com">Copy command</button>
        </div>
        <p class="copy-status" role="status" aria-live="polite"></p>
      </div>
      <div class="cta-row">
        <a class="btn btn-primary" href="${link('/compare/')}">Compare two JSON snapshots</a>
        <a class="btn" href="${link('/examples/report.html')}">View sample HTML report</a>
        <a class="btn" href="${link('/robots-txt-checker/')}">Try the robots.txt checker</a>
        <a class="btn" href="${link('/study/200-site-crawler-report/')}">Read the 200-site study</a>
        <a class="btn" href="${link('/playbooks/')}">Browse fix playbooks</a>
      </div>
      <p class="small muted">Node.js 22+ · MIT · ₹0/month · Zero accounts · Read-only GETs · Loopback checks need <code>--allow-local</code> on the CLI only.</p>
    </div>
    <aside class="hero-aside" aria-label="At a glance">
      <h2>At a glance</h2>
      <div class="stat-grid">
        <div class="stat"><span class="stat-value">20</span><span class="stat-label">deterministic checks in v3</span></div>
        <div class="stat"><span class="stat-value">10</span><span class="stat-label">robots.txt bots in the matrix</span></div>
        <div class="stat"><span class="stat-value">≤10</span><span class="stat-label">GET requests per run</span></div>
        <div class="stat"><span class="stat-value">0</span><span class="stat-label">telemetry or accounts</span></div>
      </div>
      <p class="small muted" style="margin-top: 0.9rem">Five verification statuses: PASS, WARN, FAIL, UNKNOWN and NOT_APPLICABLE.</p>
      <p class="small muted">Portable HTML reports · offline /compare/ · node24 GitHub Action · SARIF 2.1.0 · read-only MCP server.</p>
    </aside>
  </section>

  <section aria-labelledby="pipeline-section-title">
    <span class="eyebrow">Architecture</span>
    <h2 id="pipeline-section-title">One bounded pipeline, from URL to evidence</h2>
    <p class="lede">Every run validates the target, pins the connection to a screened public address, spends at most 10 GET requests, then turns observed bytes into deterministic statuses.</p>
    <figure class="figure-wrap figure-wide">
      ${pipelineSvg()}
      <figcaption>
        <div class="figure-title">CrawlVet pipeline</div>
        <p class="figure-note">The same checker library powers the CLI, the GitHub Action and the read-only MCP server. The browser tools on this site run separately and stay fully offline.</p>
      </figcaption>
    </figure>
  </section>

  <section aria-labelledby="personas-title">
    <span class="eyebrow">Workflows</span>
    <h2 id="personas-title">Built for the job you are doing</h2>
    <div class="tabs" data-tabs>
      <div class="tablist" role="tablist" aria-label="Choose a workflow">
        ${personaTabs}
      </div>
      ${personaPanels}
    </div>
  </section>

  <section aria-labelledby="tools-title">
    <span class="eyebrow">Free offline tools</span>
    <h2 id="tools-title">Four tools that run 100% in your browser</h2>
    <div class="grid grid-2">
      <a class="card card-link" href="${link('/compare/')}">
        <span class="pill pill-ok">Offline · Zero uploads</span>
        <h3>Compare two JSON snapshots</h3>
        <p class="muted">Drop before.json and after.json to separate regressions from coverage loss, preview a sandboxed zero-JS HTML report and download it locally. Includes 3 instant synthetic scenarios and BOM-safe JSON reading.</p>
        <span class="more">Compare reports →</span>
      </a>
      <a class="card card-link" href="${link('/robots-txt-checker/')}">
        <span class="pill">Offline</span>
        <h3>robots.txt 10-bot checker</h3>
        <p class="muted">Simulate Googlebot, AdsBot-Google, Mediapartners-Google, OAI-SearchBot, ChatGPT-User, PerplexityBot, Google-Extended, GPTBot, ClaudeBot and CCBot per path. Longest match, Allow tie-break, warnings and sitemaps.</p>
        <span class="more">Open the checker →</span>
      </a>
      <a class="card card-link" href="${link('/ads-txt-checker/')}">
        <span class="pill">Offline</span>
        <h3>ads.txt validator</h3>
        <p class="muted">Check IAB ads.txt 1.1 structure: fields, DIRECT and RESELLER records, directives, Google publisher IDs, placeholder detection and duplicate or conflicting seller records.</p>
        <span class="more">Validate ads.txt →</span>
      </a>
      <a class="card card-link" href="${link('/playbooks/')}">
        <span class="pill">Reference</span>
        <h3>Playbooks for all 20 checks</h3>
        <p class="muted">Every check with why it matters, Generic, WordPress and Cloudflare steps, expected re-check signal, T+3 to T+14 window, and a rollback step.</p>
        <span class="more">Browse playbooks →</span>
      </a>
    </div>
    <p class="small muted" style="margin-top: 0.9rem">Want to inspect a standalone export first? <a href="${link('/examples/report.html')}">View sample HTML report</a> — zero JavaScript, zero external requests.</p>
  </section>

  <section aria-labelledby="study-highlights-title">
    <span class="eyebrow">Aggregate study · December 26, 2026</span>
    <h2 id="study-highlights-title">What 200 sites showed on December 26, 2026</h2>
    <p class="lede">A bounded, read-only scan of 200 Tranco-ranked sites across publishers, SaaS/dev-docs, e-commerce and long-tail cohorts. Aggregate-only: zero third-party domains named.</p>
    <div class="stat-grid">
      <div class="stat"><span class="stat-value">64/200</span><span class="stat-label">served valid Markdown at /llms.txt (32.0%; SaaS 70.0% vs publishers 14.0%)</span></div>
      <div class="stat"><span class="stat-value">42/200</span><span class="stat-label">returned a WAF-class status in v3 (21.0%; e-commerce 46.0%)</span></div>
      <div class="stat"><span class="stat-value">0/200</span><span class="stat-label">returned HTTP 402, crawler-pricing or Content-Signal headers</span></div>
      <div class="stat"><span class="stat-value">67.06% → 65.88%</span><span class="stat-label">Cloudflare HTTP 200 survival, v2 → v3 (−1.18 pts)</span></div>
      <div class="stat"><span class="stat-value">38.4%</span><span class="stat-label">median share of total TTFB spent in DNS + TCP + TLS</span></div>
      <div class="stat"><span class="stat-value">197/200</span><span class="stat-label">reports had partial coverage (3 complete)</span></div>
    </div>
    <div class="cta-row">
      <a class="btn btn-primary" href="${link('/study/200-site-crawler-report/')}">Read the full report and download CSVs</a>
    </div>
  </section>

  <section aria-labelledby="automation-title">
    <span class="eyebrow">Automation</span>
    <h2 id="automation-title">Drop it into CI or an agent runtime</h2>
    <div class="grid grid-2">
      <div class="card">
        <h3>GitHub Action</h3>
        <p class="muted">One self-contained node24 action handles check and diff modes with HTML, SARIF, JSON, annotations and step summaries.</p>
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
    sarif-file: crawlvet.sarif</code></pre>
            <button class="btn btn-small" type="button" data-copy-value="- name: CrawlVet
  uses: shivammodiin/crawlvet@v1
  with:
    mode: check
    target: https://example.com
    profile: auto
    fail-on: fail
    json-file: crawlvet-report.json
    sarif-file: crawlvet.sarif">Copy</button>
          </div>
          <p class="copy-status" role="status" aria-live="polite"></p>
        </div>
      </div>
      <div class="card">
        <h3>MCP server</h3>
        <p class="muted">Add the read-only stdio server to an agent runtime. Five tools; <code>allowLocal</code> is permanently forbidden.</p>
        <div data-copy-wrap>
          <div class="copy-box">
            <pre><code>{
  "mcpServers": {
    "crawlvet": {
      "command": "npx",
      "args": ["-y", "crawlvet-mcp"]
    }
  }
}</code></pre>
            <button class="btn btn-small" type="button" data-copy-value='{
  "mcpServers": {
    "crawlvet": {
      "command": "npx",
      "args": ["-y", "crawlvet-mcp"]
    }
  }
}'>Copy</button>
          </div>
          <p class="copy-status" role="status" aria-live="polite"></p>
        </div>
      </div>
    </div>
  </section>

  <section aria-labelledby="faq-title" class="faq">
    <span class="eyebrow">FAQ</span>
    <h2 id="faq-title">Questions engineers ask</h2>
    ${FAQ.map(
      (item) => `<details><summary>${esc(item.q)}</summary><p>${esc(item.a)}</p></details>`,
    ).join('\n    ')}
  </section>`;
}

function compareBody() {
  const cliCommand = 'npx crawlvet diff before.json after.json --format html --out report.html';
  return `<section>
    <span class="eyebrow">Offline browser tool</span>
    <h1>Compare two CrawlVet JSON reports</h1>
    <p class="lede">Load a baseline and current CheckReport v3 JSON file to separate real regressions from lost coverage, inspect the 10-bot diff matrix and export a portable, zero-JS HTML report.</p>
    <p class="privacy-badge">Your files stay in this browser. Zero uploads.</p>
    <noscript><div class="callout">This tool needs JavaScript to compare JSON snapshots locally. Your files never leave your device.</div></noscript>

    <div class="compare-drop-grid">
      <div class="compare-drop" id="compare-before-drop">
        <label class="compare-drop-title" for="compare-before-input">Baseline report (before.json)</label>
        <p class="small muted" style="margin: 0">Drop a JSON snapshot here or choose a file.</p>
        <input class="compare-file-input" id="compare-before-input" type="file" accept=".json,application/json">
        <p class="compare-file-meta" id="compare-before-meta">No file selected (max 2.00 MiB JSON).</p>
      </div>
      <div class="compare-drop" id="compare-after-drop">
        <label class="compare-drop-title" for="compare-after-input">Current report (after.json)</label>
        <p class="small muted" style="margin: 0">Drop a JSON snapshot here or choose a file.</p>
        <input class="compare-file-input" id="compare-after-input" type="file" accept=".json,application/json">
        <p class="compare-file-meta" id="compare-after-meta">No file selected (max 2.00 MiB JSON).</p>
      </div>
    </div>

    <div class="compare-controls">
      <div class="compare-demo-group">
        <span class="compare-demo-label">Instant synthetic demos (no upload, no network)</span>
        <div class="compare-demo-row" role="group" aria-label="Synthetic demo scenarios">
          <button class="compare-demo-btn" type="button" data-demo-scenario="accidental-noindex" aria-pressed="false">Accidental noindex &amp; canonical drift</button>
          <button class="compare-demo-btn" type="button" data-demo-scenario="coverage-lost" aria-pressed="false">WAF challenge — coverage lost</button>
          <button class="compare-demo-btn" type="button" data-demo-scenario="clean-release" aria-pressed="false">Clean deployment — zero regressions</button>
        </div>
        <p class="compare-scenario-status" id="compare-scenario-status" role="status" aria-live="polite">Select a synthetic scenario or drop your own before.json and after.json files (UTF-8, UTF-8 BOM, UTF-16 LE/BE).</p>
      </div>
      <label class="compare-check-label" for="compare-allow-domain-mapping">
        <input id="compare-allow-domain-mapping" type="checkbox">
        <span>Allow comparing two different domains (staging vs production)</span>
      </label>
      <div class="tool-actions" style="margin: 0">
        <button class="btn btn-primary" type="button" id="compare-load-demo">Try synthetic example</button>
        <button class="btn" type="button" id="compare-download" disabled>Download portable HTML report</button>
        <button class="btn" type="button" id="compare-reset">Reset</button>
        <a class="btn btn-small" href="${link('/examples/report.html')}">View sample HTML report</a>
      </div>
      <p class="small muted" style="margin: 0">Three embedded synthetic scenarios on <code>example.test</code>. Accepts UTF-8, UTF-8 BOM, and UTF-16 LE/BE JSON files (including PowerShell output). Hard limit: 2.00 MiB per file, enforced before parsing. Zero browser storage, zero cookies, zero network requests.</p>
    </div>

    <div class="compare-alert" id="compare-error" role="alert" hidden></div>

    <div class="compare-output" id="compare-output" hidden>
      <div class="compare-summary" id="compare-summary" role="status" aria-live="polite"></div>
      <div class="compare-frame-wrap">
        <p class="small muted" style="margin: 0">Sandboxed preview of the exact zero-JS portable HTML report (<code>sandbox=""</code> — scripts, cookies and same-origin access are disabled). Disclosures expand natively without JavaScript.</p>
        <iframe id="compare-frame" class="compare-frame" sandbox="" title="CrawlVet portable diff report preview"></iframe>
      </div>
    </div>

    <script defer src="${link('/assets/compare-tool.js')}"></script>
  </section>

  <section class="prose" aria-labelledby="compare-cli-title">
    <h2 id="compare-cli-title">CLI equivalent</h2>
    <p>Generate the exact same portable HTML diff report from a terminal or CI workflow:</p>
    <div data-copy-wrap>
      <div class="copy-box">
        <code>${esc(cliCommand)}</code>
        <button class="btn btn-small" type="button" data-copy-value="${esc(cliCommand)}">Copy</button>
      </div>
      <p class="copy-status" role="status" aria-live="polite"></p>
    </div>
    <p class="small muted">Add <code>--fail-on regression</code> to exit with code 3 on regressions or coverage loss. See the <a href="${link('/playbooks/')}">fix playbooks</a> for remediation and rollback steps.</p>
  </section>

  <section class="prose">
    <div class="callout"><strong>Static-HTTP limitations.</strong> CrawlVet compares raw static-HTTP snapshots only: it executes no JavaScript, uses no cookies or authenticated sessions, and caps each CLI run at 10 GET requests. A status moving from PASS or FAIL to UNKNOWN means coverage was lost (for example via a WAF challenge or timeout), never that the issue was resolved. Prior FAIL items that lose coverage remain unresolved.</div>
  </section>`;
}

function robotsBody() {
  const cliCommand = 'npx crawlvet robots robots.txt --paths /,/blog --format markdown';
  return `<section>
    <span class="eyebrow">Offline browser tool</span>
    <h1>robots.txt 10-bot checker</h1>
    <p class="lede">Paste a robots.txt file and see how ten search, ad, AI-search and AI-training crawlers are treated for each path. Longest-match rules, Allow-wins ties, exact product-token groups and the <code>*</code> fallback.</p>
    <p class="privacy-badge">Runs 100% locally in your browser — nothing leaves this page.</p>
    <noscript><div class="callout">This tool needs JavaScript to evaluate robots.txt locally. Nothing is uploaded.</div></noscript>
    <div class="tool-grid">
      <div class="panel">
        <div class="field">
          <label class="field-label" for="robots-input">robots.txt content <span class="field-hint">sample preloaded; paste or edit</span></label>
          <textarea id="robots-input" spellcheck="false" autocomplete="off" rows="16" aria-describedby="robots-input-hint"></textarea>
          <p class="field-hint" id="robots-input-hint">Limits: 512 KiB, 20,000 lines. Comments start with #.</p>
        </div>
        <div class="field">
          <label class="field-label" for="robots-paths">Paths to simulate <span class="field-hint">comma or newline separated</span></label>
          <input id="robots-paths" type="text" value="/, /blog, /pricing, /api" spellcheck="false" autocomplete="off">
        </div>
        <div class="tool-actions">
          <button class="btn btn-primary" type="button" id="robots-run">Analyze robots.txt</button>
          <button class="btn btn-small" type="button" id="robots-reset-sample">Reset sample</button>
        </div>
      </div>
      <div class="panel" aria-live="polite">
        <div id="robots-results"></div>
        <textarea id="robots-report-out" hidden aria-hidden="true" tabindex="-1"></textarea>
      </div>
    </div>
    <script defer src="${link('/assets/robots-tool.js')}"></script>
  </section>

  <section class="prose" aria-labelledby="robots-rules-title">
    <h2 id="robots-rules-title">What this simulator checks</h2>
    <p>This page mirrors the offline analyzer in <code>@crawlvet/checker</code> (an RFC 9309 subset). It parses the file locally with no network request, extracts <code>Sitemap:</code> lines, reports malformed lines, and evaluates all ten bots in three groups:</p>
    <ul>
      <li><strong>Search &amp; Ad</strong>: Googlebot, AdsBot-Google, Mediapartners-Google.</li>
      <li><strong>AI Search</strong>: OAI-SearchBot, ChatGPT-User, PerplexityBot.</li>
      <li><strong>AI Training</strong>: Google-Extended, GPTBot, ClaudeBot, CCBot.</li>
    </ul>
    <p>Rule selection follows the common robots.txt contract: an exact product-token group takes precedence over the <code>*</code> group; matching rules choose the longest pattern; if an Allow and a Disallow rule have equal length, Allow wins; a pattern ending in <code>$</code> anchors the end; <code>*</code> matches any run of characters; an empty <code>Disallow:</code> allows everything; an unparseable or empty file allows every path.</p>
    <h3>CLI equivalent</h3>
    <div data-copy-wrap>
      <div class="copy-box">
        <code>${esc(cliCommand)}</code>
        <button class="btn btn-small" type="button" data-copy-value="${esc(cliCommand)}">Copy</button>
      </div>
      <p class="copy-status" role="status" aria-live="polite"></p>
    </div>
    <p class="small muted">The CLI can also fetch a public robots.txt through the strict SSRF guard (static HTTP, no JavaScript). See the <a href="${link('/playbooks/')}">fix playbooks</a> for check 3 remediation steps.</p>
  </section>

  <section class="prose">
    <div class="callout"><strong>Static-HTTP limitations.</strong> This tool simulates pasted rules offline. It does not execute JavaScript, cannot tell how a specific crawler handles non-standard extensions, and cannot observe whether a WAF or bot challenge blocks a crawler before <code>robots.txt</code> is served.</div>
  </section>`;
}

function adsBody() {
  const cliCommand = 'npx crawlvet ads ads.txt --format json';
  return `<section>
    <span class="eyebrow">Offline browser tool</span>
    <h1>ads.txt validator</h1>
    <p class="lede">Paste an ads.txt file to check IAB Tech Lab ads.txt 1.1 structure and hygiene: fields, DIRECT and RESELLER records, directives, Google publisher IDs, placeholders and conflicting seller records.</p>
    <p class="privacy-badge">Runs 100% locally in your browser — nothing leaves this page.</p>
    <noscript><div class="callout">This tool needs JavaScript to lint ads.txt locally. Nothing is uploaded.</div></noscript>
    <div class="tool-grid">
      <div class="panel">
        <div class="field">
          <label class="field-label" for="ads-input">ads.txt content <span class="field-hint">sample preloaded; paste or edit</span></label>
          <textarea id="ads-input" spellcheck="false" autocomplete="off" rows="16" aria-describedby="ads-input-hint"></textarea>
          <p class="field-hint" id="ads-input-hint">Limits: 128 KiB, 2,500 lines. Comments start with #.</p>
        </div>
        <div class="tool-actions">
          <button class="btn btn-primary" type="button" id="ads-run">Validate ads.txt</button>
          <button class="btn btn-small" type="button" id="ads-load-clean">Load clean sample</button>
          <button class="btn btn-small" type="button" id="ads-load-issues">Load sample with issues</button>
          <button class="btn btn-small" type="button" id="ads-reset">Reset</button>
        </div>
      </div>
      <div class="panel" aria-live="polite">
        <div id="ads-results"></div>
        <textarea id="ads-report-out" hidden aria-hidden="true" tabindex="-1"></textarea>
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
      <li>Repeated domain and account pairs are flagged as duplicate seller records, conflicting relationships or different certificates, with the earlier line number.</li>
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
    <p class="small muted">For remediation guidance see the <a href="${link('/playbooks/')}#check-16">ads.txt hygiene playbook</a>.</p>
  </section>`;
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
    <p class="lede">Every CrawlVet v3 check with why it matters, steps for Generic, WordPress and Cloudflare stacks, the expected re-check signal, a T+3 to T+14 verification window and a rollback step. Generated from the live <code>@crawlvet/playbooks</code> package.</p>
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
    <p>Run <code>npx crawlvet check &lt;url&gt; --explain</code> or open the attention items in a report, find the matching check id here, apply one change at a time, then re-check inside the stated verification window. Each playbook ends with a rollback step so a change can be reverted without guesswork.</p>
    <h3>CLI equivalent</h3>
    <div data-copy-wrap>
      <div class="copy-box">
        <code>npx crawlvet playbook all --format markdown</code>
        <button class="btn btn-small" type="button" data-copy-value="npx crawlvet playbook all --format markdown">Copy</button>
      </div>
      <p class="copy-status" role="status" aria-live="polite"></p>
    </div>
    <p class="small muted">Fetch a single check with <code>npx crawlvet playbook &lt;id|key&gt; --format markdown</code>, or call the read-only MCP tool <code>get_fix_playbook</code> with <code>checkId</code> 1–20.</p>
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
        author: { '@type': 'Organization', name: 'CrawlVet' },
        publisher: { '@type': 'Organization', name: 'CrawlVet' },
        mainEntityOfPage: canonical('/study/200-site-crawler-report/'),
        url: canonical('/study/200-site-crawler-report/'),
      },
      {
        '@type': 'Dataset',
        name: 'CrawlVet 200-site aggregate crawler study (December 26, 2026)',
        description:
          'Six aggregate CSV datasets: bucket survival, CDN survival A/B, 10-bot robots.txt disallow rates, /llms.txt and HTTP 402 adoption, TTFB timing breakdown and defect prevalence.',
        datePublished: '2026-12-26',
        dateModified: LAST_MOD,
        creator: { '@type': 'Organization', name: 'CrawlVet' },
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
      <p class="lede">What a polite, non-JS HTTP client actually observed across 200 Tranco-ranked websites on December 26, 2026 — and where the public AI-crawler debate diverges from live bytes.</p>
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
      <p class="lede">All five charts and the defect table below are rendered at build time from the exact CSV datasets in <code>site/data/</code>.</p>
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

    <section aria-labelledby="downloads-title">
      <h2 id="downloads-title">Download the aggregate datasets</h2>
      <p class="muted">Six CSV files — the exact source for every chart above. Aggregate-only; no individual domains.</p>
      <ul class="download-list">
        ${downloads}
      </ul>
      <p class="small muted">${csvDownloads} datasets · dated December 26, 2026 · generated from verified aggregate counts.</p>
    </section>
  </article>`,
  };
}

function mdRouteFor(routePath) {
  return routePath === '/' ? '/index.md' : `${routePath}index.md`;
}

function buildHomeMarkdown() {
  const faqLines = FAQ.map((item) => `### ${item.q}\n\n${item.a}`).join('\n\n');
  const personaLines = PERSONAS.map(
    (p) =>
      `### ${p.label} — ${p.title}\n\n\`\`\`bash\n${p.command}\n\`\`\`\n\n${p.outcome.map((line) => `- ${line}`).join('\n')}`,
  ).join('\n\n');
  return `# CrawlVet

> CrawlVet checks the HTTP, crawl, indexing, \`robots.txt\`, \`/llms.txt\`, \`ads.txt\`, and metadata layer of a website before and after deployments, plugin updates, or CDN changes. It runs 20 deterministic checks (\`v3\`) over at most 10 read-only GET requests, flags regressions with coverage-aware diffs (\`COVERAGE_LOST\` is never treated as a recovery), and ships as a zero-account, zero-DB, MIT-licensed CLI, typed SDK, GitHub Action, portable HTML reporter, SARIF 2.1.0 emitter, and read-only MCP stdio server.

Canonical HTML: ${canonical('/')}
Markdown index: ${canonical('/llms.txt')}
Source repository: https://github.com/shivammodiin/crawlvet

## Quickstart

\`\`\`bash
npx crawlvet@1.0.0 check https://example.com
npx crawlvet@1.0.0 init --profile saas
npx crawlvet@1.0.0 diff before.json after.json --fail-on regression --format html --out diff.html
\`\`\`

## Key facts

- 20 deterministic checks (\`v3\`, SARIF \`CV001\`–\`CV020\`)
- 10-bot \`robots.txt\` matrix (\`search_ad\`, \`ai_search\`, \`ai_training\`)
- Optional non-scored \`/llms.txt\` classification (Google Search ignores \`llms.txt\` for ranking)
- At most 10 physical GET requests per run; no JavaScript execution, no cookies, zero telemetry
- Connect-time SSRF IP pinning; loopback requires CLI-only \`--allow-local\` (\`crawlvet-mcp\` rejects \`allowLocal\` with \`-32602\`)
- Exit codes: \`0\` clean/below threshold · \`1\` runtime error · \`2\` usage/config error · \`3\` policy threshold triggered
- Node.js \`>=22.14.0\` · MIT license · free (\`₹0/month\`)

## Workflows

${personaLines}

## Offline browser tools & Markdown twins

- Compare reports: ${canonical('/compare/')} (Markdown: ${canonical('/compare/index.md')})
- robots.txt 10-bot checker: ${canonical('/robots-txt-checker/')} (Markdown: ${canonical('/robots-txt-checker/index.md')})
- ads.txt validator: ${canonical('/ads-txt-checker/')} (Markdown: ${canonical('/ads-txt-checker/index.md')})
- Fix playbooks (20 checks): ${canonical('/playbooks/')} (Markdown: ${canonical('/playbooks/index.md')})
- 200-site crawler report (Dec 26, 2026): ${canonical('/study/200-site-crawler-report/')} (Markdown: ${canonical('/study/200-site-crawler-report/index.md')})
- Sample portable HTML report: ${canonical('/examples/report.html')}

## Frequently Asked Questions

${faqLines}
`;
}

function buildCompareMarkdown() {
  return `# Compare Two CrawlVet JSON Reports

> Offline browser comparator for \`CheckReport\` v3 JSON snapshots. Separates regressions from coverage loss, previews a sandboxed zero-JS HTML report, and downloads it locally with zero uploads and zero network calls.

Canonical HTML: ${canonical('/compare/')}

## Embedded synthetic scenarios (no upload required)

- \`#example=accidental-noindex\` — Accidental noindex & canonical drift (default)
- \`#example=coverage-lost\` — WAF challenge — coverage lost (shows why \`UNKNOWN\` is never a recovery)
- \`#example=clean-release\` — Clean deployment — zero regressions (20 unchanged checks)

## Encoding and file limits

- Accepts UTF-8, UTF-8 BOM (\`0xEF 0xBB 0xBF\`), UTF-16 LE BOM (\`0xFF 0xFE\`), and UTF-16 BE BOM (\`0xFE 0xFF\`) JSON files, including Windows PowerShell output.
- Hard limit: \`2.00 MiB\` per file enforced before parsing.
- Zero browser storage, zero cookies, zero network requests.

## CLI equivalent

\`\`\`bash
npx crawlvet@1.0.0 diff before.json after.json --fail-on regression --format html --out report.html
\`\`\`

## Transition classes

- \`REGRESSION\`: observed severity worsened, page field regressed, or bot flipped \`allow -> block\` (exit \`3\` on \`--fail-on regression\`).
- \`COVERAGE_LOST\`: observed status became \`UNKNOWN\` or \`NOT_APPLICABLE\`. Never treated as recovery; prior \`FAIL\` remains unresolved (exit \`3\` unless \`policy.coverageLoss: "ignore"\`).
- \`IMPROVEMENT\`: observed severity improved or bot flipped \`block -> allow\`.
- \`COVERAGE_GAINED\`: previously unobserved check is now observed. Never treated as improvement.
- \`NOT_COMPARABLE\`: schema, check-set, observation mode, or domain mismatch (use \`--allow-target-mapping\` intentionally for staging vs production).
- \`UNCHANGED\`: identical status before and after.

## Static-HTTP limits

Raw static HTTP snapshots only: no JavaScript execution, no cookies, max 10 GET requests per CLI run.
`;
}

function buildRobotsMarkdown() {
  return `# robots.txt 10-Bot Checker

> Offline browser simulator mirroring \`@crawlvet/checker\` (RFC 9309 subset). Evaluates 10 search, ad, AI-search, and AI-training bots per path with zero uploads.

Canonical HTML: ${canonical('/robots-txt-checker/')}

## Bots evaluated

- **Search & Ad (\`search_ad\`)**: \`Googlebot\`, \`AdsBot-Google\`, \`Mediapartners-Google\` (only these three drive check \`#3\` verdicts)
- **AI Search (\`ai_search\`)**: \`OAI-SearchBot\`, \`ChatGPT-User\` (user-initiated fetch token), \`PerplexityBot\`
- **AI Training (\`ai_training\`)**: \`Google-Extended\` (product-use control token, not Search indexing), \`GPTBot\`, \`ClaudeBot\`, \`CCBot\`

## Rule semantics

- Exact product-token group takes precedence over \`*\`.
- Longest matching pattern wins; \`Allow\` wins ties.
- \`$\` anchors end-of-path; \`*\` matches any run of characters; empty \`Disallow:\` allows all.
- Limits: \`512 KiB\`, \`20,000\` lines.

## CLI equivalent

\`\`\`bash
npx crawlvet@1.0.0 robots ./public/robots.txt --paths /,/blog --format markdown
cat ./public/robots.txt | npx crawlvet@1.0.0 robots - --paths /,/blog --format json
\`\`\`

PowerShell BOM-safe stdin is supported automatically. See also fix playbook \`#3\`: ${canonical('/playbooks/index.md')}#check-3
`;
}

function buildAdsMarkdown() {
  return `# ads.txt Validator

> Offline structural validator mirroring IAB Tech Lab \`ads.txt\` 1.1 syntax and hygiene checks. Lints pasted rules locally with zero uploads and zero network fetches.

Canonical HTML: ${canonical('/ads-txt-checker/')}

## Structural rules checked

- Seller records: \`domain, account, DIRECT|RESELLER[, certificate]\` (bare seller hostname, no scheme/path/port).
- Google seller records: \`pub-\` followed by exactly 16 digits; placeholder IDs flagged.
- Directives recognized: \`CONTACT\`, \`OWNERDOMAIN\`, \`MANAGERDOMAIN\`, \`SUBDOMAIN\`, \`INVENTORYPARTNERDOMAIN\`.
- Detects duplicate seller records, conflicting relationships, and differing certification IDs with line numbers.
- Limits: \`128 KiB\`, \`2,500\` lines; displays up to \`100\` issues.

## Scope caveat

Structural syntax lint only: does not fetch live bytes, execute JavaScript, or verify seller authorization, inventory ownership, or revenue.

## CLI equivalent

\`\`\`bash
npx crawlvet@1.0.0 ads ./public/ads.txt --format json
cat ./public/ads.txt | npx crawlvet@1.0.0 ads - --format markdown
\`\`\`

See also fix playbook \`#16\`: ${canonical('/playbooks/index.md')}#check-16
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

> Generated directly from \`@crawlvet/playbooks\`. Every CrawlVet \`v3\` check includes Generic, WordPress, and Cloudflare remediation steps, expected re-check signal, verification window (\`T+3\` to \`T+14\`), and rollback guidance.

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
  return `# 200-Site Crawler Report (December 26, 2026)

> Aggregate-only bounded crawl across 200 public sites from Tranco daily list \`ZZ79G\` (2026-12-25; ranks \`#503\`–\`#98,883\`, four 50-site cohorts). Zero third-party domains named. Single workstation IP, honest non-JS HTTP client, no cookies, max 10 requests/site.

Canonical HTML: ${canonical('/study/200-site-crawler-report/')}
Citation metadata: https://github.com/shivammodiin/crawlvet/blob/main/CITATION.cff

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
            '@type': 'SoftwareApplication',
            name: 'CrawlVet',
            softwareVersion: '1.0.0',
            applicationCategory: 'DeveloperApplication',
            operatingSystem: 'Node.js 22 or newer on any OS; MCP over stdio',
            description:
              'Polite, SSRF-safe technical site checker with 20 deterministic checks, a 10-bot robots.txt matrix, non-scored /llms.txt classification, ads.txt lint, portable zero-JS HTML reports, offline before/after diffs, SARIF output and a read-only MCP server.',
            url: canonical('/'),
            offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
            featureList: [
              '20 deterministic checks (v3)',
              '10-bot robots.txt matrix',
              '/llms.txt classification (non-scored)',
              'ads.txt structural lint',
              'Portable zero-JS HTML reports',
              'Offline before/after report diffs with coverage classes',
              'SARIF 2.1.0 and GitHub annotations',
              'Read-only MCP server with five tools',
            ],
          },
          {
            '@type': 'SoftwareSourceCode',
            name: 'CrawlVet',
            codeRepository: 'https://github.com/shivammodiin/crawlvet',
            version: '1.0.0',
            description:
              'Open-source, MIT-licensed technical site checker monorepo (CLI, pure diff engine, portable HTML renderer, playbooks, GitHub Action and read-only MCP server).',
            programmingLanguage: 'TypeScript',
            runtimePlatform: 'Node.js 22+',
            license: 'https://opensource.org/licenses/MIT',
            url: canonical('/'),
          },
          {
            '@type': 'FAQPage',
            mainEntity: FAQ.map((item) => ({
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
              'Browser-only comparator for two CrawlVet CheckReport v3 JSON files. Separates regressions from coverage loss, previews a sandboxed zero-JS HTML report and exports it locally with zero uploads.',
            offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
            isPartOf: { '@type': 'WebSite', name: 'CrawlVet', url: canonical('/') },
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
      'Simulate 10 search, ad, AI-search and AI-training bots against any robots.txt in your browser. Exact longest-match rules, warnings, sitemaps, zero uploads.',
    buildMd: buildRobotsMarkdown,
    build: () => ({
      body: robotsBody(),
      jsonLd: {
        '@context': 'https://schema.org',
        '@graph': [
          {
            '@type': 'WebApplication',
            name: 'robots.txt 10-bot checker',
            applicationCategory: 'DeveloperApplication',
            operatingSystem: 'Any modern browser',
            url: canonical('/robots-txt-checker/'),
            description:
              'Free browser-side robots.txt simulator for ten search, ad, AI-search and AI-training crawlers with longest-match evaluation, Allow tie-break and sitemap extraction.',
            offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
            isPartOf: { '@type': 'WebSite', name: 'CrawlVet', url: canonical('/') },
          },
          breadcrumbList([
            ['Home', '/'],
            ['robots.txt 10-bot checker', '/robots-txt-checker/'],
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
      'Lint ads.txt syntax and structural hygiene offline: DIRECT/RESELLER counts, directives, Google publisher IDs, duplicates and line-level issues. Stays local.',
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
              'Browser-side ads.txt structural validator mirroring IAB ads.txt 1.1 field and directive rules, Google publisher ID checks, placeholder detection and duplicate checks.',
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
  { path: '/', label: 'Home', key: 'home' },
  { path: '/compare/', label: 'Compare', key: 'compare' },
  { path: '/robots-txt-checker/', label: 'robots.txt', key: 'robots' },
  { path: '/ads-txt-checker/', label: 'ads.txt', key: 'ads' },
  { path: '/playbooks/', label: 'Playbooks', key: 'playbooks' },
  { path: '/study/200-site-crawler-report/', label: 'Study', key: 'study' },
];

function brandSvg() {
  return `<svg viewBox="0 0 64 64" aria-hidden="true" focusable="false"><rect width="64" height="64" rx="14" fill="var(--accent)"></rect><path d="M14 22 L26 44 L38 22" fill="none" stroke="var(--accent-ink)" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"></path><path d="M36 40 L44 48 L54 30" fill="none" stroke="var(--accent-ink)" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"></path></svg>`;
}

function renderPage({ path, title, description, active, body, jsonLd, ogType = 'website' }) {
  const canonicalUrl = canonical(path);
  const mdTwinUrl = canonical(mdRouteFor(path));
  const ogImage = `${BASE_URL}/og.png`;
  const ogImageAlt =
    'CrawlVet — polite, SSRF-safe site checks: 20 deterministic checks, 10-bot robots.txt matrix, /llms.txt, ads.txt, diffs, CLI, MCP, and GitHub Action + SARIF.';
  const nav = NAV_ITEMS.map(
    (item) =>
      `<a href="${link(item.path)}"${item.key === active ? ' aria-current="page"' : ''}>${esc(item.label)}</a>`,
  ).join('\n        ');
  const footerNav = NAV_ITEMS.slice(1)
    .map((item) => `<a href="${link(item.path)}">${esc(item.label)}</a>`)
    .join('\n        ');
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
  <script>
    (function () {
      try {
        var stored = localStorage.getItem('crawlvet-theme');
        if (stored === 'light' || stored === 'dark') {
          document.documentElement.setAttribute('data-theme', stored);
        }
      } catch (error) {}
    })();
  </script>
  <script type="application/ld+json">${jsonForScript(jsonLd)}</script>
  <script defer src="${esc(link('/assets/app.js'))}"></script>
</head>
<body>
  <a class="skip-link" href="#content">Skip to content</a>
  <header class="site-header">
    <div class="header-inner">
      <a class="brand" href="${link('/')}">${brandSvg()}<span>CrawlVet</span></a>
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
      <p>CrawlVet — read-only, SSRF-safe site checks. No JavaScript execution, no telemetry. MIT licensed.</p>
      <nav class="footer-nav" aria-label="Footer">
        ${footerNav}
      </nav>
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

async function buildCompareBundle() {
  const outFile = join(DIST_DIR, 'assets', 'compare-tool.js');
  await esbuild({
    entryPoints: [join(SITE_DIR, 'src', 'compare-entry.ts')],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: ['es2022'],
    outfile: outFile,
    minify: false,
    legalComments: 'none',
    alias: {
      '@crawlvet/core': join(ROOT_DIR, 'packages', 'core', 'src', 'index.ts'),
      '@crawlvet/diff': join(ROOT_DIR, 'packages', 'diff', 'src', 'index.ts'),
      '@crawlvet/playbooks': join(ROOT_DIR, 'packages', 'playbooks', 'src', 'index.ts'),
    },
  });
  return statSync(outFile).size;
}

const PAGES_MIRRORED_FILES = new Set(['llms.txt', 'llms-full.txt', 'SKILL.md']);
const REPO_BLOB_BASE = 'https://github.com/shivammodiin/crawlvet/blob/main/';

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
  const liveOrigin = 'https://shivammodiin.github.io/crawlvet';
  const llmsText = rewriteLlmsLinks(
    readFileSync(join(ROOT_DIR, 'llms.txt'), 'utf8').replaceAll(liveOrigin, BASE_URL),
  );
  writeFileSync(join(DIST_DIR, 'llms.txt'), llmsText, 'utf8');
  for (const name of ['llms-full.txt', 'SKILL.md']) {
    const text = readFileSync(join(ROOT_DIR, name), 'utf8').replaceAll(liveOrigin, BASE_URL);
    writeFileSync(join(DIST_DIR, name), text, 'utf8');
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
  const compareBundleBytes = await buildCompareBundle();
  writePublicFiles();
  const examplesCopied = copyExamples();
  mirrorDiscoveryFiles();
  copyStudyData();
  const playbookCount = getAllPlaybooks().length;
  console.log(`CrawlVet site built at ${BASE_URL}`);
  for (const result of results) {
    console.log(`  /${result.file}  ${result.bytes} bytes`);
    console.log(`  /${result.mdFile}  ${result.mdBytes} bytes`);
  }
  console.log(`  /assets/compare-tool.js  ${compareBundleBytes} bytes`);
  console.log(`  playbooks rendered: ${playbookCount}`);
  console.log(`  examples copied: ${examplesCopied}`);
  console.log(`  study CSVs copied: ${readdirSync(join(DIST_DIR, 'study', 'data')).length}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

/**
 * Browser-only /config-builder/ controller.
 * Imports `validateConfig`, `CANONICAL_ROBOTS_TOKENS`, and `parseAdsTxtSellerLine` directly from
 * `@crawlvet/core` for live schema-exact validation, zero network calls, zero browser storage.
 */

import {
  CANONICAL_ROBOTS_TOKENS,
  type CanonicalRobotsToken,
  CHECK_REGISTRY,
  type CoverageLossPolicy,
  type PolicyFailOn,
  type PolicyProfile,
  parseAdsTxtSellerLine,
  type RobotsExpectation,
  validateConfig,
} from '../../packages/core/src/index.ts';

const SCHEMA_POINTER = './node_modules/crawlvet/schemas/config.v1.schema.json';
const GHA_RUN_ID_EXPR = `${'$'}{{ github.run_id }}`;

interface IgnoreDraft {
  checkId: number;
  reason: string;
}

interface BuilderState {
  presetId: string;
  profile: PolicyProfile;
  criticalPathsText: string;
  canonicalHost: string;
  indexablePathsText: string;
  robots: Partial<Record<CanonicalRobotsToken, RobotsExpectation>>;
  adsTxtText: string;
  ignore: IgnoreDraft[];
  failOn: PolicyFailOn;
  coverageLoss: CoverageLossPolicy;
  ciMode: 'live-url' | 'loopback-preview' | 'static-dir' | 'scheduled-diff';
  ciTarget: string;
  ciBaseUrl: string;
  ciAllowLocal: boolean;
  ciCommentOnPr: boolean;
  ciSarif: boolean;
  ciTitle: string;
  ciNotes: string;
}

interface BuilderPreset {
  readonly id: string;
  readonly label: string;
  readonly summary: string;
  readonly state: Omit<BuilderState, 'presetId'>;
}

const PRESETS: readonly BuilderPreset[] = [
  {
    id: 'nextjs-pr-preview',
    label: 'Next.js PR Preview',
    summary:
      'Loopback preview server on 127.0.0.1:3000 with allow-local and zero-JS HTML artifacts.',
    state: {
      profile: 'saas',
      criticalPathsText: '/\n/pricing\n/docs',
      canonicalHost: 'example.com',
      indexablePathsText: '/\n/pricing\n/docs',
      robots: {
        Googlebot: 'allow',
        'OAI-SearchBot': 'allow',
        GPTBot: 'observe',
      },
      adsTxtText: '',
      ignore: [],
      failOn: 'fail',
      coverageLoss: 'warn',
      ciMode: 'loopback-preview',
      ciTarget: 'http://127.0.0.1:3000',
      ciBaseUrl: '',
      ciAllowLocal: true,
      ciCommentOnPr: false,
      ciSarif: false,
      ciTitle: 'Next.js PR Preview Audit',
      ciNotes: 'Loopback check before merge',
    },
  },
  {
    id: 'astro-static-docs',
    label: 'Astro Static Docs',
    summary:
      'Offline static build directory audit (./dist) with --base-url and 0 network requests.',
    state: {
      profile: 'docs',
      criticalPathsText: '/\n/docs\n/guides',
      canonicalHost: 'docs.example.com',
      indexablePathsText: '/\n/docs',
      robots: {
        Googlebot: 'allow',
        'OAI-SearchBot': 'allow',
        'ChatGPT-User': 'allow',
        PerplexityBot: 'allow',
        GPTBot: 'observe',
      },
      adsTxtText: '',
      ignore: [],
      failOn: 'fail',
      coverageLoss: 'warn',
      ciMode: 'static-dir',
      ciTarget: './dist',
      ciBaseUrl: 'https://docs.example.com',
      ciAllowLocal: false,
      ciCommentOnPr: false,
      ciSarif: false,
      ciTitle: 'Astro Static Build Audit',
      ciNotes: 'Offline ./dist check with zero network requests',
    },
  },
  {
    id: 'wordpress-publisher',
    label: 'WordPress Publisher',
    summary:
      'Monetized publisher profile with required Google ads.txt line and split AI crawler policy.',
    state: {
      profile: 'publisher',
      criticalPathsText: '/\n/blog\n/about',
      canonicalHost: 'publisher.example.com',
      indexablePathsText: '/\n/blog',
      robots: {
        Googlebot: 'allow',
        'AdsBot-Google': 'allow',
        'Mediapartners-Google': 'allow',
        'OAI-SearchBot': 'allow',
        'ChatGPT-User': 'allow',
        'Google-Extended': 'disallow',
        GPTBot: 'disallow',
        ClaudeBot: 'disallow',
        CCBot: 'disallow',
      },
      adsTxtText: 'google.com, pub-4829173056182947, DIRECT, f08c47fec0942fa0',
      ignore: [],
      failOn: 'regression',
      coverageLoss: 'warn',
      ciMode: 'live-url',
      ciTarget: 'https://publisher.example.com',
      ciBaseUrl: '',
      ciAllowLocal: false,
      ciCommentOnPr: true,
      ciSarif: false,
      ciTitle: 'WordPress Publisher Check',
      ciNotes: 'Post-plugin update regression check',
    },
  },
  {
    id: 'scheduled-live-monitor',
    label: 'Scheduled Live Monitor',
    summary:
      'Weekly scheduled live check with cached baseline diff and SARIF Code Scanning upload.',
    state: {
      profile: 'ci',
      criticalPathsText: '/\n/pricing',
      canonicalHost: 'example.com',
      indexablePathsText: '/\n/pricing',
      robots: {
        Googlebot: 'allow',
        'AdsBot-Google': 'allow',
        'Mediapartners-Google': 'allow',
      },
      adsTxtText: '',
      ignore: [
        {
          checkId: 18,
          reason: 'Origin cold-start latency spikes occasionally on low-traffic weekly cron runs.',
        },
      ],
      failOn: 'regression',
      coverageLoss: 'warn',
      ciMode: 'scheduled-diff',
      ciTarget: 'https://example.com',
      ciBaseUrl: '',
      ciAllowLocal: false,
      ciCommentOnPr: false,
      ciSarif: true,
      ciTitle: 'Weekly Scheduled Regression Check',
      ciNotes: 'Automated weekly baseline diff',
    },
  },
];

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

function splitNonEmptyLines(raw: string): string[] {
  return raw
    .split(/\r?\n|,/)
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function splitLinesOnly(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function buildConfigObject(state: BuilderState): Record<string, unknown> {
  const obj: Record<string, unknown> = {
    $schema: SCHEMA_POINTER,
    version: 1,
    profile: state.profile,
  };

  const criticalPaths = splitNonEmptyLines(state.criticalPathsText);
  if (criticalPaths.length > 0) {
    obj.criticalPaths = criticalPaths;
  }

  const expect: Record<string, unknown> = {};
  const host = state.canonicalHost.trim();
  if (host !== '') {
    expect.canonicalHost = host;
  }

  const indexablePaths = splitNonEmptyLines(state.indexablePathsText);
  if (indexablePaths.length > 0) {
    expect.indexablePaths = indexablePaths;
  }

  const robotsEntries: Record<string, RobotsExpectation> = {};
  for (const token of CANONICAL_ROBOTS_TOKENS) {
    const val = state.robots[token];
    if (val) robotsEntries[token] = val;
  }
  if (Object.keys(robotsEntries).length > 0) {
    expect.robots = robotsEntries;
  }

  const adsLines = splitLinesOnly(state.adsTxtText);
  if (adsLines.length > 0) {
    expect.adsTxt = { requiredLines: adsLines };
  }

  if (Object.keys(expect).length > 0) {
    obj.expect = expect;
  }

  if (state.ignore.length > 0) {
    obj.ignore = state.ignore.map((entry) => ({
      checkId: entry.checkId,
      reason: entry.reason,
    }));
  }

  obj.policy = {
    failOn: state.failOn,
    coverageLoss: state.coverageLoss,
  };

  return obj;
}

function yamlQuote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function shellQuote(value: string): string {
  if (/^[a-zA-Z0-9._/:=-]+$/.test(value)) return value;
  return `"${value.replace(/["\\$`]/g, '\\$&')}"`;
}

function buildWorkflowYaml(state: BuilderState): string {
  const target = state.ciTarget.trim() || 'https://example.com';
  const baseUrl = state.ciBaseUrl.trim();
  const title = state.ciTitle.trim();
  const notes = state.ciNotes.trim();
  const lines: string[] = [];

  lines.push('name: CrawlVet Check');
  lines.push('');
  lines.push('on:');
  if (state.ciMode === 'scheduled-diff') {
    lines.push('  schedule:');
    lines.push("    - cron: '0 6 * * 1'");
    lines.push('  workflow_dispatch:');
  } else {
    lines.push('  pull_request:');
    lines.push('  workflow_dispatch:');
  }
  lines.push('');
  lines.push('permissions:');
  lines.push('  contents: read');
  if (state.ciCommentOnPr) {
    lines.push('  pull-requests: write');
  }
  if (state.ciSarif) {
    lines.push('  security-events: write');
  }
  lines.push('');
  lines.push('jobs:');
  lines.push('  crawlvet:');
  lines.push('    runs-on: ubuntu-latest');
  lines.push('    steps:');
  lines.push('      - uses: actions/checkout@v4');

  if (state.ciMode === 'loopback-preview') {
    lines.push('');
    lines.push('      - uses: actions/setup-node@v4');
    lines.push('        with:');
    lines.push('          node-version: 24');
    lines.push('');
    lines.push('      - name: Build and start local preview server');
    lines.push('        run: |');
    lines.push('          npm ci && npm run build');
    lines.push('          npm run start -- --hostname 127.0.0.1 --port 3000 &');
    lines.push('          echo "$!" > /tmp/preview.pid');
    lines.push('          npx --yes wait-on http://127.0.0.1:3000 --timeout 30000');
  } else if (state.ciMode === 'static-dir') {
    lines.push('');
    lines.push('      - uses: actions/setup-node@v4');
    lines.push('        with:');
    lines.push('          node-version: 24');
    lines.push('');
    lines.push('      - name: Build static output');
    lines.push('        run: npm ci && npm run build');
  } else if (state.ciMode === 'scheduled-diff') {
    lines.push('');
    lines.push('      - name: Restore previous CrawlVet baseline');
    lines.push('        id: baseline');
    lines.push('        uses: actions/cache/restore@v5');
    lines.push('        with:');
    lines.push('          path: reports/baseline.json');
    lines.push(`          key: crawlvet-baseline-${GHA_RUN_ID_EXPR}`);
    lines.push('          restore-keys: |');
    lines.push('            crawlvet-baseline-');
  }

  lines.push('');
  lines.push('      - name: Run CrawlVet check');
  lines.push('        uses: shivammodiin/crawlvet@v1');
  lines.push('        with:');
  lines.push('          mode: check');
  lines.push(`          target: ${yamlQuote(target)}`);
  lines.push('          config: crawlvet.config.json');
  lines.push(`          profile: ${state.profile}`);
  lines.push(`          fail-on: ${state.ciMode === 'scheduled-diff' ? 'never' : state.failOn}`);
  if (state.ciMode === 'static-dir' && baseUrl !== '') {
    lines.push(`          base-url: ${yamlQuote(baseUrl)}`);
  }
  if (state.ciAllowLocal) {
    lines.push("          allow-local: 'true'");
  }
  if (state.ciCommentOnPr) {
    lines.push("          comment-on-pr: 'true'");
  }
  if (title !== '') {
    lines.push(`          title: ${yamlQuote(title)}`);
  }
  if (notes !== '') {
    lines.push(`          notes: ${yamlQuote(notes)}`);
  }
  lines.push('          json-file: reports/after.json');
  lines.push('          html-file: reports/report.html');
  if (state.ciSarif) {
    lines.push('          sarif-file: reports/crawlvet.sarif');
  }

  if (state.ciMode === 'scheduled-diff') {
    lines.push('');
    lines.push('      - name: Diff against cached baseline');
    lines.push(
      "        if: steps.baseline.outputs.cache-hit != '' || hashFiles('reports/baseline.json') != ''",
    );
    lines.push('        uses: shivammodiin/crawlvet@v1');
    lines.push('        with:');
    lines.push('          mode: diff');
    lines.push('          baseline-path: reports/baseline.json');
    lines.push('          after: reports/after.json');
    lines.push('          config: crawlvet.config.json');
    lines.push(`          fail-on: ${state.failOn === 'never' ? 'never' : 'regression'}`);
    lines.push('          html-file: reports/diff.html');
    lines.push('');
    lines.push('      - name: Save latest snapshot as next baseline');
    lines.push('        if: always()');
    lines.push('        run: cp reports/after.json reports/baseline.json');
    lines.push('');
    lines.push('      - name: Cache baseline');
    lines.push('        if: always()');
    lines.push('        uses: actions/cache/save@v5');
    lines.push('        with:');
    lines.push('          path: reports/baseline.json');
    lines.push(`          key: crawlvet-baseline-${GHA_RUN_ID_EXPR}`);
  }

  if (state.ciMode === 'loopback-preview') {
    lines.push('');
    lines.push('      - name: Stop local preview server');
    lines.push('        if: always()');
    lines.push('        run: kill "$(cat /tmp/preview.pid)" 2>/dev/null || true');
  }

  if (state.ciSarif) {
    lines.push('');
    lines.push('      - name: Upload SARIF to GitHub Code Scanning');
    lines.push('        if: always()');
    lines.push('        uses: github/codeql-action/upload-sarif@v4');
    lines.push('        with:');
    lines.push('          sarif_file: reports/crawlvet.sarif');
    lines.push('          category: crawlvet');
  }

  lines.push('');
  lines.push('      - name: Upload portable HTML & JSON artifacts');
  lines.push('        if: always()');
  lines.push('        uses: actions/upload-artifact@v7');
  lines.push('        with:');
  lines.push('          name: crawlvet-reports');
  lines.push('          path: reports/');

  return `${lines.join('\n')}\n`;
}

function buildCliCommand(state: BuilderState): string {
  const target = state.ciTarget.trim() || 'https://example.com';
  const parts: string[] = ['npx', 'crawlvet@1.0.0', 'check', shellQuote(target)];
  parts.push('--config', 'crawlvet.config.json');
  parts.push('--profile', state.profile);
  if (state.ciMode === 'static-dir' && state.ciBaseUrl.trim() !== '') {
    parts.push('--base-url', shellQuote(state.ciBaseUrl.trim()));
  }
  if (state.ciAllowLocal) {
    parts.push('--allow-local');
  }
  const cliFailOn = state.failOn === 'regression' ? 'fail' : state.failOn;
  parts.push('--fail-on', cliFailOn);
  if (state.ciTitle.trim() !== '') {
    parts.push('--title', shellQuote(state.ciTitle.trim()));
  }
  if (state.ciNotes.trim() !== '') {
    parts.push('--notes', shellQuote(state.ciNotes.trim()));
  }
  parts.push('--format', 'html', '--out', 'report.html');
  return parts.join(' ');
}

function downloadFile(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}

function initConfigBuilder(): void {
  const presetButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-cb-preset]')];
  const presetSummary = byId<HTMLElement>('cb-preset-summary');
  const profileSelect = byId<HTMLSelectElement>('cb-profile');
  const criticalInput = byId<HTMLTextAreaElement>('cb-critical-paths');
  const hostInput = byId<HTMLInputElement>('cb-canonical-host');
  const indexableInput = byId<HTMLTextAreaElement>('cb-indexable-paths');
  const robotsGrid = byId<HTMLElement>('cb-robots-grid');
  const adsInput = byId<HTMLTextAreaElement>('cb-ads-lines');
  const adsHint = byId<HTMLElement>('cb-ads-hint');
  const ignoreList = byId<HTMLElement>('cb-ignore-list');
  const addIgnoreBtn = byId<HTMLButtonElement>('cb-add-ignore');
  const failOnSelect = byId<HTMLSelectElement>('cb-fail-on');
  const coverageLossSelect = byId<HTMLSelectElement>('cb-coverage-loss');
  const ciModeSelect = byId<HTMLSelectElement>('cb-ci-mode');
  const ciTargetInput = byId<HTMLInputElement>('cb-ci-target');
  const ciBaseUrlInput = byId<HTMLInputElement>('cb-ci-base-url');
  const ciAllowLocalCheck = byId<HTMLInputElement>('cb-ci-allow-local');
  const ciCommentPrCheck = byId<HTMLInputElement>('cb-ci-comment-pr');
  const ciSarifCheck = byId<HTMLInputElement>('cb-ci-sarif');
  const ciTitleInput = byId<HTMLInputElement>('cb-ci-title');
  const ciNotesInput = byId<HTMLInputElement>('cb-ci-notes');
  const validationBox = byId<HTMLElement>('cb-validation');
  const jsonCode = byId<HTMLElement>('cb-out-json');
  const yamlCode = byId<HTMLElement>('cb-out-yaml');
  const cliCode = byId<HTMLElement>('cb-out-cli');
  const jsonCopyTarget = byId<HTMLTextAreaElement>('cb-copy-json-val');
  const yamlCopyTarget = byId<HTMLTextAreaElement>('cb-copy-yaml-val');
  const cliCopyTarget = byId<HTMLTextAreaElement>('cb-copy-cli-val');
  const downloadJsonBtn = byId<HTMLButtonElement>('cb-download-json');
  const downloadYamlBtn = byId<HTMLButtonElement>('cb-download-yaml');

  if (
    !profileSelect ||
    !criticalInput ||
    !hostInput ||
    !indexableInput ||
    !robotsGrid ||
    !adsInput ||
    !ignoreList ||
    !addIgnoreBtn ||
    !failOnSelect ||
    !coverageLossSelect ||
    !ciModeSelect ||
    !ciTargetInput ||
    !ciBaseUrlInput ||
    !ciAllowLocalCheck ||
    !ciCommentPrCheck ||
    !ciSarifCheck ||
    !ciTitleInput ||
    !ciNotesInput ||
    !validationBox ||
    !jsonCode ||
    !yamlCode ||
    !cliCode
  ) {
    return;
  }

  const initialPreset = PRESETS[0];
  if (!initialPreset) return;

  const state: BuilderState = {
    presetId: initialPreset.id,
    ...structuredClone(initialPreset.state),
  };

  const robotSelects = new Map<CanonicalRobotsToken, HTMLSelectElement>();

  for (const token of CANONICAL_ROBOTS_TOKENS) {
    const row = makeEl('div', 'cb-robot-row');
    const label = makeEl('label', 'cb-robot-label', token);
    const selectId = `cb-bot-${token.toLowerCase()}`;
    label.htmlFor = selectId;
    const select = makeEl('select');
    select.id = selectId;
    for (const [val, text] of [
      ['', '(unset)'],
      ['allow', 'allow'],
      ['disallow', 'disallow'],
      ['observe', 'observe'],
    ] as const) {
      const opt = makeEl('option', undefined, text);
      opt.value = val;
      select.append(opt);
    }
    select.addEventListener('change', () => {
      const value = select.value;
      if (value === 'allow' || value === 'disallow' || value === 'observe') {
        state.robots[token] = value;
      } else {
        delete state.robots[token];
      }
      renderOutputs();
    });
    robotSelects.set(token, select);
    row.append(label, select);
    robotsGrid.append(row);
  }

  const renderIgnoreRows = (): void => {
    ignoreList.replaceChildren();
    if (state.ignore.length === 0) {
      ignoreList.append(
        makeEl(
          'p',
          'small muted',
          'No ignored checks. Ignored findings still preserve raw evidence on stderr.',
        ),
      );
      return;
    }
    state.ignore.forEach((entry, index) => {
      const row = makeEl('div', 'cb-ignore-row');
      const select = makeEl('select');
      select.setAttribute('aria-label', `Ignored check ID ${index + 1}`);
      for (const def of CHECK_REGISTRY) {
        const opt = makeEl('option', undefined, `#${def.id} ${def.key}`);
        opt.value = String(def.id);
        if (def.id === entry.checkId) opt.selected = true;
        select.append(opt);
      }
      select.addEventListener('change', () => {
        const parsed = Number.parseInt(select.value, 10);
        if (Number.isInteger(parsed)) {
          entry.checkId = parsed;
          renderOutputs();
        }
      });

      const reason = makeEl('input');
      reason.type = 'text';
      reason.value = entry.reason;
      reason.placeholder = 'Reason (8–240 chars required)';
      reason.setAttribute('aria-label', `Ignore reason ${index + 1}`);
      reason.addEventListener('input', () => {
        entry.reason = reason.value;
        renderOutputs();
      });

      const removeBtn = makeEl('button', 'btn btn-small', 'Remove');
      removeBtn.type = 'button';
      removeBtn.addEventListener('click', () => {
        state.ignore.splice(index, 1);
        renderIgnoreRows();
        renderOutputs();
      });

      row.append(select, reason, removeBtn);
      ignoreList.append(row);
    });
  };

  const renderAdsHint = (): void => {
    if (!adsHint) return;
    const lines = splitLinesOnly(state.adsTxtText);
    if (lines.length === 0) {
      adsHint.textContent =
        'Optional: one IAB seller line per row (domain, publisherId, DIRECT|RESELLER[, certAuthorityId]).';
      return;
    }
    const invalid = lines.filter((line) => parseAdsTxtSellerLine(line) === null);
    adsHint.textContent =
      invalid.length === 0
        ? `${lines.length} valid seller line(s) parsed by parseAdsTxtSellerLine().`
        : `${invalid.length} of ${lines.length} line(s) do not match IAB seller format.`;
  };

  let lastJson = '';
  let lastYaml = '';

  const renderOutputs = (): void => {
    renderAdsHint();
    const candidate = buildConfigObject(state);
    const result = validateConfig(candidate);

    validationBox.replaceChildren();
    const head = makeEl('div', 'cb-validation-head');
    if (result.ok) {
      head.append(
        makeEl('span', 'pill pill-ok', 'Valid config.v1 (exit 0)'),
        makeEl(
          'span',
          'small muted',
          'Validated live with @crawlvet/core validateConfig(). Ready to commit.',
        ),
      );
      validationBox.append(head);
    } else {
      head.append(
        makeEl('span', 'pill pill-danger', `${result.issues.length} validation issue(s) (exit 2)`),
        makeEl('span', 'small muted', 'Fix the fields below so crawlvet exits 0 instead of 2.'),
      );
      validationBox.append(head);
      const list = makeEl('ul', 'result-list');
      for (const issue of result.issues) {
        const li = makeEl('li', 'issue-item');
        li.append(
          makeEl('span', 'line-no', issue.path),
          makeEl('span', 'small', `[${issue.code}] ${issue.message}`),
        );
        list.append(li);
      }
      validationBox.append(list);
    }

    lastJson = `${JSON.stringify(candidate, null, 2)}\n`;
    lastYaml = buildWorkflowYaml(state);
    const cli = buildCliCommand(state);

    jsonCode.textContent = lastJson;
    yamlCode.textContent = lastYaml;
    cliCode.textContent = cli;
    if (jsonCopyTarget) jsonCopyTarget.value = lastJson;
    if (yamlCopyTarget) yamlCopyTarget.value = lastYaml;
    if (cliCopyTarget) cliCopyTarget.value = cli;
  };

  const syncFormFromState = (): void => {
    for (const btn of presetButtons) {
      btn.setAttribute('aria-pressed', btn.dataset.cbPreset === state.presetId ? 'true' : 'false');
    }
    const activePreset = PRESETS.find((p) => p.id === state.presetId);
    if (presetSummary) {
      presetSummary.textContent = activePreset
        ? `${activePreset.label}: ${activePreset.summary}`
        : 'Custom configuration — validated live with @crawlvet/core.';
    }
    profileSelect.value = state.profile;
    criticalInput.value = state.criticalPathsText;
    hostInput.value = state.canonicalHost;
    indexableInput.value = state.indexablePathsText;
    for (const token of CANONICAL_ROBOTS_TOKENS) {
      const sel = robotSelects.get(token);
      if (sel) sel.value = state.robots[token] ?? '';
    }
    adsInput.value = state.adsTxtText;
    failOnSelect.value = state.failOn;
    coverageLossSelect.value = state.coverageLoss;
    ciModeSelect.value = state.ciMode;
    ciTargetInput.value = state.ciTarget;
    ciBaseUrlInput.value = state.ciBaseUrl;
    ciAllowLocalCheck.checked = state.ciAllowLocal;
    ciCommentPrCheck.checked = state.ciCommentOnPr;
    ciSarifCheck.checked = state.ciSarif;
    ciTitleInput.value = state.ciTitle;
    ciNotesInput.value = state.ciNotes;
    renderIgnoreRows();
    renderOutputs();
  };

  const applyPreset = (id: string): void => {
    const preset = PRESETS.find((p) => p.id === id) ?? PRESETS[0];
    if (!preset) return;
    Object.assign(state, { presetId: preset.id }, structuredClone(preset.state));
    syncFormFromState();
  };

  for (const btn of presetButtons) {
    btn.addEventListener('click', () => {
      const id = btn.dataset.cbPreset;
      if (id) applyPreset(id);
    });
  }

  profileSelect.addEventListener('change', () => {
    state.presetId = '';
    state.profile = profileSelect.value as PolicyProfile;
    renderOutputs();
  });
  criticalInput.addEventListener('input', () => {
    state.presetId = '';
    state.criticalPathsText = criticalInput.value;
    renderOutputs();
  });
  hostInput.addEventListener('input', () => {
    state.presetId = '';
    state.canonicalHost = hostInput.value;
    renderOutputs();
  });
  indexableInput.addEventListener('input', () => {
    state.presetId = '';
    state.indexablePathsText = indexableInput.value;
    renderOutputs();
  });
  adsInput.addEventListener('input', () => {
    state.presetId = '';
    state.adsTxtText = adsInput.value;
    renderOutputs();
  });
  failOnSelect.addEventListener('change', () => {
    state.presetId = '';
    state.failOn = failOnSelect.value as PolicyFailOn;
    renderOutputs();
  });
  coverageLossSelect.addEventListener('change', () => {
    state.presetId = '';
    state.coverageLoss = coverageLossSelect.value as CoverageLossPolicy;
    renderOutputs();
  });
  ciModeSelect.addEventListener('change', () => {
    state.presetId = '';
    state.ciMode = ciModeSelect.value as BuilderState['ciMode'];
    if (state.ciMode === 'loopback-preview') {
      state.ciAllowLocal = true;
      ciAllowLocalCheck.checked = true;
    } else if (state.ciMode === 'static-dir') {
      state.ciAllowLocal = false;
      ciAllowLocalCheck.checked = false;
    }
    renderOutputs();
  });
  ciTargetInput.addEventListener('input', () => {
    state.presetId = '';
    state.ciTarget = ciTargetInput.value;
    renderOutputs();
  });
  ciBaseUrlInput.addEventListener('input', () => {
    state.presetId = '';
    state.ciBaseUrl = ciBaseUrlInput.value;
    renderOutputs();
  });
  ciAllowLocalCheck.addEventListener('change', () => {
    state.presetId = '';
    state.ciAllowLocal = ciAllowLocalCheck.checked;
    renderOutputs();
  });
  ciCommentPrCheck.addEventListener('change', () => {
    state.presetId = '';
    state.ciCommentOnPr = ciCommentPrCheck.checked;
    renderOutputs();
  });
  ciSarifCheck.addEventListener('change', () => {
    state.presetId = '';
    state.ciSarif = ciSarifCheck.checked;
    renderOutputs();
  });
  ciTitleInput.addEventListener('input', () => {
    state.presetId = '';
    state.ciTitle = ciTitleInput.value;
    renderOutputs();
  });
  ciNotesInput.addEventListener('input', () => {
    state.presetId = '';
    state.ciNotes = ciNotesInput.value;
    renderOutputs();
  });

  addIgnoreBtn.addEventListener('click', () => {
    state.presetId = '';
    const used = new Set(state.ignore.map((item) => item.checkId));
    const nextCheck = CHECK_REGISTRY.find((def) => !used.has(def.id))?.id ?? 18;
    state.ignore.push({
      checkId: nextCheck,
      reason: 'Document why this check is temporarily ignored (8–240 chars).',
    });
    renderIgnoreRows();
    renderOutputs();
  });

  if (downloadJsonBtn) {
    downloadJsonBtn.addEventListener('click', () => {
      downloadFile('crawlvet.config.json', lastJson, 'application/json;charset=utf-8');
    });
  }
  if (downloadYamlBtn) {
    downloadYamlBtn.addEventListener('click', () => {
      downloadFile('crawlvet.yml', lastYaml, 'text/yaml;charset=utf-8');
    });
  }

  syncFormFromState();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initConfigBuilder);
} else {
  initConfigBuilder();
}

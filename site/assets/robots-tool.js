/* CrawlVet robots.txt 10-bot simulator — 100% browser-side, mirrors packages/checker/src/parsers/robots-txt-analysis.ts */

const ROBOTS_LIMIT = 512 * 1024;
const RULE_LIMIT = 2048;
const MAX_LINES = 20000;
const MAX_RULES = 10000;

const BOT_GROUPS = [
  {
    key: 'search_ad',
    label: 'Search & Ad',
    bots: ['Googlebot', 'AdsBot-Google', 'Mediapartners-Google'],
  },
  {
    key: 'ai_search',
    label: 'AI Search',
    bots: ['OAI-SearchBot', 'ChatGPT-User', 'PerplexityBot'],
  },
  {
    key: 'ai_training',
    label: 'AI Training',
    bots: ['Google-Extended', 'GPTBot', 'ClaudeBot', 'CCBot'],
  },
];

const SAMPLE_ROBOTS = [
  '# Sample robots.txt — replace with your own file',
  'User-agent: *',
  'Allow: /',
  'Disallow: /api/',
  'Disallow: /search',
  '',
  'User-agent: Googlebot',
  'Allow: /',
  'Disallow: /api/',
  '',
  'User-agent: OAI-SearchBot',
  'Allow: /',
  '',
  'User-agent: GPTBot',
  'Disallow: /',
  '',
  'User-agent: ClaudeBot',
  'Disallow: /private/',
  '',
  'Sitemap: https://example.com/sitemap.xml',
].join('\n');

function hasControl(value) {
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    if (code < 32 || code === 127) return true;
  }
  return false;
}

function parseGroups(text) {
  if (typeof text !== 'string') return { ok: false, reason: 'Provide robots.txt text.' };
  if (text.length > ROBOTS_LIMIT || new TextEncoder().encode(text).length > ROBOTS_LIMIT) {
    return { ok: false, reason: 'Use at most 512 KiB of robots.txt text.' };
  }
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n?|\n/);
  if (lines.length > MAX_LINES) return { ok: false, reason: 'Use at most 20,000 lines.' };

  const groups = [];
  const sitemaps = [];
  const seenSitemaps = new Set();
  const warnings = [];
  let current = null;
  let hasRuleDirective = false;
  let totalRules = 0;

  function warn(message) {
    if (warnings.length < 20) warnings.push(message);
  }
  function flush() {
    if (current && current.agents.length > 0) groups.push(current);
    current = null;
    hasRuleDirective = false;
  }

  for (const [index, raw] of lines.entries()) {
    const line = (raw.split('#', 1)[0] ?? '').trim();
    if (line === '') continue;
    const colon = line.indexOf(':');
    if (colon <= 0) {
      warn(`Line ${index + 1}: ignored a line without a directive name.`);
      continue;
    }
    const field = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();

    if (field === 'user-agent') {
      if (value === '' || value.length > 200 || hasControl(value)) {
        warn(`Line ${index + 1}: ignored an invalid user-agent value.`);
        continue;
      }
      if (!current) current = { agents: [], rules: [], crawlDelay: null };
      else if (hasRuleDirective || current.crawlDelay !== null) {
        flush();
        current = { agents: [], rules: [], crawlDelay: null };
      }
      const token = value.toLowerCase();
      if (!current.agents.includes(token)) current.agents.push(token);
      continue;
    }

    if (field === 'allow' || field === 'disallow') {
      if (!current) {
        warn(`Line ${index + 1}: ignored ${field} before any user-agent group.`);
        continue;
      }
      hasRuleDirective = true;
      if (value === '') continue;
      if (value.length > RULE_LIMIT || hasControl(value)) {
        warn(`Line ${index + 1}: ignored an over-long or control-character rule.`);
        continue;
      }
      if (totalRules >= MAX_RULES) {
        warn('Rule limit reached; extra rules were ignored.');
        continue;
      }
      totalRules += 1;
      current.rules.push({ allow: field === 'allow', pattern: value });
      continue;
    }

    if (field === 'crawl-delay') {
      if (current && current.crawlDelay === null && /^\d{1,6}(?:\.\d{1,3})?$/.test(value)) {
        current.crawlDelay = value;
        continue;
      }
      warn(`Line ${index + 1}: ignored an invalid crawl-delay.`);
      continue;
    }

    if (field === 'sitemap') {
      if (value.length <= RULE_LIMIT && /^https?:\/\//i.test(value)) {
        try {
          const url = new URL(value);
          if (
            (url.protocol === 'http:' || url.protocol === 'https:') &&
            !seenSitemaps.has(url.href)
          ) {
            seenSitemaps.add(url.href);
            sitemaps.push(url.href);
          }
        } catch {
          warn(`Line ${index + 1}: ignored a Sitemap line that is not a valid URL.`);
        }
      } else {
        warn(`Line ${index + 1}: ignored a Sitemap line that is not an absolute http(s) URL.`);
      }
    }
  }
  flush();
  return { ok: true, groups, sitemaps, warnings };
}

function wildcardMatch(pattern, text) {
  let p = 0;
  let t = 0;
  let star = -1;
  let retry = 0;
  while (t < text.length) {
    if (p < pattern.length && (pattern[p] === '*' || pattern[p] === text[t])) {
      if (pattern[p] === '*') {
        star = p;
        retry = t;
        p += 1;
      } else {
        p += 1;
        t += 1;
      }
    } else if (star !== -1) {
      p = star + 1;
      retry += 1;
      t = retry;
    } else {
      return false;
    }
  }
  while (p < pattern.length && pattern[p] === '*') p += 1;
  return p === pattern.length;
}

function compileRule(rule) {
  const anchored = rule.pattern.endsWith('$');
  const body = anchored ? rule.pattern.slice(0, -1) : rule.pattern;
  const matchPattern = (anchored ? body : `${body}*`).replace(/\*{2,}/g, '*');
  return {
    allow: rule.allow,
    pattern: rule.pattern,
    patternLength: rule.pattern.length,
    matchPattern,
  };
}

function buildEvaluator(groups) {
  const byAgent = new Map();
  for (const group of groups) {
    for (const agent of group.agents) {
      let list = byAgent.get(agent);
      if (!list) {
        list = [];
        byAgent.set(agent, list);
      }
      list.push(group);
    }
  }
  const wildcard = byAgent.get('*');
  const compiledCache = new Map();
  const decisionCache = new Map();

  function getEffective(userAgent) {
    const token = userAgent.trim().toLowerCase().split(/[\s/]/, 1)[0] ?? '';
    const specific = byAgent.get(token);
    if (specific && specific.length > 0) {
      return { key: `s:${token}`, matchedAgent: token, selected: specific };
    }
    if (wildcard && wildcard.length > 0) {
      return { key: 'w:*', matchedAgent: '*', selected: wildcard };
    }
    return { key: 'n:none', matchedAgent: 'none', selected: [] };
  }

  function getCompiledRules(effective) {
    let compiled = compiledCache.get(effective.key);
    if (compiled) return compiled;
    const byPattern = new Map();
    for (const group of effective.selected) {
      for (const rule of group.rules) {
        const existing = byPattern.get(rule.pattern);
        if (existing === undefined) {
          byPattern.set(rule.pattern, rule.allow);
        } else if (rule.allow && !existing) {
          byPattern.set(rule.pattern, true);
        }
      }
    }
    compiled = [];
    for (const [pattern, allow] of byPattern) {
      compiled.push(compileRule({ pattern, allow }));
    }
    compiled.sort((a, b) => {
      if (b.patternLength !== a.patternLength) return b.patternLength - a.patternLength;
      return (b.allow ? 1 : 0) - (a.allow ? 1 : 0);
    });
    compiledCache.set(effective.key, compiled);
    return compiled;
  }

  return {
    decide(userAgent, path) {
      const effective = getEffective(userAgent);
      const cacheKey = `${effective.key}\0${path}`;
      const cached = decisionCache.get(cacheKey);
      if (cached) return cached;
      const rules = getCompiledRules(effective);
      let result = { allowed: true, matchedAgent: effective.matchedAgent, rule: null };
      for (const rule of rules) {
        if (wildcardMatch(rule.matchPattern, path)) {
          result = {
            allowed: rule.allow,
            matchedAgent: effective.matchedAgent,
            rule: rule.pattern,
          };
          break;
        }
      }
      decisionCache.set(cacheKey, result);
      return result;
    },
  };
}

function normalizePath(input) {
  const trimmed = input.trim();
  if (trimmed === '' || trimmed.length > 1024 || hasControl(trimmed)) return null;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const url = new URL(trimmed);
      return url.pathname + url.search;
    } catch {
      return null;
    }
  }
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
}

function evaluate(text, rawPaths) {
  const parsed = parseGroups(text);
  if (!parsed.ok) return parsed;
  const normalized = rawPaths
    .split(/[\n,]+/)
    .map((part) => normalizePath(part))
    .filter((path) => path !== null);
  const columns = [];
  for (const path of ['/', ...normalized]) {
    if (!columns.includes(path)) columns.push(path);
  }
  const evaluator = buildEvaluator(parsed.groups);
  const bots = [];
  for (const group of BOT_GROUPS) {
    for (const bot of group.bots) {
      const decisions = {};
      for (const path of columns) {
        decisions[path] = evaluator.decide(bot, path).allowed;
      }
      bots.push({ bot, group: group.key, decisions });
    }
  }
  return {
    ok: true,
    groups: parsed.groups,
    sitemaps: parsed.sitemaps,
    warnings: parsed.warnings,
    columns,
    bots,
  };
}

function make(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function buildReport(result) {
  const lines = [];
  lines.push('CrawlVet robots.txt 10-bot matrix (local browser simulation)');
  lines.push(`Paths: ${result.columns.join(', ')}`);
  lines.push(
    `Groups: ${result.groups.length} | Sitemaps: ${result.sitemaps.length} | Warnings: ${result.warnings.length}`,
  );
  for (const group of BOT_GROUPS) {
    lines.push('');
    lines.push(`[${group.label}]`);
    for (const bot of result.bots.filter((entry) => entry.group === group.key)) {
      const parts = result.columns.map((path) => {
        const verdict = bot.decisions[path] ? 'allow' : 'block';
        return `${path} ${verdict}`;
      });
      lines.push(`- ${bot.bot}: ${parts.join(' | ')}`);
    }
  }
  if (result.sitemaps.length > 0) {
    lines.push('');
    lines.push(`Sitemaps: ${result.sitemaps.join(', ')}`);
  }
  if (result.warnings.length > 0) {
    lines.push('');
    lines.push(`Warnings (${result.warnings.length}): ${result.warnings.join(' ')}`);
  }
  return lines.join('\n');
}

function render(result) {
  const container = document.getElementById('robots-results');
  if (!container) return;
  container.replaceChildren();

  const head = make('div', 'result-head');
  head.setAttribute('data-copy-wrap', '');
  head.append(make('strong', '', 'Simulation results'));

  const actions = make('div');
  const copyButton = make('button', 'btn btn-small', 'Copy Markdown / Slack report');
  copyButton.type = 'button';
  copyButton.setAttribute('data-copy-target', '#robots-report-out');
  const status = make('span', 'copy-status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  actions.append(copyButton, document.createTextNode(' '), status);
  head.append(actions);
  container.append(head);

  const stats = make('div', 'stat-grid');
  const statData = [
    [String(result.groups.length), 'User-agent groups'],
    [String(result.sitemaps.length), 'Sitemap declarations'],
    [String(result.warnings.length), 'Malformed-line warnings'],
    [String(result.columns.length), 'Paths tested'],
  ];
  for (const [value, label] of statData) {
    const stat = make('div', 'stat');
    stat.append(make('span', 'stat-value', value), make('span', 'stat-label', label));
    stats.append(stat);
  }
  container.append(stats);

  if (result.warnings.length > 0) {
    const warnList = make('ul', 'warning-list');
    for (const warning of result.warnings) warnList.append(make('li', '', warning));
    container.append(warnList);
  }
  if (result.sitemaps.length > 0) {
    const sites = make('p', 'small muted');
    sites.textContent = `Sitemaps: ${result.sitemaps.join(', ')}`;
    container.append(sites);
  }

  for (const group of BOT_GROUPS) {
    const groupEl = make('div', 'bot-group');
    groupEl.append(make('h3', '', group.label));
    const header = make('div', 'bot-row');
    header.style.setProperty('--paths', String(result.columns.length));
    header.append(make('span', 'bot-header bot-name', 'Bot'));
    for (const path of result.columns) {
      header.append(make('span', 'bot-header', path === '/' ? 'Home /' : path));
    }
    groupEl.append(header);
    for (const entry of result.bots.filter((bot) => bot.group === group.key)) {
      const row = make('div', 'bot-row');
      row.style.setProperty('--paths', String(result.columns.length));
      row.append(make('span', 'bot-name', entry.bot));
      for (const path of result.columns) {
        const allowed = entry.decisions[path];
        const cell = make(
          'span',
          `bot-cell ${allowed ? 'decision-allow' : 'decision-block'}`,
          allowed ? 'Allow' : 'Block',
        );
        cell.setAttribute('aria-label', `${entry.bot} ${path}: ${allowed ? 'Allow' : 'Block'}`);
        row.append(cell);
      }
      groupEl.append(row);
    }
    container.append(groupEl);
  }

  const reportOut = document.getElementById('robots-report-out');
  if (reportOut && 'value' in reportOut) reportOut.value = buildReport(result);
}

function showError(message) {
  const container = document.getElementById('robots-results');
  if (!container) return;
  container.replaceChildren();
  const panel = make('div', 'callout');
  panel.append(
    make('strong', '', 'Could not analyze robots.txt. '),
    document.createTextNode(message),
  );
  container.append(panel);
  const reportOut = document.getElementById('robots-report-out');
  if (reportOut && 'value' in reportOut) reportOut.value = '';
}

function initRobotsTool() {
  const input = document.getElementById('robots-input');
  const pathsInput = document.getElementById('robots-paths');
  const runButton = document.getElementById('robots-run');
  const resetButton = document.getElementById('robots-reset-sample');
  if (!input || !pathsInput || !runButton) return;

  const defaultPaths = '/, /blog, /pricing, /api';
  input.value = SAMPLE_ROBOTS;
  pathsInput.value = defaultPaths;

  const run = () => {
    const result = evaluate(input.value, pathsInput.value);
    if (!result.ok) {
      showError(result.reason);
      return;
    }
    render(result);
  };

  let debounceTimer = null;
  const runNow = () => {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    run();
  };
  const scheduleRun = () => {
    if (debounceTimer !== null) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      run();
    }, 120);
  };

  runButton.addEventListener('click', runNow);
  input.addEventListener('input', scheduleRun);
  pathsInput.addEventListener('input', scheduleRun);
  if (resetButton) {
    resetButton.addEventListener('click', () => {
      input.value = SAMPLE_ROBOTS;
      pathsInput.value = defaultPaths;
      runNow();
    });
  }
  run();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initRobotsTool);
} else {
  initRobotsTool();
}

import { BOT_MATRIX, type BotMatrixEntry } from '../bots.ts';

/**
 * Pure robots.txt analyzer + access simulator (RFC 9309 subset), no fetch, no I/O.
 * Rules are matched by group (exact product token, else the `*` group), then by longest
 * matching path pattern with the Allow-wins tie-break. An unparseable or empty file allows
 * every path.
 */

export const ROBOTS_LIMIT = 512 * 1024;
const RULE_LIMIT = 2_048;
const MAX_LINES = 20_000;
const MAX_RULES = 10_000;

export type RobotsRule = { allow: boolean; pattern: string };
export type RobotsGroup = { agents: string[]; rules: RobotsRule[]; crawlDelay: string | null };

export type RobotsAnalysis =
  | {
      ok: true;
      warnings: string[];
      sitemaps: string[];
      bots: BotMatrixEntry[];
      groups: {
        agents: string[];
        rules: { allow: boolean; pattern: string }[];
        crawlDelay: string | null;
      }[];
    }
  | { ok: false; reason: string };

type ParsedModel =
  | { ok: true; groups: RobotsGroup[]; sitemaps: string[]; warnings: string[] }
  | { ok: false; reason: string };

function hasControl(value: string): boolean {
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    if (code < 32 || code === 127) return true;
  }
  return false;
}

function parseGroups(text: string):
  | {
      ok: true;
      groups: RobotsGroup[];
      sitemaps: string[];
      warnings: string[];
    }
  | { ok: false; reason: string } {
  if (typeof text !== 'string') return { ok: false, reason: 'Provide robots.txt text.' };
  if (text.length > ROBOTS_LIMIT || new TextEncoder().encode(text).length > ROBOTS_LIMIT) {
    return { ok: false, reason: 'Use at most 512 KiB of robots.txt text.' };
  }
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n?|\n/);
  if (lines.length > MAX_LINES) return { ok: false, reason: 'Use at most 20,000 lines.' };

  const groups: RobotsGroup[] = [];
  const sitemaps: string[] = [];
  const seenSitemaps = new Set<string>();
  const warnings: string[] = [];
  let current: { agents: string[]; rules: RobotsRule[]; crawlDelay: string | null } | null = null;
  let hasRuleDirective = false;
  let totalRules = 0;

  function warn(message: string) {
    if (warnings.length < 20) warnings.push(message);
  }
  function flush() {
    if (current && current.agents.length > 0) {
      groups.push({
        agents: current.agents,
        rules: current.rules,
        crawlDelay: current.crawlDelay,
      });
    }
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
      // An empty Disallow means "allow everything" and an empty Allow adds no rule.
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
    // Unknown directives are intentionally ignored, as RFC 9309 requires.
  }
  flush();
  return { ok: true, groups, sitemaps, warnings };
}

/**
 * Linear-memory wildcard match for robots.txt patterns: `*` matches any run and all
 * other characters are literal. Replaces RegExp so many stars cannot backtrack.
 */
function wildcardMatch(pattern: string, text: string): boolean {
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

function pathPattern(pattern: string, path: string): boolean {
  const anchored = pattern.endsWith('$');
  const body = anchored ? pattern.slice(0, -1) : pattern;
  return wildcardMatch(anchored ? body : `${body}*`, path);
}

function decision(
  groups: readonly RobotsGroup[],
  userAgent: string,
  path: string,
): { allowed: boolean; matchedAgent: string; rule: string | null } {
  const token = userAgent.trim().toLowerCase().split(/[\s/]/, 1)[0] ?? '';
  const specific = groups.filter((group) => group.agents.includes(token));
  const wildcard = groups.filter((group) => group.agents.includes('*'));
  const selected = specific.length > 0 ? specific : wildcard;
  const matchedAgent = specific.length > 0 ? token : wildcard.length > 0 ? '*' : 'none';
  let best: { patternLength: number; allow: boolean; pattern: string } | null = null;
  for (const group of selected) {
    for (const rule of group.rules) {
      if (!pathPattern(rule.pattern, path)) continue;
      const length = rule.pattern.length;
      if (
        !best ||
        length > best.patternLength ||
        (length === best.patternLength && rule.allow && !best.allow)
      ) {
        best = { patternLength: length, allow: rule.allow, pattern: rule.pattern };
      }
    }
  }
  return { allowed: best ? best.allow : true, matchedAgent, rule: best?.pattern ?? null };
}

/** Normalise a path input (URL → path+query, relative → leading slash). */
export function normalizeRobotsPath(input: string): string | null {
  const trimmed = input.trim();
  if (trimmed === '' || trimmed.length > 1_024 || hasControl(trimmed)) return null;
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

/**
 * Analyze robots.txt text, returning the groups, sitemaps, warnings and the 10-bot matrix.
 * `paths` (optional) adds per-path decisions to each `allowedPaths` map; `allowedHome`
 * always evaluates `/`.
 */
export function analyzeRobotsTxt(text: string, paths: string[] = []): RobotsAnalysis {
  const parsed: ParsedModel = parseGroups(text);
  if (!parsed.ok) return parsed;

  const normalizedPaths = paths
    .map((path) => normalizeRobotsPath(path))
    .filter((path): path is string => path !== null);

  const bots: BotMatrixEntry[] = BOT_MATRIX.map(({ bot, group }) => {
    const allowedHome = decision(parsed.groups, bot, '/').allowed;
    const entry: BotMatrixEntry = { bot, group, allowedHome };
    if (normalizedPaths.length > 0) {
      const allowedPaths: Record<string, boolean | null> = {};
      for (const path of normalizedPaths) {
        allowedPaths[path] = decision(parsed.groups, bot, path).allowed;
      }
      entry.allowedPaths = allowedPaths;
    }
    return entry;
  });

  return {
    ok: true,
    warnings: parsed.warnings,
    sitemaps: parsed.sitemaps,
    bots,
    groups: parsed.groups.map((group) => ({
      agents: [...group.agents],
      rules: group.rules.map((rule) => ({ allow: rule.allow, pattern: rule.pattern })),
      crawlDelay: group.crawlDelay,
    })),
  };
}

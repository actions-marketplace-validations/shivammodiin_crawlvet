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

type CompiledRule = {
  allow: boolean;
  length: number;
  anchored: boolean;
  hasWildcard: boolean;
  body: string;
  matchPattern: string;
  prefix: string;
  suffix: string;
  hint: string;
  minLength: number;
};

function compileRule(pattern: string, allow: boolean): CompiledRule {
  const anchored = pattern.endsWith('$');
  const body = anchored ? pattern.slice(0, -1) : pattern;
  const hasWildcard = body.includes('*');
  const matchPattern = anchored ? body : hasWildcard && body.endsWith('*') ? body : `${body}*`;
  const segments = hasWildcard ? body.split('*') : [body];
  const prefix = segments[0] ?? '';
  const suffix = anchored ? (segments[segments.length - 1] ?? '') : '';
  let hint = '';
  let minLength = 0;
  for (const segment of segments) {
    minLength += segment.length;
    if (segment.length > hint.length) hint = segment;
  }
  return {
    allow,
    length: pattern.length,
    anchored,
    hasWildcard,
    body,
    matchPattern,
    prefix,
    suffix,
    hint,
    minLength,
  };
}

function compileSelectedRules(groups: readonly RobotsGroup[]): CompiledRule[] {
  const byPattern = new Map<string, boolean>();
  for (const group of groups) {
    for (const rule of group.rules) {
      const prev = byPattern.get(rule.pattern);
      if (prev === undefined || (rule.allow && !prev)) {
        byPattern.set(rule.pattern, rule.allow);
      }
    }
  }
  const compiled: CompiledRule[] = [];
  for (const [pattern, allow] of byPattern) {
    compiled.push(compileRule(pattern, allow));
  }
  // Sort by longest pattern first, with Allow before Disallow on ties, so first match wins.
  compiled.sort((a, b) => b.length - a.length || Number(b.allow) - Number(a.allow));
  return compiled;
}

function matchesCompiledRule(rule: CompiledRule, path: string): boolean {
  if (!rule.hasWildcard) {
    return rule.anchored ? path === rule.body : path.startsWith(rule.body);
  }
  if (path.length < rule.minLength) return false;
  if (rule.prefix !== '' && !path.startsWith(rule.prefix)) return false;
  if (rule.anchored && rule.suffix !== '' && !path.endsWith(rule.suffix)) return false;
  if (rule.hint !== '' && !path.includes(rule.hint)) return false;
  return wildcardMatch(rule.matchPattern, path);
}

function evaluateCompiledRules(rules: readonly CompiledRule[], path: string): boolean {
  for (const rule of rules) {
    if (matchesCompiledRule(rule, path)) return rule.allow;
  }
  return true;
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

  const groupsByAgent = new Map<string, RobotsGroup[]>();
  for (const group of parsed.groups) {
    for (const agent of group.agents) {
      let bucket = groupsByAgent.get(agent);
      if (!bucket) {
        bucket = [];
        groupsByAgent.set(agent, bucket);
      }
      bucket.push(group);
    }
  }

  const compiledByKey = new Map<string, CompiledRule[]>();
  const decisionCache = new Map<string, Map<string, boolean>>();

  const rulesForKey = (key: string, selected: readonly RobotsGroup[]): CompiledRule[] => {
    let compiled = compiledByKey.get(key);
    if (!compiled) {
      compiled = compileSelectedRules(selected);
      compiledByKey.set(key, compiled);
    }
    return compiled;
  };

  const isAllowedForKey = (
    key: string,
    selected: readonly RobotsGroup[],
    path: string,
  ): boolean => {
    let perPath = decisionCache.get(key);
    if (!perPath) {
      perPath = new Map<string, boolean>();
      decisionCache.set(key, perPath);
    }
    const cached = perPath.get(path);
    if (cached !== undefined) return cached;
    const allowed = evaluateCompiledRules(rulesForKey(key, selected), path);
    perPath.set(path, allowed);
    return allowed;
  };

  const wildcardGroups = groupsByAgent.get('*') ?? [];

  const bots: BotMatrixEntry[] = BOT_MATRIX.map(({ bot, group }) => {
    const token = bot.trim().toLowerCase().split(/[\s/]/, 1)[0] ?? '';
    const specific = groupsByAgent.get(token);
    const hasSpecific = specific !== undefined && specific.length > 0;
    const selected = hasSpecific ? specific : wildcardGroups;
    const effectiveKey = hasSpecific ? `s:${token}` : wildcardGroups.length > 0 ? 'w:*' : 'none';
    const allowedHome = isAllowedForKey(effectiveKey, selected, '/');
    const entry: BotMatrixEntry = { bot, group, allowedHome };
    if (normalizedPaths.length > 0) {
      const allowedPaths: Record<string, boolean | null> = {};
      for (const path of normalizedPaths) {
        allowedPaths[path] = isAllowedForKey(effectiveKey, selected, path);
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

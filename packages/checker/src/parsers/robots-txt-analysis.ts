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

const SPECIAL_WILDCARD_IGNORING_BOTS = new Set(['adsbot-google', 'mediapartners-google']);

/** Single Allow or Disallow rule parsed from `robots.txt` with its 1-indexed line number. */
export type RobotsRule = { allow: boolean; pattern: string; line: number };

/** Logical `User-agent` stanza parsed from `robots.txt` with per-agent line numbers and rules. */
export type RobotsGroup = {
  agents: string[];
  agentLines: Record<string, number>;
  rules: RobotsRule[];
  crawlDelay: string | null;
};

/** Reason explaining how a `robots.txt` access decision was determined for a bot and path. */
export type RobotsDecisionReason =
  | 'matched_rule'
  | 'tie_break_allow_wins'
  | 'default_allow_no_matching_rule'
  | 'default_allow_no_matching_group'
  | 'special_bot_ignores_wildcard';

/** Winning-rule and line-number trace for a single `(bot, path)` evaluation against `robots.txt`. */
export type RobotsDecisionTrace = {
  bot: string;
  path: string;
  allowed: boolean;
  matchedGroup: string | null;
  matchedGroupLine: number | null;
  winningRule: { directive: 'Allow' | 'Disallow'; pattern: string; line: number } | null;
  reason: RobotsDecisionReason;
};

/** Result of offline `robots.txt` parsing, warnings, 10-bot matrix, and per-path decision traces. */
export type RobotsAnalysis =
  | {
      ok: true;
      warnings: string[];
      sitemaps: string[];
      bots: BotMatrixEntry[];
      traces: RobotsDecisionTrace[];
      groups: RobotsGroup[];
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

function parseGroups(text: string): ParsedModel {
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
  let current: RobotsGroup | null = null;
  let hasRuleDirective = false;
  let totalRules = 0;

  function warn(message: string) {
    if (warnings.length < 20) warnings.push(message);
  }
  function flush() {
    if (current && current.agents.length > 0) {
      groups.push({
        agents: current.agents,
        agentLines: current.agentLines,
        rules: current.rules,
        crawlDelay: current.crawlDelay,
      });
    }
    current = null;
    hasRuleDirective = false;
  }

  for (const [index, raw] of lines.entries()) {
    const lineNumber = index + 1;
    const line = (raw.split('#', 1)[0] ?? '').trim();
    if (line === '') continue;
    const colon = line.indexOf(':');
    if (colon <= 0) {
      warn(`Line ${lineNumber}: ignored a line without a directive name.`);
      continue;
    }
    const field = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();

    if (field === 'user-agent') {
      if (value === '' || value.length > 200 || hasControl(value)) {
        warn(`Line ${lineNumber}: ignored an invalid user-agent value.`);
        continue;
      }
      if (!current) current = { agents: [], agentLines: {}, rules: [], crawlDelay: null };
      else if (hasRuleDirective || current.crawlDelay !== null) {
        flush();
        current = { agents: [], agentLines: {}, rules: [], crawlDelay: null };
      }
      const token = value.toLowerCase();
      if (!current.agents.includes(token)) {
        current.agents.push(token);
        current.agentLines[token] = lineNumber;
      }
      continue;
    }

    if (field === 'allow' || field === 'disallow') {
      if (!current) {
        warn(`Line ${lineNumber}: ignored ${field} before any user-agent group.`);
        continue;
      }
      hasRuleDirective = true;
      // An empty Disallow means "allow everything" and an empty Allow adds no rule.
      if (value === '') continue;
      if (value.length > RULE_LIMIT || hasControl(value)) {
        warn(`Line ${lineNumber}: ignored an over-long or control-character rule.`);
        continue;
      }
      if (totalRules >= MAX_RULES) {
        warn('Rule limit reached; extra rules were ignored.');
        continue;
      }
      totalRules += 1;
      current.rules.push({ allow: field === 'allow', pattern: value, line: lineNumber });
      continue;
    }

    if (field === 'crawl-delay') {
      if (current && current.crawlDelay === null && /^\d{1,6}(?:\.\d{1,3})?$/.test(value)) {
        current.crawlDelay = value;
        continue;
      }
      warn(`Line ${lineNumber}: ignored an invalid crawl-delay.`);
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
          warn(`Line ${lineNumber}: ignored a Sitemap line that is not a valid URL.`);
        }
      } else {
        warn(`Line ${lineNumber}: ignored a Sitemap line that is not an absolute http(s) URL.`);
      }
    }
    // Unknown directives are intentionally ignored, as RFC 9309 requires.
  }
  flush();

  // Warn when explicit bot stanzas override User-agent: * without repeating its Disallow rules.
  const wildcardDisallows = new Set<string>();
  const rulesByAgent = new Map<string, { firstLine: number; rules: RobotsRule[] }>();
  for (const group of groups) {
    for (const agent of group.agents) {
      if (agent === '*') {
        for (const rule of group.rules) {
          if (!rule.allow) wildcardDisallows.add(rule.pattern);
        }
      } else {
        const line = group.agentLines[agent] ?? 1;
        let bucket = rulesByAgent.get(agent);
        if (!bucket) {
          bucket = { firstLine: line, rules: [] };
          rulesByAgent.set(agent, bucket);
        }
        bucket.rules.push(...group.rules);
      }
    }
  }
  if (wildcardDisallows.size > 0) {
    for (const [agent, info] of rulesByAgent) {
      if (SPECIAL_WILDCARD_IGNORING_BOTS.has(agent)) continue;
      const hasBlanketDisallow =
        info.rules.some((rule) => !rule.allow && rule.pattern === '/') &&
        !info.rules.some((rule) => rule.allow);
      if (hasBlanketDisallow) continue;
      const explicitDisallows = new Set(
        info.rules.filter((rule) => !rule.allow).map((rule) => rule.pattern),
      );
      let missingCount = 0;
      for (const pattern of wildcardDisallows) {
        if (!explicitDisallows.has(pattern)) missingCount += 1;
      }
      if (missingCount > 0) {
        warn(
          `Group 'User-agent: ${agent}' (line ${info.firstLine}) overrides 'User-agent: *' rather than inheriting its Disallow rules (${missingCount} rule(s) not repeated).`,
        );
      }
    }
  }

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
  pattern: string;
  line: number;
  groupLine: number;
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

type CachedDecision = {
  allowed: boolean;
  matchedGroup: string | null;
  matchedGroupLine: number | null;
  winningRule: { directive: 'Allow' | 'Disallow'; pattern: string; line: number } | null;
  reason: RobotsDecisionReason;
};

function compileRule(
  pattern: string,
  allow: boolean,
  line: number,
  groupLine: number,
): CompiledRule {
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
    pattern,
    line,
    groupLine,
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

function compileSelectedRules(
  groups: readonly RobotsGroup[],
  matchedAgent: string,
): CompiledRule[] {
  const deduped = new Map<
    string,
    { allow: boolean; pattern: string; line: number; groupLine: number }
  >();
  for (const group of groups) {
    const groupLine = group.agentLines[matchedAgent] ?? 1;
    for (const rule of group.rules) {
      const key = `${rule.allow ? 'A' : 'D'}:${rule.pattern}`;
      if (!deduped.has(key)) {
        deduped.set(key, {
          allow: rule.allow,
          pattern: rule.pattern,
          line: rule.line,
          groupLine,
        });
      }
    }
  }
  const compiled: CompiledRule[] = [];
  for (const entry of deduped.values()) {
    compiled.push(compileRule(entry.pattern, entry.allow, entry.line, entry.groupLine));
  }
  // Sort by longest pattern first, with Allow before Disallow on ties, then earliest line.
  compiled.sort(
    (a, b) => b.length - a.length || Number(b.allow) - Number(a.allow) || a.line - b.line,
  );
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

function evaluateCompiledRules(
  rules: readonly CompiledRule[],
  path: string,
  matchedGroup: string,
  defaultGroupLine: number,
): CachedDecision {
  for (let i = 0; i < rules.length; i += 1) {
    const rule = rules[i];
    if (!rule || !matchesCompiledRule(rule, path)) continue;
    let reason: RobotsDecisionReason = 'matched_rule';
    if (rule.allow) {
      for (let j = i + 1; j < rules.length; j += 1) {
        const candidate = rules[j];
        if (!candidate || candidate.length < rule.length) break;
        if (!candidate.allow && matchesCompiledRule(candidate, path)) {
          reason = 'tie_break_allow_wins';
          break;
        }
      }
    }
    return {
      allowed: rule.allow,
      matchedGroup,
      matchedGroupLine: rule.groupLine,
      winningRule: {
        directive: rule.allow ? 'Allow' : 'Disallow',
        pattern: rule.pattern,
        line: rule.line,
      },
      reason,
    };
  }
  return {
    allowed: true,
    matchedGroup,
    matchedGroupLine: defaultGroupLine,
    winningRule: null,
    reason: 'default_allow_no_matching_rule',
  };
}

/**
 * Normalize a path or full URL input into a leading-slash path+query string.
 *
 * @param input - Raw path or absolute `http(s):` URL string.
 * @returns Normalized path starting with `/`, or `null` when invalid or oversized.
 */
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
 * Analyze `robots.txt` text, returning parsed groups with line numbers, sitemaps, warnings,
 * the 10-bot matrix, and per-(bot, path) winning-rule traces.
 *
 * `AdsBot-Google` and `Mediapartners-Google` ignore `User-agent: *` unless named explicitly.
 *
 * @param text - Raw `robots.txt` document text (at most 512 KiB).
 * @param paths - Optional extra paths to evaluate alongside `/` in `allowedPaths` and `traces`.
 * @returns Parsed `RobotsAnalysis` or `{ ok: false, reason }` on invalid/oversized input.
 */
export function analyzeRobotsTxt(text: string, paths: string[] = []): RobotsAnalysis {
  const parsed: ParsedModel = parseGroups(text);
  if (!parsed.ok) return parsed;

  const normalizedPaths: string[] = [];
  const seenNormalized = new Set<string>();
  for (const rawPath of paths) {
    const normalized = normalizeRobotsPath(rawPath);
    if (normalized !== null && !seenNormalized.has(normalized)) {
      seenNormalized.add(normalized);
      normalizedPaths.push(normalized);
    }
  }
  const tracePaths = ['/', ...normalizedPaths.filter((path) => path !== '/')];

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
  const decisionCache = new Map<string, Map<string, CachedDecision>>();

  const rulesForKey = (
    key: string,
    selected: readonly RobotsGroup[],
    matchedAgent: string,
  ): CompiledRule[] => {
    let compiled = compiledByKey.get(key);
    if (!compiled) {
      compiled = compileSelectedRules(selected, matchedAgent);
      compiledByKey.set(key, compiled);
    }
    return compiled;
  };

  const evaluateForKey = (
    key: string,
    selected: readonly RobotsGroup[],
    matchedAgent: string | null,
    noGroupReason: 'default_allow_no_matching_group' | 'special_bot_ignores_wildcard',
    path: string,
  ): CachedDecision => {
    let perPath = decisionCache.get(key);
    if (!perPath) {
      perPath = new Map<string, CachedDecision>();
      decisionCache.set(key, perPath);
    }
    const cached = perPath.get(path);
    if (cached !== undefined) return cached;

    let decision: CachedDecision;
    if (matchedAgent === null || selected.length === 0) {
      decision = {
        allowed: true,
        matchedGroup: null,
        matchedGroupLine: null,
        winningRule: null,
        reason: noGroupReason,
      };
    } else {
      const defaultGroupLine = selected[0]?.agentLines[matchedAgent] ?? 1;
      decision = evaluateCompiledRules(
        rulesForKey(key, selected, matchedAgent),
        path,
        matchedAgent,
        defaultGroupLine,
      );
    }
    perPath.set(path, decision);
    return decision;
  };

  const wildcardGroups = groupsByAgent.get('*') ?? [];
  const traces: RobotsDecisionTrace[] = [];

  const bots: BotMatrixEntry[] = BOT_MATRIX.map(({ bot, group }) => {
    const token = bot.trim().toLowerCase().split(/[\s/]/, 1)[0] ?? '';
    const specific = groupsByAgent.get(token);
    const hasSpecific = specific !== undefined && specific.length > 0;
    const isSpecial = SPECIAL_WILDCARD_IGNORING_BOTS.has(token);

    let selected: readonly RobotsGroup[];
    let matchedAgent: string | null;
    let effectiveKey: string;
    let noGroupReason: 'default_allow_no_matching_group' | 'special_bot_ignores_wildcard' =
      'default_allow_no_matching_group';

    if (hasSpecific) {
      selected = specific;
      matchedAgent = token;
      effectiveKey = `s:${token}`;
    } else if (isSpecial) {
      selected = [];
      matchedAgent = null;
      noGroupReason =
        wildcardGroups.length > 0
          ? 'special_bot_ignores_wildcard'
          : 'default_allow_no_matching_group';
      effectiveKey = wildcardGroups.length > 0 ? 'special:ignore-wildcard' : 'none';
    } else if (wildcardGroups.length > 0) {
      selected = wildcardGroups;
      matchedAgent = '*';
      effectiveKey = 'w:*';
    } else {
      selected = [];
      matchedAgent = null;
      effectiveKey = 'none';
    }

    const homeDecision = evaluateForKey(effectiveKey, selected, matchedAgent, noGroupReason, '/');
    const entry: BotMatrixEntry = { bot, group, allowedHome: homeDecision.allowed };

    if (normalizedPaths.length > 0) {
      const allowedPaths: Record<string, boolean | null> = {};
      for (const path of normalizedPaths) {
        const decision = evaluateForKey(effectiveKey, selected, matchedAgent, noGroupReason, path);
        allowedPaths[path] = decision.allowed;
      }
      entry.allowedPaths = allowedPaths;
    }

    for (const path of tracePaths) {
      const decision = evaluateForKey(effectiveKey, selected, matchedAgent, noGroupReason, path);
      traces.push({
        bot,
        path,
        allowed: decision.allowed,
        matchedGroup: decision.matchedGroup,
        matchedGroupLine: decision.matchedGroupLine,
        winningRule: decision.winningRule ? { ...decision.winningRule } : null,
        reason: decision.reason,
      });
    }

    return entry;
  });

  return {
    ok: true,
    warnings: parsed.warnings,
    sitemaps: parsed.sitemaps,
    bots,
    traces,
    groups: parsed.groups.map((group) => ({
      agents: [...group.agents],
      agentLines: { ...group.agentLines },
      rules: group.rules.map((rule) => ({
        allow: rule.allow,
        pattern: rule.pattern,
        line: rule.line,
      })),
      crawlDelay: group.crawlDelay,
    })),
  };
}

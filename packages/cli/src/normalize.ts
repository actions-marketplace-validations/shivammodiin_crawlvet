/**
 * Adapters from the public `@crawlvet/*` result contracts to the stable
 * presentation model used by every CLI renderer.
 *
 * The adapters read the documented fields first and tolerate minor structural
 * variation (nested windows, record-vs-array bot matrices) so a report written
 * by any compatible checker build renders without crashing.
 */

import { MAX_REQUESTS_PER_RUN } from '@crawlvet/checker';
import {
  CHECK_COUNT,
  CHECK_SET_VERSION,
  type CheckStatus,
  checkDefinition,
  checkDomainLabel,
} from '@crawlvet/core';
import { type FixPlaybook, getPlaybook } from '@crawlvet/playbooks';

export type CliStatus = CheckStatus;

export interface CliCheckResult {
  id: number;
  key: string;
  title: string;
  domain: string;
  domainCode: string;
  status: CliStatus;
  evidence: string;
  reason?: string;
}

export type BotGroup = 'Search/Ad' | 'AI Search' | 'AI Training' | 'Other';
export type BotDecision = 'allow' | 'block' | 'unknown';

export interface CliBotEntry {
  bot: string;
  group: BotGroup;
  decision: BotDecision;
  note?: string;
  pathDecisions?: Record<string, BotDecision>;
}

export interface CliLlmsTxt {
  status: string;
  title?: string;
  linkCount?: number;
}

export interface CliTiming {
  serverTtfbMs?: number;
  totalTtfbMs?: number;
}

export interface CliReport {
  checkSetVersion: string;
  target: string;
  requestedProfile: string;
  effectiveProfile: string;
  results: CliCheckResult[];
  bots: CliBotEntry[];
  llmsTxt?: CliLlmsTxt;
  timing?: CliTiming;
  requestsUsed: number;
  maxRequests: number;
  generatedAt?: string;
}

export interface ReportCounts {
  total: number;
  pass: number;
  warn: number;
  fail: number;
  unknown: number;
  notApplicable: number;
  observed: number;
  attention: number;
}

export function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return undefined;
}

function readString(record: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.trim() !== '') {
      return value.trim();
    }
  }
  return undefined;
}

function readNumber(record: Record<string, unknown>, keys: readonly string[]): number | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'number' && Number.isFinite(value)) {
      return value;
    }
    if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) {
      return Number(value);
    }
  }
  return undefined;
}

function stringifyDetail(value: unknown, depth = 0): string | undefined {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed === '' ? undefined : trimmed;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (Array.isArray(value)) {
    const parts: string[] = [];
    for (const item of value) {
      const text = stringifyDetail(item, depth + 1);
      if (text !== undefined) {
        parts.push(text);
      }
    }
    return parts.length > 0 ? parts.join('; ') : undefined;
  }
  const record = asRecord(value);
  if (record !== undefined) {
    const direct = readString(record, [
      'summary',
      'message',
      'text',
      'detail',
      'description',
      'evidence',
      'value',
      'observed',
      'note',
    ]);
    if (direct !== undefined) {
      return direct;
    }
    if (depth < 2) {
      try {
        return JSON.stringify(value);
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

/** Remove all C0/C1 control characters without regex control-char lint warnings. */
export function stripControlChars(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) {
      continue;
    }
    out += text[i];
  }
  return out;
}

/**
 * Strip ANSI OSC/CSI escape sequences and C0/C1 control characters from untrusted
 * terminal text while normalizing line endings to spaces.
 */
export function sanitizeTerminalText(text: string): string {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const code = text.charCodeAt(i);
    if (code === 0x1b) {
      const next = text.charCodeAt(i + 1);
      if (next === 0x5d) {
        // OSC sequence: ESC ] ... (BEL or ESC \)
        i += 2;
        while (i < text.length) {
          const c = text.charCodeAt(i);
          if (c === 0x07) {
            i += 1;
            break;
          }
          if (c === 0x1b && text.charCodeAt(i + 1) === 0x5c) {
            i += 2;
            break;
          }
          i += 1;
        }
        continue;
      }
      if (next === 0x5b) {
        // CSI sequence: ESC [ parameter bytes (0x30-0x3f) intermediate (0x20-0x2f) final (0x40-0x7e)
        i += 2;
        while (i < text.length && text.charCodeAt(i) >= 0x30 && text.charCodeAt(i) <= 0x3f) {
          i += 1;
        }
        while (i < text.length && text.charCodeAt(i) >= 0x20 && text.charCodeAt(i) <= 0x2f) {
          i += 1;
        }
        if (i < text.length && text.charCodeAt(i) >= 0x40 && text.charCodeAt(i) <= 0x7e) {
          i += 1;
        }
        continue;
      }
      if (next >= 0x40 && next <= 0x5f) {
        i += 2;
        continue;
      }
      i += 1;
      continue;
    }
    if (code === 0x0d) {
      if (text.charCodeAt(i + 1) === 0x0a) {
        i += 2;
      } else {
        i += 1;
      }
      out += ' ';
      continue;
    }
    if (code === 0x0a) {
      out += ' ';
      i += 1;
      continue;
    }
    if (
      code <= 0x08 ||
      code === 0x0b ||
      code === 0x0c ||
      (code >= 0x0e && code <= 0x1f) ||
      (code >= 0x7f && code <= 0x9f)
    ) {
      i += 1;
      continue;
    }
    out += text[i];
    i += 1;
  }
  return out;
}

/** Trim an evidence string to a readable maximum while keeping it single-line. */
export function compactText(text: string, maxLength: number): string {
  const singleLine = text.replace(/\s+/g, ' ').trim();
  if (singleLine.length <= maxLength) {
    return singleLine;
  }
  if (maxLength <= 1) {
    return singleLine.slice(0, maxLength);
  }
  return `${singleLine.slice(0, maxLength - 1)}\u2026`;
}

export function normalizeStatus(value: unknown): CliStatus {
  if (typeof value === 'boolean') {
    return value ? 'PASS' : 'FAIL';
  }
  if (typeof value !== 'string') {
    return 'UNKNOWN';
  }
  const token = value
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_');
  switch (token) {
    case 'PASS':
    case 'PASSED':
    case 'OK':
      return 'PASS';
    case 'WARN':
    case 'WARNING':
    case 'WARNED':
      return 'WARN';
    case 'FAIL':
    case 'FAILED':
    case 'ERROR':
      return 'FAIL';
    case 'UNKNOWN':
    case 'UNVERIFIED':
    case 'INDETERMINATE':
      return 'UNKNOWN';
    case 'NOT_APPLICABLE':
    case 'NOTAPPLICABLE':
    case 'N_A':
    case 'NA':
    case 'SKIPPED':
      return 'NOT_APPLICABLE';
    default:
      return 'UNKNOWN';
  }
}

function definitionFor(id: number): {
  key: string;
  title: string;
  domain: string;
  domainCode: string;
} {
  const definition = checkDefinition(id);
  if (definition === undefined) {
    return {
      key: `check-${id}`,
      title: `Check ${id}`,
      domain: 'Unrecognized',
      domainCode: '',
    };
  }
  return {
    key: definition.key,
    title: definition.title,
    domain: checkDomainLabel(definition.id),
    domainCode: definition.domain,
  };
}

export function normalizeCheckResult(raw: unknown, index: number): CliCheckResult {
  const record = asRecord(raw) ?? {};
  let id = readNumber(record, ['id', 'checkId', 'check_id', 'number']);
  if (id === undefined) {
    const idText = record.id;
    if (typeof idText === 'string' && /^\d+$/.test(idText.trim())) {
      id = Number(idText.trim());
    }
  }
  const resolvedId = id !== undefined && Number.isFinite(id) ? Math.trunc(id) : index + 1;
  const definition = definitionFor(resolvedId);

  const rawStatus = record.status ?? record.state ?? record.verdict ?? record.result;
  const status = normalizeStatus(rawStatus);

  const key = readString(record, ['key', 'slug', 'checkKey', 'check_key']) ?? definition.key;
  const candidateTitle = readString(record, ['title', 'label', 'heading']);
  const name = readString(record, ['name']);
  const title =
    candidateTitle ?? (name !== undefined && name !== key ? name : undefined) ?? definition.title;

  const evidenceSource =
    record.evidence ??
    record.message ??
    record.detail ??
    record.details ??
    record.summary ??
    record.description;
  let evidence = stringifyDetail(evidenceSource);
  if (evidence === undefined && status === 'UNKNOWN') {
    evidence = readString(record, ['reason', 'unknownReason', 'reasonCode']);
  }
  if (evidence === undefined) {
    evidence = title;
  }
  evidence = compactText(evidence, 600);

  const reasonRaw = readString(record, ['reason', 'unknownReason', 'unknown_reason', 'reasonCode']);
  const reason = reasonRaw === undefined ? undefined : compactText(reasonRaw, 60);

  return {
    id: resolvedId,
    key,
    title,
    domain: definition.domain,
    domainCode: definition.domainCode,
    status,
    evidence,
    ...(reason !== undefined ? { reason } : {}),
  };
}

const AI_TRAINING_BOTS = new Set([
  'gptbot',
  'claudebot',
  'anthropic-ai',
  'ccbot',
  'google-extended',
  'applebot-extended',
  'bytespider',
  'amazonbot',
  'meta-externalagent',
  'meta-externalfetcher',
  'cohere-ai',
  'cohere-training-data-crawler',
  'imagesiftbot',
  'omgilibot',
  'omgili',
  'diffbot',
  'ai2bot',
  'ai2bot-dolma',
  'timpibot',
  'webzio-extended',
  'pangu-bot',
  'kangaroo-bot',
]);

const AI_SEARCH_BOTS = new Set([
  'oai-searchbot',
  'chatgpt-user',
  'perplexitybot',
  'perplexity-user',
  'claude-searchbot',
  'claude-user',
  'duckassistbot',
  'azuresearchbot',
  'grokbot',
  'mistralai-user',
]);

function normalizeDecision(value: unknown): BotDecision {
  if (typeof value === 'boolean') {
    return value ? 'allow' : 'block';
  }
  if (typeof value === 'number') {
    return value === 0 ? 'block' : value > 0 ? 'allow' : 'unknown';
  }
  if (value === null || value === undefined) {
    return 'unknown';
  }
  if (typeof value === 'object') {
    const record = asRecord(value);
    if (record !== undefined) {
      if (typeof record.allowed === 'boolean') {
        return record.allowed ? 'allow' : 'block';
      }
      return normalizeDecision(record.decision ?? record.access ?? record.status ?? record.verdict);
    }
    return 'unknown';
  }
  const token = String(value).trim().toLowerCase();
  if (token === '') {
    return 'unknown';
  }
  if (['allow', 'allowed', 'permit', 'permitted', 'yes', 'true'].includes(token)) {
    return 'allow';
  }
  if (
    ['block', 'blocked', 'deny', 'denied', 'disallow', 'disallowed', 'no', 'false'].includes(token)
  ) {
    return 'block';
  }
  if (token.includes('allow')) {
    return 'allow';
  }
  if (token.includes('block') || token.includes('deny') || token.includes('disallow')) {
    return 'block';
  }
  return 'unknown';
}

function botGroup(name: string, categoryRaw: unknown): BotGroup {
  const category = typeof categoryRaw === 'string' ? categoryRaw.trim().toLowerCase() : '';
  if (category !== '') {
    if (category.includes('train')) {
      return 'AI Training';
    }
    if (
      category.includes('ai') &&
      (category.includes('search') ||
        category.includes('answer') ||
        category.includes('assistant') ||
        category.includes('citation') ||
        category.includes('chat'))
    ) {
      return 'AI Search';
    }
    if (category.includes('search') || category.includes('ad') || category.includes('crawl')) {
      return 'Search/Ad';
    }
    if (category === 'training') {
      return 'AI Training';
    }
  }
  const normalizedName = name.trim().toLowerCase();
  if (AI_TRAINING_BOTS.has(normalizedName)) {
    return 'AI Training';
  }
  if (AI_SEARCH_BOTS.has(normalizedName)) {
    return 'AI Search';
  }
  if (
    normalizedName.includes('google') ||
    normalizedName.includes('bing') ||
    normalizedName.includes('duckduck') ||
    normalizedName.includes('yandex') ||
    normalizedName.includes('baidu') ||
    normalizedName.includes('applebot') ||
    normalizedName.includes('yahoo') ||
    normalizedName.includes('adbot') ||
    normalizedName.includes('mediapartners')
  ) {
    return 'Search/Ad';
  }
  return 'Other';
}

export function normalizeBotEntry(raw: unknown, nameHint?: string): CliBotEntry | undefined {
  if (typeof raw === 'string') {
    const bot = raw.trim();
    if (bot === '') {
      return undefined;
    }
    return { bot, group: botGroup(bot, undefined), decision: 'unknown' };
  }
  const record = asRecord(raw);
  if (record === undefined) {
    return undefined;
  }
  const bot =
    readString(record, [
      'bot',
      'name',
      'userAgent',
      'userAgentToken',
      'token',
      'agent',
      'crawler',
      'label',
    ]) ?? nameHint;
  if (bot === undefined) {
    return undefined;
  }
  const hasAllowedHome = Object.hasOwn(record, 'allowedHome');
  const rawDecision = hasAllowedHome
    ? record['allowedHome']
    : (record['decision'] ??
      record['access'] ??
      record['verdict'] ??
      record['status'] ??
      record['state'] ??
      record['allowed'] ??
      record['allow'] ??
      record['rule']);
  let pathDecisions: Record<string, BotDecision> | undefined;
  const rawPaths = asRecord(record['allowedPaths']);
  if (rawPaths !== undefined) {
    const entries = Object.entries(rawPaths);
    if (entries.length > 0) {
      pathDecisions = {};
      for (const [path, value] of entries) {
        pathDecisions[path] = normalizeDecision(value);
      }
    }
  }
  const note = readString(record, ['note', 'detail', 'reason', 'matchedRule', 'matched']);
  return {
    bot,
    group: botGroup(
      bot,
      record['category'] ?? record['group'] ?? record['type'] ?? record['purpose'],
    ),
    decision: normalizeDecision(rawDecision),
    ...(note !== undefined ? { note: compactText(note, 120) } : {}),
    ...(pathDecisions !== undefined ? { pathDecisions } : {}),
  };
}

export function normalizeBotMatrix(raw: unknown): CliBotEntry[] {
  if (raw === null || raw === undefined) {
    return [];
  }
  const entries: CliBotEntry[] = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      const entry = normalizeBotEntry(item);
      if (entry !== undefined) {
        entries.push(entry);
      }
    }
    return entries;
  }
  const record = asRecord(raw);
  if (record !== undefined) {
    for (const [name, value] of Object.entries(record)) {
      const entry = normalizeBotEntry(value, name);
      if (entry !== undefined) {
        entries.push(entry);
      }
    }
  }
  return entries;
}

function normalizeLlmsTxt(record: Record<string, unknown>): CliLlmsTxt | undefined {
  const raw = record['llmsTxt'] ?? record['llms_txt'] ?? record['llms'];
  if (typeof raw === 'string') {
    const status = raw.trim();
    return status === '' ? undefined : { status };
  }
  const rawRecord = asRecord(raw);
  if (rawRecord === undefined) {
    return undefined;
  }
  const status = readString(rawRecord, ['status', 'state', 'result']) ?? 'unknown';
  const title = readString(rawRecord, ['title', 'name']);
  const linkCount =
    readNumber(rawRecord, ['linkCount', 'linksCount', 'link_count']) ??
    (Array.isArray(rawRecord['links']) ? rawRecord['links'].length : undefined);
  return {
    status,
    ...(title !== undefined ? { title: compactText(title, 120) } : {}),
    ...(linkCount !== undefined ? { linkCount } : {}),
  };
}

function normalizeTiming(record: Record<string, unknown>): CliTiming | undefined {
  const nested =
    asRecord(record['timing']) ?? asRecord(record['timings']) ?? asRecord(record['metrics']);
  const serverTtfbMs =
    (nested !== undefined
      ? readNumber(nested, ['serverTtfbMs', 'serverTTFBMs', 'ttfbServerMs', 'ttfbMs'])
      : undefined) ?? readNumber(record, ['serverTtfbMs', 'serverTTFBMs', 'ttfbServerMs']);
  const totalTtfbMs =
    (nested !== undefined
      ? readNumber(nested, ['totalTtfbMs', 'totalTTFBMs', 'ttfbTotalMs', 'clientTtfbMs'])
      : undefined) ?? readNumber(record, ['totalTtfbMs', 'totalTTFBMs', 'ttfbTotalMs']);
  if (serverTtfbMs === undefined && totalTtfbMs === undefined) {
    return undefined;
  }
  return {
    ...(serverTtfbMs !== undefined ? { serverTtfbMs } : {}),
    ...(totalTtfbMs !== undefined ? { totalTtfbMs } : {}),
  };
}

function normalizeRequests(record: Record<string, unknown>): { used: number; max: number } {
  let used: number | undefined;
  let max: number | undefined;
  const rawRequests = record['requests'];
  if (typeof rawRequests === 'number' && Number.isFinite(rawRequests)) {
    used = rawRequests;
  } else if (Array.isArray(rawRequests)) {
    used = rawRequests.length;
  } else {
    const requestsRecord = asRecord(rawRequests);
    if (requestsRecord !== undefined) {
      used = readNumber(requestsRecord, ['used', 'made', 'count', 'performed', 'spent', 'total']);
      max = readNumber(requestsRecord, ['max', 'limit', 'budget', 'allowed', 'cap']);
    }
  }
  used ??= readNumber(record, [
    'requestsUsed',
    'requestCount',
    'requestsMade',
    'requestBudgetUsed',
  ]);
  max ??= readNumber(record, ['maxRequests', 'requestBudget', 'requestLimit', 'requestsMax']);
  const maxRequests = max !== undefined && max > 0 ? max : (MAX_REQUESTS_PER_RUN as number);
  return { used: used !== undefined && used >= 0 ? used : 0, max: maxRequests };
}

function normalizeTarget(record: Record<string, unknown>): string {
  const raw =
    record['target'] ?? record['url'] ?? record['origin'] ?? record['input'] ?? record['site'];
  if (typeof raw === 'string' && raw.trim() !== '') {
    return raw.trim();
  }
  const rawRecord = asRecord(raw);
  if (rawRecord !== undefined) {
    return (
      readString(rawRecord, ['url', 'input', 'target', 'origin', 'host', 'domain', 'href']) ?? ''
    );
  }
  return '';
}

function normalizeProfile(record: Record<string, unknown>): {
  requested: string;
  effective: string;
} {
  const raw = record['profile'];
  if (typeof raw === 'string' && raw.trim() !== '') {
    return {
      requested: raw.trim(),
      effective:
        readString(record, ['effectiveProfile', 'effective_profile', 'resolvedProfile']) ??
        raw.trim(),
    };
  }
  const rawRecord = asRecord(raw);
  if (rawRecord !== undefined) {
    const requested =
      readString(rawRecord, ['requested', 'name', 'id', 'value', 'profile']) ?? 'auto';
    const effective =
      readString(rawRecord, ['effective', 'resolved', 'used', 'selected']) ?? requested;
    return { requested, effective };
  }
  const requested =
    readString(record, [
      'requestedProfile',
      'profileRequested',
      'profileRequestedName',
      'profileName',
    ]) ?? 'auto';
  const effective =
    readString(record, [
      'effectiveProfile',
      'effective_profile',
      'resolvedProfile',
      'profileEffective',
    ]) ?? requested;
  return { requested, effective };
}

function normalizeVersion(record: Record<string, unknown>): string {
  const raw = record['checkSetVersion'] ?? record['schemaVersion'] ?? record['version'];
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return `v${String(Math.trunc(raw))}`;
  }
  if (typeof raw === 'string' && raw.trim() !== '') {
    const trimmed = raw.trim();
    return trimmed.startsWith('v') || trimmed.startsWith('V')
      ? trimmed.toLowerCase()
      : `v${trimmed}`;
  }
  return String(CHECK_SET_VERSION);
}

function nestedRecord(
  record: Record<string, unknown>,
  keys: readonly string[],
): Record<string, unknown> | undefined {
  for (const key of keys) {
    const nested = asRecord(record[key]);
    if (nested !== undefined) {
      return nested;
    }
  }
  return undefined;
}

export function normalizeReport(raw: unknown): CliReport {
  const record = asRecord(raw) ?? {};
  const rawResults = record['results'] ?? record['checks'] ?? record['items'] ?? record['verdicts'];
  const results: CliCheckResult[] = [];
  if (Array.isArray(rawResults)) {
    rawResults.forEach((item, index) => {
      results.push(normalizeCheckResult(item, index));
    });
  }
  results.sort((a, b) => a.id - b.id);

  const robotsNested = nestedRecord(record, ['robots', 'robotsTxt', 'robot']);
  const rawBots =
    record['botMatrix'] ??
    record['bots'] ??
    record['robotMatrix'] ??
    robotsNested?.['matrix'] ??
    robotsNested?.['bots'] ??
    robotsNested?.['entries'];
  const bots = normalizeBotMatrix(rawBots);

  const profile = normalizeProfile(record);
  const requests = normalizeRequests(record);
  const llmsTxt = normalizeLlmsTxt(record);
  const timing = normalizeTiming(record);
  const generatedAt = readString(record, ['generatedAt', 'checkedAt', 'timestamp', 'createdAt']);

  return {
    checkSetVersion: normalizeVersion(record),
    target: normalizeTarget(record),
    requestedProfile: profile.requested,
    effectiveProfile: profile.effective,
    results,
    bots,
    ...(llmsTxt !== undefined ? { llmsTxt } : {}),
    ...(timing !== undefined ? { timing } : {}),
    requestsUsed: requests.used,
    maxRequests: requests.max,
    ...(generatedAt !== undefined ? { generatedAt } : {}),
  };
}

export function countStatuses(results: readonly CliCheckResult[]): ReportCounts {
  let pass = 0;
  let warn = 0;
  let fail = 0;
  let unknown = 0;
  let notApplicable = 0;
  for (const result of results) {
    switch (result.status) {
      case 'PASS':
        pass += 1;
        break;
      case 'WARN':
        warn += 1;
        break;
      case 'FAIL':
        fail += 1;
        break;
      case 'UNKNOWN':
        unknown += 1;
        break;
      case 'NOT_APPLICABLE':
        notApplicable += 1;
        break;
    }
  }
  const observed = pass + warn + fail;
  return {
    total: results.length,
    pass,
    warn,
    fail,
    unknown,
    notApplicable,
    observed,
    attention: warn + fail,
  };
}

export function reportCheckTotal(results: readonly CliCheckResult[]): number {
  return Math.max(CHECK_COUNT, results.length);
}

export interface CliRobotsWinningRule {
  directive: 'Allow' | 'Disallow';
  pattern: string;
  line: number;
}

export interface CliRobotsTrace {
  bot: string;
  path: string;
  allowed: boolean;
  matchedGroup: string | null;
  matchedGroupLine: number | null;
  winningRule: CliRobotsWinningRule | null;
  reason: string;
}

export interface CliRobotsAnalysis {
  ok: boolean;
  reason?: string;
  paths: string[];
  bots: CliBotEntry[];
  warnings: string[];
  sitemaps: string[];
  traces: CliRobotsTrace[];
}

function toStringList(raw: unknown, limit: number): string[] {
  const list: string[] = [];
  if (typeof raw === 'string') {
    const text = raw.trim();
    if (text !== '') {
      list.push(compactText(text, 300));
    }
    return list;
  }
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (list.length >= limit) {
        break;
      }
      const text = stringifyDetail(item);
      if (text !== undefined) {
        list.push(compactText(text, 300));
      }
    }
  }
  return list;
}

function normalizeRobotsTraces(raw: unknown): CliRobotsTrace[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const traces: CliRobotsTrace[] = [];
  for (const item of raw) {
    const record = asRecord(item);
    if (record === undefined) {
      continue;
    }
    const bot = readString(record, ['bot']);
    const tracePath = readString(record, ['path']);
    if (bot === undefined || tracePath === undefined) {
      continue;
    }
    const allowed = record['allowed'] === true;
    const matchedGroup = typeof record['matchedGroup'] === 'string' ? record['matchedGroup'] : null;
    const matchedGroupLine =
      typeof record['matchedGroupLine'] === 'number' && Number.isInteger(record['matchedGroupLine'])
        ? record['matchedGroupLine']
        : null;
    const rawRule = asRecord(record['winningRule']);
    let winningRule: CliRobotsWinningRule | null = null;
    if (rawRule !== undefined) {
      const directive =
        rawRule['directive'] === 'Allow' || rawRule['directive'] === 'Disallow'
          ? rawRule['directive']
          : undefined;
      const pattern = typeof rawRule['pattern'] === 'string' ? rawRule['pattern'] : undefined;
      const line =
        typeof rawRule['line'] === 'number' && Number.isInteger(rawRule['line'])
          ? rawRule['line']
          : undefined;
      if (directive !== undefined && pattern !== undefined && line !== undefined) {
        winningRule = { directive, pattern, line };
      }
    }
    const reason = readString(record, ['reason']) ?? 'default_allow_no_matching_rule';
    traces.push({
      bot,
      path: tracePath,
      allowed,
      matchedGroup,
      matchedGroupLine,
      winningRule,
      reason,
    });
  }
  return traces;
}

export function normalizeRobotsAnalysis(
  raw: unknown,
  fallbackPaths?: readonly string[],
): CliRobotsAnalysis {
  const record = asRecord(raw) ?? {};
  if (record['ok'] === false) {
    const reason =
      readString(record, ['reason', 'error', 'message']) ?? 'robots.txt could not be analyzed';
    return { ok: false, reason, paths: [], bots: [], warnings: [], sitemaps: [], traces: [] };
  }
  const pathsSource = record['paths'];
  const paths: string[] = [];
  if (Array.isArray(pathsSource)) {
    for (const item of pathsSource) {
      if (typeof item === 'string' && item.trim() !== '') {
        paths.push(item.trim());
      } else {
        const itemRecord = asRecord(item);
        const path = itemRecord !== undefined ? readString(itemRecord, ['path', 'url']) : undefined;
        if (path !== undefined) {
          paths.push(path);
        }
      }
    }
  }
  if (paths.length === 0 && fallbackPaths !== undefined) {
    paths.push(...fallbackPaths);
  }
  const rawBots =
    record['botMatrix'] ??
    record['bots'] ??
    record['matrix'] ??
    record['entries'] ??
    record['userAgents'];
  const bots = normalizeBotMatrix(rawBots);
  const warnings = toStringList(record['warnings'] ?? record['notes'] ?? record['issues'], 20);
  const sitemaps = toStringList(
    record['sitemaps'] ?? record['sitemapUrls'] ?? record['sitemap'],
    20,
  );
  const traces = normalizeRobotsTraces(record['traces']);
  return { ok: true, paths, bots, warnings, sitemaps, traces };
}

export interface CliAdsIssue {
  line?: number;
  severity: 'error' | 'warning' | 'info';
  message: string;
}

export interface CliAdsAnalysis {
  ok: boolean;
  reason?: string;
  totalLines?: number;
  validLines?: number;
  invalidLines?: number;
  duplicateLines?: number;
  direct?: number;
  reseller?: number;
  directives?: number;
  problems?: number;
  issues: CliAdsIssue[];
  variables: string[];
  sitemaps: string[];
}

function normalizeIssueSeverity(value: unknown): 'error' | 'warning' | 'info' {
  if (typeof value !== 'string') {
    return 'warning';
  }
  const token = value.trim().toLowerCase();
  if (token.startsWith('err') || token === 'fail' || token === 'fatal') {
    return 'error';
  }
  if (token.startsWith('info') || token === 'note') {
    return 'info';
  }
  return 'warning';
}

function normalizeIssues(
  raw: unknown,
  defaultSeverity: 'error' | 'warning' | 'info',
): CliAdsIssue[] {
  const issues: CliAdsIssue[] = [];
  if (!Array.isArray(raw)) {
    return issues;
  }
  for (const item of raw) {
    if (typeof item === 'string') {
      const message = item.trim();
      if (message !== '') {
        issues.push({ severity: defaultSeverity, message: compactText(message, 240) });
      }
      continue;
    }
    const record = asRecord(item);
    if (record === undefined) {
      continue;
    }
    const message =
      readString(record, ['message', 'text', 'detail', 'problem', 'reason', 'error']) ?? '';
    if (message === '') {
      continue;
    }
    const line =
      readNumber(record, ['line', 'lineNumber', 'line_number', 'row', 'at']) ?? undefined;
    const severity = normalizeIssueSeverity(
      record['severity'] ?? record['level'] ?? defaultSeverity,
    );
    issues.push({
      ...(line !== undefined ? { line } : {}),
      severity,
      message: compactText(message, 240),
    });
  }
  return issues;
}

export function normalizeAdsAnalysis(raw: unknown): CliAdsAnalysis {
  const record = asRecord(raw) ?? {};
  if (record['ok'] === false) {
    const reason =
      readString(record, ['reason', 'error', 'message']) ?? 'ads.txt could not be analyzed';
    return { ok: false, reason, issues: [], variables: [], sitemaps: [] };
  }
  const counts = asRecord(record['counts']) ?? {};
  const entries = record['entries'];
  const direct = readNumber(counts, ['direct']) ?? readNumber(record, ['direct']);
  const reseller = readNumber(counts, ['reseller']) ?? readNumber(record, ['reseller']);
  const directives = readNumber(counts, ['directives']) ?? readNumber(record, ['directives']);
  const problems =
    readNumber(counts, ['problems', 'issueCount']) ?? readNumber(record, ['problems']);
  const totalLines =
    readNumber(counts, ['totalLines', 'total', 'lines']) ??
    readNumber(record, ['totalLines', 'lineCount', 'lines', 'total']);
  let validLines =
    readNumber(counts, ['validLines', 'valid', 'validEntries', 'validCount', 'records']) ??
    readNumber(record, ['validLines', 'validEntries', 'validCount', 'valid']);
  let invalidLines =
    readNumber(counts, ['invalidLines', 'invalid', 'invalidEntries', 'invalidCount', 'errors']) ??
    readNumber(record, ['invalidLines', 'invalidEntries', 'invalidCount', 'invalid']);
  const duplicateLines =
    readNumber(counts, ['duplicateLines', 'duplicates', 'duplicateCount']) ??
    readNumber(record, ['duplicateLines', 'duplicates', 'duplicateCount']);

  if (validLines === undefined && direct !== undefined && reseller !== undefined) {
    validLines = direct + reseller;
  }
  if (Array.isArray(entries)) {
    validLines ??= entries.length;
  }
  if (invalidLines === undefined && problems !== undefined) {
    invalidLines = problems;
  }
  if (validLines === undefined && totalLines !== undefined && invalidLines !== undefined) {
    validLines = Math.max(0, totalLines - invalidLines);
  }
  if (invalidLines === undefined && totalLines !== undefined && validLines !== undefined) {
    invalidLines = Math.max(0, totalLines - validLines);
  }

  const issues: CliAdsIssue[] = [
    ...normalizeIssues(record['errors'], 'error'),
    ...normalizeIssues(record['warnings'], 'warning'),
    ...normalizeIssues(record['issues'] ?? record['problems'], 'warning'),
  ];

  const variables = toStringList(record['variables'] ?? record['declaredVariables'], 30);
  const sitemaps = toStringList(record['sitemaps'] ?? record['sitemapUrls'], 30);

  return {
    ok: true,
    ...(totalLines !== undefined ? { totalLines } : {}),
    ...(validLines !== undefined ? { validLines } : {}),
    ...(invalidLines !== undefined ? { invalidLines } : {}),
    ...(duplicateLines !== undefined ? { duplicateLines } : {}),
    ...(direct !== undefined ? { direct } : {}),
    ...(reseller !== undefined ? { reseller } : {}),
    ...(directives !== undefined ? { directives } : {}),
    ...(problems !== undefined ? { problems } : {}),
    issues,
    variables,
    sitemaps,
  };
}

export type DiffKind =
  | 'REGRESSION'
  | 'IMPROVEMENT'
  | 'COVERAGE_LOST'
  | 'COVERAGE_GAINED'
  | 'NOT_COMPARABLE'
  | 'UNCHANGED'
  | 'UNKNOWN';

export interface CliDiffEntry {
  id: number;
  key: string;
  title: string;
  before: string;
  after: string;
  kind: DiffKind;
  message?: string;
}

export interface CliDiffCounts {
  regression: number;
  improvement: number;
  coverageLost: number;
  coverageGained: number;
  notComparable: number;
  unchanged: number;
  other: number;
  total: number;
  changes: number;
}

export interface CliPageDiffEntry {
  url: string;
  field: string;
  kind: Exclude<DiffKind, 'UNCHANGED' | 'UNKNOWN'>;
  from: string;
  to: string;
  message?: string;
}

export interface CliBotDiffEntry {
  bot: string;
  kind: Exclude<DiffKind, 'UNCHANGED' | 'UNKNOWN'>;
  from: string;
  to: string;
}

export interface CliIgnoredFinding {
  checkId: number;
  originalStatus: string;
  reason: string;
  evidence: string[];
}

export interface CliPolicyViolation {
  kind: string;
  subject: string;
  expected: string;
  observed: string;
  message: string;
}

export interface CliDiffPolicy {
  ignoredFindings: CliIgnoredFinding[];
  coverageLossWarnings: string[];
  expectationViolations: CliPolicyViolation[];
  unverifiedExpectations: string[];
}

export interface CliDiff {
  label?: string;
  comparable: boolean;
  reason?: string;
  domain?: string;
  beforeCheckedAt?: string;
  afterCheckedAt?: string;
  beforeTarget?: string;
  afterTarget?: string;
  entries: CliDiffEntry[];
  pageChanges: CliPageDiffEntry[];
  botChanges: CliBotDiffEntry[];
  counts: CliDiffCounts;
  policy?: CliDiffPolicy;
}

const DIFF_KINDS: readonly DiffKind[] = [
  'REGRESSION',
  'IMPROVEMENT',
  'COVERAGE_LOST',
  'COVERAGE_GAINED',
  'NOT_COMPARABLE',
  'UNCHANGED',
];

export function normalizeDiffKind(value: unknown): DiffKind | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const token = value
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_');
  if ((DIFF_KINDS as readonly string[]).includes(token)) {
    return token as DiffKind;
  }
  switch (token) {
    case 'REGRESSED':
    case 'WORSE':
    case 'DEGRADED':
      return 'REGRESSION';
    case 'IMPROVED':
    case 'BETTER':
      return 'IMPROVEMENT';
    case 'COVERAGE_LOSS':
    case 'LOST_COVERAGE':
    case 'LOST':
      return 'COVERAGE_LOST';
    case 'COVERAGE_GAIN':
    case 'GAINED_COVERAGE':
    case 'GAINED':
      return 'COVERAGE_GAINED';
    case 'INCOMPARABLE':
    case 'NOTCOMPARABLE':
      return 'NOT_COMPARABLE';
    case 'SAME':
    case 'NO_CHANGE':
    case 'NOCHANGE':
    case 'EQUAL':
      return 'UNCHANGED';
    default:
      return undefined;
  }
}

function statusFromUnknown(value: unknown): string {
  if (typeof value === 'string' && value.trim() !== '') {
    return value
      .trim()
      .toUpperCase()
      .replace(/[\s-]+/g, '_');
  }
  const record = asRecord(value);
  if (record !== undefined) {
    const status = readString(record, ['status', 'state', 'verdict', 'result']);
    if (status !== undefined) {
      return status.toUpperCase().replace(/[\s-]+/g, '_');
    }
  }
  return 'UNKNOWN';
}

function isObservedStatus(status: string): boolean {
  return status === 'PASS' || status === 'WARN' || status === 'FAIL';
}

function deriveDiffKind(before: string, after: string): DiffKind {
  const beforeObserved = isObservedStatus(before);
  const afterObserved = isObservedStatus(after);
  if (beforeObserved && !afterObserved) {
    return 'COVERAGE_LOST';
  }
  if (!beforeObserved && afterObserved) {
    return 'COVERAGE_GAINED';
  }
  if (!beforeObserved && !afterObserved) {
    return before === after ? 'UNCHANGED' : 'NOT_COMPARABLE';
  }
  if (before === after) {
    return 'UNCHANGED';
  }
  const rank: Record<string, number> = { PASS: 0, WARN: 1, FAIL: 2 };
  const beforeRank = rank[before] ?? 0;
  const afterRank = rank[after] ?? 0;
  return afterRank > beforeRank ? 'REGRESSION' : 'IMPROVEMENT';
}

function targetOf(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim() !== '') {
    return value.trim();
  }
  const record = asRecord(value);
  if (record !== undefined) {
    return readString(record, ['target', 'url', 'origin', 'host', 'input']);
  }
  return undefined;
}

export function normalizeDiffEntry(raw: unknown, index: number): CliDiffEntry {
  const record = asRecord(raw) ?? {};
  const rawId = readNumber(record, ['id', 'checkId', 'check_id']);
  const id = rawId !== undefined ? Math.trunc(rawId) : index + 1;
  const definition = definitionFor(id);
  const key = readString(record, ['key', 'slug', 'checkKey']) ?? definition.key;
  const title = readString(record, ['title', 'label']) ?? definition.title;
  const before = statusFromUnknown(
    record['before'] ??
      record['previous'] ??
      record['from'] ??
      record['beforeStatus'] ??
      record['old'],
  );
  const after = statusFromUnknown(
    record['after'] ??
      record['next'] ??
      record['to'] ??
      record['afterStatus'] ??
      record['current'] ??
      record['new'],
  );
  const explicitKind = normalizeDiffKind(
    record['kind'] ??
      record['change'] ??
      record['changeKind'] ??
      record['classification'] ??
      record['status'] ??
      record['type'],
  );
  const kind = explicitKind ?? deriveDiffKind(before, after);
  const message =
    readString(record, ['message', 'detail', 'note', 'reason', 'summary', 'description']) ??
    readString(record, ['regressionReason']);
  return {
    id,
    key,
    title,
    before,
    after,
    kind,
    ...(message !== undefined ? { message: compactText(message, 400) } : {}),
  };
}

export function countDiffEntries(entries: readonly CliDiffEntry[]): CliDiffCounts {
  const counts: CliDiffCounts = {
    regression: 0,
    improvement: 0,
    coverageLost: 0,
    coverageGained: 0,
    notComparable: 0,
    unchanged: 0,
    other: 0,
    total: entries.length,
    changes: 0,
  };
  for (const entry of entries) {
    switch (entry.kind) {
      case 'REGRESSION':
        counts.regression += 1;
        break;
      case 'IMPROVEMENT':
        counts.improvement += 1;
        break;
      case 'COVERAGE_LOST':
        counts.coverageLost += 1;
        break;
      case 'COVERAGE_GAINED':
        counts.coverageGained += 1;
        break;
      case 'NOT_COMPARABLE':
        counts.notComparable += 1;
        break;
      case 'UNCHANGED':
        counts.unchanged += 1;
        break;
      default:
        counts.other += 1;
        break;
    }
  }
  counts.changes =
    counts.regression +
    counts.improvement +
    counts.coverageLost +
    counts.coverageGained +
    counts.notComparable;
  return counts;
}

function diffChangeKind(value: unknown): Exclude<DiffKind, 'UNCHANGED' | 'UNKNOWN'> {
  const normalized = normalizeDiffKind(value);
  if (normalized === undefined || normalized === 'UNCHANGED' || normalized === 'UNKNOWN') {
    return 'NOT_COMPARABLE';
  }
  return normalized;
}

function normalizePageChanges(raw: unknown): CliPageDiffEntry[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const entries: CliPageDiffEntry[] = [];
  for (const item of raw) {
    const record = asRecord(item);
    if (record === undefined) {
      continue;
    }
    const url = readString(record, ['url', 'path', 'page']) ?? '';
    const field = readString(record, ['field', 'name']) ?? 'field';
    const fromValue = record['from'] ?? record['before'] ?? '?';
    const toValue = record['to'] ?? record['after'] ?? '?';
    const reason = readString(record, ['reason', 'message', 'detail']);
    entries.push({
      url,
      field,
      kind: diffChangeKind(record['classification'] ?? record['kind'] ?? record['change']),
      from: typeof fromValue === 'string' ? fromValue : String(fromValue),
      to: typeof toValue === 'string' ? toValue : String(toValue),
      ...(reason !== undefined ? { message: compactText(reason, 300) } : {}),
    });
  }
  return entries;
}

function botDecisionText(value: unknown): string {
  if (typeof value === 'boolean') {
    return value ? 'allow' : 'block';
  }
  if (value === null || value === undefined) {
    return 'unknown';
  }
  return String(value);
}

function normalizeBotChanges(raw: unknown): CliBotDiffEntry[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const entries: CliBotDiffEntry[] = [];
  for (const item of raw) {
    const record = asRecord(item);
    if (record === undefined) {
      continue;
    }
    const bot = readString(record, ['bot', 'name']) ?? '';
    if (bot === '') {
      continue;
    }
    entries.push({
      bot,
      kind: diffChangeKind(record['classification'] ?? record['kind'] ?? record['change']),
      from: botDecisionText(record['from'] ?? record['before']),
      to: botDecisionText(record['to'] ?? record['after']),
    });
  }
  return entries;
}

export function normalizeDiff(raw: unknown): CliDiff {
  const record = asRecord(raw) ?? {};
  const rawEntries =
    record['entries'] ??
    record['changes'] ??
    record['diffs'] ??
    record['checks'] ??
    record['results'] ??
    record['items'];
  const entries: CliDiffEntry[] = [];
  if (Array.isArray(rawEntries)) {
    rawEntries.forEach((item, index) => {
      entries.push(normalizeDiffEntry(item, index));
    });
  }
  entries.sort((a, b) => a.id - b.id);
  const label = readString(record, ['label', 'name']);
  const comparable = record['comparable'] !== false;
  const reason = readString(record, ['reason', 'why']);
  const domain = readString(record, ['domain']);
  const beforeCheckedAt = readString(record, ['beforeCheckedAt']);
  const afterCheckedAt = readString(record, ['afterCheckedAt']);
  const beforeTarget =
    targetOf(record['before']) ??
    targetOf(record['beforeReport']) ??
    readString(record, ['beforeTarget']);
  const afterTarget =
    targetOf(record['after']) ??
    targetOf(record['afterReport']) ??
    readString(record, ['afterTarget']);
  const pageChanges = normalizePageChanges(record['pageChanges']);
  const botChanges = normalizeBotChanges(record['botChanges']);
  return {
    ...(label !== undefined ? { label } : {}),
    comparable,
    ...(reason !== undefined ? { reason } : {}),
    ...(domain !== undefined ? { domain } : {}),
    ...(beforeCheckedAt !== undefined ? { beforeCheckedAt } : {}),
    ...(afterCheckedAt !== undefined ? { afterCheckedAt } : {}),
    ...(beforeTarget !== undefined ? { beforeTarget } : {}),
    ...(afterTarget !== undefined ? { afterTarget } : {}),
    entries,
    pageChanges,
    botChanges,
    counts: countDiffEntries(entries),
  };
}

export function diffHasRegression(diff: CliDiff): boolean {
  if (
    diff.entries.some((entry) => isRegressionKind(entry.kind)) ||
    diff.pageChanges.some((entry) => isRegressionKind(entry.kind)) ||
    diff.botChanges.some((entry) => isRegressionKind(entry.kind))
  ) {
    return true;
  }
  return false;
}

export function diffHasAnyChange(diff: CliDiff): boolean {
  if (!diff.comparable) {
    return true;
  }
  if (
    diff.entries.some((entry) => isChangeKind(entry.kind)) ||
    diff.pageChanges.length > 0 ||
    diff.botChanges.length > 0
  ) {
    return true;
  }
  return false;
}

export function isChangeKind(kind: DiffKind): boolean {
  return (
    kind === 'REGRESSION' ||
    kind === 'IMPROVEMENT' ||
    kind === 'COVERAGE_LOST' ||
    kind === 'COVERAGE_GAINED' ||
    kind === 'NOT_COMPARABLE'
  );
}

export function isRegressionKind(kind: DiffKind): boolean {
  return kind === 'REGRESSION' || kind === 'COVERAGE_LOST';
}

/** Returns the fix playbook for a check id, or undefined when out of range. */
export function playbookForId(id: number): FixPlaybook | undefined {
  return getPlaybook(id);
}

export interface ExplainHint {
  why: string;
  rollback: string;
  expectedSignal: string;
}

export function explainHintForId(id: number): ExplainHint | undefined {
  const playbook = getPlaybook(id);
  if (playbook === undefined) {
    return undefined;
  }
  return {
    why: playbook.why,
    rollback: playbook.rollback,
    expectedSignal: playbook.expectedSignal,
  };
}

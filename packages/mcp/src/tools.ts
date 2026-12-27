/**
 * The six strictly read-only CrawlVet MCP tools.
 *
 * SECURITY INVARIANT: `allowLocal` is permanently forbidden in this package.
 * `check_url` and `diff_urls` always call `checkTarget(url, { profile, allowLocal: false })`
 * and reject non-http(s) schemes, local filesystem paths, plus loopback, private,
 * link-local, metadata and reserved hosts before any network activity.
 */
import { isIP } from 'node:net';
import {
  analyzeAdsTxt,
  analyzeRobotsTxt,
  type CheckProfile,
  type CheckReport,
  checkTarget,
  isBlockedAddress,
} from '@crawlvet/checker';
import { CHECK_COUNT } from '@crawlvet/core';
import { compareReports } from '@crawlvet/diff';
import { getPlaybook } from '@crawlvet/playbooks';
import {
  compactAdsAnalysis,
  compactCheckReport,
  compactJsonString,
  compactPlaybook,
  compactReportDiff,
  compactRobotsAnalysis,
  compactText,
  MAX_RESPONSE_CHARS,
  MAX_TOOL_TEXT_CHARS,
} from './compact.ts';

/** Maximum full CheckReport v3 objects cached in memory per MCP session. */
export const MAX_SESSION_SNAPSHOTS = 16;

/** Ephemeral in-memory ring buffer storing session CheckReport v3 snapshots (zero disk I/O). */
export interface SnapshotStore {
  save(report: CheckReport): string;
  get(id: string): CheckReport | undefined;
  has(id: string): boolean;
  size(): number;
  ids(): string[];
}

export function createSnapshotStore(maxSize: number = MAX_SESSION_SNAPSHOTS): SnapshotStore {
  const limit = Math.max(1, Math.trunc(maxSize));
  const entries = new Map<string, CheckReport>();
  let counter = 0;

  return {
    save(report: CheckReport): string {
      counter += 1;
      const id = `snap_${String(counter).padStart(2, '0')}`;
      while (entries.size >= limit) {
        const oldest = entries.keys().next().value;
        if (oldest === undefined) {
          break;
        }
        entries.delete(oldest);
      }
      entries.set(id, report);
      return id;
    },
    get(id: string): CheckReport | undefined {
      return entries.get(id);
    },
    has(id: string): boolean {
      return entries.has(id);
    },
    size(): number {
      return entries.size;
    },
    ids(): string[] {
      return [...entries.keys()];
    },
  };
}

export interface ToolDeps {
  checkTarget: typeof checkTarget;
  analyzeRobotsTxt: typeof analyzeRobotsTxt;
  analyzeAdsTxt: typeof analyzeAdsTxt;
  compareReports: typeof compareReports;
  getPlaybook: typeof getPlaybook;
  snapshots?: SnapshotStore;
}

export const defaultToolDeps: ToolDeps = {
  checkTarget,
  analyzeRobotsTxt,
  analyzeAdsTxt,
  compareReports,
  getPlaybook,
};

export interface ToolAnnotations {
  readOnlyHint: true;
  destructiveHint: false;
  idempotentHint: true;
  openWorldHint: boolean;
}

export interface ToolDefinition {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: ToolAnnotations;
}

const PROFILES = ['auto', 'saas', 'publisher', 'docs', 'ci'] as const;

export const TOOL_DEFINITIONS: readonly ToolDefinition[] = [
  {
    name: 'check_url',
    title: 'CrawlVet URL check',
    description:
      'Audit a public http(s) URL (<=10 GETs, no JS, SSRF-safe). Returns CompactCheckReport + session snapshotId for diff_reports. UNKNOWN is never PASS.',
    inputSchema: {
      type: 'object',
      properties: {
        url: {
          type: 'string',
          maxLength: 2048,
          description: 'Public http(s) URL or domain (max 2048 chars).',
          examples: ['https://example.com'],
        },
        profile: {
          type: 'string',
          enum: [...PROFILES],
          default: 'auto',
          description: 'Site profile preset (default: auto).',
          examples: ['auto', 'publisher'],
        },
      },
      required: ['url'],
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  {
    name: 'diff_urls',
    title: 'CrawlVet live URL diff',
    description:
      'Audit two public http(s) URLs sequentially (SSRF-safe, no local paths) and diff them. Caches both as session snapshots (beforeSnapshotId/afterSnapshotId). UNKNOWN is never PASS.',
    inputSchema: {
      type: 'object',
      properties: {
        beforeUrl: {
          type: 'string',
          maxLength: 2048,
          description: 'Baseline public http(s) URL (max 2048 chars).',
          examples: ['https://example.com'],
        },
        afterUrl: {
          type: 'string',
          maxLength: 2048,
          description: 'Candidate public http(s) URL (max 2048 chars).',
          examples: ['https://staging.example.com'],
        },
        profile: {
          type: 'string',
          enum: [...PROFILES],
          default: 'auto',
          description: 'Site profile preset (default: auto).',
          examples: ['auto', 'saas'],
        },
        allowTargetMapping: {
          type: 'boolean',
          default: false,
          description: 'Allow comparing different domains.',
          examples: [true],
        },
        label: {
          type: 'string',
          maxLength: 200,
          description: 'Optional diff label (max 200 chars).',
          examples: ['prod-vs-staging'],
        },
      },
      required: ['beforeUrl', 'afterUrl'],
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  {
    name: 'diff_reports',
    title: 'CrawlVet report diff',
    description:
      'Compare two full CheckReport v3 JSON objects or session snapshotIds from check_url/diff_urls offline. Returns REGRESSION, IMPROVEMENT, COVERAGE_LOST, COVERAGE_GAINED, UNCHANGED, or NOT_COMPARABLE.',
    inputSchema: {
      type: 'object',
      properties: {
        before: {
          type: 'object',
          description: 'Full CheckReport v3 JSON baseline.',
          examples: [{ schemaVersion: '3', domain: 'example.com' }],
        },
        after: {
          type: 'object',
          description: 'Full CheckReport v3 JSON candidate.',
          examples: [{ schemaVersion: '3', domain: 'example.com' }],
        },
        beforeSnapshotId: {
          type: 'string',
          maxLength: 32,
          description: 'Session snapshotId for baseline.',
          examples: ['snap_01'],
        },
        afterSnapshotId: {
          type: 'string',
          maxLength: 32,
          description: 'Session snapshotId for candidate.',
          examples: ['snap_02'],
        },
        allowTargetMapping: {
          type: 'boolean',
          default: false,
          description: 'Allow comparing different domains.',
          examples: [true],
        },
        label: {
          type: 'string',
          maxLength: 200,
          description: 'Optional diff label (max 200 chars).',
          examples: ['after-deploy'],
        },
      },
      required: [],
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: 'check_robots_ai',
    title: 'CrawlVet robots.txt AI-bot matrix',
    description:
      'Simulate robots.txt offline (zero network). Returns 10-bot matrix, per-path allow/block decisions, warnings, sitemaps, and optional explain rule traces.',
    inputSchema: {
      type: 'object',
      properties: {
        content: {
          type: 'string',
          description: 'Raw robots.txt text (UTF-8, max 512 KiB).',
          examples: ['User-agent: *\nAllow: /\nUser-agent: GPTBot\nDisallow: /\n'],
        },
        paths: {
          type: 'array',
          maxItems: 50,
          items: { type: 'string', maxLength: 1024 },
          description: 'Optional paths to test (max 50).',
          examples: [['/', '/blog']],
        },
        explain: {
          type: 'boolean',
          default: false,
          description: 'Include per-bot winning rule traces.',
          examples: [true],
        },
      },
      required: ['content'],
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: 'check_ads_txt',
    title: 'CrawlVet ads.txt lint',
    description:
      'Validate ads.txt syntax offline (zero network). Returns DIRECT, RESELLER, directive, and problem counts plus up to 30 line-numbered issues.',
    inputSchema: {
      type: 'object',
      properties: {
        content: {
          type: 'string',
          description: 'Raw ads.txt text (UTF-8, max 128 KiB).',
          examples: ['google.com, pub-0000000000000000, DIRECT, f08c47fec0942fa0\n'],
        },
      },
      required: ['content'],
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: 'get_fix_playbook',
    title: 'CrawlVet fix playbook',
    description:
      'Fetch offline remediation playbook for check ID 1-20: why it matters, WordPress/Cloudflare/generic steps, expected PASS signal, and rollback.',
    inputSchema: {
      type: 'object',
      properties: {
        checkId: {
          type: 'integer',
          minimum: 1,
          maximum: CHECK_COUNT,
          description: 'CrawlVet check ID (integer 1-20).',
          examples: [3, 8, 10],
        },
      },
      required: ['checkId'],
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
];

export interface ToolCallResult {
  content: { type: 'text'; text: string }[];
  isError?: true;
}

export type ToolCallOutcome =
  | { kind: 'result'; result: ToolCallResult }
  | { kind: 'error'; code: number; message: string };

interface InvalidParams {
  ok: false;
  message: string;
}

function invalidParams(message: string): ToolCallOutcome {
  return { kind: 'error', code: -32602, message };
}

function buildToolResult(payload: unknown, isError = false): ToolCallResult {
  let limit = MAX_TOOL_TEXT_CHARS;
  let text = compactJsonString(payload, limit);
  const assemble = (value: string): ToolCallResult => ({
    content: [{ type: 'text', text: value }],
    ...(isError ? { isError: true as const } : {}),
  });
  let result = assemble(text);
  while (JSON.stringify(result).length > MAX_RESPONSE_CHARS && limit > 200) {
    limit = Math.floor(limit * 0.8);
    text = compactJsonString(payload, limit);
    result = assemble(text);
  }
  if (JSON.stringify(result).length > MAX_RESPONSE_CHARS) {
    result = assemble(compactJsonString({ truncated: true }, 100));
  }
  return result;
}

function okResult(payload: unknown): ToolCallOutcome {
  return { kind: 'result', result: buildToolResult(payload) };
}

function toolError(error: string, code?: string): ToolCallOutcome {
  const payload =
    code !== undefined
      ? { error: compactText(error, 300), code }
      : { error: compactText(error, 300) };
  return { kind: 'result', result: buildToolResult(payload, true) };
}

function toolErrorPayload(payload: unknown): ToolCallOutcome {
  return { kind: 'result', result: buildToolResult(payload, true) };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function resolveSnapshotStore(deps: ToolDeps): SnapshotStore {
  return deps.snapshots ?? createSnapshotStore();
}

function parseArgsObject(
  args: unknown,
  allowed: readonly string[],
): { ok: true; record: Record<string, unknown> } | InvalidParams {
  if (args === undefined || args === null) {
    return { ok: true, record: {} };
  }
  if (typeof args !== 'object' || Array.isArray(args)) {
    return { ok: false, message: 'Tool arguments must be a JSON object.' };
  }
  const record = args as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!allowed.includes(key)) {
      if (key === 'allowLocal' || key === 'allow_local') {
        return {
          ok: false,
          message:
            'allowLocal is permanently forbidden in crawlvet-mcp; local targets are never allowed.',
        };
      }
      return { ok: false, message: `Unknown argument: ${key}` };
    }
  }
  return { ok: true, record };
}

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'metadata',
  'metadata.google.internal',
  'metadata.goog',
  'instance-data',
  'kubernetes.default.svc',
]);

const BLOCKED_SUFFIXES = [
  '.localhost',
  '.local',
  '.internal',
  '.lan',
  '.home.arpa',
  '.localdomain',
];

function normalizeHost(hostname: string): string {
  return hostname
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '');
}

function isPublicIp(address: string): boolean {
  return !isBlockedAddress(address);
}

function looksLikeLocalFilesystemPath(value: string): boolean {
  return (
    value === '.' ||
    value === '..' ||
    value.startsWith('./') ||
    value.startsWith('../') ||
    value.startsWith('.\\') ||
    value.startsWith('..\\') ||
    value.startsWith('/') ||
    value.startsWith('\\') ||
    /^[A-Za-z]:[\\/]/.test(value)
  );
}

export interface ScreenedTarget {
  ok: true;
  /** Original trimmed input passed to checkTarget (the checker normalizes it). */
  url: string;
}

/**
 * First-layer MCP SSRF screen. Rejects local filesystem paths, non-http(s) schemes,
 * embedded credentials, loopback/local/metadata hostnames and every non-unicast IP
 * literal. The checker's own SSRF guard (allowLocal: false) remains the authoritative
 * second layer.
 */
export function screenTargetUrl(raw: string): ScreenedTarget | InvalidParams {
  const trimmed = raw.trim();
  if (trimmed === '') {
    return { ok: false, message: 'url must be a non-empty string' };
  }
  if (trimmed.length > 2048) {
    return { ok: false, message: 'url is too long (max 2048 characters)' };
  }
  if (trimmed.startsWith('//')) {
    return { ok: false, message: 'Rejected scheme-relative URL; use http:// or https://' };
  }
  if (looksLikeLocalFilesystemPath(trimmed)) {
    return {
      ok: false,
      message: 'Rejected local filesystem path; only public http:// and https:// URLs are allowed',
    };
  }
  const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return { ok: false, message: 'url is not a valid URL or domain' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return {
      ok: false,
      message: `Rejected URL scheme '${url.protocol}'; only http:// and https:// are allowed`,
    };
  }
  if (url.username !== '' || url.password !== '') {
    return { ok: false, message: 'Rejected URL with embedded credentials' };
  }
  const host = normalizeHost(url.hostname);
  if (host === '') {
    return { ok: false, message: 'Rejected URL without a hostname' };
  }
  if (BLOCKED_HOSTNAMES.has(host) || BLOCKED_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    return {
      ok: false,
      message: `Rejected non-public host '${host}'; loopback, private and metadata hosts are blocked`,
    };
  }
  const ipVersion = isIP(host);
  if (ipVersion !== 0) {
    if (!isPublicIp(host)) {
      return {
        ok: false,
        message: `Rejected non-public IP address '${host}'; private, loopback, link-local and reserved ranges are blocked`,
      };
    }
  } else if (!host.includes('.')) {
    return {
      ok: false,
      message: `Rejected non-public host '${host}'; a public dotted hostname is required`,
    };
  }
  return { ok: true, url: trimmed };
}

function parseProfileValue(value: unknown): { ok: true; profile: CheckProfile } | InvalidParams {
  if (value === undefined) {
    return { ok: true, profile: 'auto' };
  }
  if (typeof value !== 'string' || !(PROFILES as readonly string[]).includes(value)) {
    return { ok: false, message: 'profile must be one of: auto, saas, publisher, docs, ci' };
  }
  return { ok: true, profile: value as CheckProfile };
}

function validateCheckUrlArgs(
  args: unknown,
): { ok: true; url: string; profile: CheckProfile } | InvalidParams {
  const parsed = parseArgsObject(args, ['url', 'profile']);
  if (!parsed.ok) {
    return parsed;
  }
  const urlValue = parsed.record['url'];
  if (typeof urlValue !== 'string' || urlValue.trim() === '') {
    return { ok: false, message: 'url must be a non-empty string' };
  }
  if (urlValue.length > 2048) {
    return { ok: false, message: 'url is too long (max 2048 characters)' };
  }
  const profile = parseProfileValue(parsed.record['profile']);
  if (!profile.ok) {
    return profile;
  }
  return { ok: true, url: urlValue, profile: profile.profile };
}

async function runCheckUrl(args: unknown, deps: ToolDeps): Promise<ToolCallOutcome> {
  const validated = validateCheckUrlArgs(args);
  if (!validated.ok) {
    return invalidParams(validated.message);
  }
  const screened = screenTargetUrl(validated.url);
  if (!screened.ok) {
    return toolError(`Blocked target: ${screened.message}`, 'SSRF_BLOCKED');
  }
  try {
    const report = await deps.checkTarget(screened.url, {
      profile: validated.profile,
      allowLocal: false,
    });
    const snapshotId = resolveSnapshotStore(deps).save(report);
    return okResult(compactCheckReport(report, snapshotId));
  } catch (error) {
    return toolError(`Check failed: ${errorMessage(error)}`, 'CHECK_FAILED');
  }
}

async function runDiffUrls(args: unknown, deps: ToolDeps): Promise<ToolCallOutcome> {
  const parsed = parseArgsObject(args, [
    'beforeUrl',
    'afterUrl',
    'profile',
    'allowTargetMapping',
    'label',
  ]);
  if (!parsed.ok) {
    return invalidParams(parsed.message);
  }
  const beforeUrl = parsed.record['beforeUrl'];
  const afterUrl = parsed.record['afterUrl'];
  if (typeof beforeUrl !== 'string' || beforeUrl.trim() === '') {
    return invalidParams('beforeUrl must be a non-empty string');
  }
  if (beforeUrl.length > 2048) {
    return invalidParams('beforeUrl is too long (max 2048 characters)');
  }
  if (typeof afterUrl !== 'string' || afterUrl.trim() === '') {
    return invalidParams('afterUrl must be a non-empty string');
  }
  if (afterUrl.length > 2048) {
    return invalidParams('afterUrl is too long (max 2048 characters)');
  }
  const profile = parseProfileValue(parsed.record['profile']);
  if (!profile.ok) {
    return invalidParams(profile.message);
  }
  const allowTargetMapping = parsed.record['allowTargetMapping'];
  if (allowTargetMapping !== undefined && typeof allowTargetMapping !== 'boolean') {
    return invalidParams('allowTargetMapping must be a boolean');
  }
  const label = parsed.record['label'];
  if (label !== undefined && (typeof label !== 'string' || label.length > 200)) {
    return invalidParams('label must be a string of at most 200 characters');
  }

  // Screen BOTH targets before making any network requests.
  const screenedBefore = screenTargetUrl(beforeUrl);
  if (!screenedBefore.ok) {
    return toolError(`Blocked beforeUrl: ${screenedBefore.message}`, 'SSRF_BLOCKED');
  }
  const screenedAfter = screenTargetUrl(afterUrl);
  if (!screenedAfter.ok) {
    return toolError(`Blocked afterUrl: ${screenedAfter.message}`, 'SSRF_BLOCKED');
  }

  try {
    // Run sequentially so polite per-host pacing is strictly respected.
    const beforeReport = await deps.checkTarget(screenedBefore.url, {
      profile: profile.profile,
      allowLocal: false,
    });
    const afterReport = await deps.checkTarget(screenedAfter.url, {
      profile: profile.profile,
      allowLocal: false,
    });
    const store = resolveSnapshotStore(deps);
    const beforeSnapshotId = store.save(beforeReport);
    const afterSnapshotId = store.save(afterReport);

    const compareOptions: { label?: string; allowTargetMapping?: boolean } = {};
    if (label !== undefined) {
      compareOptions.label = label;
    }
    if (allowTargetMapping === true) {
      compareOptions.allowTargetMapping = true;
    }
    const diff = deps.compareReports(
      beforeReport,
      afterReport,
      Object.keys(compareOptions).length > 0 ? compareOptions : undefined,
    );
    return okResult(compactReportDiff(diff, { beforeSnapshotId, afterSnapshotId }));
  } catch (error) {
    return toolError(`URL diff failed: ${errorMessage(error)}`, 'DIFF_URLS_FAILED');
  }
}

function resolveDiffSide(
  sideName: 'before' | 'after',
  reportValue: unknown,
  snapshotIdValue: unknown,
  store: SnapshotStore,
): { ok: true; report: unknown } | { ok: false; outcome: ToolCallOutcome } {
  const idKey = sideName === 'before' ? 'beforeSnapshotId' : 'afterSnapshotId';
  if (reportValue !== undefined) {
    if (typeof reportValue !== 'object' || reportValue === null || Array.isArray(reportValue)) {
      return {
        ok: false,
        outcome: invalidParams(`${sideName} must be a CrawlVet CheckReport object`),
      };
    }
  }
  if (snapshotIdValue !== undefined) {
    if (
      typeof snapshotIdValue !== 'string' ||
      snapshotIdValue.trim() === '' ||
      snapshotIdValue.length > 32
    ) {
      return {
        ok: false,
        outcome: invalidParams(`${idKey} must be a non-empty string of at most 32 characters`),
      };
    }
  }
  if (reportValue !== undefined && snapshotIdValue !== undefined) {
    return {
      ok: false,
      outcome: toolErrorPayload({
        ok: false,
        code: 'INVALID_INPUT',
        message: `Provide either '${sideName}' or '${idKey}', not both.`,
      }),
    };
  }
  if (reportValue === undefined && snapshotIdValue === undefined) {
    return {
      ok: false,
      outcome: toolErrorPayload({
        ok: false,
        code: 'INVALID_INPUT',
        message: `Missing '${sideName}' input: provide either '${sideName}' (full CheckReport v3 JSON) or '${idKey}'.`,
      }),
    };
  }
  if (typeof snapshotIdValue === 'string') {
    const cached = store.get(snapshotIdValue.trim());
    if (cached === undefined) {
      return {
        ok: false,
        outcome: toolErrorPayload({
          ok: false,
          code: 'SNAPSHOT_NOT_FOUND',
          message: `Snapshot '${snapshotIdValue.trim()}' was not found or has been evicted from this session (max ${MAX_SESSION_SNAPSHOTS} snapshots).`,
        }),
      };
    }
    return { ok: true, report: cached };
  }
  return { ok: true, report: reportValue };
}

function runDiffReports(args: unknown, deps: ToolDeps): ToolCallOutcome {
  const parsed = parseArgsObject(args, [
    'before',
    'after',
    'beforeSnapshotId',
    'afterSnapshotId',
    'allowTargetMapping',
    'label',
  ]);
  if (!parsed.ok) {
    return invalidParams(parsed.message);
  }
  const allowTargetMapping = parsed.record['allowTargetMapping'];
  if (allowTargetMapping !== undefined && typeof allowTargetMapping !== 'boolean') {
    return invalidParams('allowTargetMapping must be a boolean');
  }
  const label = parsed.record['label'];
  if (label !== undefined && (typeof label !== 'string' || label.length > 200)) {
    return invalidParams('label must be a string of at most 200 characters');
  }

  const store = resolveSnapshotStore(deps);
  const resolvedBefore = resolveDiffSide(
    'before',
    parsed.record['before'],
    parsed.record['beforeSnapshotId'],
    store,
  );
  if (!resolvedBefore.ok) {
    return resolvedBefore.outcome;
  }
  const resolvedAfter = resolveDiffSide(
    'after',
    parsed.record['after'],
    parsed.record['afterSnapshotId'],
    store,
  );
  if (!resolvedAfter.ok) {
    return resolvedAfter.outcome;
  }

  try {
    const compareOptions: { label?: string; allowTargetMapping?: boolean } = {};
    if (label !== undefined) {
      compareOptions.label = label;
    }
    if (allowTargetMapping === true) {
      compareOptions.allowTargetMapping = true;
    }
    const diff = deps.compareReports(
      resolvedBefore.report,
      resolvedAfter.report,
      Object.keys(compareOptions).length > 0 ? compareOptions : undefined,
    );
    if (!diff.comparable && diff.reason === 'INVALID_REPORT') {
      return toolErrorPayload({ ok: false, comparable: false, reason: 'INVALID_REPORT' });
    }
    return okResult(compactReportDiff(diff));
  } catch (error) {
    return toolError(`Diff failed: ${errorMessage(error)}`, 'DIFF_FAILED');
  }
}

function runCheckRobotsAi(args: unknown, deps: ToolDeps): ToolCallOutcome {
  const parsed = parseArgsObject(args, ['content', 'paths', 'explain']);
  if (!parsed.ok) {
    return invalidParams(parsed.message);
  }
  const content = parsed.record['content'];
  if (typeof content !== 'string') {
    return invalidParams('content must be a string');
  }
  if (Buffer.byteLength(content, 'utf8') > 512 * 1024) {
    return toolErrorPayload({ ok: false, reason: 'Use at most 512 KiB of robots.txt text.' });
  }
  const rawPaths = parsed.record['paths'];
  let paths: string[] | undefined;
  if (rawPaths !== undefined) {
    if (!Array.isArray(rawPaths) || rawPaths.length > 50) {
      return invalidParams('paths must be an array of at most 50 strings');
    }
    const collected: string[] = [];
    for (const item of rawPaths) {
      if (typeof item !== 'string' || item.length > 1024) {
        return invalidParams('each path must be a string of at most 1024 characters');
      }
      collected.push(item);
    }
    paths = collected;
  }
  const explain = parsed.record['explain'];
  if (explain !== undefined && typeof explain !== 'boolean') {
    return invalidParams('explain must be a boolean');
  }
  try {
    const analysis = deps.analyzeRobotsTxt(content, paths ?? []);
    if (!analysis.ok) {
      return toolErrorPayload(compactRobotsAnalysis(analysis, paths, explain === true));
    }
    return okResult(compactRobotsAnalysis(analysis, paths, explain === true));
  } catch (error) {
    return toolError(`robots.txt analysis failed: ${errorMessage(error)}`, 'ROBOTS_FAILED');
  }
}

function runCheckAdsTxt(args: unknown, deps: ToolDeps): ToolCallOutcome {
  const parsed = parseArgsObject(args, ['content']);
  if (!parsed.ok) {
    return invalidParams(parsed.message);
  }
  const content = parsed.record['content'];
  if (typeof content !== 'string') {
    return invalidParams('content must be a string');
  }
  if (Buffer.byteLength(content, 'utf8') > 128 * 1024) {
    return toolErrorPayload({ ok: false, reason: 'Use at most 128 KiB of ads.txt text.' });
  }
  try {
    const analysis = deps.analyzeAdsTxt(content);
    if (!analysis.ok) {
      return toolErrorPayload(compactAdsAnalysis(analysis));
    }
    return okResult(compactAdsAnalysis(analysis));
  } catch (error) {
    return toolError(`ads.txt analysis failed: ${errorMessage(error)}`, 'ADS_FAILED');
  }
}

function runGetFixPlaybook(args: unknown, deps: ToolDeps): ToolCallOutcome {
  const parsed = parseArgsObject(args, ['checkId']);
  if (!parsed.ok) {
    return invalidParams(parsed.message);
  }
  const checkId = parsed.record['checkId'];
  if (
    typeof checkId !== 'number' ||
    !Number.isInteger(checkId) ||
    checkId < 1 ||
    checkId > CHECK_COUNT
  ) {
    return invalidParams(`checkId must be an integer between 1 and ${CHECK_COUNT}`);
  }
  const playbook = deps.getPlaybook(checkId);
  if (playbook === undefined) {
    return toolError(`No playbook found for check ${checkId}`, 'PLAYBOOK_NOT_FOUND');
  }
  return okResult(compactPlaybook(playbook));
}

export async function callTool(
  name: string,
  args: unknown,
  deps: ToolDeps = defaultToolDeps,
): Promise<ToolCallOutcome> {
  switch (name) {
    case 'check_url':
      return runCheckUrl(args, deps);
    case 'diff_urls':
      return runDiffUrls(args, deps);
    case 'diff_reports':
      return runDiffReports(args, deps);
    case 'check_robots_ai':
      return runCheckRobotsAi(args, deps);
    case 'check_ads_txt':
      return runCheckAdsTxt(args, deps);
    case 'get_fix_playbook':
      return runGetFixPlaybook(args, deps);
    default:
      return invalidParams(`Unknown tool: ${name}`);
  }
}

/**
 * The five strictly read-only CrawlVet MCP tools.
 *
 * SECURITY INVARIANT: `allowLocal` is permanently forbidden in this package.
 * `check_url` always calls `checkTarget(url, { profile, allowLocal: false })` and
 * rejects non-http(s) schemes plus loopback, private, link-local, metadata and
 * reserved hosts before any network activity.
 */
import { isIP } from 'node:net';
import { analyzeAdsTxt, analyzeRobotsTxt, type CheckProfile, checkTarget } from '@crawlvet/checker';
import { CHECK_COUNT } from '@crawlvet/core';
import { compareReports } from '@crawlvet/diff';
import { getPlaybook } from '@crawlvet/playbooks';
import ipaddr from 'ipaddr.js';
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

export interface ToolDeps {
  checkTarget: typeof checkTarget;
  analyzeRobotsTxt: typeof analyzeRobotsTxt;
  analyzeAdsTxt: typeof analyzeAdsTxt;
  compareReports: typeof compareReports;
  getPlaybook: typeof getPlaybook;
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
      'Run the read-only CrawlVet v3 check (at most 10 polite GET requests) against a public http(s) URL or domain. Loopback, private, link-local, metadata and non-http(s) targets are always rejected. Returns compact JSON: counts, 20 check statuses with evidence, 10-bot robots.txt matrix, /llms.txt classification and timing.',
    inputSchema: {
      type: 'object',
      properties: {
        url: {
          type: 'string',
          description:
            'Public http(s) URL or domain to check. Private, loopback, link-local and metadata hosts are rejected.',
        },
        profile: {
          type: 'string',
          enum: [...PROFILES],
          default: 'auto',
          description: 'Check profile: auto, saas, publisher, docs or ci.',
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
    name: 'diff_reports',
    title: 'CrawlVet report diff',
    description:
      'Compare two CrawlVet v3 CheckReport objects (before, after) without network access. Classifies each check as REGRESSION, IMPROVEMENT, COVERAGE_LOST, COVERAGE_GAINED, UNCHANGED or NOT_COMPARABLE alongside page and bot changes.',
    inputSchema: {
      type: 'object',
      properties: {
        before: {
          type: 'object',
          description: 'Baseline CrawlVet v3 CheckReport JSON object.',
        },
        after: {
          type: 'object',
          description: 'New CrawlVet v3 CheckReport JSON object.',
        },
        label: {
          type: 'string',
          description: 'Optional short label recorded on the diff.',
        },
      },
      required: ['before', 'after'],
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
      'Analyze robots.txt text offline (no fetching). Returns the 10-bot matrix grouped into search_ad, ai_search and ai_training with per-path decisions when paths are supplied, plus warnings and sitemaps.',
    inputSchema: {
      type: 'object',
      properties: {
        content: {
          type: 'string',
          description: 'Raw robots.txt text (up to 512 KiB).',
        },
        paths: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional paths to simulate, for example ["/", "/blog"].',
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
      'Lint ads.txt text offline (no fetching). Returns DIRECT/RESELLER/directive counts and up to 30 capped structural issues with line numbers. Structural lint only - not a seller lookup or authorization check.',
    inputSchema: {
      type: 'object',
      properties: {
        content: {
          type: 'string',
          description: 'Raw ads.txt text (up to 128 KiB).',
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
      'Return the fix playbook for a CrawlVet check id (1-20): why it matters, WordPress/Cloudflare/generic steps, expected re-check signal, verification window and rollback hint.',
    inputSchema: {
      type: 'object',
      properties: {
        checkId: {
          type: 'integer',
          minimum: 1,
          maximum: CHECK_COUNT,
          description: 'Check id from 1 to 20.',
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
  let parsed: ipaddr.IPv4 | ipaddr.IPv6;
  try {
    parsed = ipaddr.parse(address);
  } catch {
    return false;
  }
  if (parsed.kind() === 'ipv6') {
    const v6 = parsed as ipaddr.IPv6;
    if (v6.isIPv4MappedAddress()) {
      parsed = v6.toIPv4Address();
    }
  }
  return parsed.range() === 'unicast';
}

export interface ScreenedTarget {
  ok: true;
  /** Original trimmed input passed to checkTarget (the checker normalizes it). */
  url: string;
}

/**
 * First-layer MCP SSRF screen. Rejects non-http(s) schemes, embedded credentials,
 * loopback/local/metadata hostnames and every non-unicast IP literal. The checker's
 * own SSRF guard (allowLocal: false) remains the authoritative second layer.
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
  let profile: CheckProfile = 'auto';
  const profileValue = parsed.record['profile'];
  if (profileValue !== undefined) {
    if (
      typeof profileValue !== 'string' ||
      !(PROFILES as readonly string[]).includes(profileValue)
    ) {
      return { ok: false, message: 'profile must be one of: auto, saas, publisher, docs, ci' };
    }
    profile = profileValue as CheckProfile;
  }
  return { ok: true, url: urlValue, profile };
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
    return okResult(compactCheckReport(report));
  } catch (error) {
    return toolError(`Check failed: ${errorMessage(error)}`, 'CHECK_FAILED');
  }
}

function runDiffReports(args: unknown, deps: ToolDeps): ToolCallOutcome {
  const parsed = parseArgsObject(args, ['before', 'after', 'label']);
  if (!parsed.ok) {
    return invalidParams(parsed.message);
  }
  const before = parsed.record['before'];
  const after = parsed.record['after'];
  if (typeof before !== 'object' || before === null || Array.isArray(before)) {
    return invalidParams('before must be a CrawlVet CheckReport object');
  }
  if (typeof after !== 'object' || after === null || Array.isArray(after)) {
    return invalidParams('after must be a CrawlVet CheckReport object');
  }
  const label = parsed.record['label'];
  if (label !== undefined && (typeof label !== 'string' || label.length > 200)) {
    return invalidParams('label must be a string of at most 200 characters');
  }
  try {
    const diff = deps.compareReports(before, after, label !== undefined ? { label } : undefined);
    return okResult(compactReportDiff(diff));
  } catch (error) {
    return toolError(`Diff failed: ${errorMessage(error)}`, 'DIFF_FAILED');
  }
}

function runCheckRobotsAi(args: unknown, deps: ToolDeps): ToolCallOutcome {
  const parsed = parseArgsObject(args, ['content', 'paths']);
  if (!parsed.ok) {
    return invalidParams(parsed.message);
  }
  const content = parsed.record['content'];
  if (typeof content !== 'string') {
    return invalidParams('content must be a string');
  }
  if (content.length > 2_000_000) {
    return invalidParams('content is too large (max 512 KiB of robots.txt text)');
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
  try {
    const analysis = deps.analyzeRobotsTxt(content, paths ?? []);
    if (!analysis.ok) {
      return toolErrorPayload(compactRobotsAnalysis(analysis, paths));
    }
    return okResult(compactRobotsAnalysis(analysis, paths));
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
  if (content.length > 1_000_000) {
    return invalidParams('content is too large (max 128 KiB of ads.txt text)');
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

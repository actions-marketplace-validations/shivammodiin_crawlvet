import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  BOT_MATRIX,
  type BotMatrixEntry,
  type CheckReport,
  type CheckResult,
} from '@crawlvet/checker';
import { CHECK_REGISTRY, type CheckStatus } from '@crawlvet/core';
import type { FixPlaybook } from '@crawlvet/playbooks';
import { describe, expect, it, vi } from 'vitest';
import {
  createServerSession,
  handleLine,
  handleRequest,
  type JsonRpcResponse,
  serveStdio,
} from './server.ts';
import {
  callTool,
  createSnapshotStore,
  MAX_SESSION_SNAPSHOTS,
  screenTargetUrl,
  type ToolCallResult,
  type ToolDeps,
} from './tools.ts';

function resultsWith(
  statuses: Partial<Record<number, CheckStatus>>,
  evidenceOverride?: string,
): CheckResult[] {
  return CHECK_REGISTRY.map((definition) => {
    const status: CheckStatus = statuses[definition.id] ?? 'PASS';
    const result: CheckResult = {
      id: definition.id,
      key: definition.key,
      title: definition.title,
      status,
      evidence: [evidenceOverride ?? `Evidence for ${definition.key} (${status})`],
    };
    if (status === 'UNKNOWN') {
      return { ...result, unknownReason: 'waf' };
    }
    return result;
  });
}

function makeReport(
  statuses: Partial<Record<number, CheckStatus>> = {},
  evidenceOverride?: string,
): CheckReport {
  const results = resultsWith(statuses, evidenceOverride);
  const pass = results.filter((r) => r.status === 'PASS').length;
  const warn = results.filter((r) => r.status === 'WARN').length;
  const fail = results.filter((r) => r.status === 'FAIL').length;
  const unknown = results.filter((r) => r.status === 'UNKNOWN').length;
  const notApplicable = results.filter((r) => r.status === 'NOT_APPLICABLE').length;
  const bots: BotMatrixEntry[] = BOT_MATRIX.map(({ bot, group }) => ({
    bot,
    group,
    allowedHome: group === 'ai_training' ? false : true,
  }));
  return {
    schemaVersion: '3',
    checkSetVersion: 'v3',
    checkerVersion: '3.0.0',
    rulesVersion: '3',
    checkedAt: '2026-01-01T00:00:00.000Z',
    target: 'https://example.com',
    domain: 'example.com',
    targetPath: '/',
    profile: 'auto',
    effectiveProfile: 'saas',
    userAgent: 'CrawlVet-check/1.0',
    requestsUsed: 6,
    maxRequests: 10,
    coverage: 'complete',
    timing: { serverTtfbMs: 120, totalTtfbMs: 400, dnsMs: 10 },
    summary: {
      total: 20,
      observed: pass + warn + fail,
      pass,
      warn,
      fail,
      unknown,
      notApplicable,
      attention: warn + fail,
    },
    results,
    pages: [],
    robots: { fetched: true, status: 200, state: 'parsed', bots },
    adsTxt: { fetched: true, present: false, status: 404, recordCount: 0, issueCount: 0 },
    llmsTxt: {
      checked: true,
      status: 'valid_markdown',
      httpStatus: 200,
      title: 'Example Docs',
      linkCount: 9,
    },
    canonicalization: {
      inputHost: 'example.com',
      canonicalHost: 'example.com',
      http: 'https://example.com/',
      alternate: 'https://www.example.com/',
    },
  };
}

interface FakeCheckOptions {
  profile?: string;
  allowLocal?: boolean;
}

function makeFakeCheckTarget(report: CheckReport) {
  return vi.fn(async (_url: string, _options?: FakeCheckOptions) => report);
}

async function rpc(
  method: string,
  params?: unknown,
  deps?: Partial<ToolDeps>,
): Promise<JsonRpcResponse> {
  const request: Record<string, unknown> = { jsonrpc: '2.0', id: 1, method };
  if (params !== undefined) {
    request['params'] = params;
  }
  const response = await handleRequest(request, deps);
  if (response === null) {
    throw new Error('Expected a JSON-RPC response');
  }
  expect(JSON.stringify(response).length).toBeLessThan(6500);
  return response;
}

function toolResultOf(response: JsonRpcResponse): ToolCallResult {
  expect(response.error).toBeUndefined();
  const result = response.result as ToolCallResult;
  expect(Array.isArray(result.content)).toBe(true);
  expect(result.content[0]?.type).toBe('text');
  expect(JSON.stringify(response).length).toBeLessThan(6500);
  return result;
}

function toolPayload(response: JsonRpcResponse): Record<string, unknown> {
  const result = toolResultOf(response);
  const text = result.content[0]?.text ?? '';
  expect(text.length).toBeLessThan(6400);
  return JSON.parse(text) as Record<string, unknown>;
}

describe('MCP initialize and basic protocol', () => {
  it('responds to initialize with echoed protocolVersion, tools capability and serverInfo', async () => {
    const response = await rpc('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'test-client', version: '0.1.0' },
    });
    expect(response.jsonrpc).toBe('2.0');
    expect(response.id).toBe(1);
    expect(response.result).toEqual({
      protocolVersion: '2024-11-05',
      capabilities: { tools: {} },
      serverInfo: { name: 'crawlvet-mcp', version: '1.0.0' },
    });
  });

  it('defaults protocolVersion to 2025-03-26', async () => {
    const response = await rpc('initialize');
    const result = response.result as { protocolVersion: string };
    expect(result.protocolVersion).toBe('2025-03-26');
  });

  it('ignores notifications/initialized and never responds to notifications', async () => {
    expect(await handleRequest({ jsonrpc: '2.0', method: 'notifications/initialized' })).toBeNull();
    expect(await handleLine('{"jsonrpc":"2.0","method":"notifications/initialized"}')).toBeNull();
    expect(await handleLine('')).toBeNull();
  });

  it('answers ping with an empty object', async () => {
    const response = await rpc('ping');
    expect(response.result).toEqual({});
  });

  it('returns JSON-RPC errors for parse errors, unknown methods and invalid requests', async () => {
    const parseError = await handleLine('{not valid json');
    expect(parseError).not.toBeNull();
    const parsed = JSON.parse(parseError ?? '{}') as JsonRpcResponse;
    expect(parsed.id).toBeNull();
    expect(parsed.error?.code).toBe(-32700);

    const unknown = await rpc('no/such/method');
    expect(unknown.error?.code).toBe(-32601);

    const badVersion = await handleRequest({ jsonrpc: '1.0', id: 7, method: 'ping' });
    expect(badVersion?.error?.code).toBe(-32600);
    expect(badVersion?.id).toBe(7);

    const batch = await handleRequest([{ jsonrpc: '2.0', id: 1, method: 'ping' }]);
    expect(batch?.error?.code).toBe(-32600);

    const badId = await handleRequest({ jsonrpc: '2.0', id: { nope: true }, method: 'ping' });
    expect(badId?.error?.code).toBe(-32600);
  });
});

describe('MCP tools/list', () => {
  it('lists all six read-only tools with complete safe annotations, closed schemas, and concise token budget', async () => {
    const response = await rpc('tools/list');
    const result = response.result as { tools: Record<string, unknown>[] };
    expect(result.tools).toHaveLength(6);
    expect(result.tools.map((tool) => tool['name'])).toEqual([
      'check_url',
      'diff_urls',
      'diff_reports',
      'check_robots_ai',
      'check_ads_txt',
      'get_fix_playbook',
    ]);
    const serialized = JSON.stringify(response);
    expect(serialized).not.toContain('allowLocal');
    expect(serialized).not.toContain('pub-4829173056182947');
    expect(serialized).toContain('pub-0000000000000000');
    expect(serialized).toContain('CompactCheckReport');
    expect(serialized).toContain('snapshotId');
    expect(serialized.length).toBeLessThan(6000);
    expect(Math.ceil(serialized.length / 4)).toBeLessThanOrEqual(1500);

    const checkUrlTool = result.tools.find((t) => t['name'] === 'check_url') as {
      inputSchema: { properties: { url: Record<string, unknown> } };
    };
    expect(checkUrlTool.inputSchema.properties.url['maxLength']).toBe(2048);

    const diffUrlsTool = result.tools.find((t) => t['name'] === 'diff_urls') as {
      inputSchema: {
        properties: { beforeUrl: Record<string, unknown>; afterUrl: Record<string, unknown> };
      };
    };
    expect(diffUrlsTool.inputSchema.properties.beforeUrl['maxLength']).toBe(2048);
    expect(diffUrlsTool.inputSchema.properties.afterUrl['maxLength']).toBe(2048);

    const diffTool = result.tools.find((t) => t['name'] === 'diff_reports') as {
      description: string;
      inputSchema: {
        properties: {
          label: Record<string, unknown>;
          beforeSnapshotId: Record<string, unknown>;
          afterSnapshotId: Record<string, unknown>;
        };
      };
    };
    expect(diffTool.description).toContain('snapshotIds');
    expect(diffTool.inputSchema.properties.label['maxLength']).toBe(200);
    expect(diffTool.inputSchema.properties.beforeSnapshotId['maxLength']).toBe(32);
    expect(diffTool.inputSchema.properties.afterSnapshotId['maxLength']).toBe(32);

    const robotsTool = result.tools.find((t) => t['name'] === 'check_robots_ai') as {
      inputSchema: {
        properties: {
          paths: { maxItems?: number; items?: { maxLength?: number } };
          explain: Record<string, unknown>;
        };
      };
    };
    expect(robotsTool.inputSchema.properties.paths.maxItems).toBe(50);
    expect(robotsTool.inputSchema.properties.paths.items?.maxLength).toBe(1024);
    expect(robotsTool.inputSchema.properties.explain['type']).toBe('boolean');

    for (const tool of result.tools) {
      const annotations = tool['annotations'] as Record<string, unknown>;
      expect(annotations['readOnlyHint']).toBe(true);
      expect(annotations['destructiveHint']).toBe(false);
      expect(annotations['idempotentHint']).toBe(true);
      expect(typeof annotations['openWorldHint']).toBe('boolean');
      expect(annotations['openWorldHint']).toBe(
        tool['name'] === 'check_url' || tool['name'] === 'diff_urls',
      );

      const schema = tool['inputSchema'] as Record<string, unknown>;
      expect(schema['type']).toBe('object');
      expect(schema['additionalProperties']).toBe(false);
      expect(Array.isArray(schema['required'])).toBe(true);
      expect(typeof tool['description']).toBe('string');
      expect((tool['description'] as string).length).toBeGreaterThan(20);

      const properties = schema['properties'] as Record<string, Record<string, unknown>>;
      for (const [propName, propSchema] of Object.entries(properties)) {
        expect(typeof propSchema['description'], `${String(tool['name'])}.${propName}`).toBe(
          'string',
        );
        expect((propSchema['description'] as string).length).toBeGreaterThan(10);
        expect(
          Array.isArray(propSchema['examples']) && propSchema['examples'].length > 0,
          `${String(tool['name'])}.${propName} examples`,
        ).toBe(true);
      }
    }
  });

  it('returns -32602 for unknown tools and missing tool names', async () => {
    const unknown = await rpc('tools/call', { name: 'delete_everything', arguments: {} });
    expect(unknown.error?.code).toBe(-32602);

    const missingName = await rpc('tools/call', { arguments: {} });
    expect(missingName.error?.code).toBe(-32602);

    const badParams = await rpc('tools/call', 'not-an-object');
    expect(badParams.error?.code).toBe(-32602);
  });
});

describe('MCP check_url', () => {
  it('calls checkTarget with allowLocal:false and returns a compact read-only projection', async () => {
    const report = makeReport({ 3: 'FAIL', 10: 'WARN', 6: 'UNKNOWN', 12: 'NOT_APPLICABLE' });
    const checkTarget = makeFakeCheckTarget(report);
    const response = await rpc(
      'tools/call',
      { name: 'check_url', arguments: { url: 'https://example.com', profile: 'publisher' } },
      { checkTarget: checkTarget as unknown as ToolDeps['checkTarget'] },
    );
    const result = toolResultOf(response);
    expect(result.isError).toBeUndefined();
    const payload = toolPayload(response);

    expect(checkTarget).toHaveBeenCalledTimes(1);
    expect(checkTarget).toHaveBeenCalledWith('https://example.com', {
      profile: 'publisher',
      allowLocal: false,
    });
    const options = checkTarget.mock.calls[0]?.[1] as { allowLocal?: boolean } | undefined;
    expect(options?.allowLocal).toBe(false);

    expect(payload['snapshotId']).toBe('snap_01');
    expect(payload['target']).toBe('https://example.com');
    expect(payload['profile']).toBe('saas');
    expect(payload['checkSetVersion']).toBe('v3');
    expect(payload['counts']).toEqual({
      pass: 16,
      warn: 1,
      fail: 1,
      unknown: 1,
      notApplicable: 1,
      observed: 18,
      attention: 2,
    });
    expect(payload['requests']).toEqual({ used: 6, max: 10 });
    const checks = payload['checks'] as {
      id: number;
      key: string;
      status: string;
      reason?: string;
    }[];
    expect(checks).toHaveLength(20);
    expect(checks.find((check) => check.id === 3)?.status).toBe('FAIL');
    expect(checks.find((check) => check.id === 6)?.reason).toBe('waf');
    const bots = payload['bots'] as { bot: string; group: string; allow: boolean | null }[];
    expect(bots).toHaveLength(10);
    expect(bots.find((bot) => bot.bot === 'GPTBot')?.allow).toBe(false);
    expect(payload['llmsTxt']).toEqual({
      status: 'valid_markdown',
      title: 'Example Docs',
      linkCount: 9,
    });
    expect(payload['timing']).toEqual({ serverTtfbMs: 120, totalTtfbMs: 400 });
  });

  it('defaults profile to auto', async () => {
    const checkTarget = makeFakeCheckTarget(makeReport());
    await rpc(
      'tools/call',
      { name: 'check_url', arguments: { url: 'https://example.com' } },
      { checkTarget: checkTarget as unknown as ToolDeps['checkTarget'] },
    );
    expect(checkTarget).toHaveBeenCalledWith('https://example.com', {
      profile: 'auto',
      allowLocal: false,
    });
  });

  it('strictly rejects loopback, private, metadata, local and non-http(s) targets without calling checkTarget', async () => {
    const checkTarget = makeFakeCheckTarget(makeReport());
    const blocked = [
      'http://127.0.0.1:8080',
      'http://localhost:3000',
      'http://169.254.169.254',
      'http://169.254.169.254/latest/meta-data/',
      'http://10.0.0.5/',
      'http://172.16.0.1/',
      'http://192.168.1.10/',
      'http://[::1]:8080/',
      'http://[::ffff:127.0.0.1]/',
      'http://0.0.0.0:8080/',
      'http://100.64.0.1/',
      'http://metadata.google.internal/',
      'http://printer.local/',
      'http://service.internal/',
      'http://intranet/',
      'file:///etc/passwd',
      'ftp://example.com/robots.txt',
      'gopher://127.0.0.1:70/',
      'http://2130706433/',
      'http://127.1:8080/',
      'http://user:pass@example.com/',
      '127.0.0.1:8080',
      'localhost:3000',
    ];
    for (const url of blocked) {
      const response = await rpc(
        'tools/call',
        { name: 'check_url', arguments: { url } },
        { checkTarget: checkTarget as unknown as ToolDeps['checkTarget'] },
      );
      expect(response.error).toBeUndefined();
      const result = toolResultOf(response);
      expect(result.isError, `expected ${url} to be rejected`).toBe(true);
      const payload = toolPayload(response);
      expect(payload['code']).toBe('SSRF_BLOCKED');
      expect(typeof payload['error']).toBe('string');
    }
    expect(checkTarget).not.toHaveBeenCalled();
  });

  it('rejects the allowLocal argument at the protocol layer', async () => {
    const checkTarget = makeFakeCheckTarget(makeReport());
    const response = await rpc(
      'tools/call',
      { name: 'check_url', arguments: { url: 'https://example.com', allowLocal: true } },
      { checkTarget: checkTarget as unknown as ToolDeps['checkTarget'] },
    );
    expect(response.error?.code).toBe(-32602);
    expect(response.error?.message).toContain('allowLocal');
    expect(checkTarget).not.toHaveBeenCalled();
  });

  it('validates url and profile arguments', async () => {
    const missing = await rpc('tools/call', { name: 'check_url', arguments: {} });
    expect(missing.error?.code).toBe(-32602);

    const badProfile = await rpc('tools/call', {
      name: 'check_url',
      arguments: { url: 'https://example.com', profile: 'enterprise' },
    });
    expect(badProfile.error?.code).toBe(-32602);

    const blank = await rpc('tools/call', { name: 'check_url', arguments: { url: '   ' } });
    expect(blank.error?.code).toBe(-32602);

    const tooLong = await rpc('tools/call', {
      name: 'check_url',
      arguments: { url: `https://example.com/${'a'.repeat(2050)}` },
    });
    expect(tooLong.error?.code).toBe(-32602);

    const tooLongLabel = await rpc('tools/call', {
      name: 'diff_reports',
      arguments: { before: makeReport(), after: makeReport(), label: 'x'.repeat(201) },
    });
    expect(tooLongLabel.error?.code).toBe(-32602);

    const tooManyPaths = await rpc('tools/call', {
      name: 'check_robots_ai',
      arguments: { content: 'User-agent: *\nAllow: /\n', paths: Array(51).fill('/') },
    });
    expect(tooManyPaths.error?.code).toBe(-32602);

    const tooLongPath = await rpc('tools/call', {
      name: 'check_robots_ai',
      arguments: { content: 'User-agent: *\nAllow: /\n', paths: [`/${'a'.repeat(1024)}`] },
    });
    expect(tooLongPath.error?.code).toBe(-32602);
  });

  it('turns a thrown checkTarget error into a compact isError result', async () => {
    const checkTarget = vi.fn(async () => {
      throw new Error('connection reset by peer');
    });
    const response = await rpc(
      'tools/call',
      { name: 'check_url', arguments: { url: 'https://example.com' } },
      { checkTarget: checkTarget as unknown as ToolDeps['checkTarget'] },
    );
    expect(response.error).toBeUndefined();
    const result = toolResultOf(response);
    expect(result.isError).toBe(true);
    const payload = toolPayload(response);
    expect(payload['code']).toBe('CHECK_FAILED');
    expect(String(payload['error'])).toContain('connection reset by peer');
  });

  it('bounds responses far below 6500 chars even with huge evidence strings', async () => {
    const huge = makeReport({ 3: 'FAIL', 10: 'WARN', 6: 'UNKNOWN' }, 'X'.repeat(5000));
    const checkTarget = makeFakeCheckTarget(huge);
    const response = await rpc(
      'tools/call',
      { name: 'check_url', arguments: { url: 'https://example.com' } },
      { checkTarget: checkTarget as unknown as ToolDeps['checkTarget'] },
    );
    expect(JSON.stringify(response).length).toBeLessThan(6500);
    const payload = toolPayload(response);
    expect(Array.isArray(payload['checks'])).toBe(true);
    expect((payload['checks'] as unknown[]).length).toBe(20);
  });

  it('screenTargetUrl accepts ordinary public URLs', () => {
    expect(screenTargetUrl('https://example.com')).toEqual({
      ok: true,
      url: 'https://example.com',
    });
    expect(screenTargetUrl('example.com')).toEqual({ ok: true, url: 'example.com' });
    expect(screenTargetUrl('http://93.184.216.34/')).toEqual({
      ok: true,
      url: 'http://93.184.216.34/',
    });
  });
});

describe('MCP check_robots_ai', () => {
  const ROBOTS = [
    'User-agent: *',
    'Allow: /',
    'Disallow: /admin',
    'User-agent: GPTBot',
    'Disallow: /',
    'Sitemap: https://example.com/sitemap.xml',
    'BadLineWithoutColon',
    '',
  ].join('\n');

  it('returns the 10-bot matrix with per-path decisions, warnings and sitemaps', async () => {
    const response = await rpc('tools/call', {
      name: 'check_robots_ai',
      arguments: { content: ROBOTS, paths: ['/', '/admin'] },
    });
    const payload = toolPayload(response);
    expect(payload['ok']).toBe(true);
    expect(payload['paths']).toEqual(['/', '/admin']);
    const bots = payload['bots'] as {
      bot: string;
      group: string;
      allowHome: boolean | null;
      allowPaths?: Record<string, boolean | null>;
    }[];
    expect(bots).toHaveLength(10);
    const gptbot = bots.find((bot) => bot.bot === 'GPTBot');
    expect(gptbot?.group).toBe('ai_training');
    expect(gptbot?.allowHome).toBe(false);
    expect(gptbot?.allowPaths).toEqual({ '/': false, '/admin': false });
    const googlebot = bots.find((bot) => bot.bot === 'Googlebot');
    expect(googlebot?.group).toBe('search_ad');
    expect(googlebot?.allowHome).toBe(true);
    expect(googlebot?.allowPaths).toEqual({ '/': true, '/admin': false });
    expect(Array.isArray(payload['warnings'])).toBe(true);
    expect((payload['warnings'] as string[]).length).toBeGreaterThan(0);
    expect(payload['sitemaps']).toEqual(['https://example.com/sitemap.xml']);
  });

  it('returns a compact tool error when robots.txt is rejected', async () => {
    const response = await rpc('tools/call', {
      name: 'check_robots_ai',
      arguments: { content: 'a'.repeat(600_000) },
    });
    const result = toolResultOf(response);
    expect(result.isError).toBe(true);
    const payload = toolPayload(response);
    expect(payload['ok']).toBe(false);
    expect(typeof payload['reason']).toBe('string');
  });

  it('validates arguments', async () => {
    const missing = await rpc('tools/call', { name: 'check_robots_ai', arguments: {} });
    expect(missing.error?.code).toBe(-32602);
    const badPaths = await rpc('tools/call', {
      name: 'check_robots_ai',
      arguments: { content: ROBOTS, paths: [123] },
    });
    expect(badPaths.error?.code).toBe(-32602);
  });
});

describe('MCP check_ads_txt', () => {
  it('returns counts and capped issues', async () => {
    const content = [
      'google.com, pub-4829173056182947, DIRECT, f08c47fec0942fa0',
      'seller.example, ACC-12345, RESELLER',
      'google.com, pub-123, DIRECT',
      '',
    ].join('\n');
    const response = await rpc('tools/call', {
      name: 'check_ads_txt',
      arguments: { content },
    });
    const payload = toolPayload(response);
    expect(payload['ok']).toBe(true);
    expect(payload['counts']).toEqual({ direct: 1, reseller: 1, directives: 0, problems: 1 });
    expect(payload['issuesShown']).toBe(1);
    expect(payload['issuesTruncated']).toBe(false);
    const issues = payload['issues'] as { line: number; message: string }[];
    expect(issues).toHaveLength(1);
    expect(issues[0]?.line).toBe(3);
    expect(typeof issues[0]?.message).toBe('string');
  });

  it('caps issues at 30 and keeps the full response compact', async () => {
    const lines: string[] = [];
    for (let index = 0; index < 60; index += 1) {
      lines.push('bad line that is not a valid ads.txt record');
    }
    const response = await rpc('tools/call', {
      name: 'check_ads_txt',
      arguments: { content: lines.join('\n') },
    });
    const payload = toolPayload(response);
    expect(payload['ok']).toBe(true);
    const issues = payload['issues'] as unknown[];
    expect(issues.length).toBeLessThanOrEqual(30);
    expect(issues.length).toBeGreaterThan(0);
    expect(payload['issuesTruncated']).toBe(true);
    expect(JSON.stringify(response).length).toBeLessThan(6500);
  });

  it('returns a compact tool error for rejected input', async () => {
    const response = await rpc('tools/call', {
      name: 'check_ads_txt',
      arguments: { content: 'x'.repeat(200_000) },
    });
    const result = toolResultOf(response);
    expect(result.isError).toBe(true);
    const payload = toolPayload(response);
    expect(payload['ok']).toBe(false);
    expect(typeof payload['reason']).toBe('string');
  });
});

describe('MCP get_fix_playbook', () => {
  it('returns the playbook for valid ids 1..20', async () => {
    for (const checkId of [1, 5, 20]) {
      const response = await rpc('tools/call', {
        name: 'get_fix_playbook',
        arguments: { checkId },
      });
      const result = toolResultOf(response);
      expect(result.isError).toBeUndefined();
      const payload = toolPayload(response) as unknown as FixPlaybook;
      expect(payload.checkId).toBe(checkId);
      expect(typeof payload.key).toBe('string');
      expect(payload.why.length).toBeGreaterThan(20);
      expect(payload.steps).toHaveLength(3);
      expect(payload.steps.map((step) => step.platform).sort()).toEqual([
        'cloudflare',
        'generic',
        'wordpress',
      ]);
      expect(typeof payload.rollback).toBe('string');
      expect(typeof payload.expectedSignal).toBe('string');
      expect([3, 7, 14]).toContain(payload.verificationDays);
    }
  });

  it('rejects non-integer and out-of-range check ids with -32602', async () => {
    for (const checkId of [0, 21, -1, 1.5, '5', null]) {
      const response = await rpc('tools/call', {
        name: 'get_fix_playbook',
        arguments: { checkId },
      });
      expect(response.error?.code).toBe(-32602);
    }
  });
});

describe('MCP diff_reports', () => {
  it('compares two valid reports and returns only changed classifications', async () => {
    const before = makeReport({ 3: 'FAIL', 5: 'PASS' });
    const after = makeReport({ 3: 'PASS', 5: 'FAIL' });
    const response = await rpc('tools/call', {
      name: 'diff_reports',
      arguments: { before, after, label: 'release-42' },
    });
    const result = toolResultOf(response);
    expect(result.isError).toBeUndefined();
    const payload = toolPayload(response) as {
      label: string;
      comparable: boolean;
      reason: string;
      summary: { regressions: number; improvements: number; unchanged: number };
      changes: { id: number; classification: string; from: string; to: string }[];
    };
    expect(payload.label).toBe('release-42');
    expect(payload.comparable).toBe(true);
    expect(payload.reason).toBe('COMPARABLE');
    expect(payload.summary.regressions).toBe(1);
    expect(payload.summary.improvements).toBe(1);
    expect(payload.summary.unchanged).toBe(18);
    expect(payload.changes).toHaveLength(2);
    expect(payload.changes.find((change) => change.id === 5)).toMatchObject({
      classification: 'REGRESSION',
      from: 'PASS',
      to: 'FAIL',
    });
    expect(payload.changes.find((change) => change.id === 3)).toMatchObject({
      classification: 'IMPROVEMENT',
      from: 'FAIL',
      to: 'PASS',
    });
  });

  it('classifies coverage loss explicitly', async () => {
    const response = await rpc('tools/call', {
      name: 'diff_reports',
      arguments: { before: makeReport({ 5: 'PASS' }), after: makeReport({ 5: 'UNKNOWN' }) },
    });
    const payload = toolPayload(response) as {
      changes: { id: number; classification: string }[];
      summary: { coverageLost: number };
    };
    expect(payload.summary.coverageLost).toBe(1);
    expect(payload.changes.find((change) => change.id === 5)?.classification).toBe('COVERAGE_LOST');
  });

  it('returns isError: true with compact INVALID_REPORT payload for malformed reports', async () => {
    const response = await rpc('tools/call', {
      name: 'diff_reports',
      arguments: { before: {}, after: {} },
    });
    const result = toolResultOf(response);
    expect(result.isError).toBe(true);
    const payload = toolPayload(response);
    expect(payload).toEqual({ ok: false, comparable: false, reason: 'INVALID_REPORT' });

    const missingParams = await rpc('tools/call', { name: 'diff_reports', arguments: {} });
    expect(toolResultOf(missingParams).isError).toBe(true);
    expect(toolPayload(missingParams)['code']).toBe('INVALID_INPUT');
  });

  it('keeps isError unset for structurally valid but non-comparable reports (DOMAIN_MISMATCH)', async () => {
    const before = makeReport();
    const after: CheckReport = {
      ...makeReport(),
      target: 'https://other.example',
      domain: 'other.example',
    };
    const response = await rpc('tools/call', {
      name: 'diff_reports',
      arguments: { before, after },
    });
    const result = toolResultOf(response);
    expect(result.isError).toBeUndefined();
    const payload = toolPayload(response);
    expect(payload['comparable']).toBe(false);
    expect(payload['reason']).toBe('DOMAIN_MISMATCH');
  });

  it('rejects IPv4-compatible IPv6 loopback at Layer 1 screenTargetUrl', async () => {
    const response = await rpc('tools/call', {
      name: 'check_url',
      arguments: { url: 'http://[::127.0.0.1]/' },
    });
    const result = toolResultOf(response);
    expect(result.isError).toBe(true);
    expect(toolPayload(response)['code']).toBe('SSRF_BLOCKED');
  });

  it('validates arguments', async () => {
    const missing = await rpc('tools/call', { name: 'diff_reports', arguments: { before: {} } });
    expect(toolResultOf(missing).isError).toBe(true);
    expect(toolPayload(missing)['code']).toBe('INVALID_INPUT');
    const badType = await rpc('tools/call', {
      name: 'diff_reports',
      arguments: { before: 'not-an-object', after: {} },
    });
    expect(badType.error?.code).toBe(-32602);
    const extra = await rpc('tools/call', {
      name: 'diff_reports',
      arguments: { before: {}, after: {}, allowLocal: true },
    });
    expect(extra.error?.code).toBe(-32602);
  });
});

describe('MCP session snapshot ring buffer, diff_urls, and robots explain', () => {
  it('supports check_url -> diff_reports snapshotId round-trip and isolates sessions', async () => {
    const before = makeReport({ 5: 'PASS' });
    const after = makeReport({ 5: 'FAIL' });
    let calls = 0;
    const checkTarget = vi.fn(async () => {
      calls += 1;
      return calls === 1 ? before : after;
    });
    const sessionA = createServerSession({
      checkTarget: checkTarget as unknown as ToolDeps['checkTarget'],
    });
    const sessionB = createServerSession({
      checkTarget: checkTarget as unknown as ToolDeps['checkTarget'],
    });

    const firstRes = await sessionA.handleRequest({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'check_url', arguments: { url: 'https://example.com' } },
    });
    const secondRes = await sessionA.handleRequest({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'check_url', arguments: { url: 'https://example.com' } },
    });
    expect(firstRes).not.toBeNull();
    expect(secondRes).not.toBeNull();
    const snap1 = toolPayload(firstRes as JsonRpcResponse)['snapshotId'];
    const snap2 = toolPayload(secondRes as JsonRpcResponse)['snapshotId'];
    expect(snap1).toBe('snap_01');
    expect(snap2).toBe('snap_02');

    // Session A diffs snap_01 -> snap_02 cleanly
    const diffRes = await sessionA.handleRequest({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'diff_reports',
        arguments: { beforeSnapshotId: snap1, afterSnapshotId: snap2, label: 'agent-run' },
      },
    });
    const diffPayload = toolPayload(diffRes as JsonRpcResponse) as {
      comparable: boolean;
      label: string;
      summary: { regressions: number };
    };
    expect(diffPayload.comparable).toBe(true);
    expect(diffPayload.label).toBe('agent-run');
    expect(diffPayload.summary.regressions).toBe(1);

    // Session B does NOT see Session A's snapshots -> SNAPSHOT_NOT_FOUND
    const isolatedRes = await sessionB.handleRequest({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: {
        name: 'diff_reports',
        arguments: { beforeSnapshotId: 'snap_01', after: after },
      },
    });
    expect(toolResultOf(isolatedRes as JsonRpcResponse).isError).toBe(true);
    expect(toolPayload(isolatedRes as JsonRpcResponse)['code']).toBe('SNAPSHOT_NOT_FOUND');
  });

  it('evicts the oldest snapshot once MAX_SESSION_SNAPSHOTS (16) is exceeded', async () => {
    const store = createSnapshotStore();
    expect(MAX_SESSION_SNAPSHOTS).toBe(16);
    for (let i = 1; i <= 17; i += 1) {
      const id = store.save(makeReport());
      expect(id).toBe(`snap_${String(i).padStart(2, '0')}`);
    }
    expect(store.size()).toBe(16);
    expect(store.has('snap_01')).toBe(false);
    expect(store.has('snap_02')).toBe(true);
    expect(store.has('snap_17')).toBe(true);

    const evicted = await rpc(
      'tools/call',
      {
        name: 'diff_reports',
        arguments: { beforeSnapshotId: 'snap_01', afterSnapshotId: 'snap_17' },
      },
      { snapshots: store },
    );
    expect(toolResultOf(evicted).isError).toBe(true);
    expect(toolPayload(evicted)['code']).toBe('SNAPSHOT_NOT_FOUND');

    const retained = await rpc(
      'tools/call',
      {
        name: 'diff_reports',
        arguments: { beforeSnapshotId: 'snap_02', afterSnapshotId: 'snap_17' },
      },
      { snapshots: store },
    );
    expect(toolResultOf(retained).isError).toBeUndefined();
    expect(toolPayload(retained)['comparable']).toBe(true);
  });

  it('diff_urls audits sequentially with allowLocal:false, caches snapshots, enforces SSRF/local-path locks, and stays under budget', async () => {
    const order: string[] = [];
    const prod = makeReport({ 5: 'PASS' }, 'E'.repeat(1500));
    const staging: CheckReport = {
      ...makeReport({ 5: 'FAIL', 6: 'UNKNOWN' }, 'F'.repeat(1500)),
      target: 'https://staging.example.com',
      domain: 'staging.example.com',
    };
    const checkTarget = vi.fn(async (url: string, opts?: FakeCheckOptions) => {
      expect(opts?.allowLocal).toBe(false);
      order.push(url);
      return url.includes('staging') ? staging : prod;
    });
    const session = createServerSession({
      checkTarget: checkTarget as unknown as ToolDeps['checkTarget'],
    });

    const res = await session.handleRequest({
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: {
        name: 'diff_urls',
        arguments: {
          beforeUrl: 'https://example.com',
          afterUrl: 'https://staging.example.com',
          profile: 'saas',
          allowTargetMapping: true,
          label: 'prod-vs-staging',
        },
      },
    });
    expect(res).not.toBeNull();
    expect(JSON.stringify(res).length).toBeLessThan(6400);
    expect(order).toEqual(['https://example.com', 'https://staging.example.com']);
    const payload = toolPayload(res as JsonRpcResponse) as {
      comparable: boolean;
      beforeSnapshotId: string;
      afterSnapshotId: string;
      summary: { regressions: number; coverageLost: number };
    };
    expect(payload.comparable).toBe(true);
    expect(payload.beforeSnapshotId).toBe('snap_01');
    expect(payload.afterSnapshotId).toBe('snap_02');
    expect(payload.summary.regressions).toBe(1);
    expect(payload.summary.coverageLost).toBe(1);
    expect(session.snapshots.has('snap_01')).toBe(true);
    expect(session.snapshots.has('snap_02')).toBe(true);

    // Rejects allowLocal and allow_local with JSON-RPC -32602
    for (const forbiddenKey of ['allowLocal', 'allow_local'] as const) {
      const rejected = await rpc('tools/call', {
        name: 'diff_urls',
        arguments: {
          beforeUrl: 'https://example.com',
          afterUrl: 'https://staging.example.com',
          [forbiddenKey]: true,
        },
      });
      expect(rejected.error?.code).toBe(-32602);
      expect(rejected.error?.message).toContain('allowLocal');
    }

    // Rejects loopback, private IPs, and local directory paths without calling checkTarget
    const neverCalled = makeFakeCheckTarget(makeReport());
    for (const badTarget of [
      'http://127.0.0.1:3000',
      'http://169.254.169.254/latest/meta-data/',
      './dist',
      '../dist',
      '/tmp/dist',
      'C:\\dist',
    ]) {
      const blocked = await rpc(
        'tools/call',
        {
          name: 'diff_urls',
          arguments: { beforeUrl: 'https://example.com', afterUrl: badTarget },
        },
        { checkTarget: neverCalled as unknown as ToolDeps['checkTarget'] },
      );
      expect(toolResultOf(blocked).isError, badTarget).toBe(true);
      expect(toolPayload(blocked)['code'], badTarget).toBe('SSRF_BLOCKED');
    }
    expect(neverCalled).not.toHaveBeenCalled();
  });

  it('check_robots_ai supports explain:true with compact traces under the response budget', async () => {
    const stubAnalyze = vi.fn(() => ({
      ok: true as const,
      warnings: ['Line 4: GPTBot overrides wildcard group'],
      sitemaps: ['https://example.com/sitemap.xml'],
      bots: BOT_MATRIX.map(({ bot, group }) => ({
        bot,
        group,
        allowedHome: bot !== 'GPTBot',
      })),
      groups: [],
      traces: [
        {
          bot: 'GPTBot',
          path: '/',
          allowed: false,
          matchedGroup: 'gptbot',
          matchedGroupLine: 4,
          winningRule: { directive: 'Disallow' as const, pattern: '/', line: 5 },
          reason: 'matched_rule' as const,
        },
        {
          bot: 'AdsBot-Google',
          path: '/',
          allowed: true,
          matchedGroup: null,
          matchedGroupLine: null,
          winningRule: null,
          reason: 'special_bot_ignores_wildcard' as const,
        },
      ],
    }));

    const res = await rpc(
      'tools/call',
      {
        name: 'check_robots_ai',
        arguments: { content: 'User-agent: *\nAllow: /\n', explain: true },
      },
      { analyzeRobotsTxt: stubAnalyze as unknown as ToolDeps['analyzeRobotsTxt'] },
    );
    expect(JSON.stringify(res).length).toBeLessThan(6400);
    const payload = toolPayload(res) as {
      ok: boolean;
      traces: {
        bot: string;
        winningRule: { directive: string; pattern: string; line: number } | null;
        reason: string;
      }[];
      warnings: string[];
    };
    expect(payload.ok).toBe(true);
    expect(payload.traces).toHaveLength(2);
    expect(payload.traces[0]?.winningRule).toEqual({
      directive: 'Disallow',
      pattern: '/',
      line: 5,
    });
    expect(payload.traces[1]?.reason).toBe('special_bot_ignores_wildcard');
    expect(payload.warnings).toEqual(['Line 4: GPTBot overrides wildcard group']);

    const badExplain = await rpc('tools/call', {
      name: 'check_robots_ai',
      arguments: { content: 'User-agent: *\nAllow: /\n', explain: 'yes' },
    });
    expect(badExplain.error?.code).toBe(-32602);
  });
});

describe('MCP stdio transport', () => {
  it('writes newline-delimited JSON responses only and ignores notifications', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const errorOutput = new PassThrough();
    let stdoutText = '';
    let stderrText = '';
    output.on('data', (chunk: Buffer) => {
      stdoutText += chunk.toString('utf8');
    });
    errorOutput.on('data', (chunk: Buffer) => {
      stderrText += chunk.toString('utf8');
    });

    const serverPromise = serveStdio({ input, output, errorOutput });
    input.write(
      '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26"}}\n',
    );
    input.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
    input.write('{"jsonrpc":"2.0","id":2,"method":"ping"}\n');
    input.write('{"jsonrpc":"2.0","id":3,"method":"tools/list"}\n');
    input.end();
    await serverPromise;

    expect(stderrText).toBe('');
    const lines = stdoutText.trim().split('\n');
    expect(lines).toHaveLength(3);
    for (const line of lines) {
      const parsed = JSON.parse(line) as JsonRpcResponse;
      expect(parsed.jsonrpc).toBe('2.0');
      expect(line.length).toBeLessThan(6500);
    }
    const ids = lines.map((line) => (JSON.parse(line) as JsonRpcResponse).id);
    expect(ids).toEqual([1, 2, 3]);
  });

  it('rejects oversized stdio lines with -32600 without accumulating unbounded memory and continues serving', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const errorOutput = new PassThrough();
    let stdoutText = '';
    output.on('data', (chunk: Buffer) => {
      stdoutText += chunk.toString('utf8');
    });

    const serverPromise = serveStdio({ input, output, errorOutput });
    input.write(`${'a'.repeat(4 * 1024 * 1024 + 128)}\n`);
    input.write('{"jsonrpc":"2.0","id":9,"method":"ping"}\n');
    input.end();
    await serverPromise;

    const lines = stdoutText.trim().split('\n');
    expect(lines).toHaveLength(2);
    const errRes = JSON.parse(lines[0] ?? '{}') as JsonRpcResponse;
    expect(errRes.id).toBeNull();
    expect(errRes.error?.code).toBe(-32600);
    expect(errRes.error?.message).toContain('4194304');
    const pingRes = JSON.parse(lines[1] ?? '{}') as JsonRpcResponse;
    expect(pingRes.id).toBe(9);
    expect(pingRes.result).toEqual({});
  });
});

describe('MCP callTool direct', () => {
  it('returns -32602 outcome for unknown tool names', async () => {
    const outcome = await callTool('unknown_tool', {});
    expect(outcome.kind).toBe('error');
    if (outcome.kind === 'error') {
      expect(outcome.code).toBe(-32602);
    }
  });
});

describe('MCP build LF and shebang guard', () => {
  it('normalizes build outputs to LF and enforces valid node shebang', async () => {
    const pkgDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    const buildMjsPath = path.join(pkgDir, 'build.mjs');
    const helpers = (await import(pathToFileURL(buildMjsPath).href)) as {
      normalizeLf: (text: string) => string;
      assertBinShebang: (filePath: string, content?: string) => void;
    };
    expect(helpers.normalizeLf('#!/usr/bin/env node\r\nconsole.log(1);\r\nline2\r')).toBe(
      '#!/usr/bin/env node\nconsole.log(1);\nline2\n',
    );
    expect(() =>
      helpers.assertBinShebang('bin.js', '#!/usr/bin/env node\nconsole.log(1);\n'),
    ).not.toThrow();
    expect(() =>
      helpers.assertBinShebang('bin.js', '#!/usr/bin/env node\r\nconsole.log(1);\n'),
    ).toThrow();
    expect(() => helpers.assertBinShebang('bin.js', 'console.log(1);\n')).toThrow();
    expect(() =>
      helpers.assertBinShebang('bin.js', '#!/usr/bin/env node\nconsole.log(1);\r\n'),
    ).toThrow();

    // Verify built artifacts when dist/ already exists (CI runs test before build).
    const binJs = path.join(pkgDir, 'dist', 'bin.js');
    if (existsSync(binJs)) {
      const binText = readFileSync(binJs, 'utf8');
      expect(binText.startsWith('#!/usr/bin/env node\n')).toBe(true);
      expect(binText.includes('\r')).toBe(false);
    }
    const indexJs = path.join(pkgDir, 'dist', 'index.js');
    if (existsSync(indexJs)) {
      expect(readFileSync(indexJs, 'utf8').includes('\r')).toBe(false);
    }
  });
});

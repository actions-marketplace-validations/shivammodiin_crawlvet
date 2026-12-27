import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { BotMatrixEntry, CheckReport, CheckResult } from '@crawlvet/checker';
import { CHECK_REGISTRY, type CheckStatus } from '@crawlvet/core';
import { compareReports } from '@crawlvet/diff';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type CliDeps, type CliIo, runCli } from './cli.ts';
import { colorEnabled } from './color.ts';
import { renderMarkdownReport } from './renderers/markdown.ts';
import { renderPrettyReport } from './renderers/pretty.ts';
import {
  CLI_VERSION,
  checkUrl,
  evaluatePolicy,
  getAllPlaybooks,
  getPlaybook,
  renderCheckHtmlReport,
  renderDiffHtmlReport,
  resolveEffectivePolicy,
  compareReports as sdkCompareReports,
  validateConfig,
} from './sdk.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BIN_TS = path.join(HERE, 'bin.ts');

const BOTS: BotMatrixEntry[] = [
  { bot: 'Googlebot', group: 'search_ad', allowedHome: true },
  { bot: 'AdsBot-Google', group: 'search_ad', allowedHome: true },
  { bot: 'Mediapartners-Google', group: 'search_ad', allowedHome: true },
  { bot: 'OAI-SearchBot', group: 'ai_search', allowedHome: true },
  { bot: 'ChatGPT-User', group: 'ai_search', allowedHome: false },
  { bot: 'PerplexityBot', group: 'ai_search', allowedHome: true },
  { bot: 'Google-Extended', group: 'ai_training', allowedHome: false },
  { bot: 'GPTBot', group: 'ai_training', allowedHome: false },
  { bot: 'ClaudeBot', group: 'ai_training', allowedHome: false },
  { bot: 'CCBot', group: 'ai_training', allowedHome: true },
];

function resultsWith(statuses: Partial<Record<number, CheckStatus>>): CheckResult[] {
  return CHECK_REGISTRY.map((definition) => {
    const status: CheckStatus = statuses[definition.id] ?? 'PASS';
    const result: CheckResult = {
      id: definition.id,
      key: definition.key,
      title: definition.title,
      status,
      evidence: [`Observed ${definition.key} -> ${status}`],
    };
    if (status === 'UNKNOWN') {
      return { ...result, unknownReason: 'waf' };
    }
    return result;
  });
}

function makeReport(
  statuses: Partial<Record<number, CheckStatus>> = {},
  overrides: Partial<CheckReport> = {},
): CheckReport {
  const results = resultsWith(statuses);
  const pass = results.filter((r) => r.status === 'PASS').length;
  const warn = results.filter((r) => r.status === 'WARN').length;
  const fail = results.filter((r) => r.status === 'FAIL').length;
  const unknown = results.filter((r) => r.status === 'UNKNOWN').length;
  const notApplicable = results.filter((r) => r.status === 'NOT_APPLICABLE').length;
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
    requestsUsed: 4,
    maxRequests: 10,
    coverage: unknown > 0 ? 'partial' : 'complete',
    timing: { dnsMs: 12, tcpMs: 25, tlsMs: 40, serverTtfbMs: 100, totalTtfbMs: 400 },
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
    pages: [
      {
        requested: 'https://example.com/',
        finalUrl: 'https://example.com/',
        status: 200,
        fetched: true,
        hasNoindex: false,
      },
      {
        requested: 'https://example.com/pricing',
        finalUrl: 'https://example.com/pricing',
        status: 200,
        fetched: true,
        hasNoindex: false,
      },
    ],
    robots: { fetched: true, status: 200, state: 'parsed', bots: BOTS },
    adsTxt: { fetched: true, present: false, status: 404, recordCount: 0, issueCount: 0 },
    llmsTxt: {
      checked: true,
      status: 'valid_markdown',
      httpStatus: 200,
      title: 'Example Docs',
      linkCount: 12,
    },
    canonicalization: {
      inputHost: 'example.com',
      canonicalHost: 'example.com',
      http: 'https://example.com/',
      alternate: 'https://www.example.com/',
    },
    ...overrides,
  };
}

interface Capture {
  io: Partial<CliIo>;
  stdout: () => string;
  stderr: () => string;
}

function captureIo(overrides: Partial<CliIo> = {}): Capture {
  const out: string[] = [];
  const err: string[] = [];
  const io: Partial<CliIo> = {
    stdout: (text) => {
      out.push(text);
    },
    stderr: (text) => {
      err.push(text);
    },
    env: {},
    isTty: false,
    readStdin: async () => '',
    ...overrides,
  };
  return {
    io,
    stdout: () => out.join(''),
    stderr: () => err.join(''),
  };
}

interface SubprocessResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

function runSubprocess(
  args: readonly string[],
  options: { cwd?: string; env?: Record<string, string | undefined>; stdin?: string } = {},
): Promise<SubprocessResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [BIN_TS, ...args], {
      cwd: options.cwd,
      env: { ...process.env, ...options.env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const outChunks: Buffer[] = [];
    const errChunks: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => outChunks.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => errChunks.push(chunk));
    child.on('error', reject);
    child.on('close', (code) => {
      resolve({
        code,
        stdout: Buffer.concat(outChunks).toString('utf8'),
        stderr: Buffer.concat(errChunks).toString('utf8'),
      });
    });
    if (options.stdin !== undefined) {
      child.stdin.write(options.stdin, 'utf8');
    }
    child.stdin.end();
  });
}

function assertPortableHtml(html: string): void {
  expect(html.startsWith('<!doctype html>')).toBe(true);
  expect(Buffer.byteLength(html, 'utf8')).toBeLessThan(150 * 1024);
  expect(html).not.toContain('\u001b[');
  expect(html.toLowerCase()).not.toContain('<script');
  expect(html).toContain('Content-Security-Policy');
  // No external resource URLs loaded by src/href/link/@import.
  expect(html).not.toMatch(/\bsrc\s*=\s*["']https?:/i);
  expect(html).not.toMatch(/<link[^>]+href\s*=\s*["']https?:/i);
  expect(html).not.toMatch(/@import\s+/i);
}

const tempDirs: string[] = [];
const servers: ReturnType<typeof createServer>[] = [];

async function makeTempDir(prefix = 'crawlvet-f2a-'): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function startFixtureServer(handler: RequestListener): Promise<string> {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  return `http://127.0.0.1:${addr.port}`;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.close(() => resolve());
        }),
    ),
  );
});

describe('colorEnabled strict precedence', () => {
  it('enforces noColor/outputToFile > NO_COLOR > TERM=dumb > FORCE_COLOR > TTY', () => {
    expect(
      colorEnabled({ noColor: true, isTty: true, env: { FORCE_COLOR: '1' }, outputToFile: false }),
    ).toBe(false);
    expect(
      colorEnabled({ noColor: false, isTty: true, env: { FORCE_COLOR: '1' }, outputToFile: true }),
    ).toBe(false);
    expect(
      colorEnabled({
        noColor: false,
        isTty: true,
        env: { NO_COLOR: '1', FORCE_COLOR: '1' },
        outputToFile: false,
      }),
    ).toBe(false);
    expect(
      colorEnabled({
        noColor: false,
        isTty: true,
        env: { NO_COLOR: '', FORCE_COLOR: '1' },
        outputToFile: false,
      }),
    ).toBe(true);
    expect(
      colorEnabled({
        noColor: false,
        isTty: true,
        env: { TERM: 'dumb', FORCE_COLOR: '1' },
        outputToFile: false,
      }),
    ).toBe(false);
    expect(
      colorEnabled({
        noColor: false,
        isTty: false,
        env: { FORCE_COLOR: '1' },
        outputToFile: false,
      }),
    ).toBe(true);
    expect(
      colorEnabled({
        noColor: false,
        isTty: false,
        env: { FORCE_COLOR: '0' },
        outputToFile: false,
      }),
    ).toBe(false);
    expect(colorEnabled({ noColor: false, isTty: true, env: {}, outputToFile: false })).toBe(true);
    expect(colorEnabled({ noColor: false, isTty: false, env: {}, outputToFile: false })).toBe(
      false,
    );
  });
});

describe('--format html on check, diff, and render', () => {
  it('emits self-contained portable HTML for check, diff (with before/after evidence), and render', async () => {
    const dir = await makeTempDir();
    const beforeReport = makeReport({ 3: 'PASS', 6: 'PASS' });
    const afterReport = makeReport(
      { 3: 'FAIL', 6: 'UNKNOWN' },
      {
        checkedAt: '2026-01-02T00:00:00.000Z',
        timing: { dnsMs: 10, tcpMs: 20, tlsMs: 35, serverTtfbMs: 150, totalTtfbMs: 420 },
      },
    );
    const deps = {
      checkTarget: vi.fn(async () => afterReport) as unknown as CliDeps['checkTarget'],
    };

    const checkHtml = captureIo({ isTty: true, env: { FORCE_COLOR: '1' } });
    expect(
      await runCli(['check', 'example.com', '--format', 'html'], { io: checkHtml.io, deps }),
    ).toBe(0);
    assertPortableHtml(checkHtml.stdout());
    expect(checkHtml.stdout()).toContain('Fix &amp; verification playbook');
    expect(checkHtml.stdout()).toContain('Post-TLS TTFB');
    expect(checkHtml.stdout()).toContain('/llms.txt');

    const beforeFile = path.join(dir, 'before.json');
    const afterFile = path.join(dir, 'after.json');
    await writeFile(beforeFile, JSON.stringify(beforeReport), 'utf8');
    await writeFile(afterFile, JSON.stringify(afterReport), 'utf8');

    const diffHtml = captureIo({ isTty: true, env: { FORCE_COLOR: '1' } });
    expect(
      await runCli(['diff', beforeFile, afterFile, '--format', 'html'], { io: diffHtml.io }),
    ).toBe(0);
    assertPortableHtml(diffHtml.stdout());
    expect(diffHtml.stdout()).toContain('<h4>Before</h4>');
    expect(diffHtml.stdout()).toContain('<h4>After</h4>');
    expect(diffHtml.stdout()).toContain('Observed robots-access -&gt; PASS');
    expect(diffHtml.stdout()).toContain('Observed robots-access -&gt; FAIL');
    expect(diffHtml.stdout()).toContain('Coverage Lost &amp; Unavailable Evidence');
    expect(diffHtml.stdout()).toContain('/llms.txt');
    expect(diffHtml.stdout()).toContain('Post-TLS TTFB');

    const renderCheck = captureIo({ isTty: true, env: { FORCE_COLOR: '1' } });
    expect(await runCli(['render', afterFile, '--format', 'html'], { io: renderCheck.io })).toBe(0);
    assertPortableHtml(renderCheck.stdout());
    expect(renderCheck.stdout()).toContain('Check Report');

    const diffFile = path.join(dir, 'diff.json');
    await writeFile(diffFile, JSON.stringify(compareReports(beforeReport, afterReport)), 'utf8');
    const renderDiff = captureIo({ isTty: true, env: { FORCE_COLOR: '1' } });
    expect(await runCli(['render', diffFile, '--format', 'html'], { io: renderDiff.io })).toBe(0);
    assertPortableHtml(renderDiff.stdout());
    expect(renderDiff.stdout()).toContain('Before / After Diff');
  });

  it('supports --allow-target-mapping on diff', async () => {
    const dir = await makeTempDir();
    const beforeFile = path.join(dir, 'before.json');
    const afterFile = path.join(dir, 'after.json');
    await writeFile(beforeFile, JSON.stringify(makeReport()), 'utf8');
    await writeFile(
      afterFile,
      JSON.stringify(
        makeReport(
          { 5: 'FAIL' },
          { target: 'https://staging.example.com', domain: 'staging.example.com' },
        ),
      ),
      'utf8',
    );

    const strict = captureIo();
    expect(
      await runCli(['diff', beforeFile, afterFile, '--format', 'json'], { io: strict.io }),
    ).toBe(0);
    expect((JSON.parse(strict.stdout()) as { comparable: boolean }).comparable).toBe(false);

    const mapped = captureIo();
    expect(
      await runCli(
        [
          'diff',
          beforeFile,
          afterFile,
          '--allow-target-mapping',
          '--fail-on',
          'regression',
          '--format',
          'json',
        ],
        { io: mapped.io },
      ),
    ).toBe(3);
    expect((JSON.parse(mapped.stdout()) as { comparable: boolean }).comparable).toBe(true);
  });
});

describe('--config and auto-detected crawlvet.config.json', () => {
  it('applies config criticalPaths, ignores findings while preserving raw output, and respects CLI > config > profile', async () => {
    const dir = await makeTempDir();
    const configPath = path.join(dir, 'custom.config.json');
    await writeFile(
      configPath,
      JSON.stringify({
        version: 1,
        profile: 'publisher',
        criticalPaths: ['/pricing'],
        expect: {
          canonicalHost: 'example.com',
          indexablePaths: ['/pricing'],
          robots: { Googlebot: 'allow', GPTBot: 'disallow' },
          adsTxt: { requiredLines: ['google.com, pub-1234567890123456, DIRECT'] },
        },
        ignore: [{ checkId: 10, reason: 'Planned migration of ad tag script next week.' }],
        policy: { failOn: 'fail' },
      }),
      'utf8',
    );

    const report = makeReport({ 10: 'FAIL' });
    const checkTarget = vi.fn(async () => report) as unknown as CliDeps['checkTarget'];
    const capture = captureIo({ cwd: dir });
    const code = await runCli(
      ['check', 'example.com', '--config', configPath, '--format', 'json'],
      { io: capture.io, deps: { checkTarget } },
    );
    expect(code).toBe(0);
    expect(checkTarget).toHaveBeenCalledWith('example.com', {
      profile: 'publisher',
      criticalPaths: ['/pricing'],
    });
    const parsed = JSON.parse(capture.stdout()) as CheckReport;
    expect(parsed.results.find((r) => r.id === 10)?.status).toBe('FAIL');
    expect(capture.stderr()).toContain('ignored check #10 (FAIL)');
    expect(capture.stderr()).toContain('coverageGap');

    // CLI --profile overrides config profile; CLI --fail-on never suppresses exit 3 even with FAIL.
    const reportFail = makeReport({ 3: 'FAIL' });
    const checkTarget2 = vi.fn(async () => reportFail) as unknown as CliDeps['checkTarget'];
    const overridden = captureIo({ cwd: dir });
    const overriddenCode = await runCli(
      ['check', 'example.com', '--config', configPath, '--profile', 'saas', '--fail-on', 'never'],
      { io: overridden.io, deps: { checkTarget: checkTarget2 } },
    );
    expect(overriddenCode).toBe(0);
    expect(checkTarget2).toHaveBeenCalledWith('example.com', {
      profile: 'saas',
      criticalPaths: ['/pricing'],
    });

    // Without --fail-on never, non-ignored FAIL triggers exit 3 from config policy.failOn='fail'.
    const failRun = captureIo({ cwd: dir });
    expect(
      await runCli(['check', 'example.com', '--config', configPath], {
        io: failRun.io,
        deps: { checkTarget: checkTarget2 },
      }),
    ).toBe(3);
  });

  it('auto-detects ./crawlvet.config.json and fails loudly with exit 2 if broken or forbidden', async () => {
    const dir = await makeTempDir();
    await writeFile(
      path.join(dir, 'crawlvet.config.json'),
      JSON.stringify({ version: 1, policy: { failOn: 'warn' } }),
      'utf8',
    );
    const deps = {
      checkTarget: vi.fn(async () =>
        makeReport({ 10: 'WARN' }),
      ) as unknown as CliDeps['checkTarget'],
    };
    const auto = captureIo({ cwd: dir });
    expect(await runCli(['check', 'example.com'], { io: auto.io, deps })).toBe(3);

    // Invalid JSON in auto-detected config exits 2 and never calls checkTarget.
    const badJsonDir = await makeTempDir();
    await writeFile(path.join(badJsonDir, 'crawlvet.config.json'), '{not-json', 'utf8');
    const neverCalled = vi.fn(async () => makeReport()) as unknown as CliDeps['checkTarget'];
    const badJson = captureIo({ cwd: badJsonDir });
    expect(
      await runCli(['check', 'example.com'], {
        io: badJson.io,
        deps: { checkTarget: neverCalled },
      }),
    ).toBe(2);
    expect(badJson.stderr()).toContain('Invalid JSON');
    expect(neverCalled).not.toHaveBeenCalled();

    // Forbidden key allowLocal: true exits 2.
    const forbiddenPath = path.join(dir, 'forbidden.json');
    await writeFile(forbiddenPath, JSON.stringify({ version: 1, allowLocal: true }), 'utf8');
    const forbidden = captureIo();
    expect(
      await runCli(['check', 'example.com', '--config', forbiddenPath], {
        io: forbidden.io,
        deps: { checkTarget: neverCalled },
      }),
    ).toBe(2);
    expect(forbidden.stderr()).toContain('FORBIDDEN_SECURITY_KEY');

    // Missing explicit --config exits 2.
    const missing = captureIo();
    expect(
      await runCli(['check', 'example.com', '--config', path.join(dir, 'missing.json')], {
        io: missing.io,
        deps: { checkTarget: neverCalled },
      }),
    ).toBe(2);
  });

  it('supports --config on diff (coverageLoss ignore and expected robots disallow)', async () => {
    const dir = await makeTempDir();
    const beforeFile = path.join(dir, 'before.json');
    const afterFile = path.join(dir, 'after.json');
    const configFile = path.join(dir, 'crawlvet.config.json');
    await writeFile(beforeFile, JSON.stringify(makeReport()), 'utf8');
    await writeFile(afterFile, JSON.stringify(makeReport({ 6: 'UNKNOWN' })), 'utf8');
    await writeFile(
      configFile,
      JSON.stringify({ version: 1, policy: { failOn: 'regression', coverageLoss: 'ignore' } }),
      'utf8',
    );
    const capture = captureIo();
    expect(
      await runCli(['diff', beforeFile, afterFile, '--config', configFile], { io: capture.io }),
    ).toBe(0);

    // expect.robots disallow: false -> true violates expectation and exits 3
    const beforeBots = makeReport();
    const afterBotsAllow = makeReport(
      {},
      {
        robots: {
          fetched: true,
          status: 200,
          state: 'parsed',
          bots: BOTS.map((bot) => (bot.bot === 'GPTBot' ? { ...bot, allowedHome: true } : bot)),
        },
      },
    );
    const robotsBeforeFile = path.join(dir, 'robots-before.json');
    const robotsAfterFile = path.join(dir, 'robots-after.json');
    const robotsConfigFile = path.join(dir, 'robots-config.json');
    await writeFile(robotsBeforeFile, JSON.stringify(beforeBots), 'utf8');
    await writeFile(robotsAfterFile, JSON.stringify(afterBotsAllow), 'utf8');
    await writeFile(
      robotsConfigFile,
      JSON.stringify({ version: 1, expect: { robots: { GPTBot: 'disallow' } } }),
      'utf8',
    );
    const violated = captureIo();
    expect(
      await runCli(['diff', robotsBeforeFile, robotsAfterFile, '--config', robotsConfigFile], {
        io: violated.io,
      }),
    ).toBe(3);
    expect(violated.stderr()).toContain('GPTBot');
    // Reverse transition (true -> false) satisfies disallow expectation -> exit 0
    const satisfied = captureIo();
    expect(
      await runCli(['diff', robotsAfterFile, robotsBeforeFile, '--config', robotsConfigFile], {
        io: satisfied.io,
      }),
    ).toBe(0);
  });

  it('enforces config ci profile default failOn=fail overridden by CLI --fail-on never', async () => {
    const deps = {
      checkTarget: vi.fn(async () =>
        makeReport({ 3: 'FAIL' }),
      ) as unknown as CliDeps['checkTarget'],
    };
    const ciFail = captureIo();
    expect(await runCli(['check', 'example.com', '--profile', 'ci'], { io: ciFail.io, deps })).toBe(
      3,
    );

    const ciNever = captureIo();
    expect(
      await runCli(['check', 'example.com', '--profile', 'ci', '--fail-on', 'never'], {
        io: ciNever.io,
        deps,
      }),
    ).toBe(0);
  });
});

describe('stdin (-) and multi-file positional args on robots and ads', () => {
  const ROBOTS_A = 'User-agent: *\nAllow: /\nUser-agent: GPTBot\nDisallow: /\n';
  const ROBOTS_B = 'User-agent: *\nDisallow: /private\n';
  const ADS_A = 'google.com, pub-4829173056182947, DIRECT, f08c47fec0942fa0\n';
  const ADS_B = 'google.com, pub-123, DIRECT\n';

  it('reads robots and ads from stdin and rejects empty stdin with exit 2', async () => {
    const r = captureIo({ readStdin: async () => ROBOTS_A });
    expect(await runCli(['robots', '-', '--format', 'json'], { io: r.io })).toBe(0);
    expect((JSON.parse(r.stdout()) as { ok: boolean }).ok).toBe(true);

    const rEmpty = captureIo({ readStdin: async () => '   \n\t ' });
    expect(await runCli(['robots', '-'], { io: rEmpty.io })).toBe(2);
    expect(rEmpty.stderr()).toContain('cat robots.txt | crawlvet robots -');

    const a = captureIo({ readStdin: async () => ADS_A });
    expect(await runCli(['ads', '-', '--format', 'json'], { io: a.io })).toBe(0);
    expect((JSON.parse(a.stdout()) as { ok: boolean; direct: number }).direct).toBe(1);

    const aEmpty = captureIo({ readStdin: async () => '' });
    expect(await runCli(['ads', '-'], { io: aEmpty.io })).toBe(2);
    expect(aEmpty.stderr()).toContain('cat ads.txt | crawlvet ads -');
  });

  it('supports multi-file args for robots and ads and rejects mixing - with files', async () => {
    const dir = await makeTempDir();
    const ra = path.join(dir, 'a-robots.txt');
    const rb = path.join(dir, 'b-robots.txt');
    const aa = path.join(dir, 'a-ads.txt');
    const ab = path.join(dir, 'b-ads.txt');
    await writeFile(ra, ROBOTS_A, 'utf8');
    await writeFile(rb, ROBOTS_B, 'utf8');
    await writeFile(aa, ADS_A, 'utf8');
    await writeFile(ab, ADS_B, 'utf8');

    const robotsJson = captureIo();
    expect(await runCli(['robots', ra, rb, '--format', 'json'], { io: robotsJson.io })).toBe(0);
    const robotsArr = JSON.parse(robotsJson.stdout()) as {
      source: string;
      analysis: { ok: boolean };
    }[];
    expect(robotsArr).toHaveLength(2);
    expect(robotsArr[0]?.source).toBe(ra);
    expect(robotsArr[1]?.source).toBe(rb);
    expect(robotsArr[0]?.analysis.ok).toBe(true);

    const robotsPretty = captureIo();
    expect(await runCli(['robots', ra, rb], { io: robotsPretty.io })).toBe(0);
    expect(robotsPretty.stdout()).toContain(`=== ${ra} ===`);
    expect(robotsPretty.stdout()).toContain(`=== ${rb} ===`);

    const adsJson = captureIo();
    expect(await runCli(['ads', aa, ab, '--format', 'json'], { io: adsJson.io })).toBe(0);
    const adsArr = JSON.parse(adsJson.stdout()) as {
      source: string;
      analysis: { direct: number };
    }[];
    expect(adsArr).toHaveLength(2);
    expect(adsArr[0]?.source).toBe(aa);
    expect(adsArr[1]?.source).toBe(ab);

    const adsPrettyQuiet = captureIo();
    expect(await runCli(['ads', aa, ab, '--quiet'], { io: adsPrettyQuiet.io })).toBe(0);
    expect(adsPrettyQuiet.stdout()).not.toContain(`=== ${aa} ===`);
    expect(adsPrettyQuiet.stdout()).toContain(`=== ${ab} ===`);

    const mixRobots = captureIo();
    expect(await runCli(['robots', '-', ra], { io: mixRobots.io })).toBe(2);
    expect(mixRobots.stderr()).toContain("Cannot combine stdin ('-')");

    const mixAds = captureIo();
    expect(await runCli(['ads', aa, '-'], { io: mixAds.io })).toBe(2);
    expect(mixAds.stderr()).toContain("Cannot combine stdin ('-')");
  });
});

describe('stream purity, --quiet, and honest summary wording', () => {
  it('emits zero ANSI escape codes in structured formats even with FORCE_COLOR=1 and TTY', async () => {
    const dir = await makeTempDir();
    const beforeFile = path.join(dir, 'before.json');
    const afterFile = path.join(dir, 'after.json');
    const report = makeReport({ 3: 'FAIL', 10: 'WARN', 6: 'UNKNOWN' });
    await writeFile(beforeFile, JSON.stringify(makeReport()), 'utf8');
    await writeFile(afterFile, JSON.stringify(report), 'utf8');
    const deps = { checkTarget: vi.fn(async () => report) as unknown as CliDeps['checkTarget'] };
    const env = { FORCE_COLOR: '1' };

    for (const format of ['json', 'sarif', 'html', 'markdown', 'github'] as const) {
      const cap = captureIo({ isTty: true, env });
      expect(await runCli(['check', 'example.com', '--format', format], { io: cap.io, deps })).toBe(
        0,
      );
      expect(cap.stdout(), `check --format ${format}`).not.toContain('\u001b[');
    }
    for (const format of ['json', 'html', 'markdown', 'github'] as const) {
      const cap = captureIo({ isTty: true, env });
      expect(
        await runCli(['diff', beforeFile, afterFile, '--format', format], { io: cap.io }),
      ).toBe(0);
      expect(cap.stdout(), `diff --format ${format}`).not.toContain('\u001b[');
    }

    // Batch CSV stream purity
    await writeFile(path.join(dir, 'r1.json'), JSON.stringify(report), 'utf8');
    const batchCsv = captureIo({ isTty: true, env });
    expect(
      await runCli(['batch', '--reports', dir, '--format', 'csv', '-q'], { io: batchCsv.io }),
    ).toBe(0);
    expect(batchCsv.stdout()).not.toContain('\u001b[');
    expect(batchCsv.stdout().length).toBeGreaterThan(0);
  });

  it('suppresses passing pretty output with --quiet without corrupting structured formats', async () => {
    const cleanDeps = {
      checkTarget: vi.fn(async () => makeReport()) as unknown as CliDeps['checkTarget'],
    };
    const quietClean = captureIo();
    expect(
      await runCli(['check', 'example.com', '-q'], { io: quietClean.io, deps: cleanDeps }),
    ).toBe(0);
    expect(quietClean.stdout()).toBe('');

    const quietJson = captureIo();
    expect(
      await runCli(['check', 'example.com', '--format', 'json', '--quiet'], {
        io: quietJson.io,
        deps: cleanDeps,
      }),
    ).toBe(0);
    expect((JSON.parse(quietJson.stdout()) as CheckReport).results).toHaveLength(20);

    const warnDeps = {
      checkTarget: vi.fn(async () =>
        makeReport({ 10: 'WARN', 6: 'UNKNOWN' }),
      ) as unknown as CliDeps['checkTarget'],
    };
    const quietWarn = captureIo();
    expect(
      await runCli(['check', 'example.com', '--quiet'], { io: quietWarn.io, deps: warnDeps }),
    ).toBe(0);
    expect(quietWarn.stdout()).toContain('#10 ad-script');
    expect(quietWarn.stdout()).toContain('#6 sample-indexability');
    expect(quietWarn.stdout()).not.toContain('10-Bot robots.txt Matrix');
    expect(quietWarn.stdout()).toContain('Completed with incomplete evidence');
  });

  it('shows honest incomplete-evidence wording whenever UNKNOWN > 0 and uses post-TLS TTFB', () => {
    const unknownOnly = makeReport({ 6: 'UNKNOWN' });
    const normalized = {
      checkSetVersion: 'v3',
      target: 'https://example.com',
      requestedProfile: 'auto',
      effectiveProfile: 'saas',
      results: unknownOnly.results.map((r) => ({
        id: r.id,
        key: r.key,
        title: r.title,
        domain: 'A',
        domainCode: 'A',
        status: r.status,
        evidence: r.evidence.join('; '),
        ...(r.unknownReason !== undefined ? { reason: r.unknownReason } : {}),
      })),
      bots: [],
      timing: { serverTtfbMs: 120, totalTtfbMs: 360 },
      requestsUsed: 4,
      maxRequests: 10,
    };

    const pretty = renderPrettyReport(normalized);
    expect(pretty).toContain('Completed with incomplete evidence');
    expect(pretty).not.toContain('All applicable checks passed');
    expect(pretty).not.toContain('All clear');
    expect(pretty).toContain('post-TLS TTFB 120 ms');

    const md = renderMarkdownReport(normalized);
    expect(md).toContain('Completed with incomplete evidence');
    expect(md).not.toContain('All applicable checks passed');
    expect(md).not.toContain('All clear');
    expect(md).toContain('Post-TLS TTFB: 120 ms');
  });
});

describe('real subprocess CLI verification', () => {
  it('runs --help, --version, diff, stdin, and Unicode/space paths offline with strict exit codes', {
    timeout: 15_000,
  }, async () => {
    const help = await runSubprocess(['--help']);
    expect(help.code).toBe(0);
    expect(help.stdout).toContain('crawlvet robots <file-or-url|-> [...]');
    expect(help.stdout).toContain('crawlvet ads <file|-> [...]');

    const checkHelp = await runSubprocess(['help', 'check']);
    expect(checkHelp.code).toBe(0);
    expect(checkHelp.stdout).toContain('--format pretty|json|markdown|sarif|github|html');
    expect(checkHelp.stdout).toContain('--config <file>');
    expect(checkHelp.stdout).toContain('--quiet | -q');
    expect(checkHelp.stdout).toContain('--fail-on warn|fail|never');

    const version = await runSubprocess(['--version']);
    expect(version.code).toBe(0);
    expect(version.stdout.trim()).toBe(`crawlvet ${CLI_VERSION}`);

    // Real stdin pipe for robots & ads
    const robotsSub = await runSubprocess(['robots', '-', '--format', 'json'], {
      stdin: 'User-agent: *\nAllow: /\n',
    });
    expect(robotsSub.code).toBe(0);
    expect((JSON.parse(robotsSub.stdout) as { ok: boolean }).ok).toBe(true);

    const robotsEmpty = await runSubprocess(['robots', '-'], { stdin: '   \n' });
    expect(robotsEmpty.code).toBe(2);
    expect(robotsEmpty.stderr).toContain('cat robots.txt | crawlvet robots -');

    const adsSub = await runSubprocess(['ads', '-', '--format', 'json'], {
      stdin: 'google.com, pub-4829173056182947, DIRECT, f08c47fec0942fa0\n',
    });
    expect(adsSub.code).toBe(0);
    expect((JSON.parse(adsSub.stdout) as { ok: boolean; direct: number }).direct).toBe(1);

    const adsEmpty = await runSubprocess(['ads', '-'], { stdin: '' });
    expect(adsEmpty.code).toBe(2);
    expect(adsEmpty.stderr).toContain('cat ads.txt | crawlvet ads -');

    // NO_COLOR=1 beats FORCE_COLOR=1 in real subprocess; FORCE_COLOR=1 alone enables ANSI in pretty mode
    const noColorWins = await runSubprocess(['robots', '-'], {
      stdin: 'User-agent: *\nAllow: /\n',
      env: { NO_COLOR: '1', FORCE_COLOR: '1' },
    });
    expect(noColorWins.code).toBe(0);
    expect(noColorWins.stdout).not.toContain('\u001b[');

    const forceColor = await runSubprocess(['robots', '-'], {
      stdin: 'User-agent: *\nAllow: /\n',
      env: { NO_COLOR: '', TERM: 'xterm-256color', FORCE_COLOR: '1' },
    });
    expect(forceColor.code).toBe(0);
    expect(forceColor.stdout).toContain('\u001b[');

    // Paths containing spaces and Unicode characters
    const base = await makeTempDir();
    const unicodeDir = path.join(base, 'CrawlVet Test — café');
    await mkdir(unicodeDir, { recursive: true });
    const beforePath = path.join(unicodeDir, 'before report.json');
    const afterPath = path.join(unicodeDir, 'after report.json');
    const outPath = path.join(unicodeDir, 'portable — report.html');
    await writeFile(beforePath, JSON.stringify(makeReport()), 'utf8');
    await writeFile(afterPath, JSON.stringify(makeReport({ 5: 'FAIL' })), 'utf8');

    const diffSub = await runSubprocess([
      'diff',
      beforePath,
      afterPath,
      '--format',
      'html',
      '--fail-on',
      'regression',
      '--out',
      outPath,
    ]);
    expect(diffSub.code).toBe(3);
    expect(diffSub.stdout).toBe('');
    const html = await readFile(outPath, 'utf8');
    assertPortableHtml(html);
    expect(html).toContain('<h4>Before</h4>');
    expect(html).toContain('<h4>After</h4>');

    // Exit 1 for invalid JSON file in subprocess
    const badFile = path.join(unicodeDir, 'bad file.json');
    await writeFile(badFile, '{broken', 'utf8');
    const errSub = await runSubprocess(['render', badFile]);
    expect(errSub.code).toBe(1);
    expect(errSub.stderr).toContain('Cannot parse JSON');
  });

  it('checks a loopback fixture via subprocess --allow-local and outputs HTML with zero ANSI', async () => {
    const url = await startFixtureServer((req, res) => {
      if (req.url === '/robots.txt') {
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.end('User-agent: *\nAllow: /\n');
        return;
      }
      if (req.url === '/ads.txt') {
        res.writeHead(404, { 'content-type': 'text/plain' });
        res.end('Not Found');
        return;
      }
      if (req.url === '/sitemap.xml') {
        res.writeHead(404, { 'content-type': 'text/plain' });
        res.end('Not Found');
        return;
      }
      if (req.url === '/llms.txt') {
        res.writeHead(404, { 'content-type': 'text/plain' });
        res.end('Not Found');
        return;
      }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(
        '<!doctype html><html><head><title>Fixture</title></head><body><h1>Hello</h1></body></html>',
      );
    });

    const sub = await runSubprocess(['check', url, '--allow-local', '--format', 'html'], {
      env: { FORCE_COLOR: '1' },
    });
    expect(sub.code).toBe(0);
    assertPortableHtml(sub.stdout);
    expect(sub.stdout).toContain('127.0.0.1');
  });
});

describe('TypeScript SDK (src/sdk.ts)', () => {
  it('exports checkUrl (default allowLocal=false), compareReports, policy helpers, HTML renderers, and playbooks', async () => {
    expect(CLI_VERSION).toBe('1.0.0');
    expect(getAllPlaybooks().length).toBeGreaterThanOrEqual(20);
    expect(getPlaybook(5)?.key).toBe('sample-status');

    const configResult = validateConfig({ version: 1, profile: 'ci', policy: { failOn: 'warn' } });
    expect(configResult.ok).toBe(true);
    if (!configResult.ok) return;

    const policy = resolveEffectivePolicy({ failOn: 'never' }, configResult.config);
    expect(policy.profile).toBe('ci');
    expect(policy.failOn).toBe('never');

    const report = makeReport({ 5: 'FAIL' });
    const evalResult = evaluatePolicy(report, policy);
    expect(evalResult.shouldFail).toBe(false);
    expect(evalResult.exitCode).toBe(0);

    const diff = sdkCompareReports(makeReport(), report);
    expect(diff.comparable).toBe(true);
    expect(diff.summary.regressions).toBe(1);

    const checkHtml = renderCheckHtmlReport(report, { playbooks: getAllPlaybooks() });
    assertPortableHtml(checkHtml);

    const diffHtml = renderDiffHtmlReport(diff, {
      beforeReport: makeReport(),
      afterReport: report,
      playbooks: getAllPlaybooks(),
    });
    assertPortableHtml(diffHtml);

    // Loopback refused by default because checkUrl forces allowLocal: false unless explicitly opted in.
    const url = await startFixtureServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('ok');
    });
    const blocked = await checkUrl(url);
    expect(blocked.coverage).not.toBe('complete');
    expect(blocked.requestsUsed).toBe(0);
  });
});

describe('loopback SSRF stderr hint and build LF/shebang guard', () => {
  const HINT_TEXT =
    'Hint: Local loopback targets are blocked by default SSRF protection. Re-run with --allow-local to check an authorized local dev server.';

  function makeSsrfReport(target: string): CheckReport {
    const base = makeReport({ 1: 'UNKNOWN' }, { target, requestsUsed: 0, coverage: 'unreachable' });
    return {
      ...base,
      results: base.results.map((result) =>
        result.id === 1 ? { ...result, unknownReason: 'ssrf' } : result,
      ),
    };
  }

  it('emits exact loopback hint on stderr with pure stdout across formats, suppresses on --quiet and --allow-local', async () => {
    const url = await startFixtureServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<!doctype html><html><body>ok</body></html>');
    });

    // Real checker SSRF refusal against loopback without --allow-local.
    const realJson = captureIo();
    expect(await runCli(['check', url, '--format', 'json'], { io: realJson.io })).toBe(0);
    expect(realJson.stdout()).not.toContain('Hint:');
    const parsedReal = JSON.parse(realJson.stdout()) as CheckReport;
    expect(parsedReal.requestsUsed).toBe(0);
    expect(
      parsedReal.results.some((r) => r.status === 'UNKNOWN' && r.unknownReason === 'ssrf'),
    ).toBe(true);
    expect(realJson.stderr()).toBe(`${HINT_TEXT}\n`);

    // Pure html, sarif, markdown stdout with stderr hint only.
    for (const format of ['html', 'sarif', 'markdown'] as const) {
      const cap = captureIo();
      const deps = {
        checkTarget: vi.fn(async () => makeSsrfReport(url)) as unknown as CliDeps['checkTarget'],
      };
      expect(await runCli(['check', url, '--format', format], { io: cap.io, deps })).toBe(0);
      expect(cap.stdout(), `format=${format}`).not.toContain('Hint:');
      if (format === 'html') {
        assertPortableHtml(cap.stdout());
      } else if (format === 'sarif') {
        expect((JSON.parse(cap.stdout()) as { version: string }).version).toBe('2.1.0');
      } else {
        expect(cap.stdout()).toContain('# CrawlVet Report');
      }
      expect(cap.stderr()).toBe(`${HINT_TEXT}\n`);
    }

    // Bare host, case-insensitive, trailing-dot, and IPv6 loopback variants.
    for (const target of [
      'localhost',
      'LOCALHOST.:3000/path',
      '127.0.0.1:4321',
      'http://127.0.0.1.:4321/',
      '[::1]',
      'http://[::1]:8080/health',
      '::1',
    ]) {
      const cap = captureIo();
      const deps = {
        checkTarget: vi.fn(async () => makeSsrfReport(target)) as unknown as CliDeps['checkTarget'],
      };
      expect(await runCli(['check', target, '--format', 'json'], { io: cap.io, deps })).toBe(0);
      expect(cap.stderr(), target).toBe(`${HINT_TEXT}\n`);
    }

    // Suppressed by --quiet and -q while stdout stays pure JSON.
    for (const quietFlag of ['--quiet', '-q'] as const) {
      const cap = captureIo();
      const deps = {
        checkTarget: vi.fn(async () => makeSsrfReport(url)) as unknown as CliDeps['checkTarget'],
      };
      expect(
        await runCli(['check', url, '--format', 'json', quietFlag], { io: cap.io, deps }),
      ).toBe(0);
      expect(JSON.parse(cap.stdout()) as CheckReport).toMatchObject({ requestsUsed: 0 });
      expect(cap.stderr()).toBe('');
    }

    // Never printed with --allow-local or for non-loopback SSRF targets.
    const allowedCap = captureIo();
    const allowedDeps = {
      checkTarget: vi.fn(async () => makeSsrfReport(url)) as unknown as CliDeps['checkTarget'],
    };
    expect(
      await runCli(['check', url, '--allow-local', '--format', 'json'], {
        io: allowedCap.io,
        deps: allowedDeps,
      }),
    ).toBe(0);
    expect(allowedCap.stderr()).toBe('');

    const metadataCap = captureIo();
    const metadataDeps = {
      checkTarget: vi.fn(async () =>
        makeSsrfReport('http://169.254.169.254/'),
      ) as unknown as CliDeps['checkTarget'],
    };
    expect(
      await runCli(['check', 'http://169.254.169.254/', '--format', 'json'], {
        io: metadataCap.io,
        deps: metadataDeps,
      }),
    ).toBe(0);
    expect(metadataCap.stderr()).toBe('');
  });

  it('keeps help screens concise with POSIX/PowerShell stdin examples and exit codes 0/1/2/3', async () => {
    const globalHelp = captureIo();
    expect(await runCli(['--help'], { io: globalHelp.io })).toBe(0);
    const globalLines = globalHelp.stdout().trimEnd().split('\n');
    expect(globalLines.length).toBeLessThanOrEqual(24);
    expect(globalHelp.stdout()).toContain('cat robots.txt | crawlvet robots -');
    expect(globalHelp.stdout()).toContain('Get-Content -Raw robots.txt | crawlvet robots -');
    for (const code of ['0', '1', '2', '3']) {
      expect(globalHelp.stdout()).toContain(code);
    }

    for (const sub of ['check', 'diff'] as const) {
      const cap = captureIo();
      expect(await runCli([sub, '--help'], { io: cap.io })).toBe(0);
      expect(cap.stdout().trimEnd().split('\n').length).toBeLessThanOrEqual(24);
      expect(cap.stdout()).toContain('0 clean/below threshold');
      expect(cap.stdout()).toContain('1 runtime');
      expect(cap.stdout()).toContain('2 usage/config');
      expect(cap.stdout()).toContain('3 policy triggered');
    }

    for (const sub of ['robots', 'ads', 'playbook', 'batch', 'render'] as const) {
      const cap = captureIo();
      expect(await runCli([sub, '--help'], { io: cap.io })).toBe(0);
      expect(cap.stdout(), sub).toContain('Exit codes:');
    }
  });

  it('strips ANSI CSI/OSC and C0/C1 control sequences from untrusted pretty output', async () => {
    const osc = '\u001b]52;c;abcd\u0007';
    const csi = '\u001b[31mINJECTED\u001b[0m';
    const report = makeReport(
      { 3: 'FAIL', 6: 'UNKNOWN' },
      { target: `https://example.com/${csi}${osc}` },
    );
    const pretty = renderPrettyReport({
      checkSetVersion: 'v3',
      target: report.target,
      requestedProfile: 'auto',
      effectiveProfile: 'saas',
      results: report.results.map((r) => ({
        id: r.id,
        key: r.id === 3 ? `${r.key}${csi}` : r.key,
        title: r.id === 3 ? `${r.title}${osc}` : r.title,
        domain: 'A',
        domainCode: 'A',
        status: r.status,
        evidence: r.id === 3 ? `raw ${csi} ${osc} detail` : 'ok',
        ...(r.unknownReason !== undefined ? { reason: `${r.unknownReason}${csi}` } : {}),
      })),
      bots: [],
      requestsUsed: 1,
      maxRequests: 10,
    });
    expect(pretty).not.toContain('\u001b[');
    expect(pretty).not.toContain('\u001b]');
    expect(pretty).not.toContain('\u0007');
    expect(pretty).toContain('INJECTED');
    expect(pretty).not.toContain('52;c;abcd');

    // Multi-file headings in runRobots / runAds also strip escape sequences
    const badPath = `bad-${csi}${osc}.txt`;
    const robotsIo = captureIo({
      readFile: async () => 'User-agent: *\nAllow: /\n',
    });
    expect(await runCli(['robots', badPath, 'other.txt'], { io: robotsIo.io })).toBe(0);
    expect(robotsIo.stdout()).not.toContain('\u001b[');
    expect(robotsIo.stdout()).not.toContain('\u001b]');
    expect(robotsIo.stdout()).not.toContain('52;c;abcd');
    expect(robotsIo.stdout()).toContain('=== bad-INJECTED.txt ===');
  });

  it('normalizes build outputs to LF and enforces valid node shebang', async () => {
    const buildMjsPath = path.resolve(HERE, '..', 'build.mjs');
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
    ).toThrow(/#!\/usr\/bin\/env node\\n/);
    expect(() => helpers.assertBinShebang('bin.js', 'console.log(1);\n')).toThrow(/shebang|node/i);
    expect(() =>
      helpers.assertBinShebang('bin.js', '#!/usr/bin/env node\nconsole.log(1);\r\n'),
    ).toThrow(/CR bytes/);

    // Verify built artifacts when dist/ already exists (CI runs test before build).
    const pkgDir = path.resolve(HERE, '..');
    const binJs = path.join(pkgDir, 'dist', 'bin.js');
    if (existsSync(binJs)) {
      const binText = readFileSync(binJs, 'utf8');
      expect(binText.startsWith('#!/usr/bin/env node\n')).toBe(true);
      expect(binText.includes('\r')).toBe(false);
    }
    const sdkJs = path.join(pkgDir, 'dist', 'sdk.js');
    if (existsSync(sdkJs)) {
      expect(readFileSync(sdkJs, 'utf8').includes('\r')).toBe(false);
    }
    for (const schemaFile of [
      'config.v1.schema.json',
      'diff.v1.schema.json',
      'report.v3.schema.json',
    ]) {
      const p = path.join(pkgDir, 'schemas', schemaFile);
      if (existsSync(p)) {
        expect(readFileSync(p, 'utf8').includes('\r'), schemaFile).toBe(false);
      }
    }
  });
});

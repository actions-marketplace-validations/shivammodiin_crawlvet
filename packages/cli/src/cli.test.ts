import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { BotMatrixEntry, CheckReport, CheckResult } from '@crawlvet/checker';
import { CHECK_REGISTRY, type CheckStatus } from '@crawlvet/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseArgs } from './args.ts';
import { type CliDeps, type CliIo, runCli } from './cli.ts';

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
    coverage: 'complete',
    timing: { serverTtfbMs: 100, totalTtfbMs: 400 },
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
    ...overrides,
  };
  return {
    io,
    stdout: () => out.join(''),
    stderr: () => err.join(''),
  };
}

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'crawlvet-cli-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function stubCheck(report: CheckReport) {
  return vi.fn(async () => report);
}

describe('parseArgs', () => {
  it('parses check flags, defaults and equals syntax', () => {
    const result = parseArgs([
      'check',
      'example.com',
      '--profile=publisher',
      '--format',
      'json',
      '--fail-on',
      'warn',
      '--explain',
      '--no-color',
      '--out',
      'report.json',
    ]);
    expect(result.ok).toBe(true);
    if (result.ok && result.command.kind === 'check') {
      expect(result.command.target).toBe('example.com');
      expect(result.command.profile).toBe('publisher');
      expect(result.command.format).toBe('json');
      expect(result.command.failOn).toBe('warn');
      expect(result.command.explain).toBe(true);
      expect(result.command.noColor).toBe(true);
      expect(result.command.out).toBe('report.json');
    }
  });

  it('parses robots paths into a normalized list', () => {
    const result = parseArgs(['robots', 'robots.txt', '--paths', '/,/blog,docs']);
    expect(result.ok).toBe(true);
    if (result.ok && result.command.kind === 'robots') {
      expect(result.command.paths).toEqual(['/', '/blog', '/docs']);
      expect(result.command.format).toBe('pretty');
    }
  });

  it('rejects unknown subcommands and options', () => {
    expect(parseArgs(['bogus']).ok).toBe(false);
    expect(parseArgs(['check', 'example.com', '--nope']).ok).toBe(false);
    expect(parseArgs(['check']).ok).toBe(false);
    expect(parseArgs(['check', 'example.com', '--format', 'xml']).ok).toBe(false);
    expect(parseArgs(['check', 'example.com', '--fail-on', 'regression']).ok).toBe(false);
    expect(parseArgs(['diff', 'a.json']).ok).toBe(false);
    expect(parseArgs(['batch']).ok).toBe(false);
  });
});

describe('runCli help and version', () => {
  it('prints help with no arguments and with --help', async () => {
    const capture = captureIo();
    expect(await runCli([], { io: capture.io })).toBe(0);
    expect(capture.stdout()).toContain('Usage:');
    expect(capture.stdout()).toContain('crawlvet check');

    const capture2 = captureIo();
    expect(await runCli(['--help'], { io: capture2.io })).toBe(0);
    expect(capture2.stdout()).toContain('Exit codes:');
  });

  it('prints per-command help', async () => {
    const capture = captureIo();
    expect(await runCli(['help', 'diff'], { io: capture.io })).toBe(0);
    expect(capture.stdout()).toContain('crawlvet diff <before.json> <after.json>');
  });

  it('prints version for --version and -v', async () => {
    for (const flag of ['--version', '-v']) {
      const capture = captureIo();
      expect(await runCli([flag], { io: capture.io })).toBe(0);
      expect(capture.stdout()).toContain('crawlvet 1.0.0');
    }
  });

  it('exits 2 for unknown subcommands and bad flags', async () => {
    const capture = captureIo();
    expect(await runCli(['frobnicate'], { io: capture.io })).toBe(2);
    expect(capture.stderr()).toContain('Unknown subcommand');

    const capture2 = captureIo();
    expect(await runCli(['check', 'example.com', '--nope'], { io: capture2.io })).toBe(2);
    expect(capture2.stderr()).toContain('Unknown option');
  });
});

describe('check command', () => {
  it('renders the full pretty report with verdict strip, matrix, llms.txt and timing', async () => {
    const checkTarget = stubCheck(makeReport());
    const capture = captureIo();
    const code = await runCli(['check', 'example.com'], {
      io: capture.io,
      deps: { checkTarget: checkTarget as unknown as CliDeps['checkTarget'] },
    });
    expect(code).toBe(0);
    const output = capture.stdout();
    expect(output).toContain('CrawlVet v3');
    expect(output).toContain('https://example.com');
    expect(output).toContain('profile=saas');
    expect(output).toContain('Observed 20/20');
    expect(output).toContain('0 need attention');
    expect(output).toContain('0 could not check');
    expect(output).toContain('0 N/A');
    expect(output).toContain('req 4/10');
    expect(output).toContain('10-Bot robots.txt Matrix (10)');
    expect(output).toContain('Search/Ad');
    expect(output).toContain('AI Search');
    expect(output).toContain('AI Training');
    expect(output).toContain('Googlebot');
    expect(output).toContain('GPTBot');
    expect(output).toContain('valid_markdown');
    expect(output).toContain('Example Docs');
    expect(output).toContain('12 links');
    expect(output).toContain('post-TLS TTFB 100 ms / total TTFB 400 ms (handshake share 75%)');
    expect(output).toContain('Could Not Check (0)');
    expect(output).toContain('UNKNOWN is never PASS');
    expect(checkTarget).toHaveBeenCalledWith('example.com', { profile: 'auto' });
  });

  it('renders attention, honesty box, explain hints and playbook hints', async () => {
    const checkTarget = stubCheck(
      makeReport({ 3: 'FAIL', 10: 'WARN', 6: 'UNKNOWN', 12: 'NOT_APPLICABLE' }),
    );
    const capture = captureIo();
    const code = await runCli(['check', 'example.com', '--explain'], {
      io: capture.io,
      deps: { checkTarget: checkTarget as unknown as CliDeps['checkTarget'] },
    });
    expect(code).toBe(0);
    const output = capture.stdout();
    expect(output).toContain('#3 robots-access');
    expect(output).toContain('FAIL');
    expect(output).toContain('#10 ad-script');
    expect(output).toContain('WARN');
    expect(output).toContain('Could Not Check (1)');
    expect(output).toContain('reason=waf');
    expect(output).toContain('UNKNOWN is never PASS');
    expect(output).toContain('Why:');
    expect(output).toContain('Expected signal:');
    expect(output).toContain('Rollback:');
    expect(output).toContain('Run: crawlvet playbook 3');
    expect(output).toContain('Run: crawlvet playbook 10');
  });

  it('exits 3 for --fail-on warn when WARN present, 0 without threshold', async () => {
    const report = makeReport({ 10: 'WARN' });
    const capture = captureIo();
    expect(
      await runCli(['check', 'example.com', '--fail-on', 'warn'], {
        io: capture.io,
        deps: { checkTarget: stubCheck(report) as unknown as CliDeps['checkTarget'] },
      }),
    ).toBe(3);

    const capture2 = captureIo();
    expect(
      await runCli(['check', 'example.com'], {
        io: capture2.io,
        deps: { checkTarget: stubCheck(report) as unknown as CliDeps['checkTarget'] },
      }),
    ).toBe(0);
  });

  it('exits 0 for --fail-on fail when only WARN is present', async () => {
    const capture = captureIo();
    expect(
      await runCli(['check', 'example.com', '--fail-on', 'fail'], {
        io: capture.io,
        deps: {
          checkTarget: stubCheck(makeReport({ 10: 'WARN' })) as unknown as CliDeps['checkTarget'],
        },
      }),
    ).toBe(0);
  });

  it('exits 3 for --fail-on fail when FAIL present', async () => {
    const capture = captureIo();
    expect(
      await runCli(['check', 'example.com', '--fail-on', 'fail'], {
        io: capture.io,
        deps: {
          checkTarget: stubCheck(makeReport({ 3: 'FAIL' })) as unknown as CliDeps['checkTarget'],
        },
      }),
    ).toBe(3);
  });

  it('never exits 3 for UNKNOWN or NOT_APPLICABLE', async () => {
    const report = makeReport({ 6: 'UNKNOWN', 12: 'NOT_APPLICABLE', 18: 'UNKNOWN' });
    for (const failOn of ['warn', 'fail']) {
      const capture = captureIo();
      const code = await runCli(['check', 'example.com', '--fail-on', failOn], {
        io: capture.io,
        deps: { checkTarget: stubCheck(report) as unknown as CliDeps['checkTarget'] },
      });
      expect(code).toBe(0);
    }
  });

  it('supports json, markdown, sarif and github formats', async () => {
    const report = makeReport({ 3: 'FAIL', 10: 'WARN', 6: 'UNKNOWN' });
    const deps = { checkTarget: stubCheck(report) as unknown as CliDeps['checkTarget'] };

    const json = captureIo();
    expect(await runCli(['check', 'example.com', '--format', 'json'], { io: json.io, deps })).toBe(
      0,
    );
    const parsed = JSON.parse(json.stdout()) as { schemaVersion: string; results: unknown[] };
    expect(parsed.schemaVersion).toBe('3');
    expect(parsed.results).toHaveLength(20);

    const markdown = captureIo();
    expect(
      await runCli(['check', 'example.com', '--format', 'markdown'], { io: markdown.io, deps }),
    ).toBe(0);
    expect(markdown.stdout()).toContain('<details>');
    expect(markdown.stdout()).toContain('What non-JS HTTP checks cannot see');
    expect(markdown.stdout()).toContain('10-bot robots.txt matrix');

    const sarif = captureIo();
    expect(
      await runCli(['check', 'example.com', '--format', 'sarif'], { io: sarif.io, deps }),
    ).toBe(0);
    const sarifLog = JSON.parse(sarif.stdout()) as { $schema: string; version: string };
    expect(sarifLog.$schema).toBe('https://json.schemastore.org/sarif-2.1.0.json');
    expect(sarifLog.version).toBe('2.1.0');

    const github = captureIo();
    expect(
      await runCli(['check', 'example.com', '--format', 'github'], { io: github.io, deps }),
    ).toBe(0);
    expect(github.stdout()).toContain('::error title=CrawlVet #3 robots-access::');
    expect(github.stdout()).toContain('::warning title=CrawlVet #10 ad-script::');
    expect(github.stdout()).not.toContain('#6');
  });

  it('writes output to --out and leaves stdout empty', async () => {
    const dir = await makeTempDir();
    const outFile = path.join(dir, 'report.md');
    const capture = captureIo();
    const code = await runCli(['check', 'example.com', '--format', 'markdown', '--out', outFile], {
      io: capture.io,
      deps: { checkTarget: stubCheck(makeReport()) as unknown as CliDeps['checkTarget'] },
    });
    expect(code).toBe(0);
    expect(capture.stdout()).toBe('');
    const { readFile } = await import('node:fs/promises');
    const written = await readFile(outFile, 'utf8');
    expect(written).toContain('# CrawlVet Report');
  });

  it('passes profile, contact and allow-local options through', async () => {
    const checkTarget = stubCheck(makeReport());
    const capture = captureIo();
    await runCli(
      [
        'check',
        'http://127.0.0.1:4321',
        '--profile',
        'publisher',
        '--contact',
        'https://example.com/contact',
        '--allow-local',
      ],
      {
        io: capture.io,
        deps: { checkTarget: checkTarget as unknown as CliDeps['checkTarget'] },
      },
    );
    expect(checkTarget).toHaveBeenCalledWith('http://127.0.0.1:4321', {
      profile: 'publisher',
      contactUrl: 'https://example.com/contact',
      allowLocal: true,
    });
  });

  it('returns exit 1 when checkTarget throws', async () => {
    const checkTarget = vi.fn(async () => {
      throw new Error('network exploded');
    });
    const capture = captureIo();
    const code = await runCli(['check', 'example.com'], {
      io: capture.io,
      deps: { checkTarget: checkTarget as unknown as CliDeps['checkTarget'] },
    });
    expect(code).toBe(1);
    expect(capture.stderr()).toContain('network exploded');
  });

  it('respects TTY color, --no-color and NO_COLOR', async () => {
    const deps = { checkTarget: stubCheck(makeReport()) as unknown as CliDeps['checkTarget'] };

    const tty = captureIo({ isTty: true });
    await runCli(['check', 'example.com'], { io: tty.io, deps });
    expect(tty.stdout()).toContain('\u001b[');

    const noColorFlag = captureIo({ isTty: true });
    await runCli(['check', 'example.com', '--no-color'], { io: noColorFlag.io, deps });
    expect(noColorFlag.stdout()).not.toContain('\u001b[');

    const noColorEnv = captureIo({ isTty: true, env: { NO_COLOR: '1' } });
    await runCli(['check', 'example.com'], { io: noColorEnv.io, deps });
    expect(noColorEnv.stdout()).not.toContain('\u001b[');
  });
});

describe('diff command', () => {
  async function writeReports(): Promise<{
    dir: string;
    before: string;
    after: string;
    coverage: string;
  }> {
    const dir = await makeTempDir();
    const before = path.join(dir, 'before.json');
    const after = path.join(dir, 'after.json');
    const coverage = path.join(dir, 'coverage.json');
    await writeFile(before, JSON.stringify(makeReport({ 3: 'FAIL', 5: 'PASS' })), 'utf8');
    await writeFile(after, JSON.stringify(makeReport({ 3: 'PASS', 5: 'FAIL' })), 'utf8');
    await writeFile(coverage, JSON.stringify(makeReport({ 5: 'UNKNOWN' })), 'utf8');
    return { dir, before, after, coverage };
  }

  it('exits 3 on --fail-on regression and renders both directions', async () => {
    const { before, after } = await writeReports();
    const capture = captureIo();
    const code = await runCli(
      ['diff', before, after, '--fail-on', 'regression', '--label', 'rel-1'],
      {
        io: capture.io,
      },
    );
    expect(code).toBe(3);
    const output = capture.stdout();
    expect(output).toContain('CrawlVet diff');
    expect(output).toContain('rel-1');
    expect(output).toContain('[REGRESSION]');
    expect(output).toContain('[IMPROVEMENT]');
    expect(output).toContain('#5 sample-status');
  });

  it('exits 0 without --fail-on even when regressions exist', async () => {
    const { before, after } = await writeReports();
    const capture = captureIo();
    expect(await runCli(['diff', before, after], { io: capture.io })).toBe(0);
  });

  it('exits 0 for --fail-on regression on improvements only', async () => {
    const dir = await makeTempDir();
    const before = path.join(dir, 'before.json');
    const after = path.join(dir, 'after.json');
    await writeFile(before, JSON.stringify(makeReport({ 5: 'FAIL' })), 'utf8');
    await writeFile(after, JSON.stringify(makeReport({ 5: 'PASS' })), 'utf8');
    const capture = captureIo();
    expect(
      await runCli(['diff', before, after, '--fail-on', 'regression'], { io: capture.io }),
    ).toBe(0);
  });

  it('exits 3 for --fail-on any-change on improvements', async () => {
    const dir = await makeTempDir();
    const before = path.join(dir, 'before.json');
    const after = path.join(dir, 'after.json');
    await writeFile(before, JSON.stringify(makeReport({ 5: 'FAIL' })), 'utf8');
    await writeFile(after, JSON.stringify(makeReport({ 5: 'PASS' })), 'utf8');
    const capture = captureIo();
    expect(
      await runCli(['diff', before, after, '--fail-on', 'any-change'], { io: capture.io }),
    ).toBe(3);
  });

  it('treats COVERAGE_LOST as a regression and flags it in every renderer', async () => {
    const { before, coverage } = await writeReports();
    const pretty = captureIo();
    const code = await runCli(['diff', before, coverage, '--fail-on', 'regression'], {
      io: pretty.io,
    });
    expect(code).toBe(3);
    expect(pretty.stdout()).toContain('[COVERAGE_LOST]');
    expect(pretty.stdout()).toContain('#5 sample-status');

    const github = captureIo();
    const ghCode = await runCli(
      ['diff', before, coverage, '--fail-on', 'regression', '--format', 'github'],
      { io: github.io },
    );
    expect(ghCode).toBe(3);
    expect(github.stdout()).toContain('::warning title=CrawlVet diff #5 sample-status::');
  });

  it('exits 0 for identical reports, including under any-change', async () => {
    const dir = await makeTempDir();
    const before = path.join(dir, 'before.json');
    const after = path.join(dir, 'after.json');
    const same = JSON.stringify(makeReport());
    await writeFile(before, same, 'utf8');
    await writeFile(after, same, 'utf8');
    const capture = captureIo();
    const code = await runCli(['diff', before, after, '--fail-on', 'any-change'], {
      io: capture.io,
    });
    expect(code).toBe(0);
    expect(capture.stdout()).toContain('No check status changes');
  });

  it('emits github error annotations for regressions', async () => {
    const { before, after } = await writeReports();
    const capture = captureIo();
    const code = await runCli(['diff', before, after, '--format', 'github'], { io: capture.io });
    expect(code).toBe(0);
    expect(capture.stdout()).toContain('::error title=CrawlVet diff #5 sample-status::');
    expect(capture.stdout()).toContain('::notice title=CrawlVet diff #3 robots-access::');
  });

  it('renders markdown and json formats and writes --out', async () => {
    const { before, after, dir } = await writeReports();
    const markdown = captureIo();
    await runCli(['diff', before, after, '--format', 'markdown'], { io: markdown.io });
    expect(markdown.stdout()).toContain('## Changes');
    expect(markdown.stdout()).toContain('| Regression | 1 |');

    const json = captureIo();
    await runCli(['diff', before, after, '--format', 'json'], { io: json.io });
    const parsed = JSON.parse(json.stdout()) as { changes: unknown[]; comparable: boolean };
    expect(parsed.comparable).toBe(true);
    expect(parsed.changes).toHaveLength(20);

    const outFile = path.join(dir, 'diff.md');
    const out = captureIo();
    await runCli(['diff', before, after, '--format', 'markdown', '--out', outFile], { io: out.io });
    expect(out.stdout()).toBe('');
    const { readFile } = await import('node:fs/promises');
    expect(await readFile(outFile, 'utf8')).toContain('## Changes');
  });

  it('returns exit 1 for unparsable JSON files and exit 2 with actionable hint for missing inputs', async () => {
    const dir = await makeTempDir();
    const bad = path.join(dir, 'bad.json');
    await writeFile(bad, '{not json', 'utf8');
    const capture = captureIo();
    expect(await runCli(['diff', bad, bad], { io: capture.io })).toBe(1);
    expect(capture.stderr()).toContain('Cannot parse JSON');

    const capture2 = captureIo();
    expect(await runCli(['diff', path.join(dir, 'missing.json'), bad], { io: capture2.io })).toBe(
      2,
    );
    expect(capture2.stderr()).toContain(
      'Pass an existing CheckReport v3 JSON file, a local build directory, or an http(s):// URL.',
    );
  });

  it('supports one-command live URL, mixed, directory, and stdin diffs with --save-before/--save-after', async () => {
    const dir = await makeTempDir();
    const buildDir = path.join(dir, 'dist');
    const { mkdir, readFile } = await import('node:fs/promises');
    await mkdir(buildDir, { recursive: true });

    const callOrder: string[] = [];
    const beforeReport = makeReport({ 5: 'PASS' }, { target: 'https://example.com' });
    const afterReport = makeReport(
      { 5: 'FAIL' },
      { target: 'https://staging.example.com', domain: 'staging.example.com' },
    );
    const checkTarget = vi.fn(async (url: string) => {
      callOrder.push(url);
      return url.includes('staging') ? afterReport : beforeReport;
    });
    const saveBefore = path.join(dir, 'saved-before.json');
    const saveAfter = path.join(dir, 'saved-after.json');

    const liveCapture = captureIo();
    const liveCode = await runCli(
      [
        'diff',
        'https://example.com',
        'https://staging.example.com',
        '--profile',
        'saas',
        '--allow-target-mapping',
        '--fail-on',
        'regression',
        '--save-before',
        saveBefore,
        '--save-after',
        saveAfter,
        '--format',
        'json',
      ],
      {
        io: liveCapture.io,
        deps: { checkTarget: checkTarget as unknown as CliDeps['checkTarget'] },
      },
    );
    expect(liveCode).toBe(3);
    expect(callOrder).toEqual(['https://example.com', 'https://staging.example.com']);
    expect(checkTarget).toHaveBeenNthCalledWith(1, 'https://example.com', { profile: 'saas' });
    expect(checkTarget).toHaveBeenNthCalledWith(2, 'https://staging.example.com', {
      profile: 'saas',
    });
    const savedBeforeRaw = await readFile(saveBefore, 'utf8');
    const savedAfterRaw = await readFile(saveAfter, 'utf8');
    expect(savedBeforeRaw.includes('\r')).toBe(false);
    expect(savedAfterRaw.includes('\r')).toBe(false);
    expect(savedBeforeRaw.endsWith('\n')).toBe(true);
    expect((JSON.parse(savedBeforeRaw) as CheckReport).target).toBe('https://example.com');
    expect((JSON.parse(savedAfterRaw) as CheckReport).target).toBe('https://staging.example.com');

    // Directory vs live URL triggers OBSERVATION_MODE_MISMATCH (exit 3 under --fail-on regression)
    const dirReport = makeReport({}, { target: buildDir, domain: 'example.com' }) as CheckReport & {
      observationMode: 'local-files';
    };
    dirReport.observationMode = 'local-files';
    const checkDirectory = vi.fn(async () => dirReport);
    const mismatchCapture = captureIo();
    const mismatchCode = await runCli(
      [
        'diff',
        buildDir,
        'https://example.com',
        '--base-url',
        'https://example.com',
        '--fail-on',
        'regression',
        '--format',
        'json',
      ],
      {
        io: mismatchCapture.io,
        deps: {
          checkTarget: vi.fn(async () => beforeReport) as unknown as CliDeps['checkTarget'],
          checkDirectory: checkDirectory as unknown as CliDeps['checkDirectory'],
        },
      },
    );
    expect(mismatchCode).toBe(3);
    expect(checkDirectory).toHaveBeenCalledWith(buildDir, {
      profile: 'auto',
      baseUrl: 'https://example.com',
    });
    const mismatchJson = JSON.parse(mismatchCapture.stdout()) as {
      comparable: boolean;
      reason: string;
    };
    expect(mismatchJson.comparable).toBe(false);
    expect(mismatchJson.reason).toBe('OBSERVATION_MODE_MISMATCH');

    // Same mismatch under --fail-on never returns exit 0; under --fail-on any-change returns exit 3
    const mismatchNever = captureIo();
    expect(
      await runCli(['diff', buildDir, 'https://example.com', '--fail-on', 'never'], {
        io: mismatchNever.io,
        deps: {
          checkTarget: vi.fn(async () => beforeReport) as unknown as CliDeps['checkTarget'],
          checkDirectory: checkDirectory as unknown as CliDeps['checkDirectory'],
        },
      }),
    ).toBe(0);

    // Loopback SSRF hint emitted on stderr when live diff hits blocked loopback URL without --allow-local
    const ssrfReport = makeReport({ 1: 'UNKNOWN' }, { target: 'http://127.0.0.1:4321' });
    ssrfReport.results[0] = {
      ...(ssrfReport.results[0] as CheckResult),
      unknownReason: 'ssrf',
    };
    const loopbackDiff = captureIo();
    expect(
      await runCli(['diff', 'http://127.0.0.1:4321', 'http://127.0.0.1:4321', '--format', 'json'], {
        io: loopbackDiff.io,
        deps: {
          checkTarget: vi.fn(async () => ssrfReport) as unknown as CliDeps['checkTarget'],
        },
      }),
    ).toBe(0);
    expect(loopbackDiff.stderr()).toContain('Re-run with --allow-local');
    expect(loopbackDiff.stdout()).not.toContain('Hint:');

    // Stdin on one side works; stdin on both sides exits 2
    const afterJsonPath = path.join(dir, 'after.json');
    await writeFile(afterJsonPath, JSON.stringify(makeReport({ 5: 'FAIL' })), 'utf8');
    const stdinCap = captureIo({ readStdin: async () => JSON.stringify(makeReport()) });
    expect(
      await runCli(['diff', '-', afterJsonPath, '--fail-on', 'regression'], { io: stdinCap.io }),
    ).toBe(3);
    const bothStdin = captureIo();
    expect(await runCli(['diff', '-', '-'], { io: bothStdin.io })).toBe(2);
    expect(bothStdin.stderr()).toContain("Cannot read both <before> and <after> from stdin ('-')");
  });

  it('audits local build directories with crawlvet check ./dist and rejects missing local paths with exit 2', async () => {
    const dir = await makeTempDir();
    const distDir = path.join(dir, 'dist');
    const { mkdir } = await import('node:fs/promises');
    await mkdir(distDir, { recursive: true });
    const filePath = path.join(dir, 'index.html');
    await writeFile(filePath, '<html></html>', 'utf8');

    const dirReport = makeReport({}, { target: distDir });
    const checkDirectory = vi.fn(async () => dirReport);
    const checkTarget = vi.fn(async () => makeReport());

    const okCap = captureIo({ cwd: dir });
    expect(
      await runCli(['check', './dist', '--base-url', 'https://example.com', '--format', 'json'], {
        io: okCap.io,
        deps: {
          checkDirectory: checkDirectory as unknown as CliDeps['checkDirectory'],
          checkTarget: checkTarget as unknown as CliDeps['checkTarget'],
        },
      }),
    ).toBe(0);
    expect(checkDirectory).toHaveBeenCalledWith(distDir, {
      profile: 'auto',
      baseUrl: 'https://example.com',
    });
    expect(checkTarget).not.toHaveBeenCalled();

    const missingCap = captureIo({ cwd: dir });
    expect(
      await runCli(['check', './does-not-exist'], {
        io: missingCap.io,
        deps: {
          checkDirectory: checkDirectory as unknown as CliDeps['checkDirectory'],
          checkTarget: checkTarget as unknown as CliDeps['checkTarget'],
        },
      }),
    ).toBe(2);
    expect(missingCap.stderr()).toContain('does not exist');

    const fileCap = captureIo({ cwd: dir });
    expect(
      await runCli(['check', './index.html'], {
        io: fileCap.io,
        deps: {
          checkDirectory: checkDirectory as unknown as CliDeps['checkDirectory'],
          checkTarget: checkTarget as unknown as CliDeps['checkTarget'],
        },
      }),
    ).toBe(2);
    expect(fileCap.stderr()).toContain('not a directory');
  });

  it('validates --title and --notes and propagates them to markdown and html outputs', async () => {
    const dir = await makeTempDir();
    const reportPath = path.join(dir, 'report.json');
    await writeFile(reportPath, JSON.stringify(makeReport()), 'utf8');

    expect(parseArgs(['check', 'example.com', '--title', '\u0007\u001b']).ok).toBe(false);
    expect(parseArgs(['check', 'example.com', '--title', 'x'.repeat(161)]).ok).toBe(false);
    expect(parseArgs(['check', 'example.com', '--notes', 'x'.repeat(2001)]).ok).toBe(false);
    expect(parseArgs(['check', 'example.com', '--base-url', 'ftp://example.com']).ok).toBe(false);

    const mdCap = captureIo();
    expect(
      await runCli(
        [
          'render',
          reportPath,
          '--format',
          'markdown',
          '--title',
          'Client Audit | <script>x</script>',
          '--notes',
          'Pre-release check ![img](https://evil.example/p)',
        ],
        { io: mdCap.io },
      ),
    ).toBe(0);
    expect(mdCap.stdout()).toContain('**Title:** Client Audit \\| &lt;script&gt;x&lt;/script&gt;');
    expect(mdCap.stdout()).toContain(
      '**Notes:** Pre-release check !\\[img\\](https://evil.example/p)',
    );
    expect(mdCap.stdout()).not.toContain('<script>');
  });
});

describe('robots command', () => {
  const ROBOTS = [
    'User-agent: *',
    'Allow: /',
    'Disallow: /admin',
    'User-agent: GPTBot',
    'Disallow: /',
    'Sitemap: https://example.com/sitemap.xml',
    '',
  ].join('\n');

  it('analyzes a local robots.txt file with default pretty output', async () => {
    const dir = await makeTempDir();
    const file = path.join(dir, 'robots.txt');
    await writeFile(file, ROBOTS, 'utf8');
    const capture = captureIo();
    const code = await runCli(['robots', file], { io: capture.io });
    expect(code).toBe(0);
    const output = capture.stdout();
    expect(output).toContain('CrawlVet robots.txt analysis');
    expect(output).toContain('Googlebot');
    expect(output).toContain('GPTBot');
    expect(output).toContain('allow');
    expect(output).toContain('block');
    expect(output).toContain('https://example.com/sitemap.xml');
  });

  it('supports --paths, json and markdown formats', async () => {
    const dir = await makeTempDir();
    const file = path.join(dir, 'robots.txt');
    await writeFile(file, ROBOTS, 'utf8');

    const pretty = captureIo();
    await runCli(['robots', file, '--paths', '/,/admin'], { io: pretty.io });
    expect(pretty.stdout()).toContain('/admin');

    const json = captureIo();
    await runCli(['robots', file, '--paths', '/,/admin', '--format', 'json'], { io: json.io });
    const parsed = JSON.parse(json.stdout()) as { ok: boolean; bots: unknown[] };
    expect(parsed.ok).toBe(true);
    expect(parsed.bots).toHaveLength(10);

    const markdown = captureIo();
    await runCli(['robots', file, '--format', 'markdown'], { io: markdown.io });
    expect(markdown.stdout()).toContain('# CrawlVet robots.txt Analysis');
  });

  it('supports --explain on robots across pretty, markdown, and json outputs', async () => {
    const dir = await makeTempDir();
    const file = path.join(dir, 'robots.txt');
    await writeFile(file, ROBOTS, 'utf8');

    const stubAnalysis = {
      ok: true as const,
      warnings: ['Line 4: User-agent: GPTBot overrides wildcard group'],
      sitemaps: ['https://example.com/sitemap.xml'],
      bots: BOTS,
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
    };
    const deps = {
      analyzeRobotsTxt: vi.fn(() => stubAnalysis) as unknown as CliDeps['analyzeRobotsTxt'],
    };

    const pretty = captureIo();
    expect(await runCli(['robots', file, '--explain'], { io: pretty.io, deps })).toBe(0);
    expect(pretty.stdout()).toContain('Decision trace (2)');
    expect(pretty.stdout()).toContain('User-agent: gptbot (line 4)');
    expect(pretty.stdout()).toContain('Disallow: / (line 5)');
    expect(pretty.stdout()).toContain('special_bot_ignores_wildcard');

    const md = captureIo();
    expect(
      await runCli(['robots', file, '--explain', '--format', 'markdown'], { io: md.io, deps }),
    ).toBe(0);
    expect(md.stdout()).toContain('## Decision trace');
    expect(md.stdout()).toContain('`Disallow: /` (line 5)');
    expect(md.stdout()).toContain('`special_bot_ignores_wildcard`');

    const json = captureIo();
    expect(
      await runCli(['robots', file, '--explain', '--format', 'json'], { io: json.io, deps }),
    ).toBe(0);
    const parsed = JSON.parse(json.stdout()) as { traces: unknown[] };
    expect(parsed.traces).toHaveLength(2);
  });

  it('guards URL fetches and honors --allow-local via the IO layer', async () => {
    const fetchText = vi.fn(async () => ROBOTS);
    const allowed = captureIo({ fetchText });
    const code = await runCli(['robots', 'http://127.0.0.1:4321/robots.txt', '--allow-local'], {
      io: allowed.io,
    });
    expect(code).toBe(0);
    expect(fetchText).toHaveBeenCalledWith('http://127.0.0.1:4321/robots.txt', true);

    const blockedFetch = vi.fn(async () => {
      throw new Error('Blocked non-public host: 127.0.0.1');
    });
    const blocked = captureIo({ fetchText: blockedFetch });
    const blockedCode = await runCli(['robots', 'http://127.0.0.1:4321/robots.txt'], {
      io: blocked.io,
    });
    expect(blockedCode).toBe(1);
    expect(blockedFetch).toHaveBeenCalledWith('http://127.0.0.1:4321/robots.txt', false);
    expect(blocked.stderr()).toContain('Blocked non-public host');
  });

  it('rejects non-http URL schemes as usage errors', async () => {
    const capture = captureIo();
    const code = await runCli(['robots', 'ftp://example.com/robots.txt'], { io: capture.io });
    expect(code).toBe(2);
    expect(capture.stderr()).toContain('Unsupported URL scheme');
  });

  it('returns exit 1 for a missing file and for analyzer rejection', async () => {
    const dir = await makeTempDir();
    const missing = captureIo();
    expect(await runCli(['robots', path.join(dir, 'none.txt')], { io: missing.io })).toBe(1);

    const file = path.join(dir, 'robots.txt');
    await writeFile(file, ROBOTS, 'utf8');
    const rejected = captureIo();
    const deps = {
      analyzeRobotsTxt: (() => ({
        ok: false,
        reason: 'too large',
      })) as unknown as CliDeps['analyzeRobotsTxt'],
    };
    const code = await runCli(['robots', file], { io: rejected.io, deps });
    expect(code).toBe(1);
    expect(rejected.stderr()).toContain('too large');
  });
});

describe('ads command', () => {
  const ADS = [
    'google.com, pub-4829173056182947, DIRECT, f08c47fec0942fa0',
    'seller.example, ACC-12345, RESELLER',
    '',
  ].join('\n');

  it('analyzes ads.txt in pretty, json and markdown formats', async () => {
    const dir = await makeTempDir();
    const file = path.join(dir, 'ads.txt');
    await writeFile(file, ADS, 'utf8');

    const pretty = captureIo();
    expect(await runCli(['ads', file], { io: pretty.io })).toBe(0);
    expect(pretty.stdout()).toContain('CrawlVet ads.txt analysis');
    expect(pretty.stdout()).toContain('1 DIRECT');
    expect(pretty.stdout()).toContain('1 RESELLER');
    expect(pretty.stdout()).toContain('Issues (0)');

    const json = captureIo();
    expect(await runCli(['ads', file, '--format', 'json'], { io: json.io })).toBe(0);
    const parsed = JSON.parse(json.stdout()) as { ok: boolean; direct: number; reseller: number };
    expect(parsed.ok).toBe(true);
    expect(parsed.direct).toBe(1);
    expect(parsed.reseller).toBe(1);

    const markdown = captureIo();
    expect(await runCli(['ads', file, '--format', 'markdown'], { io: markdown.io })).toBe(0);
    expect(markdown.stdout()).toContain('# CrawlVet ads.txt Analysis');
  });

  it('surfaces issues and handles missing files', async () => {
    const dir = await makeTempDir();
    const file = path.join(dir, 'ads.txt');
    await writeFile(file, 'google.com, pub-123, DIRECT\n', 'utf8');
    const capture = captureIo();
    expect(await runCli(['ads', file], { io: capture.io })).toBe(0);
    expect(capture.stdout()).toContain('Issues (');
    expect(capture.stdout()).not.toContain('Issues (0)');

    const missing = captureIo();
    expect(await runCli(['ads', path.join(dir, 'missing.txt')], { io: missing.io })).toBe(1);
  });
});

describe('playbook command', () => {
  it('lists all playbooks and selects by id, key and json', async () => {
    const all = captureIo();
    expect(await runCli(['playbook'], { io: all.io })).toBe(0);
    expect(all.stdout()).toContain('homepage-https');
    expect(all.stdout()).toContain('Rollback');

    const single = captureIo();
    expect(await runCli(['playbook', '5', '--format', 'json'], { io: single.io })).toBe(0);
    const parsed = JSON.parse(single.stdout()) as {
      checkId: number;
      key: string;
      rollback: string;
    };
    expect(parsed.checkId).toBe(5);
    expect(parsed.key).toBe('sample-status');
    expect(parsed.rollback.length).toBeGreaterThan(0);

    const byKey = captureIo();
    expect(await runCli(['playbook', 'sample-status'], { io: byKey.io })).toBe(0);
    expect(byKey.stdout()).toContain('#5 sample-status');

    const markdown = captureIo();
    expect(await runCli(['playbook', '5', '--format', 'markdown'], { io: markdown.io })).toBe(0);
    expect(markdown.stdout()).toContain('### Rollback');
  });

  it('rejects unknown ids with exit 2', async () => {
    const outOfRange = captureIo();
    expect(await runCli(['playbook', '99'], { io: outOfRange.io })).toBe(2);
    expect(outOfRange.stderr()).toContain('Unknown playbook id');

    const unknown = captureIo();
    expect(await runCli(['playbook', 'not-a-check'], { io: unknown.io })).toBe(2);
    expect(unknown.stderr()).toContain("Unknown playbook 'not-a-check'");
  });
});

describe('batch command', () => {
  it('aggregates valid reports, skips invalid files and reports skipped count on stderr', async () => {
    const dir = await makeTempDir();
    await writeFile(path.join(dir, 'a.json'), JSON.stringify(makeReport()), 'utf8');
    await writeFile(path.join(dir, 'b.json'), JSON.stringify(makeReport({ 3: 'FAIL' })), 'utf8');
    await writeFile(path.join(dir, 'broken.json'), '{broken', 'utf8');
    await writeFile(path.join(dir, 'invalid.json'), JSON.stringify({ hello: 'world' }), 'utf8');
    await writeFile(path.join(dir, 'ignore.txt'), 'not a report', 'utf8');

    const summary = { reports: 2, fail: 1 };
    const received: unknown[][] = [];
    const summarizeBatch = vi.fn((reports: unknown[]) => {
      received.push(reports);
      return summary;
    });
    const batchSummaryToCsv = vi.fn(() => 'metric,value\nreports,2\n');
    const deps = {
      summarizeBatch: summarizeBatch as unknown as CliDeps['summarizeBatch'],
      batchSummaryToCsv: batchSummaryToCsv as unknown as CliDeps['batchSummaryToCsv'],
    };

    const capture = captureIo();
    const code = await runCli(['batch', '--reports', dir], { io: capture.io, deps });
    expect(code).toBe(0);
    expect(summarizeBatch).toHaveBeenCalledTimes(1);
    expect(received[0]).toHaveLength(2);
    expect(JSON.parse(capture.stdout()) as unknown).toEqual(summary);
    expect(capture.stderr()).toContain('skipped 2 invalid report file(s)');

    const csv = captureIo();
    const csvCode = await runCli(['batch', '--reports', dir, '--format', 'csv'], {
      io: csv.io,
      deps,
    });
    expect(csvCode).toBe(0);
    expect(csv.stdout()).toBe('metric,value\nreports,2\n');
    expect(batchSummaryToCsv).toHaveBeenCalled();
  });

  it('requires --reports and exits 1 for unreadable directories', async () => {
    const capture = captureIo();
    expect(await runCli(['batch'], { io: capture.io })).toBe(2);
    expect(capture.stderr()).toContain('Missing required option');

    const dir = await makeTempDir();
    const missing = captureIo();
    expect(
      await runCli(['batch', '--reports', path.join(dir, 'does-not-exist')], { io: missing.io }),
    ).toBe(1);
  });
});

describe('render command', () => {
  it('re-renders a saved check report and a saved diff without network access', async () => {
    const dir = await makeTempDir();
    const reportFile = path.join(dir, 'report.json');
    await writeFile(reportFile, JSON.stringify(makeReport({ 3: 'FAIL' })), 'utf8');

    const sarif = captureIo();
    expect(await runCli(['render', reportFile, '--format', 'sarif'], { io: sarif.io })).toBe(0);
    const sarifLog = JSON.parse(sarif.stdout()) as { runs: { results: { level: string }[] }[] };
    expect(sarifLog.runs[0]?.results[0]?.level).toBe('error');

    const github = captureIo();
    expect(await runCli(['render', reportFile, '--format', 'github'], { io: github.io })).toBe(0);
    expect(github.stdout()).toContain('::error title=CrawlVet #3 robots-access::');

    const before = makeReport();
    const after = makeReport({ 5: 'FAIL' });
    const diffFile = path.join(dir, 'diff.json');
    const { compareReports } = await import('@crawlvet/diff');
    await writeFile(
      diffFile,
      JSON.stringify(compareReports(before, after, { label: 'saved' })),
      'utf8',
    );
    const diffPretty = captureIo();
    expect(await runCli(['render', diffFile], { io: diffPretty.io })).toBe(0);
    expect(diffPretty.stdout()).toContain('saved');
    expect(diffPretty.stdout()).toContain('[REGRESSION]');

    const diffGithub = captureIo();
    expect(await runCli(['render', diffFile, '--format', 'github'], { io: diffGithub.io })).toBe(0);
    expect(diffGithub.stdout()).toContain('::error title=CrawlVet diff #5 sample-status::');

    const diffSarif = captureIo();
    expect(await runCli(['render', diffFile, '--format', 'sarif'], { io: diffSarif.io })).toBe(2);
  });

  it('exits 1 for unrecognized JSON', async () => {
    const dir = await makeTempDir();
    const file = path.join(dir, 'unknown.json');
    await writeFile(file, JSON.stringify({ nope: true }), 'utf8');
    const capture = captureIo();
    expect(await runCli(['render', file], { io: capture.io })).toBe(1);
    expect(capture.stderr()).toContain('Unrecognized report JSON');
  });
});

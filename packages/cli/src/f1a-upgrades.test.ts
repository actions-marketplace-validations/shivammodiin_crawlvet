import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BotMatrixEntry, CheckReport, CheckResult } from '@crawlvet/checker';
import { CHECK_REGISTRY, type CheckStatus, validateConfig } from '@crawlvet/core';
import { afterEach, describe, expect, it } from 'vitest';
import { parseArgs } from './args.ts';
import { type CliIo, runCli } from './cli.ts';
import { decodeTextBuffer, readTextSafe, stripLeadingBom } from './read-text-safe.ts';
import { mdCell, renderMarkdownDiff, renderMarkdownReport } from './renderers/markdown.ts';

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

function makeReport(
  statuses: Partial<Record<number, CheckStatus>> = {},
  evidencePatch: Partial<Record<number, string[]>> = {},
): CheckReport {
  const results: CheckResult[] = CHECK_REGISTRY.map((def) => {
    const status = statuses[def.id] ?? 'PASS';
    return {
      id: def.id,
      key: def.key,
      title: def.title,
      status,
      evidence: evidencePatch[def.id] ?? [`Observed ${def.key}: ${status}`],
      ...(status === 'UNKNOWN' ? { unknownReason: 'waf' as const } : {}),
    };
  });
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
    target: 'https://example.com/',
    domain: 'example.com',
    targetPath: '/',
    profile: 'auto',
    effectiveProfile: 'saas',
    userAgent: 'CrawlVet-check/1.0',
    requestsUsed: 5,
    maxRequests: 10,
    coverage: unknown > 0 ? 'partial' : 'complete',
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
    llmsTxt: { checked: true, status: '404', httpStatus: 404 },
    canonicalization: {
      inputHost: 'example.com',
      canonicalHost: 'example.com',
      http: 'https://example.com/',
      alternate: 'https://www.example.com/',
    },
  };
}

function encodeUtf8Bom(text: string): Buffer {
  return Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text, 'utf8')]);
}

function encodeUtf16LeBom(text: string): Buffer {
  return Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]);
}

function encodeUtf16BeBom(text: string): Buffer {
  const le = Buffer.from(text, 'utf16le');
  const be = Buffer.allocUnsafe(le.length);
  for (let i = 0; i < le.length; i += 2) {
    be[i] = le[i + 1] ?? 0;
    be[i + 1] = le[i] ?? 0;
  }
  return Buffer.concat([Buffer.from([0xfe, 0xff]), be]);
}

function captureIo(overrides: Partial<CliIo> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const io: Partial<CliIo> = {
    stdout: (text) => out.push(text),
    stderr: (text) => err.push(text),
    env: {},
    isTty: false,
    ...overrides,
  };
  return { io, stdout: () => out.join(''), stderr: () => err.join('') };
}

function runSubprocess(
  args: readonly string[],
  options: { cwd?: string; stdin?: Buffer | string } = {},
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [BIN_TS, ...args], {
      cwd: options.cwd,
      env: { ...process.env, NO_COLOR: '1' },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const outChunks: Buffer[] = [];
    const errChunks: Buffer[] = [];
    child.stdout.on('data', (c: Buffer) => outChunks.push(c));
    child.stderr.on('data', (c: Buffer) => errChunks.push(c));
    child.on('error', reject);
    child.on('close', (code) => {
      resolve({
        code,
        stdout: Buffer.concat(outChunks).toString('utf8'),
        stderr: Buffer.concat(errChunks).toString('utf8'),
      });
    });
    if (options.stdin !== undefined) {
      child.stdin.write(options.stdin);
    }
    child.stdin.end();
  });
}

const tempDirs: string[] = [];
async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'crawlvet-f1a-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('readTextSafe BOM handling', () => {
  it('decodes plain UTF-8, UTF-8 BOM, UTF-16 LE BOM, and UTF-16 BE BOM cleanly', async () => {
    const sample = '{"hello":"café"}';
    expect(decodeTextBuffer(Buffer.from(sample, 'utf8'))).toBe(sample);
    expect(decodeTextBuffer(encodeUtf8Bom(sample))).toBe(sample);
    expect(decodeTextBuffer(encodeUtf16LeBom(sample))).toBe(sample);
    expect(decodeTextBuffer(encodeUtf16BeBom(sample))).toBe(sample);
    expect(decodeTextBuffer(new Uint8Array(encodeUtf8Bom(sample)))).toBe(sample);
    expect(stripLeadingBom(`\uFEFF${sample}`)).toBe(sample);
    expect(stripLeadingBom(sample)).toBe(sample);
    // Odd trailing byte in UTF-16 BE does not throw.
    expect(decodeTextBuffer(Buffer.from([0xfe, 0xff, 0x00, 0x61, 0x00]))).toBe('a');

    const dir = await makeTempDir();
    const u16Path = path.join(dir, 'u16.json');
    await writeFile(u16Path, encodeUtf16LeBom(sample));
    expect(await readTextSafe(u16Path)).toBe(sample);
  });

  it('parses BOM-encoded JSON reports, config, robots.txt, and ads.txt in subprocesses', {
    timeout: 20_000,
  }, async () => {
    const dir = await makeTempDir();
    const beforeJson = JSON.stringify(makeReport());
    const afterJson = JSON.stringify(makeReport({ 8: 'FAIL' }));
    const configJson = JSON.stringify({
      version: 1,
      policy: { failOn: 'fail' },
      ignore: [{ checkId: 8, reason: 'Planned ads.txt migration under test.' }],
    });
    const robotsTxt = 'User-agent: *\nAllow: /\nUser-agent: GPTBot\nDisallow: /\n';
    const adsTxt = 'google.com, pub-4829173056182947, DIRECT, f08c47fec0942fa0\n';

    const variants = [
      { tag: 'utf8bom', enc: encodeUtf8Bom },
      { tag: 'utf16le', enc: encodeUtf16LeBom },
      { tag: 'utf16be', enc: encodeUtf16BeBom },
    ] as const;

    for (const v of variants) {
      const beforePath = path.join(dir, `before-${v.tag}.json`);
      const afterPath = path.join(dir, `after-${v.tag}.json`);
      const configPath = path.join(dir, `config-${v.tag}.json`);
      const robotsPath = path.join(dir, `robots-${v.tag}.txt`);
      const adsPath = path.join(dir, `ads-${v.tag}.txt`);

      await writeFile(beforePath, v.enc(beforeJson));
      await writeFile(afterPath, v.enc(afterJson));
      await writeFile(configPath, v.enc(configJson));
      await writeFile(robotsPath, v.enc(robotsTxt));
      await writeFile(adsPath, v.enc(adsTxt));

      const diffSub = await runSubprocess([
        'diff',
        beforePath,
        afterPath,
        '--config',
        configPath,
        '--format',
        'json',
      ]);
      expect(diffSub.code, v.tag).toBe(0);
      expect(diffSub.stderr, v.tag).not.toContain('SyntaxError');
      expect((JSON.parse(diffSub.stdout) as { comparable: boolean }).comparable).toBe(true);

      const robotsSub = await runSubprocess(['robots', robotsPath, '--format', 'json']);
      expect(robotsSub.code, v.tag).toBe(0);
      expect((JSON.parse(robotsSub.stdout) as { ok: boolean }).ok).toBe(true);

      const adsSub = await runSubprocess(['ads', adsPath, '--format', 'json']);
      expect(adsSub.code, v.tag).toBe(0);
      expect((JSON.parse(adsSub.stdout) as { ok: boolean; direct: number }).direct).toBe(1);
    }

    // Stdin UTF-16 LE BOM (PowerShell 5.1 pipe)
    const stdinRobots = await runSubprocess(['robots', '-', '--format', 'json'], {
      stdin: encodeUtf16LeBom(robotsTxt),
    });
    expect(stdinRobots.code).toBe(0);
    expect((JSON.parse(stdinRobots.stdout) as { ok: boolean }).ok).toBe(true);
  });
});

describe('crawlvet init subcommand', () => {
  it('parses init flags and rejects invalid profile or positional args', () => {
    expect(parseArgs(['init'])).toEqual({
      ok: true,
      command: {
        kind: 'init',
        profile: 'auto',
        out: 'crawlvet.config.json',
        force: false,
        noColor: false,
        quiet: false,
      },
    });
    expect(parseArgs(['init', '--profile', 'saas', '--out', 'custom.json', '--force'])).toEqual({
      ok: true,
      command: {
        kind: 'init',
        profile: 'saas',
        out: 'custom.json',
        force: true,
        noColor: false,
        quiet: false,
      },
    });
    expect(parseArgs(['init', '--profile', 'invalid']).ok).toBe(false);
    expect(parseArgs(['init', 'unexpected']).ok).toBe(false);
  });

  it('generates valid configs for every profile, refuses overwrite without --force, overwrites with --force', {
    timeout: 15_000,
  }, async () => {
    const dir = await makeTempDir();
    for (const profile of ['auto', 'saas', 'publisher', 'docs', 'ci'] as const) {
      const outName = `cfg-${profile}.json`;
      const cap = captureIo({ cwd: dir });
      expect(await runCli(['init', '--profile', profile, '--out', outName], { io: cap.io })).toBe(
        0,
      );
      expect(cap.stdout()).toContain(outName);
      const raw = await readFile(path.join(dir, outName), 'utf8');
      expect(raw.includes('\r')).toBe(false);
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      expect(parsed['$schema']).toBe('./node_modules/crawlvet/schemas/config.v1.schema.json');
      expect(parsed['version']).toBe(1);
      expect(parsed['profile']).toBe(profile);
      const validated = validateConfig(parsed);
      expect(validated.ok, profile).toBe(true);
    }

    // Subprocess default file + overwrite refusal + --force overwrite + invalid profile.
    const first = await runSubprocess(['init'], { cwd: dir });
    expect(first.code).toBe(0);
    expect(existsSync(path.join(dir, 'crawlvet.config.json'))).toBe(true);

    const second = await runSubprocess(['init'], { cwd: dir });
    expect(second.code).toBe(2);
    expect(second.stderr).toContain('already exists');

    const forced = await runSubprocess(['init', '--profile', 'publisher', '--force', '-q'], {
      cwd: dir,
    });
    expect(forced.code).toBe(0);
    expect(forced.stdout).toBe('');
    const overwritten = JSON.parse(
      await readFile(path.join(dir, 'crawlvet.config.json'), 'utf8'),
    ) as { profile: string };
    expect(overwritten.profile).toBe('publisher');

    const bad = await runSubprocess(['init', '--profile', 'bogus'], { cwd: dir });
    expect(bad.code).toBe(2);
    expect(bad.stderr).toContain('Invalid value for --profile');

    const help = await runSubprocess(['help', 'init']);
    expect(help.code).toBe(0);
    expect(help.stdout).toContain('--force');
  });
});

describe('diff --config parity across formats', () => {
  it('surfaces ignored findings and raw evidence in pretty, markdown, and html while keeping json schema-compliant', async () => {
    const dir = await makeTempDir();
    const beforePath = path.join(dir, 'before.json');
    const afterPath = path.join(dir, 'after.json');
    const configPath = path.join(dir, 'crawlvet.config.json');

    await writeFile(beforePath, JSON.stringify(makeReport({}, { 8: ['ads.txt returned 200'] })));
    await writeFile(
      afterPath,
      JSON.stringify(makeReport({ 8: 'FAIL', 6: 'UNKNOWN' }, { 8: ['ads.txt returned 404'] })),
    );
    await writeFile(
      configPath,
      JSON.stringify({
        version: 1,
        ignore: [{ checkId: 8, reason: 'Planned CDN move for ads.txt this sprint.' }],
        policy: { failOn: 'regression', coverageLoss: 'warn' },
      }),
    );

    // pretty (fails exit 3 because check 6 is COVERAGE_LOST and not ignored)
    const pretty = captureIo({ cwd: dir });
    expect(await runCli(['diff', beforePath, afterPath], { io: pretty.io })).toBe(3);
    expect(pretty.stdout()).toContain('Policy');
    expect(pretty.stdout()).toContain(
      '[IGNORED] #8 (FAIL): Planned CDN move for ads.txt this sprint.',
    );
    expect(pretty.stdout()).toContain('before: ads.txt returned 200');
    expect(pretty.stdout()).toContain('after: ads.txt returned 404');
    expect(pretty.stdout()).toContain('[COVERAGE]');
    expect(pretty.stderr()).toContain('ignored check #8 (FAIL)');

    // markdown
    const md = captureIo({ cwd: dir });
    expect(
      await runCli(['diff', beforePath, afterPath, '--format', 'markdown'], { io: md.io }),
    ).toBe(3);
    expect(md.stdout()).toContain('## Policy');
    expect(md.stdout()).toContain('### Ignored findings');
    expect(md.stdout()).toContain('Planned CDN move for ads.txt this sprint.');
    expect(md.stdout()).toContain('ads.txt returned 404');
    expect(md.stdout()).toContain('### Coverage-loss warnings');

    // html
    const html = captureIo({ cwd: dir });
    expect(await runCli(['diff', beforePath, afterPath, '--format', 'html'], { io: html.io })).toBe(
      3,
    );
    expect(html.stdout()).toContain('id="sec-policy"');
    expect(html.stdout()).toContain('Planned CDN move for ads.txt this sprint.');
    expect(html.stdout()).toContain('ads.txt returned 404');
    expect(html.stdout()).toContain('Coverage-Loss Warnings');

    // json stays strictly diff.v1.schema.json compliant (no extra top-level policy key)
    const json = captureIo({ cwd: dir });
    expect(await runCli(['diff', beforePath, afterPath, '--format', 'json'], { io: json.io })).toBe(
      3,
    );
    const parsed = JSON.parse(json.stdout()) as Record<string, unknown>;
    expect(Object.hasOwn(parsed, 'policy')).toBe(false);
    const changes = parsed['changes'] as { checkId: number; to: string; classification: string }[];
    expect(changes.find((c) => c.checkId === 8)?.to).toBe('FAIL');
    expect(changes.find((c) => c.checkId === 8)?.classification).toBe('REGRESSION');
    expect(json.stderr()).toContain('ignored check #8 (FAIL)');
  });
});

describe('markdown injection hardening', () => {
  it('escapes pipes, backticks, backslashes, CR/LF, and HTML tags across cells, code spans, and headings', () => {
    expect(mdCell('a|b`c\\d\re\nf<script>alert(1)</script>')).toBe(
      'a\\|b\\`c\\\\d e f&lt;script&gt;alert(1)&lt;/script&gt;',
    );
    expect(mdCell('![x](https://evil.example/p) [spoof](https://evil.example)')).toBe(
      '!\\[x\\](https://evil.example/p) \\[spoof\\](https://evil.example)',
    );

    const payload = 'evil|<script>alert(1)</script>`\r\n## injected';
    const reportMd = renderMarkdownReport({
      checkSetVersion: 'v3',
      target: `https://example.com/${payload}`,
      requestedProfile: 'auto',
      effectiveProfile: 'saas',
      results: [
        {
          id: 1,
          key: 'homepage-https',
          title: payload,
          domain: `C|${payload}`,
          domainCode: 'C',
          status: 'FAIL',
          evidence: `<img src=x onerror=alert(1)>|${payload}`,
        },
      ],
      bots: [{ bot: `GPTBot|${payload}`, group: 'AI Training', decision: 'block' }],
      llmsTxt: { status: `soft_404|${payload}`, title: payload, linkCount: 1 },
      requestsUsed: 1,
      maxRequests: 10,
    });
    expect(reportMd).not.toContain('<script>');
    expect(reportMd).not.toContain('<img src=x');
    expect(reportMd).not.toContain('\r');
    expect(reportMd).not.toContain('\n## injected');
    expect(reportMd).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');

    const diffMd = renderMarkdownDiff({
      label: payload,
      comparable: false,
      reason: payload,
      domain: `example.com|${payload}`,
      beforeCheckedAt: '2026-01-01T00:00:00Z',
      afterCheckedAt: '2026-01-02T00:00:00Z',
      entries: [
        {
          id: 1,
          key: 'homepage-https',
          title: payload,
          before: 'PASS',
          after: 'FAIL',
          kind: 'REGRESSION',
          message: payload,
        },
      ],
      pageChanges: [],
      botChanges: [],
      counts: {
        regression: 1,
        improvement: 0,
        coverageLost: 0,
        coverageGained: 0,
        notComparable: 0,
        unchanged: 0,
        other: 0,
        total: 1,
        changes: 1,
      },
    });
    expect(diffMd).not.toContain('<script>');
    expect(diffMd).not.toContain('\r');
    expect(diffMd).not.toContain('\n## injected');
    expect(diffMd).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });
});

describe('dist/sdk.d.ts bundle hygiene', () => {
  it('ships self-contained LF-only declarations with zero internal @crawlvet/ leaks', () => {
    const dtsPath = path.resolve(HERE, '..', 'dist', 'sdk.d.ts');
    if (!existsSync(dtsPath)) {
      return;
    }
    const text = readFileSync(dtsPath, 'utf8');
    expect(text.length).toBeGreaterThan(1000);
    expect(text.includes('\r')).toBe(false);
    expect(text.includes('@crawlvet/')).toBe(false);
    expect(/^\s*import\s+.*from\s+['"]/m.test(text)).toBe(false);
    expect(/^\s*export\s+.*from\s+['"]/m.test(text)).toBe(false);
    expect(text.includes('/// <reference')).toBe(false);
    expect(text.includes('body: Buffer;')).toBe(false);
    expect(/\burl:\s*URL\b/.test(text)).toBe(false);
    expect(text).toContain('interface SdkUrlLike');
    expect(text).toContain('Permit checks against loopback targets');
  });
});

describe('check --config --format html policy summary & readTextSafe byte caps', () => {
  it('embeds sec-policy in check HTML without mutating raw check statuses', async () => {
    const dir = await makeTempDir();
    const configPath = path.join(dir, 'crawlvet.config.json');
    await writeFile(
      configPath,
      JSON.stringify({
        version: 1,
        ignore: [{ checkId: 8, reason: 'Planned ads.txt rollout next week.' }],
        policy: { failOn: 'fail' },
      }),
    );
    const report = makeReport({ 8: 'FAIL' }, { 8: ['ads.txt returned 404'] });
    const htmlIo = captureIo({ cwd: dir });
    const deps = {
      checkTarget: async () => report,
    };
    const exit = await runCli(
      ['check', 'https://example.com', '--config', configPath, '--format', 'html'],
      { io: htmlIo.io, deps },
    );
    expect(exit).toBe(0);
    expect(htmlIo.stdout()).toContain('<section aria-labelledby="sec-policy">');
    expect(htmlIo.stdout()).toContain('id="sec-policy"');
    expect(htmlIo.stdout()).toContain('Planned ads.txt rollout next week.');
    expect(report.results.find((r) => r.id === 8)?.status).toBe('FAIL');
  });

  it('fails fast when a file exceeds maxBytes in readTextSafe', async () => {
    const dir = await makeTempDir();
    const bigFile = path.join(dir, 'big.txt');
    await writeFile(bigFile, 'x'.repeat(2048));
    await expect(readTextSafe(bigFile, 1024)).rejects.toThrow(/exceeds maximum allowed size/);
    expect((await readTextSafe(bigFile, 2048)).length).toBe(2048);
  });
});

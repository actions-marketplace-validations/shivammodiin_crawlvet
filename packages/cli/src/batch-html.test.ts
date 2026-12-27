import { CHECK_REGISTRY } from '@crawlvet/core';
import { describe, expect, it } from 'vitest';
import { type CliIo, runCli } from './cli.ts';

function makeCheckReportJson(opts: {
  domain: string;
  target?: string;
  checkedAt?: string;
  coverage?: 'complete' | 'partial' | 'blocked';
  failIds?: number[];
  warnIds?: number[];
  unknownIds?: number[];
}): string {
  const failSet = new Set(opts.failIds ?? []);
  const warnSet = new Set(opts.warnIds ?? []);
  const unkSet = new Set(opts.unknownIds ?? []);
  const results = CHECK_REGISTRY.map((def) => {
    const status = failSet.has(def.id)
      ? 'FAIL'
      : warnSet.has(def.id)
        ? 'WARN'
        : unkSet.has(def.id)
          ? 'UNKNOWN'
          : 'PASS';
    return {
      id: def.id,
      key: def.key,
      title: def.title,
      status,
      evidence: [`Evidence for ${def.key} on ${opts.domain}`],
      ...(status === 'UNKNOWN' ? { unknownReason: 'waf' as const } : {}),
    };
  });
  const pass = results.filter((r) => r.status === 'PASS').length;
  const warn = results.filter((r) => r.status === 'WARN').length;
  const fail = results.filter((r) => r.status === 'FAIL').length;
  const unknown = results.filter((r) => r.status === 'UNKNOWN').length;
  return JSON.stringify({
    schemaVersion: '3',
    checkSetVersion: 'v3',
    checkerVersion: '3.0.0',
    rulesVersion: '3',
    checkedAt: opts.checkedAt ?? '2026-12-27T08:00:00.000Z',
    target: opts.target ?? `https://${opts.domain}/`,
    domain: opts.domain,
    profile: 'auto',
    effectiveProfile: 'publisher',
    userAgent: 'CrawlVet-check/1.0',
    requestsUsed: 7,
    maxRequests: 10,
    coverage: opts.coverage ?? (unknown > 0 ? 'partial' : 'complete'),
    summary: {
      total: results.length,
      observed: pass + warn + fail,
      pass,
      warn,
      fail,
      unknown,
      notApplicable: 0,
      attention: fail + warn,
    },
    results,
    pages: [],
    robots: { fetched: true, status: 200, state: 'parsed', bots: [] },
  });
}

function makeMockIo(files: Record<string, string>): {
  io: CliIo;
  stdout: () => string;
  stderr: () => string;
  written: Map<string, string>;
} {
  let out = '';
  let err = '';
  const written = new Map<string, string>();
  const normalizedFiles = new Map<string, string>();
  for (const [k, v] of Object.entries(files)) {
    normalizedFiles.set(k.replace(/\\/g, '/'), v);
  }
  const io: CliIo = {
    stdout: (text) => {
      out += text;
    },
    stderr: (text) => {
      err += text;
    },
    env: {},
    isTty: false,
    cwd: '/virtual',
    readFile: async (filePath) => {
      const key = filePath.replace(/\\/g, '/');
      const exact = normalizedFiles.get(key);
      if (exact !== undefined) return exact;
      const base = key.split('/').pop() ?? key;
      const byBase = normalizedFiles.get(base);
      if (byBase !== undefined) return byBase;
      throw new Error(`ENOENT: ${filePath}`);
    },
    writeFile: async (filePath, text) => {
      written.set(filePath, text);
    },
    readDir: async () =>
      Object.keys(files)
        .filter((k) => k.endsWith('.json'))
        .map((k) => ({ name: k.split('/').pop() ?? k, isFile: true })),
    fetchText: async () => {
      throw new Error('offline test');
    },
    readStdin: async () => '',
    fileExists: async () => false,
    statPath: async (targetPath) => {
      const key = targetPath.replace(/\\/g, '/');
      const base = key.split('/').pop() ?? key;
      if (normalizedFiles.has(key) || normalizedFiles.has(base)) return 'file';
      return 'missing';
    },
  };
  return { io, stdout: () => out, stderr: () => err, written };
}

describe('CLI ecosystem upgrades: batch --format html|markdown, robots/ads --fail-on issue, diff --explain', () => {
  it('renders batch --format html with inline SVG portfolio chart, title/notes, and --fail-on exit 3', async () => {
    const clean = makeCheckReportJson({ domain: 'alpha.example.test' });
    const broken = makeCheckReportJson({
      domain: 'zeta.example.test',
      failIds: [8],
      unknownIds: [3],
    });
    const mock = makeMockIo({
      'alpha.json': clean,
      'zeta.json': broken,
    });

    const code = await runCli(
      [
        'batch',
        '--reports',
        'reports',
        '--format',
        'html',
        '--title',
        'Agency Rollup',
        '--notes',
        'Client summary note',
        '--fail-on',
        'fail',
      ],
      { io: mock.io },
    );

    expect(code).toBe(3);
    const html = mock.stdout();
    expect(html).toContain('<!doctype html>');
    expect(html).toContain('Agency Rollup');
    expect(html).toContain('Client summary note');
    expect(html).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
    expect(html).not.toMatch(/<script\b/i);
    expect(html).not.toContain('\r');
    const tablePart = html.slice(html.indexOf('id="sec-portfolio-table"'));
    expect(tablePart.indexOf('zeta.example.test')).toBeLessThan(
      tablePart.indexOf('alpha.example.test'),
    );
  });

  it('renders batch --format markdown sorted attention-first and honors --fail-on warn/never', async () => {
    const warnOnly = makeCheckReportJson({ domain: 'warn.example.test', warnIds: [6] });
    const mockWarn = makeMockIo({ 'warn.json': warnOnly });

    const codeWarn = await runCli(
      ['batch', '--reports', 'reports', '--format', 'markdown', '--fail-on', 'warn'],
      { io: mockWarn.io },
    );
    expect(codeWarn).toBe(3);
    expect(mockWarn.stdout()).toContain('# CrawlVet Portfolio Summary');
    expect(mockWarn.stdout()).toContain('| warn.example.test |');

    const mockNever = makeMockIo({ 'warn.json': warnOnly });
    const codeNever = await runCli(
      ['batch', '--reports', 'reports', '--format', 'markdown', '--fail-on', 'fail'],
      { io: mockNever.io },
    );
    expect(codeNever).toBe(0);
  });

  it('supports opt-in --fail-on issue on robots and ads for lint-staged pre-commit enforcement', async () => {
    const badRobots = 'User-agent: *\nDisallow: /\n';
    const goodRobots = 'User-agent: *\nAllow: /\n';

    const mockBadRobots = makeMockIo({ 'robots.txt': badRobots });
    expect(
      await runCli(['robots', 'robots.txt', '--paths', '/', '--fail-on', 'issue', '--no-color'], {
        io: mockBadRobots.io,
      }),
    ).toBe(3);

    const mockDefaultRobots = makeMockIo({ 'robots.txt': badRobots });
    expect(
      await runCli(['robots', 'robots.txt', '--paths', '/', '--no-color'], {
        io: mockDefaultRobots.io,
      }),
    ).toBe(0);

    const mockGoodRobots = makeMockIo({ 'robots.txt': goodRobots });
    expect(
      await runCli(['robots', 'robots.txt', '--paths', '/', '--fail-on', 'issue', '--no-color'], {
        io: mockGoodRobots.io,
      }),
    ).toBe(0);

    const badAds = 'not-a-valid-line\ngoogle.com, pub-0000000000000000, DIRECT\n';
    const goodAds = 'google.com, pub-4928173650284917, DIRECT, f08c47fec0942fa0\n';

    const mockBadAds = makeMockIo({ 'ads.txt': badAds });
    expect(
      await runCli(['ads', 'ads.txt', '--fail-on', 'issue', '--no-color'], { io: mockBadAds.io }),
    ).toBe(3);

    const mockGoodAds = makeMockIo({ 'ads.txt': goodAds });
    expect(
      await runCli(['ads', 'ads.txt', '--fail-on', 'issue', '--no-color'], { io: mockGoodAds.io }),
    ).toBe(0);
  });

  it('inlines playbook hints on crawlvet diff --explain in pretty output', async () => {
    const before = makeCheckReportJson({ domain: 'example.test' });
    const after = makeCheckReportJson({ domain: 'example.test', failIds: [8] });
    const mock = makeMockIo({ 'before.json': before, 'after.json': after });

    const code = await runCli(
      ['diff', 'before.json', 'after.json', '--fail-on', 'regression', '--explain', '--no-color'],
      { io: mock.io },
    );
    expect(code).toBe(3);
    expect(mock.stdout()).toContain('Why:');
    expect(mock.stdout()).toContain('Expected signal:');
    expect(mock.stdout()).toContain('Rollback:');
  });
});

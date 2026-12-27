import { createServer } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkTarget } from './check-domain.ts';
import { createFetcher } from './fetcher.ts';
import type { CheckReport } from './report.ts';

const LONG_TEXT =
  'Local preview content with plenty of visible text so it is not mistaken for an app shell. '.repeat(
    4,
  );
const FULL_META =
  '<title>Preview</title><meta name="description" content="Local preview"><meta property="og:title" content="Preview"><meta property="og:image" content="http://127.0.0.1/preview.jpg"><script type="application/ld+json">{"@context":"https://schema.org","@type":"Article"}</script>';

function previewPage(url: string, extraHead = ''): string {
  return `<!doctype html><html><head><link rel="canonical" href="${url}">${extraHead}${FULL_META}</head><body><article>${LONG_TEXT}</article></body></html>`;
}

let port = 0;
let server: ReturnType<typeof createServer>;

const NOW = () => Date.parse('2026-12-01T00:00:00Z');

beforeAll(async () => {
  server = createServer((req, res) => {
    const origin = `http://127.0.0.1:${port}`;
    const path = (req.url ?? '/').split('?')[0];
    const html = { 'content-type': 'text/html; charset=utf-8' };
    if (path === '/robots.txt') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('User-agent: *\nAllow: /\n');
      return;
    }
    if (path === '/sitemap.xml') {
      res.writeHead(200, { 'content-type': 'application/xml' });
      res.end(
        `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${origin}/blog/post</loc></url><url><loc>${origin}/blog/other</loc></url></urlset>`,
      );
      return;
    }
    if (path === '/ads.txt') {
      res.writeHead(404, html);
      res.end('not found');
      return;
    }
    if (path === '/llms.txt') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end(`# Local Preview\n\n- [Docs](${origin}/docs)\n`);
      return;
    }
    if (path === '/blog/post') {
      res.writeHead(200, html);
      res.end(
        previewPage(
          `${origin}/blog/post`,
          '<link rel="alternate" type="text/markdown" href="/llms.txt">',
        ),
      );
      return;
    }
    if (path === '/blog/other') {
      res.writeHead(200, html);
      res.end(previewPage(`${origin}/blog/other`));
      return;
    }
    if (path === '/redirect-meta') {
      res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data/' });
      res.end();
      return;
    }
    if (path === '/redirect-public') {
      res.writeHead(302, { location: 'https://example.com/leaked' });
      res.end();
      return;
    }
    res.writeHead(404, html);
    res.end('not found');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  port = address.port;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) =>
    server.close((err) => (err ? reject(err) : resolve())),
  );
});

function byId(report: CheckReport, id: number) {
  const result = report.results.find((r) => r.id === id);
  if (!result) throw new Error(`no check ${id}`);
  return result;
}

describe('allowLocal: true — loopback local preview end-to-end', () => {
  it('checks a localhost page URL over http with no FAILs and probe/HSTS checks N/A', async () => {
    const target = `http://127.0.0.1:${port}/blog/post`;
    const report = await checkTarget(target, {
      allowLocal: true,
      profile: 'ci',
      now: NOW,
      fetcherDeps: { sleep: async () => {} },
    });

    expect(report.target).toBe(target);
    expect(report.domain).toBe('127.0.0.1');
    expect(report.targetPath).toBe('/blog/post');
    expect(report.effectiveProfile).toBe('ci');
    expect(report.observationMode).toBe('local');
    expect(report.results).toHaveLength(20);
    expect(report.results.filter((r) => r.status === 'FAIL')).toEqual([]);
    expect(report.requestsUsed).toBe(6);
    expect(report.requestsUsed).toBeLessThanOrEqual(10);

    expect(byId(report, 1).status).toBe('PASS');
    expect(byId(report, 2).status).toBe('NOT_APPLICABLE');
    expect(byId(report, 2).evidence.join(' ')).toMatch(/loopback target/i);
    expect(byId(report, 13).status).toBe('NOT_APPLICABLE');
    expect(byId(report, 14).status).toBe('PASS');
    expect(byId(report, 15).status).toBe('PASS');
    expect(byId(report, 17).status).toBe('PASS');
    expect(byId(report, 20).status).toBe('PASS');
    expect(byId(report, 8).status).toBe('NOT_APPLICABLE');

    // Real socket timing was measured and passed to check 18.
    expect(typeof report.timing?.serverTtfbMs).toBe('number');
    expect(typeof report.timing?.totalTtfbMs).toBe('number');
    expect(report.pages[0]?.requested).toBe(target);
    expect(report.pages[0]?.timing?.serverTtfbMs).toBeTypeOf('number');
    expect(byId(report, 18).status).not.toBe('FAIL');

    // Site-level files were derived from the origin (http://127.0.0.1:<port>).
    expect(report.robots.fetched).toBe(true);
    expect(report.robots.state).toBe('parsed');
    expect(report.robots.bots).toHaveLength(10);
    expect(report.robots.bots?.every((b) => b.allowedHome === true)).toBe(true);
    expect(report.llmsTxt).toMatchObject({
      checked: true,
      status: 'valid_markdown',
      httpStatus: 200,
      title: 'Local Preview',
      linkCount: 1,
      linkedFromHome: true,
    });
    expect(report.pages.map((p) => p.requested)).toContain(`http://127.0.0.1:${port}/blog/other`);
  });

  it('strict default (allowLocal false) rejects 127.0.0.1 with SSRF and makes zero requests', async () => {
    const target = `http://127.0.0.1:${port}/blog/post`;
    const report = await checkTarget(target, { now: NOW, fetcherDeps: { sleep: async () => {} } });
    expect(report.requestsUsed).toBe(0);
    expect(report.coverage).toBe('unreachable');
    expect(byId(report, 1).status).toBe('UNKNOWN');
    expect(byId(report, 1).unknownReason).toBe('ssrf');
    expect(byId(report, 4).status).toBe('UNKNOWN');
    expect(byId(report, 4).unknownReason).toBe('ssrf');
    expect(report.summary.warn).toBe(0);
    expect(report.summary.fail).toBe(0);
    expect(report.pages[0]?.fetched).toBe(false);
  });

  it('still blocks a loopback redirect to the metadata endpoint even with allowLocal true', async () => {
    const target = `http://127.0.0.1:${port}/redirect-meta`;
    const report = await checkTarget(target, {
      allowLocal: true,
      maxPages: 0,
      now: NOW,
      fetcherDeps: { sleep: async () => {} },
    });
    expect(byId(report, 1).status).toBe('UNKNOWN');
    expect(byId(report, 1).unknownReason).toBe('ssrf');
    expect(report.coverage).toBe('unreachable');
    // robots.txt, the rejected primary request, ads.txt, sitemap.xml and llms.txt only.
    expect(report.requestsUsed).toBe(5);
    expect(report.llmsTxt.status).toBe('valid_markdown');
  });

  it('blocks a loopback redirect out to a public cross-origin host when allowLocal is true', async () => {
    const target = `http://127.0.0.1:${port}/redirect-public`;
    const report = await checkTarget(target, {
      allowLocal: true,
      maxPages: 0,
      now: NOW,
      fetcherDeps: { sleep: async () => {} },
    });
    expect(byId(report, 1).status).toBe('UNKNOWN');
    expect(byId(report, 1).unknownReason).toBe('ssrf');
    expect(byId(report, 1).evidence.join(' ')).toMatch(/local scope/i);
    expect(report.coverage).toBe('unreachable');
  });

  it('checks http://localhost:<port>/ end-to-end under Node 24 autoSelectFamily', async () => {
    const target = `http://localhost:${port}/blog/post`;
    const report = await checkTarget(target, {
      allowLocal: true,
      profile: 'ci',
      now: NOW,
      fetcherDeps: {
        sleep: async () => {},
        resolver: async () => [
          { address: '::1', family: 6 },
          { address: '127.0.0.1', family: 4 },
        ],
      },
    });
    expect(report.coverage).toBe('partial');
    expect(report.results.filter((r) => r.status === 'FAIL')).toEqual([]);
    expect(byId(report, 1).status).toBe('PASS');
    expect(report.robots.fetched).toBe(true);
    expect(report.pages[0]?.fetched).toBe(true);
    expect(report.pages[0]?.status).toBe(200);
  });

  it('blocks a public-to-loopback redirect even when createFetcher has allowLocal true', async () => {
    const calls: string[] = [];
    const fetcher = createFetcher({
      allowLocal: true,
      sleep: async () => {},
      resolver: async () => [{ address: '93.184.216.34', family: 4 }],
      transport: async (url) => {
        calls.push(url.toString());
        return {
          status: 302,
          headers: { location: `http://127.0.0.1:${port}/blog/post` },
          body: Buffer.alloc(0),
          truncated: false,
        };
      },
    });
    const res = await fetcher.fetch('https://example.com/', { kind: 'html' });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe('ssrf');
    }
    expect(calls).toEqual(['https://example.com/']);
  });
});

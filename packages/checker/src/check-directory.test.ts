import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CHECK_COUNT, CHECK_IDS } from '@crawlvet/core';
import { afterEach, describe, expect, it } from 'vitest';
import { compareReports } from '../../diff/src/diff.ts';
import { checkDirectory } from './check-directory.ts';
import type { CheckReport } from './report.ts';

const LONG_TEXT =
  'This is a static build content page with plenty of prose so it is not treated as an empty JavaScript app shell. '.repeat(
    4,
  );

const FULL_META = (base: string, path: string, extra = '') =>
  [
    `<title>Page ${path}</title>`,
    `<meta name="description" content="Description for ${path}">`,
    `<meta property="og:title" content="Page ${path}">`,
    `<meta property="og:image" content="${base}/og.png">`,
    `<link rel="canonical" href="${base}${path}">`,
    '<script type="application/ld+json">{"@context":"https://schema.org","@type":"Article"}</script>',
    extra,
  ].join('');

function htmlDoc(head: string, body = `<article>${LONG_TEXT}</article>`): string {
  return `<!doctype html><html><head>${head}</head><body>${body}</body></html>`;
}

function byId(report: CheckReport, id: number) {
  const found = report.results.find((r) => r.id === id);
  if (!found) throw new Error(`missing check ${id}`);
  return found;
}

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

describe('checkDirectory — offline static build auditing (local-files)', () => {
  it('audits a clean static site offline with 0 requests, network checks N/A, /llms.txt, and robots traces', async () => {
    const dir = await makeTempDir('crawlvet-clean-');
    const base = 'https://static.example.com';

    await writeFile(
      join(dir, 'robots.txt'),
      `User-agent: *\nAllow: /\nSitemap: ${base}/sitemap.xml\n`,
    );
    await writeFile(
      join(dir, 'sitemap.xml'),
      `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${base}/about/</loc></url></urlset>`,
    );
    await writeFile(
      join(dir, 'llms.txt'),
      `# Static Docs\n\n- [About](${base}/about/)\n- [Guide](${base}/guide/)\n`,
    );
    await writeFile(
      join(dir, 'index.html'),
      htmlDoc(
        FULL_META(
          base,
          '/',
          '<link rel="alternate" type="text/markdown" href="/llms.txt"><script>gtag("config","G-STATIC1234")</script>',
        ),
      ),
    );
    await mkdir(join(dir, 'about'), { recursive: true });
    await writeFile(
      join(dir, 'about', 'index.html'),
      htmlDoc(FULL_META(base, '/about/', '<script>gtag("config","G-STATIC1234")</script>')),
    );

    const report = await checkDirectory(dir, {
      baseUrl: base,
      now: () => Date.parse('2026-12-27T00:00:00Z'),
    });

    expect(report.observationMode).toBe('local-files');
    expect(report.requestsUsed).toBe(0);
    expect(report.maxRequests).toBe(10);
    expect(report.domain).toBe('static.example.com');
    expect(report.target).toBe(`${base}/`);
    expect(report.results).toHaveLength(CHECK_COUNT);
    expect(report.results.map((r) => r.id)).toEqual(CHECK_IDS);
    expect(report.summary.total).toBe(20);

    for (const id of [1, 2, 13, 14, 18]) {
      const check = byId(report, id);
      expect(check.status, `check ${id}`).toBe('NOT_APPLICABLE');
      expect(check.evidence).toEqual([
        'static-directory mode (local-files): live HTTP transport/headers not observed',
      ]);
    }

    expect(byId(report, 3).status).toBe('PASS');
    expect(byId(report, 4).status).toBe('PASS');
    expect(byId(report, 5).status).toBe('PASS');
    expect(byId(report, 6).status).toBe('PASS');
    expect(byId(report, 7).status).toBe('PASS');
    expect(byId(report, 15).status).toBe('PASS');
    expect(byId(report, 17).status).toBe('PASS');
    expect(byId(report, 20).status).toBe('PASS');

    expect(report.robots.traces).toHaveLength(10);
    expect(report.llmsTxt).toMatchObject({
      checked: true,
      status: 'valid_markdown',
      httpStatus: 200,
      title: 'Static Docs',
      linkCount: 2,
      linkedFromHome: true,
    });
  });

  it('catches accidental noindex, crawling traps, and broken canonicals in built HTML', async () => {
    const dir = await makeTempDir('crawlvet-broken-');
    const base = 'https://broken.example.com';

    await writeFile(join(dir, 'robots.txt'), 'User-agent: Googlebot\nDisallow: /secret/\n');
    await writeFile(join(dir, 'index.html'), htmlDoc(FULL_META(base, '/')));
    await mkdir(join(dir, 'secret'), { recursive: true });
    await writeFile(
      join(dir, 'secret', 'index.html'),
      htmlDoc(
        `<meta name="robots" content="noindex"><link rel="canonical" href="https://broken.example.com/a"><link rel="canonical" href="https://broken.example.com/b">${FULL_META(base, '/secret/').replace(/<link rel="canonical"[^>]*>/, '')}`,
      ),
    );

    const report = await checkDirectory(dir, {
      baseUrl: base,
      criticalPaths: ['/secret/'],
      now: () => Date.parse('2026-12-27T00:00:00Z'),
    });

    expect(byId(report, 6).status).toBe('WARN');
    expect(byId(report, 6).evidence.join(' ')).toContain('robots_txt_blocks_noindex');
    expect(byId(report, 15).status).toBe('FAIL');
    const secretPage = report.pages.find((p) => p.requested === `${base}/secret/`);
    expect(secretPage?.hasNoindex).toBe(true);
    expect(secretPage?.robotsConflicts?.some((c) => c.kind === 'robots_txt_blocks_noindex')).toBe(
      true,
    );
  });

  it('verifies ads.txt seller records and publisher profile cleanly offline', async () => {
    const dir = await makeTempDir('crawlvet-pub-');
    const base = 'https://pub.example.com';
    const pubId = 'ca-pub-4827391056283714';

    await writeFile(
      join(dir, 'robots.txt'),
      `User-agent: *\nAllow: /\nSitemap: ${base}/sitemap.xml\n`,
    );
    await writeFile(
      join(dir, 'ads.txt'),
      'google.com, pub-4827391056283714, DIRECT, f08c47fec0942fa0\n',
    );
    await writeFile(
      join(dir, 'sitemap.xml'),
      `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${base}/post/</loc></url></urlset>`,
    );
    const publisherTags = `<script src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${pubId}"></script><script src="https://cdn.cookielaw.org/consent.js"></script><script>gtag("config","G-PUB1234567")</script>`;
    await writeFile(join(dir, 'index.html'), htmlDoc(FULL_META(base, '/', publisherTags)));
    await mkdir(join(dir, 'post'), { recursive: true });
    await writeFile(
      join(dir, 'post', 'index.html'),
      htmlDoc(FULL_META(base, '/post/', publisherTags)),
    );

    const report = await checkDirectory(dir, {
      baseUrl: base,
      now: () => Date.parse('2026-12-27T00:00:00Z'),
    });

    expect(report.effectiveProfile).toBe('publisher');
    expect(report.coverage).toBe('complete');
    expect(byId(report, 8).status).toBe('PASS');
    expect(byId(report, 9).status).toBe('PASS');
    expect(byId(report, 16).status).toBe('PASS');
    expect(byId(report, 19).status).toBe('PASS');
    expect(report.adsTxt).toMatchObject({
      fetched: true,
      present: true,
      status: 200,
      recordCount: 1,
      issueCount: 0,
    });
  });

  it('rejects symlink escapes outside the target directory without leaking external content', async () => {
    const parent = await makeTempDir('crawlvet-symlink-');
    const siteDir = join(parent, 'dist');
    const outsideDir = join(parent, 'outside');
    await mkdir(siteDir, { recursive: true });
    await mkdir(outsideDir, { recursive: true });
    await writeFile(
      join(outsideDir, 'index.html'),
      htmlDoc('<meta name="robots" content="noindex"><title>SECRET_OUTSIDE_FILE</title>'),
    );
    await writeFile(
      join(siteDir, 'index.html'),
      htmlDoc(FULL_META('https://safe.example.com', '/')),
    );

    // Directory junctions work without elevated privileges on Windows and behave like symlinks on POSIX.
    await symlink(
      outsideDir,
      join(siteDir, 'escape'),
      process.platform === 'win32' ? 'junction' : 'dir',
    );

    const report = await checkDirectory(siteDir, {
      baseUrl: 'https://safe.example.com',
      criticalPaths: ['/escape/'],
      now: () => Date.parse('2026-12-27T00:00:00Z'),
    });

    const escapedPage = report.pages.find(
      (p) => p.requested === 'https://safe.example.com/escape/',
    );
    expect(escapedPage?.fetched).toBe(false);
    expect(escapedPage?.hasNoindex).toBeUndefined();
    expect(JSON.stringify(report)).not.toContain('SECRET_OUTSIDE_FILE');
  });

  it('throws a clear error when dirPath does not exist or is a regular file', async () => {
    const dir = await makeTempDir('crawlvet-err-');
    const filePath = join(dir, 'not-a-dir.txt');
    await writeFile(filePath, 'hello');

    await expect(checkDirectory(join(dir, 'does-not-exist'))).rejects.toThrow(/does not exist/i);
    await expect(checkDirectory(filePath)).rejects.toThrow(/not a directory/i);
  });

  it('supports comparing two local-files reports and refuses local-files vs public in compareReports', async () => {
    const beforeDir = await makeTempDir('crawlvet-before-');
    const afterDir = await makeTempDir('crawlvet-after-');
    const base = 'https://diffsite.example.com';

    await writeFile(join(beforeDir, 'index.html'), htmlDoc(FULL_META(base, '/')));
    await writeFile(
      join(afterDir, 'index.html'),
      htmlDoc(`<meta name="robots" content="noindex">${FULL_META(base, '/')}`),
    );

    const before = await checkDirectory(beforeDir, {
      baseUrl: base,
      now: () => Date.parse('2026-12-26T00:00:00Z'),
    });
    const after = await checkDirectory(afterDir, {
      baseUrl: base,
      now: () => Date.parse('2026-12-27T00:00:00Z'),
    });

    const localDiff = compareReports(before, after);
    expect(localDiff.comparable).toBe(true);
    expect(localDiff.reason).toBe('COMPARABLE');
    expect(localDiff.changes.find((c) => c.checkId === 6)?.classification).toBe('REGRESSION');

    const publicReport: CheckReport = { ...before, observationMode: 'public' };
    const modeMismatch = compareReports(after, publicReport);
    expect(modeMismatch.comparable).toBe(false);
    expect(modeMismatch.reason).toBe('OBSERVATION_MODE_MISMATCH');
  });
});

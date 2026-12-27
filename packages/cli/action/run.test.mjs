import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { sanitizeOutputValue, sanitizeSummary } from './sanitize.mjs';

const execFileAsync = promisify(execFile);
const actionDir = path.dirname(fileURLToPath(import.meta.url));
const bundledRunner = path.join(actionDir, 'dist', 'run.mjs');

function parseGithubOutputs(raw) {
  assert.equal(raw.includes('\r'), false, 'GITHUB_OUTPUT must not contain CR bytes');
  const map = new Map();
  for (const line of raw.split('\n')) {
    if (line === '') {
      continue;
    }
    const idx = line.indexOf('=');
    assert.ok(idx > 0, `Invalid GITHUB_OUTPUT line: ${JSON.stringify(line)}`);
    map.set(line.slice(0, idx), line.slice(idx + 1));
  }
  return map;
}

function assertNoDangerousSummaryTokens(summary, context) {
  assert.equal(summary.includes('\r'), false, `${context}: CR byte leaked`);
  assert.equal(summary.includes('\0'), false, `${context}: NUL byte leaked`);
  assert.equal(summary.includes('\uFEFF'), false, `${context}: BOM leaked`);
  assert.equal(/<script\b/i.test(summary), false, `${context}: raw <script leaked`);
  assert.equal(/<\/script/i.test(summary), false, `${context}: raw </script leaked`);
  assert.equal(/<img\b/i.test(summary), false, `${context}: raw <img leaked`);
  assert.equal(/<details\s/i.test(summary), false, `${context}: attributed <details leaked`);
  assert.equal(/<summary\s/i.test(summary), false, `${context}: attributed <summary leaked`);
  for (const line of summary.split('\n')) {
    assert.equal(
      /^\s*::/.test(line),
      false,
      `${context}: unescaped line-leading workflow command in ${JSON.stringify(line)}`,
    );
  }
}

test('sanitizeSummary preserves legitimate CrawlVet Markdown while neutralizing injections', () => {
  const input = [
    '# CrawlVet Report \u2014 https://example.com/?x=1 | <script>alert(1)</script> `h`',
    '::error::forged',
    '  \uFEFF::set-output name=pwn::1\r::add-mask::secret',
    '',
    '| Metric | Value |',
    '| --- | --- |',
    '| Target | `https://example.com` |',
    '| 1 | `robots-txt` Title `bad` | **FAIL** | Ev \\| <img src=x onerror=1> `ev` |',
    '',
    'Status: `FOUND` \u2014 "Evil | <script>x</script> `s`"',
    '**Not comparable:** diff | <script>y</script> `r`',
    'Domain: `example.com | <script>z</script> `d``',
    'Before: `2026-01-01 | <a>` \u2192 After: `2026-01-02 | `b``',
    '',
    '<details>',
    '<summary>Full results (36 checks)</summary>',
    '<details open ontoggle=alert(1)>',
    '<summary><script>alert(1)</script></summary>',
    '</details>\0',
  ].join('\n');

  const out = sanitizeSummary(input);
  assertNoDangerousSummaryTokens(out, 'unit');

  // Heading escapes |, `, <, >
  assert.ok(
    out.includes(
      '# CrawlVet Report \u2014 https://example.com/?x=1 \\| &lt;script&gt;alert(1)&lt;/script&gt; &#96;h&#96;',
    ),
  );
  // Workflow commands escaped even after whitespace, BOM, or bare CR
  assert.ok(out.includes('\\::error::forged'));
  assert.ok(out.includes('  \\::set-output name=pwn::1'));
  assert.ok(out.includes('\\::add-mask::secret'));
  // Legitimate table headers, outer code spans, and leading check key preserved
  assert.ok(out.includes('| Metric | Value |'));
  assert.ok(out.includes('| --- | --- |'));
  assert.ok(out.includes('| Target | `https://example.com` |'));
  assert.ok(
    out.includes(
      '| 1 | `robots-txt` Title &#96;bad&#96; | **FAIL** | Ev \\| &lt;img src=x onerror=1&gt; &#96;ev&#96; |',
    ),
  );
  // Status, Not comparable, Domain, and Before/After lines escaped
  assert.ok(
    out.includes('Status: `FOUND` \u2014 "Evil \\| &lt;script&gt;x&lt;/script&gt; &#96;s&#96;"'),
  );
  assert.ok(
    out.includes('**Not comparable:** diff \\| &lt;script&gt;y&lt;/script&gt; &#96;r&#96;'),
  );
  assert.ok(out.includes('Domain: `example.com \\| &lt;script&gt;z&lt;/script&gt; &#96;d&#96;`'));
  assert.ok(
    out.includes('Before: `2026-01-01 \\| &lt;a&gt;` \u2192 After: `2026-01-02 \\| &#96;b&#96;`'),
  );
  // Safe collapsible wrapper preserved; unsafe variants escaped
  assert.ok(out.includes('\n<details>\n<summary>Full results (36 checks)</summary>\n'));
  assert.ok(out.includes('&lt;details open ontoggle=alert(1)&gt;'));
  assert.ok(out.includes('&lt;summary&gt;&lt;script&gt;alert(1)&lt;/script&gt;&lt;/summary&gt;'));
  assert.ok(out.endsWith('</details>'));
});

test('sanitizeOutputValue blocks newline, CR, NUL, BOM and leading workflow-command injection', () => {
  assert.equal(
    sanitizeOutputValue('report.json\nevil=1\r\n::error::x'),
    'report.json evil=1 ::error::x',
  );
  assert.equal(sanitizeOutputValue('\0\uFEFF::set-output::pwn'), '\\::set-output::pwn');
  assert.equal(sanitizeOutputValue('  ::error::forged'), '  \\::error::forged');
  assert.equal(sanitizeOutputValue('ok=value'), 'ok=value');
});

test('sanitizeSummary escapes markdown image and link syntax in untrusted cells and headings', () => {
  const input = [
    '# CrawlVet Report \u2014 ![img](https://evil.example/p.png) [spoof](https://evil.example)',
    '| 1 | `robots-txt` Title | **FAIL** | ![track](https://evil.example/t) [link](https://evil.example) |',
    'Status: `FOUND` \u2014 ![s](https://evil.example/s)',
    'Already escaped \\[ok\\]',
  ].join('\n');
  const out = sanitizeSummary(input);
  assert.ok(out.includes('!\\[img\\](https://evil.example/p.png)'));
  assert.ok(out.includes('\\[spoof\\](https://evil.example)'));
  assert.ok(out.includes('!\\[track\\](https://evil.example/t)'));
  assert.ok(out.includes('\\[link\\](https://evil.example)'));
  assert.ok(out.includes('!\\[s\\](https://evil.example/s)'));
  assert.ok(out.includes('Already escaped \\[ok\\]'));
  assert.equal(out.includes('\\\\['), false, 'must not double-escape existing \\[');
});

test('bundled action check and diff modes sanitize GITHUB_STEP_SUMMARY and GITHUB_OUTPUT', async (t) => {
  const workDir = mkdtempSync(path.join(tmpdir(), 'crawlvet-action-test-'));
  let port = 0;
  const server = createServer((req, res) => {
    const reqPath = (req.url ?? '/').split('?')[0];
    if (reqPath === '/robots.txt') {
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
      res.end(
        [
          'User-agent: *',
          'Allow: /',
          `Sitemap: http://127.0.0.1:${port}/sitemap.xml | <img src=x onerror=1> \`rob\``,
          '::warning::forged-robots',
          '',
        ].join('\n'),
      );
      return;
    }
    if (reqPath === '/llms.txt') {
      res.writeHead(200, { 'content-type': 'text/markdown; charset=utf-8' });
      res.end('# Site | <script>alert(1)</script> `llms`\n::error::forged-llms\n\nSummary.\n');
      return;
    }
    if (reqPath === '/sitemap.xml') {
      res.writeHead(200, { 'content-type': 'application/xml; charset=utf-8' });
      res.end(
        `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>http://127.0.0.1:${port}/</loc></url></urlset>`,
      );
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(
      [
        '<!doctype html>',
        '<html lang="en"><head>',
        '<meta charset="utf-8">',
        '<title>Evil | <script>alert(1)</script> `title`\n::error::forged-title</title>',
        '<meta name="description" content="Desc | <img src=x onerror=1> `desc`\r::error::forged-desc">',
        `<link rel="canonical" href="http://127.0.0.1:${port}/">`,
        '</head><body><h1>Hello</h1></body></html>',
      ].join('\n'),
    );
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  port = address.port;

  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    rmSync(workDir, { recursive: true, force: true });
  });

  // 1) Check mode against malicious loopback fixture
  const checkSummaryPath = path.join(workDir, 'check-summary.md');
  const checkOutputPath = path.join(workDir, 'check-output.txt');
  const checkJsonPath = path.join(workDir, 'report.json');
  const checkHtmlPath = path.join(workDir, 'report.html');

  const checkEnv = {
    ...process.env,
    RUNNER_TEMP: workDir,
    GITHUB_STEP_SUMMARY: checkSummaryPath,
    GITHUB_OUTPUT: checkOutputPath,
    INPUT_MODE: 'check',
    INPUT_TARGET: `http://127.0.0.1:${port}/`,
    INPUT_PROFILE: 'ci',
    INPUT_FAIL_ON: 'never',
    INPUT_ALLOW_LOCAL: 'true',
    INPUT_ANNOTATIONS: 'true',
    INPUT_SUMMARY: 'true',
    INPUT_JSON_FILE: checkJsonPath,
    INPUT_HTML_FILE: checkHtmlPath,
  };

  await execFileAsync(process.execPath, [bundledRunner], { env: checkEnv });

  const checkSummary = readFileSync(checkSummaryPath, 'utf8');
  assertNoDangerousSummaryTokens(checkSummary, 'check');
  assert.ok(checkSummary.includes('| Metric | Value |'));
  assert.ok(checkSummary.includes('<details>'));
  assert.ok(checkSummary.includes('</details>'));
  if (checkSummary.includes('alert(1)')) {
    assert.ok(checkSummary.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  }

  const checkOutputs = parseGithubOutputs(readFileSync(checkOutputPath, 'utf8'));
  const expectedKeys = new Set([
    'status',
    'fail-count',
    'warn-count',
    'regression-count',
    'report-json-path',
    'report-html-path',
    'exit-code',
    'report-path',
    'sarif-path',
  ]);
  assert.deepEqual(new Set(checkOutputs.keys()), expectedKeys);
  assert.equal(checkOutputs.get('status'), 'pass');
  assert.equal(checkOutputs.get('exit-code'), '0');

  // 2) Diff mode with malicious label, target, and check evidence
  const baseline = JSON.parse(readFileSync(checkJsonPath, 'utf8'));
  const after = structuredClone(baseline);
  if (Array.isArray(after.results) && after.results.length > 0) {
    after.results[0].status = after.results[0].status === 'FAIL' ? 'PASS' : 'FAIL';
    after.results[0].evidence = 'Bad | <script>alert(1)</script> `ev`\n::error::forged-ev';
  }
  const beforePath = path.join(workDir, 'before.json');
  const afterPath = path.join(workDir, 'after.json');
  writeFileSync(beforePath, JSON.stringify(baseline, null, 2), 'utf8');
  writeFileSync(afterPath, JSON.stringify(after, null, 2), 'utf8');

  const diffSummaryPath = path.join(workDir, 'diff-summary.md');
  const diffOutputPath = path.join(workDir, 'diff-output.txt');
  const diffJsonPath = path.join(workDir, 'diff.json');
  const diffHtmlPath = path.join(workDir, 'diff.html');

  const diffEnv = {
    ...process.env,
    RUNNER_TEMP: workDir,
    GITHUB_STEP_SUMMARY: diffSummaryPath,
    GITHUB_OUTPUT: diffOutputPath,
    INPUT_MODE: 'diff',
    INPUT_BASELINE_PATH: beforePath,
    INPUT_AFTER: afterPath,
    INPUT_FAIL_ON: 'never',
    INPUT_LABEL: 'PR #9 | <script>alert(1)</script> `lbl`\n::error::forged\r::set-output::pwn=1',
    INPUT_ANNOTATIONS: 'true',
    INPUT_SUMMARY: 'true',
    INPUT_JSON_FILE: diffJsonPath,
    INPUT_HTML_FILE: diffHtmlPath,
  };

  await execFileAsync(process.execPath, [bundledRunner], { env: diffEnv });

  const diffSummary = readFileSync(diffSummaryPath, 'utf8');
  assertNoDangerousSummaryTokens(diffSummary, 'diff');
  const diffHeading = diffSummary.split('\n')[0] ?? '';
  assert.ok(diffHeading.startsWith('# CrawlVet Diff \u2014 PR #9 '));
  assert.ok(diffHeading.includes('\\| &lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(
    diffHeading.includes('&#96;lbl&#96;') || diffHeading.includes('\\`lbl\\`'),
    `Expected escaped backticks around lbl in ${JSON.stringify(diffHeading)}`,
  );
  assert.equal(/\\&#96;/.test(diffSummary), false, 'must not double-escape \\` into \\&#96;');
  assert.equal(/&amp;lt;/.test(diffSummary), false, 'must not double-escape &lt; into &amp;lt;');
  assert.equal(
    diffSummary.includes('\n::error::forged'),
    false,
    'newline workflow command must be neutralized',
  );
  assert.equal(
    diffSummary.includes('\n::set-output::pwn=1'),
    false,
    'CR workflow command must be neutralized',
  );

  const diffOutputs = parseGithubOutputs(readFileSync(diffOutputPath, 'utf8'));
  assert.deepEqual(new Set(diffOutputs.keys()), expectedKeys);
  assert.equal(diffOutputs.get('status'), 'pass');
  assert.equal(diffOutputs.get('exit-code'), '0');

  const diffHtml = readFileSync(diffHtmlPath, 'utf8');
  assert.equal(diffHtml.includes('\r'), false, 'diff HTML must not contain CR bytes');
});

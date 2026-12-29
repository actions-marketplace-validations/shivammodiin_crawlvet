# crawlvet

CrawlVet is `git diff` for your website's search, ad, and AI visibility. Before and after any deploy, plugin update, or CDN edit, this MIT Node.js CLI and SDK runs 20 SSRF-safe checks (max 10 GETs, or offline `./dist`) to catch accidental `noindex`, wiped `ads.txt`, blocked bots, and WAF coverage loss.

[Live Offline `/compare/`](https://shivammodiin.github.io/crawlvet/compare/) · [Config & CI Builder](https://shivammodiin.github.io/crawlvet/config-builder/) · [Sample 4-Chart HTML Report](https://shivammodiin.github.io/crawlvet/examples/report.html) · [GitHub Repository](https://github.com/shivammodiin/crawlvet) · [MCP Server (`crawlvet-mcp`)](https://www.npmjs.com/package/crawlvet-mcp)

![CrawlVet walkthrough: 1-command CLI diff, offline /compare/ JSON upload, 4 inline SVG graphs, and rollback playbook with client email export](https://raw.githubusercontent.com/shivammodiin/crawlvet/main/docs/assets/demo.gif)

- **Polite and read-only** — HTTP GET requests only (`<= 10` per live run), honest `CrawlVet-check/1.0` UA, zero accounts, zero telemetry, no cookies, no JavaScript execution, no WAF bypass. Unobservable checks stay `UNKNOWN` (never coerced to `PASS`).
- **Offline `./dist` build audits** — `crawlvet check ./dist --base-url https://example.com` audits local static build outputs with `0` network requests (`observationMode: 'local-files'`).
- **SSRF-safe by default** — private, loopback, link-local, cloud metadata (`169.254.169.254`), and reserved IP ranges are blocked and pinned at connect time across every redirect hop. Loopback targets require an explicit CLI `--allow-local` flag.
- **Deterministic CI exit codes** — `0` clean, `1` runtime error, `2` usage/config error, `3` policy threshold triggered.
- **Six renderers** — pretty terminal (with `--explain`), self-contained zero-JS portable HTML (with 4 inline SVG charts, `--title`, and `--notes`), JSON, Markdown, SARIF 2.1.0, and GitHub Actions annotations.

Requires Node.js `>=22.14.0`.

## 10-second quickstart

1-command live before/after diff with branded zero-JS 4-chart portable HTML export:

```bash
npx crawlvet@1.0.0 diff https://staging.example.com https://example.com \
  --allow-target-mapping --fail-on regression \
  --title "Release 42 Audit" --notes "Staging vs production" \
  --format html --out diff.html
```

Audit a static build folder offline (`observationMode: 'local-files'`, `0` network requests):

```bash
npx crawlvet@1.0.0 check ./dist --base-url https://example.com --fail-on fail
```

Generate a multi-site agency portfolio rollup HTML dashboard from saved JSON reports:

```bash
npx crawlvet@1.0.0 batch --reports ./reports --format html --title "Monthly Portfolio" --fail-on fail --out portfolio.html
```

Trace exact winning `robots.txt` directives across 10 Search/Ad/AI bots and gate CI or `lint-staged`:

```bash
npx crawlvet@1.0.0 robots ./public/robots.txt --paths /,/blog,/docs,/api --explain --fail-on issue
```

Lint `ads.txt` syntax and placeholders before deploy:

```bash
npx crawlvet@1.0.0 ads ./public/ads.txt --fail-on issue
```

Scaffold a schema-validated `crawlvet.config.json` offline:

```bash
npx crawlvet@1.0.0 init --profile saas
```

Check a local preview server on loopback (`127.0.0.1`, `localhost`, or `[::1]`):

```bash
npx crawlvet@1.0.0 check http://127.0.0.1:3000 --allow-local --profile saas --fail-on fail
```

![CrawlVet portable zero-JS HTML diff report with 4 inline SVG charts: Verdict Shift, Honest Coverage Meter, Staged Latency, and 10-Bot Access Shift Matrix](https://raw.githubusercontent.com/shivammodiin/crawlvet/main/docs/assets/report-preview-light.png)

Non-CLI users can drop 1 JSON snapshot or diff 2 JSON reports offline in any browser at [Compare Workbench](https://shivammodiin.github.io/crawlvet/compare/) (4 inline SVG charts, 5 instant demos, cross-host toggle, Plain-English Client Email export, zero uploads) or generate configs visually at [Config & CI Builder](https://shivammodiin.github.io/crawlvet/config-builder/). End-to-end recipes: [docs/scenarios.md](https://github.com/shivammodiin/crawlvet/blob/main/docs/scenarios.md).

## Configuration (`crawlvet.config.json`)

Install locally to get editor autocompletion and validation via the bundled JSON Schema, or scaffold a self-validated config offline with `crawlvet init`:

```bash
npm install --save-dev crawlvet
npx crawlvet init --profile saas
```

`crawlvet init [--profile auto|saas|publisher|docs|ci] [--out crawlvet.config.json] [--force]` writes a valid v1 config referencing `./node_modules/crawlvet/schemas/config.v1.schema.json` and exits `2` if the destination exists without `--force`.

```json
{
  "$schema": "./node_modules/crawlvet/schemas/config.v1.schema.json",
  "version": 1,
  "profile": "saas",
  "criticalPaths": ["/", "/pricing", "/docs"],
  "expect": {
    "canonicalHost": "example.com",
    "indexablePaths": ["/", "/docs"],
    "robots": {
      "Googlebot": "allow",
      "OAI-SearchBot": "allow",
      "GPTBot": "observe"
    }
  },
  "policy": {
    "failOn": "regression",
    "coverageLoss": "warn"
  }
}
```

Config files are auto-detected from the current working directory (or pass `--config <file>`). Config cannot weaken SSRF guards, loopback blocking, `robots.txt` etiquette, or the 10-request budget.

## Commands

### `crawlvet init`

Scaffolds a starter `crawlvet.config.json` v1 offline with `"$schema"` autocomplete, validated before write.

```bash
crawlvet init
crawlvet init --profile publisher --out crawlvet.config.json --force
```

Flags: `--profile auto|saas|publisher|docs|ci`, `--out <file>` (default `crawlvet.config.json`), `--force` (exits `2` if the file already exists without `--force`), `--quiet` (`-q`), `--no-color`.

### `crawlvet check <url-or-domain-or-dir>`

Runs the 20-check v3 set, 10-bot `robots.txt` matrix, `/llms.txt` classification, and timing summary against a live URL/domain or an offline static build directory (`./dist`).

```bash
crawlvet check example.com
crawlvet check ./dist --base-url https://example.com --fail-on fail
crawlvet check https://example.com --profile publisher --fail-on fail --format markdown
crawlvet check https://example.com --format sarif --out crawlvet.sarif
crawlvet check https://example.com --title "Client Audit" --notes "Post-release" --format html --out report.html
crawlvet check http://127.0.0.1:4321 --allow-local --explain --no-color
```

Flags: `--profile auto|saas|publisher|docs|ci`, `--base-url <https-url>` (for local build dir audits), `--format pretty|html|json|markdown|sarif|github`, `--fail-on never|warn|fail`, `--config <file>`, `--out <file>`, `--contact <url>`, `--title <text>`, `--notes <text>`, `--allow-local`, `--explain`, `--quiet` (`-q`), `--no-color`.

### `crawlvet diff <before> <after>`

Compares two saved v3 JSON reports, two live URLs, mixed JSON + URL, or two static build directories. Every check is classified as `REGRESSION`, `IMPROVEMENT`, `COVERAGE_LOST`, `COVERAGE_GAINED`, `UNCHANGED`, or `NOT_COMPARABLE`, alongside page and bot changes.

```bash
crawlvet diff before.json after.json --fail-on regression --label release-42
crawlvet diff https://staging.example.com https://example.com --allow-target-mapping --save-before before.json --save-after after.json
crawlvet diff before.json https://example.com --profile publisher --title "WP Update" --notes "After plugin patch" --format html --out diff.html
crawlvet diff ./dist-prev ./dist --format html --out build-diff.html
```

Flags: `--format pretty|html|json|markdown|github`, `--fail-on never|regression|any-change`, `--profile auto|saas|publisher|docs|ci`, `--config <file>`, `--allow-target-mapping`, `--allow-local`, `--contact <url>`, `--save-before <file>`, `--save-after <file>`, `--label <text>`, `--title <text>`, `--notes <text>`, `--explain`, `--out <file>`, `--quiet` (`-q`), `--no-color`.

`--fail-on regression` exits `3` for `REGRESSION` and `COVERAGE_LOST` entries. When `--config` is passed (or `./crawlvet.config.json` is auto-detected), `diff` honors `ignore[]` (preserving raw evidence and reporting the ignore reason), `policy.failOn`, and `policy.coverageLoss`.

### `crawlvet robots <file-or-url|-> [...]`

Analyzes `robots.txt` text offline, or fetches an `http(s)` URL through the SSRF guard. Renders the 10-bot matrix grouped into Search/Ad, AI Search, and AI Training. Pass `--explain` to print the exact winning directive, line number, matched `User-agent:` group, `AdsBot-Google`/`Mediapartners-Google` special-case wildcard ignore, and wildcard-override warnings.

```bash
crawlvet robots ./public/robots.txt --paths /,/blog,/docs,/api --explain --fail-on issue
crawlvet robots https://example.com/robots.txt --explain --format json
```

Flags: `--paths <list>`, `--explain`, `--fail-on never|issue`, `--format pretty|json|markdown`, `--allow-local`, `--out <file>`, `--quiet` (`-q`), `--no-color`. Pass `-` alone to read from stdin, or pass multiple file paths.

### `crawlvet ads <file|-> [...]`

Structural lint for `ads.txt`: `DIRECT`/`RESELLER`/directive counts and line-level issues (not an authorized-seller lookup).

```bash
crawlvet ads ./public/ads.txt --format markdown
crawlvet ads ./public/ads.txt --fail-on issue
```

Flags: `--format pretty|json|markdown`, `--fail-on never|issue`, `--out <file>`, `--quiet` (`-q`), `--no-color`. Pass `-` alone to read from stdin, or pass multiple file paths.

### Stdin piping (POSIX and PowerShell)

POSIX (`sh`, `bash`, `zsh`):

```bash
cat ./public/robots.txt | npx crawlvet@1.0.0 robots - --paths /,/docs --explain --format json
cat ./public/ads.txt | npx crawlvet@1.0.0 ads - --format markdown
```

PowerShell:

```powershell
Get-Content -Raw .\public\robots.txt | npx crawlvet@1.0.0 robots - --paths /,/docs --explain --format json
Get-Content -Raw .\public\ads.txt | npx crawlvet@1.0.0 ads - --format markdown
```

All CLI file and stdin reads (`diff`, `--config`, `robots`, `ads`, `render`, `batch`, and stdin `-`) decode plain UTF-8, UTF-8 BOM, UTF-16 LE BOM, and UTF-16 BE BOM automatically, so files saved by Windows PowerShell work without manual conversion.

### `crawlvet playbook [id|all]`

Prints fix playbooks with why each check matters, WordPress/Cloudflare/generic steps, expected re-check signal, and rollback hint.

```bash
crawlvet playbook 3
crawlvet playbook all --format markdown --out fixes.md
```

Flags: `--format pretty|json|markdown`, `--out <file>`, `--quiet` (`-q`), `--no-color`.

### `crawlvet batch --reports <dir>`

Aggregates every valid v3 `CheckReport` JSON file in a directory into a portfolio JSON, CSV, Markdown digest, or standalone zero-JS agency HTML dashboard (`--format html`, inline SVG coverage chart + per-site drill-down). Invalid files are skipped and counted on stderr.

```bash
crawlvet batch --reports ./reports --format html --title "Monthly Portfolio" --fail-on fail --out portfolio.html
crawlvet batch --reports ./reports --format markdown --out portfolio.md
crawlvet batch --reports ./reports --format csv --out summary.csv
```

Flags: `--reports <dir>` (required), `--format json|csv|html|markdown`, `--sort attention|domain|fail|unknown|checked-at`, `--fail-on never|warn|fail`, `--title <text>`, `--notes <text>`, `--out <file>`, `--quiet` (`-q`).

### `crawlvet render <report.json>`

Re-renders a saved `CheckReport` or `ReportDiff` JSON file without network access (supports `--title` and `--notes` for agency/client portable zero-JS HTML exports).

Flags: `--format pretty|html|json|markdown|sarif|github`, `--explain`, `--title <text>`, `--notes <text>`, `--out <file>`, `--quiet` (`-q`), `--no-color`.

## TypeScript SDK

`crawlvet` is ESM-only: set `"type": "module"` in your `package.json` (or use `.mjs`/`.mts`). Import from either `'crawlvet'` or the explicit `'crawlvet/sdk'` subpath — both resolve to the same bundle (`dist/sdk.js`) and self-contained declarations (`dist/sdk.d.ts`, zero `TS7016`, zero internal `@crawlvet/*` references). Full exports: `checkUrl`, `checkDirectory`, `compareReports`, `validateConfig`, `resolveEffectivePolicy`, `evaluatePolicy`, `renderHtmlReport`, `renderCheckHtmlReport`, `renderDiffHtmlReport`, `renderReportCharts`, `renderPortfolioHtmlReport`, `getPlaybook`, `getAllPlaybooks`, and `CLI_VERSION`.

```ts
import {
  checkDirectory,
  checkUrl,
  compareReports,
  evaluatePolicy,
  resolveEffectivePolicy,
} from 'crawlvet';
// Identical typed exports are also exposed via the explicit 'crawlvet/sdk' subpath:
import {
  type PortfolioSummaryInput,
  renderHtmlReport,
  renderPortfolioHtmlReport,
} from 'crawlvet/sdk';

// 1. Live SSRF-safe check vs offline ./dist audit (0 network requests)
const before = await checkUrl('https://example.com', { profile: 'saas' });
const after = await checkUrl('https://example.com', { profile: 'saas' });
const localBuild = await checkDirectory('./dist', {
  baseUrl: 'https://example.com',
  profile: 'saas',
});

// 2. Coverage-aware diff and deterministic policy evaluation
const diff = compareReports(before, after, { label: 'release-42' });
const policy = resolveEffectivePolicy({ failOn: 'regression' });
const verdict = evaluatePolicy(diff, policy);

// 3. Zero-JS portable HTML diff report and multi-site portfolio rollup
const diffHtml = renderHtmlReport(diff, {
  beforeReport: before,
  afterReport: after,
  title: 'Release 42 Audit',
  notes: 'Staging vs production verification',
});

const summary: PortfolioSummaryInput = {
  generatedAt: after.checkedAt,
  reportCount: 1,
  coverage: after.coverage,
  totals: {
    pass: after.summary.pass,
    warn: after.summary.warn,
    fail: after.summary.fail,
    unknown: after.summary.unknown,
    notApplicable: after.summary.notApplicable,
    attention: after.summary.attention,
    requestsUsed: after.requestsUsed,
  },
  rows: [
    {
      target: after.target,
      domain: after.domain,
      checkedAt: after.checkedAt,
      profile: after.profile,
      effectiveProfile: after.effectiveProfile,
      coverage: after.coverage,
      pass: after.summary.pass,
      warn: after.summary.warn,
      fail: after.summary.fail,
      unknown: after.summary.unknown,
      notApplicable: after.summary.notApplicable,
      attention: after.summary.attention,
      requestsUsed: after.requestsUsed,
    },
  ],
};
const portfolioHtml = renderPortfolioHtmlReport(summary, {
  title: 'Monthly Portfolio',
  reports: [after],
});

console.log({
  exitCode: verdict.exitCode,
  localMode: localBuild.observationMode,
  diffBytes: diffHtml.length,
  portfolioBytes: portfolioHtml.length,
});
```

`renderHtmlReport(input, options?)` accepts `CheckReport | ReportDiff | ReportViewModel`, while `renderCheckHtmlReport`, `renderDiffHtmlReport`, and `renderReportCharts` are exported explicitly. See [docs/sdk.md](https://github.com/shivammodiin/crawlvet/blob/main/docs/sdk.md) for the complete type reference.

## Exit codes

| Code | Meaning |
| --- | --- |
| `0` | Clean, or below the `--fail-on` threshold. `UNKNOWN` and `NOT_APPLICABLE` never trigger `3`. |
| `1` | Runtime or unexpected error (unreadable file, JSON parse failure, failed fetch). |
| `2` | Invalid CLI usage, bad `crawlvet.config.json`, invalid flags, missing argument, or unknown subcommand. |
| `3` | Policy threshold or expectation triggered (`check --fail-on`, `diff --fail-on`, `robots`/`ads --fail-on issue`, `batch --fail-on`, or `--config`). |

## How CrawlVet compares

Different tools cover different layers of web quality. CrawlVet focuses specifically on bounded, static-HTTP and local-build regression diffing across crawlability, indexing, crawler policy, and monetization plumbing:

| Tool | Best For | Pricing & Account | Browser / JS | Before/After Diff & Honest `UNKNOWN` | `robots.txt` 10-Bot & `ads.txt` | CI / Agency / MCP Fit |
| --- | --- | --- | --- | --- | --- | --- |
| **CrawlVet** | Pre/post-deploy static-HTTP & `./dist` SEO/ad/AI regression gates | MIT · Free · Zero accounts | No (`<= 10` GETs or `0` on `./dist`) | **Yes** (`REGRESSION` vs `COVERAGE_LOST`; `UNKNOWN != PASS`) | **Built in** (`--explain`, 10 bots, `ads.txt`, offline tools) | CLI, SDK, `node24` Action, 4-chart zero-JS HTML, `batch --format html`, 6-tool stdio MCP |
| **Little Warden** | Hosted 24/7 agency change alerts (SEO, SSL, DNS, DMARC) | Paid SaaS · Account required | Hosted polling | Post-deploy checks & plain-English alerts | `robots.txt` / sitemap alerts (no dedicated `ads.txt` linter) | Webhooks, monthly client reports, MCP |
| **Lighthouse CI** | Core Web Vitals (`LCP`, `CLS`, `INP`) & rendered audits | OSS Free · Zero accounts | Yes (Chromium) | Score & metric budget assertions | Basic `robots.txt` validity only | CLI + GitHub Action |
| **Lychee** | Exhaustive broken-link scanning across thousands of URLs | MIT/Apache Free · Zero accounts | No (fast Rust HTTP) | Pass/fail link lists per run | None | CLI + GitHub Action |
| **UptimeRobot** | 24/7 multi-region uptime, SSL & vendor status | Freemium / Paid SaaS · Account | HTTP / keyword pings | Outage & latency incidents (`200 OK` misses `noindex`) | None | Dashboard, npm CLI, API, MCP |

Pair CrawlVet with **Lighthouse CI** for Core Web Vitals and JS rendering, **Lychee** for exhaustive multi-thousand-URL link checking, and **Little Warden** or **UptimeRobot** for 24/7 hosted uptime, SSL, and DNS alerting.

## Frequently asked questions

### How do I catch accidental `noindex` or canonical regressions in PRs?

Run `npx crawlvet@1.0.0 diff <before> <after> --fail-on regression` (or `shivammodiin/crawlvet@v1` in GitHub Actions) against a preview URL, saved baseline JSON, or `./dist` build folder. Accidental `noindex` tags or `X-Robots-Tag` headers, off-origin canonicals, blocked search crawlers, and coverage loss exit deterministically with code `3` and emit portable HTML, Markdown, JSON, and SARIF 2.1.0 outputs.

### Can CrawlVet audit a static build directory like `./dist` or `./out` offline?

Yes. Run `npx crawlvet@1.0.0 check ./dist --base-url https://example.com --fail-on fail` (or `checkDirectory('./dist', { baseUrl: 'https://example.com' })` in the SDK). It executes in `observationMode: 'local-files'` with `0` network requests, auditing local HTML routes, `robots.txt`, `sitemap.xml`, `ads.txt`, and `/llms.txt` while marking network-only checks (HSTS, redirect chains, server TTFB) as `NOT_APPLICABLE`.

### Why does a WAF challenge return `UNKNOWN` and `COVERAGE_LOST` instead of `PASS` or `FAIL`?

HTTP `202`, `403`, `429`, or `503` challenge pages hide the underlying origin page from a static non-JS client. CrawlVet records `UNKNOWN` with `unknownReason: 'waf'` instead of faking a `PASS` or falsely claiming your origin broke. In before/after diffs, moving from an observed status to `UNKNOWN` is classified as `COVERAGE_LOST` — never a recovery — and keeps any prior `FAIL` unresolved.

### How does `--allow-local` work with SSRF protection and `crawlvet-mcp`?

On the CLI only, `--allow-local` allows loopback targets (`localhost`, `127.0.0.1`, `[::1]`) for local CI preview servers while RFC1918 private, link-local, cloud metadata (`169.254.169.254`), multicast, and reserved ranges remain blocked and pinned at connect time across every redirect hop. `crawlvet.config.json` cannot enable `allowLocal`, and the MCP server [`crawlvet-mcp`](https://www.npmjs.com/package/crawlvet-mcp) permanently rejects `allowLocal` with JSON-RPC `-32602`.

## Honest static-HTTP limitations

- **`UNKNOWN != PASS`**: When a probe hits a WAF challenge, bot wall, paywall, timeout, client-side JS shell, or the 10-request budget, the check stays `UNKNOWN` with an explicit `unknownReason` rather than guessing `PASS` or `FAIL`.
- **No JavaScript execution**: CrawlVet reads raw HTTP GET responses (or local static build files) without a headless browser, so client-rendered DOM, ad wrappers, analytics scripts, and CMPs are not executed.
- **No cookies, auth, or WAF bypass**: CrawlVet sends polite, unauthenticated requests with zero cookies, zero header spoofing, and zero CAPTCHA/challenge bypass behavior.
- **Structural `ads.txt` lint only**: `crawlvet ads` validates syntax, directives, and placeholders; it does not perform live authorized-seller verification.
- **Observable signals only**: CrawlVet reports observable HTTP, HTML, `robots.txt`, `/llms.txt`, `ads.txt`, and sitemap facts — never synthetic SEO scores, search ranking predictions, traffic forecasts, or ad revenue claims.

## GitHub Action, examples, and MCP

- Repository: [github.com/shivammodiin/crawlvet](https://github.com/shivammodiin/crawlvet) · [Architecture](https://github.com/shivammodiin/crawlvet/blob/main/ARCHITECTURE.md) · [All 20 Checks](https://github.com/shivammodiin/crawlvet/blob/main/docs/checks.md) · [Roadmap](https://github.com/shivammodiin/crawlvet/blob/main/docs/roadmap.md)
- Offline Compare Workbench (5 synthetic scenarios + Diff Explorer): [shivammodiin.github.io/crawlvet/compare/](https://shivammodiin.github.io/crawlvet/compare/)
- Config & CI Builder: [shivammodiin.github.io/crawlvet/config-builder/](https://shivammodiin.github.io/crawlvet/config-builder/)
- Offline browser tools: [`/robots-txt-checker/`](https://shivammodiin.github.io/crawlvet/robots-txt-checker/) · [`/ads-txt-checker/`](https://shivammodiin.github.io/crawlvet/ads-txt-checker/)
- GitHub Action docs: [docs/github-actions.md](https://github.com/shivammodiin/crawlvet/blob/main/docs/github-actions.md) (self-contained `node24` action: `shivammodiin/crawlvet@v1` with optional `comment-on-pr`)
- Workflow & toolchain examples:
  - [docs/scenarios.md](https://github.com/shivammodiin/crawlvet/blob/main/docs/scenarios.md)
  - [nextjs-pr-preview.yml](https://github.com/shivammodiin/crawlvet/blob/main/examples/nextjs-pr-preview.yml)
  - [astro-static-preview.yml](https://github.com/shivammodiin/crawlvet/blob/main/examples/astro-static-preview.yml)
  - [scheduled-site-check.yml](https://github.com/shivammodiin/crawlvet/blob/main/examples/scheduled-site-check.yml)
  - [vercel-netlify-preview-diff.yml](https://github.com/shivammodiin/crawlvet/blob/main/examples/vercel-netlify-preview-diff.yml)
  - [gitlab-ci.yml](https://github.com/shivammodiin/crawlvet/blob/main/examples/gitlab-ci.yml)
  - [lint-staged.json](https://github.com/shivammodiin/crawlvet/blob/main/examples/lint-staged.json)
  - [preview-test.spec.ts](https://github.com/shivammodiin/crawlvet/blob/main/examples/preview-test.spec.ts)
- MCP server: [`crawlvet-mcp`](https://www.npmjs.com/package/crawlvet-mcp) exposes 6 read-only tools over stdio ([MCP docs](https://github.com/shivammodiin/crawlvet/blob/main/docs/mcp.md)).

## License

MIT

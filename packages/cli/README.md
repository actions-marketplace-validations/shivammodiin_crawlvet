# crawlvet

Polite, SSRF-safe technical SEO, `robots.txt` AI-bot, `/llms.txt`, `ads.txt`, and before/after regression checker for CI, preview deployments, publishers, and AI agents.

- **Polite and read-only** - GET requests only, at most 10 physical requests per run, no cookies, no JavaScript execution, no WAF bypass. Unobservable checks stay `UNKNOWN` (never coerced to `PASS`).
- **SSRF-safe by default** - private, loopback, link-local, metadata, and reserved ranges are blocked before connect. Loopback targets require an explicit `--allow-local` flag.
- **Deterministic CI exit codes** - `0` clean, `1` runtime error, `2` usage/config error, `3` policy threshold triggered.
- **Six renderers** - pretty terminal (with `--explain`), self-contained portable HTML, JSON, Markdown, SARIF 2.1.0, and GitHub Actions annotations.

Requires Node.js `>=22.14.0`.

## 10-second quickstart

```bash
npx crawlvet@1.0.0 check https://example.com
```

Check a local preview server on loopback (`127.0.0.1`, `localhost`, or `[::1]`):

```bash
npx crawlvet@1.0.0 check http://127.0.0.1:3000 --allow-local --profile saas --fail-on fail
```

Save before/after reports and generate a self-contained, zero-JS portable HTML diff:

```bash
npx crawlvet@1.0.0 check https://example.com --format json --out before.json
# deploy one change
npx crawlvet@1.0.0 check https://example.com --format json --out after.json
npx crawlvet@1.0.0 diff before.json after.json --format html --out diff.html --label release-42
```

You can also open saved JSON reports offline in the browser at [Compare UI](https://shivammodiin.github.io/crawlvet/compare/) (runs client-side with zero uploads).

## Configuration (`crawlvet.config.json`)

Install locally to get editor autocompletion and validation via the bundled JSON Schema:

```bash
npm install --save-dev crawlvet
```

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

### `crawlvet check <url-or-domain>`

Runs the 20-check v3 set, 10-bot `robots.txt` matrix, `/llms.txt` classification, and timing summary.

```bash
crawlvet check example.com
crawlvet check https://example.com --profile publisher --fail-on fail --format markdown
crawlvet check https://example.com --format sarif --out crawlvet.sarif
crawlvet check https://example.com --format html --out report.html
crawlvet check http://127.0.0.1:4321 --allow-local --explain --no-color
```

Flags: `--profile auto|saas|publisher|docs|ci`, `--format pretty|html|json|markdown|sarif|github`, `--fail-on never|warn|fail`, `--config <file>`, `--out <file>`, `--contact <url>`, `--allow-local`, `--explain`, `--quiet`, `--no-color`.

### `crawlvet diff <before.json> <after.json>`

Compares two saved v3 reports offline. Every check is classified as `REGRESSION`, `IMPROVEMENT`, `COVERAGE_LOST`, `COVERAGE_GAINED`, `UNCHANGED`, or `NOT_COMPARABLE`, alongside page and bot changes.

```bash
crawlvet diff before.json after.json --fail-on regression --label release-42
crawlvet diff before.json after.json --fail-on any-change --format github
crawlvet diff before.json after.json --format html --out diff.html
```

Flags: `--format pretty|html|json|markdown|github`, `--fail-on never|regression|any-change`, `--config <file>`, `--allow-target-mapping`, `--label <text>`, `--out <file>`, `--quiet`, `--no-color`.

`--fail-on regression` exits `3` for `REGRESSION` and `COVERAGE_LOST` entries.

### `crawlvet robots <file-or-url|-> [...]`

Analyzes `robots.txt` text offline, or fetches an `http(s)` URL through the SSRF guard. Renders the 10-bot matrix grouped into Search/Ad, AI Search, and AI Training.

```bash
crawlvet robots ./public/robots.txt --paths /,/blog,/docs
crawlvet robots https://example.com/robots.txt --format json
```

Flags: `--paths <list>`, `--format pretty|json|markdown`, `--allow-local`, `--out <file>`, `--quiet`, `--no-color`. Pass `-` alone to read from stdin, or pass multiple file paths.

### `crawlvet ads <file|-> [...]`

Structural lint for `ads.txt`: `DIRECT`/`RESELLER`/directive counts and line-level issues (not an authorized-seller lookup).

```bash
crawlvet ads ./public/ads.txt --format markdown
```

Flags: `--format pretty|json|markdown`, `--out <file>`, `--quiet`, `--no-color`. Pass `-` alone to read from stdin, or pass multiple file paths.

### Stdin piping (POSIX and PowerShell)

POSIX (`sh`, `bash`, `zsh`):

```bash
cat ./public/robots.txt | npx crawlvet@1.0.0 robots - --paths /,/docs --format json
cat ./public/ads.txt | npx crawlvet@1.0.0 ads - --format markdown
```

PowerShell:

```powershell
Get-Content -Raw .\public\robots.txt | npx crawlvet@1.0.0 robots - --paths /,/docs --format json
Get-Content -Raw .\public\ads.txt | npx crawlvet@1.0.0 ads - --format markdown
```

### `crawlvet playbook [id|all]`

Prints fix playbooks with why each check matters, WordPress/Cloudflare/generic steps, expected re-check signal, and rollback hint.

```bash
crawlvet playbook 3
crawlvet playbook all --format markdown --out fixes.md
```

Flags: `--format pretty|json|markdown`, `--out <file>`, `--quiet`, `--no-color`.

### `crawlvet batch --reports <dir>`

Aggregates every valid v3 `CheckReport` JSON file in a directory. Invalid files are skipped and counted on stderr.

```bash
crawlvet batch --reports ./reports --format json
crawlvet batch --reports ./reports --format csv --out summary.csv
```

Flags: `--reports <dir>` (required), `--format json|csv`, `--out <file>`.

### `crawlvet render <report.json>`

Re-renders a saved `CheckReport` or `ReportDiff` JSON file without network access (used by the GitHub Action to produce HTML, SARIF, Markdown, and annotations from a single check run).

Flags: `--format pretty|html|json|markdown|sarif|github`, `--explain`, `--out <file>`, `--quiet`, `--no-color`.

## TypeScript SDK

`crawlvet` exports the same checker, diff, policy, and HTML report engines used by the CLI:

```ts
import {
  checkUrl,
  compareReports,
  evaluatePolicy,
  renderCheckHtmlReport,
  renderDiffHtmlReport,
  resolveEffectivePolicy,
} from 'crawlvet';

const before = await checkUrl('https://example.com', { profile: 'saas' });
const after = await checkUrl('https://example.com', { profile: 'saas' });
const diff = compareReports(before, after, { label: 'release-42' });

const policy = resolveEffectivePolicy({ failOn: 'regression' });
const evaluation = evaluatePolicy(diff, policy);
const reportHtml = renderCheckHtmlReport(after);
const diffHtml = renderDiffHtmlReport(diff, { beforeReport: before, afterReport: after });

console.log({ exitCode: evaluation.exitCode, reportBytes: reportHtml.length, diffBytes: diffHtml.length });
```

`renderHtmlReport(viewModel)` is also exported for pre-built `ReportViewModel` objects.

## Exit codes

| Code | Meaning |
| --- | --- |
| `0` | Clean, or below the `--fail-on` threshold. `UNKNOWN` and `NOT_APPLICABLE` never trigger `3`. |
| `1` | Runtime or unexpected error (unreadable file, parse failure, failed fetch). |
| `2` | Invalid usage, bad config, bad flags, missing argument, or unknown subcommand. |
| `3` | Policy threshold or expectation triggered (`check --fail-on`, `diff --fail-on`, `--config`). |

## Honest static-HTTP limitations

- CrawlVet uses static HTTP GET requests only. It does **not** render JavaScript, store cookies, authenticate, or solve/bypass WAFs, bot challenges, or paywalls.
- When a probe is blocked by a WAF, challenge page, timeout, client-side shell, or the 10-request budget, the check stays `UNKNOWN` with an explicit reason instead of guessing `PASS` or `FAIL`.
- `ads.txt` linting is structural syntax checking only, not a seller authorization verification.
- CrawlVet reports observable HTTP/HTML/robots/sitemap signals; it does not predict search rankings, traffic, or ad revenue.

## GitHub Action, examples, and MCP

- Repository: [github.com/shivammodiin/crawlvet](https://github.com/shivammodiin/crawlvet)
- Offline Compare UI: [shivammodiin.github.io/crawlvet/compare/](https://shivammodiin.github.io/crawlvet/compare/)
- GitHub Action docs: [docs/github-actions.md](https://github.com/shivammodiin/crawlvet/blob/main/docs/github-actions.md) (self-contained `node24` action: `shivammodiin/crawlvet@v1`)
- Workflow examples:
  - [nextjs-pr-preview.yml](https://github.com/shivammodiin/crawlvet/blob/main/examples/nextjs-pr-preview.yml)
  - [astro-static-preview.yml](https://github.com/shivammodiin/crawlvet/blob/main/examples/astro-static-preview.yml)
  - [scheduled-site-check.yml](https://github.com/shivammodiin/crawlvet/blob/main/examples/scheduled-site-check.yml)
- MCP server: [`crawlvet-mcp`](https://www.npmjs.com/package/crawlvet-mcp) exposes the same read-only checks over stdio.

## License

MIT

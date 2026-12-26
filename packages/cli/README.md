# crawlvet

Polite, SSRF-safe technical SEO, robots.txt AI-bot, llms.txt, ads.txt, and before/after regression checker for CI, WordPress, publishers, and AI agents.

- **Polite by default** - read-only GET requests, at most 10 physical requests per run, honest `UNKNOWN` states when a WAF, paywall, JavaScript-only page, or budget stops a probe.
- **SSRF-safe** - private, link-local, metadata and reserved addresses are blocked. Loopback targets require an explicit `--allow-local` flag.
- **Deterministic exit codes** - built for CI gates: `0` clean, `1` runtime error, `2` usage error, `3` threshold triggered.
- **Five renderers** - pretty terminal output (with `--explain`), JSON, Markdown, SARIF 2.1.0 and GitHub Actions annotations.

## Install

```bash
npx crawlvet check https://example.com
# or
npm install --save-dev crawlvet
```

Requires Node.js 22 or newer.

## Commands

### `crawlvet check <url-or-domain>`

Runs the 20-check v3 set and renders a verdict strip, attention list, 10-bot robots.txt matrix, `/llms.txt` status, timing summary and an explicit honesty box for every `UNKNOWN` check.

```bash
crawlvet check example.com
crawlvet check https://example.com --profile saas --fail-on fail --format markdown
crawlvet check https://example.com --format sarif --out crawlvet.sarif
crawlvet check https://example.com --explain --no-color
```

Flags: `--profile auto|saas|publisher|docs|ci`, `--format pretty|json|markdown|sarif|github`, `--fail-on warn|fail`, `--out <file>`, `--contact <url>`, `--allow-local`, `--explain`, `--no-color`.

### `crawlvet diff <before.json> <after.json>`

Compares two saved v3 reports. Every check is classified as `REGRESSION`, `IMPROVEMENT`, `COVERAGE_LOST`, `COVERAGE_GAINED`, `UNCHANGED` or `NOT_COMPARABLE`; page and bot changes are included.

```bash
crawlvet diff before.json after.json --fail-on regression --label release-42
crawlvet diff before.json after.json --fail-on any-change --format github
```

Flags: `--format pretty|json|markdown|github`, `--fail-on regression|any-change`, `--label <text>`, `--out <file>`, `--no-color`.

`--fail-on regression` exits `3` for `REGRESSION` and `COVERAGE_LOST` entries.

### `crawlvet robots <file-or-url>`

Analyzes robots.txt text offline, or fetches an `http(s)` URL through the strict SSRF guard. Renders the 10-bot matrix grouped into Search/Ad, AI Search and AI Training.

```bash
crawlvet robots ./public/robots.txt --paths /,/blog,/docs
crawlvet robots https://example.com/robots.txt --format json
```

Flags: `--paths <list>`, `--format pretty|json|markdown`, `--allow-local`, `--out <file>`, `--no-color`.

### `crawlvet ads <file>`

Structural lint for an ads.txt file: DIRECT/RESELLER/directive counts and line-level issues.

```bash
crawlvet ads ./public/ads.txt --format markdown
```

Flags: `--format pretty|json|markdown`, `--out <file>`, `--no-color`.

### `crawlvet playbook [id|all]`

Prints fix playbooks with the reason each check matters, WordPress/Cloudflare/generic steps, expected signal and rollback hint.

```bash
crawlvet playbook 3
crawlvet playbook all --format markdown --out fixes.md
```

Flags: `--format pretty|json|markdown`, `--out <file>`, `--no-color`.

### `crawlvet batch --reports <dir>`

Aggregates every valid v3 `CheckReport` JSON file in a directory. Invalid files are skipped and counted on stderr.

```bash
crawlvet batch --reports ./reports --format json
crawlvet batch --reports ./reports --format csv --out summary.csv
```

Flags: `--reports <dir>` (required), `--format json|csv`, `--out <file>`.

### `crawlvet render <report.json>`

Re-renders a saved CheckReport or ReportDiff JSON file without network access. Used by the GitHub Action to produce SARIF, Markdown and annotations from a single check run.

Flags: `--format pretty|json|markdown|sarif|github`, `--explain`, `--out <file>`, `--no-color`.

## Exit codes

| Code | Meaning |
| --- | --- |
| `0` | Clean, or below the `--fail-on` threshold. `UNKNOWN` and `NOT_APPLICABLE` never trigger `3`. |
| `1` | Runtime or unexpected error (unreadable file, parse failure, failed fetch). |
| `2` | Invalid usage, bad flags, missing argument or unknown subcommand. |
| `3` | Policy threshold triggered (`check --fail-on`, `diff --fail-on`). |

## Examples

Copy-paste GitHub Actions workflows live in the repository `examples/` directory:

- `examples/pr-preview-gate.yml` - preview URL or local loopback preview server gate.
- `examples/scheduled-monitor.yml` - weekly cron check with artifacts and step summary.
- `examples/before-after-release-diff.yml` - baseline, deploy, re-check and regression diff gate.
- `examples/code-scanning-sarif.yml` - SARIF 2.1.0 upload to GitHub Code Scanning.

## MCP server

`crawlvet-mcp` exposes the same read-only checks to MCP-compatible agents over stdio. See the `crawlvet-mcp` package.

## License

MIT

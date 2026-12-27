# Quickstart

CrawlVet requires Node.js `>=22.14.0` and runs with zero accounts, zero database, and zero telemetry. Want a task-first walkthrough instead of a flag reference? Start with [6 Real-World Scenarios](scenarios.md).

## Your first 60 seconds

1. **Snapshot before a change:** `npx crawlvet@1.0.0 check https://example.com --format json --out before.json` (or audit a built folder offline with `check ./dist --base-url https://example.com`).
2. **Deploy, update a plugin, or edit CDN/robots rules.**
3. **Compare after in one command:** `npx crawlvet@1.0.0 diff before.json https://example.com --fail-on regression --explain --format html --out diff.html`.
   - `PASS` / `WARN` / `FAIL` are observed verdicts.
   - `UNKNOWN` means a WAF, timeout, or JS-only shell prevented observation — **never** treated as `PASS`.
   - Exit `0` = clean / below threshold; Exit `3` = regression, coverage loss, or check failure.

## Run without installing

```bash
npx crawlvet@1.0.0 check https://example.com
```

Audit a local static build output offline (`0` network requests):

```bash
npx crawlvet@1.0.0 check ./dist --base-url https://example.com --fail-on fail
```

Install globally if preferred:

```bash
npm install --global crawlvet@1.0.0
crawlvet --version
```

## Subcommands

| Command | Usage | Network |
| --- | --- | --- |
| `init` | `crawlvet init [--profile auto\|saas\|publisher\|docs\|ci] [--out crawlvet.config.json] [--force]` | Offline |
| `check` | `crawlvet check <url-or-domain-or-dir> [options]` | Live SSRF-safe GETs (max `10`), or offline (`0` req) for `./dist` build dirs |
| `diff` | `crawlvet diff <before> <after> [options]` | Offline for JSON/dirs; guarded GETs when either side is a URL |
| `robots` | `crawlvet robots <file-or-url\|-> [...] [options]` | Offline for files/stdin; guarded GET for URLs |
| `ads` | `crawlvet ads <file\|-> [...] [options]` | Offline |
| `playbook` | `crawlvet playbook [id\|key\|all] [options]` | Offline |
| `batch` | `crawlvet batch --reports <dir> [options]` | Offline |
| `render` | `crawlvet render <report.json> [options]` | Offline |
| `help` | `crawlvet help [command]` | Offline |

## Flags

| Flag | Commands | Notes |
| --- | --- | --- |
| `--profile auto\|saas\|publisher\|docs\|ci` | `check`, `diff`, `init` | Default `auto` (`publisher` if raw HTML shows ad signals, else `saas`). For `init`, sets the scaffolded config `profile`. |
| `--base-url <https-url>` | `check` | Canonical public URL used to resolve relative canonicals and links when auditing a local build directory (`./dist`, `observationMode: 'local-files'`, `requestsUsed: 0`). |
| `--format pretty\|html\|json\|markdown\|sarif\|github` | `check`, `render` | Default `pretty`. `diff` supports `pretty\|html\|json\|markdown\|github`. `robots`, `ads`, `playbook` support `pretty\|json\|markdown`. `batch` supports `json\|csv\|html\|markdown`. |
| `--fail-on never\|warn\|fail` | `check`, `batch` | Default `never` in CLI unless configured in `crawlvet.config.json` (`ci` profile defaults to `fail`). |
| `--fail-on never\|issue` | `robots`, `ads` | Default `never`. Pass `issue` (for example in `lint-staged`) to exit `3` when Search/Ad bots are blocked or `robots.txt`/`ads.txt` warnings/issues exist. |
| `--sort attention\|domain\|fail\|unknown\|checked-at` | `batch` | Row order for portfolio summaries (default `attention` in `html`/`markdown`, `domain` in `json`/`csv`). |
| `--fail-on never\|regression\|any-change` | `diff` | `regression` exits `3` on `REGRESSION` or `COVERAGE_LOST`; `any-change` exits `3` on any non-`UNCHANGED` item or non-comparable diff. |
| `--config <file>` | `check`, `diff` | Explicit config path. If omitted, `./crawlvet.config.json` is auto-detected. |
| `--allow-target-mapping` | `diff` | Allows comparing reports captured from different targets/domains (for example staging vs production). |
| `--allow-local` | `check`, `diff`, `robots` | CLI-only loopback opt-in (`localhost`, `127.0.0.1`, `[::1]`). Private, link-local, metadata, and reserved IPs remain blocked. |
| `--contact <https-url>` | `check`, `diff` | Appends ` (+<url>)` to `CrawlVet-check/1.0` (must be absolute `https://` public host, no credentials/query/fragment). |
| `--save-before <file>` / `--save-after <file>` | `diff` | Saves the baseline and/or candidate `CheckReport` v3 JSON snapshot captured during a live URL or directory `diff`. |
| `--label <text>` | `diff` | Records a label (for example `release-42`) on the diff output. |
| `--title <text>` / `--notes <text>` | `check`, `diff`, `render`, `batch` | Adds custom client/agency report title and contextual notes to portable zero-JS HTML reports (`0` `<script>`, 4 inline SVG charts) and portfolio rollups. |
| `--explain` | `check`, `diff`, `render`, `robots` | On `check`/`diff`/`render`, inlines `Why:`, `Expected signal:`, and `Rollback:` hints on regressions/attention items. On `robots`, prints exact winning directive, line number, matched group, and `AdsBot-Google`/`Mediapartners-Google` wildcard-ignore details. |
| `--quiet` / `-q` | all | Suppresses passing/chatter output in `pretty` mode (`robots`: warnings only; `ads`: issues only; never alters JSON/CSV stdout). |
| `--out <file>` | all | Writes output to `<file>` instead of stdout (disables ANSI colors automatically). |
| `--force` | `init` | Overwrites an existing config file (`init` exits `2` without `--force`). |
| `--no-color` | all except `batch` | Disables ANSI colors (accepted as a no-op on `init`). |
| `--paths <csv>` | `robots` | Comma-separated paths to simulate (default `/`). |

## Stdin, BOM safety, and multi-file input

All JSON and text inputs (`diff`, `--config`, `robots`, `ads`, `render`, `batch`, and stdin `-`) decode plain UTF-8, UTF-8 BOM, UTF-16 LE BOM, and UTF-16 BE BOM automatically — so Windows PowerShell output works without re-encoding.

`robots` and `ads` accept `-` for stdin or multiple positional arguments (cannot mix `-` with file/URL arguments):

```bash
cat ./public/robots.txt | npx crawlvet@1.0.0 robots - --paths /,/blog,/docs --explain
npx crawlvet@1.0.0 robots ./site-a/robots.txt ./site-b/robots.txt --format markdown

cat ./public/ads.txt | npx crawlvet@1.0.0 ads -
npx crawlvet@1.0.0 ads ./site-a/ads.txt ./site-b/ads.txt --format json
```

## Portable HTML reports

Every `check`, `diff`, or `render` command can emit a single offline-safe HTML file (`Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none';`, `0` `<script>`, `0` external requests) with optional `--title` and `--notes`:

```bash
npx crawlvet@1.0.0 check https://example.com --title "Client Release Audit" --notes "After CDN update" --format html --out report.html
npx crawlvet@1.0.0 render report.json --title "Executive Snapshot" --format html --out report.html
```

Sample output: [site/public/examples/report.html](../site/public/examples/report.html) (`66,059` bytes).

## Exit codes

- `0`: clean, or below threshold (`UNKNOWN` and `NOT_APPLICABLE` never fail).
- `1`: runtime error (unreadable file, JSON parse error, unexpected failure).
- `2`: invalid CLI usage or invalid `crawlvet.config.json`.
- `3`: policy threshold or expectation triggered (`--fail-on` / `--config`).

Next: [6 Real-World Scenarios](scenarios.md) · [Compare deployments](compare-deployments.md) · [Configuration](configuration.md) · [All 20 checks](checks.md) · [Architecture](../ARCHITECTURE.md)

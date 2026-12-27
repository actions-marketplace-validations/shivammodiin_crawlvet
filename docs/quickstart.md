# Quickstart

CrawlVet requires Node.js `>=22.14.0` and runs with zero accounts, zero database, and zero telemetry.

## Run without installing

```bash
npx crawlvet@1.0.0 check https://example.com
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
| `check` | `crawlvet check <url-or-domain> [options]` | Live SSRF-safe GETs (max `10`) |
| `diff` | `crawlvet diff <before.json> <after.json> [options]` | Offline |
| `robots` | `crawlvet robots <file-or-url\|-> [...] [options]` | Offline for files/stdin; guarded GET for URLs |
| `ads` | `crawlvet ads <file\|-> [...] [options]` | Offline |
| `playbook` | `crawlvet playbook [id\|key\|all] [options]` | Offline |
| `batch` | `crawlvet batch --reports <dir> [options]` | Offline |
| `render` | `crawlvet render <report.json> [options]` | Offline |
| `help` | `crawlvet help [command]` | Offline |

## Flags

| Flag | Commands | Notes |
| --- | --- | --- |
| `--profile auto\|saas\|publisher\|docs\|ci` | `check`, `init` | Default `auto` (`publisher` if raw HTML shows ad signals, else `saas`). For `init`, sets the scaffolded config `profile`. |
| `--format pretty\|html\|json\|markdown\|sarif\|github` | `check`, `render` | Default `pretty`. `diff` supports `pretty\|html\|json\|markdown\|github`. `robots`, `ads`, `playbook` support `pretty\|json\|markdown`. `batch` supports `json\|csv`. |
| `--fail-on never\|warn\|fail` | `check` | Default `never` in CLI unless configured in `crawlvet.config.json` (`ci` profile defaults to `fail`). |
| `--fail-on never\|regression\|any-change` | `diff` | `regression` exits `3` on `REGRESSION` or `COVERAGE_LOST`; `any-change` exits `3` on any non-`UNCHANGED` item or non-comparable diff. |
| `--config <file>` | `check`, `diff` | Explicit config path. If omitted, `./crawlvet.config.json` is auto-detected. |
| `--allow-target-mapping` | `diff` | Allows comparing reports captured from different targets/domains (for example staging vs production). |
| `--allow-local` | `check`, `robots` | CLI-only loopback opt-in (`localhost`, `127.0.0.1`, `[::1]`). Private, link-local, metadata, and reserved IPs remain blocked. |
| `--contact <https-url>` | `check` | Appends ` (+<url>)` to `CrawlVet-check/1.0` (must be absolute `https://` public host, no credentials/query/fragment). |
| `--label <text>` | `diff` | Records a label (for example `release-42`) on the diff output. |
| `--explain` | `check`, `render` | Inlines `Why:`, `Expected signal:`, and `Rollback:` hints on `WARN` and `FAIL` checks. |
| `--quiet` / `-q` | all | Suppresses passing/chatter output in `pretty` mode (`robots`: warnings only; `ads`: issues only; never alters JSON/CSV stdout). |
| `--out <file>` | all | Writes output to `<file>` instead of stdout (disables ANSI colors automatically). |
| `--force` | `init` | Overwrites an existing config file (`init` exits `2` without `--force`). |
| `--no-color` | all except `batch` | Disables ANSI colors (accepted as a no-op on `init`). |
| `--paths <csv>` | `robots` | Comma-separated paths to simulate (default `/`). |

## Stdin, BOM safety, and multi-file input

All JSON and text inputs (`diff`, `--config`, `robots`, `ads`, `render`, `batch`, and stdin `-`) decode plain UTF-8, UTF-8 BOM, UTF-16 LE BOM, and UTF-16 BE BOM automatically — so Windows PowerShell output works without re-encoding.

`robots` and `ads` accept `-` for stdin or multiple positional arguments (cannot mix `-` with file/URL arguments):

```bash
cat ./public/robots.txt | npx crawlvet@1.0.0 robots - --paths /,/blog,/docs
npx crawlvet@1.0.0 robots ./site-a/robots.txt ./site-b/robots.txt --format markdown

cat ./public/ads.txt | npx crawlvet@1.0.0 ads -
npx crawlvet@1.0.0 ads ./site-a/ads.txt ./site-b/ads.txt --format json
```

## Portable HTML reports

Every `check`, `diff`, or `render` command can emit a single offline-safe HTML file (`Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none';`, `0` `<script>`, `0` external requests):

```bash
npx crawlvet@1.0.0 check https://example.com --format html --out report.html
npx crawlvet@1.0.0 render report.json --format html --out report.html
```

Sample output: [site/public/examples/report.html](../site/public/examples/report.html) (`39,978` bytes).

## Exit codes

- `0`: clean, or below threshold (`UNKNOWN` and `NOT_APPLICABLE` never fail).
- `1`: runtime error (unreadable file, JSON parse error, unexpected failure).
- `2`: invalid CLI usage or invalid `crawlvet.config.json`.
- `3`: policy threshold or expectation triggered (`--fail-on` / `--config`).

Next: [Compare deployments](compare-deployments.md) · [Configuration](configuration.md) · [All 20 checks](checks.md)

# CI Integration, GitHub Action & SARIF 2.1.0

CrawlVet is built for deterministic CI gates: one bounded network check, machine-stable JSON, SARIF 2.1.0 for Code Scanning, Markdown step summaries and exit codes that never turn `UNKNOWN` into failure or success.

Related: [README](../README.md) · [Use cases](use-cases.md) · [Checks reference](checks-reference.md) · [MCP & agents](mcp-and-agents.md)

## Exit codes (contract)

| Code | Meaning | When produced |
| --- | --- | --- |
| `0` | Clean, or below the `--fail-on` threshold | Default run, or threshold not met. `UNKNOWN` and `NOT_APPLICABLE` never trigger `3`. |
| `1` | Runtime or unexpected error | Unreadable input file, JSON parse failure, failed fetch outside a report, unexpected exception. |
| `2` | Invalid CLI usage | Bad flag, missing argument, invalid enum value, unknown subcommand, unsupported operation (for example SARIF output for a diff file). |
| `3` | Policy threshold triggered | `check --fail-on warn`, `check --fail-on fail`, `diff --fail-on regression`, `diff --fail-on any-change`. |

`--fail-on` values:

- `check --fail-on warn`: exit `3` when any result is `WARN` or `FAIL`.
- `check --fail-on fail`: exit `3` only when any result is `FAIL`. (Default when `--fail-on` is omitted in the Action, not in the CLI; the CLI without `--fail-on` always exits `0`.)
- `diff --fail-on regression`: exit `3` for `REGRESSION` or `COVERAGE_LOST` entries.
- `diff --fail-on any-change`: exit `3` when any check, page or bot classification other than `UNCHANGED` is present.

## GitHub Action reference (`action.yml`)

```yaml
- uses: crawlvet/crawlvet@v1
  with:
    mode: check
    target: https://example.com
```

The Action is a composite action. It installs Node via `actions/setup-node@v4`, runs `packages/cli/action/run.mjs`, executes the network check exactly once with `--format json`, and then renders annotations, Markdown summary and SARIF locally from the saved report (no second fetch).

### Inputs

| Input | Required | Default | Values / behavior |
| --- | --- | --- | --- |
| `mode` | no | `check` | `check` runs a live check; `diff` compares two saved `CheckReport` JSON files. |
| `target` | check mode | `''` | URL or domain to check. Loopback targets require `allow-local: 'true'`. |
| `before` | diff mode | `''` | Path to the baseline `CheckReport` JSON file. |
| `after` | diff mode | `''` | Path to the new `CheckReport` JSON file. |
| `profile` | no | `auto` | `auto`, `saas`, `publisher`, `docs` or `ci`. |
| `fail-on` | no | `fail` | `warn`, `fail`, `regression`, `any-change` or `none`. In `diff` mode, `fail` maps to `regression` and `warn` maps to `any-change`; `none` disables the generated gate (report only). |
| `allow-local` | no | `false` | `'true'` permits loopback targets (`localhost`, `127.0.0.1`, `[::1]`) for local preview servers. Private and metadata ranges stay blocked. |
| `contact` | no | `''` | Optional public HTTPS contact URL appended to `CrawlVet-check/1.0` as ` (+url)`. |
| `label` | no | `''` | Optional label recorded on a diff report. |
| `sarif-file` | no | `''` | Path to write SARIF 2.1.0 output (check mode only). |
| `json-file` | no | `''` | Path to write the JSON report (check mode) or diff output (diff mode). Defaults to a file under `RUNNER_TEMP`. |
| `annotations` | no | `true` | `'true'` emits GitHub workflow command annotations (`::error` / `::warning`). |
| `summary` | no | `true` | `'true'` appends the Markdown report to `GITHUB_STEP_SUMMARY`. |
| `node-version` | no | `22` | Node.js version used to run the CLI. |

### Outputs

| Output | Description |
| --- | --- |
| `exit-code` | CLI exit code: `0` clean, `3` threshold triggered, `1` runtime error, `2` usage error. |
| `report-path` | Path to the JSON report (check mode) or diff (diff mode) written by the action. |
| `sarif-path` | Path to the SARIF file when `sarif-file` is set in check mode (empty string otherwise). |

If the CLI exits `1` or `2`, the action still writes `exit-code` and exits with that code, but skips rendering from a missing report. SARIF generation applies to check reports only; diff files cannot be rendered as SARIF (`render --format sarif` on a diff exits `2`).

### Check mode with SARIF Code Scanning

Requires `security-events: write` permission for the SARIF upload and `contents: read` to check out the repository.

```yaml
name: CrawlVet
on:
  push:
    branches: [main]
  pull_request:
    branches: [main]

permissions:
  contents: read
  security-events: write

jobs:
  crawlvet:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - name: Run CrawlVet check
        uses: crawlvet/crawlvet@v1
        with:
          mode: check
          target: https://example.com
          profile: auto
          fail-on: fail
          annotations: 'true'
          summary: 'true'
          json-file: crawlvet-report.json
          sarif-file: crawlvet.sarif

      - name: Upload SARIF to GitHub Code Scanning
        if: always()
        uses: github/codeql-action/upload-sarif@v3
        with:
          sarif_file: crawlvet.sarif
          category: crawlvet

      - name: Upload JSON report
        if: always()
        uses: actions/upload-artifact@v4
        with:
          name: crawlvet-report
          path: |
            crawlvet-report.json
            crawlvet.sarif
          if-no-files-found: ignore
```

`if: always()` keeps the SARIF upload running when the check step exits `3`. Complete workflow: [examples/code-scanning-sarif.yml](../examples/code-scanning-sarif.yml).

### Before/after diff mode

```yaml
- name: Baseline check
  uses: crawlvet/crawlvet@v1
  with:
    mode: check
    target: https://example.com
    fail-on: none
    annotations: 'false'
    summary: 'false'
    json-file: baseline/before.json

- name: Deploy
  run: echo "deploy the new release here"

- name: Post-release check
  uses: crawlvet/crawlvet@v1
  with:
    mode: check
    target: https://example.com
    fail-on: none
    annotations: 'false'
    summary: 'false'
    json-file: baseline/after.json

- name: Regression gate
  uses: crawlvet/crawlvet@v1
  with:
    mode: diff
    before: baseline/before.json
    after: baseline/after.json
    fail-on: regression
    label: release-${{ github.run_number }}
```

Diff classifications:

| Classification | Meaning | GitHub annotation level |
| --- | --- | --- |
| `REGRESSION` | Observed status moved to a worse observed status (`PASS` → `WARN`/`FAIL`, or `WARN` → `FAIL`), or page/bot status regressed. | `error` |
| `IMPROVEMENT` | Observed status moved to a better observed status. | `notice` |
| `COVERAGE_LOST` | Prior observed result became `UNKNOWN` or `NOT_APPLICABLE`; also lost pages/fields/bots. Never treated as a recovery. | `warning` |
| `COVERAGE_GAINED` | `UNKNOWN`/`NOT_APPLICABLE` became observed, or a page/field/bot appeared. Never treated as an improvement. | `notice` |
| `NOT_COMPARABLE` | Reports cannot be compared check-by-check (invalid report, schema mismatch, check-set mismatch, domain mismatch, or unordered transition). | `notice` |
| `UNCHANGED` | Same status on both sides. | none |

`diff --fail-on regression` gates on `REGRESSION` + `COVERAGE_LOST`. `diff --fail-on any-change` gates on anything other than `UNCHANGED` (including improvements and coverage gains). Complete workflow: [examples/before-after-release-diff.yml](../examples/before-after-release-diff.yml).

### PR preview gate with `--allow-local`

For a preview server that listens on loopback inside the runner (CI job, VM, container):

```yaml
- name: Build and start local preview
  run: |
    corepack enable
    corepack pnpm install --frozen-lockfile
    corepack pnpm build
    corepack pnpm preview -- --port 4321 --host 127.0.0.1 &
    npx --yes wait-on http://127.0.0.1:4321

- name: Run CrawlVet against the preview
  uses: crawlvet/crawlvet@v1
  with:
    mode: check
    target: http://127.0.0.1:4321
    profile: auto
    fail-on: fail
    allow-local: 'true'
    annotations: 'true'
    summary: 'true'
    json-file: crawlvet-report.json
    sarif-file: crawlvet.sarif
```

Rules for local previews:

- `allow-local: 'true'` permits **only** `localhost`, `127.0.0.1` and `[::1]`; every resolved address must be loopback. Metadata, private, link-local and reserved addresses stay blocked.
- In local mode, checks 2 (`host-canonicalization`) and 13 (`https-hsts`) are `NOT_APPLICABLE`, and check 1 passes only for a clean `200` with ≤2 redirects over `http://` or `https://`.
- A hosted preview URL is a public target: use it directly as `target` with `allow-local: 'false'` (default).
- For a diff against a preview, both reports must share the same normalized domain; loopback reports compare only with loopback reports for the same hostname.

Complete workflow: [examples/pr-preview-gate.yml](../examples/pr-preview-gate.yml).

### Scheduled monitoring

[examples/scheduled-monitor.yml](../examples/scheduled-monitor.yml) runs a weekly read-only check with artifacts and step summary. Use `cron` scheduling with a public target; `fail-on: fail` and `annotations`/`summary` can be adjusted for ticket-friendly monitoring.

## Generic CI and GitLab CI

CrawlVet is a plain Node CLI, so any CI system can call it with `npx` or a local install:

```bash
npx --yes crawlvet check https://example.com --profile auto --fail-on fail --format json --out crawlvet-report.json
npx --yes crawlvet render crawlvet-report.json --format sarif --out crawlvet.sarif
npx --yes crawlvet render crawlvet-report.json --format markdown --out crawlvet-summary.md
```

GitLab CI example:

```yaml
crawlvet:
  image: node:22
  script:
    - |
      set +e
      npx --yes crawlvet check https://example.com --format json --out crawlvet-report.json --fail-on fail
      code=$?
      if [ -f crawlvet-report.json ]; then
        npx --yes crawlvet render crawlvet-report.json --format sarif --out crawlvet.sarif
        npx --yes crawlvet render crawlvet-report.json --format markdown --out crawlvet-summary.md
      fi
      exit "$code"
  artifacts:
    when: always
    paths:
      - crawlvet-report.json
      - crawlvet.sarif
      - crawlvet-summary.md
```

Notes:

- `--format github` emits GitHub workflow commands (`::error title=CrawlVet #ID key::message`, `::warning ...`); safe to ignore in other CI systems.
- `--format markdown` is suitable for PR comments, build summaries and chat relays; no external services are called by CrawlVet.
- `crawlvet diff --format json|markdown|github` has no SARIF renderer; generate SARIF from a check report only.
- `crawlvet batch --reports <dir> --format json|csv` aggregates saved v3 reports for portfolio or research pipelines.
- `--no-color` is always safe for logs; when output is not a TTY or `--out` is used, colors are disabled automatically.

## SARIF 2.1.0 mapping

`crawlvet check --format sarif` (or `crawlvet render report.json --format sarif`) produces a SARIF 2.1.0 log:

- `$schema`: `https://json.schemastore.org/sarif-2.1.0.json`
- `version`: `2.1.0`
- `runs[0].tool.driver`: `name: "crawlvet"`, `version: "1.0.0"`, `informationUri: "https://github.com/crawlvet/crawlvet"`, and 20 `rules` in check order.
- Each rule: `id: "CV001"…"CV020"`, `name` = check key, `shortDescription` = check title, `fullDescription` = title + domain label, `helpUri` + `help.text` / `help.markdown` populated from the fix playbook (why, WordPress/Cloudflare/generic steps, expected signal, re-check window, rollback), plus `properties.checkId`, `key`, `domain`, `domainLabel`, `tags`.
- `runs[0].results` contains **only `FAIL` and `WARN`** checks. `level` is `"error"` for `FAIL` and `"warning"` for `WARN`. Each result carries `ruleId`, `ruleIndex`, `message.text` (`title - evidence`), one `locations[].physicalLocation.artifactLocation.uri` pointing at the checked target (or `index.html` when the target is empty), and `properties.checkId`, `key`, `status`.
- `PASS`, `UNKNOWN` and `NOT_APPLICABLE` are intentionally **not** SARIF results. Coverage is explicit in both `runs[0].properties.coverageSummary` and `runs[0].invocations[0].properties.coverageSummary`: `checkCount`, `reportedCount`, `observedCount`, `passCount`, `warnCount`, `failCount`, `unknownCount`, `notApplicableCount`, `requestsUsed`, `maxRequests`, `effectiveProfile`.

Rule ID map:

| Rule ID | Check ID | Check key |
| --- | --- | --- |
| `CV001` | 1 | `homepage-https` |
| `CV002` | 2 | `host-canonicalization` |
| `CV003` | 3 | `robots-access` |
| `CV004` | 4 | `sitemap-reachable` |
| `CV005` | 5 | `sample-status` |
| `CV006` | 6 | `sample-indexability` |
| `CV007` | 7 | `canonical-host` |
| `CV008` | 8 | `ads-txt-reachable` |
| `CV009` | 9 | `ads-txt-publisher` |
| `CV010` | 10 | `ad-script` |
| `CV011` | 11 | `analytics-tag` |
| `CV012` | 12 | `structured-data-types` |
| `CV013` | 13 | `https-hsts` |
| `CV014` | 14 | `redirect-chain` |
| `CV015` | 15 | `canonical-integrity` |
| `CV016` | 16 | `ads-txt-hygiene` |
| `CV017` | 17 | `sitemap-health` |
| `CV018` | 18 | `latency-payload` |
| `CV019` | 19 | `consent-ad-signals` |
| `CV020` | 20 | `structured-open-graph` |

Upload pattern: `github/codeql-action/upload-sarif@v3` with `sarif_file` pointing at the written file, optional `category: crawlvet`. Keep `if: always()` on the upload step so exit code `3` from the gate still publishes findings.

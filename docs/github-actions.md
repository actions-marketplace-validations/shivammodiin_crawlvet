# GitHub Actions & SARIF 2.1.0

`shivammodiin/crawlvet@v1` is a JavaScript GitHub Action defined in [action.yml](../action.yml) with `runs.using: 'node24'` and `main: 'packages/cli/action/dist/run.mjs'`. It runs the minified, committed self-contained Action bundle directly on GitHub Actions' Node 24 runtime (zero `node_modules`, zero install step), executes CrawlVet once to save JSON, and renders portable HTML, Markdown job summaries (with hardened `$GITHUB_STEP_SUMMARY` escaping), optional sticky PR comments, workflow annotations, and SARIF 2.1.0 locally from that saved file (no second crawl).

Generate validated workflows visually with the offline [**Config & CI Builder**](https://shivammodiin.github.io/crawlvet/config-builder/).

## Action inputs

| Input | Default | Description |
| --- | --- | --- |
| `mode` | `check` | `check` (live URL or local `./dist` build dir) or `diff` (compare JSON, URLs, mixed, or build dirs). |
| `target` | `''` | URL, domain, or static build directory (`./dist`) to check (`mode: check`). Loopback requires `allow-local: 'true'`. |
| `base-url` | `''` | Canonical public URL (`https://example.com`) used when auditing a static build directory (`./dist`, `observationMode: 'local-files'`, `0` network requests). |
| `baseline-path` | `''` | Baseline `CheckReport` JSON path, URL, or build directory (`mode: diff`). |
| `before` | `''` | Deprecated alias for `baseline-path` when `baseline-path` is unset. |
| `after` | `''` | New `CheckReport` JSON path, URL, or build directory (`mode: diff`). |
| `config` | `''` | Optional `crawlvet.config.json` path (`check` or `diff` mode). |
| `profile` | `auto` | `auto`, `saas`, `publisher`, `docs`, or `ci`. |
| `fail-on` | `fail` | `never`, `warn`, `fail`, `regression`, or `any-change` (`none` aliases `never`). In `diff` mode, `fail` maps to `regression` and `warn` maps to `any-change`. |
| `allow-local` | `'false'` | `'true'` allows loopback hosts (`localhost`, `127.0.0.1`, `[::1]`) only. |
| `allow-target-mapping` | `'false'` | `'true'` allows `mode: diff` across two different hostnames (for example staging vs production). |
| `contact` | `''` | Public `https://` contact URL appended to `CrawlVet-check/1.0`. |
| `label` | `''` | Optional label recorded on a diff report. |
| `title` | `''` | Optional custom report title embedded in portable zero-JS HTML exports. |
| `notes` | `''` | Optional contextual notes embedded in portable zero-JS HTML exports. |
| `comment-on-pr` | `'false'` | Opt-in `'true'` posts or updates a sticky pull-request summary comment. Defaults to `'false'` so workflows keep minimal `contents: read` permissions; enabling requires `pull-requests: write`. |
| `comment-id` | `''` | Optional marker identifier to distinguish multiple sticky PR comments in a matrix workflow. |
| `json-file` | `''` | Output path for the JSON report or diff. |
| `html-file` | `''` | Output path for the portable self-contained HTML report or diff. |
| `sarif-file` | `''` | Output path for SARIF 2.1.0 (`mode: check`). Never fabricates source file paths for external URLs. |
| `annotations` | `'true'` | Emit GitHub workflow command annotations (`::error`, `::warning`, `::notice`). |
| `summary` | `'true'` | Append Markdown report to `GITHUB_STEP_SUMMARY`. |
| `node-version` | `'24'` | Deprecated and ignored; kept for workflow backwards compatibility (`runs.using: 'node24'`). |

## Action outputs

| Output | Description |
| --- | --- |
| `status` | `pass`, `fail` (threshold triggered), `error` (runtime error), or `usage-error`. |
| `fail-count` | Count of `FAIL` checks from JSON summary (`0` in diff mode). |
| `warn-count` | Count of `WARN` checks from JSON summary (`0` in diff mode). |
| `regression-count` | Count of `summary.regressions` in diff mode (`0` in check mode); coverage losses remain separate in diff JSON and summary. |
| `report-json-path` | Written JSON report/diff path. |
| `report-html-path` | Written portable HTML report/diff path. |
| `pr-comment-url` | URL of the created or updated pull-request comment when `comment-on-pr: 'true'`. |
| `exit-code` | Compatibility alias: CLI exit code (`0`, `1`, `2`, `3`). |
| `report-path` | Compatibility alias for `report-json-path`. |
| `sarif-path` | Written SARIF path when `sarif-file` is set. |

## Opt-in PR comments (`comment-on-pr`)

By default, `comment-on-pr` is `'false'` so standard workflows run cleanly with `permissions: { contents: read }`. To post or update a sticky summary comment on pull requests, add `pull-requests: write` and opt in explicitly:

```yaml
permissions:
  contents: read
  pull-requests: write

steps:
  - uses: shivammodiin/crawlvet@v1
    with:
      mode: check
      target: ./dist
      base-url: https://example.com
      comment-on-pr: 'true'
      comment-id: docs-preview
      title: Docs PR Preview Audit
      html-file: reports/report.html
```

## Workflow examples

Copy-paste workflows and universal CI recipes live in `examples/`:

- [examples/nextjs-pr-preview.yml](../examples/nextjs-pr-preview.yml) — builds a Next.js app, serves on `127.0.0.1:3000`, runs `shivammodiin/crawlvet@v1` with `allow-local: 'true'`, stops the server, and uploads JSON + 4-chart HTML artifacts.
- [examples/astro-static-preview.yml](../examples/astro-static-preview.yml) — builds an Astro static site, serves on `127.0.0.1:4321`, checks with `allow-local: 'true'`, and uploads JSON + HTML artifacts.
- [examples/scheduled-site-check.yml](../examples/scheduled-site-check.yml) — weekly live check, restores the previous report via `actions/cache/restore@v5`, diffs against the previous run (`baseline-path`), saves the new baseline, and uploads artifacts.
- [examples/vercel-netlify-preview-diff.yml](../examples/vercel-netlify-preview-diff.yml) — `deployment_status` trigger diffing Production against Vercel or Netlify preview URLs (`allow-target-mapping: 'true'`, with fallback guidance for auth-protected previews).
- [examples/gitlab-ci.yml](../examples/gitlab-ci.yml) — two `node:24-alpine` GitLab CI jobs: offline `./dist` auditing + Review App diff exposing a portable zero-JS HTML report.
- [examples/lint-staged.json](../examples/lint-staged.json) — pre-commit `robots.txt` and `ads.txt` linting (`--fail-on issue` exits `3` before broken files are committed).
- [examples/preview-test.spec.ts](../examples/preview-test.spec.ts) — Vitest / `node:test` preview regression test using `crawlvet/sdk`.

Always put `if: always()` on artifact upload and SARIF upload steps so exit code `3` does not hide the report.

## SARIF 2.1.0 mapping

`crawlvet check --format sarif` (or `render report.json --format sarif`) emits SARIF 2.1.0:

- Rules `CV001`–`CV020` map 1:1 to check IDs `1`–`20` with `helpUri` pointing to `https://github.com/shivammodiin/crawlvet/blob/main/docs/checks.md#<key>` and playbook guidance in `help.text` / `help.markdown`.
- Only `FAIL` (`error`) and `WARN` (`warning`) checks appear in `runs[0].results`. `PASS`, `UNKNOWN`, and `NOT_APPLICABLE` are omitted from `results` so Code Scanning stays signal-rich, while explicit counts are stored in `invocations[0].properties.coverageSummary` and `runs[0].properties.coverageSummary`.
- `artifactLocation.uri` records the checked URL target (never fabricated local source paths).

```yaml
permissions:
  contents: read
  security-events: write

steps:
  - uses: shivammodiin/crawlvet@v1
    with:
      mode: check
      target: https://example.com
      sarif-file: reports/crawlvet.sarif
      json-file: reports/crawlvet.json

  - if: always()
    uses: github/codeql-action/upload-sarif@v4
    with:
      sarif_file: reports/crawlvet.sarif
      category: crawlvet
```

## Generic CI (GitLab, Buildkite, shell)

```bash
set +e
npx --yes crawlvet@1.0.0 check https://example.com --fail-on fail --format json --out report.json
code=$?
if [ -f report.json ]; then
  npx --yes crawlvet@1.0.0 render report.json --format html --out report.html
  npx --yes crawlvet@1.0.0 render report.json --format sarif --out crawlvet.sarif
fi
exit "$code"
```

Next: [Compare deployments](compare-deployments.md) · [Checks](checks.md) · [Troubleshooting](troubleshooting.md)

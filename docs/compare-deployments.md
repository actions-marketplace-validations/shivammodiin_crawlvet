# Compare Deployments

CrawlVet's primary workflow is comparing before and after states across deployments, plugin updates, theme changes, DNS edits, or CDN rule changes. `crawlvet diff <before> <after>` accepts **two saved `CheckReport` v3 JSON files**, **two live URLs**, **mixed JSON + URL**, or **two static build directories** (`./dist-prev` vs `./dist`).

## One-command live or mixed diff

```bash
# Compare two live hosts directly (staging vs production) and save both snapshots
npx crawlvet@1.0.0 diff https://staging.example.com https://example.com \
  --allow-target-mapping \
  --save-before staging.json \
  --save-after prod.json \
  --label release-2026-12-27 \
  --title "Release 2026-12-27 Audit" \
  --notes "Staging vs production before cutover" \
  --fail-on regression \
  --format html \
  --out diff.html

# Compare a saved baseline JSON directly against live production
npx crawlvet@1.0.0 diff before.json https://example.com \
  --profile publisher \
  --save-after after.json \
  --fail-on regression \
  --format html \
  --out diff.html

# Compare two local static build directories completely offline (0 network requests)
npx crawlvet@1.0.0 diff ./dist-before ./dist-after --fail-on regression --format html --out build-diff.html
```

## Standard 3-command snapshot workflow

```bash
# 1. Capture baseline before changing the site
npx crawlvet@1.0.0 check https://example.com --format json --out before.json

# 2. Deploy, update plugins, purge cache, or change edge rules

# 3. Re-check and fail CI on regressions or lost coverage
npx crawlvet@1.0.0 check https://example.com --format json --out after.json
npx crawlvet@1.0.0 diff before.json after.json \
  --label release-2026-12-27 \
  --fail-on regression \
  --format html \
  --out diff.html
```

Supported live/mixed `diff` flags: `--profile`, `--allow-local`, `--contact`, `--save-before`, `--save-after`, `--allow-target-mapping`, `--config`, `--label`, `--title`, `--notes`, `--explain`, `--fail-on`, `--format`, `--out`, `--quiet`, `--no-color`.

Re-render any saved report or diff offline with `crawlvet render`:

```bash
npx crawlvet@1.0.0 render before.json --title "Client Baseline" --notes "Pre-migration" --format html --out before.html
```

(SARIF output applies to check reports only; passing a diff to `render --format sarif` exits `2`.)

## Transition classes

| Class | Meaning | Fails `--fail-on regression`? |
| --- | --- | --- |
| `REGRESSION` | Observed severity worsened (`PASS → WARN/FAIL`, `WARN → FAIL`), page field regressed, or bot flipped `allow → block`. | Yes (`exit 3`) |
| `COVERAGE_LOST` | Previously observed status became `UNKNOWN` or `NOT_APPLICABLE` (for example a new WAF block hiding a prior `PASS` or `FAIL`). Never treated as a recovery. | Yes (`exit 3`, unless `policy.coverageLoss: "ignore"`) |
| `IMPROVEMENT` | Observed severity improved (`FAIL → WARN/PASS`, `WARN → PASS`), or bot flipped `block → allow`. | No (`any-change` fails) |
| `COVERAGE_GAINED` | Previously `UNKNOWN`/`NOT_APPLICABLE` item is now observed. Never treated as an improvement. | No (`any-change` fails) |
| `NOT_COMPARABLE` | Schema mismatch, check-set mismatch, observation-mode mismatch, invalid report, domain mismatch, or unavailable on both sides. | No (`any-change` fails) |
| `UNCHANGED` | Identical status before and after. | No |

## Comparing different targets (staging vs production)

By default, `diff` rejects mismatched domains as `NOT_COMPARABLE` (`DOMAIN_MISMATCH`). When intentionally comparing a preview/staging host against production, opt in explicitly:

```bash
npx crawlvet@1.0.0 diff prod.json staging.json \
  --allow-target-mapping \
  --label pr-142 \
  --fail-on regression
```

Review `host-canonicalization` and `canonical-host` findings carefully when mapping across hostnames, since staging hosts often differ intentionally.

## Offline browser `/compare/` workbench (dual-mode + 4 inline SVG charts)

For visual inspection without installing Node or uploading data anywhere, open the offline browser workbench at [`https://shivammodiin.github.io/crawlvet/compare/`](https://shivammodiin.github.io/crawlvet/compare/) (clean plain-Markdown twin: [`/compare/index.md`](https://shivammodiin.github.io/crawlvet/compare/index.md)).

- **Dual Mode:** drop **1 `report.json`** to inspect a single site snapshot with all 4 inline SVG charts, OR drop **2 JSON files** together to auto-sort older → Before / newer → After (`Swap Before ↔ After` included; UTF-8, UTF-8 BOM, UTF-16 LE/BE BOM supported).
- **4 Zero-JS Executive SVG Charts** (also embedded directly inside `--format html` portable reports): Verdict Shift Bar, Honest Evidence Coverage Meter (never a fake `0–100` score), Staged Latency Breakdown (`DNS`/`TCP`/`TLS` vs Post-TLS Wait, or `"Local build — network timing N/A"`), and Grouped 10-Bot Access Shift Matrix with winning `robots.txt` line traces.
- **1-Click Cross-Host Toggle:** when domains differ, click **"Compare different hosts anyway (e.g. prod vs staging)"** directly in the notice banner.
- **4 Pure Client-Side Exports (0 uploads):** Download Portable HTML, Download Diff/Report JSON, Copy PR/Slack Markdown, and **Copy Plain-English Client Email**, plus 5 instant synthetic demos (`#example=accidental-noindex`, `#example=wordpress-plugin-update`, `#example=coverage-lost`, `#example=clean-release`, `#example=migration-trap`).

Try the [site migration demo](https://shivammodiin.github.io/crawlvet/compare/#example=migration-trap). A redirect to staging, a wildcard robots rule and a staging canonical produce five warnings. Deferred analytics move check 11 from `PASS` to `UNKNOWN`, so the diff records one loss of coverage.

When `--config` is passed (or `./crawlvet.config.json` is auto-detected), `crawlvet diff` honors `ignore[]` (preserving raw evidence and ignore reasons), `policy.failOn`, and `policy.coverageLoss`. Markdown tables escape pipes, line breaks, and markup safely.

## Schema contract

Diff output conforms to [schemas/diff.v1.schema.json](../schemas/diff.v1.schema.json) (`schemaVersion: "1"`, `additionalProperties: false`). Check inputs conform to [schemas/report.v3.schema.json](../schemas/report.v3.schema.json).

Next: [Configuration](configuration.md) · [GitHub Actions](github-actions.md) · [WordPress maintenance](wordpress-maintenance.md)

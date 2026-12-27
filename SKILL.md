---
name: crawlvet
description: Use CrawlVet to audit public or loopback websites for technical SEO, robots.txt AI-bot rules, /llms.txt, ads.txt, metadata, HTTPS/HSTS and server TTFB hygiene, and to compare before/after deployment reports. Trigger when a task asks whether a site is crawlable, indexable, ad-stack ready, AI-crawler compliant, or regressed after a change.
---

# CrawlVet — agent workflow skill

CrawlVet (`crawlvet@1.0.0`, `crawlvet-mcp@1.0.0`) is a polite, read-only, SSRF-safe checker: 20 deterministic checks (`v3`), 10-bot `robots.txt` matrix, non-scored `/llms.txt` classification, structural `ads.txt` lint, coverage-aware diffs, portable HTML reports, and fix playbooks with rollback hints. At most `10` GET requests per run, no JavaScript, no cookies, zero telemetry, Node.js `>=22.14.0`.

## Choose the right interface

- **CLI (`crawlvet`)**: shell access, `crawlvet init`, CI artifacts, `--config` (on both `check` and `diff`), `--format html|json|markdown|sarif|github|pretty`, BOM-safe file/stdin `-` reading (UTF-8, UTF-8 BOM, UTF-16 LE/BE), multi-file `robots`/`ads`, `batch`, `render`, or loopback previews (`--allow-local`).
- **MCP (`crawlvet-mcp`)**: local stdio MCP server (`io.github.shivammodiin/crawlvet`, `glama.json`) for public URL checks, report diffs, offline `robots.txt`/`ads.txt` checks, and playbook lookup. Compact JSON `<6,400` chars. Not one-click installable in hosted ChatGPT.
- **Offline browser tools & clean `.md` twins** (`https://shivammodiin.github.io/crawlvet/`): `/compare/` (3 synthetic scenarios + BOM-safe JSON upload), `/robots-txt-checker/`, `/ads-txt-checker/`, `/playbooks/`, `/study/200-site-crawler-report/`, plus `.../index.md` twins linked from `llms.txt`.

## Common commands

```bash
npx crawlvet@1.0.0 init --profile saas
npx crawlvet@1.0.0 check https://example.com --fail-on fail --format json --out report.json
npx crawlvet@1.0.0 check https://example.com --config crawlvet.config.json --format html --out report.html
npx crawlvet@1.0.0 check http://127.0.0.1:3000 --allow-local --fail-on fail
npx crawlvet@1.0.0 diff before.json after.json --config crawlvet.config.json --label release-42 --format html --out diff.html
npx crawlvet@1.0.0 diff prod.json staging.json --allow-target-mapping --label pr-142
cat robots.txt | npx crawlvet@1.0.0 robots - --paths /,/blog,/docs --format markdown
npx crawlvet@1.0.0 ads ./public/ads.txt --format json
npx crawlvet@1.0.0 playbook 18 --format markdown
npx crawlvet@1.0.0 render report.json --format sarif --out crawlvet.sarif
npx crawlvet@1.0.0 batch --reports ./reports --format csv --out portfolio.csv
```

## Safe target rules

1. Public `http(s)` URLs and domains run with strict SSRF checks and connect-time IP pinning.
2. Loopback targets (`localhost`, `127.0.0.1`, `[::1]`) require explicit `--allow-local` on the CLI only; private, link-local, metadata, and reserved ranges stay blocked. Without `--allow-local`, `crawlvet check http://127.0.0.1:3000` keeps `stdout` pure (`UNKNOWN`/`ssrf`) and prints a one-line `stderr` hint (suppressed by `--quiet` / `-q`).
3. `allowLocal` / `allow_local` is permanently forbidden in `crawlvet-mcp` (rejected with JSON-RPC `-32602`). Never ask MCP to check localhost.
4. `crawlvet.config.json` (`schemas/config.v1.schema.json`) accepts optional `"$schema"` (`1–512` chars, ignored at runtime) for editor autocomplete, and cannot enable `allowLocal`, weaken SSRF, bypass `robots.txt`, or raise the 10-request cap (unknown/forbidden keys exit `2`).
5. Never bypass WAFs/CAPTCHA, spoof crawlers, or increase request volume.

## Exit codes and honest status interpretation

- Exit codes: `0` clean or below threshold (`UNKNOWN`/`NOT_APPLICABLE` never fail) · `1` runtime error · `2` invalid CLI usage or config · `3` policy threshold or expectation triggered.
- `PASS`, `WARN`, `FAIL` are observed verdicts. `UNKNOWN` carries `unknownReason` (`waf`, `paywall`, `robots`, `network`, `dns`, `tls`, `timeout`, `budget`, `js`, `ssrf`, `parse`, `not_observed`) — never report `UNKNOWN` as `PASS` or `FAIL`.
- `NOT_APPLICABLE` is neither pass nor fail.
- `COVERAGE_LOST` in diffs (observed → `UNKNOWN`/`NOT_APPLICABLE`) is never a recovery; `COVERAGE_GAINED` is never an improvement.
- Check `#3` (`robots-access`): only `Googlebot`, `AdsBot-Google`, and `Mediapartners-Google` drive the verdict. `Google-Extended` is a product-use control token (not Search indexing); `ChatGPT-User` is a user-initiated fetch token.
- `/llms.txt` is non-scored; Google Search ignores `llms.txt` for ranking.
- Check `#18` measures server TTFB after DNS+TCP+TLS (`WARN >800 ms`, `FAIL >1800 ms`); HTML bytes are advisory.

## Before/after diff loop and playbooks

1. Save `before.json` (`check --format json --out before.json`).
2. Apply one change and re-check to `after.json` with the same profile.
3. Run `diff before.json after.json --fail-on regression --label <change>` (or MCP `diff_reports`, where malformed inputs return `isError: true` + `INVALID_REPORT` while valid `NOT_COMPARABLE` diffs return `isError: false`).
4. For every `WARN`/`FAIL`, fetch `crawlvet playbook <id>` (or MCP `get_fix_playbook`) and quote its expected signal, verification window, and rollback step.

## Never claim

- Never claim a WAF or challenge was bypassed, or that an `UNKNOWN` check passed.
- Never claim `COVERAGE_LOST` is a recovery or `COVERAGE_GAINED` is an improvement.
- Never claim ranking, traffic, revenue, ad fill, or operator intent.
- Never invent SEO scores or claim `/llms.txt` guarantees model retrieval or search ranking.
- Never report verification commands you did not actually run.

---
name: crawlvet
description: Use CrawlVet to audit public URLs, loopback previews, or static ./dist builds for technical SEO, robots.txt AI-bot rules, /llms.txt, ads.txt, metadata, HTTPS/HSTS and server TTFB hygiene, and to compare before/after deployment reports. Trigger when a task asks whether a site is crawlable, indexable, ad-stack ready, AI-crawler compliant, or regressed after a change.
---

# CrawlVet — agent workflow skill

CrawlVet (`crawlvet@1.0.0`, `crawlvet-mcp@1.0.0`) is a polite, read-only, SSRF-safe checker: 20 deterministic checks (`v3`), offline `./dist` build audits (`0` requests), 10-bot `robots.txt` debugger (`--explain`), non-scored `/llms.txt` classification, structural `ads.txt` lint, coverage-aware diffs (JSON, live URLs, mixed, or build dirs), branded portable HTML reports (`--title`/`--notes`), and fix playbooks with rollback hints. At most `10` GET requests per live run, no JavaScript, no cookies, zero telemetry, Node.js `>=22.14.0`.

## Choose the right interface

- **CLI (`crawlvet`)**: shell access, `crawlvet init`, offline `check ./dist --base-url <url>`, live or mixed `diff` (with `--explain`), `robots --explain --fail-on issue`, `ads --fail-on issue`, `--title`/`--notes` 4-chart zero-JS HTML exports, `--config` (on both `check` and `diff`), `--format html|json|markdown|sarif|github|pretty`, BOM-safe file/stdin `-` reading, multi-file `robots`/`ads`, agency portfolio `batch --format html|markdown|csv|json`, `render`, or loopback previews (`--allow-local`).
- **MCP (`crawlvet-mcp`)**: local stdio MCP server (`io.github.shivammodiin/crawlvet`, `glama.json`) exposing **6** read-only tools — `check_url` (with ephemeral `snapshotId`), `diff_reports` (v3 JSON or `beforeSnapshotId`/`afterSnapshotId`), `diff_urls` (single-call SSRF-locked live diff), `check_robots_ai` (with `explain: true`), `check_ads_txt`, and `get_fix_playbook`. Compact JSON `<6,400` chars. Not one-click installable in hosted ChatGPT.
- **Offline browser workbench & clean `.md` twins** (`https://shivammodiin.github.io/crawlvet/`): dual-mode `/compare/` (1-file inspect or 2-file auto-sort diff, 4 inline SVG charts, cross-host toggle, 4 exports incl. Plain-English Client Email, 5 synthetic demos), `/robots-txt-checker/` (winning-line inspector), `/ads-txt-checker/`, `/config-builder/` (live `validateConfig()` + Actions YAML), `/playbooks/`, `/study/200-site-crawler-report/`, plus `.../index.md` twins linked from `llms.txt`. Step-by-step recipes: `docs/scenarios.md`.

Run `npx -y crawlvet-mcp@1.0.0` in a local stdio client. Verify the package and transport in the [Official MCP Registry](https://registry.modelcontextprotocol.io/v0.1/servers/io.github.shivammodiin%2Fcrawlvet/versions/latest).

[CLI and SDK on npm](https://www.npmjs.com/package/crawlvet) · [MCP server on npm](https://www.npmjs.com/package/crawlvet-mcp) · [Glama](https://glama.ai/mcp/servers/shivammodiin/crawlvet) · [MCP Servers](https://mcpservers.org/servers/shivammodiin/crawlvet) · [GitHub Marketplace](https://github.com/marketplace/actions/crawlvet) · [LibHunt](https://www.libhunt.com/r/crawlvet)

## Common commands

```bash
npx crawlvet@1.0.0 init --profile saas
npx crawlvet@1.0.0 check https://example.com --fail-on fail --format json --out report.json
npx crawlvet@1.0.0 check ./dist --base-url https://example.com --fail-on fail
npx crawlvet@1.0.0 check https://example.com --config crawlvet.config.json --title "Client Audit" --notes "Post-deploy" --format html --out report.html
npx crawlvet@1.0.0 check http://127.0.0.1:3000 --allow-local --fail-on fail
npx crawlvet@1.0.0 diff before.json after.json --config crawlvet.config.json --label release-42 --format html --out diff.html
npx crawlvet@1.0.0 diff https://staging.example.com https://example.com --allow-target-mapping --save-before before.json --save-after after.json
cat robots.txt | npx crawlvet@1.0.0 robots - --paths /,/blog,/docs,/api --explain --format markdown
npx crawlvet@1.0.0 ads ./public/ads.txt --format json
npx crawlvet@1.0.0 playbook 18 --format markdown
npx crawlvet@1.0.0 render report.json --title "Executive Summary" --format html --out report.html
npx crawlvet@1.0.0 batch --reports ./reports --format html --title "Monthly Portfolio" --fail-on fail --out portfolio.html
```

## Safe target rules

1. Public `http(s)` URLs and domains run with strict SSRF checks and connect-time IP pinning.
2. Loopback targets (`localhost`, `127.0.0.1`, `[::1]`) require explicit `--allow-local` on the CLI only; private, link-local, metadata, and reserved ranges stay blocked. Without `--allow-local`, `crawlvet check http://127.0.0.1:3000` keeps `stdout` pure (`UNKNOWN`/`ssrf`) and prints a one-line `stderr` hint (suppressed by `--quiet` / `-q`).
3. `allowLocal` / `allow_local` is permanently forbidden in `crawlvet-mcp` (rejected with JSON-RPC `-32602` on `check_url` and `diff_urls`). Never ask MCP to check localhost.
4. `crawlvet.config.json` (`schemas/config.v1.schema.json`) accepts optional `"$schema"` (`1–512` chars, ignored at runtime) for editor autocomplete, and cannot enable `allowLocal`, weaken SSRF, bypass `robots.txt`, or raise the 10-request cap (unknown/forbidden keys exit `2`).
5. Never bypass WAFs/CAPTCHA, spoof crawlers, or increase request volume.

## Exit codes and honest status interpretation

- Exit codes: `0` clean or below threshold (`UNKNOWN`/`NOT_APPLICABLE` never fail) · `1` runtime error · `2` invalid CLI usage or config · `3` policy threshold or expectation triggered.
- `PASS`, `WARN`, `FAIL` are observed verdicts. `UNKNOWN` carries `unknownReason` (`waf`, `paywall`, `robots`, `network`, `dns`, `tls`, `timeout`, `budget`, `js`, `ssrf`, `parse`, `not_observed`) — never report `UNKNOWN` as `PASS` or `FAIL`.
- `NOT_APPLICABLE` is neither pass nor fail (used for non-monetized `ads.txt` checks, loopback HTTPS/HSTS checks, and network-only checks in `./dist` `local-files` mode).
- `COVERAGE_LOST` in diffs (observed → `UNKNOWN`/`NOT_APPLICABLE`) is never a recovery; `COVERAGE_GAINED` is never an improvement.
- Check `#3` (`robots-access`): only `Googlebot`, `AdsBot-Google`, and `Mediapartners-Google` drive the verdict. `AdsBot-Google` and `Mediapartners-Google` ignore `User-agent: *` unless explicitly named. `Google-Extended` is a product-use control token (not Search indexing); `ChatGPT-User` is a user-initiated fetch token.
- `/llms.txt` is non-scored; Google Search ignores `llms.txt` for ranking.
- Check `#18` measures server TTFB after DNS+TCP+TLS (`WARN >800 ms`, `FAIL >1800 ms`); HTML bytes are advisory.

## Before/after diff loop and playbooks

1. **MCP single-call or snapshot flow:** call `diff_urls` for two live public URLs, or call `check_url` before and after and pass the returned `snapshotId` handles to `diff_reports` (`beforeSnapshotId`, `afterSnapshotId`).
2. **CLI flow:** save `before.json` (`check --format json --out before.json`), apply one change, and run `diff before.json https://example.com --fail-on regression --save-after after.json --label <change>` (or diff two `./dist` folders offline).
3. For every `WARN`, `FAIL`, `REGRESSION`, or `COVERAGE_LOST` check ID, fetch `crawlvet playbook <id>` (or MCP `get_fix_playbook`) and quote its expected signal, verification window, and rollback step.

## Never claim

- Never claim a WAF or challenge was bypassed, or that an `UNKNOWN` check passed.
- Never claim `COVERAGE_LOST` is a recovery or `COVERAGE_GAINED` is an improvement.
- Never claim ranking, traffic, revenue, ad fill, or operator intent.
- Never invent SEO scores or claim `/llms.txt` guarantees model retrieval or search ranking.
- Never report verification commands you did not actually run.

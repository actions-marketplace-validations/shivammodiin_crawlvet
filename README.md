# CrawlVet

CrawlVet checks the HTTP, crawl, indexing, `robots.txt`, `/llms.txt`, `ads.txt`, and metadata layer of a website before and after deployments, plugin updates, or CDN changes, flagging real regressions with coverage-aware diffs (`COVERAGE_LOST` is never treated as a recovery). It runs 20 deterministic checks over at most 10 read-only GET requests with zero accounts, zero database, zero telemetry, and an MIT license across a CLI, typed SDK, GitHub Action, portable HTML reporter, SARIF 2.1.0 emitter, and read-only MCP stdio server.

[Sample HTML report](site/public/examples/report.html) ([live](https://shivammodiin.github.io/crawlvet/examples/report.html)) · [Browser `/compare/`](https://shivammodiin.github.io/crawlvet/compare/) · [GitHub Action](docs/github-actions.md) · [200-site study](https://shivammodiin.github.io/crawlvet/study/200-site-crawler-report/)

```bash
npx crawlvet@1.0.0 check https://example.com
```

![Captured crawlvet diff output exiting with code 3](docs/assets/terminal.svg)

<details>
<summary>Verbatim captured diff output (exit 3)</summary>

```text
$ crawlvet diff before.json after.json --label release-2026-12-27 --fail-on regression --no-color
CrawlVet diff · release-2026-12-27 · example.test
Before: 2026-12-20T09:00:00.000Z · After: 2026-12-27T09:00:00.000Z
Summary: 6 regression · 2 improvement · 3 coverage lost · 1 coverage gained · 0 not comparable · 8 unchanged

[REGRESSION] #3 robots-access: PASS → WARN
    Observed status moved from PASS to WARN.
[REGRESSION] #6 sample-indexability: PASS → WARN
    Observed status moved from PASS to WARN.
[REGRESSION] #7 canonical-host: PASS → WARN
    Observed status moved from PASS to WARN.
[REGRESSION] #8 ads-txt-reachable: PASS → FAIL
    Observed status moved from PASS to FAIL.
[REGRESSION] #15 canonical-integrity: PASS → WARN
    Observed status moved from PASS to WARN.
[REGRESSION] #16 ads-txt-hygiene: PASS → FAIL
    Observed status moved from PASS to FAIL.
[COVERAGE_LOST] #5 sample-status: PASS → UNKNOWN
    Prior observed status PASS is now UNKNOWN; coverage was lost and this change is not a recovery.
[COVERAGE_LOST] #9 ads-txt-publisher: PASS → UNKNOWN
    Prior observed status PASS is now UNKNOWN; coverage was lost and this change is not a recovery.
[COVERAGE_LOST] #17 sitemap-health: FAIL → UNKNOWN
    Prior observed status FAIL is now UNKNOWN; coverage was lost, this change is not a recovery, and the
    prior failure remains unresolved.
[IMPROVEMENT] #4 sitemap-reachable: WARN → PASS
    Observed status moved from WARN to PASS.
[IMPROVEMENT] #13 https-hsts: WARN → PASS
    Observed status moved from WARN to PASS.
[COVERAGE_GAINED] #11 analytics-tag: UNKNOWN → PASS
    Check moved from UNKNOWN to PASS: evidence restored (prior state unverified).

Page changes (5)
  [COVERAGE_GAINED] / (analytics-presence): unavailable → present
      analytics-presence was unavailable in the baseline report and is now observed.
  [REGRESSION] /blog/launch-guide (canonical): self → off-origin
      Canonical state moved from self to off-origin.
  [REGRESSION] /docs/getting-started (status): 200 → 403
      HTTP status moved from 200 to 403.
  [REGRESSION] /docs/getting-started (challenge): false → true
      challenge moved from false to true on the sampled page.
  [REGRESSION] /pricing (noindex): false → true
      noindex moved from false to true on the sampled page.

Bot changes (1)
  [REGRESSION] Googlebot: allow → block
# exit 3
```

</details>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/report-preview-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/report-preview-light.png">
  <img alt="CrawlVet portable zero-JS HTML diff report showing regressions, coverage loss, and the 10-bot matrix" src="docs/assets/report-preview-light.png" width="1440">
</picture>

Portable zero-JS HTML diff report ([sample](site/public/examples/report.html) · [try offline in `/compare/`](https://shivammodiin.github.io/crawlvet/compare/)).

> CrawlVet reads raw HTTP responses without JavaScript execution, cookies, or browser rendering. Client-side ad scripts, analytics tags, and WAF challenges report `UNKNOWN` with an explicit reason rather than a synthetic `PASS` or `FAIL`.

---

## Compare Deployments in Three Commands

```bash
npx crawlvet@1.0.0 check https://example.com --format json --out before.json
# Deploy, update plugins, or change CDN/DNS rules
npx crawlvet@1.0.0 check https://example.com --format json --out after.json
npx crawlvet@1.0.0 diff before.json after.json --fail-on regression --format html --out diff.html
```

```mermaid
flowchart LR
  B["Baseline check (before.json)"] --> D["Deploy or site update"]
  D --> A["Post-change check (after.json)"]
  A --> C["crawlvet diff --fail-on regression"]
  C -->|"REGRESSION or COVERAGE_LOST"| X3["Exit 3 + HTML / Markdown / GitHub"]
  C -->|"No regression"| X0["Exit 0"]
```

You can also inspect two JSON reports offline in the browser at [`/compare/`](https://shivammodiin.github.io/crawlvet/compare/) or re-render any saved report into portable HTML (`0` `<script>`, `0` external requests; sample [report.html](site/public/examples/report.html) is `39,978` bytes):

```bash
npx crawlvet@1.0.0 render before.json --format html --out report.html
```

## Common Commands

```bash
# Scaffold crawlvet.config.json offline with $schema autocomplete
npx crawlvet@1.0.0 init --profile saas

# Audit with inline playbook hints and fail only on FAIL verdicts
npx crawlvet@1.0.0 check https://example.com --profile auto --explain --fail-on fail

# Check a local preview server (loopback only; private/metadata IPs stay blocked)
npx crawlvet@1.0.0 check http://127.0.0.1:3000 --allow-local --fail-on fail

# Compare saved reports using policy, expectations, and reasoned ignores from config
npx crawlvet@1.0.0 diff before.json after.json --config crawlvet.config.json --format html --out diff.html

# Evaluate robots.txt across 10 bots (local file, URL, multiple files, or BOM-safe stdin '-')
cat robots.txt | npx crawlvet@1.0.0 robots - --paths /,/blog,/docs

# Structural lint on one or more local ads.txt files (or BOM-safe stdin '-')
npx crawlvet@1.0.0 ads ./public/ads.txt --format markdown

# Print remediation and rollback guidance for check 1..20 (or 'all')
npx crawlvet@1.0.0 playbook 18 --format markdown

# Summarize saved v3 reports in a directory
npx crawlvet@1.0.0 batch --reports ./reports --format csv --out portfolio.csv
```

All JSON and text inputs (`diff`, `--config`, `robots`, `ads`, `render`, `batch`, and stdin `-`) decode plain UTF-8, UTF-8 BOM, UTF-16 LE BOM, and UTF-16 BE BOM automatically, so Windows PowerShell files work without re-encoding. See [docs/quickstart.md](docs/quickstart.md) for all subcommands, flags (`--config`, `--quiet` / `-q`, `--format`, `--contact`, `--allow-target-mapping`), and profile behavior.

## How CrawlVet Compares

Different tools solve different layers of web quality. CrawlVet focuses specifically on bounded, static-HTTP regression diffing across crawl, indexing, crawler policy, and monetization plumbing:

| Dimension | CrawlVet | Lighthouse | Lychee | UptimeRobot | Playwright |
| --- | --- | --- | --- | --- | --- |
| Primary job | Before/after static-HTTP crawl, indexing, `robots.txt`, `ads.txt`, and metadata regressions | Core Web Vitals, accessibility, and rendered-page audits | Deep multi-page broken-link checking | 24/7 external uptime polling and alerting | Headless browser E2E testing and rendered DOM assertions |
| Browser / JS required? | No (raw HTTP GET, `<=10` requests) | Yes (Chromium) | No (async link checks) | No (HTTP/ping monitors) | Yes (Chromium/Firefox/WebKit) |
| Before/after regression diff | Yes (`REGRESSION` vs `COVERAGE_LOST`) | Threshold budgets / LHCI | No (pass/fail link scan) | No (up/down incidents) | Snapshot / custom assertions |
| `robots.txt` 10-bot & `ads.txt` checks | Yes (built in + offline tools) | Basic `robots.txt` validity only | No | No | Custom code required |
| Portable offline HTML report | Yes (`0` `<script>`, `0` external requests) | Yes (interactive HTML/JSON) | Markdown/JSON/HTML link summary | Hosted dashboard | Trace viewer / HTML report |
| CI / MCP / zero-account fit | CLI, `node24` Action, SARIF, stdio MCP, zero account | CLI / LHCI, zero account | CLI / Action, zero account | SaaS account required | CLI / Action / MCP, zero account |

Use **Lighthouse** when you need Core Web Vitals (`LCP`, `CLS`, `INP`) and rendered-JS diagnostics, **Lychee** for exhaustive broken-link crawling across thousands of links, **UptimeRobot** for continuous 24/7 availability monitoring and paging, and **Playwright** for interactive flows and JS-rendered DOM verification.

## GitHub Action and Read-Only MCP

Run `shivammodiin/crawlvet@v1` (minified self-contained `node24` bundle, zero install step) in CI for live checks, PR previews, scheduled monitoring, SARIF 2.1.0 Code Scanning, or before/after diff gates:

```yaml
- uses: shivammodiin/crawlvet@v1
  with:
    mode: check
    target: https://example.com
    fail-on: fail
    json-file: reports/report.json
    html-file: reports/report.html
    sarif-file: reports/crawlvet.sarif
```

Full Action inputs, outputs, hardened job-summary escaping, and workflow templates using `actions/upload-artifact@v7` (`nextjs-pr-preview.yml`, `astro-static-preview.yml`, `scheduled-site-check.yml`): [docs/github-actions.md](docs/github-actions.md).

For coding agents that support local stdio MCP (`crawlvet-mcp@1.0.0`, `io.github.shivammodiin/crawlvet`, [glama.json](glama.json)):

```json
{
  "mcpServers": {
    "crawlvet": {
      "command": "npx",
      "args": ["-y", "crawlvet-mcp@1.0.0"]
    }
  }
}
```

It exposes 5 read-only tools (`check_url`, `diff_reports`, `check_robots_ai`, `check_ads_txt`, `get_fix_playbook`) with SSRF protection locked on and `allowLocal` permanently rejected (`-32602`). Full configs for Claude Desktop, Cursor, Windsurf, Codex CLI, and OpenCode: [docs/mcp.md](docs/mcp.md).

---

## Execution and Evidence Architecture

```mermaid
flowchart TD
  I["URL, domain, saved JSON, or stdin"] --> G["SSRF guard + connect-time IP pinning"]
  G --> B["Polite HTTP GET client (max 10 req, no JS, no cookies)"]
  B --> E["Checker v3: 20 checks + 10-bot matrix + /llms.txt"]
  E --> V["Truthful status: PASS / WARN / FAIL / UNKNOWN / NOT_APPLICABLE"]
  V --> P["Policy evaluator (crawlvet.config.json + CLI flags)"]
  P --> O["Outputs: pretty, HTML, JSON, Markdown, SARIF 2.1.0, GitHub, MCP"]
```

- **SSRF protection:** every resolved IP is screened (blocking private, link-local, metadata, reserved, multicast, and non-public ranges) and pinned at connect time to prevent DNS rebinding. Redirects (max `5`) are re-validated on each hop.
- **Declarative config:** `crawlvet.config.json` ([schemas/config.v1.schema.json](schemas/config.v1.schema.json)) expresses expected canonical host, indexable paths, 10-bot `robots.txt` policies, required `ads.txt` lines, reasoned ignores, and fail thresholds. Config files can never enable `allowLocal`, weaken SSRF guards, bypass `robots.txt`, or exceed `MAX_REQUESTS_PER_RUN = 10`.
- **Zero telemetry:** no accounts, no database, no remote assets, and no phone-home requests. `crawlvet@1.0.0` is free and MIT licensed (`₹0/month`).

---

## 200-Site Empirical Study Snapshot

Aggregate-only crawl conducted **December 26, 2026** across 200 public sites from Tranco daily list `ZZ79G` (ranks `#503`–`#98,883`; 50 curated publishers, 50 curated SaaS/dev-docs, 50 curated e-commerce, 50 seeded random long-tail). Zero third-party domains are named. Full report and CSVs: [200-site crawler report](https://shivammodiin.github.io/crawlvet/study/200-site-crawler-report/) · [Methodology](docs/methodology.md) · [Citation (`CITATION.cff`)](CITATION.cff).

| Finding (Dec 26, 2026) | Result |
| --- | --- |
| Clean HTTP `200` (v3 probe) | `69.0%` (`138/200`; `75.41%` of `183` reachable): SaaS `94.0%` (`47/50`), publishers `76.0%` (`38/50`), long-tail `58.0%` (`29/50`), e-commerce `48.0%` (`24/50`) |
| WAF-class responses (`403`/`429`/`202`) | `21.0%` (`42/200`): e-commerce `46.0%` (`23/50`), publishers `20.0%` (`10/50`), long-tail `14.0%` (`7/50`), SaaS `4.0%` (`2/50`) |
| Static HTML limits | Ad wrapper `UNKNOWN` `93.0%` (`186/200`); consent/CMP `UNKNOWN` `95.5%` (`191/200`) |
| DNS+TCP+TLS share of total TTFB (`n=138`) | Median `38.4%` (`p50 587 ms` total vs `393 ms` post-TLS wait) |
| `/llms.txt` valid Markdown | `32.0%` (`64/200`): SaaS `70.0%` (`35/50`), e-commerce `28.0%` (`14/50`), long-tail `16.0%` (`8/50`), publishers `14.0%` (`7/50`); linked from `6/138` (`4.35%`) homepages |
| `HTTP 402` at homepage layer | `0/200` (`0.0%`) — homepage-layer baseline only; does not rule out closed pilots |
| Cloudflare `Accept` + `Accept-Language` A/B | `57/85` (`67.06%`) → `56/85` (`65.88%`) (`−1` site, `−1.18` pts) |
| Checker self-audit noise reduction | `38.94%–45.37%` strict (up to `49.72%` broad) of raw v2 warnings eliminated by Checker v3 |

**Sampling caveats:** single workstation IP, single date, non-JS raw HTML only, and two different HTTP stacks across the v2/v3 comparison pass (Node + undici vs Python `http.client` + `ssl`). Observations do not prove operator intent, rankings, traffic, or revenue.

---

## 20 Checks (`v3`)

Every check ID maps to a permanent key and SARIF rule (`CV001`–`CV020`). Full status rules, thresholds, and remediation guidance live in [docs/checks.md](docs/checks.md).

| ID | Key | Domain | Title |
| --- | --- | --- | --- |
| 1 | [`homepage-https`](docs/checks.md#homepage-https) | C | Homepage over HTTPS (200, ≤2 redirects) |
| 2 | [`host-canonicalization`](docs/checks.md#host-canonicalization) | B | www/non-www and http→https consistent |
| 3 | [`robots-access`](docs/checks.md#robots-access) | B | robots.txt reachable; search & ad bots allowed |
| 4 | [`sitemap-reachable`](docs/checks.md#sitemap-reachable) | B | Sitemap found and reachable |
| 5 | [`sample-status`](docs/checks.md#sample-status) | B | Sampled pages return 200 |
| 6 | [`sample-indexability`](docs/checks.md#sample-indexability) | B | No unexpected noindex (meta tag or X-Robots-Tag) |
| 7 | [`canonical-host`](docs/checks.md#canonical-host) | B | Canonicals point to the same host / sensible URL |
| 8 | [`ads-txt-reachable`](docs/checks.md#ads-txt-reachable) | A | ads.txt reachable |
| 9 | [`ads-txt-publisher`](docs/checks.md#ads-txt-publisher) | A | ads.txt has the Google line for the pub ID on the pages |
| 10 | [`ad-script`](docs/checks.md#ad-script) | A | Ad script seen on sampled pages |
| 11 | [`analytics-tag`](docs/checks.md#analytics-tag) | A | Analytics tag (GA4/GTM) seen on sampled pages |
| 12 | [`structured-data-types`](docs/checks.md#structured-data-types) | D | Structured-data types found (info only) |
| 13 | [`https-hsts`](docs/checks.md#https-hsts) | C | HTTPS & HSTS |
| 14 | [`redirect-chain`](docs/checks.md#redirect-chain) | B | Redirect chain |
| 15 | [`canonical-integrity`](docs/checks.md#canonical-integrity) | B | Canonical tag |
| 16 | [`ads-txt-hygiene`](docs/checks.md#ads-txt-hygiene) | A | ads.txt hygiene |
| 17 | [`sitemap-health`](docs/checks.md#sitemap-health) | B | Sitemap health |
| 18 | [`latency-payload`](docs/checks.md#latency-payload) | D | Server TTFB & payload |
| 19 | [`consent-ad-signals`](docs/checks.md#consent-ad-signals) | A | Consent & ad tag signals |
| 20 | [`structured-open-graph`](docs/checks.md#structured-open-graph) | D | Structured data & Open Graph |

Domains: **A** Monetization & Ad Stack · **B** Crawl & Indexing · **C** Security & Transport · **D** Performance & Metadata.

### Exit Codes

| Code | Meaning |
| --- | --- |
| `0` | Clean, or below the configured `--fail-on` threshold (`UNKNOWN` and `NOT_APPLICABLE` never fail) |
| `1` | Runtime error (unreadable file, JSON parse failure, unexpected error) |
| `2` | Invalid CLI usage or invalid `crawlvet.config.json` |
| `3` | Policy threshold or expectation triggered (`--fail-on` / `--config`) |

---

## Frequently Asked Questions

### How do I catch accidental `noindex` or canonical regressions in Next.js / Astro GitHub Actions PRs?

Run `shivammodiin/crawlvet@v1` against a loopback preview server with `allow-local: "true"`, or save baseline and candidate JSON snapshots and run `crawlvet diff before.json after.json --fail-on regression`. Accidental `noindex` directives, off-origin canonicals, blocked search crawlers, and coverage loss exit with code `3` and upload portable HTML, JSON, and SARIF 2.1.0 artifacts.

### How do I check `robots.txt` for Googlebot, AdsBot-Google, OAI-SearchBot, GPTBot, and ClaudeBot offline?

Run `npx crawlvet@1.0.0 robots ./public/robots.txt --paths /,/blog,/docs --format markdown` (or pipe via stdin with `-`), or paste the file into the offline [`/robots-txt-checker/`](https://shivammodiin.github.io/crawlvet/robots-txt-checker/) tool. It evaluates all 10 bots in three groups (`search_ad`, `ai_search`, `ai_training`) using exact product-token priority, longest match, and Allow tie-breaking.

### Why does CrawlVet return `UNKNOWN` instead of `FAIL` when Cloudflare or Akamai challenges a request?

HTTP `202`, `403`, `429`, or `503` challenge pages hide the underlying origin page from a static non-JS client. Marking them `UNKNOWN` with reason `waf` avoids fabricating a `PASS` or falsely claiming your origin broke; in diffs, observed → `UNKNOWN` reports `COVERAGE_LOST` rather than a recovery.

### How do I verify a WordPress plugin or theme update without a SaaS monitoring account?

Save a baseline with `npx crawlvet@1.0.0 check https://example.com --profile publisher --format json --out before.json`, apply one update, run the same check to `after.json`, then run `crawlvet diff before.json after.json --fail-on regression --format html --out diff.html`. The `publisher` profile enables `ads.txt` checks `8`, `9`, and `16` and prints rollback hints via `--explain` or `crawlvet playbook`.

### Can CrawlVet run against `http://localhost:3000` in CI without weakening SSRF protection?

Yes on the CLI only: pass `--allow-local` to `check` or `robots` (or `allow-local: "true"` in the GitHub Action). Loopback hosts (`localhost`, `127.0.0.1`, `[::1]`) are permitted while RFC1918 private, link-local, metadata (`169.254.169.254`), and reserved ranges stay blocked. `crawlvet.config.json` cannot enable `allowLocal`, and `crawlvet-mcp` rejects `allowLocal` permanently with JSON-RPC `-32602`.

### How do I connect CrawlVet to Claude Code, Cursor, Codex CLI, or OpenCode via MCP?

Register the local stdio server `crawlvet-mcp@1.0.0` (registry name `io.github.shivammodiin/crawlvet`) with command `"npx"` and args `["-y", "crawlvet-mcp@1.0.0"]` in `.mcp.json`, `.cursor/mcp.json`, `claude_desktop_config.json`, `~/.codex/config.toml`, or `opencode.json`. It exposes 5 read-only tools with SSRF protection locked on and compact JSON responses under `6,400` chars.

### Does CrawlVet execute JavaScript or measure Core Web Vitals?

No. CrawlVet sends read-only HTTP GET requests without JavaScript execution, cookies, or a browser engine. Client-rendered ad scripts, analytics tags, and CMPs stay `UNKNOWN` with reason `js`, and check `18` measures post-TLS server TTFB rather than `LCP`, `CLS`, or `INP`. Use Lighthouse or Playwright for rendered DOM and Core Web Vitals.

---

## Deliberate Non-Goals

- No JavaScript execution, headless browser, Playwright, or Chromium runtime.
- No database, user accounts, hosted SaaS backend, or paid tiers.
- No cookies, custom spoofing headers, CAPTCHA handling, or WAF-bypass behavior.
- No telemetry, analytics beacons, or remote CDN/font dependencies.
- No mutations to target websites, DNS, CDN, CMS, `robots.txt`, or `ads.txt`.
- No arbitrary local or private-network access in `crawlvet-mcp` (`allowLocal` is rejected with `-32602`).
- No invented "SEO scores", ranking predictions, traffic forecasts, or revenue claims.

---

## Documentation

| Doc | Contents |
| --- | --- |
| [docs/quickstart.md](docs/quickstart.md) | Install, commands, flags, output formats, stdin and multi-file usage |
| [docs/compare-deployments.md](docs/compare-deployments.md) | Before/after diffing, transition classes, `--allow-target-mapping`, `/compare/` |
| [docs/configuration.md](docs/configuration.md) | `crawlvet.config.json` v1 fields, expectations, ignores, hardcoded safety rules |
| [docs/github-actions.md](docs/github-actions.md) | `shivammodiin/crawlvet@v1` inputs, outputs, SARIF 2.1.0, example workflows |
| [docs/wordpress-maintenance.md](docs/wordpress-maintenance.md) | Pre/post plugin and theme update checks and common WordPress playbooks |
| [docs/robots-and-ai-crawlers.md](docs/robots-and-ai-crawlers.md) | 10-bot matrix semantics (`Google-Extended`, `ChatGPT-User`, ad crawlers, `/llms.txt`) |
| [docs/checks.md](docs/checks.md) | All 20 canonical checks (`#homepage-https` … `#structured-open-graph`) and thresholds |
| [docs/mcp.md](docs/mcp.md) | Client configs (Claude Desktop, Cursor, Windsurf, Codex CLI, OpenCode) and 5 tools |
| [docs/sdk.md](docs/sdk.md) | Minimal typed TypeScript SDK exported from `crawlvet` (`dist/sdk.d.ts`, polymorphic `renderHtmlReport`) |
| [docs/troubleshooting.md](docs/troubleshooting.md) | Exit codes, WAF `UNKNOWN` results, coverage loss, SSRF blocks, local previews |
| [docs/methodology.md](docs/methodology.md) | Tranco `ZZ79G` Dec 26, 2026 study methodology, tables, and caveats |
| [llms.txt](llms.txt) · [llms-full.txt](llms-full.txt) · [SKILL.md](SKILL.md) | Agent/docs discovery index (with `.md` twins), full technical digest, and workflow skill |
| [CITATION.cff](CITATION.cff) · [glama.json](glama.json) | Citation metadata (`CFF 1.2.0`) and MCP directory maintainer metadata |
| [CONTRIBUTING.md](CONTRIBUTING.md) · [SECURITY.md](SECURITY.md) · [CHANGELOG.md](CHANGELOG.md) | Contribution rules, SSRF threat model, release history |

Live clean Markdown twin endpoints (no HTML chrome): [`/index.md`](https://shivammodiin.github.io/crawlvet/index.md) · [`/compare/index.md`](https://shivammodiin.github.io/crawlvet/compare/index.md) · [`/robots-txt-checker/index.md`](https://shivammodiin.github.io/crawlvet/robots-txt-checker/index.md) · [`/ads-txt-checker/index.md`](https://shivammodiin.github.io/crawlvet/ads-txt-checker/index.md) · [`/playbooks/index.md`](https://shivammodiin.github.io/crawlvet/playbooks/index.md) · [`/study/200-site-crawler-report/index.md`](https://shivammodiin.github.io/crawlvet/study/200-site-crawler-report/index.md)

MIT License · Node `>=22.14.0` (npm `>=11.5.1` for OIDC Trusted Publishing; `>=11.15.0` for `npm stage publish`) · [github.com/shivammodiin/crawlvet](https://github.com/shivammodiin/crawlvet)

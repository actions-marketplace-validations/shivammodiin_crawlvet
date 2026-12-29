# CrawlVet

CrawlVet is `git diff` for your website's search, ad, and AI visibility. Before and after any deploy, plugin update, or CDN edit, it runs 20 read-only checks (at most 10 HTTP requests, or offline on `./dist`) to catch accidental `noindex`, wiped `ads.txt`, blocked bots, and WAF coverage loss. MIT, zero accounts.

[Live Offline `/compare/`](https://shivammodiin.github.io/crawlvet/compare/) · [6 Real-World Scenarios](docs/scenarios.md) · [Sample 4-Chart HTML Report](site/public/examples/report.html) ([live](https://shivammodiin.github.io/crawlvet/examples/report.html)) · [Config & CI Builder](https://shivammodiin.github.io/crawlvet/config-builder/) · [200-Site Study](https://shivammodiin.github.io/crawlvet/study/200-site-crawler-report/)

```bash
npx crawlvet@1.0.0 diff before.json https://example.com --fail-on regression --format html --out diff.html
```

**Want to contribute?** [Find a first issue](https://github.com/shivammodiin/crawlvet/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22) · [Browse help wanted](https://github.com/shivammodiin/crawlvet/issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22) · [Run the checks locally](CONTRIBUTING.md)

![CrawlVet walkthrough: 1-command CLI diff, offline /compare/ JSON upload, 4 inline SVG graphs, and rollback playbook with client email export](docs/assets/demo.gif)

<details>
<summary>Verbatim captured diff output (exit 3) &amp; static terminal preview</summary>

![Captured crawlvet diff output exiting with code 3](docs/assets/terminal.svg)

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
  <img alt="CrawlVet portable zero-JS HTML diff report with 4 inline SVG charts: Verdict Shift, Honest Coverage Meter, Staged Latency, and 10-Bot Access Shift Matrix" src="docs/assets/report-preview-light.png" width="1440">
</picture>

Portable zero-JS HTML diff report featuring **4 WCAG 2.2 AA inline SVG charts** (Verdict Shift, Honest Coverage Meter, Staged Latency Breakdown, and Grouped 10-Bot Access Shift Matrix) — [inspect sample](site/public/examples/report.html) · [try offline in `/compare/`](https://shivammodiin.github.io/crawlvet/compare/).

> CrawlVet reads raw HTTP responses (or static build files in `./dist`) without JavaScript execution, cookies, or browser rendering. Client-side ad scripts, analytics tags, and WAF challenges report `UNKNOWN` with an explicit reason rather than a synthetic `PASS` or `FAIL`.

---

## Pick Your Goal — 6 Real-World Scenarios

Don't guess flags — start directly from what you are trying to protect today ([full step-by-step guide in `docs/scenarios.md`](docs/scenarios.md)):

| Goal | One Copyable Command | Step-by-Step Guide & Offline Tool |
| --- | --- | --- |
| **1. Gate Next.js / Astro PRs (`./dist` or preview)** | `npx crawlvet@1.0.0 check ./dist --base-url https://example.com --fail-on fail` | [PR Gate recipe](docs/scenarios.md#1-nextjs-or-astro-pr-gate) · [`/config-builder/`](https://shivammodiin.github.io/crawlvet/config-builder/) |
| **2. Verify a WordPress update & email a client** | `npx crawlvet@1.0.0 diff before.json https://example.com --profile publisher --title "WP Update" --format html --out diff.html` | [WordPress + Client Email](docs/scenarios.md#2-wordpress-plugin-or-theme-update-client-email-receipt) · [Live WP Demo](https://shivammodiin.github.io/crawlvet/compare/#example=wordpress-plugin-update) |
| **3. Protect publisher `ads.txt` & `AdsBot-Google`** | `npx crawlvet@1.0.0 ads ./public/ads.txt --fail-on issue` | [Ad-Revenue Protection](docs/scenarios.md#3-publisher-ad-revenue-protection) · [`/ads-txt-checker/`](https://shivammodiin.github.io/crawlvet/ads-txt-checker/) |
| **4. Split AI-search vs AI-training `robots.txt`** | `npx crawlvet@1.0.0 robots ./public/robots.txt --paths /,/blog,/docs --explain --fail-on issue` | [AI Crawler Policy](docs/scenarios.md#4-ai-search-vs-ai-training-robotstxt-and-llmstxt) · [`/robots-txt-checker/`](https://shivammodiin.github.io/crawlvet/robots-txt-checker/) |
| **5. Handle Cloudflare WAF `UNKNOWN` & cutovers** | `npx crawlvet@1.0.0 diff https://example.com https://staging.example.com --allow-target-mapping --fail-on regression` | [WAF & Staging Cutover](docs/scenarios.md#5-cloudflare-or-akamai-waf-unknown-honesty-and-staging-cutover) · [WAF Demo](https://shivammodiin.github.io/crawlvet/compare/#example=coverage-lost) |
| **6. Multi-site agency rollup & MCP coding agents** | `npx crawlvet@1.0.0 batch --reports ./client-reports --format html --title "Monthly Portfolio" --out portfolio.html` | [Agency Rollup & MCP](docs/scenarios.md#6-autonomous-ai-coding-agents-and-multi-site-agency-portfolio-rollup) · [MCP Guide](docs/mcp.md) |

---

## Why You Can Trust CrawlVet

| Guarantee | Verifiable Engineering Proof |
| --- | --- |
| **MIT & Zero Accounts (`₹0/month`)** | Runs locally via `npx` or 100% offline in `/compare/`; zero hosted backend, zero database, zero telemetry. |
| **Hard-Capped `<=10` Polite GETs** | `MAX_REQUESTS_PER_RUN = 10` (or `0` requests on `./dist`), honest `CrawlVet-check/1.0` UA, zero cookies, zero WAF bypass. |
| **4-Stage Connect-Time SSRF Guard** | Blocks private, link-local, and cloud metadata (`169.254.169.254`) IPs on every redirect hop; `crawlvet-mcp` rejects `allowLocal` (`-32602`). |
| **Zero-Script Portable HTML** | Strict `CSP: default-src 'none'; style-src 'unsafe-inline'` — `0` `<script>` tags, `0` CDNs, 4 WCAG 2.2 AA inline SVG charts. |
| **Honest `UNKNOWN != PASS`** | WAF `403`/`429` challenges and client-JS shells stay `UNKNOWN`; `COVERAGE_LOST` never fakes recovery and keeps prior `FAIL` unresolved. |
| **Pure Core & Minimal-Permission CI** | `@crawlvet/core` is 100% pure (zero I/O enforced by `purity.test.ts`); `shivammodiin/crawlvet@v1` defaults to `contents: read`. |

---

## Compare Deployments in One to Three Commands

Compare saved JSON snapshots, two live URLs, mixed JSON + URL, or two static build directories:

```bash
# Live URL vs live URL (single command; optionally persist --save-before / --save-after)
npx crawlvet@1.0.0 diff https://staging.example.com https://example.com \
  --allow-target-mapping --fail-on regression --explain \
  --title "Release 42 Audit" --notes "Staging vs production" \
  --format html --out diff.html

# Or snapshot before/after in CI or during WordPress maintenance
npx crawlvet@1.0.0 check https://example.com --format json --out before.json
# Deploy, update plugins, or change CDN/DNS rules
npx crawlvet@1.0.0 diff before.json https://example.com --save-after after.json --fail-on regression --format html --out diff.html
```

```mermaid
flowchart LR
  B["Baseline (before.json, URL, or ./dist-prev)"] --> D["Deploy or site update"]
  D --> A["Candidate (after.json, URL, or ./dist)"]
  A --> C["crawlvet diff --fail-on regression"]
  C -->|"REGRESSION or COVERAGE_LOST"| X3["Exit 3 + 4-Chart HTML / Markdown / GitHub"]
  C -->|"No regression"| X0["Exit 0"]
```

Non-CLI users can open [`/compare/`](https://shivammodiin.github.io/crawlvet/compare/) offline in any browser (`0` uploads, `0` storage, `0` cookies): drop **1 `report.json`** to inspect a single snapshot with all 4 inline SVG charts, or drop **2 JSON files** together to auto-sort older → Before / newer → After, swap slots, toggle cross-host staging-vs-prod diffs, and export **Portable HTML**, **Diff JSON**, **PR / Slack Markdown**, or a **Plain-English Client Email**! Sample [report.html](site/public/examples/report.html) (`66,059` bytes):

```bash
npx crawlvet@1.0.0 render before.json --title "Client Baseline" --notes "Pre-migration snapshot" --format html --out report.html
```

## Common Commands

```bash
# Scaffold crawlvet.config.json offline with $schema autocomplete (or use /config-builder/)
npx crawlvet@1.0.0 init --profile saas

# Audit a static build output directory offline (observationMode: local-files, 0 network requests)
npx crawlvet@1.0.0 check ./dist --base-url https://example.com --fail-on fail

# Audit a live URL with inline playbook hints and custom client report header
npx crawlvet@1.0.0 check https://example.com --profile auto --explain --title "Monthly Audit" --format html --out report.html

# Check a local preview server (loopback only; private/metadata IPs stay blocked)
npx crawlvet@1.0.0 check http://127.0.0.1:3000 --allow-local --fail-on fail

# Diff with --explain rollback hints and 4 inline SVG charts in HTML output
npx crawlvet@1.0.0 diff before.json https://example.com --config crawlvet.config.json --explain --save-after after.json --format html --out diff.html

# Debug exact winning robots.txt lines & exit 3 in lint-staged if Search/Ad bots are blocked
npx crawlvet@1.0.0 robots ./public/robots.txt --paths /,/blog,/docs,/api --explain --fail-on issue

# Lint local ads.txt files & exit 3 in lint-staged if syntax errors or placeholders appear
npx crawlvet@1.0.0 ads ./public/ads.txt --fail-on issue

# Print remediation and rollback guidance for check 1..20 (or 'all')
npx crawlvet@1.0.0 playbook 18 --format markdown

# Multi-site agency portfolio HTML dashboard (or markdown / csv / json) with CI threshold
npx crawlvet@1.0.0 batch --reports ./reports --format html --title "Client Portfolio" --fail-on fail --out portfolio.html
```

All JSON and text inputs (`diff`, `--config`, `robots`, `ads`, `render`, `batch`, and stdin `-`) decode plain UTF-8, UTF-8 BOM, UTF-16 LE BOM, and UTF-16 BE BOM automatically, so Windows PowerShell files work without re-encoding. See [docs/quickstart.md](docs/quickstart.md) for all subcommands and flags.

## How CrawlVet Compares

Different tools solve different layers of web quality. CrawlVet focuses specifically on bounded, static-HTTP and local-build regression diffing across crawl, indexing, crawler policy, and monetization plumbing:

| Tool | Best For | Pricing & Account | Browser / JS | Before/After Diff & Honest `UNKNOWN` | `robots.txt` 10-Bot & `ads.txt` | CI / Agency / MCP Fit |
| --- | --- | --- | --- | --- | --- | --- |
| **CrawlVet** | Pre/post-deploy static-HTTP & `./dist` SEO/ad/AI regression gates | **MIT · Free (`₹0/mo`)** · Zero accounts | No (`<=10` GETs or `0` on `./dist`) | **Yes** (`REGRESSION` vs `COVERAGE_LOST`; `UNKNOWN != PASS`) | **Built in** (`--explain`, 10 bots, `ads.txt`, offline tools) | CLI, `node24` Action, GitLab/lint-staged, 4-chart zero-JS HTML, `batch --format html`, 6-tool stdio MCP |
| **Little Warden 3.0** | Hosted 24/7 agency change alerts (SEO, SSL, DNS, DMARC) | Paid SaaS · Account required | Hosted polling | Post-deploy checks & plain-English alerts | `robots.txt` / sitemap alerts (no dedicated `ads.txt` linter) | Webhooks, monthly client reports, MCP |
| **Conductor Monitoring** *(ex-ContentKing)* | Enterprise 24/7 real-time crawling & audit logs | Enterprise quote · Account required | Cloud crawler + optional JS | Continuous real-time changelog & Slack/Teams alerts | Enterprise robots & index monitoring | Reporting API, AI visibility, MCP |
| **Coffeepot** | Lightweight daily URL change pings for solo SEOs | Freemium / Paid SaaS · Account | Yes (JS-rendered) | Daily email diffs on watched URLs | `robots.txt` watch (no 10-bot AI matrix or `ads.txt`) | Hosted email alerts only |
| **WP Umbrella** | WordPress backups, bulk plugin updates & visual QA | Paid SaaS (per site) · WP plugin | Visual regression + Lighthouse | Pre/post update visual & PageSpeed checks | Not a `robots.txt` / `ads.txt` diff gate | Multi-site WP dashboard, white-label reports, MCP |
| **Screaming Frog (v25)** | Deep multi-thousand-URL interactive desktop crawls | Freemium (500 URLs) / annual license | Optional Chromium | Auto Compare Crawls (desktop/CLI paid) | Custom extraction & robots tester | Desktop + paid CLI, JSON config, MCP |
| **Lighthouse CI / Unlighthouse** | Core Web Vitals (`LCP`, `CLS`, `INP`) & rendered audits | **OSS Free** · Zero accounts | Yes (Chromium) | Score & metric budget assertions | Basic `robots.txt` validity only | CLI + GitHub Action |
| **Lychee** | Exhaustive broken-link scanning across thousands of URLs | **MIT/Apache Free** · Zero accounts | No (fast Rust HTTP) | Pass/fail link lists per run | None | CLI + GitHub Action |
| **UptimeRobot** | 24/7 multi-region uptime, SSL & vendor status | Freemium / Paid SaaS · Account | HTTP / keyword pings | Outage & latency incidents (`200 OK` misses `noindex`) | None | Dashboard, npm CLI, API, MCP |
| **Playwright** | Full E2E user flows & client-rendered DOM tests | **Apache 2.0 Free** · Zero accounts | Yes (Chromium/WebKit/FF) | Custom test assertions | Custom code required | Test runner, CI, Playwright MCP |

**When to use another tool (and pair it with CrawlVet):**
- Need **24/7 hosted polling, SSL/DNS/DMARC expiry, or Slack paging**? Use **Little Warden**, **Coffeepot**, **UptimeRobot**, or **Conductor Monitoring**.
- Need **WordPress backups, bulk plugin updates, and visual layout checks**? Use **WP Umbrella** (and run CrawlVet after updates to verify `ads.txt`, canonicals, and `robots.txt`).
- Need **10,000-URL deep link/architecture crawls**? Use **Screaming Frog** (or **Lychee** for exhaustive link checking).
- Need **Core Web Vitals (`LCP`/`CLS`/`INP`) or JS-rendered checkout flows**? Use **Lighthouse CI / Unlighthouse** or **Playwright**.
- Need a **fast, SSRF-safe, `₹0/mo`, zero-account pre/post-deploy diff gate** for `noindex`, canonicals, `robots.txt` AI bots, `/llms.txt`, and `ads.txt`? **Use CrawlVet.**

## Universal CI, GitHub Action, and 6-Tool Read-Only MCP

Run `shivammodiin/crawlvet@v1` (minified self-contained `node24` bundle, zero install step) in GitHub Actions — or drop ready-made configs into **GitLab CI** ([`examples/gitlab-ci.yml`](examples/gitlab-ci.yml)), **Vercel/Netlify Previews** ([`examples/vercel-netlify-preview-diff.yml`](examples/vercel-netlify-preview-diff.yml)), **Pre-commit / `lint-staged`** ([`examples/lint-staged.json`](examples/lint-staged.json)), and **Vitest / Node SDK tests** ([`examples/preview-test.spec.ts`](examples/preview-test.spec.ts)):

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

Build validated configs and minimal-permission workflows visually at [`/config-builder/`](https://shivammodiin.github.io/crawlvet/config-builder/) or see [docs/github-actions.md](docs/github-actions.md) for all inputs (`comment-on-pr`, `comment-id`, `allow-target-mapping`, `base-url`, `title`, `notes`), outputs (`pr-comment-url`), and workflow templates.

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

It exposes **6** strictly read-only tools — `check_url` (returns ephemeral in-memory `snapshotId`), `diff_reports` (accepts full v3 JSON or `beforeSnapshotId`/`afterSnapshotId`), `diff_urls` (single-call SSRF-locked live regression diff), `check_robots_ai` (with optional `explain: true`), `check_ads_txt`, and `get_fix_playbook` — all capped under `6,400` chars (`< 2,000` tokens) with `allowLocal` permanently rejected (`-32602`). Full client configs for Claude Code, Claude Desktop, Cursor, Windsurf, Codex CLI, and OpenCode: [docs/mcp.md](docs/mcp.md).

[CLI and SDK on npm](https://www.npmjs.com/package/crawlvet) · [MCP server on npm](https://www.npmjs.com/package/crawlvet-mcp) · [Official MCP Registry](https://registry.modelcontextprotocol.io/v0.1/servers/io.github.shivammodiin%2Fcrawlvet/versions/latest) · [Glama](https://glama.ai/mcp/servers/shivammodiin/crawlvet) · [MCP Servers](https://mcpservers.org/servers/shivammodiin/crawlvet) · [GitHub Marketplace](https://github.com/marketplace/actions/crawlvet) · [LibHunt](https://www.libhunt.com/r/crawlvet)

---

## Execution and Evidence Architecture

```mermaid
flowchart TD
  I["URL, domain, ./dist dir, saved JSON, or stdin"] --> G["SSRF guard + connect-time IP pinning (or offline local-files)"]
  G --> B["Polite HTTP GET client (max 10 req, no JS, no cookies)"]
  B --> E["Checker v3: 20 checks + 10-bot matrix + /llms.txt"]
  E --> V["Truthful status: PASS / WARN / FAIL / UNKNOWN / NOT_APPLICABLE"]
  V --> P["Policy evaluator (crawlvet.config.json + CLI flags)"]
  P --> O["Outputs: 4-chart HTML, Portfolio HTML, pretty, JSON, Markdown, SARIF, MCP"]
```

- **SSRF protection:** every resolved IP is screened (blocking private, link-local, metadata, reserved, multicast, and non-public ranges) and pinned at connect time (including Node 24 `autoSelectFamily` lookups). Redirects (max `5`) are re-validated on each hop.
- **Declarative config:** `crawlvet.config.json` ([schemas/config.v1.schema.json](schemas/config.v1.schema.json)) expresses expected canonical host, indexable paths, 10-bot `robots.txt` policies, required `ads.txt` lines, reasoned ignores, and fail thresholds. Config files can never enable `allowLocal`, weaken SSRF guards, bypass `robots.txt`, or exceed `MAX_REQUESTS_PER_RUN = 10`.
- **Zero telemetry:** no accounts, no database, no remote assets, and no phone-home requests. Deep dive into module boundaries, pure-core invariants, and adding new checks: [ARCHITECTURE.md](ARCHITECTURE.md).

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

Run `shivammodiin/crawlvet@v1` against a loopback preview server (`allow-local: "true"`), audit a static build folder offline (`target: ./dist`, `base-url: https://example.com`, `0` network requests), or diff snapshots/URLs with `crawlvet diff --fail-on regression`. Accidental `noindex` directives, off-origin canonicals, blocked search crawlers, and coverage loss exit with code `3` and upload 4-chart portable HTML, JSON, and SARIF 2.1.0 artifacts.

### Can CrawlVet audit a static build directory like `./dist` or `./out` offline?

Yes. Run `npx crawlvet@1.0.0 check ./dist --base-url https://example.com` (`observationMode: "local-files"`, `requestsUsed: 0`). Local HTML pages, `robots.txt`, `sitemap.xml`, and `ads.txt` are checked deterministically while network-only checks (HSTS, redirect chains, server TTFB) report `NOT_APPLICABLE`.

### Can non-CLI users inspect a single `report.json` or copy a plain-English client email offline?

Yes. Open [`/compare/`](https://shivammodiin.github.io/crawlvet/compare/) and drop **1 JSON report** to inspect a single snapshot (or drop **2 JSON files** together to auto-sort and diff them) with all 4 inline SVG charts, zero uploads, and 1-click exports for **Portable HTML**, **Diff JSON**, **PR / Slack Markdown**, and **Plain-English Client Email**.

### Can I run CrawlVet outside GitHub Actions or across a multi-site agency portfolio?

Yes. Copy [`examples/gitlab-ci.yml`](examples/gitlab-ci.yml), [`examples/vercel-netlify-preview-diff.yml`](examples/vercel-netlify-preview-diff.yml), [`examples/lint-staged.json`](examples/lint-staged.json) (`--fail-on issue`), or [`examples/preview-test.spec.ts`](examples/preview-test.spec.ts) (`crawlvet/sdk`). For multi-site agency reporting, run `npx crawlvet@1.0.0 batch --reports ./client-reports --format html --out portfolio.html` to generate one zero-JS portfolio dashboard.

### How do I debug which exact `robots.txt` line allows or blocks Googlebot, AdsBot-Google, OAI-SearchBot, GPTBot, and ClaudeBot?

Run `npx crawlvet@1.0.0 robots ./public/robots.txt --paths /,/blog,/docs,/api --explain` or open [`/robots-txt-checker/`](https://shivammodiin.github.io/crawlvet/robots-txt-checker/). Both share the exact `analyzeRobotsTxt` engine and report the winning directive, line number, matched `User-agent:` group, wildcard-override warnings, and `AdsBot-Google`/`Mediapartners-Google` special-case wildcard ignore behavior.

### Why does CrawlVet return `UNKNOWN` instead of `FAIL` when Cloudflare or Akamai challenges a request?

HTTP `202`, `403`, `429`, or `503` challenge pages hide the underlying origin page from a static non-JS client. Marking them `UNKNOWN` with reason `waf` avoids fabricating a `PASS` or falsely claiming your origin broke; in diffs, observed → `UNKNOWN` reports `COVERAGE_LOST` rather than a recovery.

### Can CrawlVet run against `http://localhost:3000` in CI without weakening SSRF protection?

Yes on the CLI only: pass `--allow-local` to `check`, `diff`, or `robots` (or `allow-local: "true"` in the GitHub Action). Loopback hosts (`localhost`, `127.0.0.1`, `[::1]`) are permitted while RFC1918 private, link-local, metadata (`169.254.169.254`), and reserved ranges stay blocked. `crawlvet.config.json` cannot enable `allowLocal`, and `crawlvet-mcp` rejects `allowLocal` permanently with JSON-RPC `-32602`.

### How do I connect CrawlVet to Claude Code, Cursor, Codex CLI, or OpenCode via MCP?

Register the local stdio server `crawlvet-mcp@1.0.0` (registry name `io.github.shivammodiin/crawlvet`) with command `"npx"` and args `["-y", "crawlvet-mcp@1.0.0"]` in `.mcp.json`, `.cursor/mcp.json`, `claude_desktop_config.json`, `~/.codex/config.toml`, or `opencode.json`. It exposes 6 read-only tools (`check_url`, `diff_reports`, `diff_urls`, `check_robots_ai`, `check_ads_txt`, `get_fix_playbook`) with SSRF protection locked on and compact JSON responses under `6,400` chars.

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
| [docs/scenarios.md](docs/scenarios.md) | **Start here:** 6 end-to-end plain-English recipes (PR gates, WordPress client email, `ads.txt`, AI bots, WAF cutovers, agency portfolio & MCP) |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Package graph, pure-core split, 4-stage SSRF pipeline, 5×5 diff matrix, 10-min guide to adding checks |
| [docs/roadmap.md](docs/roadmap.md) | Contribution tracks, examples of merged PRs and project boundaries |
| [docs/quickstart.md](docs/quickstart.md) | First 60 seconds, commands (`check ./dist`, live `diff`, `batch --format html`, `--fail-on issue`), flags, exit codes |
| [docs/compare-deployments.md](docs/compare-deployments.md) | Before/after diffing (JSON, URLs, mixed, build dirs), 4 inline SVG charts, dual-mode offline `/compare/` |
| [docs/configuration.md](docs/configuration.md) | `crawlvet.config.json` v1 fields, expectations, ignores, hardcoded safety rules, `/config-builder/` |
| [docs/github-actions.md](docs/github-actions.md) | `shivammodiin/crawlvet@v1` inputs, SARIF 2.1.0, GitLab CI, Vercel/Netlify preview, `lint-staged`, and SDK tests |
| [docs/wordpress-maintenance.md](docs/wordpress-maintenance.md) | Pre/post plugin and theme update checks, client emails, agency `batch --format html` rollups |
| [docs/robots-and-ai-crawlers.md](docs/robots-and-ai-crawlers.md) | 10-bot matrix semantics, `--explain` rule traces, `AdsBot-Google` special case, `/llms.txt` |
| [docs/checks.md](docs/checks.md) | All 20 canonical checks (`#homepage-https` … `#structured-open-graph`) and thresholds |
| [docs/mcp.md](docs/mcp.md) | Client configs (Claude Code/Desktop, Cursor, Windsurf, Codex CLI, OpenCode) and 6 read-only tools |
| [docs/sdk.md](docs/sdk.md) | Minimal typed TypeScript SDK (`crawlvet` / `crawlvet/sdk`, `renderReportCharts`, `renderPortfolioHtmlReport`) |
| [docs/troubleshooting.md](docs/troubleshooting.md) | Exit codes, WAF `UNKNOWN` results, coverage loss, SSRF blocks, local previews, `./dist` mode |
| [docs/methodology.md](docs/methodology.md) | Tranco `ZZ79G` Dec 26, 2026 study methodology, tables, and caveats |
| [llms.txt](llms.txt) · [llms-full.txt](llms-full.txt) · [SKILL.md](SKILL.md) | Agent/docs discovery index (with `.md` twins), full technical digest, and workflow skill |
| [CITATION.cff](CITATION.cff) · [glama.json](glama.json) | Citation metadata (`CFF 1.2.0`) and MCP directory maintainer metadata |
| [CONTRIBUTING.md](CONTRIBUTING.md) · [SECURITY.md](SECURITY.md) · [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) · [CHANGELOG.md](CHANGELOG.md) | Contribution rules, SSRF threat model, abuse reporting, release history |

Live clean plain-Markdown twin endpoints (no HTML chrome): [`/index.md`](https://shivammodiin.github.io/crawlvet/index.md) · [`/compare/index.md`](https://shivammodiin.github.io/crawlvet/compare/index.md) · [`/robots-txt-checker/index.md`](https://shivammodiin.github.io/crawlvet/robots-txt-checker/index.md) · [`/ads-txt-checker/index.md`](https://shivammodiin.github.io/crawlvet/ads-txt-checker/index.md) · [`/config-builder/index.md`](https://shivammodiin.github.io/crawlvet/config-builder/index.md) · [`/playbooks/index.md`](https://shivammodiin.github.io/crawlvet/playbooks/index.md) · [`/study/200-site-crawler-report/index.md`](https://shivammodiin.github.io/crawlvet/study/200-site-crawler-report/index.md)

MIT License · Node `>=22.14.0` (npm `>=11.5.1` for OIDC Trusted Publishing; `>=11.15.0` for `npm stage publish`) · [github.com/shivammodiin/crawlvet](https://github.com/shivammodiin/crawlvet)

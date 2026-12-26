# CrawlVet

Static Shields.io badges:

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node >=22](https://img.shields.io/badge/node-%3E%3D22-339933.svg)](package.json)
[![Zero Telemetry](https://img.shields.io/badge/telemetry-zero-2ea44f.svg)](#honest-limitations)
[![SSRF Pinned](https://img.shields.io/badge/SSRF-connect--time%20pinned-1f6feb.svg)](SECURITY.md)
[![SARIF 2.1.0](https://img.shields.io/badge/SARIF-2.1.0-orange.svg)](docs/ci-and-sarif.md)
[![MCP Read-Only](https://img.shields.io/badge/MCP-read--only%20stdio-6f42c1.svg)](docs/mcp-and-agents.md)
[![Checker v3](https://img.shields.io/badge/checker-v3-0ea5e9.svg)](docs/checks-reference.md)
[![20 Checks](https://img.shields.io/badge/checks-20-brightgreen.svg)](docs/checks-reference.md)

CrawlVet is a technical SEO and site-hygiene checker for the crawl, indexing, ad-ops and metadata layer: 20 deterministic checks, a 10-bot `robots.txt` matrix (search, ad, AI-search and AI-training crawlers), `/llms.txt` and `ads.txt` analysis, `noindex` and canonical checks, and before/after regression diffing.
It ships as a CLI, a GitHub Action, SARIF 2.1.0 for Code Scanning, and a read-only MCP stdio server — SSRF-safe with connect-time IP pinning, zero telemetry, Node 22+, MIT licensed.

**Read next:** [Use-case recipes](docs/use-cases.md) · [Checks reference](docs/checks-reference.md) · [CI & SARIF](docs/ci-and-sarif.md) · [MCP & agents](docs/mcp-and-agents.md) · [llms.txt](llms.txt) · [llms-full.txt](llms-full.txt) · [SKILL.md](SKILL.md)

---

## 10-Second Copy-Paste Quickstart

```bash
# 1. One-shot site audit (20 checks, 10-bot matrix, non-scored /llms.txt)
npx crawlvet check https://example.com

# 2. Simulate robots.txt for all 10 bots on the paths you care about
npx crawlvet robots https://example.com/robots.txt --paths /,/blog,/docs

# 3. Lint a local ads.txt (structural lint, no network)
npx crawlvet ads ./public/ads.txt --format markdown

# 4. Capture a baseline, deploy, re-check, gate on regressions
npx crawlvet check https://example.com --format json --out before.json
# ...deploy, plugin, DNS or CDN change...
npx crawlvet check https://example.com --format json --out after.json
npx crawlvet diff before.json after.json --fail-on regression

# 5. Read the fix playbook for any check id 1–20, a check key, or all
npx crawlvet playbook 18
npx crawlvet playbook all --format markdown --out fixes.md

# 6. Check a local preview server on loopback only
npx crawlvet check http://127.0.0.1:3000 --allow-local --fail-on fail
```

### Terminal Output Preview

Deterministic pretty output for a report on `https://example.com/` (`profile=saas`, 20 checks, 10-bot matrix, `/llms.txt`, staged timing, explicit `UNKNOWN` honesty box and fix playbook hints):

```text
CrawlVet v3 · https://example.com/ · profile=saas · Observed 14/20 · 2 need attention · 3 could not check · 3 N/A · req 8/10

Attention (2)
  #18 latency-payload  WARN  Server TTFB & payload
      Server TTFB (after handshake) max: 912 ms (3 response(s)); total TTFB (DNS+TCP+TLS+server) max: 1474
      ms; handshake max: DNS 12 ms, TCP 88 ms, TLS 142 ms.; Decoded HTML max: 48621 bytes (3 response(s))
      — advisory only; payload size does not change this check.; Local review thresholds: WARN above 800
      ms server TTFB, FAIL above 1,800 ms. Not field performance or ad viewability.
  #20 structured-open-graph  WARN  Structured data & Open Graph
      Content pages: 2; malformed JSON-LD on 0, none seen on 0. Missing or invalid
      title/description/og:title/og:image: 0/0/1/0.

10-Bot robots.txt Matrix (10)
  Search/Ad
    Googlebot             allow
    AdsBot-Google         allow
    Mediapartners-Google  allow
  AI Search
    OAI-SearchBot  allow
    ChatGPT-User   allow
    PerplexityBot  allow
  AI Training
    Google-Extended  block
    GPTBot           block
    ClaudeBot        block
    CCBot            block

/llms.txt
  Status: valid_markdown ("Example Docs", 6 links)

Timing
  Timing: server TTFB 912 ms / total TTFB 1474 ms (handshake share 38%)

Could Not Check (3)
  #10 ad-script  UNKNOWN  reason=js - no ad script seen in raw HTML; Ad code is often injected by JavaScript, so raw HTML alone cannot confirm it.
  #11 analytics-tag  UNKNOWN  reason=js - no GA4/GTM tag seen in raw HTML; Tags may be loaded via a tag manager or after consent, so absence is not proof.
  #19 consent-ad-signals  UNKNOWN  reason=js - Raw HTML on 2 page(s): 0 with recognized ad script hosts, 0 with CMP/TCF signals; 0 paired. HTTP ad/CMP references on HTTPS: not seen.; Static markers may vary by region. No script fetched or run; loading, consent behavior and compliance unverified.
  UNKNOWN is never PASS.

Next fix playbooks
  Run: crawlvet playbook 18
  Run: crawlvet playbook 20
```

Add `--explain` to inline why each attention item matters, its expected re-check signal and its rollback hint. Add `--format json|markdown|sarif|github` for machine output.

---

## How It Works

### System & Evidence Pipeline

```mermaid
flowchart LR
  A["URL / File Input"] --> B["SSRF IP Pinning and Politeness Guard (max 10 requests)"]
  B --> C["Checker v3: 20 checks + 10-bot robots.txt matrix + /llms.txt"]
  C --> D["Truthful verdicts: PASS / WARN / FAIL / UNKNOWN / N/A"]
  D --> E1["Terminal / JSON / Markdown"]
  D --> E2["Before/After Regression Diff"]
  D --> E3["PR Summary / GitHub Annotations / SARIF 2.1.0"]
  D --> E4["Read-Only MCP Tools"]
  D --> E5["JSON Schema: report.v3 / diff.v1"]
```

### Deploy & Update Verification Workflow

```mermaid
sequenceDiagram
  autonumber
  participant Dev as Developer or CI
  participant Site as Target Site
  participant CV as CrawlVet CLI
  participant Gate as PR or Release Gate
  Dev->>CV: crawlvet check example.com --format json --out before.json
  CV->>Site: Polite GETs, max 10 requests
  Site-->>CV: Status, headers, raw HTML
  CV-->>Dev: before.json baseline
  Dev->>Site: Deploy, plugin, DNS or CDN update
  Dev->>CV: crawlvet check example.com --format json --out after.json
  CV->>Site: Polite GETs, max 10 requests
  Site-->>CV: New responses
  CV-->>Dev: after.json
  Dev->>CV: crawlvet diff before.json after.json --fail-on regression
  alt No regression
    CV-->>Gate: Exit 0, merge allowed
  else Regression or coverage lost
    CV-->>Gate: Exit 3, gate blocks
    Gate-->>Dev: Run crawlvet playbook 18 for the fix and rollback hint
  end
```

---

## Who Is This For?

| Persona | Exact command | Exact outcome |
| --- | --- | --- |
| **Frontend & Full-Stack Devs** (Next.js / Astro / Remix) | `npx crawlvet check http://127.0.0.1:3000 --allow-local --fail-on fail --format github` | Blocks the PR when a preview build introduces a `FAIL`; emits GitHub workflow annotations. Loopback only; private and metadata IPs stay blocked. |
| **WordPress Maintainers & Web Agencies** | `npx crawlvet check https://example.com --format markdown --out audit.md` then `npx crawlvet playbook 3` | Client-ready Markdown audit of 20 checks plus WordPress, Cloudflare and generic fix steps with expected signal and rollback hint. |
| **Technical SEOs** | `npx crawlvet check https://example.com --profile saas --explain` and `npx crawlvet batch --reports ./reports --format csv --out portfolio.csv` | Deterministic evidence for crawl/indexing/HTTPS/canonical issues, explicit `UNKNOWN` reasons, and a portfolio CSV summary over saved v3 reports. |
| **AI / Docs / Content Teams** | `npx crawlvet check https://docs.example.com --profile docs` | 10-bot `robots.txt` matrix split into Search/Ad, AI Search and AI Training, plus non-scored `/llms.txt` classification (`valid_markdown`, `404`, `soft_404_html`, `waf`, `paywall`, `error`, `skipped_budget`, `not_checked`). |
| **Publishers & AdOps Teams** | `npx crawlvet check https://example.com --profile publisher` and `npx crawlvet ads ./public/ads.txt` | Reachability of `/ads.txt`, Google seller line matched to the last 4 chars of the page's AdSense ID, structural hygiene lint, and raw-HTML consent/ad-tag pairing signals. |
| **DevOps / Security / SRE & Open Researchers** | `npx crawlvet check https://example.com --format sarif --out crawlvet.sarif` and `npx crawlvet diff before.json after.json --fail-on regression` | SARIF 2.1.0 (`CV001`–`CV020`) for Code Scanning, deterministic exit codes `0/1/2/3`, SSRF-pinned GETs, zero telemetry, and aggregate `batch` reporting. |
| **AI Coding Agents & Non-CLI Users** | MCP config `{"command":"npx","args":["-y","crawlvet-mcp"]}` (full configs below) | Five read-only MCP tools with compact JSON responses under 6,400 chars; `allowLocal` is permanently rejected. See also [SKILL.md](SKILL.md) and [llms.txt](llms.txt). |

Full recipes for each persona: [docs/use-cases.md](docs/use-cases.md).

---

## Copy-Paste Integration Blocks

### GitHub Action: check mode + SARIF Code Scanning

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

      - name: CrawlVet check
        uses: crawlvet/crawlvet@v1
        with:
          mode: check
          target: https://example.com
          profile: auto
          fail-on: fail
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
          path: crawlvet-report.json
          if-no-files-found: ignore
```

### GitHub Action: before/after regression gate

```yaml
jobs:
  release-diff:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - name: Baseline check
        uses: crawlvet/crawlvet@v1
        with:
          mode: check
          target: https://example.com
          profile: auto
          fail-on: none
          annotations: 'false'
          summary: 'false'
          json-file: baseline/before.json

      # Replace with your real build/deploy step; keep the same target URL.
      - name: Deploy
        run: echo "deploy release here"

      - name: Post-release check
        uses: crawlvet/crawlvet@v1
        with:
          mode: check
          target: https://example.com
          profile: auto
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

More workflows: [examples/pr-preview-gate.yml](examples/pr-preview-gate.yml), [examples/before-after-release-diff.yml](examples/before-after-release-diff.yml), [examples/code-scanning-sarif.yml](examples/code-scanning-sarif.yml), [examples/scheduled-monitor.yml](examples/scheduled-monitor.yml).

### MCP Server Config (`npx -y crawlvet-mcp`)

Claude Desktop (`claude_desktop_config.json`), Claude Code (`.mcp.json`) and Cursor (`.cursor/mcp.json`) share the `mcpServers` shape:

```json
{
  "mcpServers": {
    "crawlvet": {
      "command": "npx",
      "args": ["-y", "crawlvet-mcp"]
    }
  }
}
```

OpenCode (`opencode.json`):

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "crawlvet": {
      "type": "local",
      "command": ["npx", "-y", "crawlvet-mcp"],
      "enabled": true
    }
  }
}
```

Codex (`~/.codex/config.toml`):

```toml
[mcp_servers.crawlvet]
command = "npx"
args = ["-y", "crawlvet-mcp"]
```

For a JSON-only Codex wrapper, reuse the `mcpServers` JSON block above.

The server exposes five read-only tools: `check_url`, `diff_reports`, `check_robots_ai`, `check_ads_txt`, `get_fix_playbook`. Full parameters, response budgets and security invariants: [docs/mcp-and-agents.md](docs/mcp-and-agents.md).

---

## 200-Site Real-World Benchmark Snapshot

Aggregate-only bounded crawl from **December 26, 2026**: 200 public sites from Tranco daily list `ZZ79G` (ranks `#503`–`#98,883`), four 50-site cohorts (curated publishers, curated SaaS/dev-docs, curated e-commerce, seeded random long-tail), one honest non-JS HTTP client, no JavaScript, no cookies, ≤10 requests per site, zero third-party domains named. Full report and CSVs: [crawlvet.dev/study/200-site-crawler-report](https://crawlvet.dev/study/200-site-crawler-report/) and [study/data](https://crawlvet.dev/study/data/).

| Measurement (Dec 26, 2026) | Verified result |
| --- | --- |
| Valid Markdown at `/llms.txt` — SaaS / publishers / overall | `70.0%` (`35/50`) / `14.0%` (`7/50`) / `32.0%` (`64/200`) |
| WAF-class responses — e-commerce / SaaS / overall | `46.0%` (`23/50`) / `4.0%` (`2/50`) / `21.0%` (`42/200`; `22.95%` of `183` reachable) |
| Median DNS + TCP + TLS share of total TTFB | `38.4%` (`p50 587 ms` total TTFB vs `393 ms` server-after-TLS) |
| `HTTP 402` / `crawler-price` / `Content-Signal` headers | `0/200` for each at the homepage layer |
| Publisher `robots.txt` disallow split (`46` parsed) | `CCBot` `50.0%`, `ClaudeBot` `43.48%`, `PerplexityBot` `23.91%`, `OAI-SearchBot`+`ChatGPT-User` `4.35%`, `Googlebot`+`AdsBot-Google`+`Mediapartners-Google` `0.0%` |
| Header A/B (`Accept` + `Accept-Language`) on Cloudflare | `57/85` → `56/85` (net `-1` site, `-1.18` percentage points) |
| Checker self-audit: raw warning noise eliminated by Checker v3 patches | `38.94%–45.37%` (up to `49.72%` under the broad warning definition) |

Additional segment figures: `/llms.txt` valid Markdown also reached `28.0%` (`14/50`) e-commerce and `16.0%` (`8/50`) long-tail; WAF-class blocking also hit publishers `20.0%` (`10/50`) and long-tail `14.0%` (`7/50`).

**Why the A/B matters:** adding `Accept` and `Accept-Language` moved overall `200` survival from `133/200` (`66.5%`) to `138/200` (`69.0%`), but only `1/200` sites moved directly from a WAF status to `200` (one Akamai-fronted site), while Cloudflare slipped from `57/85` to `56/85`. Header hygiene is not edge-reputation or TLS-fingerprint bypass — which is why CI or origin-executed checks are a better visibility strategy than external cloud crawlers when a WAF answers.

**Honest methodology and caveats:** two different stacks ran the two passes (Node + undici baseline vs Python `http.client` + `ssl` probe with extra headers and no homepage robots gating), single workstation IP, single date, non-JS raw HTML only, curated A/B/C cohorts alongside a random draw D, `197/200` reports marked `partial`, `94/200` hit the 10-request cap. Numbers describe what one polite client observed on one day; they do not prove operator intent, rankings, traffic or revenue. See [docs/checks-reference.md](docs/checks-reference.md) for the v3 rules that remove the measured noise.

---

## Complete 20-Check Matrix

Stable IDs `1..20`, registry version `v3`. Domains: **A** Monetization & Ad Stack, **B** Crawl & Indexing, **C** Security & Transport, **D** Performance & Metadata. Full thresholds and evidence rules: [docs/checks-reference.md](docs/checks-reference.md).

| ID | Key | Domain | Title | Checker v3 noise-prevention note |
| --- | --- | --- | --- | --- |
| 1 | `homepage-https` | C | Homepage over HTTPS (200, ≤2 redirects) | Final URL must be HTTPS with status 200 and ≤2 hops; WAF/paywall becomes `UNKNOWN`. |
| 2 | `host-canonicalization` | B | www/non-www and http→https consistent | Probes both `http://` and the sibling `www`/apex host; duplicate 200 responses warn; local mode is `NOT_APPLICABLE`. |
| 3 | `robots-access` | B | robots.txt reachable; search & ad bots allowed | Only search/ad bots drive the verdict; `404`/empty `200` are allow-all `PASS`; WAF is `UNKNOWN`. |
| 4 | `sitemap-reachable` | B | Sitemap found and reachable | Robots `Sitemap:` first (same-host only), else `/sitemap.xml`; challenge/paywall becomes `UNKNOWN`. |
| 5 | `sample-status` | B | Sampled pages return 200 | Non-200 sampled pages warn; fetch/network failures stay `UNKNOWN`, not `FAIL`. |
| 6 | `sample-indexability` | B | No unexpected noindex (meta tag or X-Robots-Tag) | Raw-HTML only; no usable HTML stays `UNKNOWN`. |
| 7 | `canonical-host` | B | Canonicals point to the same host / sensible URL | Off-host, invalid or missing canonical tags warn; raw HTML required. |
| 8 | `ads-txt-reachable` | A | ads.txt reachable | Gated on monetization signals or `publisher` profile; no ad signals is `NOT_APPLICABLE`; managed redirects recognized. |
| 9 | `ads-txt-publisher` | A | ads.txt has the Google line for the pub ID on the pages | Matches last-4 of the page publisher ID to a `google.com` seller line; no ID is `NOT_APPLICABLE`. |
| 10 | `ad-script` | A | Ad script seen on sampled pages | No ad script in raw HTML is `UNKNOWN` (`reason=js`), never `WARN`. |
| 11 | `analytics-tag` | A | Analytics tag (GA4/GTM) seen on sampled pages | No tag in raw HTML is `UNKNOWN` (`reason=js`); tags may load later. |
| 12 | `structured-data-types` | D | Structured-data types found (info only) | Informational only; never fails. |
| 13 | `https-hsts` | C | HTTPS & HSTS | HTTPS with mixed content fails; valid HSTS requires one `max-age >= 86400` without duplicates; local mode is `NOT_APPLICABLE`. |
| 14 | `redirect-chain` | B | Redirect chain | HTTPS→HTTP downgrade and >5 redirects fail; loops warn; >2 followed hops warn. |
| 15 | `canonical-integrity` | B | Canonical tag | Conflicting/invalid canonical fails; repeated, cross-domain or missing canonical warns when clear from raw HTML. |
| 16 | `ads-txt-hygiene` | A | ads.txt hygiene | Counts valid/duplicate/malformed/missing-relationship lines; >1,000 records warns; absent file is `NOT_APPLICABLE`. |
| 17 | `sitemap-health` | B | Sitemap health | Valid XML plus membership checks; sampled `404`/`410` or `noindex` fails; optional `lastmod` is informational only. |
| 18 | `latency-payload` | D | Server TTFB & payload | WARN above 800 ms server TTFB, FAIL above 1,800 ms; HTML bytes advisory; DNS/TCP/TLS measured separately to avoid handshake false positives. |
| 19 | `consent-ad-signals` | A | Consent & ad tag signals | Raw-HTML pairing of ad tags with CMP/TCF markers; HTTP ad/CMP references on HTTPS fail; no ads stays `UNKNOWN`. |
| 20 | `structured-open-graph` | D | Structured data & Open Graph | Malformed JSON-LD fails; missing title/description/og:title/og:image warns only when clear from raw HTML; otherwise `UNKNOWN`. |

### Exit Code Reference

| Code | Meaning |
| --- | --- |
| `0` | Clean, or below the `--fail-on` threshold. `UNKNOWN` and `NOT_APPLICABLE` never trigger exit `3`. |
| `1` | Runtime or unexpected error (unreadable file, JSON parse failure, fetch failure outside a report). |
| `2` | Invalid CLI usage: bad flag, missing argument, invalid enum value or unknown subcommand. |
| `3` | Policy threshold triggered by `check --fail-on` (`warn` or `fail`) or `diff --fail-on` (`regression` or `any-change`). |

`diff --fail-on regression` exits `3` for `REGRESSION` and `COVERAGE_LOST` entries. `--fail-on any-change` also exits `3` for improvements or coverage gains. SARIF output maps check IDs to rules `CV001`–`CV020`; see [docs/ci-and-sarif.md](docs/ci-and-sarif.md).

---

## Honest Limitations

> ### What CrawlVet Deliberately Does Not Do
>
> - **No headless JS execution or rendered DOM.** CrawlVet sends raw HTTP GET requests without JavaScript, cookies or a browser. JavaScript-injected ad scripts, analytics and consent tooling stay `UNKNOWN` (`reason=js`).
> - **No WAF bypassing, CAPTCHA solving or crawler impersonation.** A `202`/`403`/`429`/`503` challenge is reported as `UNKNOWN` (`reason=waf`) — a statement about what one polite client saw, not a verdict that the site is broken.
> - **`UNKNOWN` is never `PASS`.** A paywall, network error, DNS failure, budget skip, robots block or bot challenge is never promoted to a pass. `NOT_APPLICABLE` is also not a pass.
> - **No SaaS telemetry or tracking.** There are no accounts, no phone-home requests, no analytics beacons and no remote assets in the CLI, MCP server or website. The only network requests are the checked target's own URLs (and only for `check`, `robots <url>`, or MCP `check_url`).
> - **No revenue, ranking, traffic or intent claims.** Reports are point-in-time observations from one client IP. Findings do not predict rankings, traffic, ad yield or operator intent; `HTTP 402` absence does not prove no closed pilot exists.
> - **No seller-authorization proof in offline `ads.txt` lint.** `crawlvet ads` parses IAB Tech Lab ads.txt structure and common mistakes; it is not a seller lookup, registry check or authorization verification.
> - **No full-site crawl.** A live check uses at most 10 physical requests and samples at most 2 content pages by default. `requestsUsed` and `coverage` make partial runs explicit.
> - **No production data-plane mutations.** CrawlVet is a read-only checker; it never edits `robots.txt`, `ads.txt`, DNS, CDN, CMS or search-console data. Fix playbooks describe steps for a human or agent to apply.

---

## Documentation & Repository Map

| Resource | What is inside |
| --- | --- |
| [docs/use-cases.md](docs/use-cases.md) | Copy-paste recipes for all 7 personas, loopback previews, agency audits, WordPress updates, publishers, batch research and MCP/SKILL workflows. |
| [docs/checks-reference.md](docs/checks-reference.md) | All 20 checks, exact thresholds, status rules, profiles, 10-bot groups, `/llms.txt` states, budget reservation and Checker v3 noise-prevention rules. |
| [docs/ci-and-sarif.md](docs/ci-and-sarif.md) | GitHub Action inputs/outputs, PR preview gates, generic CI exit codes, and SARIF 2.1.0 `CV001`–`CV020` mapping. |
| [docs/mcp-and-agents.md](docs/mcp-and-agents.md) | Client configs, all five read-only tool schemas, response budgets, and the SSRF-locked-ON invariant. |
| [schemas/report.v3.schema.json](schemas/report.v3.schema.json) | JSON Schema draft 2020-12 for `CheckReport` v3. |
| [schemas/diff.v1.schema.json](schemas/diff.v1.schema.json) | JSON Schema draft 2020-12 for `ReportDiff` v1. |
| [llms.txt](llms.txt) · [llms-full.txt](llms-full.txt) · [SKILL.md](SKILL.md) | AI-agent discovery pack, full single-file reference and agent workflow skill. |
| [examples/pr-preview-gate.yml](examples/pr-preview-gate.yml) | PR preview URL or loopback preview server gate. |
| [examples/before-after-release-diff.yml](examples/before-after-release-diff.yml) | Baseline, deploy, re-check and regression diff gate. |
| [examples/code-scanning-sarif.yml](examples/code-scanning-sarif.yml) | SARIF 2.1.0 generation and Code Scanning upload. |
| [examples/scheduled-monitor.yml](examples/scheduled-monitor.yml) | Scheduled read-only monitor with artifacts and step summary. |
| [200-site crawler report](https://crawlvet.dev/study/200-site-crawler-report/) · [CSV datasets](https://crawlvet.dev/study/data/) | Aggregate December 26, 2026 study with downloadable datasets. |
| [robots.txt 10-bot checker](https://crawlvet.dev/robots-txt-checker/) · [ads.txt validator](https://crawlvet.dev/ads-txt-checker/) · [playbook reference](https://crawlvet.dev/playbooks/) | Local-only browser tools and the rendered 20-check playbook reference. |
| [CONTRIBUTING.md](CONTRIBUTING.md) · [SECURITY.md](SECURITY.md) · [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) · [CHANGELOG.md](CHANGELOG.md) | Contribution workflow, threat model and reporting, community standards, and release notes. |

## License

[MIT](LICENSE) © 2026 CrawlVet Contributors · [github.com/crawlvet/crawlvet](https://github.com/crawlvet/crawlvet)

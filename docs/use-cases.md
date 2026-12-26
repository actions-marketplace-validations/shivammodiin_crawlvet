# Use Cases & Copy-Paste Recipes

CrawlVet fits anywhere a site needs a bounded, honest read of its crawl, indexing, ad-ops and metadata plumbing. Every recipe below uses Node.js 22+, `npx crawlvet` (or the GitHub Action), makes at most 10 read-only GET requests per live check, and keeps `UNKNOWN` separate from `PASS` and `FAIL`.

Related references: [README](../README.md) · [Checks reference](checks-reference.md) · [CI & SARIF](ci-and-sarif.md) · [MCP & agents](mcp-and-agents.md)

| If you are… | Start with | Primary output |
| --- | --- | --- |
| Frontend / full-stack dev | `check` on a loopback preview with `--allow-local` | GitHub annotations + exit code |
| WordPress maintainer / agency | `check` before and after updates, then `diff` | Markdown audit + regression gate |
| Technical SEO | `check --explain` plus `robots` and `batch` | Evidence list, 10-bot matrix, portfolio CSV |
| AI / docs / content team | `check --profile docs` | `/llms.txt` classification + bot matrix |
| Publisher / AdOps | `check --profile publisher` + `ads` | Monetization checks + ads.txt lint |
| DevOps / security / researcher | `--format sarif`, `diff --fail-on`, `batch` | SARIF 2.1.0, deterministic exit codes, CSV |
| AI coding agent / non-CLI user | `crawlvet-mcp`, `SKILL.md`, `llms.txt` | Read-only MCP tools / agent workflow |

---

## 1. Frontend & Full-Stack Developers (Next.js / Astro / Remix)

### Preview gate on loopback

Start your local preview server on loopback, then check it without exposing anything to the network:

```bash
# Terminal 1: your dev or preview server binds to loopback only
pnpm preview --host 127.0.0.1 --port 3000

# Terminal 2: check the preview
npx crawlvet check http://127.0.0.1:3000 --allow-local --profile docs --fail-on fail --format github
```

What `--allow-local` does:

- Permits only the exact loopback hosts `localhost`, `127.0.0.1` and `[::1]` (a bare loopback host with optional port gets `http://`; a URL keeps its scheme).
- Requires every resolved address to be loopback. Private, link-local, metadata, reserved and all other non-public ranges stay blocked even with the flag.
- Skips the HTTP→HTTPS and `www` sibling probes: check 2 and check 13 report `NOT_APPLICABLE` in loopback mode, and check 1 passes only for a clean `200` with at most 2 redirects.

For CI, use [examples/pr-preview-gate.yml](../examples/pr-preview-gate.yml) or the `allow-local` input on the Action:

```yaml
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
```

### Catch framework-level SEO regressions

Typical checks that fail or warn after a routing or metadata change:

- `#6 sample-indexability` catches an accidental `noindex` meta tag or `X-Robots-Tag`.
- `#7 canonical-host` and `#15 canonical-integrity` catch canonicals pointing at another host or conflicting tags.
- `#13 https-hsts` and `#14 redirect-chain` catch mixed content, missing HSTS or an HTTP downgrade in a redirect chain.
- `#18 latency-payload` warns above 800 ms server TTFB (after DNS/TCP/TLS) and fails above 1,800 ms.

For a before/after comparison, capture two reports for the **same domain** (the diff engine classifies `DOMAIN_MISMATCH` as `NOT_COMPARABLE`):

```bash
npx crawlvet check https://example.com --format json --out before.json
# apply and deploy the change
npx crawlvet check https://example.com --format json --out after.json
npx crawlvet diff before.json after.json --fail-on regression --label nextjs-upgrade
```

---

## 2. WordPress Maintainers & Web Agencies

### Update-day regression gate

```bash
# Before updating plugins, themes or WordPress core
npx crawlvet check https://example.com --profile publisher --format json --out before.json

# Update plugins/themes, purge page cache and CDN cache, then re-check
npx crawlvet check https://example.com --profile publisher --format json --out after.json

# Block release on any REGRESSION or COVERAGE_LOST entry
npx crawlvet diff before.json after.json --fail-on regression --label plugin-update --format markdown --out diff.md
```

The diff compares all 20 checks, page-level fields (`status`, `noindex`, `canonical`, `ad-script`, `analytics-presence`, `challenge`) and the 10-bot `robots.txt` allow/block decisions. `COVERAGE_LOST` is deliberately never treated as a recovery: if a report appears to improve because a WAF now blocks the checker, the diff marks the lost coverage instead of claiming an improvement.

### Common WordPress fix playbooks

```bash
npx crawlvet playbook 3 --format markdown   # robots.txt reachable; search & ad bots allowed
npx crawlvet playbook 4 --format markdown   # sitemap found and reachable
npx crawlvet playbook 13 --format markdown  # HTTPS & HSTS
npx crawlvet playbook 14 --format markdown  # redirect chain
npx crawlvet playbook 17 --format markdown  # sitemap health
```

Each playbook includes why the check matters, WordPress / Cloudflare / generic steps, the expected re-check signal, a validation window (`T+3`, `T+7` or `T+14` days) and a rollback hint. Playbooks are guidance; review the steps before applying them to a live site.

### Agency portfolio batch

```bash
mkdir -p reports

for host in example.com docs.example.com shop.example.com; do
  npx crawlvet check "https://$host" --format json --out "reports/$host.json"
done

npx crawlvet batch --reports ./reports --format csv --out portfolio.csv
```

`crawlvet batch` reads every `*.json` file in the directory, keeps valid v3 `CheckReport` objects, skips invalid files (reporting the skipped count on stderr) and writes `json` or `csv` output. See the [JSON Schema](../schemas/report.v3.schema.json) for the exact report contract.

---

## 3. Technical SEOs

### Explainable single-site audit

```bash
npx crawlvet check https://example.com --profile saas --explain --no-color

# Save every renderer without re-fetching
npx crawlvet check https://example.com --format json --out report.json
npx crawlvet render report.json --format markdown --explain --out audit.md
npx crawlvet render report.json --format sarif --out crawlvet.sarif
```

- `--explain` adds inline `Why:`, `Expected signal:` and `Rollback:` lines for every `FAIL` and `WARN`.
- `--contact https://example.com/bot` appends a valid public HTTPS contact URL to the honest user agent as `CrawlVet-check/1.0 (+https://example.com/bot)`. The contact URL must be absolute `https:` with a dotted public hostname, no credentials, no query and no fragment.
- Profiles: `auto` (default; switches to `publisher` when raw HTML shows ad signals, else `saas`), `saas`, `publisher`, `docs`, `ci`.
- `crawlvet render` re-renders a saved `CheckReport` or `ReportDiff` JSON file with zero network access.

### Audit `robots.txt` rules for all 10 bots

```bash
# Fetch through the SSRF guard
npx crawlvet robots https://example.com/robots.txt --paths /,/blog,/docs --format markdown

# Or analyze a local file with no network access
npx crawlvet robots ./public/robots.txt --paths /,/blog,/docs,/search
```

The matrix groups bots into **Search/Ad** (`Googlebot`, `AdsBot-Google`, `Mediapartners-Google`), **AI Search** (`OAI-SearchBot`, `ChatGPT-User`, `PerplexityBot`) and **AI Training** (`Google-Extended`, `GPTBot`, `ClaudeBot`, `CCBot`). In the 20-check report, only Search/Ad bots drive check 3; AI Search and AI Training are reported as context and informational policy choices.

### Handle `UNKNOWN` honestly

If an edge WAF answers with `202`/`403`/`429`/`503`, the affected checks report `UNKNOWN` with `reason=waf` instead of inventing a pass or fail. Options:

1. Run the check from CI or an origin-adjacent runner where your own site policy allows the honest `CrawlVet-check/1.0` user agent.
2. Review the `UNKNOWN` reasons in JSON output and address the access policy separately.
3. Never interpret a WAF challenge as evidence that crawl/indexing rules are healthy.

### Aggregate research

```bash
# reports/ holds saved v3 CheckReport JSON files from your own list
npx crawlvet batch --reports ./reports --format json --out summary.json
npx crawlvet batch --reports ./reports --format csv --out summary.csv
```

Saved reports keep evidence sanitized: no page bodies, query values, arbitrary script URLs or full publisher IDs (last 4 characters only).

---

## 4. AI, Docs & Content Teams

### Classify `/llms.txt` and audit AI bot access

```bash
npx crawlvet check https://docs.example.com --profile docs --format json --out docs-report.json
npx crawlvet robots https://docs.example.com/robots.txt --paths /,/docs,/api --format markdown
```

`/llms.txt` is **non-scored**: it never changes the 20-check verdict. The report records one of `valid_markdown`, `404`, `soft_404_html`, `waf`, `paywall`, `error`, `skipped_budget` or `not_checked`, plus title and link count when valid.

What counts as `valid_markdown`:

- HTTP `200` with a non-empty body that is not HTML (HTML content-type or HTML-looking body becomes `soft_404_html`).
- Contains an H1 heading (`# Title`), a heading (`#+`), or a Markdown list item (`-` or `*`), and is not an empty shell.
- Links are counted from Markdown links (label plus parenthesized URL, including relative or `#` targets) and `<https://...>` autolinks.

The file is fetched only when request budget remains after the core checks. If the budget is exhausted, the state is `skipped_budget` with `checked: false`.

### Example split policy for search vs training crawlers

```txt
# public docs: allow search, ad and AI-search crawlers
User-agent: Googlebot
Allow: /

User-agent: OAI-SearchBot
Allow: /

User-agent: ChatGPT-User
Allow: /

# opt out of training crawlers until policy is decided
User-agent: GPTBot
Disallow: /

User-agent: ClaudeBot
Disallow: /

User-agent: CCBot
Disallow: /
```

Validate the file locally before publishing:

```bash
npx crawlvet robots ./public/robots.txt --paths /,/docs,/llms.txt --format pretty
```

Caveats: the 10-bot matrix is deterministic rule simulation over parsed `robots.txt` text; it does not execute a crawler, prove a vendor's live behavior or prove that a model consumed `/llms.txt`. The December 26, 2026 aggregate study found valid Markdown `/llms.txt` on `35/50` (`70.0%`) SaaS/dev-docs sites vs `7/50` (`14.0%`) publishers, and only `6/138` (`4.35%`) observed homepages linked to it. Format and presence are hygiene signals, not proof of retrieval impact.

### Feed the docs to agents

Link your team to [llms.txt](../llms.txt) for a compact discovery index, [llms-full.txt](../llms-full.txt) for the single-file technical digest, and [SKILL.md](../SKILL.md) for a copy-paste agent skill.

---

## 5. Publishers & AdOps Teams

### Publisher audit with monetization gating

```bash
npx crawlvet check https://example.com --profile publisher --explain --no-color
npx crawlvet check https://example.com --profile publisher --format json --out publisher-report.json
```

With `--profile publisher` (or when raw HTML shows ad signals under `auto`), checks 8, 9 and 16 are active even if no ad script is visible in raw HTML:

- `#8 ads-txt-reachable` verifies `/ads.txt` is reachable. A managed redirect to another host is surfaced as `managedRedirect`; a present file with records passes, while an empty file on a monetized site warns.
- `#9 ads-txt-publisher` looks for the AdSense publisher ID last-4 on sampled pages and matches a `google.com` seller line in `ads.txt`. If no publisher ID appears in raw HTML, the check is `NOT_APPLICABLE`; a managed `ads.txt` redirect with no direct line warns with an explicit "verify by hand" note.
- `#16 ads-txt-hygiene` counts valid seller lines, duplicate exchange/account pairs, malformed records and missing valid `DIRECT`/`RESELLER` relationships. On a monetized site, a file with zero valid lines and malformed or missing-relationship records fails; duplicates, malformed records or more than 1,000 records warn. A missing or 404/410 `ads.txt` is `NOT_APPLICABLE` here — reachability is check 8.
- `#19 consent-ad-signals` reports raw-HTML ad-script and CMP/TCF marker pairing. Static markers are not a compliance audit: no script is fetched or executed, so loading, regional consent behavior and compliance remain unverified.

### Structural `ads.txt` lint (offline)

```bash
npx crawlvet ads ./public/ads.txt --format pretty
npx crawlvet ads ./public/ads.txt --format markdown --out ads-lint.md
npx crawlvet ads ./public/ads.txt --format json --out ads-lint.json
```

`crawlvet ads` checks structural rules from IAB Tech Lab ads.txt 1.1 (fields 1–3 required, field 4 optional) and Google AdSense `pub-` + 16-digit account formatting. It reports DIRECT/RESELLER/directive counts, line numbers and issues up to 100 line entries, plus placeholder detection and variable declarations (`OWNERDOMAIN`, `MANAGERDOMAIN`, `SUBDOMAIN`, `INVENTORYPARTNERDOMAIN`, `CONTACT`). It is **not** a seller lookup, registry query or proof that a seller is authorized.

### Deploy-time ads change check

```bash
npx crawlvet check https://example.com --profile publisher --format json --out before.json
# publish ads.txt or change ad/consent scripts
npx crawlvet check https://example.com --profile publisher --format json --out after.json
npx crawlvet diff before.json after.json --fail-on regression --label ads-deploy --format markdown
```

The December 26, 2026 study found `0/200` homepages returning `HTTP 402`, `crawler-price`/`crawler-exact-price`/`PAYMENT-REQUIRED` or `Content-Signal` headers. If you do run a payment-required or crawler-pricing experiment, CrawlVet classifies `402` or those payment headers as a paywall `UNKNOWN` (not a failure); absence in one client pass does not prove no closed program exists.

---

## 6. DevOps, Security, SRE & Open Researchers

### CI gate with SARIF 2.1.0

```bash
npx crawlvet check https://example.com --format json --out report.json --fail-on fail
npx crawlvet check https://example.com --format sarif --out crawlvet.sarif
npx crawlvet render report.json --format github
```

- Exit codes are a hard contract: `0` clean/below threshold, `1` runtime error, `2` CLI usage error, `3` threshold triggered. `UNKNOWN` and `NOT_APPLICABLE` never trigger exit `3`.
- `--fail-on warn` exits `3` for any `WARN` or `FAIL`; `--fail-on fail` exits `3` only for `FAIL`.
- `diff --fail-on regression` exits `3` for `REGRESSION` or `COVERAGE_LOST`; `--fail-on any-change` exits `3` for any non-unchanged classification.
- SARIF rules are `CV001`–`CV020`; only `WARN` and `FAIL` become SARIF results, with full coverage counts in `invocations[0].properties.coverageSummary`. See [docs/ci-and-sarif.md](ci-and-sarif.md).

### Security posture to verify before adopting

- **SSRF pinned at connect time:** validate URL → resolve host → screen every resolved address (private, loopback, link-local, metadata, reserved, multicast and non-public ranges blocked) → connect only to a validated address. Redirects (max 5) are re-validated at every hop.
- **Loopback requires explicit opt-in:** `--allow-local` on the CLI permits only `localhost`, `127.0.0.1` and `[::1]` with every resolved address loopback. The MCP server permanently rejects `allowLocal` / `allow_local`.
- **Polite budget:** at most 10 physical GET requests per run (redirect hops count), per-request timeout 10 s, per-run timeout 30 s, 1 s minimum per-host pacing (25 ms for loopback), honest `CrawlVet-check/1.0` user agent, no cookies, no JavaScript.
- **Size caps:** 2 MiB HTML, 512 KiB each for `robots.txt`, `ads.txt` and `/llms.txt`, 1 MiB sitemaps; compressed bodies are decoded with output-length caps.
- **Zero telemetry:** no analytics, no phone-home, no external assets in CLI, MCP server or website.

See [SECURITY.md](../SECURITY.md) for the threat model and reporting path.

### Offline research and batch aggregation

```bash
# Sample your own list with saved v3 reports
npx crawlvet check https://example.com --format json --out reports/example.com.json
npx crawlvet batch --reports ./reports --format csv --out summary.csv
```

For a reproducible aggregate study, record the method alongside the CSV: sample frame, date, single IP, non-JS client, request budget, cohort definitions, coverage states (`complete`, `partial`, `blocked`, `unreachable`), and the limits in [checks-reference.md](checks-reference.md). See the 200-site study at [crawlvet.dev/study/200-site-crawler-report](https://crawlvet.dev/study/200-site-crawler-report/) for a worked example with no third-party domains named.

---

## 7. AI Coding Agents & Non-CLI Users

### MCP tools for agents

`crawlvet-mcp` is a zero-dependency stdio server with newline-delimited JSON-RPC 2.0 and five strictly read-only tools:

| Tool | Network | Use it for |
| --- | --- | --- |
| `check_url` | Public http(s) only (max 10 GETs) | Full v3 check; returns compact counts, 20 checks, bot matrix, `/llms.txt`, timing. |
| `diff_reports` | None | Compare two saved v3 `CheckReport` objects. |
| `check_robots_ai` | None | Offline 10-bot matrix, per-path decisions, warnings and sitemaps. |
| `check_ads_txt` | None | Offline structural `ads.txt` lint. |
| `get_fix_playbook` | None | Fix guidance for check id `1`–`20`. |

Client configs (Claude Desktop, Claude Code, Cursor, OpenCode and Codex) plus exact schemas live in [docs/mcp-and-agents.md](mcp-and-agents.md). Key safety fact: `allowLocal` is permanently forbidden in `crawlvet-mcp`; private, loopback, link-local, metadata and reserved targets are rejected before any network activity.

### Agent workflow: check → explain → diff → verify

1. Agent calls `check_url` with `{"url": "https://example.com", "profile": "auto"}`.
2. For every `FAIL`/`WARN`, agent calls `get_fix_playbook` with the numeric check id.
3. Human or agent applies one change; agent calls `check_url` again.
4. Agent calls `diff_reports` with `{"before": <before report>, "after": <after report>, "label": "fix-robots"}` and checks that `COVERAGE_LOST` is zero.
5. Agent reports exact statuses and `UNKNOWN` reasons; it never describes an `UNKNOWN` check as passed.

### Skill, discovery files and static tools

- [SKILL.md](../SKILL.md): agent skill with interface choices, safe target rules, status semantics and "never claim" rules.
- [llms.txt](../llms.txt): compact discovery index; [llms-full.txt](../llms-full.txt): single-file technical digest.
- Local-only browser tools with zero network calls: [robots.txt 10-bot checker](https://crawlvet.dev/robots-txt-checker/), [ads.txt validator](https://crawlvet.dev/ads-txt-checker/), [playbook reference](https://crawlvet.dev/playbooks/).
- 200-site aggregate study: [crawler report](https://crawlvet.dev/study/200-site-crawler-report/) and [CSV datasets](https://crawlvet.dev/study/data/).

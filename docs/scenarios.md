# How to Maximize CrawlVet — 6 End-to-End Real-World Scenarios

These six step-by-step CrawlVet scenarios show exactly how developers, WordPress agencies, publishers, SEOs, and AI coding agents prevent silent visibility breakages before and after every change. Each recipe uses read-only static HTTP or offline `./dist` checks, deterministic CI exit codes, four zero-JS SVG comparison charts, and rollback playbooks with zero accounts or telemetry.

> Every scenario uses synthetic `example.com` / `example.test` hosts and runs at `₹0/month` on Node.js `>=22.14.0` (or completely offline in your browser at [`/compare/`](https://shivammodiin.github.io/crawlvet/compare/)).

---

## 1. Next.js or Astro PR Gate

**What goes wrong in real life:** A staging layout adds `<meta name="robots" content="noindex">`, a preview base URL leaks into `<link rel="canonical">`, or a `public/robots.txt` edit blocks `Googlebot` — and nobody notices until organic impressions drop weeks later.

### Step 1: Audit your built static output offline (`0` HTTP requests)

```bash
# Audit ./dist (Astro/Vite) or ./out (Next.js static export) before deploying
npx crawlvet@1.0.0 check ./dist \
  --base-url https://example.com \
  --profile saas \
  --fail-on fail \
  --format html \
  --title "PR Build Visibility Check" \
  --out crawlvet-build.html
```

### Step 2: Gate every GitHub PR with sticky summary comments (or GitLab CI / Vercel / Netlify)

```yaml
permissions:
  contents: read
  pull-requests: write

steps:
  - uses: actions/checkout@v7
  - uses: shivammodiin/crawlvet@v1
    with:
      mode: check
      target: ./dist
      base-url: https://example.com
      fail-on: fail
      comment-on-pr: 'true'
      html-file: reports/crawlvet-build.html
      sarif-file: reports/crawlvet.sarif
```

- **Preview URL diffs (Vercel / Netlify):** copy [`examples/vercel-netlify-preview-diff.yml`](../examples/vercel-netlify-preview-diff.yml) to diff Production against every preview deployment automatically.
- **GitLab CI:** copy [`examples/gitlab-ci.yml`](../examples/gitlab-ci.yml) for offline `./dist` auditing + Review App HTML diff artifacts.
- **Vitest / `node:test` SDK assertions:** copy [`examples/preview-test.spec.ts`](../examples/preview-test.spec.ts) (`import { checkDirectory, compareReports } from 'crawlvet/sdk'`).

### How to read the result & rollback

- **Exit `0`:** clean or below threshold. Network-only checks (`#1`, `#2`, `#13`, `#14`, `#18`) honestly report `NOT_APPLICABLE` in `local-files` mode, and Graph 3 displays `"Local build — network timing N/A"`.
- **Exit `3`:** a `FAIL`, `REGRESSION`, or expectation failed the PR gate. Run `npx crawlvet@1.0.0 playbook 6` (noindex) or `playbook 7` (canonical host) for exact rollback steps, or build your policy visually at [`/config-builder/`](https://shivammodiin.github.io/crawlvet/config-builder/).

---

## 2. WordPress Plugin or Theme Update + Client Email Receipt

**What goes wrong in real life:** A caching, SEO, or security plugin update flushes rewrite rules, turns `/ads.txt` into a `404` HTML page, introduces a 3-hop redirect chain, or switches canonicals to a staging CDN URL.

### Step 1: Capture a healthy baseline before touching `wp-admin`

```bash
npx crawlvet@1.0.0 check https://example.com \
  --profile publisher \
  --format json \
  --out before.json
```

### Step 2: Apply updates, purge caches, and run 1-command diff

```bash
npx crawlvet@1.0.0 diff before.json https://example.com \
  --profile publisher \
  --save-after after.json \
  --title "Monthly WordPress Maintenance — Example Site" \
  --notes "Verified immediately after SEO and cache plugin updates." \
  --fail-on regression \
  --explain \
  --format html \
  --out wp-diff.html
```

### Step 3: Send a plain-English email receipt + standalone HTML file (zero uploads)

1. Open [`https://shivammodiin.github.io/crawlvet/compare/`](https://shivammodiin.github.io/crawlvet/compare/) (or preview the built-in demo at [`/compare/#example=wordpress-plugin-update`](https://shivammodiin.github.io/crawlvet/compare/#example=wordpress-plugin-update)).
2. Drop both `before.json` and `after.json` together — CrawlVet auto-sorts older → Before and newer → After locally in your browser (`0` uploads).
3. Review the 4 inline SVG visual graphs, click **Copy Plain-English Client Email**, and attach `wp-diff.html` (`0` `<script>`, opens offline in any browser).

### How to read the result & rollback

- **Exit `0`:** all observed checks stayed clean.
- **Exit `3`:** regressions or coverage losses appeared (for example a deferred GA4 loader turning Check `#11` into `UNKNOWN`). Follow the inline `--explain` WordPress rollback steps or run `npx crawlvet@1.0.0 playbook 8`.

---

## 3. Publisher Ad-Revenue Protection

**What goes wrong in real life:** A deploy overwrites `/ads.txt`, introduces a malformed seller record or placeholder `pub-0000000000000000`, adds a `User-agent: AdsBot-Google` block, or leaks a CDN `X-Robots-Tag: noindex` header that contradicts the HTML `<meta>` tag.

### Step 1: Enforce `ads.txt` and `robots.txt` on every commit (`lint-staged`)

Copy [`examples/lint-staged.json`](../examples/lint-staged.json) into your project:

```json
{
  "**/robots.txt": [
    "npx --yes crawlvet@1.0.0 robots --paths /,/blog,/docs --fail-on issue"
  ],
  "**/ads.txt": [
    "npx --yes crawlvet@1.0.0 ads --fail-on issue"
  ]
}
```

### Step 2: Pin mandatory seller lines in `crawlvet.config.json`

```bash
npx crawlvet@1.0.0 init --profile publisher
```

Add `expect.adsTxt.requiredLines` (or export directly from the offline [`/ads-txt-checker/`](https://shivammodiin.github.io/crawlvet/ads-txt-checker/) validator):

```json
{
  "expect": {
    "adsTxt": {
      "requiredLines": [
        "google.com, pub-4928173650284917, DIRECT, f08c47fec0942fa0"
      ]
    }
  }
}
```

### Step 3: Check live production for `ads.txt`, `AdsBot-Google`, and `X-Robots-Tag` conflicts

```bash
npx crawlvet@1.0.0 check https://example.com --profile publisher --fail-on fail --explain
```

### How to read the result & rollback

- `AdsBot-Google` and `Mediapartners-Google` ignore `User-agent: *` unless named explicitly (`special_bot_ignores_wildcard`); Graph 4 highlights exact winning lines.
- Check `#6` catches both CDN `X-Robots-Tag` vs `<meta>` conflicts and the `robots.txt Disallow` + `noindex` crawling trap.
- Non-JS static HTTP cannot inspect JS-injected ad wrappers (`#10`) or CMPs (`#19`); those stay `UNKNOWN (js)` rather than falsely passing.

---

## 4. AI-Search vs AI-Training `robots.txt` and `/llms.txt`

**What goes wrong in real life:** Teams try to block AI training scrapers (`GPTBot`, `ClaudeBot`, `CCBot`) and accidentally override their wildcard rules, block AI search citation bots (`OAI-SearchBot`, `PerplexityBot`), or disallow `Googlebot`.

### Step 1: Simulate all 10 bots with exact winning line traces

```bash
npx crawlvet@1.0.0 robots ./public/robots.txt \
  --paths /,/blog,/docs,/api \
  --explain \
  --fail-on issue
```

Or paste your file into the offline [`/robots-txt-checker/`](https://shivammodiin.github.io/crawlvet/robots-txt-checker/) debugger, click any matrix cell to jump straight to its winning `Allow`/`Disallow` line number, and click **Copy `expect.robots` config**.

### Step 2: Understand bot roles & `/llms.txt`

- **Search:** `Googlebot`, `OAI-SearchBot`, `PerplexityBot`.
- **Ads (ignores `*`):** `AdsBot-Google`, `Mediapartners-Google`.
- **AI Crawlers & Control Tokens:** `ChatGPT-User` (user-initiated fetch), `Google-Extended` (Gemini/Vertex AI product-use token — does not affect Google Search indexing), `GPTBot`, `ClaudeBot`, `CCBot`.
- **`/llms.txt`:** classified non-scored (`valid_markdown`, `404`, `soft_404_html`, etc.). Note honestly: Google Search ignores `llms.txt` for ranking.

### How to read the result & rollback

- `--fail-on issue` exits `3` if any Search/Ad bot (`Googlebot`, `AdsBot-Google`, `Mediapartners-Google`) is blocked or if wildcard-override warnings exist.
- See [docs/robots-and-ai-crawlers.md](robots-and-ai-crawlers.md) and `npx crawlvet@1.0.0 playbook 3` for safe stanza patterns.

---

## 5. Cloudflare or Akamai WAF `UNKNOWN` Honesty and Staging Cutover

**What goes wrong in real life:** A new Cloudflare or Akamai bot rule starts returning `HTTP 403` or `429` challenges. Naive monitors either stop firing alerts (making a broken sitemap look "fixed"!) or spam false origin-down alarms.

### Step 1: Compare staging against production safely before DNS/CDN cutover

```bash
npx crawlvet@1.0.0 diff https://example.com https://staging.example.com \
  --allow-target-mapping \
  --label pre-cutover \
  --fail-on regression \
  --format html \
  --out cutover-diff.html
```

In the offline [`/compare/`](https://shivammodiin.github.io/crawlvet/compare/) workbench, dropping `prod.json` and `staging.json` shows a friendly cross-host banner with a 1-click **"Compare different hosts anyway (e.g. prod vs staging)"** toggle.

### Step 2: Interpret `UNKNOWN` and `COVERAGE_LOST` honestly

- If a WAF challenge intercepts the post-change run, Graph 2 (**Honest Evidence Coverage Meter**) shows the drop in verified checks (never a fake `0–100` score!).
- Any previously `FAIL` check that becomes `UNKNOWN` is flagged **`COVERAGE_LOST` + `PRIOR FAILURE UNRESOLVED`** — never a recovery.
- If your production WAF intentionally challenges CI runner IPs, do **not** disable WAF globally or attempt bypasses: either allowlist your authorized CI runner IP or audit your build directory offline (`crawlvet check ./dist --base-url https://example.com`).

### How to read the result & rollback

- Explore an interactive WAF incident right now at [`/compare/#example=coverage-lost`](https://shivammodiin.github.io/crawlvet/compare/#example=coverage-lost).
- If you explicitly choose to suppress CI exit `3` on coverage loss (keeping warnings visible), set `"policy": { "coverageLoss": "ignore" }` in `crawlvet.config.json`.

---

## 6. Autonomous AI Coding Agents and Multi-Site Agency Portfolio Rollup

**What goes wrong in real life:** (a) An AI coding agent deploys a PR without verifying crawlability or gets tricked by prompt injection into probing localhost/metadata IPs; (b) an agency managing 20+ client sites pays `$49–$199/mo` just to see which client sites need attention this week.

### Track A: Give Claude Code, Cursor, Codex, or OpenCode 6 strictly read-only MCP tools

Add to `.mcp.json`, `.cursor/mcp.json`, or `claude_desktop_config.json`:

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

- **Single-call live diff:** the agent calls `diff_urls(beforeUrl, afterUrl, allowTargetMapping: true)` or calls `check_url` before/after and passes the returned `snapshotId` handles to `diff_reports`.
- **Hard security lock:** `allowLocal` is permanently rejected with JSON-RPC `-32602`, private/cloud-metadata IPs are connect-time SSRF-pinned and blocked, and every response stays compact (`< 6,400` chars / `< 2,000` tokens). See [docs/mcp.md](mcp.md).

### Track B: Generate ONE multi-site agency portfolio HTML dashboard (`₹0/month`)

```bash
mkdir -p client-reports
for host in site-a.example site-b.example site-c.example; do
  npx crawlvet@1.0.0 check "https://$host" --format json --out "client-reports/$host.json"
done

npx crawlvet@1.0.0 batch \
  --reports ./client-reports \
  --format html \
  --title "Weekly Client Portfolio Audit" \
  --notes "Sites sorted attention-first. UNKNOWN checks are never treated as PASS." \
  --fail-on fail \
  --out portfolio.html
```

- Produces ONE self-contained zero-JS HTML dashboard (`0` `<script>`, `0` external assets, `@media print` PDF-ready) with an inline SVG portfolio health/coverage chart, worst-first triage table, and expandable per-site finding disclosures.
- Also supports `--format markdown` (for Slack/GitHub issue digests), `--format csv`, `--format json`, `--sort attention|domain|fail|unknown|checked-at`, and `--fail-on never|warn|fail` (exits `3` when any site crosses threshold).

---

Next: [Quickstart](quickstart.md) · [Compare deployments](compare-deployments.md) · [Configuration](configuration.md) · [Offline `/compare/` workbench](https://shivammodiin.github.io/crawlvet/compare/)

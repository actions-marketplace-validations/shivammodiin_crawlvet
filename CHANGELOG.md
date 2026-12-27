# Changelog

All notable changes to CrawlVet are documented here. The format follows Keep a Changelog and the project uses semantic versioning.

## [1.0.0] - 2026-12-27

Initial open-source release: Checker v3, before/after diff engine, 20 fix playbooks, CLI, SARIF 2.1.0, self-contained `node24` GitHub Action, read-only MCP server, JSON schemas (incl. optional `"$schema"` on `config.v1`), and the zero-dependency static site with offline tools and the 200-site aggregate study.

### Checker v3 upgrades

1. **`robots.txt` fetched first and obeyed** for the checker's own `CrawlVet-check` user agent; `404`/`410` and empty `200` files resolve as allow-all per RFC 9309.
2. **10-bot `robots.txt` matrix** grouped into Search/Ad (`Googlebot`, `AdsBot-Google`, `Mediapartners-Google`), AI Search (`OAI-SearchBot`, `ChatGPT-User`, `PerplexityBot`) and AI Training (`Google-Extended`, `GPTBot`, `ClaudeBot`, `CCBot`), with per-path rule simulation.
3. **WAF and bot-challenge detection** across Cloudflare, Akamai, DataDome, PerimeterX/HUMAN, Imperva, Sucuri, AWS WAF, Vercel, CloudFront `202` challenges and generic CAPTCHA interstitials; challenged checks stay `UNKNOWN` with `reason=waf` instead of becoming false warnings or failures.
4. **Paywall and crawler-pricing detection**: HTTP `402` and `crawler-price`, `crawler-exact-price`, `payment-required` / `x-payment-required` headers map to `UNKNOWN` with `reason=paywall`.
5. **JavaScript-only honesty**: absence of ad scripts, analytics tags or consent pairing in raw HTML becomes `UNKNOWN` (`reason=js`), never `WARN` or `FAIL`; `mayNeedJavaScript` is recorded per page.
6. **Monetization gating for checks 8, 9 and 16**: `ads.txt` checks activate on `publisher` profile or observed ad signals, detect managed same-path redirects and avoid warnings on non-monetized sites.
7. **Sitemap resolution and health**: first same-host `robots.txt` `Sitemap:` declaration or `/sitemap.xml`, first same-host child sample for indexes, membership verification against sampled responses, malformed XML handling, and optional `lastmod` treated as informational only.
8. **Canonicalization probes and redirect integrity**: first-hop `http://` and sibling `www`/apex probes, HTTPS→HTTP downgrade detection, redirect-loop handling, and content-page budget reservation before extra probes.
9. **Staged transport timing**: separate DNS, TCP, TLS, server TTFB (after handshake) and total TTFB; check 18 warns above 800 ms server TTFB and fails above 1,800 ms; HTML bytes are advisory only.
10. **Hard request budget**: at most 10 physical GET requests per run including redirect hops, reserved content-page slots, 10 s per-request timeout, 30 s per-run deadline, 1 s per-host pacing (25 ms loopback), and explicit `reason=budget` skips.
11. **Connect-time SSRF IP pinning**: URL validation, all-address screening (private, loopback, link-local, metadata, reserved, multicast and non-public ranges blocked), connect-time pinned lookup, redirect re-validation, and loopback-only `--allow-local` opt-in.
12. **Safe response decoding**: content-encoding support for `gzip`, `x-gzip`, `deflate` and `br` plus `.gz` sitemap files, with decode output caps and per-kind size caps (2 MiB HTML; 512 KiB `robots.txt`/`ads.txt`/`/llms.txt`; 1 MiB sitemaps).
13. **Deterministic v3 report contract**: stable check IDs `1..20`, keys, four domains, explicit profiles (`auto`, `saas`, `publisher`, `docs`, `ci`), coverage states (`complete`, `partial`, `blocked`, `unreachable`), `unknownReason` taxonomy, `NOT_APPLICABLE` status, and sanitized evidence (no page bodies, query strings, arbitrary script URLs or full publisher IDs).

Checker self-audit from the December 26, 2026 aggregate study: `38.94%–45.37%` of raw v2 warnings were classified as noise eliminated by Checker v3 patches (up to `49.72%` under the broad warning definition), led by `ads.txt` warnings on non-monetized sites, missing/empty `robots.txt` warnings, WAF status warnings, optional-`lastmod` warnings and handshake-time latency false positives.

### Diff engine

- Added `@crawlvet/diff` (`ReportDiff` v1 schema): pure zero-I/O comparison of v3 `CheckReport` files with `REGRESSION`, `IMPROVEMENT`, `COVERAGE_LOST`, `COVERAGE_GAINED`, `UNCHANGED` and `NOT_COMPARABLE` classifications.
- Page-level changes (`status`, `noindex`, `canonical`, `ad-script`, `analytics-presence`, `challenge`) and 10-bot allow/block changes are included.
- `COVERAGE_LOST` is never presented as a recovery and `COVERAGE_GAINED` is never presented as an improvement.
- Non-comparable pairs (invalid report, schema mismatch, check-set mismatch, domain mismatch) return `comparable: false` with an explicit reason.

### Fix playbooks

- Added 20 playbooks (`@crawlvet/playbooks`) covering every check ID, each with why it matters, WordPress / Cloudflare / generic steps, expected re-check signal, verification window (`T+3`, `T+7` or `T+14` days) and a rollback hint.
- CLI `crawlvet playbook [id|key|all]` and MCP `get_fix_playbook` expose the same guidance.

### CLI

- Added `crawlvet` 1.0.0: `init`, `check`, `diff`, `robots`, `ads`, `playbook`, `batch`, `render`, `help` and `--version`.
- Deterministic exit codes: `0` clean/below threshold, `1` runtime error, `2` usage/config error, `3` `--fail-on` / config policy threshold triggered.
- Output formats: pretty terminal (with `--explain`), portable zero-JS HTML (`--format html`), JSON, Markdown, SARIF 2.1.0 and GitHub Actions annotations.
- Flags: `--profile`, `--format`, `--fail-on`, `--config`, `--allow-target-mapping`, `--quiet` / `-q`, `--out`, `--contact`, `--allow-local`, `--explain`, `--force` (`init`), `--no-color`; `robots --paths`; `batch --reports`; `diff --label`.
- BOM-safe UTF-8, UTF-8 BOM, UTF-16 LE BOM, and UTF-16 BE BOM decoding across all file and stdin (`-`) readers, plus multi-file positional input for `robots` and `ads`.
- Offline `crawlvet render` re-renders saved `CheckReport` or `ReportDiff` JSON with zero network access.

### SARIF and GitHub Action

- SARIF 2.1.0 output with rules `CV001`–`CV020`, playbook help text, coverage summaries and only `WARN`/`FAIL` results.
- Self-contained `node24` GitHub Action (`action.yml` + committed `packages/cli/action/dist/run.mjs`) supporting `check` and `diff` modes, `config`, `fail-on` thresholds (`warn`, `fail`, `regression`, `any-change`, `none`), loopback `allow-local`, portable HTML/SARIF/JSON artifact output, workflow annotations and hardened `$GITHUB_STEP_SUMMARY` escaping with zero `node_modules` required.
- Added three copy-paste workflows in `examples/` (`actions/upload-artifact@v7`, `actions/cache@v5` in scheduled check): `nextjs-pr-preview.yml`, `astro-static-preview.yml`, and `scheduled-site-check.yml`.

### MCP server

- Added `crawlvet-mcp` 1.0.0: zero-dependency stdio JSON-RPC 2.0 server with five read-only tools — `check_url`, `diff_reports`, `check_robots_ai`, `check_ads_txt`, `get_fix_playbook`.
- Compact JSON responses capped under 6,400 characters (≈ under 2,000 tokens) with deterministic truncation; `diff_reports` distinguishes `INVALID_REPORT` (`isError: true`) from valid `NOT_COMPARABLE` diffs (`isError: false`).
- `allowLocal` permanently forbidden; `check_url` always runs with `allowLocal: false`; private, loopback, metadata and non-public targets are screened before network activity.

### Schemas, docs, website and Phase-2 hardening

- Added strict JSON Schemas (draft 2020-12): `schemas/report.v3.schema.json`, `schemas/diff.v1.schema.json`, and `schemas/config.v1.schema.json` (with optional `"$schema"` autocomplete) using `additionalProperties: false`.
- Added registry and citation metadata: `server.json` (`io.github.shivammodiin/crawlvet`), `glama.json`, and `CITATION.cff` (`CFF 1.2.0`).
- Added canonical documentation: `README.md`, `docs/quickstart.md`, `docs/compare-deployments.md`, `docs/configuration.md`, `docs/checks.md`, `docs/github-actions.md`, `docs/mcp.md`, `docs/sdk.md`, `docs/wordpress-maintenance.md`, `docs/robots-and-ai-crawlers.md`, `docs/troubleshooting.md`, `docs/methodology.md`, `CONTRIBUTING.md`, `SECURITY.md`, `CODE_OF_CONDUCT.md`, and `LICENSE` (MIT, CrawlVet Contributors).
- Added AI-agent discovery pack: `llms.txt`, `llms-full.txt`, and `SKILL.md` (with Pages build-time link rewriting in `site/dist/llms.txt`).
- Added zero-dependency static site generator (`site/build.mjs`) and generated `site/dist/`: offline `/compare/` JSON diff viewer (3 synthetic scenarios + BOM-safe file reading), `robots.txt` 10-bot checker, `ads.txt` validator, 20-check playbook reference, clean Markdown `.md` twins for all 6 routes, sample portable HTML report (`site/public/examples/report.html`), and the December 26, 2026 200-site aggregate study with downloadable CSV datasets.
- Added CI and GitHub Pages workflows (`.github/workflows/ci.yml`, `.github/workflows/pages.yml` on Node 24 actions), issue templates, and `.gitignore`.
- Phase-2 security and Node 24 hardening: Node 24 `autoSelectFamily` lookup fix, ReDoS elimination, slowloris wall-clock timeout, `robots.txt` analysis caching (CLI and browser tool), `pages.yml` Node 24 actions, and `sdk.d.ts` zero-DOM compatibility.

[1.0.0]: https://github.com/shivammodiin/crawlvet/releases/tag/v1.0.0

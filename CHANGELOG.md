# Changelog

All notable changes to CrawlVet are documented here. The format follows Keep a Changelog and the project uses semantic versioning.

## [1.0.0] - 2026-12-27

Initial open-source release: Checker v3 (live HTTP + offline `./dist` build-dir audit), before/after diff engine (JSON, URLs, mixed, build dirs), 20 fix playbooks, CLI + typed SDK, SARIF 2.1.0, self-contained `node24` GitHub Action with opt-in PR comments, 6-tool read-only MCP stdio server, strict JSON Schemas (incl. optional `"$schema"` on `config.v1`), and the zero-dependency 7-route static site with offline workbench tools and the 200-site aggregate study.

### Checker v3 upgrades

1. **`robots.txt` fetched first and obeyed** for the checker's own `CrawlVet-check` user agent; `404`/`410` and empty `200` files resolve as allow-all per RFC 9309.
2. **10-bot `robots.txt` matrix & winning-rule traces** grouped into Search/Ad (`Googlebot`, `AdsBot-Google`, `Mediapartners-Google`), AI Search (`OAI-SearchBot`, `ChatGPT-User`, `PerplexityBot`) and AI Training (`Google-Extended`, `GPTBot`, `ClaudeBot`, `CCBot`), with `analyzeRobotsTxt(text, paths)` returning `RobotsDecisionTrace[]` (winning directive, line number, matched `User-agent:` group, `AdsBot-Google`/`Mediapartners-Google` special-case wildcard ignore, and wildcard-override warnings).
3. **Offline static build-directory auditing (`crawlvet check ./dist --base-url <url>`)**: audits local HTML files, `robots.txt`, `sitemap.xml`, and `ads.txt` with `observationMode: 'local-files'` and `requestsUsed: 0`, marking network-only checks `NOT_APPLICABLE`.
4. **WAF and bot-challenge detection** across Cloudflare, Akamai, DataDome, PerimeterX/HUMAN, Imperva, Sucuri, AWS WAF, Vercel, CloudFront `202` challenges and generic CAPTCHA interstitials; challenged checks stay `UNKNOWN` with `reason=waf` instead of becoming false warnings or failures.
5. **Paywall and crawler-pricing detection**: HTTP `402` and `crawler-price`, `crawler-exact-price`, `payment-required` / `x-payment-required` headers map to `UNKNOWN` with `reason=paywall`.
6. **JavaScript-only honesty**: absence of ad scripts, analytics tags or consent pairing in raw HTML becomes `UNKNOWN` (`reason=js`), never `WARN` or `FAIL`; `mayNeedJavaScript` is recorded per page.
7. **Monetization gating for checks 8, 9 and 16**: `ads.txt` checks activate on `publisher` profile or observed ad signals, detect managed same-path redirects and avoid warnings on non-monetized sites.
8. **Sitemap resolution and health**: first same-host `robots.txt` `Sitemap:` declaration or `/sitemap.xml`, first same-host child sample for indexes, membership verification against sampled responses, malformed XML handling, and optional `lastmod` treated as informational only.
9. **Canonicalization probes and redirect integrity**: first-hop `http://` and sibling `www`/apex probes, HTTPS→HTTP downgrade detection, redirect-loop handling, and content-page budget reservation before extra probes.
10. **Staged transport timing**: separate DNS, TCP, TLS, server TTFB (after handshake) and total TTFB; check 18 warns above 800 ms server TTFB and fails above 1,800 ms; HTML bytes are advisory only.
11. **Hard request budget**: at most 10 physical GET requests per live run including redirect hops, reserved content-page slots, 10 s per-request timeout, 30 s per-run deadline, 1 s per-host pacing (25 ms loopback), and explicit `reason=budget` skips.
12. **Connect-time SSRF IP pinning**: URL validation, all-address screening (private, loopback, link-local, metadata, reserved, multicast and non-public ranges blocked), connect-time pinned lookup (with Node 24 `autoSelectFamily` handling), redirect re-validation, and loopback-only `--allow-local` opt-in.
13. **Safe response decoding**: content-encoding support for `gzip`, `x-gzip`, `deflate` and `br` plus `.gz` sitemap files, with decode output caps and per-kind size caps (2 MiB HTML; 512 KiB `robots.txt`/`ads.txt`/`/llms.txt`; 1 MiB sitemaps).
14. **Deterministic v3 report contract**: stable check IDs `1..20`, keys, four domains, explicit profiles (`auto`, `saas`, `publisher`, `docs`, `ci`), coverage states (`complete`, `partial`, `blocked`, `unreachable`), `unknownReason` taxonomy, `NOT_APPLICABLE` status, and sanitized evidence (no page bodies, query strings, arbitrary script URLs or full publisher IDs).

Checker self-audit from the December 26, 2026 aggregate study: `38.94%–45.37%` of raw v2 warnings were classified as noise eliminated by Checker v3 patches (up to `49.72%` under the broad warning definition), led by `ads.txt` warnings on non-monetized sites, missing/empty `robots.txt` warnings, WAF status warnings, optional-`lastmod` warnings and handshake-time latency false positives.

### Diff engine

- Added `@crawlvet/diff` (`ReportDiff` v1 schema): pure zero-I/O comparison of v3 `CheckReport` files with `REGRESSION`, `IMPROVEMENT`, `COVERAGE_LOST`, `COVERAGE_GAINED`, `UNCHANGED` and `NOT_COMPARABLE` classifications.
- Page-level changes (`status`, `noindex`, `canonical`, `ad-script`, `analytics-presence`, `challenge`) and 10-bot allow/block changes are included.
- `COVERAGE_LOST` is never presented as a recovery and `COVERAGE_GAINED` is never presented as an improvement.
- Non-comparable pairs (invalid report, schema mismatch, check-set mismatch, observation-mode mismatch, domain mismatch) return `comparable: false` with an explicit reason.

### Fix playbooks

- Added 20 playbooks (`@crawlvet/playbooks`) covering every check ID, each with why it matters, WordPress / Cloudflare / generic steps, expected re-check signal, verification window (`T+3`, `T+7` or `T+14` days) and a rollback hint.
- CLI `crawlvet playbook [id|key|all]` and MCP `get_fix_playbook` expose the same guidance.

### CLI & SDK

- Added `crawlvet` 1.0.0: `init`, `check` (URL, domain, or offline `./dist` with `--base-url`), `diff` (JSON, two URLs, mixed JSON + URL, or two build dirs with `--save-before` / `--save-after` and `--explain`), `robots` (with `--explain` winning-rule line traces and opt-in `--fail-on issue`), `ads` (with opt-in `--fail-on issue`), `playbook`, `batch` (`--format json|csv|html|markdown`, `--sort`, `--fail-on`, `--title`/`--notes`), `render`, `help` and `--version`.
- Deterministic exit codes: `0` clean/below threshold, `1` runtime error, `2` usage/config error, `3` `--fail-on` / config policy threshold triggered.
- Output formats: pretty terminal (with `--explain`), portable zero-JS HTML (`--format html` featuring 4 pure inline SVG comparison graphs plus `--title` and `--notes` agency/client branding), multi-site agency portfolio HTML (`batch --format html`), JSON, Markdown, SARIF 2.1.0 and GitHub Actions annotations.
- BOM-safe UTF-8, UTF-8 BOM, UTF-16 LE BOM, and UTF-16 BE BOM decoding across all file and stdin (`-`) readers, plus multi-file positional input for `robots` and `ads`.
- Typed ESM SDK (`crawlvet` and `crawlvet/sdk`, `dist/sdk.js` + self-contained `dist/sdk.d.ts`, zero `TS7016`, polymorphic `renderHtmlReport`, `renderReportCharts`, `renderPortfolioHtmlReport`).

### SARIF and GitHub Action

- SARIF 2.1.0 output with rules `CV001`–`CV020`, playbook help text, coverage summaries and only `WARN`/`FAIL` results.
- Self-contained `node24` GitHub Action (`action.yml` + committed `packages/cli/action/dist/run.mjs`) supporting `check` and `diff` modes, `base-url`, `config`, `fail-on` thresholds, `allow-local`, `allow-target-mapping`, `title`, `notes`, opt-in `comment-on-pr` (default `'false'`, preserves `contents: read`) with `comment-id` and `pr-comment-url` output, portable HTML/SARIF/JSON artifacts, workflow annotations, and hardened `$GITHUB_STEP_SUMMARY` escaping.
- Added seven copy-paste workflows and toolchain recipes in `examples/`: `nextjs-pr-preview.yml`, `astro-static-preview.yml`, `scheduled-site-check.yml`, `vercel-netlify-preview-diff.yml`, `gitlab-ci.yml`, `lint-staged.json`, and `preview-test.spec.ts`.

### MCP server

- Added `crawlvet-mcp` 1.0.0: zero-dependency stdio JSON-RPC 2.0 server with **6** strictly read-only tools — `check_url` (returning ephemeral in-memory `snapshotId`), `diff_reports` (accepting full v3 JSON or `beforeSnapshotId`/`afterSnapshotId`), `diff_urls` (single-call SSRF-locked live regression diff), `check_robots_ai` (with optional `explain: true`), `check_ads_txt`, and `get_fix_playbook`.
- Compact JSON responses capped under `6,400` characters (`< 2,000` tokens) with deterministic truncation; `diff_reports` distinguishes `INVALID_REPORT` (`isError: true`) from valid `NOT_COMPARABLE` diffs (`isError: false`).
- `allowLocal` permanently forbidden; `check_url` and `diff_urls` always pass `allowLocal: false`; private, loopback, metadata and non-public targets are screened before network activity.

### Schemas, flagship website, community docs, and Phase-2 hardening

- Added strict JSON Schemas (draft 2020-12): `schemas/report.v3.schema.json`, `schemas/diff.v1.schema.json`, and `schemas/config.v1.schema.json` (with optional `"$schema"` autocomplete) using `additionalProperties: false`.
- Added registry and citation metadata: `server.json` (`io.github.shivammodiin/crawlvet`), `glama.json`, and `CITATION.cff` (`CFF 1.2.0`).
- Added canonical documentation: `README.md` (with looping walkthrough `docs/assets/demo.gif`, 6-scenario router, trust strip, and 10-tool comparison), `docs/scenarios.md`, `ARCHITECTURE.md`, `docs/roadmap.md`, `docs/quickstart.md`, `docs/compare-deployments.md`, `docs/configuration.md`, `docs/checks.md`, `docs/github-actions.md`, `docs/mcp.md`, `docs/sdk.md`, `docs/wordpress-maintenance.md`, `docs/robots-and-ai-crawlers.md`, `docs/troubleshooting.md`, `docs/methodology.md`, `CONTRIBUTING.md`, `SECURITY.md`, `CODE_OF_CONDUCT.md`, and `LICENSE` (MIT, CrawlVet Contributors).
- Added AI-agent discovery pack: `llms.txt`, `llms-full.txt`, and `SKILL.md` (with build-time HTTPS link rewriting and self-checks in `site/build.mjs`).
- Flagship zero-dependency static site (`site/build.mjs` → `site/dist/`, 7 HTML routes + 7 clean plain-Markdown `.md` twins, WCAG 2.2 AA):
  - Landing page with 51-word plain-English direct-answer lede, above-the-fold interactive 1-click disaster mini-simulator, 3-step plain-English flow, 6-scenario workflow selector, 6-badge trust verification strip, 6 empirical proof cards, 10-tool fair comparison table, and 12-question AEO FAQ + linked JSON-LD.
  - Dual-mode offline `/compare/` workbench (single-file inspection OR two-file multi-drop auto-sort + Swap + 1-click cross-host staging-vs-prod toggle), 4 zero-JS inline SVG comparison graphs, 4 synthetic demos (including `wordpress-plugin-update`), pure-DOM Diff Explorer with expandable fix playbooks, 4 client-side exports (Portable HTML, Diff/Report JSON, PR/Slack Markdown, Plain-English Client Email), and BOM-safe JSON upload.
  - `/robots-txt-checker/` bundled directly from `@crawlvet/checker` `analyzeRobotsTxt` with winning-rule inspector, line jump, 4 presets, and `expect.robots` config export.
  - `/ads-txt-checker/` with UTF-8 BOM stripping, clickable `Line N` jump + active line strip, and `expect.adsTxt.requiredLines` config export.
  - New `/config-builder/` route with 4 starter presets, live `@crawlvet/core` `validateConfig()`, and copy/download tabs for `crawlvet.config.json`, `.github/workflows/crawlvet.yml`, and CLI commands.
  - 200-site aggregate study with WCAG 2.2 AA high-contrast charts (solid-opacity bullet quantile plot on Chart 5, fixed mobile horizontal scroll, 1-click BibTeX/`CITATION.cff`/Plain Text citation tabs, enriched `Dataset` + `FAQPage` JSON-LD).
- Hardened security and community reporting: clickable GitHub Private Vulnerability Reporting URL in `SECURITY.md`, GitHub confidential abuse reporting in `CODE_OF_CONDUCT.md`, and all six verification commands documented in `CONTRIBUTING.md`.

[1.0.0]: https://github.com/shivammodiin/crawlvet/releases/tag/v1.0.0

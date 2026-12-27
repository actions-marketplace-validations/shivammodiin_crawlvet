# AGENTS.md — CrawlVet contributor and agent guide

CrawlVet is a pnpm workspace monorepo: pure core contracts and HTML/policy engines, polite SSRF-safe checker, before/after diff engine, 20 fix playbooks, CLI + minimal typed SDK, zero-dependency read-only MCP stdio server, strict JSON Schemas, self-contained `node24` GitHub Action (`packages/cli/action/dist/run.mjs`), and a zero-dependency static site (`site/` → `site/dist/`).

## Repository layout

| Path | Purpose |
| --- | --- |
| `packages/core/` | `@crawlvet/core` — pure check registry (`v3`, 20 checks), policy validator/evaluator, portable zero-JS HTML report renderer, report view model, escape/date/claim helpers. Zero I/O. |
| `packages/checker/` | `@crawlvet/checker` — Checker v3 orchestration, SSRF-pinned fetcher, parsers (`robots.txt`, `ads.txt`, sitemap, HTML), `/llms.txt` classifier, batch summary. |
| `packages/diff/` | `@crawlvet/diff` — pure before/after comparator (`ReportDiff` v1) with coverage-aware transitions and optional target mapping. |
| `packages/playbooks/` | `@crawlvet/playbooks` — 20 fix playbooks with WordPress, Cloudflare, and generic steps, expected signals, and rollback hints. |
| `packages/cli/` | `crawlvet@1.0.0` — CLI (`dist/bin.js`, `417.3 KiB`), minimal typed SDK (`dist/sdk.js`, `276.6 KiB`; `dist/sdk.d.ts`, `34.9 KiB`), renderers (`pretty`, `html`, `json`, `markdown`, `sarif`, `github`), Action runner (`action/run.mjs`). |
| `packages/mcp/` | `crawlvet-mcp@1.0.0` — zero-dependency read-only stdio MCP server (`dist/bin.js`, `212.7 KiB`) exposing 5 tools. |
| `schemas/` | `report.v3.schema.json`, `diff.v1.schema.json`, and `config.v1.schema.json` (JSON Schema draft 2020-12, `additionalProperties: false`). |
| `examples/` | `nextjs-pr-preview.yml`, `astro-static-preview.yml`, `scheduled-site-check.yml`. |
| `action.yml` / `server.json` | Self-contained `node24` GitHub Action (`shivammodiin/crawlvet@v1`) and MCP Registry metadata (`io.github.shivammodiin/crawlvet`). |
| `docs/` | Concise Phase-2 docs (`quickstart.md`, `compare-deployments.md`, `configuration.md`, `github-actions.md`, `wordpress-maintenance.md`, `robots-and-ai-crawlers.md`, `checks.md`, `mcp.md`, `sdk.md`, `troubleshooting.md`, `methodology.md`, SVG assets in `docs/assets/`). |
| `site/` | Zero-dependency static site generator (`site/build.mjs`), assets, CSV study datasets, `/compare/` offline diff app, sample `site/public/examples/report.html` (`39,978` bytes), and `site/dist/`. |
| `llms.txt`, `llms-full.txt`, `SKILL.md` | Agent/docs discovery index, full technical digest, and workflow skill (mirrored into `site/dist/` on build). |

## Verification commands

```bash
corepack pnpm lint        # Biome check (format + lint + import order)
corepack pnpm typecheck   # TypeScript across every workspace package
corepack pnpm test        # Vitest suite (44 test files / 622 tests; includes core purity test)
corepack pnpm build       # Build CLI (bin.js, sdk.js) and MCP (bin.js, index.js) bundles
corepack pnpm build:action # Rebuild committed self-contained node24 Action bundle
corepack pnpm site:build  # Regenerate site/dist with node site/build.mjs
```

Node.js `>=22.14.0` is required (`npm >=11.5.1` for OIDC Trusted Publishing; `>=11.15.0` for `npm stage publish`); pnpm is pinned in `package.json` (`pnpm@12.6.0`). Never hand-edit `site/dist/`.

## Non-negotiable invariants

1. **`@crawlvet/core` is pure.** No `node:*` imports, filesystem, network, DNS, subprocess, environment reads, clock reads, or randomness under `packages/core/src/` (excluding `*.test.ts`). `packages/core/src/purity.test.ts` enforces this.
2. **SSRF protection is strict and connect-time pinned.** Every resolved address is screened (blocking private, loopback, link-local, metadata, reserved, multicast, and non-public ranges) and pinned at connect time. Redirects are re-validated at every hop. `--allow-local` permits loopback only (`localhost`, `127.0.0.1`, `[::1]`).
3. **`allowLocal` is permanently forbidden in `packages/mcp`.** Reject `allowLocal` / `allow_local` with JSON-RPC `-32602`; `check_url` always passes `allowLocal: false`.
4. **`UNKNOWN` never becomes `PASS`.** WAF challenges, paywalls, `robots.txt` blocks, budget skips, transport errors, and JS-only signals stay `UNKNOWN` with an `unknownReason`. `COVERAGE_LOST` is never a recovery; `COVERAGE_GAINED` is never an improvement.
5. **Polite and read-only.** Max `10` physical GET requests per run (`MAX_REQUESTS_PER_RUN = 10`), honest `CrawlVet-check/1.0` user agent, no cookies, no JavaScript, no WAF-bypass behavior.
6. **Zero telemetry and zero external runtime assets.** No analytics, phone-home beacons, remote CDNs, fonts, or scripts in the CLI, MCP server, portable HTML reports (`0` `<script>`), or static site.
7. **Exit codes are a contract.** `0` clean / below threshold · `1` runtime error · `2` invalid CLI usage or config · `3` policy threshold triggered.
8. **Strict schemas.** `report.v3`, `diff.v1`, and `config.v1` keep `additionalProperties: false`; config files reject security-weakening keys with exit `2`. Never reuse or renumber check IDs `1..20`.
9. **Zero legacy leaks and zero invented claims.** Never commit personal paths, personal emails, legacy names, third-party domains in the aggregate study, or fabricated SEO scores/traffic/revenue promises.
10. **Biome rules.** 2-space indent, 100-col width, LF, single quotes, semicolons, trailing commas, organized imports, `noExplicitAny: error`, `noNonNullAssertion: error`, `useImportType: error`.
11. **Static site parity.** `site/build.mjs` imports real playbooks and reads CSVs directly from `site/data/`. `SITE_BASE_URL` drives canonical/OG/sitemap URLs cleanly across path prefixes (such as `https://shivammodiin.github.io/crawlvet/`).
12. **Tests stay offline.** Use loopback fixtures or mocks only; never hit live third-party websites in tests.

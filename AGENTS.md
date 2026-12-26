# AGENTS.md — CrawlVet contributor and agent guide

CrawlVet is a pnpm workspace monorepo: a pure core registry, a polite SSRF-safe checker, a before/after diff engine, fix playbooks, a CLI, a read-only MCP stdio server, JSON schemas, a composite GitHub Action, and a zero-dependency static website generator (`site/` → `site/dist/`).

## Repository layout

| Path | Purpose |
|---|---|
| `packages/core/` | `@crawlvet/core` — pure data contracts, check registry (v3, 20 checks), statuses, domains, claim/date helpers. Zero I/O. |
| `packages/checker/` | `@crawlvet/checker` — Checker v3 orchestration, fetcher with SSRF guard, parsers (robots.txt, ads.txt, sitemap, HTML), `/llms.txt` classifier, batch summary. |
| `packages/diff/` | `@crawlvet/diff` — pure before/after comparator (`ReportDiff` v1) with coverage-aware transition classes. |
| `packages/playbooks/` | `@crawlvet/playbooks` — 20 fix playbooks with WordPress, Cloudflare and generic steps, expected signals and rollback hints. |
| `packages/cli/` | `crawlvet` CLI — deterministic argument parser, renderers (pretty, JSON, Markdown, SARIF 2.1.0, GitHub), batch and render commands, action runner. |
| `packages/mcp/` | `crawlvet-mcp` — zero-dependency read-only MCP stdio server exposing five tools with compact JSON responses. |
| `schemas/` | `report.v3.schema.json` and `diff.v1.schema.json` (JSON Schema draft 2020-12). |
| `examples/` | Copy-paste GitHub Actions workflows (PR preview gate, scheduled monitor, release diff, SARIF code scanning). |
| `action.yml` | Composite GitHub Action definition. |
| `site/` | Zero-dependency static site generator (`site/build.mjs`), source assets, CSV study datasets and `site/dist/` output. |
| `llms.txt`, `llms-full.txt`, `SKILL.md` | AI-agent discovery pack; `llms.txt`, `llms-full.txt` and `SKILL.md` are mirrored into `site/dist/` at build time. |

## Verification commands

Run these from the repository root before claiming a change is complete:

```bash
corepack pnpm lint        # Biome check (format + lint + import order)
corepack pnpm typecheck   # TypeScript across every workspace package
corepack pnpm test        # Vitest suite (includes the core purity gate)
corepack pnpm build       # Build CLI and MCP bundles
corepack pnpm site:build  # Regenerate site/dist with node site/build.mjs
```

Node.js 22 or newer is required; the workspace package manager is pinned in `package.json` (`pnpm@12.6.0`). The static site build must stay zero-dependency: run it with plain `node site/build.mjs`, with no extra installs and no network access. Never hand-edit `site/dist/`; edit `site/build.mjs`, `site/assets/`, `site/public/`, `site/data/` or the repo-root discovery files instead.

## Non-negotiable invariants

1. **`@crawlvet/core` is pure.** No `node:*` imports, filesystem, network, DNS, subprocess, environment reads, clock reads (`Date.now()`, argument-less `new Date()`), randomness, or network request calls anywhere under `packages/core/src/` (excluding `*.test.ts`). `packages/core/src/purity.test.ts` enforces this; keep it passing.
2. **SSRF protection is strict by default and pinned at connect time.** Every URL is validated, the host is resolved, all resolved addresses are screened (private, loopback, link-local, metadata, reserved, multicast and non-public ranges are blocked), and the connection is pinned to a validated address to close the DNS-rebinding window. `allowLocal: true` is an explicit opt-in that permits only the exact loopback hosts `localhost`, `127.0.0.1` and `[::1]`; metadata and every other non-public range stay blocked even in local mode.
3. **`allowLocal` is permanently forbidden in `packages/mcp`.** The MCP layer rejects `allowLocal` / `allow_local` arguments with JSON-RPC `-32602`, and `check_url` always calls `checkTarget(url, { profile, allowLocal: false })`. Never add a local-target escape hatch to MCP.
4. **`UNKNOWN` never becomes fake `PASS`.** Bot challenges, WAF blocks (202/403/429/503 with vendor markers), paywalls (HTTP 402 and crawler-payment headers), robots blocks, budget/deadline skips, DNS/TLS/timeout errors and JavaScript-only signals stay `UNKNOWN` with an `unknownReason`. `NOT_APPLICABLE` is not a pass. `COVERAGE_LOST` is never a recovery, and `COVERAGE_GAINED` is never an improvement.
5. **Polite and read-only by default.** Live checks make at most 10 physical GET requests per run (`MAX_REQUESTS_PER_RUN = 10`), send an honest user agent (`CrawlVet-check/1.0`, optional public https contact suffix), execute no JavaScript, use no cookies, and never impersonate a crawler or attempt to bypass a WAF. The 10-bot robots.txt matrix is rule simulation over parsed text.
6. **Zero telemetry.** No analytics, no phone-home, no external CDNs, fonts, scripts or trackers in the CLI, MCP server, or static site. The browser tools run 100% locally with zero network request calls (no fetch, no XHR) and zero external requests.
7. **Zero legacy leaks.** Never introduce the old private brand name, founder personal names, personal emails, machine paths, internal directories, or private vendor/stack names into source, docs, schemas, examples, or generated site output. Keep marketing copy evidence-backed: no hype claims, no revenue promises, no outcome promises. The 200-site study is aggregate-only and names zero third-party domains.
8. **Exit codes are a contract.** `0` clean or below threshold (UNKNOWN and NOT_APPLICABLE never fail); `1` runtime error; `2` invalid CLI usage/flags/missing argument/unknown subcommand; `3` `--fail-on` threshold triggered. `main` must never swallow a usage error into exit 1.
9. **Schemas stay strict.** `schemas/report.v3.schema.json` and `schemas/diff.v1.schema.json` use `additionalProperties: false`; report evidence is sanitized (no page bodies, query values, arbitrary script URLs, or full publisher IDs — last 4 only). Add new checks by appending to the registry and issuing a new check-set version; never reuse or renumber IDs.
10. **Biome is the formatter and linter.** `biome.json` mandates 2-space indent, 100-column line width, LF endings, single quotes, semicolons, trailing commas, arrow parentheses, `organizeImports`, `noExplicitAny: error`, `noNonNullAssertion: error`, `useImportType: error`. `site/dist` is excluded from lint; every hand-edited file under `site/` is not.
11. **Static site parity with live code.** `site/build.mjs` imports the real playbooks from `packages/playbooks/src/index.ts` (Node 24 strips TypeScript types) and renders charts from the exact CSV files in `site/data/`. Keep `/playbooks/` and the 200-site study numbers in sync with code and data — never hand-type chart numbers into templates.
12. **Base URL handling.** `SITE_BASE_URL` (default `https://crawlvet.dev`) drives canonical URLs, Open Graph URLs, sitemap entries, `robots.txt` and internal link prefixes. Support a path prefix (for example a GitHub Pages project path) cleanly and never leave raw placeholder tokens in built HTML.

## Change checklist

- Read the existing implementation before changing behavior; prefer editing existing modules over adding new ones.
- Keep `packages/core` free of runtime dependencies.
- Add or update Vitest tests for behavior changes; run the full verification list above and report the observed output.
- Update the relevant docs (`README.md`, `docs/`, `llms.txt`, `llms-full.txt`, `SKILL.md`) when CLI flags, checks, schemas, profiles, MCP tools or the Action change.
- Rebuild the site (`corepack pnpm site:build`) after touching playbooks, CSVs, assets, public files or the discovery pack, and confirm every route has a unique title, meta description, canonical URL and valid JSON-LD.

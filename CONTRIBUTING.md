# Contributing to CrawlVet

Thanks for helping improve CrawlVet. The project favors small, evidence-backed changes that keep the checker polite, read-only, deterministic and safe to run from CI or an AI agent.

Read [AGENTS.md](AGENTS.md) for the repository layout and non-negotiable invariants before opening a pull request.

## Requirements

- Node.js 22 or newer
- Corepack (the workspace pins pnpm 12.6.0 in `package.json`)

## Local setup and verification

```bash
corepack enable
corepack pnpm install
corepack pnpm lint        # Biome check (format + lint + import order)
corepack pnpm typecheck   # TypeScript across every workspace package
corepack pnpm test        # Vitest suite (includes the core purity gate)
corepack pnpm build       # Build CLI and MCP bundles
corepack pnpm site:build  # Regenerate site/dist with node site/build.mjs
```

All six commands must pass before a pull request is ready for review. Paste the observed output or a short summary of it in the PR description.

- `corepack pnpm format` runs `biome check --write .` when you want automatic formatting.
- The static site build must remain zero-dependency and offline: plain `node site/build.mjs` with no extra installs and no network access.
- Never hand-edit `site/dist/`. Edit `site/build.mjs`, `site/assets/`, `site/public/`, `site/data/` or the repo-root discovery files instead; the build mirrors `llms.txt`, `llms-full.txt` and `SKILL.md` into `site/dist/`.

## Non-negotiable invariants

1. **`@crawlvet/core` is pure.** No `node:*` imports, filesystem, network, DNS, subprocess, environment reads, clock reads, randomness or network request calls under `packages/core/src/` (excluding `*.test.ts`). `packages/core/src/purity.test.ts` enforces this.
2. **SSRF protection stays strict and connect-time pinned.** Validate the URL, resolve the host, screen every resolved address (private, loopback, link-local, metadata, reserved, multicast and non-public ranges blocked), and pin the connection to a validated address. Redirects are re-validated at every hop.
3. **`allowLocal` is permanently forbidden in `packages/mcp`.** The MCP layer rejects `allowLocal` / `allow_local` with JSON-RPC `-32602`; `check_url` always calls `checkTarget(url, { profile, allowLocal: false })`. Never add a local-target escape hatch to MCP.
4. **`UNKNOWN` never becomes fake `PASS`.** Challenges, WAF blocks, paywalls, robots blocks, budget/deadline skips, DNS/TLS/timeout errors and JavaScript-only signals stay `UNKNOWN` with an `unknownReason`. `NOT_APPLICABLE` is not a pass; `COVERAGE_LOST` is never a recovery; `COVERAGE_GAINED` is never an improvement.
5. **Polite and read-only by default.** Live checks make at most 10 physical GET requests per run, send the honest `CrawlVet-check/1.0` user agent, execute no JavaScript, use no cookies, and never impersonate a crawler or attempt to bypass a WAF.
6. **Zero telemetry.** No analytics, phone-home calls, external CDNs, fonts, scripts or trackers in the CLI, MCP server or static site. Browser tools must run 100% locally with zero network request calls and zero external requests.
7. **No legacy leaks or hype copy.** Do not add private brand names, personal names, personal emails, machine paths, internal directories or private vendor/stack names to source, docs, schemas, examples or generated site output. Keep copy evidence-backed: no ranking, traffic or revenue promises and no outcome claims. The 200-site study is aggregate-only and names zero third-party domains.
8. **Exit codes are a contract.** `0` clean or below threshold (`UNKNOWN` and `NOT_APPLICABLE` never fail), `1` runtime error, `2` invalid CLI usage, `3` `--fail-on` threshold triggered. Never swallow a usage error into exit `1`.
9. **Schemas stay strict.** `schemas/report.v3.schema.json` and `schemas/diff.v1.schema.json` use `additionalProperties: false`; evidence stays sanitized (no page bodies, query values, arbitrary script URLs or full publisher IDs — last 4 characters only). Add checks by appending to the registry and issuing a new check-set version; never reuse or renumber IDs.
10. **Biome is the formatter and linter.** The configuration enforces 2-space indentation, 100-column width, LF endings, single quotes, semicolons, trailing commas, arrow parentheses, organized imports, `noExplicitAny: error`, `noNonNullAssertion: error` and `useImportType: error`.
11. **Static site parity with live code.** The site generator imports the real playbooks from `packages/playbooks/src/index.ts` and renders charts from the exact CSV files in `site/data/`. Never hand-type chart numbers into templates; keep `/playbooks/` and study figures in sync with code and data.
12. **Base URL handling.** `SITE_BASE_URL` (default `https://crawlvet.dev`) drives canonical URLs, Open Graph URLs, sitemap entries, `robots.txt` and internal link prefixes. Support a path prefix cleanly and never leave raw placeholder tokens in built HTML.

## Pull request rules

- Keep each PR focused on one behavior change or documentation area; avoid unrelated formatting churn.
- Add or update Vitest tests for every behavior change. Reproduce a bug with a failing test before fixing it when practical.
- Update the relevant docs (`README.md`, `docs/`, `llms.txt`, `llms-full.txt`, `SKILL.md`) when CLI flags, checks, schemas, profiles, MCP tools or Action inputs/outputs change.
- Do not commit generated `dist/`, `site/dist/`, `node_modules/`, coverage output, logs or environment files. See `.gitignore`.
- Never weaken the SSRF guard, the loopback-only opt-in boundary, the MCP `allowLocal` prohibition, the `UNKNOWN` honesty rules, or the zero-telemetry promise in order to make a test pass.
- Describe verification honestly: list the exact commands you ran and their observed results. If something could not be verified, say so explicitly.
- New checks, new MCP tools or new Action inputs must include schema updates, docs, tests and consistent naming.

## Commit and review style

- Use short, imperative commit subjects (for example `checker: treat CloudFront 202 as a challenge`).
- Explain the problem, the change and the observed verification in the PR description.
- Reviewers focus on correctness, evidence quality, security invariants, deterministic output and documentation accuracy.

## Community

All participation is covered by [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md). For security issues, follow [SECURITY.md](SECURITY.md) and use GitHub private vulnerability reporting — do not open a public issue with exploit details.

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).

# Contributing to CrawlVet

Thanks for contributing. Changes should stay small, deterministic, evidence-backed, and aligned with [README.md#deliberate-non-goals](README.md#deliberate-non-goals).

## Choose a task

1. Browse [good first issues](https://github.com/shivammodiin/crawlvet/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22) for small changes or [help wanted](https://github.com/shivammodiin/crawlvet/issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22) for work across several files. A [tracker](https://github.com/shivammodiin/crawlvet/issues?q=is%3Aissue+is%3Aopen+label%3Atracking) groups several tasks. Choose one sub-issue, framework or check.
2. Check the comments and [open PRs](https://github.com/shivammodiin/crawlvet/pulls) for overlapping work. Leave a short note with what you plan to change and how you will test it. For a new idea, [open an issue](https://github.com/shivammodiin/crawlvet/issues/new/choose) with a small, synthetic example.
3. Fork the repo, create a branch from current `main` and keep the diff focused. Open a draft if you need feedback on the approach. Use `Closes #123` for a task you finish and `Refs #123` for partial progress on a tracker.

See [AGENTS.md](AGENTS.md) for invariants, [ARCHITECTURE.md](ARCHITECTURE.md) for package boundaries and [the roadmap](docs/roadmap.md) for examples of accepted contributions.

## Requirements

- Use Node.js 24 to match CI. The package minimum is `22.14.0`.
- Corepack (workspace pins `pnpm@12.6.0` in `package.json`)

## Local setup and verification

```bash
corepack enable
corepack pnpm install --frozen-lockfile
corepack pnpm lint         # Biome check (format, lint, import order)
corepack pnpm typecheck    # TypeScript across all workspace packages
corepack pnpm test         # Vitest suite (includes @crawlvet/core purity test)
corepack pnpm build        # Build CLI (bin.js, sdk.js) and MCP (bin.js, index.js) bundles
corepack pnpm build:action # Rebuild committed self-contained node24 Action bundle
corepack pnpm site:build   # Rebuild site/dist with node site/build.mjs
node --test packages/cli/action/run.test.mjs
git diff --check
```

All **six** checks (`lint`, `typecheck`, `test`, `build`, `build:action`, `site:build`) must pass before a pull request is ready for review. Paste the observed command results into the PR description.

- Run `corepack pnpm format` to apply Biome formatting automatically.
- Keep `site/build.mjs` zero-dependency and offline (no extra installs, no network calls).
- Do not hand-edit `site/dist/`; edit `site/build.mjs`, `site/src/`, `site/assets/`, `site/public/`, `site/data/`, or the root discovery files instead.

## Test one change first

Run `corepack pnpm exec vitest run <test-file>` from the root while iterating. Then run the full checks above.

| Change | Test file | What to show reviewers |
| --- | --- | --- |
| Offline CI preset | `packages/checker/src/check-directory.test.ts` | Directory, base URL, zero requests and failure behavior |
| Playbook | `packages/playbooks/src/playbooks.test.ts` | Expected signal, rollback and affected renderer output |
| MCP tool | `packages/mcp/src/server.test.ts` | In-process request and response assertions without credentials |
| Comparison demo | `site/src/demo-fixtures.test.ts` | Schema validation, status transitions and the demo link |

For a comparison demo, use `example.test` and register the pair in `site/src/demo-fixtures.ts`. Keep `rulesVersion: '3'` and `checkSetVersion: 'v3'` distinct. Match every claim to checker behavior, including any `UNKNOWN` reason. Update the Markdown twin in `site/build.mjs` and the discovery docs. Test the deep link, reset and script-free HTML download on a narrow and wide screen.

For keyboard changes, include the keys you pressed and where focus ended up. Keep logs short and redact private paths, URLs, tokens and account details. If GitHub shows a workflow awaiting approval on a fork PR, a maintainer can review the diff and start CI.

## Non-negotiable invariants

1. **`@crawlvet/core` stays pure.** No `node:*` imports, filesystem, network, DNS, subprocess, environment reads, clock reads, or randomness in `packages/core/src/` (excluding `*.test.ts`). `packages/core/src/purity.test.ts` enforces this.
2. **SSRF protection stays strict and connect-time pinned.** Validate URLs, screen every resolved IP (blocking private, loopback, link-local, metadata, reserved, multicast, and non-public ranges), and pin the connection to a validated address (including Node 24 `autoSelectFamily` lookup handling). Re-validate redirects at every hop.
3. **`allowLocal` stays permanently forbidden in `packages/mcp`.** Reject `allowLocal` / `allow_local` with JSON-RPC `-32602` and always pass `allowLocal: false` on `check_url` and `diff_urls`.
4. **`UNKNOWN` never becomes `PASS`.** WAF challenges, paywalls, `robots.txt` blocks, budget skips, transport errors, and JavaScript-only signals stay `UNKNOWN` with an `unknownReason`. `COVERAGE_LOST` is never a recovery.
5. **Polite and read-only.** At most `10` physical GET requests per live run (`MAX_REQUESTS_PER_RUN = 10`), honest `CrawlVet-check/1.0` user agent, no cookies, no JavaScript, and no WAF-bypass behavior.
6. **Zero telemetry and zero external runtime assets.** No analytics, phone-home requests, remote fonts, scripts, or CDNs in the CLI, MCP server, portable HTML reports, or static site.
7. **Exit codes are a contract.** `0` clean / below threshold, `1` runtime error, `2` invalid CLI usage or config, `3` policy threshold triggered.
8. **Strict schemas.** `schemas/report.v3.schema.json`, `schemas/diff.v1.schema.json`, and `schemas/config.v1.schema.json` use `additionalProperties: false`. Append new checks under a new check-set version; never reuse or renumber IDs `1..20`.
9. **No legacy leaks or invented claims.** Do not add personal paths, personal emails, legacy names, third-party domains inside the aggregate study, or fabricated SEO scores/traffic/revenue claims.
10. **Biome style.** 2-space indent, 100-column width, LF, single quotes, semicolons, trailing commas, organized imports, `noExplicitAny: error`, `noNonNullAssertion: error`, `useImportType: error`.

## Pull request rules

- Do **not** add Playwright, Puppeteer, Chromium, headless rendering, cookies, or WAF-bypass headers.
- Do **not** add telemetry, analytics, databases, accounts, or hosted API calls.
- Do **not** weaken SSRF guards, loopback-only opt-in, MCP's `allowLocal` prohibition, or config security rejections.
- Add or update Vitest tests for every behavior change (use loopback fixtures or mocks only — never hit live third-party websites in tests).
- Keep docs (`README.md`, `ARCHITECTURE.md`, `docs/`, `llms.txt`, `llms-full.txt`, `SKILL.md`) synced when CLI flags, checks, schemas, SDK exports, MCP tools, or Action inputs/outputs change.
- Do not commit `packages/*/dist/`, `site/dist/`, `node_modules/`, logs, or environment files. **Intentional exception:** `packages/cli/action/dist/run.mjs` is intentionally committed so `shivammodiin/crawlvet@v1` executes directly on GitHub Actions `node24` without an install step — regenerate it with `corepack pnpm build:action` whenever CLI or Action sources change.

## Community and security

Participation is governed by [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md). Report vulnerabilities privately following [SECURITY.md](SECURITY.md). By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).

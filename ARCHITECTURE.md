# CrawlVet Architecture

CrawlVet is a strict pnpm TypeScript monorepo built around a pure zero-I/O core, a polite SSRF-pinned static-HTTP checker, a coverage-aware diff engine, 20 rollback-ready fix playbooks, a bundled CLI + typed SDK + `node24` GitHub Action, a 6-tool read-only stdio MCP server, and a zero-dependency offline static website.

## Package dependency graph

```mermaid
flowchart TD
  CORE["@crawlvet/core\n(pure contracts, policy, HTML renderer — 0 I/O)"]
  DIFF["@crawlvet/diff\n(pure ReportDiff v1 engine — 0 I/O)"]
  PB["@crawlvet/playbooks\n(20 fix playbooks — 0 I/O)"]
  CHK["@crawlvet/checker\n(SSRF guard, fetcher, parsers, local-files audit)"]
  CLI["packages/cli — crawlvet@1.0.0\n(CLI bin.js, SDK sdk.js + sdk.d.ts, Action run.mjs)"]
  MCP["packages/mcp — crawlvet-mcp@1.0.0\n(zero-dep stdio JSON-RPC 2.0, 6 read-only tools)"]
  SITE["site/\n(build.mjs + esbuild offline browser apps)"]

  CORE --> DIFF
  CORE --> PB
  CORE --> CHK
  CORE --> CLI
  CORE --> MCP
  CORE --> SITE
  DIFF --> CLI
  DIFF --> MCP
  DIFF --> SITE
  PB --> CLI
  PB --> MCP
  PB --> SITE
  CHK --> CLI
  CHK --> MCP
  CHK --> SITE
```

Only `@crawlvet/checker` performs outbound network I/O (or reads local static build directories for `check ./dist`). `@crawlvet/core`, `@crawlvet/diff`, and `@crawlvet/playbooks` are 100% pure and safe to bundle directly into browser apps (`site/src/*.ts`).

## `@crawlvet/core`: active vs pure data-contract split

All source files under `packages/core/src/` (excluding `*.test.ts`) obey the pure-core invariant enforced automatically by [`packages/core/src/purity.test.ts`](packages/core/src/purity.test.ts): zero `node:*` imports, zero filesystem/network/DNS/subprocess/env access, zero `Date.now()` / argument-less `new Date()`, zero `Math.random()`, zero `performance.now()`, and zero `fetch()`.

| Category | Modules in `packages/core/src/` | Consumers |
| --- | --- | --- |
| **Active runtime contracts & renderers** | `check-registry.ts`, `policy.ts`, `html-report.ts`, `report-view-model.ts`, `html-escape.ts` | `@crawlvet/checker`, `@crawlvet/diff`, `crawlvet` CLI/SDK/Action, `crawlvet-mcp`, `site/` (`/compare/`, `/config-builder/`) |
| **Pure analytical & data-contract primitives** | `claim.ts`, `compare-windows.ts`, `data-state.ts`, `dates.ts`, `finality.ts`, `flag-change.ts`, `index-series.ts`, `source-record.ts`, `url-join.ts`, `usual-range.ts` | Re-exported by `@crawlvet/core` for deterministic data-state classification, calendar/window comparison, and URL joining without runtime I/O |

## 4-stage connect-time SSRF pipeline

Every live HTTP request in `@crawlvet/checker` flows through a four-stage SSRF guard (`packages/checker/src/ssrf/`) designed to close DNS-rebinding windows and prevent internal network access:

```mermaid
flowchart LR
  S1["1. URL & Host Validation\n(ssrf/hostname.ts)"] --> S2["2. DNS Resolution\n(ssrf/guard.ts nodeResolver)"]
  S2 --> S3["3. All-IP Screening\n(ssrf/blocklist.ts)"]
  S3 --> S4["4. Connect-Time IP Pinning\n(undici lookup hook + Node 24 autoSelectFamily)"]
  S4 -->|"Redirect hop (max 5)"| S1
```

1. **URL & hostname validation (`packages/checker/src/ssrf/hostname.ts`):** accepts `http:` and `https:` only; strips/rejects embedded credentials, invalid ports, non-public literals, and local hostnames unless `allowLocal: true` is passed explicitly on the CLI for `localhost`, `127.0.0.1`, or `[::1]`.
2. **DNS resolution (`packages/checker/src/ssrf/guard.ts`):** resolves all `A` and `AAAA` records (`dns.lookup(..., { all: true, verbatim: true })`). DNS errors fail closed (never bypassed).
3. **All-address screening (`packages/checker/src/ssrf/blocklist.ts`):** rejects the target if **any** resolved IP lies in private RFC1918, loopback, link-local, CGNAT, cloud metadata (`169.254.169.254`), multicast, or reserved ranges. In `allowLocal: true` mode, **every** resolved IP must be loopback — metadata and private ranges remain blocked.
4. **Connect-time IP pinning (`packages/checker/src/ssrf/guard.ts` + `fetcher.ts`):** supplies a custom pinned `lookup` hook to `undici` (`buildConnector`) supporting Node 24 `autoSelectFamily` `{ all: true }` lookups so the TCP socket connects strictly to the screened address. Redirects (hard cap `5`) re-enter Stage 1 on every hop.

Additional hardcoded runtime bounds (`packages/checker/src/config.ts` & `fetcher.ts`):

- `MAX_REQUESTS_PER_RUN = 10` (redirect hops count toward the cap).
- Read-only `GET` only, honest `CrawlVet-check/1.0` User-Agent, zero cookies, zero JavaScript execution, zero WAF-bypass spoofing.
- `10 s` per-request timeout, `30 s` per-run deadline, `1 s` per-host pacing (`25 ms` loopback), decompression-bomb output limits (`2 MiB` HTML, `1 MiB` sitemaps, `512 KiB` `robots.txt`/`ads.txt`/`/llms.txt`).
- `crawlvet-mcp` permanently rejects `allowLocal` / `allow_local` with JSON-RPC `-32602` on both `check_url` and `diff_urls`.
- `crawlvet check ./dist --base-url <url>` runs completely offline (`observationMode: 'local-files'`, `requestsUsed: 0`), marking network-only checks `NOT_APPLICABLE`.

## 5×5 diff transition matrix (`@crawlvet/diff`)

[`packages/diff/src/diff.ts`](packages/diff/src/diff.ts) compares `before` (`from`) and `after` (`to`) statuses across all 20 checks using a strict truth table where lost coverage is never disguised as recovery and restored coverage is never disguised as improvement:

| `before` \ `after` | `PASS` | `WARN` | `FAIL` | `UNKNOWN` | `NOT_APPLICABLE` |
| --- | --- | --- | --- | --- | --- |
| **`PASS`** | `UNCHANGED` | `REGRESSION` | `REGRESSION` | `COVERAGE_LOST` | `COVERAGE_LOST` |
| **`WARN`** | `IMPROVEMENT` | `UNCHANGED` | `REGRESSION` | `COVERAGE_LOST` | `COVERAGE_LOST` |
| **`FAIL`** | `IMPROVEMENT` | `IMPROVEMENT` | `UNCHANGED` | `COVERAGE_LOST`* | `COVERAGE_LOST`* |
| **`UNKNOWN`** | `COVERAGE_GAINED` | `COVERAGE_GAINED` | `COVERAGE_GAINED` | `UNCHANGED` | `NOT_COMPARABLE` |
| **`NOT_APPLICABLE`** | `COVERAGE_GAINED` | `COVERAGE_GAINED` | `COVERAGE_GAINED` | `NOT_COMPARABLE` | `UNCHANGED` |

\* When `from === 'FAIL'` and `to === 'UNKNOWN'` or `'NOT_APPLICABLE'`, `@crawlvet/diff` sets `priorFailureUnresolved: true` so reports and CI summaries surface that the prior failure was hidden, not fixed.

Page-level diffs (`status`, `noindex`, `canonical`, `ad-script`, `analytics-presence`, `challenge`) and 10-bot `robots.txt` allow/block flips follow the same coverage-aware rules. Schema, check-set, observation-mode, or domain mismatches (without `--allow-target-mapping`) return `comparable: false` with an explicit reason code.

## Build and bundle architecture

| Artifact | Builder script | Runtime & properties |
| --- | --- | --- |
| `packages/cli/dist/bin.js` & `sdk.js` (+ `sdk.d.ts`) | `packages/cli/build.mjs` (`corepack pnpm build`) | ESM Node `>=22.14.0`; self-contained `sdk.d.ts` with zero internal `@crawlvet/*` refs |
| `packages/cli/action/dist/run.mjs` | `packages/cli/action/build.mjs` (`corepack pnpm build:action`) | Minified, **intentionally committed** self-contained `node24` GitHub Action bundle (zero `node_modules`, zero install step) |
| `packages/mcp/dist/bin.js` & `index.js` | `packages/mcp/build.mjs` (`corepack pnpm build`) | Zero-dependency stdio JSON-RPC 2.0 MCP server (`6` tools, `<6,400` char responses) |
| `site/dist/**` (7 HTML routes + 7 `.md` twins + 3 browser JS bundles) | `site/build.mjs` (`corepack pnpm site:build`) | Zero external CDNs/fonts/analytics; esbuild bundles `compare-entry.ts`, `robots-tool-entry.ts` (consuming `analyzeRobotsTxt` directly), and `config-builder-entry.ts` (consuming `validateConfig` directly) |

Portable HTML reports generated by `packages/core/src/html-report.ts` enforce `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none';` with `0` `<script>` tags and `0` external asset requests.

## How to add a new check & playbook (10-minute guide)

> **Contract note:** Never renumber or reuse canonical check IDs `1..20`. Appending check `#21+` requires bumping `CHECK_SET_VERSION` (and matching schema version) so historical `v3` diffs never misalign (`CHECK_SET_MISMATCH`).

1. **Register the check in `@crawlvet/core`:**
   - Append the new `CheckDefinition` (`id`, permanent `key`, `domain`, `title`) in `packages/core/src/check-registry.ts`.
   - Keep `packages/core/src/purity.test.ts` green (no I/O or clock reads).
2. **Implement evidence collection and verdict logic in `@crawlvet/checker`:**
   - Add pure parser logic under `packages/checker/src/parsers/` if new bytes are parsed.
   - Emit the `CheckResult` (`PASS | WARN | FAIL | UNKNOWN | NOT_APPLICABLE`, sanitized `evidence[]`, and `unknownReason` whenever `UNKNOWN`) in `packages/checker/src/checks.ts` or `packages/checker/src/publisher-checks.ts`, and wire local-files behavior (`NOT_APPLICABLE` if network-only) for `check ./dist`.
   - Add offline loopback/mock unit tests in `packages/checker/src/checks.test.ts`.
3. **Add the rollback-ready fix playbook in `@crawlvet/playbooks`:**
   - Add the matching `FixPlaybook` entry (with `why`, `generic`/`wordpress`/`cloudflare` steps, `expectedSignal`, `verificationDays`, and `rollback`) in `packages/playbooks/src/playbooks.ts`.
   - `packages/playbooks/src/playbooks.test.ts` verifies 1:1 coverage with `CHECK_IDS`.
4. **Sync schemas, SARIF, and documentation:**
   - Update `schemas/report.v3.schema.json` (or new version schema) while keeping `additionalProperties: false`.
   - Verify SARIF rule generation (`CV0XX` and `helpUri`) in `packages/cli/src/renderers/sarif.ts` and `sarif.test.ts`.
   - Document the check and anchor (`#<key>`) in `docs/checks.md`, `README.md`, and `llms-full.txt`.
5. **Run all six verification commands:**
   ```bash
   corepack pnpm lint
   corepack pnpm typecheck
   corepack pnpm test
   corepack pnpm build
   corepack pnpm build:action
   corepack pnpm site:build
   ```

See [CONTRIBUTING.md](CONTRIBUTING.md) and [docs/roadmap.md](docs/roadmap.md) for contributor guidelines and curated starter tracks.

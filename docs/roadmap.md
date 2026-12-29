# CrawlVet Roadmap & Good First Issues

Check [open starter tasks](https://github.com/shivammodiin/crawlvet/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22) and [help wanted](https://github.com/shivammodiin/crawlvet/issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22) for current availability. See [CONTRIBUTING.md](../CONTRIBUTING.md) for setup, focused tests and review expectations.

| Interested in | Example task |
| --- | --- |
| MCP tests | [Exercise every playbook and its size limit](https://github.com/shivammodiin/crawlvet/issues/14) |
| Report contracts | [Validate the diff JSON for each demo](https://github.com/shivammodiin/crawlvet/issues/15) |
| Static builds | [Add an Eleventy workflow and matching preset](https://github.com/shivammodiin/crawlvet/issues/12) |
| Fix instructions | [Explain an Nginx redirect for check 2](https://github.com/shivammodiin/crawlvet/issues/13) |

## Packages and directories

[CLI and SDK on npm](https://www.npmjs.com/package/crawlvet) · [MCP server on npm](https://www.npmjs.com/package/crawlvet-mcp) · [Official MCP Registry](https://registry.modelcontextprotocol.io/v0.1/servers/io.github.shivammodiin%2Fcrawlvet/versions/latest) · [Glama](https://glama.ai/mcp/servers/shivammodiin/crawlvet) · [MCP Servers](https://mcpservers.org/servers/shivammodiin/crawlvet) · [GitHub Marketplace](https://github.com/marketplace/actions/crawlvet) · [LibHunt](https://www.libhunt.com/r/crawlvet)

## Community tracks

### 1. Framework static-build presets & CI recipes

Choose one framework in [tracker #1](https://github.com/shivammodiin/crawlvet/issues/1).

- **Scope:** Add copy-paste workflow examples and presets for Eleventy, Hugo, Docusaurus, VitePress, and SvelteKit static outputs using `crawlvet check ./dist --base-url <url>` (`observationMode: 'local-files'`, `requestsUsed: 0`).
- **Key paths:** `examples/`, `site/src/config-builder-entry.ts`, `docs/github-actions.md`.

### 2. Additional hosting & proxy steps in fix playbooks

Choose one server and check in [tracker #2](https://github.com/shivammodiin/crawlvet/issues/2).

- **Scope:** Expand optional stack-specific guidance (Nginx, Caddy, Apache `.htaccess`, Vercel `vercel.json`, Netlify `_headers` / `_redirects`) alongside existing Generic, WordPress, and Cloudflare steps without breaking existing playbook contracts.
- **Key paths:** `packages/playbooks/src/playbooks.ts`, `packages/playbooks/src/playbooks.test.ts`, `site/build.mjs`.

### 3. Completed in [#5](https://github.com/shivammodiin/crawlvet/pull/5) — ads.txt parity

The 15 offline cases in [ads-browser-parity.test.ts](../packages/cli/src/ads-browser-parity.test.ts) compare CLI and browser results for directives, encoding, duplicates and input limits. Add new cases there when a reproducible discrepancy appears.

### 4. Offline comparison scenarios

The [migration demo](https://shivammodiin.github.io/crawlvet/compare/#example=migration-trap) came from [#6](https://github.com/shivammodiin/crawlvet/pull/6) and [#11](https://github.com/shivammodiin/crawlvet/pull/11). It separates redirect, robots and canonical warnings from lost analytics coverage. [Propose a different incident](https://github.com/shivammodiin/crawlvet/issues/new?template=comparison-scenario.yml) with a synthetic before/after example.

### 5. Additional non-GitHub CI provider templates
- **Scope:** Alongside shipped `examples/gitlab-ci.yml`, `examples/vercel-netlify-preview-diff.yml`, `examples/lint-staged.json`, and `examples/preview-test.spec.ts`, add minimal-permission templates for Buildkite, CircleCI, Azure Pipelines, and Woodpecker CI invoking `npx crawlvet@1.0.0 diff` with exit-code-3 gating and portable HTML artifact publishing.
- **Key paths:** `examples/`, `docs/github-actions.md`, `docs/compare-deployments.md`.

### 6. Accessible reports and browser tools

[#9](https://github.com/shivammodiin/crawlvet/pull/9) checks SARIF text and Markdown instructions for all 20 playbooks. [#10](https://github.com/shivammodiin/crawlvet/pull/10) keeps keyboard focus in the robots matrix until the user chooses Jump to line. For another accessibility issue, include a reproducible key sequence, viewport and expected focus or announcement.

### 7. Reproducible follow-up empirical measurement tooling
- **Scope:** Add pure offline CSV summary helpers and cohort documentation templates for future dated aggregate snapshots (strictly aggregate-only, zero third-party domain naming, reproducible `CITATION.cff` updates).
- **Key paths:** `docs/methodology.md`, `site/data/`.

---

## Won't Build / Out of Scope

These boundaries are permanent (aligned with [README.md#deliberate-non-goals](../README.md#deliberate-non-goals)):

- **No JavaScript execution or headless browsers** (Playwright, Puppeteer, Chromium, Core Web Vitals `LCP`/`CLS`/`INP` — use Lighthouse or Playwright for that layer).
- **No hosted SaaS, database, user accounts, or paid tiers** (`crawlvet` remains MIT-licensed, local-first, and zero-account).
- **No WAF/CAPTCHA bypasses, cookies, auth sessions, or crawler spoofing headers** (WAF challenges remain honest `UNKNOWN` with `unknownReason: 'waf'`).
- **No telemetry, analytics beacons, or external CDN/font dependencies** in the CLI, MCP server, portable HTML reports, or static site.
- **No mutations to target websites, DNS, CDN, CMS, `robots.txt`, or `ads.txt`**.
- **No `allowLocal` or private-network access in `crawlvet-mcp`** (permanently rejected with JSON-RPC `-32602`).
- **No fabricated SEO scores, ranking promises, traffic forecasts, or revenue claims**.

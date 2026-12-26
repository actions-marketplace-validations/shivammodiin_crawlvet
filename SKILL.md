---
name: crawlvet
description: Use CrawlVet to audit public or loopback websites for technical SEO, robots.txt AI-bot rules, /llms.txt, ads.txt, metadata, HTTPS/HSTS and performance hygiene, and to compare before/after reports around deploys. Trigger when a task asks whether a site is crawlable, indexable, ad-stack ready, AI-crawler friendly, or regressed after a change.
---

# CrawlVet — agent workflow skill

CrawlVet is a polite, read-only, SSRF-safe site checker. It runs 20 deterministic checks (v3), evaluates a 10-bot robots.txt matrix, classifies `/llms.txt`, lints `ads.txt`, compares saved reports, and returns fix playbooks with rollback hints. Every run makes at most 10 GET requests, executes no JavaScript, and never impersonates a crawler.

## Choose the right interface

- Use the **CLI (`crawlvet`)** when you have shell access, need files or CI artifacts, or want SARIF, Markdown, GitHub annotations, batch summaries, or before/after diffs.
- Use the **MCP server (`crawlvet-mcp`)** for public URL checks, report diffs, offline robots.txt or ads.txt text analysis, and playbook lookup from an agent runtime that speaks MCP. MCP responses are compact JSON capped below 2,000 tokens.
- Use the **offline browser tools** (`/robots-txt-checker/`, `/ads-txt-checker/`, `/playbooks/`) when you only have pasted text or want a human-readable reference with no network activity.

## Common commands

```bash
npx crawlvet check https://example.com --fail-on fail --format json --out report.json
npx crawlvet check https://example.com --profile publisher --explain --format markdown
npx crawlvet check http://127.0.0.1:4321 --allow-local --profile auto
npx crawlvet robots ./public/robots.txt --paths /,/blog,/docs --format markdown
npx crawlvet ads ./public/ads.txt --format json
npx crawlvet playbook 3 --format markdown
npx crawlvet diff before.json after.json --fail-on regression --label release-42
npx crawlvet render report.json --format sarif --out crawlvet.sarif
npx crawlvet batch --reports ./reports --format csv --out summary.csv
```

## Safe target rules

1. Public http(s) URLs and domains work with the default strict SSRF guard. Private, link-local, metadata and reserved addresses stay blocked.
2. Loopback targets (`localhost`, `127.0.0.1`, `[::1]`) require the explicit CLI flag `--allow-local`. The flag permits loopback only; every other non-public range stays blocked.
3. `--allow-local` never exists in `crawlvet-mcp`: `allowLocal` and `allow_local` arguments are rejected and `check_url` always runs with `allowLocal: false`. Do not ask the MCP server to check localhost.
4. Never try to bypass a WAF, CAPTCHA or bot challenge, spoof a bot user agent, or increase request volume. If a check returns UNKNOWN because of a WAF or paywall, report the limitation.

## Interpret statuses honestly

- `PASS`, `WARN`, `FAIL` are observed verdicts. Thresholds: `check --fail-on fail` exits 3 on FAIL; `--fail-on warn` exits 3 on WARN or FAIL. Exit 0 means clean or below threshold, 1 is a runtime error, 2 is a usage error, 3 is a triggered threshold.
- `UNKNOWN` means the evidence could not be observed (WAF, paywall, robots block, network/DNS/TLS error, timeout, request budget, JavaScript-only signal, parse issue or not observed). Read `unknownReason` and report it as unobserved — **never describe UNKNOWN as a pass or as a failure**.
- `NOT_APPLICABLE` means a check does not apply to this site under the effective profile (for example ads.txt checks on a site with no ad signals). It is neither pass nor fail.
- Check 10 (ad script) and Check 11 (analytics tag) return `UNKNOWN` with `unknownReason: js` when raw HTML has no marker, because scripts can be injected at runtime. Static HTML cannot prove absence.
- Check 12 (structured-data types) is informational only. Check 17 treats optional `lastmod` as informational; missing lastmod is not a defect. Check 18 uses server TTFB measured after DNS, TCP and TLS (WARN above 800 ms, FAIL above 1800 ms); HTML bytes are advisory.
- Check 3 is driven by search and ad bots (Googlebot, AdsBot-Google, Mediapartners-Google). AI-search bot status is a context note and AI-training bot status is informational — blocking training bots is a policy choice, not a technical failure.
- `coverage` (`complete`, `partial`, `blocked`, `unreachable`) and `requestsUsed` / `maxRequests` tell you how much was actually observed. A `partial` report with UNKNOWN checks must be presented as partial evidence.

## Run before/after diffs around deploys or config changes

1. Capture a baseline: `crawlvet check https://example.com --format json --out before.json`.
2. Apply the deploy, robots.txt, ads.txt, header or template change.
3. Re-check with the same profile and target: `crawlvet check https://example.com --profile auto --format json --out after.json`.
4. Compare: `crawlvet diff before.json after.json --fail-on regression --label <change>`.
5. Report every transition using its exact class: `REGRESSION` (severity rose), `IMPROVEMENT` (severity dropped), `COVERAGE_LOST` (previously observed is now unknown or not applicable — **not a recovery**), `COVERAGE_GAINED` (coverage increased — **not an improvement**), `UNCHANGED`, or `NOT_COMPARABLE`. `--fail-on regression` exits 3 for `REGRESSION` and `COVERAGE_LOST` across checks, pages and bot changes; `--fail-on any-change` exits 3 on any change or non-comparable reports.

## Look up rollback playbooks

For every WARN or FAIL, look up the matching fix playbook before editing:

```bash
crawlvet playbook <check-id-or-key> --format markdown
```

In MCP call `get_fix_playbook` with `checkId` 1–20. Each playbook gives the reason the check matters, WordPress / Cloudflare / generic steps, the expected re-check signal, a T+3, T+7 or T+14 verification window, and a rollback step. State the expected signal and re-check window when recommending a fix, and keep the rollback step available.

## Never claim

- Never claim a WAF, CAPTCHA or bot challenge was bypassed, or that a blocked site "passes" when the check returned UNKNOWN.
- Never treat `UNKNOWN`, `NOT_APPLICABLE`, `COVERAGE_LOST` or `COVERAGE_GAINED` as a pass, failure or improvement.
- Never claim revenue impact, ad fill, ranking, traffic or operator intent. CrawlVet reports observable HTTP and HTML evidence only.
- Never say a blocked `ads.txt` or `robots.txt` response is invalid content; an UNKNOWN fetch is an unobserved check.
- Never present a report from a different domain, schema version or check set as comparable; `diff` marks those `NOT_COMPARABLE` for a reason.
- Never claim live verification you did not run. Quote the exact command, exit code and observed status counts.

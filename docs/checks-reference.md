# Checks Reference (Checker v3)

The check set is **version `v3`**: 20 stable check IDs `1..20`, each with a permanent key, domain and title. Report contract: `schemaVersion: "3"`, `checkSetVersion: "v3"`, `checkerVersion: "3.0.0"`, `rulesVersion: "3"`, `maxRequests: 10`, `summary.total: 20`. Machine contract: [schemas/report.v3.schema.json](../schemas/report.v3.schema.json).

Related: [README](../README.md) · [Use cases](use-cases.md) · [CI & SARIF](ci-and-sarif.md) · [MCP & agents](mcp-and-agents.md)

## Statuses and domains

| Status | Meaning |
| --- | --- |
| `PASS` | The condition was observed and holds. |
| `WARN` | Observed condition needs review; may be intentional. |
| `FAIL` | Observed condition contradicts a required rule. |
| `UNKNOWN` | The condition could not be assessed. Carries an `unknownReason`; **never** promoted to `PASS` or `FAIL`. |
| `NOT_APPLICABLE` | The check does not apply (for example ads checks on a site with no monetization signals, or host probes on loopback). Neither pass nor fail. |

`UNKNOWN` reasons: `waf`, `paywall`, `robots`, `network`, `dns`, `tls`, `timeout`, `budget`, `js`, `ssrf`, `parse`, `not_observed`.

Coverage states: `complete` (no `UNKNOWN` results), `partial` (some `UNKNOWN`), `blocked` (homepage challenged or paywalled), `unreachable` (no usable page response).

| Code | Domain | Label |
| --- | --- | --- |
| `A` | Monetization & Ad Stack | `ads-txt-reachable`, `ads-txt-publisher`, `ad-script`, `analytics-tag`, `ads-txt-hygiene`, `consent-ad-signals` |
| `B` | Crawl & Indexing | `host-canonicalization`, `robots-access`, `sitemap-reachable`, `sample-status`, `sample-indexability`, `canonical-host`, `redirect-chain`, `canonical-integrity`, `sitemap-health` |
| `C` | Security & Transport | `homepage-https`, `https-hsts` |
| `D` | Performance & Metadata | `structured-data-types`, `latency-payload`, `structured-open-graph` |

## Profiles

Profiles (`auto|saas|publisher|docs|ci`) change monetization gating and effective profile, never the 20 check IDs, keys or titles.

| Profile | Behavior |
| --- | --- |
| `auto` (default) | Resolved after raw HTML is read: `publisher` if any usable page shows an AdSense script or recognized ad network, otherwise `saas`. |
| `saas` | Explicit effective profile `saas`; ads checks activate only if raw HTML shows ad signals. |
| `publisher` | Explicit effective profile `publisher`; checks 8, 9 and 16 are active even when no ad script is visible in raw HTML. |
| `docs` | Explicit effective profile `docs`; useful for documentation and content sites. Ads checks still activate only when raw HTML shows ad signals. |
| `ci` | Explicit effective profile `ci`; useful for CI baselines. Ads checks still activate only when raw HTML shows ad signals. |

`profile` is the requested value; `effectiveProfile` is one of `saas`, `publisher`, `docs`, `ci`. Monetization is active when `effectiveProfile === 'publisher'` **or** any sampled page has an AdSense script or recognized ad network in raw HTML. `--allow-local` only changes behavior when the target host is loopback (`localhost`, `127.0.0.1`, `[::1]`).

## Request budget and evidence acquisition

A live run makes **at most 10 physical GET requests** (`MAX_REQUESTS_PER_RUN = 10`); every redirect hop and every host counts.

Order of work:

1. **`robots.txt` first** from the origin (`<origin>/robots.txt`).
2. **Primary page**: the exact target URL for a page check, or `<origin>/` for a domain. Skipped if the parsed `robots.txt` disallows `CrawlVet-check`.
3. **`ads.txt`** from the origin.
4. **Sitemap**: first same-host URL declared by `robots.txt` `Sitemap:`, otherwise `<origin>/sitemap.xml`. For a sitemap index, the first same-host child is fetched as the sample. Never probes an unrelated host.
5. **Budget reservation** for content pages: `maxPages` defaults to `2` (clamped to `0..5`). For a root target, slots equal to `min(maxPages, same-host sitemap candidates)` are reserved before canonicalization probes.
6. **Canonicalization probes** (`http://<canonicalHost>/` and `https://<siblingHost>/`, first hop only) run only while remaining budget is above the reservation. Skipped entirely in loopback local mode.
7. **Sampled content pages** from same-host sitemap URLs (excluding `/` and duplicates), obeying `robots.txt` for `CrawlVet-check`. Robots-blocked pages are recorded as not fetched.
8. **Effective profile** resolved from observed raw-HTML ad signals.
9. **Optional `/llms.txt`** fetched only when budget remains after the core checks; non-scored.

Transport rules:

- User agent: `CrawlVet-check/1.0`, optionally ` (+https://contact)` with a valid public HTTPS contact URL (dotted public host, no credentials, no query, no fragment).
- Headers: per-kind `Accept` (`html`: `text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8`; `robots`/`ads`/`llms`: `text/plain,*/*;q=0.8`; `sitemap`: `application/xml,text/xml,*/*;q=0.8`), `Accept-Language: en-US,en;q=0.9`, `Accept-Encoding: gzip, br`.
- Timeouts: 10,000 ms per request, 30,000 ms per run. Max redirects: 5, each hop re-validated. Pacing: at least 1,000 ms per host (25 ms for loopback).
- Size caps: HTML 2 MiB; `robots.txt`, `ads.txt`, `/llms.txt` 512 KiB each; sitemaps 1 MiB. `content-encoding` gzip / x-gzip / deflate / br decoded with output-length caps; `.gz` sitemap bodies handled separately.
- SSRF: URL validated, all resolved addresses screened (private, loopback, link-local, metadata, reserved, multicast and non-public ranges blocked), connection pinned to a validated address at connect time; `--allow-local` permits only loopback hosts with every resolved address loopback.

## 20-check matrix

| ID | Key | Domain | Title |
| --- | --- | --- | --- |
| 1 | `homepage-https` | C | Homepage over HTTPS (200, ≤2 redirects) |
| 2 | `host-canonicalization` | B | www/non-www and http→https consistent |
| 3 | `robots-access` | B | robots.txt reachable; search & ad bots allowed |
| 4 | `sitemap-reachable` | B | Sitemap found and reachable |
| 5 | `sample-status` | B | Sampled pages return 200 |
| 6 | `sample-indexability` | B | No unexpected noindex (meta tag or X-Robots-Tag) |
| 7 | `canonical-host` | B | Canonicals point to the same host / sensible URL |
| 8 | `ads-txt-reachable` | A | ads.txt reachable |
| 9 | `ads-txt-publisher` | A | ads.txt has the Google line for the pub ID on the pages |
| 10 | `ad-script` | A | Ad script seen on sampled pages |
| 11 | `analytics-tag` | A | Analytics tag (GA4/GTM) seen on sampled pages |
| 12 | `structured-data-types` | D | Structured-data types found (info only) |
| 13 | `https-hsts` | C | HTTPS & HSTS |
| 14 | `redirect-chain` | B | Redirect chain |
| 15 | `canonical-integrity` | B | Canonical tag |
| 16 | `ads-txt-hygiene` | A | ads.txt hygiene |
| 17 | `sitemap-health` | B | Sitemap health |
| 18 | `latency-payload` | D | Server TTFB & payload |
| 19 | `consent-ad-signals` | A | Consent & ad tag signals |
| 20 | `structured-open-graph` | D | Structured data & Open Graph |

## Exact check rules

### 1. `homepage-https` — Homepage over HTTPS (200, ≤2 redirects)

- `PASS`: final URL is HTTPS, status `200`, and `redirects <= 2`.
- `FAIL`: final URL is not HTTPS.
- `WARN`: HTTPS but status is not `200`, or more than 2 redirects.
- `UNKNOWN`: bot-challenge page (`waf`), paywall/payment-required response (`paywall`), or homepage fetch failed (network/DNS/TLS/timeout/budget/etc.).
- Loopback local mode: `PASS` for status `200` with ≤2 redirects even over `http://`; otherwise `WARN`.

### 2. `host-canonicalization` — www/non-www and http→https consistent

- `NOT_APPLICABLE` in loopback local mode.
- `WARN`: the `http://` probe or the sibling `www`/apex probe returns `200` without redirecting, or redirects to another host.
- `PASS`: the `http://` probe redirects to the canonical host over HTTPS and the sibling probe redirects to the canonical host or has no DNS record.
- `UNKNOWN`: homepage not fetched, canonical host unknown, homepage redirects off-site, or a probe was skipped for budget.

### 3. `robots-access` — robots.txt reachable; search & ad bots allowed

- `PASS`: `robots.txt` parsed and **Search/Ad bots** (`Googlebot`, `AdsBot-Google`, `Mediapartners-Google`) are allowed for the sampled paths. `404`/`410` (`state: allow_all_404`) is allow-all per RFC 9309 and passes; an empty `200` (`state: empty_200`) is allow-all and passes.
- `WARN`: parsed file disallows any Search/Ad bot on a sampled path; malformed body; fetched but not readable/parseable; fetched but no parsed rules.
- `UNKNOWN`: bot-challenge/firewall response (`state: waf`, `reason=waf`), paywall (`state: paywall`, `reason=paywall`), budget skip (`reason=budget`), or fetch error (`network`/`dns`/`tls`/`timeout`).
- AI Search and AI Training results are context only for this check. Sampled paths come from the fetched pages' pathnames (limited to 10, defaulting to `/`).

### 4. `sitemap-reachable` — Sitemap found and reachable

- Source: first same-host `Sitemap:` in `robots.txt`, otherwise `<origin>/sitemap.xml`. A robots `Sitemap:` pointing at another host is not probed.
- `PASS`: reachable and parsed as `urlset` or `index` (including the first same-host child sample for an index).
- `WARN`: no sitemap found; fetched but unparseable; declared but unreachable without an `unknownReason`.
- `UNKNOWN`: challenge (`waf`), paywall, budget skip, network/SSRF failure, or declared-but-unreachable with a specific `unknownReason`.

### 5. `sample-status` — Sampled pages return 200

- `PASS`: every fetched sampled page returned `200`.
- `WARN`: at least one fetched sampled page returned a non-`200` status (for example `404`, `410`, `500`).
- `UNKNOWN`: no pages sampled; all pages skipped/failed; or fetch failure/challenge/paywall with no non-200 status observed (`network`, `waf`, `paywall`, `budget`, etc.).
- robots-blocked pages are explicitly recorded as "not fetched (robots.txt disallows our checker)".

### 6. `sample-indexability` — No unexpected noindex (meta tag or X-Robots-Tag)

- `PASS`: no noindex meta tag or `X-Robots-Tag` on sampled usable HTML pages.
- `WARN`: noindex observed on at least one sampled page, naming the source.
- `UNKNOWN`: no usable sampled page HTML (`not_observed`).

### 7. `canonical-host` — Canonicals point to the same host / sensible URL

- `PASS`: all usable pages either have no canonical or a same-host canonical, with no invalid canonicals.
- `WARN`: any off-host canonical, any invalid canonical, or no canonical tag on any usable page.
- `UNKNOWN`: no usable sampled page HTML.

### 8. `ads-txt-reachable` — ads.txt reachable

Monetization gate: active when `effectiveProfile === 'publisher'` or raw HTML shows ad signals (AdSense script or recognized ad network).

- Not monetization-active: non-empty reachable `ads.txt` → `PASS`; empty `ads.txt` or absent `ads.txt`/`404` → `NOT_APPLICABLE`.
- Monetization-active: reachable with records → `PASS` (managed redirect noted); empty reachable file or absent/`404` → `WARN`.
- `UNKNOWN`: challenge/firewall (`waf`), paywall, budget skip, fetch failure, or status other than `200`/`404`/`410` (`403`/`429`/`503` map to `waf`, others to `network`).
- A same-path `ads.txt` response that ends on another host is recorded as `managedRedirect`.

### 9. `ads-txt-publisher` — ads.txt has the Google line for the pub ID on the pages

- `PASS`: an AdSense publisher ID found on sampled pages has a matching `google.com` seller line in `ads.txt` (evidence shows only the last 4 characters).
- `WARN`: publisher ID observed but no matching `google.com` line; a managed `ads.txt` redirect with no matching direct line warns with a "verify by hand" note; `ads.txt` unreachable while a page pub ID exists.
- `NOT_APPLICABLE`: no AdSense publisher ID found on sampled pages, or no usable HTML and no ads signals/no `ads.txt`.
- `UNKNOWN`: `ads.txt` challenge/paywall/budget/fetch failure, or no usable page HTML when ads signals or `ads.txt` are present.

### 10. `ad-script` — Ad script seen on sampled pages

- `PASS`: AdSense script or a recognized ad network marker seen in raw HTML.
- `UNKNOWN`: nothing seen in raw HTML (`reason=js`) or no usable HTML (`not_observed`). Absence is never a `WARN` or `FAIL`: ad code is often injected by JavaScript.

### 11. `analytics-tag` — Analytics tag (GA4/GTM) seen on sampled pages

- `PASS`: GA4 ID or GTM ID seen in raw HTML.
- `UNKNOWN`: no tag seen in raw HTML (`reason=js`) or no usable HTML. Tags may load from a tag manager or after consent.

### 12. `structured-data-types` — Structured-data types found (info only)

- `PASS`: usable page HTML evaluated; evidence lists JSON-LD `@type` values or says none were seen in raw HTML.
- `UNKNOWN`: no usable sampled page HTML.
- Never `FAIL` or `WARN`.

### 13. `https-hsts` — HTTPS & HSTS

- `NOT_APPLICABLE` in loopback local mode.
- HSTS policy parsing on the homepage response: `enabled` (single valid `max-age` ≥ 86,400 seconds, no duplicate directives), `short` (< 1 day), `disabled` (`max-age=0`), `absent`, `malformed`, `not HTTPS`.
- `FAIL`: homepage is not HTTPS, or mixed-content script URLs were seen on sampled pages.
- `WARN`: HTTPS first hop does not redirect to canonical (served `200` or redirects elsewhere), or HSTS policy is absent/short/disabled/malformed.
- `PASS`: HSTS `enabled`, the `http://` first hop redirects to the canonical host, and the page sample is complete.
- `UNKNOWN`: homepage unavailable, challenge/paywall, or incomplete sample with an unmeasured/unknown transition.

### 14. `redirect-chain` — Redirect chain

- `FAIL`: redirect depth exceeded the 5-redirect fetch limit (`too-many-redirects`), or an HTTPS→HTTP downgrade was observed in the homepage, sibling or sampled chains.
- `WARN`: redirect loop (verify in a browser), homepage off-site redirect, maximum followed depth above 2, or a canonicalization probe that did not redirect (`200` or elsewhere).
- `PASS`: maximum followed depth ≤2, probes resolve to the canonical host or have no DNS, and every sampled page chain is known.
- `UNKNOWN`: homepage redirect history unavailable or probe/page chain incomplete.

### 15. `canonical-integrity` — Canonical tag

- `FAIL`: conflicting canonicals or an invalid canonical URL in raw HTML.
- `WARN`: repeated canonical tags, cross-domain canonical, a different same-site canonical target, or a clear missing canonical when raw HTML does not need JavaScript.
- `PASS`: complete raw HTML with valid, single, self-referencing or intentional same-host canonicals.
- `UNKNOWN`: no usable HTML, or incomplete sample/missing canonical with unresolved JavaScript dependency.

### 16. `ads-txt-hygiene` — ads.txt hygiene

- `FAIL`: monetization-active (or file present) with **zero valid seller lines** and malformed or missing-relationship records.
- `WARN`: no valid lines, duplicate exchange/account pairs, malformed lines, missing valid `DIRECT`/`RESELLER` relationships, or more than 1,000 records.
- `PASS`: at least one valid line with no duplicates, malformed records or missing relationships (and ≤1,000 records).
- `NOT_APPLICABLE`: no ad signals and no `ads.txt`, or `ads.txt` returned `404`/`410`.
- `UNKNOWN`: challenge/paywall/budget/fetch failure, truncated file, non-`200`/`404`/`410` status, or no parsed seller diagnostics.
- Evidence also notes optional `OWNERDOMAIN` and `MANAGERDOMAIN` declarations.

### 17. `sitemap-health` — Sitemap health

- `FAIL`: sitemap XML is not a valid, parseable sitemap; a matched sampled sitemap URL returned `404`/`410`; or a matched sampled URL carries `noindex`.
- `WARN`: zero eligible URL entries, invalid/excluded URLs, duplicate/declared count mismatch, or malformed/future `lastmod` dates.
- `PASS`: complete URL inventory with every candidate matched to an observed same-site response and no integrity warnings.
- `UNKNOWN`: index-only without a complete sampled child set, truncated/unavailable XML, challenge/paywall/budget skip, or membership not fully observed.
- `lastmod` is **optional and informational**: it is never required for completeness and never warns on age alone; only malformed or future dates count.

### 18. `latency-payload` — Server TTFB & payload

- `FAIL`: maximum **server TTFB (after DNS + TCP + TLS)** `> 1800 ms` (`serverTtfbMs > 1800`).
- `WARN`: maximum **server TTFB** `> 800 ms` (`serverTtfbMs > 800`).
- `PASS`: complete sample and maximum server TTFB `≤ 800 ms`.
- `UNKNOWN`: no usable responses or incomplete sample.
- **HTML bytes are advisory only** and never change the status. Evidence reports server TTFB max, total TTFB max (DNS+TCP+TLS+server), handshake maxima (DNS/TCP/TLS) and decoded HTML max, with a note that these are local review thresholds, not field performance or ad viewability.

### 19. `consent-ad-signals` — Consent & ad tag signals

- `FAIL`: an HTTP ad/CMP reference was seen on an HTTPS page.
- `WARN`: recognized ad script hosts are present on some pages but CMP/TCF markers are not paired on all of them.
- `PASS`: every page with recognized ad script hosts also shows a CMP/TCF marker (`cmpTags > 0` or a TCF marker) and the sample is complete.
- `UNKNOWN`: no recognized ad script hosts (`reason=js`), or incomplete sample (`not_observed`).
- Static raw-HTML markers only; no script is fetched or run, so loading, regional consent behavior and compliance are unverified.

### 20. `structured-open-graph` — Structured data & Open Graph

- `FAIL`: malformed JSON-LD (`invalidJson > 0`) on a content page.
- `WARN`: clear raw HTML evidence (page does not need JavaScript) is missing `title`, `description`, `og:title` or `og:image`.
- `PASS`: complete sample with valid JSON-LD presence and all four fields present.
- `UNKNOWN`: no complete content-page HTML, or absence could be explained by JavaScript/incomplete sampling.
- Evaluates raw HTML syntax and field presence only; not rich-result eligibility.

## 10-bot robots.txt matrix

The matrix is rule simulation over parsed `robots.txt` text (up to 10 bots, grouped):

| Group | Bots |
| --- | --- |
| Search/Ad (`search_ad`) | `Googlebot`, `AdsBot-Google`, `Mediapartners-Google` |
| AI Search (`ai_search`) | `OAI-SearchBot`, `ChatGPT-User`, `PerplexityBot` |
| AI Training (`ai_training`) | `Google-Extended`, `GPTBot`, `ClaudeBot`, `CCBot` |

Rules: an exact product-token group takes precedence over the `*` group; the longest matching path pattern wins, with `Allow` winning ties. `404`/`410` and an empty `200` are allow-all. Limits for offline analysis: 512 KiB, 20,000 lines, 10,000 rules, 2,048 characters per rule, up to 20 warnings. A bot decision of `null`/unknown means no rule could be evaluated (for example a WAF-blocked `robots.txt`).

## Non-scored `/llms.txt` classification

`/llms.txt` never affects the 20-check verdict. States:

| State | Condition |
| --- | --- |
| `valid_markdown` | `2xx`, non-empty, not HTML, and contains a heading (`#+`) or Markdown list item. Title is the first `# ` heading (max 200 chars); link count counts Markdown links (label plus parenthesized URL, including relative and `#` targets) and `<https://...>` autolinks. |
| `404` | HTTP `404` or `410`. |
| `soft_404_html` | `2xx` HTML content or HTML-looking body, or non-Markdown body. |
| `waf` | Bot-challenge/firewall page detected. |
| `paywall` | HTTP `402` or crawler payment headers (`crawler-price`, `crawler-exact-price`, `payment-required`, `x-payment-required`). |
| `error` | Other non-`2xx` status, empty body, network/transport failure. |
| `skipped_budget` | Not fetched because the request budget was exhausted (`checked: false`). |
| `not_checked` | Not evaluated (for example an invalid-target report). |

`linkedFromHome` is recorded when the homepage HTML links or references `/llms.txt`. Fetching `/llms.txt` is strictly optional and happens only if budget remains after the core checks. Existence and Markdown formatting are hygiene facts; they do not show whether any model consumes the file.

## Checker v3 noise-prevention rules

Version 3 was shaped by auditing raw warnings from earlier checker passes. In the December 26, 2026 self-audit, **`38.94%–45.37%`** of raw v2 warnings were classified as noise eliminated by Checker v3 patches (up to **`49.72%`** under the broad warning definition). The rules behind that reduction:

1. **`robots.txt` is fetched first** and obeyed for the checker's own `CrawlVet-check` user agent; sampled pages blocked by robots are recorded, not silently dropped.
2. **Search/Ad bots alone drive check 3.** AI Search and AI Training bots are reported as context; blocking them is a policy choice, not a search-indexing failure.
3. **WAF / bot challenges become `UNKNOWN` (`reason=waf`)**, never `WARN` or `FAIL`. Vendor markers cover Cloudflare, Akamai, DataDome, PerimeterX/HUMAN, Imperva, Sucuri, AWS WAF, Vercel, CloudFront `202` challenges and generic CAPTCHA interstitials.
4. **Paywalls become `UNKNOWN` (`reason=paywall`)**: HTTP `402` and `crawler-price`, `crawler-exact-price`, `payment-required` or `x-payment-required` headers are not scored as failures.
5. **JavaScript-only absence becomes `UNKNOWN` (`reason=js`)**: no ad script, no analytics tag or no consent pairing in raw HTML is never a `FAIL` or `WARN`.
6. **Monetization gating on checks 8, 9 and 16** removes `ads.txt` warnings from sites with no ad signals or publisher profile. The audit saw 133 such warnings, all on non-monetized sites (`0` on monetized sites).
7. **`robots.txt` `404`/`410` and empty `200` are allow-all `PASS`**, removing 36 missing/empty warnings from the v2 audit.
8. **Optional sitemap `lastmod` is informational only**, removing 12 optional-`lastmod` warnings; only malformed or future dates count.
9. **Staged timing separates DNS/TCP/TLS from server TTFB.** The median handshake share was `38.4%` of total TTFB (`p50 587 ms` total vs `393 ms` server-after-TLS), which removed 8 latency false positives when handshake time crossed 800 ms while server TTFB did not. HTML bytes stay advisory.
10. **Sitemap probes stay same-host**, reuse the first declared `Sitemap:`, sample the first same-host index child, and verify sampled URL membership without attributing a redirect destination's status to a different URL.
11. **Budget reservation protects content-page slots** before optional canonicalization probes; skipped fetches carry `reason=budget` instead of becoming fake negatives.
12. **First-hop canonicalization probes** resolve redirect behavior without following chains, detect HTTPS→HTTP downgrades and redirect loops, and skip host probes in loopback local mode (`NOT_APPLICABLE`).
13. **Deterministic `unknownReason` taxonomy, coverage states and sanitized evidence** (no page bodies, query strings, arbitrary script URLs or full publisher IDs; last 4 characters only) keep machine reports stable across profile and infrastructure changes.

See [CI & SARIF](ci-and-sarif.md) for how these statuses map to exit codes and SARIF rules `CV001`–`CV020`.
